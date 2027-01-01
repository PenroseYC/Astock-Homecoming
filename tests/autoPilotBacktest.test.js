/* 军师回测引擎单元测试（node tests/autopilotBacktest.test.js）
 * 重点：无未来函数（决策只用已完成 K 线、次日开盘成交）、T+1、成本口径、
 *       统计正确性、板块集中度、流动性过滤、边界与健壮性。 */
'use strict';
const AP = require('../js/autoPilot.js');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('✓ ' + name); }
  else { fail++; console.log('✗ ' + name + (extra ? ' — ' + extra : '')); }
}
function near(a, b, eps) { return a != null && b != null && Math.abs(a - b) <= (eps || 1e-6); }

// ===== 构造工具 =====
function bar(date, open, close, volume) {
  return {
    date,
    open: Number(open.toFixed(4)),
    close: Number(close.toFixed(4)),
    high: Number((Math.max(open, close) * 1.004).toFixed(4)),
    low: Number((Math.min(open, close) * 0.996).toFixed(4)),
    volume: volume || 1000
  };
}
// 生成 N 个连续交易日的 K 线；ret 为日涨幅，wobble 让波动率不为 0
function series(code, days, ret, start, wobbleAmp) {
  const out = [];
  let p = start || 20;
  for (let i = 0; i < days; i++) {
    const d = '2026-' + String(Math.floor(i / 28) + 1).padStart(2, '0') + '-' + String((i % 28) + 1).padStart(2, '0');
    const open = p;
    const wob = 1 + Math.sin((i + code.length) / 2.5) * (wobbleAmp == null ? 0.004 : wobbleAmp);
    p = p * (1 + ret) * wob;
    out.push(bar(d, open, p, 1000 + i * 10));
  }
  return out;
}
function makePanel(n, days, opts) {
  opts = opts || {};
  const codes = ['600519', '000858', '601328', '600036', '601318', '000001',
                 '600030', '601166', '600887', '000333', '601888', '600276',
                 '002415', '300750', '601012', '600585'];
  const panel = {};
  for (let i = 0; i < Math.min(n, codes.length); i++) {
    const rate = (opts.baseRate == null ? 0.004 : opts.baseRate) - i * (opts.step == null ? 0.001 : opts.step);
    panel[codes[i]] = series(codes[i], days || 200, rate);
  }
  return panel;
}

// ===== 1. 基本可运行与结构完整 =====
{
  const panel = makePanel(10, 200);
  const r = AP.autoPilotBacktest('momentum', panel, { warmup: 60, windowBars: 70 });
  ok(r.ok === true, '回测可运行', r.reason);
  ok(Array.isArray(r.curve) && r.curve.length > 0, '返回净值曲线');
  ok(r.curve[0].nav != null && r.curve[r.curve.length - 1].nav != null, '曲线首尾有净值');
  ok(r.startDate && r.endDate, '有起止日期', r.startDate + '~' + r.endDate);
  for (const key of ['finalNav', 'totalReturn', 'maxDrawdown', 'trades', 'rebalances', 'fees']) {
    ok(r.stats[key] !== undefined, '统计含 ' + key);
  }
  ok(r.stats.rebalances > 0, '至少发生过一次调仓', String(r.stats.rebalances));
  ok(r.universe === 10, '股票池 10 只', String(r.universe));
  ok(r.curve.every(c => c.nav > 0), '净值恒正（无归零/负值）');
}

// ===== 2. 无未来函数：决策只用已完成 K 线，成交在次日开盘 =====
// 构造一天暴涨后立刻暴跌的“陷阱”：若用未来数据，会在暴跌前一天仍满仓。
{
  const codes = ['A', 'B', 'C', 'D', 'E'];
  const panel = {};
  const days = 120;
  codes.forEach((c, i) => {
    const ks = [];
    let p = 20 + i;
    for (let d = 0; d < days; d++) {
      const date = '2026-' + String(Math.floor(d / 28) + 1).padStart(2, '0') + '-' + String((d % 28) + 1).padStart(2, '0');
      const open = p;
      // 第 100 天起全部暴跌 8%/日
      const ret = d >= 100 ? -0.08 : 0.003 + i * 0.001;
      p = p * (1 + ret);
      ks.push(bar(date, open, p));
    }
    panel[c] = ks;
  });
  const r = AP.autoPilotBacktest('momentum', panel, { warmup: 60, windowBars: 70 });
  ok(r.ok, '陷阱场景可回测', r.reason);
  // 暴跌必须体现在净值里（说明持仓是真实持有的，没有“提前知道”而清仓）
  const peak = Math.max(...r.curve.map(c => c.nav));
  const tail = r.curve[r.curve.length - 1].nav;
  ok(tail < peak, '暴跌被如实计入净值（未使用未来函数提前逃顶）',
    `peak=${peak} tail=${tail}`);
  ok(r.stats.maxDrawdown > 0, '最大回撤 > 0', String(r.stats.maxDrawdown));
}

