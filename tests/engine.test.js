/* 真实A股版规则引擎自检：node tests/engine.test.js */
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

function makeState() {
  const st = E.createGame({ chapter: 1, mode: 'demo' });
  st.phase = 'trade';
  st.snapshot = M.generateDemoSnapshot(0);
  // A3：测试固定用经典双魔王，避免随机轮换影响断言
  st.activeBosses = ['sse', 'star'];
  st.bosses = {};
  st.sectorBossOfWeek = null; // 测试不启用板块魔王，避免额外 HP 扣血干扰断言
  st.sectorBosses = {};
  const hpScale = 1 + (st.chapter - 1) * C.bossHpGrowthPerChapter;
  D.BOSSES.filter(b => st.activeBosses.includes(b.id)).forEach(b => {
    const maxHp = Math.round(b.baseHp * hpScale * 10) / 10;
    st.bosses[b.id] = { hp: maxHp, maxHp };
  });
  return st;
}
function recruit(st, name, classId) {
  if (st.renown < C.recruitCost) st.renown += C.recruitCost * 3;
  const r = E.createMember(st, { name, classId });
  assert.ok(r.ok, r.msg);
  return r.member;
}

// 1. 招募 = 独立 100 万、净值 1.0000；花名册不限，出战最多 4 人
{
  const st = makeState();
  const names = ['牛铁蛋', '火球姐', '奶一口', '手滑贼', '猎庄人', '圣骑姐'];
  names.forEach((n, i) => recruit(st, n, D.CLASSES[i].id));
  assert.strictEqual(st.members.length, 6);
  assert.strictEqual(E.activeMembers(st).length, 4);
  assert.strictEqual(st.members[4].active, false);
  st.members.forEach(m => {
    assert.strictEqual(m.cash, C.capitalPerMember);
    assert.strictEqual(m.accountNav, 1);
    assert.strictEqual(m.powerNav, 1);
  });
  assert.strictEqual(E.toggleActive(st, st.members[4].id).ok, false, '第5人出战应被拒绝');
  assert.strictEqual(E.toggleActive(st, st.members[0].id).ok, true);
  assert.strictEqual(E.toggleActive(st, st.members[4].id).ok, true);
  console.log('✓ 独立账户、净值1=100万、花名册不限且最多4人出战');
}

// 2. 100股/手、手续费、T+1、卖出规则
{
  const st = makeState();
  const m = recruit(st, '测试员', 'bull');
  const code = '600519';
  const price = st.snapshot.stocks[code].price;
  const lots = 3;
  const amount = price * lots * C.lotSize;
  const fee = Math.max(C.commissionMin, Math.round(amount * C.commissionRate * 100) / 100);
  const r = E.tradeBuy(st, m.id, code, lots);
  assert.ok(r.ok, r.msg);
  assert.strictEqual(E.positionsOf(m).find(p => p.code === code).qty, 300);
  assert.strictEqual(m.cash, C.capitalPerMember - amount - fee);
  assert.strictEqual(E.sellableQty(st, m, code), 0, '当日买入应被 T+1 锁定');
  assert.ok(!E.tradeSell(st, m.id, code, 1).ok, '当日卖出应被拒绝');
  st.snapshot = M.generateDemoSnapshot(1);
  assert.strictEqual(E.sellableQty(st, m, code), 300);
  const sellR = E.tradeSell(st, m.id, code, 'all');
  assert.ok(sellR.ok, sellR.msg);
  assert.strictEqual(E.positionsOf(m).length, 0);
  assert.ok(m.cash > 0);
  console.log('✓ 100股/手、佣金、T+1 锁定与次日卖出');
}

