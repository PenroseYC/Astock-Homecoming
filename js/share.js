/* Astock-Homecoming · 战报分享卡（Canvas 生成 PNG）
 * 结算弹窗「📸 生成分享卡」→ 1024×576 深色卡：双魔王血条对比 + 出战队员立绘
 * 缩略 + 当日 TOP1 输出 + 金句 + 仓库水印。点击下载 battlestock-report-<date>.png。
 * 纯前端 Canvas，无外部依赖；立绘同源加载，无 CORS 问题。
 * 浏览器全局 root.GameShare；Node 下导出占位（不渲染）。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GameShare = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const W = 1024, H = 576;
  const BG_TOP = '#141a2e', BG_BOT = '#0b0f1c';
  const GOLD = '#f2b63d', INK = '#f5ead0', MUTED = '#9a8f78';
  const UP = '#ff6b57', DOWN = '#3ddc84';

  function esc(s) { return String(s == null ? '' : s); }

  // 从 portraits.js 取立绘地址（浏览器环境）
  function portraitSrc(kind, id) {
    const P = root.GamePortraits;
    if (P && P.srcFor) return P.srcFor(kind, id);
    return 'assets/portraits/' + (kind === 'boss'
      ? ({ sse: 'boss_sse.png', star: 'boss_star.png' }[id] || '')
      : ({ bull: 'bull.png', mage: 'mage.png', priest: 'priest.png',
           rogue: 'rogue.png', hunter: 'hunter.png', paladin: 'paladin.png' }[id] || ''));
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function loadImage(src) {
    return new Promise(res => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => res(null);
      img.src = src;
    });
  }

  /**
   * 生成分享卡 PNG Blob
   * @param {object} report 结算战报（settleDay 返回的 report）
   * @param {object} state   当前游戏状态（取 bosses/章节/称号墙）
   */
  async function buildCard(report, state) {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');

    // 背景：深蓝渐变 + 暗角
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, BG_TOP); g.addColorStop(1, BG_BOT);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const vg = ctx.createRadialGradient(W / 2, H / 2, 120, W / 2, H / 2, W * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.5)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);

    // 标题
    ctx.fillStyle = GOLD;
    ctx.font = 'bold 40px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    const title = state && state.phase === 'victory' ? '🏆 屠魔成功' : '⚔️ 收盘战报';
    ctx.fillText(title, 48, 76);
    ctx.fillStyle = MUTED;
    ctx.font = '20px "Microsoft YaHei", sans-serif';
    ctx.fillText((report.date || '') + ' · 第' + (report.chapter || (state && state.chapter) || 1) + '周目'
      + (report.source === 'demo-simulated' ? ' · 离线演示' : ' · 真实行情'), 48, 106);

    // 顶部金句
    const quips = (root.GameUI && root.GameUI.QUIPS_EXPORT) || [];
    const quote = quips.length ? quips[Math.floor(Math.random() * quips.length)] : 'K线即人生，回本是归途。';
    ctx.fillStyle = 'rgba(242,182,61,0.9)';
    ctx.font = 'italic 22px "Microsoft YaHei", sans-serif';
    ctx.fillText('「' + quote + '」', 48, 146);

    // ===== 双魔王血条对比 =====
    const hpBefore = (state && state.bosses)
      ? { sse: state.bosses.sse, star: state.bosses.star } : null;
    const hpAfter = report.bossHpAfter || {};
    const bosses = [
      { id: 'sse', name: '沪指铁卫', color: '#c9503b', ret: report.sse },
      { id: 'star', name: '科创炎魔', color: '#7b4fd6', ret: report.star }
    ];
    const cardY = 176, cardW = 452, cardH = 208;
    for (let i = 0; i < 2; i++) {
      const b = bosses[i];
      const x = 48 + i * (cardW + 48);
      // 卡片底
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      roundRect(ctx, x, cardY, cardW, cardH, 14); ctx.fill();
      ctx.strokeStyle = b.color; ctx.lineWidth = 2;
      roundRect(ctx, x, cardY, cardW, cardH, 14); ctx.stroke();

      // 魔王名 + 涨跌幅
      ctx.fillStyle = INK; ctx.font = 'bold 24px "Microsoft YaHei", sans-serif';
      ctx.fillText(b.name, x + 18, cardY + 36);
      const chg = b.ret || 0;
      ctx.fillStyle = chg >= 0 ? UP : DOWN;
      ctx.font = 'bold 26px Consolas, monospace';
      ctx.fillText((chg >= 0 ? '+' : '') + (chg * 100).toFixed(2) + '%', x + cardW - 160, cardY + 36);

      // 血条：结算前 → 结算后（双段对比）
      const maxHp = hpBefore && hpBefore[b.id] ? hpBefore[b.id].maxHp : 60;
      const before = hpBefore && hpBefore[b.id] ? hpBefore[b.id].hp / maxHp : 1;
      const after = (hpAfter[b.id] != null ? hpAfter[b.id] : maxHp) / maxHp;
      const barX = x + 18, barW = cardW - 36, barY = cardY + 56, barH = 22;
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; roundRect(ctx, barX, barY, barW, barH, 6); ctx.fill();
      const bw = Math.max(0, Math.min(1, after)) * barW;
      const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
      grad.addColorStop(0, b.color); grad.addColorStop(1, '#ffb347');
      ctx.fillStyle = grad;
      if (bw > 4) { roundRect(ctx, barX, barY, bw, barH, 6); ctx.fill(); }
      ctx.fillStyle = MUTED; ctx.font = '15px "Microsoft YaHei", sans-serif';
      ctx.fillText('剩余 ' + (after * maxHp).toFixed(1) + ' / ' + maxHp.toFixed(0) + ' 万',
        barX, barY + barH + 20);
      ctx.fillStyle = chg >= 0 ? DOWN : UP;
      ctx.fillText(chg >= 0 ? '本队输出削弱它 ↑' : '它反击削弱我方 ↓', barX, barY + barH + 42);

      // 魔王立绘（右下角小图）
      const src = portraitSrc('boss', b.id);
      const img = src ? await loadImage(src) : null;
      if (img) {
        const s = 96;
        ctx.save();
        ctx.globalAlpha = 0.9;
        ctx.drawImage(img, x + cardW - s - 14, cardY + cardH - s - 10, s, s);
        ctx.restore();
      }
    }

    // ===== 出战队员立绘条 =====
    const members = (report.rows || []).filter(r => r && r.afterPowerNav != null).slice(0, 4);
    const my = 428, mh = 84, gap = 12;
    ctx.fillStyle = MUTED; ctx.font = '16px "Microsoft YaHei", sans-serif';
    ctx.fillText('出战队员', 48, my - 10);
    for (let i = 0; i < members.length; i++) {
      const r = members[i];
      const x = 48 + i * (my + gap);
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      roundRect(ctx, x, my, my, mh, 10); ctx.fill();
      // 立绘
      const src = portraitSrc('class', r.classId);
      const img = src ? await loadImage(src) : null;
      if (img) ctx.drawImage(img, x + 6, my + 8, mh - 16, mh - 16);
      // 名字 + 净值 + 输出
      ctx.fillStyle = INK; ctx.font = 'bold 15px "Microsoft YaHei", sans-serif';
      ctx.fillText(r.name, x + mh + 6, my + 26);
      ctx.fillStyle = MUTED; ctx.font = '12px "Microsoft YaHei", sans-serif';
      ctx.fillText('Lv.' + (r.level || 1) + ' ' + (r.className || ''), x + mh + 6, my + 44);
      const ret = r.investRet || 0;
      ctx.fillStyle = ret >= 0 ? UP : DOWN;
      ctx.font = 'bold 16px Consolas, monospace';
      ctx.fillText((ret >= 0 ? '+' : '') + (ret * 100).toFixed(2) + '%', x + mh + 6, my + 68);
      const dmg = Object.values(r.vs || {}).reduce((s, v) => s + (v && v.dmg ? v.dmg : 0), 0);
      if (dmg > 0) {
        ctx.fillStyle = GOLD; ctx.font = 'bold 14px Consolas, monospace';
        ctx.fillText('⚔' + dmg.toFixed(1) + '万', x + my - 60, my + 22);
      }
    }

    // ===== 底部：TOP1 输出 + 水印 =====
    const sorted = (report.rows || []).slice().sort((a, b) => {
      const da = Object.values(a.vs || {}).reduce((s, v) => s + (v && v.dmg ? v.dmg : 0), 0);
      const db = Object.values(b.vs || {}).reduce((s, v) => s + (v && v.dmg ? v.dmg : 0), 0);
      return db - da;
    });
    if (sorted.length) {
      const top = sorted[0];
      const topDmg = Object.values(top.vs || {}).reduce((s, v) => s + (v && v.dmg ? v.dmg : 0), 0);
      ctx.fillStyle = GOLD; ctx.font = 'bold 22px "Microsoft YaHei", sans-serif';
      ctx.fillText('🏅 当日输出王：' + top.name + ' · ' + topDmg.toFixed(1) + ' 万战斗力', 48, H - 78);
    }
    ctx.fillStyle = 'rgba(245,234,208,0.55)';
    ctx.font = '15px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('Astock-Homecoming · 回本之家 · github.com/Astock-Homecoming/battlestock', W - 48, H - 44);
    ctx.textAlign = 'left';
    ctx.fillText('仅供娱乐 · 不构成投资建议', 48, H - 44);

    return await new Promise(res => canvas.toBlob(res, 'image/png'));
  }

  /** 触发浏览器下载 */
  async function download(report, state) {
    const blob = await buildCard(report, state);
    if (!blob) throw new Error('浏览器不支持 Canvas 导出');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'battlestock-report-' + (report.date || 'run') + '.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return a.download;
  }

  return { buildCard, download, W, H };
});
