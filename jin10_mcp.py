#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
金十数据 MCP（Streamable HTTP）轻量客户端，仅用 Python 标准库。

密钥来源优先级：环境变量 JIN10_API_KEY > config.local.json 中的 jin10.authorization。
config.local.json 只留在本地，服务器绝不会把密钥返回给浏览器。
"""
import json
import os
import re
import threading
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
CONFIG_FILE = ROOT / "config.local.json"
DEFAULT_URL = "https://mcp.jin10.com/mcp"
PROTOCOL_VERSION = "2025-03-26"
UA = "Mozilla/5.0 BattleStockRPG/2.0 (Jin10 MCP client)"

# ===== 端点校验（防 SSRF）=====
# MCP 端点来自本地配置（config.local.json 的 jin10.serverUrl，缺省为常量）。这里仍强制：
# https + 公网域名（拒绝本机/内网/链路本地/IP 字面量/userinfo），且不跟随跳转——
# 请求携带 Bearer 密钥，302 到别的主机等于把密钥送出去。
_PRIVATE_HOST_RE = re.compile(
    r"^(localhost|.*\.local|.*\.internal|.*\.localhost|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|"
    r"172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?|\[?fe80:|\[?fc|\[?fd)", re.I)


def validate_endpoint(url):
    """校验 MCP 端点；不合法抛 ValueError（错误信息不含 URL 本身）。"""
    u = urlparse(url if isinstance(url, str) else "")
    host = (u.hostname or "").lower()
    if u.scheme != "https":
        raise ValueError("MCP 端点必须为 https")
    if u.username or u.password:
        raise ValueError("MCP 端点不允许携带 userinfo")
    if not host or "." not in host or re.fullmatch(r"[0-9.:\[\]]+", host) or _PRIVATE_HOST_RE.match(host):
        raise ValueError("MCP 端点主机不合法（须为公网域名）")
    return url


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """禁用跳转：MCP 端点不应 302；跟随跳转可能把 Bearer 密钥泄露给第三方主机。"""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise urllib.error.HTTPError(req.full_url, code, "MCP 端点返回跳转，已拒绝跟随", headers, fp)


_OPENER = urllib.request.build_opener(_NoRedirectHandler)


def _open(req, timeout):
    """出站统一入口：先校验端点，再经禁跳转 opener 发出。"""
    validate_endpoint(req.full_url)
    return _OPENER.open(req, timeout=timeout)

_lock = threading.Lock()
_session_id = None
_initialized = False
_msg_id = 0


def load_config():
    url = DEFAULT_URL
    auth = ""
    try:
        if CONFIG_FILE.exists():
            cfg = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
            jin = cfg.get("jin10") or {}
            url = jin.get("serverUrl") or url
            auth = jin.get("authorization") or ""
    except (OSError, ValueError):
        pass
    env_key = os.environ.get("JIN10_API_KEY", "").strip()
    if env_key:
        auth = env_key if env_key.lower().startswith("bearer ") else ("Bearer " + env_key)
    return url, auth


def api_key():
    """返回是否已配置金十密钥（不回显密钥本身）。"""
    _, auth = load_config()
    return bool(auth)


def _next_id():
    global _msg_id
    _msg_id += 1
    return _msg_id


def _post(message, session_id=None, timeout=12):
    url, auth = load_config()
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "User-Agent": UA,
    }
    if auth:
        headers["Authorization"] = auth
    if session_id:
        headers["Mcp-Session-Id"] = session_id
    req = urllib.request.Request(url, data=json.dumps(message).encode("utf-8"), headers=headers)
    with _open(req, timeout=timeout) as resp:
        ct = resp.headers.get("Content-Type", "")
        sid = resp.headers.get("Mcp-Session-Id")
        raw = resp.read().decode("utf-8", "replace")
    if "text/event-stream" in ct:
        # SSE: 逐条解析 data: 行，找到与请求 id 匹配的 JSON-RPC 响应
        for line in raw.splitlines():
            if not line.startswith("data:"):
                continue
            payload = line[5:].strip()
            if not payload:
                continue
            try:
                obj = json.loads(payload)
            except ValueError:
                continue
            if obj.get("id") == message.get("id") and ("result" in obj or "error" in obj):
                return obj, sid
        raise RuntimeError("MCP SSE 流中未找到对应的 JSON-RPC 响应")
    return json.loads(raw) if raw.strip() else {}, sid


def reset_session():
    global _session_id, _initialized
    _session_id = None
    _initialized = False


def ensure_session():
    global _session_id, _initialized
    if _initialized:
        return _session_id
    _, auth = load_config()
    if not auth:
        raise RuntimeError("未配置金十 MCP 密钥：请设置 JIN10_API_KEY 或填写 config.local.json")
    init_id = _next_id()
    result, sid = _post({
        "jsonrpc": "2.0", "id": init_id, "method": "initialize",
        "params": {
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": {"name": "battlestock-rpg", "version": "2.0"}
        }
    })
    if "error" in result:
        raise RuntimeError("金十 MCP 初始化失败: " + str(result["error"].get("message", result["error"])))
    _session_id = sid
    _initialized = True
    if sid:
        try:
            _post({"jsonrpc": "2.0", "method": "notifications/initialized"}, sid)
        except (urllib.error.URLError, OSError):
            pass  # 通知失败不影响后续请求
    return _session_id


def call_tool(name, arguments=None):
    """调用金十 MCP 工具，返回结构化结果（dict）。"""
    with _lock:
        for attempt in range(2):
            sid = ensure_session()
            req = {
                "jsonrpc": "2.0", "id": _next_id(), "method": "tools/call",
                "params": {"name": name, "arguments": arguments or {}}
            }
            try:
                result, new_sid = _post(req, sid)
            except urllib.error.HTTPError as e:
                if e.code in (401, 403):
                    reset_session()
                    raise RuntimeError("金十 MCP 鉴权失败（HTTP %d），请检查密钥" % e.code)
                if e.code == 404 and sid:
                    reset_session()
                    continue
                raise RuntimeError("金十 MCP 请求失败（HTTP %d）" % e.code)
            except urllib.error.URLError as e:
                reset_session()
                raise RuntimeError("无法连接金十 MCP: %s" % e.reason)
            if "error" in result:
                err = result["error"]
                raise RuntimeError("金十 MCP 返回错误: " + str(err.get("message", err)))
            if new_sid and new_sid != sid:
                _session_id = new_sid
            res = result.get("result") or {}
            if res.get("isError"):
                txt = (res.get("content") or [{}])[0].get("text", "工具调用失败")
                raise RuntimeError("金十 MCP 工具错误: " + str(txt)[:200])
            structured = res.get("structuredContent")
            if isinstance(structured, dict):
                return structured
            # 兼容仅有 text content 返回的情况
            for c in res.get("content") or []:
                if c.get("type") == "text":
                    try:
                        return json.loads(c.get("text", "{}"))
                    except ValueError:
                        return {"message": c.get("text", "")}
            return {}
        raise RuntimeError("金十 MCP 会话重建后仍失败")


def _extract_data(payload):
    data = payload.get("data")
    if not isinstance(data, dict):
        msg = payload.get("message") or "金十暂无数据"
        raise RuntimeError(str(msg))
    return data


def list_flash(cursor=None):
    args = {} if not cursor else {"cursor": cursor}
    return _extract_data(call_tool("list_flash", args))


def list_news(cursor=None):
    args = {} if not cursor else {"cursor": cursor}
    return _extract_data(call_tool("list_news", args))


def search_news(keyword, cursor=None):
    args = {"keyword": keyword}
    if cursor:
        args["cursor"] = cursor
    return _extract_data(call_tool("search_news", args))


def search_flash(keyword):
    return _extract_data(call_tool("search_flash", {"keyword": keyword}))


def get_news(news_id):
    return _extract_data(call_tool("get_news", {"id": news_id}))


def normalize_flash(item):
    return {
        "type": "flash",
        "time": item.get("time", ""),
        "title": item.get("title", ""),
        "content": item.get("content", ""),
        "url": item.get("url", "")
    }


def normalize_news(item):
    return {
        "type": "news",
        "id": item.get("id", ""),
        "time": item.get("time", ""),
        "title": item.get("title", ""),
        "content": item.get("introduction", ""),
        "url": item.get("url", "")
    }
