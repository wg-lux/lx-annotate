# Frontend Asset Deployment Contract

This guide defines the deployment contract for Vite assets in `lx-annotate`.

## Canonical Ownership

- `frontend/src/assets/` owns source assets imported by the Vue application.
- `static/` owns non-Vite Django source assets and the published documentation
  tree under `static/docs/`.
- `staticfiles/` is disposable deployment output produced by Vite,
  `collectstatic`, and `docs-publish`; it is ignored by Git and packaged only
  after regeneration.

Do not create package-local copies under `lx_annotate/static/` or
`lx_annotate/staticfiles/`. Django and third-party application assets are
collected from their installed packages, while the generated top-level
`staticfiles/` tree is force-included in release artifacts.

Vite's dependency cache under `frontend/.vite/` is local and ignored. Legacy
dashboard bundles under `static/assets/` must not be restored. Vite imports the
stylesheet from the locked `material-dashboard` npm package.
`frontend/src/assets/dashboardTheme.ts` applies LX colors and rule changes before
Vite generates the night palette. When upgrading the package, run the dashboard
theme tests and review both palettes.

## Contract Summary

1. Build output directory:
`frontend/vite.config.ts` writes compiled assets to:
`<repo>/staticfiles`

2. Manifest location:
Vite manifest must exist at:
`staticfiles/.vite/manifest.json`

3. Django Vite config:
- Dev: `lx_annotate/settings/settings_dev.py` reads `STATIC_ROOT/.vite/manifest.json` (normally `staticfiles/.vite/manifest.json`)
- Prod: `lx_annotate/settings/settings_prod.py` reads `STATIC_ROOT/.vite/manifest.json`

4. Shared release and acceptance guard:
`lx_annotate_assets` validates the `src/main.ts` entry point, every manifest
file/CSS/asset reference, and all static and dynamic import targets. Referenced
files must be readable and nonempty. Absolute paths, traversal, and symlinks
escaping the static root are rejected. It never creates or repairs assets.

The package uses only the Python standard library and does not import
`lx_annotate`, Celery, Django, settings, or secrets. This keeps discovery output
independent of application startup logging.

Use the installed command:

```bash
lx-annotate-check-static --installed
lx-annotate-check-static --root /var/lib/lx-annotate/staticfiles
lx-annotate-check-static --wheel "${WHEEL:?Set the reviewed wheel path}"
```

`--installed` discovers assets from wheel distribution metadata and prints only
the validated directory. Use `--root` for a Nix collected static tree. Root and
wheel checks produce no stdout on success; failures return nonzero and write a
diagnostic without manifest contents to stderr. From a checkout, use
`python lx_annotate_assets/__init__.py --root staticfiles` without installing
application dependencies.

## Deployment Flow

For a wheel release, run `make package` from the reviewed source tree.
It rebuilds the frontend and validates the Vite manifest. Run
`make docs-publish` before packaging when including the Sphinx site.
The [image workflow](https://github.com/wg-lux/lx-annotate/blob/main/container/README.md)
builds its own frontend. Both paths use the same asset validator.

The [Hatch build hook](https://hatch.pypa.io/dev/plugins/build-hook/custom/)
also validates the source static tree before wheel/sdist builds and checks the
finished wheel archive. This covers direct `python -m build` invocations and
wheels rebuilt from an sdist. Editable development installs skip the release
gate because they can precede frontend compilation. A failed build must not be
published, even if its output directory contains a rejected artifact.

These checks establish static asset integrity and readability, not Django
readiness, TLS reachability, or database migration compatibility. Validate the
installed tree as the service user before copying it into the served directory.

## Regression Tests

### Disposable web pod preparation

`python -m django prepare_web_assets` populates `DJANGO_STATIC_ROOT` from the
verified installed wheel before starting a containerized web service. Give
each web pod a separate writable static volume and mount it read-only in its
Nginx sidecar. Do not point it at the package source or a shared mutable static
tree used by another release.

The command uses Django's collector with the packaged release as its source,
copies only the validated `.vite/manifest.json` through the atomic filesystem
wrapper, and validates the served tree. Other hidden files stay excluded.
Missing assets, overlapping paths and failed writes abort startup. It does not
build assets, fetch a release, migrate the database, or change media storage.
It must be included in the selected container artifact; older images cannot
use the corresponding LuxNix web-pod startup command.

```bash
.devenv/state/venv/bin/python -m pytest -q tests/system/test_prepare_web_assets.py
```

### Packaged asset verification

Run the dependency-free checker and packaging tests, as CI does:

```bash
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 uv run --no-project --with pytest --with 'hatchling>=1.29.0' --with editables \
  python -m pytest -q -c /dev/null --noconftest -p no:cacheprovider \
  tests/system/test_static_assets_contract.py
```

The tests cover invalid manifests and paths, missing/empty assets, source and
finished-wheel rejection, sdist-to-wheel rebuilding, editable development installs,
and an installed console command running without application dependencies.
Packaging tests require Hatchling and are explicitly skipped if it is absent
from an ordinary application test environment. Run the command above for full
coverage. Runtime acceptance integration is covered by
`tests/system/test_operational_commands.py`.

## Why `emptyOutDir` Is Disabled

`vite.config.ts` uses `emptyOutDir: false` because `staticfiles/` is a mixed
generated directory containing Vite output plus assets produced by
`collectstatic` and `docs-publish`. Auto-emptying this directory would risk
deleting output owned by the other build stages.

## Smoke Tests

Run `lx-annotate-check-static --installed` as the service user. For a
separate served tree run `lx-annotate-check-static --root "$DJANGO_STATIC_ROOT"`
as well. The standalone acceptance script compares the manifest returned
by the local HTTPS proxy with the one in that tree. Verify the browser
also receives the referenced JavaScript and CSS with the correct MIME types.

## Frame Annotation Integration Note

Frame annotation is rendered directly by
`frontend/src/views/FrameAnnotation.vue` without third-party runtime widget
scripts. Keep `lx_annotate/templates/base.html` free of ad-hoc global script
includes.
