# Package kinds in lx-annotate

lx-annotate works with four kinds of knowledge-base packages. This guide
explains where each kind appears in the application and what administrators and
users do with it.

- What each kind may contain and how to choose one: lx-data-models,
  `docs/guides/package-kinds.md` (canonical contract).
- What the database does with each kind, deployment roles and projection
  commands: endoreg-db, `docs/package_kinds_host_guide.md`.

## At a glance

| Kind | What it is for | Where it appears in lx-annotate | Who handles it |
| --- | --- | --- | --- |
| `report_templates` | Report structure: templates, sections, report findings and template validators | _Einstellungen → Terminologie_ (activate), case setup template choice, report editor, readiness checks, report export | Terminology administrator activates; clinicians choose templates |
| `terminology` | Shared clinical vocabulary and rules: examinations, findings, classifications, indications, units, validators | Indirectly: findings, classifications and indications in case setup and the report editor come from the report-template package's terminology dependencies | Registered by administrators or deployment; never activated for reporting |
| `application_data` | Host reference data: centers, genders, annotation labels, medications, AI model metadata, staff, sustainability catalogues | Center and gender choices, annotation label sets, medication catalog in the medication ledger, AI model selection | Installed by deployment on the host; not imported for reporting |
| `study` | Study presets that provision a study's centers, labels and examinations | Study pages show the resulting examinations and cohorts | Imported on the host with `import_study_preset` |

Study protocols (_Registerstudien_ page, `StudySetupDefinition` YAML) are not a package
kind. They pin terminology packages by exact module and version through their
terminology requirements.

In **Administration → Studienpakete im Hub-Netzwerk**, administrators can inspect
locally registered study packages and open the package rollout and study ledger
workflows. LuxNix owns the desired package versions per participating site.
The LuxNix guide **LX package channel** describes the inventory declaration and
plan/apply workflow. Cohort setup YAML continues through `import_study_setup`.
The rollout acceptance criteria are tracked in
[`PackagedKnowledgeBaseResources.yml`](../../feature-tracking/PackagedKnowledgeBaseResources.yml).

## Report templates: the only kind you activate

_Einstellungen → Terminologie_ lists every registered package version. Importing a
ZIP or folder only **registers** it; the active selection does not change.
_Terminologie laden_ makes the selected version the active one.

Activate a `report_templates` package. Reporting reads its templates, findings
and validators from the active package and its dependency closure. A
`terminology` or `application_data` package has no templates, so activating one
leaves reporting without templates.

When a clinician starts a new case, the chosen template decides the package:
the new patient examination is pinned to that package's exact module and
version, and the report editor follows that pin. Changing the active package
later does not move existing examinations to another version.

## Terminology: reached through dependencies

Terminology packages are not activated for reporting. They are registered so
that report-template packages can depend on them, and so that the host can
project their clinical concepts into the database. The terminology FHIR export
(_Einstellungen → Terminologie → Als FHIR exportieren_) exports the CodeSystems and
ValueSets of the selected version.

## Application data: installed by deployment

The base catalogue is `endoreg_reference@2.0.0` (requires `lx-dtypes>=0.7.3`).
The application CLI, Make and devenv setup commands select that exact version:

```sh
python manage.py load_base_db_data --module-version 2.0.0
```

Deploy these consumers only with a reviewed backend release that permits that
lx-dtypes version. The currently pinned published `endoreg-db==1.8.9` requires
`lx-dtypes==0.7.1`; its resolver-compatible lock is retained until the coordinated
backend release is available. Do not force a conflicting dependency installation
or silently fall back to the old catalogue.

Its clinical concepts come from its pinned terminology dependencies. Do not mix
this bootstrap with the old 1.0.0 flat-catalogue loaders. Existing clinical
conflicts must be reviewed; setup stops on a failed catalogue import. Historical
1.0.0 reconciliation is a separate, explicitly versioned operation and does not
change the current bootstrap default. Reporting packages keep their own versions.

Application data reaches lx-annotate through the host deployment
(`setup_deployment`, role `reference_packages`), not through the reporting
selector. It must not contain clinical concepts: an application-data package
that does is rejected on import and on registered reads, because it would give
the database two competing definitions of the same concept.

## Studies and table import

Importing a study table (_Registerstudien → Studientabelle importieren_) creates examinations with
the knowledge-base package named in the table mapping, then captures them as
study evidence. Two conditions must hold for this to work:

1. The mapping's package must be the one the study's cohort requires
   (its terminology requirements and inclusion criteria). Examinations recorded
   with another package import successfully but never count for that cohort.
2. The host must have projected the mapping's package with
   `import_clinical_reference_data` (see the endoreg-db guide). Without the
   projection receipt, validation fails before any data is saved.

## Checklist for a new site

1. Deployment installs `application_data` and registers `terminology` and
   `report_templates` packages (endoreg-db guide, steps 1 to 3).
2. The host projects every package that examinations will use
   (`import_clinical_reference_data`).
3. In _Einstellungen → Terminologie_, activate the `report_templates` package used
   for reporting.
4. Import study presets and protocols that build on these packages.

## Known limitations

- The _Einstellungen → Terminologie_ selector lists all package kinds; it does not
  yet filter by `package_kind`. Choose a `report_templates` version when
  activating.
- When study table validation fails because the projection receipt is missing,
  the page shows a generic message. The operator check is step 2 of the
  checklist above.
