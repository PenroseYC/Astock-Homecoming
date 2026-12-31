/* Astock-Homecoming · 横截面因子库（自动选股 Phase 0）
 *
 * 职责边界：
 *   1. 单标的「原始因子」计算（point-in-time，只用已完成 K 线，不假设未来数据）
 *   2. 截面标准化：去极值（winsorize）→ Z-score / 分位排名 → 可选市值中性化
 *   3. 多因子合成打分（按权重加权，缺失因子自动在可用因子间重新归一）
 *
 * 本模块是纯函数，不碰 DOM、不碰网络：浏览器全局 root.Factors，Node require 单测可用。
 * 服务端 server.py 的 /api/factors 与此处保持同一套公式定义（见 FACTOR_DEFS），
 * 并有 tests/factor_parity.py 逐项比对两端数值。
 */
(function (root, factory) {
  const TA = (typeof module === 'object' && module.exports)
    ? require('./indicators.js')
    : root.TA;
  const api = factory(TA);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Factors = api;
})(typeof self !== 'undefined' ? self : this, function (TA) {
  'use strict';

  const EPS = 1e-12;
  const TRADING_DAYS = 250;
  const r6 = v => Math.round((v + Number.EPSILON) * 1e6) / 1e6;

  // ===== 基础统计 =====
  function isNum(v) { return v != null && typeof v === 'number' && isFinite(v); }

  function mean(arr) {
    const a = (arr || []).filter(isNum);
    if (!a.length) return null;
    let s = 0;
    for (const v of a) s += v;
    return s / a.length;
  }

  function stdev(arr) {
    const a = (arr || []).filter(isNum);
    if (a.length < 2) return null;
    const m = mean(a);
    let sq = 0;
    for (const v of a) sq += (v - m) * (v - m);
    return Math.sqrt(sq / (a.length - 1));
  }

  // ===== K 线清洗 =====
  // 防御：链路上若误传非数组（如缓存键字符串、包装对象），一律按空数据处理，
  // 避免 (klines || []).filter 在真值非数组时抛 TypeError。
  function validKlines(klines) {
    if (!Array.isArray(klines)) return [];
    return klines.filter(k => k && isFinite(Number(k.close)) && Number(k.close) > 0);
  }

  function closesOf(klines) {
    return validKlines(klines).map(k => Number(k.close));
  }

  // 日简单收益率序列（长度 = K 线数 - 1）
  function returnsOf(klines) {
    const cs = closesOf(klines);
    const out = [];
    for (let i = 1; i < cs.length; i++) {
      out.push(cs[i - 1] > 0 ? cs[i] / cs[i - 1] - 1 : 0);
    }
    return out;
  }

  // N 日累计收益：T / (T-N) - 1
  function retOver(klines, n) {
    const cs = closesOf(klines);
    if (cs.length < n + 1) return null;
    const a = cs[cs.length - 1 - n];
    const b = cs[cs.length - 1];
    if (!(a > 0) || !(b > 0)) return null;
    return b / a - 1;
  }

  // ===== 技术因子实现 =====
  // 年化波动率（样本标准差 × sqrt(250)）
  function volatility(klines, n) {
    const r = returnsOf(klines).slice(-n);
    if (r.length < Math.max(5, Math.floor(n * 0.6))) return null;
    const sd = stdev(r);
    return sd == null ? null : sd * Math.sqrt(TRADING_DAYS);
  }

  // 下行风险：目标半方差年化（MAR = 0），分母为全部样本数（Sortino 标准口径，
  // 而非仅负收益个数），因此恒有 downsideRisk <= volatility。
  function downsideRisk(klines, n) {
    const r = returnsOf(klines).slice(-n);
    if (r.length < Math.max(5, Math.floor(n * 0.6))) return null;
    let sq = 0;
    for (const v of r) if (v < 0) sq += v * v;
    if (sq === 0) return 0;
    return Math.sqrt(sq / r.length) * Math.sqrt(TRADING_DAYS);
  }

  // 夏普（无风险利率取 0，与回测口径一致）
  function sharpe(klines, n) {
    const r = returnsOf(klines).slice(-n);
    if (r.length < Math.max(10, Math.floor(n * 0.6))) return null;
    const m = mean(r), sd = stdev(r);
    if (m == null || sd == null || sd < EPS) return null;
    return m / sd * Math.sqrt(TRADING_DAYS);
  }

  // 量能活跃度（20 日）：近 20 日均量 / 近 60 日均量。
  // 刻意不使用 K 线的 turnover 字段——腾讯源恒为 0、东财源为真实换手百分比，
  // 混用会让同一截面的不同标的口径不一致，导致排序失真。此处只用成交量，
  // 在全部数据源上语义一致。
  function turnover20(klines, n) {
    const nBars = n || 20;
    const vols = validKlines(klines).map(k => Number(k.volume)).filter(v => isFinite(v) && v > 0);
    if (vols.length < nBars) return null;
    const shortV = mean(vols.slice(-nBars));
    const longV = mean(vols.slice(-Math.max(nBars * 3, 60)));
    if (!(longV > 0) || shortV == null) return null;
    return shortV / longV;
  }

  // 资金流向：20 日「(收>开 ? +量 : 收<开 ? -量 : 0)」占总量比例，[-1, 1]
  function moneyFlow(klines, n) {
    const ks = validKlines(klines).slice(-n);
    if (ks.length < Math.max(5, Math.floor(n * 0.6))) return null;
    let net = 0, gross = 0;
    for (const k of ks) {
      const c = Number(k.close), o = Number(k.open), v = Number(k.volume);
      if (!isFinite(c) || !isFinite(o) || !isFinite(v) || v <= 0) continue;
      const sign = c > o ? 1 : (c < o ? -1 : 0);
      net += sign * v;
      gross += v;
    }
    return gross > 0 ? net / gross : null;
  }

  // ===== 因子注册表 =====
  // direction: +1 数值越大越看好；-1 数值越大越看空（仅作 UI 默认提示，
  //   合成打分的方向由模板权重的正负决定，避免双重取反）
  // kind: technical 由 K 线直接算；fundamental 需外部注入基本面面板（Phase 1 接入）
  const FACTOR_DEFS = {
    momentum_20: {
      label: '20日动量', kind: 'technical', direction: 1, minBars: 21,
      compute: k => retOver(k, 20)
    },
    momentum_60: {
      label: '60日动量', kind: 'technical', direction: 1, minBars: 61,
      compute: k => retOver(k, 60)
    },
    turnover_20: {
      label: '20日量能活跃度', kind: 'technical', direction: 1, minBars: 20,
      compute: k => turnover20(k, 20)
    },
    volatility_20: {
      label: '20日年化波动', kind: 'technical', direction: -1, minBars: 21,
      compute: k => volatility(k, 20)
    },
    downside_risk_20: {
      label: '20日下行风险', kind: 'technical', direction: -1, minBars: 21,
      compute: k => downsideRisk(k, 20)
    },
    sharpe_60: {
      label: '60日夏普', kind: 'technical', direction: 1, minBars: 61,
      compute: k => sharpe(k, 60)
    },
    rsi_14: {
      label: 'RSI(14)', kind: 'technical', direction: -1, minBars: 30,
      compute: k => TA.last(TA.rsi(k, 14))
    },
    short_reversal_5: {
      label: '5日反转(超跌为正)', kind: 'technical', direction: 1, minBars: 6,
      compute: k => { const r = retOver(k, 5); return r == null ? null : -r; }
    },
    money_flow_20: {
      label: '20日资金流向', kind: 'technical', direction: 1, minBars: 20,
      compute: k => moneyFlow(k, 20)
    },
    // ---- 基本面因子：Phase 1 由 /api/fundamentals 注入，缺失时合成打分自动降权 ----
    pe_ttm: { label: '市盈率TTM', kind: 'fundamental', direction: -1 },
    pb: { label: '市净率', kind: 'fundamental', direction: -1 },
    roe_ttm: { label: 'ROE(TTM)', kind: 'fundamental', direction: 1 },
    debt_to_equity: { label: '资产负债率', kind: 'fundamental', direction: -1 },
    ocf_to_revenue: { label: '经营现金流/营收', kind: 'fundamental', direction: 1 },
    dividend_yield: { label: '股息率', kind: 'fundamental', direction: 1 }
  };

  const TECHNICAL_FACTORS = Object.keys(FACTOR_DEFS).filter(n => FACTOR_DEFS[n].kind === 'technical');
  const FUNDAMENTAL_FACTORS = Object.keys(FACTOR_DEFS).filter(n => FACTOR_DEFS[n].kind === 'fundamental');

  // 单标的原始因子值：{name: number|null}
  function computeFactors(klines, names) {
    const out = {};
    for (const name of (names || TECHNICAL_FACTORS)) {
      const def = FACTOR_DEFS[name];
      if (!def) { out[name] = null; continue; }
      if (def.kind !== 'technical' || typeof def.compute !== 'function') { out[name] = null; continue; }
      const ks = validKlines(klines);
      if (ks.length < (def.minBars || 1)) { out[name] = null; continue; }
      let v = null;
      try { v = def.compute(ks); } catch (e) { v = null; }
      out[name] = isNum(v) ? r6(v) : null;
    }
    return out;
  }

  // ===== 截面标准化 =====
  // 去极值：按分位裁剪到 [q(p), q(1-p)]，p 默认 1%
  function winsorize(values, p) {
    p = p == null ? 0.01 : p;
    const out = values.slice();
    const idx = [];
    const clean = [];
    values.forEach((v, i) => { if (isNum(v)) { idx.push(i); clean.push(v); } });
    if (clean.length < 3) return out;
    const sorted = clean.slice().sort((a, b) => a - b);
    const loPos = Math.floor(sorted.length * p);
    const hiPos = Math.min(sorted.length - 1, Math.ceil(sorted.length * (1 - p)) - 1);
    const lo = sorted[loPos];
    const hi = sorted[Math.max(loPos, hiPos)];
    idx.forEach((i, k) => { out[i] = Math.min(hi, Math.max(lo, clean[k])); });
    return out;
  }

  // 截面 Z-score（样本标准差）；无有效值时返回 null，标准差为 0 时返回 0
  function zscore(values) {
    const clean = values.filter(isNum);
    if (clean.length < 2) return values.map(v => (isNum(v) ? 0 : null));
    const m = mean(clean);
    const sd = stdev(clean);
    if (!(sd > EPS)) return values.map(v => (isNum(v) ? 0 : null));
    return values.map(v => (isNum(v) ? (v - m) / sd : null));
  }

  // 截面分位排名：0（最差）~ 1（最好），并列取平均位次
  function rankPct(values) {
    const idx = [];
    values.forEach((v, i) => { if (isNum(v)) idx.push(i); });
    const out = values.map(() => null);
    if (!idx.length) return out;
    const sorted = idx.slice().sort((a, b) => values[a] - values[b]);
    const n = sorted.length;
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && values[sorted[j + 1]] === values[sorted[i]]) j++;
      const avgPos = (i + j) / 2;
      const pct = n > 1 ? avgPos / (n - 1) : 0.5;
      for (let k = i; k <= j; k++) out[sorted[k]] = r6(pct);
      i = j + 1;
    }
    return out;
  }

  // 市值中性化：对 ln(市值) 做一元 OLS，取残差；有效样本 < 8 时原值返回
  function neutralize(values, caps) {
    const out = values.slice();
    if (!caps || caps.length !== values.length) return out;
    const pairs = [];
    values.forEach((v, i) => {
      const c = caps[i];
      if (isNum(v) && isNum(c) && c > 0) pairs.push({ i, y: v, x: Math.log(c) });
    });
    if (pairs.length < 8) return out;
    const mx = mean(pairs.map(p => p.x));
    const my = mean(pairs.map(p => p.y));
    let sxy = 0, sxx = 0;
    for (const p of pairs) {
      sxy += (p.x - mx) * (p.y - my);
      sxx += (p.x - mx) * (p.x - mx);
    }
    const beta = sxx > EPS ? sxy / sxx : 0;
    const alpha = my - beta * mx;
    for (const p of pairs) out[p.i] = r6(p.y - (alpha + beta * p.x));
    return out;
  }

  /**
   * 构建截面因子面板。
   *
   * @param {Object} panel  { symbol: klines[] | { klines, fundamentals, raw } }
   *   - klines[]                 本地由 K 线现算（离线/单测/无服务端时使用）
   *   - { klines, fundamentals } 基本面因子由 fundamentals 注入
   *   - { raw }                  服务端 /api/factors 已算好的原始值，直接用（省掉 K 线传输）
   * @param {Array<string>} names 需要的因子名（省略 = 全部技术因子）
   * @param {Object} opts   { winsorP=0.01, neutralizeByCap=false, caps={symbol: 市值} }
   * @returns {{
   *   factorNames: string[], symbols: string[],
   *   raw: Object, z: Object, rank: Object,
   *   coverage: Object, usable: string[], missing: string[]
   * }}
   */
  function buildFactorPanel(panel, names, opts) {
    opts = opts || {};
    const winsorP = opts.winsorP == null ? 0.01 : opts.winsorP;
    const byCap = !!opts.neutralizeByCap;
    const capsMap = opts.caps || {};
    const symbols = Object.keys(panel || {}).sort();
    const factorNames = (names && names.length ? names : TECHNICAL_FACTORS).filter(n => FACTOR_DEFS[n]);

    const rawPanel = {};
    const zPanel = {};
    const rankPanel = {};
    const coverage = {};
    const usable = [];
    const missing = [];

    for (const name of factorNames) {
      const def = FACTOR_DEFS[name];
      const rawCol = {};
      let available = 0;

      for (const sym of symbols) {
        const entry = panel[sym];
        const klines = Array.isArray(entry) ? entry : (entry && entry.klines);
        let v = null;
        if (def.kind === 'fundamental') {
          const fund = entry && !Array.isArray(entry) ? entry.fundamentals : null;
          const fv = fund ? fund[name] : null;
          v = isNum(fv) ? fv : null;
        } else {
          const pre = (entry && !Array.isArray(entry) && entry.raw) ? entry.raw[name] : undefined;
          if (pre !== undefined) {
            v = isNum(pre) ? pre : null;
          } else {
            const computed = computeFactors(klines, [name]);
            v = computed[name];
          }
        }
        rawCol[sym] = v;
        if (isNum(v)) available++;
      }

      const total = symbols.length;
      const ratio = total ? available / total : 0;
      coverage[name] = { available, total, ratio: r6(ratio) };
      rawPanel[name] = rawCol;

      // 可用标准：至少 3 个标的且覆盖率不低于 30%
      if (available >= 3 && ratio >= 0.3) {
        usable.push(name);
        const arr = symbols.map(s => rawCol[s]);
        const wins = winsorize(arr, winsorP);
        const neutral = byCap ? neutralize(wins, symbols.map(s => capsMap[s])) : wins;
        const zs = zscore(neutral);
        const rk = rankPct(neutral);
        zPanel[name] = {};
        rankPanel[name] = {};
        symbols.forEach((s, i) => {
          zPanel[name][s] = zs[i];
          rankPanel[name][s] = rk[i];
        });
      } else {
        missing.push(name);
      }
    }

    return {
      factorNames, symbols, raw: rawPanel, z: zPanel, rank: rankPanel,
      coverage, usable, missing
    };
  }

  /**
   * 多因子合成打分。
   * 权重只在「可用因子」之间重新归一；单标的所有因子都缺失时得分为 null。
   *
   * @param {Object} panelResult buildFactorPanel 的返回值
   * @param {Object} weights     { factorName: weight }（可为负，等价于反向使用）
   * @param {Object} opts        { useRank=false 用分位排名替代 Z-score }
   * @returns {{ scores: Object, effectiveWeights: Object, factorUsed: string[], weightSum: number }}
   */
  function compositeScore(panelResult, weights, opts) {
    opts = opts || {};
    const src = opts.useRank ? (panelResult.rank || {}) : (panelResult.z || {});
    const symbols = panelResult.symbols || [];
    const w = weights || {};
    const factorUsed = [];
    const effectiveWeights = {};
    let wsum = 0;

    for (const name of Object.keys(w)) {
      if (!panelResult.usable || panelResult.usable.indexOf(name) < 0) continue;
      const wt = Number(w[name]);
      if (!isFinite(wt) || Math.abs(wt) < EPS) continue;
      factorUsed.push(name);
      effectiveWeights[name] = wt;
      wsum += Math.abs(wt);
    }

    const scores = {};
    if (!factorUsed.length || wsum < EPS) {
      for (const s of symbols) scores[s] = null;
      return { scores, effectiveWeights: {}, factorUsed: [], weightSum: 0 };
    }

    for (const name of factorUsed) effectiveWeights[name] = effectiveWeights[name] / wsum;

    for (const s of symbols) {
      let acc = 0, hit = 0;
      for (const name of factorUsed) {
        const v = src[name] ? src[name][s] : null;
        if (!isNum(v)) continue;
        acc += effectiveWeights[name] * v;
        hit++;
      }
      scores[s] = hit ? r6(acc) : null;
    }
    return { scores, effectiveWeights, factorUsed, weightSum: r6(wsum) };
  }

  // 按得分降序排名（null 排在最后，不参与排名）
  function rankByScore(scores) {
    const arr = Object.keys(scores || {})
      .filter(s => isNum(scores[s]))
      .map(s => ({ symbol: s, score: scores[s] }))
      .sort((a, b) => b.score - a.score);
    arr.forEach((x, i) => { x.rank = i + 1; });
    return arr;
  }

  return {
    // 基础工具
    mean, stdev, returnsOf, retOver, validKlines, closesOf,
    // 因子实现
    volatility, downsideRisk, sharpe, turnover20, moneyFlow,
    // 注册表
    FACTOR_DEFS, TECHNICAL_FACTORS, FUNDAMENTAL_FACTORS, computeFactors,
    // 截面处理
    winsorize, zscore, rankPct, neutralize, buildFactorPanel,
    compositeScore, rankByScore
  };
});
