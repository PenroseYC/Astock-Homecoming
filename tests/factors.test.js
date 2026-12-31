/* Astock-Homecoming · 横截面因子库单元测试（node tests/factors.test.js）
 * 覆盖：原始因子数值正确性、去极值、Z-score、分位排名、市值中性化、
 *       面板覆盖率、合成打分（缺失因子自动降权）、边界情况。 */
'use strict';
const F = require('../js/factors.js');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('✓ ' + name); }
  else { fail++; console.log('✗ ' + name + (extra ? ' — ' + extra : '')); }
}
function near(a, b, eps) { return a != null && b != null && Math.abs(a - b) <= (eps || 1e-6); }

// ---- 构造工具 ----
function kline(close, i, opts) {
  opts = opts || {};
  const open = opts.open != null ? opts.open : close;
  return {
    date: '2026-01-' + String((i % 28) + 1).padStart(2, '0'),
    open,
    close,
    high: opts.high != null ? opts.high : Math.max(open, close) + 0.1,
    low: opts.low != null ? opts.low : Math.min(open, close) - 0.1,
    volume: opts.volume != null ? opts.volume : 1000,
    turnover: opts.turnover != null ? opts.turnover : 0
  };
}

// 按目标累计涨幅生成等比序列
function growthSeries(start, days, dailyRet) {
  const out = [];
  let p = start;
  for (let i = 0; i < days; i++) {
    out.push(kline(p, i));
    p = p * (1 + dailyRet);
  }
  return out;
}

// 围绕基准做正弦波动（产生可预测的波动率/下行风险）
function waveSeries(base, days, amp) {
  const out = [];
  for (let i = 0; i < days; i++) {
    out.push(kline(base + Math.sin(i / 2) * amp, i));
  }
  return out;
}

// ===== 1. 基础统计 =====
{
  ok(near(F.mean([1, 2, 3, 4]), 2.5), 'mean([1,2,3,4]) = 2.5');
  ok(F.mean([]) === null, 'mean([]) = null');
  ok(near(F.mean([1, null, 3]), 2), 'mean 忽略 null');
  const sd = F.stdev([2, 4, 4, 4, 5, 5, 7, 9]);
  ok(near(sd, 2.13809, 1e-4), 'stdev 样本标准差 ≈ 2.13809', 'got ' + sd);
  ok(F.stdev([5]) === null, 'stdev 单元素 = null');
}

// ===== 2. retOver（N 日累计收益） =====
{
  // 100 → 121 用 20 天等比，日收益约 0.958% → 20 日累计 ≈ 21%
  const ks = growthSeries(100, 21, 0.01);
  const r = F.retOver(ks, 20);
  ok(near(r, Math.pow(1.01, 20) - 1, 1e-6), 'retOver 20 日等比 ≈ 1.01^20-1', 'got ' + r);
  ok(F.retOver(ks, 25) === null, 'retOver 数据不足返回 null');
}

// ===== 3. 波动率 / 下行风险 / 夏普 =====
{
  const flat = [], n = 60;
  for (let i = 0; i < n; i++) flat.push(kline(10, i));
  ok(near(F.volatility(flat, 20), 0, 1e-9), '恒定价格波动率 = 0');
  ok(near(F.downsideRisk(flat, 20), 0, 1e-9), '恒定价格下行风险 = 0');
  ok(F.sharpe(flat, 60) === null, '零波动夏普 = null（除零保护）');

  const up = growthSeries(10, 61, 0.01);
  ok(F.volatility(up, 20) === 0 || near(F.volatility(up, 20), 0, 1e-6), '等比上涨日收益恒定 → 波动率≈0');
  ok(F.sharpe(up, 60) === null, '等比上涨零波动 → 夏普 null');

  const wave = waveSeries(10, 61, 0.5);
  const v = F.volatility(wave, 20);
  ok(v != null && v > 0, '正弦波动率 > 0', 'got ' + v);
  const dr = F.downsideRisk(wave, 20);
  ok(dr != null && dr > 0, '正弦下行风险 > 0', 'got ' + dr);
  ok(dr <= v + 1e-9, '下行风险 ≤ 总波动', `dr=${dr} v=${v}`);
}

