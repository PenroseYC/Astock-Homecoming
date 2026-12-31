# Astock-Homecoming · 自动选股买卖功能 开发计划

> **目标**：参考 QuantDinger-main 的组合选股轮动策略体系（Strategy V2 `on_rebalance`、动态 universe、因子横截面选股、定时调仓、`order_target_percent` 目标权重），为 battlestock 的「队员」建立一套 **自动选股买卖（自动驾驶/AI 托管）** 功能。每位队员可开启「智能托管」，按周/月自动从沪深300/中证500/全市场池中用因子选股、按目标权重建仓/调仓，回测验证后再实盘执行。
>
> **产品定位延伸**：在保留「卡通网游外壳 + 严谨组合账本」核心体验前提下，新增 **「军师自动驾驶」** 玩法——玩家可为队员配置量化选股模型（动量/价值/质量/低波等因子组合），设定调仓频率与仓位上限，系统按真实交易日自动执行买卖，结算时与手动操作同规则参与团队战斗。
>
> **核心原则**：**功能迭代持续直至完全开发**；**军师作为免费基础功能**，移除声望定价/碎片抽取/顾问费等商业化设计；力求打造 **最符合市场的策略工具**。

---

## 一、核心设计原则

| 维度 | 约定 |
|------|------|
| **数据真实性** | 选股池、因子数值、K线、调仓价全部来自真实公开接口（复用 `/api/constituents`、`/api/history`、`/api/indicators`）；不编造成交价 |
| **交易模拟** | 复用现有 100股/手、T+1、佣金万2.5/印花税0.05%、涨跌停限制；自动买卖写入同一 `state.trades` 流水，结算时同规则计算 `accountNav` |
| **风控边界** | 单队员单只股票上限 20% 净值；单队员总仓位上限可配置（默认 95%）；调仓单日换手率上限 50%；触发清盘线（净值≤0.70）立即停止自动驾驶 |
| **RPG 融合** | 自动驾驶作为「军师」免费基础功能；不同军师对应不同因子模板；玩家可微调参数（±20%范围）但不破坏因子核心逻辑 |
| **可解释性** | 每次调仓生成「调仓说明书」：因子得分排名、买卖理由、预期换手、风险提示；战报新增「自动驾驶贡献」栏 |

---

## 二、参考 QuantDinger 的关键技术映射

| QuantDinger 概念 | battlestock 对应实现 |
|------------------|----------------------|
| `on_rebalance(context, panel)` | `autoPilotRebalance(member, snapshot, factors)` —— 每周/月结算前自动执行 |
| `run_weekly(callback, weekday=1, time="09:35")` | `member.autoPilot.schedule = 'weekly' \| 'monthly' \| 'signal'` + 结算时触发 |
| `context.set_universe(index="hs300")` | `member.autoPilot.universe = 'hs300' \| 'zz500' \| 'kc100' \| 'all' \| 'custom'` |
| `get_factors(symbols, ["momentum_20", "quality"])` | 复用 `/api/indicators` 计算动量/波动/质量/价值因子；本地 `js/indicators.js` 扩展横截面因子函数 |
| `order_target_percent(symbol, percent)` | `autoBuild(member, targetWeights)` —— 计算目标手数 → `tradeBuy/tradeSell` 批量执行 |
| 动态 universe 成分股 + 权重/排名 | 复用 `state.universe` (hs300 缓存) + `/api/constituents?index=zz500` 等；权重默认等权或因子加权 |
| 回测中心 | 新增「军师回测」面板：选定因子模板 + 调仓频率 + 回测区间 → 输出净值曲线、换手率、最大回撤、超额收益 |

---

## 三、分阶段实施计划（持续迭代至完工）

### Phase 0：基础设施与因子库扩充（优先交付）

> **状态：✅ 已完成（2026-12-31）**

