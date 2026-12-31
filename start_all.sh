#!/bin/bash
# ======================================================================
# 智鉴百草 + AI 中医语音问诊 · 一键启动
# 所有内容都在 /home/Data/zhijianbaicao 这一个文件夹里
#   5008  前端访问(HTTPS + 代理 + WebSocket 桥接)
#   5188  大项目后端
#   5003  AI 中医问诊(语音链路)
#   8001  语音对话项目  8002-8005 语音合成  8015 语音识别
# ======================================================================
set -u
ROOT=/home/Data/zhijianbaicao
cd "$ROOT" || exit 1
source /home/Data/zhijianbaicao/conda/etc/profile.d/conda.sh
mkdir -p logs voice/logs

ENV_ZJBC=$ROOT/envs/zjbc
ENV_LLM=$ROOT/envs/llm
ENV_TTS=$ROOT/envs/tts
ENV_FR=$ROOT/firered/envs/firered
CERT=$ROOT/certs/server.crt
KEY=$ROOT/certs/server.key

stop_by() {
  local pids
  pids=$(pgrep -f "$1" | tr '\n' ' ')
  if [ -n "$pids" ]; then echo "  停止 $2: $pids"; kill $pids 2>/dev/null; sleep 2; fi
}
wait_http() {
  local i
  for i in $(seq 1 40); do
    sleep 3
    if curl -sk -m 3 "$1" > /dev/null 2>&1; then echo "  $2 就绪"; return 0; fi
  done
  echo "  !! $2 启动超时"; return 1
}

echo "=========== 1. 语音服务(TTS: Audio8 8002-8005 / STT 8015) ==========="
stop_by "tts_server_qwen3" "Qwen3-TTS(备用引擎)"
stop_by "tts_server\.py" "Audio8-TTS"
stop_by "stt_server\.py" "STT"
conda activate $ENV_TTS
# 当前音色引擎:Audio8(固定参考音色克隆,4 实例并行)
# 想换音色:cp voice/voice_candidates/voiceN.wav voice/voice_ref.wav 后重启本脚本
export XTTS_DIR=$ROOT/voice/models/xtts
export TTS_SPEED=1.0
export PYTHONIOENCODING=utf-8
mkdir -p voice/logs
for port in 8002 8003 8004 8005; do
  nohup python $ROOT/voice/tts_server.py $port > voice/logs/tts_$port.log 2>&1 &
  sleep 1
done
# 等 4 个 TTS 实例就绪
for i in $(seq 1 40); do
  ok=0
  for port in 8002 8003 8004 8005; do
    curl -s -m 2 "http://127.0.0.1:$port/health" 2>/dev/null | grep -q ok && ok=$((ok+1))
  done
  [ "$ok" = "4" ] && { echo "  TTS(8002-8005) 就绪"; break; }
  sleep 3
done
[ "$ok" = "4" ] || echo "  !! TTS 只就绪 $ok/4,请看 voice/logs/tts_8002.log"
conda activate $ENV_FR
export FIRERED_REPO=$ROOT/firered/FireRedASR2S
export FIRERED_MODEL=$ROOT/firered/models/FireRedASR2-AED
export PYTHONPATH="$FIRERED_REPO${PYTHONPATH:+:$PYTHONPATH}"
nohup python $ROOT/voice/stt_server.py 8015 > voice/logs/stt.log 2>&1 &
wait_http "http://127.0.0.1:8015/health" "STT(8015)"

echo
echo "=========== 2. AI 中医问诊(5003) ==========="
stop_by "ai_doctor\.app" "AI问诊"
conda activate $ENV_LLM
export ZJBC_ROOT=$ROOT
export LLM_DIR=$ROOT/voice/models/qwen
export AI_DOCTOR_PORT=5003
export AI_DOCTOR_TTS=http://127.0.0.1:8002,http://127.0.0.1:8003,http://127.0.0.1:8004,http://127.0.0.1:8005
export AI_DOCTOR_TTS_SPEED=1.0
export AI_DOCTOR_SILENCE_MS=${AI_DOCTOR_SILENCE_MS:-2000}
export AI_DOCTOR_ROUNDS=${AI_DOCTOR_ROUNDS:-5}
nohup python -m ai_doctor.app > logs/ai_doctor.log 2>&1 &
wait_http "http://127.0.0.1:5003/health" "AI问诊"

echo
echo "=========== 3. 大项目后端(5188) ==========="
stop_by "serve\.py" "大项目后端"
conda activate $ENV_ZJBC
export ZJBC_PORT=5188
nohup python serve.py > logs/serve.log 2>&1 &
wait_http "http://127.0.0.1:5188/api/all_formulas" "大项目后端"

echo
echo "=========== 4. 前端访问入口(5008, HTTPS) ==========="
stop_by "frontend_server\.py" "前端服务"
export FRONTEND_DIST=$ROOT/frontend_dist
export ZJBC_BACKEND=http://127.0.0.1:5188
export AI_DOCTOR_BACKEND=http://127.0.0.1:5003
export FRONTEND_PORT=5008
export TLS_CERT=$CERT
export TLS_KEY=$KEY
nohup python frontend_server.py > logs/frontend.log 2>&1 &
wait_http "https://127.0.0.1:5008/healthz" "前端服务"

echo
echo "=========== 5. 语音对话项目(8001, 可选) ==========="
stop_by "voice/app\.py" "语音对话"
conda activate $ENV_LLM
export LLM_DIR=$ROOT/voice/models/qwen
export XTTS_DIR=$ROOT/voice/models/xtts
export TTS_PORTS=8002,8003,8004,8005
export STT_URL=http://127.0.0.1:8015
export APP_LAN_IP=$(hostname -I 2>/dev/null | awk '{print $1}')
nohup python voice/app.py > voice/logs/app.log 2>&1 &
sleep 6

echo
echo "==================== 状态汇总 ===================="
for p in 5003 5188; do
  printf "  http  %-5s : " $p; curl -s -m 3 http://127.0.0.1:$p/health 2>/dev/null | head -c 60 || curl -s -m 3 http://127.0.0.1:$p/api/all_formulas 2>/dev/null | head -c 40; echo
done
printf "  https %-5s : " 5008; curl -sk -m 3 https://127.0.0.1:5008/healthz | head -c 80; echo
printf "  http  %-5s : " 8001; curl -sk -m 3 https://127.0.0.1:8001/health | head -c 60; echo
echo
echo "  访问地址: https://${APP_LAN_IP}:5008"
