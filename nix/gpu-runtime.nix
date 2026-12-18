# CUDA user-space libraries follow uv.lock. The host supplies the NVIDIA driver
# through CDI; never bake a host driver or a build-time libcuda stub into the image.
pkgs: final: prev:
let
  inherit (pkgs) lib;
  site = pkgs.python312.sitePackages;
  # CUDA 13 wheels share nvidia/cu13/lib except the independently named libraries.
  cudaComponents = {
    nvidia-cudnn-cu13 = "cudnn";
    nvidia-cusparselt-cu13 = "cusparselt";
    nvidia-nccl-cu13 = "nccl";
    nvidia-nvshmem-cu13 = "nvshmem";
  };
  cudaNames = builtins.filter (lib.hasPrefix "nvidia-") (
    map (p: p.name) (builtins.fromTOML (builtins.readFile ../uv.lock)).package
  );
  libraryPath = name: "${final.${name}}/${site}/nvidia/${cudaComponents.${name} or "cu13"}/lib";
  cudaLibraryPaths = map libraryPath cudaNames;
  nativeDependencies = {
    nvidia-cudnn-cu13 = [ "nvidia-cublas" ];
    nvidia-cusolver = [
      "nvidia-cublas"
      "nvidia-cusparse"
      "nvidia-nvjitlink"
    ];
    nvidia-cusparse = [ "nvidia-nvjitlink" ];
  };
  withNativeLibraries =
    name: dependencies:
    prev.${name}.overrideAttrs (old: {
      nativeBuildInputs = (old.nativeBuildInputs or [ ]) ++ [ pkgs.autoAddDriverRunpath ];
      buildInputs =
        (old.buildInputs or [ ])
        ++ map (dep: final.${dep}) dependencies
        ++ lib.optional (name == "nvidia-cudnn-cu13") pkgs.zlib;
      # Single-host CDI needs neither RDMA nor MPI/SHMEM cluster transports.
      postInstall =
        (old.postInstall or "")
        + lib.optionalString (name == "nvidia-cufile") ''
          rm "$out/${site}/nvidia/cu13/lib/libcufile_rdma.so.1"
        ''
        + lib.optionalString (name == "nvidia-nvshmem-cu13") ''
          rm "$out/${site}/nvidia/nvshmem/lib/"nvshmem_{bootstrap_{mpi,pmix,shmem},transport_{ibdevx,ibgda,libfabric,ucx}}.so.3
        '';
      # libcuda is the only intentional unresolved ELF dependency: it is supplied
      # by the selected host driver at runtime. All CUDA user-space libs must resolve.
      autoPatchelfIgnoreMissingDeps = [ "libcuda.so.1" ];
      appendRunpaths = (old.appendRunpaths or [ ]) ++ map libraryPath dependencies;
      preFixup =
        (old.preFixup or "")
        + lib.concatMapStrings (dep: ''
          addAutoPatchelfSearchPath "${libraryPath dep}"
        '') dependencies;
    });
in
lib.genAttrs cudaNames (name: withNativeLibraries name (nativeDependencies.${name} or [ ]))
// {
  torch = (withNativeLibraries "torch" cudaNames).overrideAttrs (old: {
    # Stripping upstream CUDA binaries can damage aligned ELF segments.
    dontStrip = true;
    passthru = (old.passthru or { }) // {
      cudaRuntimeLibraryPath = lib.concatStringsSep ":" cudaLibraryPaths;
    };
  });
  torchvision = withNativeLibraries "torchvision" cudaNames;
  torchaudio = withNativeLibraries "torchaudio" cudaNames;
  onnxruntime-gpu = (withNativeLibraries "onnxruntime-gpu" cudaNames).overrideAttrs (old: {
    # This profile supports CUDA EP, not TensorRT. Remove the optional provider
    # rather than admitting unresolved TensorRT dependencies to the image.
    postInstall = (old.postInstall or "") + ''
      rm "$out/${site}/onnxruntime/capi/libonnxruntime_providers_tensorrt.so"
    '';
  });
}
