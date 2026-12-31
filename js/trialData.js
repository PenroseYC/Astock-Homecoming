/* Astock-Homecoming · 历练系统静态设定（试炼塔 / 职业技能 / 属性 / 品阶词条 / 转职 / 副本 / 商店）
 * 纯数据无逻辑，Node 可 require。图片约定见 assets/trial/README.md（本地）：
 * assets/trial/{mon|elite|boss}_<id>.webp、bg_zone<N>.webp、banner_trial.webp、emblem_trial.webp，
 * 由 tools/optimize_trial_assets.py 从 1024² PNG 原图压缩而来；缺失自动回退 emoji / 渐变。 */
(function (root, factory) {
  const data = factory();
  if (typeof module === 'object' && module.exports) module.exports = data;
  root.TrialData = data;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const IMG_EXT = '.webp';
  const IMG_DIR = 'assets/trial/';
  const trialImg = name => IMG_DIR + name + IMG_EXT;
  // ===== 区域（5 区 × 100 层）=====
  // monsters: 每区 4 种小怪，非整十层随机抽 3 种上阵
  const ZONES = [
    {
      zoneId: 1, name: '青岚密林', rangeL: 1, rangeR: 100, color: '#4a7c5d', emoji: '🌿',
      monsters: [
        { id: 'ent', name: '藤蔓妖', emoji: '🌿', hpMul: 1.0, atkMul: 1.0 },
        { id: 'shroom', name: '菇菇怪', emoji: '🍄', hpMul: 1.1, atkMul: 0.9 },
        { id: 'wasp', name: '铁喙蜂', emoji: '🐝', hpMul: 0.8, atkMul: 1.2 },
        { id: 'tortoise', name: '石背龟', emoji: '🐢', hpMul: 1.3, atkMul: 0.7 }
      ],
      elite: { id: 'wolf', name: '苍林巨狼', emoji: '🐺' },
      boss: { id: 'treant', name: '古树魔像', emoji: '🌳' }
    },
    {
      zoneId: 2, name: '赤焰熔谷', rangeL: 101, rangeR: 200, color: '#d64620', emoji: '🔥',
      monsters: [
        { id: 'salamander', name: '火蜥', emoji: '🦎', hpMul: 1.0, atkMul: 1.0 },
        { id: 'imp', name: '火焰小妖', emoji: '🔥', hpMul: 1.1, atkMul: 0.9 },
        { id: 'bat', name: '熔岩蝠', emoji: '🦇', hpMul: 0.8, atkMul: 1.2 },
        { id: 'golem', name: '焦岩傀儡', emoji: '🪨', hpMul: 1.3, atkMul: 0.7 }
      ],
      elite: { id: 'magma', name: '熔岩巨灵', emoji: '🌋' },
      boss: { id: 'dragon', name: '炎心魔龙', emoji: '🐉' }
    },
    {
      zoneId: 3, name: '幽霜墓原', rangeL: 201, rangeR: 300, color: '#5ba3c4', emoji: '❄️',
      monsters: [
        { id: 'spider', name: '冰晶蛛', emoji: '🕷️', hpMul: 1.0, atkMul: 1.0 },
        { id: 'sylph', name: '霜灵', emoji: '👻', hpMul: 1.1, atkMul: 0.9 },
        { id: 'skeleton', name: '骸骨兵', emoji: '💀', hpMul: 0.8, atkMul: 1.2 },
        { id: 'raven', name: '霜羽鸦', emoji: '🐦', hpMul: 1.3, atkMul: 0.7 }
      ],
      elite: { id: 'deathknight', name: '霜甲骑士', emoji: '🛡️' },
      boss: { id: 'bonedragon', name: '冰霜骨龙', emoji: '🐲' }
    },
    {
      zoneId: 4, name: '雷鸣天阙', rangeL: 301, rangeR: 400, color: '#8b6f9e', emoji: '⚡',
      monsters: [
        { id: 'falcon', name: '雷光隼', emoji: '🦅', hpMul: 1.0, atkMul: 1.0 },
        { id: 'sylph2', name: '风灵', emoji: '🌪️', hpMul: 1.1, atkMul: 0.9 },
        { id: 'gargoyle', name: '石像鬼', emoji: '🗿', hpMul: 0.8, atkMul: 1.2 },
        { id: 'puppet', name: '机关傀儡', emoji: '⚙️', hpMul: 1.3, atkMul: 0.7 }
      ],
      elite: { id: 'griffin', name: '雷霆狮鹫', emoji: '🦁' },
      boss: { id: 'titan', name: '雷霆泰坦', emoji: '⚡' }
    },
    {
      zoneId: 5, name: '混沌魔渊', rangeL: 401, rangeR: 500, color: '#5d2e3f', emoji: '👹',
      monsters: [
        { id: 'shade', name: '暗影小鬼', emoji: '😈', hpMul: 1.0, atkMul: 1.0 },
        { id: 'eye', name: '深渊魔眼', emoji: '👁️', hpMul: 1.1, atkMul: 0.9 },
        { id: 'tentacle', name: '虚空触手', emoji: '🐙', hpMul: 0.8, atkMul: 1.2 },
        { id: 'general', name: '混沌魔将', emoji: '⚔️', hpMul: 1.3, atkMul: 0.7 }
      ],
      elite: { id: 'maw', name: '噬界巨口', emoji: '🌀' },
      boss: { id: 'demonlord', name: '深渊魔君', emoji: '👹' }
    }
  ];

  // ===== 职业技能（6 职业 × 3 技能）=====
  // 职业 id 与主线 js/data.js CLASSES 对齐：bull/mage/priest/rogue/hunter/paladin
  // auto: 'first' = 满足 when 时优先放；ult = 主动大招（CD 回合，AI 默认放）；passive = 全程生效
  // 技能阶数 = 1 + floor((lv-1)/20)，每阶效果 +5%（引擎按 SKILL_SCALE_PER 线性放大）
  const SKILLS = [
    {
      classId: 'bull',
      auto: 'first',
      passive: { name: '不屈', desc: '自身生命首次 <30% 时回复 20% 生命（每场 1 次）' },
      ult: { name: '磐石壁垒', cd: 12, type: 'shieldTeam', value: 0.25, dur: 5, selfHeal: 0.10, desc: '全队减伤 +25% 持续 5 回合，并回复自身 10% 生命' }
    },
    {
      classId: 'mage',
      auto: 'enemyCount', // 敌人 ≥2 放群攻
      passive: { name: '元素专注', desc: '对生命 >50% 的敌人伤害 +20%' },
      ult: { name: '烈焰风暴', cd: 10, type: 'aoe', value: 1.4, desc: '对全部敌人造成 140% 伤害' }
    },
    {
      classId: 'priest',
      auto: 'lowestAlly', // 队友 <65% 血放治疗
      passive: { name: '祝福', desc: '全队受到的治疗 +20%' },
      ult: { name: '愈合祷言', cd: 12, type: 'heal', value: 0.22, target: 2, desc: '为生命最低的 2 名队友回复 22% 最大生命' }
    },
    {
      classId: 'rogue',
      auto: 'lowEnemyHp', // 目标 <30% 血放连击
      passive: { name: '致命', desc: '对生命 <30% 的敌人伤害 +40%' },
      ult: { name: '连环刃', cd: 9, type: 'multi', value: 0.8, hits: 3, desc: '对目标连击 3 次，每次 80%（各自判暴击）' }
    },
    {
      classId: 'hunter',
      auto: 'mark',
      passive: { name: '鹰眼', critRateBonus: 0.10, desc: '暴击率 +10%' },
      ult: { name: '追猎标记', cd: 14, type: 'mark', value: 0.15, dur: 6, desc: '标记当前目标 6 回合，全队对其伤害 +15%' }
    },
    {
      classId: 'paladin',
      auto: 'allyShield', // 队友无护盾时放护盾
      passive: { name: '光环', atkBonus: 0.08, desc: '全队攻击 +8%' },
      ult: { name: '圣光护盾', cd: 14, type: 'shieldTeamHp', value: 0.18, dur: 6, desc: '全队获得 18% 最大生命护盾 6 回合' }
    }
  ];
  const SKILL_SCALE_PER = 0.05; // 技能阶数每阶 +5%
  const NORMAL_ATK = {
    bull: { name: '盾击', value: 1.5 }, mage: { name: '奥术弹', value: 1.8 },
    priest: { name: '圣光', value: 1.2 }, rogue: { name: '影袭', value: 1.6 },
    hunter: { name: '穿云箭', value: 1.7 }, paladin: { name: '圣裁', value: 1.5 }
  };

  // ===== 属性点（5 条，取代旧天赋）=====
  const ATTRS = [
    { id: 'atk', name: '力量', icon: '💪', desc: '攻击 +2% / 点', cap: 150 },
    { id: 'hp', name: '体魄', icon: '❤️', desc: '生命 +3% / 点', cap: 150 },
    { id: 'def', name: '铁骨', icon: '🛡️', desc: '减伤 +0.4% / 点', cap: 150 },
    { id: 'crit', name: '锐眼', icon: '🎯', desc: '暴击率 +0.2%、暴伤 +0.6% / 点', cap: 150 },
    { id: 'luck', name: '鸿运', icon: '🍀', desc: '经验/金币 +1.5%、掉宝 +0.5% / 点', cap: 150 }
  ];
  const ATTR_CAP = 150;
  const RESPEC_BASE = 100; // 洗点：首次免费，之后 100 金币/次

  // ===== 品阶（5 阶，沿用稀有度命名）=====
  // e = 品阶系数；主属性 = 基值 × e × (1 + 0.04×enh)
  const RARITY = [
    { rarity: 1, name: '白', chName: '普通', e: 1.0, affixes: 1, color: '#9a9a9a' },
    { rarity: 2, name: '绿', chName: '精良', e: 1.6, affixes: 2, color: '#4f8c4f' },
    { rarity: 3, name: '蓝', chName: '稀有', e: 2.6, affixes: 3, color: '#4a7cff' },
    { rarity: 4, name: '紫', chName: '史诗', e: 4.2, affixes: 3, color: '#9b6dd9' },
    { rarity: 5, name: '金', chName: '传说', e: 6.6, affixes: 4, color: '#ffd700' }
  ];
  // 装备槽位主属性基值（e 系数乘算；饰品/宝物为百分比词条基值）
  const SLOTS = [
    { id: 'weapon', name: '武器', icon: '⚔️', main: 'atk', mainBase: 200 },
    { id: 'armor', name: '防具', icon: '🛡️', main: 'hp', mainBase: 1000 },
    { id: 'trinket', name: '饰品', icon: '💍', main: 'critRate', mainBase: 0.005, main2: { k: 'critDmg', base: 0.02 } },
    { id: 'relic', name: '宝物', icon: '🏮', main: 'xpPct', mainBase: 0.03, multi: true }
  ];
  // 分解产出强化石
  const DISENCHANT_STONES = { 1: 1, 2: 2, 3: 4, 4: 8, 5: 16 };

  // ===== 副词条池（基值 × e × 随机 0.8–1.2）=====
  const AFFIXES = [
    { k: 'atkPct', name: '攻击', unit: '%', base: 3 },
    { k: 'hpPct', name: '生命', unit: '%', base: 4 },
    { k: 'drPct', name: '减伤', unit: '%', base: 0.8 },
    { k: 'critRate', name: '暴击率', unit: '%', base: 0.6 },
    { k: 'critDmg', name: '暴伤', unit: '%', base: 4 },
    { k: 'skillPct', name: '技能伤害', unit: '%', base: 3 },
    { k: 'xpPct', name: '经验', unit: '%', base: 4 },
    { k: 'goldPct', name: '金币', unit: '%', base: 5 },
    { k: 'dropPct', name: '掉宝', unit: '%', base: 2 }
  ];

  // ===== 强化 =====
  const ENHANCE_CFG = {
    maxLevel: 15,
    baseCost: 200,          // cost = round(baseCost × (enh+1)^2 × e)
    costExp: 2,
    stoneCost: 2,           // +11 起每级另耗强化石 ×2
    stoneStartLevel: 11
  };

  // ===== 升阶（绿→蓝→紫→金）=====
  const ASCEND_CFG = {
    blueprintCost: { 2: 3, 3: 6, 4: 12 },  // 当前品阶 → 下一品阶消耗图纸
    coinCostBase: 5000,                     // 金币 = round(base × e_新)
    keepEnh: true                           // 主属性按新系数重算，强化等级保留
  };

  // ===== 转职（5 转）=====
  const JOB_TIERS = [
    { tier: 1, name: '破凡', unlockLv: 100, unlockFloor: 100, mul: 1.30, unlockRarity: 3 },
    { tier: 2, name: '凝魂', unlockLv: 200, unlockFloor: 200, mul: 1.30, unlockRarity: 4 },
    { tier: 3, name: '化灵', unlockLv: 300, unlockFloor: 300, mul: 1.30, unlockRarity: 5 },
    { tier: 4, name: '通神', unlockLv: 400, unlockFloor: 400, mul: 1.30, unlockRarity: 5 },
    { tier: 5, name: '登神', unlockLv: 500, unlockFloor: 500, mul: 1.30, unlockRarity: 5 }
  ];

  // ===== 每日副本（自然日 0 点重置）=====
  const DUNGEONS = [
    { id: 'exp', name: '木桩阵', icon: '🪵', desc: '当前挂机层 2 小时期望经验', count: 2 },
    { id: 'gold', name: '藏宝洞', icon: '💰', desc: '2 小时期望金币 + 强化石 ×6', count: 2 },
    { id: 'gear', name: '熔炉', icon: '🔥', desc: '1 件装备（保底蓝，≥2 转保底紫）+ 图纸 ×1 + 强化石 ×5', count: 2 }
  ];
  const SPEEDUP_CFG = { minFloor: 10, hours: 2 }; // 极速挂机：需 bestFloor ≥ 10，立即到账 2 小时收益

  // ===== 试炼商店（每日 0 点换 3 个商品，种子 = 当日日期）=====
  const SHOP_POOL = [
    { id: 'blue_box', name: '蓝装箱', icon: '🎁', cost: 120, type: 'box', rarity: 3 },
    { id: 'purple_box', name: '紫装箱', icon: '🎁', cost: 400, type: 'box', rarity: 4 },
    { id: 'stones_10', name: '强化石 ×10', icon: '💎', cost: 60, type: 'stones', amount: 10 },
    { id: 'blueprints_2', name: '图纸 ×2', icon: '📐', cost: 80, type: 'blueprints', amount: 2 },
    { id: 'speedup_1', name: '极速挂机券', icon: '⚡', cost: 40, type: 'speedup', amount: 1 },
    { id: 'gold_bag', name: '金币袋（=2h 挂机金币）', icon: '💰', cost: 50, type: 'gold', hours: 2 }
  ];
  const SHOP_SIZE = 3;

  // ===== 推荐战力（每 50 层一档，档内几何插值）=====
  // v4.2 重标定：取标准玩家（trial.test.js §13 模拟器）首次通关该层时的队伍战力；501+ 巅峰层沿用末档。
  const REC_POWER = [
    { l: 1, power: 2400 },
    { l: 50, power: 56000 },
    { l: 100, power: 150000 },
    { l: 150, power: 280000 },
    { l: 200, power: 360000 },
    { l: 250, power: 620000 },
    { l: 300, power: 720000 },
    { l: 350, power: 920000 },
    { l: 400, power: 1700000 },
    { l: 450, power: 2200000 },
    { l: 500, power: 2650000 }
  ];

  // ===== 巅峰层词缀（Phase 3：501+ 每周轮换 1 条，种子 = ISO 周）=====
  const PEAK_AFFIXES = [
    { id: 'fury', name: '狂怒', desc: '敌人攻击 +15%，我方输出 +25%', enemyAtkMul: 1.15, ourDmgMul: 1.25 },
    { id: 'iron', name: '铁壁', desc: '敌人生命 +30%，我方输出 +10%', enemyHpMul: 1.30, ourDmgMul: 1.10 },
    { id: 'greed', name: '贪欲', desc: '掉落 +100%，敌人攻击 +10%', dropMul: 2.0, enemyAtkMul: 1.10 }
  ];

  // ===== 历练成就（新增 5；旧 veteran/level_* 改由历练升级判定，talent_master 改属性 150）=====
  const TRIAL_ACHIEVEMENTS = [
    { id: 'trial_first', name: '初入试炼', desc: '通关试炼塔第 1 层' },
    { id: 'trial_streak10', name: '连破好手', desc: '自动连破 10 层' },
    { id: 'trial_floor500', name: '登顶英雄', desc: '通关试炼塔第 500 层' },
    { id: 'trial_purple', name: '斩获紫装', desc: '获得首件紫色品阶装备' },
    { id: 'trial_gold', name: '传说降临', desc: '获得首件金色品阶装备' }
  ];

  // ===== 配置常量 =====
  // 标定（v4.2.0，模拟器守门：tests/trial.test.js §13，目标 PLAN §4.2「对应天」列，G3「约 28 天登顶」）
  // - v4.1.0 的标定是在模拟器把每场胜利当失败的 bug 下做的（settleBattle().win 恒 false、不加点不转职），
  //   修正后的标准玩家 2.3 天就 Lv500 + 500 层全通；v4.2 按 §10.2「只调系数」重标：
  // - 敌人 HP 按 L^1.56、ATK 按 L^1.10 增长：首日前 10 层 1~8 回合、20~30 层 12~22 回合，全程零 60 回合超时；
  //   500 层约第 13 天到顶，之后在顶层挂机练级，Lv500 + 5 转约第 27 天（→ 开放巅峰层）；
  // - xpNeed(lv) = round(18 × lv^2.2)、xpKill=38：Lv100/200/300/400 分别落在第 1/5/10/18 天（±8%）。
  const TRIAL_CFG = {
    maxLevel: 500,
    maxTier: 5,
    maxFloor: 500,              // 主塔封顶；通关 500 层 + 任一出战队员 5 转 → 开放 501+ 巅峰层（层数无限）
    peakBossHpMul: 1.5,         // 巅峰层每 50 层的「强化首领」：在首领倍率之上再乘
    peakBossAtkMul: 1.15,
    maxBag: 50,
    maxCodex: 30,
    offlineMaxSec: 43200,      // 12 小时封顶
    offlinePopupSec: 300,      // ≥5 分钟弹历练战报
    battleTimeoutRounds: 60,   // 60 回合超时判负
    tickMs: 1000,              // 1 回合 = 1 秒基准
    battleSaveMs: 30000,       // 战斗中每 30s 落盘
    // 经验：xpNeed(lv) = round(18 × lv^2.2)
    xpBase: 18,
    xpExp: 2.2,
    xpKill: 38,                // 普通怪击杀经验 = round(xpKill × L)，每人分得
    xpEliteMul: 5,
    xpBossMul: 40,
    // 金币：coins = round(5 × L^1.3)
    coinBase: 5,
    coinExp: 1.3,
    // 敌人数值基线
    enemyHpBase: 160,
    enemyHpExp: 1.56,
    enemyAtkBase: 22,
    enemyAtkExp: 1.10,
    eliteHpMul: 5,
    eliteAtkMul: 1.4,
    bossHpMul: 10,
    bossAtkMul: 1.6,
    bossUltEvery: 8,           // 首领大招：每 8 回合群体 120%
    bossUltMul: 1.2,
    // 首通奖励
    firstClearMul: 3,          // 任意层首通：3 倍金币 + 3 倍经验
    eliteFirstClear: { trialCoin: 10, blueprints: 1 },
    bossFirstClear: { trialCoin: 50, blueprints: 5 },
    // 掉落：普通怪 6% 掉 1 件；层主必掉 1 件；首领必掉 2 件
    dropNormalRate: 0.06,
    dropCap: 1.0,              // 掉宝加成上限 +100%
    // 掉落表按层段（白/绿/蓝/紫/金）
    dropRates: [
      { lRange: [1, 49], rates: [55, 35, 10, 0, 0] },
      { lRange: [50, 99], rates: [35, 40, 25, 0, 0] },
      { lRange: [100, 199], rates: [15, 35, 35, 15, 0] },
      { lRange: [200, 299], rates: [5, 25, 40, 25, 5] },
      { lRange: [300, 399], rates: [0, 15, 35, 35, 15] },
      { lRange: [400, 500], rates: [0, 5, 25, 45, 25] },
      { lRange: [501, 99999], rates: [0, 5, 20, 40, 35] }
    ],
    // 伤害随机浮动 0.95–1.05
    dmgFloat: 0.05,
    // 挂机效率系数：离线/挂机层/极速挂机/每日副本的「每秒期望经验」按此折扣——
    // 主动爬塔是主经验来源（首通 3 倍 + 层型倍率），挂机只是保底成长，
    // 否则一夜挂机直接跳 100 级，到达表全部失真（模拟器守门校准）
    farmEfficiency: 1,
    // 推荐战力展示阈值
    powerGreenPct: 110,
    powerRedPct: 90
  };

  return {
    ZONES, SKILLS, SKILL_SCALE_PER, NORMAL_ATK, ATTRS, ATTR_CAP, RESPEC_BASE,
    RARITY, SLOTS, DISENCHANT_STONES, AFFIXES, ENHANCE_CFG, ASCEND_CFG, JOB_TIERS,
    DUNGEONS, SPEEDUP_CFG, SHOP_POOL, SHOP_SIZE, REC_POWER, PEAK_AFFIXES,
    TRIAL_CFG, TRIAL_ACHIEVEMENTS,
    IMG_EXT, IMG_DIR, trialImg
  };
});
