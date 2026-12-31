/* Astock-Homecoming · 真实A股版规则引擎（队员=独立100万基金，净值=战斗力） */
(function (root, factory) {
  const Data = (typeof module === 'object' && module.exports)
    ? require('./data.js')
    : root.GameData;
  const AP = (typeof module === 'object' && module.exports)
    ? require('./autoPilot.js')
    : root.AutoPilot;
  const api = factory(Data, AP);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BattleStock = api;
})(typeof self !== 'undefined' ? self : this, function (D, AP) {
  'use strict';

  const C = D.CONFIG;
  const RUN_KEY = 'battlestock_v2_run';
  const META_KEY = 'battlestock_v2_meta';

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function round2(v) { return Math.round((v + Number.EPSILON) * 100) / 100; }
  function round4(v) { return Math.round((v + Number.EPSILON) * 10000) / 10000; }
  function navStr(v) { return Number(v || 0).toFixed(4); }
  function signed(v, digits) {
    const d = digits == null ? 2 : digits;
    return (Number(v) > 0 ? '+' : '') + Number(v).toFixed(d);
  }
  // 自定义股票注册表：全市场搜索添加的个股，随 state.extraStocks 持久化
  const CUSTOM_STOCKS = {};
  function stockByCode(code) {
    return D.STOCKS.find(s => s.code === code) || CUSTOM_STOCKS[code] || null;
  }
  // 由代码推断板块板别（军师 universe 的沪深300成分股不在基础池，无元数据时用）
  function boardOfCode(code) {
    return /^68/.test(code) ? 'star' : (/^30/.test(code) ? 'gem' : 'main');
  }
  // 股票元信息：基础池/自选股优先；回退行情快照（军师 universe 股票仅存在于快照中，
  // 否则持仓表/手动买卖这类基础池之外的票会因查不到元数据而报错或无法交易）
  function stockMetaOf(state, code) {
    const s = stockByCode(code);
    if (s) return s;
    const q = state && state.snapshot && state.snapshot.stocks ? state.snapshot.stocks[code] : null;
    if (q) return {
      code,
      name: String(q.name || code),
      sector: String(q.sector || '其他'),
      board: boardOfCode(code),
      universe: true
    };
    return null;
  }
  function addCustomStock(state, meta) {
    const code = String((meta && meta.code) || '');
    if (!/^(60|68|00|30)\d{4}$/.test(code)) return { ok: false, msg: '仅支持沪深主板/科创板/创业板A股。' };
    if (D.STOCKS.some(s => s.code === code)) return { ok: true, msg: '该股票已在基础池中。' };
    const rec = {
      code,
      market: meta.market === 'SZ' ? 'SZ' : 'SH',
      name: String(meta.name || code).slice(0, 20),
      sector: String(meta.sector || '其他'),
      board: (meta.board === 'star' || meta.board === 'gem') ? meta.board : 'main',
      tag: String(meta.tag || meta.industry || ''),
      custom: true
    };
    state.extraStocks = state.extraStocks || {};
    state.extraStocks[code] = rec;
    CUSTOM_STOCKS[code] = rec;
    return { ok: true, stock: rec };
  }
  function syncCustomStocks(state) {
    const map = (state && state.extraStocks) || {};
    for (const k of Object.keys(map)) CUSTOM_STOCKS[k] = map[k];
    // v2.1：沪深300名单同样注册进 CUSTOM_STOCKS，stockByCode 才能解析名字/板块
    const uni = (state && state.universe) || {};
    for (const k of Object.keys(uni)) if (!CUSTOM_STOCKS[k]) CUSTOM_STOCKS[k] = uni[k];
  }
  // ===== v2.0 B2 装备稀有度体系 =====
  // 流通市值/日成交量映射装备品阶：白/绿/蓝/紫/金
  // 没有实时市值接口时，用成交量近似（成交量越大 → 流通性越好 → 品阶越高）
  const RARITY_TIERS = [
    { id: 'white', name: '凡铁', color: '#95a5a6', dmgBonus: 0, takenBonus: 0, volMin: 0 },
    { id: 'green', name: '精工', color: '#27ae60', dmgBonus: 0.01, takenBonus: 0, volMin: 100000000 },
    { id: 'blue', name: '秘银', color: '#2980b9', dmgBonus: 0.02, takenBonus: 0, volMin: 500000000 },
    { id: 'purple', name: '史诗', color: '#8e44ad', dmgBonus: 0.03, takenBonus: 0.1, volMin: 1500000000 },
    { id: 'gold', name: '传说', color: '#f39c12', dmgBonus: 0.03, takenBonus: -0.03, volMin: 4000000000 }
  ];
  function rarityOf(code, state) {
    const snap = state && state.snapshot;
    const q = snap && snap.stocks[code];
    if (!q) return RARITY_TIERS[0];
    // amount = 成交额（元）。腾讯源返回 amount 字段
    const amount = q.amount || (q.price * (q.volume || 0)) || 0;
    let tier = RARITY_TIERS[0];
    for (const t of RARITY_TIERS) if (amount >= t.volMin) tier = t;
    return tier;
  }
  function rarityAll(state) {
    // 给持仓股票批量标注品阶
    const out = {};
    for (const m of state.members || []) {
      for (const lot of m.lots || []) {
        if (!out[lot.code]) out[lot.code] = rarityOf(lot.code, state);
      }
    }
    return out;
  }

  // ===== v2.10 B5 装备栏：持仓按市值 TopN 自动映射装备槽 =====
  // 槽位无需手动穿脱——买入即装备、卖出即卸下；4 槽全为紫/金装时「紫金齐装」输出 +1%。
  const EQUIP_SLOTS = 4;
  function equipmentSlotsOf(state, m) {
    const merged = {};
    for (const lot of (m.lots || [])) {
      const q = state.snapshot && state.snapshot.stocks[lot.code];
      const price = q && q.price > 0 ? q.price : lot.cost;
      if (!merged[lot.code]) merged[lot.code] = { code: lot.code, value: 0, tier: rarityOf(lot.code, state) };
      merged[lot.code].value = round2(merged[lot.code].value + price * lot.qty);
    }
    const list = Object.values(merged).filter(p => p.value > 0).sort((a, b) => b.value - a.value);
    const slots = Array.from({ length: EQUIP_SLOTS }, (_, i) => list[i] || null);
    const highTier = s => s && (s.tier.id === 'purple' || s.tier.id === 'gold');
    const golden = slots.filter(highTier).length;
    const setBonus = slots.every(highTier) ? 1 : 0;
    return { slots, golden, setBonus };
  }

  // ===== v2.0 B3 时光回放模式 =====
  // 用历史真实行情玩独立迷你周目（state.replay 与主进度完全隔离）
  function createReplay(state, startIdx, days) {
    // replay 状态：从历史 K 线的第 startIdx 天开始，玩 days 天迷你周目
    return {
      active: true,
      startIdx,
      days,
      currentIdx: startIdx,
      settledCount: 0,
      members: [],        // 独立账户（复制主存档结构，但净值从 1 重新开始）
      cash: 1000000,
      lots: [],
      nav: 1,
      history: [],        // {idx, date, chg, ret, dmg, taken}
      trades: []
    };
  }

  function replayBuy(code, lots, price) {
    const rp = arguments[3];
    if (!rp || !rp.active) return { ok: false, msg: '时光本未开启' };
    const qty = lots * 100;
    const amount = round2(qty * price);
    const fee = Math.max(5, round2(amount * C.commissionRate));
    const total = round2(amount + fee);
    if (total > rp.cash) return { ok: false, msg: '现金不足，需 ' + total.toFixed(2) + ' 元' };
    rp.cash = round2(rp.cash - total);
    rp.lots.push({ code, qty, cost: total / qty });
    rp.trades.push({ side: 'buy', code, qty, price, fee, idx: rp.currentIdx });
    return { ok: true, msg: '买入成功' };
  }

  function replaySell(code, qty, price) {
    const rp = arguments[3];
    if (!rp || !rp.active) return { ok: false, msg: '时光本未开启' };
    const lot = rp.lots.find(l => l.code === code);
    if (!lot || lot.qty < qty) return { ok: false, msg: '持仓不足' };
    const amount = round2(qty * price);
    const fee = round2(Math.max(5, amount * C.commissionRate) + amount * C.stampTaxRate);
    rp.cash = round2(rp.cash + amount - fee);
    lot.qty -= qty;
    rp.lots = rp.lots.filter(l => l.qty > 0);
    rp.trades.push({ side: 'sell', code, qty, price, fee, idx: rp.currentIdx });
    return { ok: true, msg: '卖出成功' };
  }

  function replayNav(rp, klines) {
    // 按当日 K 线价估值
    const day = klines[rp.currentIdx];
    let total = rp.cash;
    for (const l of rp.lots) {
      const price = day ? day.close : l.cost;
      total += l.qty * price;
    }
    return round4(total / 1000000);
  }

  function classById(id) { return D.CLASSES.find(c => c.id === id); }
  function bossById(id) { return D.BOSSES.find(b => b.id === id); }
  function tacticById(id) { return D.TACTICS.find(t => t.id === id); }
  function stanceById(id) { return D.STANCES.find(s => s.id === id) || D.STANCES[1]; }
  function formationById(id) { return D.FORMATIONS.find(f => f.id === id) || D.FORMATIONS[0]; }
  function techById(id) { return D.TECHS.find(t => t.id === id); }
  function activeMembers(state) { return state.members.filter(m => m.active && m.status === 'active'); }

  function techCost(id, currentLevel) {
    const t = techById(id);
    if (!t) return Infinity;
    return t.baseCost + t.stepCost * currentLevel;
  }
  function titleOf(member) {
    let out = D.TITLES[0];
    for (const t of D.TITLES) {
      if ((member.level || 1) >= t.minLevel) out = t;
    }
    return out;
  }
  function xpNeeded(level) {
    // 前 xpCurveSoftCap 级线性递增，之后固定在软上限值，避免 500 级出现 12500 XP 一级的天文数字
    const capped = Math.min(level, C.xpCurveSoftCap || 50);
    return capped * C.xpBase;
  }
  function grantXp(member, amount) {
    member.xp = (member.xp || 0) + amount;
    let up = 0;
    while (member.level < C.maxLevel && member.xp >= xpNeeded(member.level)) {
      member.xp -= xpNeeded(member.level);
      member.level++;
      up++;
    }
    if (member.level >= C.maxLevel) member.xp = 0;
    return up;
  }
  function talentPointsOf(m) {
    const t = m.talents || {};
    const spent = (t.dmg || 0) + (t.guard || 0) + (t.fee || 0);
    // B5 连胜里程碑奖励（3/7/14/30 连胜各 +1，一次性、永久保留、重置天赋不收回）
    const streakPts = Array.isArray(m.streakTalents) ? m.streakTalents.length : 0;
    return Math.max(0, Math.floor((m.level || 1) / C.talentEveryLevels) - spent + streakPts);
  }
  function feeMultiplier(state, member) {
    const lv = (state.techs && state.techs.channel) || 0;
    const guild = Math.max(0.4, 1 - lv * (techById('channel') || { perLevel: 0.12 }).perLevel);
    const talent = member && member.talents
      ? Math.max(0.6, 1 - (member.talents.fee || 0) * (D.TALENTS.find(x => x.id === 'fee') || { perLevel: 0.08 }).perLevel)
      : 1;
    return Math.max(0.4, round4(guild * talent));
  }
  function priceWithinLimit(s, q) {
    if (!q || !q.price || !q.prevClose) return true;
    const lim = D.BOARD_LIMIT[s.board] || 0.10;
    return q.price <= q.prevClose * (1 + lim) + 0.01
      && q.price >= q.prevClose * (1 - lim) - 0.01;
  }

  function createMember(state, opts) {
    const o = opts || {};
    const cls = classById(o.classId) || D.CLASSES[0];
    const name = String(o.name || ('新队员' + (state.members.length + 1))).trim().slice(0, 14) || '无名韭菜';
    if (state.renown < C.recruitCost) {
      return { ok: false, msg: '声望不足，招募需要 ' + C.recruitCost + ' 点声望。' };
    }
    state.renown -= C.recruitCost;
    const member = {
      id: 'm_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 1e5).toString(36),
      name,
      classId: cls.id,
      avatarIdx: state.members.length,
      joinedAt: state.snapshot ? state.snapshot.tradeDate : '第1日',
      active: activeMembers(state).length < C.maxActive,
      status: 'active',
      cash: C.capitalPerMember,
      lots: [], // { code, qty, cost, buyDate }
      accountNav: 1,
      prevAccountNav: 1,
      powerNav: 1,
      prevPowerNav: 1,
      warLoss: 0,
      hp: C.memberMaxHp,
      critCount: 0,
      liquidationCount: 0,
      reviveUsed: false,
      // 养成与组合统计
      level: 1,
      xp: 0,
      stance: 'balanced',
      wins: 0,           // 当日跑赢两个未倒魔王的次数
      daysFought: 0,
      streak: 0,
      bestStreak: 0,
      bestDayRet: 0,
      totalDmg: 0,
      totalTaken: 0,
      fees: 0,
      peakPower: 1,
      maxDrawdown: 0,
      hotHits: 0,
      talents: { dmg: 0, guard: 0, fee: 0 },
      // v2.3 军师自动驾驶（默认关闭，免费基础功能）
      autoPilot: AP ? AP.emptyAutoPilot() : {
        enabled: false, templateId: '', customParams: {}, lastRebalanceDay: -1,
        lastRebalanceDate: '', status: 'idle', lastReport: null,
        totalTrades: 0, totalTurnover: 0, rebalanceCount: 0, myTemplates: []
      }
    };
    state.members.push(member);
    if (!state.captainId) state.captainId = member.id;
    state.stats.recruits++;
    if (state.phase === 'roster') state.phase = 'trade';
    if (state.stats.recruits >= 6) addAchievement(state, 'recruiter');
    return { ok: true, member, msg: '已招募「' + name + '」（' + cls.name + '），净值 1.0000 / 100 万到账！' };
  }

  function createGame(options) {
    const opts = options || {};
    const state = {
      version: 2,
      chapter: opts.chapter || 1,
      phase: 'roster', // roster | trade | report | victory | defeat
      mode: opts.mode || 'live',
      proxyBase: opts.proxyBase || C.proxyBase,
      renown: C.initialRenown,
      lastLoginDate: '',   // 每日登录声望领取日期（YYYY-MM-DD）
      loginStreak: 0,      // 连续登录天数（断签重置；v2.8）
      totalSettledDays: 0, // 跨周目累计结算交易日（每 14 天全员自动回满血）
      members: [],
      bosses: {},
      // ===== B1 板块魔王团本 =====
      sectorBosses: {},        // {sectorBossId: {hp, maxHp}} 当前板块魔王的血量
      sectorBossOfWeek: null,  // 本周攻略的板块魔王 id
      relics: [],              // 已掉落的板块圣物 id 列表（全团共享 +5% 输出）
      snapshot: null,
      settledDates: [],
      settledCount: 0,
      tacticSelected: null,
      tacticCharges: 3,
      history: [],
      trades: [],        // 全团交易流水（组合查看器账本）
      hotSectors: [],    // 金十快讯识别出的当日热点板块
      extraStocks: {},   // 全市场搜索添加的自选股 {code: meta}
      universe: {},      // v2.1 沪深300名单缓存 {code: meta}（启动时从 /api/universe 拉取）
      formation: 'balanced',
      captainId: null,
      techs: { research: 0, risk: 0, channel: 0 },
      runAchievements: [],
      stats: { totalDamage: 0, totalTaken: 0, totalHeal: 0, crits: 0, recruits: 0, fees: 0 },
      committed: false,
      createdAt: Date.now()
    };
    const hpScale = 1 + (state.chapter - 1) * C.bossHpGrowthPerChapter;
    // A3：本周值守魔王——优先 state.activeBosses，否则按周种子从轮换池抽 2 名
    const activeIds = pickWeeklyBosses(state);
    state.activeBosses = activeIds;
    D.BOSSES.filter(b => activeIds.includes(b.id)).forEach(b => {
      const maxHp = Math.round(b.baseHp * hpScale * 10) / 10;
      state.bosses[b.id] = { hp: maxHp, maxHp };
    });
    // B1：本周板块魔王（每章随机 1 名，非已通关的）
    const weeklySectorBoss = pickWeeklySectorBoss(state);
    state.sectorBossOfWeek = weeklySectorBoss;
    if (weeklySectorBoss) {
      const sb = D.SECTOR_BOSSES.find(x => x.id === weeklySectorBoss);
      if (sb) {
        const maxHp = Math.round(sb.baseHp * hpScale * 10) / 10;
        state.sectorBosses[weeklySectorBoss] = { hp: maxHp, maxHp };
      }
    }
    return state;
  }

  // B1：每周随机板块魔王（固定周种子，同周同魔王；已通关圣物的排除）
  function pickWeeklySectorBoss(state) {
    const beaten = state.relics || [];
    const pool = (D.SECTOR_BOSSES || []).filter(x => !beaten.includes(x.id));
    if (!pool.length) return null; // 11 圣物集齐 → 解锁隐藏周目
    const now = new Date();
    const jan4 = new Date(now.getFullYear(), 0, 4);
    const week = Math.ceil((((now - jan4) / 86400000) + jan4.getDay() + 1) / 7);
    const seed = (now.getFullYear() * 100 + week) | 0;
    const idx = seed % pool.length;
    return pool[idx].id;
  }

  // A3：每周随机选 2 名魔王值守（同周同魔王，seed=ISO周数）
  function pickWeeklyBosses(state) {
    // 老存档兼容：无 activeBosses 时默认经典双魔王
    if (state.activeBosses && Array.isArray(state.activeBosses) && state.activeBosses.length === 2) {
      return state.activeBosses;
    }
    // 用 ISO 周数做种子：同一年同一周永远同组合
    const now = new Date();
    const jan4 = new Date(now.getFullYear(), 0, 4);
    const week = Math.ceil((((now - jan4) / 86400000) + jan4.getDay() + 1) / 7);
    const pool = D.WEEKLY_BOSS_POOL || ['zz1000', 'gem', 'hs300'];
    const seed = (now.getFullYear() * 100 + week) | 0;
    const rand = mulberry(seed);
    const shuffled = pool.slice().sort(() => rand() - 0.5);
    return shuffled.slice(0, 2);
  }
  function mulberry(seed) {
    let a = seed | 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), a | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function toggleActive(state, memberId) {
    const m = state.members.find(x => x.id === memberId);
    if (!m || m.status !== 'active') return { ok: false, msg: '该队员不可出战。' };
    if (m.active) {
      m.active = false;
      return { ok: true, msg: m.name + ' 已转入候补席。' };
    }
    if (activeMembers(state).length >= C.maxActive) {
      return { ok: false, msg: '同时最多 ' + C.maxActive + ' 人出战，请先让一位队员下场。' };
    }
    m.active = true;
    return { ok: true, msg: m.name + ' 已加入出战小队。' };
  }

  function migrateState(s) {
    s.formation = s.formation || 'balanced';
    s.techs = Object.assign({ research: 0, risk: 0, channel: 0 }, s.techs || {});
    s.trades = Array.isArray(s.trades) ? s.trades : [];
    s.hotSectors = Array.isArray(s.hotSectors) ? s.hotSectors : [];
    s.extraStocks = s.extraStocks || {};
    // v2.1 股票池扩容：沪深300名单缓存（code → meta）
    s.universe = (s.universe && typeof s.universe === 'object') ? s.universe : {};
    s.stats = Object.assign({ totalDamage: 0, totalTaken: 0, totalHeal: 0, crits: 0, recruits: 0, fees: 0 }, s.stats || {});
    // B1：旧存档兼容——板块魔王字段
    s.sectorBosses = s.sectorBosses || {};
    s.relics = Array.isArray(s.relics) ? s.relics : [];
    s.sectorBossOfWeek = s.sectorBossOfWeek || null;
    // A3：旧存档无 activeBosses → 默认经典双魔王；有则校验合法性
    if (!Array.isArray(s.activeBosses) || s.activeBosses.length !== 2) {
      s.activeBosses = null; // 触发 pickWeeklyBosses 在下次 createGame/结算时补齐
    } else {
      const valid = s.activeBosses.filter(id => D.BOSSES.some(b => b.id === id));
      s.activeBosses = valid.length === 2 ? valid : null;
    }
    // 兜底：加载旧档时若 activeBosses 为空，立即按周种子补齐并初始化对应血量
    if (!s.activeBosses) {
      s.activeBosses = pickWeeklyBosses(s);
      const hpScale = 1 + ((s.chapter || 1) - 1) * C.bossHpGrowthPerChapter;
      for (const id of s.activeBosses) {
        if (!s.bosses[id]) {
          const b = D.BOSSES.find(x => x.id === id);
          if (b) {
            const maxHp = Math.round(b.baseHp * hpScale * 10) / 10;
            s.bosses[id] = { hp: maxHp, maxHp };
          }
        }
      }
    }
    // B1：旧档缺本周板块魔王 → 补齐（血量按章节缩放）
    if (!s.sectorBossOfWeek) {
      s.sectorBossOfWeek = pickWeeklySectorBoss(s);
      if (s.sectorBossOfWeek && !s.sectorBosses[s.sectorBossOfWeek]) {
        const sb = D.SECTOR_BOSSES.find(x => x.id === s.sectorBossOfWeek);
        if (sb) {
          const hpScale = 1 + ((s.chapter || 1) - 1) * C.bossHpGrowthPerChapter;
          const maxHp = Math.round(sb.baseHp * hpScale * 10) / 10;
          s.sectorBosses[s.sectorBossOfWeek] = { hp: maxHp, maxHp };
        }
      }
    }
    for (const m of s.members || []) {
      const def = {
        level: 1, xp: 0, stance: 'balanced', wins: 0, daysFought: 0,
        streak: 0, bestStreak: 0, bestDayRet: 0, totalDmg: 0, totalTaken: 0,
        fees: 0, peakPower: 1, maxDrawdown: 0, hotHits: 0, warLoss: 0, hp: C.memberMaxHp
      };
      for (const k of Object.keys(def)) if (m[k] == null) m[k] = def[k];
      m.talents = Object.assign({ dmg: 0, guard: 0, fee: 0 }, m.talents || {});
      if (m.status === 'liquidated') m.hp = 0;
    }
    // v2.2：每日登录声望（老存档从今天开始计）；累计交易日（每 14 天全员回满血）
    s.lastLoginDate = s.lastLoginDate || '';
    if (typeof s.loginStreak !== 'number') s.loginStreak = 0;   // v2.8 连续登录天数
    if (!Array.isArray(s.tacticsPresets)) s.tacticsPresets = [null, null, null];   // v2.10 战术预设
    if (typeof s.totalSettledDays !== 'number') s.totalSettledDays = s.settledCount || 0;
    // v2.2 战斗规则重做：旧存档按旧基数生成的 BOSS 血量按新基数等比缩放（保留剩余血量百分比）
    const hpScaleNow = 1 + ((s.chapter || 1) - 1) * C.bossHpGrowthPerChapter;
    const rescaleBoss = (cur, baseHp) => {
      if (!cur || !(cur.maxHp > 0)) return;
      const expect = Math.round(baseHp * hpScaleNow * 10) / 10;
      if (Math.abs(cur.maxHp - expect) > 0.05) {
        const ratio = Math.max(0, Math.min(1, cur.hp / cur.maxHp));
        cur.maxHp = expect;
        cur.hp = round2(expect * ratio);
      }
    };
    for (const id of Object.keys(s.bosses || {})) {
      const b = D.BOSSES.find(x => x.id === id);
      if (b && s.bosses[id]) rescaleBoss(s.bosses[id], b.baseHp);
    }
    for (const id of Object.keys(s.sectorBosses || {})) {
      const sb = D.SECTOR_BOSSES.find(x => x.id === id);
      if (sb) rescaleBoss(s.sectorBosses[id], sb.baseHp);
    }
    // v2.3 军师自动驾驶：旧档补齐 autoPilot 字段（默认关闭，不影响既有玩法）
    for (const m of s.members || []) {
      if (!m.autoPilot || typeof m.autoPilot !== 'object') {
        m.autoPilot = AP ? AP.emptyAutoPilot() : {
          enabled: false, templateId: '', customParams: {}, lastRebalanceDay: -1,
          lastRebalanceDate: '', status: 'idle', lastReport: null,
          totalTrades: 0, totalTurnover: 0, rebalanceCount: 0, myTemplates: []
        };
      } else if (AP) {
        const blank = AP.emptyAutoPilot();
        for (const k of Object.keys(blank)) {
          if (m.autoPilot[k] === undefined) m.autoPilot[k] = blank[k];
        }
      }
    }
    if (typeof s.version !== 'number' || s.version < 2) s.version = 2;
    return s;
  }

  function renameMember(state, memberId, name) {
    const m = state.members.find(x => x.id === memberId);
    if (!m) return { ok: false, msg: '找不到该队员。' };
    const clean = String(name == null ? '' : name).replace(/[\r\n\t<>]/g, '').trim().slice(0, 14);
    if (!clean) return { ok: false, msg: '代号不能为空（1~14 个字）。' };
    if (clean === m.name) return { ok: true, msg: '代号未变化。' };
    const old = m.name;
    m.name = clean;
    // 同步历史战报与交易流水中的显示名，避免改名后旧记录出现旧代号
    for (const h of state.history || []) {
      for (const r of h.rows || []) if (r.memberId === m.id) r.name = clean;
    }
    for (const t of state.trades || []) if (t.memberId === m.id) t.memberName = clean;
    return { ok: true, msg: '「' + old + '」已重命名为「' + clean + '」！' };
  }

  function setStance(state, memberId, stanceId) {
    const m = state.members.find(x => x.id === memberId);
    if (!m || m.status !== 'active') return { ok: false, msg: '该队员不可调整姿态。' };
    const st = D.STANCES.find(x => x.id === stanceId);
    if (!st) return { ok: false, msg: '未知战斗姿态。' };
    m.stance = st.id;
    return { ok: true, msg: m.name + ' 切换为「' + st.name + '」：' + st.desc };
  }

  function setFormation(state, formationId) {
    const f = formationById(formationId);
    if (!D.FORMATIONS.some(x => x.id === formationId)) return { ok: false, msg: '未知阵型。' };
    state.formation = f.id;
    return { ok: true, msg: '全队切换为「' + f.name + '」：' + f.desc };
  }

  // ===== v2.10 B7 战术预设：保存/一键应用「姿态 + 阵型 + 军师模板」全队组合 =====
  function ensureTacticPresets(state) {
    if (!Array.isArray(state.tacticsPresets)) state.tacticsPresets = [null, null, null];
    return state.tacticsPresets;
  }
  /**
   * 保存当前配置为预设：抓取队长（或首个出战队员）的姿态、当前阵型、
   * 首个托管队员的军师模板，存入 3 个槽位之一。
   */
  function saveTacticPreset(state, idx, name) {
    const presets = ensureTacticPresets(state);
    idx = Math.max(0, Math.min(presets.length - 1, Math.round(Number(idx) || 0)));
    const actives = activeMembers(state);
    if (!actives.length) return { ok: false, msg: '没有出战队员，无法保存预设。' };
    const cap = state.members.find(x => x.id === state.captainId && x.status === 'active') || actives[0];
    const pilot = actives.find(x => x.autoPilot && x.autoPilot.enabled);
    presets[idx] = {
      name: String(name || ('战术' + (idx + 1))).trim().slice(0, 10) || ('战术' + (idx + 1)),
      stance: cap.stance || 'balanced',
      formation: state.formation || 'balanced',
      templateId: pilot ? (pilot.autoPilot.templateId || 'momentum') : null,
      savedAt: state.snapshot ? state.snapshot.tradeDate : ''
    };
    return { ok: true, preset: presets[idx], msg: '预设「' + presets[idx].name + '」已保存到槽位 ' + (idx + 1) + '（' + actives.length + ' 名出战队员的当前配置快照）。' };
  }
  /** 一键应用预设到全队：姿态（全员）、阵型（全队）、军师模板（全体托管队员）。 */
  function applyTacticPreset(state, idx) {
    const presets = ensureTacticPresets(state);
    idx = Math.max(0, Math.min(presets.length - 1, Math.round(Number(idx) || 0)));
    const p = presets[idx];
    if (!p) return { ok: false, msg: '该槽位还没有保存预设。' };
    let changed = 0;
    const actives = activeMembers(state);
    for (const m of actives) {
      if (p.stance && m.stance !== p.stance) { const r = setStance(state, m.id, p.stance); if (r.ok) changed++; }
      if (p.templateId && m.autoPilot && m.autoPilot.enabled && m.autoPilot.templateId !== p.templateId) {
        const r = setAutoPilot(state, m.id, { templateId: p.templateId });
        if (r.ok) changed++;
      }
    }
    if (p.formation && state.formation !== p.formation) { const r = setFormation(state, p.formation); if (r.ok) changed++; }
    return { ok: true, msg: '已应用预设「' + p.name + '」：共切换 ' + changed + ' 项配置（姿态 ' + actives.length + ' 人、阵型、军师模板按需）。' };
  }

  function setCaptain(state, memberId) {
    const m = state.members.find(x => x.id === memberId);
    if (!m || m.status !== 'active' || !m.active) return { ok: false, msg: '只能任命出战队员为队长。' };
    state.captainId = m.id;
    return { ok: true, msg: m.name + ' 成为队长，输出 +' + Math.round(C.captainDmgBonus * 100) + '%！' };
  }

  function upgradeTech(state, techId) {
    const t = techById(techId);
    if (!t) return { ok: false, msg: '未知公会科技。' };
    const lv = (state.techs[techId] || 0);
    if (lv >= C.techMaxLevel) return { ok: false, msg: t.name + ' 已满级。' };
    const cost = techCost(techId, lv);
    if (state.renown < cost) return { ok: false, msg: '声望不足，升级 ' + t.name + ' 需要 ' + cost + ' 点。' };
    state.renown -= cost;
    state.techs[techId] = lv + 1;
    if (lv + 1 >= 2) addAchievement(state, 'tech_up');
    return { ok: true, msg: t.name + ' 升至 Lv.' + (lv + 1) + '，消耗 ' + cost + ' 声望。' };
  }

  function upgradeTalent(state, memberId, branch) {
    const m = state.members.find(x => x.id === memberId);
    if (!m || m.status !== 'active') return { ok: false, msg: '该队员不可分配天赋。' };
    const t = D.TALENTS.find(x => x.id === branch);
    if (!t) return { ok: false, msg: '未知天赋分支。' };
    m.talents = Object.assign({ dmg: 0, guard: 0, fee: 0 }, m.talents || {});
    if (talentPointsOf(m) <= 0) {
      return { ok: false, msg: '暂无天赋点，每升 ' + C.talentEveryLevels + ' 级获得 1 点。' };
    }
    if ((m.talents[branch] || 0) >= C.talentMaxLevel) return { ok: false, msg: t.name + ' 已满级。' };
    m.talents[branch]++;
    if (m.talents[branch] >= C.talentMaxLevel) addAchievement(state, 'talent_master');
    return { ok: true, msg: m.name + ' 的「' + t.name + '」升至 ' + m.talents[branch]
      + '/' + C.talentMaxLevel + '，剩余 ' + talentPointsOf(m) + ' 点。' };
  }

  function respecTalents(state, memberId) {
    const m = state.members.find(x => x.id === memberId);
    if (!m || m.status !== 'active') return { ok: false, msg: '该队员不可重置天赋。' };
    if (state.renown < C.talentRespecCost) return { ok: false, msg: '重置天赋需要 ' + C.talentRespecCost + ' 点声望。' };
    state.renown -= C.talentRespecCost;
    m.talents = { dmg: 0, guard: 0, fee: 0 };
    return { ok: true, msg: m.name + ' 的天赋已全部重置，返还 ' + talentPointsOf(m) + ' 点可分配。' };
  }

  function setHotSectors(state, sectors) {
    state.hotSectors = Array.isArray(sectors)
      ? sectors.filter(x => D.SECTORS.includes(x)).slice(0, 4) : [];
    return state.hotSectors;
  }

  function logTrade(state, m, side, s, qty, price, fee, extra) {
    const lot = m.lots.find(l => l.code === s.code);
    state.trades.push({
      date: currentTradeDate(state), memberId: m.id, memberName: m.name,
      code: s.code, stockName: s.name, sector: s.sector,
      side, qty, price, fee: round2(fee),
      // A6 成就统计字段
      blessing: !!(lot && lot.blessing), grade: lot ? lot.grade : null,
      profitPct: side === 'sell' && lot ? round2((price / lot.cost - 1) * 100) : null
    });
    if (state.trades.length > 400) state.trades.splice(0, state.trades.length - 400);
  }

  function refreshNav(state, member, snapshot) {
    const snap = snapshot || state.snapshot;
    let total = member.cash;
    for (const lot of member.lots) {
      const q = snap && snap.stocks[lot.code] ? snap.stocks[lot.code].price : 0;
      total += lot.qty * (q || lot.cost);
    }
    member.accountNav = round4(total / C.capitalPerMember);
    member.powerNav = round4(Math.max(0, member.accountNav - member.warLoss));
    return member;
  }

  function accountValue(state, member) {
    const snap = state.snapshot;
    let total = member.cash;
    for (const lot of member.lots) {
      const q = snap && snap.stocks[lot.code] ? snap.stocks[lot.code].price : lot.cost;
      total += lot.qty * q;
    }
    return round2(total);
  }

  function buyFee(amount, feeMul) {
    const f = feeMul == null ? 1 : feeMul;
    return Math.max(C.commissionMin * f, round2(amount * C.commissionRate * f));
  }
  function sellFee(amount, feeMul) {
    const f = feeMul == null ? 1 : feeMul;
    return round2(Math.max(C.commissionMin * f, amount * C.commissionRate * f) + amount * C.stampTaxRate);
  }

  function currentTradeDate(state) {
    return state.snapshot ? state.snapshot.tradeDate : '';
  }

  function tradeBuy(state, memberId, code, lots, opts) {
    if (!state.snapshot) return { ok: false, msg: '尚未获取行情，请先刷新行情。' };
    if (state.phase !== 'roster' && state.phase !== 'trade') return { ok: false, msg: '当前不是交易时段。' };
    if (state.settledDates.includes(state.snapshot.tradeDate)) {
      return { ok: false, msg: '本交易日已结算，请等待下一交易日行情。' };
    }
    const m = state.members.find(x => x.id === memberId);
    const s = stockMetaOf(state, code);
    const q = state.snapshot.stocks[code];
    if (!m || m.status !== 'active') return { ok: false, msg: '该队员不可交易。' };
    if (!s || !q || !q.price) return { ok: false, msg: '暂未获取到「' + (s ? s.name : code) + '」的有效行情。' };
    if (!priceWithinLimit(s, q)) return { ok: false, msg: s.name + ' 触及' + D.BOARD_LABEL[s.board] + '涨跌停限制（±'
      + Math.round(D.BOARD_LIMIT[s.board] * 100) + '%），无法成交。' };
    const n = Math.floor(Number(lots) || 0);
    if (n < 1) return { ok: false, msg: '至少买入 1 手（100 股）。' };
    const distinct = new Set(m.lots.map(l => l.code));
    if (!distinct.has(code) && distinct.size >= C.maxPositions) {
      return { ok: false, msg: '每名队员最多同时持有 ' + C.maxPositions + ' 只股票。' };
    }
    const qty = n * C.lotSize;
    const amount = round2(qty * q.price);
    const fee = buyFee(amount, feeMultiplier(state, m));
    const total = round2(amount + fee);
    if (total > m.cash + 0.001) return { ok: false, msg: '现金不足，需 ' + total.toFixed(2) + ' 元。' };
    m.cash = round2(m.cash - total);
    m.fees = round2((m.fees || 0) + fee);
    state.stats.fees = round2((state.stats.fees || 0) + fee);
    const existing = m.lots.find(l => l.code === code && l.buyDate === state.snapshot.tradeDate);
    // A2：买入时写入鉴宝标记（blessing=RSI<30 抄底符；grade=D 衰减警告），由前端在下单前注入 opts
    const bless = opts && opts.blessing ? true : false;
    const grade = opts && opts.grade ? String(opts.grade) : null;
    if (existing) {
      const oldCostValue = existing.cost * existing.qty;
      existing.qty += qty;
      existing.cost = (oldCostValue + total) / existing.qty;
      if (bless) existing.blessing = true;
      if (grade) existing.grade = grade;
    } else {
      const lot = { code, qty, cost: total / qty, buyDate: state.snapshot.tradeDate };
      if (bless) lot.blessing = true;
      if (grade) lot.grade = grade;
      m.lots.push(lot);
    }
    refreshNav(state, m);
    logTrade(state, m, 'buy', s, qty, q.price, fee);
    return { ok: true, msg: m.name + ' 买入 ' + s.name + ' ' + qty + ' 股 @ ' + q.price.toFixed(2) + '，费 ' + fee.toFixed(2) + ' 元。' };
  }

  // A6：记录买入时的鉴宝标记到 trade（供成就统计）
  function tradeBuyWithMeta(state, memberId, code, lots, meta) {
    const r = tradeBuy(state, memberId, code, lots);
    if (r.ok && meta && state.trades.length) {
      const t = state.trades[state.trades.length - 1];
      t.blessing = !!meta.blessing;
      t.grade = meta.grade || null;
    }
    return r;
  }

  function sellableQty(state, member, code) {
    const date = currentTradeDate(state);
    return member.lots.filter(l => l.code === code && l.buyDate !== date)
      .reduce((sum, l) => sum + l.qty, 0);
  }

  function tradeSell(state, memberId, code, lots) {
    if (!state.snapshot) return { ok: false, msg: '尚未获取行情，请先刷新行情。' };
    if (state.phase !== 'roster' && state.phase !== 'trade') return { ok: false, msg: '当前不是交易时段。' };
    if (state.settledDates.includes(state.snapshot.tradeDate)) {
      return { ok: false, msg: '本交易日已结算，请等待下一交易日行情。' };
    }
    const m = state.members.find(x => x.id === memberId);
    const s = stockMetaOf(state, code);
    const q = state.snapshot.stocks[code];
    if (!m || m.status !== 'active') return { ok: false, msg: '该队员不可交易。' };
    if (!s || !q || !q.price) return { ok: false, msg: '找不到该股票的有效行情。' };
    if (!priceWithinLimit(s, q)) return { ok: false, msg: s.name + ' 触及' + D.BOARD_LABEL[s.board] + '涨跌停限制（±'
      + Math.round(D.BOARD_LIMIT[s.board] * 100) + '%），无法成交。' };
    const available = sellableQty(state, m, code);
    const n = lots === 'all' ? Math.floor(available / C.lotSize) : Math.floor(Number(lots) || 0);
    if (n < 1) return { ok: false, msg: '没有可卖出的股份（A股 T+1：当日买入下一交易日才可卖）。' };
    let qty = n * C.lotSize;
    if (qty > available) return { ok: false, msg: '可卖 ' + available + ' 股，超出持仓或受 T+1 锁定。' };
    const amount = round2(qty * q.price);
    const fee = sellFee(amount, feeMultiplier(state, m));
    m.cash = round2(m.cash + amount - fee);
    m.fees = round2((m.fees || 0) + fee);
    state.stats.fees = round2((state.stats.fees || 0) + fee);
    const date = currentTradeDate(state);
    const eligible = m.lots.filter(l => l.code === code && l.buyDate !== date);
    for (const lot of eligible) {
      if (qty <= 0) break;
      const take = Math.min(qty, lot.qty);
      lot.qty -= take;
      qty -= take;
    }
    m.lots = m.lots.filter(l => l.qty > 0);
    refreshNav(state, m);
    logTrade(state, m, 'sell', s, n * C.lotSize, q.price, fee);
    return { ok: true, msg: m.name + ' 卖出 ' + s.name + ' ' + (n * C.lotSize) + ' 股 @ ' + q.price.toFixed(2) + '，费用 ' + fee.toFixed(2) + ' 元。' };
  }

  function positionsOf(member) {
    const map = new Map();
    for (const lot of member.lots) {
      if (!map.has(lot.code)) map.set(lot.code, { code: lot.code, qty: 0, costValue: 0, lockedQty: 0 });
      const p = map.get(lot.code);
      p.qty += lot.qty;
      p.costValue += lot.cost * lot.qty;
    }
    return [...map.values()].map(p => ({
      code: p.code, qty: p.qty, cost: p.costValue / p.qty, lockedQty: p.lockedQty
    }));
  }

  // 单只股票市值（按当前快照价）
  function marketValueOf(state, member, code, qty) {
    const snap = state.snapshot;
    const lot = member.lots.find(l => l.code === code);
    if (!lot) return 0;
    const price = snap && snap.stocks[code] ? snap.stocks[code].price : lot.cost;
    return qty * price;
  }

  // 风控提醒：纯提示，不自动交易
  function riskAlerts(state) {
    const alerts = [];
    const snap = state.snapshot;
    if (!snap) return alerts;
    const totalNav = state.members.filter(m => m.status === 'active')
      .reduce((s, m) => s + accountValue(state, m), 0);
    if (totalNav <= 0) return alerts;

    // 1) 单票权重过高
    const holdings = portfolioAnalytics(state).holdings;
    for (const h of holdings) {
      if (h.weight >= 30) {
        alerts.push({
          level: 'warn', icon: '🎯',
          text: '「' + h.name + '」占全团市值 ' + h.weight + '%，单票集中度偏高，注意回撤风险。'
        });
      }
    }

    // 2) 单板块暴露过高
    const sectors = portfolioAnalytics(state).sectors;
    for (const s of sectors) {
      if (s.pct >= 45) {
        alerts.push({
          level: 'warn', icon: '🧩',
          text: '「' + s.sector + '」板块暴露 ' + s.pct + '%，建议分散到其他赛道。'
        });
      }
    }

    // 3) 现金比例异常（过低或过高）
    const cashRatio = portfolioAnalytics(state).cashRatio;
    if (cashRatio < 15) {
      alerts.push({ level: 'info', icon: '💰', text: '全团现金占比仅 ' + cashRatio + '%，缺乏安全垫。' });
    } else if (cashRatio > 80 && state.phase === 'trade') {
      alerts.push({ level: 'info', icon: '💤', text: '全团现金占比 ' + cashRatio + '%，仓位偏轻，空仓在指数下跌日也能输出。' });
    }

    // 4) 队员净值逼近清盘线
    for (const m of state.members) {
      if (m.status !== 'active') continue;
      if (m.powerNav <= 0.78 && m.powerNav > C.liquidationNav) {
        alerts.push({
          level: 'danger', icon: '⚠️',
          text: '「' + m.name + '」总战斗力净值 ' + m.powerNav.toFixed(4)
            + '，距清盘线 ' + C.liquidationNav.toFixed(4) + ' 仅一步之遥。'
        });
      }
    }

    // 5) 持仓浮亏过大的个股
    for (const h of holdings) {
      if (h.pnlPct <= -15) {
        alerts.push({
          level: 'danger', icon: '📉',
          text: '「' + h.name + '」浮亏 ' + h.pnlPct + '%，考虑是否需要止损或调仓。'
        });
      }
    }
    return alerts.slice(0, 6);
  }

  function hasAffinity(member, sector) {
    return member.lots.some(l => {
      const s = stockByCode(l.code);
      return s && s.sector === sector;
    });
  }

  function chooseTactic(state, tacticId) {
    if (state.phase !== 'trade') return { ok: false, msg: '只能在盘前选择计策。' };
    if (!tacticId) { state.tacticSelected = null; return { ok: true }; }
    if (state.tacticCharges <= 0) return { ok: false, msg: '本场公会计策已用完。' };
    if (!tacticById(tacticId)) return { ok: false, msg: '未知计策。' };
    state.tacticSelected = tacticId;
    return { ok: true };
  }

  function addAchievement(state, id) {
    if (!state.runAchievements.includes(id)) state.runAchievements.push(id);
  }

  function evaluateAchievements(state, report) {
    if (state.phase === 'victory') {
      addAchievement(state, 'first_win');
      if (state.members.every(m => m.liquidationCount === 0)) addAchievement(state, 'no_liq');
      if (state.chapter >= 2) addAchievement(state, 'chapter2');
      if (state.captainId) addAchievement(state, 'captain_win');
    }
    for (const r of report.rows) {
      if (r.maxSingleHit >= 8) addAchievement(state, 'big_hit');
      if (r.investRet >= 0.05) addAchievement(state, 'moon');
      if (r.cashOnly && ((r.vs.sse && r.vs.sse.dmg > 0 && report.sse < 0) ||
                         (r.vs.star && r.vs.star.dmg > 0 && report.star < 0))) {
        addAchievement(state, 'cash_attack');
      }
      const m = state.members.find(x => x.id === r.memberId);
      if (m && (m.level || 1) >= 5) addAchievement(state, 'veteran');
      if (m && (m.level || 1) >= C.maxLevel) addAchievement(state, 'level_max');
      if (m && (m.level || 1) >= 100) addAchievement(state, 'level_100');
      if (m && (m.level || 1) >= 300) addAchievement(state, 'level_300');
      if (m && (m.bestStreak || 0) >= 3) addAchievement(state, 'streak3');
      if (m && (m.bestStreak || 0) >= 7) addAchievement(state, 'streak_7');
      if (m && D.STOCKS.filter(s => m.lots.some(l => l.code === s.code))
                 .reduce((acc, s) => acc.add(s.sector), new Set()).size >= 5) {
        addAchievement(state, 'diversified');
      }
      if (r.hotBonus) addAchievement(state, 'hot_hit');
    }
    if (state.stats.crits >= 3) addAchievement(state, 'crit_master');
    if (state.formation !== 'balanced' && report.totalDamage > 0) addAchievement(state, 'formation');
    if (Object.values(state.techs || {}).some(v => v >= 2)) addAchievement(state, 'tech_up');

    // ===== A6 新成就 =====
    // 千股斩：累计交易过 50 只不同股票
    const tradedCodes = new Set((state.trades || []).map(t => t.code));
    if (tradedCodes.size >= 50) addAchievement(state, 'trader_50');
    // 鉴宝宗师：单周目鉴宝 S 级 ≥10 次（统计所有队员的 grade==='S' 买入记录）
    const sCount = (state.trades || []).filter(t => t.grade === 'S').length;
    if (sCount >= 10) addAchievement(state, 'appraiser_10');
    // 抄底猎手：RSI<30 买入且盈利 ≥5% 卖出 ×5 次
    const dipWins = (state.trades || []).filter(t => t.blessing && t.side === 'sell' && t.profitPct >= 5).length;
    if (dipWins >= 5) addAchievement(state, 'dip_hunter');
    // 驭风者：ADX>25 期间持仓收益为正 ×7 日（近似：连续 7 日 investRet>0 且当日有持仓）
    let windDays = 0;
    for (let i = state.history.length - 1; i >= 0; i--) {
      const h = state.history[i];
      const hasPos = h.rows.some(r => r.investRet > 0);
      if (hasPos) windDays++; else break;
    }
    if (windDays >= 7) addAchievement(state, 'wind_rider');
    // 四面楚歌：同周目击败 4 种不同魔王
    const beaten = new Set();
    for (const h of state.history) {
      for (const r of h.rows) {
        for (const [bid, rr] of Object.entries(r.vs || {})) {
          if (rr && rr.dmg > 0) beaten.add(bid);
        }
      }
    }
    if (beaten.size >= 4) addAchievement(state, 'four_bosses');
    // 铁公鸡：单周目手续费 <100 元通关
    if (state.phase === 'victory' && (state.stats.fees || 0) < 100) addAchievement(state, 'iron_chicken');
    // 千万身家：花名册总资产 >1000万
    const totalVal = state.members.filter(m => m.status === 'active')
      .reduce((s, m) => s + accountValue(state, m), 0);
    if (totalVal >= 10000000) addAchievement(state, 'rich_10m');
  }

  function settleDay(state) {
    if (state.phase !== 'trade' || !state.snapshot) return { ok: false, msg: '当前不能结算。' };
    const date = state.snapshot.tradeDate;
    if (state.settledDates.includes(date)) return { ok: false, msg: '本交易日（' + date + '）已结算过，防止重复刷伤害。' };
    const fighters = activeMembers(state);
    if (!fighters.length) return { ok: false, msg: '请先让至少 1 名队员出战。' };

    for (const m of fighters) refreshNav(state, m);
    // 阵型按战力排序：前 2 位为主攻/前排
    fighters.sort((a, b) => b.powerNav - a.powerNav);

    const tactic = state.tacticSelected ? tacticById(state.tacticSelected) : null;
    // A3：benchmark 按本周值守魔王动态取指数涨跌（缺省回退 sse/star）
    const idxMap = { sse: 'sse', star: 'star', zz1000: 'zz1000', gem: 'gem', hs300: 'hs300' };
    const benchmark = {};
    for (const id of (state.activeBosses || [])) {
      const idxKey = idxMap[id];
      const idxData = idxKey && state.snapshot.indices[idxKey];
      benchmark[id] = idxData ? (idxData.chgPct || 0) / 100 : 0;
    }
    // 兼容旧字段
    if (benchmark.sse == null) benchmark.sse = (state.snapshot.indices.sse.chgPct || 0) / 100;
    if (benchmark.star == null) benchmark.star = (state.snapshot.indices.star.chgPct || 0) / 100;
    const paladin = fighters.find(m => m.classId === 'paladin');
    const formation = formationById(state.formation);
    const techDmg = 1 + (state.techs.research || 0) * (techById('research') || { perLevel: 0.04 }).perLevel;
    const techTaken = Math.max(0.6, 1 - (state.techs.risk || 0) * (techById('risk') || { perLevel: 0.05 }).perLevel);

    const sectorCount = {};
    const classCount = {};
    for (const m of fighters) {
      classCount[m.classId] = (classCount[m.classId] || 0) + 1;
      const secs = new Set(m.lots.map(l => (stockByCode(l.code) || {}).sector).filter(Boolean));
      for (const sec of secs) sectorCount[sec] = (sectorCount[sec] || 0) + 1;
    }
    const resonantSectors = Object.keys(sectorCount).filter(k => sectorCount[k] >= 2);
    const sameClassBond = Object.values(classCount).some(c => c >= 2);
    const rainbowBond = Object.keys(classCount).length >= 3;
    const fullSquad = fighters.length >= C.maxActive;
    const hotSectors = state.hotSectors || [];
    const captain = fighters.find(m => m.id === state.captainId) || null;
    const synergies = ['阵型「' + formation.name + '」：' + formation.desc];
    if (sameClassBond) synergies.push('同门羁绊：输出 +8%');
    if (rainbowBond) synergies.push('五行补足：战损 -8%');
    if (fullSquad) synergies.push('满编团本：输出 +5%、声望 +1');
    if (resonantSectors.length) synergies.push('板块共振（' + resonantSectors.join('/') + '）：共振成员输出 +5%');
    if (captain) synergies.push('队长「' + captain.name + '」：输出 +10%');
    if (hotSectors.length) synergies.push('快讯热点（' + hotSectors.join('/') + '）：持仓命中输出 +6%');

    const teamTakenMul = (paladin ? classById('paladin').teamTakenMul : 1)
      * (tactic ? tactic.takenMul : 1) * formation.takenMul * techTaken
      * (rainbowBond ? 0.92 : 1);
    const teamDmgMul = (tactic ? tactic.dmgMul : 1) * formation.dmgMul * techDmg
      * (sameClassBond ? 1.08 : 1) * (fullSquad ? 1.05 : 1);

    // ===== A2 鉴宝战斗联动：抄底加持（RSI<30 买入 → 次日输出+3%）与鉴宝衰减（D级持仓 → 承伤+2%）=====
    // 数据来源：lot.blessing（买入时由前端按 /api/indicators 写入）与 lot.grade（鉴宝评级）。
    // 缺失时不生效，保证旧存档兼容。
    function blessingOf(m) {
      let cnt = 0;
      for (const lot of m.lots) if (lot.blessing) cnt++;
      return cnt;
    }
    function gradePenaltyOf(m) {
      let cnt = 0;
      for (const lot of m.lots) if (lot.grade === 'D') cnt++;
      return cnt;
    }

    function memberMults(m, slot) {
      const stance = stanceById(m.stance);
      const lv = m.level || 1;
      const tl = m.talents || {};
      // 500 级长线成长：收益递减——前 50 级快速成长，之后渐缓趋近 +30% 上限
      // 输出系数：1 + 0.3 × (1 - 1/(1+lv/50))；Lv.1≈1.6%、Lv.50≈15%、Lv.150≈22.5%、Lv.500≈28.8%
      const lvDmg = 0.3 * (1 - 1 / (1 + lv / 50));
      const lvTaken = lvDmg * 0.5; // 承伤减免为输出成长的一半，趋近 -14.4%
      let dmg = teamDmgMul * stance.dmgMul * (1 + lvDmg)
        * (1 + (tl.dmg || 0) * (D.TALENTS.find(x => x.id === 'dmg') || { perLevel: 0.04 }).perLevel);
      let taken = teamTakenMul * stance.takenMul * (1 - lvTaken)
        * Math.max(0.6, 1 - (tl.guard || 0) * (D.TALENTS.find(x => x.id === 'guard') || { perLevel: 0.05 }).perLevel);
      if (formation.id === 'spear' && slot < 2) dmg *= formation.frontDmg;
      if (formation.id === 'spear' && slot >= 2) taken *= formation.backTaken;
      if (captain && captain.id === m.id) dmg *= (1 + C.captainDmgBonus);
      // 持仓「装备套装」：同板块 ≥2 只 2 件套，≥3 只 3 件套
      const sectorQty = {};
      for (const lot of m.lots) {
        const s = stockByCode(lot.code);
        if (s && s.sector) sectorQty[s.sector] = (sectorQty[s.sector] || 0) + 1;
      }
      const maxSet = Math.max(0, ...Object.values(sectorQty));
      if (maxSet >= 3) { dmg *= 1.08; taken *= 0.95; }
      else if (maxSet >= 2) dmg *= 1.05;
      const secs = new Set(m.lots.map(l => (stockByCode(l.code) || {}).sector));
      if (resonantSectors.some(x => secs.has(x))) dmg *= 1.05;
      const isHot = hotSectors.some(x => secs.has(x));
      if (isHot) dmg *= (1 + C.hotSectorBonus);
      // B1 圣物加成：每件圣物 +5% 输出（全团共享），仅对持有对应板块股票的队员生效
      if ((state.relics || []).length) {
        const relicsOwned = (state.relics || []).filter(rid => {
          const sb = D.SECTOR_BOSSES.find(x => x.id === rid);
          if (!sb) return false;
          // 队员持有该板块股票时生效
          return m.lots.some(l => { const s = stockByCode(l.code); return s && s.sector === sb.sectorKey; });
        }).length;
        if (relicsOwned > 0) dmg *= (1 + relicsOwned * 0.05);
      }
      // B2 装备稀有度：按持仓股票品阶加成（输出+，紫阶以上波动+）
      let rarityOwned = 0;
      for (const lot of m.lots) {
        const r = rarityOf(lot.code, state);
        if (r && r.dmgBonus) { dmg *= (1 + r.dmgBonus); rarityOwned++; }
      }
      if (rarityOwned) taken *= (1 + Math.min(0.1, rarityOwned * 0.01)); // 紫金装波动代价：每只+1%承伤上限10%
      // B5 装备栏集齐加成：4 槽全为紫/金装 → 输出 +1%
      const equip = equipmentSlotsOf(state, m);
      if (equip.setBonus) dmg *= 1.01;
      // A2 抄底加持：持有 RSI<30 买入的「幸运符」仓位，每只 +1.5% 输出（上限 3 只）
      const blessed = blessingOf(m);
      if (blessed > 0) dmg *= (1 + Math.min(3, blessed) * 0.015);
      // A2 鉴宝衰减：D 级持仓每只承伤 +0.8%（警告性惩罚，上限 3 只）
      const badLots = gradePenaltyOf(m);
      if (badLots > 0) taken *= (1 + Math.min(3, badLots) * 0.008);
      return { dmg: round4(dmg), taken: round4(taken), setBonus: maxSet, hot: isHot,
        blessed, gradePenalty: badLots, equipSet: equip.setBonus, equipGolden: equip.golden };
    }

    function bossPhase(bs, mechanic) {
      const r = bs.maxHp > 0 ? bs.hp / bs.maxHp : 0;
      // A3 创指狂徒：狂暴阈值提前至 60%/30%（常规 50%/25%）
      const enrageAt = mechanic === 'earlyRage' ? 0.60 : 0.50;
      const finalAt = mechanic === 'earlyRage' ? 0.30 : 0.25;
      if (r <= finalAt) return { id: 'final', name: '终局形态', dmg: 1.15, taken: 1.35 };
      if (r <= enrageAt) return { id: 'enraged', name: '狂暴阶段', dmg: 1.08, taken: 1.20 };
      return { id: 'normal', name: '常规阶段', dmg: 1, taken: 1 };
    }

    // ===== v2.2 团队统一战斗规则（数值重做）=====
    // 团队当日涨幅 = 全部出战队员组合净值合计的相对变化（等本金 100 万）
    let prevSum = 0, nowSum = 0;
    for (const m of fighters) { prevSum += (m.prevAccountNav || 1); nowSum += m.accountNav; }
    const teamRet = prevSum > 0 ? (nowSum / prevSum - 1) : 0;

    const rows = [];
    const lines = [];
    const bossDamage = {};
    const bossTakenWan = {};
    for (const id of (state.activeBosses || [])) { bossDamage[id] = 0; bossTakenWan[id] = 0; }
    let teamHeal = 0;
    let critsToday = 0;

    for (let slot = 0; slot < fighters.length; slot++) {
      const m = fighters[slot];
      const cls = classById(m.classId);
      const mm = memberMults(m, slot);   // 仅用于战报展示「倍率/加成」
      refreshNav(state, m);
      const prevAccount = m.prevAccountNav || 1;
      const prevPower = m.prevPowerNav || 1;
      const investRet = prevAccount > 0 ? (m.accountNav / prevAccount - 1) : 0;
      const hpBefore = m.hp == null ? C.memberMaxHp : m.hp;
      rows.push({
        memberId: m.id, name: m.name, classId: m.classId, className: cls.name,
        level: m.level || 1, stance: m.stance || 'balanced', slot, mults: mm,
        hotBonus: mm.hot, prevPowerNav: prevPower, accountNav: m.accountNav, investRet,
        vs: {}, healReceived: 0, hpBefore, hpLoss: 0, hpAfter: hpBefore,
        maxSingleHit: 0, revived: false, liquidated: false, cashOnly: m.lots.length === 0
      });
    }

    const n = fighters.length;
    const activeBossList = D.BOSSES.filter(b => (state.activeBosses || []).includes(b.id));
    // 旧版「输出/承伤」倍率逐队员还原（新规则只替换基数，附加 buff 全部照旧生效）
    function memberBossMults(m, row, boss) {
      const cls = classById(m.classId);
      const mm = row.mults;
      let dmgMulBoss = 1, takenMulBoss = 1;
      const memberSectors = new Set(m.lots.map(l => (stockByCode(l.code) || {}).sector));
      if (boss.mechanic === 'smallcap') {
        const hasSmall = m.lots.some(l => { const s = stockByCode(l.code); return s && s.board !== 'main'; });
        if (hasSmall) { dmgMulBoss *= 1.1; takenMulBoss *= 1.1; }
      } else if (boss.mechanic === 'bluechip') {
        if (memberSectors.has('红利')) dmgMulBoss *= 0.8;
      }
      return { cls, mm, dmgMulBoss, takenMulBoss };
    }

    for (const boss of activeBossList) {
      const bs = state.bosses[boss.id];
      if (!bs || bs.hp <= 0) {
        for (const row of rows) row.vs[boss.id] = { diffPP: 0, kind: 'dead', dmg: 0, hpLoss: 0 };
        continue;
      }
      const idxRet = benchmark[boss.id];
      const diffPP = (teamRet - idxRet) * 100; // 团队涨幅 − 指数涨幅（百分点）
      const phase = bossPhase(bs, boss.mechanic);
      if (diffPP > 0.001) {
        // v2.2 基数：Δ × 10000 点（例：指数 −1%、团队 +1% → 2pp → 2×10000）。旧倍率照常叠加。
        const baseWan = diffPP * ((C.bossDamagePerPP || 10000) / 10000);
        let sumFactor = 0;
        const factors = [];
        for (const row of rows) {
          const m = fighters.find(x => x.id === row.memberId);
          const mm = row.mults;
          const mb = memberBossMults(m, row, boss);
          const cls = mb.cls;
          const mPrev = m.prevAccountNav || 1;
          const mRet = mPrev > 0 ? (m.accountNav / mPrev - 1) : 0;
          const mDiff = (mRet - idxRet) * 100;
          let f = boss.dmgCoef * (cls.dmgMul[boss.id] || 1) * mm.dmg * phase.dmg * mb.dmgMulBoss;
          const affinity = hasAffinity(m, cls.affinitySector);
          if (affinity) f *= 1.10;
          const crit = !!(cls.critThresholdPP && mDiff >= cls.critThresholdPP);
          if (crit) {
            f *= 1.5;
            critsToday++;
            m.critCount = (m.critCount || 0) + 1;
            state.stats.crits++;
          }
          if (cls.healOnBeat) teamHeal += cls.healOnBeat;
          if (mm.hot) m.hotHits = (m.hotHits || 0) + 1;
          factors.push({ row, f, crit, affinity });
          sumFactor += f;
        }
        const teamFactor = n > 0 ? sumFactor / n : 0;
        const bossPts = bs.hp * 10000; // bs.hp 以「万」存储
        const dmgPts = baseWan * teamFactor * 10000;
        const actualPts = Math.min(bossPts, dmgPts);
        const actualWan = round2(actualPts / 10000);
        bs.hp = round2(Math.max(0, (bossPts - actualPts) / 10000));
        bossDamage[boss.id] = round2(bossDamage[boss.id] + actualWan);
        state.stats.totalDamage = round2(state.stats.totalDamage + actualWan);
        lines.push('⚔️ 团队跑赢 ' + boss.name + '（团队 ' + signed(teamRet * 100) + '% vs 指数 ' + signed(idxRet * 100) + '%，超额 '
          + diffPP.toFixed(2) + 'pp），基准 ' + baseWan.toFixed(2) + ' 万 × 平均倍率 ' + teamFactor.toFixed(2)
          + ' → 造成 <b>' + actualWan.toFixed(2) + ' 万</b>血量伤害（' + Math.round(actualPts) + ' 点）！'
          + (phase.id !== 'normal' ? ' · ' + phase.name : ''));
        for (const it of factors) {
          const share = sumFactor > 0 ? actualWan * it.f / sumFactor : actualWan / n;
          it.row.vs[boss.id] = {
            diffPP: round2(diffPP), kind: 'hit', dmg: round2(share), hpLoss: 0,
            crit: it.crit, affinity: it.affinity, phase: phase.name
          };
        }
      } else if (diffPP < -0.001) {
        const deficit = -diffPP;
        // v2.2 基数：每名队员 |Δ| × 100 HP；旧承伤倍率（魔王反击系数/职业/姿态/阵型/科技/羁绊/天赋/机制）照常叠加
        const baseHp = deficit * (C.memberDamagePerPP || 100);
        let takenTotal = 0;
        for (const row of rows) {
          const m = fighters.find(x => x.id === row.memberId);
          const mb = memberBossMults(m, row, boss);
          const cls = mb.cls;
          let hpLoss = baseHp * (boss.atkCoef || 1) * (cls.takenMul || 1) * mb.mm.taken * phase.taken * mb.takenMulBoss;
          hpLoss = Math.max(1, Math.round(hpLoss));
          const cur = m.hp == null ? C.memberMaxHp : m.hp;
          const take = Math.min(cur, hpLoss);
          m.hp = Math.round(cur - take);
          row.hpLoss = (row.hpLoss || 0) + take;
          row.vs[boss.id] = { diffPP: round2(diffPP), kind: 'hurt', dmg: 0, hpLoss: take, phase: phase.name };
          state.stats.totalTaken = round2(state.stats.totalTaken + take);
          takenTotal += take;
        }
        bossTakenWan[boss.id] = round2(bossTakenWan[boss.id] + takenTotal);
        lines.push('🩸 ' + boss.name + '「' + boss.attackName + '」反击！团队 ' + signed(teamRet * 100) + '% 落后指数 '
          + signed(idxRet * 100) + '%（' + deficit.toFixed(2) + 'pp），基础每名队员 |Δ|×100=' + Math.round(baseHp)
          + ' HP，按各人职业/姿态/科技/机制倍率结算（共 -' + Math.round(takenTotal) + ' HP）。');
      } else {
        for (const row of rows) row.vs[boss.id] = { diffPP: round2(diffPP), kind: 'draw', dmg: 0, hpLoss: 0, phase: phase.name };
        lines.push('⚖️ 团队与 ' + boss.name + ' 打平（团队 ' + signed(teamRet * 100) + '% vs 指数 ' + signed(idxRet * 100) + '%），双方互相看了一眼K线。');
      }
    }

    // 牧师祷言单日上限 +0.0090（净值折算为 HP：×10000），计策回复另计
    teamHeal = Math.min(C.healCapPerDay, teamHeal);
    teamHeal += tactic ? tactic.heal : 0;
    if (teamHeal > 0) {
      const healHp = Math.round(teamHeal * 10000);
      if (healHp > 0) {
        for (const m of fighters) {
          if (m.status !== 'active') continue;
          const row = rows.find(r => r.memberId === m.id);
          const before = m.hp == null ? C.memberMaxHp : m.hp;
          const after = Math.min(C.memberMaxHp, before + healHp);
          m.hp = after;
          row.healReceived = after - before;
        }
        state.stats.totalHeal = round2((state.stats.totalHeal || 0) + healHp);
        lines.push('💚 牧师祷言/计策生效，出战队员各回复 HP +' + healHp + '。');
      }
    }

    // 更新净值、判定清盘/复活，并结算等级与组合统计
    for (const m of fighters) {
      const cls = classById(m.classId);
      const row = rows.find(r => r.memberId === m.id);
      refreshNav(state, m);
      const aliveBosses = (state.activeBosses || D.DEFAULT_BOSSES || ['sse', 'star'])
        .map(id => D.BOSSES.find(b => b.id === id)).filter(b => b && state.bosses[b.id] && state.bosses[b.id].hp > 0);
      const beatAll = aliveBosses.length > 0 && aliveBosses.every(b => row.vs[b.id].kind === 'hit');
      row.memberDmg = round2(Object.values(row.vs).reduce((s, r) => s + (r && r.dmg ? r.dmg : 0), 0));
      row.memberTaken = round2(Object.values(row.vs).reduce((s, r) => s + (r && r.hpLoss ? r.hpLoss : 0), 0));
      m.totalDmg = round2((m.totalDmg || 0) + row.memberDmg);
      m.totalTaken = round2((m.totalTaken || 0) + row.memberTaken);
      row.maxSingleHit = row.memberDmg; // 成就「一记重拳」：单日单人输出（万）
      m.daysFought = (m.daysFought || 0) + 1;
      m.bestDayRet = Math.max(m.bestDayRet || 0, row.investRet);
      if (beatAll) {
        m.wins = (m.wins || 0) + 1;
        m.streak = (m.streak || 0) + 1;
        m.bestStreak = Math.max(m.bestStreak || 0, m.streak);
        // B5 连胜里程碑：奖励天赋点（一次性、跨清盘/重置永久保留）
        const milestone = (D.STREAK_TALENT_MILESTONES || [3, 7, 14, 30])
          .find(k => m.streak === k && !(m.streakTalents || []).includes(k));
        if (milestone) {
          m.streakTalents = [...(m.streakTalents || []), milestone];
          row.talentPoints = (row.talentPoints || 0) + 1;
          lines.push('🔥 ' + m.name + ' 连胜 ' + milestone + ' 场！军功嘉奖 1 点天赋点（当前可用 ' + talentPointsOf(m) + ' 点）');
        }
      } else {
        m.streak = 0;
      }
      if (m.powerNav > (m.peakPower || 1)) m.peakPower = m.powerNav;
      const dd = m.peakPower > 0 ? Math.max(0, 1 - m.powerNav / m.peakPower) : 0;
      m.maxDrawdown = Math.max(m.maxDrawdown || 0, round4(dd));

      if (m.powerNav <= C.liquidationNav || (m.hp || 0) <= 0) {
        if (cls.reviveOnce && !m.reviveUsed) {
          m.reviveUsed = true;
          m.warLoss = round4(Math.max(0, m.accountNav - D.CONFIG.reviveNav));
          m.powerNav = round4(Math.max(0, m.accountNav - m.warLoss));
          m.hp = C.memberMaxHp;
          row.revived = true;
          row.afterPowerNav = m.powerNav;
          lines.push('✨ 圣光降临！' + m.name + ' 以 ' + navStr(m.powerNav) + ' 战斗力与满血原地复活！');
        } else {
          m.status = 'liquidated';
          m.active = false;
          m.hp = 0;
          m.liquidationCount++;
          row.liquidated = true;
          row.afterPowerNav = 0;
          lines.push('☠️ ' + m.name + (m.powerNav <= C.liquidationNav ? ' 组合净值跌破 ' + navStr(C.liquidationNav) : ' 血量归零') + '，心态崩盘清盘退场！');
        }
      } else {
        row.afterPowerNav = m.powerNav;
        // 娱乐向保底：每日出战即可获得 10 XP 养成金，剩余部分靠全胜/暴击额外奖励
        const anyCrit = Object.values(row.vs).some(v => v && v.crit);
        const xp = C.xpDailyBase + (beatAll ? 8 : 0) + (anyCrit ? 5 : 0);
        const ups = grantXp(m, xp);
        row.levelUp = ups;
        row.xpGained = xp;
        row.talentPoints = talentPointsOf(m);
        if (ups > 0) lines.push('🎖️ ' + m.name + ' 升至 Lv.' + m.level + '「' + titleOf(m).icon + ' ' + titleOf(m).name + '」，战斗系数提升'
          + (talentPointsOf(m) > 0 ? '，获得 ' + talentPointsOf(m) + ' 点天赋！' : '！'));
      }
      row.hpAfter = m.hp;
      m.prevAccountNav = m.accountNav;
      m.prevPowerNav = m.powerNav;
    }
    if (state.captainId && !activeMembers(state).some(m => m.id === state.captainId)) {
      const next = activeMembers(state)[0];
      state.captainId = next ? next.id : null;
    }

    // ===== B1 板块魔王战斗（独立于指数魔王，用板块指数涨跌幅作基准）=====
    let sectorRelicDropped = null;
    if (state.sectorBossOfWeek && state.sectorBosses[state.sectorBossOfWeek]) {
      const sb = D.SECTOR_BOSSES.find(x => x.id === state.sectorBossOfWeek);
      const bs = state.sectorBosses[state.sectorBossOfWeek];
      if (sb && bs && bs.hp > 0) {
        // 板块基准：用该板块基础池成分股平均涨跌（从 snapshot.stocks 聚合）
        const sectorCodes = D.STOCKS.filter(s => s.sector === sb.sectorKey).map(s => s.code);
        const sectorChgs = sectorCodes
          .map(c => state.snapshot.stocks[c])
          .filter(Boolean)
          .map(q => q.chgPct || 0);
        const sectorChg = sectorChgs.length ? sectorChgs.reduce((a, b) => a + b, 0) / sectorChgs.length : 0;
        const sectorDiffPP = (teamRet - sectorChg / 100) * 100;
        if (sectorDiffPP > 0.001) {
          // 旧版板块魔王输出公式（圣物/受击系数/人数系数）叠加在新基数（超额 pp × 10000 点）上
          const relicMul = 1 + (state.relics || []).length * 0.05;
          const dmgWan = sectorDiffPP * (sb.dmgCoef || 1) * relicMul * Math.max(1, rows.length) * 0.6;
          const bossPts = bs.hp * 10000;
          const actualPts = Math.min(bossPts, dmgWan * 10000);
          const actualWan = round2(actualPts / 10000);
          bs.hp = round2(Math.max(0, (bossPts - actualPts) / 10000));
          state.stats.totalDamage = round2(state.stats.totalDamage + actualWan);
          lines.push('🏰 板块魔王「' + sb.name + '」（' + sb.sector + ' 板块 ' + sectorChg.toFixed(2) + '%）受到全团攻击，'
            + '团队超额 ' + sectorDiffPP.toFixed(2) + 'pp，造成 <b>' + actualWan.toFixed(2) + ' 万</b>血量伤害（受击系数 ×' + (sb.dmgCoef || 1).toFixed(2) + ' · 圣物 ×' + relicMul.toFixed(2) + '）！');
          // 通关掉落圣物
          if (bs.hp <= 0) {
            if (!(state.relics || []).includes(sb.id)) {
              state.relics = [...(state.relics || []), sb.id];
              sectorRelicDropped = sb.id;
              lines.push('✨ 板块魔王倒下！掉落圣物【' + sb.title + '】——持有 ' + sb.sector + ' 板块股票时全团输出永久 +5%！');
            }
          }
        } else if (sectorDiffPP < -0.001) {
          const deficit = -sectorDiffPP;
          // 旧版板块反击公式（反击系数 ×0.5）叠加在新基数（|Δ| × 100 HP）上
          const baseHp = deficit * (C.memberDamagePerPP || 100);
          let takenTotal = 0;
          for (const row of rows) {
            const m = fighters.find(x => x.id === row.memberId);
            const hpLoss = Math.max(1, Math.round(baseHp * (sb.atkCoef || 1) * 0.5));
            const cur = m.hp == null ? C.memberMaxHp : m.hp;
            const take = Math.min(cur, hpLoss);
            m.hp = Math.round(cur - take);
            row.hpLoss = (row.hpLoss || 0) + take;
            row.hpAfter = m.hp;
            state.stats.totalTaken = round2(state.stats.totalTaken + take);
            takenTotal += take;
          }
          lines.push('🩸 板块魔王「' + sb.name + '」反击！团队跑输 ' + sb.sector + ' 板块 ' + deficit.toFixed(2) + 'pp，'
            + '每名队员 HP 按 |Δ|×100 × 反击系数 ' + (sb.atkCoef || 1).toFixed(2) + ' ×0.5 扣除（共 -' + Math.round(takenTotal) + ' HP）。');
        }
        // 板块魔王机制（仅保留战报提示）
        if (sb.mechanic === 'bounce') lines.push('🌀 【醉卧沙场】受击反弹眩晕：下回合全团输出 -50%（1回合）。');
      }
    }

    // 板块魔王反击可能把 HP 打到 0：补做清盘判定（圣光复活优先）
    for (const m of fighters) {
      if (m.status !== 'active') continue;
      if ((m.hp || 0) > 0) continue;
      const cls = classById(m.classId);
      const row = rows.find(r => r.memberId === m.id);
      if (cls.reviveOnce && !m.reviveUsed) {
        m.reviveUsed = true;
        m.hp = C.memberMaxHp;
        row.revived = true;
        lines.push('✨ 圣光降临！' + m.name + ' 满血原地复活！');
      } else {
        m.status = 'liquidated';
        m.active = false;
        m.hp = 0;
        m.liquidationCount++;
        row.liquidated = true;
        row.afterPowerNav = 0;
        lines.push('☠️ ' + m.name + ' 血量归零，心态崩盘清盘退场！');
      }
    }

    // 结算后推进记录
    state.settledDates.push(date);
    state.settledCount++;
    state.totalSettledDays = (state.totalSettledDays || 0) + 1;
    // v2.2：每 14 个交易日（跨周目累计）自动休整，全员 HP 回满（原有牧师/计策回血照常生效）
    if (state.totalSettledDays > 0 && state.totalSettledDays % 14 === 0) {
      for (const m of state.members || []) { if (m.status !== 'liquidated') m.hp = C.memberMaxHp; }
      for (const row of rows) {
        const m = fighters.find(x => x.id === row.memberId);
        if (m && m.status !== 'liquidated') row.hpAfter = m.hp;
      }
      lines.push('🌙 季度休整：累计已满 ' + state.totalSettledDays + ' 个交易日，全员 HP 自动回满 ' + C.memberMaxHp + '！');
    }
    state.renown += 2 + Math.floor(state.stats.totalDamage / 12) + (fullSquad ? 1 : 0);
    if (state.tacticSelected) state.tacticCharges = Math.max(0, state.tacticCharges - 1);

    const report = {
      date, chapter: state.chapter,
      source: state.snapshot.source,
      // A3：动态魔王涨跌幅（按 activeBosses）
      indexChg: Object.fromEntries((state.activeBosses || []).map(id => [id, benchmark[id] || 0])),
      // 兼容旧字段
      sse: benchmark.sse || 0, star: benchmark.star || 0,
      ssePrice: state.snapshot.indices.sse ? state.snapshot.indices.sse.price : 0,
      starPrice: state.snapshot.indices.star ? state.snapshot.indices.star.price : 0,
      activeBosses: [...(state.activeBosses || [])],
      sectorBoss: state.sectorBossOfWeek,
      sectorRelicDropped,
      formation: formation.id, synergies, hotSectors: [...hotSectors],
      rows, lines, bossDamage, bossTakenWan, teamHeal, crits: critsToday,
      bossHpAfter: Object.fromEntries((state.activeBosses || []).map(id => [id, state.bosses[id] ? state.bosses[id].hp : 0]))
    };
    state.history.push(report);

    const survivors = activeMembers(state);
    const activeIds = state.activeBosses || [];
    const allDead = activeIds.length > 0 && activeIds.every(id => state.bosses[id] && state.bosses[id].hp <= 0);
    if (allDead) {
      state.phase = 'victory';
      state.renown += 25;
    } else if (!survivors.length || state.settledCount >= C.maxDays) {
      state.phase = 'defeat';
    } else {
      state.phase = 'report';
    }

    if (state.phase === 'victory') lines.push('🏆 双魔王倒下！A股大魔王哀嚎：「下个交易日我还会回来的！」');
    else if (state.phase === 'defeat') lines.push(survivors.length ? '⏰ 交易周结束，魔王仍盘踞K线黑山。' : '☠️ 出战队员全部清盘，公会暂退。');

    evaluateAchievements(state, report);
    // 军师调仓事后表现打分：在命中 5/10/20 日窗口的结算日收盘固化分数。
    // 放在结算完成之后（净值已按当日收盘价更新），每个结算日恰好跑一次，
    // 保证 dN 严格等于「调仓后第 N 个结算日收盘」的组合收益。
    updateAutoPilotScores(state);
    return { ok: true, report };
  }

  function nextDay(state) {
    if (state.phase !== 'report') return { ok: false, msg: '请先完成结算。' };
    state.phase = 'trade';
    state.tacticSelected = null;
    return { ok: true };
  }

  function reviveMember(state, memberId) {
    const m = state.members.find(x => x.id === memberId);
    if (!m || m.status !== 'liquidated') return { ok: false, msg: '该队员未处于清盘状态。' };
    const cost = 20;
    if (state.renown < cost) return { ok: false, msg: '重新募资需要 ' + cost + ' 点声望。' };
    state.renown -= cost;
    m.cash = C.capitalPerMember;
    m.lots = [];
    m.accountNav = 1;
    m.prevAccountNav = 1;
    m.powerNav = 1;
    m.prevPowerNav = 1;
    m.warLoss = 0;
    m.hp = C.memberMaxHp;
    m.reviveUsed = false;
    m.status = 'active';
    m.active = false;
    return { ok: true, msg: m.name + ' 已重新募资 100 万，净值回归 1.0000、HP 回满 10000（需重新勾选出战）。' };
  }

  function autoBuild(state, memberId) {
    if (state.phase !== 'roster' && state.phase !== 'trade') return { ok: false, msg: '当前不能调仓。' };
    const m = state.members.find(x => x.id === memberId);
    if (!m || m.status !== 'active') return { ok: false, msg: '队员不可交易。' };
    const snap = state.snapshot;
    if (!snap) return { ok: false, msg: '尚未获取行情。' };
    // 只卖可卖部分
    for (const pos of positionsOf(m)) {
      const lots = Math.floor(sellableQty(state, m, pos.code) / C.lotSize);
      if (lots > 0) tradeSell(state, memberId, pos.code, lots);
    }
    const cls = classById(m.classId);
    const picks = [];
    const aff = D.STOCKS.find(s => s.sector === cls.affinitySector);
    const def = D.STOCKS.find(s => s.sector === '红利' && s.board === 'main');
    const growth = D.STOCKS.find(s => s.sector === '芯片' && s.board === 'star');
    const all = D.STOCKS.find(s => s.code === '600941');
    [aff, def, growth, all].forEach(s => { if (s && !picks.includes(s)) picks.push(s); });
    const budget = m.cash * 0.9;
    for (const s of picks) {
      const price = snap.stocks[s.code] && snap.stocks[s.code].price;
      if (!price) continue;
      const lotCost = price * C.lotSize * (1 + C.commissionRate);
      const n = Math.floor((budget / picks.length) / lotCost);
      if (n > 0) tradeBuy(state, memberId, s.code, n);
    }
    return { ok: true, msg: m.name + ' 已按「' + cls.affinityName + '」一键建仓。' };
  }

  function portfolioAnalytics(state) {
    const snap = state.snapshot;
    let totalValue = 0, totalCash = 0, totalPower = 0;
    const bySector = {};
    const holdingsMap = new Map();
    for (const m of state.members) {
      if (m.status !== 'active') continue;
      totalCash += m.cash;
      totalValue += accountValue(state, m);
      totalPower += m.powerNav * C.capitalPerMember;
      for (const p of positionsOf(m)) {
        const s = stockByCode(p.code);
        const price = snap && snap.stocks[p.code] ? snap.stocks[p.code].price : p.cost;
        const mv = p.qty * price;
        const sector = s ? s.sector : '其他';
        bySector[sector] = round2((bySector[sector] || 0) + mv);
        if (!holdingsMap.has(p.code)) {
          holdingsMap.set(p.code, { code: p.code, name: s ? s.name : p.code, sector, qty: 0, costValue: 0, marketValue: 0 });
        }
        const h = holdingsMap.get(p.code);
        h.qty += p.qty;
        h.costValue += p.cost * p.qty;
        h.marketValue = round2(h.marketValue + mv);
      }
    }
    const holdings = [...holdingsMap.values()].map(h => ({
      ...h,
      pnl: round2(h.marketValue - h.costValue),
      pnlPct: h.costValue ? round2((h.marketValue / h.costValue - 1) * 100) : 0,
      weight: totalValue ? round2(h.marketValue / totalValue * 100) : 0
    })).sort((a, b) => b.marketValue - a.marketValue);
    const sectors = Object.entries(bySector).map(([sector, value]) => ({
      sector, value, pct: totalValue ? round2(value / totalValue * 100) : 0
    })).sort((a, b) => b.value - a.value);
    const active = state.members.filter(m => m.status === 'active');
    const fought = active.reduce((s, m) => s + (m.daysFought || 0), 0);
    const wins = active.reduce((s, m) => s + (m.wins || 0), 0);
    const cumulative = { sse: 1, star: 1 };
    const curve = [{ date: '起点', power: 1, sse: 1, star: 1 }];
    for (const h of state.history) {
      cumulative.sse *= (1 + (h.sse || 0));
      cumulative.star *= (1 + (h.star || 0));
      const avgPower = h.rows.length
        ? h.rows.reduce((s, r) => s + (r.afterPowerNav || 0), 0) / h.rows.length : 1;
      curve.push({ date: h.date, power: round4(avgPower), sse: round4(cumulative.sse), star: round4(cumulative.star) });
    }
    return {
      totalValue: round2(totalValue), totalCash: round2(totalCash),
      invested: round2(totalValue - totalCash),
      cashRatio: totalValue ? round2(totalCash / totalValue * 100) : 100,
      totalPower: round2(totalPower),
      holdings, sectors,
      tradesCount: (state.trades || []).length,
      totalFees: round2(active.reduce((s, m) => s + (m.fees || 0), 0)),
      totalDamage: state.stats.totalDamage, totalTaken: state.stats.totalTaken,
      winRate: fought ? round2(wins / fought * 100) : 0,
      avgLevel: active.length ? round2(active.reduce((s, m) => s + (m.level || 1), 0) / active.length) : 0,
      maxDrawdown: round4(Math.max(0, ...active.map(m => m.maxDrawdown || 0))),
      curve
    };
  }

  // 按队员/板块归因超额收益：比较成员 accountNav 涨幅与对应指数涨幅
  function attributionAnalytics(state) {
    const rows = [];
    const snap = state.snapshot;
    if (!snap || !state.history.length) return rows;

    // 用最近一次结算日的指数涨幅作为基准
    const last = state.history[state.history.length - 1];
    const bench = { sse: last.sse || 0, star: last.star || 0 };

    for (const m of state.members) {
      if (m.status !== 'active' || !m.daysFought) continue;
      const accountRet = m.prevAccountNav > 0 ? (m.accountNav / m.prevAccountNav - 1) : 0;
      // 选取与该队员持仓相关性更高的指数作为基准
      const hasStar = m.lots.some(l => {
        const s = stockByCode(l.code);
        return s && s.board !== 'main';
      });
      const idxRet = hasStar ? bench.star : bench.sse;
      const excess = accountRet - idxRet;
      const sectors = [...new Set(m.lots.map(l => (stockByCode(l.code) || {}).sector).filter(Boolean))];
      rows.push({
        memberId: m.id, name: m.name, classId: m.classId,
        accountRet: round4(accountRet), indexRet: round4(idxRet),
        excess: round4(excess), benchmark: hasStar ? '科创50' : '上证指数',
        sectors, daysFought: m.daysFought, totalDmg: m.totalDmg || 0,
        totalTaken: m.totalTaken || 0, wins: m.wins || 0
      });
    }
    return rows.sort((a, b) => b.excess - a.excess);
  }

  // 快照导出：完整存档 JSON（含版本校验）
  function exportSnapshot(state) {
    const payload = {
      app: 'battlestock',
      version: state.version || 2,
      exportedAt: new Date().toISOString(),
      state
    };
    return JSON.stringify(payload, null, 2);
  }

  // 快照导入：解析并校验，返回 { ok, state?, msg }
  function importSnapshot(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      return { ok: false, msg: '文件不是有效的 JSON：' + e.message };
    }
    if (!data || typeof data !== 'object') return { ok: false, msg: '文件内容为空或格式错误。' };
    if (data.app !== 'battlestock') return { ok: false, msg: '这不是Astock-Homecoming的存档文件。' };
    const s = data.state;
    if (!s || !Array.isArray(s.members) || !s.bosses || !s.snapshot) {
      return { ok: false, msg: '存档数据不完整（缺少 members / bosses / snapshot）。' };
    }
    if (s.version !== 2) return { ok: false, msg: '存档版本不兼容（期望 v2，实际 v' + s.version + '）。' };
    try {
      return { ok: true, state: migrateState(s), msg: '存档导入成功！' };
    } catch (e) {
      return { ok: false, msg: '存档数据损坏：' + e.message };
    }
  }

  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function exportCSV(state, which) {
    const rows = [];
    if (which === 'trades') {
      rows[0] = ['交易日', '队员', '代码', '股票', '板块', '方向', '数量', '成交价', '费用'];
      for (const t of state.trades || []) {
        rows.push([t.date, t.memberName, t.code, t.stockName, t.sector,
          t.side === 'buy' ? '买入' : '卖出', t.qty, t.price, t.fee]);
      }
    } else {
      rows[0] = ['队员', '职业', '等级', '姿态', '总战斗力净值', '账户净值', '累计战损', '可用现金',
        '代码', '股票', '板块', '持仓股数', '成本价', '现价', '市值', '浮盈'];
      const snap = state.snapshot;
      for (const m of state.members) {
        const cls = classById(m.classId);
        const positions = positionsOf(m);
        if (!positions.length) {
          rows.push([m.name, cls.name, m.level || 1, stanceById(m.stance).name, m.powerNav, m.accountNav,
            m.warLoss, m.cash, '', '', '', '', '', '', '', '']);
        }
        for (const p of positions) {
          const s = stockByCode(p.code);
          const price = snap && snap.stocks[p.code] ? snap.stocks[p.code].price : p.cost;
          rows.push([m.name, cls.name, m.level || 1, stanceById(m.stance).name, m.powerNav, m.accountNav,
            m.warLoss, m.cash, p.code, s ? s.name : p.code, s ? s.sector : '', p.qty,
            round2(p.cost), price, round2(p.qty * price), round2(p.qty * (price - p.cost))]);
        }
      }
    }
    return '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
  }

  // ===== 持久化：服务端 data/save.json 为权威副本，本地内存为运行时缓存 =====
  // localStorage 仅作启动缓存/旧档迁移源，不再是唯一存档。
  const SAVE_ENDPOINT = '/api/save';
  const defaultMeta = () => ({ wins: 0, runs: 0, bestChapter: 0, achievements: [], totalDamage: 0 });
  let memRun = null;
  let memMeta = defaultMeta();
  let persistTimer = null;
  let hydrated = false;

  function legacyLoad(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function legacySave(key, val) {
    try { localStorage.setItem(key, val); } catch (e) { /* ignore */ }
  }
  function legacyRemove(key) {
    try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  // 启动时调用一次：优先服务端存档；服务端为空则迁移旧 localStorage 档并回写
  async function hydrate() {
    if (hydrated) return;
    hydrated = true;
    try {
      if (typeof fetch === 'function') {
        const resp = await fetch(SAVE_ENDPOINT, { cache: 'no-store' });
        if (resp.ok) {
          const data = await resp.json();
          const hasServer = !!(data && (data.run || data.meta));
          if (hasServer) {
            if (data.run) memRun = data.run;
            if (data.meta) memMeta = Object.assign(defaultMeta(), data.meta);
            legacySave(RUN_KEY, JSON.stringify(persistableRun(memRun)));
            legacySave(META_KEY, JSON.stringify(memMeta));
            return;
          }
        }
      }
    } catch (e) { /* 服务端不可用时退回旧 localStorage 缓存 */ }
    const lr = legacyLoad(RUN_KEY);
    if (lr) memRun = lr;
    const lm = legacyLoad(META_KEY);
    if (lm) memMeta = Object.assign(defaultMeta(), lm);
    if (memRun || lm) persistNow(); // 旧档迁移到服务端
  }

  function persistNow() {
    if (typeof fetch !== 'function') return;
    try {
      fetch(SAVE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ run: persistableRun(memRun), meta: memMeta })
      }).catch(() => {});
    } catch (e) { /* ignore */ }
  }
  function schedulePersist() {
    if (persistTimer) return;
    persistTimer = setTimeout(() => { persistTimer = null; persistNow(); }, 400);
  }

  function loadMeta() { return memMeta; }
  function saveMeta(meta) {
    memMeta = meta;
    legacySave(META_KEY, JSON.stringify(meta));
    schedulePersist();
  }
  function commitRun(state) {
    const meta = loadMeta();
    meta.runs++;
    meta.totalDamage = round2(meta.totalDamage + state.stats.totalDamage);
    if (state.phase === 'victory') { meta.wins++; meta.bestChapter = Math.max(meta.bestChapter, state.chapter); }
    state.runAchievements.forEach(id => { if (!meta.achievements.includes(id)) meta.achievements.push(id); });
    saveMeta(meta);
    return meta;
  }
  // v3.0.2 存档瘦身：snapshot（~340 只实时快照）与 universe（~300 股名单）均为
  // 运行时可重建数据（启动拉 /api/market 与 /api/universe 即恢复），不写入存档。
  // 每 20s 行情轮询都 saveRun 一次——不剔除的话序列化体积数百 KB × localStorage +
  // POST 双通道写盘。浅拷贝剔除，不动内存中的 state。
  const NON_PERSIST_KEYS = { snapshot: true, universe: true };
  function persistableRun(state) {
    if (!state || typeof state !== 'object') return state;
    const out = {};
    for (const k of Object.keys(state)) {
      if (!NON_PERSIST_KEYS[k]) out[k] = state[k];
    }
    return out;
  }
  function saveRun(state) {
    memRun = state;
    legacySave(RUN_KEY, JSON.stringify(persistableRun(state)));
    schedulePersist();
  }
  function loadRun() {
    let s = memRun;
    if (!s) s = legacyLoad(RUN_KEY); // hydrate 前的兜底（如单元测试）
    if (!s || s.version !== 2 || !Array.isArray(s.members) || !s.bosses) return null;
    const st = migrateState(s);
    syncCustomStocks(st);
    return st;
  }
  function clearRun() {
    memRun = null;
    legacyRemove(RUN_KEY);
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    persistNow();
  }

  // ===== v2.2 每日登录赠送声望（可累计，漏登按天补发，最多累计 dailyLoginMaxDays 天）=====
  function localDateKey(d) {
    const dt = d instanceof Date ? d : new Date(d);
    const y = dt.getFullYear();
    const mo = String(dt.getMonth() + 1).padStart(2, '0');
    const da = String(dt.getDate()).padStart(2, '0');
    return y + '-' + mo + '-' + da;
  }
  function claimDailyLogin(state, now) {
    if (!state) return { ok: false, days: 0, amount: 0, streak: 0, msg: '无存档' };
    const today = localDateKey(now || new Date());
    if (state.lastLoginDate === today) return { ok: false, days: 0, amount: 0, streak: state.loginStreak || 0, msg: '今日登录声望已领取' };
    let days = 1;
    let streak = 1;                 // 连续登录天数：断签重置为 1（与补发天数区分开）
    if (state.lastLoginDate) {
      const last = new Date(state.lastLoginDate + 'T00:00:00');
      if (!isNaN(last.getTime())) {
        const diff = Math.round((new Date(today + 'T00:00:00').getTime() - last.getTime()) / 86400000);
        days = diff > 0 ? diff : 1;
        streak = diff === 1 ? (state.loginStreak || 0) + 1 : 1;
      }
    }
    days = Math.max(1, Math.min(days, C.dailyLoginMaxDays || 30));
    const amount = days * (C.dailyLoginRenown || 30);
    state.renown = (state.renown || 0) + amount;
    state.lastLoginDate = today;
    state.loginStreak = streak;
    return {
      ok: true, days, amount, streak,
      msg: '🎁 每日登录赠送声望 +' + amount + '（累计 ' + days + ' 天 · 连续 ' + streak + ' 天）'
    };
  }

  // ===== 军师自动驾驶（自动选股买卖）=====
  // 设计：引擎只负责「状态 + 落盘」，选股与调仓规划在 js/autoPilot.js（纯函数、可单测）。
  // 行情面板由调用方（ui/main）预先拉取后传入，引擎保持同步、无网络依赖。

  function ensureAutoPilot(m) {
    if (!AP) return { enabled: false, status: 'idle', lastRebalanceDay: -1 };
    if (!m.autoPilot || typeof m.autoPilot !== 'object') m.autoPilot = AP.emptyAutoPilot();
    const ap = m.autoPilot;
    const blank = AP.emptyAutoPilot();
    for (const k of Object.keys(blank)) {
      if (ap[k] === undefined) ap[k] = blank[k];
    }
    if (!Array.isArray(ap.myTemplates)) ap.myTemplates = [];
    if (!ap.customParams || typeof ap.customParams !== 'object') ap.customParams = {};
    return ap;
  }

  // 军师可选股票池：真实可得行情的标的（含沪深300 / 自选 / 基础池），剔除 ST 与无行情
  function autoPilotUniverse(state, limit) {
    const snap = state.snapshot;
    if (!snap) return [];
    const seen = new Set();
    const out = [];
    const add = code => {
      if (!code || seen.has(code)) return;
      seen.add(code);
      const q = snap.stocks[code];
      if (!q || !q.price || !(q.price > 0)) return;
      const name = String(q.name || (stockByCode(code) || {}).name || '');
      if (/ST|退/i.test(name)) return;         // 剔除风险警示与退市整理
      out.push(code);
    };
    for (const k of Object.keys(state.universe || {})) add(k);
    for (const k of Object.keys(state.extraStocks || {})) add(k);
    for (const s of D.STOCKS) add(s.code);
    const cap = Math.max(1, Math.round(Number(limit) || 60));
    return out.slice(0, cap);
  }

  // 开关 / 换军师 / 微调参数（军师免费，无声望消耗）
  function setAutoPilot(state, memberId, patch) {
    const m = state.members.find(x => x.id === memberId);
    if (!m) return { ok: false, msg: '找不到该队员。' };
    const ap = ensureAutoPilot(m);
    const p = patch || {};
    let msg = '';

    if (p.templateId) {
      if (!AP || !AP.TEMPLATE_BY_ID[p.templateId]) return { ok: false, msg: '未知军师模板。' };
      if (ap.templateId !== p.templateId) {
        ap.templateId = p.templateId;
        ap.lastRebalanceDay = -1;       // 换军师 → 下次可直接调仓
        ap.customParams = {};          // 换军师 → 微调参数回到默认
        msg = '已改派「' + AP.TEMPLATE_BY_ID[p.templateId].name + '」，下次结算前按新策略调仓。';
      }
    }

    if (p.customParams !== undefined) {
      const tplId = ap.templateId || 'momentum';
      const r = AP.normalizeTemplate(tplId, p.customParams);
      ap.customParams = p.customParams || {};
      if (r.rejected.length) {
        return { ok: true, msg: msg || '参数微调已受理，部分取值超出范围。', rejected: r.rejected,
                 effective: r.applied };
      }
      msg = msg || '参数微调已生效（核心逻辑锁定，仅允许默认值 ±20% 内调整）。';
    }

    if (p.risk !== undefined) {
      const before = AP.normalizeRisk(ap.risk);
      const after = AP.normalizeRisk(Object.assign({}, before, p.risk || {}));
      ap.risk = after;
      const changed = before.maxSectorWeight !== after.maxSectorWeight
        || before.minAvgAmount !== after.minAvgAmount;
      if (changed) {
        msg = msg || ('风控已更新：板块上限 ' + Math.round(after.maxSectorWeight * 100)
          + '%，流动性门槛 ' + (after.minAvgAmount > 0 ? after.minAvgAmount.toFixed(0) + ' 元' : '不启用') + '。');
      }
    }

    if (p.enabled !== undefined) {
      if (p.enabled) {
        if (!ap.templateId) ap.templateId = 'momentum';
        if (!AP || !AP.TEMPLATE_BY_ID[ap.templateId]) ap.templateId = 'momentum';
        ap.enabled = true;
        ap.status = 'armed';
        ap.lastRebalanceDay = -1;       // 开启后首次结算就调仓
        msg = m.name + ' 已启用智能托管（' + AP.TEMPLATE_BY_ID[ap.templateId].name + '）。';
      } else {
        ap.enabled = false;
        ap.status = 'idle';
        msg = m.name + ' 已关闭智能托管，持仓保留、不再自动调仓。';
      }
    }

    return { ok: true, msg: msg || '设置已更新。', autoPilot: ap };
  }

  // 供 UI 展示的自动驾驶状态摘要
  function autoPilotStatus(state, memberId) {
    const m = state.members.find(x => x.id === memberId);
    if (!m) return { ok: false, msg: '找不到该队员。' };
    const ap = ensureAutoPilot(m);
    const tpl = ap.templateId && AP ? AP.TEMPLATE_BY_ID[ap.templateId] : null;
    const nav = accountValue(state, m);
    const paused = ap.enabled && nav <= C.liquidationNav * C.capitalPerMember;
    return {
      ok: true,
      enabled: !!ap.enabled,
      templateId: ap.templateId || '',
      templateName: tpl ? tpl.name : '',
      templateDesc: tpl ? tpl.desc : '',
      style: tpl ? tpl.style : '',
      freqLabel: tpl && AP ? (AP.REBALANCE_LABEL[tpl.rebalanceFreq] || tpl.rebalanceFreq) : '',
      topN: tpl ? tpl.topN : 0,
      weightMode: tpl ? tpl.weightMode : '',
      status: paused ? 'paused' : ap.status,
      paused,
      lastRebalanceDate: ap.lastRebalanceDate || '',
      rebalanceCount: ap.rebalanceCount || 0,
      totalTrades: ap.totalTrades || 0,
      totalTurnover: ap.totalTurnover || 0,
      lastReport: ap.lastReport || null,
      customParams: ap.customParams || {}
    };
  }

  /**
   * 生成一次调仓计划（不落盘、不交易）。UI 的「预览」与 executeAutoPilot 共用。
   * @param {Object} panelByCode { code: klines[] }
   * @returns {{ ok, msg, plan, sel, template, report }}
   */
  function buildAutoPilotPlan(state, memberId, panelByCode, opts) {
    const o = opts || {};
    if (!AP) return { ok: false, msg: '军师模块未加载。' };
    const m = state.members.find(x => x.id === memberId);
    if (!m) return { ok: false, msg: '找不到该队员。' };
    if (m.status !== 'active') return { ok: false, msg: '该队员不在队中。' };
    const ap = ensureAutoPilot(m);
    if (!ap.enabled) return { ok: false, msg: '该队员尚未启用智能托管。' };
    if (!ap.templateId) return { ok: false, msg: '请先选择一位军师。' };
    if (ap.status === 'stopped') return { ok: false, msg: '智能托管已停止。' };
    if (!state.snapshot) return { ok: false, msg: '尚未获取行情，请先刷新行情。' };
    if (state.settledDates.includes(state.snapshot.tradeDate)) {
      return { ok: false, msg: '本交易日已结算，请等待下一交易日行情。' };
    }

    const nav = accountValue(state, m);
    if (nav <= C.liquidationNav * C.capitalPerMember) {
      ap.status = 'paused';
      return { ok: false, msg: '组合净值已跌破清盘线 ' + C.liquidationNav.toFixed(2) + '，智能托管已暂停。' };
    }

    const tplRes = AP.normalizeTemplate(ap.templateId, ap.customParams);
    if (!tplRes.template) return { ok: false, msg: '未知军师模板。' };
    const tpl = tplRes.template;
    const risk = AP.normalizeRisk(ap.risk);

    // 强制离场预判：每个结算日都检查，与调仓周期解耦。
    // 触发止损/止盈的队员即使未到调仓日，也照常生成说明书（只含离场单）。
    let protectiveHits = [];
    if (risk.stopLoss < 0 || risk.takeProfit > 0) {
      for (const p of positionsOf(m)) {
        if (!(p.cost > 0) || !(p.qty > 0)) continue;
        const q = state.snapshot.stocks[p.code];
        if (!(q && q.price > 0)) continue;
        const hit = AP.protectiveExitCheck(p.cost, q.price, risk.stopLoss, risk.takeProfit);
        if (hit.hit) protectiveHits.push(Object.assign({ code: p.code }, hit));
      }
    }

    if (!o.force && !protectiveHits.length && !AP.shouldRebalance({
      rebalanceFreq: tpl.rebalanceFreq,
      lastRebalanceDay: ap.lastRebalanceDay,
      settledCount: state.settledCount
    })) {
      return { ok: false, skipped: true, msg: '未到调仓日（' + (AP.REBALANCE_LABEL[tpl.rebalanceFreq] || '') + '调仓）。' };
    }

    const panel = panelByCode || {};
    // 风控：板块集中度上限 + 流动性门槛（默认值来自 AP.emptyAutoPilot().risk）
    const sectors = {};
    const amounts = {};
    // 基本面因子：PE/PB 就在行情快照里（腾讯 p[39]/p[46]、东财 f9/f23），零额外请求。
    // 之前误判为「拿不到」，导致质量/价值模板只能降级到技术因子——这里补上。
    const fundamented = {};
    let fundCount = 0;
    for (const code of Object.keys(panel)) {
      const entry = panel[code];
      const q = state.snapshot.stocks[code];
      const f = {};
      if (q) {
        const pe = Number(q.pe), pb = Number(q.pb);
        if (isFinite(pe) && pe > 0) f.pe_ttm = pe;
        if (isFinite(pb) && pb > 0) f.pb = pb;
      }
      if (Object.keys(f).length) fundCount++;
      const fund = Object.keys(f).length ? f : null;
      fundamented[code] = Array.isArray(entry)
        ? { klines: entry, fundamentals: fund }
        : Object.assign({}, entry, { fundamentals: fund });
      const meta = stockByCode(code);
      // 板块分组优先用「真实行业」（更细、更贴近相关性），退回游戏板块。
      // 但「其他/综合/次新股」这类垃圾桶不能当作同一板块去封顶——
      // 那会把一堆互不相关的股票当成一个板块限额，属于误伤。
      const bucket = meta && (meta.industry || meta.sector);
      if (bucket && !/^(其他|其它|综合|综合行业|其它行业|次新股|未知)$/.test(String(bucket))) {
        sectors[code] = bucket;
      }
      const qq = state.snapshot.stocks[code];
      if (qq && qq.amount > 0) amounts[code] = qq.amount;
    }
    const riskOpts = {
      sectors,
      maxSectorWeight: risk.maxSectorWeight,
      minAvgAmount: risk.minAvgAmount,
      amounts,
      maxNames: C.maxPositions   // 选股阶段就遵守持仓只数上限，避免选得多却买不全
    };
    // 板块覆盖率：数据缺失时板块上限会自动失效，必须在说明书里说清楚，
    // 否则用户会以为风控生效了其实没有。
    const sectorKnown = Object.keys(sectors).length;
    const panelCodes = Object.keys(panel).length;
    const sectorCoverage = panelCodes ? round4(sectorKnown / panelCodes) : 0;
    const fundamentalCoverage = panelCodes ? round4(fundCount / panelCodes) : 0;

    const sellSel = AP.selectCandidates(fundamented, tpl, riskOpts);
    if (!sellSel.ok) return { ok: false, msg: '选股失败：' + (sellSel.reason || '因子数据不足') };

    const prices = {};
    for (const code of Object.keys(panel)) {
      const q = state.snapshot.stocks[code];
      if (q && q.price > 0) prices[code] = q.price;
    }
    const costs = {};
    const holdings = positionsOf(m).map(p => {
      if (p.cost > 0) costs[p.code] = p.cost;
      return { code: p.code, qty: p.qty, sellableQty: sellableQty(state, m, p.code) };
    });

    const plan = AP.planRebalance({
      holdings, prices,
      targetWeights: sellSel.weights,
      cash: m.cash,
      nav,
      lotSize: C.lotSize,
      maxPosition: tpl.maxPosition,
      maxTurnover: tpl.maxTurnover,
      maxPositions: C.maxPositions,
      minLotValue: nav * 0.01,
      feeReserve: 0.02,
      sectors,
      amounts,
      minAvgAmount: risk.minAvgAmount,
      costs,
      stopLoss: risk.stopLoss,
      takeProfit: risk.takeProfit
    });

    const cost = AP.estimateCost(plan.orders, {
      commissionRate: C.commissionRate, stampTaxRate: C.stampTaxRate
    });

    // 说明书里的因子快照：取前 20 名的原始值与截面 Z 分数
    const factorSnapshot = {};
    for (const row of sellSel.ranked.slice(0, 20)) {
      const rawRow = {};
      const zRow = {};
      for (const name of sellSel.resolved.factorUsed) {
        if (sellSel.panelResult.raw[name]) rawRow[name] = sellSel.panelResult.raw[name][row.symbol];
        if (sellSel.panelResult.z[name]) zRow[name] = sellSel.panelResult.z[name][row.symbol];
      }
      factorSnapshot[row.symbol] = {
        rank: row.rank, score: row.score, raw: rawRow, z: zRow,
        name: (stockByCode(row.symbol) || {}).name || row.symbol
      };
    }

    const report = {
      date: state.snapshot.tradeDate,
      dayIndex: state.settledCount,
      memberId, memberName: m.name,
      templateId: tpl.id, templateName: tpl.name, templateStyle: tpl.style,
      rebalanceFreq: tpl.rebalanceFreq,
      weightMode: sellSel.weightMode,
      weightNote: sellSel.weightNote,
      universeSize: sellSel.universeSize,
      factorUsed: sellSel.resolved.factorUsed,
      degraded: !!sellSel.degraded,
      degradeReason: sellSel.degradeReason || '',
      risk: {
        maxSectorWeight: risk.maxSectorWeight, minAvgAmount: risk.minAvgAmount,
        stopLoss: risk.stopLoss, takeProfit: risk.takeProfit
      },
      protective: protectiveHits,
      sectorCoverage,
      fundamentalCoverage,
      factorSnapshot,
      selected: sellSel.selected.map(x => x.symbol),
      targetWeights: sellSel.weights,
      turnover: plan.turnover,
      cashBefore: plan.cashBefore,
      cashAfter: plan.cashAfter,
      nav: plan.nav,
      expectedCost: cost.total,
      fees: cost,
      diagnostics: plan.diagnostics,
      orders: plan.orders.map(x => Object.assign({}, x, { ok: null, msg: '' }))
    };

    return { ok: true, plan, sel: sellSel, template: tpl, report, nav, prices };
  }

  /**
   * v2.9 魔王阶段日程（B6）：按近 5 个结算日的平均每日输出，推演未来 N 个结算日
   * 各值守魔王的血量路径与阶段切换点（狂暴/终局），并按阶段倍率预告承伤趋势。
   * 全部为估算值（近期均值线性外推，实际取决于真实行情），UI 必须如实标注「估算」。
   * @returns {{ days, basedOnDays, bosses: [{bid,name,mechanicDesc,hpNow,maxHp,avgDmg,phaseNow,path}] }}
   */
  function bossSkillCalendar(state, days) {
    days = Math.max(1, Math.min(10, Math.round(Number(days) || 5)));
    const hist = (state.history || []).slice(-5);
    // 与 settleDay.bossPhase 同一套阈值与倍率（earlyRage 魔王狂暴更早：60%/30%）
    const phaseOf = (hp, maxHp, mechanic) => {
      const r = maxHp > 0 ? hp / maxHp : 0;
      const enrageAt = mechanic === 'earlyRage' ? 0.60 : 0.50;
      const finalAt = mechanic === 'earlyRage' ? 0.30 : 0.25;
      if (r <= finalAt) return { id: 'final', name: '终局形态', dmg: 1.15, taken: 1.35 };
      if (r <= enrageAt) return { id: 'enraged', name: '狂暴阶段', dmg: 1.08, taken: 1.20 };
      return { id: 'normal', name: '常规阶段', dmg: 1, taken: 1 };
    };
    const out = [];
    for (const bid of (state.activeBosses || [])) {
      const b = D.BOSSES.find(x => x.id === bid);
      const boss = state.bosses[bid];
      if (!b || !boss || !boss.maxHp) continue;
      const mech = b.mechanic || '';
      // 近 5 日平均每日对该魔王的输出（万）
      let dmgSum = 0, dmgDays = 0;
      for (const h of hist) {
        const d = h.bossDamage && h.bossDamage[bid];
        if (typeof d === 'number' && d > 0) { dmgSum += d; dmgDays++; }
      }
      const avgDmg = dmgDays ? dmgSum / dmgDays : 0;
      // 近 5 日平均每日全员对该魔王的承伤（HP 点）
      let hurtSum = 0, hurtDays = 0;
      for (const h of hist) {
        let dayHurt = 0;
        for (const r of (h.rows || [])) {
          const rec = r.vs && r.vs[bid];
          if (rec && typeof rec.hpLoss === 'number') dayHurt += rec.hpLoss;
        }
        if (dayHurt > 0) { hurtSum += dayHurt; hurtDays++; }
      }
      const avgHurt = hurtDays ? hurtSum / hurtDays : 0;
      const now = phaseOf(boss.hp, boss.maxHp, mech);
      const path = [];
      let hp = boss.hp;
      let prevPhase = now.id;
      for (let d = 1; d <= days; d++) {
        hp = Math.max(0, hp - avgDmg);
        const ph = phaseOf(hp, boss.maxHp, mech);
        path.push({
          day: d,
          estHp: Math.round(hp * 10) / 10,
          phase: ph.name,
          phaseId: ph.id,
          note: ph.id !== prevPhase
            ? '⚠️ 预计 D+' + d + ' 进入' + ph.name + '（BOSS 输出 ×' + ph.dmg + ' · 队员承伤 ×' + ph.taken + '）'
            : '',
          estHurt: avgHurt ? Math.round(avgHurt * ph.taken * 10) / 10 : 0
        });
        prevPhase = ph.id;
      }
      out.push({
        bid, name: b.name, mechanicDesc: b.mechanicDesc || '',
        hpNow: Math.round(boss.hp * 10) / 10,
        maxHp: boss.maxHp,
        avgDmg: Math.round(avgDmg * 10) / 10,
        avgHurt: Math.round(avgHurt * 10) / 10,
        phaseNow: now.name,
        path
      });
    }
    return { days, basedOnDays: hist.length, bosses: out };
  }

  /**
   * 执行一次自动驾驶调仓：选股 → 规划 → 走真实 tradeBuy/tradeSell 落盘 → 存说明书。
   * 成交规则与手动交易完全一致（T+1、涨跌停、佣金、持仓只数上限）。
   */
  function executeAutoPilot(state, memberId, panelByCode, opts) {
    const built = buildAutoPilotPlan(state, memberId, panelByCode, opts);
    if (!built.ok) return built;

    const m = state.members.find(x => x.id === memberId);
    const ap = ensureAutoPilot(m);
    const tplId = built.template.id;
    const report = built.report;
    let okCount = 0;

    for (const order of report.orders) {
      // 卖出前先记下加权成本，成交后才能算已实现盈亏
      let avgCost = null;
      if (order.side === 'sell') {
        const pos = positionsOf(m).find(p => p.code === order.code);
        avgCost = pos ? pos.cost : null;
      }
      const r = order.side === 'sell'
        ? tradeSell(state, memberId, order.code, order.lots)
        : tradeBuy(state, memberId, order.code, order.lots);
      order.ok = !!r.ok;
      order.msg = r.msg || '';
      if (!r.ok) {
        report.diagnostics.push({ code: order.code, type: 'warn', reason: '执行失败：' + (r.msg || '') });
        continue;
      }
      okCount++;
      // 把流水标记为自动驾驶，供归因与成就统计区分手动/自动
      const trade = state.trades[state.trades.length - 1];
      if (trade) {
        trade.auto = true;
        trade.autoTemplate = tplId;
        trade.autoDate = state.snapshot.tradeDate;
        const fee = Number(trade.fee) || 0;
        ap.stats.tradedValue = round2((ap.stats.tradedValue || 0) + Math.abs(order.value));
        ap.stats.fees = round2((ap.stats.fees || 0) + fee);
        if (order.side === 'sell' && avgCost != null) {
          const gain = round2((Number(order.price) - avgCost) * order.qty - fee);
          ap.stats.realized = round2((ap.stats.realized || 0) + gain);
          if (gain > 0) ap.stats.wins = (ap.stats.wins || 0) + 1;
          else ap.stats.losses = (ap.stats.losses || 0) + 1;
          order.realized = gain;
        }
      }
    }

    ap.lastRebalanceDay = state.settledCount;
    ap.lastRebalanceDate = state.snapshot.tradeDate;
    ap.rebalanceCount = (ap.rebalanceCount || 0) + 1;
    ap.totalTrades = (ap.totalTrades || 0) + okCount;
    ap.totalTurnover = round4((ap.totalTurnover || 0) + report.turnover);
    ap.status = 'armed';
    report.executed = okCount;
    report.planned = report.orders.length;
    ap.lastReport = report;

    // 调仓日志时间线（新的在前，最多 HISTORY_LIMIT 条）
    // 注意：只存轻量字段。factorSnapshot 已经在 lastReport 里有一份，
    // 历史里再存 30 份会让存档膨胀几百 KB，而日志 UI 也用不到它。
    if (AP && AP.HISTORY_LIMIT) {
      ap.history = Array.isArray(ap.history) ? ap.history : [];
      avpHistoryUnshift(ap, {
        date: report.date, dayIndex: report.dayIndex,
        templateId: report.templateId, templateName: report.templateName,
        selected: report.selected, targetWeights: report.targetWeights,
        orders: report.orders.map(o => ({
          code: o.code, side: o.side, qty: o.qty, lots: o.lots,
          price: o.price, value: o.value, reason: o.reason,
          ok: o.ok, msg: o.msg, realized: o.realized == null ? null : o.realized
        })),
        turnover: report.turnover, expectedCost: report.expectedCost,
        nav: report.nav, cashBefore: report.cashBefore, cashAfter: report.cashAfter,
        degraded: report.degraded,
        factorUsed: report.factorUsed,
        executed: okCount, planned: report.orders.length,
        diagnostics: (report.diagnostics || []).slice(0, 12)
      }, AP.HISTORY_LIMIT);
    }

    const cashNow = round2(m.cash);
    report.cashAfter = cashNow;

    return {
      ok: true, report,
      msg: m.name + ' 军师调仓完成：计划 ' + report.orders.length + ' 笔，成交 ' + okCount
        + ' 笔，换手 ' + (report.turnover * 100).toFixed(1) + '%。'
    };
  }

  // 历史入栈（新的在前，超限截断）
  function avpHistoryUnshift(ap, item, limit) {
    const arr = Array.isArray(ap.history) ? ap.history : [];
    arr.unshift(item);
    if (arr.length > limit) arr.length = limit;
    ap.history = arr;
  }

  /**
   * 军师调仓事后表现打分：结算日收盘调用（settleDay 末尾）。
   * 对每名队员的调仓日志逐条检查 5/10/20 日窗口，到期的固化分数。
   * 口径：调仓后第 N 个结算日收盘净值 / 调仓时净值 - 1（百分比）。
   */
  function updateAutoPilotScores(state) {
    if (!AP || !AP.scoreRebalanceEntry) return;
    for (const m of state.members || []) {
      const ap = m && m.autoPilot;
      if (!ap || !Array.isArray(ap.history) || !ap.history.length) continue;
      const curNav = accountValue(state, m);
      for (const h of ap.history) {
        h.scores = AP.scoreRebalanceEntry(h, curNav, state.settledCount);
      }
    }
  }

  /**
   * 自动驾驶贡献归因：把「自动调仓创造了多少」从总净值变化里拆出来。
   * 说明：realized 为自动卖出的已实现盈亏（已扣卖出费用）；
   *       unrealized 为当前仍持有的自动建仓标的的浮动盈亏（按快照价估算）。
   */
  function autoPilotAttribution(state, memberId) {
    const m = state.members.find(x => x.id === memberId);
    if (!m) return null;
    const ap = ensureAutoPilot(m);
    const st = ap.stats || {};
    const snap = state.snapshot;

    // 当前持仓中，由自动调仓买入的部分（按 lot 上的标记无法区分，改为按标的是否在最近说明书里统计）
    let unrealized = 0;
    let autoHeld = 0;
    const lastSel = (ap.lastReport && ap.lastReport.selected) || [];
    for (const pos of positionsOf(m)) {
      if (lastSel.indexOf(pos.code) < 0) continue;
      const q = snap && snap.stocks[pos.code] ? snap.stocks[pos.code].price : pos.cost;
      unrealized += (q - pos.cost) * pos.qty;
      autoHeld += pos.qty * q;
    }

    const trades = (state.trades || []).filter(t => t.memberId === m.id && t.auto);
    const autoTurnover = trades.reduce((s, t) => s + Math.abs(t.qty * t.price), 0);
    const totalTrades = (state.trades || []).filter(t => t.memberId === m.id).length;

    return {
      memberId, memberName: m.name,
      enabled: !!ap.enabled,
      templateName: (ap.lastReport && ap.lastReport.templateName) || '',
      realized: round2(st.realized || 0),
      unrealized: round2(unrealized),
      total: round2((st.realized || 0) + unrealized),
      fees: round2(st.fees || 0),
      wins: st.wins || 0,
      losses: st.losses || 0,
      winRate: (st.wins || 0) + (st.losses || 0) > 0
        ? round2((st.wins || 0) / ((st.wins || 0) + (st.losses || 0)) * 100) : null,
      autoTradeCount: trades.length,
      totalTradeCount: totalTrades,
      autoShare: totalTrades ? round2(trades.length / totalTrades * 100) : 0,
      autoTurnover: round2(autoTurnover),
      autoHeldValue: round2(autoHeld),
      rebalanceCount: ap.rebalanceCount || 0
    };
  }

  // 全队自动驾驶贡献汇总（供战报/复盘使用）
  function autoPilotAttributionAll(state) {
    const rows = [];
    for (const m of state.members) {
      if (m.status !== 'active') continue;
      const a = autoPilotAttribution(state, m.id);
      if (a) rows.push(a);
    }
    const total = rows.reduce((s, r) => s + r.total, 0);
    const enabledCount = rows.filter(r => r.enabled).length;
    return {
      rows,
      total: round2(total),
      enabledCount,
      activeCount: rows.length,
      realized: round2(rows.reduce((s, r) => s + r.realized, 0)),
      unrealized: round2(rows.reduce((s, r) => s + r.unrealized, 0)),
      fees: round2(rows.reduce((s, r) => s + r.fees, 0))
    };
  }

  // 调仓日志时间线
  function autoPilotHistory(state, memberId, limit) {
    const m = state.members.find(x => x.id === memberId);
    if (!m) return [];
    const ap = ensureAutoPilot(m);
    const arr = Array.isArray(ap.history) ? ap.history : [];
    const n = Math.max(1, Math.round(Number(limit) || 20));
    return arr.slice(0, n);
  }

  // 对所有已启用托管的出战队员依次调仓
  function runAutoPilots(state, panelByCode, opts) {
    const out = [];
    for (const m of activeMembers(state)) {
      const ap = ensureAutoPilot(m);
      if (!ap.enabled) continue;
      const r = executeAutoPilot(state, m.id, panelByCode, opts);
      out.push({ memberId: m.id, memberName: m.name, ...r });
    }
    const ran = out.filter(x => x.ok).length;
    return {
      ok: true,
      ran,
      total: out.length,
      results: out,
      msg: out.length ? ('军师托管：' + ran + ' / ' + out.length + ' 名队员完成调仓。') : '没有队员启用智能托管。'
    };
  }

  return {
    C, D, createGame, createMember, renameMember, toggleActive, reviveMember,
    setStance, setFormation, setCaptain, upgradeTech, setHotSectors, techCost,
    saveTacticPreset, applyTacticPreset,
    upgradeTalent, respecTalents, talentPointsOf, feeMultiplier, priceWithinLimit,
    titleOf, stanceById, formationById, techById, xpNeeded,
    refreshNav, accountValue, positionsOf, hasAffinity, sellableQty,
    buyFee, sellFee, tradeBuy, tradeSell, autoBuild,
    chooseTactic, settleDay, nextDay, evaluateAchievements,
    portfolioAnalytics, attributionAnalytics, riskAlerts, exportSnapshot, importSnapshot,
    exportCSV, migrateState,
    loadMeta, saveMeta, commitRun, saveRun, loadRun, clearRun, hydrate,
    stockByCode, stockMetaOf, boardOfCode, addCustomStock, syncCustomStocks, classById, bossById, tacticById, activeMembers,
    tradeBuyWithMeta, rarityOf, rarityAll, RARITY_TIERS,
    equipmentSlotsOf, EQUIP_SLOTS,
    createReplay, replayBuy, replaySell, replayNav,
    bossSkillCalendar,
    claimDailyLogin, localDateKey,
    // 军师自动驾驶
    ensureAutoPilot, autoPilotUniverse, setAutoPilot, autoPilotStatus,
    buildAutoPilotPlan, executeAutoPilot, runAutoPilots,
    autoPilotAttribution, autoPilotAttributionAll, autoPilotHistory,
    updateAutoPilotScores,
    navStr, signed, round2, round4, clamp
  };
});
