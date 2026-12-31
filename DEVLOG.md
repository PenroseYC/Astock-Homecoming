# 开发日志 · Astock-Homecoming

> 记录从 0 到当前版本的演进、关键决策、踩坑与验证结果。
> **当前版本：v3.0.3**（2026-12-31）· 测试矩阵 12 套件全绿 · 后续路线见 `PLAN.md`

## 版本索引

| 版本 | 日期 | 主题 |
|---|---|---|
| 阶段一~六（奠基） | 2026-12-30 前 | 真实A股架构 / 金十快讯 / 腾讯源 / RPG组合查看器 / 稳定性 / 独立Web端 |
| v1.0 纯净版 | 12-30 | 首个可发布版本（commit `f35836f`） |
| v1.1.0 | 12-30 | 实时指数看板 / 全市场搜索 / 快捷仓位 / 500级养成 / 存档本地化 |
| v1.1.x + v1.2 | 12-30 | 速赢包（K线/CI/分享卡）+ 战术分析（雷达/鉴宝/魔王轮换/音效/成就27） |
| v1.3 | 12-30 | 策略卡牌 / 侦察兵 / i18n / PWA / 名人堂 |
| v2.0 | 12-30 | 板块魔王团本 / 装备稀有度 / 时光回放 |
| 修复轮次 | 12-30 | 渲染崩溃 / 布局重排 / 池子扩容36→302 / 立绘 / SW缓存 / 侦察兵免费化 / 红涨绿跌 / 指标容灾 |
| v2.2 / v2.2.1 | 12-30 | 每日登录 / 团队血量战斗 / 旧倍率恢复 / 14日休整 / GitHub 发布 |
| v2.3.0 | 12-31 | **军师自动驾驶**（因子选股 + 自动调仓） |
| v2.4.0 | 12-31 | 军师回测 / 归因 / 复盘 / 板块封顶修正 |
| v2.5.0 | 12-31 | 基本面因子（PE/PB）接入 |
| v2.6.0 | 12-31 | 数据源整改（搜索/行业切腾讯+新浪，东财纯兜底） |
| v2.7.0 | 12-31 | 军师强制离场（止损/止盈）+ 调仓事后打分 |
| v2.8.0 | 12-31 | 登录弹窗 / 回测基准超额 / 滑点建模 |
| v2.9.0 | 12-31 | 战报回顾 + 魔王阶段日程 |
| v3.0.0 | 12-31 | 收官：装备槽 / 连胜天赋 / 战术预设 / else-if 链断裂修复 / CDP 冒烟 |
| v3.0.1 | 12-31 | 全局错误兜底 + 前端缓存上限 |
| v3.0.2 | 12-31 | 存档瘦身 + 服务端缓存治理 + 本机访问安全白名单 |
| **v3.0.3** | 12-31 | **军师 universe 接缝回归修复**（v3.0.2 引入）+ 全版本接缝审计 |
| **v3.0.4** | 12-31 | **项目更名「打倒A股大魔王」→ Astock-Homecoming**（与仓库名对齐） |
| **v3.0.5** | 12-31 | **盘中实时涨跌气泡**：行情刷新即弹，队员=组合涨跌幅、魔王=指数涨跌幅 |
| **v3.0.6** | 12-31 | **外科手术式刷新**：内容未变的区块跳过重绘，解决整页抖动/选股滚动被打断 |

---

## 阶段一：v2 真实 A 股数据架构（已完成）

**目标**：把《我叫MT》式团本 RPG 与真实 A 股行情绑定，队员即独立 100 万基金账户，净值即总战斗力。

- 设计并落地 `js/data.js`：36 只真实 A 股（主板/科创板/创业板）、6 个职业模板、2 个指数魔王、3 个公会计策、8 项成就；`CONFIG` 集中管理经济参数。
- 新增 `server.py` 本地 Python 代理：浏览器直连行情接口会遇到 CORS，代理只做只读 GET 转发 + CORS 头 + 短缓存，不碰 cookie/账户。
- 新增 `js/market.js`：实时本地代理与离线 `generateDemoSnapshot` 双数据源，代理不可用时可无痛回退演示模式。
- 新增 `js/engine.js` 纯规则引擎：独立账户、净值映射（`1.0000 = 100万`）、100 股/手、真实交易日 T+1、佣金万 2.5 最低 5 元、卖出印花税 0.05%、涨跌停限制、跑赢输出/跑输扣净值战损、清盘与重募、周目推进、localStorage 存档。
- 完成 `index.html` / `css/style.css` / `js/ui.js` / `js/main.js` 的卡通网游风三栏界面与 20 秒行情轮询，以及 `tests/engine.test.js`（6 项自检）。

**踩坑与修复**：
1. `clamp()` 漏定义 → 在 `js/ui.js` 补齐。
2. `#btn-settle` 缺少 `data-act="settle"` → 补上事件委托属性。
3. `pick-stock` 读取了错误的属性名 → 统一改用 `data-code`。
4. 复选框 `change` 与 `click` 双重触发导致勾选抖动 → `active-toggle` 只在 `change` 处理。
5. `market.js` 需同时支持浏览器全局与 Node `require` → 补 UMD 导出。
6. `main.js` 初始化未调用 `saveRun`、轮询状态不同步 → 启动时立即存档并统一 `refreshSnapshot`。

**验证**：`node --check` 全部通过；`node tests/engine.test.js` 6/6 通过；浏览器冒烟完成「招募 → 买入 → 结算 → 下一交易日 → 图鉴」闭环。

## 阶段二：金十频道快讯（MCP 实时资讯，已完成）

**目标**：按用户提供的金十 MCP 配置，把实时新闻接入游戏左侧「频道快讯」，而非静态假数据。

- 新增 `jin10_mcp.py`：Streamable HTTP 客户端，完整实现 `initialize` → `notifications/initialized` → `tools/call`，兼容 `MCP-Session-Id` 与 `text/event-stream` SSE 分帧解析。
- `server.py` 新增 `/api/news?kind=flash|news|search_news|search_flash&keyword=&cursor=&limit=8`，60/180 秒缓存；密钥读取本地 `config.local.json` 或 `JIN10_API_KEY`，**绝不返回给浏览器**；`.gitignore` 排除本地密钥与缓存。
- `js/ui.js` 新增四标签切换、关键词搜索、加载更多、原文链接、板块线索标签；`css/style.css` 新增 `.news-*` 样式。
- 实测 MCP：`list_flash` 20 条、`list_news` 20 条、`search_news('A股')` 10 条；代理 `/api/news` 各分支与非法 kind 均正常。

## 阶段三：腾讯行情源切换（已完成）

**需求**：用户提出「股票源可以使用腾讯源是否更加稳定，可以不做实时读取，最多延长 5min」。

- 实测 `https://qt.gtimg.cn/q=...`（GBK，`~` 分隔，88 字段，快照带 `yyyyMMddHHmmss`）与 `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get`（UTF-8，前复权 `qfqday` / 指数 `day`）在本环境均 HTTP 200。
- `server.py` 主源改为腾讯证券，统一 **300 秒缓存**，保留东方财富接口作为自动回退；`/api/health` 与 `/api/market` 标注 `source: tencent-real-time`、`provider`、`cacheTtlSec`、`quoteTime`。
- **关键修复**：腾讯快照的 `000001` 同时存在 `sh000001`（上证指数）与 `sz000001`（平安银行）。最初用纯 6 位代码作键导致上证指数被平安银行覆盖（指数价格变成 12.14）。改为以带市场前缀的符号 `sh/sz + code` 作键，指数与个股彻底隔离；历史 K 线日历也改为升序返回。
- **验证**：启动真实代理后 `/api/market` 返回 `tencent-real-time`、36 只个股、上证 `3562.50 (+0.25%)`、科创50 `1216.62 (+0.38%)`，平安银行 `000001` 为 `12.14`，`/api/history`、`/api/news` 均正常。

## 阶段四：从 RPG 扩展为「伪装成 RPG 的股票组合查看器」（已完成）

**需求**：「招募队员允许对姓名进行重命名，其本质就是一个伪装成RPG游戏的股票组合查看器，尽可能丰富机制」。

### 引擎层（`js/engine.js` + `js/data.js`）
- **重命名**：`renameMember`，1~14 字、过滤控制字符与尖括号，同步改写 `history[].rows` 与 `trades[]` 中的显示名。
- **养成**：等级 Lv.1~10、经验（出战 +10 / 全胜 +8 / 暴击 +5）、每级输出 +2% / 战损 -1%、随等级与战力晋升 5 档称号。
- **队员姿态**：满仓突击 / 攻守均衡 / 风控守势，分别作用于输出与战损乘区。
- **阵型与站位**：均衡阵 / 锋矢阵（按战力排序前 2 位主攻）/ 铁桶阵。
- **队长**：出战队长输出 +10%；队长清盘或下阵后自动移交给首位出战队员。
- **羁绊与套装**：同职业、三职业、满编、跨队员板块共振；单人同板块 2 件套 / 3 件套；金十快讯热点板块命中持仓输出 +6%。
- **公会科技**：投研部（输出）、风控部（减战损）、交易通道（手续费折扣），各 3 级，声望递增消耗。
- **魔王阶段**：血量 ≤50% 狂暴、≤25% 终局，攻防乘区递增，战报逐场标注阶段。
- **组合查看器**：`portfolioAnalytics`（全团资产、折算总战力、合并持仓、板块暴露、净值 vs 双指数曲线、胜率、最大回撤、手续费）、`exportCSV`（持仓 / 流水两种 CSV，带 BOM）、全团 `trades[]` 账本、每个队员的胜率/连胜/累计输出/峰值回撤统计。
- **兼容**：`migrateState` 为旧 v2 存档补齐所有新字段；计策扩充到 5 种、成就扩充到 15 项。

### 界面层（`index.html` / `js/ui.js` / `css/style.css` / `js/main.js`）
- 队员卡新增 ✏️ 重命名按钮、等级/称号/姿态/胜率/连胜/输出/经验条、👑 队长任命按钮。
- 新增 `#guild-slot`：阵型选择、快讯热点板块按钮（点击可筛选股票池）、三项公会科技升级。
- 交易台新增姿态切换条；战报新增阵型羁绊区、魔王阶段、等级提升与套装标记。
- 新增「📊 组合总览」弹窗：6 项汇总指标、SVG 收益曲线、板块暴露条、全团合并持仓、最近流水、双 CSV 导出。
- 花名册上方新增仓位比例与前五大板块暴露；`main.js` 在新闻刷新时自动调用 `setHotSectors` 联动热点加成。
- 图鉴补充全部新机制说明。

### 踩坑与修复
1. `migrateState` 中 `Object.assign({默认值}, m)` 写反了方向（会覆盖真实值）→ 改为逐项判空补默认。
2. `investRet` 在结算循环作用域外不可见 → 改用 `row.investRet`。
3. 阵型虽生效但未出现在 `synergies` 列表 → 把阵型加成作为首条羁绊展示。
4. 手续费科技测试用固定 `100000` 对比实际应缴佣金（实际按股价×100 股）→ 改为按真实成交额比对。
5. `portfolioAnalytics` / `exportCSV` 最初把表头写进 `rows = [[], []]` 导致多出空行 → 改为 `rows = []`。

### 验证
- 语法与单测：`node --check`（5 个 JS）+ `python -m py_compile`（2 个 PY）+ `node tests/engine.test.js`，**9/9 自检通过**（含新机制、CSV、旧存档迁移与手续费折扣）。
- 浏览器冒烟（真实 DOM 点击）：招募 → 重命名 → 姿态切换 → 阵型 → 科技 → 队长 → 买入 → 组合总览弹窗 → 战报结算（羁绊区、经验 +10），全部通过；控制台仅剩应用内预览环境的 CSP 拦截（`connect-src 'self'` 禁止 `file://` 连接 `127.0.0.1:8765`），真实 Chrome/Edge 打开不受影响。
- 代理端到端：腾讯主源行情、历史 K 线、金十快讯均正常返回。

## 阶段五：稳定性与组合深度增强（P0+P1，已完成）

**目标**：按 PLAN.md 的 P0/P1 路线补齐行情可观测性、异常分级、磁盘缓存与组合分析深度。

