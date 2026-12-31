#!/bin/bash
# ╔══════════════════════════════════════════════════════════════╗
# ║  智鉴百草 · 视语协同的中医健康智诊智验平台                    ║
# ║  服务启动脚本 (4/4)                                           ║
# ║  前端访问入口  ──  端口 5008 (HTTPS)                          ║
# ║  大项目后端    ──  端口 5188 (前端所依赖,一并启动)            ║
# ╚══════════════════════════════════════════════════════════════╝
#  职责:
#    5008  统一访问入口: 静态页面 + API 反向代理 + WebSocket 桥接
#          /api/ai_doctor/* → 5003      其余 /api/* → 5188
#    5188  大项目后端: 知识库 / 药材识别 / 药方核验(YOLO) / 用户与诊室
#  用法: bash 4-启动前端入口-5008.sh [--fg]
# ══════════════════════════════════════════════════════════════════
set -u

ROOT=/home/Data/zhijianbaicao
cd "$ROOT" || { echo "找不到项目目录 $ROOT"; exit 1; }
source "$ROOT/conda/etc/profile.d/conda.sh" 2>/dev/null

FG=0
FORCE=0
case "${1:-}" in
  --fg|fg) FG=1 ;;
  restart|--restart|reload) FORCE=1 ;;
esac

if [ -t 1 ]; then
  B=$'\033[1m'; G=$'\033[32m'; R=$'\033[31m'; Y=$'\033[33m'; C=$'\033[36m'; D=$'\033[2m'; N=$'\033[0m'
else
  B=""; G=""; R=""; Y=""; C=""; D=""; N=""
fi
ok()  { echo "   ${G}✓${N} $1"; }
bad() { echo "   ${R}✗${N} $1"; }
warn(){ echo "   ${Y}!${N} $1"; }
info(){ echo "   ${D}$1${N}"; }
alive(){ curl -sk -m 2 "$1" >/dev/null 2>&1; }

LAN_IP=$(hostname -I 2>/dev/null | awk '{print $1}')

echo "${B}╔══════════════════════════════════════════════════════════════╗${N}"
echo "${B}║  智鉴百草 · 前端访问入口 + 大项目后端${N}"
echo "${B}║  端口 5008 (HTTPS)  /  5188${N}"
echo "${B}╚══════════════════════════════════════════════════════════════╝${N}"
echo "${D}  /api/ai_doctor/* → 5003    其余 /api/* → 5188    静态页面 → frontend_dist${N}"
echo

conda activate "$ROOT/envs/zjbc" 2>/dev/null || { bad "conda 环境 envs/zjbc 不可用"; exit 1; }

# ================================================================
#  第一步: 大项目后端 5188
# ================================================================
echo "${B}[1/2] 大项目后端 (5188)${N}"
if alive "http://127.0.0.1:5188/api/all_formulas" && [ "$FORCE" = "0" ]; then
  ok "已在运行,跳过"
else
  pids=$(pgrep -f "python serve\.py" 2>/dev/null | tr '\n' ' ')
  [ -n "$pids" ] && { info "停止旧进程: $pids"; kill $pids 2>/dev/null; sleep 2; }
  export ZJBC_PORT=5188
  mkdir -p logs
  nohup python serve.py > logs/serve.log 2>&1 &
  info "启动 pid=$!"
  for i in $(seq 1 90); do
    alive "http://127.0.0.1:5188/api/all_formulas" && { ok "就绪"; break; }
    sleep 1
  done
  alive "http://127.0.0.1:5188/api/all_formulas" || { bad "启动失败,日志尾部:"; tail -15 logs/serve.log; }
fi

echo
# ================================================================
#  第二步: 前端访问入口 5008
# ================================================================
echo "${B}[2/2] 前端访问入口 (5008 HTTPS)${N}"
if alive "https://127.0.0.1:5008/healthz" && [ "$FORCE" = "0" ]; then
  ok "已在运行,跳过"
else
  pids=$(pgrep -f "frontend_server\.py" 2>/dev/null | tr '\n' ' ')
  [ -n "$pids" ] && { info "停止旧进程: $pids"; kill $pids 2>/dev/null; sleep 2; }
  export FRONTEND_DIST="$ROOT/frontend_dist"
  export ZJBC_BACKEND=http://127.0.0.1:5188
  export AI_DOCTOR_BACKEND=http://127.0.0.1:5003
  export FRONTEND_PORT=5008
  export TLS_CERT="$ROOT/certs/server.crt"
  export TLS_KEY="$ROOT/certs/server.key"
  nohup python frontend_server.py > logs/frontend.log 2>&1 &
  info "启动 pid=$!"
  for i in $(seq 1 60); do
    alive "https://127.0.0.1:5008/healthz" && { ok "就绪"; break; }
    sleep 1
  done
fi

# ---- 上游(5003)提示 ----
echo
if alive "http://127.0.0.1:5003/health"; then
  ok "上游 AI 问诊服务在线(5003),语音问诊可用"
else
  warn "上游 AI 问诊服务(5003)未启动 —— 页面可打开但语音问诊不可用"
  warn "请执行: bash 3-启动AI问诊-5003.sh"
fi

# ---- 页面巡检 ----
echo
echo "${B}页面巡检${N}"
for u in "/:首页" "/login:登录" "/doctor/:医生工作台" "/rx/:患者药方" "/verify:药方核验"; do
  path="${u%%:*}"; label="${u##*:}"
  code=$(curl -sk -m 5 -o /dev/null -w "%{http_code}" "https://127.0.0.1:5008$path" 2>/dev/null)
  if [ "$code" = "200" ]; then printf "   ${G}✓${N} %-12s %s\n" "$label" "$path"
  else printf "   ${R}✗${N} %-12s %s (HTTP %s)\n" "$label" "$path" "$code"; fi
done

echo
echo "${B}${G}   ✓ 前端访问入口启动成功${N}"
echo "   ${B}浏览器打开:${N} ${C}https://$LAN_IP:5008${N}"
echo "${D}   日志: tail -f $ROOT/logs/frontend.log   (后端: logs/serve.log)${N}"
echo "${D}   全部就绪后建议执行: bash 演示自检.sh${N}"
echo

if [ "$FG" = "1" ]; then
  info "前台模式: 跟踪前端日志(按 Ctrl+C 退出,服务仍在后台运行)"
  tail -f logs/frontend.log
fi
