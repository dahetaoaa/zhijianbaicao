#!/bin/bash
# 服务器管理脚本: bash manage_server.sh start|stop|status|restart
cd $HOME/voice

case "$1" in
  start)
    bash $HOME/voice/start_server.sh
    ;;
  stop)
    echo "停止所有服务..."
    pkill -f "[t]ts_server.py"
    pkill -f "[s]tt_server.py"
    pkill -f "^python app[.]py"          # 只匹配本项目的 app.py,避免误杀其他项目
    sleep 2
    echo "已停止"
    ;;
  restart)
    pkill -f "[t]ts_server.py"; pkill -f "[s]tt_server.py"; pkill -f "^python app[.]py"
    sleep 3
    bash $HOME/voice/start_server.sh
    ;;
  status)
    echo "=== 端口状态 ==="
    for p in 8001 8002 8003 8004 8005 8015; do
      printf "端口 %-5s: " $p
      curl -sk -m 3 https://127.0.0.1:$p/health 2>/dev/null || curl -s -m 3 http://127.0.0.1:$p/health 2>/dev/null || echo "(无响应)"
      echo
    done
    echo "=== 显存 ==="
    nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader
    echo "=== 日志文件 ==="
    ls -la $HOME/voice/logs/
    ;;
  *)
    echo "用法: bash manage_server.sh {start|stop|restart|status}"
    ;;
esac
