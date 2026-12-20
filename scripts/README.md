# Scripts Directory

Utility scripts for LX-Annotate.

## Current Structure

```text
scripts/
├── README.md, README_FileWatcher.md, DOCUMENTATION_INDEX.md, SCRIPT_REFERENCE.md
├── cuda/                              CUDA diagnostics
├── utilities/                         GPU and LuxNix compatibility checks
├── assert_dirs.py                     assert required directories exist
├── bump_release_version.py            update every release version from one source
├── check_queue_retirement.py          Redis/Celery snapshot before retiring frame extraction
├── dev_setup.py                       local development stack on loopback with synthetic data
├── diagnose_watcher.py                watcher diagnostics
├── environment.py                     switch .env between development, production and central
├── evaluate_runtime_check_bundle.py   verify the shipped migration bundle against runtime checks
├── fetch_db_pwd_file.py               copy the database password file between configured paths
├── generate_core_concept_type_matrix.py
├── hf_cache_manager.py                Hugging Face cache location and cleanup
├── image-release.py                   build and verify one immutable image
├── lint_structure.py                  validate structure.yml manifests
├── migrate_data_dir.py                compatibility entrypoint for video/PDF reconciliation
├── run-backend-checks.sh              backend checks
├── start_filewatcher.sh               watcher setup and service control
├── storage_monitor.py                 storage usage checks
└── lx-filewatcher.service             systemd unit for the watcher
```

## Key Scripts

- `python manage.py run_filewatcher`: watches the import directories and processes new files
- `start_filewatcher.sh`: setup and service control wrapper for the watcher
- `diagnose_watcher.py`: diagnostics for watcher configuration/runtime issues
- `storage_monitor.py`: storage usage checks
- `hf_cache_manager.py`: manage Hugging Face cache location and cleanup
- `fetch_db_pwd_file.py`: copies the file at `LX_MAINTENANCE_PASSWORD_FILE` to `DB_PWD_FILE` with mode 600

## CUDA Scripts (`scripts/cuda/`)

- `minimal_cuda_test.py`
- `debug_cuda_pytorch.py`
- `test_cuda_paths.py`
- `test_cuda_detailed.py`

See `scripts/cuda/README.md` for usage details.

## Utility Scripts (`scripts/utilities/`)

- `gpu-check.py`: quick GPU availability check
- `test_luxnix_compatibility.py`: environment compatibility checks

## Common Commands

File watcher (development):

```bash
./scripts/start_filewatcher.sh dev
```

Run watcher directly:

```bash
python manage.py run_filewatcher
```

CUDA quick test:

```bash
python scripts/cuda/minimal_cuda_test.py
```

GPU check:

```bash
python scripts/utilities/gpu-check.py
```

## Notes on Legacy Paths

Some older docs in this repository refer to `scripts/core/*` paths.
Those paths are not present in the current tree. Use the script locations documented in this file.
