# LX release readiness, 18 December 2026

**Do not deploy 1.9.5.** A synthetic user scoped to another center received
sensitive records. A roleless identity's report deletion returned HTTP 200
and the owner subsequently received HTTP 404. Two of four processed PDFs
retained synthetic identifiers. Both wheel installation jobs and the image verification
job failed. LuxNix still defaults to 1.9.4. The candidate is already available
on PyPI. No publication or production action was taken here. All local
evidence comes from synthetic Linux x86-64 rehearsals.

## Compatibility matrix

| LX-Annotate | EndoReg DB | lx-dtypes | Evidence and support boundary |
| --- | --- | --- | --- |
| 1.9.3 | 1.9.8 | 0.9.2 | Historical wheel and HEAD lock. The wheel allows dtypes >=0.8.0. Only the locked tuple is a baseline. |
| 1.9.3 modified | 1.9.9 | 0.9.2 | Workspace only. Incompatible with the published application's exact EndoReg requirement. |
| 1.9.4 | 2.0.0 | 0.9.3 | LuxNix default wheel. Comparison baseline, no claim of current fleet state. |
| 1.9.5 | 2.0.0 | 0.9.3 | Primary candidate. Both clinical packages are exact wheel requirements. Deployment acceptance remains open. |

All three application locks select lx-anonymizer 1.1.6, lx-ai-core 0.0.6
and lx-report-generator 0.1.1. EndoReg 2.0.0 pins the first two and accepts
report-generator >=0.1.1. Its own lock agrees. The candidate uses CPython
3.12.16, Django 6.0.11, Celery 5.6.3, redis-py 6.4.0, uv 0.12.11,
Redis 8.8.4 and the candidate profile's PostgreSQL 18.7, FFmpeg 9.0.2,
Tesseract 5.5.4, Node 22.24.0 and npm 10.9.9. The separate database
restore used PostgreSQL 18.6. Support outside these versions is unverified.

Do not mix the 1.9.3 database package with later clients, substitute the
local lx-data-models 1.9.4 development checkout, or infer native, GPU,
image, hub or multi-center support from standalone checks. SQLite, test
authentication, unverified media, raw outbound transfers, unencrypted
storage and shared-secret-only links where mTLS is required are excluded.

## Verification summary

The tag-matching run selected 144 checks. **143 passed and one failed**
in 548.26 seconds. Two optional source-override checks were deselected
because the environment uses installed EndoReg and dtypes distributions.
The passing checks include the live URL resolver and OpenAPI wire schemas,
TypeScript freshness, electrical timestamps, both migration move suites
and rollback, newer-history and database outage refusal, real Redis
worker loss and visibility, concurrent transfer reconciliation, and
expired client certificate and wrong CA rejection before body disclosure.
These are separate integration checks. They do not prove the full chain.

The packaged watcher test failed during Django setup before watcher startup.
The fixed test string failed EndoReg's identity salt strength check.
The local fixture now creates independent disposable credentials with
`secrets.token_hex(32)` while preserving the database fixture password.
No runtime salt or validator changed. The original opt-in test is skipped
without `WATCHER_ACCEPTANCE_PYTHON`. Require it explicitly in wheel CI.

All 50 focused Vitest checks passed for API prefixes, media workflow,
patient ledger and report export. Three production settings rejection tests
passed for absent, public and blank identity salt inputs. The first corrected
watcher retry exceeded the 90-second subprocess budget during wheel import
verification under sustained swap pressure. The timeout was left intact. A subsequent run reached the invalid root
check. Both EndoReg versions explicitly reject that input with RuntimeError.
The local assertion now requires that exact rejection and the failed path.
The final retry timed out again in the initial wheel import subprocess
(90 seconds, 300.48 seconds overall). **Packaged watcher acceptance remains
open.** Neither the revised rejection assertion nor the final two deferrals
are verified on this candidate. Rerun on an idle host before promotion.

Both trees passed structure lint and tracker validation (62 definitions).
`check deployment_source_hygiene` exited 1 in both. Only documentation was
verified (1/6). Attributable source, immutable runtime, repeatable preflight,
temporary boundary and accepted recovery remain open. No assessment changed.

## Reference workflow and remaining evidence

The 1.9.5 source suite uses the frozen environment with an isolated
PostgreSQL database, synthetic credentials and temporary media. Django test
settings relax authentication. A fixture's approval flag, a successful
upload and a rendered workbook each establish different facts.

