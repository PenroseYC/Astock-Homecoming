#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""访问白名单配置化（v4.2.2）回归测试。

覆盖 server.load_access_config 的解析/校验/降级与 Handler 白名单合并行为：
默认仅本机；配置追加合法条目；非法条目逐条丢弃；bind 校验；静态白名单只增不减。
"""
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402

PASS = 0
FAIL = 0


def ok(cond, name):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        print("  ✗ %s" % name)


def write_cfg(tmp, obj):
    p = tmp / "config.local.json"
    p.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")
    return p


def main():
    tmp = Path(tempfile.mkdtemp(prefix="access_cfg_"))

    # 1) 无配置文件 → 默认仅本机
    cfg = server.load_access_config(tmp / "missing.json")
    ok(cfg["bind"] == "127.0.0.1", "默认 bind 为 127.0.0.1")
    ok(cfg["allowedHosts"] == [] and cfg["allowedOrigins"] == [], "默认无追加条目")
    ok(cfg["relaxed"] is False, "默认未放宽")

    # 2) 损坏的配置文件 → 降级默认
    p = tmp / "broken.json"
    p.write_text("{not json", encoding="utf-8")
    cfg = server.load_access_config(p)
    ok(cfg["relaxed"] is False, "损坏配置降级为默认")

    # 3) server 段缺失或非对象 → 默认
    p = write_cfg(tmp, {"jin10": {"authorization": "Bearer x"}})
    ok(server.load_access_config(p)["relaxed"] is False, "无 server 段默认")
    p = write_cfg(tmp, {"server": "oops"})
    ok(server.load_access_config(p)["relaxed"] is False, "server 段非对象默认")

    # 4) 合法追加：Host（小写归一）/ Origin / bind
    p = write_cfg(tmp, {"server": {
        "bind": "0.0.0.0",
        "allowedHosts": ["192.168.1.10:8765", "MyHost.Example.COM"],
        "allowedOrigins": ["http://192.168.1.10:8765"],
        "staticAllowDirs": ["docs2"],
        "staticAllowFiles": ["changelog.md"],
    }})
    cfg = server.load_access_config(p)
    ok(cfg["bind"] == "0.0.0.0", "bind 生效")
    ok(cfg["allowedHosts"] == ["192.168.1.10:8765", "myhost.example.com"], "Host 追加并小写归一")
    ok(cfg["allowedOrigins"] == ["http://192.168.1.10:8765"], "Origin 追加")
    ok(cfg["staticAllowDirs"] == ["docs2"] and cfg["staticAllowFiles"] == ["changelog.md"], "静态白名单追加")
    ok(cfg["relaxed"] is True, "放宽标记")

    # 5) 非法条目逐条丢弃：通配符 / 空格 / null Origin / file:// / 注入字符
    p = write_cfg(tmp, {"server": {
        "allowedHosts": ["*", "a b", "host\n evil", ""],
        "allowedOrigins": ["null", "file://x", "https://ok.example.com", "*"],
        "bind": "bad host",
    }})
    cfg = server.load_access_config(p)
    ok(cfg["allowedHosts"] == [], "Host 非法条目全丢弃")
    ok(cfg["allowedOrigins"] == ["https://ok.example.com"], "Origin 仅保留合法条目")
    ok(cfg["bind"] == "127.0.0.1", "非法 bind 回退默认")
    ok(cfg["dropped"] >= 6, "丢弃计数")

    # 6) bind 只接受主机名/IP 字面量；localhost 也可
    p = write_cfg(tmp, {"server": {"bind": "localhost"}})
    ok(server.load_access_config(p)["bind"] == "localhost", "bind=localhost 生效")

    # 7) Handler 白名单合并：默认项始终保留（追加不替换）
    server._ACCESS_CFG = server.load_access_config(write_cfg(tmp, {"server": {
        "allowedHosts": ["192.168.1.10:8765"],
        "allowedOrigins": ["http://192.168.1.10:8765"],
        "staticAllowDirs": ["docs2"],
        "staticAllowFiles": ["changelog.md"],
    }}))
    try:
        hosts = server.Handler._allowed_hosts(None)
        origins = server.Handler._allowed_origins(None)
        ok("127.0.0.1:8765" in hosts and "[::1]:8765" in hosts, "本机 Host 保留")
        ok("192.168.1.10:8765" in hosts, "配置 Host 追加")
        ok("null" in origins and "http://127.0.0.1:8765" in origins, "本机 Origin 保留")
        ok("http://192.168.1.10:8765" in origins, "配置 Origin 追加")
        dirs, files = server.Handler._static_allow()
        ok("css" in dirs and "docs2" in dirs, "静态目录默认+追加合并")
        ok("index.html" in files and "changelog.md" in files, "静态文件默认+追加合并")
    finally:
        server._ACCESS_CFG = None  # 恢复，避免污染其他测试

    # 8) 恢复后默认
    hosts = server.Handler._allowed_hosts(None)
    ok(len(hosts) == 3, "恢复后仅 3 个本机 Host")

    print("通过 %d，失败 %d" % (PASS, FAIL))
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
