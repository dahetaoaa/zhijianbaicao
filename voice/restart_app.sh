#!/bin/bash
# 重启主应用(在服务器本地执行,避免 SSH 命令行里出现匹配模式把自己杀掉)
cd $HOME/voice
source /home/Data/zhijianbaicao/conda/etc/profile.d/conda.sh
conda activate /home/Data/zhijianbaicao/envs/llm
export XTTS_DIR=$HOME/voice/models/xtts
export STT_DIR=$HOME/voice/models/stt
export LLM_DIR=$HOME/voice/models/qwen
export TTS_PORTS=8002,8003,8004,8005
export STT_URL=http://127.0.0.1:8015
export APP_LAN_IP=$(hostname -I 2>/dev/null | awk '{print $1}')

pkill -f "^python app[.]py" 2>/dev/null      # 只杀本项目的 app.py
sleep 2

nohup python app.py > logs/app.log 2>&1 &
echo "app.py 已启动 PID=$!"

for i in $(seq 1 18); do
  sleep 5
  if curl -sk -m 3 https://127.0.0.1:8001/health > /tmp/h.txt 2>/dev/null; then
    echo "应用已就绪(约 $((i*5)) 秒)"
    cat /tmp/h.txt
    echo
    tail -6 logs/app.log
    exit 0
  fi
done
echo "启动超时,日志:"
tail -15 logs/app.log
