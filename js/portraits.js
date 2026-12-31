/* Astock-Homecoming · 角色立绘插槽（生图模型产物自动替换，SVG 立绘兜底） */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GamePortraits = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const BASE = (typeof document !== 'undefined' && document.currentScript)
    ? new URL('../assets/portraits/', document.currentScript.src).pathname
    : '../assets/portraits/';
  const CLASS_FILES = {
    bull: 'bull.png', mage: 'mage.png', priest: 'priest.png',
    rogue: 'rogue.png', hunter: 'hunter.png', paladin: 'paladin.png'
  };
  const BOSS_FILES = { sse: 'boss_sse.png', star: 'boss_star.png' };
  // 同职业多次招募时轻微色相偏移，避免队员立绘完全雷同
  const HUES = [0, 18, -18, 32, -28, 12];
  // A4：魔王阶段立绘（狂暴/终局），缺失时回退基础立绘
  const BOSS_PHASE_FILES = {
    sse: { enraged: 'boss_sse_enraged.png', final: 'boss_sse_final.png' },
    star: { enraged: 'boss_star_enraged.png', final: 'boss_star_final.png' }
  };

  function srcFor(kind, id, phase) {
    if (kind !== 'boss') {
      const file = CLASS_FILES[id];
      return file ? BASE + file : '';
    }
    // 阶段立绘：先查显式表，再按 boss_<id>_<phase>.png 约定发现（新魔王只需放文件即可生效）
    if (phase) {
      const explicit = BOSS_PHASE_FILES[id] && BOSS_PHASE_FILES[id][phase];
      if (explicit) return BASE + explicit;
      // 约定路径：新魔王未生成阶段图时 404 → onerror 回退基础立绘 → SVG
      return BASE + 'boss_' + id + '_' + phase + '.png';
    }
    const file = BOSS_FILES[id] || ('boss_' + id + '.png');
    return BASE + file;
  }

  // 阶段立绘加载失败时的次级回退：基础立绘（若与当前 src 不同）
  function fallbackFor(kind, id, phase) {
    if (kind === 'boss' && phase) {
      const base = srcFor('boss', id, null);
      const primary = srcFor('boss', id, phase);
      return base !== primary ? base : '';
    }
    return '';
  }

  function wrap(kind, id, fallbackSVG, idx, phase) {
    const src = srcFor(kind, id, phase);
    if (!src) return fallbackSVG;
    const hue = HUES[(idx || 0) % HUES.length];
    const style = hue ? ' style="filter:hue-rotate(' + hue + 'deg)"' : '';
    const fb = fallbackFor(kind, id, phase);
    // onerror 两级回退：阶段图→基础图→SVG；data-fb 标记防止循环
    const onerr = fb
      ? 'var f=this.dataset.fb;if(f){this.dataset.fb="";this.src=f}else{this.nextElementSibling.style.display=\'block\';this.remove()}'
      : 'this.nextElementSibling.style.display=\'block\';this.remove()';
    return '<span class="portrait-wrap">'
      + '<img class="portrait-img" src="' + src + '" alt="" loading="lazy"' + style
      + (fb ? ' data-fb="' + fb + '"' : '')
      + ' onerror="' + onerr + '">'
      + '<span class="portrait-fallback" style="display:none">' + fallbackSVG + '</span>'
      + '</span>';
  }

  return { BASE, CLASS_FILES, BOSS_FILES, BOSS_PHASE_FILES, srcFor, wrap };
});
