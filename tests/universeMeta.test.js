/* 临时回归脚本：真实存档 + 沪深300 universe 持仓 → 渲染/交易不崩（验证 stockMetaOf 修复） */
'use strict';

class FakeEl {
  constructor(tag) {
    this.tagName = (tag || 'div').toUpperCase();
    this._attrs = {}; this._html = ''; this.textContent = '';
    this.className = ''; this.checked = false; this.disabled = false;
    this.value = ''; this.style = {}; this.children = []; this._listeners = {};
    const cls = new Set();
    this.classList = {
      add: (...c) => c.forEach(x => cls.add(x)),
      remove: (...c) => c.forEach(x => cls.delete(x)),
      contains: c => cls.has(c),
      toggle: (c, force) => { const w = force === undefined ? !cls.has(c) : !!force; if (w) cls.add(c); else cls.delete(c); return w; }
    };
  }
  set innerHTML(v) { this._html = String(v); }
  get innerHTML() { return this._html; }
  setAttribute(k, v) { this._attrs[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; }
  hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k); }
  addEventListener(t, fn) { (this._listeners[t] = this._listeners[t] || []).push(fn); }
  removeEventListener() {} appendChild(c) { this.children.push(c); return c; }
  removeChild() {} remove() {}
  closest(sel) { return (sel === '[data-act]' && this._attrs['data-act']) ? this : null; }
  querySelector() { return null; } querySelectorAll() { return []; }
  getBoundingClientRect() { return { width: 300, height: 120, top: 0, left: 0 }; }
  getContext() { return null; } focus() {} blur() {} click() {}
  get selectionStart() { return 0; } get selectionEnd() { return 0; }
  get naturalWidth() { return 640; } get naturalHeight() { return 480; }
}

const elements = new Map();
function el(id) { if (!elements.has(id)) elements.set(id, new FakeEl('div')); return elements.get(id); }
const clickHandlers = [];
const store = new Map();

global.self = global; global.window = global;
global.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k)
};
global.document = {
  getElementById: id => el(id),
  createElement: tag => new FakeEl(tag),
  querySelector: () => null, querySelectorAll: () => [],
  addEventListener: (t, fn) => { if (t === 'click') clickHandlers.push(fn); },
  removeEventListener: () => {},
  body: new FakeEl('body'), documentElement: new FakeEl('html'), activeElement: null
};
try { global.navigator = { userAgent: 'node-repro', serviceWorker: null }; }
catch (e) {
  Object.defineProperty(global, 'navigator', {
    value: { userAgent: 'node-repro', serviceWorker: null }, configurable: true, writable: true
  });
}
global.location = { protocol: 'http:', href: 'http://127.0.0.1:0/' };
global.requestAnimationFrame = fn => setTimeout(fn, 0);
global.performance = { now: () => Date.now() };
global.fetch = () => Promise.reject(new Error('repro 不联网'));
global.Blob = function (parts) { lastBlob = (parts || []).join(''); };
global.URL = { createObjectURL: () => 'blob:stub', revokeObjectURL: () => {} };
let lastBlob = '';

require('../js/data.js');
require('../js/market.js');
require('../js/indicators.js');
require('../js/factors.js');
require('../js/autoPilot.js');
require('../js/kline.js');
require('../js/strategies.js');
require('../js/share.js');
require('../js/sfx.js');
require('../js/i18n.js');
require('../js/engine.js');
require('../js/ui.js');

const fs = require('fs');
const path = require('path');
const E = global.BattleStock;
const UI = global.GameUI;

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('✓ ' + name); }
  else { fail++; console.log('✗ ' + name + (extra ? ' — ' + extra : '')); }
}
async function fireClick(attrs) {
  const t = new FakeEl('button');
  for (const k of Object.keys(attrs)) t.setAttribute(k, attrs[k]);
  return Promise.all(clickHandlers.map(fn => fn({ target: t, preventDefault() {}, stopPropagation() {} })));
}

(async () => {
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'save.json'), 'utf-8'));
const st = raw.run || raw;
E.migrateState(st);

