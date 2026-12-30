/* 打倒A股大魔王 · 真实A股版规则引擎（队员=独立100万基金，净值=战斗力） */
(function (root, factory) {
  const Data = (typeof module === 'object' && module.exports)
    ? require('./data.js')
    : root.GameData;
  const api = factory(Data);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BattleStock = api;
})(typeof self !== 'undefined' ? self : this, function (D) {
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
    return Math.max(0, Math.floor((m.level || 1) / C.talentEveryLevels) - spent);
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
      talents: { dmg: 0, guard: 0, fee: 0 }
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
      members: [],
      bosses: {},
      snapshot: null,
      settledDates: [],
      settledCount: 0,
      tacticSelected: null,
      tacticCharges: 3,
      history: [],
      trades: [],        // 全团交易流水（组合查看器账本）
      hotSectors: [],    // 金十快讯识别出的当日热点板块
      extraStocks: {},   // 全市场搜索添加的自选股 {code: meta}
      formation: 'balanced',
      captainId: null,
      techs: { research: 0, risk: 0, channel: 0 },
      runAchievements: [],
      stats: { totalDamage: 0, totalTaken: 0, totalHeal: 0, crits: 0, recruits: 0, fees: 0 },
      committed: false,
      createdAt: Date.now()
    };
    const hpScale = 1 + (state.chapter - 1) * C.bossHpGrowthPerChapter;
    D.BOSSES.forEach(b => {
      const maxHp = Math.round(b.baseHp * hpScale * 10) / 10;
      state.bosses[b.id] = { hp: maxHp, maxHp };
    });
    return state;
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
    s.stats = Object.assign({ totalDamage: 0, totalTaken: 0, totalHeal: 0, crits: 0, recruits: 0, fees: 0 }, s.stats || {});
    for (const m of s.members || []) {
      const def = {
        level: 1, xp: 0, stance: 'balanced', wins: 0, daysFought: 0,
        streak: 0, bestStreak: 0, bestDayRet: 0, totalDmg: 0, totalTaken: 0,
        fees: 0, peakPower: 1, maxDrawdown: 0, hotHits: 0, warLoss: 0
      };
      for (const k of Object.keys(def)) if (m[k] == null) m[k] = def[k];
      m.talents = Object.assign({ dmg: 0, guard: 0, fee: 0 }, m.talents || {});
    }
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

  function logTrade(state, m, side, s, qty, price, fee) {
    state.trades.push({
      date: currentTradeDate(state), memberId: m.id, memberName: m.name,
      code: s.code, stockName: s.name, sector: s.sector,
      side, qty, price, fee: round2(fee)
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

  function tradeBuy(state, memberId, code, lots) {
    if (!state.snapshot) return { ok: false, msg: '尚未获取行情，请先刷新行情。' };
    if (state.phase !== 'roster' && state.phase !== 'trade') return { ok: false, msg: '当前不是交易时段。' };
    if (state.settledDates.includes(state.snapshot.tradeDate)) {
      return { ok: false, msg: '本交易日已结算，请等待下一交易日行情。' };
    }
    const m = state.members.find(x => x.id === memberId);
    const s = stockByCode(code);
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
    if (existing) {
      const oldCostValue = existing.cost * existing.qty;
      existing.qty += qty;
      existing.cost = (oldCostValue + total) / existing.qty;
    } else {
      m.lots.push({ code, qty, cost: total / qty, buyDate: state.snapshot.tradeDate });
    }
    refreshNav(state, m);
    logTrade(state, m, 'buy', s, qty, q.price, fee);
    return { ok: true, msg: m.name + ' 买入 ' + s.name + ' ' + qty + ' 股 @ ' + q.price.toFixed(2) + '，费 ' + fee.toFixed(2) + ' 元。' };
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
    const s = stockByCode(code);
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
      if (m && (m.bestStreak || 0) >= 3) addAchievement(state, 'streak3');
      if (m && D.STOCKS.filter(s => m.lots.some(l => l.code === s.code))
                 .reduce((acc, s) => acc.add(s.sector), new Set()).size >= 5) {
        addAchievement(state, 'diversified');
      }
      if (r.hotBonus) addAchievement(state, 'hot_hit');
    }
    if (state.stats.crits >= 3) addAchievement(state, 'crit_master');
    if (state.formation !== 'balanced' && report.totalDamage > 0) addAchievement(state, 'formation');
    if (Object.values(state.techs || {}).some(v => v >= 2)) addAchievement(state, 'tech_up');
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
    const sseChg = (state.snapshot.indices.sse.chgPct || 0) / 100;
    const starChg = (state.snapshot.indices.star.chgPct || 0) / 100;
    const benchmark = { sse: sseChg, star: starChg };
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
      return { dmg: round4(dmg), taken: round4(taken), setBonus: maxSet, hot: isHot };
    }

    function bossPhase(bs) {
      const r = bs.maxHp > 0 ? bs.hp / bs.maxHp : 0;
      if (r <= 0.25) return { id: 'final', name: '终局形态', dmg: 1.15, taken: 1.35 };
      if (r <= 0.50) return { id: 'enraged', name: '狂暴阶段', dmg: 1.08, taken: 1.20 };
      return { id: 'normal', name: '常规阶段', dmg: 1, taken: 1 };
    }

    const rows = [];
    const lines = [];
    const bossDamage = { sse: 0, star: 0 };
    const bossTakenWan = { sse: 0, star: 0 };
    let teamHeal = 0;
    let critsToday = 0;

    for (let slot = 0; slot < fighters.length; slot++) {
      const m = fighters[slot];
      const cls = classById(m.classId);
      const mm = memberMults(m, slot);
      refreshNav(state, m);
      const prevAccount = m.prevAccountNav || 1;
      const prevPower = m.prevPowerNav || 1;
      const investRet = prevAccount > 0 ? (m.accountNav / prevAccount - 1) : 0;
      const row = {
        memberId: m.id, name: m.name, classId: m.classId, className: cls.name,
        level: m.level || 1, stance: m.stance || 'balanced', slot, mults: mm,
        hotBonus: mm.hot, prevPowerNav: prevPower, accountNav: m.accountNav, investRet,
        vs: { sse: null, star: null },
        healReceived: 0, revived: false, liquidated: false,
        maxSingleHit: 0, cashOnly: m.lots.length === 0
      };
      rows.push(row);

      for (const boss of D.BOSSES) {
        const bs = state.bosses[boss.id];
        if (bs.hp <= 0) {
          row.vs[boss.id] = { diffPP: 0, kind: 'dead', dmg: 0, takenWan: 0, navLoss: 0 };
          continue;
        }
        const idxRet = benchmark[boss.id];
        const diffPP = (investRet - idxRet) * 100;
        const phase = bossPhase(bs);
        const rr = {
          benchmark: idxRet, diffPP: Math.round(diffPP * 100) / 100, phase: phase.name,
          kind: diffPP > 0.001 ? 'hit' : (diffPP < -0.001 ? 'hurt' : 'draw'),
          dmg: 0, takenWan: 0, navLoss: 0, crit: false, affinity: false, ko: false, revived: false
        };

        if (diffPP > 0.001) {
          let dmg = prevPower * diffPP * boss.dmgCoef * (cls.dmgMul[boss.id] || 1) * mm.dmg * phase.dmg;
          rr.affinity = hasAffinity(m, cls.affinitySector);
          if (rr.affinity) dmg *= 1.10;
          if (cls.critThresholdPP && diffPP >= cls.critThresholdPP) {
            dmg *= 1.5; rr.crit = true; critsToday++; m.critCount++; state.stats.crits++;
          }
          if (mm.hot) m.hotHits = (m.hotHits || 0) + 1;
          dmg = Math.max(0.1, Math.round(dmg * 10) / 10);
          const actual = Math.min(bs.hp, dmg);
          bs.hp = round2(Math.max(0, bs.hp - actual));
          rr.dmg = actual;
          row.maxSingleHit = Math.max(row.maxSingleHit, actual);
          bossDamage[boss.id] = round2(bossDamage[boss.id] + actual);
          state.stats.totalDamage = round2(state.stats.totalDamage + actual);
          if (cls.healOnBeat) teamHeal += cls.healOnBeat;
          lines.push('⚔️ ' + m.name + '（净值涨幅 ' + signed(investRet * 100) + '%）跑赢 '
            + boss.name + '（' + signed(idxRet * 100) + '%），造成 <b>' + actual.toFixed(1) + ' 万</b>战斗力伤害'
            + (rr.crit ? ' 💥暴击' : '') + (rr.affinity ? '【' + cls.affinityName + '】' : '')
            + (mm.hot ? ' 🔥热点加成' : '') + (phase.id !== 'normal' ? ' · ' + phase.name : '') + '！');
        } else if (diffPP < -0.001) {
          const deficit = -diffPP;
          let takenWan = prevPower * deficit * boss.atkCoef * (cls.takenMul || 1) * mm.taken * phase.taken;
          takenWan = Math.max(0.1, Math.round(takenWan * 100) / 100);
          const navLoss = takenWan / 100; // 1 万战斗力点 = 0.0100 净值
          rr.takenWan = takenWan;
          rr.navLoss = navLoss;
          bossTakenWan[boss.id] = round2(bossTakenWan[boss.id] + takenWan);
          state.stats.totalTaken = round2(state.stats.totalTaken + takenWan);
          m.warLoss = round4(m.warLoss + navLoss);
          lines.push('🩸 ' + boss.name + '「' + boss.attackName + '」' + (phase.id !== 'normal' ? '【' + phase.name + '】' : '')
            + '反击！' + m.name + ' 落后 ' + deficit.toFixed(2) + 'pp，净值战损 -' + navLoss.toFixed(4)
            + '（' + takenWan.toFixed(2) + ' 万战斗力）。');
        } else {
          lines.push('⚖️ ' + m.name + ' 与 ' + boss.name + ' 打平，双方互相看了一眼K线。');
        }
        row.vs[boss.id] = rr;
      }
    }

    // 牧师祷言单日上限 +0.0090，计策回复另计
    teamHeal = Math.min(C.healCapPerDay, teamHeal);
    teamHeal += tactic ? tactic.heal : 0;
    if (teamHeal > 0) {
      for (const m of fighters) {
        const before = m.warLoss;
        m.warLoss = round4(Math.max(-0.02, m.warLoss - teamHeal));
        const gained = before - m.warLoss;
        const row = rows.find(r => r.memberId === m.id);
        row.healReceived = round4(gained);
      }
      state.stats.totalHeal = round4(state.stats.totalHeal + teamHeal);
      lines.push('💚 公会补给生效，出战队员战斗力净值回复约 +' + teamHeal.toFixed(4) + '。');
    }

    // 更新净值、判定清盘/复活，并结算等级与组合统计
    for (const m of fighters) {
      const cls = classById(m.classId);
      const row = rows.find(r => r.memberId === m.id);
      refreshNav(state, m);
      const aliveBosses = D.BOSSES.filter(b => state.bosses[b.id].hp > 0);
      const beatAll = aliveBosses.length > 0 && aliveBosses.every(b => row.vs[b.id].kind === 'hit');
      row.memberDmg = round2(Object.values(row.vs).reduce((s, r) => s + (r && r.dmg ? r.dmg : 0), 0));
      row.memberTaken = round2(Object.values(row.vs).reduce((s, r) => s + (r && r.takenWan ? r.takenWan : 0), 0));
      m.totalDmg = round2((m.totalDmg || 0) + row.memberDmg);
      m.totalTaken = round2((m.totalTaken || 0) + row.memberTaken);
      m.daysFought = (m.daysFought || 0) + 1;
      m.bestDayRet = Math.max(m.bestDayRet || 0, row.investRet);
      if (beatAll) {
        m.wins = (m.wins || 0) + 1;
        m.streak = (m.streak || 0) + 1;
        m.bestStreak = Math.max(m.bestStreak || 0, m.streak);
      } else {
        m.streak = 0;
      }
      if (m.powerNav > (m.peakPower || 1)) m.peakPower = m.powerNav;
      const dd = m.peakPower > 0 ? Math.max(0, 1 - m.powerNav / m.peakPower) : 0;
      m.maxDrawdown = Math.max(m.maxDrawdown || 0, round4(dd));

      if (m.powerNav <= C.liquidationNav) {
        if (cls.reviveOnce && !m.reviveUsed) {
          m.reviveUsed = true;
          m.warLoss = round4(m.accountNav - D.CONFIG.reviveNav);
          m.powerNav = D.CONFIG.reviveNav;
          row.revived = true;
          row.afterPowerNav = m.powerNav;
          lines.push('✨ 圣光降临！' + m.name + ' 以 ' + navStr(m.powerNav) + ' 战斗力原地复活！');
        } else {
          m.status = 'liquidated';
          m.active = false;
          m.liquidationCount++;
          row.liquidated = true;
          row.afterPowerNav = 0;
          lines.push('☠️ ' + m.name + ' 战斗力跌破 ' + navStr(C.liquidationNav) + '，心态崩盘清盘退场！');
        }
      } else {
        row.afterPowerNav = m.powerNav;
        // 娱乐向保底：每日出战即可获得 10 XP 养成金，剩余部分靠全胜/暴击额外奖励
        const xp = C.xpDailyBase + (beatAll ? 8 : 0) + ((row.vs.sse && row.vs.sse.crit) || (row.vs.star && row.vs.star.crit) ? 5 : 0);
        const ups = grantXp(m, xp);
        row.levelUp = ups;
        row.xpGained = xp;
        row.talentPoints = talentPointsOf(m);
        if (ups > 0) lines.push('🎖️ ' + m.name + ' 升至 Lv.' + m.level + '「' + titleOf(m).icon + ' ' + titleOf(m).name + '」，战斗系数提升'
          + (talentPointsOf(m) > 0 ? '，获得 ' + talentPointsOf(m) + ' 点天赋！' : '！'));
      }
      m.prevAccountNav = m.accountNav;
      m.prevPowerNav = m.powerNav;
    }
    if (state.captainId && !activeMembers(state).some(m => m.id === state.captainId)) {
      const next = activeMembers(state)[0];
      state.captainId = next ? next.id : null;
    }

    // 结算后推进记录
    state.settledDates.push(date);
    state.settledCount++;
    state.renown += 2 + Math.floor(state.stats.totalDamage / 12) + (fullSquad ? 1 : 0);
    if (state.tacticSelected) state.tacticCharges = Math.max(0, state.tacticCharges - 1);

    const report = {
      date, chapter: state.chapter,
      source: state.snapshot.source,
      sse: sseChg, star: starChg,
      ssePrice: state.snapshot.indices.sse.price,
      starPrice: state.snapshot.indices.star.price,
      formation: formation.id, synergies, hotSectors: [...hotSectors],
      rows, lines, bossDamage, bossTakenWan, teamHeal, crits: critsToday,
      bossHpAfter: { sse: state.bosses.sse.hp, star: state.bosses.star.hp }
    };
    state.history.push(report);

    const survivors = activeMembers(state);
    if (state.bosses.sse.hp <= 0 && state.bosses.star.hp <= 0) {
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
    m.reviveUsed = false;
    m.status = 'active';
    m.active = false;
    return { ok: true, msg: m.name + ' 已重新募资 100 万，净值回归 1.0000（需重新勾选出战）。' };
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
    if (data.app !== 'battlestock') return { ok: false, msg: '这不是打倒A股大魔王的存档文件。' };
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
            legacySave(RUN_KEY, JSON.stringify(memRun));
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
        body: JSON.stringify({ run: memRun, meta: memMeta })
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
  function saveRun(state) {
    memRun = state;
    legacySave(RUN_KEY, JSON.stringify(state));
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

  return {
    C, D, createGame, createMember, renameMember, toggleActive, reviveMember,
    setStance, setFormation, setCaptain, upgradeTech, setHotSectors, techCost,
    upgradeTalent, respecTalents, talentPointsOf, feeMultiplier, priceWithinLimit,
    titleOf, stanceById, formationById, techById, xpNeeded,
    refreshNav, accountValue, positionsOf, hasAffinity, sellableQty,
    buyFee, sellFee, tradeBuy, tradeSell, autoBuild,
    chooseTactic, settleDay, nextDay, evaluateAchievements,
    portfolioAnalytics, attributionAnalytics, riskAlerts, exportSnapshot, importSnapshot,
    exportCSV, migrateState,
    loadMeta, saveMeta, commitRun, saveRun, loadRun, clearRun, hydrate,
    stockByCode, addCustomStock, syncCustomStocks, classById, bossById, tacticById, activeMembers,
    navStr, signed, round2, round4, clamp
  };
});
