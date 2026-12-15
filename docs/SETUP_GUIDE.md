# SETUP GUIDE

## On first install you can run these commands

1. git clone --recursive https://github.com/wg-lux/lx-annotate.git
2. direnv allow
4. uv sync
5. python manage.py load_base_db_data --module-version 2.0.0

## Subsequent installs

1. direnv allow
2. uv sync

## Updating the frontend

1. cd frontend
2. direnv allow
3. npm run build

This installs the env dependencies of the frontend, installs the dependencies and runs the typescript compiler.

## Running the server

Start Django and the embedded Streamlit runtime together.

```sh
python manage.py runserver
```

Sign in with a Django session and open the dashboard, or open a saved study and select
**Gespeicherte Studienregeln auswerten**. The ASGI application serves the reports at
`/analytics/` on the same origin. A reverse proxy must forward both HTTP and WebSocket
connections for that prefix to the web process and preserve the external host and scheme.
The Vite development proxy includes this route.

In luxnix production this changes to

https://lx-annotate.local/

Videos need to be placed in

data/import/video_import

pdfs in

data/import/report_import

to start processing.
