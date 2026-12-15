# OpenAPI type generation

Patient and examination browser contracts use local numeric patient IDs. Case
creation sends `patient_examination.patient` as a positive integer; hashes and
`patient_<id>` strings are not route identifiers. Patient, timeline, examination
and cohort responses omit identity hashes. Cohort previews expose `patient_id`
and examination IDs while matching related records by hash only on the server.
Pseudonym generation returns its persistence status without the generated hash.
Consumers and the shared `lx_dtypes` contracts must be upgraded together.
Displayed media names use resource IDs rather than source filenames. The
response guard still rejects identity-hash fields. FHIR export version 2.0 and
selected-case export contract 2.0 use local IDs; study workbook columns are hash-free.

LX-Annotate exposes two independently owned Django Ninja APIs:

- `/endoreg-api/` contains every documented route mounted by
  `endoreg_db.urls`: Django Ninja report routes and Django REST Framework routes.
- `/dtypes-api/` contains terminology, knowledge-base, and report-template routes from `lx_dtypes`.

Run `npm --prefix frontend run typegen` from the repository root to export both
OpenAPI documents offline and regenerate their TypeScript modules. Run
`npm --prefix frontend run typegen:check` in CI to fail when committed schemas or
generated types are stale.

The generated files under `frontend/openapi/` and
`frontend/src/types/generated/` are derived artifacts. Do not edit them by hand.
Frontend code may import `paths`, `operations`, and `components` from the API it
actually calls, keeping terminology contracts separate from persistence
contracts. `frontend/src/types/api/openapi.ts` applies the same recursive
snake-case to camel-case transformation that `axiosInstance.ts` performs at
runtime and exposes application-facing aliases for generated schemas.

The exporter rewrites `openapi-typescript`'s indexed self-reference for the
backend's recursive `JsonValue` schema into an equivalent top-level recursive
alias. This preserves the JSON value contract while avoiding TypeScript error
TS2502 in generated declarations.

The exporter uses Django's test settings for schema introspection only. It does
not start a server, connect to production, or embed deployment secrets. OpenAPI
files are persisted through the project's atomic filesystem wrapper.

The endoreg exporter combines Django Ninja and Django REST Framework schemas.
DRF endpoints without declared serializer metadata are still represented as
operations, but their request or response bodies may be unspecified until the
endpoint declares those contracts explicitly.

The report submission and make-report operations document their request bodies.
The segment frame selector still needs separate payload tests because its POST
and PATCH operations omit `requestBody`.

## Check a local checkout

Run `make test-api-checkout` from the repository root with frontend dependencies
installed. It uses `$HOME/endoreg-db` and `$HOME/lx-data-models` for this command
only. Override `ENDOREG_CHECKOUT` and `DTYPES_CHECKOUT` with absolute paths to
select another compatible pair. Endoreg 1.9.8 requires lx-dtypes 0.9.1.
To run Django against those same sources in a development shell, use
`PYTHONPATH="$HOME/endoreg-db:$HOME/lx-data-models${PYTHONPATH:+:$PYTHONPATH}" python manage.py runserver`.
The normal application environment continues to use its installed packages.

The tests verify both imported API modules, resolve the frontend endpoint
registry, check documented methods against DRF views and Ninja OPTIONS responses,
compare operations and referenced schemas with `openapi/`, and verify generated
frontend snapshots and types. Selected requests run
against temporary PostgreSQL. Local LX-Annotate views outside the shared
schemas and undocumented bodies need their own integration tests.

Review differences before updating snapshots. To accept a change from the
default checkouts, run these commands in the development shell.

```sh
PYTHONPATH="$HOME/endoreg-db:$HOME/lx-data-models${PYTHONPATH:+:$PYTHONPATH}" npm --prefix frontend run typegen
make test-api-checkout
npm --prefix frontend run test:unit -- --run src/api/__tests__
```
