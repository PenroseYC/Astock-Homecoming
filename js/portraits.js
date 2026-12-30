/* 打倒A股大魔王 · 角色立绘插槽（生图模型产物自动替换，SVG 立绘兜底） */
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

  function srcFor(kind, id) {
    const file = (kind === 'boss' ? BOSS_FILES : CLASS_FILES)[id];
    return file ? BASE + file : '';
  }

  function wrap(kind, id, fallbackSVG, idx) {
    const src = srcFor(kind, id);
    if (!src) return fallbackSVG;
    const hue = HUES[(idx || 0) % HUES.length];
    const style = hue ? ' style="filter:hue-rotate(' + hue + 'deg)"' : '';
    return '<span class="portrait-wrap">'
      + '<img class="portrait-img" src="' + src + '" alt="" loading="lazy"' + style
      + ' onerror="this.nextElementSibling.style.display=\'block\';this.remove()">'
      + '<span class="portrait-fallback" style="display:none">' + fallbackSVG + '</span>'
      + '</span>';
  }

  return { BASE, CLASS_FILES, BOSS_FILES, srcFor, wrap };
});