// ===== 4. 量能活跃度 / 资金流向 =====
{
  // 量能恒定 → 活跃度 = 1
  const ks2 = [];
  for (let i = 0; i < 80; i++) ks2.push(kline(10, i, { volume: 1000 }));
  const t2 = F.turnover20(ks2, 20);
  ok(near(t2, 1, 1e-9), 'turnover20 量能恒定时活跃度 = 1', 'got ' + t2);
  // 末 20 天放量 2 倍 → 近20均量 2000 / 近60均量 1333.3 ≈ 1.5
  const ks3 = [];
  for (let i = 0; i < 80; i++) ks3.push(kline(10, i, { volume: i >= 60 ? 2000 : 1000 }));
  const t3 = F.turnover20(ks3, 20);
  ok(t3 != null && t3 > 1.4, 'turnover20 末段放量 → 活跃度 > 1.4', 'got ' + t3);
  // 数据不足返回 null
  ok(F.turnover20(ks3.slice(0, 10), 20) === null, 'turnover20 数据不足 = null');

  // 资金流向：全阳线 → +1；全阴线 → -1；涨跌各半 → ≈0
  const pos = [];
  for (let i = 0; i < 25; i++) pos.push(kline(10.5, i, { open: 10, volume: 1000 }));
  ok(near(F.moneyFlow(pos, 20), 1), 'moneyFlow 全阳线 = +1');

  const neg = [];
  for (let i = 0; i < 25; i++) neg.push(kline(10, i, { open: 10.5, volume: 1000 }));
  ok(near(F.moneyFlow(neg, 20), -1), 'moneyFlow 全阴线 = -1');

  const mix = [];
  for (let i = 0; i < 25; i++) {
    mix.push(i % 2 === 0 ? kline(10.5, i, { open: 10, volume: 1000 })
                         : kline(10, i, { open: 10.5, volume: 1000 }));
  }
  ok(near(F.moneyFlow(mix, 20), 0), 'moneyFlow 涨跌各半 = 0');
}

// ===== 5. computeFactors 与注册表 =====
{
  const ks = growthSeries(10, 80, 0.005);
  const f = F.computeFactors(ks, ['momentum_20', 'momentum_60', 'volatility_20', 'money_flow_20']);
  ok(near(f.momentum_20, Math.pow(1.005, 20) - 1, 1e-5), 'computeFactors momentum_20 正确', JSON.stringify(f));
  ok(f.momentum_60 != null, 'computeFactors momentum_60 有值');
  ok(f.volatility_20 != null, 'computeFactors volatility_20 有值');
  ok(f.money_flow_20 != null, 'computeFactors money_flow_20 有值');

  // 数据不足时必须返回 null，不能编造
  const shortKs = growthSeries(10, 10, 0.01);
  const f2 = F.computeFactors(shortKs, ['momentum_60', 'sharpe_60']);
  ok(f2.momentum_60 === null, '数据不足 momentum_60 = null');
  ok(f2.sharpe_60 === null, '数据不足 sharpe_60 = null');

  // 基本面因子不伪造
  const f3 = F.computeFactors(ks, ['pe_ttm', 'roe_ttm']);
  ok(f3.pe_ttm === null && f3.roe_ttm === null, '基本面因子无外部注入时 = null');
  ok(F.TECHNICAL_FACTORS.length === 9, '技术因子 9 个', 'got ' + F.TECHNICAL_FACTORS.length);
  ok(F.FUNDAMENTAL_FACTORS.length === 6, '基本面因子 6 个', 'got ' + F.FUNDAMENTAL_FACTORS.length);
}

// ===== 6. winsorize 去极值 =====
{
  const vals = [1, 2, 3, 4, 5, 6, 7, 8, 9, 1000];
  const w = F.winsorize(vals, 0.1);
  ok(w[9] < 1000, 'winsorize 削掉极端上尾', 'got ' + w[9]);
  ok(w[0] === 2, 'winsorize 削掉极端下尾（p=0.1 → 下界取升序第 1 位）', 'got ' + w[0]);
  ok(w.length === vals.length, 'winsorize 长度不变');
  ok(F.winsorize([1, null, 3]).length === 3, 'winsorize 保留 null 占位');
  ok(F.winsorize([1, 2]).join() === '1,2', 'winsorize 样本不足时原样返回');
}