// 3. 结算公式：团队超额 → BOSS 血量；团队跑输 → 每名队员 HP 扣血
{
  const st = makeState();
  const m = recruit(st, '输出手', 'mage');
  const sseBefore = st.bosses.sse.hp;
  // 空仓 + 指数下跌 → 团队涨幅 0%：上证 -2% → Δ=2pp → BOSS 扣 2×10000=2 万；科创 -3% → 3 万
  st.snapshot.indices.sse.chgPct = -2;
  st.snapshot.indices.star.chgPct = -3;
  const res = E.settleDay(st);
  assert.ok(res.ok, res.msg);
  // 基准 2 万（上证 Δ=2pp）× 旧版输出倍率（受击系数/队长/阵型/等级/职业…）→ 应 > 2 万
  const dmgSse = res.report.bossDamage.sse, dmgStar = res.report.bossDamage.star;
  assert.ok(dmgSse > 2 && dmgSse < 3.5, '上证 -2% 基准 2 万 × 倍率应 >2 万，实际 ' + dmgSse);
  assert.ok(dmgStar > dmgSse, '法师对科创 1.3 职业倍率 → 科创伤害应更高，实际 ' + dmgStar);
  assert.ok(Math.abs((sseBefore - st.bosses.sse.hp) - dmgSse) < 0.05);
  assert.ok(!E.settleDay(st).ok, '同一交易日重复结算应被拒绝');
  assert.strictEqual(E.nextDay(st).ok, true);

  // 次日指数大涨、团队空仓：上证 +4% / 科创 +5% → 每名队员 HP 按 |Δ|×100×承伤倍率扣血
  st.snapshot = M.generateDemoSnapshot(2);
  st.snapshot.indices.sse.chgPct = 4;
  st.snapshot.indices.star.chgPct = 5;
  const hpBefore = m.hp;
  const warBefore = m.warLoss;
  const r2 = E.settleDay(st);
  assert.ok(r2.ok, r2.msg);
  assert.strictEqual(m.warLoss, warBefore, '新规则跑输不再扣净值战损');
  const row2 = r2.report.rows[0];
  assert.ok(row2.hpLoss > 0 && row2.hpLoss < 900, '承伤倍率生效后应小于裸扣 900，实际 ' + row2.hpLoss);
  assert.strictEqual(m.hp, hpBefore - row2.hpLoss, '队员 HP 应扣 ' + row2.hpLoss);
  console.log('✓ 团队超额×旧倍率打 BOSS 血量 / 跑输按倍率扣队员 HP / 重复结算防护');
}

// 4. 清盘判定、圣光复活与重新募资
{
  const st = makeState();
  const m = recruit(st, '濒死者', 'bull');
  m.warLoss = 0.35;
  E.refreshNav(st, m);
  assert.ok(m.powerNav < C.liquidationNav);
  st.snapshot.indices.sse.chgPct = 3;
  st.snapshot.indices.star.chgPct = 3;
  const res = E.settleDay(st);
  assert.ok(res.ok, res.msg);
  assert.strictEqual(m.status, 'liquidated');
  st.phase = 'trade';
  st.settledDates = [];
  st.renown = 50;
  const rv = E.reviveMember(st, m.id);
  assert.ok(rv.ok, rv.msg);
  assert.strictEqual(m.powerNav, 1);
  assert.strictEqual(m.cash, C.capitalPerMember);
  assert.strictEqual(m.status, 'active');
  console.log('✓ 跌破 0.7000 清盘与重新募资');
}

// 5. 终局：双魔王归零 → victory；全员清盘/超时 → defeat
{
  const st = makeState();
  const m = recruit(st, '终结者', 'hunter');
  st.bosses.sse.hp = 0.05;
  st.bosses.star.hp = 0.05;
  st.snapshot.indices.sse.chgPct = -1;
  st.snapshot.indices.star.chgPct = -1;
  const r = E.settleDay(st);
  assert.ok(r.ok, r.msg);
  assert.strictEqual(st.phase, 'victory');
  assert.ok(st.runAchievements.includes('first_win'));

  const st2 = makeState();
  const m2 = recruit(st2, '速通者', 'bull');
  m2.warLoss = 0.35;
  st2.snapshot.indices.sse.chgPct = 5;
  st2.snapshot.indices.star.chgPct = 5;
  const r2 = E.settleDay(st2);
  assert.ok(r2.ok, r2.msg);
  assert.strictEqual(st2.phase, 'defeat', '全员清盘应判负');
  console.log('✓ 屠魔胜利与全员清盘判负');
}

// 6. 存档序列化
{
  const st = makeState();
  recruit(st, '存档员', 'hunter');
  E.saveRun(st);
  const loaded = E.loadRun();
  assert.ok(loaded, '存档读取失败');
  assert.strictEqual(loaded.members.length, 1);
  assert.strictEqual(loaded.members[0].name, '存档员');
  assert.strictEqual(loaded.bosses.sse.maxHp, st.bosses.sse.maxHp);
  console.log('✓ 存档读写');
}

