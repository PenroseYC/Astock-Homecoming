/* Astock-Homecoming · 技术指标纯函数模块（K线/鉴宝/雷达/策略卡共用）
 * 所有算法为经典公开定义（Wilder 1978 / John J. Murphy），自行实现，无外部依赖。
 * 输入约定：klines 为按时间升序的数组，每项至少含 {close, high, low, volume}。
 * 模块同时支持浏览器全局 root.TA 与 Node require，便于单测。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.TA = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const r4 = v => Math.round((v + Number.EPSILON) * 10000) / 10000;

  function closesOf(klines) {
    return (klines || []).map(k => Number(k.close)).filter(v => isFinite(v) && v > 0);
  }

  // Wilder 指数移动平均
  function ema(values, period) {
    const out = new Array(values.length).fill(null);
    if (!values.length || period < 1) return out;
    if (values.length < period) {
      out[out.length - 1] = values[values.length - 1];
      return out;
    }
    let sum = 0;
    for (let i = 0; i < period; i++) sum += values[i];
    let prev = sum / period;
    out[period - 1] = prev;
    const k = 2 / (period + 1);
    for (let i = period; i < values.length; i++) {
      prev = values[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  // Wilder 平滑（RSI / ATR / ADX 共用）
  function wilder(values, period) {
    const out = new Array(values.length).fill(null);
    if (values.length < period + 1) return out;
    let sum = 0;
    for (let i = 1; i <= period; i++) sum += values[i];
    let prev = sum / period;
    out[period] = prev;
    for (let i = period + 1; i < values.length; i++) {
      prev = (prev * (period - 1) + values[i]) / period;
      out[i] = prev;
    }
    return out;
  }

  // RSI(14)：Wilder 平滑，返回与输入等长的序列（前 period 项为 null）
  function rsi(klines, period) {
    period = period || 14;
    const closes = closesOf(klines);
    const n = (klines || []).length;
    const out = new Array(n).fill(null);
    if (closes.length !== n || n <= period) return out;
    const gains = [], losses = [];
    for (let i = 1; i < n; i++) {
      const d = closes[i] - closes[i - 1];
      gains.push(Math.max(d, 0));
      losses.push(Math.max(-d, 0));
    }
    const ag = wilder(gains, period);
    const al = wilder(losses, period);
    for (let i = 0; i < n; i++) {
      const g = ag[i - 1], l = al[i - 1];
      if (g == null || l == null) continue;
      out[i] = l === 0 ? 100 : r4(100 - 100 / (1 + g / l));
    }
    return out;
  }

  // MACD(12,26,9)：返回 { dif, dea, hist }，与输入等长
  function macd(klines, fast, slow, signal) {
    fast = fast || 12; slow = slow || 26; signal = signal || 9;
    const closes = closesOf(klines);
    const n = (klines || []).length;
    const nil = () => new Array(n).fill(null);
    if (closes.length !== n || n < slow + signal) return { dif: nil(), dea: nil(), hist: nil() };
    const ef = ema(closes, fast), es = ema(closes, slow);
    const dif = closes.map((c, i) => (ef[i] != null && es[i] != null) ? ef[i] - es[i] : null);
    // 信号线对 dif 做 EMA（跳过 null 前缀）
    const validIdx = dif.findIndex(v => v != null);
    const dea = nil();
    if (validIdx >= 0) {
      const seg = dif.slice(validIdx);
      const ed = ema(seg, signal);
      for (let i = 0; i < ed.length; i++) dea[validIdx + i] = ed[i];
    }
    const hist = dif.map((d, i) => (d != null && dea[i] != null) ? (d - dea[i]) * 2 : null);
    return { dif, dea, hist };
  }

  // 布林带(20,2)：返回 { mid, upper, lower }
  function bollinger(klines, period, mult) {
    period = period || 20; mult = mult == null ? 2 : mult;
    const closes = closesOf(klines);
    const n = (klines || []).length;
    const nil = () => new Array(n).fill(null);
    const mid = nil(), upper = nil(), lower = nil();
    for (let i = period - 1; i < n; i++) {
      let sum = 0;
      for (let j = i - period + 1; j <= i; j++) sum += closes[j];
      const avg = sum / period;
      let sq = 0;
      for (let j = i - period + 1; j <= i; j++) sq += (closes[j] - avg) * (closes[j] - avg);
      const sd = Math.sqrt(sq / period);
      mid[i] = avg; upper[i] = avg + mult * sd; lower[i] = avg - mult * sd;
    }
    return { mid, upper, lower };
  }

  // ATR(14)：真实波幅 Wilder 平滑，返回绝对值序列
  function atr(klines, period) {
    period = period || 14;
    const ks = klines || [];
    const n = ks.length;
    const out = new Array(n).fill(null);
    if (n <= period) return out;
    const tr = new Array(n).fill(null);
    for (let i = 1; i < n; i++) {
      const h = Number(ks[i].high), l = Number(ks[i].low), pc = Number(ks[i - 1].close);
      if (![h, l, pc].every(isFinite)) continue;
      tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    }
    const seg = tr.slice(1).map(v => v == null ? 0 : v);
    const sm = wilder(seg, period);
    for (let i = 0; i < sm.length; i++) {
      if (sm[i] != null) out[i + 1] = sm[i];
    }
    return out;
  }

  // ADX(14)：Wilder 方向指标 + 趋向指数
  function adx(klines, period) {
    period = period || 14;
    const ks = klines || [];
    const n = ks.length;
    const out = { adx: new Array(n).fill(null), plusDI: new Array(n).fill(null), minusDI: new Array(n).fill(null) };
    if (n <= period * 2) return out;
    const tr = [], pdm = [], mdm = [];
    for (let i = 1; i < n; i++) {
      const up = Number(ks[i].high) - Number(ks[i - 1].high);
      const dn = Number(ks[i - 1].low) - Number(ks[i].low);
      pdm.push(up > dn && up > 0 ? up : 0);
      mdm.push(dn > up && dn > 0 ? dn : 0);
      tr.push(Math.max(
        Number(ks[i].high) - Number(ks[i].low),
        Math.abs(Number(ks[i].high) - Number(ks[i - 1].close)),
        Math.abs(Number(ks[i].low) - Number(ks[i - 1].close))
      ));
    }
    const str_ = wilder(tr, period), sp = wilder(pdm, period), sm = wilder(mdm, period);
    const dx = new Array(n).fill(null);
    for (let i = 0; i < n - 1; i++) {
      const t = str_[i], p = sp[i], m = sm[i];
      if (t == null || !t) continue;
      const pdi = p / t * 100, mdi = m / t * 100;
      out.plusDI[i + 1] = r4(pdi); out.minusDI[i + 1] = r4(mdi);
      const sum = pdi + mdi;
      dx[i + 1] = sum ? Math.abs(pdi - mdi) / sum * 100 : 0;
    }
    // ADX = DX 的 Wilder 平滑（首个有效 DX 起 period 项后输出）
    const firstDx = dx.findIndex(v => v != null);
    if (firstDx < 0) return out;
    const seg = dx.slice(firstDx);
    const adxSm = wilder(seg, period);
    for (let i = 0; i < adxSm.length; i++) {
      if (adxSm[i] != null) out.adx[firstDx + i] = r4(adxSm[i]);
    }
    return out;
  }

  // 量比：当日成交量 / 前 N 日均量
  function volumeRatio(klines, period) {
    period = period || 5;
    const ks = klines || [];
    const n = ks.length;
    if (n < period + 1) return null;
    let sum = 0;
    for (let i = n - 1 - period; i < n - 1; i++) sum += Number(ks[i].volume) || 0;
    const avg = sum / period;
    const today = Number(ks[n - 1].volume) || 0;
    return avg > 0 ? r4(today / avg) : null;
  }

  // 简单移动平均
  function sma(values, period) {
    const out = new Array(values.length).fill(null);
    if (period < 1) return out;
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  // 取序列最后一个非 null 值
  function last(series) {
    if (!series) return null;
    for (let i = series.length - 1; i >= 0; i--) if (series[i] != null) return series[i];
    return null;
  }

  // 最近一次金叉/死叉距今几根 K 线（正数=几根前发生；0=当根；null=未出现过）
  function crossDistance(a, b) {
    // a、b 等长序列；返回 dif-dea 类金叉(上穿)/死叉(下穿)最近一次的索引距末尾距离
    if (!a || !b || a.length !== b.length) return { gold: null, dead: null };
    let gold = null, dead = null;
    for (let i = 1; i < a.length; i++) {
      if (a[i] == null || b[i] == null || a[i - 1] == null || b[i - 1] == null) continue;
      const prev = a[i - 1] - b[i - 1], cur = a[i] - b[i];
      if (prev <= 0 && cur > 0) gold = i;
      if (prev >= 0 && cur < 0) dead = i;
    }
    const n = a.length;
    return {
      gold: gold == null ? null : n - 1 - gold,
      dead: dead == null ? null : n - 1 - dead
    };
  }

  // 汇总：给一段 K 线返回全部指标的「最新值 + 序列」
  function analyze(klines) {
    const ks = klines || [];
    const closes = closesOf(ks);
    const macdRes = macd(ks);
    const boll = bollinger(ks);
    const adxRes = adx(ks);
    const atrRes = atr(ks);
    const rsiRes = rsi(ks);
    const ma5 = sma(closes, 5), ma20 = sma(closes, 20);
    const cross = crossDistance(macdRes.dif, macdRes.dea);
    const lastClose = closes.length ? closes[closes.length - 1] : null;
    const bollPos = (lastClose != null && boll.lower[boll.lower.length - 1] != null)
      ? (lastClose - boll.lower[boll.lower.length - 1])
        / Math.max(1e-9, boll.upper[boll.upper.length - 1] - boll.lower[boll.lower.length - 1])
      : null;
    return {
      count: ks.length,
      close: lastClose,
      rsi: last(rsiRes), rsiSeries: rsiRes,
      macd: { dif: last(macdRes.dif), dea: last(macdRes.dea), hist: last(macdRes.hist),
              difSeries: macdRes.dif, deaSeries: macdRes.dea, histSeries: macdRes.hist },
      macdCross: cross,
      adx: last(adxRes.adx), plusDI: last(adxRes.plusDI), minusDI: last(adxRes.minusDI),
      boll: { mid: last(boll.mid), upper: last(boll.upper), lower: last(boll.lower),
              position: bollPos == null ? null : r4(bollPos) },
      atr: last(atrRes), atrSeries: atrRes,
      volRatio: volumeRatio(ks),
      ma5: last(ma5), ma20: last(ma20),
      trend: maAlignment(last(ma5), last(ma20), lastClose)
    };
  }

  function maAlignment(ma5, ma20, close) {
    if (ma5 == null || ma20 == null || close == null) return 'unknown';
    if (ma5 > ma20 && close > ma5) return 'bull';
    if (ma5 < ma20 && close < ma5) return 'bear';
    return 'mixed';
  }

  // ATR 百分比（相对现价）
  function atrPct(klines, period) {
    const a = last(atr(klines, period));
    const closes = closesOf(klines);
    const c = closes.length ? closes[closes.length - 1] : 0;
    return (a != null && c > 0) ? r4(a / c * 100) : null;
  }

  // 六指标战术摘要（供鉴宝/雷达/策略卡共用）：返回 {rsi, macdCross, adx, bollPos, atrPct, volRatio, trend}
  function tacticalSummary(klines) {
    const a = analyze(klines || []);
    const atrPctV = atrPct(klines);
    const volRatioV = a.volRatio;
    // MACD 交叉：最近一次金叉/死叉距今几根K线
    const cross = a.macdCross || { gold: null, dead: null };
    const macdState = cross.gold != null && (cross.dead == null || cross.gold < cross.dead)
      ? 'gold' : (cross.dead != null ? 'dead' : 'none');
    // 趋势：MA5/MA20 排列 + 收盘位置
    const trendState = a.trend;
    // 动量：RSI 分档
    const rsiV = a.rsi;
    const momentum = rsiV == null ? 'unknown'
      : rsiV < 30 ? 'oversold' : rsiV > 75 ? 'overbought'
      : rsiV < 45 ? 'weak' : rsiV > 60 ? 'strong' : 'neutral';
    // 位置：布林带位置 0~1
    const bollPosV = a.boll.position;
    const position = bollPosV == null ? 'unknown'
      : bollPosV < 0.15 ? 'belowLower' : bollPosV < 0.4 ? 'lowerHalf'
      : bollPosV > 0.85 ? 'aboveUpper' : bollPosV > 0.6 ? 'upperHalf' : 'mid';
    // 烈度：ATR% 分档
    const atrPctV2 = atrPctV;
    const intensity = atrPctV2 == null ? 'unknown'
      : atrPctV2 > 6 ? 'extreme' : atrPctV2 > 3 ? 'high' : atrPctV2 > 1.5 ? 'mid' : 'low';
    // 兵力：量比分档
    const volV = volRatioV;
    const force = volV == null ? 'unknown'
      : volV > 2 ? 'surge' : volV > 1.3 ? 'active' : volV < 0.7 ? 'shrink' : 'normal';
    return {
      rsi: rsiV, macd: macdState, macdCross: cross, adx: a.adx,
      bollPos: bollPosV, atrPct: atrPctV2, volRatio: volV,
      trend: trendState, momentum, position, intensity, force,
      raw: a
    };
  }

  // 简易评级（v1.2 A2 用）：输入 tacticalSummary 结果，返回 S/A/B/C/D
  function gradeOf(sum) {
    if (!sum) return 'C';
    const { trend, momentum, position, intensity, force, macd } = sum;
    const bullish = trend === 'bull';
    const hot = force === 'surge' || force === 'active';
    const freshCross = macd === 'gold' && (sum.macdCross.gold != null && sum.macdCross.gold <= 5);
    const oversold = momentum === 'oversold';
    const dangerous = momentum === 'overbought' || intensity === 'extreme';
    const weakTrend = trend === 'bear';
    if (dangerous && !hot) return 'C';
    if (weakTrend && !hot && !oversold) return 'D';
    if (bullish && hot && freshCross) return 'S';
    if (bullish || hot || freshCross || oversold) return 'A';
    return 'B';
  }

  return {
    ema, wilder, rsi, macd, bollinger, atr, adx, volumeRatio, sma,
    crossDistance, analyze, tacticalSummary, gradeOf, last, atrPct, closesOf, maAlignment
  };
});
