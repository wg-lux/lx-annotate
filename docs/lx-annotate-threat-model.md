# LX ecosystem security and privacy audit · 18 December 2026

## Executive summary

Prioritize identity continuity after key loss, the authorization of AI clients and cross-center media access. Synthetic tests confirmed automatic replacement of a lost machine identity key and a client check that accepts an unrelated token audience. Separate source review found that the hub’s cross-center video exception trusts workflow metadata. Neither possession of a credential nor successful decryption establishes clinical purpose. No live compromise, production configuration, legal compliance or anonymity is established here.

## Scope and assumptions

- The requested baseline is institutional users and partner nodes on hostile networks. A partner can be malicious even while its certificate is valid.
- Evidence comes from modified local trees. LX-Annotate 1.9.3 at `/home/admin/dev/lx-annotate` (HEAD `2dae853295d3`), EndoReg 1.9.9 at `/home/admin/endoreg-db` (`a687632ddc5e`, matching the version in `pyproject.toml:56`), and LuxNix at `/home/admin/luxnix` (`d274d42c226c`). HEADs identify baselines only. The native extension was exercised as found, without proving build correspondence.
- No production source evaluation, activation, real credentials, patient records, live API calls, recovery operations or partner probes. No host, evaluated flake closure or deployed artifact digest was attested. Deployment hygiene tracker reported blocked, 1/6. All operational rankings are conditional.
- Open evidence requests include the actual role and purpose matrix, issuer audience mappings, deployed gateway and socket ACLs, peer revocation latency, active generation inventory, restore drill and deletion receipts. Shared workstations and multiple receiving hubs increase exposure.

## System model

### Primary components

LX routes browser requests to local Django views and EndoReg (`lx_annotate/api_urls.py:58,391`). EndoReg owns clinical state, authorization helpers, identity and storage. LuxNix provisions processes, proxy and key handles. The report model and WG-Lux MCP are distinct recipients. No direct clinical database capability was found in the reviewed MCP interface.

Evidence shorthand below uses **E** for `endoreg-db/endoreg_db`, **R** for `endoreg-db/rust/endoreg_rust_backend/src/storage`, **L** for LuxNix, **N** for `L/modules/nixos/services/lx-annotate-local`, **C** for `L/wg-lux-mcp/src/wg_lux_mcp`, **H** for `lx_annotate/hub` and **M** for `E/services/patient_identity/matching`.

### Data flows and trust boundaries

- Browser → proxy → Django. Session and CSRF headers carry roles indirectly through server state. Production OIDC settings install DRF checks. Forwarded protocol and host depend on proxy isolation. Route decorators can replace defaults. See `frontend/src/api/axiosInstance.ts:179–187`, `lx_annotate/settings/settings_prod.py:246–295`.
- Clinical intake → worker → database and media store. Untrusted media enters a privileged decoder boundary. Encrypted files become plaintext during use. Worker compromise exposes every secret and record available to that process. Parser sandboxing, queue isolation and database transport remain unverified.
- Site → hub. HTTPS, optional-by-configuration client certificate handling, node credentials and center validation protect transfer metadata and encrypted processed media. Nginx limits body size and disables buffering on the reviewed route. A private gateway passes staged content over a Unix socket. Per-node rate limits were not demonstrated.
- Site → matching peer. Policy-checked requests, signed results and snapshot checks constrain a two-party computation adapter. Peer enrollment, cross-site quota enforcement, real network confidentiality and trustworthy input selection remain external obligations.
- Django → model. Validated report context or client chat history goes to a configured endpoint. Remote endpoints require HTTPS, CA and client credentials. Loopback HTTP is allowed. Output is text. Agent → MCP reads committed repository content through a separate OAuth boundary. Treat both retrieved content and model text as untrusted.

#### Diagram

```mermaid
flowchart LR
  Browser --> Proxy
  Proxy --> Django
  Django --> Database
  Django --> Workers
  Workers --> Storage
  Provisioner --> Django
  Provisioner --> Workers
  Workers --> Gateway
  Gateway --> Hub
  Site --> Matcher
  Peer --> Matcher
  Django --> Model
  Agent --> MCP
  MCP --> Repositories
```

## Assets and security objectives

| Asset | Why it matters | Security objective (C/I/A) |
|---|---|---|
| Identity tuples, epochs and mapping history | Wrong links affect clinical decisions | C/I/A |
| Raw and processed media, reports, labels and models | Disclosure and incorrect reuse can persist after deletion | C/I |
| Node, signing, recovery and storage keys | Determine effective access and recoverability | C/I/A |
| Audit events, consent decisions and release evidence | Establish who approved which content | I/A and restricted C |

