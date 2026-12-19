# Reporting Template & Requirement Sets Page (TemplateRequirementsPage)

## Audience and Purpose

This guide is written for:

- Medical staff (physicians, nurses, documentation staff)
- Clinical trainers
- Product owners and project coordinators

No software engineering background is required.

The goal of this page is simple:

1. Select the correct report template for an examination.
2. Load and manage requirement sets for that case.
3. Prepare the case for the next reporting steps (findings, review, report editor).

---

## Where This Page Is Used

Template selection is part of the reporting workflow shell:

- Shell component: `frontend/src/views/reporting/ReportingShell.vue`
- Setup component: `frontend/src/components/Reporting/ReportingTemplatePicker.vue`
- Setup route: `/reporting/case-setup`
- Legacy route `/reporting/:patient_examination_id/template-requirements` redirects
  to the examination's findings page.

Use **Arbeitsliste** to resume a report. For a new examination, select the
patient, examination and template together. Check the name and date of birth
in the sticky header before editing. The header shows whether changes have
reached the server. Resolve save errors or revision conflicts before switching
patients. **Bilder auswählen** contains video and frame selection.
**Berichtsverwaltung** at `/berichtsverwaltung` handles terminology and report
imports and catalog tags.

Open **Technische Details** and check **Entwurfsdiagnose** for the current
draft state, local revision, conflicting server revision, active terminology
package, read-only status, superseded requests and missing finding labels.
Only the diagnostic JSON omits case identifiers and clinical text. Keep the
surrounding panel private. If a finding shows only a canonical code, verify it
against the terminology package before signing. An unavailable catalog blocks
initialization and requires a separate retry.

## Reviewing suggestions

**Vorgeschlagen** in the findings list shows candidates from saved section
notes and eligible anonymized imported reports for this examination. Select a
row to inspect its text span, source and extractor. The current matcher uses
the terminology version's explicit text rules. It has no confidence score.
An empty list says nothing about whether a finding is present or absent.

Use the check mark to add a finding to the draft or the cross to reject it.
Classification choices become available on the saved occurrence. Each choice
requires a separate **Vorschlag übernehmen** action. Review changes in the
draft before signing. **Regelhinweise** are template guidance. A review
decision never completes template, anonymization or segment validation.
Manual documentation remains available if extraction fails.

Use **KI-Modelle laden** in the editor to list available models. The worklist and manual draft workflow do not contact the model service.

**KI-Bericht erstellen** is available in the writing stage. Check the model
label and review the draft against the findings. Generated report text is
excluded from extraction. Do not copy it into section notes as human evidence.

### Model integration and review boundaries

The local EndoReg `patient-examinations/{id}/finding-recommendations/`
endpoint resolves the persisted revision and published template. Offsets are
zero-based Unicode code points with an exclusive end. The UI displays
one-based inclusive positions. Feedback records reference the source digest
and review decision. Keep source text local. A recorded accept requires a
matching saved occurrence before it can count as a confirmed example.

Future text models must identify their version, preserve document identity
and offsets, and restrict candidates to the pinned template. Evaluate score
calibration, negation, conflicting assertions and classification attachment
before enabling learned recommendations. Reserve uncertainty sampling for
a separate annotation workflow. Include only calibrated scored examples,
deduplicate by source revision and exclude generated text. Keep manual
reporting independent of that queue. No training export runs from this
screen. Any future transfer to `lx-ai-core` requires independently verified
anonymization, authorization and provenance for each example.

## Medication And Examination Records

Owner: lx-annotate reporting frontend maintainers.

The reporting shell exposes **Medikation und Laborwerte** at
`/reporting/medication`. Entries use the existing patient medical-ledger API,
which persists canonical EndoReg `PatientMedication` and `PatientLabValue`
rows and associates them with the selected case. `Medication` and `LabValue`
remain the terminology sources; the frontend does not maintain a second ledger.

After saving, follow **Mit Befunden in Untersuchungsfassung übernehmen**.
The examination-record page preserves the selected examination and rejects an
examination outside the selected case. Creating a revision with **Zugeordnete
Medikamente und Laborwerte dieses Falls übernehmen** includes the saved case
records alongside findings through the existing examination-revision API.
This is an explicit snapshot: later medication changes do not alter completed
revisions. The shell also exposes this page as **Untersuchungsfassungen**.

