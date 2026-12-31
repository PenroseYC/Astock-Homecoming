@echo off
setlocal
title Astock-Homecoming · 启动器
cd /d "%~dp0"

set PORT=8765

REM 已有服务在跑 → 直接打开浏览器，不重复起服务
netstat -ano | findstr ":%PORT% " | findstr "LISTENING" >nul 2>&1
if %errorlevel%==0 (
  echo [i] 检测到服务已在运行，直接打开游戏页面...
  start "" http://127.0.0.1:%PORT%
  ping -n 3 127.0.0.1 >nul
  exit /b 0
)

REM 找 Python（优先 python，回退 py 启动器）
set "PY="
where python >nul 2>&1 && set "PY=python"
if not defined PY where py >nul 2>&1 && set "PY=py"
if not defined PY (
  echo [x] 未找到 Python。请安装 Python 3 并勾选 "Add Python to PATH" 后重试。
  pause
  exit /b 1
)

echo ============================================
echo   Astock-Homecoming · 本地行情代理 + 静态托管
echo   游戏地址: http://127.0.0.1:%PORT%
echo   关闭本窗口即停止服务（存档在 data\save.json）
echo ============================================
echo.

REM 2 秒后自动打开浏览器
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep 2; Start-Process 'http://127.0.0.1:%PORT%'"

%PY% server.py %PORT%

echo.
echo 服务已停止。
pause
