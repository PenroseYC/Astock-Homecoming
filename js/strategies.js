/* Astock-Homecoming · 策略卡牌回测沙盘（v1.3 S1）
 * 4 张经典策略卡：海龟突破 / 双均线 / RSI回摆 / ATR吊灯
 * js/strategies.js：纯函数模拟器（K线数组 → 信号序列 → 模拟净值），可单测。
 * 复用 js/indicators.js 的 TA 模块；浏览器全局 root.GameStrategies；Node require 可用。 */
(function (root, factory) {
  const TA = (typeof module === 'object' && module.exports)
    ? require('./indicators.js')
    : root.TA;
  const api = factory(TA);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GameStrategies = api;
})(typeof self !== 'undefined' ? self : this, function (TA) {
  'use strict';

  const r4 = v => Math.round((v + Number.EPSILON) * 10000) / 10000;

  // ===== 策略卡定义 =====
  const STRATEGIES = [
    {
      id: 'turtle', name: '🐢 海龟卡', cost: 30,
      desc: '突破 20 日高买入 / 跌破 10 日低卖出（Donchian 通道）',
      params: { entryPeriod: 20, exitPeriod: 10 }
    },
    {
      id: 'ma_cross', name: '⚖️ 双均线卡', cost: 30,
      desc: 'MA5 上穿 MA20 买入，下穿卖出（双均线交叉）',
      params: { fast: 5, slow: 20 }
    },
    {
      id: 'rsi_dip', name: '🐍 RSI 回摆卡', cost: 30,
      desc: 'RSI<30 买入超卖，RSI>70 卖出超买',
      params: { period: 14, oversold: 30, overbought: 70 }
    },
    {
      id: 'atr_trail', name: '🛡️ ATR 吊灯卡', cost: 30,
      desc: '持有中，收盘价回撤 3×ATR 止盈离场（吊灯止损）',
      params: { period: 14, mult: 3 }
    }
  ];

  // ===== 信号生成：返回 [{index, action: 'buy'|'sell', reason}] =====
  function signals(strategyId, klines) {
    const ks = klines || [];
    if (ks.length < 30) return [];
    const strat = STRATEGIES.find(s => s.id === strategyId);
    if (!strat) return [];
    const closes = ks.map(k => Number(k.close));
    const out = [];

    if (strategyId === 'turtle') {
      const { entryPeriod, exitPeriod } = strat.params;
      for (let i = entryPeriod; i < ks.length; i++) {
        const entryHigh = Math.max(...closes.slice(i - entryPeriod, i));
        const exitLow = Math.min(...closes.slice(i - exitPeriod, i));
        const c = closes[i];
        if (c > entryHigh) out.push({ index: i, action: 'buy', reason: '突破' + entryPeriod + '日高 ' + entryHigh.toFixed(2) });
        else if (c < exitLow) out.push({ index: i, action: 'sell', reason: '跌破' + exitPeriod + '日低 ' + exitLow.toFixed(2) });
      }
    } else if (strategyId === 'ma_cross') {
      const { fast, slow } = strat.params;
      const maF = TA.sma(closes, fast), maS = TA.sma(closes, slow);
      for (let i = 1; i < ks.length; i++) {
        if (maF[i] == null || maS[i] == null || maF[i - 1] == null || maS[i - 1] == null) continue;
        const prev = maF[i - 1] - maS[i - 1], cur = maF[i] - maS[i];
        if (prev <= 0 && cur > 0) out.push({ index: i, action: 'buy', reason: 'MA' + fast + '上穿MA' + slow });
        if (prev >= 0 && cur < 0) out.push({ index: i, action: 'sell', reason: 'MA' + fast + '下穿MA' + slow });
      }
    } else if (strategyId === 'rsi_dip') {
      const { period, oversold, overbought } = strat.params;
      const rsiArr = TA.rsi(ks, period);
      for (let i = 1; i < ks.length; i++) {
        if (rsiArr[i] == null) continue;
        if (rsiArr[i] < oversold) out.push({ index: i, action: 'buy', reason: 'RSI ' + rsiArr[i].toFixed(1) + ' 超卖' });
        else if (rsiArr[i] > overbought) out.push({ index: i, action: 'sell', reason: 'RSI ' + rsiArr[i].toFixed(1) + ' 超买' });
      }
    } else if (strategyId === 'atr_trail') {
      const { period, mult } = strat.params;
      const atrArr = TA.atr(ks, period);
      let highest = -Infinity, inPos = false, entryIdx = -1;
      for (let i = 0; i < ks.length; i++) {
        if (atrArr[i] == null) continue;
        const c = closes[i];
        if (!inPos) {
          // 入场：价格创 N 日新高（简化：突破前 10 日最高）
          const lookback = Math.min(10, i);
          const hh = Math.max(...closes.slice(Math.max(0, i - lookback), i));
          if (c > hh) { inPos = true; entryIdx = i; highest = c; }
        } else {
          highest = Math.max(highest, c);
          const trail = highest - mult * atrArr[i];
          if (c < trail) {
            out.push({ index: i, action: 'sell', reason: '回撤' + mult + '×ATR止盈 ' + trail.toFixed(2) });
            inPos = false;
          }
        }
      }
    }
    return out;
  }

  // ===== 回测模拟：信号序列 + K线 → 净值曲线 + 统计 =====
  function backtest(strategyId, klines, opts) {
    opts = opts || {};
    const initial = opts.initial || 100000; // 模拟资金
    const posPct = opts.posPct || 0.95;      // 单次满仓比例
    const feeRate = opts.feeRate || 0.00025; // 佣金
    const ks = klines || [];
    if (ks.length < 30) return { ok: false, reason: '数据不足', curve: [], stats: {} };
    const sigs = signals(strategyId, ks);
    const closes = ks.map(k => Number(k.close));
    let cash = initial, qty = 0, entryPrice = 0;
    const curve = [{ index: 0, date: ks[0].date, nav: 1, cash, pos: 0 }];
    let sigIdx = 0, trades = 0, wins = 0, losses = 0, totalRet = 0;

    for (let i = 1; i < ks.length; i++) {
      const price = closes[i];
      // 先处理信号（用当日收盘价成交）
      while (sigIdx < sigs.length && sigs[sigIdx].index <= i) {
        const sig = sigs[sigIdx];
        if (sig.action === 'buy' && qty === 0 && cash > price) {
          const amount = cash * posPct;
          const fee = amount * feeRate;
          qty = Math.floor((amount - fee) / price / 100) * 100;
          if (qty > 0) {
            entryPrice = price;
            cash -= qty * price + fee;
            trades++;
          }
        } else if (sig.action === 'sell' && qty > 0) {
          const amount = qty * price;
          const fee = amount * feeRate + amount * 0.0005; // 印花税
          const ret = (price - entryPrice) / entryPrice;
          totalRet += ret;
          if (ret > 0) wins++; else losses++;
          cash += amount - fee;
          qty = 0; entryPrice = 0;
          trades++;
        }
        sigIdx++;
      }
      // 估值
      const mv = qty * price;
      const nav = cash + mv;
      const navRatio = nav / initial;
      curve.push({ index: i, date: ks[i].date, nav: r4(navRatio), cash: r4(cash), pos: qty });
    }
    // 期末强制平仓
    if (qty > 0) {
      const price = closes[closes.length - 1];
      const amount = qty * price;
      const fee = amount * feeRate + amount * 0.0005;
      const ret = (price - entryPrice) / entryPrice;
      totalRet += ret;
      if (ret > 0) wins++; else losses++;
      cash += amount - fee;
      qty = 0;
      trades++;
    }
    const finalNav = (cash + qty * closes[closes.length - 1]) / initial;
    const navs = curve.map(c => c.nav);
    const peak = Math.max(...navs);
    const maxDD = navs.reduce((m, v) => Math.max(m, peak - v), 0) / peak;
    return {
      ok: true,
      strategy: strategyId,
      curve,
      stats: {
        finalNav: r4(finalNav), totalReturn: r4((finalNav - 1) * 100),
        maxDrawdown: r4(maxDD * 100), trades, winRate: trades ? r4(wins / trades * 100) : 0,
        avgReturn: trades ? r4(totalRet / trades * 100) : 0,
        signals: sigs.length
      }
    };
  }

  // ===== 军师对比：跑赢军师净值 → 胜场 =====
  function compareWithStrategist(memberNavCurve, strategyId, klines) {
    const bt = backtest(strategyId, klines);
    if (!bt.ok) return { ok: false, reason: bt.reason };
    const stratNav = bt.curve.map(c => c.nav);
    const memberNav = memberNavCurve || [];
    // 对齐长度（取较短者）
    const len = Math.min(stratNav.length, memberNav.length);
    if (len < 2) return { ok: false, reason: '曲线数据不足' };
    const memberFinal = memberNav[len - 1];
    const stratFinal = stratNav[len - 1];
    const beat = memberFinal > stratFinal;
    const excess = r4((memberFinal - stratFinal) * 100);
    return { ok: true, beat, memberFinal: r4(memberFinal), stratFinal: r4(stratFinal), excess, stats: bt.stats };
  }

  return { STRATEGIES, signals, backtest, compareWithStrategist };
});
