{
  lib,
  coreutils,
  stdenvNoCC,
  makeWrapper,
  python312,
  callPackage,
  ffmpeg-headless,
  tesseract,
  glib,
  libglvnd,
  zlib,
  libxcb,
  stdenv,
  runtimeLibs ? [ ],
  extraRuntimeLibraryPath ? "",
  frontend,
  pythonDeps,
  featureProviders,
  featureSpecifications,
}:

let
  python = python312;
  projectMetadata = lib.importTOML ./pyproject.toml;
  pname = projectMetadata.project.name;
  version = projectMetadata.project.version;

  src = lib.cleanSourceWith {
    src = ./.;
    filter =
      path: type:
      let
        rel = lib.removePrefix "${toString ./.}/" (toString path);
        base = builtins.baseNameOf (toString path);
        allowedRoots = [
          "lx_annotate"
          "lx_annotate_assets"
          "static"
        ];
        allowedFiles = [
          "pyproject.toml"
          "README.md"
          "hatch_build.py"
        ];
        root = builtins.head (lib.splitString "/" rel);
      in
      (builtins.elem rel allowedFiles || builtins.elem root allowedRoots)
      && base != "__pycache__"
      && !(lib.hasPrefix ".env" base)
      && !(lib.hasSuffix ".sqlite3" rel || lib.hasSuffix ".pyc" rel);
  };

  runtimeLibraryPath =
    (lib.makeLibraryPath [
      stdenv.cc.cc
      ffmpeg-headless
      glib
      libglvnd
      libxcb
      zlib
    ])
    + lib.optionalString (extraRuntimeLibraryPath != "") ":${extraRuntimeLibraryPath}";

  dependencyPythonPath = lib.makeSearchPath python.sitePackages pythonDeps;
  hatchling = callPackage ./nix/hatchling.nix { };
