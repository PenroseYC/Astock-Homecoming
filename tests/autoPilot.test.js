/* Astock-Homecoming · 军师自动驾驶单元测试（node tests/autoPilot.test.js）
 * 覆盖：模板完整性与免费性、微调±20%截断、因子降级、权重分配三模式、
 *       封顶 water-filling、调仓规划（先卖后买/T+1锁定/换手上限/资金约束/
 *       持仓只数/清仓优先/最小建仓）、成本估算、调仓时点、配置迁移。 */
'use strict';
const AP = require('../js/autoPilot.js');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('✓ ' + name); }
  else { fail++; console.log('✗ ' + name + (extra ? ' — ' + extra : '')); }
}
function near(a, b, eps) { return a != null && b != null && Math.abs(a - b) <= (eps || 1e-6); }

function kline(close, i, opts) {
  opts = opts || {};
  const open = opts.open != null ? opts.open : close;
  return {
    date: '2026-01-' + String((i % 28) + 1).padStart(2, '0'),
    open, close,
    high: Math.max(open, close) + 0.1, low: Math.min(open, close) - 0.1,
    volume: opts.volume != null ? opts.volume : 1000
  };
}
function growth(start, days, ret, vol) {
  const out = []; let p = start;
  for (let i = 0; i < days; i++) {
    // 叠加确定性小幅波动：纯等比序列的日收益恒定，波动率=0、夏普=null，
    // 会让 sharpe_60 等因子退化为不可用，测不到真实路径。
    const wobble = 1 + Math.sin(i / 2.5) * 0.004;
    out.push(kline(p, i, { volume: vol || 1000 }));
    p *= (1 + ret) * wobble;
  }
  return out;
}
// 构造差异化标的（动量递减）
function makePanel(n) {
  const panel = {};
  const codes = ['600519', '000858', '601328', '600036', '601318', '000001',
                 '600030', '601166', '600887', '000333', '601888', '600276',
                 '002415', '300750', '601012', '600585', '000651', '600690',
                 '601899', '002594'];
  const count = Math.min(n || 12, codes.length);
  for (let i = 0; i < count; i++) {
    const rate = 0.010 - i * 0.0018; // 由强到弱
    panel[codes[i]] = growth(20 + i, 90, rate, 1000 + i * 100);
  }
  return panel;
}

// ===== 1. 模板完整性 =====
{
  ok(AP.AUTOPILOT_TEMPLATES.length === 6, '内置 6 个军师模板', String(AP.AUTOPILOT_TEMPLATES.length));
  const ids = AP.AUTOPILOT_TEMPLATES.map(t => t.id);
  ok(new Set(ids).size === 6, '模板 id 唯一');
  let bad = [];
  for (const t of AP.AUTOPILOT_TEMPLATES) {
    if (!t.name || !t.desc || !t.style) bad.push(t.id + ':缺名称/描述/风格');
    if (!Array.isArray(t.factors) || !t.factors.length) bad.push(t.id + ':无因子');
    if (!(t.topN >= 1)) bad.push(t.id + ':topN 非法');
    if (!(t.maxPosition > 0 && t.maxPosition <= 1)) bad.push(t.id + ':maxPosition 非法');
    if (!(t.maxTurnover > 0 && t.maxTurnover <= 1)) bad.push(t.id + ':maxTurnover 非法');
    if (!AP.REBALANCE_INTERVAL[t.rebalanceFreq]) bad.push(t.id + ':调仓频率非法');
    if (['equal', 'factor', 'riskParity'].indexOf(t.weightMode) < 0) bad.push(t.id + ':权重模式非法');
    for (const f of t.factors) {
      if (!(Math.abs(f.weight) > 0)) bad.push(t.id + ':' + f.name + ' 权重为 0');
    }
  }
  ok(bad.length === 0, '全部模板字段合法', bad.join('; '));

  // 免费基础功能：不得含任何定价/抽取字段
  let priced = [];
  for (const t of AP.AUTOPILOT_TEMPLATES) {
    for (const key of ['cost', 'price', 'fragments', 'unlockCost', 'adviserFee']) {
      if (t[key] != null) priced.push(t.id + '.' + key);
    }
  }
  ok(priced.length === 0, '模板不含任何声望成本/抽取字段（免费基础功能）', priced.join(', '));
  ok(AP.TEMPLATE_BY_ID.momentum.id === 'momentum', 'TEMPLATE_BY_ID 索引可用');
}

