# Governed terminology delivery

Terminology shown by the reporting frontend is a deployed, versioned artifact.
It is not loaded from a developer checkout. The only runtime selection source
is the registry resolved by `lx_dtypes.terminology.terminology_loader` from
the application's `TERMINOLOGY_ROOT` setting.

## Delivery path

1. Authors change YAML in `lx-data-models` or an approved terminology editor.
2. The complete knowledge-base graph is schema- and semantically validated.
3. The approved export receives an immutable module name and version.
4. An authorized terminology administrator selects one or more editor ZIPs, a
   package directory, or a directory containing complete package directories
   in _Settings -> Terminology_. ZIPs may come from local
   storage or a cloud location exposed by the operating system's file picker.
5. Folder selections are split at their top-level `config.yaml` files and
   packaged in the browser. Every resulting ZIP is sent sequentially through
   `POST /dtypes-api/terminology/bundles/import`; sequential processing prevents
   concurrent registry updates from overwriting one another.
6. The server validates each extracted artifact before atomically registering
   and activating its exact identity. A failed package is reported by name and
   does not stop the remaining packages. The last successful package is active.
   Validated ZIP contents are retained below
   `<LX_RUNTIME_ROOT>/terminology/terminology-packages`; deployments must
   keep that directory on the encrypted application-data volume.
7. Startup checks report missing or invalid terminology as an operational
   warning. Annotation remains available while terminology-dependent reporting
   shows its setup or error state.
8. The frontend reads the active identity, templates, and findings through
   `/dtypes-api/`. It never receives server filesystem paths.

## Delivery and runtime DAG

The two supported source paths remain distinct until the registry resolver
turns their stable descriptors into validated runtime inputs:

```mermaid
flowchart TD
    authoring["Author or terminology editor"]
    yaml["Versioned knowledge-base YAML"]
    validate["Schema and semantic validation"]
    identity["Immutable module name and version"]

    catalog["Build catalog entry<br/>relative resource root and SHA-256"]
    wheel["Build lx-dtypes wheel"]
    wheelCheck{"Wheel contains catalog and exact YAML bytes?"}
    provider["Provider source<br/>lx_dtypes.builtin and content digest"]

    editorZip["Approved editor ZIP or package directory"]
    importApi["Sequential terminology import API"]
    importCheck{"Extracted bundle identity and graph valid?"}
    filesystem["Filesystem source<br/>deployment-owned input_dirs"]

    registry["Governed registry<br/>active identity and typed source"]
    resolver["lx-dtypes registry resolver"]
    sourceKind{"Source kind"}
    providerResolve["Resolve current wheel resource"]
    filesystemResolve["Resolve explicit deployment path"]
    identityCheck{"Provider, version, config identity,<br/>and content digest match?"}
    load["Load exact knowledge-base graph"]
    api["dtypes API: bundles, templates, findings"]
    frontend["Reporting frontend"]

    buildFail["Fail build or release"]
    importFail["Reject import and preserve registry"]
    runtimeFail["Fail terminology operation explicitly"]

    authoring --> yaml --> validate --> identity
    identity --> catalog --> wheel --> wheelCheck
    wheelCheck -->|yes| provider --> registry
    wheelCheck -->|no| buildFail

    identity --> editorZip --> importApi --> importCheck
    importCheck -->|yes| filesystem --> registry
    importCheck -->|no| importFail

    registry --> resolver --> sourceKind
    sourceKind -->|provider| providerResolve --> identityCheck
    sourceKind -->|filesystem| filesystemResolve --> identityCheck
    identityCheck -->|yes| load --> api --> frontend
    identityCheck -->|no| runtimeFail
```

No edge writes a resolved wheel installation path back into the registry. A
new environment therefore resolves the same provider descriptor against its
own installed wheel and verifies the immutable content again.

The registry must contain the active identity and a typed source descriptor.
Deployment-owned imports use an explicit filesystem source:

```json
{
  "active": {
    "module_name": "gastroenterology_reporting",
    "version": "2026.07.31"
  },
  "modules": {
    "gastroenterology_reporting": {
      "2026.07.31": {
        "sources": [
          {
            "kind": "filesystem",
            "input_dirs": [
              "/var/lib/lx-annotate/data/terminology/gastroenterology_reporting/2026.07.31"
            ]
          }
        ]
      }
    }
  }
}
```