- **代理磁盘缓存**：`server.py` 新增 `_disk_read/_disk_write`，把腾讯/东财快照与 K 线结果落盘到 `data/cache`（30 分钟 TTL），进程重启后冷启动更快、上游抖动时仍能返回最近数据。
- **行情健康面板**：`/api/health` 返回 `quote` 与 `news` 两个子状态（state/detail/checkedAt/provider/fallback/quoteTime/snapshotAgeSec），`/api/market` 增加 30 秒进程内缓存并回传 `snapshotAgeSec`/`snapshotCached`；前端 HUD 下方新增 `health-bar` 实时展示主源/备用源、快讯状态、数据年龄与缓存剩余。
- **异常分级**：区分「腾讯主源正常 / 腾讯回退东财 / 金十未配置 / 金十请求失败 / 上游不可达」，`fetch_news` 失败时写入 `NEWS_STATUS`，启动时检测 `jin10.api_key()` 未配置则提示但不阻塞行情。
- **风控提醒**：`engine.js` 新增 `riskAlerts`，按单票权重 ≥30%、单板块暴露 ≥45%、现金占比异常、队员净值逼近 0.7000 清盘线、个股浮亏 ≤-15% 输出分级提示（仅提示，不自动交易）。
- **绩效归因**：`attributionAnalytics` 按队员输出账户涨幅、对应指数基准（主板股 vs 科创/创业板股）与超额收益，并列出持仓板块与累计输出。
- **快照导入导出**：`exportSnapshot`/`importSnapshot` 支持完整存档 JSON 的导出与导入，含 `app`/`version` 校验与坏档保护；UI 在组合总览底部新增「导出存档 JSON / 导入存档」按钮。
- **曲线切换**：组合总览曲线支持「平均战力净值 / 账户净值均值 / 上证指数 / 科创50 / 单队员净值」切换，单队员曲线按 `memberCurves` 逐成员生成。

**验证**：
- `node --check`（6 个 JS）+ `python -m py_compile`（2 个 PY）+ `node tests/engine.test.js`，**11/11 自检通过**（新增风控提醒、快照导入导出、绩效归因 3 项）。
- 代理实测：`/api/health` 返回 `quote.state=ok / provider=tencent / snapshotAgeSec=3`；`/api/market` 返回 `tencent-real-time`、`tradeDate=2026-12-29`、`quoteTime=20261229161427`。

## 阶段六：独立 Web 端与代码管理（已完成）

**目标**：把项目从「本地 `index.html` + `server.py` 分离」改造为可直接部署的独立 Web 应用，并初始化 Git 仓库规范。

- **统一入口**：`server.py` 现在同时提供静态文件服务与 `/api/*` 路由，浏览器访问 `http://127.0.0.1:8765/` 即可，无需再单独打开 `index.html`；同时保留 `/api/xxx` 与 `/xxx` 两种路径兼容。
- **前端路径修正**：`index.html` 中 CSS/JS 改为 `./` 相对路径；`js/market.js` 的 `baseUrl` 默认取 `location.origin + '/api'`，`file://` 或独立部署时可通过 `?api=` 或 `localStorage('battlestock_api')` 覆盖；`js/portraits.js` 的立绘路径改为基于 `document.currentScript.src` 解析，支持子路径部署。
- **部署脚本**：新增 `start.bat`（Windows）、`start.sh`（Linux/macOS）、`Dockerfile`、`docker-compose.yml`。
- **代码管理**：`git init` + `.gitignore`（排除 `config.local.json`、`data/cache`、`__pycache__`、`node_modules`）+ `.gitattributes`（统一 LF，`.bat` 用 CRLF）+ `LICENSE`（MIT）+ `CONTRIBUTING.md` + `config.local.json.example`。
- **README 重构**：新增徽章、三种启动方式、GitHub Pages/VPS/Docker 部署说明、环境变量表。

**验证**：
- `node --check`（6 个 JS）+ `python -m py_compile`（2 个 PY）+ `node tests/engine.test.js` **11/11 通过**。
- 启动 `python server.py 8766` 实测：`/` 返回 `index.html`、`/api/health` 与 `/health` 均 200、`/css/style.css` 与 `/js/engine.js` MIME 正确、`/api/market` 返回腾讯行情。
- `git check-ignore` 确认 `config.local.json`、`data/cache`、`__pycache__` 均被排除；首次 commit `56fa7cb` 共 24 个文件。

## 【历史快照 · v2.0 时代】当前状态

已完成一个**可独立部署的 Web 端**（静态托管 + API 代理）、**Git 仓库初始化**与**完整文档**。后续路线见 `PLAN.md`（P2 RPG 机制丰富化、P3 工程化）。

## 2026-12-30 · v1.1.0（纯净版发布）

**本次阶段：v1.1.0 交互与养成大版本**
1. **实时指数看板**：顶栏新增上证指数/科创50 实时 chip（价格+涨跌额+涨跌幅，红绿分色）；K线黑山双魔王卡新增 `.index-quote` 行情条（含报价时间），原 tag 改为「今日结算基准」。
2. **全市场股票池**：server 新增 `/api/search`（东财 suggest，沪深主板/科创/创业板全 A 股，过滤 ST/退市/北交所）与 `/api/quotes`（自定义股批量行情）；东财行业 f100 → 游戏 11 板块映射（未命中保留原行业名）。前端新增自选股注册表（`state.extraStocks` 随存档持久化）、全市场搜索 UI、⭐自选标记、行业列。
3. **交易体验**：搜索框移至买入表单上方；输入防抖 300ms + IME 组字冻结（composition 期间不重绘）；回车选第一条结果；快捷仓位按钮（全仓/半仓/1/3仓/1/4仓，自动算手数含佣金校验）；卖出侧新增半仓按钮。
4. **行情刷新不打断输入**：render() 焦点感知——焦点在输入框/下拉框时跳过行情重绘；IME 组字期间冻结并暂存状态（`pendingRenderState`），compositionend 后补渲染；搜索框重绘后归还焦点与光标。
5. **行情反应动画系统**：价格签名变化时触发——队员按当日盈亏分三档（bounce/shake + 绿/红光晕，±5% 金色爆发/地震滤镜），魔王按指数涨跌分 hurt/smug 三档；台词气泡（ member 12 组 / boss 6 组台词汇）2.6s 淡出；可选 PNG 特效层 `assets/fx/`（js/fx.js 加载器，缺失自动退回 CSS）。
6. **服务端缓存修复**：磁盘缓存从「常规数据源」降级为「上游失败兜底」（原来磁盘 30min 缓存命中即返回，压死实时性，实测报价落后 19 分钟）；行情 TTL 300s → 60s。
7. **存档本地化**：新增 `GET/POST /api/save`，存档权威副本写 `data/save.json`（原子写、10MB 上限）；localStorage 降级为启动缓存，旧档自动迁移；engine 新增 `hydrate()`。
8. **等级系统扩容（娱乐向）**：上限 10 → 500 级；经验曲线软上限（前 50 级线性、之后固定 1250 XP/级，全程约 59.3 万 XP）；成长收益递减（输出趋近 +30%、承伤 -15% 封顶）；天赋点每 5 级 1 点（满级 100 点）；称号 5 阶 → 26 阶（每 20 级，带图标与 8 档 tier 分色徽章）；出战保底 10 XP（xpDailyBase）。
**验证**：`node --check` 全部通过；`node tests/engine.test.js` 11/11 通过；`/api/search`（茅台/科创）、`/api/quotes`（600519/688981/300750/002410）、`/api/save` GET/POST 回环实测正常；腾讯直连报价时间推进验证（14:52:12 → 14:53:18）。

## 2026-12-30 · v1.1.x 速赢包 + v1.2 战术分析（已完成）

**本次阶段：速赢包 Q1-Q3 + v1.2 A1-A6 全量落地**

### 速赢包
1. **Q1 个股K线图**：新增 `js/indicators.js`（RSI/MACD/ADX/BOLL/ATR/量比纯函数模块）+ `js/kline.js`（SVG 蜡烛图+量柱+MA5/20）；`market.js` 加 `fetchKlines`/`fetchIndicators` 10min 缓存；交易台股票池每行加 📈 按钮 + 买入表单上方 K 线面板；离线演示优雅降级。
2. **Q2 CI**：`.github/workflows/ci.yml`（node --check 全 JS + py_compile + engine/indicators 双测试 + gitleaks 密钥扫描）；README 加 CI 徽章。
3. **Q3 战报分享卡**：新增 `js/share.js`，Canvas 1024×576 深色战报卡（双魔王血条对比 + 队员立绘 + TOP1 输出 + 金句 + 仓库水印），结算弹窗一键下载 PNG。

### v1.2 战术分析
4. **A1 战术雷达**：`server.py` 新增 `/api/indicators?code=`（numpy 实现六指标，返回 latest + 30 根序列）；前端 SVG 六边形雷达图 + 六维指标表；服务端不可用时 `fetchIndicatorsLocal` 用 js/indicators.js 本地降级。
5. **A2 鉴宝报告**：交易台 🔍 按钮 → 五维体检卡（趋势/动量/位置/烈度/兵力 → S/A/B/C/D 评级 + 建议仓位）；战斗联动——RSI<30 买入的仓位 `lot.blessing` 次日输出 +1.5%/只（上限3），D级持仓 `lot.grade` 承伤 +0.8%/只（上限3）；`engine.test.js` 新增平衡用例（输出≤基线×1.15）。
6. **A3 魔王轮换**：`data.js` BOSSES 扩到 5 名（新增中证1000「千军千魔」/创业板指「创指狂徒」/沪深300「白马重骑」）；`server.py` INDEX_SECIDS 补 3 个指数；`engine.js` `pickWeeklyBosses` 按 ISO 周种子随机选 2 名值守（同周同魔王），机制差异化（中小票联动/早狂暴/红利减免）；旧存档 `activeBosses` 缺失时默认经典双魔王。
7. **A4 阶段立绘**：`portraits.js` 新增 `BOSS_PHASE_FILES`（狂暴/终局），`ui.js` 按血量比例选图，缺失自动回退基础立绘。
8. **A5 音效+走势线**：新增 `js/sfx.js`（Web Audio 合成买入/卖出/暴击/升级/魔王受伤/胜负音效，无素材）；持仓浮盈列 hover 显示 20 日迷你 sparkline；设置加 🔊 静音开关（localStorage）。
9. **A6 成就扩充**：成就从 17 → 27 项，新增千股斩（50只不同股票）/鉴宝宗师（S级×10）/抄底猎手（RSI<30盈利卖出×5）/驭风者（7日正收益）/四面楚歌（4魔王）/铁公鸡（手续费<100通关）/百战老兵（Lv100）/三百年道行（Lv300）/千万身家（1000万）/七连阳（7连胜）。

**验证**：`node --check` 全部通过；`node tests/engine.test.js` 12/12 通过（新增 A2 平衡用例）；`node tests/indicators.test.js` 15/15 通过；`/api/indicators` 实测茅台返回 RSI 69.95 / ADX 47.94 / ATR% 1.89 / 量比 1.70。

## 2026-12-30 · v1.3 社交与可达性（已完成）

**本次阶段：S1-S5 全量落地**

1. **S1 策略卡牌回测沙盘**：新增 `js/strategies.js`（4 张经典策略卡：海龟突破/双均线/RSI回摆/ATR吊灯，纯函数信号生成 + 净值回测模拟）；军师卡槽 UI（30声望解锁，装备/卸下/换卡）；`compareWithStrategist` 对比成员净值 vs 军师净值；`tests/strategies.test.js` 13 用例全绿。
2. **S2 公会侦察兵**：全市场信号扫描（基础池36只+自选股，并发8批拉指标）；三重信号筛选（金叉≤3日 + 量比>1.5 + 布林破轨>0.85）+ 评分排序；5声望消耗 + 30分钟缓存；点击矿脉直接跳转该股买入界面。
3. **S3 英文界面**：新增 `js/i18n.js`（中英字典 ~200 条，T() 插值 + data-i18n 静态替换）；顶栏 🌐 切换按钮；localStorage 持久化；数字/日期用 Intl 格式化。
4. **S4 PWA + 移动端**：`manifest.json` + `sw.js`（静态资源缓存优先，API 不缓存，断网兜底 index.html）；移动端断点优化（按钮≥44px、表格横向滚动、面板单列、触控友好）。
5. **S5 赛季名人堂**：名人堂面板（当前挑战 + 历史最佳对比）；Canvas 800×400 战绩卡 PNG 导出（章节/天数/总输出/存活队员/称号墙/仓库水印）。

**验证**：`node --check` 全部通过；`node tests/engine.test.js` 12/12 + `tests/strategies.test.js` 13/13 + `tests/indicators.test.js` 15/15 全绿。

## 2026-12-30 · v2.0 大版本（已完成）

**本次阶段：B1-B3 全量落地**

