#!/bin/bash
cd /home/Data/zhijianbaicao/voice || exit 1
source /home/Data/zhijianbaicao/conda/etc/profile.d/conda.sh

PIDS=$(pgrep -f "python stt_server\.py" | tr '\n' ' ')
if [ -n "$PIDS" ]; then echo "停止: $PIDS"; kill -9 $PIDS 2>/dev/null; sleep 2; fi

conda activate /home/Data/zhijianbaicao/firered/envs/firered
export FIRERED_REPO=/home/Data/zhijianbaicao/firered/FireRedASR2S
export FIRERED_MODEL=/home/Data/zhijianbaicao/firered/models/FireRedASR2-AED
export PYTHONPATH=$FIRERED_REPO:$PYTHONPATH

nohup python stt_server.py 8015 > logs/stt.log 2>&1 &
echo "已启动 PID=$!"

for i in $(seq 1 15); do
  sleep 2
  if curl -s -m 3 http://127.0.0.1:8015/health 2>/dev/null | grep -q status; then
    echo "STT 就绪(约 $((i*2)) 秒):"
    curl -s http://127.0.0.1:8015/health; echo
    tail -3 logs/stt.log
    exit 0
  fi
done
echo "超时,日志:"
tail -10 logs/stt.log
