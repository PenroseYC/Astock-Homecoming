#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""因子公式跨语言一致性校验：同一组合成 K 线，JS(js/factors.js) 与
server.py(compute_raw_factors) 的原始因子值必须一致（容差 1e-6）。

用法：python tests/factor_parity.py
退出码 0 = 全部一致；1 = 存在偏差（打印明细）。
"""
import json
import math
import subprocess
import sys
from pathlib import Path

# Windows 控制台默认 GBK，打印 ✓/✗ 会抛 UnicodeEncodeError
try:
    sys.stdout.reconfigure(encoding="utf-8")
except (AttributeError, ValueError):
    pass

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import server  # noqa: E402  只取纯函数，不启动 HTTP 服务

FACTORS = list(server.FACTOR_META.keys())
TOL = 1e-6


def build_series():
    """构造 4 组特征差异明显的确定性 K 线（不用随机数，保证可复现）。"""
    out = {}

    # A: 稳定上涨 + 温和放量
    ks = []
    p = 10.0
    for i in range(140):
        o = p
        p = p * 1.004
        ks.append({"date": "2026-01-01", "open": round(o, 4), "close": round(p, 4),
                   "high": round(max(o, p) + 0.05, 4), "low": round(min(o, p) - 0.05, 4),
                   "volume": 1000 + i * 5})
    out["UP"] = ks

    # B: 正弦震荡（有涨有跌，波动/下行风险/RSI 都有意义）
    ks = []
    for i in range(140):
        c = 20.0 + math.sin(i / 3.0) * 3.0
        ks.append({"date": "2026-01-01", "open": round(c - 0.1, 4), "close": round(c, 4),
                   "high": round(c + 0.4, 4), "low": round(c - 0.4, 4),
                   "volume": 2000 + (i % 7) * 300})
    out["WAVE"] = ks

    # C: 单边下跌 + 缩量（负动量、低 RSI）
    ks = []
    p = 50.0
    for i in range(140):
        o = p
        p = p * 0.997
        ks.append({"date": "2026-01-01", "open": round(o, 4), "close": round(p, 4),
                   "high": round(max(o, p) + 0.06, 4), "low": round(min(o, p) - 0.06, 4),
                   "volume": max(100, 3000 - i * 15)})
    out["DOWN"] = ks

    # D: 先横盘再急涨（动量因子区分度最大）
    ks = []
    for i in range(140):
        c = 30.0 if i < 110 else 30.0 * (1.03 ** (i - 109))
        ks.append({"date": "2026-01-01", "open": round(c, 4), "close": round(c, 4),
                   "high": round(c * 1.002, 4), "low": round(c * 0.998, 4),
                   "volume": 1500 + (i % 5) * 200})
    out["JUMP"] = ks

    return out


JS_SNIPPET = r"""
const F = require(%s);
const input = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const names = input.names;
const out = {};
for (const sym of Object.keys(input.series)) {
  out[sym] = F.computeFactors(input.series[sym], names);
}
process.stdout.write(JSON.stringify(out));
""" % json.dumps(str(ROOT / "js" / "factors.js"))


def js_values(series, names):
    payload = json.dumps({"series": series, "names": names}, ensure_ascii=False)
    proc = subprocess.run(
        ["node", "-e", JS_SNIPPET],
        input=payload.encode("utf-8"),
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError("node 执行失败: " + proc.stderr.decode("utf-8", "replace")[:600])
    return json.loads(proc.stdout.decode("utf-8"))


def main():
    series = build_series()
    js = js_values(series, FACTORS)
    py = {sym: server.compute_raw_factors(ks, FACTORS) for sym, ks in series.items()}

    fails = []
    checked = 0
    for sym in sorted(series):
        for name in FACTORS:
            a, b = js[sym].get(name), py[sym].get(name)
            checked += 1
            if a is None and b is None:
                continue
            if a is None or b is None:
                fails.append((sym, name, a, b, "一侧为 null"))
                continue
            if abs(float(a) - float(b)) > TOL:
                fails.append((sym, name, a, b, "差值 %.3e" % abs(a - b)))

    # 额外断言：因子必须真的算出值（不能整批 null 蒙混过关）
    non_null = sum(1 for sym in js for n in FACTORS if js[sym].get(n) is not None)
    expect_min = len(series) * len(FACTORS)
    if non_null < expect_min:
        fails.append(("ALL", "-", non_null, expect_min, "有效因子值少于预期"))

    print("对比 %d 个 (标的 × 因子) 组合，容差 %g" % (checked, TOL))
    print("有效因子值 %d / %d" % (non_null, expect_min))
    # 抽样打印，便于人工核对量级
    for sym in sorted(series):
        row = ", ".join("%s=%s" % (n, js[sym][n]) for n in FACTORS[:4])
        print("  %-5s %s" % (sym, row))

    if fails:
        print("\n✗ 不一致 %d 处：" % len(fails))
        for sym, name, a, b, why in fails[:30]:
            print("  %-5s %-18s js=%s py=%s (%s)" % (sym, name, a, b, why))
        return 1
    print("\n✓ JS 与 Python 因子公式完全一致")
    return 0


if __name__ == "__main__":
    sys.exit(main())