1. **B1 板块魔王团本**：`data.js` 新增 `SECTOR_BOSSES` 12 大板块魔王（白酒醉卧沙场/芯片纳米暴君/新能源锂海狂潮/银行金库巨兽/券商佣兵统帅/医药神农毒娘/消费烟火霸主/红利长青树王/AI算力算力魔神/软件代码帝王/中特估国资守护神/金融资本巨鳄），每名带差异化机制描述；`server.py` 新增 `/api/sectors`（板块指数=成分股等权平均涨跌，规避东财板块接口不稳定）；`engine.js` 每章随机 1 名板块魔王（固定周种子，已通关的排除），结算时全团按板块超额收益输出/承伤，通关掉落「板块圣物」——持有对应板块股票时全团输出永久 +5%；集齐 12 圣物解锁隐藏周目「万剑归宗」；UI 板块魔王卡（血条+成分股今日涨跌+圣物列表）。
2. **B2 装备稀有度**：`RARITY_TIERS` 五阶（白凡铁/绿精工/蓝秘银/紫史诗/金传说）按成交额映射（无市值接口用成交额近似）；持仓表加品阶色点列；品阶加成：输出 +0~3%，紫金装波动代价每只 +1% 承伤（上限 10%）。
3. **B3 时光回放**：`engine.js` 新增 `createReplay/replayBuy/replaySell/replayNav` 纯函数迷你周目（与主存档完全隔离）；UI ⏳时光本弹窗——任意股票近 20 个交易日独立回测，按日推进/买入/卖出，实时显示净值/累计收益/最大回撤/交易记录；入口加在顶部动作行。

**验证**：`node --check` 全部通过；`node tests/engine.test.js` 12/12 + `tests/strategies.test.js` 13/13 + `tests/indicators.test.js` 15/15 全绿；`/api/sectors?sector=消费` 实测返回 `{chgPct: 1.38, price: 367.3, members: 5}`。

## 【历史快照 · v2.0】全部路线图完成 · 最终状态（2026-12-30）

- **速赢包**：Q1 K线图 / Q2 CI / Q3 分享卡 ✅
- **v1.2**：A1 战术雷达 / A2 鉴宝 / A3 魔王轮换 / A4 阶段立绘 / A5 音效+走势线 / A6 成就27项 ✅
- **v1.3**：S1 策略卡牌 / S2 侦察兵 / S3 i18n / S4 PWA / S5 名人堂 ✅
- **v2.0**：B1 板块团本 / B2 装备稀有度 / B3 时光回放 ✅

**测试矩阵**：`engine.test.js` 12 用例 + `strategies.test.js` 13 用例 + `indicators.test.js` 15 用例 = **40 用例全绿**。
**新增文件**：`js/indicators.js`、`js/kline.js`、`js/share.js`、`js/sfx.js`、`js/i18n.js`、`js/strategies.js`、`manifest.json`、`sw.js`、`.github/workflows/ci.yml`、`tests/indicators.test.js`、`tests/strategies.test.js`。
**server 新增接口**：`/api/indicators`（六指标）、`/api/sectors`（板块聚合指数）。

## 2026-12-30 · 路线图后修复与体验优化（已完成，已提交）

**本次阶段：稳定性修复 + 布局重排 + 股票池扩容**

1. **渲染崩溃修复**（`185faae`）：`portraits.js` 的 `HUES` 数组在 A4 阶段立绘改造中被误删 → `render()` 画魔王卡时抛 `ReferenceError: HUES is not defined`，三大面板全空。恢复数组；`migrateState` 为旧存档自动补齐 `activeBosses`（按周种子）与 `sectorBossOfWeek` 血量，旧档秒恢复。
2. **三栏布局按工作流重排**（`cb4fb3c`）：左栏战场（魔王卡+板块魔王+快讯+结算）；中栏新增「公会作战室」子标题（阵型/计策/军师/侦察归到花名册下）；右栏新增「选股分析」子标题（鉴宝+战术雷达紧跟股票池）；名人堂从竖栏移入「组合总览」弹窗（新增 `#hall-modal`）。
3. **自选股指标 400 修复**（`672fceb`）：`load_stock_codes()` 合并 `data/save.json` 的 `run.extraStocks`，自选股（301078/601138 等）的 `/api/history`、`/api/indicators` 不再 400，鉴宝/K线/雷达恢复正常。
4. **分析加载骨架屏 + 重试**（`1c083ae`）：鉴宝/雷达/K线加载中显示 spinner + shimmer 骨架屏与耗时提示；失败显示错误信息 + 重试按钮。验证：失败请求不写缓存（重试必走网络）、成功请求缓存 10 分钟（重复点击秒出）。
5. **股票池扩容 36 → 302**（`5083844`）：`server.py` 从新浪拉沪深300成分股（`fetch_hs300_list`，3 页 × 100，24h 磁盘缓存 + 30 天旧名单兜底）；`load_stock_codes()` 合并名单；新增 `/api/universe`；前端 `fetchUniverse()` 启动时拉取并存 `state.universe`；`buildStockPool()` 统一去重（基础36+沪深300+自选）；`stockByCode` 可解析新成员（验证 601398 工商银行）；302 只全量快照 1.8s。

**验证**：`node --check` 全部通过；40 个测试用例全绿；`/api/universe` 返回 300 只、`/api/market` 返回 302 只；headless Edge 截图确认三栏内容正常渲染。

## 2026-12-30 · v2.1 侦察兵多指数扫描（已完成）

**本次阶段：侦察兵扫描范围可选 + 扫描进度过场（已完成并提交）**

- **目标**：侦察兵支持选择扫描范围——我的股票池 / 沪深300 / 中证500 / 科创100 / 科创50 / 上证50；增加等待过场（进度条 + 实时计数）与取消按钮。
- **服务端**（`server.py`）：新增 `INDEX_CONSTITUENTS` 注册表与 `fetch_sina_node_items`/`fetch_kc100_items`/`load_constituents`（新浪节点 JSON + 科创100 HTML 成分页解析，24h 磁盘缓存 + 30 天旧名单兜底）；新增 `/api/constituents?index=...`；`/history`、`/indicators` 增加 `code_to_secid` 兜底，任意指数成分股都能查指标（实测 600004/688002/601088 均返回真实 K 线与六指标）。
- **前端数据层**（`js/market.js`）：新增 `fetchConstituents(indexKey)`。
- **前端 UI**（`js/ui.js` + `index.html` + `css/style.css`）：侦察兵重写——`SCOUT_UNIVERSES` 六范围、每个范围独立结果缓存（30 分钟 TTL）、批量 8 并发扫描、`scoutProgress` 实时进度；新增 `#scout-overlay` 全屏过场浮层（进度条 + 已分析/已发现计数 + 百分比 + 取消按钮），`scout-index` 范围切换与 `scout-cancel` 取消绑定；卡片内嵌 `.scout-progress-inline` 迷你进度条。
- **验证**：`node --check` 全部通过；`node tests/engine.test.js` 12/12 + `tests/strategies.test.js` 13/13 + `tests/indicators.test.js` 15/15 = **40 用例全绿**；`/api/constituents` 五指数实测返回 hs300=300 / zz500=500 / kc100=100 / kc50=50 / sh50=50，非法 index 返回 400；`/api/history`、`/api/indicators` 对非池内成分股（600004 白云机场、688002 睿创微纳、601088 中国神华）经 `code_to_secid` 兜底正常返回；`/api/market` 腾讯主源正常。

## 2026-12-30 · 轮换/板块魔王立绘就位（v2.1）

**需求**：轮换副本的 boss 没有头像，需要生图提示词让用户生成后放入。

- **约定发现**（`js/portraits.js`）：`srcFor` 对任意魔王 id 按 `boss_<id>.png` 自动发现立绘，无需登记；阶段立绘按 `boss_<id>_enraged.png` / `boss_<id>_final.png` 约定，缺失时经 `<img onerror>` 两级回退「阶段图 → 基础图 → SVG」。
- **板块魔王卡补立绘位**（`js/ui.js`）：`renderSectorBoss` 新增 72px `.boss-portrait[data-boss]`，让板块魔王也能吃行情涨跌的反应动画。
- **文档**（`assets/portraits/README.md`）：补全 15 只新魔王（3 轮换 + 12 板块）的文件名对照表与统一生图提示词模板。
- **用户生成并放入的 15 张 PNG**（1024×1024，`boss_zz1000/gem/hs300` + `boss_baijiu/chip/newenergy/bank/broker/pharma/consumer/dividend/ai/software/zhongte/finance`）。
- **验证**：21 张 `boss_*.png` 全部为合法 1024×1024 PNG；17 个魔王 id（5 只 BOSSES + 12 只板块）经 `srcFor` 映射后对应文件全部存在；HTTP 静态服务全部 200；headless Edge 截图确认本周值守「千军千魔」「白马重骑」与板块魔王「算力魔神」三张立绘在页面正常显示。

## 2026-12-30 · 修复：新立绘放入后网页不刷新

**现象**：立绘文件已放入 `assets/portraits/`，但浏览器里仍显示旧 SVG 占位。

**根因**：`sw.js` 的 Service Worker 对静态资源采用 **cache-first**（缓存优先），且缓存名 `battlestock-v2.0` 从未随版本升级——浏览器一直从旧缓存取 `js/portraits.js`（还是不含 `boss_<id>.png` 约定逻辑的旧版）。另外 `server.py` 对 JS/CSS 返回 `Cache-Control: public, max-age=3600`（1 小时强缓存），也拖慢更新。

**修复**：
- `sw.js`：缓存名升级 `battlestock-v2.0 → v2.1`；JS/CSS/JSON 改为 **network-first**（`fetch(cache:'no-store')` 绕过 HTTP 缓存，成功即刷新缓存，断网回退）；install 阶段用 `cache:'reload'` 拉最新资源；HTML network-first、图片 cache-first 保持不变。
- `server.py`：`_cors()` 支持 `no_store` 参数避免静态资源出现重复 Cache-Control 头；静态资源策略改为 HTML `no-store`、JS/CSS/JSON `no-cache`、图片等 `public, max-age=86400`。
- `index.html`：CSS 与全部 13 个 JS 引用加 `?v=2.1` 查询参数——旧 SW 对带 query 的 URL 缓存未命中，会直接走网络拿最新脚本，首刷即可生效。
- `js/main.js`：已有 SW 控制时监听 `controllerchange`，新 SW 接管后自动刷新一次页面（首次访问不触发）。

**验证**：`node --check sw.js js/main.js` + `py_compile server.py` 通过；响应头实测 JS/CSS `no-cache`、PNG `max-age=86400`、API `no-store`（不再重复头）；headless Edge 新 profile 加载后 DOM 中已渲染 `boss_ai.png`、`boss_hs300.png`、`boss_zz1000.png` 立绘；profile 的 CacheStorage 确认缓存名为 `battlestock-v2.1`（旧缓存已删），立绘已进入运行时缓存。

## 2026-12-30 · 侦察兵免费化 + 筛选栏 + 红涨绿跌

**需求**：公会侦察兵不要声望、免费使用；基础范围包含科创50；要有筛选栏；可按用户选择切换各种股指（沪深300/上证50/科创100 等），不要预缓存、选择后再拉取分析并给出等待界面；另外修复「红涨绿跌」配色。

**侦察兵改造**（`js/ui.js` + `css/style.css`）：
- **免费**：删除 `SCOUT_COST` 检查与扣声望逻辑，按钮改为「🔭 开始侦察」，卡片标注「免费信号扫描」，不再调用 `saveRun`。
- **基础含科创50**：`scoutPoolFor` 在「我的股票池」范围扫描时按需拉取 `kc50` 成分股并合并去重（点击时才拉取，不预缓存）；指数范围仍按需调用 `/api/constituents`，等待浮层 `#scout-overlay`（进度条+计数+百分比+取消）保留。
- **筛选栏**：扫描保留全部有指标数据的股票（不再只留 score≥4 的前 12 条）；结果上方新增筛选行——信号多选 chip（金叉/放量/破轨/RSI50-75，AND）、最低评分（≥4 矿脉 / ≥2 关注 / 不限）、评级（S/A/B/C/D）、板块下拉、排序（综合评分/涨幅/RSI/量比）；结果最多显示 60 只并提示匹配数；无匹配给出放宽提示。
- **矿脉可买入**：指数成分股不在交易台池内时，点击矿脉自动 `addCustomStock` 登记为自选并 `fetchQuotes` 补拉行情；新增 `buyCodeSelected` 跨 render 保持买入下拉选中值（修掉异步加载 K 线后选中被重置的问题）。
- 筛选状态变化走 `data-act="scout-filter"`（点击）与 `data-act="scout-opt"`（change 事件，含 `#buy-code` 同步）。

**接口基址修复**（`js/main.js`）：存档里的 `proxyBase` 固定为 8765，换端口（如 8766）访问时所有请求都会打到旧端口的旧进程（旧进程没有 `/api/constituents`，返回 index.html 导致成分股名单为空）。改为：localStorage 显式覆盖 > 同源 `location.origin + '/api'` > 仅 `file://` 才回退存档/默认地址；成分股拉取失败时 toast 明确提示「请确认服务端已更新并重启 server.py」。

**红涨绿跌配色**（`css/style.css`）：`.pnl-up` 红 `#c0392b` / `.pnl-down` 绿 `#177a4b`；顶栏指数 chip 与魔王行情条 `.up` 红字浅红底、`.down` 绿字浅绿底；涨跌反应光晕（react-up 红光、react-down 绿光）；台词气泡 good 红 / bad 绿；删除未使用的 `.pnl-up.good`。K 线与分享卡原本已是红涨绿跌。