// ===== 7. zscore =====
{
  const z = F.zscore([1, 2, 3, 4, 5]);
  const m = F.mean(z);
  ok(Math.abs(m) < 1e-9, 'zscore 均值 ≈ 0', 'got ' + m);
  ok(near(F.stdev(z), 1, 1e-9), 'zscore 标准差 ≈ 1', 'got ' + F.stdev(z));
  ok(z[0] < 0 && z[4] > 0, 'zscore 方向正确');
  const z2 = F.zscore([5, 5, 5, 5]);
  ok(z2.every(v => v === 0), 'zscore 零方差全 0');
  const z3 = F.zscore([1, null, 3]);
  ok(z3[1] === null, 'zscore null 位置保持 null');
}

// ===== 8. rankPct =====
{
  const r = F.rankPct([10, 20, 30, 40]);
  ok(r[0] === 0 && near(r[3], 1), 'rankPct 极值映射 0/1', JSON.stringify(r));
  const tie = F.rankPct([10, 10, 10]);
  ok(tie.every(v => v === 0.5), 'rankPct 全并列 = 0.5', JSON.stringify(tie));
  const tie2 = F.rankPct([10, 20, 20, 30]);
  ok(near(tie2[1], tie2[2]), 'rankPct 并列取平均位次', JSON.stringify(tie2));
  ok(F.rankPct([null, null])[0] === null, 'rankPct 全 null 返回 null');
}

// ===== 9. 市值中性化 =====
{
  // 构造因子完全由市值驱动：factor = 2*ln(cap) → 中性化后应≈0
  const caps = [1e9, 2e9, 4e9, 8e9, 1.6e10, 3.2e10, 6.4e10, 1.28e11];
  const values = caps.map(c => 2 * Math.log(c));
  const out = F.neutralize(values, caps);
  const mx = Math.max(...out.map(v => Math.abs(v)));
  ok(mx < 1e-4, '市值中性化后残差≈0', 'max|resid|=' + mx);

  // 样本不足 8 个时原样返回
  const small = F.neutralize([1, 2, 3], [1e9, 2e9, 3e9]);
  ok(small.join() === '1,2,3', '样本 < 8 时中性化原样返回');
}

// ===== 10. buildFactorPanel 覆盖率与可用性 =====
{
  const panel = {
    AAA: growthSeries(10, 80, 0.008),   // 强势上涨
    BBB: growthSeries(10, 80, 0.002),   // 温和上涨
    CCC: growthSeries(10, 80, -0.004),  // 下跌
    DDD: growthSeries(10, 80, 0.0),     // 横盘
    EEE: growthSeries(10, 80, 0.004)    // 中速上涨
  };
  const res = F.buildFactorPanel(panel, ['momentum_20', 'volatility_20']);
  ok(res.symbols.length === 5, 'buildFactorPanel 标的数 5');
  ok(res.usable.indexOf('momentum_20') >= 0, 'momentum_20 进入可用因子');
  ok(res.coverage.momentum_20.ratio === 1, 'momentum_20 覆盖率 100%', JSON.stringify(res.coverage.momentum_20));
  ok(res.z.momentum_20.AAA > res.z.momentum_20.CCC, 'Z-score：强势股 > 下跌股');
  ok(res.rank.momentum_20.AAA === 1, '分位排名：最强股 = 1', String(res.rank.momentum_20.AAA));
  ok(res.rank.momentum_20.CCC === 0, '分位排名：最弱股 = 0', String(res.rank.momentum_20.CCC));

  // 数据全不足的因子应进 missing
  const shortPanel = { AAA: growthSeries(10, 5, 0.01), BBB: growthSeries(10, 5, 0.01) };
  const res2 = F.buildFactorPanel(shortPanel, ['momentum_60']);
  ok(res2.missing.indexOf('momentum_60') >= 0, '数据不足因子进 missing');
  ok(res2.usable.length === 0, '无可用因子');

  // 基本面因子未注入 → missing（不伪造）
  const res3 = F.buildFactorPanel(panel, ['pe_ttm']);
  ok(res3.missing.indexOf('pe_ttm') >= 0, '基本面因子未注入进 missing');
}

