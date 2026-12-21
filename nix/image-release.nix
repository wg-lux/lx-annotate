{
  writeShellApplication,
  python312,
  nix,
  git,
}:
writeShellApplication {
  name = "lx-annotate-image-release";
  # Use the host Podman with its configured user namespaces and helper binaries.
  runtimeInputs = [
    python312
    nix
    git
  ];
  text = ''
    unset LD_LIBRARY_PATH PYTHONPATH
    exec python ${../scripts/image-release.py} "$@"
  '';
}