**验证**（真实服务端 + headless Edge CDP 实点）：
- 语法检查全通过；`engine.test.js` + `strategies.test.js` 13/13 + `indicators.test.js` 15/15 全绿。
- 点击「科创50 → 开始侦察」：扫描 50 只完成，等待浮层扫描期间可见；筛选栏 4 个信号 chip、4 个下拉齐全；声望 7 → 7 未扣；筛选交互实测：不设门槛全部 50 只、只勾金叉 3 只、切排序生效。
- 点击矿脉「西部超导 688122」（不在交易台池）：自动登记自选 + 补拉行情，买入下拉选中值保持 688122（跨异步 render 不再被重置）。
- 「我的股票池」扫描分析 339 只（含科创50 成分股），声望 7 → 7。
- 计算样式：`.pnl-up` = rgb(192,57,43) 红，`.pnl-down` = rgb(23,122,75) 绿，涨的指数 chip 背景 rgb(255,217,207) 浅红。
- ⚠️ 用户本机 8765 端口若仍是旧 `server.py` 进程，需重启才能使用 `/api/constituents` 的指数扫描（前端已给出明确 toast 提示）。测试期间误加的 688122 自选已从 `data/save.json` 中移除还原。

## 2026-12-30 · 修复：鉴宝/雷达「指标数据不足 / 指标不可用」

**现象**：点击交通银行 601328 的 🔍 鉴宝与 📡 战术雷达，分别报「指标数据不足，暂无法评级」「指标不可用」。

**根因**（服务端日志 + 直连探测确认）：
- 侦察兵批量扫描约 800 次 K 线请求后，腾讯前复权 K 线接口 `fqkline` 返回 **HTTP 501（腾讯 WAF 拦截页）**，而 `/api/history` 在 21:57 仍返回 502；
- 备用源东方财富当前从本机网络间歇性 `Remote end closed connection`（curl 实测也不稳定），且服务端 UA 带自定义 `BattleStockRPG/2.0` 容易被拒；
- 前端降级链（服务端指标 → `/api/history` 本地算指标）两条都断，最终只显示笼统的「数据不足」。

**修复**（`server.py`）：
- **多级 K 线回退**：腾讯前复权 `fqkline` → 腾讯**不复权** `kline/kline`（实测 WAF 只拦了 fqkline，不复权接口可用）→ **新浪日 K** `CN_MarketData.getKLineData`（实测可用）→ 东方财富（保留）。
- **限速防封**：新增全局 `_pace_tencent_kline()`（`threading.Lock` + 请求发起间隔 ≥0.2s，约 5 req/s），避免再次被 WAF 限流。
- **UA 改为标准浏览器 UA**（去掉 `BattleStockRPG/2.0`），改善新浪/东财兼容性。

**前端**（`js/ui.js`）：侦察兵并发 `BATCH 8 → 4` 并每批间隔 120ms；鉴宝/雷达失败时显示真实原因（上游不可用/被限流请稍后重试），不再一律提示「指标数据不足」；`sw.js` 缓存与 `index.html` 资源版本升到 **v2.3**。

**验证**：`/api/indicators?code=601328&limit=120` → 200（RSI 66.4 / ADX 20.9 / 收盘 9.18 / 120 根，日志显示 fqkline 501 后自动走不复权接口）；`/api/history?code=601328&limit=5` → 200（最新 2026-12-30 收 9.18）。语法检查 + 测试套件通过。已重启 8765 服务（新 PID）。

## 2026-12-30 · v2.2 规则重做：每日登录声望 + 团队血量战斗

**需求**：每天登入自动赠送 30 声望（可累计）；BOSS 血量太厚，改为「团队涨幅 > 指数 → 放大伤害」；BOSS 涨、团队跌时每名队员扣个人血量（红色血条，满血 1 万，扣血 = 差值 pp × 100）；「总战斗力」绿条应显示队员组合净值。

**每日登录声望**（`js/engine.js` + `js/main.js` + `js/data.js`）：
- 新增 `claimDailyLogin(state, now)`：每天首次打开 +30 声望；漏登按天数累计补发（`dailyLoginMaxDays = 30` 上限，最多 900）；当天已领返回 `ok:false`；`state.lastLoginDate` 记 YYYY-MM-DD。
- `main.js` boot 时自动领取并保存/提示；重开周目（newRun）继承 `lastLoginDate`，不会重复发放。
- 初始新局 `initialRenown` 仍 60（首日登录再 +30）。

**战斗规则重做**（`js/engine.js` settleDay + `js/data.js`）：
- 新增常量：`memberMaxHp=10000`、`bossDamagePerPP=10000`、`memberDamagePerPP=100`。
- **团队当日涨幅** = 全部出战队员组合净值合计的相对变化（等本金 1,000,000，按上日净值加权）。
- 对每名值守魔王：`Δ = (团队涨幅 − 指数涨幅) × 100`（百分点）
  - `Δ > 0`：BOSS 扣血 = `Δ × 10000` 点（存为万：`Δ` 万）。例：指数 −1%、团队 +1% → Δ=2 → BOSS 受 `2×10000`。
  - `Δ < 0`：**每名**出战队员个人 HP 扣血 = `|Δ| × 100`。例：BOSS +1%、团队 −1% → Δ=−2 → 每人 HP −200（满血 10000）。
  - 平手无事。
- RPG 乘区（职业/等级/姿态/阵型/羁绊/科技/热点/套装的旧伤害倍率）**不再叠加到伤害/扣血**（仍计算并展示在「羁绊/状态」列）；暴击标记仍用于 XP 与成就统计。
- 个人血量：`member.hp` 新字段（招募/老档迁移 10000）；`HP ≤ 0` 或 `powerNav ≤ 0.70` → 清盘（圣骑一次满血复活、20 声望重新募资满血回归）。牧师祷言/计策回血改为 HP（×10000）。
- BOSS 血量下调（配合新伤害单位）：指数魔王 baseHp 15/14/14/13/16 万；12 板块魔王 11~13.5 万。旧存档 `migrateState` 按新基数等比缩放血量（保留剩余百分比）。
- 板块魔王同口径：差值 pp × 10000 × 圣物加成 → BOSS 血量；跑输则每人 HP −|Δ|×100。
- 战报：hit 显示「输出 xx 万」，hurt 显示「HP −xxx」；表格加 HP 当前值、回血 HP；「羁绊/状态」列替换旧乘区；`maxSingleHit` 改为单日单人输出。
- 组合统计 `totalTaken` 单位改为 HP 点（显示 `xxxx HP`）。

**UI**（`js/ui.js`）：队员卡新增红色个人血条「❤️ 队员血量 10000/10000」；绿条改为「总战斗力（组合净值）」并按组合净值 `accountNav` 显示；交易台 stat-box 改为总战斗力（组合净值）/ 队员血量 / 可用现金；魔王血条文案改「万血量」；图鉴第二节替换为新公式与说明。

**迁移实测（用户当前存档）**：HP 补 10000；bosses 从旧值重标定为 sse 15 / star 14 / hs300 16 / zz1000 14；登录奖励 +30（声望 7→37，2026-12-30 已领）。**验证**：`node --check` 全通过；engine 14 项（含新规则伤害/扣血公式、每日登录 30/不重复/累计上限 900、旧档 BOSS 重标定与 HP 迁移）+ strategies 13/13 + indicators 15/15 全绿；headless DOM 确认新血条与「总战斗力（组合净值）」正常渲染。前端资源与 SW 缓存升 v2.4。

## 【历史快照 · v2.2】当前进度快照（2026-12-30，v2.2）

**已完成（近期收尾）**
- 侦察兵多指数扫描完整落地：`/api/constituents` 六范围、等待浮层（进度/计数/取消）、免费、筛选栏（金叉/放量/破轨/RSI、评分、评级、板块、排序）、点矿脉自动登记自选并补行情、买入下拉跨渲染保持。
- 15 只轮换/板块魔王立绘就位；`portraits.js` 约定 `boss_<id>.png` 自动发现与阶段图回退；板块魔王卡补立绘位。
- 缓存修复：SW v2.2 network-first + 资源 `?v=` 版本化 + controllerchange 自动刷新；server 静态 Cache-Control 分级；API 基址优先同源。
- 行情容灾：腾讯 fqkline 被 WAF 限流 → 腾讯不复权 + 新浪日 K 回退 + 东财；全局限速；侦察兵降并发；鉴宝/雷达真实报错。
- 红涨绿跌配色修复（盈亏 / 指数 chip / 光晕 / 气泡）。
- v2.2 规则重做：每日登录 +30 声望（可累计）；团队涨幅差结算 BOSS 血量；队员个人血量 10000（红条）；总战斗力绿条=组合净值；BOSS 血量重标定与旧档迁移；图鉴/战报同步。
- 文档：PLAN.md 已更新至 v2.4 资源版本与 v2.2 规则；本 DEVLOG 持续记录。

**测试与版本**
- `tests/engine.test.js` 14 项 + `tests/strategies.test.js` 13/13 + `tests/indicators.test.js` 15/15 全绿；全部 JS `node --check` + `py_compile` 通过。
- 前端资源 `?v=2.4`，SW 缓存 `battlestock-v2.4`；当前提交 `40332ec`。

**未完成事项**（详见 PLAN.md 第五节）
1. 待决策：RPG 旧倍率是否重新参与伤害（当前平规则不叠加，仅展示）。
2. 待决策/适配：A3 魔王机制与 B1 板块机制在 v2.2 下只剩文案/阶段标注，需改写或确认保留。
3. 血量恢复手段扩展（当前牧师/计策/重募）。
4. P2：队员装备槽/连续跑赢解锁天赋点、魔王技能日历、声望经济细化+战术预设、战报复盘（按交易日筛选流水）。
5. P3：前端自动化回归脚本固化入库、长局性能优化（分页/虚拟滚动）；一键启动脚本已具备。
6. 发布流程提醒：静态资源改动需同步升 SW CACHE 与 `index.html ?v=`；server.py 改动需重启进程。

## 2026-12-30 · v2.2.1 恢复旧倍率与魔王机制 + 14 日休整回满血

**用户决策**：① RPG 旧倍率全部恢复；② 旧伤害/魔王机制依然有效，新规则只是换了基数、没换附加 buff；③ 血条沿用原有技能回血，另加「每 14 个交易日自动回满血」。

**引擎**（`js/engine.js`）：
- 指数魔王：`BOSS 基准 = Δ×10000`（万值 = Δ），再乘旧版逐队员输出倍率：`boss.dmgCoef × 职业 dmgMul[bossId] × memberMults.dmg（等级/天赋/姿态/阵型/羁绊/科技/队长/套装/热点/圣物/鉴宝） × 阶段 × 魔王机制(smallcap 1.1 / bluechip 0.8) × 专精(1.10) × 暴击(1.5)`；团队伤害 = 基准 × 各队员倍率均值，伤害按倍率占比分摊到各队员战报。
- 队员扣血：`|Δ|×100 × boss.atkCoef × 职业 takenMul × memberMults.taken × 阶段 × 魔王机制(smallcap 1.1)`，逐队员取整（最小 1）。
- 板块魔王：恢复旧公式，基数换成 `sectorDiffPP`：`dmg = sectorDiffPP × sb.dmgCoef × 圣物倍率 × max(1,n) × 0.6`；反击每人 `|Δ|×100 × sb.atkCoef × 0.5`。
- 14 日休整：新增 `state.totalSettledDays`（**跨周目累计**，因单周目 maxDays=12 到不了 14）；每次结算 +1，满 14 倍数时所有未清盘队员 HP 回满，并写入战报「🌙 季度休整」。`newRun` 继承累计天数；`migrateState` 以 `settledCount` 兜底初始化。
- 原牧师祷言/复盘奶茶回血、重新募资满血、圣骑复活逻辑保持不变（已按 HP 折算）。

**UI/图鉴**（`js/ui.js`）：图鉴第二节恢复「旧倍率照常叠加」说明并列出双向倍率，补「每 14 个交易日休整回满」；战报列名恢复「倍率 / 加成」显示输出/承伤乘区与套装/抄底/D级标记。

**验证**：engine 15 项（新增：旧倍率恢复后 2pp→2.62 万且法师对科创更高、跑输扣血受承伤倍率压缩、A2 抄底/D级乘区重新生效且 ≤ 基线×1.15、14 日跨周目休整回满）全绿；strategies 13/13、indicators 15/15 全绿；`node --check` 全通过。资源版本升 **v2.5**（SW `battlestock-v2.5`）。

## 2026-12-30 · v2.2.1 发布：稳定性验证 + 纯净版 + GitHub

