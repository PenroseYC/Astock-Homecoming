/* Astock-Homecoming · 策略卡牌单测（node tests/strategies.test.js） */
'use strict';
const S = require('../js/strategies.js');
const TA = require('../js/indicators.js');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('✓ ' + name); }
  else { fail++; console.log('✗ ' + name + (extra ? ' — ' + extra : '')); }
}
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

// ---- 海龟卡：突破 20 日高买入 ----
{
  const closes = [];
  for (let i = 0; i < 30; i++) closes.push(10 + Math.sin(i / 5) * 0.5);
  closes.push(15); // 突破
  for (let i = 31; i < 40; i++) closes.push(15 + (i - 30) * 0.1);
  const ks = series(closes);
  const sigs = S.signals('turtle', ks);
  ok(sigs.length > 0, '海龟卡产生信号');
  ok(sigs.some(s => s.action === 'buy'), '海龟卡有买入信号');
}

// ---- 双均线卡：金叉买入 + 死叉卖出 ----
{
  const closes = [];
  for (let i = 0; i < 40; i++) closes.push(20 - i * 0.4); // 下跌
  for (let i = 40; i < 60; i++) closes.push(4 + i * 0.4);  // 上涨（金叉）
  for (let i = 60; i < 90; i++) closes.push(28 - (i - 60) * 0.5); // 下跌（死叉）
  const ks = series(closes);
  const sigs = S.signals('ma_cross', ks);
  ok(sigs.some(s => s.action === 'buy'), '双均线卡金叉买入');
  ok(sigs.some(s => s.action === 'sell'), '双均线卡死叉卖出', JSON.stringify(sigs.slice(0, 5)));
}

// ---- RSI 回摆卡：超卖买入 ----
{
  const closes = [];
  for (let i = 0; i < 40; i++) closes.push(20 - i * 0.5); // 下跌至超卖
  for (let i = 40; i < 60; i++) closes.push(0.5 + i * 0.2); // 反弹
  const ks = series(closes);
  const sigs = S.signals('rsi_dip', ks);
  ok(sigs.some(s => s.action === 'buy' && s.reason.includes('超卖')), 'RSI卡超卖买入');
}

// ---- ATR 吊灯卡：回撤止盈 ----
{
  const closes = [];
  for (let i = 0; i < 30; i++) closes.push(10 + i * 0.2); // 上涨
  for (let i = 30; i < 40; i++) closes.push(16 - (i - 30) * 0.8); // 回撤
  const ks = series(closes);
  const sigs = S.signals('atr_trail', ks);
  ok(sigs.some(s => s.action === 'sell'), 'ATR吊灯卡回撤卖出');
}

// ---- 回测模拟 ----
{
  const closes = [];
  for (let i = 0; i < 60; i++) closes.push(10 + Math.sin(i / 8) * 2 + i * 0.05);
  const ks = series(closes);
  const bt = S.backtest('ma_cross', ks);
  ok(bt.ok, '回测成功');
  ok(bt.curve.length === ks.length, '净值曲线长度匹配');
  ok(bt.stats.finalNav > 0, '最终净值为正', 'nav=' + bt.stats.finalNav);
  ok(bt.stats.trades >= 0, '交易次数非负');
}

// ---- 军师对比 ----
{
  const closes = [];
  for (let i = 0; i < 60; i++) closes.push(10 + i * 0.1 + Math.sin(i / 5) * 0.5);
  const ks = series(closes);
  const bt = S.backtest('ma_cross', ks);
  const memberCurve = bt.curve.map(c => c.nav);
  const cmp = S.compareWithStrategist(memberCurve, 'ma_cross', ks);
  ok(cmp.ok, '军师对比成功');
  ok(typeof cmp.beat === 'boolean', 'beat 字段为布尔');
  ok(cmp.excess != null, 'excess 字段存在');
}

console.log(`\n${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
