#!/bin/bash
# ============================================================
#   智鉴百草 · 视语协同的中医健康智诊智验平台
#   系统状态看板
# ------------------------------------------------------------
#   一览各服务 / 端口 / 页面 / 显存 / 磁盘 的健康状况
#   用法:  bash 系统状态.sh
#   退出码: 0=全部正常   1=有异常
# ============================================================
set -u

ROOT=/home/Data/zhijianbaicao
LAN_IP=$(hostname -I 2>/dev/null | awk '{print $1}')

if [ -t 1 ]; then
  B=$'\033[1m'; G=$'\033[32m'; R=$'\033[31m'; Y=$'\033[33m'; C=$'\033[36m'; D=$'\033[2m'; N=$'\033[0m'
else
  B=""; G=""; R=""; Y=""; C=""; D=""; N=""
fi

bad=0
echo "${B}════════════════════════════════════════════════════════════${N}"
echo "${B}  智鉴百草 · 系统状态看板${N}   ${D}$(date '+%Y-%m-%d %H:%M:%S')${N}"
echo "${B}════════════════════════════════════════════════════════════${N}"

# 检查:$1=名称 $2=url $3=端口/说明
check() {  # $1=名称 $2=url $3=说明 $4=optional(可选模块,不计入异常)
  local name=$1 url=$2 note=${3:-} opt=${4:-} t0 t1 ms code
  t0=$(date +%s%N)
  code=$(curl -sk -m 8 -o /dev/null -w "%{http_code}" "$url" 2>/dev/null)
  t1=$(date +%s%N)
  ms=$(( (t1 - t0) / 1000000 ))
  if [ "$code" = "200" ]; then
    printf "  ${G}●${N} %-16s ${G}正常${N}  %5sms  ${D}%s${N}\n" "$name" "$ms" "$note"
  elif [ -n "$code" ] && [ "$code" != "000" ]; then
    printf "  ${Y}●${N} %-16s ${Y}HTTP %s${N}  %5sms  ${D}%s${N}\n" "$name" "$code" "$ms" "$note"
    [ -z "$opt" ] && bad=$((bad + 1))
  else
    if [ -n "$opt" ]; then
      printf "  ${D}●${N} %-16s ${D}未启动(可选)${N}  ${D}%s${N}\n" "$name" "$note"
    else
      printf "  ${R}●${N} %-16s ${R}不可用${N}         ${D}%s${N}\n" "$name" "$note"
      bad=$((bad + 1))
    fi
  fi
}

echo
echo "${B}【服务健康】${N}"
check "前端入口"   "https://127.0.0.1:5008/healthz"                "https://$LAN_IP:5008"
check "AI 问诊"    "http://127.0.0.1:5003/health"                  "5003 语音问诊/辨证开方"
check "大项目后端" "http://127.0.0.1:5188/api/all_formulas"        "5188 知识库/YOLO核验"
check "语音合成"   "http://127.0.0.1:8002/health"                  "8002-8005 Audio8"
check "语音识别"   "http://127.0.0.1:8015/health"                  "8015 FireRedASR2"
check "语音对话"   "https://127.0.0.1:8001/health"                 "8001 可选模块" "optional"

echo
echo "${B}【前端页面】${N}"
for p in "/" "/login" "/doctor/" "/rx/" "/verify" "/auth/"; do
  code=$(curl -sk -m 5 -o /dev/null -w "%{http_code}" "https://127.0.0.1:5008$p" 2>/dev/null)
  if [ "$code" = "200" ]; then
    printf "  ${G}●${N} %-14s ${G}200${N}\n" "$p"
  else
    printf "  ${R}●${N} %-14s ${R}%s${N}\n" "$p" "$code"; bad=$((bad + 1))
  fi
done

echo
echo "${B}【业务接口】${N}"
for u in "/api/ai_doctor/doctor/patients:医生端-患者列表" \
         "/api/ai_doctor/match_doctor:患者端-匹配医生" \
         "/api/ai_doctor/doctor/consultation/1:医生端-问诊详情"; do
  path="${u%%:*}"; label="${u##*:}"
  code=$(curl -sk -m 5 -o /dev/null -w "%{http_code}" "https://127.0.0.1:5008$path" 2>/dev/null)
  if [ "$code" = "200" ] || [ "$code" = "404" ]; then
    printf "  ${G}●${N} %-22s ${G}可达${N}  ${D}HTTP %s${N}\n" "$label" "$code"
  else
    printf "  ${R}●${N} %-22s ${R}异常${N}  ${D}HTTP %s${N}\n" "$label" "$code"; bad=$((bad + 1))
  fi
done

echo
echo "${B}【运行环境】${N}"
GPU=$(nvidia-smi --query-gpu=memory.used,memory.total,utilization.gpu --format=csv,noheader 2>/dev/null | head -1)
[ -n "$GPU" ] && echo "  ${D}显存/利用率:${N} $GPU" || echo "  ${R}未检测到 NVIDIA GPU${N}"
echo "  ${D}系统盘:${N} $(df -h / | tail -1 | awk '{printf "%s 已用 / %s 可用 (%s)", $3, $4, $5}')"
echo "  ${D}数据盘:${N} $(df -h /home/Data 2>/dev/null | tail -1 | awk '{printf "%s 已用 / %s 可用 (%s)", $3, $4, $5}')"

echo
echo "${B}【进程】${N}"
ps -eo pid,etime,cmd 2>/dev/null | grep -E "ai_doctor.app|frontend_server|serve\.py|tts_server|stt_server|voice/app" \
  | grep -v grep | awk '{printf "  %-8s %-10s %s\n", $1, $2, $3" "$4" "$5}' | head -12

echo
echo "${B}════════════════════════════════════════════════════════════${N}"
if [ "$bad" = "0" ]; then
  echo "  ${G}${B}✓ 系统运行正常,可以开始演示${N}"
else
  echo "  ${R}${B}✗ 有 $bad 项异常${N}  ${D}可执行: bash 启动系统.sh${N}"
fi
echo "${B}════════════════════════════════════════════════════════════${N}"
echo
[ "$bad" = "0" ]
