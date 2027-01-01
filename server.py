#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Astock-Homecoming · 本地行情代理

启动：python server.py
默认监听 http://127.0.0.1:8765 ，浏览器直接打开同目录 index.html 即可。

行情主源：腾讯证券公开接口（qt.gtimg.cn / web.ifzq.gtimg.cn），缓存 5 分钟，
追求稳定而非毫秒级实时；腾讯不可用时自动回退东方财富公开接口。
同时转发金十数据 MCP 实时快讯（/api/news）。
只做只读转发 + CORS 头 + 缓存，不保存 cookie、不代下单、不接触任何账户。
数据来自公开行情，可能有延迟，仅供游戏娱乐。
"""
import hashlib
import json
import math
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlparse

import jin10_mcp

ROOT = Path(__file__).resolve().parent
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
STATIC_DIR = ROOT  # 前端静态文件根目录（index.html/css/js/assets）
CACHE = {}            # url -> (fetched_at, data)   进程内短缓存
TEXT_CACHE = {}       # (url, encoding) -> (fetched_at, text)
DISK_CACHE = ROOT / "data" / "cache"
SAVE_FILE = ROOT / "data" / "save.json"   # 游戏存档权威副本（run + meta）
DISK_CACHE_TTL = 30 * 60   # 磁盘缓存保留 30 分钟，主要服务冷启动与上游抖动
QUOTE_TTL = 60         # 1 分钟缓存：游戏实时性与稳定性的平衡点；上游失败时才回退磁盘缓存

# ===== 访问白名单（v4.2.2 配置化）=====
# v3.0.2 起默认仅允许本机访问（Host/Origin/静态三重白名单 + 监听 127.0.0.1）。
# 局域网/VPS 部署时在 config.local.json 的 server 段放宽（条目为「追加」而非替换，默认项始终保留）：
#   { "server": { "bind": "0.0.0.0",
#                 "allowedHosts": ["192.168.1.10:8765"],
#                 "allowedOrigins": ["http://192.168.1.10:8765"],
#                 "staticAllowDirs": [], "staticAllowFiles": [] } }
# 安全约束：配置项逐条格式校验，非法条目（通配符、空格、null、file:// 等）直接丢弃；
# bind 只接受主机名/IP 字面量；放宽后请自行确保处于可信网络。
DEFAULT_STATIC_DIRS = ("css", "js", "assets", "docs")
DEFAULT_STATIC_FILES = ("index.html", "manifest.json", "sw.js", "favicon.ico", "robots.txt")
_HOST_ENTRY_RE = re.compile(r"^[a-z0-9._\-\[\]]+(:\d+)?$", re.I)
_ORIGIN_ENTRY_RE = re.compile(r"^https?://[a-z0-9._\-\[\]]+(:\d+)?$", re.I)
_BIND_RE = re.compile(r"^[a-zA-Z0-9._\-]+$")
_ACCESS_CFG = None


def _clean_entries(values, pattern, label):
    """逐条校验白名单配置：非法条目丢弃并记日志，返回（合法列表, 丢弃数）。"""
    dropped = 0
    out = []
    for v in values if isinstance(values, list) else []:
        s = str(v).strip()
        if s and pattern.match(s):
            out.append(s.lower() if label == "allowedHosts" else s)
        else:
            dropped += 1
            log("config.local.json server.%s 非法条目已丢弃: %r" % (label, v))
    return out, dropped


def load_access_config(path=None):
    """读取 config.local.json 的 server 段，返回规范化访问配置（非法项降级为默认）。"""
    cfg = {}
    p = path or (ROOT / "config.local.json")
    try:
        if p.exists():
            raw = json.loads(p.read_text(encoding="utf-8")).get("server")
            if isinstance(raw, dict):
                cfg = raw
    except (OSError, ValueError) as e:
        log("config.local.json server 段解析失败，使用默认本机白名单: %s" % e)

    hosts, d1 = _clean_entries(cfg.get("allowedHosts"), _HOST_ENTRY_RE, "allowedHosts")
    origins, d2 = _clean_entries(cfg.get("allowedOrigins"), _ORIGIN_ENTRY_RE, "allowedOrigins")
    sdirs, _d3 = _clean_entries(cfg.get("staticAllowDirs"), re.compile(r"^[a-zA-Z0-9._\-]+$"), "staticAllowDirs")
    sfiles, _d4 = _clean_entries(cfg.get("staticAllowFiles"), re.compile(r"^[a-zA-Z0-9._\-]+$"), "staticAllowFiles")
    bind = "127.0.0.1"
    raw_bind = str(cfg.get("bind") or "").strip()
    if raw_bind and _BIND_RE.match(raw_bind) and raw_bind not in ("0", "-"):
        bind = raw_bind
    elif raw_bind:
        log("config.local.json server.bind 非法，回退 127.0.0.1: %r" % cfg.get("bind"))
    return {
        "bind": bind,
        "allowedHosts": hosts,
        "allowedOrigins": origins,
        "staticAllowDirs": sdirs,
        "staticAllowFiles": sfiles,
        "relaxed": bool(hosts or origins or sdirs or sfiles or bind != "127.0.0.1"),
        "dropped": d1 + d2,
    }


def get_access_config():
    global _ACCESS_CFG
    if _ACCESS_CFG is None:
        _ACCESS_CFG = load_access_config()
    return _ACCESS_CFG

# ===== 出站请求守卫（防 SSRF）=====
# 本服务所有上游请求必须经 safe_urlopen()：只允许 http(s) 协议、主机在上游白名单内、且不是本机/内网地址；
# 跳转后的目标也要复核（防止上游 302 把请求带到任意主机）。白名单 = 下面各上游常量实际用到的主机。
UPSTREAM_HOSTS = frozenset({
    "vip.stock.finance.sina.com.cn", "finance.sina.com.cn", "money.finance.sina.com.cn",
    "web.ifzq.gtimg.cn", "qt.gtimg.cn", "smartbox.gtimg.cn", "gu.qq.com",
    "push2.eastmoney.com", "push2his.eastmoney.com", "searchapi.eastmoney.com",
})
_PRIVATE_HOST_RE = re.compile(
    r"^(localhost|.*\.local|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?|\[?fe80:|\[?fc|\[?fd)",
    re.I)


def assert_upstream_url(url):
    """出站 URL 校验：协议 http(s) + 主机在白名单 + 非本机/内网。不通过直接抛 ValueError。"""
    target = url if isinstance(url, str) else getattr(url, "full_url", "")
    u = urlparse(target)
    host = (u.hostname or "").lower()
    if u.scheme not in ("http", "https"):
        raise ValueError("上游协议不允许: %s" % u.scheme)
    if not host or host not in UPSTREAM_HOSTS or _PRIVATE_HOST_RE.match(host):
        raise ValueError("上游主机不在白名单: %s" % (host or "<空>"))
    return url


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """跟随跳转前复核新地址，仍必须在白名单内。"""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        assert_upstream_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_UPSTREAM_OPENER = urllib.request.build_opener(_SafeRedirectHandler)


def safe_urlopen(req, timeout=10):
    """所有出站请求的统一入口（server.py 内不要直接调用 urlopen）。"""
    assert_upstream_url(req)
    return _UPSTREAM_OPENER.open(req, timeout=timeout)


def safe_page(n, lo=1, hi=50):
    """分页参数只接受 [lo, hi] 内的整数（bool 与非整浮点一律拒绝）。"""
    if isinstance(n, bool) or (isinstance(n, float) and not n.is_integer()):
        raise ValueError("分页参数非法: %r" % (n,))
    try:
        n = int(n)
    except (TypeError, ValueError):
        raise ValueError("分页参数非法: %r" % (n,))
    if n < lo or n > hi:
        raise ValueError("分页参数越界: %r" % (n,))
    return n

INDEX_SECIDS = {
    "sse": "1.000001", "star": "1.000688",
    # A3 轮换副本：中证1000 / 创业板指 / 沪深300
    "zz1000": "1.000852", "gem": "0.399006", "hs300": "1.000300",
}
INDEX_NAMES = {
    "sse": "上证指数", "star": "科创50",
    "zz1000": "中证1000", "gem": "创业板指", "hs300": "沪深300",
}
MARKET_CACHE = {"ts": 0, "data": None}   # /api/market 短缓存，避免频繁重建快照

QUOTE_FIELDS = "f1,f2,f3,f4,f6,f9,f12,f13,f14,f18,f20,f21,f23"
KLINE_FIELDS1 = "f1,f2,f3,f4,f5,f6"
KLINE_FIELDS2 = "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"

# 东财行业名(f100) → 游戏板块（命中第一条规则；未命中则保留原行业名作为自定义板块）
INDUSTRY_SECTOR_RULES = [
    ("白酒", "消费"), ("食品", "消费"), ("饮料", "消费"), ("乳品", "消费"),
    ("调味", "消费"), ("休闲食品", "消费"), ("预加工食品", "消费"), ("食品加工", "消费"),
    ("家电", "消费"), ("厨卫", "消费"), ("小家电", "消费"), ("黑电", "消费"),
    ("白色家电", "消费"), ("服装", "消费"), ("纺织", "消费"), ("造纸", "消费"),
    ("包装", "消费"), ("化妆", "消费"), ("美容", "消费"), ("宠物", "消费"),
    ("旅游", "消费"), ("酒店", "消费"), ("餐饮", "消费"), ("零售", "消费"),
    ("商业百货", "消费"), ("互联网电商", "消费"), ("消费电子", "消费"),
    ("养殖", "消费"), ("种植", "消费"), ("农业", "消费"),
    ("银行", "银行"),
    ("证券", "券商"), ("保险", "金融"), ("多元金融", "金融"), ("金融控股", "金融"),
    ("医药", "医药"), ("生物制品", "医药"), ("医疗", "医药"), ("诊断", "医药"),
    ("疫苗", "医药"), ("中药", "医药"), ("化学制药", "医药"),
    ("光伏", "新能源"), ("风电", "新能源"), ("电池", "新能源"), ("锂", "新能源"),
    ("储能", "新能源"), ("新能源汽车", "新能源"), ("电动车", "新能源"),
    ("汽车整车", "新能源"), ("能源金属", "新能源"), ("光伏设备", "新能源"),
    ("风电设备", "新能源"), ("电池化学品", "新能源"),
    ("半导体", "芯片"), ("芯片", "芯片"), ("集成电路", "芯片"), ("电子元件", "芯片"),
    ("元件", "芯片"), ("光学光电子", "芯片"), ("面板", "芯片"), ("半导体设备", "芯片"),
    ("计算机", "软件"), ("软件", "软件"), ("IT服务", "软件"), ("安防", "软件"),
    ("游戏", "软件"),
    ("人工智能", "AI算力"), ("AI", "AI算力"), ("算力", "AI算力"), ("机器人", "AI算力"),
    ("通信设备", "AI算力"), ("通信", "AI算力"), ("云计算", "AI算力"),
    ("大数据", "AI算力"), ("互联网", "AI算力"),
    ("石油", "中特估"), ("石化", "中特估"), ("油气", "中特估"), ("电信", "中特估"),
    ("建筑装饰", "中特估"), ("建筑", "中特估"),
    ("煤炭", "红利"), ("电力", "红利"), ("公用事业", "红利"), ("交运", "红利"),
    ("交通运输", "红利"), ("物流", "红利"), ("钢铁", "红利"), ("有色", "红利"),
    # ---- 新浪行业分类（49 个粗分类）→ 游戏板块 ----
    # 东财行业名更细（如「白酒Ⅱ」），上面的规则优先；这里补新浪那套粗名字。
    ("酿酒", "消费"), ("生物制药", "医药"), ("医疗器械", "医药"),
    ("电子信息", "芯片"), ("电子器件", "芯片"),
    ("传媒娱乐", "软件"), ("环保", "新能源"), ("发电设备", "新能源"),
    ("汽车制造", "新能源"), ("机械行业", "中特估"),
    ("建筑建材", "中特估"), ("公路桥梁", "红利"), ("供水供气", "红利"),
    ("商业百货", "消费"), ("酒店旅游", "消费"), ("服装鞋类", "消费"),
    ("纺织行业", "消费"), ("家具", "消费"), ("陶瓷", "消费"),
    ("农林牧渔", "消费"), ("农药化肥", "消费"),
    ("化工行业", "其他"), ("化纤行业", "其他"), ("塑料制品", "其他"),
    ("玻璃行业", "其他"), ("水泥行业", "其他"), ("船舶制造", "其他"),
    ("飞机制造", "其他"), ("摩托车", "其他"), ("仪器仪表", "其他"),
    ("纺织机械", "其他"), ("物资外贸", "其他"), ("开发区", "其他"),
    ("综合行业", "其他"), ("其它行业", "其他"), ("次新股", "其他"),
    ("房地产", "其他"),
]
A_STOCK_RE = re.compile(r"^(60|68|00|30)\d{4}$")


def map_industry(ind):
    ind = str(ind or "")
    for key, sec in INDUSTRY_SECTOR_RULES:
        if key in ind:
            return sec
    return ind or "其他"


def code_to_secid(code):
    """6位A股代码 → 东财 secid（1.=沪 / 0.=深）；非沪深主板/科创/创业板返回 None。"""
    code = str(code or "").strip()
    if code.startswith(("60", "68")):
        return "1." + code
    if code.startswith(("00", "30")):
        return "0." + code
    return None


def board_of(code):
    if str(code).startswith("68"):
        return "star"
    if str(code).startswith("30"):
        return "gem"
    return "main"


INDUSTRY_CACHE_KEY = "all-a"
INDUSTRY_TTL = 7 * 24 * 3600   # 行业分类一周更新一次足够（成分与行业极少变动）
# 东财 clist（快，但本环境常被限流）与新浪行业节点（49 个行业、分页稳）互为备份
INDUSTRY_MARKETS = ["m:1+t:2", "m:0+t:6", "m:0+t:80", "m:1+t:23"]
SINA_INDUSTRY_LIST_URL = "https://vip.stock.finance.sina.com.cn/q/view/newSinaHy.php"
SINA_INDUSTRY_MAX_PAGES = 20   # 单行业最多 20 页 × 100 = 2000 只；原 6 页会截断上千只的大行业（约 2% 覆盖缺口的主因）


def industry_map_cached():
    """只读磁盘缓存的全 A 股行业映射 {code: 行业名}；没有就返回 {}（绝不阻塞请求）。"""
    hit = _disk_read("industry", INDUSTRY_CACHE_KEY, INDUSTRY_TTL)
    if hit and isinstance(hit[1], dict):
        return hit[1]
    return {}


def _build_industry_map_sina():
    """新浪行业节点：先取 49 个行业清单，再逐行业分页拉成分股。
    比东财慢（约 50~100 次请求）但稳定，只在后台预热里跑。"""
    out = {}
    try:
        txt = fetch_text(SINA_INDUSTRY_LIST_URL, ttl=86400, encoding="gbk")
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        log("新浪行业列表拉取失败: %s" % str(e)[:80])
        return out
    # 形如 "new_blhy":"new_blhy,玻璃行业,19,..." → node=new_blhy, name=玻璃行业
    industries = []
    for m in re.finditer(r'"([a-z0-9_]+)"\s*:\s*"([a-z0-9_]+),([^,]+),', txt):
        node, name = m.group(2), m.group(3).strip()
        if node and name:
            industries.append((node, name))
    if not industries:
        log("新浪行业列表解析为空")
        return out
    log("新浪行业清单：%d 个行业，开始拉成分股…" % len(industries))
    for node, name in industries:
        for page in range(1, SINA_INDUSTRY_MAX_PAGES + 1):
            url = SINA_NODE_URL.format(page=page, node=node)
            try:
                raw = fetch_json(url, ttl=86400)
            except (urllib.error.URLError, TimeoutError, OSError, ValueError):
                break
            if not raw:
                break
            for x in raw:
                code = str(x.get("code") or "")
                if re.fullmatch(r"\d{6}", code):
                    out[code] = name
            if len(raw) < 100:
                break
            time.sleep(0.15)
    return out


def _build_industry_map_em():
    """东财 clist 分页：请求少、速度快，但本环境常被限流。"""
    out = {}
    for fs in INDUSTRY_MARKETS:
        for page in range(1, 61):     # 单板块最多 60 页 × 100 = 6000 只
            url = ("https://push2.eastmoney.com/api/qt/clist/get"
                   "?pn=%d&pz=100&po=0&fid=f12&fs=%s&fields=f12,f100" % (page, fs))
            try:
                raw = fetch_json(url, ttl=600)
            except (urllib.error.URLError, TimeoutError, OSError, ValueError):
                break                  # 该板块放弃，继续下一个
            data = raw.get("data") or {}
            diff = data.get("diff") or []
            if isinstance(diff, dict):
                diff = list(diff.values())
            if not diff:
                break
            for item in diff:
                code = str(item.get("f12") or "")
                ind = str(item.get("f100") or "")
                if code and ind and ind != "-":
                    out[code] = ind
            if len(diff) < 100:
                break
            time.sleep(0.15)
    return out


def build_industry_map():
    """建立全 A 股「个股 → 行业」映射并落盘。
    先用东财（快），**覆盖不足就退新浪**（慢但稳）；两者都失败就返回空，调用方降级。

    注意：东财接口失败时 fetch_json 会回退到陈旧磁盘缓存，可能拿到一份不完整的老数据，
    所以不能只看「有没有拿到」，必须看「覆盖够不够全」（A 股约 5300 只）。
    """
    A_SHARE_MIN_COVERAGE = 3000
    out = _build_industry_map_em()
    if len(out) < A_SHARE_MIN_COVERAGE:
        log("东财行业映射覆盖不足（%d 只 < %d），改用新浪行业节点兜底…"
            % (len(out), A_SHARE_MIN_COVERAGE))
        sina = _build_industry_map_sina()
        # 取并集而不是互相替换：东财分类更细（白酒Ⅱ），新浪覆盖更广
        merged = dict(sina)
        merged.update(out)
        if len(merged) > len(out):
            out = merged
            log("合并东财+新浪后行业映射：%d 只" % len(out))
    if len(out) > 200:
        _disk_write("industry", INDUSTRY_CACHE_KEY, out)
        # v2.10 覆盖率统计：对不上账的行业缺口要能被看见，而不是默默缺失
        log("行业映射已更新：%d 只（A 股全市场约 5300 只，覆盖率约 %.0f%%）"
            % (len(out), min(100.0, len(out) / 5300.0 * 100)))
    else:
        log("行业映射拉取不完整（%d 只），本次不落盘" % len(out))
    return out


def warm_industry_map_in_background():
    """启动后在后台线程预热行业映射，避免首个 /api/universe 请求被上游拖慢。"""
    if industry_map_cached():
        return

    def run():
        try:
            build_industry_map()
        except Exception as e:     # noqa: BLE001 预热失败不影响任何主流程
            log("行业映射预热失败: %s" % str(e)[:100])

    t = threading.Thread(target=run, name="industry-warmer", daemon=True)
    t.start()


def em_industry_map(secids):
    """返回 {纯代码: 原始行业名}：**只查磁盘缓存**，不在请求路径上访问上游。
    缓存由启动时的后台预热线程填充；未命中就返回空，调用方按「板块未知」处理。"""
    if not secids:
        return {}
    cached = industry_map_cached()
    if not cached:
        return {}
    out = {}
    for secid in secids:
        code = str(secid).split(".", 1)[-1]
        if code in cached:
            out[code] = cached[code]
    return out


def attach_sectors(items):
    """给 [{code,...}] 补 sector 字段（东财行业 → 游戏板块）；拿不到就留空，绝不编造。"""
    if not items:
        return items
    secids = []
    for it in items:
        code = str(it.get("code") or "")
        if code:
            secids.append(("1." if code.startswith("6") else "0.") + code)
    industries = em_industry_map(secids)
    filled = 0
    for it in items:
        if it.get("sector"):
            continue
        ind = industries.get(str(it.get("code") or ""), "")
        if ind:
            it["industry"] = ind
            it["sector"] = map_industry(ind)
            filled += 1
    if filled:
        log("已补板块信息：%d / %d 只" % (filled, len(items)))
    return items


TX_SUGGEST_URL = "https://smartbox.gtimg.cn/s3/?v=2&q=%s&t=all"


def _tx_suggest(kw):
    """腾讯智能提示（主源）。返回 [{code,name,market}]。
    响应形如 v_hint="sh~600519~\\u8d35\\u5dde\\u8305\\u53f0~gzmt~GP-A^..."
    字段：市场~代码~名称(unicode 转义)~拼音~类型，GP-A 为 A 股。"""
    txt = fetch_text(TX_SUGGEST_URL % quote(kw), ttl=600, encoding="utf-8")
    m = re.search(r'v_hint="(.*)"', txt)
    body = m.group(1) if m else ""
    out = []
    for chunk in body.split("^"):
        if not chunk:
            continue
        parts = chunk.split("~")
        if len(parts) < 5:
            continue
        mk, code, raw_name, _pinyin, typ = parts[0], parts[1], parts[2], parts[3], parts[4]
        if typ != "GP-A" or not A_STOCK_RE.fullmatch(code):
            continue
        try:
            name = raw_name.encode("utf-8").decode("unicode_escape")
        except (UnicodeDecodeError, UnicodeEncodeError):
            name = raw_name
        if re.search(r"ST|退|PT", name, re.I):
            continue
        out.append({
            "code": code, "name": name,
            "market": "SH" if mk == "sh" else "SZ"
        })
    return out


def _em_suggest(kw):
    """东财联想（备用源）。"""
    url = ("https://searchapi.eastmoney.com/api/suggest/get"
           "?input=%s&type=14&token=74kEBF4zdiDMiy&count=30" % quote(kw))
    raw = fetch_json(url, ttl=600)
    table = ((raw.get("QuotationCodeTable") or {}).get("Data")) or []
    out = []
    for x in table:
        code = str(x.get("Code") or "")
        name = str(x.get("Name") or "")
        if x.get("Classify") != "AStock" or not A_STOCK_RE.fullmatch(code):
            continue
        if re.search(r"ST|退|PT", name, re.I):
            continue
        out.append({"code": code, "name": name,
                    "market": "SH" if code.startswith("6") else "SZ"})
    return out


def stock_search(keyword):
    """全市场 A 股联想：**腾讯智能提示为主源**，东财仅作兜底。
    仅保留沪深主板/科创/创业板个股，剔除 ST/退市/PT。"""
    kw = (keyword or "").strip()
    if not kw:
        return {"items": []}

    source = "tencent-smartbox"
    rows = []
    try:
        rows = _tx_suggest(kw)
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        log("腾讯搜索失败，回退东财: %s" % str(e)[:80])
    if not rows:
        try:
            rows = _em_suggest(kw)
            source = "eastmoney-suggest"
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
            return {"items": [], "error": "搜索服务暂不可用：" + str(e)[:80]}

    items = []
    seen = set()
    for r in rows:
        if r["code"] in seen:
            continue
        seen.add(r["code"])
        items.append({
            "code": r["code"], "name": r["name"], "market": r["market"],
            "board": board_of(r["code"]), "sector": "", "industry": "", "tag": ""
        })
        if len(items) >= 12:
            break

    secids = [("1." if it["market"] == "SH" else "0.") + it["code"] for it in items]
    industries = em_industry_map(secids)
    for it in items:
        it["industry"] = industries.get(it["code"], "")
        it["sector"] = map_industry(it["industry"]) if it["industry"] else "其他"
        it["tag"] = it["sector"]
    return {"items": items, "source": source}


def log(msg):
    print("[%s] %s" % (datetime.now().strftime("%H:%M:%S"), msg), flush=True)


# ===== 进程内解析缓存（v3.0.2 性能修复）=====
# data.js 全文读取 + 双正则解析是每请求最重的固定开销（几百 KB × 侦察兵/回测批量扫描放大）。
# 池子在进程生命周期内几乎不变：解析结果按 data.js mtime 失效，缓存后每请求零 IO。
_DATA_JS_CACHE = {"mtime": None, "codes": None, "sectors": None}


def _file_mtime(p):
    try:
        return p.stat().st_mtime
    except OSError:
        return None


def _data_js_parsed():
    """data.js 正则解析缓存。返回 ({code: secid}, {sector: [code,...]})。"""
    path = ROOT / "js" / "data.js"
    mtime = _file_mtime(path)
    c = _DATA_JS_CACHE
    if c["codes"] is not None and c["mtime"] == mtime:
        return c["codes"], c["sectors"]
    text = path.read_text(encoding="utf-8")
    pairs = re.findall(r"code:\s*'(\d{6})',\s*market:\s*'(SH|SZ)'", text)
    codes = {code: ("1." if mkt == "SH" else "0.") + code for code, mkt in pairs}
    sectors = {}
    for code, sec in re.findall(r"code:\s*'(\d{6})'[\s\S]*?sector:\s*'([^']+)'", text):
        sectors.setdefault(sec, []).append(code)
    c["codes"], c["sectors"], c["mtime"] = codes, sectors, mtime
    return codes, sectors


_STOCK_CODES_CACHE = {"merged": None, "at": 0.0}


def load_stock_codes():
    """从 js/data.js 读取真实股票池，保持前后端单一数据源。
    v1.2 修复：合并存档中的自选股（run.extraStocks），否则 /api/history、
    /api/indicators 对自选股返回 400，鉴宝/K线/雷达全部显示"数据不足"。
    v2.1 扩容：合并沪深300成分股（新浪名单，磁盘缓存每日更新）。
    v3.0.2 性能：data.js 解析走进程内缓存；hs300/extra 段 60 秒节流——
    save.json 被前端每 20s 重写，不能跟 mtime 走；60s 内自选股变更延迟进快照可接受
    （/api/history 与 /api/indicators 对任意 A 股有 code_to_secid 兜底，不受此延迟影响）。"""
    base_codes, _ = _data_js_parsed()
    c = _STOCK_CODES_CACHE
    now = time.time()
    if c["merged"] is None or now - c["at"] > 60:
        codes = dict(base_codes)
        codes.update(load_hs300_codes())
        codes.update(load_extra_stocks())
        c["merged"], c["at"] = codes, now
    return c["merged"]


HS300_LIST_URL = ("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php"
                  "/Market_Center.getHQNodeData?page={page}&num=100&sort=symbol&asc=1&node=hs300")
HS300_FILE = ROOT / "data" / "hs300.json"   # 成分股名单磁盘缓存
HS300_TTL = 24 * 3600                        # 名单每日更新一次（成分股半年调整一次，足够）

# ===== 侦察兵扫描范围：多指数成分股注册表（v2.1）=====
# 数据源：新浪财经（节点 JSON / 成分页 HTML）。磁盘缓存每日刷新，上游失败用旧名单兜底。
SINA_NODE_URL = ("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php"
                 "/Market_Center.getHQNodeData?page={page}&num=100&sort=symbol&asc=1&node={node}")
SINA_KC100_PAGE = ("http://vip.stock.finance.sina.com.cn/corp/go.php/"
                   "vII_NewestComponent/indexid/000698.phtml")
CONSTITUENT_TTL = 24 * 3600
INDEX_CONSTITUENTS = {
    "hs300": {"name": "沪深300", "kind": "node", "node": "hs300", "pages": 3, "expect": 250},
    "zz500": {"name": "中证500", "kind": "node", "node": "zhishu_000905", "pages": 5, "expect": 450},
    "kc100": {"name": "科创100", "kind": "html", "expect": 90},
    "kc50": {"name": "科创50", "kind": "node", "node": "zhishu_000688", "pages": 1, "expect": 40},
    "sh50": {"name": "上证50", "kind": "node", "node": "zhishu_000016", "pages": 1, "expect": 40},
}


def fetch_sina_node_items(node, pages):
    """新浪节点成分股（JSON，分页 100）。返回 [{code, name}]。"""
    # node 来自 INDEX_CONSTITUENTS 常量表；此处仍做格式校验，确保它只能拼进白名单上游的查询串
    if not re.fullmatch(r"[A-Za-z0-9_#.\-]{1,32}", str(node)):
        raise ValueError("节点参数非法: %r" % (node,))
    pages = safe_page(pages, 1, 10)
    out = []
    for page in range(1, pages + 1):
        req = urllib.request.Request(
            SINA_NODE_URL.format(page=page, node=node),
            headers={"User-Agent": UA, "Referer": "https://finance.sina.com.cn"})
        txt = safe_urlopen(req, timeout=10).read().decode("gbk", "replace")
        items = json.loads(txt)
        if not items:
            break
        for x in items:
            code = str(x.get("code") or "")
            name = str(x.get("name") or "")
            if re.fullmatch(r"\d{6}", code):
                out.append({"code": code, "name": name})
    return out


def fetch_kc100_items():
    """科创100（000698）成分股：新浪成分页 HTML 解析。返回 [{code, name}]。"""
    req = urllib.request.Request(SINA_KC100_PAGE,
                                 headers={"User-Agent": UA, "Referer": "https://finance.sina.com.cn"})
    txt = safe_urlopen(req, timeout=10).read().decode("gbk", "replace")
    out = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", txt, re.S):
        m = re.search(r'<td><div align="center">(\d{6})</div></td>\s*<td><div align="center">(.*?)</div></td>', row, re.S)
        if not m:
            continue
        code = m.group(1)
        name = re.sub(r"<[^>]+>", "", m.group(2)).strip()
        if re.fullmatch(r"\d{6}", code):
            out.append({"code": code, "name": name or code})
    return out


def load_constituents(index_key):
    """指数成分股名单（磁盘缓存每日刷新，30 天旧名单兜底）。返回 [{code, name}] 或 []。"""
    spec = INDEX_CONSTITUENTS.get(index_key)
    if not spec:
        return []
    cached = _disk_read("const", index_key, CONSTITUENT_TTL)
    if cached:
        return cached[1] or []
    try:
        if spec["kind"] == "node":
            items = fetch_sina_node_items(spec["node"], spec.get("pages", 1))
        else:
            items = fetch_kc100_items()
        # 去重
        seen = set()
        uniq = []
        for it in items:
            if it["code"] in seen:
                continue
            seen.add(it["code"])
            uniq.append(it)
        if len(uniq) < spec.get("expect", 20):
            raise ValueError("%s 名单不完整（%d 只）" % (spec["name"], len(uniq)))
        _disk_write("const", index_key, uniq)
        log("%s 成分股名单已更新：%d 只" % (spec["name"], len(uniq)))
        return uniq
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        stale = _disk_read("const", index_key, DISK_CACHE_TTL * 24 * 30)
        if stale:
            log("%s 名单拉取失败，用旧缓存兜底: %s" % (spec["name"], str(e)[:60]))
            return stale[1] or []
        log("%s 名单不可用: %s" % (spec["name"], str(e)[:60]))
        return []



def fetch_hs300_list():
    """从新浪拉沪深300成分股名单（代码+名称），返回 [{code, name}]。
    3 页 × 100 只；任一页失败即抛异常，由调用方决定回退。"""
    out = []
    for page in range(1, 4):
        req = urllib.request.Request(
            HS300_LIST_URL.format(page=page),
            headers={"User-Agent": UA, "Referer": "https://finance.sina.com.cn"})
        txt = safe_urlopen(req, timeout=10).read().decode("gbk", "replace")
        items = json.loads(txt)
        if not items:
            raise ValueError("新浪沪深300第%d页返回空" % page)
        for x in items:
            code = str(x.get("code") or "")
            name = str(x.get("name") or "")
            if re.fullmatch(r"\d{6}", code):
                out.append({"code": code, "name": name})
    if len(out) < 250:
        raise ValueError("沪深300名单不完整（%d 只）" % len(out))
    return out


def load_hs300_codes():
    """沪深300成分股 → {code: secid}。磁盘缓存每日刷新；上游失败时用旧名单兜底。"""
    def to_codes(items):
        return {c["code"]: ("1." if c["code"].startswith("6") else "0.") + c["code"]
                for c in items if isinstance(c, dict) and c.get("code")}
    # 1) 磁盘缓存有效则直接用（_disk_read 返回 (ts, data) 元组）
    cached = _disk_read("hs300", "list", HS300_TTL)
    if cached:
        return to_codes(cached[1])
    # 2) 拉新名单并落盘
    try:
        items = fetch_hs300_list()
        _disk_write("hs300", "list", items)
        log("沪深300名单已更新：%d 只" % len(items))
        return to_codes(items)
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        # 3) 上游失败：用过期磁盘缓存兜底（名单半年才调一次，旧的也能用）
        stale = _disk_read("hs300", "list", DISK_CACHE_TTL * 24 * 30)  # 30天宽容
        if stale:
            log("沪深300名单拉取失败，用旧缓存兜底: %s" % str(e)[:60])
            return to_codes(stale[1])
        log("沪深300名单不可用，仅用基础池: %s" % str(e)[:60])
        return {}


def load_extra_stocks():
    """读取存档中的自选股 {code: {market, name, ...}} → {code: secid}。"""
    try:
        if SAVE_FILE.exists():
            data = json.loads(SAVE_FILE.read_text(encoding="utf-8"))
            run = data.get("run") or {}
            extra = run.get("extraStocks") or {}
            out = {}
            for code, meta in extra.items():
                mkt = (meta or {}).get("market") or ("SH" if code.startswith("6") else "SZ")
                out[code] = ("1." if mkt == "SH" else "0.") + code
            return out
    except (OSError, ValueError) as e:
        log("读取自选股注册表失败: %s" % e)
    return {}


def _disk_path(kind, key):
    h = hashlib.sha1((kind + "|" + key).encode("utf-8")).hexdigest()
    return DISK_CACHE / (h + ".json")


def _disk_read(kind, key, ttl):
    """读磁盘缓存；超过 ttl 视为失效。返回 (存入时间戳, data) 或 None。"""
    try:
        p = _disk_path(kind, key)
        if not p.exists():
            return None
        if time.time() - p.stat().st_mtime > ttl:
            return None
        raw = json.loads(p.read_text(encoding="utf-8"))
        ts = float(raw.get("ts") or 0)
        if time.time() - ts > ttl:
            return None
        return ts, raw.get("data")
    except (OSError, ValueError, TypeError):
        return None


def _disk_write(kind, key, data):
    try:
        p = _disk_path(kind, key)
        p.write_text(json.dumps({"ts": time.time(), "data": data}, ensure_ascii=False),
                     encoding="utf-8")
    except OSError as e:
        log("磁盘缓存写入失败: %s" % e)


# v3.0.2 稳定性：K 线 URL 按 code×limit×fqt 组合累积，批量扫描一天可达数千条目
# （每条几十 KB），无淘汰会长期占用数百 MB。超限时按插入序清掉最早一半
# （dict 保留插入序，近似 FIFO；与前端 market.js trimCache 同一策略）。
CACHE_MAX_ENTRIES = 400


def _trim_cache(d):
    if len(d) <= CACHE_MAX_ENTRIES:
        return
    drop = len(d) // 2
    for k in list(d.keys())[:drop]:
        d.pop(k, None)


def fetch_json(url, ttl=QUOTE_TTL):
    now = time.time()
    if url in CACHE and now - CACHE[url][0] < ttl:
        return CACHE[url][1]
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
        with safe_urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        # 磁盘缓存仅作上游失败时的兜底（可能陈旧），不作为常规数据源
        disk = _disk_read("json", url, DISK_CACHE_TTL)
        if disk:
            log("上游JSON失败，回退磁盘缓存(可能陈旧): %s" % str(e)[:80])
            CACHE[url] = disk
            return disk[1]
        raise
    CACHE[url] = (now, data)
    _trim_cache(CACHE)
    _disk_write("json", url, data)
    return data


def fetch_text(url, ttl=QUOTE_TTL, encoding="utf-8"):
    """腾讯行情返回纯文本（快照 GBK / K线 UTF-8）；内存短缓存，磁盘仅作上游失败兜底。"""
    now = time.time()
    key = (url, encoding)
    if key in TEXT_CACHE and now - TEXT_CACHE[key][0] < ttl:
        return TEXT_CACHE[key][1]
    disk_key = url + "|enc=" + encoding
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": "https://gu.qq.com/"})
        with safe_urlopen(req, timeout=10) as resp:
            text = resp.read().decode(encoding, "replace")
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        disk = _disk_read("text", disk_key, DISK_CACHE_TTL)
        if disk:
            log("上游文本失败，回退磁盘缓存(可能陈旧): %s" % str(e)[:80])
            TEXT_CACHE[key] = disk
            return disk[1]
        raise
    TEXT_CACHE[key] = (now, text)
    _trim_cache(TEXT_CACHE)
    _disk_write("text", disk_key, text)
    return text


def num(v, default=0.0):
    try:
        if v in (None, "-", ""):
            return default
        return float(v)
    except (TypeError, ValueError):
        return default


def secid_to_tx(secid):
    """东方财富式 1.000001 / 0.000858 → 腾讯式 sh000001 / sz000858。"""
    market, code = str(secid).split(".", 1)
    return ("sh" if market == "1" else "sz") + code


KLINE_PACE_LOCK = threading.Lock()
KLINE_LAST_CALL = [0.0]
TENCENT_KLINE_MIN_GAP = 0.2  # 秒：腾讯 K 线请求最小间隔（约 5 req/s），避免触发 WAF 限流


def _pace_tencent_kline():
    """全局限速：串行化腾讯 K 线请求的发起时刻，防止短时间批量拉取被 WAF 封禁。"""
    with KLINE_PACE_LOCK:
        wait = KLINE_LAST_CALL[0] + TENCENT_KLINE_MIN_GAP - time.time()
        if wait > 0:
            time.sleep(wait)
        KLINE_LAST_CALL[0] = time.time()


def parse_tx_kline_rows(rows):
    out = []
    prev_close = None
    for p in rows:
        if len(p) < 6:
            continue
        close = num(p[2])
        chg = round(close - prev_close, 2) if prev_close else 0.0
        chg_pct = round((close / prev_close - 1) * 100, 2) if prev_close else 0.0
        out.append({
            "date": p[0], "open": num(p[1]), "close": close,
            "high": num(p[3]), "low": num(p[4]), "volume": num(p[5]),
            "amount": 0.0, "amplitude": 0.0, "chgPct": chg_pct,
            "chg": chg, "turnover": 0.0
        })
        prev_close = close
    return out


def get_kline_tx(secid, limit=2, fqt=1):
    sym = secid_to_tx(secid)
    mode = "qfq" if fqt else ""
    _pace_tencent_kline()
    url = ("https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
           "?param=%s,day,,,%d,%s" % (sym, limit, mode))
    try:
        raw = fetch_text(url, QUOTE_TTL, "utf-8")
        node = ((json.loads(raw).get("data") or {}).get(sym)) or {}
        rows = node.get("qfqday") or node.get("day") or []
        out = parse_tx_kline_rows(rows)
        if out:
            return out
        log("腾讯前复权K线返回空，尝试不复权接口: %s" % sym)
    except (ValueError, urllib.error.URLError, OSError, KeyError) as e:
        log("腾讯前复权K线异常，尝试不复权接口: %s" % str(e)[:80])
    # 备用：腾讯不复权日K（WAF 只拦 fqkline 时仍可用）
    _pace_tencent_kline()
    url2 = ("https://web.ifzq.gtimg.cn/appstock/app/kline/kline"
            "?param=%s,day,,,%d" % (sym, limit))
    raw2 = fetch_text(url2, QUOTE_TTL, "utf-8")
    node2 = ((json.loads(raw2).get("data") or {}).get(sym)) or {}
    rows2 = node2.get("day") or []
    out2 = parse_tx_kline_rows(rows2)
    if not out2:
        raise ValueError("腾讯K线返回空数据: " + sym)
    return out2


def get_kline_sina(secid, limit=2):
    """新浪日K（备用源）：腾讯前复权/不复权与东财均异常时使用。"""
    sym = secid_to_tx(secid)
    url = ("https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/"
           "CN_MarketData.getKLineData?symbol=%s&scale=240&ma=no&datalen=%d" % (sym, limit))
    raw = fetch_text(url, QUOTE_TTL, "utf-8")
    arr = json.loads(raw)
    out = []
    prev_close = None
    for x in (arr or []):
        close = num(x.get("close"))
        if not close:
            continue
        chg = round(close - prev_close, 2) if prev_close else 0.0
        chg_pct = round((close / prev_close - 1) * 100, 2) if prev_close else 0.0
        out.append({
            "date": x.get("day", ""), "open": num(x.get("open")), "close": close,
            "high": num(x.get("high")), "low": num(x.get("low")),
            # v4.2.2：新浪日K volume 单位是「股」，腾讯/东财是「手」——统一归一到「手」，
            # 否则 K 线量柱与回测成交量约束会因兜底源切换产生 100 倍口径漂移。
            "volume": num(x.get("volume")) / 100.0, "amount": 0.0, "amplitude": 0.0,
            "chgPct": chg_pct, "chg": chg, "turnover": 0.0
        })
        prev_close = close
    return out


def get_quotes_tx(secids):
    """腾讯批量快照（GBK，~ 分隔）；每批 50 只，5 分钟缓存。"""
    syms = [secid_to_tx(s) for s in secids]
    out = {}
    for i in range(0, len(syms), 50):
        chunk = syms[i:i + 50]
        raw = fetch_text("https://qt.gtimg.cn/q=" + ",".join(chunk), QUOTE_TTL, "gbk")
        for line in raw.split(";"):
            if '="' not in line:
                continue
            key, val = line.strip().split('="', 1)
            p = val.strip().strip('"').split("~")
            if len(p) < 35 or not p[2]:
                continue
            code = p[2]
            # 用带市场前缀的符号作键，避免 sh000001（上证指数）与 sz000001（平安银行）冲突
            sym = key.replace("v_", "")
            price = num(p[3])
            prev_close = num(p[4])
            chg_pct = num(p[32])
            if price and not prev_close and (1 + chg_pct / 100.0):
                prev_close = price / (1 + chg_pct / 100.0)
            out[sym] = {
                "code": code,
                "name": p[1].replace(" ", ""),
                "price": price,
                "chgPct": chg_pct,
                "prevClose": prev_close,
                "change": num(p[31]),
                "amount": num(p[37]) * 10000,   # 万元 → 元
                "quoteTime": p[30],
                # 基本面快照（腾讯快照本身就带，零额外请求）：
                # p[39] 市盈率(TTM)、p[46] 市净率、p[44] 总市值(亿元)、p[38] 换手率(%)
                "pe": num(p[39]) if len(p) > 39 else 0,
                "pb": num(p[46]) if len(p) > 46 else 0,
                "mcap": (num(p[44]) * 1e8) if len(p) > 44 else 0,
                "turnoverRate": num(p[38]) if len(p) > 38 else 0
            }
    return out


def get_kline_em(secid, limit=2, fqt=1):
    """东方财富 K 线（腾讯异常时的备用源）。"""
    url = ("https://push2his.eastmoney.com/api/qt/stock/kline/get"
           "?secid=%s&fields1=%s&fields2=%s&klt=101&fqt=%d&end=20500101&lmt=%d"
           % (secid, KLINE_FIELDS1, KLINE_FIELDS2, fqt, limit))
    raw = fetch_json(url, ttl=QUOTE_TTL)
    kl = (raw.get("data") or {}).get("klines") or []
    out = []
    for line in kl:
        p = line.split(",")
        if len(p) >= 11:
            out.append({
                "date": p[0], "open": num(p[1]), "close": num(p[2]),
                "high": num(p[3]), "low": num(p[4]), "volume": num(p[5]),
                "amount": num(p[6]), "amplitude": num(p[7]),
                "chgPct": num(p[8]), "chg": num(p[9]), "turnover": num(p[10])
            })
    return out


def get_quotes_em(secids):
    """东方财富批量快照（备用源）。"""
    url = ("https://push2.eastmoney.com/api/qt/ulist.np/get"
           "?fltt=2&secids=%s&fields=%s" % (",".join(secids), QUOTE_FIELDS))
    raw = fetch_json(url, ttl=QUOTE_TTL)
    diff = ((raw.get("data") or {}).get("diff")) or []
    if isinstance(diff, dict):
        diff = list(diff.values())
    out = {}
    for item in diff:
        code = str(item.get("f12", ""))
        if not code:
            continue
        price = num(item.get("f2"))
        chgPct = num(item.get("f3"))
        prevClose = num(item.get("f18"))
        if price and not prevClose:
            prevClose = price / (1 + chgPct / 100.0) if (1 + chgPct / 100.0) else price
        sym = ("sh" if str(item.get("f13")) == "1" else "sz") + code
        out[sym] = {
            "code": code, "name": item.get("f14", ""), "price": price,
            "chgPct": chgPct, "prevClose": prevClose,
            "change": num(item.get("f4")),
            # f6 = 成交额（原来误用 f20 总市值当成交额，会让流动性门槛判断失真）
            "amount": num(item.get("f6")),
            # 基本面快照：f9 市盈率(动态)、f23 市净率、f20 总市值
            "pe": num(item.get("f9")),
            "pb": num(item.get("f23")),
            "mcap": num(item.get("f20")),
            "turnoverRate": 0
        }
    return out


# ===== v2.0 B1 板块魔王团本：板块指数聚合（成分股等权平均）=====
# 方案：不用外部板块接口（东财不稳定），用已有个股日K按 sector 聚合计算板块指数
SECTOR_BOSS_MAP = {
    # 板块名 → 魔王配置（id, 名称, 机制）
    '白酒': {'id': 'baijiu', 'name': '醉卧沙场', 'mechanic': 'bounce'},
    '芯片': {'id': 'chip', 'name': '纳米暴君', 'mechanic': 'domain'},
    '新能源': {'id': 'newenergy', 'name': '锂海狂潮', 'mechanic': 'lithium'},
    '银行': {'id': 'bank', 'name': '金库巨兽', 'mechanic': 'vault'},
    '券商': {'id': 'broker', 'name': '佣兵统帅', 'mechanic': 'commando'},
    '医药': {'id': 'pharma', 'name': '神农毒娘', 'mechanic': 'poison'},
    '消费': {'id': 'consumer', 'name': '烟火霸主', 'mechanic': 'fire'},
    '红利': {'id': 'dividend', 'name': '长青树王', 'mechanic': 'evergreen'},
    'AI算力': {'id': 'ai', 'name': '算力魔神', 'mechanic': 'compute'},
    '软件': {'id': 'software', 'name': '代码帝王', 'mechanic': 'code'},
    '中特估': {'id': 'zhongte', 'name': '国资守护神', 'mechanic': 'state'},
    '金融': {'id': 'finance', 'name': '资本巨鳄', 'mechanic': 'capital'},
}

# 板块成分股映射（从 data.js STOCKS 的 sector 字段聚合）
def sector_stocks():
    """返回 {sector: [code,...]}，从 js/data.js 读取（进程内缓存解析结果）。"""
    _, sectors = _data_js_parsed()
    return sectors


def sector_index(sector, limit=30):
    """板块指数 = 成分股当日涨跌幅等权平均 + 收盘价指数（基期=100）。
    返回 {sector, chgPct, price, members, date}。"""
    stocks = sector_stocks().get(sector, [])
    if not stocks:
        return {"sector": sector, "error": "未知板块", "members": []}
    codes = load_stock_codes()
    chgs = []
    prices = []
    for code in stocks[:20]:  # 最多取 20 只代表性成分股
        secid = codes.get(code)
        if not secid:
            continue
        try:
            kl = get_kline(secid, limit=2)
            if len(kl) >= 1:
                last = kl[-1]
                chgs.append(last.get("chgPct", 0))
                prices.append(last.get("close", 0))
        except Exception:
            continue
    if not chgs:
        return {"sector": sector, "error": "成分股行情不可用", "members": len(stocks)}
    avg_chg = sum(chgs) / len(chgs)
    avg_price = sum(prices) / len(prices) if prices else 0
    return {
        "sector": sector,
        "chgPct": round(avg_chg, 2),
        "price": round(avg_price, 2),
        "members": len(chgs),
        "totalMembers": len(stocks),
        "date": kl[-1]["date"] if 'kl' in dir() and kl else ""
    }


def all_sector_indices():
    """全部板块指数快照（供前端魔王团本使用）。"""
    out = {}
    for sec in sector_stocks().keys():
        out[sec] = sector_index(sec)
    return out


def indicators_for(secid, code, limit=120, fqt=1):
    """六指标战术面板（RSI/MACD/ADX/BOLL/ATR/量比），返回最近值 + 简版序列。
    公式均为经典公开定义；失败时上层返回 500，前端降级为演示数据。"""
    import numpy as np  # noqa: 延迟导入，避免无 numpy 环境下整个代理起不来

    klines = get_kline(secid, limit=limit, fqt=fqt)
    if len(klines) < 30:
        return {"code": code, "error": "历史数据不足（%d 根）" % len(klines), "klines": klines}
    close = np.array([k["close"] for k in klines], dtype=float)
    high = np.array([k["high"] for k in klines], dtype=float)
    low = np.array([k["low"] for k in klines], dtype=float)
    vol = np.array([k["volume"] for k in klines], dtype=float)
    n = len(close)

    def ema(x, p):
        out = np.full(len(x), np.nan)
        if len(x) < p:
            return out
        k = 2.0 / (p + 1)
        out[p - 1] = np.mean(x[:p])
        for i in range(p, len(x)):
            out[i] = x[i] * k + out[i - 1] * (1 - k)
        return out

    def wilder(x, p):
        out = np.full(len(x), np.nan)
        if len(x) <= p:
            return out
        out[p] = np.mean(x[1:p + 1])
        for i in range(p + 1, len(x)):
            out[i] = (out[i - 1] * (p - 1) + x[i]) / p
        return out

    # RSI(14)
    delta = np.diff(close, prepend=close[0])
    gain = np.where(delta > 0, delta, 0.0)
    loss = np.where(delta < 0, -delta, 0.0)
    ag = wilder(gain, 14); al = wilder(loss, 14)
    rsi_arr = np.where(al == 0, 100.0, 100 - 100 / (1 + ag / np.where(al == 0, 1, al)))

    # MACD(12,26,9)
    dif = ema(close, 12) - ema(close, 26)
    dea = ema(np.nan_to_num(dif, nan=0.0), 9)
    # 对 dea 用同样 EMA 但跳过前导 nan：简化为对 dif 有效段做 EMA
    valid = ~np.isnan(dif)
    if valid.sum() >= 9:
        idx0 = int(np.argmax(valid))
        seg = dif[idx0:]
        dea_seg = ema(seg, 9)
        dea = np.full(n, np.nan); dea[idx0:] = dea_seg
    hist = (dif - dea) * 2

    # BOLL(20,2)
    mid = np.full(n, np.nan); upper = np.full(n, np.nan); lower = np.full(n, np.nan)
    for i in range(19, n):
        seg = close[i - 19:i + 1]
        m = seg.mean(); sd = seg.std()
        mid[i] = m; upper[i] = m + 2 * sd; lower[i] = m - 2 * sd

    # ATR(14)
    tr = np.maximum(high - low,
                    np.maximum(np.abs(high - np.roll(close, 1)),
                               np.abs(low - np.roll(close, 1))))
    tr[0] = high[0] - low[0]
    atr_arr = wilder(tr, 14)

    # ADX(14)
    up_move = np.diff(high, prepend=high[0])
    dn_move = -np.diff(low, prepend=low[0])
    plus_dm = np.where((up_move > dn_move) & (up_move > 0), up_move, 0.0)
    minus_dm = np.where((dn_move > up_move) & (dn_move > 0), dn_move, 0.0)
    str_ = wilder(tr, 14); sp = wilder(plus_dm, 14); sm = wilder(minus_dm, 14)
    pdi = np.where(str_ == 0, 0, sp / np.where(str_ == 0, 1, str_) * 100)
    mdi = np.where(str_ == 0, 0, sm / np.where(str_ == 0, 1, str_) * 100)
    dx = np.where((pdi + mdi) == 0, 0, np.abs(pdi - mdi) / (pdi + mdi) * 100)
    dx = np.nan_to_num(dx, nan=0.0)  # 前导无效段按 0 处理，避免 wilder 传播 NaN
    adx_arr = wilder(dx, 14)

    # 量比（当日量 / 前5日均量）
    vol_ma5 = np.full(n, np.nan)
    for i in range(5, n):
        vol_ma5[i] = vol[i - 5:i].mean()
    vol_ratio = float(vol[-1] / vol_ma5[-1]) if vol_ma5[-1] else None

    def last_valid(arr):
        for v in arr[::-1]:
            if not np.isnan(v):
                return round(float(v), 4)
        return None

    def series_tail(arr, count=30):
        out = []
        for v in arr[-count:]:
            out.append(None if np.isnan(v) else round(float(v), 4))
        return out

    # MACD 最近金叉/死叉（距今几根）
    gold_d = dead_d = None
    for i in range(1, n):
        if np.isnan(dif[i]) or np.isnan(dea[i]) or np.isnan(dif[i - 1]) or np.isnan(dea[i - 1]):
            continue
        prev = dif[i - 1] - dea[i - 1]; cur = dif[i] - dea[i]
        if prev <= 0 and cur > 0: gold_d = n - 1 - i
        if prev >= 0 and cur < 0: dead_d = n - 1 - i

    last_close = float(close[-1])
    boll_pos = None
    if not np.isnan(lower[-1]) and upper[-1] > lower[-1]:
        boll_pos = round(float((last_close - lower[-1]) / (upper[-1] - lower[-1])), 4)

    return {
        "code": code, "secid": secid, "count": n,
        "latest": {
            "close": last_close,
            "rsi": last_valid(rsi_arr),
            "macdDIF": last_valid(dif), "macdDEA": last_valid(dea), "macdHist": last_valid(hist),
            "macdCross": {"gold": gold_d, "dead": dead_d},
            "adx": last_valid(adx_arr), "plusDI": last_valid(pdi), "minusDI": last_valid(mdi),
            "bollMid": last_valid(mid), "bollUpper": last_valid(upper), "bollLower": last_valid(lower),
            "bollPos": boll_pos,
            "atr": last_valid(atr_arr),
            "atrPct": round(float(atr_arr[-1] / last_close * 100), 4) if not np.isnan(atr_arr[-1]) and last_close else None,
            "volRatio": round(vol_ratio, 4) if vol_ratio else None,
            "ma5": last_valid(ema(close, 5)), "ma20": last_valid(ema(close, 20))
        },
        "series": {
            "close": [round(float(x), 3) for x in close[-30:]],
            "rsi": series_tail(rsi_arr),
            "macdHist": series_tail(hist),
            "adx": series_tail(adx_arr)
        }
    }


def get_kline(secid, limit=2, fqt=1):
    global QUOTE_STATUS
    try:
        rows = get_kline_tx(secid, limit, fqt)
        if rows:
            QUOTE_STATUS = {"state": "ok", "detail": "腾讯证券主源", "checkedAt": cst_now().strftime("%H:%M:%S")}
            return rows
        QUOTE_STATUS = {"state": "warn", "detail": "腾讯K线返回空数据，已回退备用源", "checkedAt": cst_now().strftime("%H:%M:%S")}
    except (ValueError, urllib.error.URLError, OSError, KeyError) as e:
        log("腾讯K线异常，回退备用源: %s" % e)
        QUOTE_STATUS = {"state": "warn", "detail": "腾讯K线异常(%s)，已回退备用源" % str(e)[:80], "checkedAt": cst_now().strftime("%H:%M:%S")}
    # 备用 1：新浪日K（腾讯被 WAF 限流时仍可用）
    try:
        rows = get_kline_sina(secid, limit)
        if rows:
            QUOTE_STATUS = {"state": "warn", "detail": "腾讯K线异常，当前由新浪日K备用源提供", "checkedAt": cst_now().strftime("%H:%M:%S")}
            return rows
    except (ValueError, urllib.error.URLError, OSError, KeyError) as e:
        log("新浪K线异常，回退东方财富: %s" % e)
    # 备用 2：东方财富
    return get_kline_em(secid, limit, fqt)


def get_quotes(secids):
    global QUOTE_STATUS
    try:
        rows = get_quotes_tx(secids)
        if rows:
            QUOTE_STATUS = {"state": "ok", "detail": "腾讯证券主源", "checkedAt": cst_now().strftime("%H:%M:%S")}
            return rows, "tencent", False
        QUOTE_STATUS = {"state": "warn", "detail": "腾讯快照返回空数据，已回退东方财富", "checkedAt": cst_now().strftime("%H:%M:%S")}
    except (ValueError, urllib.error.URLError, OSError) as e:
        log("腾讯行情异常，回退东方财富: %s" % e)
        QUOTE_STATUS = {"state": "warn", "detail": "腾讯快照异常(%s)，已回退东方财富" % str(e)[:80], "checkedAt": cst_now().strftime("%H:%M:%S")}
    try:
        rows = get_quotes_em(secids)
        QUOTE_STATUS = {"state": "warn", "detail": "当前由东方财富备用源提供行情", "checkedAt": cst_now().strftime("%H:%M:%S")}
        return rows, "eastmoney", True
    except Exception as e:
        QUOTE_STATUS = {"state": "error", "detail": "腾讯与东方财富均失败：%s" % str(e)[:80], "checkedAt": cst_now().strftime("%H:%M:%S")}
        raise


def fetch_news(kind="flash", keyword="", cursor=None, limit=8):
    """通过金十 MCP 获取实时快讯 / 文章列表 / 关键词搜索，带短缓存。"""
    kind = (kind or "flash").strip()
    keyword = (keyword or "").strip()
    cache_key = ("news", kind, keyword, cursor or "")
    now = time.time()
    ttl = 180 if kind.startswith("search") else 60
    hit = CACHE.get(cache_key)
    if hit and now - hit[0] < ttl:
        out = dict(hit[1])
        out["cached"] = True
        out["ageSec"] = int(now - hit[0])
        return out

    global NEWS_STATUS
    try:
        if kind == "flash":
            data = jin10_mcp.list_flash(cursor)
            norm = [jin10_mcp.normalize_flash(x) for x in (data.get("items") or [])]
        elif kind == "news":
            data = jin10_mcp.list_news(cursor)
            norm = [jin10_mcp.normalize_news(x) for x in (data.get("items") or [])]
        elif kind == "search_news":
            if not keyword:
                raise ValueError("search_news 需要 keyword 参数")
            data = jin10_mcp.search_news(keyword, cursor)
            norm = [jin10_mcp.normalize_news(x) for x in (data.get("items") or [])]
        elif kind == "search_flash":
            if not keyword:
                raise ValueError("search_flash 需要 keyword 参数")
            data = jin10_mcp.search_flash(keyword)
            norm = [jin10_mcp.normalize_flash(x) for x in (data.get("items") or [])]
        else:
            raise ValueError("不支持的资讯类型: " + kind)
        NEWS_STATUS = {"state": "ok", "detail": "", "checkedAt": cst_now().strftime("%H:%M:%S")}
    except (RuntimeError, ValueError, urllib.error.URLError, OSError) as e:
        NEWS_STATUS = {"state": "error", "detail": str(e)[:200],
                       "checkedAt": cst_now().strftime("%H:%M:%S")}
        raise RuntimeError("金十快讯暂不可用：" + str(e))

    limit = min(30, max(1, int(limit or 8)))
    out = {
        "source": "jin10-mcp",
        "kind": kind,
        "keyword": keyword,
        "items": norm[:limit],
        "total": len(norm),
        "nextCursor": data.get("next_cursor", ""),
        "hasMore": bool(data.get("has_more")) and bool(data.get("next_cursor")),
        "updatedAt": cst_now().strftime("%Y-%m-%d %H:%M:%S"),
        "cached": False,
        "ageSec": 0
    }
    CACHE[cache_key] = (now, out)
    _trim_cache(CACHE)
    return out


def cst_now():
    return datetime.now(timezone(timedelta(hours=8)))


# 金十 MCP 最近一次请求状态：ok / error / unconfigured / unknown
NEWS_STATUS = {"state": "unknown", "detail": "", "checkedAt": ""}
QUOTE_STATUS = {"state": "unknown", "detail": "", "checkedAt": ""}
QUOTE_SNAPSHOT_META = {"fetchedAt": 0, "ageSec": None, "cached": False,
                       "source": "unknown", "fallback": False, "quoteTime": ""}


def trading_status():
    now = cst_now()
    weekday = now.weekday()
    hm = now.hour * 60 + now.minute
    is_weekday = weekday < 5
    morning = 9 * 60 + 30 <= hm <= 11 * 60 + 30
    afternoon = 13 * 60 <= hm <= 15 * 60
    return {
        "serverTime": now.strftime("%Y-%m-%d %H:%M:%S"),
        "isWeekday": is_weekday,
        "isTradingTime": is_weekday and (morning or afternoon),
        "session": "盘中" if (is_weekday and (morning or afternoon)) else ("午休" if is_weekday and 11 * 60 + 30 < hm < 13 * 60 else "休市")
    }


def build_snapshot():
    codes = load_stock_codes()
    secids = list(INDEX_SECIDS.values()) + list(codes.values())
    quotes, provider, fallback = get_quotes(secids)
    idx_hist = get_kline(INDEX_SECIDS["sse"], limit=2)
    trade_date = idx_hist[-1]["date"] if idx_hist else cst_now().strftime("%Y-%m-%d")

    indices = {}
    for key, secid in INDEX_SECIDS.items():
        code = secid.split(".")[1]
        q = quotes.get(secid_to_tx(secid), {})
        indices[key] = {
            "code": code,
            "name": INDEX_NAMES[key],
            "price": q.get("price", 0),
            "chgPct": q.get("chgPct", 0),
            "prevClose": q.get("prevClose", 0)
        }
    stocks = {}
    for code, secid in codes.items():
        q = quotes.get(secid_to_tx(secid))
        if q and q.get("price"):
            stocks[code] = q
    movers = sorted([s for s in stocks.values() if s.get("chgPct")],
                    key=lambda x: x["chgPct"], reverse=True)

    global QUOTE_SNAPSHOT_META
    now_ts = time.time()
    prev_gen = QUOTE_SNAPSHOT_META.get("generatedAt") or now_ts
    QUOTE_SNAPSHOT_META = {
        "fetchedAt": now_ts,
        "generatedAt": now_ts,
        "ageSec": int(now_ts - prev_gen),
        "cached": False,
        "source": provider,
        "fallback": fallback,
        "quoteTime": quotes.get(secid_to_tx(INDEX_SECIDS["sse"]), {}).get("quoteTime", "")
    }

    return {
        "source": ("eastmoney-fallback" if fallback else "tencent-real-time"),
        "provider": ("东方财富（腾讯主源异常，备用源）" if fallback else "腾讯证券（缓存 5 分钟）"),
        "cacheTtlSec": QUOTE_TTL,
        "quoteTime": QUOTE_SNAPSHOT_META["quoteTime"],
        "generatedAt": now_ts,
        "tradeDate": trade_date,
        "status": trading_status(),
        "indices": indices,
        "stocks": stocks,
        "topGainers": movers[:5],
        "topLosers": movers[-5:][::-1]
    }


# ===== 自动选股 Phase 0：横截面因子接口 =====
# 公式定义与 js/factors.js 的 FACTOR_DEFS 一一对应。
# 分工：服务端只产出「原始因子值」（避免两套截面实现产生浮点漂移），
# 去极值 / Z-score / 分位排名 / 市值中性化统一由前端 js/factors.js 完成。
FACTOR_META = {
    "momentum_20": {"label": "20日动量", "direction": 1, "minBars": 21},
    "momentum_60": {"label": "60日动量", "direction": 1, "minBars": 61},
    "turnover_20": {"label": "20日量能活跃度", "direction": 1, "minBars": 20},
    "volatility_20": {"label": "20日年化波动", "direction": -1, "minBars": 21},
    "downside_risk_20": {"label": "20日下行风险", "direction": -1, "minBars": 21},
    "sharpe_60": {"label": "60日夏普", "direction": 1, "minBars": 61},
    "rsi_14": {"label": "RSI(14)", "direction": -1, "minBars": 30},
    "short_reversal_5": {"label": "5日反转(超跌为正)", "direction": 1, "minBars": 6},
    "money_flow_20": {"label": "20日资金流向", "direction": 1, "minBars": 20},
}
FACTOR_TRADING_DAYS = 250
FACTOR_MAX_CODES = 80      # 单次最多标的数；腾讯K线全局限速约 5 req/s，全市场由前端分页
FACTOR_CACHE_TTL = 300     # 原始因子短缓存 5 分钟（日频因子，盘中不影响排序）
FACTOR_KLINES_LIMIT = 130  # 覆盖 momentum_60 与 60 日量能窗口，留足预热
FACTOR_FETCH_WORKERS = 4   # 并发取数线程数


def _f_clean(klines):
    """过滤 close<=0 / 非数值的脏 K 线。"""
    out = []
    for k in klines or []:
        try:
            c = float((k or {}).get("close") or 0)
        except (TypeError, ValueError):
            continue
        if c > 0:
            out.append(k)
    return out


def _f_mean(vals):
    vals = [v for v in vals if v is not None]
    return (sum(vals) / len(vals)) if vals else None


def _f_stdev(vals):
    vals = [v for v in vals if v is not None]
    if len(vals) < 2:
        return None
    m = sum(vals) / len(vals)
    return math.sqrt(sum((v - m) ** 2 for v in vals) / (len(vals) - 1))


def _f_returns(ks):
    out = []
    for i in range(1, len(ks)):
        a = num(ks[i - 1].get("close"))
        b = num(ks[i].get("close"))
        out.append(b / a - 1 if a > 0 else 0.0)
    return out


def _f_ret_over(ks, n):
    closes = [num(k.get("close")) for k in ks]
    if len(closes) < n + 1:
        return None
    a, b = closes[-1 - n], closes[-1]
    if a <= 0 or b <= 0:
        return None
    return b / a - 1


def _f_rsi(ks, period):
    """Wilder RSI，种子与 js/indicators.js 的 TA.rsi 完全一致（从第 2 个收益起算）。"""
    closes = [num(k.get("close")) for k in ks]
    if len(closes) <= period + 1:
        return None
    gains, losses = [], []
    for i in range(1, len(closes)):
        d = closes[i] - closes[i - 1]
        gains.append(max(d, 0.0))
        losses.append(max(-d, 0.0))
    if len(gains) <= period:
        return None
    ag = sum(gains[1:period + 1]) / period
    al = sum(losses[1:period + 1]) / period
    for i in range(period + 1, len(gains)):
        ag = (ag * (period - 1) + gains[i]) / period
        al = (al * (period - 1) + losses[i]) / period
    if al == 0:
        return 100.0
    return 100 - 100 / (1 + ag / al)


def _factor_value(name, ks):
    """单个因子原始值；数据不足一律返回 None（绝不编造）。"""
    if name in ("momentum_20", "momentum_60"):
        return _f_ret_over(ks, 20 if name == "momentum_20" else 60)
    if name == "turnover_20":
        vols = [num(k.get("volume")) for k in ks]
        vols = [v for v in vols if v > 0]
        if len(vols) < 20:
            return None
        short_v = _f_mean(vols[-20:])
        long_v = _f_mean(vols[-60:])
        if not long_v or long_v <= 0 or short_v is None:
            return None
        return short_v / long_v
    if name == "volatility_20":
        r = _f_returns(ks)[-20:]
        if len(r) < 12:
            return None
        sd = _f_stdev(r)
        return None if sd is None else sd * math.sqrt(FACTOR_TRADING_DAYS)
    if name == "downside_risk_20":
        r = _f_returns(ks)[-20:]
        if len(r) < 12:
            return None
        sq = sum(v * v for v in r if v < 0)
        return 0.0 if sq == 0 else math.sqrt(sq / len(r)) * math.sqrt(FACTOR_TRADING_DAYS)
    if name == "sharpe_60":
        r = _f_returns(ks)[-60:]
        if len(r) < 36:
            return None
        m, sd = _f_mean(r), _f_stdev(r)
        if m is None or not sd or sd < 1e-12:
            return None
        return m / sd * math.sqrt(FACTOR_TRADING_DAYS)
    if name == "rsi_14":
        # 与 js/indicators.js 的 TA.rsi 保持一致：该函数内部已四舍五入到 4 位小数
        v = _f_rsi(ks, 14)
        return None if v is None else round(v, 4)
    if name == "short_reversal_5":
        r = _f_ret_over(ks, 5)
        return None if r is None else -r
    if name == "money_flow_20":
        seg = ks[-20:]
        if len(seg) < 12:
            return None
        net = gross = 0.0
        for k in seg:
            c, o, v = num(k.get("close")), num(k.get("open")), num(k.get("volume"))
            if v <= 0:
                continue
            net += (1 if c > o else (-1 if c < o else 0)) * v
            gross += v
        return None if gross <= 0 else net / gross
    return None


def compute_raw_factors(ks, names):
    """{factorName: value|null}，数值统一保留 6 位小数。"""
    out = {}
    for name in names:
        meta = FACTOR_META.get(name)
        if not meta or len(ks) < meta["minBars"]:
            out[name] = None
            continue
        try:
            v = _factor_value(name, ks)
        except (TypeError, ValueError, ZeroDivisionError):
            v = None
        out[name] = None if v is None or not math.isfinite(v) else round(float(v), 6)
    return out


def _factor_fetch_one(secid, names):
    """取单标的 K 线并算因子；返回 (values, error)。"""
    try:
        kl = get_kline(secid, limit=FACTOR_KLINES_LIMIT)
    except (ValueError, urllib.error.URLError, TimeoutError, OSError, KeyError) as e:
        return None, "行情取数失败：" + str(e)[:100]
    ks = _f_clean(kl)
    if not ks:
        return None, "K线为空"
    return compute_raw_factors(ks, names), None


def api_factors(codes, names):
    """GET/POST /api/factors 共用实现：返回原始因子面板。"""
    req_names = [str(n).strip() for n in (names or []) if str(n).strip() in FACTOR_META]
    if not req_names:
        req_names = list(FACTOR_META.keys())

    uniq, seen = [], set()
    for c in codes or []:
        c = str(c or "").strip()
        if not c or c in seen or not A_STOCK_RE.fullmatch(c):
            continue
        seen.add(c)
        uniq.append(c)
    if not uniq:
        raise ValueError("codes 为空或不含合法 A 股代码")

    batch = uniq[:FACTOR_MAX_CODES]
    cache_key = ("factors", ",".join(batch), ",".join(req_names))
    now = time.time()
    hit = CACHE.get(cache_key)
    if hit and now - hit[0] < FACTOR_CACHE_TTL:
        out = dict(hit[1])
        out["cached"] = True
        out["ageSec"] = int(now - hit[0])
        return out

    codes_map = load_stock_codes()
    items, errors, pairs = {}, {}, []
    for c in batch:
        secid = codes_map.get(c) or code_to_secid(c)
        if secid:
            pairs.append((c, secid))
        else:
            errors[c] = "无法解析行情代码"

    if pairs:
        with ThreadPoolExecutor(max_workers=FACTOR_FETCH_WORKERS) as ex:
            futures = {ex.submit(_factor_fetch_one, secid, req_names): c for c, secid in pairs}
            for fut, c in futures.items():
                try:
                    vals, err = fut.result()
                except Exception as e:  # noqa: BLE001 单标的失败不能拖垮整批
                    vals, err = None, str(e)[:100]
                if vals is None:
                    errors[c] = err or "取数失败"
                else:
                    items[c] = vals

    out = {
        "factors": req_names,
        "defs": {n: FACTOR_META[n] for n in req_names},
        "klinesLimit": FACTOR_KLINES_LIMIT,
        "requested": len(uniq),
        "count": len(items),
        "maxCodes": FACTOR_MAX_CODES,
        "truncated": len(uniq) > FACTOR_MAX_CODES,
        "items": items,
        "errors": errors,
        "normalize": "client",
        "note": "服务端返回原始因子值；去极值/Z-score/分位排名/市值中性化由 js/factors.js 统一完成",
        "cached": False,
        "ageSec": 0,
        "updatedAt": cst_now().strftime("%Y-%m-%d %H:%M:%S"),
    }
    CACHE[cache_key] = (now, out)
    _trim_cache(CACHE)
    return out


class Handler(BaseHTTPRequestHandler):
    # ===== 本机访问白名单 =====
    # 防线1（Host 校验）：DNS rebinding 攻击会把恶意域名解析到 127.0.0.1，
    # 浏览器发出的请求 Host 头是攻击域名——直接 403 拒绝。
    # 防线2（Origin 白名单）：CORS 响应头只对同源/file://（Origin: null）下发，
    # 其他网页的跨域读取被浏览器拦截，防止任意网页窃取本机存档与行情。
    def _allowed_hosts(self):
        base = {"127.0.0.1:%d" % PORT, "localhost:%d" % PORT, "[::1]:%d" % PORT}
        return base | set(get_access_config()["allowedHosts"])

    def _allowed_origins(self):
        base = {"http://127.0.0.1:%d" % PORT, "http://localhost:%d" % PORT, "null"}
        return base | set(get_access_config()["allowedOrigins"])

    def _check_host(self):
        host = (self.headers.get("Host") or "").strip().lower()
        if host and host in self._allowed_hosts():
            return True
        log("拒绝非本机 Host 请求: %r" % host)
        self._send(403, {"error": "仅允许本机访问（Host 校验失败）"})
        return False

    def _cors(self, no_store=True):
        origin = (self.headers.get("Origin") or "").strip()
        if origin:
            allowed = origin.lower() in {o.lower() for o in self._allowed_origins()}
            if allowed:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            # 不在白名单：不发送 Allow-Origin，浏览器拦截跨域读取
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        if no_store:
            self.send_header("Cache-Control", "no-store")

    def _send(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _post_factors(self):
        """POST /api/factors {codes:[], factors:[]}：大批量标的时避免 URL 过长。"""
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > 1024 * 1024:
                return self._send(400, {"error": "invalid body size"})
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(body, dict):
                return self._send(400, {"error": "invalid payload"})
            codes = body.get("codes")
            names = body.get("factors")
            if codes is None or names is None:
                return self._send(400, {"error": "codes 与 factors 均为必填"})
            if not isinstance(codes, list) or not isinstance(names, list):
                return self._send(400, {"error": "codes / factors 必须是数组"})
            return self._send(200, api_factors(codes, names))
        except ValueError as e:
            return self._send(400, {"error": str(e)})
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            return self._send(502, {"error": "行情接口不可达：" + str(e)[:120]})
        except Exception as e:  # noqa: BLE001
            log("因子接口异常: %s" % e)
            return self._send(500, {"error": str(e)[:200]})

    def do_POST(self):
        """接收前端存档：POST /api/save {run, meta} → 原子写入 data/save.json。"""
        if not self._check_host():
            return
        parsed = urlparse(self.path)
        path = parsed.path
        if path.startswith("/api/"):
            path = path[4:]
        if path != "/save":
            if path == "/factors":
                return self._post_factors()
            return self._send(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > 10 * 1024 * 1024:
                return self._send(400, {"error": "invalid body size"})
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(body, dict):
                return self._send(400, {"error": "invalid payload"})
            run = body.get("run")
            meta = body.get("meta")
            if run is not None and not isinstance(run, dict):
                return self._send(400, {"error": "run must be an object"})
            if meta is not None and not isinstance(meta, dict):
                return self._send(400, {"error": "meta must be an object"})
            payload = {
                "savedAt": cst_now().strftime("%Y-%m-%d %H:%M:%S"),
                "run": run, "meta": meta
            }
            SAVE_FILE.parent.mkdir(parents=True, exist_ok=True)
            tmp = SAVE_FILE.with_name(SAVE_FILE.name + ".tmp")
            tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            tmp.replace(SAVE_FILE)
            return self._send(200, {"ok": True})
        except json.JSONDecodeError as e:
            return self._send(400, {"error": "invalid JSON: " + str(e)})
        except OSError as e:
            return self._send(500, {"error": str(e)})

    def do_OPTIONS(self):
        if not self._check_host():
            return
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if not self._check_host():
            return
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)
        try:
            # API 路由：/api/xxx 与 /xxx（前端 baseUrl 已含 /api 时两种都兼容）
            path = parsed.path
            if path.startswith("/api/"):
                path = path[4:]
            if path == "/" or path == "":
                return self._send_static("index.html")
            if path in ("/health", "/market", "/news", "/calendar", "/history", "/save", "/search", "/quotes", "/indicators", "/sectors", "/universe", "/constituents", "/factors"):
                return self._handle_api(path, qs)
            # 其余路径按静态文件处理（css/js/assets）
            return self._send_static(path.lstrip("/"))
        except ValueError as e:
            return self._send(400, {"error": str(e)})
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            log("上游行情请求失败: %s" % e)
            QUOTE_STATUS["state"] = "error"
            QUOTE_STATUS["detail"] = "上游行情接口不可达(%s)" % str(e)[:80]
            QUOTE_STATUS["checkedAt"] = cst_now().strftime("%H:%M:%S")
            return self._send(502, {"error": "无法连接行情接口，请检查网络；代理已自动尝试腾讯与东方财富双源", "detail": str(e)})
        except Exception as e:
            log("异常: %s" % e)
            return self._send(500, {"error": str(e)})

    def _handle_api(self, path, qs):
        if path == "/health":
            snap_age = None
            if QUOTE_SNAPSHOT_META.get("generatedAt"):
                snap_age = int(time.time() - QUOTE_SNAPSHOT_META["generatedAt"])
            return self._send(200, {
                "ok": True,
                "source": "tencent",
                "cacheTtlSec": QUOTE_TTL,
                "quote": {
                    "state": QUOTE_STATUS.get("state", "unknown"),
                    "detail": QUOTE_STATUS.get("detail", ""),
                    "checkedAt": QUOTE_STATUS.get("checkedAt", ""),
                    "provider": QUOTE_SNAPSHOT_META.get("source", "unknown"),
                    "fallback": QUOTE_SNAPSHOT_META.get("fallback", False),
                    "quoteTime": QUOTE_SNAPSHOT_META.get("quoteTime", ""),
                    "snapshotAgeSec": snap_age,
                    "snapshotCached": bool(snap_age is not None and snap_age > 1)
                },
                "news": {
                    "state": NEWS_STATUS.get("state", "unknown"),
                    "detail": NEWS_STATUS.get("detail", ""),
                    "checkedAt": NEWS_STATUS.get("checkedAt", "")
                },
                **trading_status()
            })
        if path == "/save":
            try:
                if SAVE_FILE.exists():
                    data = json.loads(SAVE_FILE.read_text(encoding="utf-8"))
                    return self._send(200, {
                        "run": data.get("run"), "meta": data.get("meta"),
                        "savedAt": data.get("savedAt", "")
                    })
            except (OSError, ValueError):
                pass
            return self._send(200, {"run": None, "meta": None, "savedAt": ""})
        if path == "/search":
            return self._send(200, stock_search((qs.get("q") or [""])[0]))
        if path == "/quotes":
            codes = [c.strip() for c in (qs.get("codes") or [""])[0].split(",") if c.strip()][:50]
            pairs = [(c, code_to_secid(c)) for c in codes]
            pairs = [(c, s) for c, s in pairs if s]
            quotes = {}
            if pairs:
                rows, _provider, _fallback = get_quotes([s for _c, s in pairs])
                for c, s in pairs:
                    q = rows.get(secid_to_tx(s))
                    if q:
                        q = dict(q)
                        q["code"] = c
                        quotes[c] = q
            return self._send(200, {"quotes": quotes})
        if path == "/market":
            snap = MARKET_CACHE.get("data")
            age = time.time() - MARKET_CACHE.get("ts", 0) if MARKET_CACHE.get("ts") else None
            if snap and age is not None and age < 30:
                out = dict(snap)
                out["snapshotAgeSec"] = int(age)
                out["snapshotCached"] = True
                return self._send(200, out)
            data = build_snapshot()
            MARKET_CACHE["ts"] = time.time()
            MARKET_CACHE["data"] = data
            return self._send(200, data)
        if path == "/news":
            kind = (qs.get("kind") or ["flash"])[0]
            keyword = (qs.get("keyword") or [""])[0]
            cursor = (qs.get("cursor") or [None])[0]
            limit = (qs.get("limit") or ["8"])[0]
            try:
                return self._send(200, fetch_news(kind, keyword, cursor, limit))
            except RuntimeError as e:
                log("金十 MCP 请求失败: %s" % e)
                return self._send(502, {"error": str(e)})
        if path == "/calendar":
            kl = get_kline(INDEX_SECIDS["sse"], limit=60)
            return self._send(200, {"source": "tencent", "dates": [x["date"] for x in kl]})
        if path == "/history":
            raw_code = (qs.get("code") or [""])[0].strip()
            limit = min(250, max(2, int((qs.get("limit") or ["60"])[0])))
            codes = load_stock_codes()
            secid = INDEX_SECIDS.get(raw_code) or codes.get(raw_code) or code_to_secid(raw_code)
            if not secid:
                return self._send(400, {"error": "不在股票池中的代码: " + raw_code})
            fqt = 0 if (qs.get("fqt") or ["1"])[0] == "0" else 1
            return self._send(200, {"code": raw_code, "secid": secid, "fqt": fqt,
                                    "klines": get_kline(secid, limit=limit, fqt=fqt)})
        if path == "/sectors":
            sector = (qs.get("sector") or [""])[0].strip()
            if sector:
                return self._send(200, sector_index(sector))
            return self._send(200, {"sectors": all_sector_indices()})
        if path == "/universe":
            # 沪深300成分股名单（code/name/board），供前端股票池扩容
            cached = _disk_read("hs300", "list", HS300_TTL)
            items = cached[1] if cached else None
            if not items:
                try:
                    items = fetch_hs300_list()
                    _disk_write("hs300", "list", items)
                except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
                    return self._send(502, {"error": "沪深300名单不可用：" + str(e)[:80]})
            out = []
            for c in items:
                if not isinstance(c, dict) or not c.get("code"):
                    continue
                code = c["code"]
                board = "star" if code.startswith("68") else ("gem" if code.startswith("30") else "main")
                out.append({"code": code, "name": c.get("name") or code,
                            "market": "SH" if code.startswith("6") else "SZ",
                            "board": board, "sector": "", "tag": "沪深300", "hs300": True})
            attach_sectors(out)   # 补真实板块，供军师板块集中度风控使用
            return self._send(200, {"items": out, "count": len(out)})
        if path == "/constituents":
            # 多指数成分股名单（侦察兵扫描范围选择）：?index=hs300|zz500|kc100|kc50|sh50
            index_key = (qs.get("index") or ["hs300"])[0].strip()
            spec = INDEX_CONSTITUENTS.get(index_key)
            if not spec:
                return self._send(400, {"error": "未知指数: " + index_key})
            items = load_constituents(index_key)
            if not items:
                return self._send(502, {"error": spec["name"] + "成分股名单不可用"})
            out = []
            for c in items:
                code = c["code"]
                board = "star" if code.startswith("68") else ("gem" if code.startswith("30") else "main")
                out.append({"code": code, "name": c.get("name") or code,
                            "market": "SH" if code.startswith("6") else "SZ",
                            "board": board, "sector": "", "tag": spec["name"]})
            attach_sectors(out)   # 补真实板块
            return self._send(200, {"index": index_key, "name": spec["name"],
                                    "items": out, "count": len(out)})
        if path == "/indicators":
            raw_code = (qs.get("code") or [""])[0].strip()
            limit = min(250, max(30, int((qs.get("limit") or ["120"])[0])))
            codes = load_stock_codes()
            secid = INDEX_SECIDS.get(raw_code) or codes.get(raw_code) or code_to_secid(raw_code)
            if not secid:
                return self._send(400, {"error": "不在股票池中的代码: " + raw_code})
            fqt = 0 if (qs.get("fqt") or ["1"])[0] == "0" else 1
            try:
                return self._send(200, indicators_for(secid, raw_code, limit=limit, fqt=fqt))
            except Exception as e:
                log("指标计算失败 %s: %s" % (raw_code, e))
                return self._send(500, {"error": "指标计算失败：" + str(e)[:120]})
        if path == "/factors":
            # 横截面原始因子：?codes=600519,000858&factors=momentum_20,volatility_20
            codes = [c.strip() for c in (qs.get("codes") or [""])[0].split(",") if c.strip()]
            names = [n.strip() for n in (qs.get("factors") or [""])[0].split(",") if n.strip()]
            return self._send(200, api_factors(codes, names))
        return self._send(404, {"error": "未知接口: " + path})

    # v3.0.2 安全：静态服务白名单——只暴露前端资源。
    # 之前整个根目录可读，config.local.json（金十密钥）、data/save.json（存档）、
    # 全部源码与测试都能被浏览器直接 GET；file:// 页面（Origin: null）在本机 CORS
    # 白名单内，等于任何下载打开的 HTML 都能偷走密钥。
    # v4.2.2：额外目录/文件可通过 config.local.json server 段追加（默认项不可移除）。
    @classmethod
    def _static_allow(cls):
        acc = get_access_config()
        return (
            tuple(DEFAULT_STATIC_DIRS) + tuple(acc["staticAllowDirs"]),
            tuple(DEFAULT_STATIC_FILES) + tuple(acc["staticAllowFiles"]),
        )

    def _send_static(self, rel_path):
        """安全静态文件服务：防目录穿越 + 前端资源白名单。"""
        rel = rel_path.lstrip("/") or "index.html"
        target = (STATIC_DIR / rel).resolve()
        try:
            target.relative_to(STATIC_DIR.resolve())
        except ValueError:
            return self._send(403, {"error": "禁止访问"})
        if target.exists() and target.is_file():
            parts = [p for p in rel.split("/") if p not in ("", ".")]
            allow_dirs, allow_files = self._static_allow()
            allowed = (len(parts) == 1 and parts[0] in allow_files) or \
                (len(parts) >= 2 and parts[0] in allow_dirs)
            if not allowed:
                return self._send(403, {"error": "禁止访问"})
        elif not target.exists() or not target.is_file():
            # SPA 兜底：未知路径返回 index.html
            target = STATIC_DIR / "index.html"
        ext = target.suffix.lower()
        ctype = {
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".js": "application/javascript; charset=utf-8",
            ".json": "application/json; charset=utf-8",
            ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
            ".gif": "image/gif", ".svg": "image/svg+xml", ".webp": "image/webp",
            ".ico": "image/x-icon", ".md": "text/markdown; charset=utf-8"
        }.get(ext, "application/octet-stream")
        body = target.read_bytes()
        self.send_response(200)
        self._cors(no_store=False)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        # 静态资源缓存策略：HTML 不缓存；JS/CSS/JSON 每次协商（no-cache，避免旧脚本）；
        # 图片等可较长缓存。配合 sw.js 的 network-first 保证更新立即生效。
        if ext == ".html":
            self.send_header("Cache-Control", "no-store")
        elif ext in (".js", ".css", ".json", ".webmanifest"):
            self.send_header("Cache-Control", "no-cache")
        else:
            self.send_header("Cache-Control", "public, max-age=86400")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        log("%s - %s" % (self.address_string(), fmt % args))


if __name__ == "__main__":
    DISK_CACHE.mkdir(parents=True, exist_ok=True)
    ACC = get_access_config()
    log("Astock-Homecoming · 本地行情代理已启动: http://%s:%d" % ("127.0.0.1" if ACC["bind"] in ("127.0.0.1", "localhost") else ACC["bind"], PORT))
    if ACC["relaxed"]:
        log("⚠️ 访问白名单已放宽（config.local.json server 段）：监听 %s，追加 Host %d 条 / Origin %d 条 / 静态目录 %d 条——请确保处于可信网络"
            % (ACC["bind"], len(ACC["allowedHosts"]), len(ACC["allowedOrigins"]), len(ACC["staticAllowDirs"])))
        if ACC["dropped"]:
            log("⚠️ 白名单配置中 %d 条非法条目已被丢弃" % ACC["dropped"])
    log("股票池 %d 只，指数 2 个；主源腾讯证券（缓存 %d 秒），浏览器打开 index.html 即可连接。"
        % (len(load_stock_codes()), QUOTE_TTL))
    warm_industry_map_in_background()   # 后台预热行业/板块映射（失败不影响任何功能）
    try:
        ThreadingHTTPServer((ACC["bind"], PORT), Handler).serve_forever()
    except KeyboardInterrupt:
        log("已停止")


# 金十密钥探测：未配置时给出明确提示而非笼统报错
def _jin10_configured():
    try:
        return bool(jin10_mcp.api_key())
    except Exception:
        return False


if __name__ == "__main__" and not _jin10_configured():
    log("提示：未检测到金十密钥（config.local.json 的 jin10.authorization 或 JIN10_API_KEY），"
        "频道快讯将不可用；行情功能不受影响。")
