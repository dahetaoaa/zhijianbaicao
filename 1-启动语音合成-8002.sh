#!/bin/bash
# ╔══════════════════════════════════════════════════════════════╗
# ║  智鉴百草 · 视语协同的中医健康智诊智验平台                    ║
# ║  服务启动脚本 (1/4)                                           ║
# ║  语音合成服务 TTS  ──  端口 8002 / 8003 / 8004 / 8005         ║
# ╚══════════════════════════════════════════════════════════════╝
#  职责: 把 AI 回复按句合成为语音(Audio8 固定音色克隆,四实例并行)
#  依赖: 无(建议最先启动)
#  用法: bash 1-启动语音合成-8002.sh [--fg]
#        --fg  前台阻塞运行(演示时可另开终端看实时日志)
# ══════════════════════════════════════════════════════════════════
set -u

SVC_NAME="语音合成服务 TTS"
SVC_PORTS="8002 / 8003 / 8004 / 8005"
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
  B=$'\033[1m'; G=$'\033[32m'; R=$'\033[31m'; C=$'\033[36m'; D=$'\033[2m'; N=$'\033[0m'
else
  B=""; G=""; R=""; C=""; D=""; N=""
fi
ok()  { echo "   ${G}✓${N} $1"; }
bad() { echo "   ${R}✗${N} $1"; }
info(){ echo "   ${D}$1${N}"; }
alive(){ curl -sk -m 2 "$1" >/dev/null 2>&1; }

echo "${B}╔══════════════════════════════════════════════════════════════╗${N}"
echo "${B}║  智鉴百草 · $SVC_NAME${N}"
echo "${B}║  端口 $SVC_PORTS${N}"
echo "${B}╚══════════════════════════════════════════════════════════════╝${N}"
echo "${D}  Audio8 音色克隆 · 固定参考音色 voice/voice_ref.wav${N}"
echo

# ---- 已在运行? ----
running=0
for p in 8002 8003 8004 8005; do alive "http://127.0.0.1:$p/health" && running=$((running + 1)); done
if [ "$running" = "4" ] && [ "$FORCE" = "0" ]; then
  ok "服务已在运行(4 个实例),无需重复启动(重启用: bash $0 restart)"
  echo "${D}   日志: tail -f $ROOT/voice/logs/tts_8002.log${N}"
  exit 0
fi

# ---- 清理旧进程 ----
for pat in "tts_server_qwen3" "tts_server\.py"; do
  pids=$(pgrep -f "$pat" 2>/dev/null | tr '\n' ' ')
  if [ -n "$pids" ]; then
    info "停止旧进程($pat): $pids"
    kill $pids 2>/dev/null
    for _ in $(seq 1 12); do pgrep -f "$pat" >/dev/null 2>&1 || break; sleep 1; done
    pgrep -f "$pat" >/dev/null 2>&1 && { pkill -9 -f "$pat" 2>/dev/null; sleep 1; }
  fi
done

# ---- 启动 ----
conda activate "$ROOT/envs/tts" 2>/dev/null || { bad "conda 环境 envs/tts 不可用"; exit 1; }
export XTTS_DIR="$ROOT/voice/models/xtts"
export TTS_SPEED=1.0
export PYTHONIOENCODING=utf-8
mkdir -p voice/logs

echo "   ${D}正在加载模型...${N}"
for port in 8002 8003 8004 8005; do
  if [ "$FG" = "1" ] && [ "$port" = "8002" ]; then
    python "$ROOT/voice/tts_server.py" "$port"
    exit 0
  fi
  nohup python "$ROOT/voice/tts_server.py" "$port" > "voice/logs/tts_$port.log" 2>&1 &
  info "启动实例 $port (pid=$!)"
  sleep 1
done

# ---- 等就绪 ----
n=0
for i in $(seq 1 60); do
  n=0
  for port in 8002 8003 8004 8005; do alive "http://127.0.0.1:$port/health" && n=$((n + 1)); done
  [ "$n" = "4" ] && { ok "四个实例全部就绪"; break; }
  sleep 1
done

echo
if [ "$n" = "4" ]; then
  echo "${B}${G}   ✓ $SVC_NAME 启动成功${N}   ${D}端口 8002-8005${N}"
  echo "${D}   日志: tail -f $ROOT/voice/logs/tts_8002.log${N}"
  echo "${D}   换音色: cp voice/voice_candidates/voiceN.wav voice/voice_ref.wav 后重启本脚本${N}"
  echo "${D}   下一步: bash 2-启动语音识别-8015.sh${N}"
else
  bad "仅就绪 $n/4,请看日志:"
  tail -15 "$ROOT/voice/logs/tts_8002.log"
  exit 1
fi
echo