**Entwurf aus gespeicherten Angaben erstellen** needs no manually entered title:
an empty title uses **Untersuchungsfassung**. Reports, video and annotation tracks
remain optional. The examination must belong to the selected authorized open case;
errors remain visible and the action can be retried.

The canonical persistence contracts are EndoReg's `docs/medical_ledger_contract.md`
and `docs/case_graph_persistence.md`.

## Template Discovery And Terminology Versions

Owner: lx-annotate reporting frontend maintainers.

During examination setup, the reporting shell discovers usable report templates
across registered packages, filtered by the selected examination. Choose the
template first, then the exact package/version providing it. Packages without
usable templates and versions that fail to load are shown separately, so staff
do not need to activate every terminology package to inspect its contents.

A concept-only terminology package does not necessarily ship a report template.
A template's own version and its containing knowledge-base version are separate
identities; choosing an arbitrary terminology version cannot make a template
compatible with it. Only published templates passing the production readiness
compiler appear as clinical choices. An empty result or load error requires an
explicitly provisioned usable package, rather than a substituted template.

Existing examinations retain their knowledge-base identity. Their template
selector loads templates within that pinned context. To replace the template or
resolve a terminology mismatch, use **Berichtsvorlage ersetzen…** beside
**Berichtsvorlage**, select a published template and its exact package/version,
and confirm **Auswahl übernehmen und überschreiben**. This explicitly updates
the existing examination's terminology binding; it does not change the registry
default or historical reports. Cancellation leaves the draft and binding intact.
The action checks the examination context and draft revision before updating the
binding. Backend errors remain visible. If preparation fails after the binding
was saved, the message explicitly reports that partial result; retry preparation
before continuing. The binding update and draft save use separate API requests.

Template replacement retains the clinical findings (including medication
findings) and indication selections, while resetting section notes, generated
text, and the active historical report association. Review the retained entries
against the new terminology before finalizing. Generated report text includes
findings outside the template's assigned sections under **Weitere Befunde**, so
switching templates does not hide those clinical entries.

Selected indications follow the template. A section that declares the canonical
`indication` field (source `patient_examination`, as the shipped DGVS template
does) renders them in that section under the field's label. Only a template
without that field receives the standalone **Indikationen** section. The
builder's **Patienteninfo** preset includes this field, matching the
`lx_dtypes` builder default; remove it there to keep the standalone section.

A section with `section_kind: medications` that declares the `medications`
field (source `patient`, as in the shared `report_medications` package) shows
the patient's active medication list from the medical-ledger API in the report
editor and renders it in that section of the generated text, next to the
section's examination medication findings. The list is read-only context: it
is not copied into examination findings, and inactive entries are omitted. If
the ledger cannot be loaded, the editor shows an error with a retry action and
the generated text omits the list rather than stating that no medication
exists. Templates without this section do not request the ledger.

In `ReportTemplateBuilderPage`, the **Medikation** section preset adds that
section once per template. It is a reference to the shared `report_medications`
section, which owns its field and findings, so the builder offers nothing to
edit and the package preview adds `report_medications` to the dependencies
automatically. Saving into an installed module requires that module's
`config.yaml` to declare the same dependency. The section kind and the builder
preset both require an `lx-dtypes` release that contains them; an older
installed release rejects the preset with a visible validation error.
Separately recorded medical-ledger medication and laboratory rows still follow
the explicit examination-revision snapshot workflow described above.

Discovery does not change the active terminology registry. The read contract is `GET /dtypes-api/terminology/report-templates`;
template loading continues to use exact module/version routes.

Standalone study setup documents describe datasets, cohorts and analyses. They
are distinct from both report templates and clinical terminology. Their resource
contracts are recorded in `lx-data-models/lx_dtypes/data/definitions.yml`; current
study documents live under `data/study_metadata`, reporting records under
`data/report_templates`, and concepts under `data/terminology`.

## Publication And Runtime Visibility

