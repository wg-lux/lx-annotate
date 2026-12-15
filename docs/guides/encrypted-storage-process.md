# Encrypted Storage Process

This guide documents how `lx-annotate` encrypts managed files on disk today,
how files are read back through Django storage, and how operators can verify or
repair the managed storage tree.

## Scope

Local managed storage is owned by `endoreg_db.utils.encryption`. LX-Annotate
retains these compatibility import paths:

- `lx_annotate.storage.encrypted.EncryptedStorage`
- `lx_annotate.storage.encryption`

It does not describe outbound transfer encryption. Per the current architecture,
transport security is handled separately, and raw media export remains
prohibited.

## Summary

When encrypted storage is enabled, Django `default_storage` is configured to use
`EncryptedStorage`. Plaintext content is accepted at the application boundary,
but ciphertext is what gets persisted on disk. Each saved file gets:

- a fresh per-file Data Encryption Key (DEK)
- a file header containing wrapped key metadata
- chunked AES-GCM encryption for the file payload
- atomic replacement semantics when writing or repairing files

The long-lived master key is used only to wrap and unwrap the per-file DEK. It
is not embedded into file payloads and must not be committed to version control
or transmitted over the network.

## Key Loading

`EncryptedStorage` resolves its master key at initialization time.

- `LX_ANNOTATE_MASTER_KEY_FILE` points to a private file containing the key.
- `LX_ANNOTATE_MASTER_KEYRING_FILE` selects a private active/retiring key manifest
  and takes precedence over the single-file handle. Retiring keys support reads;
  new writes use the active key.
- Secret files must have absolute paths, be regular non-symlink files, have no
  group/world permissions, and belong to root or the service user.
- Inline `LX_ANNOTATE_MASTER_KEY` is restricted to explicit test profiles
  recognized by the backend. An unauthorized inline value is rejected even if
  a file or keyring is also configured. `TESTING=True` does not grant permission.
- The key material must be urlsafe-base64 encoded.
- After decoding, the raw key length must be 16, 24, or 32 bytes for AES-GCM.

If no valid key is configured, storage initialization fails closed. The
application does not generate a fallback key. Identity hashing uses a separate
`DJANGO_SALT`/identity keyring; center identifiers and network authentication
secrets are not media encryption keys. See [secret rotation](secret-rotation.md)
for the managed keyring contract.

## Test Environment Contract

Run backend tests through `devenv shell -- python -m pytest` (or `make test`) so
native dependencies are available. Upload integration tests require both
`python-magic` and native `libmagic`; content detection precedes center validation.
A MIME detection failure does not establish whether center authorization works.

Tests that need encrypted storage use the shared `master_key` fixture. It creates
a disposable private key file, isolates inherited media key handles, and removes
the file after the test. Do not set inline keys at module import time: this leaks
configuration across test collection and relies on backend profile naming.
The test settings isolate host identity and media credentials before importing
base settings. Production credentials must never be used by test fixtures.

General test settings use `FileSystemStorage`; tests of protected artifacts must
explicitly select `EncryptedStorage`. Verify ciphertext at rest, authenticated
reads, wrong/missing-key and tamper rejection, and scoped plaintext cleanup on
success and consumer failure. Plaintext consumers must use storage reads or
`materialized_plaintext_field_file`, never a raw `FileField.path`.

Center-scoped upload tests must create persisted centers with stable keys and
real user-to-center assignments. Hub uploads require authentication and an
explicit `center_key`; `center_name` alone is insufficient. Cover authorized
uploads, unknown keys, missing declarations, cross-center denial and status
visibility without replacing the authorization resolver with a mock.

## On-Disk Format

Each encrypted file starts with a small framing structure before the encrypted
payload bytes:

1. Magic prefix: `LXENC01\n`
2. Four-byte big-endian header length
3. JSON-encoded header
4. Repeated encrypted chunks:
   - four-byte big-endian ciphertext length
   - ciphertext bytes for that chunk

