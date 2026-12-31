/* 打倒A股大魔王 · 军师自动驾驶：选股与调仓引擎（Phase 1）
 *
 * 定位：对应 QuantDinger Strategy V2 的组合轮动策略，落到本项目的回合制 T+1 模拟上。
 *   - 模板（军师）    → 因子组合 + topN + 调仓频率 + 权重模式 + 风控上限
 *   - on_rebalance    → planRebalance：先卖后买，按目标权重换算成整手指令
 *   - order_target_%  → buildTargetWeights → 目标市值 → 目标手数
 *
 * 纯函数模块：不读写存档、不发请求。执行落盘由 js/engine.js 负责，
 * 这样调仓规划可以单独单测，也保证同一份规划在回放/复盘里可复现。
 *
 * 军师是免费基础功能：模板不含任何声望成本、抽取或顾问费。
 */
(function (root, factory) {
  const F = (typeof module === 'object' && module.exports)
    ? require('./factors.js')
    : root.Factors;
  const api = factory(F);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.AutoPilot = api;
})(typeof self !== 'undefined' ? self : this, function (F) {
  'use strict';

  const EPS = 1e-12;
  const r4 = v => Math.round((v + Number.EPSILON) * 1e4) / 1e4;
  const r2 = v => Math.round((v + Number.EPSILON) * 1e2) / 1e2;
  const TRADING_DAYS = 250;
  // 复用因子库的 K 线清洗与统计工具，避免两处实现出现口径偏差
  const validKlines = F.validKlines;
  const mean = F.mean;
  const stdev = F.stdev;

  // 调仓频率 → 交易日间隔。项目以「结算日」为最小时间步，用累计结算日数推进。
  const REBALANCE_INTERVAL = { daily: 1, weekly: 5, monthly: 21, quarterly: 63 };
  const REBALANCE_LABEL = { daily: '每日', weekly: '每周', monthly: '每月', quarterly: '每季' };

  // ===== 军师模板（全部免费）=====
  // factors: [{ name, weight }]，weight 的符号即方向（正=越大越好，负=越小越好）。
  // fallbackFactors: 首选因子全部无数据时启用的替代组，并在说明书里标注「已降级」。
  const AUTOPILOT_TEMPLATES = [
    {
      id: 'momentum',
      name: '🚀 动量先锋',
      desc: '追踪 20/60 日价格动量叠加量能放大，捕捉趋势延续。周调仓、等权持有。',
      style: '趋势跟踪',
      factors: [
        { name: 'momentum_20', weight: 0.5 },
        { name: 'momentum_60', weight: 0.3 },
        { name: 'turnover_20', weight: 0.2 }
      ],
      topN: 10,
      rebalanceFreq: 'weekly',
      weightMode: 'equal',
      maxPosition: 0.20,
      maxTurnover: 0.55,
      minScore: 0
    },
    {
      id: 'quality',
      name: '💎 质量护城河',
      desc: '高 ROE、低负债、现金流扎实的优质公司。月调仓、按得分加权。',
      style: '基本面质量',
      factors: [
        { name: 'roe_ttm', weight: 0.4 },
        { name: 'debt_to_equity', weight: -0.3 },
        { name: 'ocf_to_revenue', weight: 0.3 }
      ],
      fallbackFactors: [
        { name: 'sharpe_60', weight: 0.4 },
        { name: 'downside_risk_20', weight: -0.3 },
        { name: 'volatility_20', weight: -0.3 }
      ],
      topN: 15,
      rebalanceFreq: 'monthly',
      weightMode: 'factor',
      maxPosition: 0.15,
      maxTurnover: 0.40,
      minScore: 0
    },
    {
      id: 'value',
      name: '📊 价值深度',
      desc: '低 PE/PB 叠加高股息，寻找被低估的现金奶牛。月调仓、按得分加权。',
      style: '价值投资',
      factors: [
        { name: 'pe_ttm', weight: -0.4 },
        { name: 'pb', weight: -0.3 },
        { name: 'dividend_yield', weight: 0.3 }
      ],
      fallbackFactors: [
        { name: 'short_reversal_5', weight: 0.45 },
        { name: 'rsi_14', weight: -0.3 },
        { name: 'money_flow_20', weight: 0.25 }
      ],
      topN: 20,
      rebalanceFreq: 'monthly',
      weightMode: 'factor',
      maxPosition: 0.12,
      maxTurnover: 0.35,
      minScore: 0
    },
    {
      id: 'lowVol',
      name: '🛡️ 低波稳健',
      desc: '挑低波动、低下行风险的标的，按风险平价分配权重，力争回撤可控。',
      style: '防御稳健',
      factors: [
        { name: 'volatility_20', weight: -0.5 },
        { name: 'downside_risk_20', weight: -0.3 },
        { name: 'sharpe_60', weight: 0.2 }
      ],
      topN: 15,
      rebalanceFreq: 'weekly',
      weightMode: 'riskParity',
      maxPosition: 0.15,
      maxTurnover: 0.30,
      minScore: 0
    },
    {
      id: 'meanReversion',
      name: '🔄 均值回归',
      desc: '短期超跌 + RSI 低位 + 资金回流，做反弹。周调仓、等权持有。',
      style: '反转博弈',
      factors: [
        { name: 'rsi_14', weight: -0.4 },
        { name: 'short_reversal_5', weight: 0.3 },
        { name: 'money_flow_20', weight: 0.3 }
      ],
      topN: 10,
      rebalanceFreq: 'weekly',
      weightMode: 'equal',
      maxPosition: 0.18,
      maxTurnover: 0.60,
      minScore: 0
    },
    {
      id: 'multiFactor',
      name: '⚖️ 多因子均衡',
      desc: '动量、质量、价值、低波、量能五个维度同时打分，避免押注单一风格。',
      style: '多因子',
      factors: [
        { name: 'momentum_20', weight: 0.25 },
        { name: 'roe_ttm', weight: 0.25 },
        { name: 'pe_ttm', weight: -0.20 },
        { name: 'volatility_20', weight: -0.15 },
        { name: 'turnover_20', weight: 0.15 }
      ],
      fallbackFactors: [
        { name: 'momentum_20', weight: 0.30 },
        { name: 'sharpe_60', weight: 0.25 },
        { name: 'volatility_20', weight: -0.20 },
        { name: 'turnover_20', weight: 0.25 }
      ],
      topN: 20,
      rebalanceFreq: 'monthly',
      weightMode: 'factor',
      maxPosition: 0.12,
      maxTurnover: 0.35,
      minScore: 0
    }
  ];

  const TEMPLATE_BY_ID = {};
  for (const t of AUTOPILOT_TEMPLATES) TEMPLATE_BY_ID[t.id] = t;

  // 玩家可微调的范围：核心逻辑锁定，只允许在默认值的 ±20% 内调整
  const OVERRIDE_RANGE = 0.20;
  const OVERRIDABLE = ['topN', 'maxPosition', 'maxTurnover', 'minScore'];

  /**
   * 应用玩家微调：只接受白名单字段，且限制在默认值 ±20% 内。
   * @returns {{ template: object, applied: object, rejected: Array }}
   */
  function normalizeTemplate(template, customParams) {
    const base = typeof template === 'string' ? TEMPLATE_BY_ID[template] : template;
    if (!base) return { template: null, applied: {}, rejected: [{ field: '*', reason: '未知模板' }] };
    const applied = {};
    const rejected = [];
    const cp = customParams || {};
    for (const key of Object.keys(cp)) {
      if (OVERRIDABLE.indexOf(key) < 0) { rejected.push({ field: key, reason: '不允许调整的字段' }); continue; }
      const def = Number(base[key]);
      const want = Number(cp[key]);
      if (!isFinite(want)) { rejected.push({ field: key, reason: '不是有效数字' }); continue; }
      const lo = def - Math.abs(def) * OVERRIDE_RANGE;
      const hi = def + Math.abs(def) * OVERRIDE_RANGE;
      const val = Math.min(hi, Math.max(lo, want));
      if (Math.abs(val - want) > EPS) rejected.push({ field: key, reason: '超出 ±20% 允许范围，已截断为 ' + r4(val) });
      applied[key] = key === 'topN' ? Math.max(1, Math.round(val)) : r4(val);
    }
    return { template: Object.assign({}, base, applied), applied, rejected };
  }

  /**
   * 按因子可用性解析实际使用的因子权重。
   * 首选因子一个都用不了时启用 fallback，并标记 degraded。
   */
  function resolveFactors(template, panelResult) {
    const usable = (panelResult && panelResult.usable) || [];
    const pick = list => (list || []).filter(f => usable.indexOf(f.name) >= 0);

    const primary = pick(template.factors);
    if (primary.length) {
      const dropped = (template.factors || []).filter(f => usable.indexOf(f.name) < 0).map(f => f.name);
      return { weights: weightsOf(primary), factorUsed: primary.map(f => f.name), degraded: false, dropped };
    }
    const fb = pick(template.fallbackFactors);
    if (fb.length) {
      const dropped = (template.fallbackFactors || []).filter(f => usable.indexOf(f.name) < 0).map(f => f.name);
      return {
        weights: weightsOf(fb), factorUsed: fb.map(f => f.name), degraded: true,
        dropped,
        degradeReason: '首选因子（' + (template.factors || []).map(f => f.name).join('/') + '）暂无数据，已降级为技术因子替代组'
      };
    }
    return {
      weights: {}, factorUsed: [], degraded: true, dropped: [],
      degradeReason: '模板所需因子在本截面全部不可用'
    };
  }

  function weightsOf(list) {
    const out = {};
    for (const f of list || []) out[f.name] = Number(f.weight);
    return out;
  }

  // ===== 权重分配 =====
  // 目标仓位上限（留出现金应付费用与滑点）
  const DEFAULT_EXPOSURE = 0.95;

  // 把原始权重归一后逐个封顶（water-filling），保证每只 ≤ cap 且总和 = total
  function capAndNormalize(rawWeights, cap, total) {
    const keys = Object.keys(rawWeights || {}).filter(k => Number(rawWeights[k]) > 0);
    if (!keys.length || !(total > 0)) return {};
    let sum = 0;
    for (const k of keys) sum += Number(rawWeights[k]);
    if (!(sum > 0)) return {};
    const w = {};
    for (const k of keys) w[k] = Number(rawWeights[k]) / sum * total;
    const capV = Math.min(cap, total);
    for (let iter = 0; iter < 20; iter++) {
      const over = keys.filter(k => w[k] > capV + 1e-12);
      if (!over.length) break;
      let excess = 0;
      for (const k of over) { excess += w[k] - capV; w[k] = capV; }
      const under = keys.filter(k => w[k] < capV - 1e-12);
      const underSum = under.reduce((a, k) => a + w[k], 0);
      if (!under.length || underSum <= EPS) break;
      for (const k of under) w[k] += excess * (w[k] / underSum);
    }
    for (const k of keys) w[k] = r4(w[k]);
    return w;
  }

  /**
   * 由排名结果生成目标权重。
   * @param {Array} ranked  [{symbol, score, rank}]（已按得分降序）
   * @param {Object} template 已 merge 微调的模板
   * @param {Object} opts  { exposure=0.95, volatility={symbol: 波动率},
   *                         sectors={symbol: 板块}, maxSectorWeight=0 }
   * @returns {{ weights: Object, mode: string, note: string }}
   */
  function buildTargetWeights(ranked, template, opts) {
    opts = opts || {};
    const exposure = opts.exposure == null ? DEFAULT_EXPOSURE : opts.exposure;
    const list = (ranked || []).filter(x => x && x.symbol);
    if (!list.length) return { weights: {}, mode: template.weightMode, note: '无候选标的' };

    const mode = template.weightMode || 'equal';
    const cap = Number(template.maxPosition) || 0.2;
    let weights = {};

    if (mode === 'factor') {
      // 得分映射到正数区间后按比例分配
      const scores = list.map(x => Number(x.score));
      const minS = Math.min.apply(null, scores);
      const shifted = scores.map(s => s - minS + 0.25); // +0.25 保证最差标的仍有基础仓位
      const raw = {};
      list.forEach((x, i) => { raw[x.symbol] = shifted[i]; });
      weights = capAndNormalize(raw, cap, exposure);
    } else if (mode === 'riskParity') {
      const vol = opts.volatility || {};
      const raw = {};
      let usable = 0;
      for (const x of list) {
        const v = Number(vol[x.symbol]);
        if (isFinite(v) && v > EPS) { raw[x.symbol] = 1 / v; usable++; }
      }
      if (!usable) {
        const eq = {};
        for (const x of list) eq[x.symbol] = 1;
        weights = capAndNormalize(eq, cap, exposure);
        return finalizeWeights(weights, opts, 'equal', '波动率数据缺失，已退化为等权');
      }
      weights = capAndNormalize(raw, cap, exposure);
    } else {
      const eq = {};
      for (const x of list) eq[x.symbol] = 1;
      weights = capAndNormalize(eq, cap, exposure);
    }
    return finalizeWeights(weights, opts, mode, null);
  }

  // 统一出口：板块集中度上限 + 归一说明
  function finalizeWeights(weights, opts, mode, noteOverride) {
    let out = weights;
    const sectorCap = Number(opts && opts.maxSectorWeight) || 0;
    const sectors = opts && opts.sectors;
    if (sectorCap > 0 && sectorCap < 1 && sectors) {
      out = applySectorCap(out, sectors, sectorCap);
      return {
        weights: out, mode,
        note: noteOverride || ('板块集中度上限 ' + r4(sectorCap * 100) + '% 已生效')
      };
    }
    const notes = {
      equal: '等权分配',
      factor: '按因子得分加权（得分越高仓位越重）',
      riskParity: '按 1/波动率 风险平价分配'
    };
    return { weights: out, mode, note: noteOverride || notes[mode] || '等权分配' };
  }

  /**
   * 选股主入口：因子面板 → 合成打分 → 排名 → 前 topN → 目标权重。
   *
   * @param {Object} panel    { code: klines[] | { klines, fundamentals } }
   * @param {Object} template 已 merge 微调的模板
   * @param {Object} opts     { caps, winsorP, neutralizeByCap, exposure }
   */
  function selectCandidates(panel, template, opts) {
    opts = opts || {};
    const codes = Object.keys(panel || {});
    if (!codes.length) {
      return { ok: false, reason: '股票池为空', ranked: [], selected: [], weights: {}, report: null };
    }

    // 用模板涉及的全部因子构建面板（含 fallback），再决定实际用哪组
    const allNames = [];
    for (const f of (template.factors || []).concat(template.fallbackFactors || [])) {
      if (allNames.indexOf(f.name) < 0) allNames.push(f.name);
    }
    const panelResult = F.buildFactorPanel(panel, allNames, {
      winsorP: opts.winsorP,
      neutralizeByCap: opts.neutralizeByCap,
      caps: opts.caps
    });

    const resolved = resolveFactors(template, panelResult);
    if (!resolved.factorUsed.length) {
      return {
        ok: false, reason: resolved.degradeReason || '因子不可用',
        ranked: [], selected: [], weights: {}, panelResult, resolved, report: null
      };
    }

    const scored = F.compositeScore(panelResult, resolved.weights);
    const ranked = F.rankByScore(scored.scores);
    const minScore = Number(template.minScore) || 0;
    const passed = ranked.filter(x => x.score >= minScore);
    // 持仓只数上限必须在这里就生效：否则选 13 只却只能买 8 只，会长期半仓
    const maxNames = Math.max(1, Math.min(
      Math.round(Number(opts.maxNames) || 999),
      Math.max(1, Math.round(Number(template.topN) || 10))
    ));
    const selected = passed.slice(0, maxNames);

    // 波动率（风险平价用）
    const vol = {};
    for (const x of selected) {
      const raw = panelResult.raw.volatility_20 ? panelResult.raw.volatility_20[x.symbol] : null;
      if (raw != null) vol[x.symbol] = raw;
    }

    const tw = buildTargetWeights(selected, template, {
      exposure: opts.exposure,
      volatility: vol,
      sectors: opts.sectors,
      maxSectorWeight: opts.maxSectorWeight
    });

    // 板块封顶会压缩权重：若因此明显空仓，从后续排名里补给仍有额度的板块。
    // 否则「限集中度」会等价于「长期半仓」，策略实际仓位与设定不符。
    let weights = tw.weights;
    let finalSelected = selected;
    let weightNote = tw.weightNote;
    const sectorCap = Number(opts.maxSectorWeight) || 0;
    if (sectorCap > 0 && sectorCap < 1 && opts.sectors) {
      const expo = opts.exposure == null ? DEFAULT_EXPOSURE : Number(opts.exposure);
      let sumBefore = 0;
      for (const k of Object.keys(weights)) sumBefore += weights[k];
      if (sumBefore < expo - 0.02) {
        const filled = fillUnderweightSectors(
          ranked, weights, opts.sectors, sectorCap,
          template.maxPosition, expo,
          Math.max(maxNames * 3, maxNames + 10),
          maxNames
        );
        if (filled.addedCount > 0) {
          weights = filled.weights;
          finalSelected = ranked.filter(r => filled.pickedSymbols.has(r.symbol));
          let sumAfter = 0;
          for (const k of Object.keys(weights)) sumAfter += weights[k];
          weightNote = '板块上限 ' + Math.round(sectorCap * 100) + '% 生效，另从后续排名补入 '
            + filled.addedCount + ' 只以填满仓位（' + (sumBefore * 100).toFixed(0)
            + '% → ' + (sumAfter * 100).toFixed(0) + '%）';
        }
      }
      // 名额内再分配一次：把剩余仓位按单只上限均摊给已入选标的，
      // 避免「板块封顶后每只都只剩一点点」的低仓状态。
      if (finalSelected.length) {
        const reRaw = {};
        for (const x of finalSelected) reRaw[x.symbol] = 1;
        const capNow = Math.min(Number(template.maxPosition) || 0.2, expo);
        let redistributed = capAndNormalize(reRaw, capNow, expo);
        redistributed = applySectorCap(redistributed, opts.sectors, sectorCap);
        let sumRe = 0;
        for (const k of Object.keys(redistributed)) sumRe += redistributed[k];
        let sumOld = 0;
        for (const k of Object.keys(weights)) sumOld += weights[k];
        if (sumRe > sumOld + 0.005) {
          weights = redistributed;
          weightNote = (weightNote || '') + '；名额内已按单只上限均摊至 '
            + (sumRe * 100).toFixed(0) + '%';
        }
      }
    }

    return {
      ok: true,
      ranked,
      selected: finalSelected,
      weights,
      weightMode: tw.mode,
      weightNote,
      panelResult,
      resolved,
      degraded: resolved.degraded,
      degradeReason: resolved.degradeReason || '',
      filteredOut: ranked.length - passed.length,
      universeSize: codes.length
    };
  }

  // ===== 调仓规划 =====
  /**
   * 把目标权重换算成整手买卖指令。
   *
   * 约束（与引擎 tradeBuy/tradeSell 真实规则对齐）：
   *   - 100 股/手；A股 T+1：当日买入不可卖，只能卖出 sellableQty
   *   - 先卖后买（卖出回款才可能付得起买入）
   *   - 单只市值 ≤ nav × maxPosition
   *   - 单边换手率（卖出金额/净值）≤ maxTurnover
   *   - 持仓只数 ≤ maxPositions
   *
   * @param {Object} input
   *   holdings      [{ code, qty, sellableQty }]  sellableQty 省略时按 qty 处理
   *   prices        { code: price }
   *   targetWeights { code: weight }
   *   cash          可用现金
   *   nav           账户总权益（现金 + 持仓市值）
   *   lotSize       默认 100
   *   maxPosition   单只上限（占净值比例）
   *   maxTurnover   单边换手上限
   *   maxPositions  最多持仓只数
   *   minLotValue   单只最小建仓市值（低于此值不建仓，默认 0）
   *   feeReserve    现金预留比例（默认 0.02，用于覆盖佣金印花税）
   * @returns {{ orders, sells, buys, turnover, cashBefore, cashAfter, diagnostics }}
   */
  function planRebalance(input) {
    const o = input || {};
    const lotSize = Math.max(1, Math.round(Number(o.lotSize) || 100));
    const prices = o.prices || {};
    const nav = Number(o.nav) || 0;
    const cash0 = Number(o.cash) || 0;
    const maxPosition = Number(o.maxPosition) || 0.2;
    const maxTurnover = Number(o.maxTurnover) || 0.5;
    const maxPositions = Math.max(1, Math.round(Number(o.maxPositions) || 8));
    const minLotValue = Number(o.minLotValue) || 0;
    const feeReserve = o.feeReserve == null ? 0.02 : Number(o.feeReserve);

    const diagnostics = [];
    const sells = [];
    const buys = [];
    const orders = [];

    if (!(nav > 0)) {
      return {
        orders, sells, buys, turnover: 0, cashBefore: r2(cash0), cashAfter: r2(cash0),
        diagnostics: [{ code: '', type: 'skip', reason: '账户净值为 0，无法调仓' }]
      };
    }

    // ---- 当前持仓 ----
    const cur = {};
    for (const h of o.holdings || []) {
      const code = String(h && h.code || '');
      if (!code) continue;
      const qty = Math.max(0, Math.round(Number(h.qty) || 0));
      if (!qty) continue;
      const sellable = h.sellableQty == null ? qty : Math.max(0, Math.round(Number(h.sellableQty) || 0));
      cur[code] = { code, qty, sellableQty: Math.min(qty, sellable), price: Number(prices[code]) || 0 };
      if (!cur[code].price) {
        diagnostics.push({ code, type: 'warn', reason: '无有效行情，本标的跳过调仓' });
      }
    }

    // ---- 目标权重 → 目标股数 ----
    const tgt = {};
    for (const code of Object.keys(o.targetWeights || {})) {
      const w = Math.max(0, Number(o.targetWeights[code]) || 0);
      if (w <= 0) continue;
      const price = Number(prices[code]) || 0;
      if (!price) { diagnostics.push({ code, type: 'skip', reason: '无有效行情，无法建仓' }); continue; }
      tgt[code] = Math.min(w, maxPosition);
    }

    // 目标市值 → 目标股数（向下取整到整手）
    const tgtShares = {};
    for (const code of Object.keys(tgt)) {
      const price = Number(prices[code]);
      const value = tgt[code] * nav;
      if (minLotValue > 0 && value < minLotValue) {
        diagnostics.push({ code, type: 'skip', reason: '目标市值 ' + r2(value) + ' 低于最小建仓门槛 ' + r2(minLotValue) });
        continue;
      }
      const shares = Math.floor(value / (price * lotSize)) * lotSize;
      if (shares <= 0) {
        diagnostics.push({ code, type: 'skip', reason: '目标市值不足 1 手' });
        continue;
      }
      tgtShares[code] = shares;
    }

    // ---- 第一步：卖出（清退不在目标里的 + 减持超配）----
    const sellBudget = maxTurnover * nav;
    const sellCands = [];
    for (const code of Object.keys(cur)) {
      const c = cur[code];
      if (!c.price) continue;
      const target = tgtShares[code] || 0;    // 不在目标里 → 0，即清仓
      const delta = c.qty - target;
      if (delta <= 0) continue;
      const exit = !tgtShares[code];
      sellCands.push({ code, want: delta, exit, over: (c.qty * c.price - target * c.price) });
    }
    // 清仓优先，其余按超配金额从大到小
    sellCands.sort((a, b) => (b.exit - a.exit) || (b.over - a.over));

    let soldValue = 0;
    let cash = cash0;
    for (const cand of sellCands) {
      const c = cur[cand.code];
      const room = sellBudget - soldValue;
      if (room <= EPS) {
        diagnostics.push({ code: cand.code, type: 'skip', reason: '已达单边换手上限 ' + r4(maxTurnover) + '，本次不再卖出' });
        continue;
      }
      let lots = Math.floor(cand.want / lotSize);
      if (lots <= 0) {
        diagnostics.push({ code: cand.code, type: 'skip', reason: '可减仓不足 1 手' });
        continue;
      }
      // 受 T+1 可卖数量与换手预算双重限制
      const sellableLots = Math.floor(c.sellableQty / lotSize);
      if (sellableLots <= 0) {
        diagnostics.push({ code: cand.code, type: 'locked', reason: 'A股 T+1：当日买入部分下一交易日才可卖出' });
        continue;
      }
      if (sellableLots < lots) {
        diagnostics.push({ code: cand.code, type: 'warn', reason: '部分持仓受 T+1 锁定，仅卖出 ' + (sellableLots * lotSize) + ' 股（计划 ' + (lots * lotSize) + ' 股）' });
        lots = sellableLots;
      }
      const budgetLots = Math.floor(room / (c.price * lotSize));
      if (budgetLots < lots) {
        if (budgetLots <= 0) {
          diagnostics.push({ code: cand.code, type: 'skip', reason: '剩余换手额度不足 1 手' });
          continue;
        }
        diagnostics.push({ code: cand.code, type: 'warn', reason: '换手上限约束，减持收窄至 ' + (budgetLots * lotSize) + ' 股' });
        lots = budgetLots;
      }
      const qty = lots * lotSize;
      const value = qty * c.price;
      soldValue += value;
      cash += value;
      cur[cand.code].qty -= qty;
      cur[cand.code].sellableQty = Math.max(0, cur[cand.code].sellableQty - qty);
      const order = {
        code: cand.code, side: 'sell', lots, qty, price: c.price, value: r2(value),
        reason: cand.exit
          ? '跌出目标组合，清仓'
          : '超出目标权重，减持至 ' + r4((tgtShares[cand.code] || 0) / nav * 100) + '% 附近'
      };
      sells.push(order);
      orders.push(order);
    }

    // ---- 第二步：买入（补齐缺口）----
    const availCash = cash * (1 - feeReserve);
    const buyCands = [];
    for (const code of Object.keys(tgtShares)) {
      const price = Number(prices[code]);
      if (!price) continue;
      const have = cur[code] ? cur[code].qty : 0;
      const delta = tgtShares[code] - have;
      if (delta <= 0) continue;
      buyCands.push({ code, want: delta, price, deficitValue: delta * price });
    }
    buyCands.sort((a, b) => b.deficitValue - a.deficitValue);

    // 持仓只数上限：已有 + 待新建 不得超过 maxPositions
    let liveCount = Object.keys(cur).filter(k => cur[k].qty > 0).length;
    let spending = 0;
    const amounts = o.amounts || null;
    const minAvgAmount = Number(o.minAvgAmount) || 0;
    for (const cand of buyCands) {
      // 流动性过滤：日均成交额低于门槛的标的不建仓（避免买得进卖不出）
      if (minAvgAmount > 0 && amounts) {
        const amt = Number(amounts[cand.code]);
        if (isFinite(amt) && amt > 0 && amt < minAvgAmount) {
          diagnostics.push({ code: cand.code, type: 'skip', reason: '流动性不足（日均成交额低于门槛 ' + r2(minAvgAmount) + '）' });
          continue;
        }
      }
      const isNew = !(cur[cand.code] && cur[cand.code].qty > 0);
      if (isNew && liveCount >= maxPositions) {
        diagnostics.push({ code: cand.code, type: 'skip', reason: '已达持仓只数上限 ' + maxPositions + ' 只' });
        continue;
      }
      const lotCost = cand.price * lotSize;
      let lots = Math.floor(cand.want / lotSize);
      const affordable = Math.floor((availCash - spending) / lotCost);
      if (affordable <= 0) {
        diagnostics.push({ code: cand.code, type: 'skip', reason: '可用资金不足 1 手' });
        continue;
      }
      if (affordable < lots) {
        diagnostics.push({ code: cand.code, type: 'warn', reason: '资金约束，建仓收窄至 ' + (affordable * lotSize) + ' 股' });
        lots = affordable;
      }
      if (lots <= 0) continue;
      const qty = lots * lotSize;
      const value = qty * cand.price;
      spending += value;
      if (isNew) liveCount++;
      const order = {
        code: cand.code, side: 'buy', lots, qty, price: cand.price, value: r2(value),
        reason: isNew ? '进入目标组合，新建仓位' : '低于目标权重，加仓至目标附近'
      };
      buys.push(order);
      orders.push(order);
    }

    // ---- 汇总 ----
    let boughtValue = 0;
    for (const b of buys) boughtValue += b.value;
    let cashAfter = cash0 + soldValue - boughtValue;
    // 清仓后完全退出、且目标里也没有的标的：校验是否残留
    for (const code of Object.keys(cur)) {
      if (cur[code].qty > 0 && !tgtShares[code]) {
        diagnostics.push({ code, type: 'warn', reason: '仍有 ' + cur[code].qty + ' 股未清（T+1 或换手额度限制），下次调仓继续处理' });
      }
    }

    return {
      orders,
      sells,
      buys,
      turnover: r4(soldValue / nav),
      sellValue: r2(soldValue),
      buyValue: r2(boughtValue),
      cashBefore: r2(cash0),
      cashAfter: r2(cashAfter),
      nav: r2(nav),
      diagnostics
    };
  }

  /**
   * 估算调仓成本：佣金双向（最低 5 元）+ 卖出印花税。
   * @param {Array} orders planRebalance 的 orders
   * @param {Object} opts { commissionRate=0.00025, stampTaxRate=0.0005, minCommission=5 }
   */
  function estimateCost(orders, opts) {
    opts = opts || {};
    const cr = opts.commissionRate == null ? 0.00025 : Number(opts.commissionRate);
    const st = opts.stampTaxRate == null ? 0.0005 : Number(opts.stampTaxRate);
    const minC = opts.minCommission == null ? 5 : Number(opts.minCommission);
    let total = 0, buyFee = 0, sellFee = 0;
    for (const or of orders || []) {
      const value = Math.abs(Number(or.value) || 0);
      const commission = Math.max(minC, value * cr);
      if (or.side === 'sell') {
        const f = commission + value * st;
        sellFee += f; total += f;
      } else {
        buyFee += commission; total += commission;
      }
    }
    return { total: r2(total), buyFee: r2(buyFee), sellFee: r2(sellFee) };
  }

  /**
   * 板块集中度上限：把超过 maxWeight 的板块按板块内比例等比缩减。
   * 不改动其它板块，避免「压了集中度反而顶到单只上限」。
   *
   * 注意：**板块未知的标的不参与封顶**。缺数据时若把它们都算成同一个「未知」
   * 板块，会把整个组合误砍到上限以下（实测会把 95% 仓位砍到 40%）。
   */
  function applySectorCap(weights, sectors, maxWeight) {
    const out = Object.assign({}, weights || {});
    const cap = Number(maxWeight) || 0;
    if (!sectors || !(cap > 0) || cap >= 1) return out;
    const secOf = code => {
      const s = sectors[code];
      return (s && String(s).trim()) ? String(s) : null;
    };
    for (let iter = 0; iter < 12; iter++) {
      const bySector = {};
      for (const code of Object.keys(out)) {
        const sec = secOf(code);
        if (!sec) continue;                       // 无板块信息 → 不计入
        bySector[sec] = (bySector[sec] || 0) + out[code];
      }
      let worstSec = null, worstSum = 0;
      for (const sec of Object.keys(bySector)) {
        if (bySector[sec] > worstSum + 1e-9) { worstSum = bySector[sec]; worstSec = sec; }
      }
      if (!worstSec || worstSum <= cap + 1e-9) break;
      const codes = Object.keys(out).filter(c => secOf(c) === worstSec);
      const factor = 1 - (worstSum - cap) / worstSum;
      for (const c of codes) out[c] = out[c] * factor;
    }
    for (const c of Object.keys(out)) out[c] = r4(Math.max(0, out[c]));
    return out;
  }

  /**
   * 板块封顶后的「补位」：把被板块上限压缩掉的仓位，按排名从后续候选里
   * 补给仍有额度的板块，避免策略因为集中度约束长期空仓。
   *
   * @returns {{ weights, pickedSymbols, addedCount }}
   */
  function fillUnderweightSectors(ranked, weights, sectors, sectorCap, maxPosition, exposure, maxLookup, maxNames) {
    const out = Object.assign({}, weights || {});
    const picked = new Set(Object.keys(out));
    const cap = Math.min(Number(maxPosition) || 0.2, exposure);
    const lookup = Math.max(Object.keys(out).length + 1, Number(maxLookup) || 0);
    const pool = (ranked || []).slice(0, lookup);
    const hardLimit = Math.max(Object.keys(out).length, Number(maxNames) || 999);
    let added = 0;

    for (let guard = 0; guard < 200; guard++) {
      if (picked.size >= hardLimit) break;
      let sum = 0;
      for (const k of Object.keys(out)) sum += out[k];
      if (sum >= exposure - 0.005) break;

      let progressed = false;
      for (const row of pool) {
        if (picked.has(row.symbol)) continue;
        const secRaw = sectors[row.symbol];
        const sec = (secRaw && String(secRaw).trim()) ? String(secRaw) : null;
        if (sec) {
          let secSum = 0;
          for (const k of Object.keys(out)) {
            const ks = sectors[k];
            if (ks && String(ks).trim() === sec) secSum += out[k];
          }
          const room = sectorCap - secSum;
          if (room <= 1e-6) continue;
          const w = Math.min(cap, room, exposure - sum);
          if (w <= 1e-4) continue;
          out[row.symbol] = r4(w);
        } else {
          // 板块未知：不受集中度限制（否则会被错误地当成同一板块）
          const w = Math.min(cap, exposure - sum);
          if (w <= 1e-4) continue;
          out[row.symbol] = r4(w);
        }
        picked.add(row.symbol);
        added++;
        progressed = true;
        break;              // 重新统计各板块占用后再继续补
      }
      if (!progressed) break;
    }
    return { weights: out, pickedSymbols: picked, addedCount: added };
  }

  // 二分查找：返回 <= date 的最大下标，找不到返回 -1
  function upperBoundIndex(dates, date) {
    let lo = 0, hi = dates.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (dates[mid] <= date) { ans = mid; lo = mid + 1; } else { hi = mid - 1; }
    }
    return ans;
  }

  /**
   * 军师策略回测：按模板在历史上滚动调仓，输出净值曲线与统计。
   *
   * 无未来函数约束（与 QuantDinger Strategy V2 默认执行模型一致）：
   *   - 第 t 日收盘后做决策，只用 date <= calendar[t] 的 K 线
   *   - 订单在第 t+1 日**开盘**成交
   *   - 当日买入次日才可卖（T+1）
   *   - 因子只用已完成 K 线，绝不回写未收盘 bar
   *
   * @param {Object} template 模板 id 或已 normalize 的模板
   * @param {Object} panelByCode { code: klines[] }
   * @param {Object} opts {
   *   initial=1000000, lotSize=100, commissionRate=0.00025, stampTaxRate=0.0005,
   *   minCommission=5, exposure=0.95, maxPositions=8, minLotValuePct=0.01,
   *   warmup=130, windowBars=130, startAt, endAt,
   *   sectors, amounts, minAvgAmount, maxSectorWeight, onProgress
   * }
   */
  function autoPilotBacktest(template, panelByCode, opts) {
    const o = opts || {};
    const norm = normalizeTemplate(template, o.customParams || {});
    const tpl = norm.template;
    if (!tpl) return { ok: false, reason: '未知模板', curve: [], stats: {} };

    const panel = panelByCode || {};
    const codes = Object.keys(panel)
      .filter(c => validKlines(panel[c]).length >= 30)
      .sort();
    if (codes.length < 3) {
      return { ok: false, reason: '可用标的不足 3 只（实际 ' + codes.length + '）', curve: [], stats: {} };
    }

    const initial = Number(o.initial) || 1000000;
    const lotSize = Math.max(1, Math.round(Number(o.lotSize) || 100));
    const cr = o.commissionRate == null ? 0.00025 : Number(o.commissionRate);
    const stRate = o.stampTaxRate == null ? 0.0005 : Number(o.stampTaxRate);
    const minC = o.minCommission == null ? 5 : Number(o.minCommission);
    const exposure = o.exposure == null ? DEFAULT_EXPOSURE : Number(o.exposure);
    const maxPositions = Math.max(1, Math.round(Number(o.maxPositions) || 8));
    const minLotValuePct = o.minLotValuePct == null ? 0.01 : Number(o.minLotValuePct);
    const windowBars = Math.max(70, Number(o.windowBars) || 130);
    const interval = REBALANCE_INTERVAL[tpl.rebalanceFreq] || REBALANCE_INTERVAL.weekly;
    const sectors = o.sectors || null;
    const amounts = o.amounts || null;
    const minAvgAmount = Number(o.minAvgAmount) || 0;
    const maxSectorWeight = Number(o.maxSectorWeight) || 0;

    // ---- 交易日历：所有标的日期并集 ----
    const dateSet = new Set();
    const barsByCode = {};
    const datesByCode = {};
    for (const c of codes) {
      const ks = validKlines(panel[c]);
      barsByCode[c] = ks;
      const ds = ks.map(k => String(k.date || ''));
      datesByCode[c] = ds;
      for (const d of ds) if (d) dateSet.add(d);
    }
    const calendar = Array.from(dateSet).sort();
    const warmup = Math.max(30, Number(o.warmup) || 130);
    const need = Math.min(warmup, calendar.length - 1);
    if (calendar.length < need + 5) {
      return { ok: false, reason: '历史长度不足（' + calendar.length + ' 个交易日）', curve: [], stats: {} };
    }
    let startT = calendar.length - 1;
    for (let i = 0; i < calendar.length; i++) {
      if (calendar[i] >= String(o.startAt || '')) { startT = Math.max(i, need); break; }
    }
    let endT = calendar.length - 1;
    if (o.endAt) {
      for (let i = calendar.length - 1; i >= 0; i--) {
        if (calendar[i] <= String(o.endAt)) { endT = i; break; }
      }
    }
    if (endT - startT < 5) {
      return { ok: false, reason: '回测区间过短', curve: [], stats: {} };
    }

    // ---- 账户状态 ----
    let cash = initial;
    const lots = [];                      // [{ code, qty, buyIdx, cost }]
    const lastPrice = {};                 // code → 最近一次已知收盘价
    for (const c of codes) {
      const ks = barsByCode[c];
      if (ks.length) lastPrice[c] = Number(ks[ks.length - 1].close);
    }

    const curve = [];
    const rebalances = [];
    let pending = [];                     // 待执行订单（在 t+1 开盘成交）
    let fees = 0, buyCount = 0, sellCount = 0, realized = 0, wins = 0;
    let turnoverSum = 0, turnoverMax = 0;
    let lastRebalanceT = -Infinity;

    const feeFor = (value, side) => Math.max(minC, Math.abs(value) * cr) + (side === 'sell' ? Math.abs(value) * stRate : 0);

    for (let t = startT; t <= endT; t++) {
      const date = calendar[t];

      // ---- 1) 开盘执行昨日决策的订单（在第 t 日开盘价成交）----
      if (pending.length) {
        for (const ord of pending) {
          if (ord.execT !== t) continue;
          const ds = datesByCode[ord.code] || [];
          const bi = upperBoundIndex(ds, date);
          const bar = (bi >= 0 && ds[bi] === date) ? barsByCode[ord.code][bi] : null;
          const px = Number(bar && bar.open);
          if (!isFinite(px) || px <= 0) continue;
          if (ord.side === 'sell') {
            let remain = ord.qty;
            const idxs = lots
              .map((l, i) => ({ i, l }))
              .filter(x => x.l.code === ord.code && x.l.buyIdx < t)
              .sort((a, b) => a.l.buyIdx - b.l.buyIdx);
            for (const x of idxs) {
              if (remain <= 0) break;
              const take = Math.min(remain, x.l.qty);
              const value = take * px;
              const fee = feeFor(value, 'sell');
              cash += value - fee;
              fees += fee;
              realized += (px - x.l.cost) * take - fee;
              if (px > x.l.cost) wins++;
              sellCount++;
              x.l.qty -= take;
              remain -= take;
            }
            for (let i = lots.length - 1; i >= 0; i--) if (lots[i].qty <= 0) lots.splice(i, 1);
          } else {
            const value = ord.qty * px;
            const fee = feeFor(value, 'buy');
            if (value + fee > cash) continue;
            cash -= value + fee;
            fees += fee;
            lots.push({ code: ord.code, qty: ord.qty, buyIdx: t, cost: (value + fee) / ord.qty });
            buyCount++;
          }
          lastPrice[ord.code] = px;
        }
        pending = [];
      }

      // ---- 2) 更新最近已知价格并记录净值 ----
      for (const c of codes) {
        const ds = datesByCode[c];
        const i = upperBoundIndex(ds, date);
        if (i >= 0) {
          const bar = barsByCode[c][i];
          if (String(bar.date || '') === date) lastPrice[c] = Number(bar.close);
        }
      }
      const posQty = {};
      for (const l of lots) posQty[l.code] = (posQty[l.code] || 0) + l.qty;
      let posValue = 0;
      for (const c of Object.keys(posQty)) posValue += posQty[c] * (Number(lastPrice[c]) || 0);
      const nav = cash + posValue;
      curve.push({
        idx: t, date,
        nav: r4(nav / initial),
        value: r2(nav),
        cash: r2(cash),
        exposure: r4(nav > 0 ? posValue / nav : 0)
      });

      // ---- 3) 收盘后决策，订单排到次日开盘 ----
      const due = (t - lastRebalanceT) >= interval;
      if (due && t < endT && typeof o.onProgress === 'function') o.onProgress(t - startT, endT - startT);
      if (!due || t >= endT) continue;

      // 只用 date <= 当前 的 K 线，且截取最近 windowBars 根
      const winPanel = {};
      for (const c of codes) {
        const ds = datesByCode[c];
        const i = upperBoundIndex(ds, date);
        if (i < 0) continue;
        const start = Math.max(0, i - windowBars + 1);
        winPanel[c] = barsByCode[c].slice(start, i + 1);
      }
      const sel = selectCandidates(winPanel, tpl, {
        exposure, sectors, maxSectorWeight, amounts, minAvgAmount, maxNames: maxPositions
      });
      if (!sel.ok) continue;

      const prices = {};
      for (const c of Object.keys(posQty)) {
        const p = Number(lastPrice[c]);
        if (isFinite(p) && p > 0) prices[c] = p;
      }
      // 目标标的也必须能拿到价格
      for (const c of Object.keys(sel.weights)) {
        const p = Number(lastPrice[c]);
        if (isFinite(p) && p > 0) prices[c] = p;
      }
      const holdings = Object.keys(posQty).map(c => {
        const sellable = lots
          .filter(l => l.code === c && l.buyIdx < t)
          .reduce((s, l) => s + l.qty, 0);
        return { code: c, qty: posQty[c], sellableQty: sellable };
      });

      const plan = planRebalance({
        holdings, prices,
        targetWeights: sel.weights,
        cash, nav,
        lotSize,
        maxPosition: tpl.maxPosition,
        maxTurnover: tpl.maxTurnover,
        maxPositions,
        minLotValue: nav * minLotValuePct,
        feeReserve: 0.02,
        sectors, amounts, minAvgAmount
      });

      for (const ord of plan.orders) {
        pending.push({ side: ord.side, code: ord.code, lots: ord.lots, qty: ord.qty, execT: t + 1 });
      }
      if (plan.orders.length) {
        lastRebalanceT = t;
        turnoverSum += plan.turnover;
        if (plan.turnover > turnoverMax) turnoverMax = plan.turnover;
        rebalances.push({
          date, turnover: plan.turnover,
          sells: plan.sells.length, buys: plan.buys.length,
          selected: (sel.selected || []).slice(0, 5).map(x => x.symbol),
          degraded: !!sel.degraded
        });
      }
    }

    // ---- 统计 ----
    const navs = curve.map(c => c.nav);
    if (!navs.length) return { ok: false, reason: '无有效净值', curve: [], stats: {} };
    let peak = navs[0], maxDD = 0;
    for (const v of navs) {
      if (v > peak) peak = v;
      const dd = peak > 0 ? (peak - v) / peak : 0;
      if (dd > maxDD) maxDD = dd;
    }
    const days = navs.length;
    const finalNav = navs[navs.length - 1];
    const totalReturn = finalNav - 1;
    const years = days / TRADING_DAYS;
    const annualized = years > 0 ? (Math.pow(Math.max(0.0001, finalNav), 1 / years) - 1) : null;
    // 简单夏普：日收益均值/标准差年化
    const rets = [];
    for (let i = 1; i < navs.length; i++) rets.push(navs[i] / navs[i - 1] - 1);
    const rm = mean(rets), rsd = stdev(rets);
    const sharpe = (rm != null && rsd && rsd > EPS) ? rm / rsd * Math.sqrt(TRADING_DAYS) : null;
    const avgExposure = curve.reduce((s, c) => s + c.exposure, 0) / curve.length;
    const trades = buyCount + sellCount;

    return {
      ok: true,
      templateId: tpl.id,
      templateName: tpl.name,
      rebalanceFreq: tpl.rebalanceFreq,
      universe: codes.length,
      startDate: curve[0].date,
      endDate: curve[curve.length - 1].date,
      days,
      curve,
      rebalances,
      stats: {
        initial: r2(initial),
        finalNav: r4(finalNav),
        totalReturn: r4(totalReturn * 100),
        annualized: annualized == null ? null : r4(annualized * 100),
        maxDrawdown: r4(maxDD * 100),
        sharpe: sharpe == null ? null : r4(sharpe),
        avgExposure: r4(avgExposure * 100),
        rebalances: rebalances.length,
        trades, buyCount, sellCount,
        winRate: sellCount ? r4(wins / sellCount * 100) : null,
        realized: r2(realized),
        fees: r2(fees),
        avgTurnover: rebalances.length ? r4(turnoverSum / rebalances.length * 100) : 0,
        maxTurnover: r4(turnoverMax * 100),
        costRatio: r4(fees / initial * 100)
      }
    };
  }

  // ===== 调仓时点判断 =====
  /**
   * 是否到调仓日。项目以结算日推进，用累计结算日数计算间隔。
   * @param {Object} p { rebalanceFreq, lastRebalanceDay, settledCount }
   */
  function shouldRebalance(p) {
    const freq = (p && p.rebalanceFreq) || 'weekly';
    const interval = REBALANCE_INTERVAL[freq] || REBALANCE_INTERVAL.weekly;
    const last = Number(p && p.lastRebalanceDay);
    if (!isFinite(last) || last < 0) return true;   // 从未调仓 → 立即调
    const cur = Number(p && p.settledCount) || 0;
    return cur - last >= interval;
  }

  // 空白的自动驾驶配置（旧存档迁移用）
  function emptyAutoPilot() {
    return {
      enabled: false,
      templateId: '',
      customParams: {},
      lastRebalanceDay: -1,
      lastRebalanceDate: '',
      status: 'idle',            // idle | armed | paused | stopped
      lastReport: null,
      totalTrades: 0,
      totalTurnover: 0,
      rebalanceCount: 0,
      myTemplates: [],
      history: [],               // 调仓日志时间线（最近 N 次说明书，新的在前）
      risk: {                    // 高级风控（0 表示不启用）
        maxSectorWeight: 0.4,    // 单一板块权重上限
        minAvgAmount: 0          // 日均成交额门槛（元），0 = 不启用流动性过滤
      },
      stats: {                   // 自动驾驶累计绩效（用于贡献归因）
        realized: 0,             // 已实现盈亏（含卖出费用）
        wins: 0,                 // 盈利卖出次数
        losses: 0,               // 亏损卖出次数
        tradedValue: 0,          // 累计成交金额
        fees: 0                  // 累计手续费
      }
    };
  }

  // 风控参数允许范围
  const RISK_LIMITS = {
    maxSectorWeight: { min: 0.1, max: 1.0 },
    minAvgAmount: { min: 0, max: 5e9 }
  };

  // 校验并规整风控参数
  function normalizeRisk(risk) {
    const base = { maxSectorWeight: 0.4, minAvgAmount: 0 };
    const r = risk || {};
    let msw = Number(r.maxSectorWeight);
    let maa = Number(r.minAvgAmount);
    if (!isFinite(msw)) msw = base.maxSectorWeight;
    if (!isFinite(maa)) maa = base.minAvgAmount;
    return {
      maxSectorWeight: Math.min(RISK_LIMITS.maxSectorWeight.max,
        Math.max(RISK_LIMITS.maxSectorWeight.min, msw)),
      minAvgAmount: Math.min(RISK_LIMITS.minAvgAmount.max,
        Math.max(RISK_LIMITS.minAvgAmount.min, maa))
    };
  }

  // 调仓历史保留条数
  const HISTORY_LIMIT = 30;

  // 状态机：根据净值与配置推导应处于什么状态
  function resolveStatus(autoPilot, nav, liquidationNav) {
    const ap = autoPilot || {};
    if (!ap.enabled) return 'idle';
    if (ap.status === 'stopped') return 'stopped';
    if (Number(nav) <= Number(liquidationNav)) return 'paused';
    return 'armed';
  }

  return {
    // 模板
    AUTOPILOT_TEMPLATES, TEMPLATE_BY_ID, REBALANCE_INTERVAL, REBALANCE_LABEL,
    OVERRIDE_RANGE, OVERRIDABLE, DEFAULT_EXPOSURE,
    // 配置
    normalizeTemplate, resolveFactors, emptyAutoPilot, resolveStatus, shouldRebalance,
    HISTORY_LIMIT, RISK_LIMITS, normalizeRisk,
    // 选股
    selectCandidates, buildTargetWeights, capAndNormalize, applySectorCap,
    // 调仓
    planRebalance, estimateCost,
    // 回测
    autoPilotBacktest
  };
});
