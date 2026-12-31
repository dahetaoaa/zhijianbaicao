#!/bin/bash
# ============================================================
#   智鉴百草 · 视语协同的中医健康智诊智验平台
#   一键停止系统
# ------------------------------------------------------------
#   按启动的逆序停止 6 个服务,并确认端口已释放
#   用法:  bash 停止系统.sh
# ============================================================
set -u

ROOT=/home/Data/zhijianbaicao
cd "$ROOT" 2>/dev/null || true

if [ -t 1 ]; then
  B=$'\033[1m'; G=$'\033[32m'; R=$'\033[31m'; Y=$'\033[33m'; C=$'\033[36m'; D=$'\033[2m'; N=$'\033[0m'
else
  B=""; G=""; R=""; Y=""; C=""; D=""; N=""
fi

echo "${B}════════════════════════════════════════════════════════════${N}"
echo "${B}  智鉴百草 · 一键停止系统${N}   ${D}$(date '+%Y-%m-%d %H:%M:%S')${N}"
echo "${B}════════════════════════════════════════════════════════════${N}"
echo

stopped=0
kill_svc() {  # $1=匹配 $2=名称 $3=端口(可选)
  local pat=$1 name=$2 port=${3:-} pids
  pids=$(pgrep -f "$pat" 2>/dev/null | tr '\n' ' ')
  if [ -z "$pids" ]; then
    printf "  ${D}·${N} %-16s ${D}未运行${N}\n" "$name"
    return 0
  fi
  kill $pids 2>/dev/null
  for _ in $(seq 1 12); do pgrep -f "$pat" >/dev/null 2>&1 || break; sleep 1; done
  if pgrep -f "$pat" >/dev/null 2>&1; then
    pkill -9 -f "$pat" 2>/dev/null; sleep 1
  fi
  stopped=$((stopped + 1))
  if [ -n "$port" ]; then
    printf "  ${G}✓${N} %-16s 已停止 (端口 %s)\n" "$name" "$port"
  else
    printf "  ${G}✓${N} %-16s 已停止\n" "$name"
  fi
}

echo "${B}[1/6]${N} 语音对话项目 (8001)"
kill_svc "voice/app\.py" "语音对话" 8001

echo "${B}[2/6]${N} 前端访问入口 (5008)"
kill_svc "frontend_server\.py" "前端服务" 5008

echo "${B}[3/6]${N} 大项目后端 (5188)"
kill_svc "python serve\.py" "大项目后端" 5188

echo "${B}[4/6]${N} AI 中医问诊服务 (5003)"
kill_svc "ai_doctor\.app" "AI 问诊" 5003

echo "${B}[5/6]${N} 语音识别服务 (8015)"
kill_svc "stt_server\.py" "语音识别" 8015

echo "${B}[6/6]${N} 语音合成服务 (8002-8005)"
kill_svc "tts_server_qwen3" "Qwen3-TTS(备用)" ""
kill_svc "tts_server\.py" "语音合成" "8002-8005"

# ---------------------------------------------------------------- 校验
echo
echo "${B}端口释放校验${N}"
left=0
for port in 5003 5008 5188 8001 8002 8003 8004 8005 8015; do
  if ss -ltn 2>/dev/null | grep -q ":$port "; then
    printf "  ${R}✗${N} 端口 %-5s 仍被占用\n" "$port"
    left=$((left + 1))
  fi
done
[ "$left" = "0" ] && echo "  ${G}✓${N} 全部端口已释放,系统已安全停止"

echo
echo "${B}════════════════════════════════════════════════════════════${N}"
printf "  本次停止服务: %s 个   残留端口: %s 个\n" "$stopped" "$left"
echo "  ${D}重新启动: bash 启动系统.sh${N}"
echo "${B}════════════════════════════════════════════════════════════${N}"
echo
[ "$left" = "0" ]