| 任务 | 产出 | 验收状态 |
|------|------|----------|
| **P0-1** 横截面因子库 | 新增 `js/factors.js`：9 个技术因子（momentum_20/60、turnover_20、volatility_20、downside_risk_20、sharpe_60、rsi_14、short_reversal_5、money_flow_20）+ 6 个基本面因子占位（kind=fundamental，无数据时返回 null 不伪造） | ✅ `tests/factors.test.js` 69/69 全绿 |
| **P0-2** 截面标准化工具 | `winsorize(p)` / `zscore` / `rankPct` / `neutralize(caps)` / `buildFactorPanel` / `compositeScore` / `rankByScore` | ✅ 去极值、Z-score 均值 0 标准差 1、分位并列取平均位次、市值中性化残差≈0 |
| **P0-3** 服务端 `/api/factors` | GET `?codes=..&factors=..` + POST `{codes,factors}` → 原始因子面板（含 defs/coverage/errors/cached） | ✅ 真实行情实测通过；20 只 4s、同参数二次 2ms（5 分钟缓存） |
| **P0-4** 跨语言公式一致性 | `tests/factor_parity.py`：同一合成序列由 JS 与 Python 各算一遍逐项比对 | ✅ 36/36 组合完全一致（容差 1e-6） |

**关键设计决策（偏离原计划并说明理由）**

1. **服务端只产出原始因子值，截面标准化留在前端 `js/factors.js`。**
   原计划让服务端用 numpy 算完整面板并「≤3s 返回 300 只×10 因子」，实测不可行：腾讯 K 线全局限速 5 req/s，300 只单标的 K 线最少 60s。改为服务端分页出原始值（单批 ≤80 只）、前端合并后统一做截面运算——既避开限速，又只保留**一套**截面实现，杜绝两端口径漂移。前端分页扫描沿用已有「侦察兵」的并发 4 + 进度浮层模式。
2. **`turnover_20` 改用纯量能口径（近 20 日均量 / 近 60 日均量），不读 K 线 `turnover` 字段。**
   腾讯源该字段恒为 0、东财源为真实换手百分比，同截面混用会让排序失真。纯量能口径在所有数据源上语义一致。
3. **`downside_risk_20` 用目标半方差标准口径（分母为全部样本数）**，保证恒有 `下行风险 ≤ 总波动`，与 Sortino 定义一致。
4. **基本面因子先占位不实现**：避免造数。模板若引用而数据缺失，`compositeScore` 会自动剔除该因子并在剩余因子间重新归一权重，模板仍可运行。

---

### Phase 1：军师模板系统与选股逻辑（核心 MVP）

> **状态：✅ 已完成（2026-12-31）**

| 任务 | 产出 | 验收状态 |
|------|------|----------|
| **P1-1** 军师模板 | `js/autoPilot.js` → `AUTOPILOT_TEMPLATES` 6 个免费模板（动量/质量/价值/低波/均值回归/多因子均衡），另配 `fallbackFactors` 降级组 | ✅ 模板字段全合法、零定价字段（免费） |
| **P1-2** 选股评分引擎 | `selectCandidates(panel, template, opts)` → 截面因子 → 合成打分 → 排名 → topN | ✅ 强势标的必入选，null 得分不入选 |
| **P1-3** 目标权重 | `buildTargetWeights` + `capAndNormalize`：等权 / 因子加权 / 风险平价 + water-filling 单只封顶 | ✅ 三模式单测覆盖；cap 总和不足时不强凑仓位 |
| **P1-4** 调仓规划 | `planRebalance`：先卖后买、整手取整、单只上限、单边换手上限、T+1 可卖量、资金预留、持仓只数上限、最小建仓门槛 | ✅ 10 组边界场景单测（T+1/换手/资金/只数/门槛/无行情/零净值） |
| **P1-5** 自动执行 | `engine.executeAutoPilot / runAutoPilots / buildAutoPilotPlan`：走真实 `tradeBuy/tradeSell` 落盘 + 说明书 | ✅ 16 项引擎集成断言；资金不被凭空放大、持仓整手、说明书写入存档 |
| **P1-6** 面板 UI | 队员交易台「🤖 军师自动驾驶」：开关、6 军师按钮、预览/立即调仓/全队调仓、说明书表格与诊断提示 | ✅ 7 项 UI 冒烟断言（DOM 桩跑通真实 `ui.js`） |
| **P1-7** 结算联动 | 结算按钮前自动检查到期托管队员并调仓（无到期则零请求，不拖慢普通结算） | ✅ `runDueAutoPilots` 已接入 settle 流程 |

