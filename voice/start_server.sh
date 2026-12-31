#!/bin/bash
# 语音项目一键启动(2 个 TTS + 4 个 TTS + FireRed STT + 主应用)
# 变更: STT 从 Kyutai 换成 FireRedASR2-AED(支持中文),端口仍为 8015
cd "$(dirname "$0")"
ROOT=$(pwd)
export PATH=/home/Data/zhijianbaicao/conda/bin:$PATH
source /home/Data/zhijianbaicao/conda/etc/profile.d/conda.sh

export XTTS_DIR=$ROOT/models/xtts
export LLM_DIR=$ROOT/models/qwen
export TTS_PORTS=8002,8003,8004,8005
export STT_URL=http://127.0.0.1:8015
export APP_LAN_IP=$(hostname -I 2>/dev/null | awk '{print $1}')
export TTS_SPEED=1.3

# FireRedASR2 STT 配置
export FIRERED_REPO=/home/Data/zhijianbaicao/firered/FireRedASR2S
export FIRERED_MODEL=/home/Data/zhijianbaicao/firered/models/FireRedASR2-AED
FR_ENV=/home/Data/zhijianbaicao/firered/envs/firered

mkdir -p logs

echo "启动 4 个 TTS 实例 (8002-8005) ..."
conda activate /home/Data/zhijianbaicao/envs/tts
for port in 8002 8003 8004 8005; do
  nohup python tts_server.py $port > logs/tts_$port.log 2>&1 &
  sleep 1
done

echo "启动 STT (FireRedASR2-AED, 端口 8015) ..."
conda activate $FR_ENV
export PYTHONPATH=$FIRERED_REPO:$PYTHONPATH
nohup python stt_server.py 8015 > logs/stt.log 2>&1 &

echo "等待模型加载 (约 60s) ..."
sleep 60

echo "启动主应用 (8001) ..."
conda activate /home/Data/zhijianbaicao/envs/llm
nohup python app.py > logs/app.log 2>&1 &

sleep 15
echo "----- 状态 -----"
for p in 8001 8002 8003 8004 8005 8015; do
  printf "端口 %-5s: " $p
  curl -sk -m 3 https://127.0.0.1:$p/health 2>/dev/null || curl -s -m 3 http://127.0.0.1:$p/health 2>/dev/null || echo "(无响应)"
  echo
done
echo "访问: https://${APP_LAN_IP}:8001"
