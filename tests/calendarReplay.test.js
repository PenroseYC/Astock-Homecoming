/* v2.9 功能测试（node tests/calendarReplay.test.js）
 * 覆盖：bossSkillCalendar 阶段日程推演（血量路径/阶段切换/earlyRage 阈值/承伤倍率/
 *       无历史兜底）、结算报告历史完整性（战报回顾数据源）、流水按日筛选的数据基础。 */
'use strict';
const assert = require('assert');
const store = new Map();
global.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k)
};
const E = require('../js/engine.js');
const M = require('../js/market.js');
const D = require('../js/data.js');
const C = D.CONFIG;

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('✓ ' + name); }
  else { fail++; console.log('✗ ' + name + (extra ? ' — ' + extra : '')); }
}

function makeState() {
  const st = E.createGame({ chapter: 1, mode: 'demo' });
  st.phase = 'trade';
  st.snapshot = M.generateDemoSnapshot(0);
  st.activeBosses = ['sse', 'star'];
  st.bosses = {};
  for (const bid of st.activeBosses) {
    const b = D.BOSSES.find(x => x.id === bid);
    st.bosses[bid] = { hp: b.baseHp, maxHp: b.baseHp };
  }
  st.sectorBossOfWeek = null;
  st.sectorBosses = {};
  if (st.renown < C.recruitCost) st.renown += C.recruitCost * 3;
  const r = E.createMember(st, { name: '日程员', classId: D.CLASSES[0].id });
  r.member.active = true;
  return st;
}

// ===== 1. 无结算历史：推演退化为「按当前血量恒定」 =====
{
  const st = makeState();
  const cal = E.bossSkillCalendar(st, 5);
  ok(cal.days === 5 && cal.basedOnDays === 0, '无历史时 basedOnDays=0', JSON.stringify(cal.basedOnDays));
  ok(cal.bosses.length === 2, '覆盖 2 名值守魔王');
  const b = cal.bosses[0];
  ok(b.path.length === 5, '推演未来 5 个结算日');
  ok(b.path.every(p => p.estHp === b.hpNow && p.phase === b.phaseNow),
    '无输出历史时血量恒定、阶段不变（avgDmg=0）');
  ok(['常规阶段', '狂暴阶段', '终局形态'].includes(b.phaseNow), '当前阶段名称合法：' + b.phaseNow);
}

// ===== 2. 结算后：血量路径递减 + 承伤预告 =====
{
  const st = makeState();
  const m = st.members[0];
  // 结算 3 个交易日，制造输出/承伤历史
  for (let i = 0; i < 3; i++) {
    st.snapshot = M.generateDemoSnapshot(i);
    st.phase = 'trade';
    const sr = E.settleDay(st);
    assert.ok(sr.ok, '结算第 ' + (i + 1) + ' 日：' + sr.msg);
  }
  const cal = E.bossSkillCalendar(st, 5);
  ok(cal.basedOnDays === 3, '基于近 3 日历史推演');
  for (const b of cal.bosses) {
    const seq = b.path.map(p => p.estHp);
    let mono = true;
    for (let i = 1; i < seq.length; i++) if (seq[i] > seq[i - 1]) mono = false;
    ok(mono && seq[seq.length - 1] <= b.hpNow, b.bid + ' 血量路径单调不减伤（' + b.hpNow + ' → ' + seq[4] + ' 万）');
    ok(typeof b.avgDmg === 'number' && b.avgDmg >= 0, b.bid + ' 日均输出估算 ' + b.avgDmg + ' 万');
    ok(b.path.every(p => p.estHurt >= 0), b.bid + ' 承伤预告非负');
    // 阶段与血量比例一致
    let consistent = true;
    for (const p of b.path) {
      const r = b.maxHp > 0 ? p.estHp / b.maxHp : 0;
      const expect = r <= 0.25 ? '终局形态' : (r <= 0.5 ? '狂暴阶段' : '常规阶段');
      if (p.phase !== expect) consistent = false;
    }
    ok(consistent, b.bid + ' 路径各日阶段与血量比例一致');
  }
}

