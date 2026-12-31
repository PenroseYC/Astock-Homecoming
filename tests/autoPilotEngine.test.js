/* 军师自动驾驶 × 规则引擎集成测试（node tests/autoPilotEngine.test.js）
 * 验证：开关/换军师/微调、股票池筛选、计划生成、真实落盘（T+1/佣金/持仓上限）、
 *       说明书结构、清盘暂停、调仓时点、多队员批量执行、旧存档迁移。 */
'use strict';
const assert = require('assert');
const store = new Map();
global.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k)
};
const E = require('../js/engine.js');
const AP = require('../js/autoPilot.js');
const M = require('../js/market.js');
const D = require('../js/data.js');
const C = D.CONFIG;

let pass = 0;
function ok(name) { pass++; console.log('✓ ' + name); }

function makeState() {
  const st = E.createGame({ chapter: 1, mode: 'demo' });
  st.phase = 'trade';
  st.snapshot = M.generateDemoSnapshot(0);
  st.activeBosses = ['sse', 'star'];
  st.bosses = {};
  st.sectorBossOfWeek = null;
  st.sectorBosses = {};
  return st;
}
function recruit(st, name, classId) {
  if (st.renown < C.recruitCost) st.renown += C.recruitCost * 3;
  const r = E.createMember(st, { name, classId });
  assert.ok(r.ok, r.msg);
  return r.member;
}
// 为面板里每个标的生成 90 根差异化 K 线（避免等比序列波动率为 0）
function makePanel(codes) {
  const panel = {};
  codes.forEach((code, idx) => {
    const rate = 0.009 - idx * 0.0012;
    const ks = [];
    let p = 20 + idx;
    for (let i = 0; i < 90; i++) {
      const wobble = 1 + Math.sin(i / 2.5) * 0.004;
      ks.push({
        date: '2026-01-' + String((i % 28) + 1).padStart(2, '0'),
        open: p, close: p,
        high: p + 0.1, low: p - 0.1, volume: 1000 + i * 10
      });
      p *= (1 + rate) * wobble;
    }
    panel[code] = ks;
  });
  return panel;
}

// ===== 1. 新建游戏的队员自带关闭的自动驾驶配置 =====
{
  const st = makeState();
  const m = recruit(st, '测试员', D.CLASSES[0].id);
  assert.ok(m.autoPilot, '新队员应自动带 autoPilot 字段');
  assert.strictEqual(m.autoPilot.enabled, false);
  assert.strictEqual(m.autoPilot.lastRebalanceDay, -1);
  ok('新队员默认关闭智能托管，字段齐备');
}

// ===== 2. 开通 / 换军师 / 关闭 =====
{
  const st = makeState();
  const m = recruit(st, '司机甲', D.CLASSES[0].id);

  const r1 = E.setAutoPilot(st, m.id, { enabled: true });
  assert.ok(r1.ok, r1.msg);
  assert.strictEqual(m.autoPilot.enabled, true);
  assert.strictEqual(m.autoPilot.templateId, 'momentum', '未指定军师时默认动量');
  assert.strictEqual(m.autoPilot.status, 'armed');

  const r2 = E.setAutoPilot(st, m.id, { templateId: 'lowVol' });
  assert.ok(r2.ok, r2.msg);
  assert.strictEqual(m.autoPilot.templateId, 'lowVol');

  const r3 = E.setAutoPilot(st, m.id, { templateId: 'no_such' });
  assert.strictEqual(r3.ok, false, '未知模板必须被拒绝');

  const r4 = E.setAutoPilot(st, m.id, { enabled: false });
  assert.ok(r4.ok);
  assert.strictEqual(m.autoPilot.enabled, false);
  assert.strictEqual(m.autoPilot.status, 'idle');
  ok('军师开通 / 改派 / 关闭均生效，未知模板被拒绝（且军师免费、不扣声望）');
}

