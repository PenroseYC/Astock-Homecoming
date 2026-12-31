/* 军师强制离场（止损/止盈）测试（node tests/autoPilotProtective.test.js）
 * 覆盖：protectiveExitCheck 纯函数、planRebalance 强制离场（目标内清仓/绕过换手/
 *       T+1 真实规则/止盈/无成本跳过/事件汇总）、normalizeRisk 新字段校验、
 *       回测每日检查（暴跌触发生效性）、engine 结算日即检（未到期也强制离场）。 */
'use strict';
const assert = require('assert');
const store = new Map();
global.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k)
};
const AP = require('../js/autoPilot.js');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('✓ ' + name); }
  else { fail++; console.log('✗ ' + name + (extra ? ' — ' + extra : '')); }
}
function near(a, b, eps) { return a != null && b != null && Math.abs(a - b) <= (eps || 1e-6); }

// ===== 1. protectiveExitCheck 纯函数 =====
{
  const sl = AP.protectiveExitCheck(10, 8, -0.15, 0);
  ok(sl.hit && sl.type === 'stopLoss' && near(sl.pnlPct, -20), '止损触发：浮亏 -20% ≤ -15%', JSON.stringify(sl));
  ok(/止损/.test(sl.reason), '止损 reason 可读：' + sl.reason);

  const tp = AP.protectiveExitCheck(10, 13.5, 0, 0.30);
  ok(tp.hit && tp.type === 'takeProfit' && near(tp.pnlPct, 35), '止盈触发：浮盈 +35% ≥ +30%', JSON.stringify(tp));
  ok(/止盈/.test(tp.reason), '止盈 reason 可读：' + tp.reason);

  const no = AP.protectiveExitCheck(10, 9, -0.15, 0.30);
  ok(!no.hit && near(no.pnlPct, -10), '浮亏 -10% 未触线不触发');

  const edge = AP.protectiveExitCheck(10, 8.5, -0.15, 0);
  ok(edge.hit, '恰好压在止损线（-15%）也触发');

  const noCost = AP.protectiveExitCheck(0, 9, -0.15, 0);
  ok(!noCost.hit, '无成本价不判定');

  const off = AP.protectiveExitCheck(10, 5, 0, 0);
  ok(!off.hit, '止损/止盈均为 0 时功能关闭（兼容旧行为）');
}

// ===== 2. planRebalance 强制离场 =====
{
  const base = {
    holdings: [{ code: '600519', qty: 1000, sellableQty: 1000 }],
    prices: { '600519': 15 },
    targetWeights: { '600519': 0.5 },        // 即使仍在目标组合内也强制清仓
    cash: 100000, nav: 1000000,
    lotSize: 100, maxPosition: 0.2, maxTurnover: 0.5, maxPositions: 8,
    costs: { '600519': 20 }, stopLoss: -0.15, takeProfit: 0
  };

  const p1 = AP.planRebalance(base);
  const slOrder = p1.orders.find(o => o.side === 'sell' && o.code === '600519');
  ok(!!slOrder && slOrder.qty === 1000, '止损标的被强制清仓（目标权重仍在也不例外）');
  ok(slOrder && slOrder.protective === true, '卖出单带 protective 标记');
  ok(slOrder && /止损/.test(slOrder.reason), '订单 reason 标注止损：' + (slOrder ? slOrder.reason : ''));
  ok(p1.protective && p1.protective.length === 1 && p1.protective[0].code === '600519', '返回 protective 事件汇总');
  ok(p1.diagnostics.some(d => d.type === 'protective'), '诊断含 protective 条目');

  // 绕过换手预算：maxTurnover = 0 时普通卖出全被卡住，止损单照常执行
  const p2 = AP.planRebalance(Object.assign({}, base, { maxTurnover: 0 }));
  const sl2 = p2.orders.find(o => o.side === 'sell' && o.code === '600519');
  ok(!!sl2 && sl2.qty === 1000, '强制离场不受单边换手上限约束（maxTurnover=0 仍清仓）');
  ok(p2.orders.every(o => o.side !== 'buy'), 'maxTurnover=0 时无资金买入');

  // T+1：当日买入部分锁定，只能卖可卖部分
  const p3 = AP.planRebalance(Object.assign({}, base, {
    holdings: [{ code: '600519', qty: 1000, sellableQty: 400 }]
  }));
  const sl3 = p3.orders.find(o => o.side === 'sell' && o.code === '600519');
  ok(!!sl3 && sl3.qty === 400, '强制离场遵守 T+1 真实规则：只卖可卖的 400 股');
  ok(p3.diagnostics.some(d => /T\+1/.test(d.reason)), '锁定部分给出 T+1 诊断');

  // 止盈触发清仓
  const p4 = AP.planRebalance(Object.assign({}, base, {
    prices: { '600519': 26 }, stopLoss: 0, takeProfit: 0.30
  }));
  const tp4 = p4.orders.find(o => o.side === 'sell' && o.code === '600519');
  ok(!!tp4 && tp4.protective && /止盈/.test(tp4.reason), '止盈触发清仓：' + (tp4 ? tp4.reason : '无'));

  // 无成本价：不判定，按调仓目标正常处理
  const p5 = AP.planRebalance(Object.assign({}, base, { costs: {} }));
  ok(!p5.orders.some(o => o.side === 'sell' && o.protective), '无成本价时不触发强制离场');
  ok(p5.diagnostics.some(d => /成本价/.test(d.reason)), '无成本价给出提示诊断');

  // 止损标的目标权重被清零：不再为它生成买单
  ok(!p1.orders.some(o => o.side === 'buy' && o.code === '600519'), '强制离场标的不会同日再被买回');
}