// ===== 2. 因子名必须都在因子库注册表中 =====
{
  const F = require('../js/factors.js');
  const missing = [];
  for (const t of AP.AUTOPILOT_TEMPLATES) {
    for (const f of (t.factors || []).concat(t.fallbackFactors || [])) {
      if (!F.FACTOR_DEFS[f.name]) missing.push(t.id + ':' + f.name);
    }
  }
  ok(missing.length === 0, '模板引用的因子均已注册', missing.join(', '));
}

// ===== 3. 微调 ±20% =====
{
  const r = AP.normalizeTemplate('momentum', { topN: 12 });
  ok(r.template.topN === 12, 'topN 在 ±20% 内可调（10→12）');
  const r2 = AP.normalizeTemplate('momentum', { topN: 50 });
  ok(r2.template.topN === 12, 'topN 超范围截断到 12（10×1.2）', String(r2.template.topN));
  ok(r2.rejected.some(x => x.field === 'topN'), '超范围微调有 rejected 说明');
  const r3 = AP.normalizeTemplate('momentum', { maxPosition: 0.5 });
  ok(near(r3.template.maxPosition, 0.24), 'maxPosition 0.5 截断到 0.24', String(r3.template.maxPosition));
  const r4r = AP.normalizeTemplate('momentum', { rebalanceFreq: 'daily' });
  ok(r4r.rejected.some(x => x.field === 'rebalanceFreq'), '不允许改调仓频率（核心逻辑锁定）');
  const r5 = AP.normalizeTemplate('momentum', { whatever: 1 });
  ok(r5.rejected.some(x => x.field === 'whatever'), '白名单外字段被拒绝');
  const r6 = AP.normalizeTemplate('momentum', { topN: 'abc' });
  ok(r6.rejected.some(x => x.field === 'topN'), '非数字微调被拒绝');
  const r7 = AP.normalizeTemplate('no_such', {});
  ok(r7.template === null, '未知模板返回 null');
  ok(AP.normalizeTemplate('momentum', {}).template.topN === 10, '无微调时保持默认值');
}

// ===== 4. 因子降级（基本面缺失 → fallback）=====
{
  const panel = makePanel(12);
  // quality 首选全是基本面因子 → 只给 K 线时必须降级到 fallback 技术组
  const tpl = AP.TEMPLATE_BY_ID.quality;
  const sel = AP.selectCandidates(panel, tpl, {});
  ok(sel.ok === true, 'quality 模板在无基本面数据时仍可运行');
  ok(sel.degraded === true, '标记为已降级');
  ok(/降级/.test(sel.degradeReason), '降级原因可读', sel.degradeReason);
  ok(sel.resolved.factorUsed.indexOf('sharpe_60') >= 0, '降级后使用 sharpe_60');

  // momentum 纯技术因子 → 不应降级
  const sel2 = AP.selectCandidates(panel, AP.TEMPLATE_BY_ID.momentum, {});
  ok(sel2.degraded === false || sel2.degraded === undefined, 'momentum 不降级');

  // 全部因子不可用（数据太短）→ ok:false
  const shortPanel = { '600519': growth(10, 5, 0.01), '000858': growth(10, 5, 0.01) };
  const sel3 = AP.selectCandidates(shortPanel, AP.TEMPLATE_BY_ID.momentum, {});
  ok(sel3.ok === false, '数据不足时明确失败而非编造');
  ok(sel3.reason.length > 0, '失败原因可读', sel3.reason);
}

// ===== 5. 选股排序与 topN =====
{
  const panel = makePanel(12);
  const tpl = Object.assign({}, AP.TEMPLATE_BY_ID.momentum, { topN: 5 });
  const sel = AP.selectCandidates(panel, tpl, {});
  ok(sel.ok && sel.selected.length === 5, 'topN=5 选出 5 只', String(sel.selected.length));
  ok(sel.selected[0].rank === 1, '首名 rank=1');
  // 动量最强的标的（600519，日涨 1%）应入选
  ok(sel.selected.some(x => x.symbol === '600519'), '强势标的入选');
  ok(sel.universeSize === 12, '股票池规模 12');
  // 得分为 null 的标的不得入选
  ok(sel.selected.every(x => x.score != null), '入选标的得分均非空');
  // 目标权重总和 ≤ 0.95 且每只 ≤ maxPosition
  let sum = 0, overCap = null;
  for (const code of Object.keys(sel.weights)) {
    sum += sel.weights[code];
    if (sel.weights[code] > tpl.maxPosition + 1e-9) overCap = code;
  }
  ok(sum <= 0.95 + 1e-6, '目标权重总和 ≤ 0.95', String(sum));
  ok(overCap === null, '单只权重未超上限', String(overCap));
  ok(sum > 0.5, '目标权重总和已用足仓位', String(sum));
}

