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
    return saveBlob(blob, 'battlestock-report-' + (report.date || 'run') + '.png');
  }

  function saveBlob(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return a.download;
  }

  // ===== 历练战绩分享卡（PLAN_Trial.md §5.6：1024×576，入口在历练面板顶部）=====
  const TRIAL_QUIPS = [
    '层高峰自远，连破不回头。',
    '别人恐惧我贪婪，别人贪婪我连破。',
    '净值有涨有跌，层数只升不降。',
    '魔王会狂暴，韭菜会成长。',
    'K线即人生，回本是归途。'
  ];
  const TRIAL_WATERMARK = 'Astock-Homecoming · 历练试炼塔';

  /**
   * 分享卡文案（纯函数，Node 可测；不依赖 Canvas）
   * @param {object} state 当前游戏状态
   * @param {object} [deps]  { Trial: TrialEngine, Engine: BattleStock, seed } 便于测试注入，默认取 globalThis
   */
  function trialCardData(state, deps) {
    const d = deps || {};
    const T = d.Trial || globalThis.TrialEngine || root.TrialEngine;
    const E = d.Engine || globalThis.BattleStock || root.BattleStock;
    const t = (state && state.trial) || {};
    const floor = t.bestFloor || 0;
    const members = T ? T.activeOf(state || {}) : [];
    const bag = t.bag || [];
    const TD = d.TrialData || globalThis.TrialData || root.TrialData || {};
    const tierName = m => {
      const tier = (m.trial && m.trial.jobTier) || 0;
      const j = (TD.JOB_TIERS || []).find(x => x.tier === tier);
      return j ? j.name + '（' + tier + ' 转）' : '未转职';
    };
    const clsName = m => (E && E.classById ? (E.classById(m.classId) || {}).name : '') || '';
    const titleName = m => (E && E.titleOf ? (E.titleOf(m) || {}).name : '') || '';
    const lead = members.slice().sort((a, b) => (b.level || 1) - (a.level || 1))[0] || null;
    const leadTitle = lead && E && E.titleOf ? (E.titleOf(lead) || {}) : {};
    const rec = T && T.hallRecord ? T.hallRecord(state || {}) : {};
    const quips = TRIAL_QUIPS.concat(leadTitle.quote ? [leadTitle.quote] : []);
    const seed = d.seed != null ? d.seed : Math.floor(Math.random() * quips.length);
    return {
      zoneName: floor > 0 && T ? T.zoneOf(floor).name : '试炼塔',
      bestFloor: floor,
      isPeak: floor > 500,
      peakAffix: floor > 500 && T ? T.peakAffix(T.isoWeekKey()) : null,
      teamPower: rec.teamPower || 0,
      maxDps: rec.maxDps || 0,
      summitDays: rec.summitDays || 0,
      kills: rec.kills || 0,
      bossKills: rec.bossKills || 0,
      tier5Count: members.filter(m => ((m.trial && m.trial.jobTier) || 0) >= 5).length,
      quip: quips[seed % quips.length],
      members: members.slice(0, 4).map(m => ({
        id: m.id, name: m.name, classId: m.classId, level: m.level || 1,
        className: clsName(m), tier: tierName(m), title: titleName(m),
        power: T && T.powerOf ? Math.round(T.powerOf(m, bag)) : 0
      }))
    };
  }

  /** 生成历练分享卡 PNG Blob */
  async function buildTrialCard(state, deps) {
    const data = trialCardData(state, deps);
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');

    // 背景：深蓝渐变 + 暗角 + 金色装饰线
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
    ctx.fillText(data.isPeak ? '🏔️ 巅峰层战绩' : '⚔️ 历练战绩', 48, 76);
    ctx.fillStyle = MUTED;
    ctx.font = '20px "Microsoft YaHei", sans-serif';
    ctx.fillText(esc(data.zoneName) + (data.isPeak ? ' · 层数无限' : '') + ' · 出战 ' + data.members.length + ' 人'
      + (data.tier5Count ? ' · 登神 ×' + data.tier5Count : ''), 48, 106);

    // 层数大字
    ctx.fillStyle = INK;
    ctx.font = 'bold 96px Consolas, "Microsoft YaHei", monospace';
    ctx.fillText(data.isPeak ? '第 ' + data.bestFloor + ' 层' : '最高第 ' + data.bestFloor + ' 层', 48, 220);
    ctx.fillStyle = GOLD;
    ctx.font = 'bold 22px "Microsoft YaHei", sans-serif';
    ctx.fillText(data.isPeak && data.peakAffix ? '🌀 本周词缀「' + data.peakAffix.name + '」：' + data.peakAffix.desc : '试炼塔 · 已通关层数', 50, 258);

    // 右侧统计卡
    const stats = [
      ['最高战力', fmtInt(data.teamPower)],
      ['最高秒伤', fmtInt(data.maxDps)],
      ['登顶用时', data.summitDays ? data.summitDays + ' 天' : '—'],
      ['累计击杀', fmtInt(data.kills) + '（首领 ' + fmtInt(data.bossKills) + '）']
    ];
    const sx = 560, sy = 150, sw = 416, sh = 34;
    stats.forEach((row, i) => {
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      roundRect(ctx, sx, sy + i * (sh + 8), sw, sh, 8); ctx.fill();
      ctx.fillStyle = MUTED; ctx.font = '16px "Microsoft YaHei", sans-serif';
      ctx.fillText(row[0], sx + 14, sy + i * (sh + 8) + 23);
      ctx.fillStyle = INK; ctx.font = 'bold 18px Consolas, "Microsoft YaHei", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(row[1], sx + sw - 14, sy + i * (sh + 8) + 23);
      ctx.textAlign = 'left';
    });

    // 金句
    ctx.fillStyle = 'rgba(242,182,61,0.9)';
    ctx.font = 'italic 22px "Microsoft YaHei", sans-serif';
    ctx.fillText('「' + data.quip + '」', 48, 320);

    // 出战队员卡（转职 · 等级 · 称号）
    const my = 372, mw = 220, mh = 128, gap = 16;
    for (let i = 0; i < data.members.length; i++) {
      const m = data.members[i];
      const x = 48 + i * (mw + gap);
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      roundRect(ctx, x, my, mw, mh, 12); ctx.fill();
      ctx.strokeStyle = 'rgba(242,182,61,0.35)'; ctx.lineWidth = 1.5;
      roundRect(ctx, x, my, mw, mh, 12); ctx.stroke();
      const src = portraitSrc('class', m.classId);
      const img = src ? await loadImage(src) : null;
      if (img) ctx.drawImage(img, x + 10, my + 12, mh - 24, mh - 24);
      ctx.fillStyle = INK; ctx.font = 'bold 18px "Microsoft YaHei", sans-serif';
      ctx.fillText(clip(ctx, m.name, mw - 90), x + mh - 6, my + 30);
      ctx.fillStyle = GOLD; ctx.font = '15px "Microsoft YaHei", sans-serif';
      ctx.fillText('Lv.' + m.level + ' · ' + m.tier, x + mh - 6, my + 54);
      ctx.fillStyle = MUTED; ctx.font = '13px "Microsoft YaHei", sans-serif';
      ctx.fillText(clip(ctx, m.className + (m.title ? ' · ' + m.title : ''), mw - 90), x + mh - 6, my + 76);
      ctx.fillStyle = INK; ctx.font = 'bold 16px Consolas, monospace';
      ctx.fillText('战力 ' + fmtInt(m.power), x + mh - 6, my + 104);
    }

    // 底部水印
    ctx.fillStyle = 'rgba(245,234,208,0.55)';
    ctx.font = '15px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(TRIAL_WATERMARK + ' · github.com/Astock-Homecoming/battlestock', W - 48, H - 44);
    ctx.textAlign = 'left';
    ctx.fillText('仅供娱乐 · 不构成投资建议', 48, H - 44);

    return await new Promise(res => canvas.toBlob(res, 'image/png'));
  }

  function fmtInt(n) { return Number(n || 0).toLocaleString('en-US'); }
  function clip(ctx, text, maxW) {
    const s = String(text == null ? '' : text);
    if (ctx.measureText(s).width <= maxW) return s;
    let out = s;
    while (out.length > 1 && ctx.measureText(out + '…').width > maxW) out = out.slice(0, -1);
    return out + '…';
  }

  /** 下载历练分享卡 */
  async function downloadTrialCard(state, deps) {
    const blob = await buildTrialCard(state, deps);
    if (!blob) throw new Error('浏览器不支持 Canvas 导出');
    return saveBlob(blob, 'battlestock-trial-floor' + ((state && state.trial && state.trial.bestFloor) || 0) + '.png');
  }

  return { buildCard, download, W, H, trialCardData, buildTrialCard, downloadTrialCard, TRIAL_QUIPS };
});