**验收（隔离环境，不影响用户存档）**
- 语法：全部 JS `node --check` + `py_compile` 通过。
- 单元测试：engine 15 项 + strategies 13/13 + indicators 15/15 全绿。
- 隔离服务器（项目净拷贝 + 端口 8766）API 全探：index / health / market / history / indicators / calendar / constituents(kc50,hs300) / universe / save / search(编码) / quotes / sectors 均 200；`/api/news` 因纯净副本未配置金秘钥返回 502（符合预期，游戏正常）。
- 无头浏览器真实点击 E2E：「招募 → 买入茅台 1 手（成交 1 笔、扣款 843,160.80、成本 1568.392）→ 结算（战报显示 `vs 白马重骑 −0.98pp → HP −50`、`vs 千军千魔 +0.92pp → 输出 1.19 万`，BOSS zz1000 14→12.81）→ 下一交易日 → 刷新恢复存档（成员/已结算 1 日/声望 77 保留）」，全程 **JS 报错 0**。
- 首轮 E2E 因脚本等待条件写错（用选项文本判断买入）误报 `trades=0`；改为轮询服务端存档确认 trades>0 后复测通过，逻辑本身无 bug。

**纯净版**：另存 `F:\perject mass\battlestock-2026-12-30-v2.2.1`（无 .git/.out/data/缓存/密钥），并压缩为 `battlestock-2026-12-30-v2.2.1.zip`；解压后 `python server.py` 即可运行，快讯需自配 `config.local.json`。

**GitHub**：推送当前仓库到 `PenroseYC/Astock-Homecoming`（main，commit `916bb30`），更新 README（v2.2.1 亮点、新规则、架构/自检/数据声明、修正 CI 徽章地址）；发布 Release `v2.2.1`（https://github.com/PenroseYC/Astock-Homecoming/releases/tag/v2.2.1 ）并附纯净版 zip（`battlestock-2026-12-30-v2.2.1.zip`）与 `docs/releases/v2.2.1.md` 更新说明；`.out/` 测试临时件已取消跟踪并加入 `.gitignore`。P2/P3 未完成项留待下次迭代（见 PLAN.md 第五节 B/C）。

## 2026-12-31 · v2.3.0 军师自动驾驶（自动选股买卖）

**目标**：参考 QuantDinger 的组合轮动契约（`set_universe` / 因子横截面选股 / `run_weekly` 定时调仓 / `order_target_percent` 目标权重），为每名队员做一套「按因子自动选股并按目标权重调仓」的托管功能。军师是**免费基础功能**，不设声望成本、抽取或顾问费。

**新增模块（纯函数，独立可测）**
- `js/factors.js`：9 个技术因子（`momentum_20/60`、`turnover_20`、`volatility_20`、`downside_risk_20`、`sharpe_60`、`rsi_14`、`short_reversal_5`、`money_flow_20`）+ 6 个基本面因子占位；`winsorize` / `zscore` / `rankPct` / `neutralize`（ln 市值 OLS 取残差）/ `buildFactorPanel` / `compositeScore` / `rankByScore`。
- `js/autoPilot.js`：6 个免费模板（动量/质量/价值/低波/均值回归/多因子均衡，质量与价值带 `fallbackFactors` 降级组）、`normalizeTemplate`（白名单 + ±20% 截断）、`selectCandidates`、`buildTargetWeights`（等权/因子加权/风险平价）、`capAndNormalize`（water-filling 单只封顶）、`planRebalance`、`estimateCost`、`shouldRebalance`。
- `server.py` `/api/factors`：GET/POST 双通道，与前端同公式；单批 ≤80 只、4 线程取数、5 分钟缓存。

**接入**
- `js/engine.js`：`ensureAutoPilot` / `autoPilotUniverse` / `setAutoPilot` / `autoPilotStatus` / `buildAutoPilotPlan` / `executeAutoPilot` / `runAutoPilots`；新队员与旧存档都在 `migrateState` 里补齐 `autoPilot` 字段（默认关闭、幂等）。
- `js/ui.js`：队员交易台「🤖 军师自动驾驶」面板——托管开关、6 军师按钮、预览调仓、立即调仓、全队托管调仓、调仓说明书（因子快照 + 逐笔中文理由与回执 + 诊断）；结算按钮前接 `runDueAutoPilots`，无到期队员时零请求。
- `js/market.js`：`fetchFactorPanel`（分页合并原始因子）、`fetchAutoPilotPanel`（实时走 `/api/factors`，离线用确定性合成 K 线并标记 `demo`）、`demoKlines`。
- `index.html`/`sw.js`：资源版本递增到 `?v=2.6`，缓存 `battlestock-v2.6`，`ASSETS` 加 `factors.js` / `autoPilot.js`。

**关键决策**
1. **服务端只出原始因子值，截面标准化全留前端**：原计划服务端算完整面板，实测腾讯 K 线全局限速 5 req/s，300 只最少 60s，不可行；改为分页出原始值，前端统一做 Z-score/排名——只有一套截面实现，杜绝口径漂移。
2. **`turnover_20` 改用纯量能口径**（近 20 日均量 / 近 60 日均量）：腾讯源 `turnover` 恒为 0、东财源是真实换手百分比，混用会让同截面排序失真。
3. **`downside_risk_20` 用目标半方差标准口径**（分母为全部样本数），保证恒有「下行风险 ≤ 总波动」。
4. **调仓规划直接喂给既有 `tradeBuy/tradeSell`**，T+1、涨跌停、佣金、持仓只数上限全部由引擎裁决，不另写撮合，避免「模拟很赚、实际下不了单」。
5. **换手率取单边口径（卖出金额 / 净值）**，语义清晰；买入只受「卖出回款 + 现有现金」约束。
6. **基本面因子缺失时自动降级并标注**，不让 6 个模板里 3 个变成不可用，也不伪造数值。

**踩坑**
1. **`Set-Content` 破坏 UTF-8**：用 `Get-Content -Raw | Set-Content` 改 `index.html` 与 `js/factors.js`，把多字节字符的第三字节写成了 `?`（如 `）` 的 `EF BC 89` → `EF BC 3F`），`node --check` 报 `missing ) after argument list`、read 报非法 UTF-8。教训：文件改动一律走 edit/apply_patch 工具，绝不用 shell 文本管道；`index.html` 从 git 恢复后重做，`factors.js` 重写，事后加了全量文件 UTF-8 自检。
2. **测试数据退化**：用纯等比序列（`p *= 1.01`）造 K 线时，日收益恒定 → 波动率为 0、夏普为 `null`，`sharpe_60` 直接进 `missing`，测不到真实路径。改为叠加确定性正弦扰动。
3. **严格模式下数字字面量**：对象键写 `{ 000858: ... }` 触发 `Decimals with leading zeros are not allowed in strict mode`，必须加引号。
4. **`capAndNormalize` 的结构上限**：4 只标的、单只 cap 0.2、目标仓位 0.95 时总和只能到 0.8，不该为了凑 0.95 突破单只上限——测试期望写错，改正为断言 0.8。
5. **Node 26 `navigator` 只读**：DOM 桩里 `global.navigator = ...` 抛错，需 `Object.defineProperty`。

**验收**
- 语法：16 个 JS `node --check` + `py_compile` 全通过。
- 测试矩阵：`engine` 15、`strategies` 13/13、`indicators` 15/15、**`factors` 69/69**、**`autoPilot` 93/93**、**`autoPilotEngine` 16/16**、**`autoPilotUi` 7/7**、**`factor_parity` 36/36**，合计 200+ 断言全绿。
- 真实行情实测：`/api/factors` 10 只 / 9 因子 5s、零错误；同参数二次请求 2ms（缓存命中）。抽检茅台 `momentum_20=7.68%`、`sharpe_60=4.69`、`RSI=69.95`，量级合理。
- 端到端：DOM 桩加载真实 `ui.js` 跑通「选中队员 → 面板渲染 6 军师 → 切换军师 → 开托管 → 预览（不下单）→ 立即调仓（真实落盘、整手、有说明书）→ 全队调仓 → 关托管」。

## 2026-12-31 · v2.4.0 军师自动驾驶 · 验证与复盘（功能补全）

**目标**：把「自动选股买卖」从「能调仓」推进到「能验证、能归因、能复盘、能微调」——即真正可用的策略工具，而不是一个黑盒按钮。

**新增能力**
- `js/autoPilot.js` → `autoPilotBacktest(template, panel, opts)`：多标的 + 调仓日历 + **次日开盘成交** + T+1 + 佣金/印花税；输出净值曲线、最大回撤、年化、夏普、平均仓位、换手、成交笔数、卖出胜率、已实现盈亏、费用占比。
- `js/engine.js` → `autoPilotAttribution` / `autoPilotAttributionAll` / `autoPilotHistory`；`emptyAutoPilot()` 增 `history`(上限 30) / `stats` / `risk` 三块字段；`executeAutoPilot` 逐笔标记 `trade.auto`、累计已实现盈亏与费用。
- `js/ui.js` → 回测弹窗（区间/候选池/1~3 军师对比/净值 SVG/13 项指标）、调仓日志时间线弹窗、参数与风控滑块面板、复盘报告 Markdown 下载、归因摘要卡片、战报「军师自动驾驶贡献」区块、鉴宝「军师视角」因子面板。
- `server.py` → `/api/universe`、`/api/constituents` 补真实板块；行业映射改为启动后台预热 + 磁盘缓存 7 天，请求路径只读缓存。
- `css/style.css` → 归因卡、微调滑块、回测图表、日志时间线样式。

**关键修复（都是实测暴露出来的真问题）**
1. **板块上限把仓位砍掉一半**：初版封顶只压缩权重、不补足标的，95% 仓位被压到 37%，等价于「长期半仓」。改为封顶后按排名从后续候选补给仍有额度的板块，再在名额内按单只上限均摊。
2. **「未知板块」被当成同一板块**：沪深300 名单原本 `sector` 为空，导致 40 只全被算作一个板块、整组砍到 40%。改为未知板块**不参与封顶**，并在说明书披露板块覆盖率；风控在缺数据时必须失效，不能误伤。
3. **选股无视持仓只数上限**：选出 13 只但只能买 8 只 → 仓位 45%。改为 `opts.maxNames` 在选股阶段就生效。
4. **回测订单执行索引写错**：初版把「日历下标」当「标的自身 K 线下标」用，已改为按日期二分查找定位 bar。
5. **测试脚手架坑**：`makePanel(16)` 的代码数组只有 12 项，产出 `undefined` 伪代码键，导致板块统计错乱——补足代码数组并加长度保护。

**踩坑**
1. **东财 `clist`/`ulist` 接口在本环境限流**（`RemoteDisconnected`，连 pz=5 也失败）。不能放在请求路径上，改为后台线程预热 + 7 天磁盘缓存，拿不到就降级。教训：外部数据源不可靠时，**风控必须能优雅失效**，而不是拿缺数据当有效数据算。
2. **Excel 式「看起来对」的陷阱**：回测一开始跑出 -4% / 仓位 37% 的结果，数字不报错、但明显不合逻辑。坚持追到仓位分布才找到根因，比看收益率重要得多。
3. **PowerShell 不支持 heredoc**（`python - <<'EOF'`），且 `Get-Content | Set-Content` 会破坏 UTF-8 多字节字符（上一轮已踩）。本轮所有文件改动一律走 edit/apply_patch，版本号替换用 `replace_all` 而不是 shell 管道。

**验收**
- 语法：16 个 JS `node --check` + `py_compile` 全通过；全部文件 UTF-8 自检通过。
- 测试矩阵：`engine` 15、`strategies` 13、`indicators` 15、**`factors` 69**、**`autoPilot` 104**、**`autoPilotBacktest` 53**、**`autoPilotEngine` 16**、**`autoPilotUi` 14**、`factor_parity` 36 → 合计 **280+ 断言全绿**。
- 真实行情端到端（沪深300 前 40 只 × 121 交易日，持仓上限 8 只）：

  | 军师 | 收益 | 最大回撤 | 平均仓位 | 卖出胜率 |
  |---|---|---|---|---|
  | 🚀 动量先锋 | -19.41% | 22.15% | 92.3% | 45.7% |
  | 🛡️ 低波稳健 | **+12.07%** | **5.67%** | 93.4% | **72.6%** |
  | 🔄 均值回归 | -5.78% | 10.89% | 88.1% | 51.3% |
  | ⚖️ 多因子均衡 | -0.27% | 6.87% | 84.0% | 57.9% |

  低波模板在弱势区间明显防守有效、动量模板高波动——策略差异化符合真实市场特征，不再是「所有模板一个样」。
- UI 链路：DOM 桩加载真实 `ui.js` 跑通「开托管 → 预览 → 立即调仓 → 归因 → 调仓日志 → 参数风控 → 回测弹窗 → 复盘报告 → 结算战报归因区块」。

## 2026-12-31 · v2.5.0 基本面因子接入 + 判断纠错

**起因**：v2.4 的文档里写了「基本面因子数据缺失，质量/价值模板只能降级」。用户追问「为什么留白」，核查后发现**这句话是错的**。

