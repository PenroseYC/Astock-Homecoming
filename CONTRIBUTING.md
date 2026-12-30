# 贡献指南

感谢对「打倒A股大魔王」的关注！本项目是一个伪装成 RPG 的 A 股组合查看器，欢迎提交 Issue 与 Pull Request。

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
# 语法检查
node --check js/data.js && node --check js/market.js && node --check js/engine.js \
  && node --check js/ui.js && node --check js/main.js && node --check js/portraits.js
python -m py_compile server.py jin10_mcp.py

# 引擎自检（应输出 11/11 通过）
node tests/engine.test.js
```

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
│   ├── data.js         # 静态设定（股票池/职业/魔王/成就）
│   ├── market.js       # 行情数据源（同源 /api 或本地代理）
│   ├── engine.js       # 纯规则引擎（账户/交易/养成/结算/分析）
│   ├── portraits.js    # 角色立绘插槽（PNG 优先，SVG 兜底）
│   ├── ui.js           # 渲染与事件委托
│   └── main.js         # 启动与行情轮询
├── server.py           # 本地服务：静态托管 + /api/* 代理
├── jin10_mcp.py        # 金十 MCP 客户端
├── tests/engine.test.js# 引擎自检
├── assets/portraits/   # 角色立绘 PNG（可选，缺失时回退 SVG）
└── docs/               # 设计文档与开发日志
```

## 安全注意事项

- `config.local.json` 已在 `.gitignore` 中排除，请勿手动提交。
- `data/cache/` 为本地行情缓存，已排除。
- 所有行情/资讯均来自公开接口，仅供娱乐，不构成投资建议。
