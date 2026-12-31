#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""历练美术资源优化：assets/trial/*.png（本地原图，不入库）→ 同名 .webp（入库）。

为什么：生图模型输出 1024×1024 RGBA PNG，单张 2MB+，整目录 80MB+，既不能进仓库也不该走网络。
页面上立绘只显示 44×44（含首领大卡）、背景 16:9 铺满舞台，按实际显示尺寸缩放 + WebP 后整目录约 1~2MB。

用法（需 Pillow）：python tools/optimize_trial_assets.py
  - 原图保持原样留在 assets/trial/*.png（.gitignore 已排除），只读不写；
  - 重新生图后把新 PNG 放进 assets/trial/ 再跑一遍即可；
  - js/trialData.js / js/trialUi.js 引用的是 .webp，缺图时自动回退 emoji + 渐变。
"""
import sys
from pathlib import Path

try:
    from PIL import Image
except ImportError:  # pragma: no cover
    print("需要 Pillow：pip install pillow")
    sys.exit(1)

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "assets" / "trial"

# (文件名前缀, 目标宽 px, WebP 质量)。立绘 1:1 取正方形边长；16:9 按宽等比缩放。
RULES = [
    ("bg_zone", 1280, 72),      # 舞台背景：铺满、上覆 86~90% 渐变，质量可低
    ("banner_trial", 1280, 75),  # 历练面板头图
    ("emblem_trial", 96, 85),    # 顶栏徽章（显示 ≤ 40px，2x 余量）
    ("boss_", 256, 82),          # 首领立绘（为日后放大预留）
    ("elite_", 192, 82),         # 层主立绘
    ("mon_", 128, 82),           # 小怪立绘（44px 显示的 ~3x）
]


def rule_for(name):
    for prefix, w, q in RULES:
        if name.startswith(prefix):
            return w, q
    return None


def main():
    if not SRC.is_dir():
        print("目录不存在：", SRC)
        sys.exit(1)
    before = after = 0
    count = 0
    for png in sorted(SRC.glob("*.png")):
        r = rule_for(png.name)
        if not r:
            print("跳过（无规则）：", png.name)
            continue
        width, quality = r
        out = png.with_suffix(".webp")
        with Image.open(png) as im:
            im = im.convert("RGBA") if im.mode != "RGBA" else im
            w, h = im.size
            if w > width:
                im = im.resize((width, max(1, round(h * width / w))), Image.LANCZOS)
            im.save(out, "WEBP", quality=quality, method=6)
        before += png.stat().st_size
        after += out.stat().st_size
        count += 1
        print("%-26s %7.2f MB → %6.1f KB" % (png.name, png.stat().st_size / 1e6, out.stat().st_size / 1e3))
    print("\n%d 个文件：%.1f MB → %.2f MB（×%.0f）" % (count, before / 1e6, after / 1e6, before / max(after, 1)))
    if count != len(list(SRC.glob("*.png"))):
        print("注意：有 PNG 未匹配任何规则，请检查文件名是否与 assets/trial/README.md 一致")


if __name__ == "__main__":
    main()