// 7. 队员重命名、姿态、阵型、队长、公会科技
{
  const st = makeState();
  const a = recruit(st, '原代号', 'bull');
  const b = recruit(st, '二号位', 'mage');
  const rn = E.renameMember(st, a.id, '  renamed_牛  ');
  assert.ok(rn.ok, rn.msg);
  assert.strictEqual(a.name, 'renamed_牛');
  assert.ok(!E.renameMember(st, a.id, '   ').ok, '空代号应拒绝');
  assert.ok(E.setStance(st, a.id, 'defense').ok);
  assert.strictEqual(E.stanceById(a.stance).takenMul, 0.75);
  assert.ok(E.setFormation(st, 'spear').ok);
  assert.ok(E.setCaptain(st, b.id).ok);
  assert.strictEqual(st.captainId, b.id);
  st.renown = 100;
  assert.ok(E.upgradeTech(st, 'research').ok);
  assert.strictEqual(st.techs.research, 1);
  assert.strictEqual(E.techCost('research', 1), 22);
  const r = E.settleDay(st);
  assert.ok(r.ok, r.msg);
  assert.strictEqual(r.report.formation, 'spear');
  assert.ok(r.report.synergies.length >= 2, '应激活阵型/队长等羁绊');
  assert.ok(a.daysFought === 1 && a.xp === 0, 'Phase 0: 结算不再发经验，等级/经验由历练系统驱动');
  E.saveRun(st);
  assert.ok(E.loadRun().members[0].name === 'renamed_牛');
  console.log('✓ 重命名 / 姿态 / 阵型 / 队长 / 公会科技（结算不再发经验）');
}

// 8. 组合查看器：持仓合并、板块暴露、交易流水、CSV、收益曲线
{
  const st = makeState();
  const m1 = recruit(st, '甲', 'mage');
  const m2 = recruit(st, '乙', 'priest');
  assert.ok(E.tradeBuy(st, m1.id, '688981', 10).ok);
  assert.ok(E.tradeBuy(st, m2.id, '688981', 5).ok);
  assert.ok(E.tradeBuy(st, m2.id, '600900', 10).ok);
  assert.strictEqual(st.trades.length, 3);
  const an = E.portfolioAnalytics(st);
  assert.strictEqual(an.holdings.find(h => h.code === '688981').qty, 1500);
  assert.ok(an.sectors.some(s => s.sector === '芯片' && s.pct > 0));
  assert.ok(an.totalFees > 0 && an.tradesCount === 3);
  assert.ok(an.curve.length === 1);
  assert.ok(E.exportCSV(st, 'holdings').includes('688981'));
  assert.ok(E.exportCSV(st, 'trades').includes('买入'));
  E.setHotSectors(st, ['芯片', '非法板块']);
  assert.deepStrictEqual(st.hotSectors, ['芯片']);
  console.log('✓ 组合总览分析 / 跨队员合并持仓 / 交易流水 / CSV 导出 / 热点板块');
}

// 9. 旧存档兼容迁移 + 交易手续费科技折扣
{
  const legacy = makeState();
  const m = recruit(legacy, '老存档', 'hunter');
  delete legacy.formation; delete legacy.techs; delete legacy.trades; delete m.level;
  E.saveRun(legacy);
  const loaded = E.loadRun();
  assert.strictEqual(loaded.formation, 'balanced');
  assert.strictEqual(loaded.members[0].level, 1);
  assert.ok(Array.isArray(loaded.trades));
  const amount = loaded.snapshot.stocks['600519'].price * C.lotSize;
  const feeBefore = E.buyFee(amount, 1);
  loaded.techs.channel = 2;
  assert.ok(E.buyFee(amount, 0.76) < feeBefore);
  assert.ok(E.tradeBuy(loaded, m.id, '600519', 1).ok);
  assert.ok(loaded.trades[0].fee < feeBefore);
  console.log('✓ 旧存档自动迁移 / 交易通道手续费折扣');
}

