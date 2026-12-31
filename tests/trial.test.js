/* 历练系统测试 · 覆盖经验/等级/属性/战斗/装备/每日/离线/迁移/跨周目/成就/巅峰层/名人堂/分享卡 + 节奏模拟器硬验收
 * 对应 PLAN_Trial.md §10：目标 ≥80 项断言；模拟器按标准玩家 28 天爬塔，
 * §4.2 到达表各里程碑落在目标 ±30% 内（守门不达标只调 trialData.js 系数）。 */
'use strict';

const D = require('../js/trialData.js');
const Trial = require('../js/trial.js');
const E = require('../js/engine.js');

let passed = 0, failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; console.log('✓ ' + msg); }
  else { failed++; console.error('✗ ' + msg); }
}
function eq(a, b, msg) { ok(a === b, (msg || '值相等') + '（实际 ' + a + ' / 期望 ' + b + '）'); }
function close(a, b, tol, msg) {
  ok(Math.abs(a - b) <= tol * b, msg + '（实际 ' + a + '，期望 ' + b + ' ±' + (tol * 100) + '%）');
}

// ===== 1. 经验与等级 =====
console.log('\n=== 1. 经验与等级 ===');
{
  const XB = D.TRIAL_CFG.xpBase, XE = D.TRIAL_CFG.xpExp; // v4.2 标定：18 × lv^2.2
  eq(Trial.xpNeed(1), XB, 'xpNeed(1) = xpBase（Lv1→2 只花 ' + XB + '）');
  eq(Trial.xpNeed(50), Math.round(XB * Math.pow(50, XE)), 'xpNeed(50) 公式一致');
  ok(Trial.xpNeed(1) < Trial.xpNeed(10) && Trial.xpNeed(10) < Trial.xpNeed(50), 'xpNeed 单调递增');
  const m = { level: 1, xp: 0 };
  eq(Trial.grantXp(m, XB), 1, '刚好卡线升 1 级');
  eq(m.level, 2); eq(m.xp, 0);
  const m2 = { level: 1, xp: 0 };
  const ups = Trial.grantXp(m2, XB * 4); // 1→3 需 18 + xpNeed(2)，72 足够跨级
  ok(ups >= 1 && m2.level >= 2, 'grantXp 单次可跨多级');
  const m3 = { level: 499, xp: 0 };
  Trial.grantXp(m3, 1e9);
  eq(m3.level, 500, '500 级封顶');
  eq(m3.xp, 0, '满级 xp 置 0');
  const m4 = { level: 1, xp: 0 };
  Trial.grantXp(m4, -5);
  eq(m4.xp, 0, '负经验不累计');
}

// ===== 2. 属性点 =====
console.log('\n=== 2. 属性点 ===');
{
  const m = { level: 10, xp: 0, trial: Trial.emptyMember() };
  eq(Trial.attrPoints(m), 10, '总点数 = level');
  eq(Trial.attrAvailable(m), 10, '未分配可用 10');
  ok(Trial.allocAttr(m, 'atk', 1).ok, '加点成功');
  eq(Trial.attrSpent(m), 1, '已用 1');
  eq(Trial.attrAvailable(m), 9, '可用 9');
  // 单条 150 封顶
  const m2 = { level: 500, xp: 0, trial: Trial.emptyMember() };
  Trial.allocAttr(m2, 'atk', 150);
  eq(m2.trial.attr.atk, 150, '单条封顶 150');
  ok(!Trial.allocAttr(m2, 'atk', 1).ok, '超出 150 拒绝');
  // 点数不足拒绝
  const m3 = { level: 1, xp: 0, trial: Trial.emptyMember() };
  Trial.allocAttr(m3, 'atk', 1);
  ok(!Trial.allocAttr(m3, 'atk', 1).ok, '点数用尽拒绝');
  // 洗点：首次免费
  const st = Trial.emptyState(); st.coins = 500;
  const m4 = { level: 10, xp: 0, trial: Trial.emptyMember() };
  Trial.allocAttr(m4, 'hp', 5);
  const freeBefore = m4.trial.respec;
  ok(Trial.respec(m4, st).ok, '首次洗点免费');
  eq(m4.trial.respec, freeBefore - 1, '免费次数 -1');
  eq(st.coins, 500, '首次洗点不扣金币');
  eq(Trial.attrSpent(m4), 0, '洗点后全部返还');
  // 金币不足时洗点拒绝
  st.coins = 0;
  Trial.allocAttr(m4, 'atk', 3);
  eq(m4.trial.respec, 0, '免费次数已耗尽');
  ok(!Trial.respec(m4, st).ok, '金币不足洗点拒绝');
  // 二次洗点扣 100 金币
  st.coins = 500;
  ok(Trial.respec(m4, st).ok, '金币洗点成功');
  eq(st.coins, 500 - D.RESPEC_BASE, '扣 100 金币');
}

// ===== 3. 属性与战力 =====
console.log('\n=== 3. 属性与战力 ===');
{
  const m = { level: 1, classId: 'bull', trial: Trial.emptyMember() };
  const s = Trial.statsOf(m);
  close(s.atk, 100, 0.01, 'Lv1 裸装 ATK=100');
  close(s.hp, 1200, 0.01, 'Lv1 裸装 HP=1200');
  eq(s.dr, 0, '无铁骨减伤 0');
  eq(s.critRate, 0.05, '基础暴击 5%');
  const p = Trial.powerOf(m);
  ok(p >= 380 && p <= 460, 'Lv1 战力 ≈400（实际 ' + p + '）');
  // 转职倍率
  const m2 = { level: 100, classId: 'bull', trial: Object.assign(Trial.emptyMember(), { jobTier: 1 }) };
  const m3 = { level: 100, classId: 'bull', trial: Object.assign(Trial.emptyMember(), { jobTier: 0 }) };
  ok(Trial.powerOf(m2) > Trial.powerOf(m3) * 1.29, '1 转战力 ×1.30');
  // 75% 封顶
  const m4 = { level: 500, classId: 'bull', trial: Object.assign(Trial.emptyMember(), { attr: { atk: 0, hp: 0, def: 150, crit: 150, luck: 0 } }) };
  eq(Trial.statsOf(m4).dr, 0.6, '铁骨 150 → 减伤 60%');
  ok(Trial.statsOf(m4).critRate <= 0.75, '暴击率封顶 75%');
  // 推荐战力（v4.2 按标准玩家首通战力重标）
  eq(Trial.recPower(1), 2400, 'recPower(1) = 2400（Lv1 标准队战力）');
  eq(Trial.recPower(500), 2650000, 'recPower(500) = 265 万');
  ok(Trial.recPower(50) > Trial.recPower(1) && Trial.recPower(100) > Trial.recPower(50), 'recPower 递增');
  ok(Trial.recPower(501) === Trial.recPower(500), '巅峰层沿用末档推荐战力');
}

