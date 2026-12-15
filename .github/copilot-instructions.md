# Copilot Instructions for LX-Annotate

The canonical agent protocol for this repository is [`AGENTS.md`](../AGENTS.md).
Read it before suggesting changes; this file only summarizes the rules that are
most often violated and must not diverge from it.

- Start from the root `structure.yml` and follow its `submodules` manifests.
  Run `python scripts/lint_structure.py` before concluding a change.
- `endoreg_db` (shared clinical models, ingestion, encrypted storage) and
  `lx_dtypes` (knowledge-base and lookup schemas) are installed dependencies,
  not repository submodules. Do not reimplement their behavior here.
- Filesystem mutations use the typed wrappers in
  `endoreg_db.utils.file_operations` with atomic writes and structured logs.
  Never pass encrypted `FileField` artifacts or `field_file.path` to plaintext
  consumers; use the scoped materialization helpers.
- Fail closed: no placeholder secrets, mock data, silent fallbacks, or
  mTLS-to-shared-secret downgrades.
- Feature readiness lives only in `feature-tracking/*.yml`; see
  `feature-tracking/README.md`. Documentation or a passing build is not
  production approval.
- Frontend workflow rules (video status terms, annotator restart, prediction
  segments, lookup contracts) are in
  `docs/guides/frontend-workflow-agent-contracts.md`.
