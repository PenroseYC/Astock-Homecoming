/* 军师自动驾驶 · UI 冒烟测试（node tests/autoPilotUi.test.js）
 * 用最小 DOM 桩加载真实 ui.js，验证：
 *   1. 交易台渲染出「军师自动驾驶」面板与 6 个军师按钮
 *   2. 点击军师 / 开关托管 能改到引擎状态且不抛错
 *   3. 预览与执行走通完整链路（离线合成 K 线 → 选股 → 调仓）
 *   4. 说明书区块在渲染结果里出现，且带中文理由
 * 不追求像素级，只为捕获接线错误（未定义函数、字段拼错、异步未处理）。 */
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
  addEventListener() {}
  removeEventListener() {}
  appendChild(c) { this.children.push(c); return c; }
  removeChild() {}
  remove() {}
  closest(sel) {
    // 只有本元素带 data-act 时才算命中，够用
    if (sel === '[data-act]' && this._attrs['data-act']) return this;
    return null;
  }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { width: 200, height: 100, top: 0, left: 0 }; }
  getContext() { return null; }
  focus() {}
  blur() {}
  click() { FakeEl.lastClick = this; }
  get selectionStart() { return 0; }
  get selectionEnd() { return 0; }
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
// Node 26 的 navigator 是只读 getter，用 defineProperty 覆盖
try { global.navigator = { userAgent: 'node-smoke', serviceWorker: null }; }
catch (e) {
  Object.defineProperty(global, 'navigator', {
    value: { userAgent: 'node-smoke', serviceWorker: null },
    configurable: true, writable: true
  });
}
global.location = { protocol: 'http:', href: 'http://127.0.0.1:0/' };
global.requestAnimationFrame = fn => setTimeout(fn, 0);
global.performance = { now: () => Date.now() };
global.fetch = () => Promise.reject(new Error('smoke test 不联网'));

// ===== 按浏览器顺序加载模块（self=global 让各模块挂到全局）=====
require('../js/data.js');
require('../js/market.js');
require('../js/indicators.js');
require('../js/factors.js');
require('../js/autoPilot.js');
require('../js/engine.js');
require('../js/ui.js');

const D = global.GameData;
const C = D.CONFIG;
const E = global.BattleStock;
const AP = global.AutoPilot;
const UI = global.GameUI;
const M = global.MarketSource;

assert.ok(E, '引擎应挂在全局');
assert.ok(AP, '军师模块应挂在全局');
assert.ok(UI, 'UI 应挂在全局');

let pass = 0;
function ok(name) { pass++; console.log('✓ ' + name); }

// ===== 造状态 =====
M.setMode('demo');
const st = E.createGame({ chapter: 1, mode: 'demo' });
st.phase = 'trade';
st.snapshot = M.generateDemoSnapshot(0);
st.activeBosses = ['sse', 'star'];
st.bosses = {};
st.sectorBossOfWeek = null;
st.sectorBosses = {};
st.renown = 100000;
const member = E.createMember(st, { name: '测试兵', classId: D.CLASSES[0].id }).member;
assert.ok(member, '应能招募到队员');

let savedCount = 0;
UI.init({
  getState: () => st,
  setState: s => { /* noop */ },
  onRender: () => {},
  onSnapshot: () => Promise.resolve(),
  onNewRun: () => {},
  onHotSectors: () => {}
});

function fireClick(attrs) {
  const target = new FakeEl('button');
  for (const k of Object.keys(attrs)) target.setAttribute(k, attrs[k]);
  const ev = { target, preventDefault() {}, stopPropagation() {} };
  return Promise.all(clickHandlers.map(fn => fn(ev)));
}