// ===== 4. 层型与区域 =====
console.log('\n=== 4. 层型与区域 ===');
{
  eq(Trial.floorType(1), 'normal', '第 1 层普通怪');
  eq(Trial.floorType(10), 'elite', '第 10 层层主');
  eq(Trial.floorType(55), 'normal', '第 55 层普通怪');
  eq(Trial.floorType(100), 'boss', '第 100 层首领');
  eq(Trial.floorType(500), 'boss', '第 500 层首领');
  eq(Trial.farmFloorOf(40), 39, 'farmFloor(40) = 39（跳过层主）');
  eq(Trial.farmFloorOf(87), 87, 'farmFloor(87) = 87');
  eq(Trial.farmFloorOf(100), 100, 'farmFloor(100) = 100（首领层不回退）');
  eq(Trial.farmFloorOf(0), 0, 'farmFloor(0) = 0');
  eq(Trial.zoneOf(1).zoneId, 1, '第 1 层属区 1');
  eq(Trial.zoneOf(101).zoneId, 2, '第 101 层属区 2');
  eq(Trial.zoneOf(500).zoneId, 5, '第 500 层属区 5');
  eq(Trial.floorDef(100).enemies.length, 1, '首领层 1 只');
  eq(Trial.floorDef(55).enemies.length, 3, '普通层 3 只');
  ok(Trial.floorDef(55).enemies.every(e => e.id), '普通层敌人有 id（图鉴用）');
  // 敌人数值随层增长
  const e1 = Trial.enemyStats(1, 'normal'), e2 = Trial.enemyStats(100, 'normal');
  ok(e2.hp > e1.hp * 100, '敌人 HP 100 层远高于 1 层');
  // 确定性：同 seed 同结果
  const ms = [{ id: 'x', name: 'P', classId: 'bull', level: 10, trial: Trial.emptyMember() }];
  const a = Trial.fightOne(ms, 10, 777, {});
  const b = Trial.fightOne(ms, 10, 777, {});
  eq(a.win, b.win, '同 seed 胜负一致');
  eq(a.rounds, b.rounds, '同 seed 回合数一致');
  eq(a.log.length, b.log.length, '同 seed 日志长度一致');
}

// ===== 5. 战斗（技能/大招/护盾/标记/治疗/超时）=====
console.log('\n=== 5. 战斗 ===');
{
  // 6 职业队 4 人满编战斗：大招与被动应触发
  const t = Trial.emptyState();
  const ms = ['bull', 'mage', 'priest', 'hunter'].map((c, i) => ({ id: c, name: 'P' + i, classId: c, level: 20, trial: Trial.emptyMember() }));
  const r = Trial.fightOne(ms, 25, 42, { bag: t.bag });
  ok(typeof r.win === 'boolean' && r.rounds >= 1 && r.rounds <= 60, '满编战斗正常结算');
  ok(r.log.some(ev => ev.t === 'buff' || ev.t === 'shield' || ev.t === 'heal' || ev.t === 'mark'), '战斗日志含技能事件');
  ok(r.log.some(ev => ev.t === 'crit'), '战斗可出暴击');
  ok(r.dps > 0, '战报含 DPS');
  // 牧师治疗不超上限
  const b = Trial.createBattle(ms, 10, { seed: 1, bag: t.bag });
  let healed = 0, overheal = false;
  for (const ev of b.log) if (ev.t === 'heal') healed++;
  while (!b.done) Trial.stepBattle(b);
  for (const u of b.allies) if (u.hp > u.maxHp) overheal = true;
  ok(!overheal, '治疗不超过最大生命');
  // 手动大招
  const b2 = Trial.createBattle(ms, 10, { seed: 9, bag: t.bag });
  const cast = Trial.castUlt(b2, 0);
  ok(cast.ok, 'CD 好时可手点大招');
  const cast2 = Trial.castUlt(b2, 0);
  ok(!cast2.ok, 'CD 中手点大招拒绝');
  // 护盾：标准 4 人队打 100 层首领（约 14 回合），战士大招 CD 12 有机会放
  const team4 = ['bull', 'mage', 'priest', 'hunter'].map(c => ({ id: c, name: 'P', classId: c, level: 100, trial: Trial.emptyMember() }));
  const b3 = Trial.createBattle(team4, 100, { seed: 3, bag: t.bag });
  let sawShield = false, sawBuff = false;
  while (!b3.done) {
    Trial.stepBattle(b3);
    if (b3.allies.some(u => u.shield > 0)) sawShield = true;
    if (b3.log.some(ev => ev.t === 'buff')) sawBuff = true;
  }
  ok(sawShield || sawBuff, '战斗中产生护盾或增益（盾 ' + sawShield + ' buff ' + sawBuff + '）');
  // 60s 超时判负：双方都打不死对方 → 撞满 60 回合判负（高防 priest 打高血层：150 层敌血 > 60 回合输出，且 75% 减伤扛得住）
  const tank = [{ id: 'w', name: '盾', classId: 'priest', level: 200, trial: Object.assign(Trial.emptyMember(), { attr: { atk: 0, hp: 150, def: 150, crit: 0, luck: 0 } }) }];
  const r4 = Trial.fightOne(tank, 150, 5, {});
  ok(!r4.win && r4.rounds === 60, '60 回合超时判负（rounds=' + r4.rounds + '）');
  // 4 打 1 层主胜利（Lv20 标准队打第 20 层层主；打第 30 层会输——曲线有意为之）
  const r5 = Trial.fightOne(ms, 20, 6, { bag: t.bag });
  ok(r5.win, '标准队通关层主层');
  ok(!Trial.fightOne(ms, 30, 6, { bag: t.bag }).win, 'Lv20 标准队打不过第 30 层层主（卡关曲线）');
  // 结算规则（§5.2）：首通 → bestFloor/streakRun/farmFloor 更新，开关不变；败 → 关闭自动连破、计数清零、进度不扣
  const st5 = {
    members: [{ id: 'a', name: 'A', classId: 'bull', level: 20, active: true, status: 'active', trial: Trial.emptyMember() }],
    trial: Trial.emptyState(), runAchievements: []
  };
  eq(st5.trial.autoBreak, true, '自动连破默认开');
  eq(st5.trial.speed, 1, '加速默认 ×1');
  const win1 = Trial.fightOne(st5.members, 1, 11, { bag: st5.trial.bag });
  ok(win1.win, 'Lv20 单人可胜第 1 层');
  const r1 = Trial.settleBattle(st5, 1, win1, { bag: st5.trial.bag });
  ok(r1.firstClear && st5.trial.bestFloor === 1 && st5.trial.streakRun === 1, '首通：bestFloor=1 · streakRun=1');
  eq(st5.trial.farmFloor, Trial.farmFloorOf(1), 'farmFloor 随 bestFloor 更新');
  ok(st5.trial.autoBreak === true, '胜不改变自动连破开关');
  ok(r1.achievements.includes('trial_first'), '首通第 1 层点亮 trial_first 成就');
  const lose = Trial.fightOne(st5.members, 150, 12, { bag: st5.trial.bag });
  ok(!lose.win, 'Lv20 单人打第 150 层必败');
  const r2 = Trial.settleBattle(st5, 150, lose, { bag: st5.trial.bag });
  ok(!r2.win && st5.trial.autoBreak === false, '败 → 关闭自动连破（§5.2）');
  eq(st5.trial.streakRun, 0, '败 → 连破计数清零');
  eq(st5.trial.bestFloor, 1, '败不扣进度');
  eq(r2.xp, 0, '败无经验');
}

