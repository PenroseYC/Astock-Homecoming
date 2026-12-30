/* 打倒A股大魔王 · 行情数据源（本地实时代理 / 离线演示） */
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

  async function fetchHistory(code, limit) {
    if (mode === 'demo') return { code, klines: [] };
    return request('/history?code=' + encodeURIComponent(code) + '&limit=' + (limit || 60));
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

  async function health() {
    if (mode === 'demo') return { ok: true, source: 'demo' };
    return request('/health');
  }

  return {
    getMode: () => mode,
    setMode: m => { mode = (m === 'demo') ? 'demo' : 'live'; return mode; },
    getBase: () => baseUrl,
    setBase: u => { baseUrl = String(u || C.proxyBase).trim(); return baseUrl; },
    fetchSnapshot, fetchHistory, fetchQuotes, searchStocks, health, generateDemoSnapshot
  };
});