// ===== 6. 权重三模式 =====
{
  const ranked = [
    { symbol: 'AAA', score: 2.0, rank: 1 },
    { symbol: 'BBB', score: 1.0, rank: 2 },
    { symbol: 'CCC', score: 0.0, rank: 3 }
  ];
  const eq = AP.buildTargetWeights(ranked, { weightMode: 'equal', maxPosition: 0.5 }, {});
  ok(near(eq.weights.AAA, eq.weights.BBB) && near(eq.weights.BBB, eq.weights.CCC), '等权：三者权重相同');
  ok(near(eq.weights.AAA, 0.95 / 3, 1e-4), '等权：0.95/3', String(eq.weights.AAA));

  const fac = AP.buildTargetWeights(ranked, { weightMode: 'factor', maxPosition: 0.5 }, {});
  ok(fac.weights.AAA > fac.weights.BBB && fac.weights.BBB > fac.weights.CCC, '因子加权：得分高 → 权重大');
  let fsum = 0; for (const k in fac.weights) fsum += fac.weights[k];
  ok(near(fsum, 0.95, 1e-4), '因子加权总和 = 0.95', String(fsum));

  const rp = AP.buildTargetWeights(ranked, { weightMode: 'riskParity', maxPosition: 0.5 },
    { volatility: { AAA: 0.1, BBB: 0.2, CCC: 0.4 } });
  ok(rp.weights.AAA > rp.weights.CCC, '风险平价：低波标的权重更高');
  ok(rp.mode === 'riskParity', '风险平价模式生效');

  const rp2 = AP.buildTargetWeights(ranked, { weightMode: 'riskParity', maxPosition: 0.5 }, {});
  ok(rp2.mode === 'equal', '波动率缺失时退化为等权并说明');
  ok(/退化/.test(rp2.note), '退化说明可读', rp2.note);

  const empty = AP.buildTargetWeights([], { weightMode: 'equal', maxPosition: 0.5 }, {});
  ok(Object.keys(empty.weights).length === 0, '空候选返回空权重');
}

// ===== 7. 封顶 water-filling =====
{
  // 4 只等权 * 0.95 = 0.2375，cap 0.2 → 前 3 只封顶 0.2，剩 0.35 给最后一只（也会撞顶）
  const w = AP.capAndNormalize({ A: 1, B: 1, C: 1, D: 1 }, 0.2, 0.95);
  let sum = 0, maxW = 0;
  for (const k in w) { sum += w[k]; maxW = Math.max(maxW, w[k]); }
  ok(maxW <= 0.2 + 1e-9, '每只均未超 cap', String(maxW));
  // 4 只 × cap 0.2 = 0.8 是结构上限，达标即可；不该为了凑 0.95 而突破单只上限
  ok(near(sum, 0.8, 1e-3), 'cap 总和为结构上限 0.8（不突破单只上限）', String(sum));
  // cap 总和不足（5 只 × 0.1 cap = 0.5 < 0.95）→ 总和只能到 0.5，不应强行超 cap
  const w2 = AP.capAndNormalize({ A: 1, B: 1, C: 1, D: 1, E: 1 }, 0.1, 0.95);
  let sum2 = 0, max2 = 0;
  for (const k in w2) { sum2 += w2[k]; max2 = Math.max(max2, w2[k]); }
  ok(max2 <= 0.1 + 1e-9, 'cap 极小时仍不超上限', String(max2));
  ok(sum2 <= 0.5 + 1e-6, 'cap 总和不足时不强凑仓位', String(sum2));
  ok(Object.keys(AP.capAndNormalize({}, 0.2, 0.95)).length === 0, '空权重返回空');
  ok(Object.keys(AP.capAndNormalize({ A: 0 }, 0.2, 0.95)).length === 0, '全零权重返回空');
}

