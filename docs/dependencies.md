---
orphan: true
---

# LX-Annotate dependency inventory

Version 1.9.6 candidate. [Python requirements](../pyproject.toml) use the GPU extra of lx-anonymizer and binary and pool extras of psycopg. Versions and wheel availability come from [uv.lock](../uv.lock) for CPython 3.12 on Linux x86-64. A locked wheel does not establish installation success or other platform support. License labels come from matching installed distribution metadata and the [frontend lock](../frontend/package-lock.json). Open refers to declared software licenses. Weight rights require separate evidence.

## Python

| Scope | Distribution | Version | Open source and license | Wheel |
|---|---|---|---|---|
| Build | hatchling | ≥1.29.0 | Unknown locally | Outside lock |
| Runtime | asgiref | 3.12.1 | Yes, BSD-3-Clause | Yes |
| Runtime | celery | 5.6.3 | Yes, BSD-3-Clause | Yes |
| Runtime | cryptography | 48.0.1 | Yes, Apache-2.0 OR BSD-3-Clause | Yes |
| Runtime | daphne | 4.2.2 | Yes, BSD | Yes |
| Runtime | decord | 0.6.0 | Yes, Apache (version unspecified) | Yes |
| Runtime | django-cors-headers | 4.9.0 | Yes, MIT | Yes |
| Runtime | django-environ | 0.13.0 | Yes, MIT | Yes |
| Runtime | django-extensions | 4.1 | Yes, MIT | Yes |
| Runtime | django-linear-migrations | 2.19.0 | Yes, MIT | Yes |
| Runtime | django-modeltranslation | 0.20.3 | Yes, BSD-3-Clause | Yes |
| Runtime | django-ninja | 1.5.3 | Yes, MIT License | Yes |
| Runtime | django-vite | 3.1.0 | Yes, Apache License, Version 2.0 | Yes |
| Runtime | django | 6.0.11 | Yes, BSD-3-Clause | Yes |
| Runtime | djangorestframework | 3.18.3 | Yes, BSD-3-Clause | Yes |
| Runtime | drf-spectacular | 0.29.0 | Yes, BSD-3-Clause | Yes |
| Runtime | endoreg-db | 2.0.0 | Yes, GPLv3 | Yes |
| Runtime | gunicorn | 26.0.0 | Yes, MIT | Yes |
| Runtime | lx-anonymizer | 1.1.6 | Yes, MIT License | Yes |
| Runtime | lx-dtypes | 0.9.3 | Yes, MIT License | Yes |
| Runtime | mozilla-django-oidc | 5.0.2 | Yes, MPL-2.0 | Yes |
| Runtime | numba | 0.65.1 | Yes, BSD | Yes |
| Runtime | numpy | 2.4.6 | Yes, BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 | Yes |
| Runtime | pillow | 13.0.0 | Yes, MIT-CMU | Yes |
| Runtime | psycopg | 3.3.4 | Yes, LGPL-3.0-only | Yes |
| Runtime | pydantic-settings | 2.14.1 | Yes, MIT | Yes |
| Runtime | pydantic | 2.13.4 | Yes, MIT | Yes |
| Runtime | python-dotenv | 1.2.2 | Yes, BSD-3-Clause | Yes |
| Runtime | redis | 6.4.0 | Yes, MIT | Yes |
| Runtime | requests | 2.34.2 | Yes, Apache-2.0 | Yes |
| Runtime | secretspec | 0.21.1 | Yes, Apache-2.0 | Yes |
| Runtime | sops | 1.18 | Yes, MPL-2.0 | Source only |
| Runtime | streamlit | 1.67.0 | Yes, Apache-2.0 | Yes |
| Runtime | torch | 2.11.0 | Yes, BSD-3-Clause | Yes |
| Runtime | torchaudio | 2.11.0 | Yes, BSD-2-Clause | Yes |
| Runtime | torchvision | 0.26.0 | Yes, BSD | Yes |
| Runtime | transformers | 4.45.0 | Yes, Apache 2.0 License | Yes |
| Runtime | watchdog | 6.0.0 | Yes, Apache-2.0 | Yes |
| Runtime | whitenoise | 6.12.0 | Yes, MIT | Yes |
| Dev | black | 26.5.1 | Yes, MIT | Yes |
| Dev | build | 1.5.0 | Yes, MIT | Yes |
| Dev | django-stubs | 6.0.5 | Yes, MIT | Yes |
| Dev | djangorestframework-types | 0.9.0 | Yes, MIT | Yes |
| Dev | flake8 | 7.3.0 | Yes, MIT | Yes |
| Dev, docs | furo | 2025.12.19 | Yes, MIT License | Yes |
| Dev, docs | linkify-it-py | 2.1.0 | Yes, MIT | Yes |
| Dev | mypy | 2.1.0 | Yes, MIT | Yes |
| Dev, docs | myst-parser | 5.1.0 | Yes, MIT License | Yes |
| Dev | pip | 26.1.2 | Yes, MIT | Yes |
| Dev | pre-commit | 4.6.1 | Yes, MIT | Yes |
| Dev | prek | 0.5.3 | Yes, MIT | Yes |
| Dev | pytest-cov | 7.1.0 | Yes, MIT | Yes |
| Dev | pytest-django | 4.12.0 | Yes, BSD-3-Clause | Yes |
| Dev | pytest-env | 1.6.0 | Yes, MIT License | Yes |
| Dev | pytest-mypy-plugins | 4.0.3 | Yes, MIT | Yes |
| Dev | pytest-postgresql | 9.1.0 | Yes, LGPL-3.0-or-later | Yes |
| Dev | pytest-xdist | 3.8.0 | Yes, MIT | Yes |
| Dev | pytest | 9.0.3 | Yes, MIT | Yes |
| Dev | radon | 6.0.1 | Yes, MIT | Yes |
| Dev | ruff | 0.15.17 | Yes, MIT | Yes |
| Dev, docs | sphinx-autodoc-typehints | 3.5.2 | Yes, MIT | Yes |
| Dev, docs | sphinx-copybutton | 0.5.2 | Yes, MIT License | Yes |
| Dev, docs | sphinx | 8.2.3 | Yes, BSD-2-Clause | Yes |
| Dev | twine | 6.2.0 | Yes, Apache-2.0 | Yes |
| Dev | typebridge-check | 0.0.1 | Yes, MIT | Yes |
| Dev | types-requests | 2.33.0.20260518 | Yes, Apache-2.0 | Yes |