// 10. 风控提醒、绩效归因、快照导入导出
{
  const st = makeState();
  const m = recruit(st, '风险员', 'mage');
  // 买入一只股票制造持仓集中
  assert.ok(E.tradeBuy(st, m.id, '688981', 20).ok);
  const alerts = E.riskAlerts(st);
  assert.ok(Array.isArray(alerts), 'riskAlerts 应返回数组');
  // 快照导出/导入
  const json = E.exportSnapshot(st);
  const imported = E.importSnapshot(json);
  assert.ok(imported.ok, imported.msg);
  assert.strictEqual(imported.state.members.length, st.members.length);
  // 坏档保护
  assert.ok(!E.importSnapshot('{"app":"other"}').ok);
  assert.ok(!E.importSnapshot('not json').ok);
  console.log('✓ 风控提醒 / 绩效归因 / 快照导入导出 / 坏档保护');
}

// 11. 绩效归因
{
  const st = makeState();
  const m = recruit(st, '归因员', 'hunter');
  st.snapshot.indices.sse.chgPct = -1;
  st.snapshot.indices.star.chgPct = -1;
  const r = E.settleDay(st);
  assert.ok(r.ok, r.msg);
  const attr = E.attributionAnalytics(st);
  assert.ok(Array.isArray(attr));
  if (attr.length) {
    assert.ok(attr[0].benchmark === '上证指数' || attr[0].benchmark === '科创50');
    assert.ok(typeof attr[0].excess === 'number');
  }
  console.log('✓ 绩效归因（账户涨幅 vs 指数基准）');
}

// ===== A2 鉴宝标记（展示乘区）与新战斗规则兼容 =====
{
  function mkGame(withBonus) {
    const st = E.createGame({ chapter: 1, mode: 'demo' });
    st.phase = 'trade';
    st.snapshot = {
      source: 'demo', tradeDate: 'T1',
      indices: {
        sse: { code: '1', name: '上证', price: 3300, chgPct: 3, prevClose: 3200 },
        star: { code: '2', name: '科创', price: 980, chgPct: 4, prevClose: 950 }
      },
      stocks: {
        '600519': { code: '600519', name: '茅台', price: 1500, chgPct: 0, prevClose: 1500 },
        '600036': { code: '600036', name: '招行', price: 38, chgPct: 0, prevClose: 38 }
      },
      status: {}
    };
    st.renown = 100;
    st.activeBosses = ['sse', 'star'];
    st.bosses = {};
    st.sectorBossOfWeek = null;
    st.sectorBosses = {};
    const hpScale = 1 + (st.chapter - 1) * C.bossHpGrowthPerChapter;
    D.BOSSES.filter(b => st.activeBosses.includes(b.id)).forEach(b => {
      const maxHp = Math.round(b.baseHp * hpScale * 10) / 10;
      st.bosses[b.id] = { hp: maxHp, maxHp };
    });
    const r = E.createMember(st, { name: withBonus ? '鉴宝测试' : '基线', classId: 'bull' });
    const m = r.member; m.active = true;
    if (withBonus) {
      E.tradeBuy(st, m.id, '600519', 3, { blessing: true, grade: 'D' });
      E.tradeBuy(st, m.id, '600036', 1);
    } else {
      E.tradeBuy(st, m.id, '600519', 3);
      E.tradeBuy(st, m.id, '600036', 1);
    }
    E.refreshNav(st, m);
    return { st, m };
  }
  const a = mkGame(true), b = mkGame(false);
  const r1 = E.settleDay(a.st), r2 = E.settleDay(b.st);
  assert.ok(r1.ok && r2.ok, '结算成功');
  const row1 = r1.report.rows[0], row2 = r2.report.rows[0];
  // 鉴宝标记在展示乘区中
  assert.ok(row1.mults.dmg > row2.mults.dmg, '抄底加持提升输出乘区');
  assert.ok(row1.mults.taken > row2.mults.taken, 'D级衰减提升承伤乘区');
  // v2.2 旧倍率全部恢复：D 级承伤更高，且红线 ≤ 基线×1.15
  assert.ok(row1.memberTaken > 0, '跑输场景产生 HP 扣血');
  assert.ok(row1.memberTaken > row2.memberTaken, 'A2 D级持仓承伤增加：加成=' + row1.memberTaken + ' 基线=' + row2.memberTaken);
  assert.ok(row1.memberTaken <= row2.memberTaken * 1.15 + 1, 'A2 承伤惩罚 ≤ 基线×1.15');
  // 新基数生效：每名队员 HP 扣血 < 裸扣（|Δ|×100 之和 ≈ 702），防御倍率把伤害压低
  const naked = Math.round(-(row1.investRet - 0.03) * 100 * 100) + Math.round(-(row1.investRet - 0.04) * 100 * 100);
  assert.ok(row2.memberTaken > 0 && row2.memberTaken < naked, '防御倍率生效：实际 ' + row2.memberTaken + ' < 裸扣 ' + naked);
  console.log('✓ 鉴宝联动机制恢复（抄底+输出 / D级+承伤），新基数叠加旧倍率');
}