**Phase 1 关键设计决策**

1. **重心放在纯函数层**：`factors.js`（因子/截面）+ `autoPilot.js`（选股/权重/调仓规划）不碰 DOM 与网络，因此可以只靠单测覆盖全部风控边界；`engine.js` 只做状态与落盘，`ui.js` 只做渲染与交互。三层各 93 / 16 / 7 项断言。
2. **调仓规划与真实交易规则逐条对齐**，而不是另写一套撮合：`planRebalance` 的输出直接喂给 `tradeBuy/tradeSell`，T+1、涨跌停、佣金、持仓只数上限全部由既有引擎裁决，避免"模拟很赚、实际下不了单"。执行回执逐笔写回说明书，失败原因进 `diagnostics`。
3. **换手率采用单边口径（卖出金额 / 净值）**，语义清晰且可解释；买入侧只受"卖出回款 + 现有现金"约束，天然满足换手上限。
4. **基本面因子落地前用 fallback 技术因子组替代，并明确标注降级**：质量/价值/多因子三模板的首选因子是基本面的，Phase 0 阶段没有数据，直接失败会让 6 个模板里 3 个不可用。改为 `resolveFactors` 自动降级并在说明书里写明原因，既不伪造数据也不让功能空转。
5. **服务端只出原始因子、前端统一做截面**：避免两套 Z-score 实现漂移，并有 `tests/factor_parity.py` 逐项比对 36 个组合（容差 1e-6）。

---

### Phase 2：回测验证与策略复盘（验证闭环）

> **状态：✅ 已完成（2026-12-31）**

| 任务 | 产出 | 验收状态 |
|------|------|----------|
| **P2-1** 军师回测引擎 | `autoPilotBacktest(template, panel, opts)` → `{curve, stats, rebalances}` | ✅ 53 项单测；含「暴涨后暴跌」陷阱用例验证不使用未来函数 |
| **P2-2** 回测面板 UI | 「📊 军师回测」弹窗：区间/候选池选择、1~3 个军师并排对比、净值 SVG 曲线 | ✅ UI 冒烟断言通过；真实行情 40 只 × 121 天 < 1s |
| **P2-3** 贡献归因 | `autoPilotAttribution` / `autoPilotAttributionAll`：已实现 + 浮动 + 费用 + 胜率 + 自动成交占比 | ✅ 接入队员面板与结算战报「军师自动驾驶贡献」区块 |
| **P2-4** 调仓日志时间线 | `member.autoPilot.history`（上限 30）+ 「📜 调仓日志」弹窗 | ✅ 含当日因子入选、逐笔成交、已实现盈亏、诊断 |
| **P2-5** 参数微调与风控面板 | 「⚙️ 参数与风控」滑块：持仓只数/单只上限/单次换手（±20%）+ 板块上限 + 流动性门槛 | ✅ 拖动即生效、越界自动截断并回报 |
| **P2-6** 策略复盘报告 | `buildReviewReport` → 下载 Markdown（绩效归因 / 调仓记录 / 风险说明） | ✅ UI 断言校验报告章节与内容 |

**Phase 2 关键决策与踩坑**

1. **执行模型统一为「收盘确认 → 次日开盘成交」**，并在回测里用「暴涨后暴跌」陷阱序列验证：净值必须如实跟随暴跌，不允许出现「提前逃顶」。这条比收益率数字重要得多。
2. **板块集中度上限不能只压权重、不补位**。初版实测把 95% 仓位压到 37%（集中度约束等价于长期半仓）。改为：封顶后按排名从后续候选补给仍有额度的板块，并在名额内按单只上限均摊。
3. **板块数据缺失时风控必须自动失效，而不是把「未知」当成同一板块**。沪深300 名单原本 sector 为空，导致全部标的被算作一个板块、整组仓位被砍到 40%。现在未知板块不参与封顶，并在说明书里披露板块覆盖率。
4. **选股阶段就要遵守持仓只数上限**。否则选出 13 只、只能买 8 只，同样会长期半仓（实测 45%）。
5. **上游东财行业接口在本环境被限流**（`RemoteDisconnected`）。改为「启动后台预热 + 磁盘缓存 7 天」，请求路径只读缓存、零等待；拿不到就降级，不编造。