**核查过程**：直接拉腾讯快照 `qt.gtimg.cn/q=sh600519`，逐字段打印。88 个字段里：
- `p[39]` = 23.83（茅台市盈率 TTM）
- `p[46]` = 8.18（市净率）
- `p[44]` = 19575.65（总市值，亿元）
- `p[38]` = 0.06（换手率 %）

用三只已知量级的股票交叉验证：茅台 23.82/8.17、平安银行 5.44/0.50、工商银行 8.52/0.80——全部吻合。**这些字段每次拉行情都已经拿到了，只是没解析。**

**改动**
- `get_quotes_tx` 补 `pe` / `pb` / `mcap` / `turnoverRate`；`get_quotes_em` 补 `f9`（PE）/ `f23`（PB）/ `f20`（总市值）。
- `buildAutoPilotPlan` 把快照基本面注入因子面板的 `fundamentals` 字段；`factors.js` 的 `buildFactorPanel` 本就支持基本面注入，无需改动。
- 说明书新增 `fundamentalCoverage`，UI 在覆盖率低于 60% 时提示「PE/PB 缺失的标的不参与价值类打分」。

**顺带修掉一个老 bug**：东财备用源 `amount` 原本写 `item.get("f6") or item.get("f20")`，而 `f6` 从来没在 `QUOTE_FIELDS` 里请求过 → 永远回退到 `f20`（**总市值**）当成交额用，流动性门槛因此完全失真。已把 `f6` 加进请求字段，`f20` 单独用于 `mcap`。

**效果**：真实行情 302 只中 265 只有效 PE（亏损股 PE=0，正确排除）。6 个模板里 5 个不再降级：

| 模板 | 改前 | 改后 |
|---|---|---|
| 价值深度 | 降级 | 用真实 `pe_ttm` + `pb` |
| 多因子均衡 | 部分降级 | 含 `pe_ttm` |
| 质量护城河 | 降级 | 仍降级（ROE/负债/现金流需财报源） |

**教训**：涉及外部数据源的判断，**必须先实测再下结论**。凭印象写进文档就是错误信息，还会让后续所有设计建立在错误前提上。

## 2026-12-31 · v2.6.0 数据源整改：把东财降级为纯兜底

**起因**：用户问「为啥要用东财端口？腾讯端口不行吗？」——这是对的，此前确实过度依赖东财，而且从未核对过腾讯能否替代。

**现状审计**：腾讯本来就是主源（快照 + K 线）。东财只出现在三处：K 线兜底、**行业分类**、**全市场搜索**。后两个是「东财独家」，而东财在本环境长期被限流（`RemoteDisconnected`）。

**实测替代方案**

| 需求 | 腾讯行不行 | 实测结论 |
|---|---|---|
| 全市场搜索 | 行 | `smartbox.gtimg.cn/s3/?v=2&q=..&t=all` 返回 `市场~代码~名称~拼音~GP-A`，`GP-A` 可直接过滤基金/LOF |
| 个股行业 | 不行 | 试了 `qt.gtimg.cn/q=bk0021` → `v_pv_none_match`；腾讯无个股行业接口 |
| 个股行业（新浪） | 行 | `newSinaHy.php` 给 49 个行业节点，逐业分页拉成分股约 27 秒建完整映射 |

**改动**
- **搜索改腾讯主源**：`stock_search` 先走 `_tx_suggest`（腾讯 smartbox，名称是 `\uXXXX` 形式需 `unicode_escape` 解码），失败或空结果才回退 `_em_suggest`；响应新增 `source` 字段可观测实际来源。
- **行业改新浪主源**：新增 `_build_industry_map_sina()`（49 业 × 分页，`SINA_INDUSTRY_MAX_PAGES=6`）；`build_industry_map` 先东财快试，覆盖不足则退新浪，最后取两源并集（东财分类更细如「白酒Ⅱ」，新浪覆盖更广）。
- **关键坑**：东财接口失败时 `fetch_json` 会**回退到陈旧磁盘缓存**，于是「拿到了 1339 只」看着像成功，实际是残缺老数据，导致新浪兜底不触发。修复：门槛从 1000 提到 **3000**（A 股约 5300 只），并**取并集而非互相替换**。
- **补 36 条行业→板块映射**：新浪那套粗分类（酿酒行业 / 金融行业 / 电子器件 / 传媒娱乐…）映射到游戏 12 板块。
- **板块风控改用真实行业分组**：优先 `meta.industry`（更细、更贴近相关性），并**排除「其他 / 综合 / 次新股 / 未知」这类垃圾桶**——实测「其他」桶里有 631 只互不相关的股票，拿它做集中度上限纯属误伤。

**效果**
- 沪深300 行业覆盖率：**0 → 约 98%**（300 只全部有行业；仅少数创业板因新浪分类较粗仍缺，风控对缺失项自动跳过）。
- 全市场板块分布正常：消费 466、红利 286、芯片 268、医药 207…
- 搜索 `source=tencent-smartbox`，且能带出「贵州茅台 → 行业=酿酒行业 / 板块=消费」。
- **东财不再是任何功能的唯一依赖**；彻底挂掉也不影响行情、K 线、搜索、行业、成分股。

**教训**：上游数据源不可靠时，正确做法是**让功能优雅降级 + 如实披露覆盖率**，而不是拿残缺数据当完整数据算——后者会产出「看起来正常、实际错误」的结果。

## 2026-12-31 · v2.7.0 军师强化：强制离场（止损/止盈）+ 调仓事后表现打分

**背景**：v2.6.0 验收清单明确留白的两个 P1 项，本次全量交付。资源版本 `?v=2.10` / SW `battlestock-v2.10`。

**强制离场（止损/止盈）**（`js/autoPilot.js` + `js/engine.js` + `js/ui.js`）：
- 新增纯函数 `protectiveExitCheck(cost, price, stopLoss, takeProfit)`：浮亏触止损线 / 浮盈触止盈线即命中，返回类型、盈亏百分比与可读 reason。
- `planRebalance` 新增 `costs / stopLoss / takeProfit` 输入：命中标的从目标组合剔除（目标权重清零）、卖出**绕过单边换手上限**（风控动作不被额度卡死）、仍遵守 T+1 真实规则（当日买入锁定部分顺延），订单带 `protective` 标记，说明书与诊断写入触发原因。
- **engine 结算日即检**：`buildAutoPilotPlan` 在调仓周期判定**之前**先对全部持仓做强制离场预判——触发即视为到期，未到调仓日的队员也会生成「只含离场单」的说明书并真实落盘。急跌不等调仓日。
- **回测逐日检查**：`autoPilotBacktest` 每个交易日收盘后检查持仓加权成本 vs 收盘价，触线次日开盘卖出（与调仓订单同一执行模型）；在途离场标的当轮调仓完全剔除，防止双单。回测统计新增 `protectiveSells / stopLossCount / takeProfitCount` 与 `protectiveEvents` 明细。
- 配置：`autoPilot.risk.stopLoss`（负数，0=不启用）/ `takeProfit`（正数，0=不启用）；`normalizeRisk` 校验——**非法或方向错误的值一律回退为不启用**（避免「止损 +10%」被 clamp 成 -1% 意外开启）；UI 风控面板新增两条滑块（止损 -50%~0、止盈 0~100%）；默认关闭，旧存档行为不变。

**调仓事后表现打分（5/10/20 日）**（`js/autoPilot.js` + `js/engine.js` + `js/ui.js`）：
- 新增 `scoreRebalanceEntry(h, currentNav, settledCount)`：dN = 调仓后第 N 个结算日收盘净值 / 调仓时净值 − 1。调仓日志条目自带 `dayIndex`/`nav` 锚点，无需额外快照。
- `settleDay` 末尾新增 `updateAutoPilotScores(state)`：每名队员逐条检查 5/10/20 日窗口，**在命中窗口的结算日收盘固化分数**，固化后不随当前净值漂移；分数挂 `h.scores` 子对象，不污染日志顶层字段。
- 调仓日志 UI 每条新增「事后 5/10/20 日」行：红涨绿跌，未到期显示「未到期」。
- 口径说明：dN 是组合绝对收益（调仓组合收益率），非相对基准超额；基准超额见军师计划 P2 留白。

**验证**：新增 `tests/autoPilotProtective.test.js` 55 项全绿（纯函数 15 + planRebalance 集成 12 + normalizeRisk 7 + 回测暴跌有效性 6 + engine 结算日即检 7 + 打分纯函数 6 + engine 打分集成 2+）；全量回归：engine 15 + strategies 13 + indicators 15 + factors 69 + autoPilot 104 + backtest 53 + engine 集成 18 + UI 14 + uiSmoke 40 + parity 36 组合全部通过；`node --check` 全部 JS + `py_compile` 通过。
- 回测有效性实测：70 日缓涨建仓 + 25 日每日 -4.5% 暴跌场景，开启 -15% 止损后触发 19 次离场，最终净值 0.495 vs 不开启 0.387，最大回撤 57.3% vs 66.6%。
- engine 打分实测：demo 模式连续 20 个结算日，d5/d10/d20 依次在 dayIndex+5/+10/+20 的结算日固化。
- 文档：PLAN.md 第五节新增「D. 统筹排期」（主计划 P2/P3 与军师留白项合并优先级表）；`PLAN_AutoStockSelection.md` 留白清单同步勾销。

## 2026-12-31 · v2.8.0 界面强化 + 回测基准超额与滑点建模

**背景**：统筹排期表的 P1 两项一次交付。资源版本 `?v=2.11` / SW `battlestock-v2.11`。

**登录奖励弹窗 + 连续登录**（`js/engine.js` + `js/ui.js` + `js/main.js` + `index.html`）：
- `claimDailyLogin` 新增连续登录天数：昨日有登录 → `state.loginStreak + 1`，断签重置 1（与补发天数 `days` 语义分离）；`migrateState`/`createGame` 补默认 0。
- boot 领取成功时从 toast 升级为 `#login-modal` 弹窗：+声望金额、漏登补发天数、连续登录 N 天（≥3 天带 🔥）、距休整进度。
- UI 导出 `showLoginGift` / `restDaysText`。

**14 日休整进度**（`js/ui.js`）：
- 新增 `restDaysText(state)`：`14 − totalSettledDays % 14`，恰逢休整日显示「今日季度休整：全员血量已回满」。
- 交易台 account-grid 新增第 4 格「🌙 距季度休整」（与总战斗力/血量/现金同排）。

**回测基准超额收益 + 滑点建模**（`js/autoPilot.js` + `js/ui.js`）：
- `autoPilotBacktest` 新增 `benchKlines` / `benchName` / `slippage` 输入。基准锚点取回测起点前最近的基准收盘，基准净值归一 1.0000；curve 每点带 `benchNav`。
- 统计新增 `benchTotalReturn` / `excessReturn`（= 军师总收益 − 基准收益，同窗直减）/ `slippageCost` / `benchPoints`；返回体带 `benchName`。
- 滑点：买入开盘价 ×(1+s)、卖出 ×(1−s)，持仓成本与已实现盈亏均按含滑点价记账（决策与订单规划不受滑点影响——只影响成交，符合真实）。
- 基准数据源零服务端改动：`/api/history?code=sse` 本就经 `INDEX_SECIDS` 直查指数。回测面板新增「对比基准」下拉（上证/沪深300/科创50/创业板指/中证1000）与「滑点」下拉（无/0.1%/0.2%/0.5%）。
- 曲线 SVG 叠加灰色虚线基准线（nav 与 benchNav 合并定标）；对比表新增「基准收益 / 超额收益 / 滑点成本」三行。

**验证**：`tests/autoPilotBacktest.test.js` 66 项全绿（新增滑点 6 项：开启后净值更低/成本>0/决策次数不变；基准 6 项：超额=总−基准/curve 对齐/非法数据安全忽略）；全量 11 套件全绿 + `node --check` + `py_compile` 通过。
- 滑点实测：0.5% 单边滑点使 finalNav 1.2898 → 1.2829，累计滑点成本 5617 元。
- 基准实测：合成指数回测 `benchTotalReturn` 12.51%、`excessReturn` 16.47%（= 总收益 28.98% − 基准）。
- 文档：PLAN.md A4 勾销 + 统筹表 P1 两项标记已交付；版本 v2.11。

## 2026-12-31 · v2.9.0 战报回顾 + 魔王阶段日程

**背景**：统筹排期表 P2 前两项交付（B8 战报复盘 + B6 魔王技能日历）。资源版本 `?v=2.12` / SW `battlestock-v2.12`。

**战报回顾（B8）**（`js/ui.js` + `index.html`）：
- 左栏结算区新增「📅 战报回顾」按钮：从 `state.history` 逐日回看历史结算明细。
- 复用结算战报渲染（`renderReportModal` 新增回放模式 `{replay, idx, total}`）：标题显示「战报回顾 · 日期（N/M）」、魔王卡显示**报告中记录的战后血量**（历史值，不用当前血量误导回顾）、隐藏当前时点的军师归因块。
- 弹窗底部导航「◀ 更早一天 / 更近一天 ▶」+ 关闭回顾；`replayIdx` 状态驱动。
- 组合总览「交易流水」新增**按交易日筛选**下拉（`trade-day-filter`，全部/各交易日），筛选后最多展示 30 笔。

