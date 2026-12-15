# Governed terminology delivery

Terminology shown by the reporting frontend is a deployed, versioned artifact.
It is not loaded from a developer checkout. The only runtime selection source
is the registry resolved by `lx_dtypes.terminology.terminology_loader` from
the application's `TERMINOLOGY_ROOT` setting.

<a id="publish-a-cohorts-dropdown-choices"></a>

## Publish a cohort's dropdown choices

### Which change am I making?

| Change | Where to edit | Who makes the change | How to verify |
| --- | --- | --- | --- |
| Reword a label across sites | Apply the same [site pin](https://github.com/wg-lux/luxnix/blob/main/docs/guides/lx-package-channel.md#override-the-shared-study-vocabulary-locally) at each deployment. | Site administrator | Check the default wording before cohort assignment on each site. Confirm the stored identifier is unchanged. |
| Change choices for one cohort | Edit [`study_metadata.vocabulary`](https://github.com/wg-lux/lx-data-models/blob/main/docs/guides/study-metadata.md#study-vocabulary) in that cohort's definition. | Authorized cohort owner. Publication requires the superuser who owns the cohort. | Compare the cohort's dropdown with the site default and check the saved value. |
| Add a clinical concept | Author a [terminology package](https://github.com/wg-lux/lx-data-models/blob/main/docs/guides/dtypes-package-structure.md). A vocabulary label cannot create or redefine a concept. | Package author and authorized terminology administrator | Validate the package and check the examination, finding and classification together in the intended version. |
| Add a database row such as a gender | Use the [Endoreg-DB reference import](https://github.com/wg-lux/endoreg-db/blob/main/docs/wiki/dataloader_yaml_authoring.md#reference-provisioning-layers). | Authorized site administrator | Check that the identifier resolves to exactly one local row and appears in the cohort's gender choices. |

The [Endoreg-DB loader guide](https://github.com/wg-lux/endoreg-db/blob/main/docs/wiki/dataloader_yaml_authoring.md)
maps dropdowns to their sources. The installed wheel supplies the baseline
in `lx_dtypes/data/vocabularies/form_choices/`. A site pin supplies defaults for all
users, including before assignment. The cohort's own edits apply last.

### Deliver a shared baseline to several sites

For public, patient-free inputs, a site administrator can use the
[LuxNix fleet terminology procedure](https://github.com/wg-lux/luxnix/blob/main/docs/guides/lx-package-channel.md#release-public-terminology-across-sites).
Enroll the intended sites once and review the complete input directory
before planning. Planning places its contents in the world-readable Nix
store. Include `site.yml` to retain a site override. Omitting it restores
wheel defaults. Each package directory must include its dependencies.

From the LuxNix controller checkout, run `devenv shell luxnix-release terminology plan`.
Check each destination, package identity and vocabulary digest. Apply the
reviewed plan as described in the linked procedure. The web service restarts
on changed hosts. Check the per-host receipts, the default label before
assignment and the identifier submitted when saving. The release registers
packages while preserving the active clinical selection. Use Settings for
authorized selection and migration review. Replaying a retained release
preserves historical registrations and cohort pins.

### Example – rename the final report for one cohort and publish to one peer

1. **Check the two systems.** Follow the [LuxNix VPN publication guide](https://github.com/wg-lux/luxnix/blob/main/docs/guides/lx-package-channel.md#publish-a-saved-studys-vocabulary-to-vpn-peers).
   Use compatible releases and apply their Endoreg-DB migrations on both
   participants, including `0132_study_vocabulary_publication` and the subsequent
   migration review changes. The sender needs a source node, client certificate,
   private key, CA and node credential. The receiver must explicitly trust the
   publisher. Browser remote access grants no publication rights.
2. **Change only the German label.** In the chosen cohort's
   `study_metadata.vocabulary.document_type` entry for `report_final`, set
   `de` to **Studienabschlussbericht**. Keep `value` as `report_final`.
   Follow the [cohort override example](https://github.com/wg-lux/lx-data-models/blob/main/docs/guides/study-metadata.md#applying-overrides)
   and save the definition on the publishing system. For a new setup, use the
   [study setup import](#study-setup-boundary). Check that the cohort's German
   PDF dropdown shows **Studienabschlussbericht** while other cohorts still
   inherit their own defaults.
3. **Select the saved cohort.** As its superuser owner, open **Studie und
   Kohorte vorbereiten**, choose it under **Gespeicherte Kohorte** and save
   any outstanding changes with **Kohorte speichern**. Open **Auswahllisten
   veröffentlichen …**. Clear **Alle erreichbaren konfigurierten Systeme**
   and tick only the intended peer. Leaving the box checked targets all
   configured peers.
4. **Review and send.** Check the target name, then choose **Auswahllisten
   veröffentlichen auf den ausgewählten Systemen**. If the action says
   **Auswahllisten zurücksetzen**, stop and check the saved definition. An
   empty override set restores inherited choices on compatible receivers.
5. **Confirm the result.** Find the peer's name followed by **Übernommen**
   and check **Prüfsumme der Auswahllisten**. This confirms the revision and
   checksum. On the peer, verify the German wording in the same cohort and
   confirm that saving still submits `report_final`.

### If a peer has not confirmed the change

- **Empfangen, wartet auf die passende Kohorte** means the peer retained the
  revision. Exchange the matching study and cohort with their original UUIDs.
  A matching name or local database ID is insufficient.
- **Lokale Prüfung erforderlich** means a conflict is awaiting a decision
  before acceptance. On the receiver, the authorized local owner or
  administrator opens **Offene Terminologiekonflikte und Nachbearbeitung**
  (`/studies/migration`), selects **Änderungen prüfen** and reviews the effects
  on other studies and clinical records. Choose the appropriate local decision
  for each conflict, select **Entscheidungen prüfen**, check the summary and
  required confirmations, then select **Verbindlich anwenden**. Complete any
  outstanding corrections.
- **Lokal abgelehnt** means the receiver declined the change and kept its
  local data. Review the reason with the recipient before proposing a revision.
- For **Nicht erreichbar** or **Fehlgeschlagen**, investigate connectivity,
  peer credentials, publisher ownership, baseline versions and site pins.

After the receiver accepts the change, resend the same revision to that peer and
check for **Übernommen**. Replaying a revision is safe. To change or roll back
centrally managed wording, save a new revision on the publisher.

Only vocabulary overrides and protocol metadata travel in this request. Keep
patient details out of labels and aliases. The receiver verifies the digest
of the fully merged choices and applies the latest matching receipt when the
cohort is read. Local rows and permissions still determine which choices a user
can select. The original YAML snapshot stays intact for export.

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
   its exact identity; importing never changes the active selection. A failed
   package is reported by name and does not stop the remaining packages.
   Activation is a separate administrator step (_Terminologie laden_), see
   [package kinds](package-kinds.md) for which kind to activate.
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

1. **Create the package.** Use `lx_dtypes.packages.create_package` with the
   core models for concepts or reporting records. Report packages reference
   concept packages through `depends_on`. See **Create, load, and validate from Python**
   in the [package structure guide](https://github.com/wg-lux/lx-data-models/blob/main/docs/guides/dtypes-package-structure.md).
2. **Validate the graph and ledger examples.** Call
   `validate_package(manifest, examinations=examples)`. Pass `template_name`
   to test a particular report template. Check `ok` and each examination's
   issues. Without examples, the ledger requirements remain untested.
   Validation and runtime loading share the same core graph and ledger contracts.
3. **Export a ZIP.** Run `export_package(manifest, archive)` to create the
   validated archive including dependencies. Authoring leaves the deployed
   registry and active selection unchanged.
4. **Import in Settings → Terminology.** An authorized terminology administrator
   uses **ZIPs lokal/Cloud auswählen** or selects the validated package folders.
   Check the individual import results and confirm the exact module and version
   appear under **Terminologiepaket**.
5. **Select the exact version.** For reporting, choose the [report-template
   package](package-kinds.md) and select **Terminologie laden**. If activation
   reports a conflict, review it at `/studies/migration` and retry activation
   after resolution. For study terminology requirements, inclusion references
   and analysis definitions, select the exact registered identity. Import and
   activate editor ZIPs in Settings before adding references to a new package.
   Blank references inherit the active package without manual version entry.
   Changing the active package preserves existing study pins. Unavailable
   historical identities are labelled as unregistered.

### For maintainers

The Python functions `build_package(destination, files)` and
`import_package(archive, destination)` prepare validated authoring folders
without overwriting existing packages. For server-side preparation, the
shared `endoreg_db` command requires matching `lx-dtypes` and `endoreg-db`
releases and uses the host's typed atomic filesystem operations.

Choose **one** of the first two commands to build from a manifest or import a
ZIP. Use the third command to export a manifest as an archive.

```console
python manage.py terminology_packages build /path/to/config.yaml custom_reporting
python manage.py terminology_packages import /path/to/package.zip custom_reporting
python manage.py terminology_packages export /path/to/config.yaml custom_reporting.zip
```

Build and import create a new folder below the runtime terminology root and
refuse an existing destination. Export writes the ZIP below the runtime export
root. Preparation leaves clinical database rows and registry activation
unchanged. Use the authorized import and selection workflow above to make the
package available to report and study consumers.

### Study setup boundary

Patient-free `StudySetupDefinition` YAML belongs in `CONFIG_ROOT`. Keep it out
of `TERMINOLOGY_ROOT`, which holds knowledge-base resources. Study creation and
import validate referenced packages through the same gate. Use
`import_study_setup` with an explicit authorized actor for validation, dry-run
and import. See the [study definition contract](study-definitions.yml) for
permissions, commands and replay behavior.

## Terms used in this guide

| Term | Meaning |
| --- | --- |
| [Package](package-kinds.md) | A versioned collection of records of one kind and references to its dependencies. |
| `module@version` | The exact identity of one package release. |
| Registry | The server's record of available identities, their sources and the active selection. |
| Publication receipt | The receiver's record of a cohort vocabulary revision and its digest. |
| [Reference catalogue](https://github.com/wg-lux/endoreg-db/blob/main/docs/wiki/dataloader_yaml_authoring.md#reference-provisioning-layers) | Versioned reference data used to provision local database rows. |
| [Deployment lock file](https://github.com/wg-lux/endoreg-db/blob/main/docs/wiki/dataloader_yaml_authoring.md#validate-review-apply) | The reviewed record of resolved content for `setup_deployment`. |
| [Vocabulary layer](https://github.com/wg-lux/lx-data-models/blob/main/docs/guides/study-metadata.md#study-vocabulary) | One source of dropdown choices, applied in order from wheel baseline to site pin to cohort edits. |
| Cohort override | An edit to an inherited choice for one cohort, such as a different German label. |