// ===== 8. 调仓规划：基本先卖后买 =====
{
  const prices = { AAA: 10, BBB: 20, CCC: 30 };
  const r = AP.planRebalance({
    holdings: [{ code: 'AAA', qty: 10000, sellableQty: 10000 }],
    prices,
    targetWeights: { BBB: 0.5 },
    cash: 100000,
    nav: 200000,
    maxPosition: 0.5,
    maxTurnover: 1.0,
    maxPositions: 8
  });
  ok(r.sells.length === 1 && r.sells[0].code === 'AAA', '不在目标 → 清仓 AAA');
  ok(r.buys.length === 1 && r.buys[0].code === 'BBB', '新建 BBB');
  ok(r.turnover > 0, '换手率 > 0', String(r.turnover));
  ok(r.orders[0].side === 'sell', '指令顺序：先卖后买');
  ok(r.diagnostics.every(d => d.type !== 'error'), '无错误诊断');
}

// ===== 9. T+1 锁定 =====
{
  const r = AP.planRebalance({
    holdings: [{ code: 'AAA', qty: 5000, sellableQty: 0 }],   // 当日买入，不可卖
    prices: { AAA: 10, BBB: 20 },
    targetWeights: { BBB: 0.5 },
    cash: 0, nav: 50000, maxPosition: 0.5, maxTurnover: 1.0, maxPositions: 8
  });
  ok(r.sells.length === 0, 'T+1 锁定时不产生卖单');
  ok(r.diagnostics.some(d => d.type === 'locked'), '给出 T+1 锁定诊断');
  ok(r.diagnostics.some(d => /下一交易日/.test(d.reason)), '锁定原因可读');
}

// ===== 10. 换手率上限 =====
{
  const r = AP.planRebalance({
    holdings: [{ code: 'AAA', qty: 10000, sellableQty: 10000 }],
    prices: { AAA: 10 },
    targetWeights: {},                 // 全部清仓
    cash: 0, nav: 100000,
    maxPosition: 0.5, maxTurnover: 0.3, maxPositions: 8
  });
  // 最多卖 0.3 × 100000 / 10 = 3000 股
  ok(r.sells.length === 1, '产生 1 笔卖单');
  ok(r.sells[0].qty <= 3000, '卖出量受换手上限约束', String(r.sells[0].qty));
  ok(r.turnover <= 0.3 + 1e-6, '换手率不超上限', String(r.turnover));
  ok(r.diagnostics.some(d => /换手/.test(d.reason) || /额度/.test(d.reason)), '给出换手约束诊断');
}

// ===== 11. 资金约束 =====
{
  // 净值 5 万但现金只有 5 千（其余被 T+1 锁在持仓里），目标 AAA 需 4 手 = 400 股
  const r = AP.planRebalance({
    holdings: [{ code: 'LOCK', qty: 4500, sellableQty: 0 }],
    prices: { LOCK: 10, AAA: 100 },
    targetWeights: { AAA: 0.9 },
    cash: 5000, nav: 50000, maxPosition: 0.9, maxTurnover: 1.0, maxPositions: 8, feeReserve: 0.02
  });
  // 可用 5000×0.98=4900，一手 = 100 股 × 100 = 10000 > 4900 → 买不起
  ok(r.buys.length === 0, '资金不足时不产生买单');
  ok(r.diagnostics.some(d => /资金不足/.test(d.reason)), '给出资金不足诊断',
    JSON.stringify(r.diagnostics.map(d => d.reason)));
  ok(r.diagnostics.some(d => d.type === 'locked'), '同时给出 T+1 锁定诊断');
}

// ===== 12. 持仓只数上限 =====
{
  const prices = {}, holdings = [], targetWeights = {};
  for (let i = 0; i < 6; i++) {
    const code = 'S' + i;
    prices[code] = 10;
    targetWeights[code] = 0.1;
    holdings.push({ code, qty: 1000, sellableQty: 1000 }); // 已持有 6 只
  }
  prices.NEW1 = 10; targetWeights.NEW1 = 0.1;
  const r = AP.planRebalance({
    holdings, prices, targetWeights, cash: 100000, nav: 200000,
    maxPosition: 0.2, maxTurnover: 1.0, maxPositions: 6
  });
  ok(r.buys.every(b => b.code !== 'NEW1'), '超过持仓只数上限时不新建');
  ok(r.diagnostics.some(d => /持仓只数上限/.test(d.reason)), '给出只数上限诊断');
}

// ===== 13. 最小建仓门槛 =====
{
  const r = AP.planRebalance({
    holdings: [], prices: { AAA: 5 }, targetWeights: { AAA: 0.001 },
    cash: 1000000, nav: 1000000, maxPosition: 0.5, maxTurnover: 1.0,
    maxPositions: 8, minLotValue: 20000
  });
  // 0.001 × 1000000 = 1000 < 20000 → 跳过
  ok(r.buys.length === 0, '低于最小建仓门槛不建仓');
  ok(r.diagnostics.some(d => /最小建仓门槛/.test(d.reason)), '给出最小建仓诊断');
}