---

### Phase 3：深度打磨与市场化体验（持续演进）

> **状态：✅ 已交付（核心项）**

| 任务 | 产出 | 验收状态 |
|------|------|----------|
| **P3-1** 因子鉴宝联动 | 鉴宝面板新增「🤖 军师视角」：该股在当前军师模板下的各因子原始值、截面 Z 分数、综合排名 | ✅ 已接入鉴宝弹窗 |
| **P3-2** 团队协同调仓 | 「👥 全队托管调仓」：多个托管队员共用一次因子面板，避免重复取数 | ✅ 已交付（错峰随机种子在回合制下无意义，故未做） |
| **P3-3** 高级风控 | 板块集中度上限 + 流动性门槛（日均成交额），作用于选股与下单两侧 | ✅ 单测覆盖，含「数据缺失自动降级」 |
| **P3-4** 策略复盘报告 | Markdown 复盘：绩效归因表、调仓记录逐笔、风险与说明 | ✅ 一键下载 |

**尚未做的（明确留白，不假装已做）**

- ~~**止损/止盈规则**~~ → **✅ v2.7.0 已交付**：`protectiveExitCheck` 强制离场层，每次结算（不等调仓日）检查浮亏/浮盈触线，绕过换手上限、遵守 T+1，回测同步支持并逐日检查（`tests/autoPilotProtective.test.js`）。
- ~~**事后表现打分（5/10/20 日）**~~ → **✅ v2.7.0 已交付**：`scoreRebalanceEntry` + `engine.updateAutoPilotScores`，在命中窗口的结算日收盘固化分数（调仓日志锚点 `dayIndex`/`nav` 已有），调仓日志 UI 红涨绿跌展示。
- **基准超额收益**：回测暂未接入指数基准对齐，`excessVsBench` 未实现。
- **ROE/负债/现金流/股息率因子**：这四项必须读财报数据，当前无数据源，故「质量护城河」模板仍降级为技术因子替代组。**PE/PB 已可用**（见下）。

**已纠正的判断失误（2026-12-31 二次核查）**

原文档写「基本面因子数据缺失」，实测是**错的**：腾讯行情快照本身就带市盈率与市净率（`p[39]` 市盈率 TTM、`p[46]` 市净率、`p[44]` 总市值），东财备用源对应 `f9`/`f23`/`f20`。也就是说这两项**零额外请求**就能拿到。

已修复：快照解析补 `pe`/`pb`/`mcap`/`turnoverRate`；`buildAutoPilotPlan` 把快照基本面注入因子面板的 `fundamentals` 字段。实测真实行情 302 只中 265 只有效 PE（亏损股 PE 为 0，正确排除），交叉验证茅台 23.8/8.17、招商银行 7.39/0.96、中国平安 10.34/0.98 全部符合真实量级。

修复后 6 个模板的真实数据表现：

| 模板 | 是否降级 | 实际使用因子 |
|---|---|---|
| 🚀 动量先锋 | 否 | momentum_20 / momentum_60 / turnover_20 |
| 💎 质量护城河 | **是**（需财报） | sharpe_60 / downside_risk_20 / volatility_20 |
| 📊 价值深度 | 否（**已修复**） | pe_ttm / pb |
| 🛡️ 低波稳健 | 否 | volatility_20 / downside_risk_20 / sharpe_60 |
| 🔄 均值回归 | 否 | rsi_14 / short_reversal_5 / money_flow_20 |
| ⚖️ 多因子均衡 | 否（**已修复**） | momentum_20 / pe_ttm / volatility_20 / turnover_20 |

另外修掉一个顺带发现的老 bug：东财备用源的 `amount`（成交额）原本误取 `f20`（总市值），会让流动性门槛判断完全失真；已改为 `f6`（成交额），并把 `f20` 正确用于 `mcap`。