**魔王阶段日程（B6）**（`js/engine.js` + `js/ui.js` + `css/style.css`）：
- engine 新增 `bossSkillCalendar(state, days)` 纯函数：按**近 5 个结算日均值**推演未来 N 个结算日各值守魔王的血量路径、阶段切换点与承伤趋势；阈值与倍率与 `settleDay.bossPhase` 完全一致（常规 50%/25%、earlyRage 60%/30%、狂暴 dmg 1.08/taken 1.20、终局 1.15/1.35）。
- 推演输出：逐日 `estHp / phase / estHurt`（承伤按阶段倍率放大）+ 阶段切换日 `note`（「⚠️ 预计 D+N 进入狂暴阶段…」）；无输出历史时血量路径恒定（avgDmg=0，不编造）；血量触底归零不穿负。
- UI：魔王卡底部新增「📅 阶段日程」块（`bossCalHTML`）：D+1~D+5 芯片（狂暴橙/终局红高亮）、切换预告、日均输出与免责说明（「阶段切换取决于真实行情，仅供提前调仓参考」）。
- css 新增 `.boss-cal*` 样式族。

**验证**：新增 `tests/calendarReplay.test.js` 32 项全绿（无历史退化/结算后推演/earlyRage 提前阈值对照/阶段 note 与承伤倍率/报告关键字段完整性/流水日期字段）；全量 12 套件全绿 + 语法检查通过。
- 推演实测：近 5 日日均 3 万输出 → D+1 进狂暴（承伤 100→120 HP）、D+2 进终局（135 HP）、D+4 血量归零不穿负。
- earlyRage 实测：55% 血量即狂暴（常规阈值下仍是常规）；30% 即终局（常规魔王同路径仍在狂暴）。
- 文档：PLAN.md B6/B8 勾销、统筹表更新、版本 v2.12。

## 2026-12-31 · v3.0.0 收官：B5/B7/P3 全量交付 + else-if 链断裂修复 + CDP 冒烟入库

**背景**：统筹排期表清零轮次。财报因子（ROE 等）因无财报数据源按用户指示不做。资源版本 `?v=2.13` / SW `battlestock-v2.13`。

**B5 装备槽 + 连胜天赋**（engine + ui + data）：
- `equipmentSlotsOf`：持仓按市值 Top4 自动映射装备槽（买入即装备、卖出即卸下）；4 槽全紫/金装时「紫金齐装」输出 +1%（计入 mults，战报可见 `equipSet`）。
- 连胜里程碑 3/7/14/30：结算达成各奖励 1 点天赋点（`streakTalents` 一次性永久，重置天赋不收回）；`talentPointsOf` 计入；天赋面板展示里程碑进度芯片与当前/最佳连胜。

**B7 战术预设 + 声望经济**（engine + ui）：
- `saveTacticPreset/applyTacticPreset`：3 槽位——保存队长姿态 + 当前阵型 + 托管军师模板快照；一键应用到全队出战队员。`tacticsPresets` 随存档迁移。
- 图鉴新增「声望经济一览」：收入（登录/结算/击破）与支出（招募/科技/重募/重置天赋）明细表。

**P3 工程化**：
- `thinPoints` 曲线抽稀（>150 点等距采样保留首尾）；navSparkline/curveSVG 接入；合并持仓表截断 60 只。
- 行业覆盖根因修复：新浪行业分页上限 6→20 页（原 6 页截断上千只大行业，即约 2% 缺口的主因）；预热完成后输出覆盖率日志。
- **tests/cdpSmoke.js 真实浏览器冒烟入库**：净拷贝 + 隔离端口 + Edge/Chrome headless CDP 真实点击——招募→买茅台→装备栏→结算→战报回顾→魔王日程→预设→组合总览筛选→零 JS 报错，17 项断言。

**⚠️ 重大回归修复：click 委托 else-if 链断裂**：
- **根因**：v2.9 插入战报回顾时用了 4 个独立 if（非 else-if），把延续自 v1.0 的委托链切成两条——**链 A（revive/talent/tech/buy/auto-selected 等全部 res 型分支）的统一尾部（toast/saveRun/render）自此不可达**，被链 B 兜底 `else return` 短路；线上靠 20s 行情轮询的 render 掩盖，仅在真实浏览器 CDP 验收中暴露。
- **修复**：战报回顾 4 处 + 名人堂/时光回放/侦察 7 处独立 if 全部并入 else-if 链；兜底 `else return` 改空兜底；尾部改为「res 存在才 saveRun/render」。
- **教训已写进代码注释**：在 else-if 委托链中插入处理分支必须用 else-if。

**验收**：
- 新增 `tests/calendarReplay.test.js` 32 项（v2.9 时已入库）；本轮 B5/B7 逻辑经桩复现脚本与 CDP 全链路验证。
- 全量 13 套件全绿（含 cdpSmoke 17 项真实浏览器断言）；`node --check` 全 JS + `py_compile` 通过。
- 隔离环境试运行：server 8799 全 API 探活——health/market/calendar/universe/constituents/sectors/history/save/quotes/search（编码后）/index/静态 全部 200，腾讯主源 ok（quoteTime 实时推进）。
- 试运行中发现并解决：验收隔离环境 python 缺 numpy（`/api/indicators` 500）——`python -m pip install numpy` 后恢复；前端另有本地降级兜底，用户侧不受影响。

## 2026-12-31 · v3.0.1 稳定性审查修复（已提交 c6fc165）

**背景**：v3.0.0 收官后的稳定性审查轮次。资源版本不变（`?v=2.13`，SW network-first 首刷即生效）。

- `js/main.js`：注册 `unhandledrejection` / `error` **全局错误兜底**——委托链/轮询等任何静默失败统一 console 留痕 + 节流 toast，修复「点了没反应无从排查」。
- `js/market.js`：`HISTORY_CACHE` / `IND_CACHE` / `FACTOR_CACHE` 加 `trimCache` 上限（>150 清最早一半），防长会话内存无限增长。
- 审查结论：click 委托链结构健康（47 处 `if+return` 等价 else-if，无害）；server 侧 daemon 线程、磁盘写入、限速锁均已就绪。
- 全量 13 套件全绿（含 CDP 17 项）。

## 2026-12-31 · v3.0.2 性能与安全加固

**目标**：存档瘦身 + 服务端缓存治理 + 本机访问安全白名单三件套。资源版本不变（`?v=2.13`），SW 缓存升 `battlestock-v3.0.2`。

**存档瘦身**（`js/engine.js`）：
- 新增 `persistableRun()`：`state.snapshot`（~340 只实时快照）与 `state.universe`（~300 股名单）均为**运行时可重建数据**（启动拉 `/api/market` 与 `/api/universe` 即恢复），不写入存档；浅拷贝剔除，不动内存 state。此前每 20s 行情轮询触发的 saveRun 都把数百 KB 序列化进 localStorage + POST 双通道写盘。

**服务端性能**（`server.py`）：
- data.js 全文读取 + 双正则解析是每请求最重的固定开销（侦察兵/回测批量扫描放大）：新增 `_data_js_parsed()` **进程内缓存**（按 mtime 失效），`load_stock_codes()` 与 `sector_stocks()` 共用，缓存后每请求零 IO。
- hs300/自选股合并段 **60 秒节流**——save.json 被前端每 20s 重写，不能跟 mtime 走；60s 内自选股变更延迟可接受（`/api/history` 与 `/api/indicators` 对任意 A 股有 `code_to_secid` 兜底，不受此延迟影响）。
- 进程内缓存**条目上限治理**：`fetch_json` / `fetch_text` / `fetch_news` / `api_factors` 的 CACHE 统一 400 条 FIFO 半数淘汰（`_trim_cache`，与前端 market.js 同策略）——K 线 URL 按 code×limit×fqt 组合累积，批量扫描一天可达数千条目（每条几十 KB），无淘汰会长期占用数百 MB。

**安全加固**（`server.py`，三层防线）：
1. **Host 白名单**（防 DNS rebinding）：仅接受 `127.0.0.1 / localhost / [::1]:PORT`，其余 Host 直接 403；`do_GET` / `do_POST` / `do_OPTIONS` 全量接入。
2. **Origin 白名单**（防跨域读取）：CORS `Allow-Origin` 只对本机同源与 `file://`（Origin: null）下发，其余网页的跨域读取被浏览器拦截——防止任意网页窃取本机存档与行情。
3. **静态服务白名单**（修复重大漏洞）：此前整个根目录可被浏览器直接 GET——`config.local.json`（金十密钥）与 `data/save.json`（存档）都能被下载，而 file:// 页面恰在 Origin 白名单内，等于任何下载打开的 HTML 都能偷走密钥。现只暴露 `css/js/assets/docs` 四目录 + 根目录白名单文件（index.html / manifest.json / sw.js / favicon.ico / robots.txt），其余一律 403。
- 附带：POST `/api/save` 错误细化——非法 JSON 返回 400（原来混在 500）。

**前端防御**（`js/factors.js` + `js/ui.js`）：
- `validKlines` 对非数组输入一律按空数据处理，避免链路误传缓存键字符串时抛 TypeError。
- 回测面板缓存键独立 `panelKey` 字段，面板对象保持纯净（仅 code → klines[]）——修复 `_key` 混进面板对象后，回测/选股遍历 `Object.keys` 把字符串当 K 线处理而崩溃的隐患。

**SW 修复**（`sw.js`）：预缓存 URL 统一带 `?v=2.13` 参数，与 index.html 实际引用对齐——带参与不带参是不同缓存条目，旧列表预缓存的资源永远不会命中（白拉一遍流量）。

**版本信息**：`manifest.json` 新增 `version` 字段并同步为 **3.0.2**（PWA 更新检测需要）；README Release 徽章 v2.2.1 → **v3.0.2**。

**验证**：16 个 JS `node --check` + `py_compile` 全通过；测试矩阵 13 套件全绿——engine 15 + strategies 13 + indicators 15 + factors 69 + autoPilot 104 + backtest 66 + engine集成 18 + protective 55 + UI 14 + uiSmoke 40 + calendarReplay 32 + factor_parity 36 = **477 断言**（另 CDP 真实浏览器 17 项随 v3.0.0 入库，合计 494）。

## 2026-12-31 · v3.0.3 军师 universe 接缝回归修复 + 全版本接缝审计

**背景**：线上报告「队员小灵通无法选中，toast 显示 ⚠️ 操作异常：Cannot read properties of null (reading 'name')」。

**根因（v3.0.2 存档瘦身引入的回归，非老 bug）**：
- v2.1 起股票池架构 = data.js 基础池 36 只（含全量元数据）+ 服务端 `/api/universe`（沪深300，~300 只）+ 自选股；`syncCustomStocks` 把 universe 注册进 `CUSTOM_STOCKS`，`stockByCode` 才能解析成分股元数据。
- v3.0.2 存档瘦身把 `state.universe`（~300 股名单）从存档剔除（标注「运行时可重建」），但 main.js 的重建路径 `fetchUniverse().then` **只写了 `state.universe`，漏掉重新 `syncCustomStocks`** —— boot 首次注册时 universe 还是空的，异步到达后再没人注册 → `stockByCode` 对全部沪深300成分恒返回 `null`。
- 触发条件精确：持仓 100% 来自军师 universe 的队员（小灵通，当天唯一开托管并完成调仓者）+ 选中 + 渲染持仓表 → `s.name` 崩溃；此前 universe 随存档持久化，同步时机没问题，所以 v2.3~v3.0.1 从未触发。
- 为什么测试没拦住：军师 240+ 项测的是策略逻辑；uiSmoke/CDP 的持仓全在基础池；boot 序列（fetchUniverse 异步 + 重注册）无测试覆盖。

**修复（双保险）**：
1. **根因**：main.js `fetchUniverse().then` 补 `E.syncCustomStocks(state)` —— 恢复 v2.1 以来「universe 到达即注册」的契约。
2. **防御**：engine 新增 `stockMetaOf(state, code)`（基础池/自选股 → 快照元数据兜底，board 由代码推断）+ `boardOfCode`；`tradeBuy` / `tradeSell` / ui 持仓表 / 选股 toast 全部接入 —— 即使注册链路再断，渲染与交易也不崩。
- 附带修复：v3.0.2 后 universe 股票的手动买/卖被「暂未获取到有效行情」拒绝（`tradeBuy` 的 `!s` 闸），一并解决。
- 修复前受同一回归影响的隐性功能（已随根因修复恢复）：专精加成 `hasAffinity`、装备套装板块统计、军师板块封顶的板块分组（`buildAutoPilotPlan` 的 sector bucket）——这些静默失效比崩溃更危险。

**回归测试**：`tests/universeMeta.test.js`（9 项）：真实存档复现（渲染/选中/持仓表/手动买卖）+ boot 序列模拟（universe 异步到达后必须可解析）。