// ===== 3. 军师免费：开通与调仓都不消耗声望 =====
{
  const st = makeState();
  const m = recruit(st, '白嫖侠', D.CLASSES[0].id);
  const renownBefore = st.renown;
  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'momentum' });
  assert.strictEqual(st.renown, renownBefore, '开通军师不应扣声望');

  const codes = E.autoPilotUniverse(st, 12);
  const panel = makePanel(codes);
  st.settledDates = [];
  E.executeAutoPilot(st, m.id, panel, { force: true });
  assert.strictEqual(st.renown, renownBefore, '调仓不应扣声望（无顾问费）');
  ok('军师为免费基础功能：开通与调仓均不消耗声望');
}

// ===== 4. 股票池筛选（剔除无行情与 ST）=====
{
  const st = makeState();
  const codes = E.autoPilotUniverse(st, 20);
  assert.ok(codes.length > 0, '股票池不应为空');
  assert.ok(codes.length <= 20, '受 limit 约束');
  let bad = null;
  for (const c of codes) {
    const q = st.snapshot.stocks[c];
    if (!q || !q.price) bad = c;
    if (/ST|退/i.test(String(q.name || ''))) bad = c;
  }
  assert.strictEqual(bad, null, '股票池不应含无行情或 ST 标的');
  const uniq = new Set(codes);
  assert.strictEqual(uniq.size, codes.length, '代码应去重');
  ok('军师股票池：有行情、非 ST、去重、受 limit 约束');
}

// ===== 5. 生成调仓计划（不落盘）=====
{
  const st = makeState();
  const m = recruit(st, '规划师', D.CLASSES[0].id);
  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'momentum' });
  const codes = E.autoPilotUniverse(st, 15);
  const panel = makePanel(codes);

  const cashBefore = m.cash;
  const lotsBefore = m.lots.length;
  const built = E.buildAutoPilotPlan(st, m.id, panel, { force: true });
  assert.ok(built.ok, built.msg);
  assert.strictEqual(m.cash, cashBefore, '预览不应改动现金');
  assert.strictEqual(m.lots.length, lotsBefore, '预览不应改动持仓');
  assert.ok(built.report.orders.length > 0, '应生成调仓指令');
  assert.ok(built.report.selected.length > 0, '应有入选标的');
  assert.ok(built.report.factorSnapshot, '应带因子快照');
  assert.ok(built.report.templateName, '应带军师名称');
  ok('调仓计划可预览且不改变账户状态');
}

// ===== 6. 执行调仓：真实落盘并符合交易规则 =====
{
  const st = makeState();
  const m = recruit(st, '执行者', D.CLASSES[0].id);
  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'momentum' });
  const codes = E.autoPilotUniverse(st, 15);
  const panel = makePanel(codes);

  const tradesBefore = st.trades.length;
  const res = E.executeAutoPilot(st, m.id, panel, { force: true });
  assert.ok(res.ok, res.msg);

  assert.ok(m.lots.length > 0, '执行后应有持仓');
  assert.ok(m.cash >= 0, '现金不应为负');
  assert.ok(st.trades.length > tradesBefore, '交易流水应增加');
  // 持仓只数上限
  assert.ok(m.lots.length <= C.maxPositions, '持仓只数不得超过上限 ' + C.maxPositions);
  // 全部为整手
  for (const lot of m.lots) assert.strictEqual(lot.qty % C.lotSize, 0, '持仓应为整手');
  // 现金 + 持仓成本 ≈ 初始资金 - 手续费
  const costValue = m.lots.reduce((s, l) => s + l.cost * l.qty, 0);
  const total = m.cash + costValue;
  assert.ok(total <= C.capitalPerMember + 1, '总资产不应凭空增加');
  assert.ok(total > C.capitalPerMember * 0.9, '建仓应基本用足资金，实际 ' + total.toFixed(0));
  // 说明书写入存档
  assert.ok(m.autoPilot.lastReport, '说明书应落盘');
  assert.strictEqual(m.autoPilot.lastRebalanceDate, st.snapshot.tradeDate);
  assert.ok(m.autoPilot.rebalanceCount >= 1);
  assert.ok(m.autoPilot.totalTrades >= 1);
  ok('执行调仓真实落盘：整手、不超持仓上限、资金不被凭空放大、说明书写入存档');
}