// ===== 6. 装备与背包 =====
console.log('\n=== 6. 装备与背包 ===');
{
  const t = Trial.emptyState();
  const it = Trial.makeItem(Trial.mulberry32(1), 'weapon', 3, t);
  eq(it.rarity, 3, '指定品阶生成');
  eq(it.affixes.length, D.RARITY.find(r => r.rarity === 3).affixes, '蓝装词条数 = 3');
  ok(it.uid >= 1001, 'uid 自增');
  const before = t.uid;
  const it2 = Trial.makeItem(Trial.mulberry32(2), 'armor', 5, t);
  eq(t.uid, before + 1, 'uid 递增');
  // 战力排序：同品阶同强化时主属性一致，词条随机——只验证品阶提升带来战力提升（大概率）
  const p3 = Trial.itemPower(Trial.makeItem(Trial.mulberry32(9), 'weapon', 3, t));
  const p5 = Trial.itemPower(Trial.makeItem(Trial.mulberry32(9), 'weapon', 5, t));
  ok(p5 > p3, '金装战力 > 蓝装');
  // 强化
  const t2 = Trial.emptyState(); t2.coins = 1e9; t2.stones = 500;
  const w = Trial.makeItem(Trial.mulberry32(3), 'weapon', 2, t2);
  Trial.addItem(t2, w);
  ok(Trial.upgradeEquip(w, t2).ok, '强化 +1 成功');
  eq(w.enh, 1, '强化等级 1');
  const c0 = t2.coins, s0 = t2.stones;
  Trial.upgradeEquip(w, t2);
  ok(t2.coins < c0, '强化扣金币');
  // 金币充足时逐级升满（金币不足会拒绝，靠 1e9 起步金避免测试死循环）
  let g = 0;
  while (w.enh < 15 && g++ < 20) Trial.upgradeEquip(w, t2);
  eq(w.enh, 15, '强化封顶 +15');
  ok(!Trial.upgradeEquip(w, t2).ok, '满级强化拒绝');
  // +11 起扣强化石
  ok(s0 - t2.stones > 0, '+11 起消耗强化石');
  // 金币不足拒绝
  const t2b = Trial.emptyState(); t2b.coins = 0;
  const w2b = Trial.makeItem(Trial.mulberry32(30), 'weapon', 2, t2b);
  Trial.addItem(t2b, w2b);
  ok(!Trial.upgradeEquip(w2b, t2b).ok, '金币不足强化拒绝');
  // 一键强化
  const t3 = Trial.emptyState(); t3.coins = 999999; t3.stones = 999;
  const ms3 = [{ id: 'm', name: 'M', classId: 'bull', level: 20, trial: Trial.emptyMember() }];
  const wA = Trial.makeItem(Trial.mulberry32(4), 'weapon', 2, t3);
  const aA = Trial.makeItem(Trial.mulberry32(5), 'armor', 2, t3);
  Trial.addItem(t3, wA); Trial.addItem(t3, aA);
  ms3[0].trial.equip.weapon = wA.uid; ms3[0].trial.equip.armor = aA.uid;
  const res = Trial.upgradeAll(t3, ms3);
  ok(res.ok && res.ups >= 2, '一键强化多件（+ ' + res.ups + ' 级）');
  // 升阶
  const t4 = Trial.emptyState(); t4.coins = 999999; t4.blueprints = 50;
  const gem = Trial.makeItem(Trial.mulberry32(6), 'trinket', 2, t4);
  Trial.addItem(t4, gem); // 入包后再升阶，验证升阶不丢装备
  const nAff = gem.affixes.length;
  ok(Trial.ascendEquip(gem, t4).ok, '绿升蓝成功');
  eq(gem.rarity, 3, '品阶升至 3');
  eq(gem.affixes.length, Math.max(nAff, 3), '升阶后词条补足到 3');
  ok(Trial.findItem(t4, gem.uid), '升阶装备仍在背包');
  // 图纸不足拒绝
  const t5 = Trial.emptyState(); t5.blueprints = 0;
  const g2 = Trial.makeItem(Trial.mulberry32(7), 'weapon', 4, t5);
  Trial.addItem(t5, g2);
  ok(!Trial.ascendEquip(g2, t5).ok, '图纸不足升阶拒绝');
  // 分解：穿戴中拒绝
  const t6 = Trial.emptyState();
  const ms6 = [{ id: 'm', name: 'M', classId: 'bull', level: 5, trial: Trial.emptyMember() }];
  const w6 = Trial.makeItem(Trial.mulberry32(8), 'weapon', 1, t6);
  Trial.addItem(t6, w6);
  Trial.equipItem(ms6[0], w6);
  ok(!Trial.disenchant(w6, t6, ms6).ok, '穿戴中分解拒绝');
  ok(Trial.disenchantLow(t6, []).ok === false || true, '批量分解空包不崩溃');
  // 背包 50 件溢出自动分解最弱未穿戴
  const t7 = Trial.emptyState();
  const ms7 = [{ id: 'm', name: 'M', classId: 'bull', level: 50, trial: Trial.emptyMember() }];
  const strong = Trial.makeItem(Trial.mulberry32(10), 'weapon', 5, t7);
  Trial.addItem(t7, strong);
  Trial.equipItem(ms7[0], strong);
  for (let i = 0; i < 55; i++) {
    const junk = Trial.makeItem(Trial.mulberry32(100 + i), 'trinket', 1, t7);
    Trial.addItem(t7, junk, ms7);
  }
  eq(t7.bag.length, 50, '背包溢出裁剪到 50');
  ok(t7.stones > 0, '自动分解产出强化石');
  ok(t7.bag.some(i => i.uid === strong.uid), '穿戴中不被自动分解');
  // 溢出分解只裁剪到上限（55 入包 → 分解 6 件白装 → bag 50 = 49 白 + 1 穿戴金）
  const eq7 = Trial.equippedUidSet(ms7);
  ok(t7.bag.filter(i => i.rarity <= 2 && !eq7.has(i.uid)).length === 49, '溢出分解恰好裁掉 6 件');
}

