#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

SERVICE_NAME="${SERVICE_NAME:-lx-annotate.service}"
RUN_POST_DEPLOY_ACCEPTANCE="${RUN_POST_DEPLOY_ACCEPTANCE:-1}"
WHEEL_FILE="${1:-}"
export PIP_NO_INPUT=1
export PIP_NO_CACHE_DIR=1
export PIP_DISABLE_PIP_VERSION_CHECK=1

if [[ -z "$WHEEL_FILE" ]]; then
  echo "Usage: $0 /path/to/lx_annotate-<version>-py3-none-any.whl" >&2
  exit 1
fi

if [[ ! -f "$WHEEL_FILE" ]]; then
  echo "Wheel file not found: $WHEEL_FILE" >&2
  exit 1
fi

# shellcheck source=runtime-env.sh
source "$SCRIPT_DIR/runtime-env.sh"
mkdir -p "$APP_DIR"

if [[ ! -d "$VENV_DIR" ]]; then
  python3 -m venv "$VENV_DIR"
fi

"$VENV_DIR/bin/pip" install --no-cache-dir --upgrade pip
"$VENV_DIR/bin/pip" install --no-cache-dir --upgrade --force-reinstall "$WHEEL_FILE"

cd "$APP_DIR"
"$VENV_DIR/bin/lx-annotate-check-static" --installed
"$VENV_DIR/bin/lx-dtypes-kb-registry" bootstrap \
  --registry "$LX_DTYPES_KB_REGISTRY"
"$VENV_DIR/bin/lx-annotate-manage" check_migration_compatibility
"$VENV_DIR/bin/lx-annotate-migrate"
"$VENV_DIR/bin/lx-annotate-manage" prepare_web_assets

sudo -n systemctl restart "$SERVICE_NAME"

if [[ "$RUN_POST_DEPLOY_ACCEPTANCE" == "1" ]]; then
  "$SCRIPT_DIR/acceptance-smoke.sh"
fi

echo "Deployment complete."