// ===== 7. T+1：同一天不能把刚买的卖掉 =====
{
  const st = makeState();
  const m = recruit(st, 'T加一', D.CLASSES[0].id);
  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'momentum' });
  const codes = E.autoPilotUniverse(st, 15);
  const panel = makePanel(codes);
  E.executeAutoPilot(st, m.id, panel, { force: true });
  const held = m.lots.map(l => l.code);
  assert.ok(held.length > 0);

  // 当天再调仓：军师改为完全相反的模板，应当无法卖出当日买入的持仓
  E.setAutoPilot(st, m.id, { templateId: 'meanReversion' });
  const res2 = E.executeAutoPilot(st, m.id, panel, { force: true });
  assert.ok(res2.ok, res2.msg);
  const lockedDiag = res2.report.diagnostics.some(d => d.type === 'locked');
  assert.ok(lockedDiag, 'T+1 锁定时应给出 locked 诊断');
  ok('执行调仓遵守 A 股 T+1：当日买入当日不可卖，并如实提示');
}

// ===== 8. 清盘线：净值过低时暂停托管 =====
{
  const st = makeState();
  const m = recruit(st, '危险者', D.CLASSES[0].id);
  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'momentum' });
  // 人为砸穿净值
  m.cash = C.capitalPerMember * 0.5;
  m.lots = [];
  const codes = E.autoPilotUniverse(st, 10);
  const panel = makePanel(codes);
  const res = E.executeAutoPilot(st, m.id, panel, { force: true });
  assert.strictEqual(res.ok, false, '跌破清盘线应拒绝调仓');
  assert.ok(/清盘线/.test(res.msg), '提示应说明清盘线，实际：' + res.msg);
  assert.strictEqual(m.autoPilot.status, 'paused');
  ok('净值跌破清盘线时自动暂停托管并给出原因');
}

// ===== 9. 未开启 / 未选军师 / 未到调仓日 =====
{
  const st = makeState();
  const m = recruit(st, '懒汉', D.CLASSES[0].id);
  const codes = E.autoPilotUniverse(st, 10);
  const panel = makePanel(codes);

  const r1 = E.executeAutoPilot(st, m.id, panel, { force: true });
  assert.strictEqual(r1.ok, false);
  assert.ok(/未启用/.test(r1.msg), r1.msg);

  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'momentum' });
  st.settledCount = 0;
  m.autoPilot.lastRebalanceDay = 0;
  const r2 = E.executeAutoPilot(st, m.id, panel, {});
  assert.strictEqual(r2.ok, false);
  assert.ok(r2.skipped === true, '周调仓未到日子应 skipped');
  assert.ok(/未到调仓日/.test(r2.msg), r2.msg);

  st.settledCount = 5;
  const r3 = E.executeAutoPilot(st, m.id, panel, {});
  assert.ok(r3.ok, '满 5 个交易日应可调仓：' + r3.msg);
  ok('未开启 / 未到调仓日的拦截正确，到期后可调仓');
}

// ===== 10. 结算日当天不可调仓 =====
{
  const st = makeState();
  const m = recruit(st, '结算哥', D.CLASSES[0].id);
  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'momentum' });
  st.settledDates = [st.snapshot.tradeDate];
  const codes = E.autoPilotUniverse(st, 10);
  const panel = makePanel(codes);
  const res = E.executeAutoPilot(st, m.id, panel, { force: true });
  assert.strictEqual(res.ok, false);
  assert.ok(/已结算/.test(res.msg), res.msg);
  st.settledDates = [];
  ok('已结算的交易日拒绝调仓（防重复刷单）');
}

