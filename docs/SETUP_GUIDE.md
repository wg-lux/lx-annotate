# Local development setup

Use a dedicated checkout and synthetic data. This guide runs development
without a login. If you need a checkout, run

```sh
git clone --recursive https://github.com/wg-lux/lx-annotate.git
cd lx-annotate
```

Run the remaining commands from the repository root.

## Quick start

With Nix and devenv installed, run this from the repository root:

```sh
devenv tasks run dev:start
```

It installs dependencies, builds the frontend, and creates private credentials
and a local PostgreSQL database under `.devenv/state`. It then applies
migrations, loads the catalogue and starts Redis and Django. The first run
takes several minutes. Later runs reuse your credentials and data.

Open <http://127.0.0.1:8000/>. The server has no login, so it listens only on
your machine. Stop everything with Ctrl+C.

To prepare the environment without starting it, run
`devenv tasks run dev:setup`. Then `devenv up` starts the same services with
login required, which needs [Keycloak settings](guides/settings.md#use-development-settings).

The task never replaces existing credentials or databases. It stops with an
explanation if the configured database is not local or a password is missing.
The remaining sections describe the same steps by hand.

## Enter the development shell

With Nix and devenv installed, run `devenv shell`, or use `direnv allow` with
the direnv shell hook enabled. The root shell provides Python 3.12, uv, PostgreSQL
tools, Node.js 22, Rust and the WebAssembly linker. Keep the development and
documentation dependencies when syncing.

```sh
uv sync --locked --extra dev --extra docs
export DJANGO_SETTINGS_MODULE=lx_annotate.settings.settings_dev
export ENFORCE_AUTH=0
```

The development shell enables login by default. `ENFORCE_AUTH=0` opens the API
for local work. See [development settings](guides/settings.md#use-development-settings)
to test with Keycloak instead.

## Configure local credentials and PostgreSQL

Use a private Django signing key of at least 32 random characters and the
password for a dedicated local PostgreSQL role. Set `DJANGO_SECRET_KEY_FILE`
and `DJANGO_DB_PASSWORD_FILE` to absolute paths to separate regular files
owned by your user with mode `0600`. A path alone does not create a credential.

For a new checkout and a new database, create both files once. Skip this
step if you already have credentials.

```sh
export DJANGO_SECRET_KEY_FILE="$PWD/.devenv/state/secrets/django-signing"
export DJANGO_DB_PASSWORD_FILE="$PWD/.devenv/state/secrets/django-db-password"
python - <<'PY'
import os
import secrets
from pathlib import Path
from endoreg_db.utils.file_operations import atomic_write_file

paths = [Path(os.environ[name]) for name in ("DJANGO_SECRET_KEY_FILE", "DJANGO_DB_PASSWORD_FILE")]
if any(path.exists() or path.is_symlink() for path in paths):
    raise SystemExit("Existing credential path. Reuse your files.")
for path in paths:
    atomic_write_file(destination=path, content=[secrets.token_hex(32).encode()],
                      file_mode=0o600, dir_mode=0o700)
PY
```

Check `DJANGO_DB_HOST`, `DJANGO_DB_PORT`, `DJANGO_DB_USER`, `DJANGO_DB_NAME`
and `DJANGO_DB_SSLMODE` before migrating. Entering the shell does not start
PostgreSQL. For an existing local database, use its password file and ensure
the role owns the database. Check for stale values in the repository `.env`.
For Django configuration fields such as the database password file, entries
there take precedence over shell variables.

For a fresh, isolated cluster on the default loopback endpoint, run the
following once. The bootstrap role administers only this disposable cluster.

```sh
export PGDATA="$PWD/.devenv/state/local-postgres"
initdb -D "$PGDATA" -U "$DJANGO_DB_USER" --auth=scram-sha-256 \
  --pwfile="$DJANGO_DB_PASSWORD_FILE" --no-locale -E UTF8
pg_ctl -D "$PGDATA" -l "$PGDATA/server.log" -o "-h 127.0.0.1 -p 5434 -k $PGDATA" start
PGPASSWORD="$(cat "$DJANGO_DB_PASSWORD_FILE")" createdb -h 127.0.0.1 -p 5434 -U "$DJANGO_DB_USER" "$DJANGO_DB_NAME"
```

## Build and initialize the application

Django uses the built Vite manifest in `staticfiles/.vite/manifest.json`.
Rebuild after frontend changes. Run migrations before loading the catalogue.

```sh
npm --prefix frontend ci
npm --prefix frontend run build-only
python manage.py check
python manage.py migrate
python manage.py load_base_db_data --module-version 2.0.0
```

## Run the server

In a new shell, restore the exports above and restart the local cluster with
the same `pg_ctl` command if stopped. Keep the same credentials and data
directory. After pulling changes, repeat the sync, build and migration steps.

```sh
python manage.py runserver 127.0.0.1:8000 --nostatic
```

The `--nostatic` flag lets WhiteNoise serve the built files from `staticfiles/`.
Without it, Daphne intercepts requests for the bundle and returns 404.
Open <http://127.0.0.1:8000/>. Stop Django with Ctrl+C. For the isolated
cluster, use `pg_ctl -D "$PGDATA" stop` when finished.

The development server starts the file watcher. Keep the import folders
under `$LX_RUNTIME_ROOT/import/` free of clinical data. See the
[watcher guide](guides/watcher-scans.md) for intake details.

## Embedded analytics

Sign in with a Django session and open the dashboard, or open a saved study and select
**Gespeicherte Studienregeln auswerten**. The ASGI application serves the reports at
`/analytics/` on the same origin. A reverse proxy must forward both HTTP and WebSocket
connections for that prefix to the web process and preserve the external host and scheme.
The Vite development proxy includes this route.
