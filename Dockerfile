FROM python:3.12-slim

WORKDIR /app

# 只复制必要文件，保持镜像精简
COPY server.py jin10_mcp.py ./
COPY js ./js
COPY css ./css
COPY assets ./assets
COPY index.html ./
COPY README.md PLAN.md DEVLOG.md ./

# 金十密钥通过环境变量注入，不写入镜像
ENV JIN10_API_KEY=""
ENV PORT=8765

EXPOSE 8765

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8765/api/health',timeout=4)" || exit 1

CMD ["python", "server.py", "8765"]
