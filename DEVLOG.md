# 开发日志 · 打倒A股大魔王

> 记录从 0 到当前版本的演进、关键决策、踩坑与验证结果。最后更新：2026-12-30。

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

## 当前状态

已完成一个**可独立部署的 Web 端**（静态托管 + API 代理）、**Git 仓库初始化**与**完整文档**。后续路线见 `PLAN.md`（P2 RPG 机制丰富化、P3 工程化）。

## 2026-12-30 · v1.1.0（纯净版发布）

**本次阶段：v1.1.0 交互与养成大版本**

1. **头像系统修复与落地**：修复 `js/portraits.js` 的 onerror 兜底顺序（先移除 img 导致 fallback 永不显示）与 BASE 路径解析（`assets/portraits/` 误算为 `js/assets/portraits/`）；补齐 `.portrait-*` CSS。8 张日漫风立绘（6 职业 + 双魔王）正式生效，支持色相偏移区分同职业多队员。
2. **实时指数看板**：顶栏新增上证指数/科创50 实时 chip（价格+涨跌额+涨跌幅，红绿分色）；K线黑山双魔王卡新增 `.index-quote` 行情条（含报价时间），原 tag 改为「今日结算基准」。
3. **全市场股票池**：server 新增 `/api/search`（东财 suggest，沪深主板/科创/创业板全 A 股，过滤 ST/退市/北交所）与 `/api/quotes`（自定义股批量行情）；东财行业 f100 → 游戏 11 板块映射（未命中保留原行业名）。前端新增自选股注册表（`state.extraStocks` 随存档持久化）、全市场搜索 UI、⭐自选标记、行业列。
4. **交易体验**：搜索框移至买入表单上方；输入防抖 300ms + IME 组字冻结（composition 期间不重绘）；回车选第一条结果；快捷仓位按钮（全仓/半仓/1/3仓/1/4仓，自动算手数含佣金校验）；卖出侧新增半仓按钮。
5. **行情刷新不打断输入**：render() 焦点感知——焦点在输入框/下拉框时跳过行情重绘；IME 组字期间冻结并暂存状态（`pendingRenderState`），compositionend 后补渲染；搜索框重绘后归还焦点与光标。
6. **行情反应动画系统**：价格签名变化时触发——队员按当日盈亏分三档（bounce/shake + 绿/红光晕，±5% 金色爆发/地震滤镜），魔王按指数涨跌分 hurt/smug 三档；台词气泡（ member 12 组 / boss 6 组台词汇）2.6s 淡出；可选 PNG 特效层 `assets/fx/`（js/fx.js 加载器，缺失自动退回 CSS）。
7. **服务端缓存修复**：磁盘缓存从「常规数据源」降级为「上游失败兜底」（原来磁盘 30min 缓存命中即返回，压死实时性，实测报价落后 19 分钟）；行情 TTL 300s → 60s。
8. **存档本地化**：新增 `GET/POST /api/save`，存档权威副本写 `data/save.json`（原子写、10MB 上限）；localStorage 降级为启动缓存，旧档自动迁移；engine 新增 `hydrate()`。
9. **等级系统扩容（娱乐向）**：上限 10 → 500 级；经验曲线软上限（前 50 级线性、之后固定 1250 XP/级，全程约 59.3 万 XP）；成长收益递减（输出趋近 +30%、承伤 -15% 封顶）；天赋点每 5 级 1 点（满级 100 点）；称号 5 阶 → 26 阶（每 20 级，带图标与 8 档 tier 分色徽章）；出战保底 10 XP（xpDailyBase）。
**验证**：`node --check` 全部通过；`node tests/engine.test.js` 11/11 通过；`/api/search`（茅台/科创）、`/api/quotes`（600519/688981/300750/002410）、`/api/save` GET/POST 回环实测正常；腾讯直连报价时间推进验证（14:52:12 → 14:53:18）。