// ===== 11. 多队员批量执行 =====
{
  const st = makeState();
  const a = recruit(st, '甲', D.CLASSES[0].id);
  const b = recruit(st, '乙', D.CLASSES[1].id);
  const c = recruit(st, '丙', D.CLASSES[2].id);
  E.setAutoPilot(st, a.id, { enabled: true, templateId: 'momentum' });
  E.setAutoPilot(st, c.id, { enabled: true, templateId: 'lowVol' });
  // b 不开启
  const codes = E.autoPilotUniverse(st, 12);
  const panel = makePanel(codes);
  const res = E.runAutoPilots(st, panel, { force: true });
  assert.strictEqual(res.total, 2, '只处理已开启的队员');
  assert.strictEqual(res.ran, 2);
  assert.ok(a.lots.length > 0 && c.lots.length > 0, '两名托管队员都应有持仓');
  assert.strictEqual(b.lots.length, 0, '未开启队员不应被交易');
  ok('批量执行只作用于已开启托管的队员');
}

// ===== 12. 因子不足时明确失败，不乱买 =====
{
  const st = makeState();
  const m = recruit(st, '短数据', D.CLASSES[0].id);
  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'momentum' });
  const codes = E.autoPilotUniverse(st, 5);
  assert.ok(codes.length > 0, '股票池不应为空');
  const shortPanel = {};
  for (const code of codes) shortPanel[code] = [];   // 全部标的 K 线为空 → 因子全 null
  const res = E.executeAutoPilot(st, m.id, shortPanel, { force: true });
  assert.strictEqual(res.ok, false, '数据不足时不应交易');
  assert.strictEqual(m.lots.length, 0, '不应产生任何买入');
  ok('K 线缺失时明确失败并且不产生乱买');
}

// ===== 13. 状态摘要供 UI 使用 =====
{
  const st = makeState();
  const m = recruit(st, '摘要员', D.CLASSES[0].id);
  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'multiFactor' });
  const s = E.autoPilotStatus(st, m.id);
  assert.ok(s.ok);
  assert.strictEqual(s.enabled, true);
  assert.strictEqual(s.templateId, 'multiFactor');
  assert.ok(s.templateName.length > 0);
  assert.ok(s.freqLabel.length > 0);
  assert.ok(s.topN > 0);
  assert.ok(typeof s.totalTrades === 'number');
  ok('状态摘要字段齐备（供队员面板渲染）');
}

// ===== 14. 调仓参数微调：±20% 截断并回报 =====
{
  const st = makeState();
  const m = recruit(st, '调参人', D.CLASSES[0].id);
  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'momentum' });
  const r = E.setAutoPilot(st, m.id, { customParams: { topN: 99 } });
  assert.ok(r.ok, r.msg);
  assert.ok(Array.isArray(r.rejected) && r.rejected.length > 0, '超范围应回报 rejected');
  assert.ok(r.effective && r.effective.topN === 12, '实际生效值应为 12，实际 ' + (r.effective && r.effective.topN));

  const r2 = E.setAutoPilot(st, m.id, { customParams: { rebalanceFreq: 'daily' } });
  assert.ok(r2.rejected.some(x => x.field === 'rebalanceFreq'), '不允许改核心逻辑字段');
  ok('参数微调限制在 ±20% 且拒绝改动核心逻辑');
}

// ===== 15. 旧存档迁移补齐 autoPilot =====
{
  const st = makeState();
  const m = recruit(st, '老档员', D.CLASSES[0].id);
  delete m.autoPilot;
  delete m.autoPilot;
  E.migrateState(st);
  assert.ok(m.autoPilot, '迁移后应补齐 autoPilot');
  assert.strictEqual(m.autoPilot.enabled, false, '迁移后默认关闭');
  assert.strictEqual(m.autoPilot.lastRebalanceDay, -1);
  assert.ok(Array.isArray(m.autoPilot.myTemplates));

  // 迁移幂等：再跑一次不应破坏已有配置
  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'value' });
  E.migrateState(st);
  assert.strictEqual(m.autoPilot.enabled, true, '迁移不应关闭已开启的托管');
  assert.strictEqual(m.autoPilot.templateId, 'value', '迁移不应覆盖已选军师');
  ok('旧存档迁移补齐 autoPilot 字段，且幂等不破坏已有配置');
}

