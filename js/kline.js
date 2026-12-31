/* Astock-Homecoming · K线图组件（纯 SVG，无依赖）
 * 用法：Kline.render(container, klines, opts) 直接把 SVG 字符串写入容器。
 * opts: { height, showVolume, showMA, candleStick }
 * 数据约定同 js/indicators.js：klines 按时间升序，含 open/close/high/low/volume/date。
 * 浏览器全局 root.GameKline；Node require 可用（测试用）。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GameKline = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const UP = '#c0392b', DOWN = '#1e8449', AXIS = '#8a7a5f', GRID = '#efe3c8';

  function fmtPrice(v) {
    if (v == null || !isFinite(v)) return '—';
    return Number(v).toFixed(2);
  }

  // 由收盘价序列算 MA（简单移动平均）
  function sma(values, period) {
    const out = new Array(values.length).fill(null);
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  /**
   * 生成 K 线 SVG 字符串
   * @param {Array} klines 升序K线 [{date,open,close,high,low,volume}]
   * @param {object} opts {height=220, showVolume=true, candleStick=true}
   */
  function renderSVG(klines, opts) {
    opts = opts || {};
    const height = opts.height || 220;
    const showVolume = opts.showVolume !== false;
    const candleStick = opts.candleStick !== false;
    const W = 640;
    const volH = showVolume ? Math.round(height * 0.18) : 0;
    const priceH = height - volH - 24; // 底部留日期轴
    const padL = 8, padR = 56, padT = 10;
    const ks = (klines || []).filter(k => k && isFinite(k.close));
    if (!ks.length) return '<div class="muted">暂无K线数据</div>';

    let lo = Infinity, hi = -Infinity, vmax = 0;
    for (const k of ks) {
      lo = Math.min(lo, k.low != null ? k.low : k.close, k.open, k.close);
      hi = Math.max(hi, k.high != null ? k.high : k.close, k.open, k.close);
      vmax = Math.max(vmax, Number(k.volume) || 0);
    }
    if (!(hi > lo)) { hi = lo + 1; }
    const span = hi - lo;
    lo -= span * 0.06; hi += span * 0.06;
    const xStep = (W - padL - padR) / ks.length;
    const bw = Math.max(2, Math.min(14, xStep * 0.62));
    const y = v => padT + (hi - v) / (hi - lo) * (priceH - padT - 6);
    const yVol = v => height - 18 - (vmax ? (v / vmax) : 0) * (volH - 4);

    const closes = ks.map(k => k.close);
    const ma5 = sma(closes, 5), ma20 = sma(closes, 20);
    const parts = [];
    // 网格 + 右侧价格刻度（5 档）
    const gridN = 5;
    for (let i = 0; i <= gridN; i++) {
      const v = lo + (hi - lo) * i / gridN;
      const yy = y(v).toFixed(1);
      parts.push(`<line x1="${padL}" y1="${yy}" x2="${W - padR}" y2="${yy}" stroke="${GRID}" stroke-width="1"/>`);
      parts.push(`<text x="${W - padR + 4}" y="${(Number(yy) + 4).toFixed(1)}" font-size="10" fill="${AXIS}">${v.toFixed(2)}</text>`);
    }
    // 蜡烛/折线
    ks.forEach((k, i) => {
      const cx = padL + i * xStep + xStep / 2;
      const up = k.close >= k.open;
      const color = up ? UP : DOWN;
      const x = (cx - bw / 2).toFixed(1);
      if (candleStick) {
        const yO = y(k.open), yC = y(k.close);
        const top = Math.min(yO, yC), h = Math.max(1, Math.abs(yC - yO));
        parts.push(`<line x1="${cx.toFixed(1)}" y1="${y(k.high != null ? k.high : Math.max(k.open, k.close)).toFixed(1)}"
          x2="${cx.toFixed(1)}" y2="${y(k.low != null ? k.low : Math.min(k.open, k.close)).toFixed(1)}"
          stroke="${color}" stroke-width="1"/>`);
        parts.push(`<rect x="${x}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}"
          fill="${up ? '#f6d9d4' : '#d3ead9'}" stroke="${color}" stroke-width="1"/>`);
      }
      if (showVolume && vmax) {
        const vh = Math.max(1, (height - 18 - yVol(Number(k.volume) || 0)).toFixed(1));
        parts.push(`<rect x="${x}" y="${vh}" width="${bw.toFixed(1)}" height="${((height - 18) - Number(vh)).toFixed(1)}"
          fill="${up ? UP : DOWN}" opacity="0.45"/>`);
      }
    });
    // MA 线
    function maPath(series, color) {
      const pts = [];
      series.forEach((v, i) => { if (v != null) pts.push((padL + i * xStep + xStep / 2).toFixed(1) + ',' + y(v).toFixed(1)); });
      return pts.length > 1 ? `<polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="1.4"/>` : '';
    }
    parts.push(maPath(ma5, '#e67e22'));
    parts.push(maPath(ma20, '#7b4fd6'));
    // 日期刻度（首/中/尾）
    const dateAt = i => ks[i] && ks[i].date ? String(ks[i].date).slice(5) : '';
    const mid = Math.floor((ks.length - 1) / 2);
    [0, mid, ks.length - 1].forEach(i => {
      const x = padL + i * xStep + xStep / 2;
      parts.push(`<text x="${x.toFixed(1)}" y="${height - 6}" font-size="9" fill="${AXIS}" text-anchor="middle">${dateAt(i)}</text>`);
    });
    // 最新价标记
    const lastK = ks[ks.length - 1];
    const lastY = y(lastK.close);
    parts.push(`<line x1="${padL}" y1="${lastY.toFixed(1)}" x2="${W - padR}" y2="${lastY.toFixed(1)}"
      stroke="${lastK.close >= lastK.open ? UP : DOWN}" stroke-width="1" stroke-dasharray="3 3" opacity="0.6"/>`);
    parts.push(`<text x="${W - padR + 4}" y="${(lastY + 3).toFixed(1)}" font-size="10" font-weight="bold"
      fill="${lastK.close >= lastK.open ? UP : DOWN}">${fmtPrice(lastK.close)}</text>`);

    return `<svg viewBox="0 0 ${W} ${height}" class="kline-svg" preserveAspectRatio="xMidYMid meet"
      style="width:100%;height:${height}px;background:#fffdf6;border:2px solid #2b1a10;border-radius:10px">${parts.join('')}</svg>`;
  }

  /**
   * 渲染到容器：container.innerHTML = renderSVG(...)
   * 返回生成的 SVG 字符串。
   */
  function render(container, klines, opts) {
    const html = renderSVG(klines, opts);
    if (container) container.innerHTML = html;
    return html;
  }

  /**
   * 迷你 sparkline（持仓浮盈 hover 用）：只画收盘价折线，无轴。
   */
  function sparkline(klines, opts) {
    opts = opts || {};
    const w = opts.width || 120, h = opts.height || 36;
    const closes = (klines || []).map(k => Number(k && k.close)).filter(v => isFinite(v));
    if (closes.length < 2) return '';
    const lo = Math.min(...closes), hi = Math.max(...closes);
    const span = hi - lo || 1;
    const pts = closes.map((v, i) =>
      ((i / (closes.length - 1)) * (w - 4) + 2).toFixed(1) + ',' +
      (h - 3 - (v - lo) / span * (h - 6)).toFixed(1)).join(' ');
    const up = closes[closes.length - 1] >= closes[0];
    const color = up ? UP : DOWN;
    return `<svg viewBox="0 0 ${w} ${h}" style="width:${w}px;height:${h}px;display:block">
      <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/></svg>`;
  }

  return { renderSVG, render, sparkline, sma };
});