**审计结论（对 DEVLOG v1.0→v3.0.2 全量过一遍）**：其余版本接缝（v2.4 板块封顶、v2.5 基本面、v2.6 数据源、v2.7 强制离场、v3.0.0 B5/B7）核对无同类问题；classId/classById、tacticById、rarityOf、装备槽均为快照或迁移兜底，安全。

**验证**：全量 12 套件全绿 + `node --check` 通过；版本号维持 `?v=2.13`（SW network-first，强刷即生效）。

## 2026-12-31 · v3.0.4 项目更名：打倒A股大魔王 → Astock-Homecoming（本次更新）

**背景**：项目 GitHub 仓库名为 `PenroseYC/Astock-Homecoming`，游戏内名称与仓库名不一致。按用户指示全项目统一更名为 **Astock-Homecoming**。

**更名范围（60 处）**：
- **游戏内标题性文案**：`index.html`（页面标题 / 顶栏 h1 / 公会设定集标题）、`manifest.json` PWA 名称、`data.js` CONFIG.title、`i18n.js` 界面标题、`ui.js` / `share.js` 战报与名人堂水印、`engine.js` 存档导入提示。
- **周边**：`server.py` 文档与启动横幅、`start.bat`（GBK）/ `start.sh`、sw.js 头注释。
- **文档**：`README.md`、`PLAN.md`、`PLAN_AutoStockSelection.md`、`CONTRIBUTING.md`、`DEVLOG.md` 标题与版本索引。
- **代码注释头**：全部 `js/*.js`、`css/style.css`、`tests/*.test.js`。
- **版本联动**（项目维护规则）：`index.html ?v=2.13 → ?v=3.0.4`、SW 缓存 `battlestock-v3.0.2 → battlestock-v3.0.4`、`manifest.json version 3.0.2 → 3.0.4`。桌面快捷方式同步更名为 `Astock-Homecoming`。

**有意保留（游戏内剧情文案，非项目名）**：
- 成就「屠魔勇士 · 首次打倒A股大魔王」（`data.js`）
- 胜利台词「A股大魔王哀嚎」/「屠魔成功！A股大魔王倒下了」（`engine.js` / `ui.js` / `i18n.js`）
- 历史发布文档 `docs/releases/v2.2.1.md`（历史记录不改写）

**内部标识不变**：存档 `app: 'battlestock'` 校验键、SW 缓存前缀、localStorage 键名——避免存档/缓存兼容性问题。

**验证**：全量 12 测试套件全绿；`node --check` + `py_compile` 通过；改名后残留检查确认仅剩上述有意保留项。

## 2026-12-31 · v3.0.5 盘中实时涨跌气泡（本次更新）

**背景**：用户最初想要的功能——盘中行情每次自动刷新（20s 轮询）时，队员头像上方弹出气泡显示**实时组合涨跌幅**，魔王头像上方同步弹出**指数涨跌幅**；大涨大跌时追加角色吐槽台词。此前的「行情反应系统」（v1.1.0）一直没被用户看到。

**为什么此前从未呈现（两个叠加原因）**：
1. `triggerReactions` 只在「行情签名变化」时触发且**首次加载不触发**——用户基本在休市时段游玩，价格永不变 → 系统永远沉默；
2. 旧气泡只含台词、不含数字，且 |涨跌| < 1% 时连台词都没有 → 平时完全无感知。

**实现（js/ui.js + css/style.css）**：
- 新增 `showLiveBubbles(state)` + `showQuoteBubble(host, chg, quip)`：队员按 `memberDayChgPct`（组合实时市值 / 上一结算净值 − 1）计算涨跌幅；魔王按对应指数 `chgPct`。
- 触发挂载在 render 尾部，独立签名 `lastBubbleSig`：**每轮行情快照都弹（含首次加载与休市时段）**，签名不变不重弹；与 triggerReactions（动画，仅价格变化）互补。
- 气泡形态：数字为主体（+0.85% 红涨 / 绿跌，红涨绿跌配色）+ ≥1% 追加既有 QUIPS 台词（1/3/5 三档复用原分档）、≥3% 金色强调样式；弹入 pop 动画，3.6s 淡出自动移除；同宿主重复弹时先移除旧气泡。

**踩坑（真实浏览器时序，DOM 桩测不到）**：气泡最初内嵌在宿主卡片容器里，但 `fetchUniverse` 回调与快讯刷新都会整格重绘 `innerHTML`——气泡挂上几毫秒就被清除，且签名不变不重弹，等于永远看不见。定位过程：CDP 探针 + `addScriptToEvaluateOnNewDocument` 埋 appendChild 计数钩子，实锤气泡在 2.4s 被正确创建（`+2.18% 就这点本事？`）但随即消失。修复：气泡改 `position: fixed` 挂在 `document.body`、按宿主 `getBoundingClientRect()` 实时坐标锚定（底部箭头指向头像），彻底脱离重绘容器。

**回归**：`tests/cdpSmoke.js` 新增真实浏览器断言「实时涨跌气泡出现（轮询等待行情快照渲染后弹出）」——注意 cdpSmoke 基于 `git archive HEAD`，断言仅在代码提交后生效。

**视觉调优（用户反馈「框小、数字被遮挡」）**：headless 截图实测（Page.captureScreenshot + getBoundingClientRect 量尺寸）确认两点——①气泡数字 15px 与游戏粗大卡通 UI 不协调；②首屏登录弹窗 `modal-mask`（z-index 70）压住气泡（60）。修复：数字 15→19px 加粗、气泡加宽（min-width 86px、描边 3px）、台词 12.5px；弹窗打开时推迟 1.5s 补弹（`lastBubbleSig` 延迟置位，关掉弹窗后自动呈现）。实测尺寸：带台词气泡 90×42 → 110×57。

**验证**：全量 12 套件全绿；`node --check` 通过；CDP 真实浏览器冒烟（提交后含气泡断言）通过。

## 2026-12-31 · v3.0.6 外科手术式刷新（本次更新）

**背景**：用户反馈「每次行情刷新整个界面都跟着动，选股滑动、打字完全没法进行」——20s 行情轮询触发全页 render，所有区块无条件 innerHTML 重建：内容没变的区块也被重画（闪动、悬停丢失、滚动位置重置、动画重启）。

**实现（js/ui.js）**：
- 新增 `sectionWriter(id)` 区块写入器：新 authored HTML 与上次一致时**直接跳过写入**（零 DOM 操作）；变化时写入后按序恢复可滚动子元素的滚动位置（`captureScrolls` / `restoreScrolls`，按容器内节点序号匹配）。
- 接入全部 11 个热路径区块：boss-list / news-slot / guild-slot / tactic-slot / squad-slot / trade-slot / health-slot / risk-slot / strategist-slot / scout-slot / sector-boss-slot——各渲染函数仅把 `getElementById(...)` 换成 `sectionWriter(...)`，零逻辑改动。
- **news-slot 专项修复**：后台轮询快讯（`refreshNews → loadNews(opts.background)`）不再渲染「加载中」中间态——此前每轮轮询 news-slot 都经历「原内容→转圈→原内容」的双重重写；用户主动点标签/搜索仍保留转圈反馈。

**效果（CDP 探针双观测实测：节点标记 + 内容对比）**：轮询重绘后 boss/guild/tactic/sector-boss/news 五区块 **DOM 节点原封未动**（`NODE_KEPT / content_SAME`），仅 health-slot 因「数据年龄」实时计数合法重写。休市时段页面完全静止；盘中只有价格相关内容局部更新。

**盘中行为说明（交互保护矩阵，与休市行为的差别）**：
- **打字**：焦点在任何输入框/下拉框时整轮重绘直接跳过（v1.1.0 起）；IME 组字期间冻结渲染并暂存，组字结束补渲染；搜索框特殊路径（`inTradeSearch`）重建后自动归还焦点与光标位置，输入内容实时同步进 `stockKeyword`，重建后原样恢复——三层保护叠加，打字完全不断。
- **滚动**：价格变化导致区块重建时，`captureScrolls`/`restoreScrolls` 把所有可滚动子容器的位置按原样放回；价格未变的区块零重绘。
- **残留的细微点（如实记录）**：被重建区块那一帧有毫秒级浏览器重绘，`:hover` 因跟随指针位置即刻自动恢复；极罕见边界——恰逢重建瞬间用鼠标拖选文字会丢选中（滚动/点击/悬停均不受影响，点击为事件委托）。
- **盘中模拟实测（2026-12-31 完成，CDP 探针 + fetch 钩子注入 +2% 价格）**：
  - 测试A（滚动保护）：价格变动触发交易台重建后，容器 scrollTop 精确恢复（80/80），且新价格已渲染（茅台 1568.00 = 服务端价 ×1.02）✅
  - 测试B（打字保护）：跨两轮轮询重绘，搜索框输入值「平安银行」、焦点、光标位置全部完整保留（搜索框为实时过滤设计，重绘属预期）✅
  - **过程中发现并修复**：`captureScrolls` 原先只捕获子元素滚动位置，漏掉**容器自身**的 scrollTop——已补齐（容器内部重写不会自动保留自身滚动，必须显式恢复）。
  - 真实开盘的最终体感仍欢迎用户实测复核；若有残留卡顿，候选优化为 health-slot「数据年龄」量化更新（每 60s 一档）。

**验证**：全量 12 套件全绿；CDP 真实浏览器冒烟 18/18；`node --check` 通过。资源版本升至 `?v=3.0.6` / SW `battlestock-v3.0.6` / manifest 3.0.6。

---

## 当前状态（v3.0.6 · 2026-12-31）

**版本线**：v1.0 纯净版 → v1.1~v2.0 路线图全量 → v2.2 战斗规则重做 → v2.3~v2.9 军师自动驾驶全链路 → v3.0.0 收官（B5/B7/P3）→ v3.0.1 稳定性 → v3.0.2 性能与安全 → v3.0.3 军师 universe 接缝回归修复（+ 启动器升级：start.bat 自动开浏览器/端口检测 + 桌面快捷方式）→ v3.0.4 项目更名 Astock-Homecoming → v3.0.5 盘中实时涨跌气泡（含视觉调优与弹窗遮挡修复）→ **v3.0.6 外科手术式刷新**。

**测试矩阵（12 套件全绿）**：
- engine 15 / strategies 13 / indicators 15 / factors 69 / autoPilot 104 / autoPilotBacktest 66 / autoPilotEngine 18 / autoPilotProtective 55 / autoPilotUi 14 / uiSmoke 40 / calendarReplay 32 / universeMeta 9 / factor_parity 36（Python）
- 另有 `tests/cdpSmoke.js` 真实浏览器 CDP 冒烟 **18 项**（v3.0.5 起含「实时涨跌气泡出现」断言）；`node --check` 全 JS + `py_compile` 通过。

**资源版本**：`index.html ?v=3.0.6` / SW `battlestock-v3.0.6`（JS/CSS network-first，改动强刷即生效；SW 缓存名单升级时需递增缓存名）。

**维护规则（历轮踩坑沉淀）**：
1. else-if 事件委托链中插入分支必须用 `else-if`，独立 `if` 会短路统一尾部（v2.9/v3.0.0 教训）。
2. 文件改动一律走 edit/patch 工具，绝不用 shell 文本管道（UTF-8 多字节破坏教训，v2.3）。
3. 外部数据源不可靠时功能必须优雅降级 + 如实披露覆盖率，不拿残缺数据当有效数据（v2.4/v2.6 教训）。
4. 涉及外部数据源的结论必须先实测再写文档（v2.5 教训）。
5. 从存档剔除的「可重建」字段，必须同时核对其运行时重建路径是否补齐所有下游注册（v3.0.3 教训）。

**启动方式**：双击桌面快捷方式「Astock-Homecoming」（或项目根目录 `start.bat`）——自动检测端口占用、2 秒后自动打开浏览器；关闭窗口即停止服务。存档权威副本在 `data/save.json`。

**维护规则（历轮踩坑沉淀，续）**：
6. cdpSmoke / 探针基于 `git archive HEAD` 导出已提交代码——**验证未提交的新代码前必须先 commit**，否则测的是旧代码（v3.0.5 教训）。
7. 挂在重绘容器（innerHTML 整格重建）里的临时浮层会被随手清除——**浮层一律 `position: fixed` 挂 `document.body`，按 `getBoundingClientRect()` 锚定**（v3.0.5 气泡教训）；弹窗遮罩层之下不放交互元素，弹窗打开时的提示类浮层应推迟到弹窗关闭后补显。

**未完成事项**：见 `PLAN.md` 第五节（财报因子 ROE 等因无数据源按用户指示不做）。另：GitHub 同步与 v3.0.6 Release 已完成（2026-12-31）；盘中刷新已通过模拟实测（价格变动下滚动/输入保护全过，见 v3.0.6 条目），真实开盘体感欢迎复核。