// ===== 3. T+1：同日买入不减仓（通过调仓次数与换手口径间接验证）=====
{
  const panel = makePanel(8, 160);
  // 日频调仓：若无 T+1，会频繁当日买当日卖
  const tpl = Object.assign({}, AP.TEMPLATE_BY_ID.momentum, { rebalanceFreq: 'daily' });
  const r = AP.autoPilotBacktest(tpl, panel, { warmup: 60, windowBars: 70 });
  ok(r.ok, '日频调仓可回测', r.reason);
  ok(r.stats.trades > 0, '产生了交易', String(r.stats.trades));
  // 买入笔数应远少于“每个调仓日都换一遍”的理论上限（T+1 会拦住当日回转）
  ok(r.stats.buyCount <= r.stats.rebalances * 12 + 20,
    '买入笔数受 T+1 与仓位约束（未无限滚动）',
    `buy=${r.stats.buyCount} rebalances=${r.stats.rebalances}`);
}

// ===== 4. 成本口径 =====
{
  const panel = makePanel(8, 160);
  const r = AP.autoPilotBacktest('momentum', panel, {
    warmup: 60, windowBars: 70, commissionRate: 0.00025, stampTaxRate: 0.0005
  });
  ok(r.ok);
  ok(r.stats.fees > 0, '产生手续费', String(r.stats.fees));
  ok(r.stats.fees < r.stats.initial * 0.2, '手续费量级合理（<20% 初始资金）', String(r.stats.fees));
  // 零费率对照：收益应不低于有费率
  const free = AP.autoPilotBacktest('momentum', panel, {
    warmup: 60, windowBars: 70, commissionRate: 0, stampTaxRate: 0, minCommission: 0
  });
  ok(free.ok && free.stats.fees === 0, '零费率时费用为 0', String(free.stats.fees));
  ok(free.stats.finalNav >= r.stats.finalNav - 1e-6,
    '零费率净值 ≥ 含费率净值', `${free.stats.finalNav} vs ${r.stats.finalNav}`);
}

// ===== 5. 单边上涨行情：动量策略应获得正收益 =====
{
  const panel = {};
  const codes = ['600519', '000858', '601328', '600036', '601318', '000001'];
  codes.forEach((c, i) => { panel[c] = series(c, 200, 0.006 + i * 0.0005, 20); });
  const r = AP.autoPilotBacktest('momentum', panel, { warmup: 60, windowBars: 70 });
  ok(r.ok, '上涨行情可回测', r.reason);
  ok(r.stats.totalReturn > 0, '单边上涨中获得正收益', String(r.stats.totalReturn));
  ok(r.stats.avgExposure >= 0 && r.stats.avgExposure <= 100,
    '平均仓位在 0~100% 之间', String(r.stats.avgExposure));
}

// ===== 6. 仓位上限：平均仓位不应超过 exposure =====
{
  const panel = makePanel(10, 200);
  const r = AP.autoPilotBacktest('momentum', panel, { warmup: 60, windowBars: 70, exposure: 0.8 });
  ok(r.ok);
  ok(r.stats.avgExposure <= 85, '平均仓位受 exposure 约束', String(r.stats.avgExposure));
  ok(r.curve.every(c => c.exposure <= 1.0001), '任一日仓位不超过 100%');
}

// ===== 7. 板块集中度上限 =====
{
  const panel = makePanel(9, 180);
  const codes = Object.keys(panel);
  // 前 6 只归为同一板块「白酒」，其余分散
  const sectors = {};
  codes.forEach((c, i) => { sectors[c] = i < 6 ? '白酒' : ('行业' + i); });
  const tpl = Object.assign({}, AP.TEMPLATE_BY_ID.momentum, { topN: 8 });
  const noCap = AP.autoPilotBacktest(tpl, panel, { warmup: 60, windowBars: 70, sectors });
  const capped = AP.autoPilotBacktest(tpl, panel, {
    warmup: 60, windowBars: 70, sectors, maxSectorWeight: 0.3
  });
  ok(noCap.ok && capped.ok, '两种配置均可回测');
  // 有上限时换手/持仓结构会不同（至少不能更集中）
  ok(capped.stats.rebalances > 0, '限板块后仍有调仓');
  ok(capped.stats.finalNav !== noCap.stats.finalNav || capped.stats.trades !== noCap.stats.trades,
    '板块上限改变了组合结构', `${capped.stats.finalNav} vs ${noCap.stats.finalNav}`);
}