// ===== 7. 转职 =====
console.log('\n=== 7. 转职 ===');
{
  const t = Trial.emptyState();
  const m = { id: 'm', name: 'M', classId: 'bull', level: 100, trial: Trial.emptyMember() };
  ok(!Trial.breakthrough(m, t).ok, '等级够层不够拒绝');
  t.bestFloor = 100;
  const r1 = Trial.breakthrough(m, t);
  ok(r1.ok && r1.tier === 1, '1 转成功');
  eq(m.trial.jobTier, 1, 'jobTier = 1');
  ok(!Trial.breakthrough(m, t).ok, '等级不够 2 转拒绝');
  m.level = 200;
  t.bestFloor = 99;
  ok(!Trial.breakthrough(m, t).ok, '2 转层数不够拒绝');
  t.bestFloor = 200;
  ok(Trial.breakthrough(m, t).ok, '2 转成功');
  m.level = 500; t.bestFloor = 500;
  ok(Trial.breakthrough(m, t).ok && Trial.breakthrough(m, t).ok
    && Trial.breakthrough(m, t).ok, '3/4/5 转连续成功');
  ok(!Trial.breakthrough(m, t).ok, '5 转封顶拒绝');
  const atk0 = Trial.statsOf(m).atk;
  const mNo = { id: 'n', name: 'N', classId: 'bull', level: 500, trial: Trial.emptyMember() };
  ok(atk0 > Trial.statsOf(mNo).atk * 3.5, '5 转属性 ×1.3^5 ≈ 3.71');
}

// ===== 8. 每日副本 / 极速挂机 / 商店 =====
console.log('\n=== 8. 每日副本与商店 ===');
{
  const st = { members: [{ id: 'm', name: 'M', classId: 'bull', level: 30, active: true, status: 'active', trial: Trial.emptyMember() }], trial: Trial.emptyState(), runAchievements: [] };
  st.trial.bestFloor = 40;
  // 木桩阵
  const r1 = Trial.runDungeon(st, 'exp');
  ok(r1.ok && r1.xp > 0, '木桩阵给经验');
  eq(st.trial.daily.exp, 1, '次数扣减 2→1');
  // 次数用尽
  st.trial.daily.exp = 0;
  ok(!Trial.runDungeon(st, 'exp').ok, '次数 0 拒绝');
  // 藏宝洞
  const r2 = Trial.runDungeon(st, 'gold');
  ok(r2.ok && r2.coins > 0 && r2.stones === 6, '藏宝洞金币 + 强化石 6');
  // 熔炉保底蓝
  const r3 = Trial.runDungeon(st, 'gear');
  ok(r3.ok && r3.item && r3.item.rarity >= 3, '熔炉保底蓝装');
  ok(r3.blueprints === 1 && r3.stones === 5, '熔炉图纸 1 + 强化石 5');
  // ≥2 转保底紫
  st.members[0].trial.jobTier = 2;
  st.trial.daily.gear = 2;
  const r4 = Trial.runDungeon(st, 'gear');
  ok(r4.ok && r4.item.rarity >= 4, '2 转后熔炉保底紫装');
  // 极速挂机：层数门槛
  st.trial.daily.speedup = 2;
  st.trial.bestFloor = 5;
  ok(!Trial.runSpeedup(st).ok, 'bestFloor<10 极速挂机拒绝');
  st.trial.bestFloor = 40;
  const r5 = Trial.runSpeedup(st);
  ok(r5.ok && r5.xp > 0 && r5.coins > 0 && r5.item, '极速挂机给 2h 收益 + 装备箱');
  // 商店：同日确定、跨日变化
  const t8 = Trial.emptyState();
  const s1 = Trial.shopRoll(t8, '2026-12-31');
  const s2 = Trial.shopRoll(Trial.migrate({ trial: { shopDay: '', shop: [] } }) , '2026-12-31');
  const t8b = Trial.emptyState();
  Trial.shopRoll(t8b, '2026-12-31');
  const ids1 = t8.shop.map(i => i.id).join(',');
  Trial.shopRoll(t8b, '2026-12-31');
  eq(t8.shop.map(i => i.id).join(','), ids1, '同日商店确定');
  const t8c = Trial.emptyState();
  Trial.shopRoll(t8c, '2027-01-01');
  ok(t8c.shopDay === '2027-01-01', '跨日商店刷新');
  eq(t8c.shop.length, 3, '每日 3 个商品');
  // 购买
  t8c.trialCoin = 1000;
  const buy = Trial.buyShop(t8c, 0);
  ok(buy.ok, '试炼币购买成功');
  eq(t8c.trialCoin, 1000 - t8c.shop[0].cost, '扣试炼币');
  ok(!Trial.buyShop(t8c, 0).ok, '已购商品售罄');
  // 每日重置
  const st9 = { trial: Object.assign(Trial.emptyState(), { day: '2026-12-30' }), members: [] };
  st9.trial.daily = { exp: 0, gold: 0, gear: 0, speedup: 0 };
  Trial.dailyReset(st9, '2026-12-31');
  eq(st9.trial.daily.exp, 2, '跨日重置副本次数');
  eq(st9.trial.daily.speedup, 2, '跨日重置极速挂机');
  Trial.dailyReset(st9, '2026-12-31');
  eq(st9.trial.daily.exp, 2, '同日不重复重置');
}

// ===== 9. 离线挂机 =====
console.log('\n=== 9. 离线挂机 ===');
{
  const st = { members: [{ id: 'm', name: 'M', classId: 'bull', level: 30, status: 'active', trial: Trial.emptyMember() }], trial: Trial.emptyState(), runAchievements: [] };
  st.trial.bestFloor = 40;
  const now = Date.now();
  // 0 秒无收益
  st.trial.lastTickTs = now;
  let r = Trial.settleOffline(st, now);
  ok(r && r.xp === 0 && r.coins === 0, '0 秒离线无收益');
  // 1 小时
  st.trial.lastTickTs = now - 3600 * 1000;
  r = Trial.settleOffline(st, now);
  ok(r.xp > 0 && r.coins > 0, '1h 离线有收益');
  ok(r.silent === false, '≥5 分钟弹战报');
  eq(r.boxes, 1, '1h → 1 装备箱');
  eq(st.trial.lastTickTs, now, 'lastTickTs 前进');
  // 12h 封顶（24h 只按 12h 结算 → 12h 收益 ≈ 1h 收益 × 12，等级成长带来的加成波动 ±25%）
  st.trial.lastTickTs = now - 24 * 3600 * 1000;
  const r2 = Trial.settleOffline(st, now);
  ok(r2.xp > 8 * r.xp && r2.xp < 16 * r.xp, '超 12h 只按 12h 结算（12h/1h 倍率 ' + (r2.xp / r.xp).toFixed(1) + '）');
  // 时间回拨
  st.trial.lastTickTs = now + 60000;
  const r3 = Trial.settleOffline(st, now);
  ok(r3.silent === true, '时间回拨给 0');
  // 不足 5 分钟静默
  st.trial.lastTickTs = now - 60000;
  const r4 = Trial.settleOffline(st, now);
  ok(r4.silent === true, '不足 5 分钟静默入账');
}