The header contains:

- `version`
- `algorithm`
- `chunk_size`
- `wrapped_dek`
- `wrap_nonce`
- `nonce_prefix`

The current algorithm value is `AESGCM-chunked-v1`.

## Write Path

Normal encrypted writes happen through `EncryptedStorage._save()`.

1. Django hands plaintext content to storage.
2. `EncryptedStorage` creates a temporary file in the target directory.
3. `encrypt_stream()` generates a fresh 32-byte per-file DEK.
4. The DEK is wrapped with the long-lived master key using AES-GCM and stored
   in the file header.
5. The plaintext stream is read in chunks. The default chunk size is 1 MiB.
6. Each chunk is encrypted with AES-GCM using the unwrapped DEK.
7. The chunk nonce is derived from:
   - a random per-file `nonce_prefix`
   - a monotonically increasing chunk counter
8. The encrypted temp file is flushed and `fsync()`'d.
9. The temp file is atomically moved into place with
   `endoreg_db.utils.file_operations.atomic_move_file`.

If any step fails, the temp file is removed and the original target path is not
left half-written.

## Read Path

Reads go through `EncryptedStorage._open()`.

1. The raw on-disk file is opened as ciphertext.
2. A `DecryptedStream` reads the header and unwraps the per-file DEK using the
   configured master key.
3. Each ciphertext chunk is decrypted on demand.
4. Django callers receive plaintext bytes through the storage API.

This means application code that uses Django storage sees normal file contents,
while the filesystem only stores ciphertext.

## Random Access And Indexing

The storage implementation also supports byte-range reads for streamable access.

- `build_chunk_index()` walks the encrypted file and records the ciphertext and
  plaintext offsets for each chunk.
- `iter_decrypted_byte_range()` uses that index to decrypt only the required
  chunk range.
- `EncryptedStorage` caches the chunk index using path, modification time, and
  file size as the cache key.

This avoids decrypting the whole file when only a portion of the plaintext is
needed.

## How Encryption Is Detected

`EncryptedStorage.is_encrypted(name)` checks whether the raw file starts with
the expected magic prefix `LXENC01\n`.

That check is intentionally simple:

- if the magic prefix is present, the file is treated as encrypted
- if the prefix is absent, the file is treated as plaintext or unsupported

## Repair Path For Accidentally Plaintext Files

The `repair_managed_payloads` management command exists for cases where a file
was copied directly into managed storage and bypassed the encrypted save path.

The command:

1. Verifies that Django `default_storage` is actually `EncryptedStorage`
2. Scans the managed storage root, or a `--path-prefix` subtree
3. Skips symlinks
4. Uses `is_encrypted()` to classify each regular file
5. Re-encrypts plaintext files in place with
   `EncryptedStorage.repair_plaintext_file()`

`repair_plaintext_file()` works by:

1. Opening the existing on-disk file as raw plaintext
2. Encrypting it into a temp file in the same directory
3. Flushing and syncing the temp file
4. Copying the original file mode onto the temp file
5. Atomically replacing the plaintext file with the encrypted version

This is an in-place repair of storage state, not a decryption step.

## Verification Command

The `verify_encrypted_storage` management command performs a round-trip probe:

1. Writes a unique plaintext probe through Django storage
2. Reads the probe back through Django storage and verifies the plaintext
3. Reads the raw file directly from disk
4. Fails if the plaintext appears directly on disk
5. Fails if the file does not start with the encrypted-file magic header

Run `python manage.py verify_encrypted_storage` under the service identity.
This writes a synthetic probe. The default command reports success only after
deletion and a check for residual ciphertext. Use `--keep` only for an
authorized investigation. It leaves an encrypted probe and prints the relative
name. Restrict command output and remove the probe through managed storage.
A successful probe covers the current write key and that one authenticated read.
It cannot attest to every historical key, artifact or disk mount.

## Identity and audit checks

