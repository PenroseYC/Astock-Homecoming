/* 打倒A股大魔王 · 启动入口与行情调度 */
(function (root) {
  'use strict';
  const E = root.BattleStock;
  const M = root.MarketSource;
  const UI = root.GameUI;
  let state = null;
  let pollTimer = null;

  function render() { UI.render(state); }

  function newRun(chapter) {
    const mode = M.getMode();
    state = E.createGame({ chapter: chapter || 1, mode });
    state.committed = false;
    E.clearRun();
    E.saveRun(state);
    selectedReset();
    UI.toast('第 ' + state.chapter + ' 周目开启！先招募你的第一位队员吧。');
    refreshSnapshot(false);
  }

  function selectedReset() { /* 由 UI 内部维护选中队员，渲染时自动回退 */ }

  async function refreshSnapshot(notify) {
    if (!state) return;
    try {
      const seq = state.mode === 'demo' ? state.settledCount : 0;
      const snap = await M.fetchSnapshot(seq);
      // 合并自定义股/已清仓自选股的实时行情（基础池 36 只已在快照内）
      try {
        if (!snap.stocks) snap.stocks = {};
        const need = new Set();
        for (const m of state.members || []) {
          for (const l of m.lots || []) if (!snap.stocks[l.code]) need.add(l.code);
        }
        for (const c of Object.keys(state.extraStocks || {})) {
          if (!snap.stocks[c]) need.add(c);
        }
        if (need.size && state.mode !== 'demo') {
          const qs = await M.fetchQuotes([...need]);
          if (qs && Object.keys(qs).length) Object.assign(snap.stocks, qs);
        }
      } catch (e) { /* 自选股行情失败不阻塞主流程 */ }
      state.snapshot = snap;
      state.mode = M.getMode();
      // 快照携带的健康信息写入 state，供 UI 展示
      state.quoteHealth = {
        provider: snap.provider || '', source: snap.source || '',
        snapshotAgeSec: snap.snapshotAgeSec, snapshotCached: snap.snapshotCached,
        quoteTime: snap.quoteTime || '', generatedAt: snap.generatedAt
      };
      UI.setError('');
      E.saveRun(state);
      render();
      UI.refreshNews();
      if (notify) UI.toast(snap.source === 'demo-simulated' ? '已刷新离线演示行情' : '已刷新实时行情 · ' + snap.tradeDate);
    } catch (err) {
      UI.setError(err.message || '行情获取失败');
      render();
      if (notify) UI.toast('行情代理未连接');
    }
  }

  function startPolling() {
    clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (state && state.mode === 'live' && document.getElementById('report-modal').classList.contains('hidden')) {
        refreshSnapshot(false);
      }
    }, 20000);
  }

  async function boot() {
    await E.hydrate(); // 先从服务端拉取权威存档（data/save.json），旧 localStorage 档自动迁移
    const saved = E.loadRun();
    if (saved) {
      state = saved;
      state.committed = false;
      M.setMode(state.mode || 'live');
      M.setBase(state.proxyBase || E.C.proxyBase + '/api');
      UI.toast('已恢复公会进度：第 ' + state.chapter + ' 周目 · 已结算 ' + state.settledCount + ' 日');
    } else {
      state = E.createGame({ chapter: 1, mode: M.getMode() });
      state.committed = false;
      E.saveRun(state);
    }
    E.syncCustomStocks(state); // 恢复自选股注册表（stockByCode 依赖）
    // 启动时顺带探测一次行情/快讯健康状态
    M.health().then(h => {
      state.health = h;
      UI.setHealth && UI.setHealth(h);
    }).catch(() => {});
    UI.init({
      getState: () => state,
      setState: s => { state = s; },
      onRender: render,
      onSnapshot: refreshSnapshot,
      onNewRun: newRun,
      onHotSectors: sectors => {
        const next = (state.mode === 'demo') ? [] : E.setHotSectors(state, sectors);
        if (JSON.stringify(state.hotSectors) !== JSON.stringify(next)) {
          state.hotSectors = next;
          E.saveRun(state);
        }
      }
    });
    render();
    refreshSnapshot(false);
    UI.refreshNews();
    startPolling();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof self !== 'undefined' ? self : this);