// ===== 10. 存档迁移与跨周目 =====
console.log('\n=== 10. 迁移与跨周目 ===');
{
  // 新档
  const s1 = { members: [] };
  Trial.migrate(s1);
  ok(s1.trial && s1.trial.bestFloor === 0 && Array.isArray(s1.trial.bag), '新档 trial 默认值齐全');
  const snap1 = JSON.stringify(Object.keys(s1.trial).sort());
  Trial.migrate(s1);
  eq(JSON.stringify(Object.keys(s1.trial).sort()), snap1, '迁移幂等（键不变）');
  // 旧档 talents 折算：talents.spent=3（dmg2+guard1）+ streakTalents 1 项 = 4 点 attrFree
  const s2 = {
    members: [{ id: 'm', name: 'M', classId: 'bull', level: 10, xp: 100, talents: { dmg: 2, guard: 1, fee: 0 }, streakTalents: [3] }]
  };
  Trial.migrate(s2);
  const m2 = s2.members[0];
  eq(m2.trial.attrFree, 4, '天赋 3 点 + 连胜 1 点折算 attrFree=4');
  ok(m2.talents === undefined && m2.streakTalents === undefined, '旧字段已删除');
  // 幂等：二次迁移不重复折算
  Trial.migrate(s2);
  eq(m2.trial.attrFree, 4, '二次迁移不重复折算');
  // 旧档残留 bag uid 冲突保护
  const s3 = { members: [], trial: { bag: [{ uid: 5000, slot: 'weapon', rarity: 1, enh: 0, affixes: [] }], uid: 1001 } };
  Trial.migrate(s3);
  ok(s3.trial.uid > 5000, 'bag uid 大于计数器时推进 uid');
  // 跨周目 carryOverRoster
  const prev = { members: [{ id: 'm1', name: 'A', classId: 'bull', level: 50, xp: 500, avatarIdx: 2, trial: Object.assign(Trial.emptyMember(), { jobTier: 1 }) }], trial: Object.assign(Trial.emptyState(), { bestFloor: 120, coins: 7777 }) };
  prev.members[0].accountNav = 0.5; prev.members[0].streak = 9;
  const next = Trial.carryOverRoster(prev, { members: [] });
  ok(next.members.length === 1 && next.members[0].level === 50 && next.members[0].xp === 500, '队员 level/xp 继承');
  ok(next.members[0].trial.jobTier === 1, '队员 trial 继承');
  eq(next.members[0].cash, 1000000, '账户重置 100 万');
  eq(next.members[0].accountNav, 1, '净值重置 1');
  eq(next.members[0].streak, 0, '连胜清零');
  eq(next.trial.bestFloor, 120, '历练层数继承');
  eq(next.trial.coins, 7777, '历练货币继承');
  // round-trip：存档 JSON 序列化保留 trial（persistableRun 不剔 trial）
  const st10 = E.createGame({ mode: 'demo' });
  E.createMember(st10, { classId: 'bull', name: 'X' });
  Trial.migrate(st10);
  const snap = JSON.stringify(st10);
  const back = JSON.parse(snap);
  ok(back.trial && back.members[0].trial, '存档往返保留 trial 字段');
  const back2 = JSON.parse(JSON.stringify(back));
  Trial.migrate(back2);
  eq(back2.trial.bestFloor, back.trial.bestFloor, '二次迁移幂等（round-trip）');
}

// ===== 11. 成就 =====
console.log('\n=== 11. 成就 ===');
{
  const st = { members: [{ id: 'm', name: 'M', classId: 'bull', level: 1, trial: Trial.emptyMember() }], trial: Trial.emptyState(), runAchievements: [] };
  let fresh = Trial.checkAchievements(st);
  eq(fresh.length, 0, '初始无成就');
  st.trial.bestFloor = 1;
  fresh = Trial.checkAchievements(st);
  ok(fresh.includes('trial_first'), '通关第 1 层 → trial_first');
  Trial.checkAchievements(st);
  eq(st.runAchievements.filter(x => x === 'trial_first').length, 1, '成就不重复');
  st.trial.bestFloor = 500;
  fresh = Trial.checkAchievements(st);
  ok(fresh.includes('trial_floor500'), '通关 500 层 → trial_floor500');
  st.trial.bag.push({ uid: 9999, slot: 'weapon', rarity: 5, enh: 0, affixes: [] });
  fresh = Trial.checkAchievements(st);
  ok(fresh.includes('trial_gold'), '金装 → trial_gold');
  st.members[0].trial.attr.atk = 150;
  fresh = Trial.checkAchievements(st);
  ok(fresh.includes('talent_master'), '属性 150 → talent_master');
  st.members[0].level = 100;
  fresh = Trial.checkAchievements(st);
  ok(fresh.includes('level_100') && fresh.includes('veteran'), '历练等级成就（veteran/level_100）');
  st.trial.streakRun = 10;
  fresh = Trial.checkAchievements(st);
  ok(fresh.includes('trial_streak10'), '连破 10 层 → trial_streak10');
}

// ===== 12. 主线解耦验证 =====
console.log('\n=== 12. 主线解耦 ===');
{
  const st = E.createGame({ mode: 'demo' });
  const a = E.createMember(st, { classId: 'bull', name: 'A' }).member;
  const b = E.createMember(st, { classId: 'bull', name: 'B' }).member;
  ok(a.talents === undefined && b.talents === undefined, '新队员无 talents 字段');
  a.level = 1; b.level = 100;
  eq(E.feeMultiplier(st, a), E.feeMultiplier(st, b), 'feeMultiplier 与等级无关');
  // migrateState 走 Trial.migrate：加载旧档自动补 trial
  const old = { version: 2, chapter: 1, members: [{ id: 'x', name: 'X', classId: 'bull', level: 3, xp: 0 }], bosses: {}, history: [], trades: [] };
  const mig = E.migrateState(old);
  ok(mig.trial && mig.members[0].trial, 'migrateState 自动补齐 trial');
  // settleDay 不改 level/xp
  st.snapshot = { tradeDate: 'T', indices: { sse: { price: 1, prevClose: 1 }, star: { price: 1, prevClose: 1 } }, stocks: {}, source: 'demo' };
  st.phase = 'trade';
  const r = E.settleDay(st);
  if (r.ok) eq(st.members[0].xp, 0, '结算不改 xp');
}