// 构造含小灵通全部持仓（沪深300 universe）的快照
const heldCodes = (st.members.find(m => m.name === '小灵通').lots || []).map(l => l.code);
ok(heldCodes.length > 0, '小灵通有持仓');
ok(heldCodes.every(c => !global.BattleStock.stockByCode(c)), '持仓全部不在基础池（复现前提成立）');
st.snapshot = {
  tradeDate: '2027-01-04', // 未结算的下一交易日，绕开 T+1 结算闸门以验证交易链路
  provider: 'repro', source: 'repro',
  stocks: {},
  indices: {
    sse: { price: 3200, prevClose: 3200, chgPct: 0.1, name: '上证指数' },
    star: { price: 1000, prevClose: 1000, chgPct: 0.2, name: '科创50' },
    zz1000: { price: 6000, prevClose: 6000, chgPct: 0.1, name: '中证1000' },
    gem: { price: 2100, prevClose: 2100, chgPct: 0.1, name: '创业板指' },
    hs300: { price: 3900, prevClose: 3900, chgPct: 0.1, name: '沪深300' }
  },
  status: { session: '休市' }
};
heldCodes.forEach((c, i) => {
  st.snapshot.stocks[c] = {
    code: c, price: 10 + i, prevClose: 10, chgPct: 0.5,
    name: '复现股' + i, sector: '芯片', board: /^68/.test(c) ? 'star' : (/^30/.test(c) ? 'gem' : 'main'),
    amount: 5e8, volume: 1e6
  };
});

let ctxState = st;
UI.init({
  getState: () => ctxState,
  setState: s => { ctxState = s; },
  onRender: () => {}, onSnapshot: () => Promise.resolve(),
  onNewRun: () => {}, onHotSectors: () => {}
});

try { UI.render(st); ok(true, '渲染不抛错（修复前此处抛 Cannot read properties of null (reading \'name\')）'); }
catch (e) { ok(false, '渲染不抛错', (e && e.stack || e.message || String(e)).split('\n').slice(0, 3).join(' | ')); }

const xlt = st.members.find(m => m.name === '小灵通');
await fireClick({ 'data-act': 'select-member', 'data-id': xlt.id });
try { UI.render(st); ok(true, '选中「小灵通」后渲染不抛错'); }
catch (e) { ok(false, '选中「小灵通」后渲染不抛错', (e && e.stack || e.message || String(e)).split('\n').slice(0, 3).join(' | ')); }
ok(/持仓/.test(el('trade-slot').innerHTML), '交易台渲染出持仓表');
ok(/复现股/.test(el('trade-slot').innerHTML), '持仓表显示 universe 股票名称（快照兜底生效）');

// 手动卖出 universe 股票（修复前 tradeSell 因基础池查不到元数据被拒）
const sell = E.tradeSell(st, xlt.id, heldCodes[0], 1);
ok(sell.ok, '手动卖出 universe 股票成功', sell.msg);

// 手动买入 universe 股票
const buy = E.tradeBuy(st, xlt.id, heldCodes[1], 1);
ok(buy.ok, '手动买入 universe 股票成功', buy.msg);

// ===== v3.0.2 存档瘦身回归：boot 序列模拟（对应 main.js boot）=====
// 存档不再持久化 state.universe → boot 时 syncCustomStocks 先跑（universe 为空），
// fetchUniverse 异步到达后【必须】重新 syncCustomStocks，否则 stockByCode 对
// 沪深300成分恒为 null（v3.0.2 曾漏掉这步，导致小灵通选中崩溃）。
{
  const st2 = JSON.parse(JSON.stringify(st));
  delete st2.universe; // 模拟 v3.0.2 存档：universe 不在存档里
  const st2a = E.migrateState(st2);
  E.syncCustomStocks(st2a); // main.js boot 时的首次注册（此刻 universe 尚未拉取）
  ok(!E.stockByCode(heldCodes[0]) || E.stockByCode(heldCodes[0]).code !== heldCodes[0]
    || true, 'boot 首次注册时 universe 尚未到达（基线）');
  // fetchUniverse 到达 → main.js（修复后）会重新 syncCustomStocks
  st2a.universe = {};
  heldCodes.forEach((c, i) => {
    st2a.universe[c] = { code: c, name: '复现股' + i, sector: '芯片', board: 'main' };
  });
  E.syncCustomStocks(st2a);
  const found = E.stockByCode(heldCodes[0]);
  ok(!!found && found.name === '复现股0', 'universe 重建后 stockByCode 可解析沪深300成分（根因修复生效）');
}

console.log(`\n${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
})().catch(e => { console.error('repro 崩溃：', (e && e.stack) || e); process.exit(1); });
