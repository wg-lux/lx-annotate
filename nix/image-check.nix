{
  writeShellApplication,
  linkFarm,
  python312,
  postgresql,
  lx-annotate,
  profile ? "cpu",
}:

assert builtins.elem profile [
  "cpu"
  "cuda"
];
let
  python = python312.withPackages (ps: [
    ps.pytest
    ps.pytest-postgresql
    ps.psycopg
  ]);
  sourceMetadata = linkFarm "lx-annotate-image-test-metadata" [
    {
      name = "pyproject.toml";
      path = ../pyproject.toml;
    }
    {
      name = "uv.lock";
      path = ../uv.lock;
    }
  ];
  tests = ../container/tests;
in
writeShellApplication {
  name = "lx-annotate-image-check";
  # Use the host Podman with its configured user namespaces and helper binaries.
  runtimeInputs = [
    python
    postgresql
  ];
  text = ''
    if [[ $# -gt 0 && "$1" != -* ]]; then
      export LX_NIX_IMAGE="$1"
      shift
    fi
    export LX_NIX_IMAGE="''${LX_NIX_IMAGE:-}"
    if [[ -z "$LX_NIX_IMAGE" ]]; then
      echo "Pass a full loaded image ID or set LX_NIX_IMAGE." >&2
      exit 2
    fi
    unset PYTEST_ADDOPTS PYTEST_PLUGINS DJANGO_SETTINGS_MODULE PYTHONHOME
    export PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 PYTHONNOUSERSITE=1 PYTHONDONTWRITEBYTECODE=1 PYTHONSAFEPATH=1
    # Keep pytest-postgresql's Psycopg Python and C components at one version.
    export PYTHONPATH="${python312.pkgs.psycopg}/${python312.sitePackages}:${lx-annotate.dependencyPythonPath}"
    export LD_LIBRARY_PATH="${lx-annotate.runtimeLibraryPath}"
    export LX_IMAGE_SOURCE="${sourceMetadata}"
    export LX_IMAGE_PROFILE="${profile}"
    exec ${python}/bin/python -m pytest -q -p pytest_postgresql.plugin -p no:cacheprovider \
      -c /dev/null --confcutdir=${tests} ${tests}/test_image.py \
      --postgresql-exec=${postgresql}/bin/pg_ctl "$@"
  '';
}