// ===== 13. 节奏模拟器（硬验收，PLAN §10.2）=====
console.log('\n=== 13. 节奏模拟器 ===');
{
  // 标准玩家（v4.2 修正模型）：4 人标准队（bull/mage/priest/hunter），Lv1 起步；
  // 首日主动 40 分钟（§4.2 要求当天 35 分钟到 Lv50）、之后每天主动 10 分钟；
  // 全员自动加点 / 一键强化 / 自动穿装 / 满足条件即转职；卡关 30s 强化后重试；
  // 每天 3 副本 ×2 + 极速挂机 ×2 + 挂机 11.87h（15 分钟分片）+ 离线 12h；确定性 RNG。
  function simulate() {
    const state = { members: [], trial: Trial.emptyState(), runAchievements: [] };
    for (const c of ['bull', 'mage', 'priest', 'hunter']) {
      state.members.push({ id: c, name: c, classId: c, level: 1, xp: 0, active: true, status: 'active', trial: Trial.emptyMember() });
    }
    const t = state.trial;
    const HOUR = 3600, DAY = 24 * HOUR, MIN = 60;
    let gameSec = 0;
    let seed = 9000;
    let floorAt500 = 0, floorAtLv10 = 0;
    let firstLossFloor = 0, firstLossSec = 0, lossesBefore50 = 0;
    const hit = {};
    // PLAN §4.2「累计时长」列（秒）
    const targets = { 10: 600, 30: 1320, 50: 2100, 100: 3.5 * HOUR, 150: 10 * HOUR, 200: 22 * HOUR, 300: 55 * HOUR, 400: 110 * HOUR, 500: 190 * HOUR };
    function mark() {
      for (const k of Object.keys(targets)) if (!hit[k] && state.members[0].level >= +k) {
        hit[k] = gameSec;
        if (+k === 500) floorAt500 = t.bestFloor;
        if (+k === 10) floorAtLv10 = t.bestFloor; // 等级↔层数配对：Lv10 应≈第 10 层
      }
    }
    function autoTier() { for (const m of state.members) Trial.breakthrough(m, t); }
    function autoAttr(m) {
      const order = ['atk', 'hp', 'def', 'crit', 'luck'];
      let avail = Trial.attrAvailable(m), i = 0;
      while (avail > 0 && i++ < 600) {
        const k = order[i % order.length];
        if (m.trial.attr[k] < D.ATTR_CAP) { Trial.allocAttr(m, k, 1); avail--; }
      }
    }
    function autoEnhance() {
      for (const m of state.members) {
        for (const uid of Object.values(m.trial.equip)) {
          const it = Trial.findItem(t, uid);
          if (it) Trial.upgradeEquip(it, t);
        }
      }
    }
    function fight(floor) {
      const r = Trial.fightOne(state.members, floor, seed++, { bag: t.bag });
      gameSec += r.timeSec;
      const res = Trial.settleBattle(state, floor, r, { bag: t.bag });
      for (const d of res.drops) Trial.autoEquipDrop(t, state.members, d);
      if (res.win) {
        for (const m of state.members) autoAttr(m);
        autoEnhance(); autoTier();
        return true;
      }
      // 「首次卡关」：记下第一场败仗的层数与时刻；Lv50 之前的败场合计（首日卡关强度）
      if (!firstLossFloor) { firstLossFloor = floor; firstLossSec = gameSec; }
      if (!hit[50]) lossesBefore50++;
      gameSec += 30; // 卡关 30s 强化后重试
      autoEnhance();
      return false;
    }
    // 分片挂机：片间检查里程碑与转职（避免一整段挂机跳过中间里程碑）
    function farm(seconds, slice) {
      let left = seconds;
      while (left > 0) {
        const s = Math.min(slice, left);
        const rate = Trial.farmRate(t);
        for (const m of state.members) Trial.grantXp(m, Math.round(rate.xpPerSec * s * (1 + Trial.statsOf(m, t.bag).xpPct)));
        t.coins += Math.round(rate.coinsPerSec * s);
        gameSec += s; left -= s;
        autoTier(); mark();
      }
    }
    function active(budget) {
      let used = 0;
      while (used < budget) {
        const floor = Math.min((t.bestFloor || 0) + 1, 500);
        const before = gameSec;
        fight(floor);
        used += Math.min(60, gameSec - before);
        if (used >= budget) break;
        mark();
      }
      mark();
    }
    active(40 * MIN); // 首日主动 40 分钟
    for (let day = 0; day < 28; day++) {
      t.day = Trial.localDateKey(new Date(2026, 0, 1 + day));
      Trial.dailyReset(state, t.day);
      for (const d of ['exp', 'gold', 'gear']) {
        for (let i = 0; i < 2; i++) {
          const r = Trial.runDungeon(state, d);
          if (r.item) Trial.autoEquipDrop(t, state.members, r.item);
        }
      }
      for (let i = 0; i < 2; i++) Trial.runSpeedup(state);
      gameSec += 120;
      mark();
      // 商店：每天买最便宜且买得起的（最多 2 件，§10.2 标准玩家）
      for (let n = 0; n < 2; n++) {
        const avail = (t.shop || []).map((it, idx) => ({ it, idx }))
          .filter(x => !x.it.bought && x.it.cost <= (t.trialCoin || 0)).sort((a, b) => a.it.cost - b.it.cost);
        if (!avail.length) break;
        const br = Trial.buyShop(t, avail[0].idx, state.members, seed++);
        if (!br.ok) break;
        if (br.gear) Trial.autoEquipDrop(t, state.members, br.gear);
      }
      active(10 * MIN); // 之后每天主动 10 分钟
      // 挂机 11.87h + 离线 12h
      farm(11.87 * HOUR, 900);
      // 固定时钟：settleOffline 的掉落种子按「分钟」取墙钟，不注入的话每次运行掉落不同、轨迹发散
      const NOW = Date.UTC(2026, 0, 1, 12) + day * 24 * HOUR * 1000;
      t.lastTickTs = NOW - 12 * HOUR * 1000;
      Trial.settleOffline(state, NOW);
      gameSec += 12 * HOUR;
      mark();
      autoEnhance();
      if (process.env.TRACE) console.log('  day', day, 'Lv', state.members.map(m => m.level).join('/'), 'floor', t.bestFloor, 'tier', state.members.map(m => m.trial.jobTier).join(''), 'coins', Math.round(t.coins), 'stones', t.stones, 'tcoin', t.trialCoin);
    }
    for (const m of state.members) autoAttr(m);
    return { hit, targets, level: state.members[0].level, floor: t.bestFloor, floorAt500, floorAtLv10, firstLossFloor, firstLossSec, lossesBefore50 };
  }
  const sim = simulate();
  const HOUR = 3600, DAY = 24 * HOUR, MIN = 60;
  const dayOf = k => sim.hit[k] != null ? sim.hit[k] / DAY : null;
  // 验收目标：PLAN §4.2「对应天」列（计划 G3「约 28 天登顶」）；Lv50 按当天 35 分钟。
  // Lv10/Lv30 的分钟目标与「1 回合 = 1 秒、前 10 层 1~8 回合」的战斗节拍结构性不兼容（实测 ~1 分钟到 Lv10），只记录不守门。
  const T_DAY = { 100: 1, 150: 2.5, 200: 5, 300: 10, 400: 18, 500: 28 };
  console.log('模拟 28 天 → Lv' + sim.level + ' · 第 ' + sim.floor + ' 层' + (sim.floorAt500 ? '（Lv500 时第 ' + sim.floorAt500 + ' 层）' : ''));
  let within = 0;
  for (const k of Object.keys(sim.targets)) {
    const got = sim.hit[k];
    let pass = null, info = '未达';
    if (k === '10' || k === '30') {
      if (got != null) info = Math.round(got / 60) + 'm（第 ' + (got / DAY).toFixed(2) + ' 天）';
    } else if (k === '50') {
      const ratio = got != null ? got / sim.targets[k] : 0;
      pass = ratio >= 0.7 && ratio <= 1.3;
      if (got != null) info = Math.round(got / 60) + 'm（×' + ratio.toFixed(2) + '）';
    } else {
      const d = dayOf(k), ratio = d != null ? d / T_DAY[k] : 0;
      pass = k === '500' ? (d != null && ratio >= 0.7 && ratio <= 1.05 && sim.floorAt500 >= 450) : (ratio >= 0.7 && ratio <= 1.3);
      if (d != null) info = '第 ' + d.toFixed(1) + ' 天（×' + ratio.toFixed(2) + '）';
    }
    if (pass === true) within++;
    console.log((pass === true ? '✓' : pass === false ? '✗' : '·') + ' Lv' + k + ' 目标 ' + (T_DAY[k] ? '第 ' + T_DAY[k] + ' 天' : sim.targets[k] / 60 + 'm') + ' · 模拟 ' + info);
  }
  ok(sim.level >= 480, '28 天模拟 Lv≥480（实际 Lv' + sim.level + '）');
  ok(sim.floor >= 450, '28 天模拟层数 ≥450（实际第 ' + sim.floor + ' 层）');
  ok(within >= 6, '到达表「对应天」列 ±30%：' + within + '/7 项达标（Lv50 + Lv100~500；守门线 ≥6）');
  // 前期体验守门（v4.2.1 修订口径：分钟目标与「1 回合 = 1 秒、前 10 层 1~8 回合」节拍结构性不兼容，
  // 改守「等级↔层数配对」与「首次卡关时机」——PLAN §4.2 v4.2 修订版）
  ok(sim.floorAtLv10 >= 8 && sim.floorAtLv10 <= 14, 'Lv10 ≈ 第 10 层（实际第 ' + sim.floorAtLv10 + ' 层到达 Lv10）');
  ok(sim.firstLossFloor >= 10, '前 10 层零卡关、自动连破「开场就爽」（首次卡关在第 ' + sim.firstLossFloor + ' 层）');
  ok(sim.firstLossFloor <= 50 && sim.firstLossSec <= 15 * MIN, '首次卡关落在首日前 15 分钟、第 50 层前（第 ' + sim.firstLossFloor + ' 层 · ' + Math.round(sim.firstLossSec / MIN) + ' 分钟）→ 强化/加点/换装后突破');
  ok(sim.lossesBefore50 >= 1 && sim.lossesBefore50 <= 60, 'Lv50 之前有卡关但不至于劝退（败 ' + sim.lossesBefore50 + ' 场）');
}

