#!/bin/bash
# 服务器环境安装脚本(llm 环境 + tts/stt 环境)
cd ~
mkdir -p ~/voice/models ~/voice/certs

cat > ~/.condarc <<'EOF'
channels:
  - defaults
default_channels:
  - https://mirrors.tuna.tsinghua.edu.cn/anaconda/pkgs/main
  - https://mirrors.tuna.tsinghua.edu.cn/anaconda/pkgs/r
custom_channels:
  conda-forge: https://mirrors.tuna.tsinghua.edu.cn/anaconda/cloud
show_channel_urls: true
EOF

export PATH=~/anaconda3/bin:$PATH
source ~/anaconda3/etc/profile.d/conda.sh
PIP="pip install -i https://pypi.tuna.tsinghua.edu.cn/simple --no-warn-script-location"

echo "=== [1/2] 创建 llm 环境 (transformers 5.x) ==="
conda create -y -n llm python=3.11 > /dev/null
conda activate /home/Data/zhijianbaicao/envs/llm
$PIP -q torch torchvision
$PIP -q "transformers>=5.0" accelerate pillow requests fastapi uvicorn pydantic
python -c "import torch, transformers; print('llm env OK:', torch.__version__, 'cuda=', torch.cuda.is_available(), '| transformers', transformers.__version__)"

echo "=== [2/2] 创建 tts 环境 (Audio8 TTS + Kyutai STT) ==="
conda create -y -n tts python=3.11 > /dev/null
conda activate /home/Data/zhijianbaicao/envs/tts
$PIP -q "torch<2.10" torchaudio
$PIP -q "transformers>=4.57,<5" soundfile safetensors numpy
$PIP -q moshi
python -c "import torch, soundfile; print('tts env OK:', torch.__version__, 'cuda=', torch.cuda.is_available())"
python -c "import moshi, sphn, sentencepiece; print('moshi/sphn/sentencepiece OK')"

echo "=== 全部完成 ==="