// ===== 8. 流动性过滤 =====
{
  const panel = makePanel(8, 160);
  const amounts = {};
  Object.keys(panel).forEach((c, i) => { amounts[c] = i < 4 ? 1e9 : 1e5; }); // 后 4 只成交额极低
  const r = AP.autoPilotBacktest('momentum', panel, {
    warmup: 60, windowBars: 70, amounts, minAvgAmount: 1e7
  });
  ok(r.ok, '带流动性门槛可回测', r.reason);
  ok(r.stats.trades > 0, '仍能成交（低流动性标的被过滤，不是全不买）', String(r.stats.trades));
}

// ===== 9. 数据不足与空输入 =====
{
  const r1 = AP.autoPilotBacktest('momentum', {}, {});
  ok(r1.ok === false && /不足/.test(r1.reason), '空面板明确失败', r1.reason);

  const r2 = AP.autoPilotBacktest('momentum', { A: series('A', 40, 0.004), B: series('B', 40, 0.004) }, {});
  ok(r2.ok === false, '标的不足 3 只明确失败', r2.reason);

  const shortPanel = makePanel(5, 30);
  const r3 = AP.autoPilotBacktest('momentum', shortPanel, { warmup: 120 });
  ok(r3.ok === false, '历史过短明确失败', r3.reason);

  const r4 = AP.autoPilotBacktest('no_such_template', makePanel(5, 100), {});
  ok(r4.ok === false && /未知模板/.test(r4.reason), '未知模板明确失败', r4.reason);

  const panel = makePanel(6, 150);
  const r5 = AP.autoPilotBacktest('momentum', panel, { warmup: 60, startAt: '2099-01-01' });
  ok(r5.ok === false, '区间超出数据范围时明确失败', r5.reason);
}

// ===== 10. 全部 6 个模板都能回测（含降级）=====
{
  const panel = makePanel(12, 200);
  let tried = 0, ran = 0;
  const degradedTpl = [], droppedTpl = [];
  for (const t of AP.AUTOPILOT_TEMPLATES) {
    tried++;
    const r = AP.autoPilotBacktest(t.id, panel, { warmup: 60, windowBars: 70 });
    if (r.ok) {
      ran++;
      if (r.rebalances.some(x => x.degraded)) degradedTpl.push(t.id);
      // 多因子模板是「部分因子缺失」而非整体降级：看 dropped 更准确
      const sel = AP.selectCandidates(panel, t, {});
      if (sel.ok && sel.resolved && (sel.resolved.dropped || []).length) droppedTpl.push(t.id);
      if (!(r.stats.finalNav > 0)) {
        ok(false, t.id + ' 净值恒正');
      }
    } else {
      ok(false, t.id + ' 应可回测', r.reason);
    }
  }
  ok(ran === tried, '6 个模板全部可回测', `${ran}/${tried}`);
  // quality/value 的因子全是基本面的 → 整体降级到 fallback 技术组
  ok(degradedTpl.indexOf('quality') >= 0 && degradedTpl.indexOf('value') >= 0,
    '质量/价值模板整体降级到技术因子替代组', degradedTpl.join(','));
  // multiFactor 有部分技术因子可用 → 只丢弃基本面因子，不整体降级
  ok(droppedTpl.indexOf('multiFactor') >= 0,
    '多因子模板丢弃缺失的基本面因子并保留技术因子', droppedTpl.join(','));
}

// ===== 11. 自定义参数与模板微调生效 =====
{
  const panel = makePanel(12, 200);
  const base = AP.autoPilotBacktest('momentum', panel, { warmup: 60, windowBars: 70 });
  // 用 topN=3 让单只上限真正成为约束（默认 topN=10 时等权 0.095 < 0.20，上限不起作用）
  const tight = Object.assign({}, AP.TEMPLATE_BY_ID.momentum, { topN: 3 });
  const cap20 = AP.autoPilotBacktest(tight, panel, { warmup: 60, windowBars: 70 });
  const cap24 = AP.autoPilotBacktest(Object.assign({}, tight, { maxPosition: 0.24 }), panel, {
    warmup: 60, windowBars: 70
  });
  ok(base.ok && cap20.ok && cap24.ok, '带微调参数可回测');
  ok(cap20.stats.finalNav !== cap24.stats.finalNav || cap20.stats.trades !== cap24.stats.trades,
    '单只上限收紧/放宽会改变组合结果',
    `cap0.20=${cap20.stats.finalNav} cap0.24=${cap24.stats.finalNav}`);
  ok(cap20.stats.avgExposure <= cap24.stats.avgExposure + 1e-6,
    '上限越紧平均仓位越低', `${cap20.stats.avgExposure} vs ${cap24.stats.avgExposure}`);
}