| Step | Evidence | Required before promotion |
| --- | --- | --- |
| 1. Deploy | Installed the hash-checked 1.9.5 wheel into a separate environment. | Clean pinned host or guest with encrypted storage, identity continuity, real ingress and a successful service health check. |
| 2. Import | The study API accepted synthetic CSV. Three corrupt spreadsheet formats were rejected. | Trace the same representative MP4 and multi-page report through live intake, duplicate submission and persistence. |
| 3. De-identify and extract | Native CPU decoding succeeded. The generated five-frame MP4 passed watcher integrity checks using a copy-through cleaner and an inline task handoff. | Run the actual models. Inspect every frame, overlay, audio stream, PDF object, text layer, pixel channel and separately extracted text. Reject unaccounted identifiers and incomplete coverage. |
| 4. Verify metadata | The study fixture marks names and dates verified. | Independently compare every populated and missing field against synthetic ground truth, verify correction history and block approval of known leaks. |
| 5. Associate examination | The imported study retained its examination foreign key through restore and replay. | Verify clinician confirmation of the media/report association and denial of ambiguous matches. |
| 6. Annotate | Two professional report submissions linked to one synthetic source preserved author, version, selected evidence and finding differences. | Validate real segment bounds, reviewer permissions and independent anonymization and annotation decisions. |
| 7. Concurrency | Stale worker transitions and stale dataset deletion were refused. | Interrupt real media processing after persistence but before acknowledgement. Require one committed result after retry and no duplicated external effects. |
| 8. Export | lx-dtypes parsed the study workbook and verified report, source UUIDs and clinical findings. | Confirm no identity leakage and deny unapproved exports under production authentication. |
| 9. Restart | Restarted the restored PostgreSQL server. | Restart web, worker, broker and watcher against the same case and verify outstanding operations. |
| 10. Integrity | Compared entire import receipt and collection entry after replay, including source and mapping digests. | Verify authenticated media reads, publication generation, pending jobs and durable audit trail after service restart. |
| 11. Recover | Installed wheel test passed in 320.20 s using a custom-format pg_dump and transactional pg_restore to a second loopback cluster. Compatibility, idempotent replay, dataset identity and one-row export passed. | Restore paired database, encrypted media and separately managed keys on an isolated guest, including wrong-key and corruption denial. |

The additional restore test is in this workspace only. Its elapsed time
includes test setup and teardown. It uses a superuser fixture and the same
synthetic key material across both clusters. It does not measure production
recovery time or exercise key escrow. The prior modified 1.9.3 test run was
interrupted after 23 passes to prioritize the candidate under sustained swap
pressure. No complete comparison suite is claimed for that tree.

### Live service findings

I reviewed the synthetic checks and result files from a separate local
rehearsal in
`/home/admin/release-artifacts/lx-annotate/rehearsal-1.9.5-20261218/results`.
These observations are distinct from the pytest results above. Restrict
access to these files because they contain response details.

* **Cross-center isolation failed.** In `s6_authz-1.9.5.json`, the identity
  scoped to a different center received HTTP 200 and records for a current
  anonymization object and the sensitive-metadata list. Eight negative token
  checks passed, including wrong audience, issuer, signature and expiry.
  Require the API owner to verify effective identity and membership, enforce
  both query and object scope and rerun with positive controls across every
  media and metadata route. These results establish a failed rehearsal gate,
  without establishing the underlying cause or production exposure.
* **Deletion and access controls failed.** The follow-up isolation file
  recorded 17 failed assertions out of 66, including denied-access checks
  for a read-only foreign-center user. A token with no role or center
  received HTTP 200 for deletion and the owner then received HTTP 404.
  This does not establish physical erasure. Block promotion pending
  investigation of authorization, audit receipts, holds and derivative
  state. Retest both permitted and denied operations with separate users.
* **Extraction was incomplete.** Both 1.9.5 media jobs reached completion.
  The synthetic video failed both name comparisons. The PDF failed case
  number and examination date comparisons. The tested PDF passed text,
  OCR and raw-byte/metadata sentinel checks for one input. The first
  clinical check only searched for the word Polyp.
* **Redaction and clinical fidelity failed.** The broader four-report check
  found residual synthetic identifiers in two processed PDFs. All four
  lacked expected phrases for size, morphology and removal method across
  extracted text and OCR. The 1.9.5 approval request for a report with
  residual identifiers returned HTTP 200. Malformed dates and unauthorized
  reviewers were refused. Inspect rendered pages and original evidence
  independently. Quarantine these outputs and block approval and export.
* **Clinical workflow.** The service run recorded correction, approval,
  patient association, separate segment validation, a finding, idempotent
  repeat, HTTP 409 on stale edit, immutable final revision, structured and
  XLSX export. The structured result contained the finding and passed the
  fixture identifier check. An out-of-range segment returned HTTP 500
  instead of a validation error. The selectable findings check for a fixed
  examination ID failed. Confirm the ID, package projection and response
  shape before attributing that failure to the application.
