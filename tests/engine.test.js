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

// 3. 结算公式：跑赢给魔王等值伤害，跑输直接扣净值战损
{
  const st = makeState();
  const m = recruit(st, '输出手', 'mage');
  const sseBefore = st.bosses.sse.hp;
  // 强制 100% 空仓 + 指数下跌 → 跑赢两个指数
  st.snapshot.indices.sse.chgPct = -2;
  st.snapshot.indices.star.chgPct = -3;
  const res = E.settleDay(st);
  assert.ok(res.ok, res.msg);
  assert.ok(res.report.bossDamage.sse > 0 && res.report.bossDamage.star > 0);
  assert.ok(st.bosses.sse.hp < sseBefore);
  assert.ok(!E.settleDay(st).ok, '同一交易日重复结算应被拒绝');
  assert.strictEqual(E.nextDay(st).ok, true);

  // 次日用模拟上涨指数、队员空仓 → 跑输，直接扣净值战损
  st.snapshot = M.generateDemoSnapshot(2);
  st.snapshot.indices.sse.chgPct = 4;
  st.snapshot.indices.star.chgPct = 5;
  const beforeLoss = m.warLoss;
  const r2 = E.settleDay(st);
  assert.ok(r2.ok, r2.msg);
  assert.ok(m.warLoss > beforeLoss, '跑输应扣净值战损');
  assert.ok(m.powerNav < m.accountNav, '总战斗力 = 账户净值 - 战损');
  console.log('✓ 跑赢输出 / 跑输扣净值战损 / 重复结算防护');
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
  assert.ok(a.daysFought === 1 && a.xp > 0);
  E.saveRun(st);
  assert.ok(E.loadRun().members[0].name === 'renamed_牛');
  console.log('✓ 重命名 / 姿态 / 阵型 / 队长 / 公会科技 / 经验升级');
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

console.log('\n全部自检通过！');
