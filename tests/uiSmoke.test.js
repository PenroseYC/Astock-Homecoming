/* 全应用 UI 冒烟测试（node tests/uiSmoke.test.js）
 * 目的：用最小 DOM 桩加载真实 ui.js，把整个游戏界面在各种状态下渲染一遍，
 *       捕获「接线错误 / 未定义函数 / 字段拼错 / 空状态崩溃」这类单元测试覆盖不到的运行时问题。
 *
 * 覆盖：空存档 → 招募 → 交易台 → 持仓 → 各弹窗 → 侦察兵 → 鉴宝 → K线
 *       → 军师全链路 → 结算战报 → 下一交易日 → 存档往返 → 终局 → 旧存档兼容
 *
 * 注意：ctx.getState 必须返回**同一个变量**，否则点击处理器会作用在旧状态上。
 */
'use strict';
const assert = require('assert');

// ===== 最小 DOM 桩 =====
class FakeEl {
  constructor(tag) {
    this.tagName = (tag || 'div').toUpperCase();
    this._attrs = {};
    this._html = '';
    this.textContent = '';
    this.className = '';
    this.checked = false;
    this.disabled = false;
    this.value = '';
    this.style = {};
    this.children = [];
    this._listeners = {};
    const cls = new Set();
    this.classList = {
      add: (...c) => { c.forEach(x => cls.add(x)); },
      remove: (...c) => { c.forEach(x => cls.delete(x)); },
      contains: c => cls.has(c),
      toggle: (c, force) => {
        const want = force === undefined ? !cls.has(c) : !!force;
        if (want) cls.add(c); else cls.delete(c);
        return want;
      }
    };
  }
  set innerHTML(v) { this._html = String(v); }
  get innerHTML() { return this._html; }
  setAttribute(k, v) { this._attrs[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; }
  hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k); }
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  removeEventListener() {}
  appendChild(c) { this.children.push(c); return c; }
  removeChild() {}
  remove() {}
  closest(sel) { return (sel === '[data-act]' && this._attrs['data-act']) ? this : null; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { width: 300, height: 120, top: 0, left: 0 }; }
  getContext() { return null; }
  focus() {}
  blur() {}
  click() {}
  get selectionStart() { return 0; }
  get selectionEnd() { return 0; }
  get naturalWidth() { return 640; }
  get naturalHeight() { return 480; }
}

const elements = new Map();
function el(id) {
  if (!elements.has(id)) elements.set(id, new FakeEl('div'));
  return elements.get(id);
}
const clickHandlers = [];
const store = new Map();

global.self = global;
global.window = global;
global.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k)
};
global.document = {
  getElementById: id => el(id),
  createElement: tag => new FakeEl(tag),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: (type, fn) => { if (type === 'click') clickHandlers.push(fn); },
  removeEventListener: () => {},
  body: new FakeEl('body'),
  documentElement: new FakeEl('html'),
  activeElement: null
};
try { global.navigator = { userAgent: 'node-smoke', serviceWorker: null }; }
catch (e) {
  Object.defineProperty(global, 'navigator', {
    value: { userAgent: 'node-smoke', serviceWorker: null }, configurable: true, writable: true
  });
}
global.location = { protocol: 'http:', href: 'http://127.0.0.1:0/' };
global.requestAnimationFrame = fn => setTimeout(fn, 0);
global.performance = { now: () => Date.now() };
global.fetch = () => Promise.reject(new Error('smoke test 不联网'));
global.Blob = function (parts) { FakeEl.lastBlob = (parts || []).join(''); };
global.URL = { createObjectURL: () => 'blob:stub', revokeObjectURL: () => {} };

// ===== 按浏览器顺序加载 =====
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
require('../js/trialData.js');
require('../js/trial.js');
require('../js/ui.js');

const D = global.GameData;
const E = global.BattleStock;
const M = global.MarketSource;
const UI = global.GameUI;
assert.ok(E && M && UI, '核心模块应全部挂在全局');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('✓ ' + name); }
  else { fail++; console.log('✗ ' + name + (extra ? ' — ' + extra : '')); }
}

// ctx.getState 必须闭包到同一个可变变量
let ctxState = null;
function fireClick(attrs) {
  const target = new FakeEl('button');
  for (const k of Object.keys(attrs)) target.setAttribute(k, attrs[k]);
  return Promise.all(clickHandlers.map(fn =>
    fn({ target, preventDefault() {}, stopPropagation() {} })));
}
// 触发绑在具体元素上的监听器（如 btn-portfolio）
async function fireElClick(id) {
  const node = el(id);
  const fns = node._listeners.click || [];
  for (const fn of fns) await fn({ target: node, preventDefault() {}, stopPropagation() {} });
  return fns.length;
}
function renderNoThrow(st, label) {
  try { UI.render(st); ok(true, label + '：整页渲染不抛错'); return true; }
  catch (e) { ok(false, label + '：整页渲染不抛错', (e && e.message) || String(e)); return false; }
}

