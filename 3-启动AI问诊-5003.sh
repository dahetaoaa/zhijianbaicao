#!/bin/bash
# ╔══════════════════════════════════════════════════════════════╗
# ║  智鉴百草 · 视语协同的中医健康智诊智验平台                    ║
# ║  服务启动脚本 (3/4)                                           ║
# ║  AI 中医问诊服务  ──  端口 5003                               ║
# ╚══════════════════════════════════════════════════════════════╝
#  职责: 语音问诊全流程 —— VAD 断句 / STT / 大模型追问 /
#        五轮辨证开方 / TTS 播报 / 面相·舌象 / 问诊记录入库
#  依赖: TTS(8002-8005) 与 STT(8015) 必须已在运行
#  用法: bash 3-启动AI问诊-5003.sh [--fg]
# ══════════════════════════════════════════════════════════════════
set -u

SVC_NAME="AI 中医问诊服务"
SVC_PORT=5003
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

echo "${B}╔══════════════════════════════════════════════════════════════╗${N}"
echo "${B}║  智鉴百草 · $SVC_NAME${N}"
echo "${B}║  端口 $SVC_PORT${N}"
echo "${B}╚══════════════════════════════════════════════════════════════╝${N}"
echo "${D}  语音问诊 · 辨证开方 · 面相/舌象 · 医生端与患者端接口${N}"
echo

# ---- 依赖检查 ----
dep_bad=0
tts_ok=0
for p in 8002 8003 8004 8005; do alive "http://127.0.0.1:$p/health" && tts_ok=$((tts_ok + 1)); done
if [ "$tts_ok" = "4" ]; then ok "依赖就绪: TTS 四实例(8002-8005)"
else warn "TTS 仅 $tts_ok/4 在线 —— 请先执行: bash 1-启动语音合成-8002.sh"; dep_bad=1; fi
if alive "http://127.0.0.1:8015/health"; then ok "依赖就绪: STT(8015)"
else warn "STT 不在线 —— 请先执行: bash 2-启动语音识别-8015.sh"; dep_bad=1; fi
echo

if alive "http://127.0.0.1:$SVC_PORT/health" && [ "$FORCE" = "0" ]; then
  ok "服务已在运行(重启用: bash $0 restart)"
  curl -s -m 5 "http://127.0.0.1:$SVC_PORT/health" | head -c 160 | sed "s/^/   ${D}/;s/$/${N}/"
  echo
  exit 0
fi

pids=$(pgrep -f "ai_doctor\.app" 2>/dev/null | tr '\n' ' ')
if [ -n "$pids" ]; then
  info "停止旧进程: $pids"
  kill $pids 2>/dev/null
  for _ in $(seq 1 15); do pgrep -f "ai_doctor\.app" >/dev/null 2>&1 || break; sleep 1; done
  pgrep -f "ai_doctor\.app" >/dev/null 2>&1 && { pkill -9 -f "ai_doctor\.app" 2>/dev/null; sleep 1; }
fi

conda activate "$ROOT/envs/llm" 2>/dev/null || { bad "conda 环境 envs/llm 不可用"; exit 1; }
export ZJBC_ROOT="$ROOT"
export LLM_DIR="$ROOT/voice/models/qwen"
export AI_DOCTOR_PORT="$SVC_PORT"
export AI_DOCTOR_TTS=http://127.0.0.1:8002,http://127.0.0.1:8003,http://127.0.0.1:8004,http://127.0.0.1:8005
export AI_DOCTOR_TTS_SPEED=1.0
export AI_DOCTOR_SILENCE_MS="${AI_DOCTOR_SILENCE_MS:-2000}"
export AI_DOCTOR_ROUNDS="${AI_DOCTOR_ROUNDS:-5}"
mkdir -p logs

echo "   ${D}正在加载知识库与大模型...${N}"
if [ "$FG" = "1" ]; then
  python -m ai_doctor.app
  exit 0
fi
nohup python -m ai_doctor.app > logs/ai_doctor.log 2>&1 &
info "启动 pid=$!"

for i in $(seq 1 120); do
  alive "http://127.0.0.1:$SVC_PORT/health" && { ok "就绪"; break; }
  sleep 1
done

echo
if alive "http://127.0.0.1:$SVC_PORT/health"; then
  echo "${B}${G}   ✓ $SVC_NAME 启动成功${N}   ${D}端口 $SVC_PORT${N}"
  echo "   ${D}语音链路:$(grep -a '语音服务:' logs/ai_doctor.log | tail -1 | sed 's/.*语音服务: //')${N}"
  echo "   ${D}问诊模板:$(grep -a '问诊模板:' logs/ai_doctor.log | tail -1 | grep -oE "names': \[[^]]*\]")${N}"
  echo "   ${D}当前链路:$(curl -s -m 3 http://127.0.0.1:$SVC_PORT/ai_doctor/engine)${N}"
  echo "${D}   日志: tail -f $ROOT/logs/ai_doctor.log${N}"
  echo "${D}   下一步: bash 4-启动前端入口-5008.sh${N}"
  [ "$dep_bad" = "1" ] && echo "${Y}   注意: 依赖未完全就绪,语音可能无声,补齐后重跑本脚本${N}"
else
  bad "启动超时,日志尾部:"
  tail -20 "$ROOT/logs/ai_doctor.log"
  exit 1
fi
echo
