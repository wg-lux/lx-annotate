SHELL := /usr/bin/env bash
.SHELLFLAGS := -eu -o pipefail -c

.DEFAULT_GOAL := help

# Repository / deployment configuration (override at invocation time)
REPO_DIR ?= $(CURDIR)
BRANCH ?= main
GIT_URL ?= https://github.com/wg-lux/lx-annotate.git
REMOTE ?= origin

# Tooling
DEVENV_PROFILE ?=
DEVENV ?= devenv
GIT ?= git
MKDIR_P ?= mkdir -p

# Helper: run commands directly if inside an active devenv shell, otherwise wrap in subshell
ifneq ($(strip $(DEVENV_PROFILE)$(DEVENV_ROOT)$(DEVENV_STATE)),)
DEVENV_RUN ?=
else
DEVENV_RUN ?= $(DEVENV) shell --
endif


.PHONY: help doctor check-tools check-repo ensure-repo-dir ensure-git-repo \
	setup bootstrap update submodules reset-branch migrate load-base-data static \
	image-release start-app start-watcher start-export shell django-check \
	test test-real lint frontend-build frontend-build-force frontend-lock-check frontend-npm-deps-hash \
	backend-server docs-build docs-publish package-migrations \
	migrate-force verify-vite-artifacts verify-vite-manifest package package-check package-upload

help: ## Show available targets
	@awk 'BEGIN {FS = ":.*## "}; /^[a-zA-Z0-9_.-]+:.*## / {printf "%-20s %s\n", $$1, $$2}' $(MAKEFILE_LIST) | sort

doctor: ## Print effective configuration
	@printf "REPO_DIR=%s\n" "$(REPO_DIR)"
	@printf "BRANCH=%s\n" "$(BRANCH)"
	@printf "GIT_URL=%s\n" "$(GIT_URL)"
	@printf "REMOTE=%s\n" "$(REMOTE)"
	@printf "DEVENV=%s\n" "$(DEVENV)"

check-tools: ## Verify required host tools exist (git, devenv)
	@command -v "$(GIT)" >/dev/null
	@command -v "$(DEVENV)" >/dev/null

check-repo: ## Verify this looks like an lx-annotate repo checkout
	@test -f "$(REPO_DIR)/manage.py"

ensure-repo-dir: ## Create repo directory if missing
	@$(MKDIR_P) "$(REPO_DIR)"

ensure-git-repo: ensure-repo-dir ## Clone repo if missing; otherwise validate git checkout
	@if [ ! -d "$(REPO_DIR)/.git" ]; then \
		if [ -n "$$(find "$(REPO_DIR)" -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)" ]; then \
			echo "Refusing to clone into non-empty non-git directory: $(REPO_DIR)" >&2; \
			exit 1; \
		fi; \
		echo "Cloning $(GIT_URL) (branch $(BRANCH)) into $(REPO_DIR)"; \
		"$(GIT)" clone --branch "$(BRANCH)" --single-branch "$(GIT_URL)" "$(REPO_DIR)"; \
	else \
		"$(GIT)" -C "$(REPO_DIR)" rev-parse --is-inside-work-tree >/dev/null; \
	fi

bootstrap: ensure-git-repo ## First-time clone only (safe for empty dir)
	@true

setup: ensure-git-repo ## Ensure checkout exists and branch is selected locally
	@echo "Preparing repository at $(REPO_DIR)"
	@"$(GIT)" -C "$(REPO_DIR)" fetch --prune "$(REMOTE)"
	@"$(GIT)" -C "$(REPO_DIR)" checkout "$(BRANCH)"

update: setup ## Fast-forward branch from remote
	@echo "Updating source ($(BRANCH))"
	@"$(GIT)" -C "$(REPO_DIR)" pull --ff-only "$(REMOTE)" "$(BRANCH)"

submodules: ensure-git-repo ## Sync and update submodules
	@"$(GIT)" -C "$(REPO_DIR)" submodule sync --recursive
	@"$(GIT)" -C "$(REPO_DIR)" submodule update --init --recursive

reset-branch: setup ## Hard-reset local branch to remote (destructive; use carefully)
	@"$(GIT)" -C "$(REPO_DIR)" reset --hard "$(REMOTE)/$(BRANCH)"

django-check: check-repo check-tools ## Run Django checks in devenv
	cd "$(REPO_DIR)" && $(DEVENV_RUN) python manage.py check

make-migrations: check-repo check-tools
	cd "$(REPO_DIR)" && $(DEVENV_RUN) python manage.py makemigrations

package-migrations: check-repo check-tools ## Validate migration state with isolated package settings
	cd "$(REPO_DIR)" && DJANGO_SETTINGS_MODULE=lx_annotate.settings.settings_test $(DEVENV_RUN) python manage.py makemigrations --check --dry-run --noinput

migrate: check-repo check-tools ## Apply pending migrations and run video timeline recovery
	cd "$(REPO_DIR)" && $(DEVENV_RUN) python manage.py migrate --noinput

migrate-force: migrate ## Alias for migrate

load-base-data: check-repo check-tools ## Load baseline application data
	cd "$(REPO_DIR)" && $(DEVENV_RUN) python manage.py load_base_db_data --module-version 2.0.0

static: check-repo check-tools ## Collect static files
	cd "$(REPO_DIR)" && $(DEVENV_RUN) python manage.py collectstatic --noinput --clear

