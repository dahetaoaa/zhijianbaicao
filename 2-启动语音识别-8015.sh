#!/bin/bash
# ╔══════════════════════════════════════════════════════════════╗
# ║  智鉴百草 · 视语协同的中医健康智诊智验平台                    ║
# ║  服务启动脚本 (2/4)                                           ║
# ║  语音识别服务 STT  ──  端口 8015                              ║
# ╚══════════════════════════════════════════════════════════════╝
#  职责: 把患者说的话转成文字(FireRedASR2-AED,16kHz 单声道)
#  依赖: 无
#  用法: bash 2-启动语音识别-8015.sh [--fg]
# ══════════════════════════════════════════════════════════════════
set -u

SVC_NAME="语音识别服务 STT"
SVC_PORT=8015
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
echo "${B}║  端口 $SVC_PORT${N}"
echo "${B}╚══════════════════════════════════════════════════════════════╝${N}"
echo "${D}  FireRedASR2-AED · 接口 POST /transcribe${N}"
echo

if alive "http://127.0.0.1:$SVC_PORT/health" && [ "$FORCE" = "0" ]; then
  ok "服务已在运行(重启用: bash $0 restart)"
  curl -s -m 3 "http://127.0.0.1:$SVC_PORT/health" | sed "s/^/   ${D}/;s/$/${N}/"
  exit 0
fi

pids=$(pgrep -f "stt_server\.py" 2>/dev/null | tr '\n' ' ')
if [ -n "$pids" ]; then
  info "停止旧进程: $pids"
  kill $pids 2>/dev/null
  for _ in $(seq 1 12); do pgrep -f "stt_server\.py" >/dev/null 2>&1 || break; sleep 1; done
  pgrep -f "stt_server\.py" >/dev/null 2>&1 && { pkill -9 -f "stt_server\.py" 2>/dev/null; sleep 1; }
fi

conda activate "$ROOT/firered/envs/firered" 2>/dev/null || { bad "conda 环境 firered 不可用"; exit 1; }
export FIRERED_REPO="$ROOT/firered/FireRedASR2S"
export FIRERED_MODEL="$ROOT/firered/models/FireRedASR2-AED"
export PYTHONPATH="$FIRERED_REPO${PYTHONPATH:+:$PYTHONPATH}"
mkdir -p voice/logs

echo "   ${D}正在加载模型...${N}"
if [ "$FG" = "1" ]; then
  python "$ROOT/voice/stt_server.py" "$SVC_PORT"
  exit 0
fi
nohup python "$ROOT/voice/stt_server.py" "$SVC_PORT" > voice/logs/stt.log 2>&1 &
info "启动 pid=$!"

for i in $(seq 1 90); do
  alive "http://127.0.0.1:$SVC_PORT/health" && { ok "就绪"; break; }
  sleep 1
done

echo
if alive "http://127.0.0.1:$SVC_PORT/health"; then
  echo "${B}${G}   ✓ $SVC_NAME 启动成功${N}   ${D}端口 $SVC_PORT${N}"
  curl -s -m 3 "http://127.0.0.1:$SVC_PORT/health" | sed "s/^/   ${D}/;s/$/${N}/"
  echo "${D}   日志: tail -f $ROOT/voice/logs/stt.log${N}"
  echo "${D}   下一步: bash 3-启动AI问诊-5003.sh${N}"
else
  bad "启动超时,日志尾部:"
  tail -15 "$ROOT/voice/logs/stt.log"
  exit 1
fi
echo
