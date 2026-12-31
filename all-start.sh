#!/bin/bash
# ============================================================
#   智鉴百草 · 视语协同的中医健康智诊智验平台
#   一键启动系统
# ------------------------------------------------------------
#   启动顺序(6 个服务,约 40 秒):
#     语音合成 8002-8005 → 语音识别 8015 → AI 中医问诊 5003
#     → 大项目后端 5188  → 前端入口 5008  → 语音对话 8001
#
#   用法:
#     bash 启动系统.sh              # 启动全部
#     bash 启动系统.sh --no-voice   # 跳过 8001 语音对话项目
# ============================================================
set -u

ROOT=/home/Data/zhijianbaicao
cd "$ROOT" || { echo "找不到项目目录 $ROOT"; exit 1; }
source "$ROOT/conda/etc/profile.d/conda.sh" 2>/dev/null

ENV_TTS="$ROOT/envs/tts"
ENV_LLM="$ROOT/envs/llm"
ENV_ZJBC="$ROOT/envs/zjbc"
ENV_FR="$ROOT/firered/envs/firered"
LAN_IP=$(hostname -I 2>/dev/null | awk '{print $1}')
SKIP_VOICE=0
[ "${1:-}" = "--no-voice" ] && SKIP_VOICE=1

if [ -t 1 ]; then
  B=$'\033[1m'; G=$'\033[32m'; R=$'\033[31m'; Y=$'\033[33m'; C=$'\033[36m'; D=$'\033[2m'; N=$'\033[0m'
else
  B=""; G=""; R=""; Y=""; C=""; D=""; N=""
fi

T0=$(date +%s)
step_no=0
step() { step_no=$((step_no + 1)); echo; echo "${B}${C}[$step_no/6] $1${N}"; }
ok()   { echo "      ${G}✓${N} $1"; }
bad()  { echo "      ${R}✗${N} $1"; }
info() { echo "      ${D}$1${N}"; }

alive() { curl -sk -m 2 "$1" >/dev/null 2>&1; }

# 等就绪:$1=url $2=名称 $3=超时秒
wait_for() {
  local url=$1 name=$2 t=${3:-90} i
  for i in $(seq 1 "$t"); do
    if alive "$url"; then ok "$name 就绪"; return 0; fi
    sleep 1
  done
  bad "$name 启动超时(>${t}s),请查看日志"
  return 1
}

stop_by() {  # $1=进程匹配 $2=显示名
  local pids
  pids=$(pgrep -f "$1" 2>/dev/null | tr '\n' ' ')
  if [ -n "$pids" ]; then
    info "停掉旧的 $2 (pid: $pids)"
    kill $pids 2>/dev/null
    for _ in $(seq 1 10); do pgrep -f "$1" >/dev/null 2>&1 || break; sleep 1; done
    pgrep -f "$1" >/dev/null 2>&1 && { pkill -9 -f "$1" 2>/dev/null; sleep 1; }
  fi
}

mkdir -p logs voice/logs

clear 2>/dev/null || true
echo "${B}════════════════════════════════════════════════════════════${N}"
echo "${B}  智鉴百草 · 视语协同的中医健康智诊智验平台${N}"
echo "${B}  一键启动系统${N}   ${D}$(date '+%Y-%m-%d %H:%M:%S')${N}"
echo "${B}════════════════════════════════════════════════════════════${N}"

# ---------------------------------------------------------------- 1/6
step "语音合成服务 TTS (Audio8 · 8002-8005 四实例并行)"
stop_by "tts_server_qwen3" "旧 Qwen3-TTS"
stop_by "tts_server\.py" "旧 Audio8-TTS"
conda activate "$ENV_TTS"
export XTTS_DIR="$ROOT/voice/models/xtts"
export TTS_SPEED=1.0
export PYTHONIOENCODING=utf-8
for port in 8002 8003 8004 8005; do
  nohup python "$ROOT/voice/tts_server.py" "$port" > "voice/logs/tts_$port.log" 2>&1 &
  sleep 1
done
ok_cnt=0
for i in $(seq 1 40); do
  ok_cnt=0
  for port in 8002 8003 8004 8005; do
    alive "http://127.0.0.1:$port/health" && ok_cnt=$((ok_cnt + 1))
  done
  [ "$ok_cnt" = "4" ] && { ok "TTS 四实例就绪"; break; }
  sleep 1
done
[ "$ok_cnt" = "4" ] || bad "TTS 仅就绪 $ok_cnt/4,请看 voice/logs/tts_8002.log"

# ---------------------------------------------------------------- 2/6
step "语音识别服务 STT (FireRedASR2 · 8015)"
stop_by "stt_server\.py" "旧 STT"
conda activate "$ENV_FR"
export FIRERED_REPO="$ROOT/firered/FireRedASR2S"
export FIRERED_MODEL="$ROOT/firered/models/FireRedASR2-AED"
export PYTHONPATH="$FIRERED_REPO${PYTHONPATH:+:$PYTHONPATH}"
nohup python "$ROOT/voice/stt_server.py" 8015 > "voice/logs/stt.log" 2>&1 &
wait_for "http://127.0.0.1:8015/health" "STT" 90