The template builder runs inside `ReportingShell` and uses the shell's active
knowledge-base module. Saving a template creates a draft; it does not make the
template available for clinical reporting. Publication remains a separate,
authorized action and succeeds only after the backend readiness compiler reports
that the template can be published.

After a successful publish or unpublish action, the builder notifies the shell.
The shell then reloads the published templates for the active module and current
examination. Normal reporting routes continue to receive only templates whose
lifecycle is `published` and whose production readiness is valid. If a template
used by an existing draft is unpublished, the draft is retained but cannot be
treated as verified against an available production template.

Templates shipped inside the `lx-dtypes` wheel are immutable release content.
They are published through the protected package release workflow, not by
writing into `site-packages` at runtime. To author or change lifecycle state,
first import an editable terminology bundle so the API can resolve one explicit,
writable module root and version.

## Authoring A Portable Report-Template Package

In `ReportTemplateBuilderPage`, construct sections and findings in the draft editor.
Enable a finding rule to require its presence, forbid it, or make classifications
conditional. For `in` and `not_in`, enter one canonical choice identifier per line.
Requirement chips can be removed. Keep conditionally required classifications optional
in the finding's unconditional classification list.

The **Berichtsvorlagenpaket und config.yaml** panel accepts a new package name, its version,
and additional dependencies. The source terminology module is always included.
**Paketdateien erzeugen** renders `config.yaml`, `report_templates.yml`, and
`validators.yml` using the backend's shared record builder. Inspect those previews,
then download the ZIP. Changing the draft invalidates the preview and download.

The ZIP contains a directory matching the package name. Its manifest selects both
record files and its template selects the generated validator names. Dependencies
are referenced, not bundled; provide their intended releases when registering the
package. This is a draft export, not a coverage or publication approval. It neither
changes installed package configuration nor registers, selects, or publishes a package.
The authoring contract follows lx-data-models' `docs/guides/report-template-authoring.md`.
The export endpoint requires the existing `report_template:write` capability.

## Examination And Indication Resolution Contract

The reporting shell owns the active patient-examination context. It passes the
canonical examination name to nested reporting pages while the reporting flow
store retains the patient-examination ID and, when available, the numeric
examination concept ID.

Frontend pages must resolve that identity through
`reportingExaminationResolution.ts`. They must not independently select the
first examination with a similar label. Resolution is valid only when one of
these conditions holds:

- the stored examination ID exists and its canonical name agrees with the
  patient-examination payload; or
- no ID is stored and the canonical name identifies exactly one examination in
  the loaded catalog.

Missing IDs, missing names, duplicate canonical names, and ID/name
contradictions are visible workflow errors. These states must not trigger a
broader indication, finding, or report-template query.

API indication payloads enter the frontend through
`reportingIndicationContract.ts`. This boundary separately normalizes:

- persisted indication selections used by the reporting flow; and
- indication and indication-choice options displayed by the report editor.

An indication-choice row is never treated as an indication node. The report
editor loads options for the resolved examination ID and patient-examination
ID, while report-template discovery uses the same resolved canonical
examination name. This shared resolution path keeps colonoscopy findings,
indications, and report templates in one coherent clinical context.

---

## What You See on the Page

The page has two main blocks.

### 1. Template Selection

This block lets you:

- Choose a published template and its providing package/version during setup
- See the current examination
- Load templates for that examination
- Select one template from the dropdown
- See a summary of sections and validator counts

The installed catalog includes reporting packages such as `dgvs_reporting`,
`mst_3_0`, `star_upper_gi`, and retained `coloreg` versions. Actual choices depend
on registration, examination, publication and readiness. The source-only
`report_template_examples` resources are not automatically registered by current
catalog hydration.

### 2. Template & Requirement Sets

This block lets you:

- View the current `patient_examination_id`
- View the active lookup token
- Load lookup status
- Select or deselect requirement sets
- Trigger recomputation
- Review suggested actions from lookup logic

---

## Why Requirement Sets Matter (Clinical View)

Think of requirement sets as structured checklists derived from:

- Examination context
- Selected template
- Existing findings
- Rule logic in the backend

If sets are missing, downstream steps can be incomplete, and the final report quality may be lower.

