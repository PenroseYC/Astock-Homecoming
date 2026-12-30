/* 打倒A股大魔王 · 真实A股版静态设定（数据来自本地行情代理） */
(function (root, factory) {
  const data = factory();
  if (typeof module === 'object' && module.exports) module.exports = data;
  root.GameData = data;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CONFIG = {
    title: '打倒A股大魔王',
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
  const BOSSES = [
    {
      id: 'sse',
      indexCode: '000001',
      name: '沪指铁卫',
      title: '三千点守门人',
      fullName: '上证指数 · 沪指铁卫',
      baseHp: 60,
      dmgCoef: 1.15,             // 跑赢系数（万点 / 百分点 / 净值）
      atkCoef: 0.75,             // 反击系数（万点 / 百分点 / 净值）→ 折合净值扣减 = 万点/100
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
      baseHp: 55,
      dmgCoef: 1.05,
      atkCoef: 0.85,
      color: '#7b4fd6',
      accent: '#63e6be',
      attackName: '高位回撤',
      quote: '「二十厘米，上方空间无限，下方也是！」'
    }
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
    { id: 'level_max', name: '满级股神', desc: '任意队员升至 Lv.10' }
  ];

  return {
    CONFIG, BOSSES, CLASSES, STOCKS, SECTORS, BOARD_LIMIT, BOARD_LABEL,
    TACTICS, ACHIEVEMENTS, STANCES, FORMATIONS, TECHS, TALENTS, TITLES
  };
});
