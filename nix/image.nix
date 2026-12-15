{
  dockerTools,
  buildEnv,
  writeTextDir,
  bash,
  coreutils,
  cacert,
  iana-etc,
  python312,
  ffmpeg-headless,
  tesseract,
  lx-annotate,
  lib,
  writeShellScript,
  profile ? "cpu",
}:

assert builtins.elem profile [
  "cpu"
  "cuda"
];
dockerTools.buildLayeredImage {
  name = "lx-annotate";
  tag = "${lx-annotate.version}-nix${lib.optionalString (profile == "cuda") "-cuda"}";
  contents = buildEnv {
    name = "lx-annotate-image-root";
    paths = [
      lx-annotate
      bash
      coreutils
      python312
      ffmpeg-headless
      tesseract
      cacert
      iana-etc
      (writeTextDir "etc/passwd" "lx-annotate:x:10001:10001:LX-Annotate:/var/lib/lx-annotate:/bin/sh\n")
      (writeTextDir "etc/group" "lx-annotate:x:10001:\n")
    ]
    ++ lx-annotate.runtimeCommandPackages;
    pathsToLink = [
      "/bin"
      "/etc"
    ];
  };
  fakeRootCommands = ''
    mkdir -p ./var/lib/lx-annotate ./tmp
    chmod 1777 ./tmp
    chown 10001:10001 ./var/lib/lx-annotate
  '';
  config = {
    User = "10001:10001";
    WorkingDir = "/var/lib/lx-annotate";
    Cmd = [ "${lx-annotate}/bin/lx-annotate-web" ];
    ExposedPorts."8117/tcp" = { };
    Env = [
      "PATH=/bin"
      "HOME=/var/lib/lx-annotate"
      "PYTHONPATH=${lx-annotate}/share/lx-annotate/app:${lx-annotate.dependencyPythonPath}"
      "PYTHONDONTWRITEBYTECODE=1"
      "PYTHONUNBUFFERED=1"
      "LD_LIBRARY_PATH=${lx-annotate.runtimeLibraryPath}"
      "SSL_CERT_FILE=${cacert}/etc/ssl/certs/ca-bundle.crt"
      "REQUESTS_CA_BUNDLE=${cacert}/etc/ssl/certs/ca-bundle.crt"
      "TESSDATA_PREFIX=${tesseract}/share/tessdata"
      "DJANGO_SETTINGS_MODULE=lx_annotate.settings.settings_prod"
      "DJANGO_HOST=0.0.0.0"
      "DJANGO_PORT=8117"
      "DJANGO_STATIC_ROOT=${lx-annotate}/share/lx-annotate/staticfiles"
    ];
    Labels = {
      "org.lx-annotate.runtime.profile" = profile;
      "org.opencontainers.image.title" = "LX-Annotate";
      "org.opencontainers.image.version" = lx-annotate.version;
      "org.opencontainers.image.source" = "https://github.com/wg-lux/lx-annotate";
    };
  }
  // lib.optionalAttrs (profile == "cuda") {
    Entrypoint = [
      (writeShellScript "lx-annotate-cuda-entrypoint" ''
        set -euo pipefail
        # NixOS CDI mounts the host driver at its immutable store path.
        # CUDA user-space libraries stay in the image; no driver is baked in.
        if [[ -n "''${NVIDIA_CTK_LIBCUDA_DIR:-}" ]]; then
          test -d "$NVIDIA_CTK_LIBCUDA_DIR"
          export LD_LIBRARY_PATH="$NVIDIA_CTK_LIBCUDA_DIR:''${LD_LIBRARY_PATH:-}"
        fi
        exec "$@"
      '')
    ];
  };
}