## JavaScript

The root package delegates commands and declares no dependencies. [Frontend requirements](../frontend/package.json) use npm archives, so Python wheels and model weights do not apply.

| Scope | npm package | Version | Open source and license |
|---|---|---|---|
| Runtime | @types/lodash-es | 4.17.12 | Yes, MIT |
| Runtime | camelcase-keys | 9.1.3 | Yes, MIT |
| Runtime | chart.js | 4.5.1 | Yes, MIT |
| Runtime | fflate | 0.8.3 | Yes, MIT |
| Runtime | filepond | 4.32.12 | Yes, MIT |
| Runtime | filepond-plugin-file-encode | 2.1.14 | Yes, MIT |
| Runtime | filepond-plugin-file-validate-size | 2.2.8 | Yes, MIT |
| Runtime | filepond-plugin-file-validate-type | 1.2.9 | Yes, MIT |
| Runtime | filepond-plugin-image-preview | 4.6.12 | Yes, MIT |
| Runtime | hls.js | 1.7.1 | Yes, Apache-2.0 |
| Runtime | js-cookie | 3.0.8 | Yes, MIT |
| Runtime | keycloak-js | 26.2.4 | Yes, Apache-2.0 |
| Runtime | lodash-es | 4.18.1 | Yes, MIT |
| Runtime | material-dashboard | 3.0.9 | Yes, MIT |
| Runtime | pdf-lib | 1.17.1 | Yes, MIT |
| Runtime | pdfjs-dist | 4.10.38 | Yes, Apache-2.0 |
| Runtime | pinia | 3.0.4 | Yes, MIT |
| Runtime | snakecase-keys | 8.1.0 | Yes, MIT |
| Runtime | uuid | 11.1.1 | Yes, MIT |
| Runtime | vue | 3.5.41 | Yes, MIT |
| Runtime | vue-filepond | 7.0.4 | Yes, MIT |
| Runtime | vue-router | 4.6.4 | Yes, MIT |
| Runtime | vue-virtual-scroller | 2.0.1 | Yes, MIT |
| Runtime | vuetify | 3.13.2 | Yes, MIT |
| Dev | @eslint/js | 9.39.5 | Yes, MIT |
| Dev | @pinia/testing | 1.0.3 | Yes, MIT |
| Dev | @rushstack/eslint-patch | 1.16.1 | Yes, MIT |
| Dev | @tsconfig/node20 | 20.1.10 | Yes, MIT |
| Dev | @types/js-cookie | 3.0.6 | Yes, MIT |
| Dev | @types/jsdom | 21.1.7 | Yes, MIT |
| Dev | @types/keycloak-js | 2.5.4 | Yes, MIT |
| Dev | @types/node | 20.19.43 | Yes, MIT |
| Dev | @typescript-eslint/parser | 8.67.0 | Yes, MIT |
| Dev | @vitejs/plugin-vue | 5.2.4 | Yes, MIT |
| Dev | @vitejs/plugin-vue-jsx | 4.2.0 | Yes, MIT |
| Dev | @vue/eslint-config-prettier | 10.2.0 | Yes, MIT |
| Dev | @vue/eslint-config-typescript | 14.9.0 | Yes, MIT |
| Dev | @vue/runtime-core | 3.5.41 | Yes, MIT |
| Dev | @vue/test-utils | 2.4.11 | Yes, MIT |
| Dev | @vue/tsconfig | 0.5.1 | Yes, MIT |
| Dev | axios | 1.19.0 | Yes, MIT |
| Dev | eslint | 9.39.5 | Yes, MIT |
| Dev | eslint-plugin-vue | 10.10.0 | Yes, MIT |
| Dev | globals | 14.0.0 | Yes, MIT |
| Dev | jiti | 2.7.0 | Yes, MIT |
| Dev | jsdom | 24.1.3 | Yes, MIT |
| Dev | npm-run-all | 4.1.5 | Yes, MIT |
| Dev | npm-run-all2 | 6.2.6 | Yes, MIT |
| Dev | openapi-typescript | 7.13.0 | Yes, MIT |
| Dev | prettier | 3.9.6 | Yes, MIT |
| Dev | rollup | 4.62.4 | Yes, MIT |
| Dev | rollup-plugin-webpack-stats | 2.1.11 | Yes, MIT |
| Dev | typescript | 5.4.5 | Yes, Apache-2.0 |
| Dev | vite | 6.4.3 | Yes, MIT |
| Dev | vite-plugin-vue-devtools | 7.7.10 | Yes, MIT |
| Dev | vitest | 3.2.7 | Yes, MIT |
| Dev | vue-eslint-parser | 10.4.1 | Yes, MIT |
| Dev | vue-tsc | 2.2.12 | Yes, MIT |
| Dev | yaml | 2.9.0 | Yes, ISC |

