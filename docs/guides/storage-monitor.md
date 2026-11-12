# Storage monitoring center

Scope and verification are tracked in [StorageOptimization.yml](../../feature-tracking/StorageOptimization.yml), criterion `storage_monitor`.

The `/speicher` page inventories local video and report records in every persisted state, upload jobs, and files below the runtime storage, import, transcoding, quarantine and migration-staging roots. File references, recorded video generations, streaming directories, frame directories and upload provenance are reconciled with the filesystem. Missing references and unindexed files remain visible. This is a local inventory, not a remote storage-node inventory.

Search matches filenames, runtime-relative paths, database identifiers, references and displayed metadata. The table supports state/type filters, pagination, expandable metadata, associated artifact sizes and explicit selection. Filesystem capacity is independent of table filters; the inventory byte total counts each observed file once, not the aggregate media rows again. An inventory above 100,000 entries fails explicitly instead of returning a silently truncated result.

Access requires global center administration or the exact `storage:monitor` group. Only global administrators can delete. The API never serves file contents or keys. Responses are private and not cached.

Deletion requires confirmation of the displayed scope. Signed observations expire after five minutes. Media actions call their owning deletion service, preserving its processing and reference guards. Associated artifacts are removed through their medium; the interface does not unlink a current master or streaming segment individually. Unindexed regular import files can be deleted individually after acquiring the import source lock and repeating the reference and inode/size/timestamp checks. Symlinks, hard links and lock files are protected. Unassigned files outside the import boundary remain visible but require ownership reconciliation; this page does not bypass quarantine retention or turn absent database rows into an automatic cleanup authorization.

### Cleanup (reaper) records

The type filter "Bereinigung" lists the records of every automatic cleanup lane. Each lane classifies its own records with the same rules as its periodic run. The "Bereinigung" column shows the lane, its decision, the reason and the reclaimable bytes:

| Lane | Record | Deletion |
| --- | --- | --- |
| Upload-source reaper | Every upload job; the reaper's view for jobs in its candidate set | Upload source files through `apply_upload_job_source_cleanup`; the upload job row stays |
| Orphaned upload directory | `upload_jobs/<tier>/<prefix>/<upload job id>/` | `reap_upload_staging_orphan` |
| Temporary attempt artifact | Each owner unit in the transcoding root | `reap_transient_artifact` |
| Superseded processed generation | Each video with pending generation receipts | `cleanup_processed_video_generations` with apply; the current video stays |
| Local copy after hub transfer | Each eligible outbound video transfer | `cleanup_verified_local_processed_video`; offered only on sender nodes, never on a central hub |

The page has no deletion logic of its own for these records. A manual delete only runs the lane's verified single-record deletion now instead of at the next scheduled run. It is offered only when the lane decides `delete`, and the lane revalidates every guard immediately before deleting. Records blocked by active owners, references, leases, symbolic links, the grace period or retention show the lane's reason and cannot be deleted here. The host switch `UPLOAD_JOB_SOURCE_REAPER_APPLY_ENABLED=false` also refuses manual deletion for the endoreg-db lanes. The hub transfer lane follows its job's cleanup policy.

Upload sources are deleted only through the upload-source reaper. There is no separate administrative source deletion that ignores the retention policy; sources of `preserve_source` jobs, or failed jobs without a successful replacement, stay protected.

A failed deletion can have already removed some files through the owning service. The page reports each successful or failed action separately and reloads the inventory. A failed inventory refresh clears stale rows. This page changes no automatic cleanup policy, remote host or production deployment.