| Question | Authority | Safe diagnostic |
| --- | --- | --- |
| Can managed media be read? | The Django encrypted storage backend and Rust `endoreg_crypto` framing and authentication | Run the probe. Stop on any key, authentication or cleanup error. Preserve the existing keys. |
| Was the local pseudonym saved? | The patient API and the patient record in SQL | The TypeScript client accepts a server receipt only for the requested ID with `persisted=true`. Inspect the HTTP status and missing field names, never the hash. |
| Can identity data reach a browser? | `IdentityHashResponseMiddleware` delegates field classification to the native Rust identity boundary | HTTP 409 with `identity_hash_response_blocked` requires correcting the response producer. Do not copy the offending payload into logs. |
| Was the recorded history intact? | `AuditLedger.verify_snapshot()` and `lx_dtypes.models.contracts.audit_ledger.AuditLedgerHashPayload` in the audit ledger contract | Check the latest observation below. The chain alone cannot prove correct patient matching, media anonymization or export eligibility. |

A pseudonym remains sensitive. A validated media identity commit can link local
patient and examination hashes to a case in the protected ledger. Keep that
data on the source node. Neither a pseudonym nor a verified chain grants
permission to export raw files. Anonymization approval and segment validation
remain independent gates.

### Live dashboard and troubleshooting

Use **Annotationen** (`/annotationen`). The page reads
`GET /endoreg-api/audit-ledger/integrity/` on open, every minute after the
previous request finishes, and on **Status aktualisieren**. The displayed time
is the server scan time. Refreshing the page does not scan the ledger.
The status is global. It contains no patient or center breakdown.

The web service and maintenance worker must use the same database and an
endoreg-db build containing migration `0129_audit_integrity_status` and its
predecessor `0128_finding_tag_assignment`. Check with
`python manage.py showmigrations endoreg_db`. Apply through the normal migration
workflow before enabling the new worker and dashboard. Confirm a single Beat
scheduler dispatches `audit-ledger-integrity-refresh` to the maintenance queue.
The default interval is five minutes. A legacy process-local cache result
cannot establish a verified dashboard state.

| Observation | Next check |
| --- | --- |
| Unknown, no time | Confirm migrations, Beat and a worker consuming the maintenance queue. |
| Unknown after a new append | Wait for the next scan. The previously checked head differs. |
| Stale | Check clock synchronization and worker backlog. Two scan intervals have elapsed or the timestamp is in the future. |
| Unavailable or error | Check authentication, matching package versions, SQL availability and the structured event name. |
| Failed | Stop approval and export work, preserve the database and logs, and escalate. Never edit hashes or reset the head. |

For a controlled full scan run
`python manage.py refresh_audit_ledger_integrity --once --pretty --fail-on-non-verified`.
It holds the append lock and uses memory proportional to ledger size. Avoid
running it in a polling loop. A skipped lock is a nonzero result in strict mode.
Protect CLI output, which includes internal evidence. See
`docs/audit_ledger_operations.md` in endoreg-db for recovery and trust limits.

## Operational Notes

- The application service must be able to read the configured master key file.
- If encrypted storage is active but the key cannot be read, Django storage
  initialization fails and repair or verification commands will not run.
- The file header contains the wrapped per-file DEK and nonce metadata, but not
  the long-lived master key itself.
- Encryption at this layer protects managed files on disk. It does not replace
  deployment requirements such as protected mounts, strict permissions, and
  transport security controls.

## Related Files

- `/home/admin/dev/lx-annotate/lx_annotate/storage/encryption.py`
- `/home/admin/dev/lx-annotate/lx_annotate/storage/encrypted.py`
- `/home/admin/dev/lx-annotate/lx_annotate/management/commands/repair_managed_payloads.py`
- `/home/admin/dev/lx-annotate/lx_annotate/management/commands/verify_encrypted_storage.py`
- `/home/admin/dev/lx-annotate/docs/guides/deployment-strategy.md`
- `/home/admin/dev/lx-annotate/docs/guides/wheel-deployment.md`
