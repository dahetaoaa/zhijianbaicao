#!/bin/bash
# 智鉴百草 - 启动脚本(独立于语音项目,端口 5002)
ROOT=/home/Data/zhijianbaicao
cd $ROOT
mkdir -p logs

source $HOME/anaconda3/etc/profile.d/conda.sh
conda activate /home/Data/zhijianbaicao/envs/zjbc

# 只杀本项目自己的进程(锚定匹配,避免误伤其他项目)
pkill -f "serve[.]py" 2>/dev/null
sleep 2

export ZJBC_PORT=5002
nohup python serve.py > logs/serve.log 2>&1 &
echo "智鉴百草已启动 PID=$!  端口 5002"

# 等待就绪(模型加载需要时间)
for i in $(seq 1 30); do
  sleep 4
  if curl -s -m 3 http://127.0.0.1:5002/api/all_formulas > /tmp/zjbc_health.json 2>/dev/null; then
    echo "服务已就绪(约 $((i*4)) 秒)"
    head -c 200 /tmp/zjbc_health.json; echo
    exit 0
  fi
done
echo "启动超时,日志最后 20 行:"
tail -20 logs/serve.log