// ===== 14. 无行情 / 零净值边界 =====
{
  const r0 = AP.planRebalance({ holdings: [], prices: {}, targetWeights: {}, cash: 0, nav: 0 });
  ok(r0.orders.length === 0, '零净值不产指令');
  ok(r0.diagnostics.length > 0, '零净值给出说明');

  const r1 = AP.planRebalance({
    holdings: [{ code: 'AAA', qty: 1000, sellableQty: 1000 }],
    prices: {},                        // 无行情
    targetWeights: { AAA: 0.5, BBB: 0.5 },
    cash: 1000, nav: 10000, maxPosition: 0.5, maxTurnover: 1, maxPositions: 8
  });
  ok(r1.orders.length === 0, '无行情时不产指令');
  ok(r1.diagnostics.filter(d => /无有效行情/.test(d.reason)).length >= 2, '无行情标的逐个给出诊断');
}

// ===== 15. 成本估算 =====
{
  const orders = [
    { side: 'buy', value: 10000 },
    { side: 'sell', value: 10000 }
  ];
  const c = AP.estimateCost(orders, {});
  // 买入：max(5, 10000*0.00025=2.5) = 5；卖出：5 + 10000*0.0005 = 10
  ok(near(c.buyFee, 5), '买入佣金按最低 5 元', String(c.buyFee));
  ok(near(c.sellFee, 10), '卖出含印花税 = 10', String(c.sellFee));
  ok(near(c.total, 15), '总成本 15', String(c.total));
  const c2 = AP.estimateCost([{ side: 'buy', value: 1000000 }], {});
  ok(near(c2.buyFee, 250), '大额买入按费率 0.00025', String(c2.buyFee));
  ok(near(AP.estimateCost([], {}).total, 0), '空指令成本 0');
}

// ===== 16. 调仓时点 =====
{
  ok(AP.shouldRebalance({ rebalanceFreq: 'weekly', lastRebalanceDay: -1, settledCount: 3 }) === true, '从未调仓 → 立即调');
  ok(AP.shouldRebalance({ rebalanceFreq: 'weekly', lastRebalanceDay: 0, settledCount: 4 }) === false, '周调仓：第 4 天不调');
  ok(AP.shouldRebalance({ rebalanceFreq: 'weekly', lastRebalanceDay: 0, settledCount: 5 }) === true, '周调仓：第 5 天调');
  ok(AP.shouldRebalance({ rebalanceFreq: 'monthly', lastRebalanceDay: 0, settledCount: 20 }) === false, '月调仓：第 20 天不调');
  ok(AP.shouldRebalance({ rebalanceFreq: 'monthly', lastRebalanceDay: 0, settledCount: 21 }) === true, '月调仓：第 21 天调');
  ok(AP.shouldRebalance({ rebalanceFreq: 'daily', lastRebalanceDay: 3, settledCount: 4 }) === true, '日调仓：每天调');
  ok(AP.shouldRebalance({}).reason === undefined, '缺参数不崩');
}

// ===== 17. 配置迁移与状态机 =====
{
  const ap = AP.emptyAutoPilot();
  ok(ap.enabled === false && ap.status === 'idle', '空白配置默认关闭');
  ok(Array.isArray(ap.myTemplates) && ap.lastRebalanceDay === -1, '空白配置字段齐备');

  ok(AP.resolveStatus({ enabled: false }, 0.5, 0.7) === 'idle', '未开启 → idle');
  ok(AP.resolveStatus({ enabled: true, status: 'armed' }, 1.2, 0.7) === 'armed', '正常 → armed');
  ok(AP.resolveStatus({ enabled: true, status: 'armed' }, 0.69, 0.7) === 'paused', '跌破清盘线 → paused');
  ok(AP.resolveStatus({ enabled: true, status: 'stopped' }, 1.2, 0.7) === 'stopped', '手动停止 → stopped');
}

