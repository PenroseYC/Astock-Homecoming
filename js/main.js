/* Astock-Homecoming · 启动入口与行情调度 */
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
    const prevLogin = (state && state.lastLoginDate) || E.localDateKey(new Date());
    const prevTotalDays = (state && state.totalSettledDays) || 0;
    // v4.0.0 历练系统：跨周目继承队员与历练进度（Trial.carryOverRoster，§7.6）
    const prev = state;
    state = E.createGame({ chapter: chapter || 1, mode });
    state.lastLoginDate = prevLogin; // 重开周目不重复发放当日登录声望
    state.totalSettledDays = prevTotalDays; // 累计交易日跨周目保留（每 14 天全员回满血）
    if (prev && prev.members && prev.members.length && root.TrialEngine) {
      root.TrialEngine.carryOverRoster(prev, state, {
        emptyAutoPilot: () => (root.AutoPilot && root.AutoPilot.emptyAutoPilot
          ? root.AutoPilot.emptyAutoPilot() : { enabled: false })
      });
    }
    state.committed = false;
    E.clearRun();
    E.saveRun(state);
    selectedReset();
    UI.toast('第 ' + state.chapter + ' 周目开启！队员与历练进度已继承。');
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

  // v3.0.1 稳定性兜底：捕获所有异步静默失败（委托链/轮询/行情等任何未处理 rejection）
  // 与同步脚本错误，统一 console 留痕并节流 toast 提示，避免「点了没反应」无从排查。
  let lastErrToastText = '';
  let lastErrToastAt = 0;
  function reportFatal(kind, text) {
    console.error('[' + kind + ']', text);
    const now = Date.now();
    if (now - lastErrToastAt < 3000 && text === lastErrToastText) return; // 同一错误 3s 内不重复打扰
    lastErrToastText = text;
    lastErrToastAt = now;
    try { UI.toast('⚠️ 操作异常：' + String(text).slice(0, 80)); } catch (e) { /* UI 未就绪时静默 */ }
  }
  window.addEventListener('unhandledrejection', ev => {
    const r = ev.reason || {};
    // 行情代理未连接这类预期内错误由 UI.setError 呈现，不重复弹 toast
    if (r && r.connectionError) return;
    reportFatal('Promise', (r && r.message) || String(r));
  });
  window.addEventListener('error', ev => {
    // 过滤资源加载失败（图片/脚本 404 等由对应 UI 状态呈现）
    if (ev.target && ev.target !== window && (ev.target.src || ev.target.href)) return;
    reportFatal('Script', ev.message || '未知脚本错误');
  }, true);

  async function boot() {
    await E.hydrate(); // 先从服务端拉取权威存档（data/save.json），旧 localStorage 档自动迁移
    const saved = E.loadRun();
    if (saved) {
      state = saved;
      state.committed = false;
      M.setMode(state.mode || 'live');
      // API 基址：localStorage 显式覆盖 > 同源 /api（页面由 server.py 托管，无论端口）
      // 仅 file:// 直开时回退存档/默认代理地址，避免存档里的旧端口把请求带到错误的进程
      const apiOverride = (typeof localStorage !== 'undefined' && localStorage.getItem('battlestock_api')) || '';
      if (apiOverride) M.setBase(apiOverride);
      else if (location.protocol.startsWith('http')) M.setBase(location.origin + '/api');
      else M.setBase(state.proxyBase || E.C.proxyBase + '/api');
      UI.toast('已恢复公会进度：第 ' + state.chapter + ' 周目 · 已结算 ' + state.settledCount + ' 日');
    } else {
      state = E.createGame({ chapter: 1, mode: M.getMode() });
      state.committed = false;
      E.saveRun(state);
    }
    E.syncCustomStocks(state); // 恢复自选股注册表（stockByCode 依赖）
    // v2.2 每日登录赠送声望（30 × 累计天数，每天仅首次发放）；v2.8 升级为弹窗
    const loginGift = E.claimDailyLogin(state);
    if (loginGift.ok) {
      E.saveRun(state);
      UI.showLoginGift(loginGift, state);
    }
    // v2.1 股票池扩容：启动时拉沪深300名单并入 state.universe（随存档持久化，下次秒开）
    M.fetchUniverse().then(res => {
      if (res.items && res.items.length) {
        const map = {};
        for (const s of res.items) map[s.code] = s;
        state.universe = map;
        // v3.0.2 存档瘦身不再持久化 universe；异步重建后必须重新注册进
        // CUSTOM_STOCKS，否则 stockByCode 对沪深300成分返回 null —— 军师持仓表渲染
        // 崩溃、专精/套装/板块封顶失效、手动买卖被拒（v3.0.2 引入的回归）
        E.syncCustomStocks(state);
        E.saveRun(state);
        console.log('股票池扩容：沪深300 ' + res.items.length + ' 只已并入');
        render();
      }
    }).catch(() => { /* 名单拉取失败不影响主流程 */ });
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

    // v4.0.0-alpha 历练系统：初始化 TrialUI（独立面板，不进三栏）
    if (root.TrialUI) {
      root.TrialUI.init({
        getState: () => state,
        onChange: () => { E.saveRun(state); },
        sfx: name => { if (root.GameSFX) root.GameSFX.play(name); },
        toast: msg => UI.toast(msg)
      });
      root.TrialUI.bindTopbar();
    }

    // S4 PWA：注册 Service Worker（仅 http/https 环境）
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.register('./sw.js').catch(() => {});
      // 新版本 SW 接管后自动刷新一次，让页面用上最新脚本（首次访问不刷新）
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloaded || !hadController) return;
        reloaded = true;
        location.reload();
      });
    }
    render();
    refreshSnapshot(false);
    UI.refreshNews();
    startPolling();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof self !== 'undefined' ? self : this);
