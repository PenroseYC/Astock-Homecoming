/* Astock-Homecoming · 可选 PNG 特效叠层
 * 机制：assets/fx/<kind>.png 存在时，反应动画会把特效图盖在头像上做脉冲呼吸；
 * 不存在时 overlay() 返回空串，自动退回纯 CSS 发光/震动，无需改代码。
 * 文件清单（透明背景 PNG，建议 512×512）：
 *   up1.png  绿色微光上升粒子（+1%~3%）
 *   up2.png  强绿光环+金币粒子（+3%~5%）
 *   up3.png  金色爆发光环+流星雨（+5%以上）
 *   down1.png 红色微光下沉粒子（-1%~-3%）
 *   down2.png 红色碎裂裂纹（-3%~-5%）
 *   down3.png 深红火焰灼烧（-5%以上）
 *   hurt1.png 绿色斩击光弧（魔王被小幅 beating）
 *   hurt2.png 绿色爆裂冲击波（中幅）
 *   hurt3.png 金色圣光审判爆发（大幅）
 *   smug1.png 紫色幽光漩涡（魔王小幅得意）
 *   smug2.png 紫色暗雾扩散（中幅）
 *   smug3.png 紫红末日风暴（大幅）
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GameFX = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const BASE = (typeof document !== 'undefined' && document.currentScript)
    ? new URL('../assets/fx/', document.currentScript.src).pathname
    : '../assets/fx/';
  const known = {}; // kind -> true/false，负缓存避免重复探测

  function overlay(kind) {
    if (known[kind] === false) return '';
    const src = BASE + kind + '.png';
    return '<img class="fx-layer anim" src="' + src + '" alt="" loading="lazy" '
      + 'onerror="this.remove();(window.GameFX&&GameFX._miss&&GameFX._miss(\'' + kind + '\'))">';
  }
  function _miss(kind) { known[kind] = false; }
  function preload(kinds) {
    (kinds || []).forEach(k => {
      const img = new Image();
      img.onload = () => { known[k] = true; };
      img.onerror = () => { known[k] = false; };
      img.src = BASE + k + '.png';
    });
  }
  return { overlay, preload, _miss };
});
