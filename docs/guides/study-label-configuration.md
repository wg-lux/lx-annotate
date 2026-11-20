# Study annotation labels

Study label settings separate canonical label identity from presentation. A label's
`name` and database ID remain unchanged when its display text, color, or position
changes. Existing annotations and prediction classes retain their identities.

## Study settings and YAML defaults

Configure labels in the study metadata editor. The same configuration can be
shipped in `StudyPreset.study_metadata` in a terminology package or in each
cohort's `study_metadata` in a portable study setup document. Existing studies
without `label_presentation` retain their ordinary label catalog.

For example, this metadata fragment configures two existing canonical labels:

```yaml
label_presentation:
  locked: true
  labels:
    - name: low_quality
      display_name: Low image quality
      color: '#D97706'
    - name: polyp
      display_name: Polyp
      color: '#2563EB'
  scopes:
    - name: image_quality
      display_name: Image quality review
      labels: [low_quality]
    - name: lesion_review
      display_name: Lesion review
      labels: [polyp]
```

The ordered `labels` array controls presentation order. Display names and colors
are optional; use explicit display text for clinical wording instead of changing
the canonical name. Colors use six-digit hexadecimal notation. Scope names must
be unique, and each scope references configured labels by canonical name. Scopes
organize work by expertise; they do not assign user roles or grant permissions.

`locked: true` means that only the configured labels may be submitted in that
study context. It does **not** freeze the settings editor. An empty locked list
allows no new labels for that study. An unlocked configuration customizes its
listed labels and retains other available labels.

The shared typed contract validates metadata at persistence and package
boundaries. Study saves and setup imports additionally check that referenced
labels exist in the local database. A package's label references must therefore
be provisioned before importing a study setup that uses them. Setup import does
not create missing canonical labels or silently substitute labels.

## Annotation and reload

Study selection is optional on video and frame annotation screens. Without a
study selection, existing annotation workflows remain available. Selecting a
saved study loads its label catalog; selecting an expertise scope groups the
choices within that catalog. Existing annotations remain visible even when their
labels are outside the selected study's allowed list.

For frame annotation, a selected locked study supplies the label choices instead
of the legacy label-group filter. This avoids an unrelated group hiding the
study's allowed labels. Clearing the study restores the ordinary group workflow.

The catalog endpoint is
`GET /endoreg-api/media/videos/labels/catalog/?study_cohort_id=<cohort-id>`.
Omit the query parameter for the ordinary catalog. Array order is authoritative.
The optional `study_cohort_id` accompanies annotation requests so the server can
check the current saved whitelist, independently of frontend controls. Study
context does not grant access to media or change the existing media permissions.

Reload the catalog after saving changes in study settings. A reload failure must
be visible; it must not silently apply a different study's settings. The study
can be cleared to return to ordinary annotation. This feature controls label
selection for explicit study requests; it does not introduce separate annotation
tracks per study or retroactively relabel existing annotations.

Frame box replacement cannot remove historical boxes outside a locked study's
whitelist. Such a replacement is rejected before any deletion; the existing boxes
remain visible. Clear the optional study selection to edit those boxes under the
ordinary annotation permissions.

## Coordinated installation

This feature requires the matching `lx-dtypes` contracts, `endoreg-db` catalog and
request validation, and `lx-annotate` frontend and study integration. Source edits
alone do not upgrade installed dependencies or deployed hosts. No database
migration is required for the optional configuration stored in the existing
validated study metadata field.