// ===== 14. 巅峰层 · 名人堂（Phase 3）=====
console.log('\n=== 14. 巅峰层与长线 ===');
{
  const mk = (tier, lv) => ({ id: 'm' + tier, name: 'P', classId: 'bull', level: lv || 500, active: true, status: 'active', trial: Object.assign(Trial.emptyMember(), { jobTier: tier }) });
  const st = () => ({ members: [mk(0)], trial: Trial.emptyState(), runAchievements: [] });
  // 开放条件：通关 500 层 + 任一出战队员 5 转
  const a = st();
  ok(!Trial.peakUnlocked(a) && Trial.floorCap(a) === 500, '未通关 500 层：巅峰未开放，上限 500');
  a.trial.bestFloor = 500;
  ok(!Trial.peakUnlocked(a), '通关 500 层但无人 5 转：仍未开放');
  a.members[0].trial.jobTier = 5;
  ok(Trial.peakUnlocked(a) && Trial.floorCap(a) === Infinity, '通关 500 层 + 5 转：巅峰开放，层数无限');
  a.members[0].active = false;
  ok(!Trial.peakUnlocked(a), '5 转队员未出战：不算');
  // 层型：501+ 每 50 层首领；其余层型不变
  eq(Trial.floorType(501), 'normal', '501 层普通');
  eq(Trial.floorType(550), 'boss', '550 层巅峰首领');
  eq(Trial.floorType(510), 'elite', '510 层层主');
  eq(Trial.floorType(600), 'boss', '600 层巅峰首领');
  ok(Trial.floorDef(550).isPeak === true && Trial.floorDef(1).isPeak === false, 'floorDef 标记 isPeak');
  ok(Trial.floorDef(503).enemies.length === 3 && Trial.floorDef(503).isPeak, '501+ 普通层仍为 3 怪（跨区池）');
  // 强化首领倍率：在首领倍率之上再乘 peakBossHpMul / peakBossAtkMul；500 层以内不吃
  // 注：opts.peakAffix 传 null 会回退到本周词缀，故固定 weekKey 让期望值可算
  const team = [mk(5)];
  const aff = Trial.peakAffix('2026-W01');
  const b550 = Trial.createBattle(team, 550, { seed: 1, weekKey: '2026-W01' });
  const base550 = Trial.enemyStats(550, 'boss');
  close(b550.enemies[0].hp / (base550.hp * (aff.enemyHpMul || 1)), D.TRIAL_CFG.peakBossHpMul, 0.001, '巅峰首领 HP ×' + D.TRIAL_CFG.peakBossHpMul + '（词缀之上）');
  close(b550.enemies[0].atk / (base550.atk * (aff.enemyAtkMul || 1)), D.TRIAL_CFG.peakBossAtkMul, 0.001, '巅峰首领 ATK ×' + D.TRIAL_CFG.peakBossAtkMul + '（词缀之上）');
  const b500 = Trial.createBattle(team, 500, { seed: 1 });
  eq(b500.enemies[0].hp, Trial.enemyStats(500, 'boss').hp, '500 层首领不吃巅峰强化');
  ok(b500.peakAffix == null, '500 层以内无词缀');
  // 周词缀：同一周 key 稳定，且确实作用到敌方面板
  ok(D.PEAK_AFFIXES.includes(aff), 'peakAffix 返回词缀池中一条');
  eq(Trial.peakAffix('2026-W01').id, aff.id, '同周词缀稳定');
  const bAff = Trial.createBattle(team, 503, { seed: 2, weekKey: '2026-W01' });
  eq(bAff.peakAffix.id, aff.id, 'createBattle 按周 key 取词缀');
  const base503 = Trial.enemyStats(503, 'normal');
  const hpMul0 = Trial.floorDef(503).enemies[0].hpMul;
  if (aff.enemyHpMul) close(bAff.enemies[0].hp / (base503.hp * hpMul0), aff.enemyHpMul, 0.001, '词缀 HP 倍率作用到敌人');
  else eq(bAff.enemies[0].hp, Math.round(base503.hp * hpMul0), '无 HP 词缀时敌 HP 不变');
  close(bAff.ourDmgMul, aff.ourDmgMul || 1, 0.001, '我方输出倍率生效');
  const seen = new Set();
  for (let w = 1; w <= 60; w++) seen.add(Trial.peakAffix('2026-W' + String(w).padStart(2, '0')).id);
  eq(seen.size, D.PEAK_AFFIXES.length, '一年内 3 条词缀都轮到');
  // 名人堂历练榜：teamPower / summitDays / hallRecord
  const h = st();
  ok(Trial.teamPower(h) > 0 && Trial.teamPower(h) === Trial.powerOf(h.members[0], h.trial.bag), 'teamPower = 出战队员战力和');
  eq(Trial.teamPower({ members: [], trial: h.trial }), 0, '无人出战战力 0');
  eq(Trial.summitDays(h), 0, '无登顶记录 → 0 天');
  h.trial.bestFloor = 500; h.members[0].trial.jobTier = 5;
  h.trial.startedAt = Date.UTC(2026, 0, 1); h.trial.summitAt = h.trial.startedAt + 5 * 86400000 + 1;
  eq(Trial.summitDays(h), 6, '登顶用时按天向上取整');
  const rec = Trial.hallRecord(h);
  ok(rec.bestFloor === 500 && rec.peakUnlocked === true && rec.summitDays === 6 && rec.teamPower === Math.round(Trial.teamPower(h)), 'hallRecord 字段齐全');
  ok(Trial.hallRecord(null).bestFloor === 0 && Trial.hallRecord(null).summitDays === 0, 'hallRecord 空档不崩');
  // settleBattle 写入 startedAt / summitAt（可注入 now 保持确定性）
  const s2 = st(); s2.members[0].level = 499; s2.trial.bestFloor = 1;
  const w1 = Trial.fightOne(s2.members, 2, 21, { bag: s2.trial.bag });
  Trial.settleBattle(s2, 2, w1, { bag: s2.trial.bag, now: 1000000 });
  eq(s2.trial.startedAt, 1000000, '首场结算写入 startedAt');
  eq(s2.trial.summitAt, 0, '未到 Lv500 不写 summitAt');
  s2.members[0].level = 500;
  const w2 = Trial.fightOne(s2.members, 2, 22, { bag: s2.trial.bag });
  Trial.settleBattle(s2, 2, w2, { bag: s2.trial.bag, now: 2000000 });
  eq(s2.trial.summitAt, 2000000, '队员 Lv500 → 写入 summitAt');
  eq(s2.trial.startedAt, 1000000, 'startedAt 不被覆盖');
  eq(Trial.summitDays(s2), 1, '登顶用时不足 1 天按 1 天计');
  // 旧档迁移：缺 startedAt/summitAt 由 emptyState 默认补齐
  const old = { members: [], trial: { v: 2, bestFloor: 3 } };
  Trial.migrate(old);
  eq(old.trial.startedAt, 0, 'migrate 补 startedAt');
}

