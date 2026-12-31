/* Astock-Homecoming · 行情数据源（本地实时代理 / 离线演示） */
(function (root, factory) {
  const D = (typeof module === 'object' && module.exports)
    ? require('./data.js')
    : root.GameData;
  const api = factory(D);
  root.MarketSource = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this, function (D) {
  'use strict';

  const C = D.CONFIG;
  // 代理地址：默认同源 /api（由 server.py 同时托管静态页与 API）；
  // file:// 直开或独立前端部署时可用 ?api= 或 localStorage 覆盖。
  function defaultBase() {
    if (typeof location !== 'undefined' && location.protocol.startsWith('http')) {
      return location.origin + '/api';
    }
    return C.proxyBase + '/api';
  }
  let baseUrl = (typeof localStorage !== 'undefined' && localStorage.getItem('battlestock_api'))
    || defaultBase();
  let mode = 'live'; // live | demo

  // 仅用于离线演示的近似基准价（非真实实时行情）
  const DEMO_BASE = {
    '600519': 1520, '600036': 38, '601318': 52, '600900': 28, '601888': 68,
    '600030': 26, '600276': 48, '601012': 16, '600887': 28, '601857': 8.5,
    '601668': 5.8, '600941': 102, '688981': 88, '688041': 108, '688111': 286,
    '688256': 520, '688599': 22, '688012': 185, '000001': 11.2, '000858': 142,
    '000333': 72, '002594': 268, '300750': 232, '300059': 21, '300760': 268,
    '300308': 128, '300124': 66, '002230': 46, '002415': 32, '300015': 13,
    '000725': 4.2, '002475': 38, '300014': 46, '002049': 68, '000063': 34, '002371': 360
  };

  function mulberry32(seed) {
    let a = seed | 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), a | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function gauss(rand) { return (rand() + rand() + rand() + rand() - 2) * 1.73; }

  function generateDemoSnapshot(daySeq) {
    const n = Math.max(0, daySeq | 0);
    const rand = mulberry32(20260101 + n * 7919);
    const m = clamp(gauss(rand) * 0.009 + 0.001, -0.025, 0.025);
    const g = clamp(0.45 * m + gauss(rand) * 0.015, -0.045, 0.045);
    const sectorNames = D.SECTORS;
    const sectorShocks = {};
    sectorNames.forEach(s => { sectorShocks[s] = gauss(rand) * 0.012; });
    const hot = sectorNames[Math.floor(rand() * sectorNames.length)];
    sectorShocks[hot] += 0.022;
    const cold = sectorNames[Math.floor(rand() * sectorNames.length)];
    sectorShocks[cold] -= 0.018;

    const sseChg = clamp((0.82 * m + 0.18 * g) * 100, -4.5, 4.5);
    const starChg = clamp((0.40 * m + 1.35 * g) * 100, -7.5, 7.5);
    const indices = {
      sse: { code: '000001', name: '上证指数', price: 3200 * (1 + sseChg / 100), chgPct: sseChg, prevClose: 3200 },
      star: { code: '000688', name: '科创50', price: 950 * (1 + starChg / 100), chgPct: starChg, prevClose: 950 }
    };

    const stocks = {};
    D.STOCKS.forEach(s => {
      const betaS = s.board === 'star' ? 0.95 : (s.sector === '红利' || s.sector === '银行' ? 0.6 : 1.05);
      const betaK = s.board === 'star' ? 1.6 : (s.sector === '红利' ? 0.3 : 0.8);
      const lim = D.BOARD_LIMIT[s.board] * 100;
      let chgPct = clamp((betaS * m + betaK * g + (sectorShocks[s.sector] || 0)) * 100 + gauss(rand) * 1.1, -lim, lim);
      const base = DEMO_BASE[s.code] || 20;
      const prevClose = base * (1 + (rand() - 0.5) * 0.25);
      stocks[s.code] = {
        code: s.code, name: s.name, prevClose: Math.round(prevClose * 100) / 100,
        price: Math.round(prevClose * (1 + chgPct / 100) * 100) / 100,
        chgPct: Math.round(chgPct * 100) / 100,
        change: Math.round(prevClose * chgPct / 100 * 100) / 100
      };
    });

    const sorted = Object.values(stocks).sort((a, b) => b.chgPct - a.chgPct);
    return {
      source: 'demo-simulated',
      tradeDate: 'DEMO-' + String(n + 1).padStart(2, '0'),
      status: { serverTime: '离线演示', isTradingTime: true, session: '演示回合' },
      indices,
      stocks,
      topGainers: sorted.slice(0, 5),
      topLosers: sorted.slice(-5).reverse(),
      hotSector: hot,
      coldSector: cold
    };
  }

  async function request(path) {
    const resp = await fetch(baseUrl.replace(/\/$/, '') + path, { cache: 'no-store' });
    if (!resp.ok) {
      let detail = 'HTTP ' + resp.status;
      try { detail = (await resp.json()).error || detail; } catch (e) { /* ignore */ }
      throw new Error(detail);
    }
    return resp.json();
  }

  // 统一把 /api 前缀加到路径上（baseUrl 已含 /api 时避免重复）
  function apiPath(p) {
    const clean = String(p || '').replace(/^\/+/, '');
    return baseUrl.replace(/\/+$/, '').endsWith('/api') ? '/' + clean : '/' + clean;
  }

  async function fetchSnapshot(daySeq) {
    if (mode === 'demo') return generateDemoSnapshot(daySeq || 0);
    try {
      const snap = await request('/market');
      if (!snap || !snap.indices || !snap.stocks) throw new Error('行情代理返回格式异常');
      return snap;
    } catch (err) {
      const e = new Error('未连接到本地行情代理（' + err.message + '）。请先运行 python server.py，或切换离线演示模式。');
      e.connectionError = true;
      throw e;
    }
  }

  // K 线内存缓存：code -> {ts, klines}，10 分钟过期
  const HISTORY_CACHE = new Map();
  const HISTORY_TTL = 10 * 60 * 1000;

  // v3.0.1 稳定性：批量扫描/长会话下缓存 Map 无限增长会拖垮内存，超限清掉最早一半
  function trimCache(map, cap) {
    if (map.size <= (cap || 150)) return;
    const drop = Math.floor(map.size / 2);
    const keys = [...map.keys()].slice(0, drop);
    for (const k of keys) map.delete(k);
  }

  async function fetchHistory(code, limit) {
    if (mode === 'demo') return { code, klines: [] };
    const key = code + '|' + (limit || 60);
    const hit = HISTORY_CACHE.get(key);
    if (hit && Date.now() - hit.ts < HISTORY_TTL) return { code, klines: hit.klines };
    const data = await request('/history?code=' + encodeURIComponent(code) + '&limit=' + (limit || 60));
    const klines = (data && data.klines) || [];
    HISTORY_CACHE.set(key, { ts: Date.now(), klines });
    trimCache(HISTORY_CACHE, 150);
    return { code, klines };
  }

  // 供 K 线图/鉴宝/策略卡复用：返回 klines 数组（升序），失败返回 []
  async function fetchKlines(code, limit) {
    try {
      const r = await fetchHistory(code, limit || 60);
      return r.klines || [];
    } catch (e) { return []; }
  }

  // 六指标战术面板（/api/indicators）：服务端算好返回 latest + 简版序列
  const IND_CACHE = new Map();
  const IND_TTL = 10 * 60 * 1000;
  async function fetchIndicators(code, limit) {
    if (mode === 'demo') return null;
    const key = code + '|' + (limit || 120);
    const hit = IND_CACHE.get(key);
    if (hit && Date.now() - hit.ts < IND_TTL) return hit.data;
    try {
      const data = await request('/indicators?code=' + encodeURIComponent(code) + '&limit=' + (limit || 120));
      IND_CACHE.set(key, { ts: Date.now(), data });
      trimCache(IND_CACHE, 150);
      return data;
    } catch (e) { return null; }
  }

  // 前端降级：服务端不可用时用本地 js/indicators.js 对 K 线现算（demo/弱网兜底）
  async function fetchIndicatorsLocal(code, limit) {
    const klines = await fetchKlines(code, limit || 120);
    if (!klines.length || !root.TA) return null;
    try {
      const sum = root.TA.tacticalSummary(klines);
      return { code, latest: { close: sum.raw.close, rsi: sum.rsi, adx: sum.adx,
        atrPct: sum.atrPct, volRatio: sum.volRatio, bollPos: sum.bollPos,
        macdDIF: sum.raw.macd.dif, macdDEA: sum.raw.macd.dea,
        macdCross: sum.macdCross, ma5: sum.raw.ma5, ma20: sum.raw.ma20,
        bollMid: sum.raw.boll.mid, bollUpper: sum.raw.boll.upper, bollLower: sum.raw.boll.lower },
        grade: root.TA.gradeOf(sum), summary: sum, local: true };
    } catch (e) { return null; }
  }

  async function fetchQuotes(codes) {
    // 自定义/持仓股的批量实时行情：{code: quote}
    if (mode === 'demo' || !codes || !codes.length) return {};
    const data = await request('/quotes?codes=' + codes.map(encodeURIComponent).join(','));
    return (data && data.quotes) || {};
  }

  async function searchStocks(q) {
    if (mode === 'demo') return { items: [], demo: true };
    return request('/search?q=' + encodeURIComponent(q || ''));
  }

  // v2.1 股票池扩容：沪深300成分股名单（code/name/market/board），磁盘缓存每日更新
  async function fetchUniverse() {
    if (mode === 'demo') return { items: [] };
    try {
      const data = await request('/universe');
      return { items: (data && data.items) || [] };
    } catch (e) {
      return { items: [], error: e.message };
    }
  }

  // v2.1 侦察兵扫描范围：任意指数成分股名单（hs300/zz500/kc100/kc50/sh50）
  async function fetchConstituents(indexKey) {
    if (mode === 'demo') return { items: [] };
    try {
      const data = await request('/constituents?index=' + encodeURIComponent(indexKey || 'hs300'));
      return { items: (data && data.items) || [], name: data && data.name };
    } catch (e) {
      return { items: [], error: e.message };
    }
  }

  async function health() {
    if (mode === 'demo') return { ok: true, source: 'demo' };
    return request('/health');
  }

  // ===== 军师自动驾驶：因子面板 =====
  // 服务端单批上限 80 只且受腾讯 K 线限速约束，这里分页拉取后合并。
  // 服务端只给「原始因子值」，截面标准化由 js/factors.js 统一完成。
  const FACTOR_BATCH = 60;
  const FACTOR_CACHE = new Map();
  const FACTOR_TTL = 10 * 60 * 1000;

  async function postJson(path, body) {
    const resp = await fetch(baseUrl.replace(/\/$/, '') + path, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!resp.ok) {
      let detail = 'HTTP ' + resp.status;
      try { detail = (await resp.json()).error || detail; } catch (e) { /* ignore */ }
      throw new Error(detail);
    }
    return resp.json();
  }

  /**
   * 拉一批标的的原始因子值（/api/factors，分页合并）。
   * @returns {Promise<{items:Object, errors:Object, count:number, requested:number}>}
   */
  async function fetchFactorPanel(codes, factors, opts) {
    const list = (codes || []).filter(Boolean);
    const o = opts || {};
    if (!list.length) return { items: {}, errors: {}, count: 0, requested: 0 };
    if (mode === 'demo') return { items: {}, errors: {}, count: 0, requested: list.length, demo: true };

    const key = list.slice().sort().join(',') + '|' + (factors || []).join(',');
    const hit = FACTOR_CACHE.get(key);
    if (hit && Date.now() - hit.ts < FACTOR_TTL) return hit.data;

    const items = {}, errors = {};
    const chunks = [];
    for (let i = 0; i < list.length; i += FACTOR_BATCH) chunks.push(list.slice(i, i + FACTOR_BATCH));
    let done = 0;
    for (const chunk of chunks) {
      try {
        const data = await postJson('/factors', { codes: chunk, factors: factors || [] });
        Object.assign(items, data.items || {});
        Object.assign(errors, data.errors || {});
      } catch (e) {
        for (const c of chunk) errors[c] = (e && e.message) || '取因子失败';
      }
      done += chunk.length;
      if (typeof o.onProgress === 'function') o.onProgress(done, list.length);
    }
    const out = { items, errors, count: Object.keys(items).length, requested: list.length };
    FACTOR_CACHE.set(key, { ts: Date.now(), data: out });
    trimCache(FACTOR_CACHE, 150);
    return out;
  }

  /**
   * 离线演示用的确定性合成 K 线：同一代码每次生成同一条曲线，便于复现演示。
   * 明确标记 demo=true，绝不当成真实行情使用。
   */
  function demoKlines(code, limit) {
    const n = Math.max(30, limit || 130);
    let seed = 0;
    for (let i = 0; i < String(code).length; i++) seed = (seed * 31 + String(code).charCodeAt(i)) >>> 0;
    const rand = mulberry32(seed || 1);
    const out = [];
    let p = 8 + (seed % 40);
    const drift = ((seed % 7) - 3) * 0.0006;
    for (let i = 0; i < n; i++) {
      const shock = gauss(rand) * 0.012;
      const open = p;
      p = Math.max(0.5, p * (1 + drift + shock));
      out.push({
        date: 'DEMO-' + String(i + 1).padStart(3, '0'),
        open: Number(open.toFixed(3)),
        close: Number(p.toFixed(3)),
        high: Number((Math.max(open, p) * 1.006).toFixed(3)),
        low: Number((Math.min(open, p) * 0.994).toFixed(3)),
        volume: Math.round(800 + rand() * 2400) * 100,
        demo: true
      });
    }
    return out;
  }

  /**
   * 给军师自动驾驶准备候选池面板。
   * 实时模式走 /api/factors（只传原始因子值，省掉上万根 K 线）；
   * 离线演示模式用确定性合成 K 线，并在返回值里标明 source='demo'。
   *
   * @returns {Promise<{panel:Object, source:string, count:number, errors:Object}>}
   */
  async function fetchAutoPilotPanel(codes, opts) {
    const list = (codes || []).filter(Boolean);
    const o = opts || {};
    if (!list.length) return { panel: {}, source: mode, count: 0, errors: {} };

    if (mode === 'demo') {
      const panel = {};
      for (const code of list) panel[code] = { klines: demoKlines(code, 130), demo: true };
      if (typeof o.onProgress === 'function') o.onProgress(list.length, list.length);
      return { panel, source: 'demo', count: Object.keys(panel).length, errors: {} };
    }

    const res = await fetchFactorPanel(list, null, o);
    const panel = {};
    for (const code of Object.keys(res.items || {})) {
      panel[code] = { raw: res.items[code] };
    }
    return { panel, source: 'live', count: Object.keys(panel).length, errors: res.errors || {} };
  }

  return {
    getMode: () => mode,
    setMode: m => { mode = (m === 'demo') ? 'demo' : 'live'; return mode; },
    getBase: () => baseUrl,
    setBase: u => { baseUrl = String(u || C.proxyBase).trim(); return baseUrl; },
    fetchSnapshot, fetchHistory, fetchKlines, fetchIndicators, fetchIndicatorsLocal,
    fetchQuotes, searchStocks, fetchUniverse, fetchConstituents, health, generateDemoSnapshot,
    fetchFactorPanel, fetchAutoPilotPanel, demoKlines
  };
});
