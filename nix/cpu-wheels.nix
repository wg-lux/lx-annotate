# CPU variants of the versions in uv.lock. Hashes come from the official
# PyTorch CPU index and PyPI; keep these in step with dependency upgrades.
{
  x86_64-linux = {
    torch = {
      url = "https://download.pytorch.org/whl/cpu/torch-2.5.1%2Bcpu-cp312-cp312-linux_x86_64.whl";
      sha256 = "4856f9d6925121d13c2df07aa7580b767f449dfe71ae5acde9c27535d5da4840";
    };
    torchaudio = {
      url = "https://download.pytorch.org/whl/cpu/torchaudio-2.5.1%2Bcpu-cp312-cp312-linux_x86_64.whl";
      sha256 = "b7fbd9c264dcbe28efb061364c76d3770eb13ae692d2982949b583edfb9ed7f5";
    };
    torchvision = {
      url = "https://download.pytorch.org/whl/cpu/torchvision-0.20.1%2Bcpu-cp312-cp312-linux_x86_64.whl";
      sha256 = "5f46c7ac7f00a065cb40bfb1e1bfc4ba16a35f5d46b3fe70cca6b3cea7f822f7";
    };
    onnxruntime-gpu = {
      url = "https://files.pythonhosted.org/packages/7c/43/2a4e04f8dbeffad19bbcced4bcd4289bf478921518437404d6b92bdf213b/onnxruntime-1.26.0-cp312-cp312-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl";
      sha256 = "9b6dd70599005bd1bf29779f04a91978b92b5e719c11a20068a8f8e535f725b6";
    };
  };
  aarch64-linux = {
    torch = {
      url = "https://download.pytorch.org/whl/cpu/torch-2.5.1-cp312-cp312-manylinux_2_17_aarch64.manylinux2014_aarch64.whl";
      sha256 = "36d1be99281b6f602d9639bd0af3ee0006e7aab16f6718d86f709d395b6f262c";
    };
    torchaudio = {
      url = "https://download.pytorch.org/whl/cpu/torchaudio-2.5.1-cp312-cp312-linux_aarch64.whl";
      sha256 = "6bb65416405f40e00b20701257c16e7493bfdd7188e02e87cc5b389c31c10c2c";
    };
    torchvision = {
      url = "https://download.pytorch.org/whl/cpu/torchvision-0.20.1-cp312-cp312-linux_aarch64.whl";
      sha256 = "9f853ba4497ac4691815ad41b523ee23cf5ba4f87b1ce869d704052e233ca8b7";
    };
    onnxruntime-gpu = {
      url = "https://files.pythonhosted.org/packages/f6/a0/3f9d896a0385a36bd04345d6d0b802821a5782adde562e7e135f6bb71c73/onnxruntime-1.26.0-cp312-cp312-manylinux_2_27_aarch64.manylinux_2_28_aarch64.whl";
      sha256 = "91f2bb870a4b9224eba0a6728c1fa7a9e552b8e59e1083c51fbbc3d013f2b5c0";
    };
  };
}