---

## Typical Step-by-Step Workflow

Use this sequence for training sessions.

1. Open a reporting case via deep link, for example:
   `/reporting/<patient_examination_id>/template-requirements`
2. Confirm the displayed `PatientExamination-ID` is correct.
3. For a new examination, choose the intended template in **Case Setup**.
4. Choose its exact providing package/version before creating the examination.
5. For an existing examination, select a template within its pinned context.
6. In **Template & Requirement Sets**, verify that requirement sets are shown.
7. Select relevant sets (switches on the right side).
8. Click recompute if needed.
9. Continue to next workflow pages (Findings, Requirements Review, Report Editor).

---

## Full Reporting Flow (All Steps)

The reporting process is designed as a sequence inside `ReportingShell`.

### Step 0: Worklist

- Route: `/reporting`
- Main goal: Start a new report or resume an existing one.
- Typical actions:

1. Filter by status (`draft`, `final`, or all).
2. Open an existing case.
3. Or click **Start new report** to begin a new case.

### Step 1: Case Setup

- Route: `/reporting/case-setup`
- Main goal: Create a valid case context.
- Typical actions:

1. Select patient.
2. Select examination.
3. Choose a report template and its providing package/version, then start the
   patient examination and lookup session.
4. Confirm that both fields are populated:
   `PatientExamination-ID` and `Lookup-Token`.

Without this step, later pages cannot calculate requirement logic reliably.

#### Medication assignment and navigation context

The reporting workflow menu exposes **Fallanlage** and **Medikation und
Laborwerte**. Medication assignment opens `/reporting/medication` for the selected
patient and persisted case; select a case first to enable this link. Medication
and laboratory records remain associated with that case.

Reporting links carry `patient_id`, `case_id`, and `patient_examination_id` when
available. The examination ID identifies a persisted patient examination, not an
examination type. Pages without an examination in their path restore the active
examination from this query or the existing authenticated reporting session.
The medication page's return link preserves these identifiers.

Video annotation passes the selected video's linked patient examination into
case setup. Videos without a linked examination open case resolution with their
file ID and media type. Anonymization validation also passes this media identity
into case resolution. Return links identify the originating media; navigating
does not itself create or change a persisted media assignment.
Unsubmitted patient edits and examination selections in anonymization validation
are kept in its media-scoped draft when opening reporting, just as when opening
correction. They are restored on return and still require explicit validation.

### Step 2: Template & Requirement Sets

- Route: `/reporting/<patient_examination_id>/template-requirements`
- Main goal: Align template structure and requirement logic for this case.
- Typical actions:

1. Load templates for the selected examination.
2. Select a template.
3. Load lookup state.
4. Select requirement sets.
5. Recompute if needed.

This step controls what should be documented in later steps.

### Step 3: Findings Capture

- Route: `/reporting/<patient_examination_id>/findings`
- Main goal: Enter clinical findings and their classifications.
- Typical actions:

1. Add findings to the case.
2. Set or update classifications.
3. Recompute lookup after important changes.
4. Review available findings from lookup.

For clinical documentation quality, this is one of the most important steps.

### Step 4: Requirements Review

- Route: `/reporting/<patient_examination_id>/requirements-review`
- Main goal: Check unmet requirements and suggested actions.
- Typical actions:

1. Load lookup hints.
2. Review unmet requirement sets.
3. Review advisory recommendations.
4. If needed, return to Findings or Template/Requirement Sets and adjust.

Important: This page is advisory; it supports decision-making but does not replace medical judgement.

### Step 5: Report Editor

- Route: `/reporting/<patient_examination_id>/report-editor`
- Main goal: Produce and save the report text/content.
- Typical actions:

1. Confirm template context.
2. Fill section notes (draft text per section).
3. Set indication rows when needed.
4. Save as `draft` during work-in-progress.
5. Save as `final` when complete.

The editor creates/updates structured report submissions linked to the case.

### Step 6: Segment/Frame Selector (Optional)