**回测的限制**：历史财报/估值数据没有留存，所以**回测里 PE/PB 因子不可用**，价值类模板在回测中仍会降级——这是数据限制，已如实标注。

---

### Phase 4+：长期演进（无硬性截止）

| 方向 | 规划 |
|------|------|
| **新因子/新模板** | 接入基本面因子（PE/PB/ROE/负债/现金流/股息率）、另类数据（北向资金/融资融券/期权隐含波动）、高频因子 |
| **实盘信号推送** | 结合券商 API（模拟/实盘）推送调仓信号；支持多账户同步 |
| **导出剪映工程** | 复盘视频自动生成：因子热力图 + 调仓动画 + 收益归因旁白 |
| **社区策略广场** | 用户分享「我的模板」参数与回测结果；点赞/复刻/评论 |
| **多市场扩展** | 港股/美股/加密货币 universe 与因子复用 |

---

## 四、数据结构设计草案

### 4.1 `js/autoPilot.js` 核心导出

```javascript
// 军师模板定义（免费基础功能，无声望成本）
const AUTOPILOT_TEMPLATES = [
  {
    id: 'momentum',
    name: '🚀 动量先锋',
    desc: '追踪 20/60 日动量 + 成交量放大，周调仓，Top 10 等权',
    factors: [
      { name: 'momentum_20', weight: 0.5, direction: 1 },
      { name: 'momentum_60', weight: 0.3, direction: 1 },
      { name: 'turnover_20', weight: 0.2, direction: 1 }
    ],
    topN: 10,
    rebalanceFreq: 'weekly',    // weekly | monthly | signal
    weightMode: 'equal',        // equal | factor | riskParity
    maxPosition: 0.20,          // 单只上限 20%
    maxTurnover: 0.50,          // 单次调仓换手上限 50%
    minScore: 0                 // 最低综合得分门槛
  },
  {
    id: 'quality',
    name: '💎 质量护城河',
    desc: 'ROE + 低负债 + 现金流稳健，月调仓，Top 15 因子加权',
    factors: [
      { name: 'roe_ttm', weight: 0.4, direction: 1 },
      { name: 'debt_to_equity', weight: 0.3, direction: -1 },
      { name: 'ocf_to_revenue', weight: 0.3, direction: 1 }
    ],
    topN: 15,
    rebalanceFreq: 'monthly',
    weightMode: 'factor',
    maxPosition: 0.15,
    maxTurnover: 0.40,
    minScore: 0.2
  },
  {
    id: 'value',
    name: '📊 价值深度',
    desc: '低 PE/PB + 高股息率 + 现金流折现，月调仓，Top 20 因子加权',
    factors: [
      { name: 'pe_ttm', weight: 0.4, direction: -1 },
      { name: 'pb', weight: 0.3, direction: -1 },
      { name: 'dividend_yield', weight: 0.3, direction: 1 }
    ],
    topN: 20,
    rebalanceFreq: 'monthly',
    weightMode: 'factor',
    maxPosition: 0.12,
    maxTurnover: 0.35,
    minScore: 0.1
  },
  {
    id: 'lowVol',
    name: '🛡️ 低波稳健',
    desc: '低历史波动 + 低下行捕获 + 高夏普，周调仓，Top 15 风险平价',
    factors: [
      { name: 'volatility_20', weight: 0.5, direction: -1 },
      { name: 'downside_capture', weight: 0.3, direction: -1 },
      { name: 'sharpe_60', weight: 0.2, direction: 1 }
    ],
    topN: 15,
    rebalanceFreq: 'weekly',
    weightMode: 'riskParity',
    maxPosition: 0.15,
    maxTurnover: 0.30,
    minScore: 0
  },
  {
    id: 'meanReversion',
    name: '🔄 均值回归',
    desc: '短期超跌 + RSI 低位 + 资金回流，周调仓，Top 10 等权',
    factors: [
      { name: 'rsi_14', weight: 0.4, direction: -1 },
      { name: 'short_reversal_5', weight: 0.3, direction: -1 },
      { name: 'money_flow_20', weight: 0.3, direction: 1 }
    ],
    topN: 10,
    rebalanceFreq: 'weekly',
    weightMode: 'equal',
    maxPosition: 0.18,
    maxTurnover: 0.55,
    minScore: 0
  },
  {
    id: 'multiFactor',
    name: '⚖️ 多因子均衡',
    desc: '动量+质量+价值+低波 四维融合，月调仓，Top 20 因子加权',
    factors: [
      { name: 'momentum_20', weight: 0.25, direction: 1 },
      { name: 'roe_ttm', weight: 0.25, direction: 1 },
      { name: 'pe_ttm', weight: 0.2, direction: -1 },
      { name: 'volatility_20', weight: 0.15, direction: -1 },
      { name: 'turnover_20', weight: 0.15, direction: 1 }
    ],
    topN: 20,
    rebalanceFreq: 'monthly',
    weightMode: 'factor',
    maxPosition: 0.12,
    maxTurnover: 0.35,
    minScore: 0.15
  }
];

// 选股评分
function scoreUniverse(symbols, template, date, factorPanel) { ... }

// 目标权重
function buildTargetWeights(selected, template, factorPanel) { ... }

// 调仓指令
function calcRebalanceOrders(member, targetWeights, snapshot, state) { ... }

// 自动执行
function executeAutoPilot(member, state) { ... }

// 回测
function autoPilotBacktest(template, universe, start, end, opts) { ... }
```