// ===== 16. 调仓说明书结构完整 =====
{
  const st = makeState();
  const m = recruit(st, '说明书', D.CLASSES[0].id);
  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'momentum' });
  const codes = E.autoPilotUniverse(st, 15);
  const panel = makePanel(codes);
  const res = E.executeAutoPilot(st, m.id, panel, { force: true });
  assert.ok(res.ok, res.msg);
  const rep = m.autoPilot.lastReport;
  for (const key of ['date', 'templateId', 'templateName', 'selected', 'targetWeights',
                     'orders', 'turnover', 'cashBefore', 'cashAfter', 'expectedCost',
                     'factorSnapshot', 'diagnostics']) {
    assert.ok(rep[key] !== undefined, '说明书缺字段：' + key);
  }
  assert.ok(rep.orders.every(o => o.reason && o.reason.length > 0), '每笔指令应有中文理由');
  assert.ok(rep.orders.every(o => o.ok === true || o.ok === false), '每笔指令应带回执');
  assert.ok(rep.expectedCost >= 0, '成本估算非负');
  ok('调仓说明书结构完整，每笔指令带中文理由与回执');
}

// ===== 17. 基本面因子：快照带 PE/PB 时价值模板不降级 =====
{
  const st = makeState();
  const m = recruit(st, '价值派', D.CLASSES[0].id);
  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'value' });
  const codes = E.autoPilotUniverse(st, 15);
  const panel = makePanel(codes);

  // 先验：快照里没有 PE/PB → 价值模板应降级到技术因子替代组
  const before = E.buildAutoPilotPlan(st, m.id, panel, { force: true });
  assert.ok(before.ok, before.msg);
  assert.strictEqual(before.report.degraded, true, '无 PE/PB 时价值模板应降级');
  assert.strictEqual(before.report.fundamentalCoverage, 0, '基本面覆盖率应为 0');

  // 给快照补上 PE/PB（真实环境里这些字段本来就在腾讯快照中）
  const q = st.snapshot.stocks;
  Object.keys(q).forEach((c, i) => {
    q[c].pe = 8 + (i % 25);
    q[c].pb = 0.6 + (i % 7) * 0.4;
    q[c].mcap = 5e10 + i * 1e9;
  });

  const after = E.buildAutoPilotPlan(st, m.id, panel, { force: true });
  assert.ok(after.ok, after.msg);
  assert.strictEqual(after.report.degraded, false, '有 PE/PB 时价值模板不应降级');
  assert.ok(after.report.factorUsed.indexOf('pe_ttm') >= 0, '应实际使用 pe_ttm 因子');
  assert.ok(after.report.factorUsed.indexOf('pb') >= 0, '应实际使用 pb 因子');
  assert.ok(after.report.fundamentalCoverage > 0.9, '基本面覆盖率应接近 1',
    String(after.report.fundamentalCoverage));
  ok('快照含 PE/PB 时价值模板用基本面因子选股，缺失时如实降级');
}

// ===== 18. 因子快照里能看到基本面因子的原始值与 Z 分数 =====
{
  const st = makeState();
  const m = recruit(st, '因子快照', D.CLASSES[0].id);
  E.setAutoPilot(st, m.id, { enabled: true, templateId: 'value' });
  const codes = E.autoPilotUniverse(st, 12);
  const panel = makePanel(codes);
  const q = st.snapshot.stocks;
  Object.keys(q).forEach((c, i) => { q[c].pe = 6 + (i % 30); q[c].pb = 0.5 + (i % 5) * 0.5; });

  const built = E.buildAutoPilotPlan(st, m.id, panel, { force: true });
  assert.ok(built.ok, built.msg);
  const snap = built.report.factorSnapshot;
  const first = snap[built.report.selected[0]];
  assert.ok(first, '入选标的应有因子快照');
  assert.ok(first.raw.pe_ttm != null, '因子快照应含 pe_ttm 原始值', JSON.stringify(first.raw));
  assert.ok(first.z.pb != null, '因子快照应含 pb 的截面 Z 分数', JSON.stringify(first.z));
  ok('因子快照含基本面因子原始值与截面 Z 分数');
}

console.log(`\n${pass} 项集成断言全部通过`);
