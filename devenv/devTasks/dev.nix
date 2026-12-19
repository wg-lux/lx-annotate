{ pkgs, lib, ... }:
let
  # Use the same PostgreSQL major version as the devenv process.
  run = command: ''
    set -euo pipefail
    cd "$DEVENV_ROOT"
    export PATH="${lib.makeBinPath [ pkgs.postgresql_16 pkgs.redis ]}:$PATH"
    exec ${lib.getExe pkgs.uv} run --no-sync python scripts/dev_setup.py ${command}
  '';
in
{
  "dev:setup" = {
    description = "Prepare credentials, database, catalogue and frontend for local development";
    after = [ "vue:build" ];
    exec = run "setup";
  };
  "dev:start" = {
    description = "Set up and run the local stack without login on 127.0.0.1";
    after = [ "vue:build" ];
    exec = run "start";
  };
}