### 4.2 `state.members[i].autoPilot` 字段

```javascript
autoPilot: {
  enabled: false,           // 是否开启
  templateId: 'momentum',   // 军师模板
  customParams: {},         // 玩家微调参数（±20% 范围，白名单字段）
  lastRebalanceDay: -1,     // 上次调仓时的累计结算日数（-1 = 从未调仓）
  lastRebalanceDate: '',    // 上次调仓日期（YYYY-MM-DD）
  status: 'idle',           // idle | armed | paused | stopped
  lastReport: null,         // 最近一次调仓说明书（含 factorSnapshot 因子快照）
  totalTrades: 0,           // 累计自动成交笔数
  totalTurnover: 0,         // 累计换手率
  rebalanceCount: 0,        // 累计调仓次数
  myTemplates: [],          // 用户保存的自定义模板（预留）
  history: [],              // 调仓日志时间线（新的在前，上限 30 条；轻量字段，不含 factorSnapshot）
  risk: {                   // 高级风控
    maxSectorWeight: 0.4,   // 单一板块权重上限（0~1）
    minAvgAmount: 0         // 日均成交额门槛（元），0 = 不启用
  },
  stats: {                  // 自动驾驶累计绩效（贡献归因用）
    realized: 0,            // 已实现盈亏（含卖出费用）
    wins: 0,                // 盈利卖出次数
    losses: 0,              // 亏损卖出次数
    tradedValue: 0,         // 累计成交金额
    fees: 0                 // 累计手续费
  }
}
```

**存档体积**：30 条调仓历史约 23.5 KB（刻意不在历史里重复存 `factorSnapshot`，否则会膨胀数百 KB）。

### 4.3 调仓说明书（`lastReport` 结构）

```javascript
{
  date: '2026-12-25',
  template: 'momentum',
  universe: 'hs300',
  factorSnapshot: {          // 当日因子截面 Top20
    '600519': { momentum_20: 2.3, momentum_60: 1.8, turnover_20: 1.2, score: 1.95, rank: 1 },
    ...
  },
  selected: ['600519', '000858', ...],
  targetWeights: { '600519': 0.10, '000858': 0.10, ... },
  orders: [
    { code: '600519', side: 'buy', lots: 20, reason: '动量排名第1，目标权重 10%' },
    { code: '600036', side: 'sell', lots: 15, reason: '跌出 Top10，清仓' }
  ],
  turnover: 0.35,
  cashBefore: 123456,
  cashAfter: 23456,
  expectedCost: 5678
}
```

---

## 五、接口复用与新增清单