docs-build: check-repo check-tools ## Build Sphinx HTML docs
	cd "$(REPO_DIR)" && $(DEVENV_RUN) uv run --extra docs make -C docs html

docs-publish: docs-build ## Publish docs for the /documentation app route
	cd "$(REPO_DIR)" && $(MKDIR_P) static/docs
	cd "$(REPO_DIR)" && rsync -a --delete docs/_build/html/ static/docs/
	cd "$(REPO_DIR)" && $(MKDIR_P) staticfiles/docs
	cd "$(REPO_DIR)" && rsync -a --delete docs/_build/html/ staticfiles/docs/

verify-vite-artifacts: frontend-build-force ## Validate the rebuilt frontend in the packaging directory
	@cd "$(REPO_DIR)" && $(DEVENV_RUN) bash -ec '\
		package_root="$$PWD/staticfiles"; cd "$${WORKING_DIR:-.}"; \
		[[ "$${DJANGO_STATIC_ROOT:-staticfiles}" -ef "$$package_root" ]] || { \
			echo "DJANGO_STATIC_ROOT must point to the repository staticfiles directory for packaging." >&2; exit 1; \
		}; \
		cd - >/dev/null; python lx_annotate_assets/__init__.py --root staticfiles'

verify-vite-manifest: verify-vite-artifacts ## Validate the Vite manifest and its referenced files

frontend-lock-check: check-repo check-tools ## Fail early when frontend package-lock.json cannot satisfy npm ci
	cd "$(REPO_DIR)/frontend" && $(DEVENV_RUN) npm ci --ignore-scripts --dry-run --loglevel=error

frontend-npm-deps-hash: check-repo check-tools ## Print the Nix hash for the current frontend package-lock.json
	cd "$(REPO_DIR)" && nix run nixpkgs#prefetch-npm-deps -- frontend/package-lock.json

package: frontend-lock-check verify-vite-artifacts verify-vite-manifest package-migrations ## Build sdist and wheel. Run make docs-publish first to include Sphinx docs.
	cd "$(REPO_DIR)" && $(DEVENV_RUN) uv run --with build python -m build

package-check: ## Validate built sdist and wheel metadata
	cd "$(REPO_DIR)" && $(DEVENV_RUN) uv run --with twine python -m twine check dist/*

package-upload: package-check ## Upload built distributions with twine
	cd "$(REPO_DIR)" && $(DEVENV_RUN) uv run --with twine python -m twine upload dist/* --skip-existing --verbose

image-release: ## Build, load, test and record one immutable Nix image from a clean checkout
	cd "$(REPO_DIR)" && nix run .\#image-release -- "$(IMAGE_OUTPUT)"

frontend-build: check-repo check-tools ## Build frontend assets when vue:build inputs change
	cd "$(REPO_DIR)" && $(DEVENV_RUN) vue-build

frontend-build-force: check-repo check-tools ## Refresh the devenv task cache and rebuild frontend assets
	cd "$(REPO_DIR)" && $(DEVENV) tasks run --refresh-task-cache vue:build

backend-server: check-repo check-tools ## Start the Django ASGI server with Daphne
	cd "$(REPO_DIR)" && $(DEVENV_RUN) run-server

start-app: check-repo check-tools ## Start the same Daphne server as backend-server
	cd "$(REPO_DIR)" && exec $(DEVENV_RUN) run-server

start-watcher: check-repo check-tools ## Start file watcher process
	cd "$(REPO_DIR)" && $(DEVENV_RUN) run-filewatcher

start-export: check-repo check-tools ## Run frame export worker
	cd "$(REPO_DIR)" && $(DEVENV_RUN) export-frames

shell: check-repo check-tools ## Open interactive devenv shell in repo
	cd "$(REPO_DIR)" && $(DEVENV) shell

lint-structure: ## Validate hierarchical context schema and references
	cd "$(REPO_DIR)" && $(DEVENV_RUN) python scripts/lint_structure.py

.PHONY: lint-structure

test: lint-structure check-repo check-tools ## Run backend tests (pytest)
	cd "$(REPO_DIR)" && $(DEVENV_RUN) pytest

ENDOREG_CHECKOUT ?= $(HOME)/endoreg-db
DTYPES_CHECKOUT ?= $(HOME)/lx-data-models
.PHONY: test-api-checkout
test-api-checkout: ## Verify frontend contracts against local Endoreg and dtypes sources
	test -x frontend/node_modules/.bin/openapi-typescript
	$(DEVENV_RUN) env PYTHONPATH="$(ENDOREG_CHECKOUT):$(DTYPES_CHECKOUT)$${PYTHONPATH:+:$$PYTHONPATH}" \
		ENDOREG_CHECKOUT="$(ENDOREG_CHECKOUT)" DTYPES_CHECKOUT="$(DTYPES_CHECKOUT)" \
		python -m pytest -n 0 tests/contracts/test_frontend_backend_api_contract.py \
		tests/system/test_openapi_type_generation.py

test-real: lint-structure check-repo check-tools ## Run backend tests through devenv print-dev-env and the repo venv
	cd "$(REPO_DIR)" && ./scripts/run-backend-checks.sh

lint: lint-structure check-repo check-tools ## Validate structure manifests and run frontend ESLint with zero warnings allowed
	cd "$(REPO_DIR)/frontend" && $(DEVENV_RUN) npm run lint
