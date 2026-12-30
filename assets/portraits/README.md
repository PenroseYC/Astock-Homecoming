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

## 轮换/板块魔王立绘（v2.1 起自动发现）

`js/portraits.js` 对任意魔王 id 按约定查找 `boss_<id>.png`，文件存在即自动生效，无需改代码；缺失时回退内置 SVG。阶段立绘按 `boss_<id>_enraged.png` / `boss_<id>_final.png` 约定，缺失时回退基础立绘再退 SVG。

| 文件名 | 魔王 | 一句话形象 |
|---|---|---|
| `boss_zz1000.png` | 千军千魔（中证1000） | 橙色群魔乱舞的小怪军团之王，杂乱旗帜与散户锄头 |
| `boss_gem.png` | 创指狂徒（创业板指） | 玫红色二十厘米冲刺的野兽魔王，速度线与题材光环 |
| `boss_hs300.png` | 白马重骑（沪深300） | 钢蓝色重骑兵团长，白马头盔与权重巨盾 |
| `boss_baijiu.png` | 醉卧沙场（白酒） | 酒红色酒坛魔王，醉眼惺忪、酒香绿雾 |
| `boss_chip.png` | 纳米暴君（芯片） | 紫色晶圆暴君，纳米蚀刻光刃与电路纹身 |
| `boss_newenergy.png` | 锂海狂潮（新能源） | 翡翠绿电池潮魔，锂电芯光柱与充电光环 |
| `boss_bank.png` | 金库巨兽（银行） | 炭黑色金库兽，金币鳞甲与保险柜胸膛 |
| `boss_broker.png` | 佣兵统帅（券商） | 猩红佣兵将，军刀与订单卷轴，佣金徽记 |
| `boss_pharma.png` | 神农毒娘（医药） | 青碧色炼丹女巫，毒雾药瓶与草药法阵 |
| `boss_consumer.png` | 烟火霸主（消费） | 橙色烟花暴君，鞭炮与购物袋武器 |
| `boss_dividend.png` | 长青树王（红利） | 深绿年轮树灵，树皮铠甲与分红金币 |
| `boss_ai.png` | 算力魔神（AI算力） | 赤红GPU魔神，算力光束与数据流披风 |
| `boss_software.png` | 代码帝王（软件） | 天蓝代码皇帝，括号权杖与终端面罩 |
| `boss_zhongte.png` | 国资守护神（中特估） | 钢灰国企守护神，红色印章与铁幕盾牌 |
| `boss_finance.png` | 资本巨鳄（金融） | 暗紫资本巨鳄，漩涡徽记与保险契约卷轴 |

## 统一美术规范（供生图模型使用）

> Chinese cartoon MMORPG character portrait, chibi head-and-shoulders, bold dark ink outlines, cel shading, warm parchment and gold palette, inspired by classic 2000s Chinese web game art like 我叫MT, centered on a flat warm cream background, no text, no watermark, square 1:1

若模型输出的扩展名不是 `.png`，请重命名为上表文件名；同一职业多名队员会由 `js/portraits.js` 自动施加轻微色相偏移区分。

> 注：本轮生图调用因 OpenCode 账户余额为空未能生成（模型 `opencode/muse-image-2.0` 为计费模型）。充值后按上表生成并把文件放入本目录即可自动生效。

## 生图提示词模板（每只魔王替换【形象描述】即可）

```
Chinese cartoon MMORPG boss portrait, chibi head-and-shoulders, bold dark ink outlines, cel shading, warm parchment and gold palette with 【主色】 accents, 【形象描述】, menacing but cute expression, centered on a flat light warm-gray background, no text, no watermark, square 1:1, 1024x1024
```

阶段立绘（可选，狂暴/终局）：在基础词后追加 `, enraged phase, glowing eyes, cracked armor, flame aura` 或 `, final phase, darker aura, crown of thorns, overwhelming presence`，文件名加 `_enraged` / `_final` 后缀。