// ===== 3. normalizeRisk 止损/止盈字段 =====
{
  const r1 = AP.normalizeRisk({ stopLoss: -0.2, takeProfit: 0.4 });
  ok(r1.stopLoss === -0.2 && r1.takeProfit === 0.4, '合法止损/止盈原样保留');

  const r2 = AP.normalizeRisk({ stopLoss: -0.99 });
  ok(r2.stopLoss === -0.9, '止损低于 -90% 截断到下限');

  const r3 = AP.normalizeRisk({ stopLoss: 0.1 });
  ok(r3.stopLoss === 0, '止损必须是负数，正值回退为不启用');

  const r4 = AP.normalizeRisk({ takeProfit: 0.001 });
  ok(near(r4.takeProfit, 0.01, 1e-9), '止盈低于 1% 抬升到最小值');

  const r5 = AP.normalizeRisk({});
  ok(r5.stopLoss === 0 && r5.takeProfit === 0, '缺省 = 不启用（旧存档兼容，行为不变）');

  const e = AP.emptyAutoPilot();
  ok(e.risk.stopLoss === 0 && e.risk.takeProfit === 0, 'emptyAutoPilot 默认关闭止损止盈');

  const r6 = AP.normalizeRisk({ stopLoss: 'abc' });
  ok(r6.stopLoss === 0, '非数字止损回退为不启用');
}

// ===== 4. 回测：暴跌触发生效性 =====
// 先缓涨建仓，随后连续暴跌。开启止损应触发离场并显著减少回撤损失。
{
  const codes = ['600519', '000858', '601328', '600036', '601318',
                 '600030', '601166', '600887', '000333', '601888'];
  function series(code, days, ret, start) {
    const out = [];
    let p = start || 20;
    for (let i = 0; i < days; i++) {
      const d = '2026-' + String(Math.floor(i / 28) + 1).padStart(2, '0') + '-' + String((i % 28) + 1).padStart(2, '0');
      const open = p;
      const wob = 1 + Math.sin((i + code.length) / 2.5) * 0.004;
      p = p * (1 + ret) * wob;
      out.push({
        date: d,
        open: Number(open.toFixed(4)), close: Number(p.toFixed(4)),
        high: Number((Math.max(open, p) * 1.004).toFixed(4)),
        low: Number((Math.min(open, p) * 0.996).toFixed(4)),
        volume: 1000 + i * 10
      });
    }
    return out;
  }
  const UP_DAYS = 70, CRASH_DAYS = 25, TOTAL = UP_DAYS + CRASH_DAYS;
  function makeCrashPanel() {
    const panel = {};
    codes.forEach((c, i) => {
      const up = series(c, UP_DAYS, 0.006 - i * 0.0004, 20 + i);
      const crash = series(c + 'x', CRASH_DAYS, -0.045, up[up.length - 1].close)
        .map(k => (k.date = shiftDate(k.date, UP_DAYS), k));
      panel[c] = up.concat(crash);
    });
    return panel;
  }
  // series 内部用 i 生成日期，第二段要接在第一段日期之后：整体重排日期
  function shiftDate(d, offset) {
    const m = /^2026-(\d{2})-(\d{2})$/.exec(d);
    const idx = (Number(m[1]) - 1) * 28 + Number(m[2]) - 1 + offset;
    return '2026-' + String(Math.floor(idx / 28) + 1).padStart(2, '0') + '-' + String((idx % 28) + 1).padStart(2, '0');
  }
  const panel = makeCrashPanel();

  const common = { warmup: 40, windowBars: 70, maxPositions: 5, initial: 1000000 };
  const off = AP.autoPilotBacktest('momentum', panel, Object.assign({}, common, { stopLoss: 0, takeProfit: 0 }));
  const on = AP.autoPilotBacktest('momentum', panel, Object.assign({}, common, { stopLoss: -0.15, takeProfit: 0 }));

  ok(off.ok && on.ok, '两个回测均可运行', (off.reason || '') + (on.reason || ''));
  ok(on.stats.stopLossCount > 0, '开启止损后暴跌段触发止损卖出 ' + on.stats.stopLossCount + ' 次');
  ok(on.protectiveEvents.length === on.stats.protectiveSells, 'protectiveEvents 与统计一致');
  ok(on.protectiveEvents.every(x => x.type === 'stopLoss' && /止损/.test(x.reason)), '事件类型与 reason 正确');
  ok(on.stats.protectiveSells === 0 || off.stats.protectiveSells === 0, '关闭止损时不产生强制离场事件');
  ok(on.stats.finalNav > off.stats.finalNav,
    '止损开启时最终净值优于不开启（' + on.stats.finalNav.toFixed(3) + ' vs ' + off.stats.finalNav.toFixed(3) + '）');
  ok(on.stats.maxDrawdown <= off.stats.maxDrawdown + 0.5,
    '止损开启时最大回撤不劣于不开启（' + on.stats.maxDrawdown.toFixed(1) + '% vs ' + off.stats.maxDrawdown.toFixed(1) + '%）');
}

