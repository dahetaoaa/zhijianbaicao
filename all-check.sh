#!/bin/bash
# ============================================================
#   智鉴百草 · 视语协同的中医健康智诊智验平台
#   演示前自检 (Pre-Demo Self Check)
# ------------------------------------------------------------
#   不只是"端口通不通",而是真的跑一遍关键链路:
#     语音合成 → 语音识别 回环 / 问诊服务与模板 / 知识库 /
#     YOLO 药方核验接口 / 医生端患者端接口 / 问诊记录库 / 各页面
#   用法:  bash 演示自检.sh
#   退出码: 0=可以演示   1=有问题
# ============================================================
set -u

ROOT=/home/Data/zhijianbaicao
cd "$ROOT" 2>/dev/null || true
LAN_IP=$(hostname -I 2>/dev/null | awk '{print $1}')
TMP=/tmp/zjbc_selfcheck
mkdir -p "$TMP"

if [ -t 1 ]; then
  B=$'\033[1m'; G=$'\033[32m'; R=$'\033[31m'; Y=$'\033[33m'; C=$'\033[36m'; D=$'\033[2m'; N=$'\033[0m'
else
  B=""; G=""; R=""; Y=""; C=""; D=""; N=""
fi

pass=0; fail=0
p() { printf "  ${G}✓${N} %-30s ${D}%s${N}\n" "$1" "${2:-}"; pass=$((pass + 1)); }
f() { printf "  ${R}✗${N} %-30s ${R}%s${N}\n" "$1" "${2:-}"; fail=$((fail + 1)); }
t() { printf "\n${B}${C}%s${N}\n" "$1"; }

echo "${B}════════════════════════════════════════════════════════════${N}"
echo "${B}  智鉴百草 · 演示前自检${N}   ${D}$(date '+%Y-%m-%d %H:%M:%S')${N}"
echo "${B}════════════════════════════════════════════════════════════${N}"

# ================================================================
t "① 语音合成 TTS (8002-8005)"
alive=0
for port in 8002 8003 8004 8005; do
  curl -s -m 3 "http://127.0.0.1:$port/health" | grep -q ok && alive=$((alive + 1))
done
[ "$alive" = "4" ] && p "TTS 四实例在线" "8002/8003/8004/8005" || f "TTS 实例数 $alive/4" "8002-8005"

WAV="$TMP/tts.wav"
curl -s -m 60 -X POST "http://127.0.0.1:8002/tts" \
     -H 'Content-Type: application/json' \
     -d '{"text":"你好，最近怎么样？有没有什么不舒服？"}' -o "$WAV" 2>/dev/null
if [ -s "$WAV" ] && [ "$(head -c 4 "$WAV")" = "RIFF" ]; then
  SZ=$(( $(stat -c%s "$WAV") / 1024 ))
  p "合成一句话成功" "${SZ} KB  WAV"
else
  f "语音合成失败" "见 voice/logs/tts_8002.log"
fi

# ================================================================
t "② 语音识别 STT (8015)"
curl -s -m 3 http://127.0.0.1:8015/health >/dev/null 2>&1 && p "STT 服务在线" "FireRedASR2" || f "STT 不可用" "8015"
if [ -s "$WAV" ]; then
  TXT=$(curl -s -m 60 -X POST "http://127.0.0.1:8015/transcribe" \
        -H 'Content-Type: audio/wav' --data-binary "@$WAV" 2>/dev/null)
  if [ -n "$TXT" ]; then
    p "语音识别回环成功" "识别: $(echo "$TXT" | head -c 40)"
  else
    f "语音识别无返回" "TTS→STT 回环失败"
  fi
fi

