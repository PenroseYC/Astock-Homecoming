# 速赢包（Quick Wins）· 预计 0.5 天

> 版本：v1.1.x 补丁流。目标：盘活死代码、公开仓库专业化、建立传播抓手。

## Q1. 个股 K 线图

**现状**：`server.py` 已有 `/api/history?code=xxx&limit=60`（返回 date/open/close/high/low/volume/chgPct，实测 61 行），`js/market.js` 已有 `fetchHistory()` 封装——但前端从未调用，是现成的死代码。

**方案**：
- 交易台股票列表每行加 📈 按钮；买入表单上方增加 K 线展示区
- 渲染：纯 SVG 折线（收盘价）+ 成交量柱，风格沿用 `.curve-svg`；进阶再画蜡烛图（红涨绿跌）
- 缓存：前端内存缓存每只股票 60 日数据，10 分钟过期
- 自选股同样支持；离线演示模式显示「演示模式无历史数据」

**验收**：点任意股票 1 秒内出图；断网时优雅降级提示。

## Q2. GitHub Actions CI

**方案**：`.github/workflows/ci.yml`

```yaml
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: node --check js/data.js && node --check js/market.js && node --check js/engine.js && node --check js/ui.js && node --check js/main.js && node --check js/portraits.js && node --check js/fx.js
      - run: python -m py_compile server.py jin10_mcp.py
      - run: node tests/engine.test.js
```

- README 顶部加 `actions/workflows/ci.yml/badge.svg` 徽章
- 可选增强：gitleaks 密钥扫描 step（公开仓库防手滑）

**验收**：push 后 Actions 绿勾，README 出现 passing 徽章。

## Q3. 战报分享卡

**方案**：
- 结算弹窗（report modal）加「📸 生成分享卡」按钮
- Canvas 1024×576：深色底 + 魔王血条变化（结算前后对比）+ 出战队员立绘缩略 + 当日输出 TOP1 + 一句随机战报金句 + 仓库地址水印
- 立绘从 `assets/portraits/*.png` drawImage（同源无 CORS 问题）
- 点击下载 `battlestock-report-<date>.png`
- 金句库复用 `ui.js` QUIPS.boss

**验收**：任意结算后可生成一张可读、可分享的 PNG。