- Route: `/reporting/<patient_examination_id>/frame-selector`
- Main goal: Select representative frames for segments and optionally link findings.
From a linked video with both anonymization and segment review completed, select a
saved segment on the timeline and choose **Segmentbild für den Bericht auswählen**.
The selector matches the `video` and `segment` query parameters against the
examination's eligible segments. If the requested target is unavailable, choose a
segment explicitly. Other examination images load on demand for direct video links.

1. Inspect the proposed or saved image. Step by one or five frames, or enter a
   frame number and choose **Vorschau anzeigen**. Browsing does not save a frame.
   The preview uses the processed stream and displays the returned timestamp.
2. Choose a saved finding and select **Bild mit Befund verknüpfen** to save the
   verified preview with that finding. The selector checks the returned frame and
   finding association before confirming success.
3. To save a representative frame directly, use **Bild speichern** or
   **Zufallsbild speichern**. **Auswahl löschen** clears the saved selection.

Linking evidence does not change the separate PDF image selection.

### Step 7: Finalization / Artifacts

- Route: `/reporting/<patient_examination_id>/finalized`
- Main goal: Access final outputs and verify traceability.
- Typical actions:

1. Load latest finalized report state.
2. Open/download PDF artifact.
3. Open patient timeline.
4. Verify status, version, and document type.

---

## Related Specialized Guides

For detailed operational instructions, continue with:

- [Segment Annotation Workflow](segment-annotation-workflow.md)
- [Anonymization Validation and Correction Workflow](anonymization-validation-correction-workflow.md)

---

## Quick Practical Path for Clinical Documentation

If the primary objective is to document findings quickly and safely:

1. Complete **Case Setup**.
2. In **Template & Requirement Sets**, select the matching template and requirement sets.
3. In **Findings Capture**, add findings and classifications.
4. Use **Requirements Review** to catch missing documentation.
5. Complete **Report Editor** and save as draft/final.
6. Confirm output in **Finalization**.

---

## Deep Link Behavior

When this page is opened with `:patient_examination_id` in the route:

1. The page uses that ID as the active case context.
2. It fetches patient examination details.
3. It attempts to initialize a lookup session if no token exists.
4. It loads lookup data automatically.

This reduces manual setup and makes training demos reliable.

---

## Field and Button Reference

### Template Block

- `Terminology package and version`: Exact source identity providing the template.
- `Examination`: Current case examination (read-only).
- `Template`: Select template for this case.
- `Templates for examination load`: Refreshes available templates.

### Requirement Set Block

- `PatientExamination-ID`: Current case identifier.
- `Lookup-Token`: Active lookup session identifier.
- `Refresh`: Reload full lookup state.
- `Load parts`: Reload selected lookup fields.
- `Recompute`: Re-run requirement logic with current selections.
- Requirement set switches: Enable/disable each requirement set.

---

## Developer Mapping: Requirement Objects to `lx_dtypes` Validators

The new `base_api` requirement routes are derived from `lx_dtypes` report templates and validator runtime execution.

Source implementation:

- `lx-data-models/lx_dtypes/django/api/main.py`

### 1. `GET /base_api/requirement-sets`

Each returned requirement set maps to one `report_template`.

Mapping:

- `requirement_set.id` -> 1-based index over `sorted(kb.report_template.keys())`
- `requirement_set.name` -> `report_template.name`
- `requirement_set.template_name` -> `report_template.name`
- `requirement_set.type` -> `report_template.examination`
- `requirement_set.module_name` -> selected module (default `report_template_examples`)
- `requirement_set.requirements[]` -> flattened validators attached to the template

Nested requirement object mapping:

- `requirements[i].id` -> 1-based local index within the requirement set
- `requirements[i].name` -> validator name
- `requirements[i].kind`:
  - `findings_validator` if from `template.validators.findings_validators`
  - `examination_validator` if from `template.validators.examination_validators`

Important:

- These IDs are API-generated projection IDs, not database IDs.
- They are deterministic for a given module content/order, but can change if template names or validator ordering changes.

### 2. `GET /base_api/requirement-sets/{id}`

This returns the same projected object as above, selected by projected `id`.

### 3. `POST /base_api/evaluate-requirement-set`

Accepted selector fields:

- `requirement_set_id`
- `requirement_set_ids`
- `requirementSetIds` (legacy camelCase compatibility)

Evaluation input mapping:

- `reported_findings` (or fallback `findings`) is passed to:
  - `kb.evaluate_report_template_validators(template_name, reported_findings=...)`

Output mapping per validator execution:

- `result.requirement_set_id` -> projected requirement set id
- `result.requirement_set_name` -> template name
- `result.requirement_name` -> validator execution `name`
- `result.met` -> validator execution `ok`
- `result.status` -> `PASSED` / `FAILED`
- `result.details` -> compact message from validator issues
- `result.validator_result` -> full runtime validator execution object

Compatibility notes:

- `patient_examination_id` is retained in request/response meta for frontend compatibility.
- Requirement evaluation for these `base_api` routes no longer depends on `endoreg_db` requirement models/services.

---

## Common Problems and Practical Fixes

### Problem: "No templates found for colonoscopy"

Possible causes:

- No template exists for examination `colonoscopy` in selected module.
- Wrong module selected.

What to do:

1. In examination setup, inspect the template catalog for the examination.
2. Choose a package/version that lists the intended published template.
3. Review any package load error. If none provides a usable template, ask the
   terminology administrator to provision an approved reporting package.

### Problem: "0 set(s)" and "No requirement sets found"

Possible causes:

- No lookup token exists yet.
- Lookup session expired.
- Case was opened without valid `patient_examination_id`.
- Backend rule engine returned no sets for current data.

What to do:

1. Verify `PatientExamination-ID` is present.
2. Check that `Lookup-Token` is present.
3. Use refresh/recompute.
4. If still empty, return to case setup and reinitialize lookup.

### Problem: Mismatch warning between route parameter and stored case

Meaning:

- The URL case ID and locally stored flow state refer to different cases.

What to do:

1. Reload the intended deep-link URL.
2. Avoid using stale browser tabs from older cases.

---

## Training Checklist (For Clinical Onboarding)

Use this checklist when teaching staff.

1. Can the user select the intended case and examination without relying on a numerical ID?
2. Can the user explain the purpose of each reporting step/page?
3. Can the user load templates for the examination?
4. Can the user select the correct template?
5. Can the user understand requirement set status (fulfilled / not fulfilled / unknown)?
6. Can the user toggle a set and recompute?
7. Can the user add findings and update classifications?
8. Can the user use Requirements Review to identify gaps?
9. Can the user save draft/final report in the editor?
10. Can the user verify artifacts in Finalization?

---

## Glossary (Plain Language)

- **Template**: A predefined report structure with sections and expected findings.
- **Requirement set**: A grouped rule/checklist for report completeness.
- **Lookup token**: Session key for requirement calculations.
- **Recompute**: Re-run backend logic after changes.
- **Patient examination**: The concrete clinical case instance used for reporting.

---

## Canonical Language and Progressive Disclosure

Reporting presentation follows the terminology supplied by `lx_dtypes`:

- `name` is the stable graph and API identity and must not be translated locally.
- `name_de` and `name_en` are the canonical user-facing terms. The frontend normalizes them to
  `nameDe` and `nameEn` and selects the requested report language without maintaining a parallel
  clinical terminology map.
- Report-template titles follow the same contract; template-specific title overrides in the frontend
  are not permitted.
- If a localized name is absent, the stable `name` is shown. A guessed translation must not be
  substituted.

The primary reporting viewport keeps case selection, examination selection, template selection,
report language, and the short start guide visible. Primary labels use clinical terms and dates,
not database IDs. Technical case and report references, terminology version, media state, and other
supporting context remain available through collapsed details. Lists are constrained by the active
patient, case, examination, and terminology context before they are rendered.

---

## Related Technical Files (for Admins/Developers)

- `frontend/src/views/reporting/ReportingShell.vue`
- `frontend/src/views/reporting/TemplateRequirementsPage.vue`
- `frontend/src/composables/reporting/useReportTemplates.ts`
- `frontend/src/composables/reporting/useLookupActions.ts`
- `frontend/src/stores/reportingFlowStore.ts`
- `lx-data-models/lx_dtypes/data/definitions.yml`