// ===== 18. 端到端：选股 + 调仓一次跑通 =====
{
  const panel = makePanel(12);
  const tpl = AP.TEMPLATE_BY_ID.momentum;
  const sel = AP.selectCandidates(panel, tpl, {});
  ok(sel.ok, '端到端：选股成功');

  const prices = {};
  for (const code of Object.keys(panel)) prices[code] = 20;
  const nav = 1000000;
  const r = AP.planRebalance({
    holdings: [],
    prices,
    targetWeights: sel.weights,
    cash: nav,
    nav,
    maxPosition: tpl.maxPosition,
    maxTurnover: tpl.maxTurnover,
    maxPositions: 8,
    minLotValue: 5000
  });
  ok(r.buys.length > 0, '端到端：产生建仓指令');
  ok(r.buys.every(b => b.qty % 100 === 0), '所有买入量为整手');
  ok(r.buys.every(b => b.qty >= 100), '买入至少 1 手');
  ok(r.cashAfter >= 0, '调仓后现金不为负', String(r.cashAfter));
  const cost = AP.estimateCost(r.orders, {});
  ok(cost.total >= 0, '成本估算非负', String(cost.total));
  // 买入总市值不得超过净值×目标仓位
  let bsum = 0; for (const b of r.buys) bsum += b.value;
  ok(bsum <= nav + 1, '买入总额不超过净值', String(bsum));
}

// ===== 19. 板块集中度上限 + 补位 =====
{
  const panel = makePanel(16);
  const codes = Object.keys(panel);
  // 前 12 只集中在「白酒」，其余分散
  const sectors = {};
  codes.forEach((c, i) => { sectors[c] = i < 12 ? '白酒' : ('行业' + (i % 3)); });
  const tpl = Object.assign({}, AP.TEMPLATE_BY_ID.momentum, { topN: 10 });

  const free = AP.selectCandidates(panel, tpl, {});
  const capped = AP.selectCandidates(panel, tpl, { sectors, maxSectorWeight: 0.35 });

  // 只压权重不补位 → 权重和会远低于 0.95；补位后必须补回来
  let sumFree = 0, sumCapped = 0;
  for (const k in free.weights) sumFree += free.weights[k];
  for (const k in capped.weights) sumCapped += capped.weights[k];
  ok(sumFree > 0.9, '无板块上限时仓位接近满仓', String(sumFree));
  ok(sumCapped > 0.9, '有板块上限时通过补位仍能填满仓位', String(sumCapped));
  ok(capped.selected.length > free.selected.length, '补位会追加原排名之外的标的',
    `capped ${capped.selected.length} vs free ${free.selected.length}`);  ok(/补入/.test(capped.weightNote || ''), '权重说明里注明了补位', capped.weightNote);

  // 每个板块权重都不得超过上限
  const bySec = {};
  for (const k in capped.weights) {
    const sec = sectors[k] || '未知';
    bySec[sec] = (bySec[sec] || 0) + capped.weights[k];
  }
  let over = null;
  for (const sec of Object.keys(bySec)) if (bySec[sec] > 0.35 + 1e-6) over = sec + '=' + bySec[sec];
  ok(over === null, '补位后各板块仍不超上限', String(over));

  // 补位标的必须来自排名池且不重复
  const set = new Set(capped.selected.map(x => x.symbol));
  ok(set.size === capped.selected.length, '入选标的无重复');
  ok(capped.selected.every(x => x.rank >= 1), '补位标的都带排名');

  // 上限极紧（10%）时不应强行超限
  const tight = AP.selectCandidates(panel, tpl, { sectors, maxSectorWeight: 0.1 });
  const bySecT = {};
  for (const k in tight.weights) {
    const sec = sectors[k] || '未知';
    bySecT[sec] = (bySecT[sec] || 0) + tight.weights[k];
  }
  let overT = null;
  for (const sec of Object.keys(bySecT)) if (bySecT[sec] > 0.1 + 1e-3) overT = sec + '=' + bySecT[sec];
  ok(overT === null, '极紧上限下也不突破（宁可少买不越线）', String(overT));
}

// ===== 20. 流动性门槛 =====
{
  const r = AP.planRebalance({
    holdings: [], prices: { AAA: 10, BBB: 20 },
    targetWeights: { AAA: 0.5, BBB: 0.5 },
    cash: 1000000, nav: 1000000, maxPosition: 0.5, maxTurnover: 1.0, maxPositions: 8,
    amounts: { AAA: 1e5, BBB: 5e8 }, minAvgAmount: 1e7
  });
  ok(r.buys.every(b => b.code !== 'AAA'), '流动性不足的标的不建仓');
  ok(r.buys.some(b => b.code === 'BBB'), '流动性充足的标的正常建仓');
  ok(r.diagnostics.some(d => /流动性不足/.test(d.reason)), '给出流动性诊断',
    JSON.stringify(r.diagnostics.map(d => d.reason)));
}

console.log(`\n${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
