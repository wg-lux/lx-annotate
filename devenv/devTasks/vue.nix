{pkgs, lib, config, ...}@inputs:
let
  vueBuildExec = ''
      set -euo pipefail
      REPO_ROOT="''${WORKING_DIR:-$(pwd)}"
      cd "$REPO_ROOT"
      static_root="''${DJANGO_STATIC_ROOT:-$REPO_ROOT/staticfiles}"
      BUILD_PATH="$(${pkgs.nix}/bin/nix build ./frontend#frontend --no-link --print-out-paths)"
      uv run --no-sync python - "$BUILD_PATH/dist" "$static_root" <<'PY'
import sys
from pathlib import Path

from endoreg_db.utils.file_operations import atomic_copy_file, ensure_directory
from lx_annotate_assets import check_root

source = check_root(Path(sys.argv[1]))
destination = Path(sys.argv[2]).resolve()
for protected in (source, Path("static").resolve(), Path("frontend").resolve()):
    if destination.is_relative_to(protected) or protected.is_relative_to(destination):
        raise ValueError("DJANGO_STATIC_ROOT must be independent of asset sources")

# Preflight all paths before writing. Keep Django and Sphinx output in place.
files = []
for path in source.rglob("*"):
    target = destination / path.relative_to(source)
    if path.is_symlink() or target.resolve() != target:
        raise ValueError("Symlink in frontend asset tree")
    if path.is_file():
        files.append((path, target))

ensure_directory(destination)
manifest = source / ".vite/manifest.json"
for path, target in sorted(files, key=lambda pair: pair[0] == manifest):
    atomic_copy_file(source=path, destination=target, preserve_metadata=False, file_mode=0o644)
check_root(destination)
PY
      '';
  customTasks = {
    "vue:test".exec = ''
      set -euo pipefail
      REPO_ROOT="''${WORKING_DIR:-$(pwd)}"
      cd "$REPO_ROOT/frontend"
      npm run type-check
      npm run type-check:component-tests
      npm run test:unit -- --run
    '';

    "vue:build".after =
      [ "uv:sync" ];

    "vue:build".exec =
      vueBuildExec;

    "vue:build".execIfModified = [
      "frontend/src"
      "frontend/public"
      "frontend/package.json"
      "frontend/package-lock.json"
      "frontend/vite.config.ts"
      "frontend/vite.config.wasm.ts"
      "frontend/vite.config.js"
      "frontend/vitest.config.ts"
      "frontend/tsconfig.app.json"
      "frontend/default.nix"
      "frontend/flake.nix"
      "frontend/devenv.nix"
      "frontend/devenv.yaml"
    ];


  };

in customTasks