// ===== 5. engine 集成：未到调仓日也强制离场 =====
{
  const E = require('../js/engine.js');
  const M = require('../js/market.js');
  const D = require('../js/data.js');
  const C = D.CONFIG;

  const st = E.createGame({ chapter: 1, mode: 'demo' });
  st.phase = 'trade';
  st.snapshot = M.generateDemoSnapshot(0);
  st.activeBosses = ['sse', 'star'];
  st.bosses = {};
  st.sectorBossOfWeek = null;
  st.sectorBosses = {};
  if (st.renown < C.recruitCost) st.renown += C.recruitCost * 3;
  const r = E.createMember(st, { name: '止损员', classId: D.CLASSES[0].id });
  const m = r.member;

  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'momentum' });
  const codes = E.autoPilotUniverse(st, 12);
  const panel = {};
  codes.forEach((code, idx) => {
    const ks = [];
    let p = 20 + idx;
    for (let i = 0; i < 90; i++) {
      const wobble = 1 + Math.sin(i / 2.5) * 0.004;
      ks.push({
        date: '2026-' + String(Math.floor(i / 28) + 1).padStart(2, '0') + '-' + String((i % 28) + 1).padStart(2, '0'),
        open: p, close: p, high: p + 0.1, low: p - 0.1, volume: 1000 + i * 10
      });
      p *= (1 + 0.008 - idx * 0.001) * wobble;
    }
    panel[code] = ks;
  });

  const built0 = E.executeAutoPilot(st, m.id, panel, { force: true });
  assert.ok(built0.ok, built0.msg);
  assert.ok(m.lots.length > 0, '建仓后应有持仓');

  // 模拟「昨日买入」：改 buyDate 使 T+1 可卖；再抬高成本制造 -25% 浮亏
  const held = m.lots[0];
  held.buyDate = '2020-01-01';
  const livePrice = st.snapshot.stocks[held.code].price;
  held.cost = livePrice / 0.75;              // 浮亏 ≈ -25%

  E.setAutoPilot(st, m.id, { risk: { stopLoss: -0.15 } });

  // 未到调仓日：把 lastRebalanceDay 设为当前结算数
  m.autoPilot.lastRebalanceDay = st.settledCount;

  const built = E.buildAutoPilotPlan(st, m.id, panel);
  ok(built.ok === true, '未到调仓日但触发止损 → 不再跳过（结算日即检）', built.msg || '');
  ok(built.report && built.report.protective && built.report.protective.some(x => x.code === held.code),
    '说明书 protective 列表含触发标的');
  const slOrd = built.plan.orders.find(o => o.side === 'sell' && o.code === held.code && o.protective);
  ok(!!slOrd, '计划中包含止损卖出单');
  ok(built.report.risk.stopLoss === -0.15, '说明书记录止损线配置');

  // 真实执行：持仓应被卖出
  const qtyBefore = held.qty;
  const res = E.executeAutoPilot(st, m.id, panel);
  ok(res.ok === true, '执行成功', res.msg || '');
  const after = m.lots.filter(l => l.code === held.code).reduce((s, l) => s + l.qty, 0);
  ok(after < qtyBefore, '执行后止损标的持仓减少（' + qtyBefore + ' → ' + after + '）');
  const hitTrade = st.trades.filter(t => t.code === held.code && t.side === 'sell');
  ok(hitTrade.length > 0, '交易流水含止损卖出记录');
}