// ===== 11. compositeScore 合成打分 =====
{
  const panel = {
    AAA: growthSeries(10, 80, 0.01),    // 动量最强、波动最低（等比）
    BBB: growthSeries(10, 80, 0.005),
    CCC: growthSeries(10, 80, -0.005),
    DDD: waveSeries(10, 80, 2.0),       // 高波动
    EEE: growthSeries(10, 80, 0.002)
  };
  const res = F.buildFactorPanel(panel, ['momentum_20']);
  const sc = F.compositeScore(res, { momentum_20: 1 });
  ok(sc.factorUsed.length === 1, 'compositeScore 使用 1 个因子');
  ok(sc.scores.AAA > sc.scores.CCC, '动量得分 AAA > CCC');
  ok(near(sc.effectiveWeights.momentum_20, 1), '权重归一为 1');

  // 缺失因子自动降权：请求两个因子但只有 1 个可用
  const res2 = F.buildFactorPanel(panel, ['momentum_20', 'pe_ttm']);
  const sc2 = F.compositeScore(res2, { momentum_20: 0.5, pe_ttm: 0.5 });
  ok(sc2.factorUsed.length === 1, '缺失因子被剔除，只保留 1 个');
  ok(near(sc2.effectiveWeights.momentum_20, 1), '剩余因子权重重新归一为 1', JSON.stringify(sc2.effectiveWeights));

  // 反向权重（做空方向）应翻转排序
  const sc3 = F.compositeScore(res, { momentum_20: -1 });
  ok(sc3.scores.AAA < sc3.scores.CCC, '负权重翻转排序');

  // 全因子缺失 → 全 null，不编造 0
  const sc4 = F.compositeScore(res, { pe_ttm: 1 });
  ok(Object.values(sc4.scores).every(v => v === null), '全因子缺失时得分全 null');

  // rankByScore 排序与排名
  const ranked = F.rankByScore(sc.scores);
  // 只断言相对次序：强势 AAA 必须排在下跌 CCC 之前（DDD 为高振幅正弦序列，
  // 末 20 日恰好落在波峰，短窗动量可以更高，属正常现象）
  const posAAA = ranked.findIndex(x => x.symbol === 'AAA');
  const posCCC = ranked.findIndex(x => x.symbol === 'CCC');
  ok(posAAA >= 0 && posCCC >= 0 && posAAA < posCCC, 'rankByScore 中 AAA 排在 CCC 之前',
    `AAA@${posAAA} CCC@${posCCC}`);
  ok(ranked[0].rank === 1 && ranked[ranked.length - 1].rank === ranked.length, 'rankByScore 名次连续');
}

// ===== 12. 边界与健壮性 =====
{
  ok(F.buildFactorPanel({}, ['momentum_20']).symbols.length === 0, '空面板不崩');
  ok(F.computeFactors(null, ['momentum_20']).momentum_20 === null, 'null K 线返回 null 不崩');
  ok(F.computeFactors([], ['momentum_20']).momentum_20 === null, '空 K 线返回 null 不崩');
  // 含脏数据（0 价 / NaN / 缺字段）应被过滤而非污染
  const dirty = [
    kline(10, 0), kline(0, 1), kline(NaN, 2), { date: 'x' },
    ...growthSeries(11, 40, 0.003)
  ];
  const fd = F.computeFactors(dirty, ['momentum_20']);
  ok(fd.momentum_20 != null && isFinite(fd.momentum_20), '脏数据过滤后仍能算出有限值', String(fd.momentum_20));
  // 不存在的因子名
  const fn = F.computeFactors(growthSeries(10, 40, 0.01), ['not_a_factor']);
  ok(fn.not_a_factor === null, '未知因子名返回 null');
}

console.log(`\n${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
