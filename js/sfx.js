/* Astock-Homecoming · Web Audio 音效合成（无素材依赖）
 * js/sfx.js：买入叮 / 卖出咚 / 暴击轰 / 升级琶音 / 魔王受伤重击 / 结算号角
 * 设置里 state.settings.muted 可静音。浏览器专用，Node 下为空实现。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GameSFX = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  let ctx = null;
  let muted = false;

  function ac() {
    if (typeof AudioContext === 'undefined' && typeof webkitAudioContext === 'undefined') return null;
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function tone(freq, dur, type, gain, delay) {
    if (muted) return;
    const c = ac(); if (!c) return;
    const t = c.currentTime + (delay || 0);
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain || 0.12, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(c.destination);
    o.start(t); o.stop(t + dur + 0.05);
  }

  function noise(dur, gain, delay, filterFreq) {
    if (muted) return;
    const c = ac(); if (!c) return;
    const t = c.currentTime + (delay || 0);
    const len = Math.floor(c.sampleRate * dur);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = c.createBufferSource(); src.buffer = buf;
    const g = c.createGain(); g.gain.value = gain || 0.15;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filterFreq || 800;
    src.connect(f); f.connect(g); g.connect(c.destination);
    src.start(t);
  }

  const SFX = {
    buy() { tone(880, 0.12, 'sine', 0.10); tone(1320, 0.15, 'sine', 0.08, 0.06); },
    sell() { tone(440, 0.15, 'sine', 0.10); tone(330, 0.18, 'sine', 0.08, 0.08); },
    crit() { noise(0.25, 0.2, 0, 1200); tone(220, 0.3, 'sawtooth', 0.12, 0.02); tone(110, 0.35, 'square', 0.08, 0.05); },
    levelup() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.18, 'triangle', 0.10, i * 0.08)); },
    bossHurt() { noise(0.2, 0.18, 0, 500); tone(150, 0.25, 'square', 0.10); },
    bossDie() { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.3, 'sawtooth', 0.10, i * 0.12)); noise(0.5, 0.15, 0.4, 400); },
    victory() { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.35, 'triangle', 0.12, i * 0.1)); },
    defeat() { [392, 330, 262, 196, 131].forEach((f, i) => tone(f, 0.4, 'sine', 0.10, i * 0.15)); },
    click() { tone(660, 0.06, 'square', 0.05); },
    error() { tone(200, 0.15, 'square', 0.08); tone(150, 0.2, 'square', 0.08, 0.1); },
    // ===== 历练系统（PLAN_Trial.md §6.1）=====
    trialHit() { noise(0.05, 0.10, 0, 2400); tone(880, 0.04, 'triangle', 0.05); },                        // 短促木鱼
    trialKill() { tone(660, 0.08, 'square', 0.07); tone(990, 0.12, 'triangle', 0.08, 0.06); },
    equipDrop() { [784, 988, 1175].forEach((f, i) => tone(f, 0.12, 'triangle', 0.08, i * 0.06)); },
    floorClear() { [523, 659, 784].forEach((f, i) => tone(f, 0.2, 'triangle', 0.10, i * 0.08)); },
    trialBoss() { tone(110, 0.5, 'sawtooth', 0.12); noise(0.4, 0.18, 0, 300); tone(82, 0.6, 'square', 0.08, 0.25); }
  };

  return {
    play(name) { if (!muted && SFX[name]) SFX[name](); },
    setMuted(v) { muted = !!v; },
    getMuted() { return muted; },
    unlock() { ac(); } // 首次用户交互时解锁 AudioContext
  };
});