## Storage

Largest selected wheel downloads in the uv environment. These compressed sizes exclude unpacking, caches, Nix CPU substitutions and model files.

| Distribution | Version | Open source and license | Wheel MiB |
|---|---|---|---:|
| torch | 2.11.0 | Yes, BSD-3-Clause | 506.1 |
| nvidia-cublas | 13.1.0.3 | No, NVIDIA proprietary | 403.5 |
| nvidia-cudnn-cu13 | 9.19.0.56 | No, NVIDIA proprietary | 349.1 |
| onnxruntime-gpu | 1.26.0 | Yes, MIT | 264.1 |
| nvidia-cufft | 12.0.0.61 | No, NVIDIA proprietary | 204.2 |
| nvidia-cusolver | 12.0.4.66 | No, NVIDIA proprietary | 191.6 |

Vite emits the asset manifest. Removing django-webpack-loader and the unused pylint-django plugin drops seven packages including their exclusive dependencies (1,102,705 bytes of locked wheel downloads). Existing installations and caches are unchanged. The retained pre-commit pin already covered its redundant lower bound.

The frontend declares both npm-run-all and npm-run-all2 for overlapping commands, plus rollup-plugin-webpack-stats without a Vite registration. Changing this graph requires validating the [Nix npm hash](../frontend/default.nix) and build.

The [container checks](../container/tests/test_image.py) require torchaudio and numba independently of EndoReg. Direct requirements preserve their existing locked versions. The torchaudio requirement is exact because 2.11.1 fails to load with torch 2.11.0. The [Nix CPU pins](../nix/cpu-wheels.nix) select torchaudio 2.5.1 while uv locks 2.11.0. The installed 2.11.0 distribution lacks the torio.utils.ffmpeg_utils module exercised by the image check. Validate the CPU and CUDA images separately before treating those environments as equivalent. ONNX Runtime GPU comes through lx-anonymizer’s GPU extra.

## Model weights

| Asset | Open weights | Weight license | Evidence |
|---|---|---|---|
| Clinical inference checkpoints | Unknown | Per checkpoint, unverified | [Encrypted ModelMeta weights](guides/encrypted-model-weights-inference.md) are runtime inputs. No redistribution grant appears in the package manifests. |
| Models obtained through Transformers, Torch or downstream packages | Unknown | Per model and revision | The dependency locks identify libraries only. Check each model card and terms before redistribution. |
