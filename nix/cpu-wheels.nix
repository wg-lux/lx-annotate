# CPU variants of the versions in uv.lock. Hashes come from the official
# PyTorch CPU index and PyPI; keep these in step with dependency upgrades.
{
  x86_64-linux = {
    torch = {
      url = "https://download-r2.pytorch.org/whl/cpu/torch-2.11.0%2Bcpu-cp312-cp312-manylinux_2_28_x86_64.whl";
      sha256 = "f82e2ae20c1545bb03997d1cc3143d94e14b800038669ee1aca45808a9acc338";
    };
    torchaudio = {
      url = "https://download-r2.pytorch.org/whl/cpu/torchaudio-2.11.0%2Bcpu-cp312-cp312-manylinux_2_28_x86_64.whl";
      sha256 = "2354248848d06a9ae1e7a12165f800f0dda7df60ecac9fca892322b722b922c0";
    };
    torchvision = {
      url = "https://download-r2.pytorch.org/whl/cpu/torchvision-0.26.0%2Bcpu-cp312-cp312-manylinux_2_28_x86_64.whl";
      sha256 = "cf547dc0975eb40bc3249be4ccbeb736597d2c3ece305b1c4e5b7a5dd7363567";
    };
    onnxruntime-gpu = {
      url = "https://files.pythonhosted.org/packages/a3/81/55845186c20cba59f614991f4065dea148e48eeb9749893768c85ce64327/onnxruntime-1.32.0-cp312-cp312-manylinux_2_28_x86_64.whl";
      sha256 = "99e1074c4b2197accd5073052a465361be17b89c093b8ffb6e6bd8f986c52df8";
    };
  };
  aarch64-linux = {
    torch = {
      url = "https://download-r2.pytorch.org/whl/cpu/torch-2.11.0%2Bcpu-cp312-cp312-manylinux_2_28_aarch64.whl";
      sha256 = "70ecb2659af6373b7c5336e692e665605b0201ea21ff51aaea47e1d75ea6b5aa";
    };
    torchaudio = {
      url = "https://download-r2.pytorch.org/whl/cpu/torchaudio-2.11.0%2Bcpu-cp312-cp312-manylinux_2_28_aarch64.whl";
      sha256 = "b9dd2c6ac144001dc6dac38b564c1de73ac26ef0c195d5037c4a94990b0e2b5a";
    };
    torchvision = {
      url = "https://download-r2.pytorch.org/whl/cpu/torchvision-0.26.0%2Bcpu-cp312-cp312-manylinux_2_28_aarch64.whl";
      sha256 = "17f0b542331fc94230b4214c6d123f038af7330fd81019608c0d2402f3bc3079";
    };
    onnxruntime-gpu = {
      url = "https://files.pythonhosted.org/packages/4a/8f/1e43fb994513c7c7a9c6965272ef89d963c1bd4080993a6267bf913701d1/onnxruntime-1.32.0-cp312-cp312-manylinux_2_28_aarch64.whl";
      sha256 = "e36c187006e7a7c8b8d6d57f1a209dd63f52430dca6c282b177718ad6b841054";
    };
  };
}
