{
  description = "Pure packaged LX-Annotate with Nixtest coverage";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-24.11";
    flake-utils.url = "github:numtide/flake-utils";

    uv2nix.url = "github:pyproject-nix/uv2nix/5d1b2cb4fe3158043fbafbbe2e46238abbc954b0";
    pyproject-nix.url = "github:pyproject-nix/pyproject.nix/b0d513eeeebed6d45b4f2e874f9afba2021f7812";
    pyproject-build-systems.url = "github:pyproject-nix/build-system-pkgs/04e9c186e01f0830dad3739088070e4c551191a4";

    nixtest.url = "gitlab:TECHNOFAB/nixtest?dir=lib";

    endoreg-db = {
      url = "github:wg-lux/endoreg-db/prototype";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    lx-data-models = {
      url = "github:wg-lux/lx-data-models";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    inputs@{
      self,
      nixpkgs,
      flake-utils,
      uv2nix,
      pyproject-nix,
      pyproject-build-systems,
      nixtest,
      ...
    }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
      ];
    in
    {
      nixosModules.default = import ./nix/module.nix;
    }
    // flake-utils.lib.eachSystem systems (
      system:
      let
        pkgs = import nixpkgs {
          inherit system;
          config.allowUnfree = true;
        };

        ntlib = nixtest.lib { inherit pkgs; };

        workspace = uv2nix.lib.workspace.loadWorkspace {
          workspaceRoot = ./.;
        };

        cpuWheels = (import ./nix/cpu-wheels.nix).${system};

        uvOverlay = workspace.mkPyprojectOverlay {
          sourcePreference = "wheel";
        };

        mkPythonSet =
          cuda:
          (pkgs.callPackage pyproject-nix.build.packages {
            python = pkgs.python312;
          }).overrideScope
            (
              pkgs.lib.composeManyExtensions (
                [
                  pyproject-build-systems.overlays.wheel
                  uvOverlay
                  (
                    final: prev:
                    let
                      setuptoolsBackedPackages = [
                        "antlr4-python3-runtime"
                        "bibtexparser"
                        "connection-pool"
                        "docopt"
                        "encodec"
                        "ffprobe"
                        "googlemaps"
                        "langdetect"
                        "ordereddict"
                        "pptree"
                        "py-ubjson"
                        "python-environ"
                        "sops"
                        "sqlitedict"
                        "tesseract"
                        "wikipedia-api"
                      ];
                      withSetuptools =
                        pkg:
                        pkg.overrideAttrs (old: {
                          nativeBuildInputs = (old.nativeBuildInputs or [ ]) ++ [ final.setuptools ];
                        });
                      withCpuWheel =
                        name: package:
                        package.overrideAttrs (old: {
                          src =
                            if cuda then
                              old.src
                            else
                              pkgs.fetchurl (
                                cpuWheels.${name}
                                // {
                                  name = pkgs.lib.replaceStrings [ "%2B" ] [ "+" ] (builtins.baseNameOf cpuWheels.${name}.url);
                                }
                              );
                          buildInputs =
                            (old.buildInputs or [ ])
                            ++ pkgs.lib.optionals (name == "torchaudio") [
                              pkgs.ffmpeg_6-headless
                              pkgs.sox
                            ];
                          # Torio ships alternative plugins for FFmpeg 4, 5 and 6.
                          # Package the supported FFmpeg 6 plugin with its libraries.
                          postInstall =
                            (old.postInstall or "")
                            + pkgs.lib.optionalString (name == "torchaudio") ''
                              rm "$out/${pkgs.python312.sitePackages}/torio/lib/"*ffmpeg[45].so
                            '';
                          preFixup =
                            (old.preFixup or "")
                            +
                              pkgs.lib.optionalString
                                (builtins.elem name [
                                  "torchaudio"
                                  "torchvision"
                                ])
                                ''
                                  addAutoPatchelfSearchPath "${final.torch}/${pkgs.python312.sitePackages}/torch/lib"
                                '';
                        });
                      cudaWheelDependencyNames = [
                        "nvidia-cublas-cu12"
                        "nvidia-cuda-cupti-cu12"
                        "nvidia-cuda-nvrtc-cu12"
                        "nvidia-cuda-runtime-cu12"
                        "nvidia-cudnn-cu12"
                        "nvidia-cufft-cu12"
                        "nvidia-curand-cu12"
                        "nvidia-cusolver-cu12"
                        "nvidia-cusparse-cu12"
                        "nvidia-nccl-cu12"
                        "nvidia-nvjitlink-cu12"
                        "nvidia-nvtx-cu12"
                        "triton"
                      ];
                      torchWithoutCudaDependencies = prev.torch.overrideAttrs (old: {
                        passthru = (old.passthru or { }) // {
                          dependencies = builtins.removeAttrs old.passthru.dependencies cudaWheelDependencyNames;
                        };
                      });
                    in
                    pkgs.lib.genAttrs setuptoolsBackedPackages (name: withSetuptools prev.${name})
                    // {
                      numba = prev.numba.overrideAttrs (old: {
                        buildInputs = (old.buildInputs or [ ]) ++ [ pkgs.tbb_2021_11 ];
                      });
                      onnxruntime-gpu = withCpuWheel "onnxruntime-gpu" prev.onnxruntime-gpu;
                      torch = withCpuWheel "torch" (if cuda then prev.torch else torchWithoutCudaDependencies);
                      torchaudio = withCpuWheel "torchaudio" prev.torchaudio;
                      torchvision = withCpuWheel "torchvision" prev.torchvision;
                    }
                  )
                ]
                ++ pkgs.lib.optional cuda (import ./nix/gpu-runtime.nix pkgs)
              )
            );

        pythonSet = mkPythonSet false;
        resolvedUvDeps = pythonSet.resolveVirtualEnv workspace.deps.default;

        pythonDeps = builtins.filter (
          drv:
          let
            depName = drv.pname or (pkgs.lib.getName drv);
          in
          depName != "lx-annotate" && depName != "lx_annotate"
        ) resolvedUvDeps;

        featureProviders = {
          endoreg-db = inputs.endoreg-db.packages.${system}.default;
          lx-data-models = inputs.lx-data-models.packages.${system}.lx-dtypes;
        };

        frontend = pkgs.callPackage ./frontend/default.nix { };

        feature-specifications = pkgs.callPackage ./feature-package.nix { };

        runtimeLibs = [
          pkgs.stdenv.cc.cc.lib # Provides libstdc++.so.6, libgcc_s.so.1, libgomp.so.1
          pkgs.tbb # Provides libtbb.so
          pkgs.zlib # Commonly required by data/image processors
          pkgs.glib # Required if any underlying tools utilize core utilities
        ];

        lx-annotate = pkgs.callPackage ./package.nix {
          inherit
            runtimeLibs
            frontend
            pythonDeps
            featureProviders
            ;
          featureSpecifications = feature-specifications;
        };

        image = pkgs.callPackage ./nix/image.nix { inherit lx-annotate; };
        image-check = pkgs.callPackage ./nix/image-check.nix { inherit lx-annotate; };
        image-release = pkgs.callPackage ./nix/image-release.nix { };
        cudaPythonSet = mkPythonSet true;
        cudaPythonDeps = builtins.filter (
          drv:
          !(builtins.elem (drv.pname or (pkgs.lib.getName drv)) [
            "lx-annotate"
            "lx_annotate"
          ])
        ) (cudaPythonSet.resolveVirtualEnv workspace.deps.default);
        lx-annotate-cuda = lx-annotate.override {
          pythonDeps = cudaPythonDeps;
          extraRuntimeLibraryPath = cudaPythonSet.torch.cudaRuntimeLibraryPath;
        };
        image-cuda = pkgs.callPackage ./nix/image.nix {
          lx-annotate = lx-annotate-cuda;
          profile = "cuda";
        };
        image-check-cuda = pkgs.callPackage ./nix/image-check.nix {
          lx-annotate = lx-annotate-cuda;
          profile = "cuda";
        };

        nixtestSuite = ntlib.mkNixtest {
          modules = ntlib.autodiscover { dir = ./nix/tests; };
          args = {
            inherit pkgs ntlib;
            lxAnnotate = lx-annotate;
            lxAnnotateModule = self.nixosModules.default;
          };
        };
      in
      {
        packages = {
          default = lx-annotate;
          inherit frontend feature-specifications lx-annotate;
          inherit image image-check image-release;
          nixtest = nixtestSuite;
        }
        // pkgs.lib.optionalAttrs (system == "x86_64-linux") {
          inherit lx-annotate-cuda image-cuda image-check-cuda;
        };

        apps.default = {
          type = "app";
          program = "${lx-annotate}/bin/lx-annotate-web";
        };
        apps.image-release = {
          type = "app";
          program = "${image-release}/bin/lx-annotate-image-release";
        };
        apps.image-check = {
          type = "app";
          program = "${image-check}/bin/lx-annotate-image-check";
        };

        checks = {
          package = lx-annotate;
          frontend = frontend;
          nixtest = nixtestSuite;
        };
      }
    );
}
