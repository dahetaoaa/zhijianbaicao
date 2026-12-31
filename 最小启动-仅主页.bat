@echo off
title 智鉴百草 - 仅主页最小启动
cd /d "%~dp0frontend_src"
if not exist node_modules (
  echo 首次运行：正在安装前端依赖，请稍候...
  call npm install --registry=https://registry.npmmirror.com --no-audit --no-fund
  if errorlevel 1 (
    echo 依赖安装失败，请检查 Node.js 和网络。
    pause
    exit /b 1
  )
)
set VITE_USE_MOCK=true
echo 正在启动智鉴百草主页（Mock 演示模式，不启动任何模型）...
echo 启动后浏览器会自动打开：http://127.0.0.1:5173/
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 5; Start-Process 'http://127.0.0.1:5173/'"
call npm run dev -- --host 127.0.0.1 --port 5173
pause