Legacy top-level `input_dirs` entries remain readable for compatibility.
`input_dirs` and the registry path are server-private deployment data. Public
bundle responses expose identities and metadata only.

## Packaged reporting bundles

The installed `lx-dtypes` package provides three selectable reporting bundles:

- `dgvs_reporting` contains DGVS guideline-derived report templates and depends
  on the concept-only `DGVS_Terminology` module.
- `mst_3_0` contains MST 3.0 report templates.
- `star_upper_gi` contains the ESGE STAR Upper GI report templates.

`lx-dtypes` ships these immutable YAML trees and `data/catalog.json` inside its
wheel. The typed `lx_dtypes.knowledge_bases` API resolves a module, exact
knowledge-base version, package-relative resource root, and SHA-256 content
digest. A built-in registry entry persists only that stable identity:

```json
{
  "sources": [
    {
      "kind": "provider",
      "provider": "lx_dtypes.builtin",
      "content_sha256": "<catalog digest>"
    }
  ]
}
```

The resolver obtains the current wheel's installation path at load time and
verifies the catalog digest. An absolute `site-packages`, virtual-environment,
or Nix-store path from an installed wheel must never be persisted. Missing
providers, absent versions, and digest conflicts fail explicitly.

The package's `hydrate_shipped_terminology()` initialization boundary copies
shipped resources into writable runtime storage and registers their filesystem
locations. It preserves existing runtime edits and active selections. Only an
initially empty registry receives the packaged default selection; a populated
registry without an active identity requires explicit selection. Route imports
and reads do not provision storage. LX-Annotate's existing AppConfig initializes
and validates the shared service during normal startup; API tests hydrate it
explicitly through their fixture.

The administrative terminology selector renders registry entries from
`GET /dtypes-api/terminology/bundles`. Clinical template discovery uses
`GET /dtypes-api/terminology/report-templates`, optionally filtered by the
canonical examination name. It lists published, production-ready templates
alongside their exact package versions. Concept-only packages remain visible
as having no usable templates; a failed package load has an explicit error.
One failed version does not hide usable templates from other versions.

During examination setup, choose a report template and then one of the package
versions that actually provides it. Loading still uses the exact selected
module and version; templates are not interchangeable between arbitrary
terminology versions. Existing examinations and drafts retain their pinned
knowledge-base identity. Discovery is read-only and does not activate packages.
Clinical selection changes only the browser's reporting context; it does not
require registry write access. Reopening an examination restores its registered
exact identity. A missing registered version is an error, not permission to use
the registry default. Administrator activation remains a separate operation.

In `lx-data-models`, current resources have distinct ownership:
`data/terminology` contains concepts, `data/report_templates` contains reporting
records and validators, and `data/study_metadata` contains standalone study
setup documents. `data/definitions.yml` records these contracts. Study setup
documents are not knowledge-base record lists or selectable report templates.
Historical release trees preserve their original bytes and may contain older
combined layouts.

## Prohibited runtime overlays

Do not use a checkout path, current working directory,
`LOOKUP_DTYPES_DATA_ROOT`, `LX_DATA_MODELS_ROOT`, a Nix source-tree input, a
browser default, or process-local active state as a clinical runtime source.
The browser may select an exact registered identity; the server still resolves
and validates its governed source on every terminology operation.
There is no public `/base_api/` compatibility mount. The canonical mount is
`/dtypes-api/`.

## Verification and release evidence

Verification is staged. Passing source tests does not prove a packaged
deployment:

1. Run the declared feature verifier exactly as recorded in
   `endoreg-db/feature-tracking/AssistedReportingApiIntegration.yml`.
2. Build the `lx-dtypes` wheel, install it into a clean environment, inspect
   its packaged catalog/YAML, register its provider descriptor, and load the
   intended module/version.
3. Build the matching frontend and Python deployment artifacts.
4. Start the production settings/service profile with the provisioned registry
   and host adapter.
5. Smoke-test `/dtypes-api/terminology/bundles`, the examination finding route,
   and patient-finding reads through the deployed ingress.
6. Record the exact `lx-annotate`, `endoreg_db`, and `lx-dtypes` artifact
   versions and the exact commands and results.

A feature criterion may be marked `verified` only after every acceptance
bullet has evidence. Its assessment note must describe a completed state; any
required work still described as outstanding means the status remains
`in_progress` or `blocked`.

