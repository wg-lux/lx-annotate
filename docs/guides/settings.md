# Development and production settings

`DJANGO_SETTINGS_MODULE` selects the Django settings. Set it in the process
environment before starting a command, then restart running processes after
changing it.

| Mode | Value | Use |
| --- | --- | --- |
| Development | `lx_annotate.settings.settings_dev` | Local work with synthetic data |
| Production | `lx_annotate.settings.settings_prod` | Deployed services |

Both modules build on `settings_base.py`. Do not select `settings_base`
directly. Pytest selects `settings_test` by itself.

## Use development settings

`devenv shell` selects the development module by default. In any other shell,
set it yourself:

```sh
export DJANGO_SETTINGS_MODULE=lx_annotate.settings.settings_dev
python manage.py check
```

To set up and run everything without Keycloak, use
`devenv tasks run dev:start`. See the [setup guide](../SETUP_GUIDE.md).

Development mode accepts every host and allows all CORS origins.
`ENFORCE_AUTH` controls login:

- **With login (default):** users must sign in and need the right role, as in
  production. Debug mode is off. Set `KEYCLOAK_BASE_URL` and `KEYCLOAK_REALM`
  for your server, and provide the client secret through
  `DJANGO_KEYCLOAK_CLIENT_SECRET_FILE`.
- **Without login:** `ENFORCE_AUTH=0` opens the API and turns debug mode on.
  `dev:start` does this for you and listens only on `127.0.0.1`. Use synthetic
  data only.

An empty or misspelled value stops startup.

## Use production settings

On a deployed host, the installed `lx-annotate-*` commands select the
production module unless `DJANGO_SETTINGS_MODULE` is already set.
Set both values in the service environment to make the mode explicit:

```sh
DJANGO_SETTINGS_MODULE=lx_annotate.settings.settings_prod
DJANGO_ENV=production
```

LuxNix renders the service environment to `/var/lib/lx-annotate/.env.systemd`.
Change values through the host configuration, because direct edits can be
overwritten.

Startup stops if a required value is missing:

- `LX_RUNTIME_ROOT`
- `DJANGO_SECRET_KEY_FILE`
- `DJANGO_SALT_FILE` or an approved identity keyring
- `DJANGO_DB_PASSWORD_FILE`
- `DJANGO_KEYCLOAK_CLIENT_SECRET_FILE`
- `DJANGO_ALLOWED_HOSTS`
- `DJANGO_CSRF_TRUSTED_ORIGINS`
- `DJANGO_CORS_ALLOWED_ORIGINS`

Reuse the established identity salt. Never generate a replacement for an
existing installation. `ENFORCE_AUTH` and `OIDC_VERIFY_SSL` must stay enabled,
and Keycloak endpoints must use HTTPS.

Leave `DJANGO_DEBUG` unset or `False` in production. It does not enable debug
mode there. Production also refuses to start with the built-in development
signing key.

See the [runtime contract](wheel-deployment.md#settings-and-secretspec) for
accepted variable names and formats, and the
[deployment strategy](deployment-strategy.md) before changing a host.

## Check which module is active

Run this in the same environment as the process you are checking:

```sh
python manage.py shell -c "from django.conf import settings; print(settings.SETTINGS_MODULE)"
```

For an installed application, replace `python manage.py` with
`lx-annotate-manage`.

## How the module is chosen

| Command | Module when `DJANGO_SETTINGS_MODULE` is unset |
| --- | --- |
| `python manage.py runserver` | Development, or production if `DJANGO_ENV=production` |
| Other `python manage.py` commands | Production |
| Installed `lx-annotate-*` application commands, ASGI and Celery | Production |

Otherwise the variable decides, with one exception. `manage.py runserver`
replaces the production module with the development module. To run it with
production settings, also set `DJANGO_ENV=production` or
`LX_ANNOTATE_RUNSERVER_USE_PROD=1`. Use this only for local checks, because
`runserver` is not a production server.

To override the module for one command, add
`--settings=lx_annotate.settings.settings_prod`.

## Environment files

Setting `DJANGO_SETTINGS_MODULE` inside an environment file does not switch
Django by itself. The module is chosen before Django reads the file. It works
only if systemd, the shell or another launcher loads the file first.

The active module decides which file Django looks for. It uses the first one
that exists:

- **Development:** `.env` in the repository, then `$LX_RUNTIME_ROOT/.env`.
- **Production:** `.env.systemd` next to the runtime root if that directory is
  named `data`, then inside the runtime root, then in the repository.

Values in this file can take precedence over shell variables. If a setting
seems to be ignored, check the file for an old entry.
