# 贡献指南

感谢对「Astock-Homecoming」的关注！本项目是一个伪装成 RPG 的 A 股组合查看器，欢迎提交 Issue 与 Pull Request。

## 开发环境

- Python 3.10+（仅标准库，无需 pip install）
- Node.js 18+（用于运行 `tests/engine.test.js`）
- 现代浏览器（Chrome / Edge / Firefox）

## 快速开始

```bash
# 1. 克隆仓库
git clone https://github.com/PenroseYC/Astock-Homecoming.git
cd Astock-Homecoming

# 2. 启动本地服务（同时托管静态页面与 /api/*）
python server.py        # Windows: start.bat
                        # Linux/macOS: ./start.sh

# 3. 浏览器打开 http://127.0.0.1:8765/
```

## 验证清单（提交前必跑）

```bash
# 1) 语法检查（16 个 JS 文件 + Python）
for f in js/data.js js/market.js js/engine.js js/ui.js js/main.js js/portraits.js \
  js/indicators.js js/factors.js js/autoPilot.js js/kline.js js/strategies.js \
  js/share.js js/sfx.js js/i18n.js js/fx.js sw.js; do node --check "$f"; done
python -m py_compile server.py jin10_mcp.py

# 2) 既有功能
node tests/engine.test.js        # 15 项引擎规则
node tests/strategies.test.js    # 13 项策略卡回测
node tests/indicators.test.js    # 15 项技术指标

# 3) 军师自动驾驶
node tests/factors.test.js           # 69 项横截面因子库
node tests/autoPilot.test.js         # 104 项模板/选股/权重/调仓规划/风控
node tests/autoPilotBacktest.test.js # 53 项回测（含「无未来函数」陷阱）
node tests/autoPilotEngine.test.js   # 18 项引擎集成（真实下单/T+1/迁移）
node tests/autoPilotUi.test.js       # 14 项军师面板交互

# 4) 全应用渲染冒烟 + 跨语言因子一致性
node tests/uiSmoke.test.js           # 40 项：空存档/招募/交易/各弹窗/结算/终局/旧存档
python tests/factor_parity.py        # 36 项：JS 与 Python 因子公式比对（容差 1e-6）
```

合计 **377 项断言**，全部应通过。

**新增 UI 时的惯例**：`tests/uiSmoke.test.js` 用最小 DOM 桩加载真实 `ui.js`，新增渲染分支请顺手加断言。注意两个坑：① `UI.init` 的 `getState` 必须闭包到**同一个可变变量**，否则点击处理器会作用在旧状态上；② 弹窗触发方式不统一，有的用 `data-act="open-hall"`，有的是元素监听器（如 `btn-portfolio`），写测试前先确认。

**改数据源时的惯例**：涉及外部接口的判断**先实测再下结论**（历史上曾误判「PE/PB 拿不到」，实际腾讯快照里就有）。各源分工见 `PLAN.md` 的「数据源优先级」表；东方财富仅作最后兜底。

**发布静态资源时**：同步递增 `sw.js` 的 `CACHE` 与 `index.html` 的 `?v=`（当前 v2.9），并重启 `server.py` 以加载后端改动。

## 代码规范

- **前端**：纯原生 JS（ES2020），无构建步骤；模块通过 UMD 导出，同时支持浏览器 `<script>` 与 Node `require`。
- **后端**：Python 标准库 `http.server`，只读转发 + CORS + 缓存，不写数据库、不存 cookie。
- **密钥**：金十 MCP 密钥只放 `config.local.json` 或环境变量 `JIN10_API_KEY`，**严禁提交到仓库**。
- **提交信息**：建议使用 Conventional Commits（`feat:` / `fix:` / `docs:` / `refactor:` / `test:` / `chore:`）。

## 项目结构

```text
battlestock/
├── index.html          # 页面入口
├── css/style.css       # 卡通网游风样式
├── js/
│   ├── data.js         # 静态设定（股票池/职业/魔王/成就/常量）
│   ├── market.js       # 行情数据源（同源 /api 或本地代理；因子面板分页合并）
│   ├── engine.js       # 纯规则引擎（账户/交易/养成/结算/分析/军师托管与归因）
│   ├── factors.js      # 横截面因子库（9 技术因子 + PE/PB；标准化/中性化/合成打分）
│   ├── autoPilot.js    # 军师自动驾驶（6 模板/选股/目标权重/调仓规划/回测）
│   ├── indicators.js   # RSI/MACD/ADX/BOLL/ATR/量比 纯函数
│   ├── kline.js        # SVG 蜡烛图与迷你走势线
│   ├── strategies.js   # 策略卡信号与回测
│   ├── portraits.js    # 角色立绘插槽（PNG 优先，SVG 兜底）
│   ├── ui.js           # 渲染与事件委托（含军师面板/回测弹窗/调仓日志）
│   └── main.js         # 启动与行情轮询
├── server.py           # 本地服务：静态托管 + /api/* 代理 + 因子接口
├── jin10_mcp.py        # 金十 MCP 客户端
├── tests/              # 9 套自检（引擎/策略/指标/因子/军师/回测/集成/UI 冒烟/跨语言一致性）
├── assets/portraits/   # 角色立绘 PNG（可选，缺失时回退 SVG）
├── docs/               # 路线图与发版说明
├── PLAN.md             # 开发计划大纲
├── PLAN_AutoStockSelection.md  # 军师自动驾驶专项计划
└── DEVLOG.md           # 开发日志（决策、踩坑、验收记录）
```

## 安全注意事项

- `config.local.json` 已在 `.gitignore` 中排除，请勿手动提交。
- `data/cache/` 为本地行情缓存，已排除。
- 所有行情/资讯均来自公开接口，仅供娱乐，不构成投资建议。