* **Intake and concurrency.** `s1_import-1.9.5.json` recorded MP4 and PDF
  acceptance, reuse on duplicate and rejection of empty, mislabeled and
  unauthorized submissions. In `s7_load-1.9.5.json` two groups of three
  simultaneous submissions each returned one job identity. A non-5xx
  response to corrupt input alone cannot prove safe terminal behavior.
* **Upgrade comparison.** `fp-1.9.3.json` and `fp-1.9.5.json` were
  byte-identical, as was `fp-restored-1.9.3.json`, with SHA-256
  `cf8ceefed6261b266392e0f796f9a50c1dc92eec6d1687515e23d12df10cf331`.
  The comparison covered selected row counts, revisions, segments, patients,
  findings, upload state and ledger counts. Three artifacts had encrypted
  headers and matching ciphertext and plaintext hashes across versions.
  One field was absent in both snapshots. This cannot prove complete
  migration coverage or recoverability. The separate 1.9.3 restore checked
  archive checksums, restored the custom PostgreSQL dump and runtime archive
  and reproduced the fingerprint. The restored 1.9.3 service passed revision,
  processed PDF, playlist, structured export and foreign-center denial checks.
  This does not certify 1.9.5 key recovery.

The following SHA-256 values identify the reviewed 1.9.5 result snapshots.
They are local evidence and may change if the separate rehearsal is rerun.

```text
a6783e2e482cdc776656bb25df6f6aff2498fb04b284d013d576d6b4ae8a7fe2  s1_import-1.9.5.json
79b8e9b880a8ff7e4c5fb445a41e72ff0cdbca539413aa25e85cacb901e62b1c  s2_inspect-1.9.5.json
7a3b6d05e13484bf64b7a2739a4f108dae222c18ec937d8f823f36a15ef17bf9  s2b_reports-1.9.5.json
d79e6b1aec6dfd6473486f0cb9ca14374cb5195848d3423c902999b9e4b2da91  s3_approve-1.9.5-clean-report.json
46739801ed8abdeaf7c60674f9c97dc14af4f5d01bf8b6ba2b3e809647b67b92  s3_approve-1.9.5-leaking-report.json
37f6df4c32eb420fb0e6e5d2b3717be82acda1d2fd663615589940728ad80f5b  s4_workflow-1.9.5.json
08d94f91966919557ed702f46141c2c2dd2b1118694284b2103451145bb4d7f5  s5_findings-1.9.5.json
bf248838a0fb3d6f3bd20312f17283c6906797fe090f8b5cbfc074720b92de87  s6_authz-1.9.5.json
befc9dc1bea99148ad6cf8dacd1c3652f0665ff4fd459407d1453b7e28756062  s6b_isolation-1.9.5.json
acfdf19be717a2d3d0fe32666dd6955374b05e582183e9f813754463b6bb2e36  s7_load-1.9.5.json
```

### Live baseline warning

In the 1.9.3 run, duplicate report upload reused a job. Empty and mislabeled
files, foreign-center and read-only writes were rejected. Anonymous upload
redirected. The processed report retained synthetic identifiers in text,
OCR and the raw-byte/metadata check. An authenticated approval request
returned HTTP 200. Video processing did not reach the expected completed
state in the inspection window. The follow-up recorded a shared patient,
a finding, an immutable revision, rejection of a stale edit with HTTP 409
and structured and XLSX exports. The out-of-range segment rejection,
segment validation and selectable finding checks failed. Treat these as
release regression cases.
Keep suspect artifacts quarantined and retest before allowing export.

See the [de-identification evidence](deidentification.md) for additional
workspace-only synthetic sentinel results. Its in-image marker survived
masking. Do not equate any baseline or component result with 1.9.5 clearance.

## Source and artifact identity

The workspace at `/home/admin/dev/lx-annotate` had 207 pre-existing Git
status entries at intake. Its distribution differed from 25 local Python files.
Concurrent work subsequently changed the workspace declaration to 1.9.6
and its uv.lock to `78ae20bd8431004cb30c53925c1cf6210045eae704c639f97d80d0162db9631d`.
The workspace inventory below is the intake snapshot. No 1.9.6 evaluation
or approval is implied. The isolated candidate and wheel are separate.
The clean comparison tree at `/home/admin/release-worktrees/lx-annotate-1.9.5`
was at `d13bdda69236375014a7e5ae3dbf7ae7d1217d77`. Its Git tree and the
1.9.5 tag tree both equal `4c09063b552dfe991b0aedbea125e718da901f92`.
The Git metadata reports a bare repository here. Use
`git --work-tree=. status --short` inside each checkout.

