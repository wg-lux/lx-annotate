{
  writeShellApplication,
  python312,
  nix,
  git,
  podman,
}:
writeShellApplication {
  name = "lx-annotate-image-release";
  runtimeInputs = [
    python312
    nix
    git
    podman
  ];
  text = ''
    unset LD_LIBRARY_PATH PYTHONPATH
    exec python ${../scripts/image-release.py} "$@"
  '';
}