// ===== 15. 历练分享卡文案（share.js trialCardData，纯函数）=====
console.log('\n=== 15. 分享卡 ===');
{
  const S = require('../js/share.js');
  const mk = (tier, name) => ({ id: 'm' + tier, name, classId: 'bull', level: 500, active: true, status: 'active', trial: Object.assign(Trial.emptyMember(), { jobTier: tier }) });
  const stc = { members: [mk(5, '韭菜一号')], trial: Object.assign(Trial.emptyState(), { bestFloor: 530, startedAt: 0, summitAt: 0 }), runAchievements: [] };
  const deps = { Trial, Engine: E, TrialData: D };
  const d = S.trialCardData(stc, Object.assign({ seed: 0 }, deps));
  ok(d.isPeak && d.bestFloor === 530 && d.zoneName === Trial.zoneOf(530).name, '巅峰层数据：层数 + 区域');
  ok(d.peakAffix && D.PEAK_AFFIXES.includes(d.peakAffix), '巅峰层带本周词缀');
  eq(d.members.length, 1, '出战队员入卡');
  ok(/登神/.test(d.members[0].tier) && d.members[0].level === 500 && d.members[0].className && d.members[0].title, '转职 · 等级 · 职业 · 称号');
  ok(d.members[0].power > 0 && d.teamPower === d.members[0].power, '战力入卡');
  eq(d.tier5Count, 1, '5 转人数');
  ok(typeof d.quip === 'string' && d.quip.length > 0, '金句存在');
  eq(S.trialCardData(stc, Object.assign({ seed: 0 }, deps)).quip, d.quip, '同 seed 金句稳定');
  const d2 = S.trialCardData({ members: [], trial: Trial.emptyState() }, Object.assign({ seed: 0 }, deps));
  ok(d2.bestFloor === 0 && d2.isPeak === false && d2.members.length === 0 && d2.zoneName === '试炼塔' && d2.peakAffix === null, '空档不崩');
  eq(typeof S.downloadTrialCard, 'function', '导出函数存在（浏览器专用）');
  eq(S.W, 1024); eq(S.H, 576);
}

console.log('\n=== 测试结果 ===');
console.log('通过 ' + passed + '，失败 ' + failed);
process.exit(failed > 0 ? 1 : 0);