# ================================================================
t "③ AI 中医问诊服务 (5003)"
H=$(curl -s -m 5 http://127.0.0.1:5003/health)
echo "$H" | grep -q '"status":"ok"' && p "问诊服务健康" "$(echo "$H" | grep -oE '"device":"[^"]*"')" || f "问诊服务异常" "5003"
if [ -f logs/ai_doctor.log ]; then
  LINE=$(grep -a "语音服务:" logs/ai_doctor.log | tail -1)
  echo "$LINE" | grep -q "True, 'http://127.0.0.1:8003': True" \
    && p "TTS 已正确挂载" "8002-8005 全部可用" \
    || f "TTS 挂载异常" "$(echo "$LINE" | sed 's/.*TTS=//' | head -c 60)"
  TPL=$(grep -a "问诊模板:" logs/ai_doctor.log | tail -1 | grep -oE "'names': \[[^]]*\]")
  [ -n "$TPL" ] && p "问诊模板已加载" "$TPL" || f "模板未加载" "检查 templates 目录"
  # ★ 关键:STT 服务在线 ≠ 问诊服务挂得上它(地址/端口写错时服务本身仍是好的)
  if echo "$LINE" | grep -qE "STT=[^ ]+\(ok\)"; then
    p "STT 已正确挂载" "$(echo "$LINE" | grep -oE 'STT=[^ ]+')"
  else
    f "STT 未挂载/不可用" "$(echo "$LINE" | grep -oE 'STT=[^ ]+') → 语音会无法识别"
  fi
fi
ENG=$(curl -s -m 5 http://127.0.0.1:5003/ai_doctor/engine | grep -oE '"engine":"[^"]*"')
[ -n "$ENG" ] && p "当前链路" "$ENG (local=本地模型 / api=云端)"

# ================================================================
t "④ 大项目后端与知识库 (5188)"
CODE=$(curl -s -m 8 -o /dev/null -w "%{http_code}" http://127.0.0.1:5188/api/all_formulas)
[ "$CODE" = "200" ] && p "知识库接口正常" "/api/all_formulas" || f "知识库异常" "HTTP $CODE"

# ================================================================
t "⑤ 药方核验 YOLO 接口"
CODE=$(curl -sk -m 8 -o /dev/null -w "%{http_code}" -X POST \
       "https://127.0.0.1:5008/api/detect_formula" \
       -H 'Content-Type: application/json' -d '{}')
if [ "$CODE" = "422" ] || [ "$CODE" = "200" ]; then
  p "YOLO 核验接口在线" "HTTP $CODE (422=参数校验,服务正常)"
else
  f "YOLO 核验接口异常" "HTTP $CODE"
fi

# ================================================================
t "⑥ 业务接口(医生端 / 患者端)"
for u in "/api/ai_doctor/doctor/patients:医生端-患者列表" \
         "/api/ai_doctor/match_doctor:患者端-匹配科室医生" \
         "/api/ai_doctor/rx/demo-session-001:患者端-查看药方"; do
  path="${u%%:*}"; label="${u##*:}"
  CODE=$(curl -sk -m 8 -o /dev/null -w "%{http_code}" "https://127.0.0.1:5008$path")
  if [ "$CODE" = "200" ] || [ "$CODE" = "404" ]; then
    p "$label" "HTTP $CODE"
  else
    f "$label" "HTTP $CODE"
  fi
done

# ================================================================
t "⑦ 问诊记录数据库"
DB="$ROOT/zhijianbaicao.db"
if [ -f "$DB" ]; then
  CNT=$(python3 - "$DB" <<'PY' 2>/dev/null
import sqlite3, sys
try:
    db = sqlite3.connect(sys.argv[1])
    print(db.execute("SELECT COUNT(*) FROM ai_consultations").fetchone()[0])
except Exception:
    pass
PY
)
  if [ -n "$CNT" ]; then
    p "问诊记录表正常" "已有 $CNT 条记录"
    LAST=$(python3 - "$DB" <<'PY' 2>/dev/null
import sqlite3, sys
try:
    db = sqlite3.connect(sys.argv[1])
    r = db.execute("SELECT patient_name, disease, status FROM ai_consultations ORDER BY id DESC LIMIT 1").fetchone()
    print(" | ".join(x or "-" for x in r) if r else "")
except Exception:
    pass
PY
)
    [ -n "$LAST" ] && echo "      ${D}最近一条: $LAST${N}"
  else
    f "问诊记录表不可读" "$DB"
  fi
else
  f "数据库文件不存在" "$DB"
fi

# ================================================================
t "⑧ 前端页面"
for u in "/:首页" "/login:登录" "/doctor/:医生工作台" "/rx/:患者药方" "/verify:药方核验" "/auth/:身份选择"; do
  path="${u%%:*}"; label="${u##*:}"
  CODE=$(curl -sk -m 8 -o /dev/null -w "%{http_code}" "https://127.0.0.1:5008$path")
  [ "$CODE" = "200" ] && p "$label" "$path" || f "$label" "HTTP $CODE"
done

# ================================================================
echo
echo "${B}════════════════════════════════════════════════════════════${N}"
if [ "$fail" = "0" ]; then
  echo "  ${G}${B}✓ 全部 $pass 项检查通过 —— 可以开始演示!${N}"
  echo "  ${D}演示入口: https://$LAN_IP:5008    医生端 /doctor/   患者端 /rx/${N}"
else
  echo "  ${R}${B}✗ 通过 $pass 项,异常 $fail 项${N}"
  echo "  ${D}建议: bash 启动系统.sh  然后 bash 系统状态.sh 排查${N}"
fi
echo "${B}════════════════════════════════════════════════════════════${N}"
echo
[ "$fail" = "0" ]