## Failure behavior

Governed wheel deployments run `lx-dtypes-kb-registry bootstrap` as a strict
readiness gate before migrations and service startup. A malformed registry,
invalid packaged catalog entry, digest mismatch, unloadable packaged bundle, or
unresolved active identity blocks rollout and traffic. This boundary has no
best-effort mode.

Terminology-dependent operations fail explicitly; the frontend does not guess
a module or retry against a legacy route. Missing host adapters remain startup
failures. Import, bootstrap migration, and activation use atomic registry
replacement; imports and activation additionally require the configured
terminology write role.

Direct server-side imports from arbitrary cloud URLs are intentionally not
supported. Such an endpoint would require a defined provider, machine identity,
host allowlist, download limits, and audit policy. Until that contract exists,
cloud packages must be selected through the browser/operating-system file
picker so lx-annotate never receives cloud credentials or fetches untrusted
URLs.

## Canonical host integration

LX-Annotate mounts the package API once at `/dtypes-api/` through
`lx_annotate.dtypes_api_urls`. Do not include `lx_dtypes.django.urls` as well:
that adds the package's `/base_api/` prefix. ReportingShell uses the existing
`dtypesApi()` client for bundles, graphs, templates, and terminology editing.

Application runtime paths come from `endoreg_db.utils.paths.get_runtime_paths()`.
Set the absolute `LX_RUNTIME_ROOT` before starting Django; `TERMINOLOGY_ROOT`
is the model's `terminology` directory. The package's terminology service owns
registry and bundle resolution. Report construction and study terminology
requirements use
`lx_dtypes.packages.load_registered_package(module, version=version)`, which
resolves the exact registry identity and applies shared package validation
before use. Historical authoring warnings remain advisory for registered reads;
new package creation and import require the strict authoring gate.
Invalid dependencies or graph references fail before report drafting or study
provisioning. Runtime initialization uses `hydrate_shipped_terminology()`.
Do not reconstruct resource paths or reset Ninja's API registry to change
terminology.

API tests use the existing application URL configuration and `packaged_registry`
fixture. Test settings establish an isolated runtime root before importing
routes, so route callbacks and direct loaders share the same service.

## Custom packages and study definitions

Use `lx_dtypes.packages.create_package` to author concepts or reporting records
from their core models, then validate with `validate_package`. Include ledger
examples when checking report requirements. `export_package(manifest, archive)`
creates a validated ZIP including dependencies. `build_package(destination, files)`
and `import_package(archive, destination)` build checked authoring folders without
overwriting existing packages. These authoring paths do not register or activate
a deployed bundle; use the authorized import API for deployment.
Report packages reference their concept packages through `depends_on`; validation and runtime loading use the
same core graph and ledger contracts. Import the validated ZIP or package
folders through Settings → Terminology, then select the exact module/version
for reporting and study terminology requirements.

Patient-free study setup YAML is a separate `StudySetupDefinition` contract.
Its referenced packages pass the same package validation gate during study
creation and import. Study setup documents remain in `CONFIG_ROOT`; they are
not knowledge-base records and must not be written into `TERMINOLOGY_ROOT`.
The existing `import_study_setup` command supports validate, dry-run, and import
with an explicit authorized actor.

For explicit server-side folder preparation, the shared `endoreg_db` management
command uses the host's typed atomic filesystem operations:

```console
python manage.py terminology_packages build /path/to/config.yaml custom_reporting
python manage.py terminology_packages import /path/to/package.zip custom_reporting
python manage.py terminology_packages export /path/to/config.yaml custom_reporting.zip
```

Build and import are alternatives: each refuses an existing destination. They
publish below the configured runtime terminology root; export publishes below
the runtime export root. Preparation does not activate a registry identity or
import clinical database rows. Use the authorized terminology import/selection
flow to make a package available to report and study consumers. These commands
require the matching `lx-dtypes` and `endoreg-db` package releases containing
the shared package workflow.

Study protocol requirements, inclusion references, and analysis definitions select
exact registered identities from the same Settings terminology registry. New blank
references inherit the active package automatically; no version needs to be typed.
Existing study pins are preserved when the active package changes, including
unavailable historical identities, which are labelled as unregistered. Import and
activate editor ZIPs in Settings before adding references to a new package.
