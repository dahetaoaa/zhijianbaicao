#!/bin/bash
# 只重启 AI 中医问诊服务(5003)
ROOT=/home/Data/zhijianbaicao
cd $ROOT || exit 1
source /home/Data/zhijianbaicao/conda/etc/profile.d/conda.sh
conda activate $ROOT/envs/llm
export ZJBC_ROOT=$ROOT
export LLM_DIR=$ROOT/voice/models/qwen
export AI_DOCTOR_PORT=5003
export AI_DOCTOR_TTS=http://127.0.0.1:8002,http://127.0.0.1:8003,http://127.0.0.1:8004,http://127.0.0.1:8005
export AI_DOCTOR_TTS_SPEED=1.0
mkdir -p logs
pids=$(pgrep -f "ai_doctor\.app" | tr '\n' ' ')
[ -n "$pids" ] && { echo "停止旧的: $pids"; kill $pids; sleep 3; }
nohup python -m ai_doctor.app > logs/ai_doctor.log 2>&1 &
echo "已启动 PID=$!"
for i in $(seq 1 30); do
  sleep 3
  if curl -s -m 3 http://127.0.0.1:5003/health 2>/dev/null | grep -q '"status"'; then
    echo "就绪(约 $((i*3)) 秒):"; curl -s http://127.0.0.1:5003/health; echo; exit 0
  fi
done
echo "超时,日志:"; tail -20 logs/ai_doctor.log
