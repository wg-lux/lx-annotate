#!/usr/bin/env bash
# Sourced by the standalone installer and its acceptance check.
APP_DIR="${APP_DIR:-/home/lx-annotate/lx-annotate-wheel}"
STATIC_ROOT="${STATIC_ROOT:-/var/lib/lx-annotate/staticfiles}"
STATE_DIR="${STATE_DIR:-/var/lib/lx-annotate}"
VENV_DIR="${VENV_DIR:-$APP_DIR/.venv}"
ENV_FILE="${ENV_FILE:-$STATE_DIR/.env.systemd}"

# The example systemd units require this trusted, shell-compatible file.
set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a
: "${LX_RUNTIME_ROOT:?Set LX_RUNTIME_ROOT in the service environment}"
if [[ "$LX_RUNTIME_ROOT" != /* || ! -d "$LX_RUNTIME_ROOT" ]]; then
  echo "Provision the absolute protected runtime directory first." >&2
  exit 1
fi

export DJANGO_SETTINGS_MODULE="${DJANGO_SETTINGS_MODULE:-lx_annotate.settings.settings_prod}"
export DJANGO_STATIC_ROOT="${DJANGO_STATIC_ROOT:-$STATIC_ROOT}"
if [[ "$DJANGO_SETTINGS_MODULE" != lx_annotate.settings.settings_prod || "${ENFORCE_AUTH-1}" != 1 ]]; then
  echo "The standalone service requires production settings and enforced authentication." >&2
  exit 1
fi
export LX_DTYPES_KB_REGISTRY="${LX_DTYPES_KB_REGISTRY:-$LX_RUNTIME_ROOT/terminology/registry.json}"
export LX_DTYPES_TERMINOLOGY_IMPORT_ROOT="${LX_DTYPES_TERMINOLOGY_IMPORT_ROOT:-$LX_RUNTIME_ROOT/terminology}"
export XDG_DATA_HOME="${XDG_DATA_HOME:-$STATE_DIR}"
export WORKING_DIR="${WORKING_DIR:-$APP_DIR}"
export HOME_DIR="${HOME_DIR:-$APP_DIR}"
export TESSDATA_PREFIX="${TESSDATA_PREFIX:-/usr/share/tesseract-ocr/5/tessdata}"
export PYTORCH_ALLOC_CONF="${PYTORCH_ALLOC_CONF:-expandable_segments:True}"