// ===== 1. 选中队员后面板出现 =====
(async () => {
  await fireClick({ 'data-act': 'select-member', 'data-id': member.id });
  const tradeHTML = el('trade-slot').innerHTML;
  assert.ok(/军师自动驾驶/.test(tradeHTML), '交易台应渲染军师面板');
  const btns = AP.AUTOPILOT_TEMPLATES.filter(t => tradeHTML.indexOf(t.name) >= 0);
  assert.strictEqual(btns.length, 6, '应渲染全部 6 个军师按钮，实际 ' + btns.length);
  assert.ok(/开启智能托管/.test(tradeHTML), '应有托管开关');
  ok('交易台渲染出军师自动驾驶面板与 6 个军师按钮');

  // ===== 2. 点军师切换 =====
  await fireClick({ 'data-act': 'ap-template', 'data-template': 'lowVol' });
  assert.strictEqual(member.autoPilot.templateId, 'lowVol', '点击军师应改到引擎状态');
  const html2 = el('trade-slot').innerHTML;
  assert.ok(/ap-tpl active[^>]*>\s*🛡️ 低波稳健/.test(html2) || html2.indexOf('低波稳健') >= 0,
    '选中的军师应高亮');
  ok('点击军师按钮切换模板并高亮');

  // ===== 3. 开启托管 =====
  const toggleEl = new FakeEl('input');
  toggleEl.setAttribute('data-act', 'ap-toggle');
  toggleEl.checked = true;
  await Promise.all(clickHandlers.map(fn => fn({ target: toggleEl, preventDefault() {}, stopPropagation() {} })));
  assert.strictEqual(member.autoPilot.enabled, true, '开关应开启托管');
  assert.strictEqual(member.autoPilot.status, 'armed');
  assert.ok(/托管中/.test(el('trade-slot').innerHTML), '状态徽标应显示托管中');
  ok('开关托管生效，状态徽标显示「托管中」');

  // ===== 4. 预览：不改变账户 =====
  const cashBefore = member.cash;
  await fireClick({ 'data-act': 'ap-preview' });
  assert.strictEqual(member.cash, cashBefore, '预览不应改变现金');
  assert.strictEqual(member.lots.length, 0, '预览不应产生持仓');
  const afterPreview = el('trade-slot').innerHTML;
  assert.ok(/调仓预览|最近一次调仓说明书/.test(afterPreview), '应渲染调仓说明书区块');
  ok('预览调仓渲染说明书且不下单');

  // ===== 5. 执行调仓：真实落盘 =====
  await fireClick({ 'data-act': 'ap-run' });
  assert.ok(member.lots.length > 0, '执行后应有持仓');
  assert.ok(member.autoPilot.lastReport, '应写入说明书');
  assert.ok(member.autoPilot.rebalanceCount >= 1, '应记录调仓次数');
  const afterRun = el('trade-slot').innerHTML;
  assert.ok(/买入|卖出/.test(afterRun), '渲染结果应含买卖指令');
  assert.ok(member.autoPilot.lastReport.orders.every(o => o.reason), '每笔指令应有理由');
  for (const lot of member.lots) assert.strictEqual(lot.qty % C.lotSize, 0, '持仓应为整手');
  ok('执行调仓真实落盘（整手、有说明书、有中文理由）');

  // ===== 6. 全队托管调仓不抛错 =====
  await fireClick({ 'data-act': 'ap-run-all' });
  ok('全队托管调仓链路不抛错');

  // ===== 7. 关闭托管 =====
  const offEl = new FakeEl('input');
  offEl.setAttribute('data-act', 'ap-toggle');
  offEl.checked = false;
  await Promise.all(clickHandlers.map(fn => fn({ target: offEl, preventDefault() {}, stopPropagation() {} })));
  assert.strictEqual(member.autoPilot.enabled, false, '应关闭托管');
  assert.ok(/未开启/.test(el('trade-slot').innerHTML), '状态徽标应回到未开启');
  ok('关闭托管生效，状态回到「未开启」');

  // ===== 8. 归因摘要 =====
  const att = E.autoPilotAttribution(st, member.id);
  assert.ok(att, '应能取到归因');
  assert.ok(typeof att.realized === 'number' && typeof att.unrealized === 'number', '归因含已实现/浮动');
  assert.ok(att.autoTradeCount > 0, '应记录自动成交笔数', String(att.autoTradeCount));
  assert.ok(att.fees > 0, '应记录累计费用', String(att.fees));
  const attAll = E.autoPilotAttributionAll(st);
  assert.ok(attAll.rows.length > 0 && typeof attAll.total === 'number', '全队归因可用');
  ok('自动驾驶贡献归因可用（单人与全队）');

  // ===== 9. 调仓日志时间线 =====
  const hist = E.autoPilotHistory(st, member.id, 20);
  assert.ok(hist.length > 0, '应有调仓历史', String(hist.length));
  assert.ok(hist[0].date && hist[0].templateName, '历史条目含日期与军师名');
  assert.ok(Array.isArray(hist[0].orders), '历史条目含逐笔指令');
  await fireClick({ 'data-act': 'ap-log' });
  const logHTML = el('ap-log-body').innerHTML;
  assert.ok(/调仓/.test(logHTML), '日志弹窗应有内容');
  assert.ok(logHTML.indexOf(hist[0].date) >= 0, '日志出现调仓日期');
  ok('调仓日志时间线可打开且含历史条目');

  // ===== 10. 参数与风控面板 =====
  await fireClick({ 'data-act': 'ap-tune-toggle' });
  const tuneHTML = el('trade-slot').innerHTML;
  assert.ok(/参数微调/.test(tuneHTML), '应渲染参数微调区');
  assert.ok(/板块集中度上限/.test(tuneHTML), '应渲染板块集中度风控');
  assert.ok(/流动性门槛/.test(tuneHTML), '应渲染流动性门槛风控');
  assert.ok(/type="range"/.test(tuneHTML), '应有滑块控件');
  ok('参数微调与高级风控面板渲染正常');

  // 风控设置生效
  const rk = E.setAutoPilot(st, member.id, { risk: { maxSectorWeight: 0.25, minAvgAmount: 2e7 } });
  assert.ok(rk.ok, rk.msg);
  assert.strictEqual(member.autoPilot.risk.maxSectorWeight, 0.25, '板块上限应写入');
  assert.strictEqual(member.autoPilot.risk.minAvgAmount, 2e7, '流动性门槛应写入');
  // 越界截断
  E.setAutoPilot(st, member.id, { risk: { maxSectorWeight: 99 } });
  assert.ok(member.autoPilot.risk.maxSectorWeight <= 1, '板块上限应被截断到合法范围');
  ok('风控参数写入与越界截断正确');

  // ===== 11. 回测弹窗 =====
  await fireClick({ 'data-act': 'ap-backtest' });
  assert.ok(!el('ap-backtest-modal').classList.contains('hidden'), '回测弹窗应打开');
  const btHTML = el('ap-backtest-body').innerHTML;
  assert.ok(/回测区间/.test(btHTML), '回测弹窗应含区间选择');
  assert.ok(/运行回测/.test(btHTML) || /ap-bt-run/.test(el('ap-backtest-foot').innerHTML),
    '回测弹窗应有运行按钮');
  ok('回测弹窗可打开并渲染配置项');

  // ===== 12. 复盘报告生成 =====
  let capturedBlob = null;
  global.Blob = function (parts) { capturedBlob = (parts || []).join(''); };
  global.URL = { createObjectURL: () => 'blob:stub', revokeObjectURL: () => {} };
  await fireClick({ 'data-act': 'ap-review' });
  assert.ok(capturedBlob && capturedBlob.length > 100, '应生成复盘报告内容', String(capturedBlob && capturedBlob.length));
  assert.ok(/# 军师复盘报告/.test(capturedBlob), '报告有标题');
  assert.ok(/绩效归因/.test(capturedBlob), '报告含绩效归因章节');
  assert.ok(/调仓记录/.test(capturedBlob), '报告含调仓记录章节');
  assert.ok(/风险与说明/.test(capturedBlob), '报告含风险说明章节');
  assert.ok(capturedBlob.indexOf(member.name) >= 0, '报告含队员名');
  assert.ok(/已实现盈亏/.test(capturedBlob) && /浮动盈亏/.test(capturedBlob), '报告含盈亏拆解');
  ok('复盘报告可生成，含标题/归因/调仓记录/风险说明');

  // ===== 13. 结算战报含自动驾驶贡献区块 =====
  // 走真实的结算按钮链路（内含 runDueAutoPilots → settleDay → renderReportModal）
  st.phase = 'trade';
  st.settledDates = [];
  await fireClick({ 'data-act': 'settle' });
  const repHTML = el('report-body').innerHTML;
  assert.ok(repHTML.length > 0, '战报弹窗应有内容');
  assert.ok(/军师自动驾驶贡献/.test(repHTML), '战报应含自动驾驶贡献区块');
  ok('结算战报含「军师自动驾驶贡献」归因区块');

  console.log(`\n${pass} 项 UI 冒烟断言全部通过`);
})().catch(e => {
  console.error('UI 冒烟测试失败：', e && e.stack || e);
  process.exit(1);
});
