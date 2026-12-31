#!/bin/bash
# 一键还原:把 TTS 换回原来的 Audio8(固定音色克隆)
ROOT=/home/Data/zhijianbaicao
BAK=$(ls -d $ROOT/voice/_备份_Audio8_TTS_* | tail -1)
echo "从 $BAK 还原 Audio8"

# 1) 还原服务脚本与音色
cp -f $BAK/tts_server.py $ROOT/voice/tts_server.py
cp -f $BAK/voice_ref.wav $ROOT/voice/voice_ref.wav
cp -f $BAK/voice_ref.txt $ROOT/voice/voice_ref.txt

# 2) 启动脚本改回 8002-8005
sed -i 's#export AI_DOCTOR_TTS=http://127.0.0.1:8006,http://127.0.0.1:8007#export AI_DOCTOR_TTS=http://127.0.0.1:8002,http://127.0.0.1:8003,http://127.0.0.1:8004,http://127.0.0.1:8005#' \
    $ROOT/start_all.sh $ROOT/start_ai_doctor.sh

# 3) 停新引擎,起 Audio8
source $ROOT/conda/etc/profile.d/conda.sh
conda activate $ROOT/envs/tts
for pat in "[t]ts_server_qwen3" "[t]ts_server.py"; do
  pids=$(pgrep -f "$pat" | tr '\n' ' ')
  [ -n "$pids" ] && { echo "  停止 $pat: $pids"; kill $pids; sleep 2; }
done
export XTTS_DIR=$ROOT/voice/models/xtts
export TTS_SPEED=1.0
for port in 8002 8003 8004 8005; do
  nohup python $ROOT/voice/tts_server.py $port > $ROOT/voice/logs/tts_$port.log 2>&1 &
  sleep 1
done
sleep 6
# 4) 重启问诊服务
pids=$(pgrep -f "[a]i_doctor.app" | tr '\n' ' ')
[ -n "$pids" ] && kill $pids && sleep 2
bash $ROOT/start_ai_doctor.sh 2>&1 | tail -2
for port in 8002 8003 8004 8005; do printf "  %s " $port; curl -s -m 3 http://127.0.0.1:$port/health; echo; done
echo "已还原为 Audio8"
