/* Astock-Homecoming · i18n 国际化（v1.3 S3）
 * js/i18n.js：T(key) 字典 + data-i18n 属性静态文本替换。
 * 语言切换存 localStorage('battlestock_lang')，默认 zh。
 * 浏览器全局 root.GameI18n；Node require 可用。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GameI18n = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DICT = {
    zh: {
      // 顶栏
      'title': 'Astock-Homecoming',
      'subtitle': '回本之家 · 每人独立 100 万 · 净值即战斗力 · 跑赢指数就输出，跑输就被锤',
      'hud.day': '已结算 {n} / {max} 交易日',
      'hud.renown': '声望 {n}',
      'hud.capital': '花名册资产 {v}',
      'hud.chapter': '第 {n} 周目',
      'hud.mode.live': '实时行情',
      'hud.mode.demo': '离线演示',
      'btn.portfolio': '📊 组合总览',
      'btn.codex': '📖 玩法与设定',
      'btn.new': '🔄 新开周目',
      // 面板标题
      'panel.bosses': '⚔️ K线黑山 · 双魔王',
      'panel.roster': '🛡️ 回本之家 · 队员花名册',
      'panel.trade': '📈 队员专属交易台',
      'panel.maxActive': '最多 4 人出战',
      // 按钮
      'btn.recruit': '＋ 招募队员（{cost} 声望）',
      'btn.settle': '⚔️ 收盘结算 · 开打！',
      'btn.refresh': '🔄 刷新行情',
      'btn.toggleMode': '切换演示/实时',
      'btn.auto': '✨ 一键配仓',
      'btn.buy': '买入',
      'btn.sell1': '卖1手',
      'btn.sellHalf': '半仓',
      'btn.sellAll': '全卖',
      'btn.showKline': '📈',
      'btn.appraise': '🔍',
      'btn.share': '📸 生成分享卡 PNG',
      'btn.nextDay': '进入下一交易日 →',
      'btn.newRun': '开启第 {n} 周目 →',
      'btn.restart': '重打本周目 ↺',
      // 阶段
      'phase.roster': '招募与编队',
      'phase.trade': '交易进行中',
      'phase.report': '战报结算',
      'phase.victory': '屠魔成功',
      'phase.defeat': '挑战失败',
      // 空状态
      'empty.roster': '公会还没有队员！先招募第 1 名队员：他将自带净值 1.0000（映射 100 万），由你亲自为他选股建仓。',
      'empty.trade': '从左侧花名册点击一名队员，进入他的专属交易台。每名队员独立持有 100 万，单独组织持仓。',
      'empty.positions': '尚未建仓。现金 100 万待命；空仓在指数下跌日也能跑赢并造成输出。',
      // 快讯
      'news.flash': '⚡ 快讯',
      'news.news': '📰 要闻',
      'news.search': '🔍 搜索',
      'news.placeholder': '搜索关键词…',
      'news.more': '加载更多',
      // 成就
      'ach.first_win': '屠魔勇士',
      'ach.no_liq': '一个都不能少',
      'ach.big_hit': '一记重拳',
      'ach.cash_attack': '空仓苟王',
      'ach.crit_master': '手滑大师',
      'ach.moon': '一日涨停梦',
      'ach.recruiter': '公会HR',
      'ach.chapter2': '再战黑山',
      'ach.veteran': '十年老兵',
      'ach.formation': '排兵布阵',
      'ach.tech_up': '公会基建',
      'ach.hot_hit': '追热点的人',
      'ach.streak3': '三连阳',
      'ach.diversified': '不把鸡蛋放一篮',
      'ach.captain_win': '团长带队',
      'ach.talent_master': '专精满点',
      'ach.level_max': '满级股神',
      'ach.trader_50': '千股斩',
      'ach.appraiser_10': '鉴宝宗师',
      'ach.dip_hunter': '抄底猎手',
      'ach.wind_rider': '驭风者',
      'ach.four_bosses': '四面楚歌',
      'ach.iron_chicken': '铁公鸡',
      'ach.level_100': '百战老兵',
      'ach.level_300': '三百年道行',
      'ach.rich_10m': '千万身家',
      'ach.streak_7': '七连阳',
      // 设置
      'set.language': '语言 / Language',
      'set.muted': '音效静音',
      'set.demo': '离线演示模式',
      // 战报
      'report.title.win': '🏆 屠魔成功！A股大魔王倒下了',
      'report.title.lose': '☠️ 本场挑战失败',
      'report.title.day': '⚔️ {date} · 收盘战报',
      'report.memberDetail': '📊 出战队员战斗明细 · {date}',
      'report.synergy': '🧩 本日阵型与羁绊加成',
      'report.log': '🗣️ 公会频道战报',
      'report.record': '📜 公会战绩碑',
      'report.achieve': '🏅 本场解锁成就',
      'report.share': '📸 生成分享卡',
      // 鉴宝
      'appraise.title': '🔍 {name} {code} 鉴宝报告',
      'appraise.grade': '综合评级',
      'appraise.advice': '建议姿态',
      // 雷达
      'radar.title': '📡 战术雷达',
      'radar.rsi': '狂暴值',
      'radar.macd': '能量符文',
      'radar.adx': '战场风向',
      'radar.boll': '结界范围',
      'radar.atr': '风险烈度',
      'radar.vol': '兵力集结',
      // 侦察
      'scout.title': '🔭 公会侦察兵',
      'scout.btn': '🔭 侦察（{cost}声望）',
      'scout.scanning': '🔭 正在扫描全市场矿脉…',
      'scout.empty': '今日暂无矿脉，换个时间再来。',
      'scout.hint': '点击下方按钮扫描全市场，寻找金叉+放量+破轨三重信号。',
      // 军师
      'strategist.title': '🧠 AI 军师',
      'strategist.equip': '装备 1 张策略卡',
      'strategist.unequip': '卸下',
      'strategist.note': '军师将用该策略模拟此股历史走势，结算时对比「vs 军师」列',
      // 页脚
      'footer': '使用真实 A 股公开行情（需运行本地代理 python server.py），可切换离线模拟演示。行情可能有延迟，仅供游戏娱乐，不构成任何投资建议。'
    },
    en: {
      'title': 'BattleStock: Beat the A-Share Demon Kings',
      'subtitle': 'Guild Hall · Each member has ¥1M · NAV = Combat Power · Beat the index to deal damage',
      'hud.day': 'Settled {n} / {max} trading days',
      'hud.renown': 'Renown {n}',
      'hud.capital': 'Guild Assets {v}',
      'hud.chapter': 'Chapter {n}',
      'hud.mode.live': 'Live Market',
      'hud.mode.demo': 'Offline Demo',
      'btn.portfolio': '📊 Portfolio',
      'btn.codex': '📖 Codex',
      'btn.new': '🔄 New Run',
      'panel.bosses': '⚔️ K-Line Black Mountain · Bosses',
      'panel.roster': '🛡️ Guild Hall · Roster',
      'panel.trade': '📈 Member Trading Desk',
      'panel.maxActive': 'Max 4 active',
      'btn.recruit': '＋ Recruit ({cost} Renown)',
      'btn.settle': '⚔️ Settle & Battle!',
      'btn.refresh': '🔄 Refresh',
      'btn.toggleMode': 'Toggle Demo/Live',
      'btn.auto': '✨ Auto-Allocate',
      'btn.buy': 'Buy',
      'btn.sell1': 'Sell 1',
      'btn.sellHalf': 'Half',
      'btn.sellAll': 'All',
      'btn.showKline': '📈',
      'btn.appraise': '🔍',
      'btn.share': '📸 Share Card PNG',
      'btn.nextDay': 'Next Trading Day →',
      'btn.newRun': 'Start Chapter {n} →',
      'btn.restart': 'Retry ↺',
      'phase.roster': 'Recruit & Formation',
      'phase.trade': 'Trading',
      'phase.report': 'Battle Report',
      'phase.victory': 'Victory!',
      'phase.defeat': 'Defeat',
      'empty.roster': 'No members yet! Recruit your first member: they get NAV 1.0000 (¥1M) to manage independently.',
      'empty.trade': 'Click a member in the roster to open their trading desk. Each has ¥1M independently.',
      'empty.positions': 'No positions yet. ¥1M cash idle; empty positions beat falling indices.',
      'news.flash': '⚡ Flash',
      'news.news': '📰 News',
      'news.search': '🔍 Search',
      'news.placeholder': 'Search keyword…',
      'news.more': 'Load more',
      'ach.first_win': 'Demon Slayer',
      'ach.no_liq': 'None Left Behind',
      'ach.big_hit': 'One Heavy Punch',
      'ach.cash_attack': 'Cash Hoarder',
      'ach.crit_master': 'Slip Master',
      'ach.moon': 'Limit-Up Dream',
      'ach.recruiter': 'Guild HR',
      'ach.chapter2': 'Round 2',
      'ach.veteran': 'Veteran',
      'ach.formation': 'Formation Master',
      'ach.tech_up': 'Guild Tech',
      'ach.hot_hit': 'Hot Topic Hunter',
      'ach.streak3': 'Three Wins',
      'ach.diversified': 'Diversified',
      'ach.captain_win': 'Captain\'s Lead',
      'ach.talent_master': 'Talent Master',
      'ach.level_max': 'Max Level',
      'ach.trader_50': '50 Stocks Traded',
      'ach.appraiser_10': 'Appraisal Master',
      'ach.dip_hunter': 'Dip Hunter',
      'ach.wind_rider': 'Wind Rider',
      'ach.four_bosses': 'Four Directions',
      'ach.iron_chicken': 'Iron Chicken',
      'ach.level_100': 'Century Veteran',
      'ach.level_300': '300-Level Sage',
      'ach.rich_10m': 'Ten Million',
      'ach.streak_7': 'Seven Wins',
      'set.language': 'Language / 语言',
      'set.muted': 'Mute SFX',
      'set.demo': 'Offline Demo',
      'report.title.win': '🏆 Victory! Demon Kings Defeated',
      'report.title.lose': '☠️ Challenge Failed',
      'report.title.day': '⚔️ {date} · Battle Report',
      'report.memberDetail': '📊 Member Battle Details · {date}',
      'report.synergy': '🧩 Formation & Synergy Bonuses',
      'report.log': '🗣️ Guild Channel Report',
      'report.record': '📜 Guild Records',
      'report.achieve': '🏅 Achievements Unlocked',
      'report.share': '📸 Share Card',
      'appraise.title': '🔍 {name} {code} Appraisal',
      'appraise.grade': 'Overall Grade',
      'appraise.advice': 'Suggested Stance',
      'radar.title': '📡 Tactical Radar',
      'radar.rsi': 'Frenzy',
      'radar.macd': 'Runes',
      'radar.adx': 'Wind Direction',
      'radar.boll': 'Barrier Range',
      'radar.atr': 'Risk Level',
      'radar.vol': 'Troop Build-up',
      'scout.title': '🔭 Guild Scout',
      'scout.btn': '🔭 Scout ({cost} Renown)',
      'scout.scanning': '🔭 Scanning market…',
      'scout.empty': 'No veins found today. Try again later.',
      'scout.hint': 'Click to scan the market for golden-cross + volume + breakout signals.',
      'strategist.title': '🧠 AI Strategist',
      'strategist.equip': 'Equip 1 strategy card',
      'strategist.unequip': 'Unequip',
      'strategist.note': 'Strategist simulates this stock\'s history; compare "vs Strategist" at settlement.',
      'footer': 'Uses real A-share public market data (requires local proxy: python server.py). Data may be delayed. For entertainment only, not investment advice.'
    }
  };

  let lang = 'zh';
  try {
    const saved = (typeof localStorage !== 'undefined') && localStorage.getItem('battlestock_lang');
    if (saved === 'en' || saved === 'zh') lang = saved;
  } catch (e) {}

  function T(key, params) {
    const dict = DICT[lang] || DICT.zh;
    let s = dict[key] || DICT.zh[key] || key;
    if (params) {
      Object.keys(params).forEach(k => { s = s.replace('{' + k + '}', params[k]); });
    }
    return s;
  }

  function setLang(l) {
    lang = (l === 'en') ? 'en' : 'zh';
    try { localStorage.setItem('battlestock_lang', lang); } catch (e) {}
    return lang;
  }
  function getLang() { return lang; }

  // 静态文本替换：data-i18n="key" → T(key)；data-i18n-params='{"n":5}'
  function applyStatic(rootEl) {
    const el = rootEl || document;
    el.querySelectorAll('[data-i18n]').forEach(node => {
      const key = node.getAttribute('data-i18n');
      const paramsStr = node.getAttribute('data-i18n-params');
      let params = null;
      if (paramsStr) { try { params = JSON.parse(paramsStr); } catch (e) {} }
      node.textContent = T(key, params);
    });
  }

  return { T, setLang, getLang, applyStatic, DICT };
});
