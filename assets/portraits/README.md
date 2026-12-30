# 角色立绘插槽 · 生图模型替换说明

当前页面使用 `js/ui.js` 内置的手绘 SVG 卡通立绘兜底；`js/portraits.js` 会优先加载本目录下的 PNG 立绘，文件不存在时自动回退 SVG（无需改代码）。

## 所需文件（1:1 正方形，建议 1024×1024）

| 文件名 | 角色 | 定位 |
|---|---|---|
| `bull.png` | 铁壁战士 | 橙色重甲、牛角头盔、圆盾，憨厚稳重 |
| `mage.png` | 算力法师 | 紫色尖帽、火焰法杖，机灵少女 |
| `priest.png` | 红利牧师 | 金色光环、白绿长袍、圣典，温柔治愈 |
| `rogue.png` | 追涨盗贼 | 酒红兜帽、双匕首，狡黠眨眼 |
| `hunter.png` | 赛道猎人 | 绿色兜帽、长弓羽箭，目光锐利 |
| `paladin.png` | 圣光骑士 | 金银板甲、日光圣盾，英气凛然 |
| `boss_sse.png` | 沪指铁卫 | 绿色重甲牛角魔王、巨盾，压迫感 |
| `boss_star.png` | 科创炎魔 | 紫色烈焰魔王、青紫电光、尖角王冠 |

## 统一美术规范（供生图模型使用）

> Chinese cartoon MMORPG character portrait, chibi head-and-shoulders, bold dark ink outlines, cel shading, warm parchment and gold palette, inspired by classic 2000s Chinese web game art like 我叫MT, centered on a flat warm cream background, no text, no watermark, square 1:1

若模型输出的扩展名不是 `.png`，请重命名为上表文件名；同一职业多名队员会由 `js/portraits.js` 自动施加轻微色相偏移区分。

> 注：本轮生图调用因 OpenCode 账户余额为空未能生成（模型 `opencode/muse-image-2.0` 为计费模型）。充值后按上表生成并把文件放入本目录即可自动生效。
