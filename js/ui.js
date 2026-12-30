/* 打倒A股大魔王 · 真实A股版界面 */
(function (root) {
  'use strict';

  const E = root.BattleStock;
  const M = root.MarketSource;
  const D = E.D;
  const C = E.C;

  let ctx = null;
  let selectedMemberId = null;
  let stockKeyword = '';
  let stockSector = '';
  let toastTimer = null;
  let lastError = '';
  let newsFeed = null;
  let newsError = '';
  let newsKind = 'flash';
  let newsKeyword = '';
  let newsLoading = false;
  let healthInfo = null;
  let curveView = 'power'; // power | account | sse | star
  let curveMemberId = null;
  let marketSearch = null;      // {q, loading, items, error, demo}
  let tradeSearchTimer = null;  // 输入防抖：避免每个按键/拼音组字都重绘面板
  let imeComposing = false;     // 中文输入法组字期间禁止重绘，否则 IME 会被掐断
  let pendingRenderState = null; // 组字期间暂存待渲染状态，结束后补渲染
  let lastMarketSig = null;      // 上次行情签名：仅在价格真正变化时触发反应动画

  // ===== 行情反应系统：涨跌分档动画 + 台词气泡 =====
  const QUIPS = {
    member: {
      up1: ['小赚，稳住节奏～', '红了红了！', '今天有肉吃 🍖', '这波稳了'],
      up2: ['起飞！✈️', '这波操作可以！', '账户在发光 ✨', '按捺不住了！'],
      up3: ['封神之战！🔥', '涨停预定！！', '魔王看了都沉默 💥', '全仓就是爽！'],
      down1: ['微跌，问题不大…', '就当交学费', '小幅回调而已', '心平气和…'],
      down2: ['有点疼…🩹', '止损纪律呢？！', '扛住啊兄弟！', '魔王太狠了'],
      down3: ['魔王饶命！🩸', '别清盘别清盘！', '这就是A股吗…😭', '我要回本！']
    },
    boss: {
      hurt1: ['哼，有点意思。', '皮痒了？', '就这点本事？'],
      hurt2: ['护盾在颤动！！', '可恶的散户…', '住手！'],
      hurt3: ['不可能！！我的K线！！', '护盾要碎了！！💥', '这是何等妖孽！！'],
      smug1: ['韭菜们，营业时间到了。', '今天行情听我的。', '均值回归，懂？'],
      smug2: ['绝望了吗？哈哈哈！', '跌了才好收割 🩸', '跪下吧！'],
      smug3: ['统统清盘！！☠️', 'K线黑山容不下反抗者！', '这就是绝望的滋味！']
    }
  };
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function pickTier(v) {
    return v >= 5 ? 3 : v >= 3 ? 2 : v >= 1 ? 1 : v <= -5 ? -3 : v <= -3 ? -2 : v <= -1 ? -1 : 0;
  }
  function memberDayChgPct(state, m) {
    const base = (m.prevAccountNav || 1) * C.capitalPerMember;
    return base ? (E.accountValue(state, m) / base - 1) * 100 : 0;
  }
  function marketSig(state) {
    const snap = state.snapshot;
    if (!snap) return null;
    const parts = [snap.tradeDate];
    for (const k of ['sse', 'star']) {
      const i = snap.indices && snap.indices[k];
      parts.push(k + ':' + (i ? i.chgPct : '-'));
    }
    const codes = Object.keys(snap.stocks || {}).sort();
    for (const c of codes) parts.push(c + ':' + snap.stocks[c].price);
    return parts.join('|');
  }
  function showBubble(host, text, chg) {
    if (!host || !text) return;
    const b = document.createElement('div');
    b.className = 'speech-bubble ' + (chg >= 0 ? 'good' : 'bad');
    b.textContent = text;
    host.appendChild(b);
    setTimeout(() => b.classList.add('hide'), 2600);
    setTimeout(() => b.remove(), 3100);
  }
  function injectFX(el, kind, durMs) {
    const html = root.GameFX ? root.GameFX.overlay(kind) : '';
    if (!html) return;
    el.insertAdjacentHTML('beforeend', html);
    setTimeout(() => { el.querySelectorAll('.fx-layer').forEach(x => x.remove()); }, durMs || 3400);
  }
  const REACT_CLASSES = ['react-up1', 'react-up2', 'react-up3', 'react-down1', 'react-down2', 'react-down3',
    'react-hurt1', 'react-hurt2', 'react-hurt3', 'react-smug1', 'react-smug2', 'react-smug3'];
  function triggerReactions(state) {
    const snap = state.snapshot;
    if (!snap) return;
    // 队员：按当日盈亏（相对上一结算净值）分档反应
    for (const m of state.members) {
      if (m.status !== 'active') continue;
      const chg = memberDayChgPct(state, m);
      const tier = pickTier(chg);
      if (!tier) continue;
      const dir = tier > 0 ? 'up' : 'down';
      const lvl = Math.abs(tier);
      document.querySelectorAll('.avatar[data-member="' + m.id + '"]').forEach(av => {
        av.classList.remove(...REACT_CLASSES);
        void av.offsetWidth; // 强制重排以重启动画
        av.classList.add('react-' + dir + lvl);
        injectFX(av, dir + lvl, 3400);
        showBubble(av.closest('.hero-slot') || av.closest('.hero-detail-head') || av.parentElement,
          pick(QUIPS.member[dir + lvl]), chg);
      });
    }
    // 魔王：按对应指数涨跌反应（涨=被打→痛苦，跌=收割→得意）
    for (const b of D.BOSSES) {
      const idx = snap.indices && snap.indices[b.id];
      if (!idx || !idx.chgPct) continue;
      const tier = pickTier(idx.chgPct);
      if (!tier) continue;
      const kind = idx.chgPct > 0 ? 'hurt' : 'smug';
      const lvl = Math.abs(tier);
      document.querySelectorAll('.boss-portrait[data-boss="' + b.id + '"]').forEach(p => {
        p.classList.remove(...REACT_CLASSES);
        void p.offsetWidth;
        p.classList.add('react-' + kind + lvl);
        injectFX(p, kind + lvl, 3400);
        showBubble(p.closest('.boss-card'), pick(QUIPS.boss[kind + lvl]), idx.chgPct);
      });
    }
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }
  function money(v, dec) {
    return '¥' + Number(v || 0).toLocaleString('zh-CN', {
      minimumFractionDigits: dec == null ? 0 : dec, maximumFractionDigits: dec == null ? 0 : dec
    });
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function nav(v) { return Number(v || 0).toFixed(4); }
  function pct(v) { return E.signed((v || 0) * 100, 2) + '%'; }
  function chgPct(v) { return E.signed(v || 0, 2) + '%'; }
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3000);
  }
  function setError(msg) {
    lastError = msg || '';
    const el = document.getElementById('conn-error');
    if (el) {
      el.textContent = lastError;
      el.classList.toggle('hidden', !lastError);
    }
  }

  function avatarSVG(classId, idx) {
    const c = E.classById(classId) || D.CLASSES[0];
    const i = (idx || 0) % 6;
    const skin = ['#f5cfa8', '#e8c19a', '#c98b5e', '#f3d6b8', '#e0b48c', '#f5d8b6'][i];
    const hair = ['#e2563c', '#2f2840', '#5a321c', '#f0d36a', '#3e6b45', '#c48a3a'][i];
    const bg = ['#f7e4b5', '#e6f0d8', '#f6dfd4', '#e8e1f7', '#dff0ee', '#f9ecd0'][i];
    let acc = '';
    if (classId === 'bull') {
      acc = `<path d="M20 24 Q10 14 14 6 Q24 10 26 20" fill="#ead7b0" stroke="#2b1a10" stroke-width="3"/>
        <path d="M60 24 Q70 14 66 6 Q56 10 54 20" fill="#ead7b0" stroke="#2b1a10" stroke-width="3"/>
        <path d="M20 24 Q40 12 60 24 L58 30 Q40 22 22 30 Z" fill="${c.color}" stroke="#2b1a10" stroke-width="3"/>`;
    } else if (classId === 'mage') {
      acc = `<path d="M40 2 L56 26 L24 26 Z" fill="${c.color}" stroke="#2b1a10" stroke-width="3"/>
        <path d="M20 26 L60 26 L62 30 L18 30 Z" fill="#5b3699" stroke="#2b1a10" stroke-width="3"/>
        <circle cx="40" cy="15" r="4" fill="#ffd35c" stroke="#2b1a10" stroke-width="2"/>`;
    } else if (classId === 'priest') {
      acc = `<ellipse cx="40" cy="11" rx="16" ry="5" fill="none" stroke="#ffdc63" stroke-width="4"/>
        <path d="M18 25 Q40 8 62 25 L58 29 Q40 18 22 29 Z" fill="#e9f7e2" stroke="#2b1a10" stroke-width="3"/>`;
    } else if (classId === 'rogue') {
      acc = `<path d="M16 33 Q16 8 40 8 Q64 8 64 33 L58 30 Q56 18 40 18 Q24 18 22 30 Z" fill="#3a314a" stroke="#2b1a10" stroke-width="3"/>
        <path d="M25 43 Q40 48 55 43 L53 50 Q40 54 27 50 Z" fill="#3a314a" stroke="#2b1a10" stroke-width="2"/>`;
    } else if (classId === 'hunter') {
      acc = `<path d="M18 26 Q40 10 62 26 L58 30 Q40 20 22 30 Z" fill="#3e6b45" stroke="#2b1a10" stroke-width="3"/>
        <path d="M56 20 Q68 4 70 2 Q60 6 52 22 Z" fill="#f2b63d" stroke="#2b1a10" stroke-width="2"/>`;
    } else {
      acc = `<path d="M24 22 L28 10 L36 17 L40 8 L44 17 L52 10 L56 22 Z" fill="${c.color}" stroke="#2b1a10" stroke-width="3"/>
        <path d="M60 56 L72 50 L72 68 L60 74 Z" fill="#f4d36a" stroke="#2b1a10" stroke-width="3"/>`;
    }
    return `<svg viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg">
      <rect width="80" height="80" fill="${bg}"/>
      <path d="M10 80 Q14 57 40 57 Q66 57 70 80 Z" fill="${c.color}" stroke="#2b1a10" stroke-width="3"/>
      <path d="M32 58 L40 68 L48 58" fill="#fff4cf" stroke="#2b1a10" stroke-width="2"/>
      <circle cx="40" cy="37" r="22" fill="${skin}" stroke="#2b1a10" stroke-width="3"/>
      <path d="M18 31 Q24 13 40 15 Q58 13 62 31 Q50 23 40 25 Q28 23 18 31 Z" fill="${hair}" stroke="#2b1a10" stroke-width="2.5"/>
      ${acc}
      <ellipse cx="31" cy="39" rx="3.3" ry="4" fill="#2b1a10"/><ellipse cx="49" cy="39" rx="3.3" ry="4" fill="#2b1a10"/>
      <circle cx="30" cy="37.5" r="1.1" fill="#fff"/><circle cx="48" cy="37.5" r="1.1" fill="#fff"/>
      <path d="M34 48 Q40 53 46 48" fill="none" stroke="#2b1a10" stroke-width="2.5" stroke-linecap="round"/>
    </svg>`;
  }

  function bossSVG(id) {
    const isStar = id === 'star';
    return `<svg viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg">
      <rect width="80" height="80" fill="${isStar ? '#e7dcff' : '#d8f0c0'}"/>
      <path d="M8 80 Q12 52 40 52 Q68 52 72 80 Z" fill="${isStar ? '#4a2a8c' : '#2b6637'}" stroke="#2b1a10" stroke-width="3"/>
      <path d="M18 28 Q6 16 10 4 Q24 10 27 24 Z" fill="#efe2be" stroke="#2b1a10" stroke-width="3"/>
      <path d="M62 28 Q74 16 70 4 Q56 10 53 24 Z" fill="#efe2be" stroke="#2b1a10" stroke-width="3"/>
      <ellipse cx="40" cy="40" rx="25" ry="23" fill="${isStar ? '#8351d6' : '#4c9e57'}" stroke="#2b1a10" stroke-width="3"/>
      <path d="M28 34 L36 38 L28 41 Z" fill="${isStar ? '#63ffe0' : '#ffd34e'}" stroke="#2b1a10" stroke-width="1.5"/>
      <path d="M52 34 L44 38 L52 41 Z" fill="${isStar ? '#63ffe0' : '#ffd34e'}" stroke="#2b1a10" stroke-width="1.5"/>
      <path d="M27 50 Q40 61 53 50 L49 55 Q40 58 31 55 Z" fill="#2b1a10"/>
      <path d="M32 51 L34 56 L36 51 M44 51 L46 56 L48 51" fill="#fff"/>
      <path d="M30 19 L34 9 L40 17 L46 9 L50 19 Z" fill="#f2b63d" stroke="#2b1a10" stroke-width="2.5"/>
    </svg>`;
  }

  function portrait(kind, id, fallbackSVG, idx) {
    return root.GamePortraits
      ? root.GamePortraits.wrap(kind, id, fallbackSVG, idx)
      : fallbackSVG;
  }

  function hpBar(ratio, cls) {
    const p = Math.max(0, Math.min(100, Math.round(ratio * 100)));
    return `<div class="bar hp ${cls || ''}"><span style="width:${p}%"></span></div>`;
  }

  function fmtIndexPrice(v) {
    return Number(v || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function chgDir(v) { return (v || 0) > 0 ? 'up' : ((v || 0) < 0 ? 'down' : 'flat'); }
  function indexQuote(state, key) {
    const snap = state.snapshot;
    const idx = snap && snap.indices ? snap.indices[key] : null;
    if (!idx || !idx.price) return null;
    const chg = (idx.price || 0) - (idx.prevClose || 0);
    const dir = chgDir(idx.chgPct != null ? idx.chgPct : chg);
    const qtime = snap.quoteTime ? ' · ' + snap.quoteTime : '';
    return { name: idx.name || '', price: idx.price, chg, chgStr: E.signed(chg, 2), chgPct: idx.chgPct || 0, dir, qtime };
  }
  function indexQuoteHTML(q, compact) {
    if (!q) return '<span class="muted">行情加载中</span>';
    return `<span class="iq-name">${esc(q.name)}</span>`
      + `<b class="iq-price">${fmtIndexPrice(q.price)}</b>`
      + `<span class="iq-chg ${q.dir}">${q.chgStr} · ${chgPct(q.chgPct)}</span>`
      + (compact ? '' : `<span class="iq-time muted">${esc(q.qtime)}</span>`);
  }

  function renderBosses(state) {
    const snap = state.snapshot;
    return D.BOSSES.map(b => {
      const bs = state.bosses[b.id];
      const idx = snap ? snap.indices[b.id] : null;
      const q = indexQuote(state, b.id);
      const dead = bs.hp <= 0;
      return `<div class="boss-card ${dead ? 'dead' : ''}">
        ${dead ? '<div class="bench-mark">已击破</div>' : ''}
        <div class="boss-top">
          <div class="boss-portrait" data-boss="${b.id}">${portrait('boss', b.id, bossSVG(b.id))}</div>
          <div class="boss-info">
            <h3>${esc(b.name)}</h3>
            <div class="boss-title">${esc(b.title)} · ${esc(b.indexCode)}</div>
            <div class="boss-quote">${esc(b.quote)}</div>
          </div>
        </div>
        <div class="index-quote ${q ? q.dir : ''}">${indexQuoteHTML(q)}</div>
        <div class="hp-label"><span>魔王护盾（万战斗力）</span><span>${bs.hp.toFixed(1)} / ${bs.maxHp.toFixed(1)} 万</span></div>
        ${hpBar(bs.hp / bs.maxHp)}
        <div class="boss-tags">
          <span class="tag good">跑赢 ×${b.dmgCoef}</span>
          <span class="tag bad">${esc(b.attackName)} ×${b.atkCoef}</span>
          ${idx ? `<span class="tag purple">今日结算基准 ${chgPct(idx.chgPct)}</span>` : ''}
        </div>
      </div>`;
    }).join('');
  }

  function fmtNewsTime(t) {
    const m = String(t || '').match(/(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    return m ? (m[2] + '-' + m[3] + ' ' + m[4]) : (t || '');
  }

  function sectorHints(text) {
    const s = String(text || '');
    return D.SECTORS.filter(sec => s.includes(sec)).slice(0, 3);
  }

  async function loadNews(kind, keyword, cursor, append) {
    newsKind = kind || 'flash';
    newsKeyword = keyword || '';
    if (M.getMode() === 'demo') {
      newsFeed = null;
      newsError = '';
      newsLoading = false;
      if (ctx) render(ctx.getState());
      return;
    }
    newsLoading = true;
    newsError = '';
    if (ctx) render(ctx.getState());
    try {
      let url = M.getBase().replace(/\/$/, '') + '/news?kind=' + encodeURIComponent(newsKind) + '&limit=8';
      if (newsKind.startsWith('search') && newsKeyword) url += '&keyword=' + encodeURIComponent(newsKeyword);
      if (cursor) url += '&cursor=' + encodeURIComponent(cursor);
      const resp = await fetch(url, { cache: 'no-store' });
      if (!resp.ok) {
        let detail = 'HTTP ' + resp.status;
        try { detail = (await resp.json()).error || detail; } catch (e) { /* ignore */ }
        throw new Error(detail);
      }
      const data = await resp.json();
      if (append && newsFeed && newsFeed.kind === data.kind) {
        data.items = [...(newsFeed.items || []), ...(data.items || [])];
      }
      newsFeed = data;
      // 从最新快讯识别热点板块，直接联动队员的输出加成
      if (ctx && ctx.onHotSectors) {
        const text = (data.items || []).slice(0, 8).map(it =>
          (it.title || '') + ' ' + (it.content || '')).join(' ');
        ctx.onHotSectors(sectorHints(text).slice(0, 3));
      }
    } catch (err) {
      newsError = '金十快讯暂不可用：' + (err.message || '请确认 server.py 已启动');
    }
    newsLoading = false;
    if (ctx) render(ctx.getState());
  }

  function refocusStockSearch() {
    const box = document.getElementById('stock-keyword');
    if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
  }

  // 防抖重绘 + 触发全市场搜索；渲染后把焦点与光标还给搜索框
  function scheduleTradeSearch() {
    clearTimeout(tradeSearchTimer);
    tradeSearchTimer = setTimeout(() => {
      const st = ctx && ctx.getState();
      if (!st) return;
      render(st);
      refocusStockSearch();
      const kw = (stockKeyword || '').trim();
      if (kw) runMarketSearch(kw); else marketSearch = null;
    }, 300);
  }

  async function runMarketSearch(q) {
    try {
      const data = await M.searchStocks(q);
      marketSearch = {
        q, loading: false,
        items: (data && data.items) || [],
        demo: !!(data && data.demo),
        error: data && data.error ? data.error : ''
      };
    } catch (err) {
      marketSearch = { q, loading: false, items: [], error: err.message || '搜索失败' };
    }
    // 结果回来后重绘并归还焦点，用户可继续输入下一个关键词
    if (ctx) { render(ctx.getState()); refocusStockSearch(); }
  }

  async function pickMarketStock(state, code) {
    const item = marketSearch && (marketSearch.items || []).find(x => x.code === code);
    if (!item) { toast('搜索结果已过期，请重新搜索该股票。'); return; }
    const r = E.addCustomStock(state, {
      code: item.code, name: item.name, market: item.market,
      sector: item.sector, board: item.board,
      tag: item.industry || item.sector
    });
    if (!r.ok) { toast(r.msg); return; }
    if (!r.stock) {
      // 已在 36 只基础池中：直接选中即可，无需重复添加
      const sel0 = document.getElementById('buy-code');
      if (sel0) sel0.value = code;
      toast(r.msg);
      return;
    }
    // 立即拉一次实时行情注入快照，买入即可用
    try {
      if (state.snapshot && state.mode !== 'demo') {
        const qs = await M.fetchQuotes([code]);
        if (qs && qs[code]) state.snapshot.stocks[code] = qs[code];
      }
    } catch (e) { /* 无行情时稍后随轮询补齐 */ }
    E.saveRun(state);
    render(state);
    refocusStockSearch();
    const sel = document.getElementById('buy-code');
    if (sel) sel.value = code;
    toast('已选中 ' + item.name + '（' + item.code + '），点下方【买入】确认成交。');
  }

  function renderNews(state) {
    const snap = state.snapshot;
    const gainers = snap ? (snap.topGainers || []).slice(0, 3).map(s =>
      `<span class="tag good">${esc(s.name)} ${chgPct(s.chgPct)}</span>`).join('') : '';
    const losers = snap ? (snap.topLosers || []).slice(0, 3).map(s =>
      `<span class="tag bad">${esc(s.name)} ${chgPct(s.chgPct)}</span>`).join('') : '';
    const isDemo = !snap || snap.source === 'demo-simulated';
    const tabs = [
      ['flash', '📡 最新快讯'], ['news', '📰 精选文章'],
      ['search_news', '🔍 搜文章'], ['search_flash', '⚡ 搜快讯']
    ].map(([k, label]) => `<button class="news-tab ${newsKind === k ? 'active' : ''}"
        data-act="news-tab" data-kind="${k}">${label}</button>`).join('');
    const searching = newsKind.startsWith('search');
    const items = (newsFeed && newsFeed.items) ? newsFeed.items : [];
    const feedHTML = isDemo
      ? '<div class="muted" style="padding:6px 0">离线演示模式不拉取金十实时资讯；运行 <b>python server.py</b> 并切换实时模式即可接收频道快讯。</div>'
      : (newsLoading ? '<div class="muted">📡 正在接收金十频道快讯…</div>'
        : (newsError ? `<div class="news-error">${esc(newsError)}</div>`
          : (items.length ? `<div class="news-feed">${items.slice(0, 8).map(it => {
              const text = (it.title ? '【' + it.title + '】' : '') + (it.content || '');
              const hints = sectorHints(text).map(sec =>
                `<button class="tag purple hot-tag" data-act="hot-sector" data-sector="${esc(sec)}" title="点击筛选该板块股票">🔥 ${esc(sec)}</button>`).join('');
              return `<div class="news-item">
                <div class="news-meta"><span class="news-time">${esc(fmtNewsTime(it.time))}</span>${hints}
                  <a class="news-link" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">金十原文 ↗</a></div>
                <div class="news-text">${esc(text.length > 130 ? text.slice(0, 130) + '…' : text)}</div>
              </div>`;
            }).join('')}</div>${newsFeed.hasMore && newsFeed.nextCursor ?
              '<button class="btn btn-mini news-more" data-act="news-more">加载更多 ↓</button>' : ''}`
            : '<div class="muted">暂无匹配资讯，试试其他关键词。</div>')));

    return `<div class="news-card">
      <h4>📢 金十频道快讯 <span class="tag ${isDemo ? '' : 'good'}">${isDemo ? '离线演示' : '金十 MCP 实时'}</span></h4>
      ${isDemo ? '' : `<div class="news-tabs">${tabs}</div>
        ${searching ? `<div class="news-search">
          <input type="text" id="news-keyword" placeholder="输入关键词，如 A股 / 降息 / 芯片" value="${esc(newsKeyword)}">
          <button class="btn btn-mini" data-act="news-search">搜索</button>
        </div>` : ''}`}
      ${feedHTML}
      ${snap ? `<div class="news-title">盘面速览 · ${esc(snap.tradeDate)} · ${esc(snap.status.session)}</div>
        <div class="boss-tags">${gainers}${losers}</div>` : ''}
    </div>`;
  }

  function setHealth(h) {
    healthInfo = h;
    if (ctx && ctx.getState()) render(ctx.getState());
  }

  function renderHealth(state) {
    const slot = document.getElementById('health-slot');
    if (!slot) return;
    const snap = state.snapshot;
    const h = healthInfo || state.health || null;
    if (!snap && !h) { slot.innerHTML = ''; return; }
    const isDemo = !snap || snap.source === 'demo-simulated';
    const srcLabel = isDemo ? '离线演示' : (snap.source === 'eastmoney-fallback' ? '东财备用' : '腾讯主源');
    const age = snap && snap.snapshotAgeSec != null ? snap.snapshotAgeSec : null;
    const cached = snap && snap.snapshotCached ? ' · 缓存' : '';
    const qtime = snap && snap.quoteTime ? ' · 报价 ' + snap.quoteTime : '';
    const session = snap && snap.status ? snap.status.session : '';
    const quoteState = h && h.quote ? h.quote.state : '';
    const newsState = h && h.news ? h.news.state : '';
    const newsDetail = h && h.news ? h.news.detail : '';
    const newsLabel = newsState === 'ok' ? '快讯正常' : (newsState === 'error' ? '快讯异常' : '快讯未测');
    const newsTip = newsDetail ? ` title="${esc(newsDetail)}"` : '';
    slot.innerHTML = `<div class="health-bar ${isDemo ? 'demo' : ''}">
      <span class="tag ${isDemo ? '' : 'good'}">${srcLabel}${cached}</span>
      ${!isDemo ? `<span class="tag ${quoteState === 'ok' ? 'good' : quoteState === 'warn' ? '' : 'bad'}">行情${quoteState === 'ok' ? '✓' : quoteState === 'warn' ? '!' : '✗'}</span>` : ''}
      <span class="tag ${newsState === 'ok' ? 'good' : newsState === 'error' ? 'bad' : ''}"${newsTip}>${newsLabel}</span>
      <span class="muted">${esc(snap ? snap.tradeDate : '')} ${esc(session)}${qtime}</span>
      ${age != null ? `<span class="muted">数据年龄 ${age}s / 缓存 ${snap.cacheTtlSec || 300}s</span>` : ''}
      ${!isDemo ? `<button class="btn btn-mini" data-act="refresh-health" title="重新检查行情与快讯健康状态">🩺</button>` : ''}
    </div>`;
  }

  function renderRisk(state) {
    const slot = document.getElementById('risk-slot');
    if (!slot) return;
    const alerts = E.riskAlerts(state);
    if (!alerts.length) { slot.innerHTML = ''; return; }
    slot.innerHTML = `<div class="risk-panel">
      <div class="risk-title">🛡️ 风控提醒 <span class="muted">（仅提示，不自动交易）</span></div>
      ${alerts.map(a => `<div class="risk-item ${a.level}"><span>${a.icon}</span> ${esc(a.text)}</div>`).join('')}
    </div>`;
  }

  function renderTactics(state) {
    const canPick = state.phase === 'trade';
    return `<div class="tactic-card">
      <h4>🎴 公会计策 <span class="muted">剩余 ${state.tacticCharges} 次 · 结算生效</span></h4>
      <div class="tactic-list">${D.TACTICS.map(t => {
        const active = state.tacticSelected === t.id;
        return `<button class="tactic-btn ${active ? 'active' : ''}" data-act="tactic" data-id="${t.id}"
          ${!canPick || (state.tacticCharges <= 0 && !active) ? 'disabled' : ''}>
          <span class="ico">${t.icon}</span><span><b>${esc(t.name)}</b><small>${esc(t.desc)}</small></span>
        </button>`;
      }).join('')}</div>
    </div>`;
  }

  function renderGuild(state) {
    const formations = D.FORMATIONS.map(f => `<button class="formation-btn ${state.formation === f.id ? 'active' : ''}"
      data-act="formation" data-id="${f.id}"><b>${f.icon} ${esc(f.name)}</b><small>${esc(f.desc)}</small></button>`).join('');
    const techs = D.TECHS.map(t => {
      const lv = (state.techs && state.techs[t.id]) || 0;
      const max = lv >= C.techMaxLevel;
      const cost = E.techCost(t.id, lv);
      return `<div class="tech-item">
        <div><b>${t.icon} ${esc(t.name)}</b> <span class="tag ${lv ? 'good' : ''}">Lv.${lv}/${C.techMaxLevel}</span>
          <small>${esc(t.desc)}</small></div>
        <button class="btn btn-mini" data-act="tech" data-id="${t.id}"
          ${max || state.renown < cost ? 'disabled' : ''}>${max ? '已满级' : '升级 ' + cost + ' 声望'}</button>
      </div>`;
    }).join('');
    const hot = (state.hotSectors || []).length
      ? `<div class="hot-row">🔥 快讯热点：${state.hotSectors.map(s =>
          `<button class="tag purple hot-tag" data-act="hot-sector" data-sector="${esc(s)}">${esc(s)} +6%</button>`).join('')}</div>`
      : '<div class="hot-row muted">📰 实时模式下，金十快讯识别到板块词会自动点亮热点加成</div>';
    return `<div class="guild-card">
      <h4>🧭 阵型 · 羁绊 · 公会科技 <span class="muted">结算时生效</span></h4>
      <div class="formation-list">${formations}</div>
      ${hot}
      <div class="tech-list">${techs}</div>
    </div>`;
  }

  function curveSVG(curve, view) {
    const pts = curve || [];
    if (pts.length < 2) return '<div class="muted">结算 1 个交易日后显示曲线</div>';
    // view: power(平均战力净值) | account(成员账户净值均值) | sse | star | member:<id>
    const key = view === 'account' ? 'account'
      : view === 'sse' ? 'sse'
      : view === 'star' ? 'star'
      : view && view.startsWith('member:') ? 'member_' + view.slice(7)
      : 'power';
    const vals = pts.map(p => p[key]).filter(v => v != null);
    if (vals.length < 2) return '<div class="muted">暂无该维度曲线数据</div>';
    const lo = Math.min(...vals, 0.94), hi = Math.max(...vals, 1.06);
    const w = 640, h = 170;
    const xy = (v, i) => [
      (8 + i * (w - 16) / (pts.length - 1)).toFixed(1),
      (h - 14 - (v - lo) / (hi - lo) * (h - 28)).toFixed(1)
    ];
    const line = k => pts.map((p, i) => p[k] == null ? null : xy(p[k], i).join(',')).filter(Boolean).join(' ');
    const baseY = xy(1, 0)[1];
    const labels = {
      power: '📈 出战平均战斗力净值', account: '💼 成员账户净值均值',
      sse: '--- 上证指数', star: '--- 科创50'
    };
    const memberLabel = key.startsWith('member_') ? '👤 单队员净值' : null;
    return `<svg viewBox="0 0 ${w} ${h}" class="curve-svg">
      <line x1="8" y1="${baseY}" x2="${w - 8}" y2="${baseY}" stroke="#b9a78a" stroke-dasharray="4 4"/>
      <polyline points="${line('sse')}" fill="none" stroke="#c9503b" stroke-width="2" stroke-dasharray="5 3"/>
      <polyline points="${line('star')}" fill="none" stroke="#7b4fd6" stroke-width="2" stroke-dasharray="5 3"/>
      ${key === 'power' || key === 'account' ? `<polyline points="${line(key)}" fill="none" stroke="#2fa86a" stroke-width="3.5" stroke-linejoin="round"/>` : ''}
      ${key.startsWith('member_') ? `<polyline points="${line(key)}" fill="none" stroke="#e5b63c" stroke-width="3.5" stroke-linejoin="round"/>` : ''}
      <text x="10" y="14" font-size="11" fill="#2b1a10">${esc(memberLabel || labels[key] || labels.power)}</text>
      <text x="200" y="14" font-size="11" fill="#c9503b">--- 上证</text>
      <text x="290" y="14" font-size="11" fill="#7b4fd6">--- 科创50</text>
    </svg>`;
  }

  function curveControls(state) {
    const opts = [
      ['power', '⚔️ 平均战力净值'], ['account', '💼 账户净值均值'],
      ['sse', '📊 上证指数'], ['star', '📊 科创50']
    ];
    const members = state.members.filter(m => m.status === 'active' && m.daysFought > 0);
    if (members.length) {
      opts.push(['member', '👤 单队员']);
    }
    return `<div class="curve-controls">
      ${opts.map(([k, label]) => {
        const active = k === 'member' ? curveView.startsWith('member:') : curveView === k;
        return `<button class="curve-btn ${active ? 'active' : ''}" data-act="curve-view" data-view="${k}">${label}</button>`;
      }).join('')}
      ${curveView.startsWith('member:') ? `<select id="curve-member" data-act="curve-member">
        ${members.map(m => `<option value="${m.id}" ${curveView === 'member:' + m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
      </select>` : ''}
    </div>`;
  }

  function renderPortfolioModal(state) {
    const a = E.portfolioAnalytics(state);
    const modal = document.getElementById('portfolio-modal');
    document.getElementById('portfolio-body').innerHTML = `
      <div class="account-grid">
        <div class="stat-box"><small>花名册总资产</small><b>${money(a.totalValue)}</b></div>
        <div class="stat-box"><small>折算总战斗力</small><b>${money(a.totalPower)}</b></div>
        <div class="stat-box"><small>股票市值 / 现金占比</small><b>${money(a.invested)} · ${a.cashRatio}%</b></div>
        <div class="stat-box"><small>跑赢胜率 / 平均等级</small><b>${a.winRate}% · Lv.${a.avgLevel}</b></div>
        <div class="stat-box"><small>累计输出 / 战损</small><b>${a.totalDamage.toFixed(1)} / ${a.totalTaken.toFixed(1)} 万</b></div>
        <div class="stat-box"><small>最大回撤 / 手续费</small><b>-${(a.maxDrawdown * 100).toFixed(1)}% · ${money(a.totalFees, 2)}</b></div>
      </div>
      <div class="codex-section"><h3>📈 收益曲线</h3>${curveControls(state)}${curveSVG(a.curve, curveView)}</div>
      <div class="codex-section"><h3>🧩 板块暴露（跨队员合并）</h3>
        <div class="exposure-list">${a.sectors.length ? a.sectors.map(s =>
          `<div class="exposure-row"><span>${esc(s.sector)}</span>
            <div class="bar mini"><span style="width:${Math.min(100, s.pct)}%"></span></div>
            <b>${s.pct}%</b><span class="muted">${money(s.value)}</span></div>`).join('')
          : '<div class="muted">当前全团空仓</div>'}</div>
      </div>
      <div class="codex-section"><h3>💼 全团合并持仓（${a.holdings.length} 只）</h3>
        <div class="table-wrap" style="max-height:280px"><table>
          <thead><tr><th>股票</th><th>板块</th><th>合计股数</th><th>市值</th><th>浮盈</th><th>组合权重</th></tr></thead>
          <tbody>${a.holdings.map(h => `<tr>
            <td><span class="stock-name">${esc(h.name)}</span><br><span class="code">${h.code}</span></td>
            <td>${esc(h.sector)}</td><td>${h.qty}</td><td>${money(h.marketValue)}</td>
            <td class="${h.pnl >= 0 ? 'pnl-up' : 'pnl-down'}">${h.pnl >= 0 ? '+' : ''}${money(h.pnl)} (${E.signed(h.pnlPct, 2)}%)</td>
            <td>${h.weight}%</td>
          </tr>`).join('') || '<tr><td colspan="6" class="empty-hint">暂无持仓</td></tr>'}</tbody>
        </table></div>
      </div>
      <div class="codex-section"><h3>📜 最近交易流水（${a.tradesCount} 笔）</h3>
        <div class="table-wrap" style="max-height:200px"><table>
          <thead><tr><th>交易日</th><th>队员</th><th>股票</th><th>方向</th><th>数量</th><th>成交价</th><th>费用</th></tr></thead>
          <tbody>${(state.trades || []).slice(-12).reverse().map(t => `<tr>
            <td>${esc(t.date)}</td><td>${esc(t.memberName)}</td>
            <td>${esc(t.stockName)} <span class="code">${t.code}</span></td>
            <td class="${t.side === 'buy' ? 'pnl-up' : 'pnl-down'}">${t.side === 'buy' ? '买入' : '卖出'}</td>
            <td>${t.qty}</td><td>${t.price.toFixed(2)}</td><td>${t.fee.toFixed(2)}</td>
          </tr>`).join('') || '<tr><td colspan="7" class="empty-hint">还没有交易记录</td></tr>'}</tbody>
        </table></div>
      </div>
      <div class="codex-section"><h3>🎯 绩效归因（vs 对应指数）</h3>
        <div class="table-wrap" style="max-height:200px"><table>
          <thead><tr><th>队员</th><th>账户涨幅</th><th>基准指数</th><th>超额收益</th><th>持仓板块</th><th>累计输出</th></tr></thead>
          <tbody>${E.attributionAnalytics(state).map(r => `<tr>
            <td><span class="stock-name">${esc(r.name)}</span></td>
            <td class="${r.accountRet >= 0 ? 'pnl-up' : 'pnl-down'}">${E.signed(r.accountRet * 100, 2)}%</td>
            <td class="muted">${esc(r.benchmark)} ${E.signed(r.indexRet * 100, 2)}%</td>
            <td class="${r.excess >= 0 ? 'pnl-up' : 'pnl-down'}"><b>${E.signed(r.excess * 100, 2)}%</b></td>
            <td class="code">${r.sectors.join('/') || '—'}</td>
            <td>${r.totalDmg.toFixed(1)} 万</td>
          </tr>`).join('') || '<tr><td colspan="6" class="empty-hint">结算后显示归因分析</td></tr>'}</tbody>
        </table></div>
      </div>`;
    document.getElementById('portfolio-foot').innerHTML = `
      <button class="btn btn-small" data-act="export-csv" data-kind="holdings">⬇️ 导出持仓 CSV</button>
      <button class="btn btn-small" data-act="export-csv" data-kind="trades">⬇️ 导出流水 CSV</button>
      <button class="btn btn-small" data-act="export-snapshot">💾 导出存档 JSON</button>
      <button class="btn btn-small" data-act="import-snapshot">📂 导入存档</button>
      <button class="btn btn-primary" data-act="close-portfolio">关闭</button>`;
    modal.classList.remove('hidden');
  }

  function renameHTML(m) {
    return `<div class="codex-section" style="margin-bottom:10px">
      <label style="font-size:12px;font-weight:800">新代号（1~14 个字）：</label>
      <input type="text" id="rename-input" maxlength="14" value="${esc(m.name)}" style="width:240px">
      <div class="muted">改名会同步更新历史战报与交易流水中的显示名；职业、等级、持仓与净值均不变。</div>
    </div>
    <div class="modal-foot" style="padding:12px 0 0;border:0">
      <button class="btn btn-ghost" data-act="close-rename">取消</button>
      <button class="btn btn-primary" data-act="do-rename" data-id="${m.id}">✅ 保存代号</button>
    </div>`;
  }

  function navSparkline(state, memberId) {
    const pts = state.history.map(h => {
      const r = h.rows.find(x => x.memberId === memberId);
      return r ? r.afterPowerNav : null;
    }).filter(x => x != null);
    const all = [1, ...pts];
    if (all.length < 2) return '<div class="muted" style="font-size:11px">结算 1 个交易日后显示战斗力净值曲线</div>';
    const lo = Math.min(...all) - 0.01, hi = Math.max(...all) + 0.01;
    const w = 240, h = 46;
    const coords = all.map((v, i) => {
      const x = 4 + i * (w - 8) / (all.length - 1);
      const y = h - 4 - (v - lo) / (hi - lo) * (h - 8);
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:48px;background:#fff9e9;border:2px solid var(--ink);border-radius:8px">
      <polyline points="${coords}" fill="none" stroke="#2fa86a" stroke-width="3" stroke-linejoin="round"/>
    </svg>`;
  }

  function renderRoster(state) {
    const countActive = E.activeMembers(state).length;
    const an = E.portfolioAnalytics(state);
    const header = `<div class="action-row" style="margin:0 0 10px">
      <button class="btn btn-primary" data-act="open-recruit" ${state.renown < C.recruitCost ? 'disabled' : ''}>
        ＋ 招募队员（${C.recruitCost} 声望）
      </button>
      <button class="btn btn-small" data-act="auto-selected" ${!selectedMemberId || !state.snapshot ? 'disabled' : ''}>✨ 一键配仓</button>
      <button class="btn btn-small" data-act="open-portfolio">📊 总览</button>
    </div>
    <div class="alloc-bar"><span>出战 <b>${countActive}/${C.maxActive}</b> 人 · 花名册 <b>${state.members.length}</b> 人 · 声望 <b>${state.renown}</b></span>
      <span class="muted">总仓位 ${(100 - an.cashRatio).toFixed(0)}% · 现金 ${an.cashRatio}%</span></div>
    <div class="exposure-strip">${an.sectors.slice(0, 5).map(s =>
      `<span class="tag purple" title="${esc(s.sector)} ${s.pct}%">${esc(s.sector)} ${s.pct}%</span>`).join('')
      || '<span class="muted">全团空仓</span>'}</div>`;

    if (!state.members.length) {
      return header + `<div class="empty-hint" style="padding:28px;border:3px dashed var(--ink);border-radius:12px;margin-top:10px">
        <b style="font-size:16px">公会还没有队员！</b><br><br>
        先招募第 1 名队员：他将自带 <b>净值 1.0000（映射 100 万）</b>，由你亲自为他选股建仓。<br>
        之后可用战斗获得的声望持续招新，最多同时派 4 人出战。<br><br>
        <button class="btn btn-primary" data-act="open-recruit">立即招募第一位队员 →</button>
      </div>`;
    }

    const cards = state.members.map(m => {
      const cls = E.classById(m.classId);
      const value = E.accountValue(state, m);
      const dead = m.status === 'liquidated';
      const selected = selectedMemberId === m.id;
      const power = m.powerNav;
      const lossStr = m.warLoss >= 0 ? ('战损 -' + m.warLoss.toFixed(4)) : ('战意 +' + Math.abs(m.warLoss).toFixed(4));
      const st = E.stanceById(m.stance);
      const lv = m.level || 1;
      const xpNeed = lv * C.xpBase;
      const isCaptain = state.captainId === m.id && m.active && !dead;
      const winRate = m.daysFought ? Math.round((m.wins || 0) / m.daysFought * 100) : 0;
      return `<div class="hero-slot ${selected ? 'selected' : ''} ${dead ? 'ko' : ''}" data-act="select-member" data-id="${m.id}">
        <div class="hero-top">
          <div class="avatar" data-member="${m.id}">${portrait('class', m.classId, avatarSVG(m.classId, m.avatarIdx), m.avatarIdx)}</div>
          <div style="flex:1;min-width:0">
            <div class="hero-name">${esc(m.name)}
              <span class="tag ${dead ? 'bad' : m.active ? 'good' : ''}">${dead ? '已清盘' : m.active ? '出战' : '候补'}</span>
              ${isCaptain ? '<span class="tag gold">👑 队长</span>' : ''}
              <button class="icon-btn" data-act="open-rename" data-id="${m.id}" title="重命名队员">✏️</button>
            </div>
            <div class="hero-job">Lv.${lv} <span class="title-tag t${E.titleOf(m).tier}">${E.titleOf(m).icon} ${esc(E.titleOf(m).name)}</span> · ${cls.icon} ${esc(cls.name)}</div>
            <div class="hero-job">${st.icon} ${esc(st.name)} · ${esc(cls.passiveName)}</div>
          </div>
        </div>
        <div class="hp-label" style="margin:6px 0 2px"><span>总战斗力（净值）</span><b>${nav(power)}</b></div>
        ${hpBar(clamp((power - C.liquidationNav) / (1.3 - C.liquidationNav), 0, 1), 'hero' + (power <= 0.8 ? ' low' : ''))}
        <div class="hero-money"><span>账户净值 / 折算</span><span>${nav(m.accountNav)} · ${money(value)}</span></div>
        <div class="hero-pos">${lossStr} · ${E.positionsOf(m).length} 只持仓 · 现金 ${money(m.cash)}</div>
        <div class="hero-pos">胜率 ${winRate}% · 连胜 ${m.streak || 0} · 输出 ${(m.totalDmg || 0).toFixed(1)}万 · 经验 ${m.xp || 0}/${xpNeed}</div>
        ${E.talentPointsOf(m) > 0 ? `<div class="hero-pos"><span class="tag gold">🎖️ ${E.talentPointsOf(m)} 点天赋可分配</span></div>` : ''}
        ${dead
          ? `<div style="margin-top:6px"><button class="btn btn-mini" data-act="revive" data-id="${m.id}" ${state.renown < 20 ? 'disabled' : ''}>♻️ 重新募资（20声望）</button></div>`
          : `<div class="hero-actions">
              <label style="display:flex;align-items:center;gap:6px;font-size:11px;font-weight:800" data-act="noop">
                <input type="checkbox" data-act="active-toggle" data-id="${m.id}" ${m.active ? 'checked' : ''}> 派上阵打魔王
              </label>
              ${m.active && !isCaptain ? `<button class="btn btn-mini" data-act="captain" data-id="${m.id}">👑 队长</button>` : ''}
            </div>`}
      </div>`;
    }).join('');

    return header + `<div class="squad-grid" style="max-height:660px;overflow:auto">${cards}</div>`;
  }

  function talentHTML(state, m) {
    const pts = E.talentPointsOf(m);
    const tl = m.talents || {};
    return `<div class="talent-bar">
      <div class="talent-head"><span>🎖️ 队员天赋</span>
        <span class="tag ${pts ? 'gold' : ''}">可分配 ${pts} 点</span>
        <button class="btn btn-mini" data-act="respec" data-id="${m.id}"
          ${pts === 0 && !Object.values(tl).some(v => v > 0) || state.renown < C.talentRespecCost ? 'disabled' : ''}>
          ↺ 重置（${C.talentRespecCost}声望）</button>
      </div>
      <div class="talent-list">${D.TALENTS.map(t => {
        const lv = tl[t.id] || 0;
        return `<button class="talent-btn ${lv ? 'active' : ''}" data-act="talent" data-id="${m.id}"
          data-branch="${t.id}" title="${esc(t.desc)}"
          ${pts <= 0 || lv >= C.talentMaxLevel ? 'disabled' : ''}>
          <span>${t.icon} ${esc(t.name)} <b>${lv}/${C.talentMaxLevel}</b></span><small>${esc(t.desc)}</small>
        </button>`;
      }).join('')}</div>
    </div>`;
  }

  function renderTrade(state) {
    const m = state.members.find(x => x.id === selectedMemberId);
    if (!m) {
      return `<div class="empty-hint" style="padding:40px">从左侧花名册点击一名队员，进入他的专属交易台。<br>每名队员独立持有 100 万，单独组织持仓。</div>`;
    }
    const cls = E.classById(m.classId);
    const canTrade = (state.phase === 'roster' || state.phase === 'trade')
      && state.snapshot && !state.settledDates.includes(state.snapshot.tradeDate) && m.status === 'active';
    const value = E.accountValue(state, m);
    const posList = E.positionsOf(m);

    const head = `<div class="hero-detail-head">
      <div class="avatar" data-member="${m.id}">${portrait('class', m.classId, avatarSVG(m.classId, m.avatarIdx), m.avatarIdx)}</div>
      <div style="flex:1">
        <div class="hero-name" style="font-size:16px">${esc(m.name)} <span class="muted">${cls.icon} ${esc(cls.name)}</span></div>
        <div class="muted">${esc(cls.passiveDesc)}</div>
        <div class="muted">专精：${esc(cls.affinitySector)}（持仓覆盖时跑赢伤害 +10%）</div>
      </div>
      <button class="btn btn-small" data-act="auto-selected" ${canTrade ? '' : 'disabled'}>✨ 一键配仓</button>
    </div>
    <div class="account-grid">
      <div class="stat-box"><small>总战斗力净值</small><b>${nav(m.powerNav)}</b></div>
      <div class="stat-box"><small>真实账户净值</small><b>${nav(m.accountNav)}</b></div>
      <div class="stat-box"><small>累计战损</small><b class="${m.warLoss > 0 ? 'pnl-down' : 'pnl-up'}">${m.warLoss >= 0 ? '-' + m.warLoss.toFixed(4) : '+' + Math.abs(m.warLoss).toFixed(4)}</b></div>
      <div class="stat-box"><small>可用现金</small><b>${money(m.cash)}</b></div>
    </div>
    <div class="stance-bar"><span>🎯 战斗姿态</span>${D.STANCES.map(st =>
      `<button class="stance-btn ${(m.stance || 'balanced') === st.id ? 'active' : ''}"
        data-act="stance" data-id="${m.id}" data-stance="${st.id}"
        title="${esc(st.desc)}" ${state.phase !== 'trade' ? 'disabled' : ''}>${st.icon} ${esc(st.name)}</button>`).join('')}</div>
    ${talentHTML(state, m)}
    <div class="subhead"><span>📈 战斗力净值曲线</span><span class="muted">折算资金 ${money(m.powerNav * C.capitalPerMember)}</span></div>
    ${navSparkline(state, m.id)}`;

    const holdings = posList.length ? `<div class="table-wrap"><table>
      <thead><tr><th>股票</th><th>板块</th><th>数量</th><th>成本</th><th>现价</th><th>市值</th><th>浮盈</th><th>操作</th></tr></thead>
      <tbody>${posList.map(pos => {
        const s = E.stockByCode(pos.code);
        const q = state.snapshot && state.snapshot.stocks[pos.code] ? state.snapshot.stocks[pos.code].price : pos.cost;
        const mv = pos.qty * q;
        const profit = mv - pos.cost * pos.qty;
        const sellable = E.sellableQty(state, m, pos.code);
        const locked = pos.qty - sellable;
        return `<tr>
          <td><span class="stock-name">${esc(s.name)}</span><br><span class="code">${s.code}</span></td>
          <td>${esc(s.sector)}</td>
          <td>${pos.qty}${locked ? `<br><span class="code">T+1锁${locked}</span>` : ''}</td>
          <td>${pos.cost.toFixed(2)}</td><td>${q.toFixed(2)}</td><td>${money(mv)}</td>
          <td class="${profit >= 0 ? 'pnl-up' : 'pnl-down'}">${profit >= 0 ? '+' : ''}${money(profit)}</td>
          <td><button class="btn btn-mini row-btn" data-act="sell" data-code="${s.code}" data-lots="1" ${sellable < 100 || !canTrade ? 'disabled' : ''}>卖1手</button>
          <button class="btn btn-mini row-btn" data-act="sell-half" data-code="${s.code}" ${sellable < 200 || !canTrade ? 'disabled' : ''}>半仓</button>
          <button class="btn btn-mini row-btn" data-act="sell" data-code="${s.code}" data-lots="all" ${sellable < 100 || !canTrade ? 'disabled' : ''}>全卖</button></td>
        </tr>`;
      }).join('')}</tbody></table></div>` : '<div class="empty-hint">尚未建仓。现金 100 万待命；空仓在指数下跌日也能跑赢并造成输出。</div>';

    const pool = D.STOCKS.concat(Object.values(state.extraStocks || {}));
    const customCount = Object.keys(state.extraStocks || {}).length;
    const options = pool.map(s => {
      const q = state.snapshot && state.snapshot.stocks[s.code];
      return `<option value="${s.code}">${s.code} ${esc(s.name)}${s.custom ? ' ⭐' : ''} · ${q ? q.price.toFixed(2) + ' (' + chgPct(q.chgPct) + ')' : '无行情'}</option>`;
    }).join('');
    const form = `<div class="trade-form">
      <div style="flex:1;min-width:180px"><label>选择真实A股</label><select id="buy-code">${options}</select></div>
      <div><label>手数 (100股/手)</label><input type="number" id="buy-lots" value="1" min="1" max="500"></div>
      <button class="btn btn-primary" data-act="buy" ${canTrade ? '' : 'disabled'}
        title="${canTrade ? '按当前价买入' : '不可交易：需处于交易阶段、行情已加载、队员出战且今日未结算'}">买入</button>
    </div>
    <div class="frac-row">
      <span class="muted">快捷仓位：</span>
      ${[[1, '全仓'], [0.5, '半仓'], [1 / 3, '1/3仓'], [0.25, '1/4仓']].map(([f, label]) =>
        `<button class="btn btn-mini" data-act="buy-frac" data-frac="${f}" ${canTrade ? '' : 'disabled'}>${label}</button>`).join('')}
      <span class="muted">按现金与手续费自动算手数</span>
    </div>`;

    // 搜索框放在买入表单正上方：输入即过滤股票池 + 全市场联想
    const filterBox = `<div class="stock-filter" style="margin:8px 0">
      <input type="text" id="stock-keyword" placeholder="🔍 搜全市场A股：名称/代码/拼音均可，回车选第一条" value="${esc(stockKeyword)}">
      <select id="stock-sector"><option value="">全部板块</option>${D.SECTORS.map(sec =>
        `<option value="${esc(sec)}" ${stockSector === sec ? 'selected' : ''}>${esc(sec)}</option>`).join('')}</select>
    </div>`;

    const filtered = pool.filter(s => {
      const k = !stockKeyword || (s.name + s.code + s.sector + s.tag).toLowerCase().includes(stockKeyword.toLowerCase());
      const sec = !stockSector || s.sector === stockSector;
      return k && sec;
    });
    const listRows = filtered.map(s => {
      const q = state.snapshot && state.snapshot.stocks[s.code];
      const price = q ? q.price : 0;
      return `<tr>
        <td><span class="stock-name">${esc(s.name)}</span>${s.custom ? ' <span class="tag gold">⭐自选</span>' : ''}<br><span class="code">${s.code} · ${s.market}</span></td>
        <td>${esc(s.sector)}<br><span class="code">${D.BOARD_LABEL[s.board]} ±${Math.round(D.BOARD_LIMIT[s.board] * 100)}%</span></td>
        <td>${q ? price.toFixed(2) : '—'}</td>
        <td class="${q ? (q.chgPct >= 0 ? 'pnl-up' : 'pnl-down') : ''}">${q ? chgPct(q.chgPct) : '—'}</td>
        <td>${money(price * C.lotSize)}</td>
        <td><button class="btn btn-mini row-btn" data-act="pick-stock" data-code="${s.code}" ${canTrade ? '' : 'disabled'}>选</button></td>
      </tr>`;
    }).join('');

    const list = `<div class="subhead"><span>📋 股票池（${filtered.length}只${customCount ? ' · 含自选 ' + customCount + ' 只' : ''}）</span></div>
      <div class="table-wrap" style="max-height:250px;margin-top:6px"><table>
        <thead><tr><th>名称/代码</th><th>板块</th><th>现价</th><th>涨跌幅</th><th>1手约</th><th></th></tr></thead>
        <tbody>${listRows || '<tr><td colspan="6" class="empty-hint">无匹配股票</td></tr>'}</tbody>
      </table></div>`;

    // 全市场搜索结果（东财联想，覆盖中证1000/科创综指全A股）
    const kwTrim = (stockKeyword || '').trim();
    let marketHTML = '';
    if (kwTrim) {
      const ms = (marketSearch && marketSearch.q === kwTrim) ? marketSearch : null;
      let inner;
      if (!ms) inner = '<div class="muted" style="padding:6px 0">输入关键词即搜全市场A股（名称/代码/拼音）…</div>';
      else if (ms.loading) inner = '<div class="muted" style="padding:6px 0">🔍 正在搜索全市场…</div>';
      else if (ms.error) inner = `<div class="news-error">${esc(ms.error)}</div>`;
      else if (ms.demo) inner = '<div class="muted" style="padding:6px 0">离线演示模式不支持全市场搜索，切换实时行情后可用。</div>';
      else if (!ms.items.length) inner = '<div class="empty-hint">未找到匹配A股，换个关键词试试。</div>';
      else inner = `<div class="table-wrap" style="max-height:230px"><table>
        <thead><tr><th>名称/代码</th><th>板块</th><th>行业</th><th>涨跌停</th><th></th></tr></thead>
        <tbody>${ms.items.map(s => `<tr>
          <td><span class="stock-name">${esc(s.name)}</span><br><span class="code">${s.code} · ${s.market}</span></td>
          <td>${esc(s.sector || '其他')}</td>
          <td class="code">${esc(s.industry || s.tag || '—')}</td>
          <td class="code">${D.BOARD_LABEL[s.board] || ''} ±${Math.round((D.BOARD_LIMIT[s.board] || 0.1) * 100)}%</td>
          <td><button class="btn btn-mini row-btn" data-act="pick-market" data-code="${s.code}" ${canTrade ? '' : 'disabled'}>＋自选</button></td>
        </tr>`).join('')}</tbody></table></div>`;
      marketHTML = `<div class="subhead" style="margin-top:10px"><span>🌐 全市场搜索结果</span><span class="muted">添加后存入本存档自选股池</span></div>${inner}`;
    }

    return head + `<div class="subhead">💼 ${esc(m.name)} 的持仓（T+1 按真实交易日）</div>` + holdings + filterBox + form + list + marketHTML;
  }

  function renderReportModal(state, report) {
    const modal = document.getElementById('report-modal');
    const title = document.getElementById('report-title');
    const body = document.getElementById('report-body');
    const foot = document.getElementById('report-foot');
    const terminal = state.phase === 'victory' || state.phase === 'defeat';
    title.textContent = state.phase === 'victory'
      ? '🏆 屠魔成功！A股大魔王倒下了'
      : (state.phase === 'defeat' ? '☠️ 本场挑战失败' : '⚔️ ' + report.date + ' · 收盘战报');

    const meta = E.loadMeta();
    const cell = rr => {
      if (!rr || rr.kind === 'dead') return '<span class="muted">魔王已倒</span>';
      const diff = E.signed(rr.diffPP, 2) + 'pp';
      if (rr.kind === 'hit') return `<b class="pnl-up">${diff} → 输出 ${rr.dmg.toFixed(1)} 万${rr.crit ? ' 💥暴击' : ''}${rr.hot ? ' 🔥' : ''}</b>`
        + (rr.phase && rr.phase !== '常规阶段' ? `<br><span class="code">${esc(rr.phase)}</span>` : '');
      if (rr.kind === 'hurt') return `<b class="pnl-down">${diff} → 战损 -${rr.navLoss.toFixed(4)}</b>`
        + (rr.phase && rr.phase !== '常规阶段' ? `<br><span class="code">${esc(rr.phase)}</span>` : '');
      return `<span class="muted">${diff} 平手</span>`;
    };

    body.innerHTML = `
      <div class="index-row">
        <div class="index-card"><div><b>沪指铁卫 · 上证指数</b><br><span class="muted">剩余 ${state.bosses.sse.hp.toFixed(1)} / ${state.bosses.sse.maxHp.toFixed(1)} 万</span></div>
          <div class="big ${report.sse >= 0 ? 'pnl-up' : 'pnl-down'}">${chgPct(report.sse * 100)}</div></div>
        <div class="index-card"><div><b>科创炎魔 · 科创50</b><br><span class="muted">剩余 ${state.bosses.star.hp.toFixed(1)} / ${state.bosses.star.maxHp.toFixed(1)} 万</span></div>
          <div class="big ${report.star >= 0 ? 'pnl-up' : 'pnl-down'}">${chgPct(report.star * 100)}</div></div>
      </div>
      <div class="codex-section">
        <h3>📊 出战队员战斗明细 · ${esc(report.date)} ${report.source === 'demo-simulated' ? '（离线演示行情）' : '（真实行情）'}</h3>
        <div class="table-wrap" style="max-height:none"><table>
          <thead><tr><th>队员</th><th>真实净值涨幅</th><th>vs 上证</th><th>vs 科创</th><th>倍率 / 加成</th><th>战斗后总战斗力</th><th>状态</th></tr></thead>
          <tbody>${report.rows.map(r => `<tr>
            <td><span class="stock-name">${esc(r.name)}</span><br><span class="code">Lv.${r.level || 1} ${esc(r.className)}</span></td>
            <td class="${r.investRet >= 0 ? 'pnl-up' : 'pnl-down'}"><b>${pct(r.investRet)}</b></td>
            <td>${cell(r.vs.sse)}</td><td>${cell(r.vs.star)}</td>
            <td class="code">${r.mults ? '输出 ×' + r.mults.dmg.toFixed(2) + '<br>承伤 ×' + r.mults.taken.toFixed(2) : '—'}
              ${r.mults && r.mults.setBonus >= 2 ? `<br>${r.mults.setBonus}件套` : ''}</td>
            <td><b>${nav(r.afterPowerNav)}</b>${r.healReceived ? `<br><span class="code pnl-up">回血 +${r.healReceived.toFixed(4)}</span>` : ''}
              ${r.levelUp ? `<br><span class="code pnl-up">⬆ Lv.${r.level} (+${r.xpGained}XP)</span>` : ''}</td>
            <td>${r.liquidated ? '<span class="tag bad">清盘</span>' : (r.revived ? '<span class="tag good">圣光复活</span>' : '')}
              ${r.talentPoints ? `<br><span class="tag gold">${r.talentPoints}天赋点</span>` : ''}</td>
          </tr>`).join('')}</tbody>
        </table></div>
      </div>
      ${report.synergies && report.synergies.length ? `<div class="codex-section">
        <h3>🧩 本日阵型与羁绊加成</h3>
        <div class="synergy-list">${report.synergies.map(s => `<span class="tag good">${esc(s)}</span>`).join('')}</div>
      </div>` : ''}
      <div class="codex-section">
        <h3>🗣️ 公会频道战报</h3>
        <div class="log-list">${report.lines.map(l => `<div>${esc(l)}</div>`).join('')}</div>
      </div>
      ${terminal ? `<div class="codex-section"><h3>📜 公会战绩碑</h3>
        <p>历史通关 <b>${meta.wins}</b> 次 · 最高周目 <b>${meta.bestChapter}</b> · 累计输出 <b>${meta.totalDamage.toFixed(1)} 万</b> · 成就 <b>${meta.achievements.length}/${D.ACHIEVEMENTS.length}</b></p>
      </div>` : ''}
      ${state.runAchievements.length ? `<div class="codex-section"><h3>🏅 本场解锁成就</h3><div class="ach-grid">${state.runAchievements.map(id => {
        const a = D.ACHIEVEMENTS.find(x => x.id === id);
        return a ? `<div class="ach"><b>${esc(a.name)}</b>${esc(a.desc)}</div>` : '';
      }).join('')}</div></div>` : ''}`;

    foot.innerHTML = terminal
      ? (state.phase === 'victory'
        ? `<button class="btn btn-primary" data-act="new-run">开启第 ${state.chapter + 1} 周目 →</button>`
        : `<button class="btn btn-danger" data-act="restart-run">重打本周目 ↺</button>`)
      : `<button class="btn btn-primary" data-act="next-day">进入下一交易日 →</button>`;
    modal.classList.remove('hidden');
  }

  function codexHTML() {
    return `
      <div class="codex-section"><h3>一、核心架构</h3>
        <p>玩家是「回本之家」公会团长。<b>每招募 1 名队员，就给他开一个独立的 100 万模拟账户，净值 1.0000 起步；净值即总战斗力</b>。你先建队员，再单独为他组织持仓，不是团队分仓。花名册人数不限，每个交易日最多派 <b>4 人</b>出战；跑赢指数就打魔王，跑输就从战斗力净值里直接扣战损。</p>
      </div>
      <div class="codex-section"><h3>二、结算公式（真实行情）</h3>
        <div class="formula">
          真实账户净值 = (现金 + 持仓×真实收盘价) ÷ 100万<br>
          当日净值涨幅 R = 今日真实账户净值 ÷ 上次结算净值 − 1<br>
          Δ = (R − 对应指数当日涨幅) × 100（百分点）<br>
          Δ &gt; 0：输出 = 昨日总战斗力 × Δ × 魔王受击系数 × 职业 × 专精(1.10) × 暴击(1.5) × 计策（单位：万战斗力点）<br>
          Δ &lt; 0：战损(万点) = 昨日总战斗力 × |Δ| × 魔王反击系数 × 职业减伤 × 全队光环 × 计策<br>
          战斗力净值扣减 = 战损(万点) ÷ 100（1万战斗力点 = 0.0100 净值）<br>
          总战斗力 = 真实账户净值 − 累计战损；跌破 ${nav(C.liquidationNav)} 清盘。
        </div>
        <p class="muted">指数采用真实上证指数 000001.SH 与科创50 000688.SH；交易按 100 股/手、T+1（按真实交易日锁定）、佣金万2.5最低5元、卖出印花税0.05%、主板±10%/科创创业板±20%。</p>
      </div>
      <div class="codex-section"><h3>三、职业模板（招募时选择）</h3>
        <div class="ach-grid">${D.CLASSES.map(c => `<div class="ach"><b>${c.icon} ${esc(c.name)}</b>【${esc(c.passiveName)}】${esc(c.passiveDesc)}<br><span class="muted">专精：${esc(c.affinitySector)}</span></div>`).join('')}</div>
      </div>
      <div class="codex-section"><h3>四、队员养成与组合机制</h3>
        <ul>
          <li><b>重命名</b>：点队员卡右上角 ✏️ 随时改代号，历史战报与交易流水同步改名，持仓/等级/净值不变。</li>
          <li><b>等级与称号</b>：等级上限 500 级；结算获得经验（出战保底 10、全胜 +8、暴击 +5）。成长收益递减：前 50 级快速成长，之后渐缓趋近输出 +30% / 战损 -15% 封顶；每 5 级 1 天赋点（满级 100 点）；每 20 级晋升一个称号，从「见习韭菜」一路到「传说股神」，共 26 阶。</li>
          <li><b>战斗姿态</b>：队员交易台切换「满仓突击 / 攻守均衡 / 风控守势」，分别对应进攻、均衡与回撤控制。</li>
          <li><b>阵型与羁绊</b>：均衡阵 / 锋矢阵（前 2 位主攻）/ 铁桶阵；同职业 +8% 输出、三职业以上战损 -8%、满编 +5% 输出与 +1 声望、同板块跨队员共振 +5%。</li>
          <li><b>套装与热点</b>：单人持有同板块 ≥2 只 2 件套（+5% 输出）、≥3 只 3 件套（+8% 输出 / -5% 战损）；金十快讯识别的热点板块命中持仓时输出 +6%，点快讯里的 🔥 板块标签可直接筛选股票池。</li>
          <li><b>队长与公会科技</b>：指定出战队长输出 +10%；用声望升级投研部（输出）、风控部（减战损）、交易通道（手续费折扣），最高各 3 级。</li>
          <li><b>魔王阶段</b>：魔王血量 ≤50% 进入狂暴阶段、≤25% 进入终局形态，反击与受击随之增强。</li>
        </ul>
        <div class="ach-grid">${D.STANCES.map(s => `<div class="ach"><b>${s.icon} ${esc(s.name)}</b>${esc(s.desc)}</div>`).join('')}</div>
        <div class="ach-grid" style="margin-top:6px">${D.FORMATIONS.map(f => `<div class="ach"><b>${f.icon} ${esc(f.name)}</b>${esc(f.desc)}</div>`).join('')}</div>
        <div class="ach-grid" style="margin-top:6px">${D.TECHS.map(t => `<div class="ach"><b>${t.icon} ${esc(t.name)}</b>${esc(t.desc)}（${t.baseCost} 起，每级 +${t.stepCost} 声望）</div>`).join('')}</div>
      </div>
      <div class="codex-section"><h3>五、组合查看器（📊 组合总览）</h3>
        <p>顶部「组合总览」汇总全团资产、折算总战斗力、跨队员合并持仓与板块暴露、净值 vs 双指数收益曲线、累计胜率/回撤/手续费和交易流水，并可一键导出<b>持仓 CSV / 交易流水 CSV</b>。花名册上方实时显示仓位比例与前五大板块暴露。</p>
      </div>
      <div class="codex-section"><h3>六、玩法流程</h3>
        <ul>
          <li><b>招募</b>：用声望招募新队员，每人自带 1.0000 净值 / 100 万，可随时改名。</li>
          <li><b>建仓</b>：点开队员，在真实 A 股池里自行买卖（或一键配仓），T+1 按真实交易日。</li>
          <li><b>编队</b>：勾选最多 4 人出战，设置队长、姿态、阵型和公会科技；其余候补或继续各自跑净值。</li>
          <li><b>结算</b>：每个真实交易日只可结算一次，按真实指数与持仓更新战斗力、打 BOSS / 扣战损。</li>
          <li><b>养成</b>：输出积累声望 → 升级科技 / 招更多队员 / 重募清盘者 / 通关开更高周目。</li>
        </ul>
      </div>
      <div class="codex-section"><h3>七、成就墙</h3>
        <div class="ach-grid">${D.ACHIEVEMENTS.map(a => {
          const got = E.loadMeta().achievements.includes(a.id);
          return `<div class="ach ${got ? '' : 'locked'}"><b>${got ? '🏅' : '🔒'} ${esc(a.name)}</b>${esc(a.desc)}</div>`;
        }).join('')}</div>
      </div>`;
  }

  // 正在输入的表单元素：重绘会打断输入/选择，需要跳过或恢复焦点
  function activeInputGuard() {
    const a = document.activeElement;
    if (!a) return null;
    const tag = (a.tagName || '').toUpperCase();
    const inTradeSearch = a.id === 'stock-keyword';
    // 输入法组字中：任何重绘都会掐断 IME，无条件冻结
    if (a.isContentEditable || imeComposing || (inTradeSearch && pendingRenderState)) {
      return { el: a, freeze: true };
    }
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return { el: a, freeze: false, inTradeSearch };
    }
    return null;
  }

  function render(state) {
    // 焦点保护：正在输入文字/代码时跳过本轮重绘（行情轮询的更新下轮补上）；
    // IME 组字期间则完全冻结并暂存状态，compositionend 后补渲染。
    const guard = activeInputGuard();
    if (guard && guard.freeze) { pendingRenderState = state; return; }
    if (guard && !guard.inTradeSearch) return;
    const hadFocus = guard && guard.inTradeSearch ? guard.el : null;
    const pos = hadFocus ? hadFocus.selectionStart : null;
    const totalAssets = state.members.reduce((s, m) => s + E.accountValue(state, m), 0);
    document.getElementById('hud-day').textContent = `已结算 ${state.settledCount} / ${C.maxDays} 交易日`;
    document.getElementById('hud-capital').textContent = '花名册资产 ' + money(totalAssets);
    document.getElementById('hud-renown').textContent = '声望 ' + state.renown;
    document.getElementById('hud-chapter').textContent = `第 ${state.chapter} 周目`;
    document.getElementById('hud-mode').textContent = state.mode === 'demo' ? '离线演示' : '实时行情';
    // 顶栏指数快讯：上证指数 / 科创50 实时价 + 涨跌幅
    [['hud-idx-sse', 'sse'], ['hud-idx-star', 'star']].forEach(([elId, key]) => {
      const el = document.getElementById(elId);
      if (!el) return;
      const q = indexQuote(state, key);
      if (!q) { el.innerHTML = '<span class="iq-name">' + (key === 'sse' ? '上证' : '科创50') + '</span> --'; return; }
      el.className = 'hud-chip idx-chip ' + q.dir;
      el.innerHTML = `<span class="iq-name">${esc(q.name)}</span> ${fmtIndexPrice(q.price)} `
        + `<b class="iq-chg">${q.chgStr} ${chgPct(q.chgPct)}</b>`;
    });
    const names = { roster: '招募与编队', trade: '交易进行中', report: '战报结算', victory: '屠魔成功', defeat: '挑战失败' };
    document.getElementById('phase-badge').textContent = names[state.phase] || '';
    document.getElementById('boss-list').innerHTML = renderBosses(state);
    renderHealth(state);
    renderRisk(state);
    document.getElementById('news-slot').innerHTML = renderNews(state);
    document.getElementById('guild-slot').innerHTML = renderGuild(state);
    document.getElementById('tactic-slot').innerHTML = renderTactics(state);
    document.getElementById('squad-slot').innerHTML = renderRoster(state);
    document.getElementById('trade-slot').innerHTML = renderTrade(state);

    const settledToday = state.snapshot && state.settledDates.includes(state.snapshot.tradeDate);
    const btn = document.getElementById('btn-settle');
    btn.disabled = state.phase !== 'trade' || settledToday || E.activeMembers(state).length === 0;
    btn.textContent = settledToday
      ? '今日已结算 · 等下一交易日'
      : (state.phase === 'trade' ? '⚔️ 收盘结算 · 开打！' : '⚔️ 收盘结算 · 开打！');
    document.getElementById('trade-date').textContent = state.snapshot
      ? (state.snapshot.tradeDate + ' · ' + state.snapshot.status.session)
      : '行情加载中';

    // 搜索框重绘后归还焦点与光标，保证连续输入不被打断
    if (hadFocus) {
      const box = document.getElementById('stock-keyword');
      if (box) { box.focus(); box.setSelectionRange(pos, pos); }
    }

    // 行情反应动画：只在价格签名变化时触发（避免首次加载/无变化时刷屏）
    const sig = marketSig(state);
    if (sig && lastMarketSig && sig !== lastMarketSig) triggerReactions(state);
    if (sig) lastMarketSig = sig;
  }

  function bindEvents() {
    document.addEventListener('click', ev => {
      const el = ev.target.closest('[data-act]');
      if (!el) return;
      const act = el.getAttribute('data-act');
      const id = el.getAttribute('data-id');
      const state = ctx.getState();
      let res;

      if (act === 'noop' || act === 'active-toggle') return;
      if (act === 'news-tab') {
        const kind = el.getAttribute('data-kind');
        loadNews(kind, kind.startsWith('search') ? newsKeyword : '', null, false);
        return;
      }
      if (act === 'news-search') {
        const kw = (document.getElementById('news-keyword') || {}).value || '';
        loadNews(newsKind.startsWith('search') ? newsKind : 'search_news', kw.trim(), null, false);
        return;
      }
      if (act === 'news-more') {
        if (newsFeed && newsFeed.nextCursor) {
          loadNews(newsFeed.kind, newsFeed.keyword || '', newsFeed.nextCursor, true);
        }
        return;
      }
      if (act === 'select-member') { selectedMemberId = id; render(state); return; }
      if (act === 'open-rename') {
        const m = state.members.find(x => x.id === id);
        if (!m) return;
        document.getElementById('rename-body').innerHTML = renameHTML(m);
        document.getElementById('rename-modal').classList.remove('hidden');
        const inp = document.getElementById('rename-input');
        if (inp) { inp.focus(); inp.select(); }
        return;
      }
      if (act === 'close-rename') {
        document.getElementById('rename-modal').classList.add('hidden');
        return;
      }
      if (act === 'do-rename') {
        const val = (document.getElementById('rename-input') || {}).value || '';
        res = E.renameMember(state, id, val);
        if (res.ok) {
          document.getElementById('rename-modal').classList.add('hidden');
          E.saveRun(state);
          render(state);
        }
        toast(res.msg);
        return;
      }
      if (act === 'open-portfolio') { renderPortfolioModal(state); return; }
      if (act === 'close-portfolio') {
        document.getElementById('portfolio-modal').classList.add('hidden');
        return;
      }
      if (act === 'export-csv') {
        const kind = el.getAttribute('data-kind') || 'holdings';
        const csv = E.exportCSV(state, kind);
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'battlestock-' + kind + '-' + (state.snapshot ? state.snapshot.tradeDate : 'run') + '.csv';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(a.href);
        toast('已导出 ' + (kind === 'trades' ? '交易流水' : '持仓明细') + ' CSV');
        return;
      }
      if (act === 'export-snapshot') {
        const json = E.exportSnapshot(state);
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'battlestock-save-' + (state.snapshot ? state.snapshot.tradeDate : 'run') + '.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(a.href);
        toast('已导出完整存档 JSON');
        return;
      }
      if (act === 'import-snapshot') {
        document.getElementById('snapshot-body').innerHTML = `
          <div class="codex-section">
            <p>选择之前导出的 <b>battlestock-save-*.json</b> 文件，导入后会覆盖当前进度。</p>
            <input type="file" id="snapshot-file" accept=".json,application/json">
          </div>
          <div class="modal-foot" style="padding:12px 0 0;border:0">
            <button class="btn btn-ghost" data-act="close-snapshot">取消</button>
            <button class="btn btn-primary" data-act="do-import-snapshot">📂 导入并覆盖</button>
          </div>`;
        document.getElementById('snapshot-modal').classList.remove('hidden');
        return;
      }
      if (act === 'close-snapshot') {
        document.getElementById('snapshot-modal').classList.add('hidden');
        return;
      }
      if (act === 'do-import-snapshot') {
        const file = document.getElementById('snapshot-file');
        if (!file || !file.files || !file.files[0]) { toast('请先选择存档文件'); return; }
        const reader = new FileReader();
        reader.onload = ev => {
          const res = E.importSnapshot(ev.target.result);
          if (res.ok) {
            ctx.setState(res.state);
            E.saveRun(res.state);
            document.getElementById('snapshot-modal').classList.add('hidden');
            document.getElementById('portfolio-modal').classList.add('hidden');
            toast(res.msg);
            ctx.onSnapshot(true);
          } else {
            toast(res.msg);
          }
        };
        reader.readAsText(file.files[0], 'utf-8');
        return;
      }
      if (act === 'curve-view') {
        const v = el.getAttribute('data-view');
        if (v === 'member') {
          const first = state.members.find(m => m.status === 'active' && m.daysFought > 0);
          curveView = 'member:' + (first ? first.id : '');
        } else {
          curveView = v;
        }
        renderPortfolioModal(state);
        return;
      }
      if (act === 'refresh-health') {
        M.health().then(h => {
          healthInfo = h;
          UI.setHealth && UI.setHealth(h);
          ctx.onSnapshot(true);
        }).catch(() => ctx.onSnapshot(true));
        return;
      }
      if (act === 'hot-sector') {
        const sec = el.getAttribute('data-sector');
        stockSector = stockSector === sec ? '' : sec;
        if (!selectedMemberId && state.members.length) selectedMemberId = state.members[0].id;
        toast(stockSector ? '已筛选板块：' + stockSector + '（再次点击取消）' : '已取消板块筛选');
        render(state);
        return;
      }
      if (act === 'open-recruit') {
        document.getElementById('recruit-body').innerHTML = recruitHTML();
        document.getElementById('recruit-modal').classList.remove('hidden');
        return;
      }
      if (act === 'close-recruit') {
        document.getElementById('recruit-modal').classList.add('hidden');
        return;
      }
      if (act === 'do-recruit') {
        const name = document.getElementById('recruit-name').value;
        const cls = document.getElementById('recruit-class').value;
        res = E.createMember(state, { name, classId: cls });
        if (res.ok) {
          selectedMemberId = res.member.id;
          document.getElementById('recruit-modal').classList.add('hidden');
          toast(res.msg);
          E.saveRun(state);
          render(state);
        } else toast(res.msg);
        return;
      }
      if (act === 'revive') { res = E.reviveMember(state, id); }
      else if (act === 'stance') { res = E.setStance(state, id, el.getAttribute('data-stance')); }
      else if (act === 'formation') { res = E.setFormation(state, id); }
      else if (act === 'captain') { res = E.setCaptain(state, id); }
      else if (act === 'tech') { res = E.upgradeTech(state, id); }
      else if (act === 'talent') { res = E.upgradeTalent(state, id, el.getAttribute('data-branch')); }
      else if (act === 'respec') { res = E.respecTalents(state, id); }
      else if (act === 'auto-selected') { res = E.autoBuild(state, selectedMemberId); }
      else if (act === 'buy') {
        res = E.tradeBuy(state, selectedMemberId, document.getElementById('buy-code').value,
          Number(document.getElementById('buy-lots').value));
      }
      else if (act === 'buy-frac') {
        // 快捷仓位：按现金 × 仓位比例反推手数（含佣金上限校验）
        const frac = parseFloat(el.getAttribute('data-frac')) || 0;
        const code = document.getElementById('buy-code').value;
        const m = state.members.find(x => x.id === selectedMemberId);
        const s = E.stockByCode(code);
        const q = state.snapshot && state.snapshot.stocks[code];
        if (!m || !s || !q || !q.price) { toast('请先选择有实时行情的股票'); return; }
        const feeMul = E.feeMultiplier(state, m);
        let n = Math.floor(m.cash * frac / (C.lotSize * q.price));
        while (n > 0) {
          const amount = n * C.lotSize * q.price;
          if (amount + E.buyFee(amount, feeMul) <= m.cash + 0.001) break;
          n--;
        }
        if (n < 1) { toast('现金不足以买入 1 手（' + s.name + ' 现价 ' + q.price.toFixed(2) + '）'); return; }
        document.getElementById('buy-lots').value = n;
        res = E.tradeBuy(state, selectedMemberId, code, n);
      }
      else if (act === 'sell') {
        const code = el.getAttribute('data-code');
        const lots = el.getAttribute('data-lots');
        const m = state.members.find(x => x.id === selectedMemberId);
        const pos = E.positionsOf(m).find(p => p.code === code);
        const n = lots === 'all' ? Math.floor(E.sellableQty(state, m, code) / C.lotSize) : Number(lots);
        res = E.tradeSell(state, selectedMemberId, code, n);
      }
      else if (act === 'sell-half') {
        // 半仓卖出：卖出可卖数量的一半（向下取整到整手）
        const code = el.getAttribute('data-code');
        const m = state.members.find(x => x.id === selectedMemberId);
        const sellable = m ? E.sellableQty(state, m, code) : 0;
        const n = Math.floor(sellable / 2 / C.lotSize);
        res = E.tradeSell(state, selectedMemberId, code, n);
      }
      else if (act === 'pick-stock') {
        const code = el.getAttribute('data-code');
        const sel = document.getElementById('buy-code');
        if (sel) sel.value = code;
        toast('已选中 ' + E.stockByCode(code).name);
        return;
      }
      else if (act === 'pick-market') {
        pickMarketStock(state, el.getAttribute('data-code'));
        return;
      }
      else if (act === 'tactic') { res = E.chooseTactic(state, id); }
      else if (act === 'settle') {
        res = E.settleDay(state);
        if (res.ok) {
          if (state.phase === 'victory' || state.phase === 'defeat') {
            if (!state.committed) { state.committed = true; E.commitRun(state); }
            E.clearRun();
          } else E.saveRun(state);
          render(state);
          renderReportModal(state, res.report);
          return;
        }
      }
      else if (act === 'next-day') {
        res = E.nextDay(state);
        if (res.ok) {
          document.getElementById('report-modal').classList.add('hidden');
          E.saveRun(state);
          render(state);
          ctx.onSnapshot();
          return;
        }
      }
      else if (act === 'new-run' || act === 'restart-run') {
        document.getElementById('report-modal').classList.add('hidden');
        ctx.onNewRun(act === 'new-run' ? state.chapter + 1 : state.chapter);
        return;
      }
      else if (act === 'refresh') { ctx.onSnapshot(true); return; }
      else if (act === 'toggle-mode') {
        const next = M.getMode() === 'live' ? 'demo' : 'live';
        M.setMode(next);
        state.mode = next;
        E.saveRun(state);
        toast(next === 'demo' ? '已切换离线演示（模拟行情）' : '已切换实时行情（需本地代理）');
        ctx.onSnapshot(true);
        return;
      }
      else return;

      if (res && !res.ok) toast(res.msg);
      else if (res && res.msg) toast(res.msg);
      E.saveRun(state);
      render(state);
    });

    document.addEventListener('input', ev => {
      if (ev.target.id === 'stock-keyword') {
        stockKeyword = ev.target.value;
        // 输入法组字中（isComposing）只更新变量不重绘，防止打断中文输入
        if (!ev.isComposing && !imeComposing) scheduleTradeSearch();
      }
    });
    document.addEventListener('compositionstart', () => { imeComposing = true; });
    document.addEventListener('compositionend', () => {
      imeComposing = false;
      scheduleTradeSearch();
      // 组字期间轮询攒下的待渲染状态在这里补上
      if (pendingRenderState) { const st = pendingRenderState; pendingRenderState = null; render(st); }
    });
    document.addEventListener('change', ev => {
      const state = ctx.getState();
      if (ev.target.id === 'stock-sector') {
        stockSector = ev.target.value;
        render(state);
      } else if (ev.target.id === 'curve-member') {
        curveView = 'member:' + ev.target.value;
        renderPortfolioModal(state);
      } else if (ev.target.getAttribute && ev.target.getAttribute('data-act') === 'active-toggle') {
        const res = E.toggleActive(state, ev.target.getAttribute('data-id'));
        if (res.ok) { E.saveRun(state); render(state); }
        else toast(res.msg);
      }
    });

    document.getElementById('btn-codex').addEventListener('click', () => {
      document.getElementById('codex-body').innerHTML = codexHTML();
      document.getElementById('codex-modal').classList.remove('hidden');
    });
    document.getElementById('btn-portfolio').addEventListener('click', () =>
      renderPortfolioModal(ctx.getState()));
    document.getElementById('btn-portfolio-close').addEventListener('click', () =>
      document.getElementById('portfolio-modal').classList.add('hidden'));
    document.getElementById('btn-snapshot-close').addEventListener('click', () =>
      document.getElementById('snapshot-modal').classList.add('hidden'));
    ['btn-codex-close', 'btn-codex-ok'].forEach(b => {
      document.getElementById(b).addEventListener('click', () =>
        document.getElementById('codex-modal').classList.add('hidden'));
    });
    document.getElementById('btn-report-close').addEventListener('click', () =>
      document.getElementById('report-modal').classList.add('hidden'));
    document.addEventListener('keydown', ev => {
      if (ev.target && ev.target.id === 'news-keyword' && ev.key === 'Enter') {
        ev.preventDefault();
        loadNews(newsKind.startsWith('search') ? newsKind : 'search_news', ev.target.value.trim(), null, false);
      }
      if (ev.target && ev.target.id === 'stock-keyword' && ev.key === 'Enter') {
        const ms = marketSearch;
        if (ms && !ms.loading && ms.items && ms.items.length) {
          ev.preventDefault();
          pickMarketStock(ctx.getState(), ms.items[0].code);
        }
      }
      if (ev.target && ev.target.id === 'rename-input' && ev.key === 'Enter') {
        ev.preventDefault();
        const btn = document.querySelector('[data-act="do-rename"]');
        if (btn) btn.click();
      }
      if (ev.key === 'Escape') {
        ['rename-modal', 'portfolio-modal', 'snapshot-modal'].forEach(k =>
          document.getElementById(k).classList.add('hidden'));
      }
    });

    document.getElementById('btn-new').addEventListener('click', () => {
      if (confirm('确定放弃当前进度，开启新周目吗？')) ctx.onNewRun(1);
    });
  }

  function recruitHTML() {
    return `<div class="codex-section" style="margin-bottom:10px">
      <label style="font-size:12px;font-weight:800">队员代号：</label>
      <input type="text" id="recruit-name" maxlength="14" placeholder="例如：韭菜小王 / 抄底老张" style="width:220px">
      <span class="muted">　招募费用 ${C.recruitCost} 声望 · 自带净值 1.0000 / 100 万</span>
    </div>
    <div class="hero-slot" style="padding:0;cursor:default;border:0;box-shadow:none;background:transparent">
      <label style="font-size:12px;font-weight:800;display:block;margin-bottom:6px">选择职业模板：</label>
      <select id="recruit-class" style="width:100%;max-width:none;padding:8px">${D.CLASSES.map(c =>
        `<option value="${c.id}">${c.icon} ${esc(c.name)} · 【${esc(c.passiveName)}】${esc(c.passiveDesc)}</option>`).join('')}</select>
    </div>
    <div class="modal-foot" style="padding:12px 0 0;border:0">
      <button class="btn btn-ghost" data-act="close-recruit">取消</button>
      <button class="btn btn-primary" data-act="do-recruit">✅ 确认招募</button>
    </div>`;
  }

  function init(context) { ctx = context; bindEvents(); }

  function refreshNews() {
    // 轮询刷新时若玩家正在输入关键词，不重绘以免丢失输入焦点
    const active = document.activeElement;
    if (active && active.id === 'news-keyword') return;
    return loadNews(newsKind, newsKeyword, null, false);
  }

  root.GameUI = { init, render, toast, setError, setHealth, loadNews, refreshNews, avatarSVG, bossSVG, codexHTML };
})(typeof self !== 'undefined' ? self : this);
