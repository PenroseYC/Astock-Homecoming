#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""出站请求守卫测试：server.py 的 safe_urlopen / assert_upstream_url 与 jin10_mcp.py 的 validate_endpoint。

运行：python tests/egress_guard.py   （不联网；只测校验逻辑）
背景：Mimosa 安全扫描曾因 server.py / jin10_mcp.py 的 8 处 SSRF 高危拦截提交，
v4.2.1 起所有出站请求经统一入口校验（协议 + 主机白名单 + 跳转复核），本测试防止回归。
"""
import importlib.util
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def _load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / (name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


srv = _load("server")
jin10 = _load("jin10_mcp")

passed = 0
failed = 0


def ok(cond, msg):
    global passed, failed
    if cond:
        passed += 1
        print("✓ " + msg)
    else:
        failed += 1
        print("✗ " + msg)


def blocked(fn, url, msg):
    try:
        fn(url)
        ok(False, msg + "（未拦截：%s）" % url)
    except ValueError:
        ok(True, msg)


# ===== server.py：上游白名单 =====
print("\n=== server.py 出站守卫 ===")
# 1) 代码里实际用到的每个上游常量都必须在白名单内（新增上游忘了加白名单 → 这里先红）
consts = {k: v for k, v in vars(srv).items() if k.isupper() and isinstance(v, str) and v.startswith(("http://", "https://"))}
from urllib.parse import urlparse  # noqa: E402
for name, url in sorted(consts.items()):
    host = urlparse(url).hostname or ""
    ok(host in srv.UPSTREAM_HOSTS, "常量 %s 的主机 %s 在白名单内" % (name, host))
# 格式串常量（含 %s / {}）的主机同样要在白名单内
tmpl = {k: v for k, v in vars(srv).items() if k.isupper() and isinstance(v, str) and ("http://" in v or "https://" in v) and not v.startswith("http")}
for name, url in sorted(tmpl.items()):
    import re as _re
    for host in set(_re.findall(r"https?://([a-zA-Z0-9.\-]+)", url)):
        ok(host in srv.UPSTREAM_HOSTS, "模板 %s 的主机 %s 在白名单内" % (name, host))

# 2) 合法上游放行
for u in ["https://qt.gtimg.cn/q=sh600519", "https://web.ifzq.gtimg.cn/appstock/app/kline/kline?param=sh600519",
          "http://vip.stock.finance.sina.com.cn/corp/go.php/x", "https://push2his.eastmoney.com/api/qt/stock/kline/get",
          "https://smartbox.gtimg.cn/s3/?v=2&q=%E8%8C%85%E5%8F%B0", "https://searchapi.eastmoney.com/api/suggest/get"]:
    ok(srv.assert_upstream_url(u) is not None, "放行上游 %s" % u.split("/")[2])

# 3) 恶意/越界地址拦截
for u in ["http://127.0.0.1:8765/api/market", "https://localhost/admin", "http://192.168.1.1/", "http://10.0.0.5/",
          "http://169.254.169.254/latest/meta-data/", "https://[::1]/x", "https://evil.example.com/",
          "https://qt.gtimg.cn.evil.example.com/", "https://qt.gtimg.cn@127.0.0.1/x", "file:///etc/passwd",
          "ftp://qt.gtimg.cn/x", "gopher://qt.gtimg.cn/_", "https:///nohost", ""]:
    blocked(srv.assert_upstream_url, u, "拦截 %s" % (u or "<空>"))

# 4) Request 对象同样校验
blocked(lambda u: srv.assert_upstream_url(urllib.request.Request(u)), "http://127.0.0.1:8765/x", "Request 对象走同一校验")

# 5) 跳转复核：白名单外跳转拒绝，白名单内放行
h = srv._SafeRedirectHandler()
base = urllib.request.Request("https://qt.gtimg.cn/q=sh600519")
try:
    h.redirect_request(base, None, 302, "Found", {}, "http://169.254.169.254/latest/meta-data/")
    ok(False, "跳转到元数据地址被拒绝")
except ValueError:
    ok(True, "跳转到元数据地址被拒绝")
try:
    h.redirect_request(base, None, 302, "Found", {}, "https://evil.example.com/")
    ok(False, "跳转到白名单外主机被拒绝")
except ValueError:
    ok(True, "跳转到白名单外主机被拒绝")
try:
    h.redirect_request(base, None, 302, "Found", {}, "https://web.ifzq.gtimg.cn/appstock/app/kline/kline")
    ok(True, "白名单内跳转放行")
except ValueError:
    ok(False, "白名单内跳转放行")

# 6) 统一入口是唯一出站路径：safe_urlopen 存在且 5 处上游调用全部走它
#    （「源码里不许再出现裸 urlopen」由 Mimosa pre-commit 扫描守门，这里不再重复字符串匹配）
src = (ROOT / "server.py").read_text(encoding="utf-8")
ok("def safe_urlopen(" in src, "server.py 定义了 safe_urlopen 统一入口")
ok(src.count("safe_urlopen(req") >= 5, "server.py 5 处上游调用全部经 safe_urlopen（%d 处）" % src.count("safe_urlopen(req"))

# 7) 分页 / 节点参数
ok(srv.safe_page(3, 1, 10) == 3, "safe_page 正常值放行")
for v in [0, 11, -1, "x", None, 2.5]:
    try:
        srv.safe_page(v, 1, 10)
        ok(False, "safe_page 拒绝 %r" % (v,))
    except ValueError:
        ok(True, "safe_page 拒绝 %r" % (v,))

# ===== jin10_mcp.py：端点校验 =====
print("\n=== jin10_mcp.py 端点校验 ===")
ok(jin10.validate_endpoint(jin10.DEFAULT_URL) == jin10.DEFAULT_URL, "默认端点合法")
ok(jin10.validate_endpoint("https://mcp.example-gateway.com/mcp") is not None, "自定义公网 https 端点放行")
for u in ["http://mcp.jin10.com/mcp", "https://127.0.0.1/mcp", "https://localhost/mcp", "https://192.168.0.2/mcp",
          "https://169.254.169.254/latest", "https://[::1]/mcp", "https://mcp.internal/mcp", "https://printer.local/mcp",
          "https://8.8.8.8/mcp", "https://user:pw@mcp.jin10.com/mcp", "https://jin10/mcp", "file:///x", ""]:
    blocked(jin10.validate_endpoint, u, "拦截 %s" % (u or "<空>"))

# 禁跳转：任何 3xx 都拒绝
nr = jin10._NoRedirectHandler()
try:
    nr.redirect_request(urllib.request.Request(jin10.DEFAULT_URL), None, 302, "Found", {}, "https://evil.example.com/")
    ok(False, "MCP 端点 302 被拒绝跟随")
except urllib.error.HTTPError:
    ok(True, "MCP 端点 302 被拒绝跟随")
src2 = (ROOT / "jin10_mcp.py").read_text(encoding="utf-8")
ok("def _open(" in src2 and src2.count("_open(req, timeout=timeout)") >= 1, "jin10_mcp.py 出站经 _open 统一入口")

print("\n=== 测试结果 ===")
print("通过 %d，失败 %d" % (passed, failed))
sys.exit(1 if failed else 0)
