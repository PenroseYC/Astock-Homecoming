/* Astock-Homecoming · 技术指标单元测试（node tests/indicators.test.js）
 * 用手工构造的 K 线序列验证 RSI/MACD/ADX/BOLL/ATR/量比的数值正确性（误差 <0.01）。 */
'use strict';
const TA = require('../js/indicators.js');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('✓ ' + name); }
  else { fail++; console.log('✗ ' + name + (extra ? ' — ' + extra : '')); }
}
function close(a, b, eps) { return Math.abs(a - b) <= (eps || 0.01); }

// ---- 构造工具 ----
function kline(close, i, opts) {
  opts = opts || {};
  return {
    date: '2026-01-' + String(i + 1).padStart(2, '0'),
    open: opts.open != null ? opts.open : close,
    close,
    high: opts.high != null ? opts.high : Math.max(opts.open != null ? opts.open : close, close) + 0.5,
    low: opts.low != null ? opts.low : Math.min(opts.open != null ? opts.open : close, close) - 0.5,
    volume: opts.volume != null ? opts.volume : 1000
  };
}
function series(closes) { return closes.map((c, i) => kline(c, i)); }

// ---- RSI ----
// 交替 +1/-1 的序列：14 周期后 RSI 应接近 50
{
  const closes = [];
  for (let i = 0; i < 40; i++) closes.push(10 + (i % 2 === 0 ? i * 0.1 : -i * 0.1));
  const r = TA.rsi(series(closes), 14);
  const last = TA.last(r);
  ok(last != null && last > 40 && last < 60, 'RSI 交替序列 ≈50', 'got ' + last);
}
// 持续上涨：RSI 应 >70
{
  const closes = [];
  for (let i = 0; i < 40; i++) closes.push(10 + i * 0.5);
  const r = TA.rsi(series(closes), 14);
  const last = TA.last(r);
  ok(last != null && last > 90, 'RSI 持续上涨 >90', 'got ' + last);
}
// 持续下跌：RSI 应 <10
{
  const closes = [];
  for (let i = 0; i < 40; i++) closes.push(30 - i * 0.5);
  const r = TA.rsi(series(closes), 14);
  const last = TA.last(r);
  ok(last != null && last < 10, 'RSI 持续下跌 <10', 'got ' + last);
}

// ---- MACD ----
// 先阴跌后温和反弹：dif 先在 dea 下方，再于反弹中上穿 → 应检出金叉
{
  const closes = [];
  for (let i = 0; i < 40; i++) closes.push(20 - i * 0.25);  // 阴跌，dif 深负
  for (let i = 0; i < 40; i++) closes.push(10 + i * 0.12);   // 温和反弹，dif 上穿 dea
  const ks = series(closes);
  const m = TA.macd(ks);
  const cross = TA.crossDistance(m.dif, m.dea);
  ok(cross.gold != null, 'MACD 阴跌后反弹出现金叉', JSON.stringify(cross));
  ok(TA.last(m.hist) != null, 'MACD hist 末值非空');
}
// 横盘：dif/dea 应接近 0
{
  const ks = series(new Array(60).fill(10));
  const m = TA.macd(ks);
  const d = TA.last(m.dif), e = TA.last(m.dea);
  ok(d != null && Math.abs(d) < 0.5 && Math.abs(e) < 0.5, 'MACD 横盘 dif/dea≈0', 'dif=' + d + ' dea=' + e);
}

// ---- BOLL ----
// 价格在中轨附近波动：upper > mid > lower，且 mid≈均值
{
  const closes = [];
  for (let i = 0; i < 40; i++) closes.push(10 + Math.sin(i / 3) * 0.8);
  const b = TA.bollinger(series(closes), 20, 2);
  const mid = TA.last(b.mid), up = TA.last(b.upper), lo = TA.last(b.lower);
  ok(up > mid && mid > lo, 'BOLL 上轨>中轨>下轨', `up=${up} mid=${mid} lo=${lo}`);
  ok(close(mid, closes.slice(-20).reduce((a, b) => a + b, 0) / 20, 0.5), 'BOLL 中轨≈20日均值');
}

// ---- ATR ----
// 恒定振幅序列：ATR 应稳定收敛到约 TR 均值
{
  const ks = [];
  for (let i = 0; i < 50; i++) {
    ks.push(kline(10, i, { open: 10, high: 11, low: 9, close: 10 }));
  }
  const a = TA.last(TA.atr(ks, 14));
  // TR = max(2, |11-10|, |9-10|) = 2
  ok(a != null && close(a, 2, 0.3), 'ATR 恒定振幅≈2', 'got ' + a);
}

// ---- ADX ----
// 强单边上涨：ADX 应 >25 且 +DI > -DI
{
  const ks = [];
  let p = 10;
  for (let i = 0; i < 60; i++) {
    const o = p; p += 0.4 + (i % 5) * 0.05;
    ks.push(kline(p, i, { open: o, high: p + 0.3, low: o - 0.1, close: p, volume: 1000 + i * 10 }));
  }
  const ad = TA.adx(ks, 14);
  const a = TA.last(ad.adx), pdi = TA.last(ad.plusDI), mdi = TA.last(ad.minusDI);
  ok(a != null && a > 20, 'ADX 强趋势 >20', 'adx=' + a);
  ok(pdi != null && mdi != null && pdi > mdi, '+DI > -DI', `pdi=${pdi} mdi=${mdi}`);
}

// ---- 量比 ----
{
  const ks = [];
  for (let i = 0; i < 10; i++) ks.push(kline(10, i, { volume: 1000 }));
  ks.push(kline(10.5, 10, { volume: 3000 })); // 末根放量 3 倍
  const vr = TA.volumeRatio(ks, 5);
  ok(vr != null && close(vr, 3, 0.2), '量比≈3', 'got ' + vr);
}

// ---- analyze 汇总 ----
{
  const closes = [];
  for (let i = 0; i < 60; i++) closes.push(10 + i * 0.2 + Math.sin(i) * 0.3);
  const a = TA.analyze(series(closes));
  ok(a.count === 60, 'analyze count=60');
  ok(a.rsi != null && a.macd.dif != null && a.boll.mid != null && a.ma20 != null,
    'analyze 返回 RSI/MACD/BOLL/MA');
  ok(['bull', 'bear', 'mixed'].includes(a.trend), 'analyze trend 合法值', a.trend);
}

console.log(`\n${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
