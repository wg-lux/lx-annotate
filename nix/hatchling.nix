# Hatchling new enough for pyproject.toml's build requirement (hatchling>=1.29.0) and
# for `core-metadata-version = "2.4"`, which nixos-24.11's hatchling 1.25 rejects
# ("Unknown metadata version `2.4`"). Metadata 2.4 (License-Expression) needs
# packaging>=24.2; nixos-24.11 ships 24.1. Both come from pinned PyPI wheels.
{ fetchPypi, python312Packages }:
let
  py = python312Packages;
  wheel =
    pname: version: hash: dependencies:
    py.buildPythonPackage {
      inherit pname version dependencies;
      format = "wheel";
      src = fetchPypi {
        inherit pname version hash;
        format = "wheel";
        dist = "py3";
        python = "py3";
      };
    };
  packaging = wheel "packaging" "24.2" "sha256-CauxvM0mXAH0o6o/en2wZLNlFNLLoZovaU/mFQRRp1k=" [ ];
in
wheel "hatchling" "1.29.0" "sha256-UK+TQygfNHhfqxLaguRF7Zh6bvs0/YwvwPbmYw28wbA=" [
  packaging
  py.pathspec
  py.pluggy
  py.trove-classifiers
]
