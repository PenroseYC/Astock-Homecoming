/* Astock-Homecoming · 历练系统 UI（trialUi.js）
 *
 * 试炼塔面板：六页签（战斗/装备/属性/副本/商店/图鉴）+ 实时战斗舞台。
 *
 * 性能硬约束（PLAN_Trial.md §6.2）：
 *  1. 战斗 tick 不走 ui.js 的整页 render——打开面板时建好一次舞台 DOM，
 *     之后只改缓存节点的 textContent / style；
 *  2. 面板关闭即 clearInterval，绝不残留定时器；
 *  3. 与 20s 行情轮询隔离（面板在 #trial-modal 内，轮询只重绘主线区块）；
 *  4. 飘字 position:fixed 挂 document.body（v3.0.5 教训，避免被重绘清掉）；
 *  5. tick 回调 try/catch 包裹，不冒泡到 unhandledrejection。
 */
(function (root, factory) {
  const TrialData = (typeof module === 'object' && module.exports)
    ? require('./trialData.js')
    : root.TrialData;
  const Trial = (typeof module === 'object' && module.exports)
    ? require('./trial.js')
    : root.TrialEngine;
  const E = (typeof module === 'object' && module.exports)
    ? require('./engine.js')
    : root.BattleStock;
  const api = factory(TrialData, Trial, E);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.TrialUI = api;
})(typeof self !== 'undefined' ? self : this, function (D, Trial, E) {
  'use strict';

  let ctx = null;           // { getState, onChange, sfx, toast }
  let battle = null;        // Trial.createBattle() 产物
  let tickTimer = null;     // 战斗节奏定时器
  let lastSave = 0;         // 战斗中节流落盘
  let nodes = {};           // 舞台缓存节点
  let tab = 'battle';       // 当前页签
  let floorCursor = 1;      // 选层器光标（≤ bestFloor+1）
  let lastOffline = null;   // 待展示的离线战报
  let autoBreakChains = 0;  // 本轮连破层数（成就/展示用）

  const $ = id => document.getElementById(id);

  function init(deps) {
    ctx = {
      getState: deps.getState,
      onChange: deps.onChange || (() => {}),
      sfx: deps.sfx || (() => {}),
      toast: deps.toast || (() => {})
    };
  }

  function isOpen() { return !!$('trial-modal'); }

  // ===== 开/关 =====
  function open() {
    const state = ctx.getState();
    Trial.migrate(state);
    Trial.dailyReset(state);
    // 离线结算（boot/打开面板/回前台/极速挂机前统一走这里）
    const off = Trial.settleOffline(state, Date.now());
    if (off && !off.silent) lastOffline = off;
    floorCursor = Math.min((state.trial.bestFloor || 0) + 1, D.TRIAL_CFG.maxFloor);
    renderPanel();
    // 离线战报（轻弹窗）
    if (lastOffline) {
      const o = lastOffline;
      lastOffline = null;
      const mins = Math.round(o.elapsed / 60);
      ctx.toast('⚔️ 历练战报：挂机 ' + mins + ' 分钟 · 经验 +' + fmt(o.xp) + ' · 金币 +' + fmt(o.coins) + ' · 箱子 ×' + o.boxes);
      ctx.onChange();
      renderPanel();
    }
  }
  function close() {
    stopTick();
    battle = null;
    const m = $('trial-modal');
    if (m) m.remove();
    const state = ctx.getState();
    if (state && state.trial) Trial.settleOffline(state, Date.now());
    ctx.onChange();
  }

  // ===== 工具 =====
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }
  function powerColor(pct) { return pct >= D.TRIAL_CFG.powerGreenPct ? 'good' : (pct >= D.TRIAL_CFG.powerRedPct ? '' : 'bad'); }
  function itemIcon(slot) { return (D.SLOTS.find(s => s.id === slot) || {}).icon || '⚔️'; }
  function membersOf(state) { return E.activeMembers(state); }
  function fightFloor(state) { return floorCursor || 1; }

  // ===== 面板骨架 =====
  function renderPanel() {
    const state = ctx.getState();
    if (!state || !state.trial) return;
    const t = state.trial;
    const stopTickFirst = battle && !battle.done;
    stopTick();

    const best = t.bestFloor || 0;
    const zone = Trial.zoneOf(Math.max(1, floorCursor));
    const nextFloor = fightFloor(state);
    const fdef = Trial.floorDef(nextFloor);
    const rec = Trial.recPower(nextFloor);
    const teamPower = membersOf(state).reduce((s, m) => s + Trial.powerOf(m, t.bag), 0);
    const pct = rec > 0 ? Math.round(teamPower / rec * 100) : 0;

    const tabs = [
      ['battle', '⚔️ 战斗'], ['equip', '🎒 装备'], ['attr', '📊 属性'],
      ['dungeon', '🏛️ 副本'], ['shop', '🪙 商店'], ['codex', '📖 图鉴']
    ];

    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div class="modal-mask trial-mask" id="trial-modal">
        <div class="modal trial-panel">
          <div class="modal-head trial-head">
            <h2>⚔️ 历练 · ${esc(zone.name)}${nextFloor > 500 ? ' · 巅峰层' : ''}</h2>
            <div class="trial-currency">
              <span title="金币">💰 ${fmt(t.coins)}</span>
              <span title="强化石">💎 ${fmt(t.stones)}</span>
              <span title="图纸">📐 ${fmt(t.blueprints)}</span>
              <span title="试炼币">🪙 ${fmt(t.trialCoin)}</span>
            </div>
            <button class="btn btn-small" data-trial="close">✕</button>
          </div>
          <div class="trial-tabs">${tabs.map(([k, label]) =>
            `<button class="trial-tab ${tab === k ? 'active' : ''}" data-trial="tab" data-tab="${k}">${label}</button>`).join('')}</div>
          <div class="modal-body trial-body" id="trial-body">
            ${tab === 'battle' ? battleTabHTML(state, fdef, rec, pct) :
              tab === 'equip' ? equipTabHTML(state) :
              tab === 'attr' ? attrTabHTML(state) :
              tab === 'dungeon' ? dungeonTabHTML(state) :
              tab === 'shop' ? shopTabHTML(state) : codexTabHTML(state)}
          </div>
          ${tab === 'battle' ? battleFootHTML(state) : ''}
        </div>
      </div>`;
    const old = $('trial-modal');
    if (old) old.remove();
    const modalEl = wrap.firstElementChild;
    document.body.appendChild(modalEl);

    bindPanelEvents(modalEl);
    cacheNodes();
    if (tab === 'battle' && battle && !battle.done) startTick();
    // 恢复：面板重开时若上次战斗未结束则重建（存档节流下不保留中间态，直接重开一场）
    if (stopTickFirst && battle && battle.done) battle = null;
  }

  // ===== 页签：战斗 =====
  function battleTabHTML(state, fdef, rec, pct) {
    const members = membersOf(state);
    if (!members.length) {
      return `<div class="trial-empty">先在花名册「派上阵打魔王」，再来试炼塔吧！</div>`;
    }
    const isBoss = fdef.type === 'boss', isElite = fdef.type === 'elite';
    return `
      <div class="trial-stage ${isBoss ? 'stage-boss' : ''}" style="border-color:${fdef.zone.color}">
        <div class="trial-stage-head">
          <span class="trial-floor-tag">${isBoss ? '👹 首领' : isElite ? '🗿 层主' : '👾 第 ' + fdef.floor + ' 层'} · ${esc(fdef.name)}</span>
          <span class="muted">${esc(fdef.zone.name)} · 推荐战力 ${fmt(rec)}</span>
          <span class="tag ${powerColor(pct)}">我方战力 ${fmt(members.reduce((s, m) => s + Trial.powerOf(m, state.trial.bag), 0))}（${pct}%）</span>
        </div>
        <div class="trial-enemies" id="trial-enemies">${fdef.enemies.map((e, i) => enemyCardHTML(e, i, fdef, isBoss || isElite)).join('')}</div>
        <div class="trial-vs">VS</div>
        <div class="trial-allies">${members.map((m, i) => allyCardHTML(state, m, i)).join('')}</div>
      </div>
      <div class="trial-actions">
        <button class="btn btn-primary" data-trial="start">⚔️ 挑战第 ${fdef.floor} 层</button>
        <button class="btn btn-small" data-trial="speedup" ${(state.trial.bestFloor || 0) < D.SPEEDUP_CFG.minFloor || (state.trial.daily.speedup || 0) <= 0 ? 'disabled' : ''}>
          ⚡ 极速挂机（剩 ${state.trial.daily.speedup || 0}）</button>
        <button class="btn btn-small" data-trial="farm-toggle">${state.trial.autoBreak ? '🔄 自动连破：开' : '⏸ 自动连破：关'}</button>
      </div>`;
  }
  function enemyCardHTML(e, i, fdef, big) {
    const hp = Math.round(Trial.enemyStats(fdef.floor, fdef.type).hp * (e.hpMul || 1));
    return `<div class="trial-unit enemy ${big ? 'big' : ''}" id="trial-enemy-${i}" style="border-color:${fdef.zone.color}">
      <div class="tu-face">${trialImg(fdef, e)}<span class="tu-emoji">${e.emoji}</span></div>
      <div class="tu-info"><b>${esc(e.name)}</b>
        <div class="tu-bar"><i id="trial-enemy-hp-${i}" style="width:100%"></i></div>
        <span class="tu-hp" id="trial-enemy-t-${i}">${fmt(hp)}</span></div>
    </div>`;
  }
  function allyCardHTML(state, m, i) {
    const cls = E.classById(m.classId) || {};
    const s = Trial.statsOf(m, state.trial.bag);
    const sk = D.SKILLS.find(x => x.classId === m.classId);
    const tierName = m.trial && m.trial.jobTier ? (D.JOB_TIERS.find(j => j.tier === m.trial.jobTier) || {}).name : '';
    return `<div class="trial-unit ally" id="trial-ally-${i}">
      <div class="tu-face"><span class="tu-emoji">${cls.icon || '⚔️'}</span></div>
      <div class="tu-info">
        <b>${esc(m.name)}</b> <span class="tag">Lv.${m.level || 1}</span>
        ${tierName ? `<span class="tag gold">${esc(tierName)}</span>` : ''}
        <div class="tu-bar ally-bar"><i id="trial-ally-hp-${i}" style="width:100%"></i></div>
        <span class="tu-hp" id="trial-ally-t-${i}">${fmt(Math.round(s.hp))}</span>
        <span class="tu-cd muted" id="trial-ally-cd-${i}">${sk ? esc(sk.ult.name) : ''}</span>
      </div>
      <button class="btn btn-mini" data-trial="ult" data-idx="${i}" id="trial-ult-btn-${i}">💠</button>
    </div>`;
  }
  function trialImg(fdef, e) {
    const src = 'assets/trial/' + fdef.img;
    return `<img src="${src}" alt="" onerror="this.remove()" loading="lazy">`;
  }
  function battleFootHTML(state) {
    return `<div class="modal-foot trial-foot">
      <button class="btn btn-small" data-trial="floor" data-dir="-1" id="trial-floor-prev">◀</button>
      <span class="trial-floor-cursor">第 <b id="trial-floor-num">${floorCursor}</b> 层</span>
      <button class="btn btn-small" data-trial="floor" data-dir="1" id="trial-floor-next">▶</button>
      <span class="muted" id="trial-status">${battle ? '战斗中…' : '准备就绪'}</span>
    </div>`;
  }

  // ===== 页签：装备 =====
  function equipTabHTML(state) {
    const t = state.trial;
    const members = membersOf(state);
    const bag = t.bag || [];
    const itemCard = (it, equipped) => {
      const r = Trial.rarOf(it);
      const aff = (it.affixes || []).map(a => {
        const def = D.AFFIXES.find(x => x.k === a.k);
        return def ? `<span class="muted">${def.name} +${(a.v * 100).toFixed(1)}%</span>` : '';
      }).filter(Boolean).join(' ');
      const cost = Trial.enhanceCost(it);
      const asc = Trial.ascendCost(it);
      return `<div class="trial-item r${it.rarity}" style="border-color:${r.color}">
        <div class="ti-head">${itemIcon(it.slot)} <b>${esc(Trial.itemName(it))} +${it.enh || 0}</b>
          <span class="tag" style="color:${r.color}">${r.name}</span>
          <span class="muted">战力 ${fmt(Trial.itemPower(it))}</span></div>
        <div class="ti-affixes">${aff}</div>
        <div class="ti-actions">
          ${equipped
            ? `<button class="btn btn-mini" data-trial="unequip" data-uid="${it.uid}" data-owner="${equipped}">卸下</button>`
            : `<button class="btn btn-mini" data-trial="wear" data-uid="${it.uid}">穿戴</button>`}
          <button class="btn btn-mini" data-trial="enh" data-uid="${it.uid}" ${(t.coins < cost.coins || t.stones < cost.stones) ? 'disabled' : ''}
            title="金币 ${fmt(cost.coins)}${cost.stones ? ' · 强化石 ' + cost.stones : ''}">强化</button>
          ${it.rarity < 5 && asc ? `<button class="btn btn-mini" data-trial="ascend" data-uid="${it.uid}" ${(t.blueprints < asc.blueprints || t.coins < asc.coins) ? 'disabled' : ''}
            title="图纸 ${asc.blueprints} · 金币 ${fmt(asc.coins)}">升阶</button>` : ''}
          ${equipped ? '' : `<button class="btn btn-mini" data-trial="disen" data-uid="${it.uid}">分解</button>`}
        </div>
      </div>`;
    };
    const memberRows = members.map(m => {
      const eq = m.trial && m.trial.equip || {};
      return `<div class="trial-member-equip"><b>${esc(m.name)}</b>
        ${D.SLOTS.map(s => {
          const uid = eq[s.id];
          const it = uid ? Trial.findItem(t, uid) : null;
          return it
            ? `<span class="equip-slot filled" style="border-color:${Trial.rarOf(it).color}" title="${esc(Trial.itemName(it))} +${it.enh}">${s.icon}</span>
               <button class="btn btn-mini" data-trial="unequip" data-uid="${it.uid}" data-owner="${m.id}">卸</button>`
            : `<span class="equip-slot empty" title="空槽位">${s.icon}</span>`;
        }).join('')}</div>`;
    }).join('');
    return `
      <div class="trial-equip-grid">
        <div>
          <div class="trial-sec-head"><h3>🎒 共享背包（${bag.length}/${D.TRIAL_CFG.maxBag}）</h3>
            <button class="btn btn-mini" data-trial="enh-all">⚡ 一键强化</button>
            <button class="btn btn-mini" data-trial="disen-low">♻️ 分解白绿</button>
          </div>
          <div class="trial-bag">${bag.length ? bag.map(it => itemCard(it, equippedOwner(state, it.uid))).join('') : '<div class="muted">背包空空如也，去试炼塔打怪吧！</div>'}</div>
        </div>
        <div>
          <div class="trial-sec-head"><h3>👥 队员装备</h3></div>
          ${memberRows || '<div class="muted">没有出战队员</div>'}
        </div>
      </div>`;
  }
  function equippedOwner(state, uid) {
    for (const m of membersOf(state)) {
      const eq = m.trial && m.trial.equip || {};
      for (const s of Object.keys(eq)) if (eq[s] === uid) return m.id;
    }
    return null;
  }

  // ===== 页签：属性 =====
  function attrTabHTML(state) {
    const members = membersOf(state);
    if (!members.length) return '<div class="trial-empty">没有出战队员</div>';
    const m = members[0];
    const tr = m.trial || Trial.emptyMember();
    const avail = Trial.attrAvailable(m);
    const s = Trial.statsOf(m, state.trial.bag);
    const tier = tr.jobTier ? D.JOB_TIERS.find(j => j.tier === tr.jobTier) : null;
    const next = D.JOB_TIERS.find(j => j.tier === (tr.jobTier || 0) + 1);
    return `
      <div class="trial-attr-grid">
        <div>
          <h3>${esc(m.name)} · ${tier ? esc(tier.name) : '未转职'} · Lv.${m.level || 1}</h3>
          <div class="trial-stat-rows">
            <div><span>⚔️ 攻击</span><b>${fmt(Math.round(s.atk))}</b></div>
            <div><span>❤️ 生命</span><b>${fmt(Math.round(s.hp))}</b></div>
            <div><span>🛡️ 减伤</span><b>${(s.dr * 100).toFixed(1)}%</b></div>
            <div><span>🎯 暴击</span><b>${(s.critRate * 100).toFixed(1)}% / 暴伤 ${(s.critDmg * 100).toFixed(0)}%</b></div>
            <div><span>🍀 鸿运</span><b>经验+${(s.xpPct * 100).toFixed(1)}% 掉宝+${(s.dropPct * 100).toFixed(1)}%</b></div>
            <div><span>⚡ 战力</span><b class="pnl-up">${fmt(Trial.powerOf(m, state.trial.bag))}</b></div>
          </div>
          <div class="trial-tier-box">
            ${next
              ? `<div class="muted">下一转：${esc(next.name)} · 需 Lv.${next.unlockLv} 且通关第 ${next.unlockFloor} 层（当前 Lv.${m.level} / ${state.trial.bestFloor} 层）</div>
                 <button class="btn btn-primary" data-trial="breakthrough" data-id="${m.id}"
                   ${(m.level >= next.unlockLv && state.trial.bestFloor >= next.unlockFloor) ? '' : 'disabled'}>✨ 转职 · ${esc(next.name)}</button>`
              : '<div class="muted">已达到最高转职「登神」。</div>'}
          </div>
        </div>
        <div>
          <div class="trial-sec-head"><h3>属性点（可用 <b class="${avail > 0 ? 'pnl-up' : ''}">${avail}</b>）</h3>
            <button class="btn btn-mini" data-trial="respec">↺ 洗点${tr.respec ? '（免费）' : '（100 金币）'}</button></div>
          ${D.ATTRS.map(a => {
            const v = (tr.attr || {})[a.id] || 0;
            return `<div class="trial-attr-row">
              <span class="ta-name">${a.icon} ${a.name}<small class="muted"> ${a.desc}</small></span>
              <span class="ta-controls">
                <button class="btn btn-mini" data-trial="attr-minus" data-key="${a.id}" ${v <= 0 ? 'disabled' : ''}>−</button>
                <b>${v}/${D.ATTR_CAP}</b>
                <button class="btn btn-mini" data-trial="attr-plus" data-key="${a.id}" ${avail <= 0 || v >= D.ATTR_CAP ? 'disabled' : ''}>＋</button>
              </span></div>`;
          }).join('')}
        </div>
      </div>`;
  }

  // ===== 页签：副本 =====
  function dungeonTabHTML(state) {
    const t = state.trial;
    const daily = t.daily || {};
    const cnt = k => `<span class="tag ${daily[k] > 0 ? 'good' : ''}">剩 ${daily[k] || 0} 次</span>`;
    return `
      <div class="trial-dungeons">
        ${D.DUNGEONS.map(d => `
          <div class="trial-dungeon">
            <div><b>${d.icon} ${esc(d.name)}</b> ${cnt(d.id)}<br><span class="muted">${esc(d.desc)}</span></div>
            <button class="btn btn-primary" data-trial="dungeon" data-id="${d.id}" ${(daily[d.id] || 0) <= 0 ? 'disabled' : ''}>开始</button>
          </div>`).join('')}
        <div class="trial-dungeon">
          <div><b>⚡ 极速挂机</b> ${cnt('speedup')}<br><span class="muted">立即领取 ${D.SPEEDUP_CFG.hours} 小时挂机收益 + 装备箱（需通关第 ${D.SPEEDUP_CFG.minFloor} 层）</span></div>
          <button class="btn btn-primary" data-trial="speedup" ${(t.bestFloor || 0) < D.SPEEDUP_CFG.minFloor || (daily.speedup || 0) <= 0 ? 'disabled' : ''}>领取</button>
        </div>
      </div>
      <div class="muted" style="margin-top:10px">挂机层：第 ${Trial.farmFloorOf(t.bestFloor)} 层 · 每秒期望经验 ${Math.round(Trial.farmRate(t).xpPerSec)} · 每日 0 点重置</div>`;
  }

  // ===== 页签：商店 =====
  function shopTabHTML(state) {
    const t = state.trial;
    if (!t.shop || !t.shop.length || t.shopDay !== t.day) Trial.shopRoll(t, t.day);
    return `
      <div class="trial-shop">
        <div class="muted">试炼商店 · 每日 0 点刷新（今日：${esc(t.shopDay)}）· 持有试炼币 🪙 ${fmt(t.trialCoin)}</div>
        <div class="trial-shop-grid">${(t.shop || []).map((g, i) => `
          <div class="trial-shop-item">
            <b>${g.icon} ${esc(g.name)}</b>
            <span class="muted">${g.bought ? '已售罄' : '🪙 ' + g.cost}</span>
            <button class="btn btn-mini" data-trial="buy" data-idx="${i}" ${g.bought || t.trialCoin < g.cost ? 'disabled' : ''}>购买</button>
          </div>`).join('')}</div>
      </div>`;
  }

  // ===== 页签：图鉴 =====
  function codexTabHTML(state) {
    const t = state.trial;
    const got = new Set(t.codex || []);
    const total = D.ZONES.reduce((s, z) => s + z.monsters.length + 2, 0);
    const zoneBlocks = D.ZONES.map(z => `
      <div class="trial-codex-zone" style="border-color:${z.color}">
        <b>${z.emoji} ${esc(z.name)}（${z.rangeL}–${z.rangeR}）</b>
        <div class="trial-codex-grid">
          ${z.monsters.concat([z.elite, z.boss]).map(mo => `
            <div class="trial-codex-cell ${got.has(mo.id) ? '' : 'locked'}" title="${esc(mo.name)}">
              ${got.has(mo.id) ? mo.emoji : '❔'}<small>${got.has(mo.id) ? esc(mo.name) : '???'}</small>
            </div>`).join('')}
        </div>
      </div>`).join('');
    return `
      <div class="trial-codex">
        <div class="muted">击杀点亮图鉴：${got.size} / ${total}</div>
        ${zoneBlocks}
      </div>`;
  }

  // ===== 事件绑定（面板级委托，data-trial 前缀）=====
  // 事件委托：直接挂在刚挂载的面板节点上（不按 id 二次查找，避免查找失败导致面板「点不动」）
  function bindPanelEvents(modalEl) {
    const modal = modalEl || $('trial-modal');
    if (!modal) return;
    modal.addEventListener('click', ev => {
      const el = ev.target.closest('[data-trial]');
      if (!el) return;
      const act = el.getAttribute('data-trial');
      try { handleAct(act, el); } catch (e) {
        console.error('[TrialUI]', act, e);
        ctx.toast('操作异常：' + (e.message || e));
      }
    });
  }
  function handleAct(act, el) {
    const state = ctx.getState();
    const t = state.trial;
    switch (act) {
      case 'close': close(); return;
      case 'tab': {
        const next = el.getAttribute('data-tab');
        if (next === tab) return;
        stopTick();
        battle = null;
        tab = next;
        renderPanel();
        return;
      }
      case 'floor': {
        const dir = +el.getAttribute('data-dir');
        floorCursor = Math.max(1, Math.min((t.bestFloor || 0) + 1, floorCursor + dir));
        battle = null;
        renderPanel();
        return;
      }
      case 'farm-toggle':
        t.autoBreak = !t.autoBreak;
        ctx.onChange(); renderPanel();
        return;
      case 'speedup': {
        const r = Trial.runSpeedup(state);
        ctx.toast(r.msg || (r.ok ? '⚡ 极速挂机完成' : '无法极速挂机'));
        if (r.ok) { ctx.sfx('levelup'); ctx.onChange(); }
        renderPanel();
        return;
      }
      case 'start': startBattle(); return;
      case 'ult': {
        const idx = +el.getAttribute('data-idx');
        if (!battle || battle.done) return;
        const r = Trial.castUlt(battle, idx);
        if (!r.ok) ctx.toast(r.msg);
        return;
      }
      case 'wear': {
        const it = Trial.findItem(t, +el.getAttribute('data-uid'));
        const members = membersOf(state);
        const owner = members[0];
        if (!it || !owner) return;
        // 找该槽位当前最弱的队员穿
        let target = null, bestP = null;
        for (const m of members) {
          const cur = m.trial && m.trial.equip ? Trial.findItem(t, m.trial.equip[it.slot]) : null;
          const p = cur ? Trial.itemPower(cur) : -1;
          if (bestP === null || p < bestP) { bestP = p; target = m; }
        }
        if (target) {
          const r = Trial.equipItem(target, it);
          ctx.toast(r.msg);
          ctx.onChange(); renderPanel();
        }
        return;
      }
      case 'unequip': {
        const m = state.members.find(x => x.id === el.getAttribute('data-owner'));
        const it = Trial.findItem(t, +el.getAttribute('data-uid'));
        if (!m || !it) return;
        const r = Trial.unequip(m, it.slot);
        ctx.toast(r.msg); ctx.onChange(); renderPanel();
        return;
      }
      case 'enh': {
        const it = Trial.findItem(t, +el.getAttribute('data-uid'));
        const r = Trial.upgradeEquip(it, t);
        ctx.toast(r.msg); if (r.ok) ctx.sfx('buy');
        ctx.onChange(); renderPanel();
        return;
      }
      case 'enh-all': {
        const r = Trial.upgradeAll(t, membersOf(state));
        ctx.toast(r.msg); if (r.ok) ctx.sfx('buy');
        ctx.onChange(); renderPanel();
        return;
      }
      case 'ascend': {
        const it = Trial.findItem(t, +el.getAttribute('data-uid'));
        const r = Trial.ascendEquip(it, t);
        ctx.toast(r.msg); if (r.ok) ctx.sfx('levelup');
        ctx.onChange(); renderPanel();
        return;
      }
      case 'disen': {
        const it = Trial.findItem(t, +el.getAttribute('data-uid'));
        const r = Trial.disenchant(it, t, membersOf(state));
        ctx.toast(r.msg); if (r.ok) ctx.sfx('sell');
        ctx.onChange(); renderPanel();
        return;
      }
      case 'disen-low': {
        const r = Trial.disenchantLow(t, membersOf(state));
        ctx.toast(r.msg); ctx.onChange(); renderPanel();
        return;
      }
      case 'attr-plus': case 'attr-minus': {
        const members = membersOf(state);
        if (!members.length) return;
        const key = el.getAttribute('data-key');
        const r = Trial.allocAttr(members[0], key, act === 'attr-plus' ? 1 : -1);
        if (!r.ok) ctx.toast(r.msg);
        ctx.onChange(); renderPanel();
        return;
      }
      case 'respec': {
        const members = membersOf(state);
        if (!members.length) return;
        const r = Trial.respec(members[0], t);
        ctx.toast(r.msg); if (r.ok) ctx.sfx('click');
        ctx.onChange(); renderPanel();
        return;
      }
      case 'breakthrough': {
        const m = state.members.find(x => x.id === el.getAttribute('data-id'));
        if (!m) return;
        const r = Trial.breakthrough(m, t);
        ctx.toast(r.msg); if (r.ok) ctx.sfx('victory');
        ctx.onChange(); renderPanel();
        return;
      }
      case 'dungeon': {
        const r = Trial.runDungeon(state, el.getAttribute('data-id'));
        ctx.toast(r.ok
          ? (r.item ? '🏛️ 副本完成：获得 ' + Trial.itemName(r.item) + (r.xp ? ' · 经验 +' + fmt(r.xp) : '') + (r.coins ? ' · 金币 +' + fmt(r.coins) : '')
            : '🏛️ 副本完成：经验 +' + fmt(r.xp || 0) + (r.coins ? ' · 金币 +' + fmt(r.coins) : '') + (r.stones ? ' · 强化石 ×' + r.stones : ''))
          : r.msg);
        if (r.ok) { ctx.sfx('levelup'); ctx.onChange(); }
        renderPanel();
        return;
      }
      case 'buy': {
        const r = Trial.buyShop(t, +el.getAttribute('data-idx'), membersOf(state));
        ctx.toast(r.msg); if (r.ok) ctx.sfx('buy');
        ctx.onChange(); renderPanel();
        return;
      }
    }
  }

  // ===== 战斗驱动 =====
  function startBattle() {
    const state = ctx.getState();
    const t = state.trial;
    const members = membersOf(state);
    if (!members.length) { ctx.toast('先派上阵队员'); return; }
    const floor = fightFloor(state);
    stopTick();
    battle = Trial.createBattle(members, floor, { bag: t.bag, seed: null });
    autoBreakChains = 0;
    cacheNodes();
    startTick();
  }
  function startTick() {
    if (!battle || battle.done) return;
    stopTick();
    tickTimer = setInterval(() => {
      try { tickOnce(); } catch (e) {
        console.error('[TrialUI tick]', e);
        stopTick();
      }
    }, D.TRIAL_CFG.tickMs);
  }
  function stopTick() {
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  }
  function tickOnce() {
    if (!battle || battle.done) { stopTick(); return; }
    const state = ctx.getState();
    const events = Trial.stepBattle(battle);
    playEvents(events);
    updateBars();
    // 战斗中每 30s 节流落盘
    const now = Date.now();
    if (now - lastSave > D.TRIAL_CFG.battleSaveMs) { lastSave = now; ctx.onChange(); }
    if (battle.done) finishBattle();
  }
  function finishBattle() {
    stopTick();
    const state = ctx.getState();
    const t = state.trial;
    const floor = battle.floor;
    const res = Trial.settleBattle(state, floor, { win: battle.win, timeSec: battle.round, rounds: battle.round, dps: battle.round ? Math.round(battle.totalDmg / battle.round) : 0 }, { bag: t.bag });
    // 更新 avgClearSec EMA 由 settleBattle 内完成
    if (battle.win) {
      ctx.sfx(battle.type === 'boss' ? 'victory' : 'trialKill' in {} ? 'victory' : 'victory');
      if (t.autoBreak && floor === t.bestFloor && floor < D.TRIAL_CFG.maxFloor) {
        autoBreakChains++;
        if (autoBreakChains >= 10) Trial.checkAchievements(state);
        // 自动连破：胜则打下一层
        battle = null;
        floorCursor = Math.min(t.bestFloor + 1, D.TRIAL_CFG.maxFloor);
        ctx.onChange();
        renderPanel();
        startBattle();
        return;
      }
    } else {
      ctx.sfx('error');
      // 卡关提示：战力差 % + 三条出路
      const rec = Trial.recPower(floor);
      const teamPower = membersOf(state).reduce((s, m) => s + Trial.powerOf(m, t.bag), 0);
      const gap = Math.max(0, Math.round((1 - teamPower / rec) * 100));
      ctx.toast(gap < 5
        ? '就差一点点！试试一键强化 / 分配属性点'
        : '距推荐战力还差 ' + gap + '%：① 一键强化 ② 分配属性点 ③ 去副本升级');
      battle = null;
      // 败退回挂机层
      floorCursor = Math.min(Trial.farmFloorOf(t.bestFloor), D.TRIAL_CFG.maxFloor) || 1;
      ctx.onChange();
      renderPanel();
      return;
    }
    const summary = '⚔️ 第 ' + floor + ' 层' + (battle.type === 'boss' ? '（首领）' : '') + (res.firstClear ? ' 首通！' : ' 通关！')
      + ' 经验 +' + fmt(res.xp) + ' · 金币 +' + fmt(res.coins)
      + (res.drops.length ? ' · 掉落 ' + res.drops.map(d => Trial.itemName(d)).join('、') : '')
      + (res.trialCoin ? ' · 试炼币 +' + res.trialCoin : '')
      + (res.blueprints ? ' · 图纸 +' + res.blueprints : '')
      + (res.levelUps.length ? ' · 🎖️ ' + res.levelUps.map(u => u.name + '→Lv.' + u.level).join('、') : '');
    ctx.toast(summary);
    battle = null;
    ctx.onChange();
    renderPanel();
  }
  function playEvents(events) {
    if (!events || !events.length) return;
    for (const ev of events) {
      if (ev.t === 'hit' || ev.t === 'crit') {
        spawnFloat((ev.tSide === 'enemy' ? '#trial-enemy-' : '#trial-ally-') + ev.tIdx,
          '-' + fmt(ev.dmg), ev.t === 'crit' ? 'crit' : 'hit');
        if (ev.t === 'crit') ctx.sfx('crit');
        else if (Math.random() < 0.25) ctx.sfx('bossHurt');
      } else if (ev.t === 'heal') {
        spawnFloat((ev.tSide === 'enemy' ? '#trial-enemy-' : '#trial-ally-') + ev.tIdx, '+' + fmt(ev.heal), 'heal');
      } else if (ev.t === 'buff' || ev.t === 'shield' || ev.t === 'mark') {
        spawnFloat((ev.tSide === 'enemy' ? '#trial-enemy-' : '#trial-ally-') + ev.tIdx, ev.text || '✦', 'buff');
      } else if (ev.t === 'kill') {
        const el = document.querySelector((ev.tSide === 'enemy' ? '#trial-enemy-' : '#trial-ally-') + ev.tIdx);
        if (el) { el.classList.add('dead'); }
        ctx.sfx('bossDie');
      } else if (ev.t === 'bossUlt') {
        spawnFloat((ev.tSide === 'enemy' ? '#trial-enemy-' : '#trial-ally-') + ev.tIdx, '-' + fmt(ev.dmg) + ' 💥', 'crit');
        ctx.sfx('crit');
      } else if (ev.t === 'end') {
        const st = $('#trial-status');
        if (st) st.textContent = ev.win ? '🏆 胜利！' : '☠️ 战败…';
      }
    }
  }
  function updateBars() {
    if (!battle) return;
    for (let i = 0; i < battle.enemies.length; i++) {
      const u = battle.enemies[i];
      const bar = $('trial-enemy-hp-' + i), txt = $('trial-enemy-t-' + i);
      if (bar) bar.style.width = Math.max(0, u.hp / u.maxHp * 100) + '%';
      if (txt) txt.textContent = fmt(Math.round(u.hp));
    }
    for (let i = 0; i < battle.allies.length; i++) {
      const u = battle.allies[i];
      const bar = $('trial-ally-hp-' + i), txt = $('trial-ally-t-' + i), cd = $('trial-ally-cd-' + i);
      if (bar) bar.style.width = Math.max(0, u.hp / u.maxHp * 100) + '%';
      if (txt) txt.textContent = fmt(Math.round(u.hp));
      if (cd) {
        const left = Trial.cdLeft(u, battle.round);
        const sk = D.SKILLS.find(x => x.classId === u.classId);
        cd.textContent = sk ? (sk.ult.name + (left > 0 ? ' CD ' + left : ' ✓')) : '';
      }
      const btn = $('trial-ult-btn-' + i);
      if (btn) btn.disabled = !(battle && !battle.done && Trial.cdLeft(u, battle.round) <= 0 && u.alive);
    }
  }
  function cacheNodes() { /* 节点引用按 id 现取（面板重建后 id 稳定），保持简单 */ }

  // ===== 飘字（position:fixed 挂 body，v3.0.5 教训）=====
  function spawnFloat(sel, text, kind) {
    try {
      const anchor = document.querySelector(sel);
      if (!anchor || !anchor.getBoundingClientRect) return;
      const r = anchor.getBoundingClientRect();
      const el = document.createElement('div');
      el.className = 'trial-float float-' + (kind || 'hit');
      el.textContent = text;
      el.style.position = 'fixed';
      el.style.left = (r.left + r.width / 2 + (Math.random() * 30 - 15)) + 'px';
      el.style.top = (r.top + 10) + 'px';
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 900);
    } catch (e) { /* 飘字失败不影响战斗 */ }
  }

  // ===== 顶栏入口（main.js 调用）=====
  function bindTopbar() {
    const btn = document.getElementById('btn-trial');
    if (btn) btn.addEventListener('click', () => {
      if (isOpen()) close(); else open();
    });
  }

  return { init, open, close, isOpen, bindTopbar };
});