(async () => {
  M.setMode('demo');

  // ===== 1. 空存档（无队员、无快照）=====
  {
    const st = E.createGame({ chapter: 1, mode: 'demo' });
    st.snapshot = null;
    ctxState = st;
    UI.init({
      getState: () => ctxState,
      setState: s => { ctxState = s; },
      onRender: () => {},
      onSnapshot: () => Promise.resolve(),
      onNewRun: () => {},
      onHotSectors: () => {}
    });
    renderNoThrow(st, '空存档');
    ok(/招募|花名册/.test(el('roster-slot').innerHTML + el('trade-slot').innerHTML),
      '空存档界面有招募引导');
  }

  // ===== 2. 招募 + 行情 =====
  const st = E.createGame({ chapter: 1, mode: 'demo' });
  st.phase = 'trade';
  st.snapshot = M.generateDemoSnapshot(0);
  st.activeBosses = ['sse', 'star'];
  st.bosses = {};
  st.sectorBossOfWeek = null;
  st.sectorBosses = {};
  st.renown = 100000;
  ctxState = st;
  const members = ['牛铁蛋', '火球姐', '奶一口', '手滑贼']
    .map((n, i) => E.createMember(st, { name: n, classId: D.CLASSES[i].id }).member);
  renderNoThrow(st, '招募后');

  // ===== 3. 选中队员 + 手动买入 + 持仓表 =====
  await fireClick({ 'data-act': 'select-member', 'data-id': members[0].id });
  const buy = E.tradeBuy(st, members[0].id, D.STOCKS[0].code, 1);
  ok(buy.ok, '手动买入应成功', buy.msg);
  renderNoThrow(st, '有持仓');
  const tradeHTML = el('trade-slot').innerHTML;
  ok(/持仓/.test(tradeHTML), '交易台渲染持仓区');
  ok(/军师自动驾驶/.test(tradeHTML), '交易台渲染军师面板');
  ok(/买入/.test(tradeHTML), '交易台渲染买入表单');

  // ===== 4. 各弹窗 =====
  el('codex-body').innerHTML = UI.codexHTML();
  ok(/图鉴|计策|成就/.test(el('codex-body').innerHTML), '图鉴弹窗渲染有内容');

  const nPortfolio = await fireElClick('btn-portfolio');
  ok(nPortfolio > 0 && el('portfolio-body').innerHTML.length > 0, '组合总览弹窗渲染有内容',
    'listeners=' + nPortfolio);

  await fireClick({ 'data-act': 'open-hall' });
  const hallHtml = el('hall-body').innerHTML;
  ok(hallHtml.length > 0, '名人堂弹窗渲染有内容');
  // v4.2：名人堂「历练榜」+ 导出历练卡入口
  ok(/历练榜/.test(hallHtml) && /最高层/.test(hallHtml) && /最高战力/.test(hallHtml) && /最高秒伤/.test(hallHtml) && /登顶用时/.test(hallHtml),
    '名人堂含历练榜四项（最高层/最高战力/最高秒伤/登顶用时）', hallHtml.slice(0, 120));
  ok(/share-trial-card/.test(hallHtml), '名人堂含「导出历练卡」入口');
  // v4.2：成就墙并入 5 个历练成就；talent_master 文案改为历练口径
  const codex = UI.codexHTML();
  ok(/初入试炼/.test(codex) && /连破好手/.test(codex) && /登顶英雄/.test(codex) && /斩获紫装/.test(codex) && /传说降临/.test(codex),
    '成就墙包含 5 个历练成就');
  ok(!/单项天赋升至满级/.test(codex) && /属性点满 150/.test(codex), '专精满点文案改为「属性点满 150」');
  ok(!/结算获得经验|每 5 级 1 天赋点/.test(codex), '玩法说明不再出现「结算获得经验 / 天赋点」旧文案');
  ok(/巅峰层/.test(codex), '玩法说明提及巅峰层');

  await fireClick({ 'data-act': 'import-snapshot' });
  ok(el('snapshot-body').innerHTML.length > 0, '存档弹窗渲染有内容');
  ok(!el('snapshot-modal').classList.contains('hidden'), '存档弹窗已显示');

  await fireClick({ 'data-act': 'export-snapshot' });
  ok(!!FakeEl.lastBlob && /"members"/.test(FakeEl.lastBlob), '存档导出可用');

  // ===== 5. 侦察兵 / 鉴宝 / K线 =====
  try {
    await fireClick({ 'data-act': 'scout-scan' });
    ok(true, '侦察兵扫描不抛错（离线演示模式）');
  } catch (e) { ok(false, '侦察兵扫描不抛错', e && e.message); }
  try {
    await fireClick({ 'data-act': 'appraise-stock', 'data-code': D.STOCKS[0].code });
    ok(true, '鉴宝链路不抛错');
  } catch (e) { ok(false, '鉴宝链路不抛错', e && e.message); }
  try {
    await fireClick({ 'data-act': 'show-kline', 'data-code': D.STOCKS[0].code });
    ok(true, 'K 线链路不抛错');
  } catch (e) { ok(false, 'K 线链路不抛错', e && e.message); }

  // ===== 6. 军师全链路 =====
  const m = members[0];
  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'momentum' });
  const codes = E.autoPilotUniverse(st, 12);
  const panel = {};
  codes.forEach((c, i) => {
    const ks = []; let p = 20 + i;
    for (let d = 0; d < 90; d++) {
      const w = 1 + Math.sin((d + i) / 2.5) * 0.004;
      ks.push({ date: 'd' + d, open: p, close: p, high: p * 1.01, low: p * 0.99, volume: 1000 + d });
      p *= (1 + 0.006 - 0.0005 * i) * w;
    }
    panel[c] = ks;
  });
  const run = E.executeAutoPilot(st, m.id, panel, { force: true });
  ok(run.ok, '军师调仓执行成功', run.msg);
  renderNoThrow(st, '军师调仓后');

  await fireClick({ 'data-act': 'ap-preview' });
  ok(true, '军师预览不抛错');

  await fireClick({ 'data-act': 'ap-log' });
  ok(el('ap-log-body').innerHTML.length > 0, '调仓日志弹窗渲染有内容');
  ok(el('ap-log-body').innerHTML.indexOf(run.report.date) >= 0, '调仓日志含本次调仓日期');
  ok(!el('ap-log-modal').classList.contains('hidden'), '调仓日志弹窗已显示');

  await fireClick({ 'data-act': 'ap-backtest' });
  ok(!el('ap-backtest-modal').classList.contains('hidden'), '回测弹窗打开');
  ok(/回测区间/.test(el('ap-backtest-body').innerHTML), '回测弹窗含配置项');

  await fireClick({ 'data-act': 'ap-review' });
  ok(!!FakeEl.lastBlob && /军师复盘报告/.test(FakeEl.lastBlob), '复盘报告生成成功');

  // ===== 7. 结算 → 战报 → 下一交易日 =====
  st.settledDates = [];
  st.phase = 'trade';
  await fireClick({ 'data-act': 'settle' });
  const repHTML = el('report-body').innerHTML;
  ok(repHTML.length > 0, '结算战报渲染有内容');
  ok(/军师自动驾驶贡献/.test(repHTML), '战报含军师归因区块');
  ok(/出战队员战斗明细/.test(repHTML), '战报含战斗明细（原有功能未破坏）');
  ok(/公会频道战报/.test(repHTML), '战报含公会频道（原有功能未破坏）');

  await fireClick({ 'data-act': 'next-day' });
  ok(true, '「下一交易日」不抛错');
  renderNoThrow(st, '推进到下一交易日后');

  // ===== 8. 存档往返 =====
  try {
    E.saveRun(st);
    const loaded = E.loadRun();
    ok(!!loaded && loaded.members.length === st.members.length, '存档写入与读回成功');
    const migrated = E.migrateState(JSON.parse(JSON.stringify(loaded)));
    ok(!!migrated && migrated.members.every(x => x.autoPilot), '读回后自动迁移补齐 autoPilot');
    ok(!!(migrated.members[0].autoPilot.history || []).length, '读回后调仓历史仍在');
  } catch (e) { ok(false, '存档往返', e && e.message); }

  // ===== 9. 终局渲染 =====
  for (const phase of ['victory', 'defeat']) {
    const st2 = JSON.parse(JSON.stringify(st));
    st2.phase = phase;
    ctxState = st2;
    renderNoThrow(st2, phase === 'victory' ? '胜利终局' : '失败终局');
  }
  ctxState = st;

  // ===== 10. 旧存档（无 autoPilot 字段）=====
  {
    const st3 = JSON.parse(JSON.stringify(st));
    for (const mm of st3.members) delete mm.autoPilot;
    ctxState = st3;
    try { UI.render(st3); ok(true, '旧存档（无 autoPilot 字段）渲染不抛错'); }
    catch (e) { ok(false, '旧存档（无 autoPilot 字段）渲染不抛错', e && e.message); }
    E.migrateState(st3);
    try { UI.render(st3); ok(true, '旧存档迁移后渲染不抛错'); }
    catch (e) { ok(false, '旧存档迁移后渲染不抛错', e && e.message); }
    ok(st3.members.every(x => x.autoPilot && Array.isArray(x.autoPilot.history)),
      '迁移后每个队员都有 autoPilot.history');
  }

  console.log(`\n${pass} 通过, ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('全应用冒烟测试崩溃：', (e && e.stack) || e);
  process.exit(1);
});