// ===== 6. 事后表现打分（scoreRebalanceEntry 纯函数）=====
{
  const mk = (dayIndex, nav, scores) => ({ dayIndex, nav, scores });

  const a = AP.scoreRebalanceEntry(mk(10, 100), 103, 15);
  ok(near(a.d5, 3) && a.d10 == null && a.d20 == null, 'd5 到期：+3%，d10/d20 未到期', JSON.stringify(a));

  const b = AP.scoreRebalanceEntry(mk(10, 100, { d5: 3, d10: null, d20: null }), 105, 20);
  ok(near(b.d5, 3, 1e-6) && near(b.d10, 5, 1e-6) && b.d20 == null,
    'd10 边界：settledCount 恰好 = dayIndex+10 命中，已固化 d5 不受影响');

  const c = AP.scoreRebalanceEntry(mk(10, 100), 120, 30);
  ok(near(c.d20, 20, 1e-6), 'd20 到期固化');

  const locked = AP.scoreRebalanceEntry(mk(10, 100, { d5: 3, d10: null, d20: null }), 999, 12);
  ok(near(locked.d5, 3, 1e-6) && locked.d10 == null && locked.d20 == null,
    '已固化的分数不随当前净值漂移（窗口未到不补算）');

  const future = AP.scoreRebalanceEntry(mk(100, 100), 103, 15);
  ok(future.d5 == null && future.d10 == null && future.d20 == null, 'dayIndex 在未来（周目重开）不打分');

  const bad = AP.scoreRebalanceEntry(mk(5, 0), 103, 100);
  ok(bad.d5 == null, '无有效净值锚点不打分');
}

// ===== 7. engine 集成：结算固化 d5/d10/d20 分数 =====
{
  const E = require('../js/engine.js');
  const M = require('../js/market.js');
  const D = require('../js/data.js');
  const C = D.CONFIG;

  const st = E.createGame({ chapter: 1, mode: 'demo' });
  st.phase = 'trade';
  st.snapshot = M.generateDemoSnapshot(0);
  st.activeBosses = ['sse', 'star'];
  st.bosses = {};
  st.sectorBossOfWeek = null;
  st.sectorBosses = {};
  if (st.renown < C.recruitCost) st.renown += C.recruitCost * 3;
  const r = E.createMember(st, { name: '打分员', classId: D.CLASSES[0].id });
  const m = r.member;
  m.active = true;

  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'momentum' });
  const codes = E.autoPilotUniverse(st, 12);
  const panel = {};
  codes.forEach((code, idx) => {
    const ks = [];
    let p = 20 + idx;
    for (let i = 0; i < 90; i++) {
      const wobble = 1 + Math.sin(i / 2.5) * 0.004;
      ks.push({
        date: '2026-' + String(Math.floor(i / 28) + 1).padStart(2, '0') + '-' + String((i % 28) + 1).padStart(2, '0'),
        open: p, close: p, high: p + 0.1, low: p - 0.1, volume: 1000 + i * 10
      });
      p *= (1 + 0.008 - idx * 0.001) * wobble;
    }
    panel[code] = ks;
  });

  const built = E.executeAutoPilot(st, m.id, panel, { force: true });
  assert.ok(built.ok, built.msg);
  const h0 = m.autoPilot.history[0];
  ok(h0 && h0.dayIndex === st.settledCount && Number(h0.nav) > 0,
    '调仓日志锚点齐备（dayIndex=' + h0.dayIndex + '，nav=' + h0.nav.toFixed(0) + '）');
  ok(!h0.scores || (h0.scores.d5 == null && h0.scores.d10 == null && h0.scores.d20 == null),
    '调仓当天无事后分数');

  // 连续结算 20 个交易日（每轮绕过周目 phase 限制直接驱动）
  let okAll = true, lastMsg = '';
  for (let i = 1; i <= 20; i++) {
    st.snapshot = M.generateDemoSnapshot(i);
    st.phase = 'trade';
    const sr = E.settleDay(st);
    if (!sr.ok) { okAll = false; lastMsg = '第 ' + i + ' 日结算失败：' + sr.msg; break; }
  }
  ok(okAll, '连续结算 20 个交易日', lastMsg);

  const s0 = h0.scores || {};
  ok(s0.d5 != null, '第 5 个结算日固化 d5：' + (s0.d5 == null ? '未固化' : (s0.d5 >= 0 ? '+' : '') + s0.d5 + '%'));
  ok(s0.d10 != null, '第 10 个结算日固化 d10');
  ok(s0.d20 != null, '第 20 个结算日固化 d20');
  ok(h0.d5 === undefined && h0.d10 === undefined, '分数挂在 scores 子对象，不污染日志顶层字段');
}

console.log('');
console.log(pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
