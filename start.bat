@echo off
REM 打倒A股大魔王 · Windows 一键启动
REM 用法：双击本文件，或在项目根目录运行 start.bat [端口]
setlocal
cd /d "%~dp0"
set PORT=%1
if "%PORT%"=="" set PORT=8765
echo.
echo ============================================
echo   打倒A股大魔王 · 本地行情代理 + 静态托管
echo ============================================
echo   访问地址: http://127.0.0.1:%PORT%
echo   API 地址: http://127.0.0.1:%PORT%/api/health
echo   按 Ctrl+C 停止
echo ============================================
echo.
python server.py %PORT%
echo.
echo 服务已停止。
pause