// ===== 12. 进度回调 =====
{
  const panel = makePanel(8, 180);
  let called = 0, lastDone = -1, lastTotal = -1;
  AP.autoPilotBacktest('momentum', panel, {
    warmup: 60, windowBars: 70,
    onProgress: (done, total) => { called++; lastDone = done; lastTotal = total; }
  });
  ok(called > 0, 'onProgress 被调用', String(called));
  ok(lastTotal > 0 && lastDone >= 0, '进度参数合理', `done=${lastDone} total=${lastTotal}`);
}

// ===== 13. 曲线与调仓日志一致性 =====
{
  const panel = makePanel(10, 200);
  const r = AP.autoPilotBacktest('momentum', panel, { warmup: 60, windowBars: 70 });
  ok(r.curve.length === r.days, '曲线长度等于 days', `${r.curve.length} vs ${r.days}`);
  ok(r.rebalances.length === r.stats.rebalances, '调仓日志条数一致');
  ok(r.rebalances.every(x => x.date && typeof x.turnover === 'number'), '调仓日志字段完整');
  // 日期单调递增
  let mono = true;
  for (let i = 1; i < r.curve.length; i++) if (r.curve[i].date <= r.curve[i - 1].date) mono = false;
  ok(mono, '曲线日期单调递增');
  // 现金不为负
  ok(r.curve.every(c => c.cash >= -0.01), '现金从不为负');
}

// ===== 14. v2.8 滑点建模 =====
{
  const panel = makePanel(10, 200);
  const common = { warmup: 60, windowBars: 70, initial: 1000000 };
  const noSlip = AP.autoPilotBacktest('momentum', panel, Object.assign({}, common, { slippage: 0 }));
  const withSlip = AP.autoPilotBacktest('momentum', panel, Object.assign({}, common, { slippage: 0.005 }));

  ok(noSlip.ok && withSlip.ok, '滑点开/关回测均可运行');
  ok(withSlip.stats.finalNav < noSlip.stats.finalNav,
    '滑点 0.5% 时最终净值低于无滑点（' + withSlip.stats.finalNav.toFixed(4) + ' < ' + noSlip.stats.finalNav.toFixed(4) + '）');
  ok(withSlip.stats.slippageCost > 0, '滑点成本累计 > 0：' + withSlip.stats.slippageCost);
  ok(noSlip.stats.slippageCost === 0, '无滑点时成本为 0');
  // 滑点不影响已生成的订单序列（决策与订单规划独立于成交价）
  ok(withSlip.stats.rebalances === noSlip.stats.rebalances,
    '滑点不改变调仓决策次数（' + withSlip.stats.rebalances + '）');
}

// ===== 15. v2.8 基准超额收益 =====
{
  const panel = makePanel(10, 200);
  // 基准指数：与 panel 同日历、先缓涨后走平的合成指数
  const benchKlines = [];
  let p = 3000;
  for (let i = 0; i < 200; i++) {
    const d = '2026-' + String(Math.floor(i / 28) + 1).padStart(2, '0') + '-' + String((i % 28) + 1).padStart(2, '0');
    p *= i < 120 ? 1.002 : 1.0;
    benchKlines.push({ date: d, close: Number(p.toFixed(2)) });
  }
  const r = AP.autoPilotBacktest('momentum', panel, {
    warmup: 60, windowBars: 70, initial: 1000000, benchKlines, benchName: '上证指数'
  });
  ok(r.ok, '带基准回测可运行', r.reason);
  ok(r.benchName === '上证指数', '返回基准名称');
  ok(r.stats.benchTotalReturn != null, '基准收益已计算：' + r.stats.benchTotalReturn + '%');
  ok(r.stats.benchPoints > 0, '曲线含 ' + r.stats.benchPoints + ' 个基准对齐点');
  ok(r.curve.some(c => c.benchNav != null), 'curve 点带 benchNav 字段');
  const near2 = (a, b) => Math.abs(a - b) <= 0.01;
  ok(near2(r.stats.totalReturn - r.stats.benchTotalReturn, r.stats.excessReturn),
    '超额 = 总收益 - 基准收益（' + r.stats.excessReturn + '%）');
  // 无基准时不应输出基准指标
  const r2 = AP.autoPilotBacktest('momentum', panel, { warmup: 60, windowBars: 70 });
  ok(r2.stats.benchTotalReturn == null && r2.stats.excessReturn == null && r2.benchName === '',
    '无基准时不输出基准指标');
  // 非法基准数据（空数组/缺字段）不应让回测失败
  const r3 = AP.autoPilotBacktest('momentum', panel, { warmup: 60, windowBars: 70, benchKlines: [{ foo: 1 }, null] });
  ok(r3.ok && r3.stats.benchTotalReturn == null, '非法基准数据被安全忽略');
}