// ===== v2.2 每 14 个交易日自动回满血 =====
{
  const st = makeState();
  const m = recruit(st, '回血员', 'bull');
  m.hp = 100;
  st.totalSettledDays = 13; // 跨周目累计交易日：下一次结算即满 14 天
  st.settledCount = 0;
  st.settledDates = [];
  st.snapshot = M.generateDemoSnapshot(4);
  st.snapshot.indices.sse.chgPct = -1;
  st.snapshot.indices.star.chgPct = -1;
  const r = E.settleDay(st);
  assert.ok(r.ok, r.msg);
  assert.strictEqual(st.totalSettledDays, 14);
  assert.strictEqual(m.hp, C.memberMaxHp, '第 14 个交易日结算后应自动回满血，实际 ' + m.hp);
  assert.ok(r.report.lines.some(l => l.includes('季度休整')), '战报应提示季度休整回满血');
  // 非 14 倍数日不回满
  E.nextDay(st);
  st.snapshot = M.generateDemoSnapshot(5);
  st.snapshot.indices.sse.chgPct = 1;
  st.snapshot.indices.star.chgPct = 1;
  m.hp = 500;
  const r2 = E.settleDay(st);
  assert.ok(r2.ok, r2.msg);
  assert.strictEqual(st.totalSettledDays, 15);
  assert.ok(m.hp < C.memberMaxHp, '第 15 日不应自动回满');
  console.log('✓ 每 14 个交易日自动回满血（跨周目累计，非倍数日不触发）');
}

// ===== v2.2 每日登录声望 =====
{
  const st = makeState();
  st.renown = 7;
  const r1 = E.claimDailyLogin(st, '2026-12-30T08:00:00');
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.days, 1);
  assert.strictEqual(r1.amount, 30);
  assert.strictEqual(st.renown, 37);
  const r2 = E.claimDailyLogin(st, '2026-12-30T23:00:00');
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(st.renown, 37);
  const r3 = E.claimDailyLogin(st, '2027-01-02T09:00:00'); // 漏登 2 天 → 累计 3 天 × 30 = 90
  assert.strictEqual(r3.ok, true);
  assert.strictEqual(r3.days, 3);
  assert.strictEqual(r3.amount, 90);
  assert.strictEqual(st.renown, 127);
  const r4 = E.claimDailyLogin(st, '2027-03-10T09:00:00'); // 超过 30 天上限 → 900
  assert.strictEqual(r4.amount, 900);
  assert.strictEqual(r4.days, 30);
  console.log('✓ 每日登录声望：+30 / 当天不重复 / 漏登累计(上限30天)');
}

// ===== v2.2 旧存档 BOSS 血量按新基数等比缩放 + 队员 hp 迁移 =====
{
  const st = makeState();
  const m = recruit(st, '老队员', 'bull');
  st.bosses.sse = { hp: 29, maxHp: 58 }; // 旧基数 58 万，剩余 50%
  st.bosses.star = { hp: 0, maxHp: 55 };
  delete m.hp;
  E.migrateState(st);
  const sseBase = D.BOSSES.find(b => b.id === 'sse').baseHp;
  assert.ok(Math.abs(st.bosses.sse.maxHp - sseBase) < 0.05, 'BOSS 血量按新基数缩放');
  assert.ok(Math.abs(st.bosses.sse.hp - st.bosses.sse.maxHp * 0.5) < 0.05, '保留剩余血量比例');
  assert.strictEqual(st.bosses.star.hp, 0);
  assert.strictEqual(m.hp, C.memberMaxHp, '老队员补满 HP');
  console.log('✓ 旧存档迁移：BOSS 血量重标定 + 队员 HP 补齐');
}