| Wheel | Git commit | Downloaded SHA-256 |
| --- | --- | --- |
| 1.9.3 | `2dae853295d308abe71bc8ee007900239013800c` | `4bf0c0c61c4c937ebdaf8999204f245d0a0863ba76078a69c6d51290b15e7036` |
| 1.9.4 | `8c47cb7ce7e0e89af6fe7bc884776123d38952f4` | `726d25252885b5847a8914f61365a73a5129dbdb79c8ceb7c2e28560fe3d32ca` |
| 1.9.5 | `87e05a86d59a7ac574efd13d48c46f6c789bd9c1` | `b599ce436ab89d917cb3c5d982a556c936bfeeb07031de017711e5c58a48136d` |

For each version the wheel bytes matched the SHA-256 in
[PyPI distribution metadata](https://pypi.org/project/lx-annotate/1.9.5/#files).
ZIP integrity passed. All tracked Python files in lx_annotate and
lx_annotate_assets matched the corresponding wheel (164, 165, 165).
This comparison excludes generated static assets and build attestations.

The LuxNix checkout at `/home/admin/luxnix` was dirty. Its HEAD and local
`modules/nixos/services/lx-annotate-local/options/runtime.nix` default to
the 1.9.4 digest above. Its separate flake input for LX-Annotate resolves
to `edf4e1c03340cf89b867b36685d2128222d13443`. An image or Nix package
cannot inherit wheel evidence. No host closure digest or effective host
override has been verified.

## Hosted evidence and release blockers

| Revision | GitHub Actions evidence | Decision |
| --- | --- | --- |
| 1.9.5 | [CI #256](https://github.com/wg-lux/lx-annotate/actions/runs/50129138871) passed frontend and backend. [Image job](https://github.com/wg-lux/lx-annotate/actions/runs/50129138871/job/154592415145) failed at `podman info --format '{{.Host.Security.Rootless}}'`. | Image unavailable for acceptance. Restore runner prerequisites and verify the actual immutable image. |
| 1.9.5 | [Wheel #211](https://github.com/wg-lux/lx-annotate/actions/runs/50129138883) and [wheel #212](https://github.com/wg-lux/lx-annotate/actions/runs/50129212302) built successfully. Both Ubuntu installs failed with pip `ResolutionTooDeep: 200000` before console smoke. Publication steps skipped. | Block general wheel deployment. Test locked constraints on clean supported targets and resolve public dependency metadata before claiming an unconstrained install. Obtain publication approval history separately. |
| 1.9.4 | [CI](https://github.com/wg-lux/lx-annotate/actions/runs/50061003765) failed image verification. [Wheel](https://github.com/wg-lux/lx-annotate/actions/runs/50061003806) failed artifact installation. | Default pin alone does not establish a safe rollback. |
| 1.9.3 HEAD | [CI](https://github.com/wg-lux/lx-annotate/actions/runs/49545236168) failed backend setup and frontend tests. [Wheel](https://github.com/wg-lux/lx-annotate/actions/runs/49545236072) failed build job setup. | Historical comparison only. |

[Artifact 17154810478](https://github.com/wg-lux/lx-annotate/actions/runs/50129212302/artifacts/17154810478)
matched GitHub's archive digest
`0645536cea45509547d73addf63da40c6a9d2c975f43bf76721f6b699a1fc73f`.
The contained wheel matched PyPI, as did the sdist
`615db35848ee77da255b2180e3ef64cf2a9ef8299a23a847c84c83896bb98c3a`.
The embedded RELEASE_EVIDENCE.json SHA-256 was
`e4cd5f40a1fbe27e128c9e3555b881c9c3b8d8ea8173d0e7cdc2461f6e32a867`.
Matching bytes leave the approval and publishing route unresolved.

Push checks passed for [EndoReg](https://github.com/wg-lux/endoreg-db/actions/runs/50060949512),
[dtypes](https://github.com/wg-lux/lx-data-models/actions/runs/49857282676)
and [report-generator](https://github.com/wg-lux/lx-report-generator/actions/runs/49542414814).
The [anonymizer run](https://github.com/wg-lux/lx-anonymizer/actions/runs/49507538874)
reported failure overall despite successful Linux builds and lightweight
tests. A macOS job was cancelled. No matching green push evidence was
established for the inspected AI core and LuxNix commits.

Recheck the exact run IDs with read-only GitHub access. Compare archive
and member hashes in memory on a trusted runner.

```bash
gh run view 50129138871 -R wg-lux/lx-annotate --json jobs,conclusion,headSha
gh run view 50129212302 -R wg-lux/lx-annotate --json jobs,conclusion,headSha
gh api repos/wg-lux/lx-annotate/actions/artifacts/17154810478/zip |
  python -c 'import sys,io,zipfile,hashlib
b=sys.stdin.buffer.read()
print(hashlib.sha256(b).hexdigest())
z=zipfile.ZipFile(io.BytesIO(b))
for f in z.namelist(): print(f,hashlib.sha256(z.read(f)).hexdigest())'
```

## Release order and acceptance policy

1. Freeze the proposed Git trees, lock bytes, supported CPU and GPU targets,
   model digests, device profiles, terminology versions and previous compatible
   release. Reject dirty or ambiguous inputs. Record the release assessor
   and protected evidence location. Rebuild the matrix for every release.
2. Run lx-data-models package validation, AI core Python and Rust tests,
   and report-generator wheel tests. Build anonymizer against the selected
   dtypes. Its Python CI uses an unfrozen dev sync, so independently verify
   the final resolution against the candidate lock.
3. Build EndoReg against those artifacts. Require its CI and state checks,
   validated migration graph, failure paths and typed contract round trips.
   Compare old and new database histories against both supported baselines.
   Block unresolved migration forks, unknown rows and implicit repairs.
4. Freeze LX-Annotate. Run `uv lock --check`, the frozen sync above,
   `npm --prefix frontend ci`, `npm --prefix frontend run typegen:check`,
   the Vue suite and the Django suite including the separate real Redis job.
   Compare both OpenAPI copies, generated TypeScript and actual route and
   response tests. Keep `/endoreg-api/` for clinical persistence and
   `/dtypes-api/` for vocabulary. Use local numeric IDs. Test stale clients
   independently even when the schema digests match.
5. The application CI also builds images and can push to a prototype.
   The wheel workflow builds distributions, tests installation, records
   checksums and has separate TestPyPI, GitHub release and PyPI jobs.
   Review the hosted run and actor for the exact tag. Retest the immutable
   wheel in an empty environment. Archive dependency hashes, migrations,
   static manifest, test results and SBOM with it. Require explicit approval
   before any publication or deployment. Never rebuild a promoted tag.
6. Review LuxNix wheel and image inputs independently. On a clean isolated
   guest, record the effective role, closure, mount and key-generation
   identifiers, OIDC audience, broker and TLS profile. Validate encrypted
   mounts and credential continuity before the database gate. Run
   `lx-annotate-manage check_migration_compatibility` before migrations.
   Provision the pinned reference data, then start web, workers and watcher
   in that order. Keep external delivery disabled during rehearsal. Repeat
   for site and hub with separate identities, verified mTLS and encrypted
   transfer envelopes before claiming support for those roles.

## Upgrade, rollback and recovery

For both 1.9.3 and 1.9.4 seed a fresh isolated database and encrypted root
with the same synthetic case. Capture counts, approved content hashes,
schema history, reviewer and generation IDs, outstanding tasks and receipts.
Quiesce ingress, drain or fence workers and take a coordinated snapshot.
Validate by restoring to a different target before changing the source.
Run the candidate compatibility probe, migrate once, run migrate again
and require no remaining operations. Re-read media through authenticated
storage, compare the ledger and replay pending operations exactly once.
Attempt the older package against the upgraded copy and require downgrade
refusal before a write. Migration unit coverage alone cannot clear this gate.

Stop promotion on health, authorization, privacy, integrity, compatibility
or queue divergence. Freeze writers and isolate deliveries. Preserve logs,
snapshots and request IDs. Roll back binaries only when the old closure,
database history, key epochs and data formats remain mutually compatible
and the downgrade guard permits it. Otherwise roll forward with a reviewed
fix or restore the complete previous pair into isolation. Never fake a
migration, silently regenerate credentials or resume on a partial restore.

Follow the [recovery guide](secure-backup-disaster-recovery.md) and LuxNix
`docs/deployment-guide.md` hub rehearsal. Independently validate the
completed manifest digest, host, checksums and compressed SQL stream.
Restore the full dump with error-stop into a fresh compatible cluster using
a distinct administrator. Restore the same snapshot's encrypted runtime
tree with original modes and separately recovered keys. Verify identity
continuity, schema, authorized decrypted reads, audit receipts, task states,
media hashes and cross-center denials after cold restart. Reconcile partner
acknowledgements before retry. Mark unrecoverable objects LOST where
applicable. Require owner sign-off before reconnecting writers. Record
elapsed recovery time and the last durable operation. No recovery time
or data-loss objective was supplied or certified.

## Locked inputs

SHA-256 inventory below. Tagged rows use Git blobs. Workspace and local HEAD
rows use on-disk files. Sibling paths are under `/home/admin`. Local HEADs
for AI core and anonymizer are inspection references only. Wheel provenance
still needs publisher attestations. Package names under 1.9.5 give the locked
Linux x86-64 glibc or universal wheel digest. Application flake inputs include
nixpkgs `50ab793786d9de88ee30ec4e4c24fb4236fc2674` and uv2nix
`5d1b2cb4fe3158043fbafbbe2e46238abbc954b0`. LuxNix pins nixpkgs
`02c2b5b48355961ddce5bb2b7d5dd1a56449ed65`. Retain the complete flake
locks for transitive NAR hashes.

```text
1.9.3 HEAD uv.lock 88afb71b69723286e8b07b7db1c1b6f9f005048ff8f1fe2b310daa51aeb29fd8
All application frontend/flake.lock 701a879651a02086081fba9ec0303d8c357547c777d2acae2d02e2a024f8d353
workspace 2dae853295d308abe71bc8ee007900239013800c
uv.lock 8eab76c9f7e398b4fad87ad188b2da69575b6d10b912248c18a28e97fadc6455
flake.lock 6e94f3e093eefc9649df734cbebb07655fe6b5226f98b8bd19d356888e3fcddc
devenv.lock 52572521049c963e2a1127c975be3ac1fbb2737587a89142bb04b6f6898ddfca
package-lock.json ffb7b5b4d1772dd7a77afdbf33c884fd6c28428f2d5dfa8a346f79a1b20daca8
frontend/package-lock.json e45e546996d69cd62addf649950f28f8fb59f786d5c9ce4ee2c6016d13dbb01e
openapi/endoreg-api.json 16175c21d1a9f999dfa2eeadf4a35472cd71bf1333ea755bd019a15e5848ec9f
openapi/dtypes-api.json 292d449827d7188be84c021197836a365a020f310ae94463f2508a3075286582
lx-annotate v1.9.4 8c47cb7ce7e0e89af6fe7bc884776123d38952f4
uv.lock ae83895543cf70119ef3c1f7c713d0b2fe03995b23fa8080b7750eb27faf5923
flake.lock 6e94f3e093eefc9649df734cbebb07655fe6b5226f98b8bd19d356888e3fcddc
package-lock.json ffb7b5b4d1772dd7a77afdbf33c884fd6c28428f2d5dfa8a346f79a1b20daca8
frontend/package-lock.json 1752d6de2b0d31865457e0b01c378ee8f74613897e0e9824a36aa7cce1e0c4e4
openapi/endoreg-api.json 16175c21d1a9f999dfa2eeadf4a35472cd71bf1333ea755bd019a15e5848ec9f
openapi/dtypes-api.json 292d449827d7188be84c021197836a365a020f310ae94463f2508a3075286582
lx-annotate v1.9.5 87e05a86d59a7ac574efd13d48c46f6c789bd9c1
uv.lock 490fa3353cde33c3ad7bbc59fd7ba57875504e7c9452b99c38921e6bd7e1f3db
endoreg-db  01d47ba28974d31afbd3bcb8cb04a54c1d05669d14ef866ba0e8b7dfbfdc712d
lx-ai-core  623ae5d38124a58a14df6c0be3bec57c28e960d5be433fa04f17cb25b59bf799
lx-anonymizer  83499cd40081000781ac131701c524dd9759b07cce6774113a6d521a7834d576
lx-dtypes  491cdf33dbbfa5e8607a7afe7e41662b70e3afc85ce58ce7230b32fbcee527cb
lx-report-generator  a9d702e41b779d240a618ce3ac58098db6cafad36fa12b576424ba5f8eed8945
flake.lock 6e94f3e093eefc9649df734cbebb07655fe6b5226f98b8bd19d356888e3fcddc
package-lock.json ffb7b5b4d1772dd7a77afdbf33c884fd6c28428f2d5dfa8a346f79a1b20daca8
frontend/package-lock.json 4ccc6228e9755454116be030e8c133e98c939ff7cb4d26ed996645bec37680d1
openapi/endoreg-api.json 16175c21d1a9f999dfa2eeadf4a35472cd71bf1333ea755bd019a15e5848ec9f
openapi/dtypes-api.json 292d449827d7188be84c021197836a365a020f310ae94463f2508a3075286582
luxnix local HEAD d274d42c226c0df737f644627805f82d44c1dba5
uv.lock 9ccd57711de190902d85416919b3d9276c4d45d2b1a138665794db5701790b73
flake.lock a960a6ed50b47ffb549d32250d47bba5c0c341e2fee0c118a62f9031f8d0c50d
devenv.lock 0788b5d0591eebeb2f8447e6881014ca4f198ae06352ae0bdce90e8a69362d86
package-lock.json 2985cf2662ef6a3918754781d6e51104c4b1770bbed41b09c07cb357cba576c8
endoreg-db v2.0.0 7fd5cdb92af9a1298f60c6065fd8e19c01a81c23
rust/Cargo.lock 075fb782c57283a4636429ab90fc72a257cd69b29a3df47d2c07e69b05e0730c
uv.lock 74f2d3f15c06f504948ce56594b6810f922a67cc1e7b5e4a53f612842639d40c
flake.lock 79435cdc4b8a08e36ba995050249458dd032efd7010a4e916cd35a227121fed6
devenv.lock 0f2cb0282174535d308c0785f810eaa4af2bedb965b63831df6824c0de7d5b0d
lx-data-models v0.9.3 5d2bd89df4b54139b2bcad2d92089b3710ee46c5
rust/Cargo.lock 538c0568f2871ad5b2a845a9fd5c97d93f46401b0254379af30394a11a2fc812
uv.lock c28ae490971b4cafdd6318330a64fd3bd4274a946a26aee4a998e501d90976b5
flake.lock 4884799eded67043bc787e165ed731905d939ccedea58f818b09c3051103cdc5
devenv.lock 7a5fd3cbb3b7177434a9c0d9296e07970f50cab0cdc48785f08ce1c67612cab7
lx-ai-core local HEAD 56281c6139661f1d911e0589affb041d8483bf34
rust/lx_ai_core_native/Cargo.lock d5a3535b89ed53c7224001eeb6863e4d8f20f528a868d782aa20359e2abf9e71
uv.lock 767a01626605b71d0243fcdedec64433b943d459d9e267c9d71de0a6dd5b7ede
devenv.lock 4bc6c5fced1af10e91cf0bec0b7f127fa742eb2ad2925c190dd6341d57203adb
lx-anonymizer local HEAD 74a66dbab6eca4413c4ac9193702d275185b2e81
uv.lock 41595e0b02281d25dbfc0865f20ef1ba29857b9f1d2b3c545204b3cad96cd127
flake.lock b4ff450da3e20b8ac62a16712802a0b165044c412424fb5d7827d2c58dd52fd5
devenv.lock 418019c94d1d9ce13eb64b385f88e587069c43514c3ebed0fff44d4f0863968d
Cargo.lock 76585f28c911ce3a0e5700f8f4a6b3f35937615f9bc10b0d5f42ba7f516f89a8
lx-report-generator v0.1.1 f4cc2d0c7dd9fde8b35e2dc87529069b8c83f538
uv.lock 77d995eddb95040dec744703ffa6e8234e272c0254db9228247f964ea0e5cefb
devenv.lock fd2b1a04f504c5728f004f7e8ca7494a682ea5e8b4a1c82f845bdc5d9068e6dc
Cargo.lock 217b23772bb72a552890eb4530e64838679fde46ecb568ae8b85e7dea4f4f305
```

## Reproduce the standalone rehearsal

Use a disposable local environment and a populated, trusted uv cache.
The paths below refer to the recorded local Nix environments. Run in
an isolated, offline-capable runner with the same native libraries.
Use a fresh shell and separate working directories for each version.
The expected-failure commands below are independent gates. Stop if a
prerequisite fails. Do not run these commands against a live database.
Run the following in Bash. Choose an unused environment path for each run.
The application project itself is excluded from sync to keep the released
wheel separate from the checkout. The first import without test settings
failed closed on a missing private credential. Set the test profile explicitly.

```bash
set -e
cd /home/admin/release-worktrees/lx-annotate-1.9.5
unset VIRTUAL_ENV
export UV_PROJECT_ENVIRONMENT="$HOME/.cache/lx-rehearsal-1218-r7"
test ! -e "$UV_PROJECT_ENVIRONMENT"
uv sync --offline --frozen --extra dev --no-install-project --link-mode clone --python "$PWD/.devenv/state/venv/bin/python" -q
echo 'lx-annotate==1.9.5 --hash=sha256:b599ce436ab89d917cb3c5d982a556c936bfeeb07031de017711e5c58a48136d' | uv pip install --python "$UV_PROJECT_ENVIRONMENT/bin/python" --no-deps --only-binary=:all: --require-hashes -r -
export VIRTUAL_ENV="$UV_PROJECT_ENVIRONMENT"
export PATH="$VIRTUAL_ENV/bin:$PATH" DJANGO_SETTINGS_MODULE=lx_annotate.settings.settings_test
export WATCHER_ACCEPTANCE_PYTHON="$VIRTUAL_ENV/bin/python"
uv lock --check --offline
python -I -c 'import lx_annotate; print(lx_annotate.__file__)'
```

Run `uv pip check --python "$VIRTUAL_ENV/bin/python"` separately. The 1.9.5
rehearsal reported a platform incompatibility for decord 0.6.0. For 1.9.6,
require a clean dependency check and verify real CPU decoding with OpenCV.
The updated probe below is independent of the historical 1.9.5 result.

The workspace FFmpeg 9.0.1 failed with a GLIBC_2.43 dependency when
launched from the candidate Python profile. Use the matched FFmpeg
9.0.2 binary. With that path the real CPU probe decoded all five frames.
Installed RECORD hashes passed for 1,596 EndoReg files, 27 AI core, 356
application, 180 anonymizer, 1,820 dtypes and five report-generator files.
This checks local file integrity relative to RECORD, without attesting the
publisher.

Run the candidate suites from the tag-matching tree. They import the
checkout with frozen dependencies. The packaged watcher subprocess uses
the installed wheel. The API tests require the frontend dependency tree
(`npm --prefix frontend ci` on a fresh checkout). No production secrets
or database connections are needed.

```bash
WORKSPACE_PATH="$PATH"
export PATH="$VIRTUAL_ENV/bin:$PWD/.devenv/profile/bin:$PATH"
export GIT_WORK_TREE="$PWD"
python -I - <<'PY'
import cv2, subprocess, tempfile
with tempfile.TemporaryDirectory() as directory:
    clip = f"{directory}/probe.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                    "testsrc2=size=128x96:rate=5", "-frames:v", "5",
                    "-c:v", "libx264", "-threads", "1", clip], check=True)
    reader = cv2.VideoCapture(clip)
    try:
        frames = [reader.read() for _ in range(5)]
        assert all(ok and frame.shape == (96, 128, 3) for ok, frame in frames)
        assert not reader.read()[0] and (frames[0][1] != frames[-1][1]).any()
        print(cv2.__version__, len(frames))
    finally:
        reader.release()
PY
python -I - <<'PY'
from importlib.metadata import distribution
from hashlib import sha256
from base64 import urlsafe_b64encode
import tomllib
for row in tomllib.load(open('uv.lock','rb'))['package']:
 if not row['name'].startswith(('lx-','endoreg-')): continue
 d=distribution(row['name'])
 assert d.version==row['version']
 checked=0
 for f in d.files:
  if f.hash is None: continue
  assert f.hash.mode=='sha256'
  assert urlsafe_b64encode(sha256(f.locate().read_bytes()).digest()).decode().rstrip('=')==f.hash.value,f
  checked+=1
 assert checked
 print(row['name'],d.version,checked)
PY
vmstat 1 5
vmstat 1 5 &
python -m pytest -n0 --ds=lx_annotate.settings.settings_test -vv --tb=line -ra --disable-warnings \
  tests/contracts tests/migrations tests/system/test_migration_compatibility.py \
  tests/system/test_{config_unit,secretspec_environment_contract,release_evidence_workflow,production_celery_redis_recovery}.py \
  tests/ingestion/test_{full_video_import,packaged_watcher_acceptance}.py \
  tests/hub/test_hub_export_{concurrency,mtls_integration}.py \
  tests/api/test_study_table_import.py::test_two_studies_capture_independent_reports_from_same_document \
  tests/api/test_study_table_import.py::test_corrupt_upload_returns_validation_response \
  tests/api/test_study_table_import.py::test_writes_require_role_even_in_debug \
  tests/api/test_dataset_lifecycle.py::test_stale_preview_and_foreign_owner_cannot_delete \
  tests/system/test_openapi_type_generation.py -k 'not requested_api_checkout'
```

Run the independent frontend and identity checks even if the watcher fails.

```bash
npm --prefix frontend run test:unit -- --run --maxWorkers=1 --minWorkers=1 src/api/__tests__/{apiPrefixContract,mediaWorkflowApi,patientService.medicalLedger,reportExportApi}.test.ts
python -m pytest -n0 --ds=lx_annotate.settings.settings_test -q --tb=line tests/system/test_production_celery_routing.py::test_production_settings_reject_unusable_identity_salt
```

Run the additional recovery test from this workspace with the original
workspace tools on PATH (PostgreSQL 18.6) after the corrected watcher
retry on the candidate profile. Preloading the package under isolated Python prevents the
checkout from shadowing the wheel. The shared table fixture and conftest
match the 1.9.5 tag. Rehearsal test SHA-256 values follow.

```text
a87a238936f73237cb54904fff5c75c6e812042bc4c2dbceff9102a23f704732  tests/integration/test_release_restore.py
6406280ab74cdf5d61b04f6796acd09250245578b775c4ebc126d80de53960b9  tests/ingestion/test_packaged_watcher_acceptance.py
```

```bash
cd /home/admin/dev/lx-annotate
export GIT_WORK_TREE="$PWD"
python -I -c 'import sys,pytest,lx_annotate; assert lx_annotate.__file__.startswith(sys.prefix+"/"); sys.exit(pytest.main(sys.argv[1:]))' -o addopts= --tb=short -q --disable-warnings tests/ingestion/test_packaged_watcher_acceptance.py
export PATH="$WORKSPACE_PATH"
python -I -c 'import sys,pytest,lx_annotate; assert lx_annotate.__file__.startswith(sys.prefix+"/"); sys.exit(pytest.main(sys.argv[1:]))' -o addopts= --tb=short -q --disable-warnings tests/integration/test_release_restore.py
python scripts/lint_structure.py
./feature-tracking/tracker.py validate
./feature-tracking/tracker.py check deployment_source_hygiene
```