// ===== 3. earlyRage 魔王阈值提前（60%/30%） =====
{
  const st = makeState();
  st.activeBosses = ['gem'];                       // 创指狂徒：earlyRage
  st.bosses = { gem: { hp: 5.5, maxHp: 10, atkCoef: 1 } };
  st.history = [];
  for (let i = 0; i < 5; i++) {
    st.history.push({
      date: '2026-12-' + String(20 + i).padStart(2, '0'),
      bossDamage: { gem: 0.5 },
      rows: []
    });
  }
  const cal = E.bossSkillCalendar(st, 5);
  const b = cal.bosses[0];
  ok(b && b.bid === 'gem', 'earlyRage 魔王纳入日程');
  // 5.5/10 = 55% ≤ 60% → 狂暴阶段（常规阈值 50% 下还是常规）
  ok(b.phaseNow === '狂暴阶段', '55% 血量按 earlyRage 阈值已进狂暴：' + b.phaseNow);
  // 每日 -0.5 万：D+5 = 3.0/10 = 30% ≤ 30% → 终局（常规魔王要到 25%）
  const finalDay = b.path.find(p => p.phase === '终局形态');
  ok(finalDay && finalDay.day === 5 && Math.abs(finalDay.estHp - 3) < 0.05,
    'earlyRage 在 30% 触发终局（D+' + (finalDay ? finalDay.day : '?') + '）');
  // 对照：同样路径下常规阈值（50%/25%）应仍在狂暴（3.0/10 = 30% > 25%）
  ok(b.path.every(p => p.estHp / b.maxHp >= 0.25 - 1e-9),
    '常规魔王在同路径下不会到终局（earlyRage 阈值确实提前）');
}

// ===== 4. 阶段切换预告 note 与承伤放大 =====
{
  const st = makeState();
  st.activeBosses = ['sse'];
  // 手工构造历史：每日对 sse 输出 3 万、每人 HP 承伤 100
  st.bosses = { sse: { hp: 8, maxHp: 15, atkCoef: 1 } };   // 53% → 狂暴（≤50% 差一步）
  st.history = [];
  for (let i = 0; i < 5; i++) {
    st.history.push({
      date: '2026-12-' + String(20 + i).padStart(2, '0'),
      bossDamage: { sse: 3 },
      rows: [{ name: 'x', vs: { sse: { hpLoss: 100 } } }]
    });
  }
  const cal = E.bossSkillCalendar(st, 5);
  const b = cal.bosses[0];
  ok(b.avgDmg === 3 && b.avgHurt === 100, '近 5 日均值口径正确（3 万/日、100 HP/日）');
  // 8 → 5 (67%) → 2 (13%)：D+1 5万=狂暴(≤50%)，D+2 2万=终局(≤25%)
  ok(b.path[0].phase === '狂暴阶段' && b.path[0].note !== '', 'D+1 标注进入狂暴：' + b.path[0].note);
  ok(b.path[1].phase === '终局形态' && b.path[1].note !== '', 'D+2 标注进入终局：' + b.path[1].note);
  ok(b.path[0].estHurt === 120, '狂暴承伤 ×1.20 = 120 HP');
  ok(b.path[1].estHurt === 135, '终局承伤 ×1.35 = 135 HP');
  ok(b.path[4].estHp === 0, '输出足够时血量路径触底归零（不穿负）');
  ok(b.path[4].phase === '终局形态', '血量归零显示终局形态');
}

// ===== 5. 战报回顾数据源：history 报告含渲染所需关键字段 =====
{
  const st = makeState();
  const m = st.members[0];
  for (let i = 0; i < 2; i++) {
    st.snapshot = M.generateDemoSnapshot(i);
    st.phase = 'trade';
    E.settleDay(st);
  }
  ok(st.history.length === 2, '结算历史累积 2 条');
  const h0 = st.history[0];
  ok(h0.date && h0.rows && h0.indexChg && h0.bossDamage,
    '报告含 date/rows/indexChg/bossDamage（回顾渲染依赖）');
  ok(Array.isArray(h0.synergies), '报告含羁绊快照 synergies');
  ok(h0.bossHpAfter && typeof h0.bossHpAfter === 'object', '报告含战后魔王血量 bossHpAfter');
  ok(h0.lines && h0.lines.length > 0, '报告含战报台词 lines');
}

// ===== 6. 流水筛选数据基础：trades 带日期字段 =====
{
  const st = makeState();
  const m = st.members[0];
  const code = '600519';
  const r = E.tradeBuy(st, m.id, code, 1);
  assert.ok(r.ok, r.msg);
  ok(st.trades.length > 0 && st.trades[st.trades.length - 1].date,
    '流水记录含交易日字段（筛选依据）：' + st.trades[st.trades.length - 1].date);
  const dates = [...new Set(st.trades.map(t => t.date))];
  ok(dates.length >= 1, '可提取交易日集合供下拉筛选');
}

console.log('');
console.log(pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
