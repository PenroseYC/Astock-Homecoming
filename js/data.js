/* Astock-Homecoming · 真实A股版静态设定（数据来自本地行情代理） */
(function (root, factory) {
  const data = factory();
  if (typeof module === 'object' && module.exports) module.exports = data;
  root.GameData = data;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CONFIG = {
    title: 'Astock-Homecoming',
    guild: '回本之家',
    initialNav: 1,
    capitalPerMember: 1000000,   // 净值 1.0000 映射 100 万独立资金
    lotSize: 100,
    commissionRate: 0.00025,
    commissionMin: 5,
    stampTaxRate: 0.0005,
    maxActive: 4,                // 同时出战最多 4 人；花名册不限
    maxPositions: 8,             // 每名队员最多持仓 8 只
    maxDays: 12,                 // 一个交易周最多推进 12 个已结算交易日
    liquidationNav: 0.7000,      // 总战斗力净值跌破 0.7000 → 清盘退场
    recruitCost: 15,             // 招募一名新队员消耗声望
    initialRenown: 60,
    dailyLoginRenown: 30,        // 每天首次登录赠送声望（可累计）
    dailyLoginMaxDays: 30,       // 漏登最多累计补发 30 天
    memberMaxHp: 10000,          // 队员个人血量上限（魔王反击时扣血）
    bossDamagePerPP: 10000,      // 团队每超额跑赢指数 1 个百分点 → BOSS 扣血点数
    memberDamagePerPP: 100,      // 团队每跑输指数 1 个百分点 → 每名出战队员扣血点数
    bossHpGrowthPerChapter: 0.16,
    reviveNav: 0.8500,           // 休整后重新募资的起点净值
    maxLevel: 500,               // 等级上限 500（娱乐向长线养成）
    xpBase: 25,                  // 升到下一级所需经验 = 当前等级 × xpBase
    xpDailyBase: 10,             // 每日结算保底经验（娱乐向：出战即得，不依赖战胜）
    xpCurveSoftCap: 50,          // 经验曲线软上限等级：超过后每级所需经验固定为 xpBase × xpCurveSoftCap，防止后期 25 万 XP 一级
    talentEveryLevels: 5,        // 每 5 级获得 1 点队员天赋（配合 500 级：满级 100 点）
    captainDmgBonus: 0.10,       // 队长输出加成
    hotSectorBonus: 0.06,        // 持有快讯热点板块的输出加成
    techMaxLevel: 3,
    talentEveryLevels: 2,        // 每升 2 级获得 1 点队员天赋
    talentMaxLevel: 3,           // 单条天赋最高 3 级
    talentRespecCost: 5,         // 重置天赋消耗的声望
    healCapPerDay: 0.0090,       // 牧师祷言单日全队回复上限
    proxyBase: 'http://127.0.0.1:8765'
  };

  // 队员独立战斗姿态：真正对应「进攻 / 均衡 / 防守」三种组合策略
  const STANCES = [
    { id: 'attack', name: '满仓突击', icon: '⚔️', desc: '输出 +15%，承受战损 +15%', dmgMul: 1.15, takenMul: 1.15 },
    { id: 'balanced', name: '攻守均衡', icon: '⚖️', desc: '无修正，稳健推进', dmgMul: 1, takenMul: 1 },
    { id: 'defense', name: '风控守势', icon: '🛡️', desc: '输出 -12%，承受战损 -25%', dmgMul: 0.88, takenMul: 0.75 }
  ];

  // 出战阵型：按出战顺序（战力从高到低）分配站位加成
  const FORMATIONS = [
    { id: 'balanced', name: '均衡阵', icon: '🧭', desc: '全队输出 +3%、战损 -3%', dmgMul: 1.03, takenMul: 0.97, frontDmg: 1, backTaken: 1 },
    { id: 'spear', name: '锋矢阵', icon: '🔱', desc: '前 2 位输出 +14%，后 2 位战损 -8%', dmgMul: 1, takenMul: 1, frontDmg: 1.14, backTaken: 0.92 },
    { id: 'shield', name: '铁桶阵', icon: '🏰', desc: '全队战损 -14%，输出 -6%', dmgMul: 0.94, takenMul: 0.86, frontDmg: 1, backTaken: 1 }
  ];

  // 公会科技：用声望永久强化本周目全队（分等级，消耗递增）
  const TECHS = [
    { id: 'research', name: '投研部', icon: '🔬', desc: '每级全队输出 +4%', perLevel: 0.04, baseCost: 12, stepCost: 10 },
    { id: 'risk', name: '风控部', icon: '🧯', desc: '每级全队战损 -5%', perLevel: 0.05, baseCost: 12, stepCost: 10 },
    { id: 'channel', name: '交易通道', icon: '⚡', desc: '每级全队交易手续费 -12%', perLevel: 0.12, baseCost: 10, stepCost: 8 }
  ];

  // 队员天赋：升级获得天赋点，按分支自由加点（影响输出/战损/佣金）
  const TALENTS = [
    { id: 'dmg', name: '进攻天赋', icon: '⚔️', desc: '每级该队员输出 +4%', perLevel: 0.04 },
    { id: 'guard', name: '风控天赋', icon: '🛡️', desc: '每级该队员承受战损 -5%', perLevel: 0.05 },
    { id: 'fee', name: '交易天赋', icon: '💹', desc: '每级该队员佣金 -8%（印花税不减）', perLevel: 0.08 }
  ];

  // B5 连胜里程碑：达到连胜数奖励 1 点天赋点（一次性、永久保留）
  const STREAK_TALENT_MILESTONES = [3, 7, 14, 30];

  // 称号阶梯：每 20 级一个称号，色彩从青涩到传说（engine 按 minLevel 取最高一档）
  // tier 用于 UI 分色：0 青铜 1 白银 2 黄金 3 铂金 4 钻石 5 星耀 6 王者 7 传说
  const TITLES = [
    { minLevel: 1, name: '见习韭菜', icon: '🌱', tier: 0, quote: '每天进步一点点' },
    { minLevel: 20, name: '白银散户', icon: '🥈', tier: 1, quote: '开始摸到门道了' },
    { minLevel: 40, name: '黄金股民', icon: '🥇', tier: 2, quote: '红色账户常客' },
    { minLevel: 60, name: '铂金猎手', icon: '🛡️', tier: 3, quote: '追涨杀跌皆有意' },
    { minLevel: 80, name: '钻石大户', icon: '💎', tier: 4, quote: '营业部VIP了' },
    { minLevel: 100, name: '星耀操盘手', icon: '🌟', tier: 5, quote: 'K线即人生' },
    { minLevel: 120, name: '王者游资', icon: '👑', tier: 6, quote: '一将功成万骨枯' },
    { minLevel: 140, name: '龙虎榜常客', icon: '🐉', tier: 6, quote: '上榜如回家' },
    { minLevel: 160, name: '北冥庄主', icon: '🐋', tier: 6, quote: '吸纳百川资金' },
    { minLevel: 180, name: '巴菲特门徒', icon: '📜', tier: 5, quote: '别人贪婪我恐惧' },
    { minLevel: 200, name: 'K线剑仙', icon: '⚔️', tier: 7, quote: '一根阳线斩妖魔' },
    { minLevel: 220, name: '缠中说禅', icon: '🧘', tier: 6, quote: '走势终完美' },
    { minLevel: 240, name: '量化宗师', icon: '🤖', tier: 6, quote: '因子在手天下我有' },
    { minLevel: 260, name: '波段舞王', icon: '🕺', tier: 5, quote: '高抛低吸永动机' },
    { minLevel: 280, name: '打板圣手', icon: '🥊', tier: 6, quote: '涨停板上睡觉' },
    { minLevel: 300, name: '价值股仙', icon: '🏮', tier: 7, quote: '时间的朋友' },
    { minLevel: 320, name: '题材预言家', icon: '🔮', tier: 6, quote: '热点未动我先动' },
    { minLevel: 340, name: '宏观先知', icon: '🌐', tier: 6, quote: '降息加息皆算准' },
    { minLevel: 360, name: '杠杆之王', icon: '⚙️', tier: 6, quote: '两融余额看我脸色' },
    { minLevel: 380, name: '雪坡滚球者', icon: '⛄', tier: 5, quote: '长坡厚雪慢慢滚' },
    { minLevel: 400, name: '百年老妖', icon: '🦊', tier: 7, quote: '穿越牛熊不改色' },
    { minLevel: 420, name: '国家队编外', icon: '🏛️', tier: 6, quote: '稳预期有我一票' },
    { minLevel: 440, name: 'K线黑山岛主', icon: '🌋', tier: 7, quote: '魔王见我绕道走' },
    { minLevel: 460, name: 'A股修罗', icon: '🗿', tier: 7, quote: '三千点里修成正果' },
    { minLevel: 480, name: '半神股尊', icon: '⚡', tier: 7, quote: '只差一步登神' },
    { minLevel: 500, name: '传说股神', icon: '🔆', tier: 7, quote: '回本之家万古流芳' }
  ];

  // 血量以「万战斗力点」计量：100万本金 × 1个百分点超额 = 1 万战斗力点
  // A3 魔王轮换：每周随机选 2 名值守；id 对应 server.py INDEX_SECIDS 与前端快照 indices 键
  const BOSSES = [
    {
      id: 'sse',
      indexCode: '000001',
      name: '沪指铁卫',
      title: '三千点守门人',
      fullName: '上证指数 · 沪指铁卫',
      baseHp: 15,
      dmgCoef: 1.15,
      atkCoef: 0.75,
      color: '#c9503b',
      accent: '#f5c26b',
      attackName: '权重压顶',
      quote: '「权重护体，均值回归！」'
    },
    {
      id: 'star',
      indexCode: '000688',
      name: '科创炎魔',
      title: '二十厘米狂徒',
      fullName: '科创50 · 科创炎魔',
      baseHp: 14,
      dmgCoef: 1.05,
      atkCoef: 0.85,
      color: '#7b4fd6',
      accent: '#63e6be',
      attackName: '高位回撤',
      quote: '「二十厘米，上方空间无限，下方也是！」'
    },
    // ===== A3 轮换副本 =====
    {
      id: 'zz1000',
      indexCode: '000852',
      name: '千军千魔',
      title: '中证1000 · 中小票乱斗',
      fullName: '中证1000 · 千军千魔',
      baseHp: 14,
      dmgCoef: 1.10,
      atkCoef: 0.80,
      color: '#e67e22',
      accent: '#f5c26b',
      attackName: '散户绞杀',
      quote: '「千军易得，一将难求——你们都是韭菜！」',
      weeklyOnly: true,
      mechanic: 'smallcap'
    },
    {
      id: 'gem',
      indexCode: '399006',
      name: '创指狂徒',
      title: '创业板指 · 二十厘米修罗',
      fullName: '创业板指 · 创指狂徒',
      baseHp: 13,
      dmgCoef: 1.12,
      atkCoef: 0.90,
      color: '#d94f70',
      accent: '#63e6be',
      attackName: '题材绞杀',
      quote: '「创业板的青春，K线里滚出来！」',
      weeklyOnly: true,
      mechanic: 'earlyRage'
    },
    {
      id: 'hs300',
      indexCode: '000300',
      name: '白马重骑',
      title: '沪深300 · 权重铁骑',
      fullName: '沪深300 · 白马重骑',
      baseHp: 16,
      dmgCoef: 1.08,
      atkCoef: 0.70,
      color: '#2c6fae',
      accent: '#f5c26b',
      attackName: '蓝筹碾压',
      quote: '「白马股的护城河，比你的本金深。」',
      weeklyOnly: true,
      mechanic: 'bluechip'
    }
  ];

  // A3：每周值守魔王池（从 BOSSES 中随机抽 2 名，固定周种子保证同周一致）
  const WEEKLY_BOSS_POOL = ['zz1000', 'gem', 'hs300'];
  const DEFAULT_BOSSES = ['sse', 'star'];

  // ===== v2.0 B1 板块魔王团本：11 大板块周本 =====
  // 每大板块一名可攻略 BOSS，每周可攻略 1 名；通关掉落「板块圣物」（持有对应板块股票输出永久+5%，全团共享）
  const SECTOR_BOSSES = [
    { id: 'baijiu', sector: '白酒', name: '醉卧沙场', title: '白酒魔王', sectorKey: '消费',
      baseHp: 11, dmgCoef: 1.12, atkCoef: 0.78, color: '#c0392b', accent: '#f5c26b',
      attackName: '酒气反噬', quote: '「杯中乾坤大，壶里日月长——你的本金醉倒了吗？」',
      mechanic: 'bounce', mechanicDesc: '受击反弹眩晕：队员次回合输出 -50%' },
    { id: 'chip', sector: '芯片', name: '纳米暴君', title: '芯片魔王', sectorKey: '芯片',
      baseHp: 12, dmgCoef: 1.10, atkCoef: 0.85, color: '#8b5cf6', accent: '#63e6be',
      attackName: '制裁领域', quote: '「光刻机是我的权杖，你们都是待切割的晶圆！」',
      mechanic: 'domain', mechanicDesc: '每3日召唤制裁领域：当周科技股承伤 +10%' },
    { id: 'newenergy', sector: '新能源', name: '锂海狂潮', title: '新能源魔王', sectorKey: '新能源',
      baseHp: 12.5, dmgCoef: 1.08, atkCoef: 0.82, color: '#27ae60', accent: '#f5c26b',
      attackName: '锂价震荡', quote: '「锂价涨跌如潮汐，追高者的坟墓！」',
      mechanic: 'lithium', mechanicDesc: '血量随锂价联动（虚拟事件：碳酸锂价格波动 ±5%）' },
    { id: 'bank', sector: '银行', name: '金库巨兽', title: '银行魔王', sectorKey: '银行',
      baseHp: 13.5, dmgCoef: 1.05, atkCoef: 0.70, color: '#2c3e50', accent: '#f5c26b',
      attackName: '利差收割', quote: '「低息吸储高息放贷，韭菜的存款就是我的血量。」',
      mechanic: 'vault', mechanicDesc: '利差护盾：防守阶段承伤 -10%' },
    { id: 'broker', sector: '券商', name: '佣兵统帅', title: '券商魔王', sectorKey: '券商',
      baseHp: 11.5, dmgCoef: 1.15, atkCoef: 0.88, color: '#e74c3c', accent: '#f5c26b',
      attackName: '佣金吸血', quote: '「牛市我叫爸爸，熊市我叫你爸爸。」',
      mechanic: 'commando', mechanicDesc: '佣金狂热：每笔交易额外收取 0.02% 军师费' },
    { id: 'pharma', sector: '医药', name: '神农毒娘', title: '医药魔王', sectorKey: '医药',
      baseHp: 11, dmgCoef: 1.06, atkCoef: 0.80, color: '#16a085', accent: '#f5c26b',
      attackName: '集采毒雾', quote: '「带量采购一来，创新药变创新惨。」',
      mechanic: 'poison', mechanicDesc: '集采毒雾：持仓医药股时每日额外战损 0.0010' },
    { id: 'consumer', sector: '消费', name: '烟火霸主', title: '消费魔王', sectorKey: '消费',
      baseHp: 12, dmgCoef: 1.09, atkCoef: 0.76, color: '#e67e22', accent: '#f5c26b',
      attackName: '消费降级', quote: '「口红效应？不，是钱包效应！」',
      mechanic: 'fire', mechanicDesc: '烟火光环：全队输出 +3%，承伤 +3%' },
    { id: 'dividend', sector: '红利', name: '长青树王', title: '红利魔王', sectorKey: '红利',
      baseHp: 13, dmgCoef: 1.04, atkCoef: 0.68, color: '#27ae60', accent: '#f5c26b',
      attackName: '分红缠绕', quote: '「分红是我的年轮，缠住你就别想跑。」',
      mechanic: 'evergreen', mechanicDesc: '长青缠绕：持有红利股的队员承伤 -8%，输出 -8%' },
    { id: 'ai', sector: 'AI算力', name: '算力魔神', title: 'AI算力魔王', sectorKey: 'AI算力',
      baseHp: 12.5, dmgCoef: 1.18, atkCoef: 0.92, color: '#e74c3c', accent: '#63e6be',
      attackName: '算力湮灭', quote: '「GPU是我的心脏，你的显卡就是我的祭品！」',
      mechanic: 'compute', mechanicDesc: '算力湮灭：暴击阈值提前至 1.0pp' },
    { id: 'software', sector: '软件', name: '代码帝王', title: '软件魔王', sectorKey: '软件',
      baseHp: 11.5, dmgCoef: 1.07, atkCoef: 0.79, color: '#3498db', accent: '#f5c26b',
      attackName: 'Bug感染', quote: '「在我面前，你们的账户也会出现 Bug！」',
      mechanic: 'code', mechanicDesc: 'Bug感染：持仓软件股时暴击率 +10%，承伤 +5%' },
    { id: 'zhongte', sector: '中特估', name: '国资守护神', title: '中特估魔王', sectorKey: '中特估',
      baseHp: 13.5, dmgCoef: 1.03, atkCoef: 0.72, color: '#7f8c8d', accent: '#f5c26b',
      attackName: '国资铁幕', quote: '「国企的估值，由我守护——虽然它十年不变。」',
      mechanic: 'state', mechanicDesc: '国资铁幕：承受暴击伤害 -30%' },
    { id: 'finance', sector: '金融', name: '资本巨鳄', title: '金融魔王', sectorKey: '金融',
      baseHp: 13, dmgCoef: 1.11, atkCoef: 0.84, color: '#8e44ad', accent: '#f5c26b',
      attackName: '资本漩涡', quote: '「保险+信托+租赁，你逃不出我的资本闭环。」',
      mechanic: 'capital', mechanicDesc: '资本漩涡：全队战损 +5%，输出 +5%' }
  ];

  // 招募时选择的职业模板（不再是固定人物）
  const CLASSES = [
    {
      id: 'bull', name: '铁壁战士', icon: '🛡️', color: '#e07a3f',
      passiveName: '皮糙肉厚', passiveDesc: '承受魔王战损 -25%。',
      affinitySector: '中特估', affinityName: '中特估壁垒',
      takenMul: 0.75, dmgMul: { sse: 1.0, star: 1.0 }, teamTakenMul: 1
    },
    {
      id: 'mage', name: '算力法师', icon: '🔥', color: '#8b5cf6',
      passiveName: '算力奥术', passiveDesc: '对科创炎魔输出 +30%。',
      affinitySector: '芯片', affinityName: '国产替代专精',
      takenMul: 1.0, dmgMul: { sse: 1.0, star: 1.3 }, teamTakenMul: 1
    },
    {
      id: 'priest', name: '红利牧师', icon: '✨', color: '#4dbf8a',
      passiveName: '红利祷言', passiveDesc: '每跑赢一位魔王，全队战斗力净值回复 +0.0030（单日上限 +0.0090）。',
      affinitySector: '红利', affinityName: '分红牧歌',
      takenMul: 1.0, dmgMul: { sse: 1.0, star: 1.0 }, teamTakenMul: 1, healOnBeat: 0.0030
    },
    {
      id: 'rogue', name: '追涨盗贼', icon: '🗡️', color: '#d94f70',
      passiveName: '追涨杀跌', passiveDesc: '跑赢某魔王 ≥1.5 个百分点时输出 ×1.5，但承受战损 +15%。',
      affinitySector: 'AI算力', affinityName: '题材刺杀',
      takenMul: 1.15, dmgMul: { sse: 1.0, star: 1.0 }, teamTakenMul: 1, critThresholdPP: 1.5
    },
    {
      id: 'hunter', name: '赛道猎人', icon: '🏹', color: '#3fa9a0',
      passiveName: '双线狩猎', passiveDesc: '对两位魔王输出均 +12%，承受战损 -8%。',
      affinitySector: '新能源', affinityName: '赛道追踪',
      takenMul: 0.92, dmgMul: { sse: 1.12, star: 1.12 }, teamTakenMul: 1
    },
    {
      id: 'paladin', name: '圣光骑士', icon: '⚜️', color: '#e5b63c',
      passiveName: '圣光护盾', passiveDesc: '全队承受战损 -10%；每场一次濒临清盘时以 0.8800 净值圣光复活。',
      affinitySector: '券商', affinityName: '牛市圣印',
      takenMul: 0.95, dmgMul: { sse: 1.0, star: 1.0 }, teamTakenMul: 0.9, reviveOnce: true
    }
  ];

  const SECTORS = ['中特估', '银行', '红利', '消费', '金融', '券商', '医药', '新能源', '芯片', 'AI算力', '软件'];

  // 真实 A 股池：market 字段供 server.py 生成 secid
  const STOCKS = [
    { code: '600519', market: 'SH', name: '贵州茅台', sector: '消费', board: 'main', tag: '白酒白马' },
    { code: '600036', market: 'SH', name: '招商银行', sector: '银行', board: 'main', tag: '银行红利' },
    { code: '601318', market: 'SH', name: '中国平安', sector: '金融', board: 'main', tag: '权重金融' },
    { code: '600900', market: 'SH', name: '长江电力', sector: '红利', board: 'main', tag: '红利稳健' },
    { code: '601888', market: 'SH', name: '中国中免', sector: '消费', board: 'main', tag: '免税消费' },
    { code: '600030', market: 'SH', name: '中信证券', sector: '券商', board: 'main', tag: '券商旗手' },
    { code: '600276', market: 'SH', name: '恒瑞医药', sector: '医药', board: 'main', tag: '创新药' },
    { code: '601012', market: 'SH', name: '隆基绿能', sector: '新能源', board: 'main', tag: '光伏' },
    { code: '600887', market: 'SH', name: '伊利股份', sector: '红利', board: 'main', tag: '消费红利' },
    { code: '601857', market: 'SH', name: '中国石油', sector: '中特估', board: 'main', tag: '中特估权重' },
    { code: '601668', market: 'SH', name: '中国建筑', sector: '中特估', board: 'main', tag: '中特估权重' },
    { code: '600941', market: 'SH', name: '中国移动', sector: '中特估', board: 'main', tag: '红利权重' },
    { code: '688981', market: 'SH', name: '中芯国际', sector: '芯片', board: 'star', tag: '科创芯片' },
    { code: '688041', market: 'SH', name: '海光信息', sector: '芯片', board: 'star', tag: '国产CPU' },
    { code: '688111', market: 'SH', name: '金山办公', sector: '软件', board: 'star', tag: '信创办公' },
    { code: '688256', market: 'SH', name: '寒武纪-U', sector: 'AI算力', board: 'star', tag: 'AI芯片' },
    { code: '688599', market: 'SH', name: '天合光能', sector: '新能源', board: 'star', tag: '科创光伏' },
    { code: '688012', market: 'SH', name: '中微公司', sector: '芯片', board: 'star', tag: '半导体设备' },
    { code: '000001', market: 'SZ', name: '平安银行', sector: '银行', board: 'main', tag: '银行' },
    { code: '000858', market: 'SZ', name: '五粮液', sector: '消费', board: 'main', tag: '白酒白马' },
    { code: '000333', market: 'SZ', name: '美的集团', sector: '消费', board: 'main', tag: '家电白马' },
    { code: '002594', market: 'SZ', name: '比亚迪', sector: '新能源', board: 'main', tag: '新能源车' },
    { code: '300750', market: 'SZ', name: '宁德时代', sector: '新能源', board: 'gem', tag: '动力电池' },
    { code: '300059', market: 'SZ', name: '东方财富', sector: '券商', board: 'gem', tag: '互联网券商' },
    { code: '300760', market: 'SZ', name: '迈瑞医疗', sector: '医药', board: 'gem', tag: '医疗器械' },
    { code: '300308', market: 'SZ', name: '中际旭创', sector: 'AI算力', board: 'gem', tag: '光模块' },
    { code: '300124', market: 'SZ', name: '汇川技术', sector: '新能源', board: 'gem', tag: '工控自动化' },
    { code: '002230', market: 'SZ', name: '科大讯飞', sector: 'AI算力', board: 'main', tag: 'AI应用' },
    { code: '002415', market: 'SZ', name: '海康威视', sector: '软件', board: 'main', tag: '安防智能化' },
    { code: '300015', market: 'SZ', name: '爱尔眼科', sector: '医药', board: 'gem', tag: '医疗服务' },
    { code: '000725', market: 'SZ', name: '京东方A', sector: '芯片', board: 'main', tag: '面板' },
    { code: '002475', market: 'SZ', name: '立讯精密', sector: '消费', board: 'main', tag: '消费电子' },
    { code: '300014', market: 'SZ', name: '亿纬锂能', sector: '新能源', board: 'gem', tag: '锂电池' },
    { code: '002049', market: 'SZ', name: '紫光国微', sector: '芯片', board: 'main', tag: '特种芯片' },
    { code: '000063', market: 'SZ', name: '中兴通讯', sector: 'AI算力', board: 'main', tag: '通信设备' },
    { code: '002371', market: 'SZ', name: '北方华创', sector: '芯片', board: 'main', tag: '半导体设备' }
  ];

  const BOARD_LIMIT = { main: 0.10, star: 0.20, gem: 0.20 };
  const BOARD_LABEL = { main: '主板', star: '科创板', gem: '创业板' };

  const TACTICS = [
    { id: 'shield', name: '公会护盾符', icon: '🛡️', desc: '本交易日全队承受战损 -30%。', dmgMul: 1, takenMul: 0.7, heal: 0 },
    { id: 'rage', name: '满仓狂暴药', icon: '⚔️', desc: '本交易日全队输出 +25%，承受战损 +20%。', dmgMul: 1.25, takenMul: 1.2, heal: 0 },
    { id: 'tea', name: '复盘奶茶', icon: '🧋', desc: '结算时全队战斗力净值 +0.0080。', dmgMul: 1, takenMul: 1, heal: 0.008 },
    { id: 'discipline', name: '止损纪律', icon: '📏', desc: '本交易日输出 -10%，承受战损 -40%。', dmgMul: 0.9, takenMul: 0.6, heal: 0 },
    { id: 'leverage', name: '杠杆幻觉', icon: '🎢', desc: '本交易日输出 +45%，承受战损 +45%。', dmgMul: 1.45, takenMul: 1.45, heal: 0 }
  ];

  const ACHIEVEMENTS = [
    { id: 'first_win', name: '屠魔勇士', desc: '首次打倒A股大魔王' },
    { id: 'no_liq', name: '一个都不能少', desc: '通关且无队员清盘' },
    { id: 'big_hit', name: '一记重拳', desc: '单日单人输出 ≥8 万战斗力点' },
    { id: 'cash_attack', name: '空仓苟王', desc: '空仓跑赢下跌指数并造成伤害' },
    { id: 'crit_master', name: '手滑大师', desc: '单周目触发 3 次暴击' },
    { id: 'moon', name: '一日涨停梦', desc: '单个队员单日收益率 ≥5%' },
    { id: 'recruiter', name: '公会HR', desc: '花名册招募至 6 名队员' },
    { id: 'chapter2', name: '再战黑山', desc: '通关第 2 周目' },
    { id: 'veteran', name: '十年老兵', desc: '任意队员升至 Lv.5' },
    { id: 'formation', name: '排兵布阵', desc: '使用非均衡阵型并在战斗中打出输出' },
    { id: 'tech_up', name: '公会基建', desc: '任意公会科技升至 2 级' },
    { id: 'hot_hit', name: '追热点的人', desc: '持有快讯热点板块并跑赢输出' },
    { id: 'streak3', name: '三连阳', desc: '单名队员连续 3 个交易日跑赢两魔王' },
    { id: 'diversified', name: '不把鸡蛋放一篮', desc: '单名队员同时持有 5 个以上板块' },
    { id: 'captain_win', name: '团长带队', desc: '任命队长并完成屠魔' },
    { id: 'talent_master', name: '专精满点', desc: '任意队员单项天赋升至满级' },
    { id: 'level_max', name: '满级股神', desc: '任意队员升至 Lv.500' },
    // ===== A6 成就墙扩充 =====
    { id: 'trader_50', name: '千股斩', desc: '累计交易过 50 只不同股票' },
    { id: 'appraiser_10', name: '鉴宝宗师', desc: '单周目鉴宝 S 级 ≥10 次' },
    { id: 'dip_hunter', name: '抄底猎手', desc: 'RSI<30 买入且盈利 ≥5% 卖出 ×5 次' },
    { id: 'wind_rider', name: '驭风者', desc: 'ADX>25 期间持仓收益为正 ×7 日' },
    { id: 'four_bosses', name: '四面楚歌', desc: '同周目击败 4 种不同魔王' },
    { id: 'iron_chicken', name: '铁公鸡', desc: '单周目手续费 <100 元通关' },
    { id: 'level_100', name: '百战老兵', desc: '任意队员升至 Lv.100' },
    { id: 'level_300', name: '三百年道行', desc: '任意队员升至 Lv.300' },
    { id: 'rich_10m', name: '千万身家', desc: '花名册总资产突破 1000 万' },
    { id: 'streak_7', name: '七连阳', desc: '单名队员连续 7 个交易日跑赢两魔王' }
  ];

  return {
    CONFIG, BOSSES, CLASSES, STOCKS, SECTORS, BOARD_LIMIT, BOARD_LABEL,
    TACTICS, ACHIEVEMENTS, STANCES, FORMATIONS, TECHS, TALENTS, TITLES,
    WEEKLY_BOSS_POOL, DEFAULT_BOSSES, SECTOR_BOSSES, STREAK_TALENT_MILESTONES
  };
});
