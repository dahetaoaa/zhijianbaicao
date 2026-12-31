#!/bin/bash
# 只重启前端访问服务(5008)
ROOT=/home/Data/zhijianbaicao
cd $ROOT || exit 1
source /home/Data/zhijianbaicao/conda/etc/profile.d/conda.sh
conda activate $ROOT/envs/zjbc
export FRONTEND_DIST=$ROOT/frontend_dist
export ZJBC_BACKEND=http://127.0.0.1:5188
export AI_DOCTOR_BACKEND=http://127.0.0.1:5003
export FRONTEND_PORT=5008
export TLS_CERT=$ROOT/certs/server.crt
export TLS_KEY=$ROOT/certs/server.key
pids=$(pgrep -f "frontend_server" | tr '\n' ' ')
[ -n "$pids" ] && { echo "停止旧的: $pids"; kill $pids; sleep 2; }
nohup python frontend_server.py > logs/frontend.log 2>&1 &
echo "已启动 PID=$!"
for i in $(seq 1 10); do sleep 2; curl -sk -m 3 https://127.0.0.1:5008/healthz >/dev/null 2>&1 && break; done
echo "=== 验证 ==="
printf "  首页            : "; curl -sk -o /dev/null -w "%{http_code}\n" https://127.0.0.1:5008/
printf "  /api/all_formulas: "; curl -sk -o /dev/null -w "%{http_code}\n" https://127.0.0.1:5008/api/all_formulas
printf "  /api/ai_doctor/voice/config: "; curl -sk -o /dev/null -w "%{http_code}\n" https://127.0.0.1:5008/api/ai_doctor/voice/config
tail -3 logs/frontend.log
