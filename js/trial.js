/* Astock-Homecoming · 历练系统核心引擎（TrialEngine）
 *
 * 纯函数规则层：不读行情、不认交易日、不写账户净值（与主线硬隔离）。
 * 零新后端、零新增三方依赖；随机走 mulberry32 种子 RNG。
 *
 * 数据结构（PLAN_Trial.md §7）：
 *   state.trial   全局：层数/货币/共享背包 bag/图鉴 codex/商店/每日/离线/统计
 *   member.trial  每人：jobTier / attr / attrFree / equip{slot: uid} / bestDps / respec
 *   member.level/xp 沿用主线字段，由历练驱动（Phase 0 已摘除主线乘区）
 */
(function (root, factory) {
  const D = (typeof module === 'object' && module.exports)
    ? require('./trialData.js')
    : root.TrialData;
  const api = factory(D);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.TrialEngine = api;
})(typeof self !== 'undefined' ? self : this, function (D) {
  'use strict';

  const C = D.TRIAL_CFG;
  const SLOT_IDS = D.SLOTS.map(s => s.id);
  const ATTR_IDS = D.ATTRS.map(a => a.id);

  // ===== 工具 =====
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < String(s).length; i++) {
      h ^= String(s).charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function localDateKey(d) {
    const dt = d instanceof Date ? d : new Date(d || Date.now());
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }
  function isoWeekKey(d) {
    const dt = d instanceof Date ? d : new Date(d || Date.now());
    const t = new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate()));
    const dayNum = (t.getUTCDay() + 6) % 7;
    t.setUTCDate(t.getUTCDate() - dayNum + 3);
    const firstThu = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
    const week = 1 + Math.round(((t - firstThu) / 86400000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
    return t.getUTCFullYear() + '-W' + String(week).padStart(2, '0');
  }
  function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  // ===== 区域 / 层型 =====
  function zoneOf(floor) {
    const f = Math.max(1, floor);
    return D.ZONES.find(z => f >= z.rangeL && f <= z.rangeR) || D.ZONES[D.ZONES.length - 1];
  }
  function floorType(floor) {
    if (floor % 100 === 0 || floor > 500 && floor % 50 === 0) return 'boss';
    if (floor % 10 === 0) return 'elite';
    return 'normal';
  }
  function farmFloorOf(bestFloor) {
    const f = Math.max(0, bestFloor || 0);
    return f % 10 === 0 && f % 100 !== 0 ? f - 1 : f;
  }
  function floorDef(floor) {
    const zone = zoneOf(floor);
    const type = floorType(floor);
    const rng = mulberry32(hashStr('floor:' + floor));
    if (type === 'boss') {
      const b = floor > 500 ? { id: 'demonlord', name: '深渊魔君·巅峰', emoji: '👹' } : zone.boss;
      return {
        type, zone, floor, isPeak: floor > 500,
        name: b.name, emoji: b.emoji, img: 'boss_' + b.id + D.IMG_EXT,
        enemies: [{ id: b.id, name: b.name, emoji: b.emoji, hpMul: 1, atkMul: 1, boss: true }]
      };
    }
    if (type === 'elite') {
      return {
        type, zone, floor, isPeak: floor > 500,
        name: zone.elite.name, emoji: zone.elite.emoji, img: 'elite_' + zone.elite.id + D.IMG_EXT,
        enemies: [{ id: zone.elite.id, name: zone.elite.name, emoji: zone.elite.emoji, hpMul: 1, atkMul: 1, elite: true }]
      };
    }
    const pool = floor > 500
      ? D.ZONES.reduce((acc, z) => acc.concat(z.monsters), [])
      : zone.monsters.slice();
    const shuffled = pool.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const trio = shuffled.slice(0, 3);
    return {
      type, zone, floor, isPeak: floor > 500,
      name: trio.map(m => m.name).join(' / '),
      emoji: trio[0].emoji,
      img: 'mon_' + trio[0].id + D.IMG_EXT,
      enemies: trio.map(m => ({ id: m.id, name: m.name, emoji: m.emoji, hpMul: m.hpMul, atkMul: m.atkMul }))
    };
  }
  function enemyStats(floor, type) {
    const f = Math.max(1, floor);
    const hp = Math.round(C.enemyHpBase * Math.pow(f, C.enemyHpExp));
    const atk = Math.round(C.enemyAtkBase * Math.pow(f, C.enemyAtkExp));
    if (type === 'boss') return { hp: hp * C.bossHpMul, atk: Math.round(atk * C.bossAtkMul) };
    if (type === 'elite') return { hp: hp * C.eliteHpMul, atk: Math.round(atk * C.eliteAtkMul) };
    return { hp, atk };
  }
  function peakAffix(weekKey) {
    if (!weekKey) return null;
    return D.PEAK_AFFIXES[hashStr('peak:' + weekKey) % D.PEAK_AFFIXES.length];
  }

  // ===== 巅峰层（Phase 3）：通关 500 层 + 任一出战队员 5 转 → 开放 501+，层数无限 =====
  function activeOf(state) {
    return ((state && state.members) || []).filter(m => m.active && m.status === 'active');
  }
  function peakUnlocked(state) {
    const t = state && state.trial;
    if (!t || (t.bestFloor || 0) < C.maxFloor) return false;
    return activeOf(state).some(m => ((m.trial && m.trial.jobTier) || 0) >= C.maxTier);
  }
  // 当前可选层上限：未开放巅峰 → 500；已开放 → Infinity
  function floorCap(state) { return peakUnlocked(state) ? Infinity : C.maxFloor; }
  function teamPower(state, bag) {
    const b = bag || (state && state.trial && state.trial.bag) || [];
    return activeOf(state).reduce((s, m) => s + powerOf(m, b), 0);
  }
  function summitDays(state) {
    const t = state && state.trial;
    if (!t || !t.startedAt || !t.summitAt) return 0;
    return Math.max(1, Math.ceil((t.summitAt - t.startedAt) / 86400000));
  }
  // 名人堂「历练榜」数据（纯函数，ui.js 名人堂与分享卡共用）
  function hallRecord(state) {
    const t = (state && state.trial) || emptyState();
    const s = t.stats || {};
    return {
      bestFloor: t.bestFloor || 0,
      teamPower: state ? Math.round(teamPower(state)) : 0,
      maxDps: s.maxDps || 0,
      summitDays: state ? summitDays(state) : 0,
      peakUnlocked: state ? peakUnlocked(state) : false,
      kills: s.kills || 0,
      bossKills: s.bossKills || 0
    };
  }

  // ===== 等级与经验 =====
  function xpNeed(level) {
    return Math.round(C.xpBase * Math.pow(Math.max(1, level), C.xpExp));
  }
  function grantXp(member, amount) {
    member.xp = (member.xp || 0) + Math.max(0, amount);
    let up = 0;
    while (member.level < C.maxLevel && member.xp >= xpNeed(member.level)) {
      member.xp -= xpNeed(member.level);
      member.level++;
      up++;
    }
    if (member.level >= C.maxLevel) member.xp = 0;
    return up;
  }
  function attrPoints(member) {
    return Math.max(0, (member.level || 1) + (member.trial ? member.trial.attrFree || 0 : 0));
  }
  function attrSpent(member) {
    const a = member.trial ? member.trial.attr : null;
    if (!a) return 0;
    return ATTR_IDS.reduce((s, k) => s + (a[k] || 0), 0);
  }
  function attrAvailable(member) {
    return Math.max(0, attrPoints(member) - attrSpent(member));
  }
  function skillTierOf(level) { return 1 + Math.floor((Math.max(1, level) - 1) / 20); }
  function skillScale(level) { return 1 + (skillTierOf(level) - 1) * D.SKILL_SCALE_PER; }

  // ===== 装备物品 =====
  function rarOf(item) { return D.RARITY.find(r => r.rarity === item.rarity) || D.RARITY[0]; }
  function slotDef(slot) { return D.SLOTS.find(s => s.id === slot) || D.SLOTS[0]; }
  function affixVal(a) { return (a && (a.v != null ? a.v : a.value)) || 0; }
  function enhanceMul(item) { return 1 + (item.enh || 0) * 0.04; }
  function itemName(item) { return rarOf(item).name + '·' + slotDef(item.slot).name; }
  function mainStats(item) {
    const def = slotDef(item.slot);
    const e = rarOf(item).e * enhanceMul(item);
    const out = {};
    if (def.multi) {
      out.xpPct = def.mainBase * e; out.goldPct = def.mainBase * e; out.dropPct = def.mainBase * e;
    } else if (def.id === 'weapon') {
      out.atkFlat = def.mainBase * e;
    } else if (def.id === 'armor') {
      out.hpFlat = def.mainBase * e;
    } else {
      out[def.main] = def.mainBase * e;
      if (def.main2) out[def.main2.k] = def.main2.base * e;
    }
    return out;
  }
  function itemPower(item) {
    const m = mainStats(item);
    let p = (m.atkFlat || 0) * 2 + (m.hpFlat || 0) / 6
      + (m.critRate || 0) * 12000 + (m.critDmg || 0) * 4000
      + (m.xpPct || 0) * 600 + (m.goldPct || 0) * 400 + (m.dropPct || 0) * 300;
    for (const a of item.affixes || []) {
      p += { atkPct: 90, hpPct: 25, drPct: 700, critRate: 700, critDmg: 160, skillPct: 90, xpPct: 30, goldPct: 20, dropPct: 15 }[a.k] || 20;
      p += affixVal(a) * 100 * ({ atkPct: 10, hpPct: 3, drPct: 40, critRate: 40, critDmg: 12, skillPct: 10, xpPct: 2, goldPct: 1, dropPct: 1 }[a.k] || 2);
    }
    return Math.round(p);
  }
  function rollAffix(rng, rarity) {
    const def = pick(rng, D.AFFIXES);
    const r = D.RARITY.find(x => x.rarity === rarity) || D.RARITY[0];
    return { k: def.k, v: +(def.base * r.e * (0.8 + rng() * 0.4) / 100).toFixed(4) };
  }
  function makeItem(rng, slot, rarity, trial) {
    const r = D.RARITY.find(x => x.rarity === rarity) || D.RARITY[0];
    const item = { uid: trial.uid++, slot: slot || pick(rng, SLOT_IDS), rarity: r.rarity, enh: 0, affixes: [] };
    for (let i = 0; i < r.affixes; i++) item.affixes.push(rollAffix(rng, r.rarity));
    return item;
  }
  function rollDrop(floor, rng, opts) {
    const o = opts || {};
    if (o.rarity) return clamp(o.rarity, 1, 5);
    const entry = C.dropRates.find(r => floor >= r.lRange[0] && floor <= r.lRange[1]) || C.dropRates[C.dropRates.length - 1];
    const table = entry.rates.slice();
    if (o.minRarity) {
      for (let i = 0; i < o.minRarity - 1; i++) {
        if (table[i] > 0) { table[o.minRarity - 1] += table[i]; table[i] = 0; }
      }
    }
    const total = table.reduce((a, b) => a + b, 0);
    let roll = rng() * total;
    for (let i = 0; i < table.length; i++) {
      if (roll < table[i]) return i + 1;
      roll -= table[i];
    }
    return 1;
  }

  // ===== 共享背包（uid 引用制）=====
  function findItem(trial, uid) { return ((trial && trial.bag) || []).find(i => i.uid === uid) || null; }
  function equippedUidSet(members) {
    const set = new Set();
    for (const m of members || []) {
      const eq = m.trial && m.trial.equip;
      if (eq) for (const s of SLOT_IDS) if (eq[s]) set.add(eq[s]);
    }
    return set;
  }
  function weakestUnequipped(trial, members) {
    const eq = equippedUidSet(members);
    const pool = (trial.bag || []).filter(i => !eq.has(i.uid));
    if (!pool.length) return null;
    return pool.reduce((a, b) => (itemPower(a) <= itemPower(b) ? a : b));
  }
  function addItem(trial, item, members) {
    if (!trial.bag) trial.bag = [];
    trial.bag.push(item);
    let dropped = null;
    let guard = 0;
    while (trial.bag.length > C.maxBag && guard++ < C.maxBag + 5) {
      const w = weakestUnequipped(trial, members);
      if (!w) break;
      const stones = D.DISENCHANT_STONES[w.rarity] || 1;
      trial.bag.splice(trial.bag.indexOf(w), 1);
      trial.stones += stones;
      dropped = { item: w, stones };
    }
    return dropped;
  }
  function equipItem(member, item) {
    const tr = member.trial || (member.trial = emptyMember());
    if (!tr.equip) tr.equip = emptyMember().equip;
    const old = tr.equip[item.slot];
    tr.equip[item.slot] = item.uid;
    return { ok: true, msg: member.name + ' 装备 ' + itemName(item), oldUid: old };
  }
  function unequip(member, slot) {
    const tr = member.trial;
    if (!tr || !tr.equip || !tr.equip[slot]) return { ok: false, msg: '该槽位没有装备。' };
    tr.equip[slot] = null;
    return { ok: true, msg: '已卸下 ' + slotDef(slot).name };
  }
  function isEquippedBy(members, uid) {
    return equippedUidSet(members).has(uid);
  }
  // 自动穿装：给该槽位当前装备最弱的出战队员，且战力严格更高才替换
  function autoEquipDrop(trial, members, item) {
    if (!members || !members.length) return false;
    let target = null, curBest = null;
    for (const m of members) {
      const uid = m.trial && m.trial.equip ? m.trial.equip[item.slot] : null;
      const cur = uid ? findItem(trial, uid) : null;
      const p = cur ? itemPower(cur) : 0;
      if (curBest === null || p < curBest) { curBest = p; target = m; }
    }
    if (target && itemPower(item) > curBest) {
      equipItem(target, item);
      return true;
    }
    return false;
  }

  // ===== 属性与战力 =====
  function equipBonus(m, bag) {
    const items = bag || (m.trial && m.trial.bag) || [];
    const out = { atkPct: 0, hpPct: 0, dr: 0, critRate: 0, critDmg: 0, skillPct: 0, xpPct: 0, goldPct: 0, dropPct: 0, atkFlat: 0, hpFlat: 0 };
    const tr = m.trial;
    if (!tr || !tr.equip) return out;
    for (const s of SLOT_IDS) {
      const uid = tr.equip[s];
      if (!uid) continue;
      const item = items.find(i => i.uid === uid);
      if (!item) continue;
      const ms = mainStats(item);
      for (const k of Object.keys(ms)) out[k] = (out[k] || 0) + ms[k];
      for (const a of item.affixes || []) {
        const v = affixVal(a);
        if (a.k === 'drPct') out.dr += v;
        else out[a.k] = (out[a.k] || 0) + v;
      }
    }
    return out;
  }
  function passiveOf(m) { return D.SKILLS.find(s => s.classId === (m && m.classId)) || null; }
  function statsOf(member, bag) {
    const m = member || {};
    const lv = Math.max(1, m.level || 1);
    const tr = m.trial || {};
    const attr = tr.attr || {};
    const tierMul = Math.pow(1.30, tr.jobTier || 0);
    const eb = equipBonus(m, bag);
    const pal = passiveOf(m);
    const pAtk = pal && pal.passive && pal.passive.atkBonus ? pal.passive.atkBonus : 0;
    const pCrit = pal && pal.passive && pal.passive.critRateBonus ? pal.passive.critRateBonus : 0;
    const atk = (100 + 26 * (lv - 1)) * tierMul * (1 + (attr.atk || 0) * 0.02) * (1 + eb.atkPct + pAtk) + eb.atkFlat;
    const hp = (1200 + 230 * (lv - 1)) * tierMul * (1 + (attr.hp || 0) * 0.03) * (1 + eb.hpPct) + eb.hpFlat;
    const dr = clamp((attr.def || 0) * 0.004 + eb.dr, 0, 0.75);
    const critRate = clamp(0.05 + (attr.crit || 0) * 0.002 + eb.critRate + pCrit, 0, 0.75);
    const critDmg = 0.5 + (attr.crit || 0) * 0.006 + eb.critDmg;
    const skillPct = eb.skillPct;
    const xpPct = (attr.luck || 0) * 0.015 + eb.xpPct;
    const goldPct = xpPct;
    const dropPct = Math.min(C.dropCap, (attr.luck || 0) * 0.005 + eb.dropPct);
    return { atk, hp, dr, critRate, critDmg, skillPct, xpPct, goldPct, dropPct };
  }
  function powerOf(member, bag) {
    const s = statsOf(member, bag);
    return Math.round((2 * s.atk + s.hp / 6) * (1 + s.critRate * s.critDmg) * (1 + s.dr) * (1 + s.skillPct));
  }
  function recPower(floor) {
    const pts = D.REC_POWER;
    const f = clamp(floor, pts[0].l, pts[pts.length - 1].l);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      if (f >= a.l && f <= b.l) {
        const t = (f - a.l) / (b.l - a.l);
        return Math.round(a.power * Math.pow(b.power / a.power, t));
      }
    }
    return pts[pts.length - 1].power;
  }

  // ===== 战斗：可逐回合推进（UI 实时播放）也可一次性跑完（fightOne）=====
  function makeUnit(ref, side, idx, stats, extra) {
    const u = {
      side, idx,
      ref: side === 'ally' ? ref : null,
      name: (extra && extra.name) || ref.name || '',
      emoji: (extra && extra.emoji) || '',
      img: (extra && extra.img) || '',
      classId: ref.classId || null,
      monsterId: (extra && extra.monsterId) || null,
      atk: stats.atk, maxHp: stats.hp, hp: stats.hp,
      dr: stats.dr, critRate: stats.critRate, critDmg: stats.critDmg,
      skillPct: stats.skillPct, scale: stats.scale || 1,
      shield: 0, shieldUntil: 0, teamDrBonus: 0, teamDrUntil: 0,
      markedUntil: 0, markValue: 0,
      lastUltAt: -999, passiveUsed: false, alive: true
    };
    return u;
  }
  function cdLeft(unit, round) {
    const sk = unit.classId ? D.SKILLS.find(s => s.classId === unit.classId) : null;
    if (!sk) return 0;
    return Math.max(0, sk.ult.cd - (round - unit.lastUltAt));
  }
  function effDr(u, round) {
    const bonus = u.teamDrUntil >= round ? u.teamDrBonus : 0;
    return clamp(u.dr + bonus, 0, 0.75);
  }
  function createBattle(members, floor, opts) {
    const o = opts || {};
    const bag = o.bag || null;
    const seed = o.seed != null ? o.seed : hashStr('battle:' + floor + ':' + Date.now());
    const def = floorDef(floor);
    const base = enemyStats(floor, def.type);
    const affix = o.peakAffix || (floor > 500 ? peakAffix(o.weekKey || isoWeekKey()) : null);
    const peakBoss = def.isPeak && def.type === 'boss'; // 巅峰层每 50 层的强化首领
    const allies = members.slice(0, 4).map((m, i) => makeUnit(m, 'ally', i, Object.assign(statsOf(m, bag), { scale: skillScale(m.level) })));
    const enemies = def.enemies.map((e, i) => {
      const st = {
        atk: Math.round(base.atk * e.atkMul * (affix && affix.enemyAtkMul ? affix.enemyAtkMul : 1) * (peakBoss ? C.peakBossAtkMul : 1)),
        hp: Math.round(base.hp * e.hpMul * (affix && affix.enemyHpMul ? affix.enemyHpMul : 1) * (peakBoss ? C.peakBossHpMul : 1)),
        dr: 0, critRate: 0.05, critDmg: 0.5, skillPct: 0, scale: 1
      };
      return makeUnit({ name: e.name }, 'enemy', i, st, { name: e.name, emoji: e.emoji, monsterId: e.id });
    });
    return {
      floor, type: def.type, def, bag, peakAffix: affix,
      ourDmgMul: affix && affix.ourDmgMul ? affix.ourDmgMul : 1,
      dropMul: affix && affix.dropMul ? affix.dropMul : 1,
      round: 0, done: false, win: false,
      allies, enemies, log: [],
      totalDmg: 0, manualQueue: {},
      _rng: mulberry32(seed >>> 0)
    };
  }
  function pushHit(b, rng, src, dst, value, events, opts) {
    const o = opts || {};
    let dmg = src.atk * value * (1 + (src.skillPct || 0));
    if (src.side === 'ally') dmg *= b.ourDmgMul;
    const pal = src.classId ? passiveOf({ classId: src.classId }) : null;
    if (pal && src.side === 'ally') {
      const hpFrac = dst.hp / dst.maxHp;
      if (pal.classId === 'mage' && hpFrac > 0.5) dmg *= 1.2;
      if (pal.classId === 'rogue' && hpFrac < 0.3) dmg *= 1.4;
    }
    if (dst.markedUntil >= b.round && src.side !== dst.side) dmg *= (1 + dst.markValue);
    dmg *= (1 - effDr(dst, b.round));
    const isCrit = rng() < src.critRate;
    if (isCrit) dmg *= (1 + src.critDmg);
    dmg *= (1 - C.dmgFloat + rng() * C.dmgFloat * 2);
    const finalDmg = Math.max(1, Math.round(dmg));
    applyDamage(dst, finalDmg, b.round);
    if (src.side === 'ally') b.totalDmg += finalDmg;
    const ev = { t: isCrit ? 'crit' : 'hit', from: src.name, who: dst.name, dmg: finalDmg, tSide: dst.side, tIdx: dst.idx, sIdx: src.idx };
    events.push(ev); b.log.push(ev);
    if (!dst.alive) {
      const killEv = { t: 'kill', who: dst.name, tSide: dst.side, tIdx: dst.idx };
      events.push(killEv); b.log.push(killEv);
    }
  }
  function applyDamage(dst, dmg, round) {
    if (dst.shield > 0 && dst.shieldUntil >= round) {
      const absorbed = Math.min(dst.shield, dmg);
      dst.shield -= absorbed;
      dmg -= absorbed;
      if (dst.shield <= 0) { dst.shield = 0; dst.shieldUntil = 0; }
    }
    dst.hp = Math.max(0, dst.hp - dmg);
    if (dst.hp <= 0) { dst.hp = 0; dst.alive = false; }
  }
  function healUnit(src, dst, value, round, events) {
    const pal = src.classId ? passiveOf({ classId: src.classId }) : null;
    let heal = src.atk * value * src.scale;
    // 牧师被动「祝福」：全队受到的治疗 +20%（按施法者是否为牧师近似由队伍决定，此处按 src 判断保持纯函数）
    if (pal && pal.classId === 'priest') heal *= 1.2;
    heal = Math.max(0, Math.min(heal, dst.maxHp - dst.hp));
    dst.hp = Math.min(dst.maxHp, dst.hp + heal);
    const ev = { t: 'heal', from: src.name, who: dst.name, heal: Math.round(heal), tSide: dst.side, tIdx: dst.idx };
    events.push(ev);
    return ev;
  }
  function pickEnemy(rng, enemies) {
    const alive = enemies.filter(u => u.alive);
    return alive.length ? alive[Math.floor(rng() * alive.length)] : null;
  }
  function doUlt(b, unit, allies, enemies, events, forcedTarget) {
    const rng = b._rng;
    const sk = D.SKILLS.find(s => s.classId === unit.classId);
    if (!sk) return false;
    const u = sk.ult;
    unit.lastUltAt = b.round;
    const val = u.value * unit.scale;
    switch (u.type) {
      case 'shieldTeam':
        for (const x of allies) if (x.alive) { x.teamDrBonus = val; x.teamDrUntil = b.round + u.dur; }
        events.push({ t: 'buff', who: unit.name, text: u.name, tSide: unit.side, tIdx: unit.idx });
        b.log.push({ t: 'buff', who: unit.name, text: u.name });
        if (u.selfHeal) { healUnit(unit, unit, u.selfHeal, b.round, events); }
        break;
      case 'aoe':
        for (const e of enemies) if (e.alive) pushHit(b, rng, unit, e, u.value, events);
        events.push({ t: 'buff', who: unit.name, text: u.name, tSide: unit.side, tIdx: unit.idx });
        b.log.push({ t: 'buff', who: unit.name, text: u.name });
        break;
      case 'heal': {
        const targets = allies.filter(x => x.alive).sort((a, c) => a.hp / a.maxHp - c.hp / c.maxHp).slice(0, u.target || 2);
        for (const x of targets) healUnit(unit, x, u.value, b.round, events);
        break;
      }
      case 'multi': {
        const tgt = forcedTarget || pickEnemy(rng, enemies);
        if (tgt) for (let i = 0; i < (u.hits || 1) && tgt.alive; i++) pushHit(b, rng, unit, tgt, u.value, events);
        break;
      }
      case 'mark': {
        const tgt = forcedTarget || pickEnemy(rng, enemies);
        if (tgt) {
          tgt.markedUntil = b.round + u.dur; tgt.markValue = val;
          const ev = { t: 'mark', who: tgt.name, text: u.name, tSide: tgt.side, tIdx: tgt.idx };
          events.push(ev); b.log.push(ev);
        }
        break;
      }
      case 'shieldTeamHp':
        for (const x of allies) if (x.alive) {
          x.shield = Math.max(x.shield, Math.round(x.maxHp * val));
          x.shieldUntil = b.round + u.dur;
        }
        events.push({ t: 'shield', who: unit.name, text: u.name, tSide: unit.side, tIdx: unit.idx });
        b.log.push({ t: 'shield', who: unit.name, text: u.name });
        break;
    }
    return true;
  }
  function aiStep(b, unit, allies, enemies, events) {
    const rng = b._rng;
    if (unit.side === 'ally' && b.manualQueue[unit.idx]) {
      b.manualQueue[unit.idx] = false;
      if (cdLeft(unit, b.round) <= 0 && doUlt(b, unit, allies, enemies, events)) return;
    }
    const sk = unit.classId ? D.SKILLS.find(s => s.classId === unit.classId) : null;
    const ultReady = sk && cdLeft(unit, b.round) <= 0;
    const enemyCount = enemies.filter(e => e.alive).length;
    if (ultReady) {
      switch (sk.auto) {
        case 'first': doUlt(b, unit, allies, enemies, events); return;
        case 'enemyCount': if (enemyCount >= 2) { doUlt(b, unit, allies, enemies, events); return; } break;
        case 'lowestAlly': if (allies.some(x => x.alive && x.hp / x.maxHp < 0.65)) { doUlt(b, unit, allies, enemies, events); return; } break;
        case 'lowEnemyHp': if (enemies.some(x => x.alive && x.hp / x.maxHp < 0.3)) { doUlt(b, unit, allies, enemies, events); return; } break;
        case 'mark': {
          const tgt = enemies.find(x => x.alive && x.markedUntil < b.round);
          if (tgt) { doUlt(b, unit, allies, enemies, events, tgt); return; }
          break;
        }
        case 'allyShield': if (allies.some(x => x.alive && (x.shield <= 0 || x.shieldUntil < b.round))) { doUlt(b, unit, allies, enemies, events); return; } break;
      }
    }
    const na = unit.classId ? (D.NORMAL_ATK[unit.classId] || { value: 1.5 }) : { value: 1.0 };
    const tgt = pickEnemy(rng, enemies);
    if (tgt) pushHit(b, rng, unit, tgt, na.value, events);
  }
  function checkPassives(b, events) {
    for (const u of b.allies) {
      if (!u.alive || u.passiveUsed || u.classId !== 'bull') continue;
      if (u.hp / u.maxHp < 0.3 && u.hp > 0) {
        u.passiveUsed = true;
        healUnit(u, u, 0.20, b.round, events);
      }
    }
  }
  function stepBattle(b) {
    if (b.done) return [];
    b.round++;
    const events = [];
    const allies = b.allies, enemies = b.enemies;
    // 清理过期增益/标记
    for (const u of allies.concat(enemies)) {
      if (u.shieldUntil && u.shieldUntil < b.round) { u.shield = 0; u.shieldUntil = 0; }
      if (u.teamDrUntil && u.teamDrUntil < b.round) u.teamDrBonus = 0;
      if (u.markedUntil && u.markedUntil < b.round) u.markValue = 0;
    }
    checkPassives(b, events);
    // 我方按站位顺序 1→4（玩家手点大招优先插入该队员行动）
    for (const u of allies) {
      if (!u.alive) continue;
      aiStep(b, u, allies, enemies, events);
      if (!enemies.some(e => e.alive)) break;
    }
    // 敌方行动（首领每 8 回合群体大招）
    if (enemies.some(e => e.alive)) {
      for (const u of enemies) {
        if (!u.alive) continue;
        if (b.type === 'boss' && b.round % C.bossUltEvery === 0) {
          for (const a of allies) if (a.alive) {
            pushHit(b, b._rng, u, a, C.bossUltMul, events);
            events[events.length - 1].t = 'bossUlt';
          }
        } else {
          const tgt = pickEnemy(b._rng, allies);
          if (tgt) pushHit(b, b._rng, u, tgt, 1.0, events);
        }
      }
    }
    checkPassives(b, events);
    const alliesAlive = allies.some(u => u.alive);
    const enemiesAlive = enemies.some(u => u.alive);
    if (!enemiesAlive || !alliesAlive || b.round >= C.battleTimeoutRounds) {
      b.done = true;
      b.win = !enemiesAlive && alliesAlive;
      const endEv = { t: 'end', win: b.win, rounds: b.round };
      events.push(endEv);
    }
    return events;
  }
  function castUlt(b, allyIdx) {
    if (!b || b.done) return { ok: false, msg: '战斗已结束。' };
    const u = b.allies[allyIdx];
    if (!u || !u.alive) return { ok: false, msg: '该队员无法行动。' };
    if (cdLeft(u, b.round) > 0) return { ok: false, msg: '大招冷却中（还需 ' + cdLeft(u, b.round) + ' 秒）。' };
    const events = [];
    doUlt(b, u, b.allies, b.enemies, events);
    if (!b.enemies.some(e => e.alive)) { b.done = true; b.win = true; }
    return { ok: true, events };
  }
  function fightOne(members, floor, seedOrOpts, maybeOpts) {
    const opts = (seedOrOpts && typeof seedOrOpts === 'object') ? seedOrOpts : Object.assign({}, maybeOpts, { seed: seedOrOpts });
    const b = createBattle(members, floor, opts);
    while (!b.done) stepBattle(b);
    const dps = b.round > 0 ? Math.round(b.totalDmg / b.round) : 0;
    return { win: b.win, rounds: b.round, timeSec: b.round, log: b.log, totalDmg: b.totalDmg, dps, floor, type: b.type, floorDef: b.def };
  }

  // ===== 成就检查（历练触发）=====
  function unlockIds(state, ids) {
    if (!state) return [];
    if (!Array.isArray(state.runAchievements)) state.runAchievements = [];
    const fresh = [];
    for (const id of ids) {
      if (!state.runAchievements.includes(id)) {
        state.runAchievements.push(id);
        fresh.push(id);
      }
    }
    return fresh;
  }
  function checkAchievements(state) {
    if (!state || !state.trial) return [];
    const t = state.trial;
    const ids = [];
    if ((t.bestFloor || 0) >= 1) ids.push('trial_first');
    if ((t.streakRun || 0) >= 10) ids.push('trial_streak10');
    if ((t.bestFloor || 0) >= 500) ids.push('trial_floor500');
    let purple = false, gold = false;
    for (const m of state.members || []) {
      const lv = m.level || 1;
      if (lv >= 5) ids.push('veteran');
      if (lv >= 100) ids.push('level_100');
      if (lv >= 300) ids.push('level_300');
      if (lv >= C.maxLevel) ids.push('level_max');
      const a = m.trial && m.trial.attr;
      if (a && Object.values(a).some(v => v >= D.ATTR_CAP)) ids.push('talent_master');
      const eq = m.trial && m.trial.equip;
      if (eq) for (const s of SLOT_IDS) {
        const it = eq[s] && findItem(t, eq[s]);
        if (it && it.rarity >= 4) purple = true;
        if (it && it.rarity >= 5) gold = true;
      }
    }
    for (const it of t.bag || []) {
      if (it.rarity >= 4) purple = true;
      if (it.rarity >= 5) gold = true;
    }
    if (purple) ids.push('trial_purple');
    if (gold) ids.push('trial_gold');
    return unlockIds(state, ids);
  }

  // ===== 战斗结束结算（掉落/经验/首通/图鉴/EMA）=====
  function settleBattle(state, floor, result, opts) {
    const o = opts || {};
    const trial = state.trial;
    const members = o.members || state.members.filter(m => m.active && m.status === 'active');
    const seed = o.seed != null ? o.seed : hashStr('settle:' + floor + ':' + trial.uid + ':' + (trial.stats.battles || 0));
    const rng = mulberry32(seed >>> 0);
    trial.stats.battles = (trial.stats.battles || 0) + 1;
    const nowMs = o.now != null ? o.now : Date.now();
    if (!trial.startedAt) trial.startedAt = nowMs; // 名人堂「登顶用时」起点：首场战斗结算
    // 图鉴点亮
    for (const e of floorDef(floor).enemies) {
      if (!trial.codex.includes(e.id)) trial.codex.push(e.id);
    }
    const out = { win: false, firstClear: false, xp: 0, coins: 0, drops: [], trialCoin: 0, blueprints: 0, stones: 0, levelUps: [], achievements: [] };
    if (!result.win) {
      trial.streakRun = 0;
      trial.autoBreak = false; // §5.2 败：若处于自动连破 → 关闭连破，UI 退回 farmFloor 挂机并弹卡关提示
      return out;
    }
    trial.stats.wins = (trial.stats.wins || 0) + 1;
    out.win = true;
    const firstClear = floor > (trial.bestFloor || 0) && floor <= (trial.bestFloor || 0) + 1;
    out.firstClear = firstClear;
    const type = floorType(floor);
    // 清层用时 EMA（反推离线/副本速率）
    const clearSec = clamp(result.timeSec || result.rounds || 10, 1, C.battleTimeoutRounds);
    trial.avgClearSec = trial.avgClearSec > 0 ? +(trial.avgClearSec * 0.8 + clearSec * 0.2).toFixed(2) : clearSec;

    let xpMul = 1, coinMul = 1;
    if (type === 'elite') { xpMul *= C.xpEliteMul; coinMul *= 3; }
    if (type === 'boss') { xpMul *= C.xpBossMul; coinMul *= 10; }
    if (firstClear) { xpMul *= C.firstClearMul; coinMul *= C.firstClearMul; }

    const perXp = Math.round(C.xpKill * Math.max(1, floor) * xpMul);
    const perCoins = Math.round(C.coinBase * Math.pow(Math.max(1, floor), C.coinExp) * coinMul);
    const maxDps = result.dps || 0;
    if (maxDps > (trial.stats.maxDps || 0)) trial.stats.maxDps = maxDps;
    for (const m of members) {
      const s = statsOf(m, trial.bag);
      const xp = Math.round(perXp * (1 + s.xpPct));
      const coins = Math.round(perCoins * (1 + s.goldPct));
      const ups = grantXp(m, xp);
      if (m.trial) m.trial.bestDps = Math.max(m.trial.bestDps || 0, Math.round(maxDps / Math.max(1, members.length)));
      if (!trial.summitAt && (m.level || 1) >= C.maxLevel) trial.summitAt = nowMs; // 首次有队员登顶 Lv500
      out.xp += xp; out.coins += coins;
      if (ups > 0) out.levelUps.push({ id: m.id, name: m.name, level: m.level, ups });
    }
    trial.coins += out.coins;
    trial.stats.totalXp += out.xp;
    trial.stats.totalCoins += out.coins;
    trial.stats.kills += floorType(floor) === 'normal' ? 3 : 1;
    if (type === 'boss') trial.stats.bossKills++;

    // 掉落
    const maxTier = Math.max(0, ...members.map(m => (m.trial && m.trial.jobTier) || 0));
    const jobMaxRarity = maxTier > 0 ? (D.JOB_TIERS.find(j => j.tier === maxTier) || {}).unlockRarity || 5 : 5;
    let dropCount = 0;
    if (type === 'elite') dropCount = 1;
    else if (type === 'boss') dropCount = 2;
    else {
      const dropRate = Math.min(1, C.dropNormalRate * (1 + Math.max(0, ...members.map(m => statsOf(m, trial.bag).dropPct))) * (o.dropMul || 1));
      if (rng() < dropRate) dropCount = 1;
    }
    for (let i = 0; i < dropCount; i++) {
      const rarity = Math.min(jobMaxRarity || 5, rollDrop(floor, rng));
      const item = makeItem(rng, pick(rng, SLOT_IDS), Math.max(1, rarity), trial);
      addItem(trial, item, members);
      if (o.autoEquip !== false) autoEquipDrop(trial, members, item);
      out.drops.push(item);
    }
    // 首通奖励
    if (firstClear) {
      trial.bestFloor = floor;
      trial.streakRun = (trial.streakRun || 0) + 1;
      trial.farmFloor = farmFloorOf(trial.bestFloor);
      if (type === 'elite') {
        out.trialCoin += C.eliteFirstClear.trialCoin;
        out.blueprints += C.eliteFirstClear.blueprints;
        const boxR = Math.min(3, jobMaxRarity || 3);
        const box = makeItem(rng, pick(rng, SLOT_IDS), boxR, trial);
        addItem(trial, box, members);
        autoEquipDrop(trial, members, box);
        out.drops.push(box);
      }
      if (type === 'boss') {
        out.trialCoin += C.bossFirstClear.trialCoin;
        out.blueprints += C.bossFirstClear.blueprints;
        const boxR = Math.min(Math.max(4, jobMaxRarity || 4), 5);
        const box = makeItem(rng, pick(rng, SLOT_IDS), boxR, trial);
        addItem(trial, box, members);
        autoEquipDrop(trial, members, box);
        out.drops.push(box);
      }
      trial.trialCoin += out.trialCoin;
      trial.blueprints += out.blueprints;
      trial.stats.floorsCleared++;
    }
    out.achievements = checkAchievements(state);
    return out;
  }
  function settleKill(members, floor, trial, result) {
    // 兼容直接调用：包装成 state 执行结算
    const fake = { trial, members, runAchievements: [] };
    return settleBattle(fake, floor, result || { win: true, timeSec: 10 }, { members });
  }

  // ===== 转职 =====
  function breakthrough(member, trial) {
    const tr = member.trial || (member.trial = emptyMember());
    const next = (tr.jobTier || 0) + 1;
    if (next > C.maxTier) return { ok: false, msg: '已是最高转职（5 转）。' };
    const need = D.JOB_TIERS.find(t => t.tier === next);
    if (!need) return { ok: false, msg: '未知转职阶。' };
    if ((member.level || 1) < need.unlockLv) return { ok: false, msg: '等级不足：需 Lv.' + need.unlockLv + '（当前 Lv.' + (member.level || 1) + '）。' };
    if ((trial.bestFloor || 0) < need.unlockFloor) return { ok: false, msg: '层数不足：需通关第 ' + need.unlockFloor + ' 层（当前 ' + (trial.bestFloor || 0) + '）。' };
    tr.jobTier = next;
    return { ok: true, msg: '🎉 ' + member.name + ' 觉醒「' + need.name + '」！全属性 ×1.30', tier: next };
  }

  // ===== 属性点 =====
  function allocAttr(member, key, delta) {
    const tr = member.trial || (member.trial = emptyMember());
    if (!tr.attr) tr.attr = emptyMember().attr;
    const def = D.ATTRS.find(a => a.id === key);
    if (!def) return { ok: false, msg: '未知属性。' };
    const cur = tr.attr[key] || 0;
    const step = delta == null ? 1 : delta;
    if (step > 0) {
      const n = Math.min(step, attrAvailable(member), D.ATTR_CAP - cur);
      if (n <= 0) return { ok: false, msg: cur >= D.ATTR_CAP ? def.name + ' 已满 ' + D.ATTR_CAP + ' 点。' : '没有可用属性点。' };
      tr.attr[key] = cur + n;
      return { ok: true, msg: def.name + ' +' + n + '（' + tr.attr[key] + '/' + D.ATTR_CAP + '）' };
    }
    const n = Math.min(-step, cur);
    if (n <= 0) return { ok: false, msg: def.name + ' 已是 0。' };
    tr.attr[key] = cur - n;
    return { ok: true, msg: def.name + ' -' + n };
  }
  function respec(member, trial) {
    const tr = member.trial || (member.trial = emptyMember());
    const spent = attrSpent(member);
    if (spent <= 0) return { ok: false, msg: '尚未分配属性点。' };
    if ((tr.respec || 0) > 0) {
      tr.respec--;
    } else {
      if ((trial.coins || 0) < D.RESPEC_BASE) return { ok: false, msg: '洗点需要 ' + D.RESPEC_BASE + ' 金币。' };
      trial.coins -= D.RESPEC_BASE;
    }
    tr.attr = emptyMember().attr;
    return { ok: true, msg: '属性点已重置，返还 ' + spent + ' 点。' };
  }

  // ===== 强化 / 升阶 / 分解 =====
  function enhanceCost(item) {
    const e = item.enh || 0;
    const coins = Math.round(D.ENHANCE_CFG.baseCost * Math.pow(e + 1, D.ENHANCE_CFG.costExp) * rarOf(item).e);
    const stones = e + 1 >= D.ENHANCE_CFG.stoneStartLevel ? D.ENHANCE_CFG.stoneCost : 0;
    return { coins, stones };
  }
  function upgradeEquip(item, trial) {
    if (!item) return { ok: false, msg: '装备不存在。' };
    if ((item.enh || 0) >= D.ENHANCE_CFG.maxLevel) return { ok: false, msg: '已强化满级 +15。' };
    const cost = enhanceCost(item);
    if ((trial.coins || 0) < cost.coins) return { ok: false, msg: '金币不足：需 ' + cost.coins + '。' };
    if ((trial.stones || 0) < cost.stones) return { ok: false, msg: '强化石不足：需 ' + cost.stones + '。' };
    trial.coins -= cost.coins; trial.stones -= cost.stones;
    item.enh = (item.enh || 0) + 1;
    return { ok: true, msg: itemName(item) + ' 强化至 +' + item.enh, item };
  }
  function upgradeAll(trial, members) {
    const uids = [];
    const seen = new Set();
    for (const m of members || []) {
      const eq = m.trial && m.trial.equip;
      if (!eq) continue;
      for (const s of SLOT_IDS) if (eq[s] && !seen.has(eq[s])) { seen.add(eq[s]); uids.push(eq[s]); }
    }
    const items = uids.map(u => findItem(trial, u)).filter(Boolean).sort((a, b) => (a.enh || 0) - (b.enh || 0));
    let ups = 0, spentCoins = 0, spentStones = 0;
    let changed = true, guard = 0;
    while (changed && guard++ < 200) {
      changed = false;
      for (const it of items) {
        if ((it.enh || 0) >= D.ENHANCE_CFG.maxLevel) continue;
        const cost = enhanceCost(it);
        if (trial.coins >= cost.coins && trial.stones >= cost.stones) {
          trial.coins -= cost.coins; trial.stones -= cost.stones;
          it.enh++; ups++; spentCoins += cost.coins; spentStones += cost.stones;
          changed = true;
        }
      }
    }
    return { ok: ups > 0, msg: ups > 0 ? ('一键强化 +' + ups + ' 级（金币 ' + spentCoins + ' / 强化石 ' + spentStones + '）') : '没有可强化的装备或材料不足。', ups };
  }
  function ascendCost(item) {
    const next = (item.rarity || 1) + 1;
    if (next > 5) return null;
    const nextR = D.RARITY.find(r => r.rarity === next);
    return { blueprints: D.ASCEND_CFG.blueprintCost[item.rarity] || 0, coins: Math.round(D.ASCEND_CFG.coinCostBase * nextR.e) };
  }
  function ascendEquip(item, trial, seed) {
    if (!item) return { ok: false, msg: '装备不存在。' };
    const next = (item.rarity || 1) + 1;
    if (next > 5) return { ok: false, msg: '已是最高品阶（金）。' };
    const cost = ascendCost(item);
    if ((trial.blueprints || 0) < cost.blueprints) return { ok: false, msg: '图纸不足：需 ' + cost.blueprints + '。' };
    if ((trial.coins || 0) < cost.coins) return { ok: false, msg: '金币不足：需 ' + cost.coins + '。' };
    trial.blueprints -= cost.blueprints; trial.coins -= cost.coins;
    item.rarity = next;
    const r = rarOf(item);
    const rng = mulberry32(seed != null ? seed : hashStr('ascend:' + item.uid + ':' + next));
    while (item.affixes.length < r.affixes) item.affixes.push(rollAffix(rng, next));
    return { ok: true, msg: itemName(item) + ' 升阶至 ' + r.name + '（强化 +' + (item.enh || 0) + ' 保留）', item };
  }
  function disenchant(item, trial, members) {
    if (!item) return { ok: false, msg: '装备不存在。' };
    if (isEquippedBy(members, item.uid)) return { ok: false, msg: '该装备正被队员穿戴，请先卸下或换装。' };
    const idx = trial.bag.indexOf(item);
    if (idx === -1) return { ok: false, msg: '装备不在背包中。' };
    trial.bag.splice(idx, 1);
    const stones = D.DISENCHANT_STONES[item.rarity] || 1;
    trial.stones += stones;
    return { ok: true, msg: '分解 ' + itemName(item) + ' → 强化石 ×' + stones, stones };
  }
  function disenchantLow(trial, members) {
    // 分解所有未穿戴的白/绿装
    const eq = equippedUidSet(members);
    let n = 0, stones = 0;
    for (let i = trial.bag.length - 1; i >= 0; i--) {
      const it = trial.bag[i];
      if (it.rarity <= 2 && !eq.has(it.uid)) {
        stones += D.DISENCHANT_STONES[it.rarity] || 1;
        trial.bag.splice(i, 1);
        n++;
      }
    }
    trial.stones += stones;
    return { ok: n > 0, msg: n > 0 ? ('分解 ' + n + ' 件白/绿装 → 强化石 ×' + stones) : '没有可分解的未穿戴白/绿装。', count: n, stones };
  }

  // ===== 每秒期望速率 / 每日副本 / 极速挂机 / 离线 =====
  function farmRate(trial) {
    const floor = Math.max(1, trial.farmFloor || trial.bestFloor || 1);
    const sec = trial.avgClearSec > 0 ? trial.avgClearSec : 15;
    const eff = C.farmEfficiency != null ? C.farmEfficiency : 1;
    return { xpPerSec: (C.xpKill * floor) / sec * eff, coinsPerSec: (C.coinBase * Math.pow(floor, C.coinExp)) / sec * eff, sec, floor };
  }
  function grantHoursXp(state, hours) {
    const members = (state.members || []).filter(m => m.status !== 'liquidated');
    const targets = members.length ? members : [];
    const rate = farmRate(state.trial);
    const xpBase = rate.xpPerSec * hours * 3600;
    for (const m of targets) grantXp(m, Math.round(xpBase * (1 + statsOf(m, state.trial.bag).xpPct)));
    return Math.round(xpBase * Math.max(1, targets.length));
  }
  function maxJobTierOf(state) {
    return Math.max(0, ...(state.members || []).map(m => (m.trial && m.trial.jobTier) || 0));
  }
  function runDungeon(state, id, seed) {
    const trial = state.trial;
    const key = id === 'exp' ? 'exp' : id === 'gold' ? 'gold' : id === 'gear' ? 'gear' : null;
    if (!key) return { ok: false, msg: '未知副本。' };
    if ((trial.daily[key] || 0) <= 0) {
      const d = D.DUNGEONS.find(x => x.id === id);
      return { ok: false, msg: '今日「' + (d ? d.name : id) + '」次数已用完。' };
    }
    trial.daily[key]--;
    const rate = farmRate(trial);
    const rng = mulberry32(seed != null ? seed : hashStr('dg:' + id + ':' + trial.day + ':' + trial.daily[key]));
    const out = { ok: true, id, xp: 0, coins: 0, stones: 0, blueprints: 0, item: null };
    if (id === 'exp') {
      out.xp = grantHoursXp(state, 2);
      return out;
    }
    if (id === 'gold') {
      out.coins = Math.round(rate.coinsPerSec * 7200);
      out.stones = 6;
    } else {
      const minR = maxJobTierOf(state) >= 2 ? 4 : 3;
      const rarity = rollDrop(Math.max(1, trial.bestFloor || 1), rng, { minRarity: minR });
      out.item = makeItem(rng, pick(rng, SLOT_IDS), rarity, trial);
      addItem(trial, out.item, state.members);
      out.stones = 5;
      out.blueprints = 1;
    }
    trial.coins += out.coins; trial.stones += out.stones; trial.blueprints += out.blueprints;
    trial.stats.totalCoins += out.coins;
    checkAchievements(state);
    return out;
  }
  function runSpeedup(state, seed) {
    const trial = state.trial;
    if ((trial.bestFloor || 0) < D.SPEEDUP_CFG.minFloor) {
      return { ok: false, msg: '需通关第 ' + D.SPEEDUP_CFG.minFloor + ' 层才能极速挂机。' };
    }
    if ((trial.daily.speedup || 0) <= 0) return { ok: false, msg: '今日极速挂机次数已用完。' };
    trial.daily.speedup--;
    const rate = farmRate(trial);
    const xp = grantHoursXp(state, D.SPEEDUP_CFG.hours);
    const coins = Math.round(rate.coinsPerSec * D.SPEEDUP_CFG.hours * 3600);
    trial.coins += coins;
    trial.stats.totalCoins += coins;
    trial.stats.totalXp += xp;
    const rng = mulberry32(seed != null ? seed : hashStr('su:' + trial.day + ':' + trial.daily.speedup));
    const item = makeItem(rng, pick(rng, SLOT_IDS), rollDrop(trial.bestFloor || 1, rng), trial);
    addItem(trial, item, state.members);
    autoEquipDrop(trial, (state.members || []).filter(m => m.active && m.status === 'active'), item);
    checkAchievements(state);
    return { ok: true, xp, coins, item };
  }
  function farmRateXpTotalPerSec(state) {
    const rate = farmRate(state.trial);
    const members = (state.members || []).filter(m => m.status !== 'liquidated');
    if (!members.length) return { xpPerSec: rate.xpPerSec, coinsPerSec: rate.coinsPerSec };
    const avgXpMul = members.reduce((s, m) => s + (1 + statsOf(m, state.trial.bag).xpPct), 0) / members.length;
    const avgGoldMul = members.reduce((s, m) => s + (1 + statsOf(m, state.trial.bag).goldPct), 0) / members.length;
    return { xpPerSec: rate.xpPerSec * avgXpMul, coinsPerSec: rate.coinsPerSec * avgGoldMul };
  }
  function settleOffline(state, now) {
    const trial = state && state.trial;
    if (!trial || !trial.lastTickTs) return null;
    const nowMs = now != null ? now : Date.now();
    let elapsed = (nowMs - trial.lastTickTs) / 1000;
    if (elapsed < 0) { trial.lastTickTs = nowMs; return { silent: true, elapsed: 0, xp: 0, coins: 0, boxes: 0, drops: [] }; }
    elapsed = Math.min(C.offlineMaxSec, elapsed);
    trial.lastTickTs = nowMs;
    if (elapsed <= 0) return { silent: true, elapsed: 0, xp: 0, coins: 0, boxes: 0, drops: [] };
    const rate = farmRateXpTotalPerSec(state);
    const xp = Math.round(rate.xpPerSec * elapsed);
    const coins = Math.round(rate.coinsPerSec * elapsed);
    const boxes = Math.min(12, Math.floor(elapsed / 3600));
    const members = (state.members || []).filter(m => m.status !== 'liquidated');
    if (members.length && xp > 0) {
      const per = Math.round(xp / members.length);
      for (const m of members) grantXp(m, per);
    }
    trial.coins += coins;
    trial.stats.totalXp += xp;
    trial.stats.totalCoins += coins;
    const rng = mulberry32(hashStr('offline:' + trial.day + ':' + Math.round(nowMs / 60000)));
    const drops = [];
    for (let i = 0; i < boxes; i++) {
      const it = makeItem(rng, pick(rng, SLOT_IDS), rollDrop(Math.max(1, trial.bestFloor || 1), rng), trial);
      addItem(trial, it, state.members);
      drops.push(it);
    }
    checkAchievements(state);
    return { silent: elapsed < C.offlinePopupSec, elapsed, xp, coins, boxes, drops };
  }

  // ===== 商店 =====
  function shopRoll(trial, dateKey) {
    const key = dateKey || trial.day || localDateKey();
    const rng = mulberry32(hashStr('shop:' + key));
    const pool = D.SHOP_POOL.slice();
    const shop = [];
    for (let i = 0; i < D.SHOP_SIZE && pool.length; i++) {
      shop.push(Object.assign({ bought: false }, pool.splice(Math.floor(rng() * pool.length), 1)[0]));
    }
    trial.shopDay = key;
    trial.shop = shop;
    return shop;
  }
  function buyShop(trial, idx, members, seed) {
    const item = (trial.shop || [])[idx];
    if (!item) return { ok: false, msg: '商品不存在。' };
    if (item.bought) return { ok: false, msg: '今日该商品已售罄。' };
    if ((trial.trialCoin || 0) < item.cost) return { ok: false, msg: '试炼币不足：需 ' + item.cost + '。' };
    trial.trialCoin -= item.cost;
    item.bought = true;
    switch (item.type) {
      case 'box': {
        const rng = mulberry32(seed != null ? seed : hashStr('box:' + trial.day + ':' + idx));
        const gear = makeItem(rng, pick(rng, SLOT_IDS), item.rarity, trial);
        addItem(trial, gear, members);
        return { ok: true, msg: '获得 ' + itemName(gear), gear };
      }
      case 'stones': trial.stones += item.amount; return { ok: true, msg: '强化石 ×' + item.amount };
      case 'blueprints': trial.blueprints += item.amount; return { ok: true, msg: '图纸 ×' + item.amount };
      case 'speedup': trial.daily.speedup = (trial.daily.speedup || 0) + item.amount; return { ok: true, msg: '极速挂机次数 +1' };
      case 'gold': {
        const rate = farmRate(trial);
        const coins = Math.round(rate.coinsPerSec * item.hours * 3600);
        trial.coins += coins;
        return { ok: true, msg: '金币 +' + coins };
      }
      default: return { ok: false, msg: '未知商品类型。' };
    }
  }

  // ===== 每日重置 / 跨周目 / 迁移 =====
  function dailyReset(state, dateKey) {
    if (!state || !state.trial) return false;
    const trial = state.trial;
    const key = dateKey || localDateKey();
    if (trial.day === key) return false;
    trial.day = key;
    trial.daily = { exp: 2, gold: 2, gear: 2, speedup: 2 };
    shopRoll(trial, key);
    return true;
  }
  function emptyState() {
    const now = Date.now();
    const day = localDateKey();
    const t = {
      v: 2, day, lastTickTs: now,
      bestFloor: 0, farmFloor: 0,
      autoBreak: true, speed: 1, autoDisenchant: true,
      coins: 0, stones: 0, blueprints: 0, trialCoin: 0,
      daily: { exp: 2, gold: 2, gear: 2, speedup: 2 },
      shopDay: '', shop: [],
      codex: [], bag: [], uid: 1001,
      avgClearSec: 0, streakRun: 0,
      selectedFloor: 1,
      startedAt: 0, summitAt: 0,   // 登顶用时 = summitAt − startedAt（首场结算 → 首名队员 Lv500）
      stats: { kills: 0, bossKills: 0, maxDps: 0, totalXp: 0, totalCoins: 0, floorsCleared: 0, battles: 0, wins: 0 }
    };
    shopRoll(t, day);
    return t;
  }
  function emptyMember() {
    return {
      jobTier: 0,
      attr: { atk: 0, hp: 0, def: 0, crit: 0, luck: 0 },
      attrFree: 0,
      equip: { weapon: null, armor: null, trinket: null, relic: null },
      bestDps: 0,
      respec: 1
    };
  }
  function migrate(state) {
    if (!state) return state;
    const isNewTrial = !state.trial || typeof state.trial !== 'object';
    if (isNewTrial) state.trial = emptyState();
    const t = state.trial;
    const dft = emptyState();
    for (const k of Object.keys(dft)) if (t[k] === undefined) t[k] = dft[k];
    for (const k of Object.keys(dft.daily)) if (t.daily[k] === undefined) t.daily[k] = dft.daily[k];
    if (!t.stats) t.stats = dft.stats;
    for (const k of Object.keys(dft.stats)) if (t.stats[k] === undefined) t.stats[k] = dft.stats[k];
    if (!Array.isArray(t.bag)) t.bag = [];
    if (!Array.isArray(t.codex)) t.codex = [];
    if (!Array.isArray(t.shop)) t.shop = [];
    if (typeof t.uid !== 'number' || t.uid < 1001) t.uid = dft.uid;
    if (typeof t.lastTickTs !== 'number' || !t.lastTickTs) t.lastTickTs = Date.now();
    if (!t.shopDay || t.shopDay !== t.day) shopRoll(t, t.day);
    // 确保 bag 内 uid 大于 state.trial.uid 不冲突
    for (const it of t.bag) if (it.uid >= t.uid) t.uid = it.uid + 1;

    for (const m of state.members || []) {
      if (!m.trial || typeof m.trial !== 'object') m.trial = emptyMember();
      const tr = m.trial, dm = emptyMember();
      for (const k of Object.keys(dm)) if (tr[k] === undefined) tr[k] = dm[k];
      for (const k of ATTR_IDS) if (tr.attr[k] === undefined) tr.attr[k] = 0;
      for (const s of SLOT_IDS) if (tr.equip[s] === undefined) tr.equip[s] = null;
      // 旧天赋折算：仅当尚未折算过（标记 migratedFromTalents 或 talents 字段仍存在）时执行一次
      if (m.talents && typeof m.talents === 'object') {
        const spent = (m.talents.dmg || 0) + (m.talents.guard || 0) + (m.talents.fee || 0);
        if (spent > 0 && !tr.talentsConverted) tr.attrFree = (tr.attrFree || 0) + spent;
        delete m.talents;
      }
      if (Array.isArray(m.streakTalents) && m.streakTalents.length) {
        tr.attrFree = (tr.attrFree || 0) + m.streakTalents.length;
      }
      if (m.streakTalents !== undefined || m.talents !== undefined) {
        delete m.streakTalents;
        tr.talentsConverted = true;
      }
    }
    return state;
  }
  // 跨周目：保留队员 id/name/classId/avatarIdx/level/xp/trial，重置账户与军师
  function carryOverRoster(prev, next, helpers) {
    const h = helpers || {};
    if (!prev || !next) return next;
    next.members = [];
    for (const pm of prev.members || []) {
      next.members.push({
        id: pm.id, name: pm.name, classId: pm.classId, avatarIdx: pm.avatarIdx,
        joinedAt: pm.joinedAt, active: true, status: 'active',
        cash: 1000000, lots: [], accountNav: 1, prevAccountNav: 1, powerNav: 1, prevPowerNav: 1,
        warLoss: 0, hp: 10000, critCount: 0, liquidationCount: 0, reviveUsed: false,
        level: pm.level || 1, xp: pm.xp || 0, stance: pm.stance || 'balanced',
        wins: 0, daysFought: 0, streak: 0, bestStreak: 0, bestDayRet: 0,
        totalDmg: 0, totalTaken: 0, fees: 0, peakPower: 1, maxDrawdown: 0, hotHits: 0,
        trial: JSON.parse(JSON.stringify(pm.trial || emptyMember())),
        autoPilot: h.emptyAutoPilot ? h.emptyAutoPilot() : { enabled: false }
      });
    }
    next.captainId = next.members[0] ? next.members[0].id : null;
    next.trial = JSON.parse(JSON.stringify(prev.trial || emptyState()));
    next.trial.lastTickTs = Date.now();
    dailyReset(next, localDateKey());
    migrate(next);
    return next;
  }

  return {
    mulberry32, hashStr, localDateKey, isoWeekKey, clamp, pick,
    zoneOf, floorType, farmFloorOf, floorDef, enemyStats, peakAffix,
    activeOf, peakUnlocked, floorCap, teamPower, summitDays, hallRecord,
    xpNeed, grantXp, attrPoints, attrSpent, attrAvailable, skillTierOf, skillScale,
    rarOf, slotDef, affixVal, enhanceMul, itemName, mainStats, itemPower,
    makeItem, rollDrop, findItem, addItem, equipItem, unequip, autoEquipDrop, isEquippedBy, equippedUidSet,
    statsOf, powerOf, equipBonus, passiveOf, recPower,
    createBattle, stepBattle, castUlt, fightOne, cdLeft,
    settleBattle, settleKill, checkAchievements, unlockIds,
    breakthrough, allocAttr, respec,
    enhanceCost, upgradeEquip, upgradeAll, ascendCost, ascendEquip, disenchant, disenchantLow,
    farmRate, runDungeon, runSpeedup, shopRoll, buyShop, settleOffline,
    dailyReset, carryOverRoster, emptyState, emptyMember, migrate
  };
});