// ===== 16. v4.2.2 成交量参与率约束 =====
{
  // 极小成交量：额度不足一手 → 订单整单未成交
  const tinyPanel = {};
  const codes = ['A', 'B', 'C', 'D', 'E'];
  codes.forEach((c, i) => {
    const ks = [];
    let p = 20 + i;
    for (let d = 0; d < 120; d++) {
      const date = '2026-' + String(Math.floor(d / 28) + 1).padStart(2, '0') + '-' + String((d % 28) + 1).padStart(2, '0');
      const open = p;
      p = p * (1 + 0.003 + i * 0.001);
      // 每日仅 2 手成交量：10% 参与率 → 额度 20 股 < 1 手，全部被拦
      ks.push(bar(date, open, p, 2));
    }
    tinyPanel[c] = ks;
  });
  const blocked = AP.autoPilotBacktest('momentum', tinyPanel, { warmup: 60, windowBars: 70 });
  ok(blocked.ok, '极小成交量场景可运行', blocked.reason);
  ok(blocked.stats.buyCount === 0 && blocked.stats.sellCount === 0,
    '额度不足一手时全部订单被拦截',
    `buy=${blocked.stats.buyCount} sell=${blocked.stats.sellCount}`);
  ok(blocked.stats.volBlockedOrders > 0, 'volBlockedOrders 已统计：' + blocked.stats.volBlockedOrders);
  ok(blocked.stats.volCappedOrders === 0, '被拦截的订单不计入砍量');
  ok(blocked.curve.every(c => Math.abs(c.nav - 1) < 1e-6), '全程空仓净值恒为 1');

  // 关闭约束（volPart=0）→ 可以正常建仓
  const free = AP.autoPilotBacktest('momentum', tinyPanel, { warmup: 60, windowBars: 70, volPart: 0 });
  ok(free.ok && free.stats.buyCount > 0, 'volPart=0 不约束（正常建仓）', String(free.stats.buyCount));
  ok(free.stats.volBlockedOrders === 0 && free.stats.volCappedOrders === 0, '不约束时统计为 0');

  // 砍量：单笔上限 10% 上日成交量，持仓价值超出额度时订单被砍到额度
  const capPanel = makePanel(8, 160);
  const capped = AP.autoPilotBacktest('momentum', capPanel, {
    warmup: 60, windowBars: 70, volPart: 0.001
  });
  ok(capped.ok, '极小参与率场景可运行', capped.reason);
  ok(capped.stats.volCappedOrders > 0 || capped.stats.volBlockedOrders > 0,
    '极小参与率触发约束统计', `capped=${capped.stats.volCappedOrders} blocked=${capped.stats.volBlockedOrders}`);
  ok(capped.stats.finalNav <= AP.autoPilotBacktest('momentum', capPanel, {
    warmup: 60, windowBars: 70, volPart: 0
  }).stats.finalNav + 1e-9, '约束后的期末净值不高于不约束（仓位被额度压制）');

  // 默认参与率 0.1：正常流动性下基本不触发
  const normal = AP.autoPilotBacktest('momentum', capPanel, { warmup: 60, windowBars: 70 });
  ok(normal.stats.volPart === 0.1, '默认参与率为 0.1');
  ok(normal.stats.volBlockedOrders === 0, '正常流动性下无整单拦截');

  // 约束不改变调仓决策次数（订单规划与成交解耦）
  const plain = AP.autoPilotBacktest('momentum', capPanel, { warmup: 60, windowBars: 70, volPart: 0 });
  ok(normal.stats.rebalances === plain.stats.rebalances,
    '参与率不改变调仓决策次数',
    `${normal.stats.rebalances} vs ${plain.stats.rebalances}`);
}

console.log(`\n${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