### Security invariant inventory

**Tested** means a limited synthetic observation below. **Source** means a code path was read. **Theory** describes a conditional protocol property. **Open** requires independent evidence.

| Invariant | Evidence and limit |
|---|---|
| Separate identity domains and sites | **Tested/source.** R/identity_encoding.rs:35–81,96–157 serializes ordered JSON tuples with versioned labels for patient, examination, examiner, patient UUID and hub record. Patient names and center are trimmed, Unicode is exact. R/binary_digest.rs:189–197 uses Hmac with SHA-256. E/utils/hashs.py:85–87,145–258 separates the epoch fingerprint and derives UUIDv8 pseudonyms. Domain labels share a key. Legacy concatenation and SHA-256 remain distinct compatibility code at R/identity_encoding.rs:169–192. Equal demographics can collide clinically, while spelling changes can split a person. |
| Preserve identity across outages and restarts | **Tested/source.** L/scripts/provision-identity-salts.py:123–151,193–242,319–370 generates 32 random bytes as hex, writes recovery copies and receipts, and can retain machine and legacy readers. N/subservices/lx-annotate-identity-salts.nix:13–20 supplies a center file when enabled. Center enrollment uses a fixed generation. Independent custody, coordinated rotation, retirement and rollback prevention are **open**. |
| Reject wrong key bindings | **Source.** secretspec.toml:12–17,154–156 declares handles. N/scripts/env.nix:277–285 supplies keyring and conditional center. lx_annotate/settings/settings_prod.py:48 requires a salt and disables inline selection there. E/config/secret_keyring.py:219–235 validates configured expectations. A machine-only manifest can fail an expected center check. Successful provisioning alone does not demonstrate application startup. |
| Limit linkage across recipients | **Source.** H/hub_export_payloads.py:195–209,244–250 and E/services/hub/hub_pseudonyms.py:18–28 derive recipient-specific record IDs. Stable raw and processed video digests can still correlate identical artifacts. A raw digest is distinct from raw media bytes. Shared center key holders can evaluate guesses. |
| Permit only authorized matching | **Source.** M/matching_inputs.py:173–191 requires exactly one authorized epoch reader. M/matching_acceptance.py:105–153,214–262 checks roles, expiry, a per-source request budget, two signatures, signer trust and consumption. M/matching_backend.py:53–115,219–266 bounds jobs and checks pins before invoking MP-SPDZ MASCOT. **Open** for independent artifact enrollment, non-collusion, fleet-wide query limits, traffic leakage, abort behavior and production readiness. |
| Separate cryptographic equality from identity proof | **Theory.** The [RFC 9497 VOPRF](https://www.rfc-editor.org/rfc/rfc9497.html) sketch in endoreg-db/docs/source_patient_matching.md:101–166 has no verified live path here. Verifiable evaluation cannot authenticate patient assertions. The isolated 2PC assessment in docs/patient_matching_2pc_assessment.md:6–22,108–146,177–191 discusses fabricated inputs and membership inference. Exact matching and signatures cannot establish that two records belong to one person. Require clinical adjudication. |
| Protect media at rest and during consumption | **Source.** E/utils/encryption/encryption.py:36–42,112–128,246–283,493–549 implements chunked AES-GCM, key selection and v2 terminal authentication. V1 remains readable with weaker truncation assurance. E/utils/encryption/storage_materialization.py:23–54 restricts plaintext to protected transcoding storage, creates mode 0600 and unlinks in finally. **Open** for crash residue, swap, snapshots, complete migration and all consumers. |
| Export only validated processed media | **Source.** E/services/hub/outbound_export_readiness.py:47–86,133–173 separates anonymization, segment finalization and integrity. H/hub_export_envelope.py:330–378 uses ephemeral X25519, HKDF, a fresh 32-byte data key, AES-GCM key wrapping and payload authentication bound to metadata. Node secrets authenticate requests. No master key transfer observed. This application-specific envelope requires interoperability tests. E/services/hub/transfer_envelope.py:269–322 streams before final authentication, so callers must gate publication on verification or exact replay. |
| Keep stolen storage inaccessible | **Source/assumption.** L/modules/nixos/luxnix/operator-storage-helper/default.nix:196–205 enrolls an optional TPM2 slot with PCR 7, no PIN, retaining recovery slots. This does not demonstrate user presence, full boot integrity, enrolled fleet state or protection on a running host. Require measured boot evidence, recovery custody and an offline restore drill. |
| Restrict secrets and host identity | **Source.** N/config.nix:614,999,1407–1409 supplies service environment and a root/service-group 0640 copy. E/config/secret_keyring.py:108–124,212–242 handles private files and distinct signing lifecycle. **Open** for group membership, process isolation, CA enrollment, revocation lag, key escrow and validity after failover. |
| Preserve deletion intent and attribution | **Source/open.** H/hub_export_cleanup.py:323–349,382–469 verifies a receipt and removes local processed video and HLS while preserving raw and hub state. docs/guides/secure-backup-disaster-recovery.md:11–36,57–63 describes an encrypted database archive and limited hub coverage. No complete erasure graph, restore suppression or tamper-resistant event delivery demonstrated. |

## Attacker model

### Capabilities

A legitimate operator may exceed purpose, a stale session may survive role changes, a partner may lie about provenance, and a compromised process can read its own plaintext. A thief may obtain a powered-off disk or the entire device. Malformed files, untrusted templates, poisoned repository text, unavailable Vault, issuer or hub, and compromised build dependencies are independent failure sources.

### Non-capabilities

No assumption of broken standard cryptography, universal root access, simultaneous compromise of both matching parties, public routing or unrestricted model tools. A disk-only thief lacks the TPM and separately held recovery factors. A host administrator with access to a running worker is a much stronger adversary.

## Entry points and attack surfaces

| Surface | How reached | Trust boundary | Notes | Evidence |
|---|---|---|---|---|
| API and reports | Session and OIDC | User → clinical object | Unmapped roles denied in production policy, debug exception and view overrides exist. Report stream checks center. | E/authz/permissions.py:85–135, E/views/report/report_stream.py:202–244 |
| Video and HLS | Redirect, playlist, key, segment | User → offload | Scope varies by artifact. Keys use no-store, segments permit a year of private caching. | E/views/video/video_stream.py:46–73, hls_stream.py:47–55,89–107,228–315 |
| Transfer | HTTPS or private handoff | Institution → hub | Proxy verification status and node secret are checked separately. Gateway path trusts typed handoff. | N/config.nix:120–133,165–185, E/views/media/hub/transfers.py:234–312,557–578, gateway_wsgi.py:98–138 |
| AI | Report generation and chat | User → model | IsAuthenticated overrides DRF defaults. Generation filters examination scope. Chat accepts client history. No tool dispatch in reviewed generation payload. | lx_annotate/views/report_llm.py:100–133,158–177, services/report_llm.py:213–247,304–323,637–664 |
| Repository tools | MCP | Agent → source | OAuth configuration, role-derived scopes and sensitive path exclusions. Path filters cannot recognize every embedded secret or instruction. | C/server.py:26–39, C/auth.py:40–85, C/repo.py:20–42,144–167 |
| Release | CI, wheelhouse or image | Publisher → host | Offline wheel resolution and image digests address different risks. TestPyPI actions use tags. | N/scripts/offline-wheel.sh:12–15, scripts/image-release.py:38–45,115–158, .github/workflows/wheel-testpypi.yml:44–62,405–422 |

## Top abuse paths

1. Loss of all usable machine copies → a new active generation appears → a returning person may receive a different identity.
2. A scoped token for a different audience → client identity satisfies the local predicate → unintended repository disclosure if other gates pass.
3. Wrong anonymization state → a permitted hub reader crosses a center boundary → residual identifiers reach another institution.
4. A compromised node supplies false records or repeats legitimate comparisons → matching discloses membership or a false clinical association.
5. A user sends sensitive chat history or a template contains instructions → a model sees excess context or produces an incorrect draft.
6. A local cleanup completes → an older restore or external dataset preserves a revoked derivative → downstream reuse continues.
7. A service credential outlives its authorization or an unlocked worker is compromised → legitimate decryption exposes plaintext.
8. Audit delivery fails during export or a mutable build dependency changes → subsequent investigators cannot reliably reconstruct the event or binary.

## Threat model table

| Threat ID | Threat source | Prerequisites | Threat action | Impact | Impacted assets | Existing controls (evidence) | Gaps | Recommended mitigations | Detection ideas | Likelihood | Impact severity | Priority |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| TM-001 | Outage or operator | Prior enrollment traces and no valid machine copy | Publish replacement | Identity split | Linkage history | Provisioner:193–242 receipts | Loss resembles bootstrap | Block writes on prior enrollment until authorized reconciliation | Alert on unexpected fingerprint change | Medium, correlated loss needed | High | high |
| TM-002 | Mis-scoped agent | Valid issuer, matching client and sufficient scope | Use token intended elsewhere | Source disclosure | Repository context | C/auth.py:55–85 checks issuer and time | Authorized party can substitute for audience | Require resource audience and independent client grants | Count audience denials without tokens | Medium, depends on issuer | High | high |
| TM-003 | Operator or failed processing | Hub role and incorrect metadata | Read outside center | Clinical disclosure | Media | E/views/access_control.py:180–220,236–260 | State flags do not prove review or purpose | Require independent release evidence and approved scope | Review cross-center key issuance | Medium, normal hub flow | High | high |
| TM-004 | Compromised site | Valid peer or matching access | Correlate digests, fabricate inputs or repeat queries | Reidentification or false link | Patient graph | M/matching_acceptance.py:214–262 | Signatures cannot establish truth | Budget by purpose, verify issuer evidence and review matches | Repeated candidate sets and anomalous matches | Medium, privileged peer | High | high |
| TM-005 | Overprivileged user or injected content | AI enabled | Send extra data or influence a draft | Disclosure or wrong report | Context and findings | Report service:304–323,637–664 | Role entitlement, retention and review unproven | Separate model grants, minimize fields, require clinician signoff | Record policy decision and model version | Medium, feature dependent | High | high |
| TM-006 | Restore or downstream owner | Derived copies exist | Restore withdrawn records | Persistent reuse | Media, embeddings, datasets and models where present | H/hub_export_cleanup.py:323–349 | No demonstrated end-to-end withdrawal | Track lineage, legal holds and acknowledgments, reapply withdrawals before serving | Reconcile orphan and overdue derivatives | Medium, routine copies | High | high |
| TM-007 | Compromised host or stale principal | Service access or unrevoked credential | Read authorized plaintext or impersonate peer | Multi-record exposure | Keys, media, backups | N/config.nix:120–133, E/services/hub/transfers.py:668–714 | Host-to-node binding and runtime isolation unproven | Bind certificate to node, isolate keys by workload and expire grants | Test CRL outage and stale sessions | Medium, privileged access | High | high |
| TM-008 | Sink outage or unauthorized log reader | Logging failure or broad access | Lose events or link operator activity | Incomplete accountability | Audit and provenance | E/services/hub/audit.py:25–32, H/hub_export_audit.py:81–83 | Both catch emission exceptions | Durable transactional event queue, restricted independent sink | Reconcile jobs against receipts and event counts | Medium, ordinary outages | High | high |
| TM-009 | Dependency compromise | Publisher or action tag changes | Alter built artifact | Code execution in trusted workload | Release integrity | Image release:115–158 | Digest alone cannot identify approved builder | Pin CI actions to reviewed commits and verify signed provenance before promotion | Compare attestation subject to installed digest | Low, upstream compromise | High | medium |

### Priority decisions

1. **Identity owners** should distinguish first enrollment from irrecoverable loss before allowing new writes. Preserve remaining evidence and reconcile records under clinical supervision. The observed provisioning behavior is intentional in current tests. Production center binding may independently block startup. Changing only the application could strand established sites.
2. **MCP owners** should validate a resource-specific audience independently of the calling client, as required by the [MCP authorization specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization). The verifier disables library audience checking and then accepts either client evidence. Validate actual issuer mappings before rollout. Keep repository text outside the instruction channel and require a separate user grant for any downstream write, export or execution.
3. **Clinical and hub owners** should decide whether the processed-only cross-center exception is approved for each role. The read helper checks processed presence, anonymized state, processing error and LOST status. It does not itself require the export gate. Keep anonymization review independent of segment finalization. Cached encrypted segments alone do not establish plaintext exposure. Previously delivered keys and copies cannot be recalled by a later API denial.
4. **Operations owners** should reconcile audit events against committed jobs. RBAC logs include usernames and group names (E/authz/permissions.py:123–134), and redirects log video IDs (E/views/video/video_stream.py:65–68). Restrict access, retention and correlation. Avoid clinical payloads, prompt content, token values and raw exception bodies.

## Criticality calibration

- **Critical** requires demonstrated broad unauthorized access, such as unauthenticated raw-media retrieval or fleet key disclosure. Neither was established.
- **High** covers consequential conditional failures such as clinical identity splits and cross-center disclosure.
- **Medium** covers lower-likelihood paths such as a changed CI action reaching promotion or a private ciphertext cache surviving logout without a key.
- **Low** covers bounded issues such as missing non-sensitive diagnostic labels or delayed cleanup of empty staging directories.

## Focus paths for security review

| Path | Why it matters | Related Threat IDs |
|---|---|---|
| L/scripts/provision-identity-salts.py and E/config/secret_keyring.py | Exercise provisioning plus application binding together | TM-001 |
| C/auth.py and lx_annotate/views/report_llm.py | Separate delegated audience, user, purpose and model rights | TM-002, TM-005 |
| E/views/video/hls_stream.py, E/views/media/hub and M | Check each media variant, peer enrollment and match authorization | TM-003, TM-004, TM-007 |
| H/hub_export_cleanup.py and E/services/hub/audit.py | Reconcile immutable decisions, derived copies and restore behavior | TM-006, TM-008 |
| .github/workflows/wheel-testpypi.yml and scripts/image-release.py | Trace builder identity through promotion | TM-009 |

### Reproducible checks

Run only in an isolated development environment with reviewed local dependencies, ephemeral test storage and no service credentials. These are characterization checks. Two intentionally record undesirable behavior. Invert those expectations when the contracts are corrected.

```sh
D=/home/admin/endoreg-db
L=/home/admin/luxnix
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 python -B -m pytest -q -p no:cacheprovider --noconftest -c /dev/null --tb=no "$L/tests/lx-annotate/test_identity_salt_provisioning.py" -k 'only_traces or conflicting_copies or center_source_failure or interrupted_publication or fresh_creation'
python -IB - "$D" "$L" <<'PY'
from pathlib import Path
import ast, hashlib, hmac, json, secrets, sys
sys.path.insert(0, str(Path(sys.argv[1]) / "endoreg_db"))
import endoreg_rust_backend as n
key = secrets.token_hex(32).encode()
p = n.encode_patient_identity
a = p(" A ", "BC", "2000-01-01", "site-a")
assert json.loads(a) == ["patient-identity-v1","A","BC","2000-01-01","site-a"]
assert a != p("AB","C","2000-01-01","site-a")
assert a != p("A","BC","2000-01-01","site-b")
assert n.hmac_sha256_bytes(key,a) == hmac.digest(key,a,hashlib.sha256)
assert n.encode_hub_record_identity("video","x","hub-a") != n.encode_hub_record_identity("video","x","hub-b")
print("Identity checks passed")
path = Path(sys.argv[2]) / "wg-lux-mcp/src/wg_lux_mcp/auth.py"
tree = ast.parse(path.read_text())
cls = next(c for c in tree.body if isinstance(c,ast.ClassDef) and c.name=="KeycloakTokenVerifier")
cls.body = [f for f in cls.body if isinstance(f,ast.FunctionDef) and f.name in {"_string_list","_has_expected_client"}]
ns = {"Any":object}
exec(compile(ast.Module([cls],[]),str(path),"exec"),ns)
v = ns["KeycloakTokenVerifier"]()
v.client_id = "synthetic-client"
assert not v._has_expected_client({"azp":"other","aud":"other"})
assert v._has_expected_client({"azp":v.client_id,"aud":"other"})
print("Observed client match with unrelated audience")
PY
```

Observed 17 passed and 32 deselected in the provisioning file. The native tuple and HMAC checks passed. The two extracted predicate methods accepted the matching client with unrelated audience and rejected the unrelated client. This checks only local decision logic. It does not verify a token, contact an issuer or demonstrate a successful tool call.

### Outstanding regression gates

Use synthetic fixtures and isolated services. No pass is claimed for these cases.

| Boundary | Required failure and positive controls |
|---|---|
| Key lifecycle | Restore an enrolled site from one valid copy, reject conflicting or missing evidence, reject stale center generation and exercise Vault outage. Verify historical identifiers, alias migration and recovery before resuming writes. |
| Clinical access | Exercise approved and revoked roles for raw, processed, range, playlist, key, segment, PDF and offload paths. Deny missing review, LOST, wrong center and stale session as policy requires. Check browser cache after logout. |
| Transport and storage | Reject missing, expired, revoked and wrong-node certs, stale CRL, invalid gateway caller, wrong key, truncation, changed metadata and final tag. Verify no pre-authentication publication or plaintext after loader exception and process interruption. Extend tests/hub/test_hub_export_envelope.py:140–201,298–426. |
| Matching and AI | Reject expired or replayed sessions, wrong epoch, duplicate signer and changed candidates. Test signed wrong-audience and insufficient-scope tokens, hostile report text, untrusted repository instructions and denied side effects. Preserve clinician control on timeout. |
| Withdrawal and recovery | Trace one synthetic record through derivatives, hub, cache, backups and any training outputs. Simulate an offline partner and restore. Require suppression before access, recorded holds and explicit unresolved model influence. Drop the audit sink and reconcile after recovery. |
| Supply chain | Reject a modified wheel, unrelated attestation, unapproved builder and rollback. Verify installed dependency and model digests against independently approved records. |

This review supplies technical risk evidence only. Retention obligations, lawful basis, institutional agreements and patient rights require separate governance review.
