#!/usr/bin/env bash
# Astock-Homecoming · Linux/macOS 一键启动
# 用法：./start.sh [端口]
set -e
cd "$(dirname "$0")"
PORT="${1:-8765}"

echo ""
echo "============================================"
echo "  Astock-Homecoming · 本地行情代理 + 静态托管"
echo "============================================"
echo "  访问地址: http://127.0.0.1:${PORT}/"
echo "  API 地址: http://127.0.0.1:${PORT}/api/health"
echo "  按 Ctrl+C 停止"
echo "============================================"
echo ""

python3 server.py "$PORT"
