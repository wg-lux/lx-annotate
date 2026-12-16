#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=runtime-env.sh
source "$SCRIPT_DIR/runtime-env.sh"

SMOKE_HOST="${SMOKE_HOST:-}"
cd "$APP_DIR"
if [[ -z "$SMOKE_HOST" ]]; then
  : "${BASE_URL:?Set BASE_URL or SMOKE_HOST}"
  SMOKE_HOST="${BASE_URL#*://}"
  SMOKE_HOST="${SMOKE_HOST%%/*}"
  SMOKE_HOST="${SMOKE_HOST%%:*}"
fi

if [[ -z "$SMOKE_HOST" ]]; then
  echo "Unable to determine SMOKE_HOST from BASE_URL; set SMOKE_HOST explicitly." >&2
  exit 1
fi

"$VENV_DIR/bin/python" -m django check --settings="$DJANGO_SETTINGS_MODULE" --fail-level ERROR
"$VENV_DIR/bin/python" -m django verify_encrypted_storage --settings="$DJANGO_SETTINGS_MODULE"
"$VENV_DIR/bin/python" -m django run_filewatcher --settings="$DJANGO_SETTINGS_MODULE" --dry-run
"$VENV_DIR/bin/lx-annotate-check-static" --root "$DJANGO_STATIC_ROOT"
curl --fail --silent --show-error --noproxy "$SMOKE_HOST" \
  --resolve "${SMOKE_HOST}:443:127.0.0.1" \
  "https://${SMOKE_HOST}/static/.vite/manifest.json" | cmp - "$DJANGO_STATIC_ROOT/.vite/manifest.json"

echo "lx-annotate acceptance smoke passed."
