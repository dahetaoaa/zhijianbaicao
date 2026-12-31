#!/bin/bash
# 智鉴百草 - 独立环境安装(不影响语音项目)
set -x
source $HOME/anaconda3/etc/profile.d/conda.sh
PIPM="pip install -i https://pypi.tuna.tsinghua.edu.cn/simple --no-warn-script-location"

echo "=== 1. 创建 conda 环境 zjbc ==="
conda create -y -n zjbc python=3.11

echo "=== 2. 装 torch(优先 CPU 版,体积小) ==="
conda activate /home/Data/zhijianbaicao/envs/zjbc
if ! $PIPM torch torchvision --index-url https://download.pytorch.org/whl/cpu; then
  echo "CPU 源失败,回退到 PyPI"
  $PIPM torch torchvision
fi

echo "=== 3. 装后端依赖 ==="
$PIPM fastapi uvicorn python-multipart Pillow opencv-python numpy sqlalchemy werkzeug itsdangerous ultralytics starlette

echo "=== 4. 依赖自检 ==="
python - <<'EOF'
mods = ["torch", "torchvision", "cv2", "fastapi", "uvicorn", "ultralytics",
        "sqlalchemy", "werkzeug", "itsdangerous", "PIL", "numpy", "starlette"]
import importlib
bad = []
for m in mods:
    try:
        mod = importlib.import_module(m)
        print(f"  OK  {m:14} {getattr(mod, '__version__', '')}")
    except Exception as e:
        bad.append(f"{m}: {type(e).__name__}: {e}")
        print(f"  FAIL {m:14} {type(e).__name__}: {e}")
print("RESULT:", "ALL_OK" if not bad else "FAILED -> " + "; ".join(bad))
EOF
echo "=== 环境安装完成 ==="
