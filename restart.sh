#!/bin/bash
# 智鉴百草 - 重启(独立脚本,避免 pkill 模式匹配到调用方自身)
cd /home/Data/zhijianbaicao || exit 1
mkdir -p logs

source $HOME/anaconda3/etc/profile.d/conda.sh
conda activate /home/Data/zhijianbaicao/envs/zjbc

# 用 pgrep 取 PID 再 kill,不用 pkill -f 的模式(那种方式会匹配到调用方命令行)
PIDS=$(pgrep -f "python serve\.py" | tr '\n' ' ')
if [ -n "$PIDS" ]; then
  echo "停止旧进程: $PIDS"
  kill $PIDS 2>/dev/null
  sleep 2
fi

export ZJBC_PORT=5002
nohup python serve.py > logs/serve.log 2>&1 &
NEW=$!
echo "已启动 PID=$NEW"

for i in $(seq 1 30); do
  sleep 3
  if curl -s -m 3 http://127.0.0.1:5002/api/all_formulas > /dev/null 2>&1; then
    echo "服务已就绪(约 $((i*3)) 秒)"
    exit 0
  fi
done
echo "启动超时,日志:"
tail -15 logs/serve.log
exit 1
