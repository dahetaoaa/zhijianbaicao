#!/bin/bash
# 切换 STT: 停 Kyutai -> 起 FireRedASR2(端口不变 8015)
cd /home/Data/zhijianbaicao/voice || exit 1
source /home/Data/zhijianbaicao/conda/etc/profile.d/conda.sh

PIDS=$(pgrep -f "python stt_server\.py" | tr '\n' ' ')
if [ -n "$PIDS" ]; then
  echo "停止旧 STT (Kyutai): $PIDS"
  kill $PIDS 2>/dev/null
  sleep 3
else
  echo "旧 STT 未运行"
fi

conda activate /home/Data/zhijianbaicao/firered/envs/firered
export FIRERED_REPO=/home/Data/zhijianbaicao/firered/FireRedASR2S
export FIRERED_MODEL=/home/Data/zhijianbaicao/firered/models/FireRedASR2-AED
export PYTHONPATH=$FIRERED_REPO:$PYTHONPATH
mkdir -p logs

nohup python stt_server.py 8015 > logs/stt.log 2>&1 &
echo "新 STT (FireRedASR2) 已启动 PID=$!"

for i in $(seq 1 25); do
  sleep 3
  if curl -s -m 3 http://127.0.0.1:8015/health 2>/dev/null | grep -q status; then
    echo "STT 就绪(约 $((i*3)) 秒):"
    curl -s http://127.0.0.1:8015/health; echo
    echo "--- 日志 ---"
    tail -4 logs/stt.log
    exit 0
  fi
done
echo "启动超时,日志:"
tail -20 logs/stt.log