in
stdenvNoCC.mkDerivation {
  inherit pname version src;

  nativeBuildInputs = [
    makeWrapper
    hatchling
  ];

  installPhase = ''
        runHook preInstall

        app_dir="$out/share/${pname}/app"
        static_root="$out/share/${pname}/staticfiles"

        mkdir -p "$app_dir" "$static_root" "$out/libexec" "$out/bin"
        mkdir -p staticfiles
        cp -r static/. staticfiles/
        cp -r ${frontend}/dist/. staticfiles/
        # Build the same verified wheel layout used by installed deployments.
        # No production Django settings or credentials participate in packaging.
        ${hatchling}/bin/hatchling build -t wheel
        ${python.interpreter} -m zipfile -e dist/*.whl "$app_dir"

        export PYTHONPATH="$app_dir:${dependencyPythonPath}"
        export LD_LIBRARY_PATH="${runtimeLibraryPath}"
        ${python.interpreter} - "$app_dir" "$static_root" <<'PY'
    import sys
    from pathlib import Path
    import django
    import rest_framework
    from django.conf import settings
    from django.core.management import call_command

    settings.configure(
        INSTALLED_APPS=["django.contrib.staticfiles"],
        STATIC_URL="/static/",
        STATIC_ROOT=sys.argv[2],
        STATICFILES_DIRS=[
            Path(sys.argv[1]) / "lx_annotate/staticfiles",
            Path(django.__file__).parent / "contrib/admin/static",
            Path(rest_framework.__file__).parent / "static",
        ],
    )
    django.setup()
    call_command("collectstatic", interactive=False, verbosity=0)
    PY
        # Vite owns the frontend asset graph. Copy its dist output into the
        # canonical static root after collectstatic so the django-vite manifest
        # and its referenced assets are preserved exactly.
        cp -r ${frontend}/dist/. "$static_root/"
        mkdir -p "$out/share/lx-annotate/features"
        cp -r ${featureSpecifications}/share/lx-annotate/features/. \
          "$out/share/lx-annotate/features/"
        ${python.interpreter} "$app_dir/lx_annotate_assets/__init__.py" --root "$static_root"

        writePythonEntrypoint() {
          local executable="$1"
          local module_name="$2"
          local function_name="$3"

          cat > "$out/libexec/$executable" <<EOF
    #!${stdenv.shell}
    set -euo pipefail
    cd "$app_dir"
    exec ${python.interpreter} -c "from $module_name import $function_name; raise SystemExit($function_name())" "\$@"
    EOF
          chmod +x "$out/libexec/$executable"
        }

        writeCliEntrypoint() {
          writePythonEntrypoint "$1" lx_annotate.cli "$2"
        }

        writeCliEntrypoint lx-annotate-web web
        ln -s lx-annotate-web "$out/libexec/lx-annotate-server"
        writeCliEntrypoint lx-annotate-manage manage
        writeCliEntrypoint lx-annotate-migrate migrate
        writeCliEntrypoint lx-annotate-load-base-data load_base_data
        writeCliEntrypoint lx-annotate-worker worker
        writeCliEntrypoint lx-annotate-celery celery
        writeCliEntrypoint lx-annotate-watch watch
        writeCliEntrypoint lx-annotate-export-frames export_frames
        writeCliEntrypoint lx-annotate-import-sap import_sap
        writeCliEntrypoint lx-annotate-recover-data recover_data
        writeCliEntrypoint lx-annotate-provision-hub-nodes provision_hub_nodes
        writeCliEntrypoint lx-annotate-storage-relief storage_relief
        writeCliEntrypoint lx-annotate-acceptance acceptance
        writePythonEntrypoint lx-annotate-check-static lx_annotate_assets main
        writePythonEntrypoint lx-dtypes-kb-registry lx_dtypes.scripts.kb_registry main

        wrapRuntimeEntrypoint() {
          makeWrapper "$1" "$2" \
            --set-default DJANGO_SETTINGS_MODULE "lx_annotate.settings.settings_prod" \
            --set-default DJANGO_STATIC_ROOT "$static_root" \
            --set-default TESSDATA_PREFIX "${tesseract}/share/tessdata" \
            --prefix PATH : "${lib.makeBinPath [ ffmpeg-headless ]}" \
            --prefix LD_LIBRARY_PATH : "${runtimeLibraryPath}" \
            --prefix PYTHONPATH : "$app_dir:${dependencyPythonPath}"
        }

        wrapRuntimeEntrypoint "$out/libexec/lx-annotate-web" "$out/bin/lx-annotate-web"
        wrapRuntimeEntrypoint "$out/libexec/lx-annotate-check-static" "$out/bin/lx-annotate-check-static"
        ln -s lx-annotate-web "$out/bin/lx-annotate-server"
        wrapRuntimeEntrypoint "$out/libexec/lx-annotate-manage" "$out/bin/lx-annotate-manage"
        wrapRuntimeEntrypoint "$out/libexec/lx-annotate-migrate" "$out/bin/lx-annotate-migrate"
        wrapRuntimeEntrypoint "$out/libexec/lx-annotate-load-base-data" "$out/bin/lx-annotate-load-base-data"
        wrapRuntimeEntrypoint "$out/libexec/lx-annotate-worker" "$out/bin/lx-annotate-worker"
        wrapRuntimeEntrypoint "$out/libexec/lx-annotate-celery" "$out/bin/lx-annotate-celery"
        wrapRuntimeEntrypoint "$out/libexec/lx-annotate-watch" "$out/bin/lx-annotate-watch"
        wrapRuntimeEntrypoint "$out/libexec/lx-annotate-export-frames" "$out/bin/lx-annotate-export-frames"
        wrapRuntimeEntrypoint "$out/libexec/lx-annotate-import-sap" "$out/bin/lx-annotate-import-sap"
        wrapRuntimeEntrypoint "$out/libexec/lx-annotate-recover-data" "$out/bin/lx-annotate-recover-data"
        wrapRuntimeEntrypoint "$out/libexec/lx-annotate-provision-hub-nodes" "$out/bin/lx-annotate-provision-hub-nodes"
        wrapRuntimeEntrypoint "$out/libexec/lx-annotate-storage-relief" "$out/bin/lx-annotate-storage-relief"
        wrapRuntimeEntrypoint "$out/libexec/lx-annotate-acceptance" "$out/bin/lx-annotate-acceptance"
        wrapRuntimeEntrypoint "$out/libexec/lx-dtypes-kb-registry" "$out/bin/lx-dtypes-kb-registry"

        runHook postInstall
  '';

  passthru = {
    inherit featureProviders;
    inherit dependencyPythonPath runtimeLibraryPath;
    runtimeCommandPackages = builtins.filter (
      drv:
      builtins.elem (drv.pname or (lib.getName drv)) [
        "daphne"
        "celery"
      ]
    ) pythonDeps;
    featurePackage = featureSpecifications;
    runtimeEntrypoints = {
      web = "lx-annotate-web";
      manage = "lx-annotate-manage";
      migrate = "lx-annotate-migrate";
      loadBaseData = "lx-annotate-load-base-data";
      worker = "lx-annotate-worker";
      celery = "lx-annotate-celery";
      watch = "lx-annotate-watch";
      exportFrames = "lx-annotate-export-frames";
      importSap = "lx-annotate-import-sap";
      recoverData = "lx-annotate-recover-data";
      knowledgeBaseRegistry = "lx-dtypes-kb-registry";
      provisionHubNodes = "lx-annotate-provision-hub-nodes";
      storageRelief = "lx-annotate-storage-relief";
      acceptance = "lx-annotate-acceptance";
      serverAlias = "lx-annotate-server";
    };
  };

  meta = with lib; {
    description = "Pure packaged LX-Annotate application";
    homepage = "https://github.com/wg-lux/lx-annotate";
    license = licenses.mit;
    platforms = platforms.linux;
    mainProgram = "lx-annotate-web";
  };
}
