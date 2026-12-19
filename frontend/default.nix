{ lib
, buildNpmPackage
, nodejs_22 ? null
, rustc
, lld
}:

buildNpmPackage rec {
  pname = "lx-annotate-frontend";
  version = "1.9.6";

  src = ./.;

# TODO: On npm deps change, run "make package" once with npmDepsHash = lib.fakeHash; 
# then replace lib.fakeHash with the returned "hash in quotes". You can find the hash in the section of the error message:
# specified: the SHA-AA... default
# (fake) got (your real hash)
# Replace lib.fakeHash with the returned hash in default.nix
  npmDepsHash = "sha256-L51rAVdw1iFkCcGLD56vy5S4L1QiNra2Yf8Yp0J/aKg=";

  # Keep Nix builds on the same Node/npm toolchain as the development shell.
  # The Nix default Node 20 toolchain rejects this lockfile's optional platform
  # packages, while the project-supported Node 22 toolchain accepts them.
  nodejs = nodejs_22;
  nativeBuildInputs = [ rustc ];
  LX_TIMELINE_WASM_LINKER = "${lld}/bin/wasm-ld";

  npmBuildScript = "build";
  doCheck = false;

  installPhase = ''
    # NEVER CHANGE THIS UNLESS YOU KNOW WHAT YOUR DOING: IT IS NEEDED IN WHEEL DEPLOYMENTS
    runHook preInstall

    mkdir -p "$out/dist"

    # Vite is configured to emit to ../staticfiles relative to ./frontend.
    if [ -d ../staticfiles ]; then
      cp -r ../staticfiles/. "$out/dist/"
    elif [ -d staticfiles ]; then
      cp -r staticfiles/. "$out/dist/"
    else
      echo "Expected frontend build output in ../staticfiles or staticfiles" >&2
      exit 1
    fi

    runHook postInstall
  '';

  meta = with lib; {
    description = "Built frontend assets for lx-annotate";
    license = licenses.mit;
  };
}