# ---------------------------------------------------------------- 3/6
step "AI 中医问诊服务 (5003 · 语音对话 + 辨证开方)"
stop_by "ai_doctor\.app" "旧问诊服务"
conda activate "$ENV_LLM"
export ZJBC_ROOT="$ROOT"
export LLM_DIR="$ROOT/voice/models/qwen"
export AI_DOCTOR_PORT=5003
export AI_DOCTOR_TTS=http://127.0.0.1:8002,http://127.0.0.1:8003,http://127.0.0.1:8004,http://127.0.0.1:8005
export AI_DOCTOR_TTS_SPEED=1.0
export AI_DOCTOR_SILENCE_MS="${AI_DOCTOR_SILENCE_MS:-2000}"
export AI_DOCTOR_ROUNDS="${AI_DOCTOR_ROUNDS:-5}"
nohup python -m ai_doctor.app > logs/ai_doctor.log 2>&1 &
wait_for "http://127.0.0.1:5003/health" "AI 问诊服务" 120
sleep 1
grep -aoE "语音服务: .*" logs/ai_doctor.log | tail -1 | sed "s/^/      ${D}/;s/$/${N}/"
grep -aoE "问诊模板: .*" logs/ai_doctor.log | tail -1 | sed "s/^/      ${D}/;s/$/${N}/"

# ---------------------------------------------------------------- 4/6
step "大项目后端 (5188 · 知识库 / 药材识别 / 药方核验 YOLO)"
stop_by "serve\.py" "旧大项目后端"
conda activate "$ENV_ZJBC"
export ZJBC_PORT=5188
nohup python serve.py > logs/serve.log 2>&1 &
wait_for "http://127.0.0.1:5188/api/all_formulas" "大项目后端" 90

# ---------------------------------------------------------------- 5/6
step "前端访问入口 (5008 · HTTPS + API 代理 + WebSocket 桥接)"
stop_by "frontend_server\.py" "旧前端服务"
export FRONTEND_DIST="$ROOT/frontend_dist"
export ZJBC_BACKEND=http://127.0.0.1:5188
export AI_DOCTOR_BACKEND=http://127.0.0.1:5003
export FRONTEND_PORT=5008
export TLS_CERT="$ROOT/certs/server.crt"
export TLS_KEY="$ROOT/certs/server.key"
nohup python frontend_server.py > logs/frontend.log 2>&1 &
wait_for "https://127.0.0.1:5008/healthz" "前端服务" 60

# ---------------------------------------------------------------- 6/6
step "语音对话项目 (8001 · 可选演示模块)"
if [ "$SKIP_VOICE" = "1" ]; then
  info "已按 --no-voice 跳过"
else
  stop_by "voice/app\.py" "旧语音对话"
  conda activate "$ENV_LLM"
  export LLM_DIR="$ROOT/voice/models/qwen"
  export XTTS_DIR="$ROOT/voice/models/xtts"
  export TTS_PORTS=8002,8003,8004,8005
  export STT_URL=http://127.0.0.1:8015
  export APP_LAN_IP="$LAN_IP"
  nohup python voice/app.py > voice/logs/app.log 2>&1 &
  wait_for "http://127.0.0.1:8001/health" "语音对话项目" 60
fi

# ---------------------------------------------------------------- 汇总
echo
echo "${B}════════════════════════════════════════════════════════════${N}"
echo "${B}  启动完成${N}"
echo "${B}════════════════════════════════════════════════════════════${N}"

row() {  # $1=名称 $2=url $3=显示
  if alive "$2"; then printf "  ${G}✓${N} %-14s %s\n" "$1" "$3"
  else printf "  ${R}✗${N} %-14s %s\n" "$1" "$3"; fi
}
row "前端入口"   "https://127.0.0.1:5008/healthz"                   "https://$LAN_IP:5008"
row "AI 问诊"    "http://127.0.0.1:5003/health"                     "http://127.0.0.1:5003"
row "大项目后端" "http://127.0.0.1:5188/api/all_formulas"           "http://127.0.0.1:5188"
row "语音合成"   "http://127.0.0.1:8002/health"                     "8002-8005 (四实例)"
row "语音识别"   "http://127.0.0.1:8015/health"                     "http://127.0.0.1:8015"
[ "$SKIP_VOICE" = "0" ] && row "语音对话" "http://127.0.0.1:8001/health" "http://127.0.0.1:8001"

echo
echo "  ${B}浏览器打开:${N} ${C}https://$LAN_IP:5008${N}"
echo "  ${D}医生工作台 /doctor/   患者药方 /rx/   药方核验 /verify${N}"
echo