| 接口 | 用途 | 复用/新增 |
|------|------|-----------|
| `/api/constituents?index=hs300\|zz500\|kc100...` | 获取成分股池 | 复用（已有） |
| `/api/history?code=...&limit=250` | 批量取 K 线计算因子 | 复用（已有） |
| `/api/indicators?code=...&limit=250` | 单标的技术指标 | 复用（已有） |
| `POST /api/factors` | **横截面因子批量计算**（新增） | **新增**：`{symbols[], factors[], date}` → `{symbol: {factor: value}}` |
| `/api/universe` | 沪深300 名单缓存 | 复用（已有） |
| `GET /api/calendar?from=...&to=...` | 交易日历（回测用） | 复用（已有） |
| `GET /api/fundamentals?symbols[]=...&fields=pe,pb,roe...` | 基本面因子数据（Phase 1+） | **新增/复用**：Phase 0 暂不依赖，MVP 仅技术因子 |

---

## 六、风险与对策

| 风险 | 影响 | 对策 |
|------|------|------|
| **因子计算时效** | 跨截面 300 只×10 因子若实时算会超时 | 服务端 `/api/factors` 仅在调仓日（周一/月初）触发计算，结果缓存 24h；前端回测走本地 `js/indicators.js` 向量化 |
| **调仓冲撞手动交易** | 玩家同天手动买卖与自动调仓冲突 | `executeAutoPilot` 在 `settleDay` **前**运行（盘前预留指令），手动交易在盘中；调仓说明书标注「预留指令」，结算时按收盘价成交 |
| **数据缺失导致选股偏差** | 停牌/退市/新股因子无效 | `scoreUniverse` 自动剔除：最新收盘价为 0、上市<60天、ST/*ST、涨跌停连板>3天 |
| **过拟合模板** | 玩家信任回测好看的模板实盘亏损 | 回测面板强制显示「样本外区间」（最近 3 个月）表现；模板默认参数锁死，仅允许微调 ±20% |
| **策略有效性衰减** | 单一因子长期可能失效 | 多因子融合模板 + 定期回测复盘 + 样本外表现监控；模板参数每季度复盘微调 |

---

## 七、验收清单（Definition of Done）

> 状态：以下条目在 v2.3 ~ v2.6 已全部核对。未打勾的 3 项是**明确未做**的部分，原因写在后面。

### 代码质量
- [x] `js/autoPilot.js`、`js/factors.js` 通过 `node --check`（全部 16 个 JS 文件均通过）
- [x] `tests/autoPilot.test.js` 104 例全绿（目标 ≥20）；另 `factors` 69、`backtest` 53、`engine` 18、`ui` 14、`uiSmoke` 40、`factor_parity` 36
- [x] 服务端 `/api/factors` 端到端实测通过：10 只 × 9 因子 5s、零错误、同参数二次请求 2ms（缓存命中）
- [x] 跨语言一致性：`tests/factor_parity.py` 逐项比对 JS 与 Python 的 36 个因子组合（容差 1e-6）

### 功能完整性
- [x] 6 个内置军师模板可选、可回测、可应用到队员（**免费基础功能，无声望成本/抽取/顾问费**）
- [x] 托管开关 → 结算前自动调仓 → 写入交易流水 → 生成调仓说明书 → 战报显示贡献
- [x] 回测面板：多模板（最多 3 个）并排对比、换手率/最大回撤/夏普/胜率/费用全维度
- [x] 模板参数微调面板（±20% 截断，核心逻辑字段拒绝修改）
- [x] 旧存档平滑迁移，`autoPilot` 字段自动补齐且幂等
- [x] 调仓日志时间线（上限 30 条，可回看因子入选与逐笔成交）
- [x] 策略复盘报告导出（Markdown）
- [x] 鉴宝联动「军师视角」因子面板
- [ ] **样本外区间单列 / 基准超额收益**：未做。回测目前只给绝对收益，`excessVsBench` 未实现
- [ ] **调仓事后 5/10/20 日表现打分**：未做。日志已存因子与成交，但缺净值快照做跨日回看

### 体验指标
- [x] 本地回测：40 只 × 121 交易日 < 1s（服务端因子侧 80 只 5 分钟缓存，单批 5s / 二次 2ms）
- [x] 调仓指令生成：纯内存规划，毫秒级；因子取数走异步 + 进度浮层，不阻塞主线程
- [x] 离线演示模式可跑通自动驾驶：用确定性合成 K 线，并明确提示「非真实行情」
- [ ] **300 只 × 10 因子 < 3s**：未达到，也不可能达到——腾讯 K 线全局限速 5 req/s，300 只单标的 K 线最少 60s。因此改为**服务端分页出原始值、前端合并做截面**，配合 5 分钟缓存；全市场调仓由前端分页，不做一次性全量。

### 发布项
- [x] `index.html` 资源 `?v=2.9`、`sw.js` cache `battlestock-v2.9`
- [x] `README.md` 新增「🤖 军师自动驾驶」玩法章节 + v2.6 版本亮点
- [x] `DEVLOG.md` 记录 v2.3.0 / v2.4.0 / v2.5.0 / v2.6.0 四篇（含决策与踩坑）
- [x] `PLAN.md` 里程碑、架构图、数据源优先级表、验证清单同步
- [x] `CONTRIBUTING.md` 验证清单与项目结构同步
- [x] `docs/roadmap/ROADMAP.md` 补 v2.3~v2.6 已完成记录
- [ ] **`CHANGELOG.md`**：仓库本身没有这个文件（历史上的发版说明放在 `docs/releases/`）。改为在 `docs/releases/` 补 v2.6.0 说明

---

## 八、里程碑时间表（持续迭代至完工）

| 阶段 | 核心交付 | 备注 |
|------|----------|------|
| Phase 0 | 因子库扩充、股票池服务、/api/factors 接口 | 基础设施，优先交付 |
| Phase 1 | 6大军师模板、选股引擎、调仓执行、自动驾驶开关 | 核心 MVP，免费基础功能 |
| Phase 2 | 回测引擎、回测面板、历史复盘、模板微调面板 | 验证闭环 |
| Phase 3 | 因子鉴宝联动、团队协同调仓、高级风控、策略复盘报告 | 深度打磨 |
| Phase 4+ | 持续迭代：新因子/新模板/实盘信号/多账户/导出剪映工程 | 长期演进，无硬性截止 |

---

## 九、当前状态与后续（Phase 0~3 已交付，2026-12-31）

### 已落地的决策

1. **因子数据源**：技术因子全本地计算；**PE/PB 直接取自行情快照**（腾讯 `p[39]`/`p[46]`，零额外请求）。
   ~~原计划接入 `/api/fundamentals`~~ → 实测发现不必新建接口，快照里就有。
2. **调仓触发时机**：结算前生成指令、按收盘价计账；回测里则是「收盘确认 → 次日开盘成交」。
3. **军师定价**：免费基础功能，无声望成本 / 抽取 / 顾问费。
4. **持续迭代**：Phase 0~3 已交付；Phase 4+ 为长期演进方向。

### 下一步可选增强（按性价比排序）

> 2026-12-31 更新：原 P1 两项（价格止损/止盈、事后 5/10/20 日表现打分）已在 **v2.7.0** 交付，从下表移除。

| 优先级 | 事项 | 现状 | 为什么值得做 |
|---|---|---|---|
| P2 | **ROE / 负债 / 现金流 / 股息率因子** | 未做。需财报数据源 | 让「质量护城河」模板真正可用（目前唯一仍降级的模板） |
| P2 | **回测基准超额收益 + 滑点建模** | 未做（`excessVsBench` 未实现） | 现在只有绝对收益，无法判断「是否真的跑赢大盘」 |
| P3 | **补齐剩余约 2% 标的行业** | 主要是部分创业板 | 让板块风控覆盖面更完整（当前对缺失项自动跳过） |
| P3 | **CDP 真实浏览器点击回归** | 目前是 DOM 桩，非真实浏览器 | 现有 40 项 UI 冒烟已能捕获接线错误，CDP 属锦上添花 |

---

> **结论**：Phase 0~3 全部交付并通过验收（377 项断言全绿），功能可运行、可回测、可归因、可复盘。上表是**继续打磨**的方向，不是「未完成所以不能用」。
