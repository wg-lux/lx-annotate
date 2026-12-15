# CUDA user-space libraries follow uv.lock. The host supplies the NVIDIA driver
# through CDI; never bake a host driver or a build-time libcuda stub into the image.
pkgs: final: prev:
let
  inherit (pkgs) lib;
  site = pkgs.python312.sitePackages;
  cudaComponents = {
    nvidia-cublas-cu12 = "cublas";
    nvidia-cuda-cupti-cu12 = "cuda_cupti";
    nvidia-cuda-nvrtc-cu12 = "cuda_nvrtc";
    nvidia-cuda-runtime-cu12 = "cuda_runtime";
    nvidia-cudnn-cu12 = "cudnn";
    nvidia-cufft-cu12 = "cufft";
    nvidia-curand-cu12 = "curand";
    nvidia-cusolver-cu12 = "cusolver";
    nvidia-cusparse-cu12 = "cusparse";
    nvidia-nccl-cu12 = "nccl";
    nvidia-nvjitlink-cu12 = "nvjitlink";
    nvidia-nvtx-cu12 = "nvtx";
  };
  cudaNames = builtins.attrNames cudaComponents;
  libraryPath = name: "${final.${name}}/${site}/nvidia/${cudaComponents.${name}}/lib";
  cudaLibraryPaths = map libraryPath cudaNames;
  # ELF dependencies between wheel outputs need explicit build edges. In
  # particular cuSPARSE dynamically links nvJitLink although its wheel metadata
  # does not declare that dependency.
  nativeDependencies = {
    nvidia-cudnn-cu12 = [ "nvidia-cublas-cu12" ];
    nvidia-cufft-cu12 = [ "nvidia-nvjitlink-cu12" ];
    nvidia-cusolver-cu12 = [
      "nvidia-cublas-cu12"
      "nvidia-cusparse-cu12"
      "nvidia-nvjitlink-cu12"
    ];
    nvidia-cusparse-cu12 = [ "nvidia-nvjitlink-cu12" ];
  };
  withNativeLibraries =
    name: dependencies:
    prev.${name}.overrideAttrs (old: {
      nativeBuildInputs = (old.nativeBuildInputs or [ ]) ++ [ pkgs.autoAddDriverRunpath ];
      buildInputs = (old.buildInputs or [ ]) ++ map (dep: final.${dep}) dependencies;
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
