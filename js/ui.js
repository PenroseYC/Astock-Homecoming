/* Astock-Homecoming · 真实A股版界面 */
(function (root) {
  'use strict';

  const E = root.BattleStock;
  const M = root.MarketSource;
  const D = E.D;
  const C = E.C;
  const Trial = root.TrialEngine;          // v4.2 历练引擎（名人堂历练榜 / 成就墙）；Node 冒烟测试下可能为空
  const TrialData = root.TrialData || { TRIAL_ACHIEVEMENTS: [] };
  // 成就全集 = 主线成就 + 历练成就（单一来源：data.js ACHIEVEMENTS ∪ trialData.js TRIAL_ACHIEVEMENTS）
  const ALL_ACHIEVEMENTS = D.ACHIEVEMENTS.concat(TrialData.TRIAL_ACHIEVEMENTS || []);
  const achById = id => ALL_ACHIEVEMENTS.find(x => x.id === id) || null;

  let ctx = null;
  let selectedMemberId = null;
  let stockKeyword = '';
  let stockSector = '';
  let buyCodeSelected = ''; // 买入下拉当前选中的股票（跨 render 保持，避免行情刷新/异步加载重置）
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
  let klineCode = null;         // 当前展示K线的股票代码
  let klineData = null;         // {code, klines, loading, error, at}
  let klineSeq = 0;             // 防竞态：异步返回时序号不一致则丢弃
  let radarData = null;         // 战术雷达当前展示的指标数据 {code, latest, grade, ...}
  let radarCode = null;         // 雷达当前选中的股票代码
  let radarSeq = 0;
  let appraiseData = null;      // 鉴宝报告缓存 {code, report}
  let tradeSearchTimer = null;  // 输入防抖：避免每个按键/拼音组字都重绘面板
  let imeComposing = false;     // 中文输入法组字期间禁止重绘，否则 IME 会被掐断
  let pendingRenderState = null; // 组字期间暂存待渲染状态，结束后补渲染
  let lastMarketSig = null;      // 上次行情签名：仅在价格真正变化时触发反应动画
  let lastBubbleSig = null;      // v3.0.5 上次气泡签名：每轮行情快照（含首次）都弹实时涨跌气泡
  let bubbleDeferTimer = null;   // 弹窗打开时的补弹定时器

  // ===== v3.0.6 外科手术式刷新 =====
  // 区块写入器：新 HTML 与上次 authored HTML 一致时直接跳过写入——
  // 不闪动、不重置滚动/悬停/输入；变化时写入后按序恢复可滚动子元素的滚动位置。
  // 解决「每 20s 行情轮询整页重绘 → 选股列表滚动被打断、界面跟着抖动」的问题。
  const lastAuthoredHTML = new Map();
  function captureScrolls(el) {
    const out = [];
    // 容器自身也可滚动（内部重写不会自动保留其 scrollTop，必须显式恢复）
    if (el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2) out.push([-1, el.scrollTop, el.scrollLeft]);
    const all = el.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const n = all[i];
      if (n.clientHeight > 0 && n.scrollHeight > n.clientHeight + 2) out.push([i, n.scrollTop, n.scrollLeft]);
    }
    return out;
  }
  function restoreScrolls(el, map) {
    if (!map || !map.length) return;
    const all = el.querySelectorAll('*');
    for (let k = 0; k < map.length; k++) {
      const idx = map[k][0];
      if (idx === -1) {
        try { el.scrollTop = map[k][1]; el.scrollLeft = map[k][2]; } catch (e) { /* ignore */ }
        continue;
      }
      const n = all[idx];
      if (n && n.clientHeight > 0 && n.scrollHeight > n.clientHeight + 2) {
        try { n.scrollTop = map[k][1]; n.scrollLeft = map[k][2]; } catch (e) { /* ignore */ }
      }
    }
  }
  function sectionWriter(id) {
    return {
      set innerHTML(html) {
        const el = document.getElementById(id);
        if (!el) return;
        if (lastAuthoredHTML.get(id) === html) return;
        lastAuthoredHTML.set(id, html);
        const scrolls = captureScrolls(el);
        el.innerHTML = html;
        restoreScrolls(el, scrolls);
      },
      get innerHTML() {
        const el = document.getElementById(id);
        return el ? el.innerHTML : '';
      }
    };
  }
  // ===== 军师自动驾驶 =====
  let apLoading = null;          // { memberId, done, total } 正在拉因子面板
  let apSeq = 0;                 // 防竞态序号
  let apError = '';              // 最近一次失败原因
  let apPreview = null;          // { memberId, report } 预览结果
  let apReportOpen = false;      // 说明书是否展开
  let apTuneOpen = null;         // 正在展开参数面板的 memberId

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
  // 供分享卡抽金句（避免 share.js 反向依赖 ui.js 内部）
  const QUIPS_EXPORT = [].concat(QUIPS.member.up1, QUIPS.member.up2, QUIPS.member.up3,
    QUIPS.member.down1, QUIPS.member.down2, QUIPS.member.down3,
    QUIPS.boss.hurt1, QUIPS.boss.hurt2, QUIPS.boss.hurt3,
    QUIPS.boss.smug1, QUIPS.boss.smug2, QUIPS.boss.smug3);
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
  // v3.0.5 实时涨跌气泡：数字为主体，大波动追加台词（红涨绿跌）。
  // 用 fixed 定位挂在 body 上、按宿主元素实时坐标锚定——避免被后续
  // render 的 innerHTML 重建整块清掉（fetchUniverse/新闻刷新都会重绘）。
  function showQuoteBubble(host, chg, quip) {
    if (!host || !isFinite(chg)) return;
    const rect = host.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) return;
    if (host._quoteBubble) host._quoteBubble.remove();
    const b = document.createElement('div');
    b.className = 'quote-bubble ' + (chg >= 0 ? 'up' : 'down') + (Math.abs(chg) >= 3 ? ' strong' : '');
    b.innerHTML = '<b>' + (chg >= 0 ? '+' : '') + Number(chg).toFixed(2) + '%</b>'
      + (quip ? '<span>' + esc(quip) + '</span>' : '');
    b.style.left = (rect.left + rect.width / 2) + 'px';
    b.style.top = Math.max(6, rect.top - 4) + 'px';
    document.body.appendChild(b);
    host._quoteBubble = b;
    setTimeout(() => b.classList.add('hide'), 3600);
    setTimeout(() => {
      b.remove();
      if (host._quoteBubble === b) host._quoteBubble = null;
    }, 4100);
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

  // v3.0.5 每轮行情快照的实时气泡：队员=组合实时涨跌幅（相对上一结算净值），
  // 魔王=对应指数涨跌幅；≥1% 追加台词、≥3% 强化样式、≥5% 最高档台词。
  // 与 triggerReactions（动画，仅价格变化时触发）互补：气泡含首次加载，休市也能呈现。
  function showLiveBubbles(state) {
    const snap = state.snapshot;
    if (!snap) return;
    for (const m of state.members) {
      if (m.status !== 'active') continue;
      const chg = memberDayChgPct(state, m);
      if (!isFinite(chg)) continue;
      const tier = pickTier(chg);
      const quip = tier ? pick(QUIPS.member[tier > 0 ? 'up' + tier : 'down' + (-tier)]) : '';
      document.querySelectorAll('.avatar[data-member="' + m.id + '"]').forEach(av => {
        showQuoteBubble(av.closest('.hero-slot') || av.closest('.hero-detail-head') || av.parentElement, chg, quip);
      });
    }
    for (const b of D.BOSSES) {
      const idx = snap.indices && snap.indices[b.id];
      if (!idx || idx.chgPct == null || !isFinite(idx.chgPct)) continue;
      const tier = pickTier(idx.chgPct);
      const kind = idx.chgPct > 0 ? 'hurt' : 'smug';
      const quip = tier ? pick(QUIPS.boss[kind + Math.abs(tier)]) : '';
      document.querySelectorAll('.boss-portrait[data-boss="' + b.id + '"]').forEach(p => {
        showQuoteBubble(p.closest('.boss-card') || p.parentElement, idx.chgPct, quip);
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
  // v2.10 长局优化：曲线点数超限时等距抽稀（保留首尾），SVG 渲染开销不随存档无限增长
  function thinPoints(arr, max) {
    if (!Array.isArray(arr) || arr.length <= (max || 150)) return arr;
    const cap = max || 150;
    const out = [];
    const step = (arr.length - 1) / (cap - 1);
    for (let i = 0; i < cap; i++) out.push(arr[Math.round(i * step)]);
    return out;
  }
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

  // v2.8 登录奖励弹窗：+声望 / 补发天数 / 连续登录天数 / 距休整进度
  function showLoginGift(gift, state) {
    const mask = document.getElementById('login-modal');
    const body = document.getElementById('login-body');
    if (!mask || !body || !gift || !gift.ok) return;
    const streak = gift.streak || 1;
    const rest = state ? restDaysText(state) : '';
    body.innerHTML = `
      <div style="text-align:center;padding:6px 0 2px">
        <div style="font-size:34px;line-height:1">🎁</div>
        <div style="font-size:22px;font-weight:900;color:var(--gold,#e8b34b);margin:6px 0">声望 +${gift.amount}</div>
        <div class="muted" style="font-size:12px">${gift.days > 1 ? '漏登补发 ' + (gift.days - 1) + ' 天（上限 30 天）· ' : ''}连续登录 <b>${streak}</b> 天${streak >= 3 ? ' 🔥' : ''}</div>
        ${rest ? `<div class="muted" style="font-size:12px;margin-top:4px">🌙 ${rest}</div>` : ''}
      </div>`;
    mask.classList.remove('hidden');
  }
  function closeLoginGift() {
    const mask = document.getElementById('login-modal');
    if (mask) mask.classList.add('hidden');
  }

  // v2.8 距离下一次 14 日季度休整的进度文案
  function restDaysText(state) {
    const total = Number(state && state.totalSettledDays) || 0;
    const mod = total % 14;
    if (total > 0 && mod === 0) return '今日季度休整：全员血量已回满';
    return '距季度休整还剩 ' + (14 - mod) + ' 天（结算满 14 日全员回满血）';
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

  function portrait(kind, id, fallbackSVG, idx, phase) {
    return root.GamePortraits
      ? root.GamePortraits.wrap(kind, id, fallbackSVG, idx, phase)
      : fallbackSVG;
  }
  function bossPhase(bs) {
    if (!bs || !bs.maxHp) return null;
    const r = bs.hp / bs.maxHp;
    if (r <= 0.25) return 'final';
    if (r <= 0.50) return 'enraged';
    return null;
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
    // A3：只渲染本周值守的魔王（activeBosses），非值守的隐藏
    const activeIds = state.activeBosses || D.DEFAULT_BOSSES || ['sse', 'star'];
    const weeklySet = new Set(D.WEEKLY_BOSS_POOL || []);
    return D.BOSSES.filter(b => activeIds.includes(b.id)).map(b => {
      const bs = state.bosses[b.id];
      const idx = snap ? snap.indices[b.id] : null;
      const q = indexQuote(state, b.id);
      const dead = !bs || bs.hp <= 0;
      const isWeekly = weeklySet.has(b.id);
      return `<div class="boss-card ${dead ? 'dead' : ''}">
        ${dead ? '<div class="bench-mark">已击破</div>' : ''}
        <div class="boss-top">
          <div class="boss-portrait" data-boss="${b.id}">${portrait('boss', b.id, bossSVG(b.id), 0, bossPhase(bs))}</div>
          <div class="boss-info">
            <h3>${esc(b.name)}${isWeekly ? ' <span class="tag gold" style="font-size:10px">本周值守</span>' : ''}</h3>
            <div class="boss-title">${esc(b.title)} · ${esc(b.indexCode)}</div>
            <div class="boss-quote">${esc(b.quote)}</div>
          </div>
        </div>
        <div class="index-quote ${q ? q.dir : ''}">${indexQuoteHTML(q)}</div>
        <div class="hp-label"><span>魔王护盾（万血量）</span><span>${bs ? bs.hp.toFixed(1) : '—'} / ${bs ? bs.maxHp.toFixed(1) : '—'} 万</span></div>
        ${bs ? hpBar(bs.hp / bs.maxHp) : ''}
        <div class="boss-tags">
          <span class="tag good">跑赢 ×${b.dmgCoef}</span>
          <span class="tag bad">${esc(b.attackName)} ×${b.atkCoef}</span>
          ${idx ? `<span class="tag purple">今日结算基准 ${chgPct(idx.chgPct)}</span>` : ''}
          ${isWeekly ? '<span class="tag gold">轮换副本</span>' : ''}
        </div>
        ${bossCalHTML(state, b.id)}
      </div>`;
    }).join('');
  }

  // v2.9 魔王阶段日程预告（估算值）：按近期均值外推血量路径与阶段切换点
  function bossCalHTML(state, bid) {
    if (!E.bossSkillCalendar) return '';
    const cal = E.bossSkillCalendar(state, 5);
    const b = (cal.bosses || []).find(x => x.bid === bid);
    if (!b || !cal.basedOnDays) return '';
    const cls = ph => ph === '终局形态' ? 'danger' : (ph === '狂暴阶段' ? 'warn' : '');
    const items = b.path.map(p =>
      `<span class="boss-cal-item ${cls(p.phase)}" title="预计剩余 ${p.estHp} 万 · 日均承伤约 ${p.estHurt} HP">
        <b>D+${p.day}</b> ${p.estHp}万 ${p.phase}</span>`).join('');
    const note = b.path.find(p => p.note);
    return `<div class="boss-cal">
      <div class="boss-cal-title">📅 阶段日程（按近 ${cal.basedOnDays} 日均值估算）</div>
      <div class="boss-cal-items">${items}</div>
      ${note ? `<div class="boss-cal-note">${esc(note.note)}</div>` : ''}
      <div class="muted" style="font-size:10px;margin-top:3px">近 5 日日均输出 ${b.avgDmg} 万 · 阶段切换取决于真实行情，仅供提前调仓参考</div>
    </div>`;
  }

  function fmtNewsTime(t) {
    const m = String(t || '').match(/(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    return m ? (m[2] + '-' + m[3] + ' ' + m[4]) : (t || '');
  }

  function sectorHints(text) {
    const s = String(text || '');
    return D.SECTORS.filter(sec => s.includes(sec)).slice(0, 3);
  }

  async function loadNews(kind, keyword, cursor, append, opts) {
    newsKind = kind || 'flash';
    newsKeyword = keyword || '';
    // v3.0.6 后台轮询刷新（opts.background）：不渲染「加载中」中间态——
    // 否则每轮轮询 news-slot 会经历 原内容→转圈→原内容 的重写，页面跟着抖
    const background = !!(opts && opts.background);
    if (M.getMode() === 'demo') {
      newsFeed = null;
      newsError = '';
      newsLoading = false;
      if (ctx) render(ctx.getState());
      return;
    }
    newsLoading = true;
    newsError = '';
    if (ctx && !background) render(ctx.getState());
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
    buyCodeSelected = code;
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
    const slot = sectionWriter('health-slot');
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
    const slot = sectionWriter('risk-slot');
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
    // v2.10 B7 战术预设：3 个槽位，保存当前配置快照 / 一键应用到全队
    const presets = Array.isArray(state.tacticsPresets) ? state.tacticsPresets : [null, null, null];
    const presetRow = presets.map((p, i) => {
      const summary = p
        ? `${esc(p.name)} · ${(D.STANCES.find(s => s.id === p.stance) || {}).name || p.stance} · ${(D.FORMATIONS.find(f => f.id === p.formation) || {}).name || p.formation}${p.templateId ? ' · ' + ((root.AutoPilot.TEMPLATE_BY_ID[p.templateId] || {}).name || p.templateId) : ''}`
        : `<span class="muted">空槽位</span>`;
      return `<div class="preset-item">
        <div><b>.slot ${i + 1}</b> ${summary}</div>
        <div style="display:flex;gap:4px">
          <button class="btn btn-mini" data-act="preset-save" data-slot="${i}"
            title="把队长姿态 + 当前阵型 + 托管军师模板存进这个槽位">💾 存</button>
          <button class="btn btn-mini" data-act="preset-apply" data-slot="${i}" ${p ? '' : 'disabled'}>⚡ 应用</button>
        </div>
      </div>`;
    }).join('');
    return `<div class="guild-card">
      <div class="formation-list">${formations}</div>
      ${hot}
      <div class="tech-list">${techs}</div>
      <div class="talent-head" style="margin-top:8px"><span>⚡ 战术预设</span>
        <span class="muted" style="font-size:10px">存 → 快照当前配置；应用 → 一键切换全队</span></div>
      <div class="preset-list">${presetRow}</div>
    </div>`;
  }

  function curveSVG(curve, view) {
    const pts = thinPoints(curve || [], 160);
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
        <div class="stat-box"><small>累计输出 / 累计承伤</small><b>${a.totalDamage.toFixed(1)} 万 / ${Math.round(a.totalTaken || 0)} HP</b></div>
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
      <div class="codex-section"><h3>💼 全团合并持仓（${a.holdings.length} 只${a.holdings.length > 60 ? ' · 显示前 60 只' : ''}）</h3>
        <div class="table-wrap" style="max-height:280px"><table>
          <thead><tr><th>股票</th><th>板块</th><th>合计股数</th><th>市值</th><th>浮盈</th><th>组合权重</th></tr></thead>
          <tbody>${a.holdings.slice(0, 60).map(h => `<tr>
            <td><span class="stock-name">${esc(h.name)}</span><br><span class="code">${h.code}</span></td>
            <td>${esc(h.sector)}</td><td>${h.qty}</td><td>${money(h.marketValue)}</td>
            <td class="${h.pnl >= 0 ? 'pnl-up' : 'pnl-down'}">${h.pnl >= 0 ? '+' : ''}${money(h.pnl)} (${E.signed(h.pnlPct, 2)}%)</td>
            <td>${h.weight}%</td>
          </tr>`).join('') || '<tr><td colspan="6" class="empty-hint">暂无持仓</td></tr>'}</tbody>
        </table></div>
      </div>
      <div class="codex-section"><h3>📜 交易流水（${a.tradesCount} 笔${tradeDayFilter ? ' · 筛选 ' + esc(tradeDayFilter) : ''}）</h3>
        <div style="margin:0 0 6px;display:flex;gap:8px;align-items:center">
          <span class="muted" style="font-size:11px">按交易日筛选：</span>
          <select data-act="trade-day-filter" style="max-width:150px">
            <option value="" ${tradeDayFilter === '' ? 'selected' : ''}>全部交易日</option>
            ${[...new Set((state.trades || []).map(t => t.date))].sort().reverse().map(d =>
              `<option value="${d}" ${tradeDayFilter === d ? 'selected' : ''}>${d}</option>`).join('')}
          </select>
        </div>
        <div class="table-wrap" style="max-height:240px"><table>
          <thead><tr><th>交易日</th><th>队员</th><th>股票</th><th>方向</th><th>数量</th><th>成交价</th><th>费用</th></tr></thead>
          <tbody>${(state.trades || []).filter(t => !tradeDayFilter || t.date === tradeDayFilter).slice(-30).reverse().map(t => `<tr>
            <td>${esc(t.date)}</td><td>${esc(t.memberName)}</td>
            <td>${esc(t.stockName)} <span class="code">${t.code}</span></td>
            <td class="${t.side === 'buy' ? 'pnl-up' : 'pnl-down'}">${t.side === 'buy' ? '买入' : '卖出'}</td>
            <td>${t.qty}</td><td>${t.price.toFixed(2)}</td><td>${t.fee.toFixed(2)}</td>
          </tr>`).join('') || '<tr><td colspan="7" class="empty-hint">该交易日还没有交易记录</td></tr>'}</tbody>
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
      <button class="btn btn-small" data-act="open-hall">📜 名人堂</button>
      <button class="btn btn-primary" data-act="close-portfolio">关闭</button>`;
    modal.classList.remove('hidden');
  }

  // S5 名人堂弹窗（从组合总览入口打开）
  function renderHallModal(state) {
    const modal = document.getElementById('hall-modal');
    if (!modal) return;
    document.getElementById('hall-body').innerHTML = hallHTML();
    modal.classList.remove('hidden');
  }

  // ===== 个股K线（Q1）：/api/history 60 日，SVG 蜡烛图 + 量柱 + MA =====
  // 选中成员变化时，若 K 线展示的股票不在其池内则收起（简化：始终保留，便于对比）
  // ===== A1 战术雷达：六指标 SVG 六边形面板 =====
  const RADAR_AXES = [
    { key: 'rsiScore', label: '狂暴值', hint: 'RSI 0-100：<30 超卖 / >75 超买' },
    { key: 'macdScore', label: '能量符文', hint: 'MACD 金叉=满值，死叉=0' },
    { key: 'adxScore', label: '战场风向', hint: 'ADX 0-100：>25 趋势强劲' },
    { key: 'bollScore', label: '结界范围', hint: '布林位置 0下轨~1上轨' },
    { key: 'atrScore', label: '风险烈度', hint: 'ATR% 越高波动越大' },
    { key: 'volScore', label: '兵力集结', hint: '量比 >1.5 放量' }
  ];
  function radarScores(latest) {
    if (!latest) return null;
    const clamp01 = v => Math.max(0, Math.min(1, v));
    // RSI：30→0, 50→0.5, 70→1（中性偏上为佳）
    const rsi = latest.rsi;
    const rsiScore = rsi == null ? 0.5 : clamp01((rsi - 30) / 40);
    // MACD：金叉近=1，死叉近=0，无交叉按 hist 符号
    const cross = latest.macdCross || {};
    const macdScore = cross.gold != null && (cross.dead == null || cross.gold <= cross.dead)
      ? clamp01(1 - (cross.gold || 0) / 10)
      : cross.dead != null ? clamp01(1 - (cross.dead || 0) / 10) * 0.3
      : (latest.macdHist || 0) > 0 ? 0.7 : 0.3;
    const adxScore = clamp01((latest.adx || 0) / 50);
    const bollScore = latest.bollPos == null ? 0.5 : clamp01(latest.bollPos);
    const atrScore = latest.atrPct == null ? 0.5 : clamp01(latest.atrPct / 6);
    const volScore = latest.volRatio == null ? 0.5 : clamp01((latest.volRatio - 0.5) / 2);
    return { rsiScore, macdScore, adxScore, bollScore, atrScore, volScore };
  }
  function radarSVG(scores) {
    if (!scores) return '<div class="muted">暂无指标数据</div>';
    const cx = 90, cy = 90, R = 68;
    const n = RADAR_AXES.length;
    const pt = (i, r) => {
      const ang = -Math.PI / 2 + i * 2 * Math.PI / n;
      return [cx + Math.cos(ang) * R * r, cy + Math.sin(ang) * R * r];
    };
    const vals = RADAR_AXES.map(a => scores[a.key] || 0);
    const grid = [0.25, 0.5, 0.75, 1].map(f =>
      RADAR_AXES.map((_, i) => pt(i, f).join(',')).join(' ')).join(' ');
    const shape = vals.map((v, i) => pt(i, Math.max(0.05, v)).join(',')).join(' ');
    const labels = RADAR_AXES.map((a, i) => {
      const [x, y] = pt(i, 1.22);
      return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="10" fill="#2b1a10" text-anchor="middle" font-weight="bold">${a.label}</text>`;
    }).join('');
    return `<svg viewBox="0 0 180 190" class="radar-svg" style="width:190px;height:200px">
      ${[0.25, 0.5, 0.75, 1].map(f =>
        `<polygon points="${RADAR_AXES.map((_, i) => pt(i, f).join(',')).join(' ')}" fill="none" stroke="#d8c9a3" stroke-width="0.7"/>`).join('')}
      ${RADAR_AXES.map((_, i) => { const [x1, y1] = pt(i, 0), [x2, y2] = pt(i, 1); return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#d8c9a3" stroke-width="0.7"/>`; }).join('')}
      <polygon points="${shape}" fill="rgba(242,182,61,0.35)" stroke="#e5b63c" stroke-width="2" stroke-linejoin="round"/>
      ${vals.map((v, i) => { const [x, y] = pt(i, Math.max(0.05, v)); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" fill="#c9503b"/>`; }).join('')}
      ${labels}
    </svg>`;
  }
  function radarHTML() {
    const d = radarData;
    if (!d) return '';
    // 加载中：骨架屏
    if (d.loading) {
      return `<div class="radar-card">
        <div class="radar-head"><h4>📡 战术雷达 <span class="muted">${esc(d.code || '')}</span></h4>
          <span class="tag" style="background:#8a7a5f;color:#fff">分析中…</span></div>
        <div class="appraise-loading">
          <div class="spinner"></div>
          <div class="appraise-loading-text">正在计算六指标雷达…<br>
            <span class="muted" style="font-size:10px">与鉴宝报告共用一次请求，稍候即出</span></div>
        </div>
      </div>`;
    }
    if (d.error && !d.latest) {
      return `<div class="radar-card">
        <div class="radar-head"><h4>📡 战术雷达 <span class="muted">${esc(d.code || '')}</span></h4></div>
        <div class="muted">${esc(d.error)}</div>
        <div style="margin-top:8px"><button class="btn btn-mini" data-act="appraise-stock" data-code="${esc(d.code || radarCode)}">🔄 重试</button></div>
      </div>`;
    }
    const scores = radarScores(d.latest);
    const grade = d.grade || '—';
    const gradeColor = { S: '#e5b63c', A: '#2fa86a', B: '#3b82f6', C: '#e67e22', D: '#c9503b' }[grade] || '#888';
    const latest = d.latest || {};
    const rows = [
      ['狂暴值 RSI', latest.rsi != null ? latest.rsi.toFixed(1) : '—', latest.rsi < 30 ? '超卖' : latest.rsi > 75 ? '超买' : '中性'],
      ['能量符文 MACD', latest.macdDIF != null ? 'DIF ' + latest.macdDIF.toFixed(2) : '—',
        (latest.macdCross && latest.macdCross.gold != null) ? '金叉 ' + latest.macdCross.gold + '日前' :
        (latest.macdCross && latest.macdCross.dead != null) ? '死叉 ' + latest.macdCross.dead + '日前' : '无交叉'],
      ['战场风向 ADX', latest.adx != null ? latest.adx.toFixed(1) : '—', latest.adx > 25 ? '趋势强劲' : '震荡市'],
      ['结界位置 BOLL', latest.bollPos != null ? (latest.bollPos * 100).toFixed(0) + '%' : '—',
        latest.bollPos < 0.15 ? '跌破下轨' : latest.bollPos > 0.85 ? '突破上轨' : '轨内'],
      ['风险烈度 ATR', latest.atrPct != null ? latest.atrPct.toFixed(2) + '%' : '—',
        latest.atrPct > 6 ? '极端波动' : latest.atrPct > 3 ? '高波动' : '温和'],
      ['兵力集结 量比', latest.volRatio != null ? latest.volRatio.toFixed(2) + '×' : '—',
        latest.volRatio > 2 ? '巨量' : latest.volRatio > 1.3 ? '放量' : latest.volRatio < 0.7 ? '缩量' : '平量']
    ];
    return `<div class="radar-card">
      <div class="radar-head"><h4>📡 战术雷达 <span class="muted">${esc(radarCode || '')}</span></h4>
        <span class="tag" style="background:${gradeColor};color:#fff">评级 ${grade}</span></div>
      <div class="radar-body">
        <div class="radar-chart">${radarSVG(scores)}</div>
        <div class="radar-metrics">${rows.map(r =>
          `<div class="radar-row"><span class="radar-label">${r[0]}</span>
           <b class="radar-val">${esc(r[1])}</b><span class="muted radar-note">${esc(r[2])}</span></div>`).join('')}
        </div>
      </div>
      <div class="muted radar-src">${d.local ? '本地计算（js/indicators.js）' : '服务端计算（/api/indicators）'} · 缓存 10 分钟</div>
    </div>`;
  }
  // ===== S1 军师卡槽 =====
  function renderStrategist(state) {
    const slot = sectionWriter('strategist-slot');
    if (!slot) return;
    const m = state.members.find(x => x.id === selectedMemberId);
    if (!m) { slot.innerHTML = ''; return; }
    const S = root.GameStrategies;
    if (!S) { slot.innerHTML = '<div class="muted">策略模块未加载</div>'; return; }
    const canEquip = state.phase === 'trade' && state.renown >= (strategistCard && strategistCard.strategyId ? S.STRATEGIES.find(s => s.id === strategistCard.strategyId).cost : 30);
    const cards = S.STRATEGIES.map(s => {
      const equipped = strategistCard && strategistCard.memberId === m.id && strategistCard.strategyId === s.id;
      const result = strategistResults[m.id];
      return `<button class="strategist-btn ${equipped ? 'active' : ''}" data-act="equip-strategist" data-id="${m.id}" data-strategy="${s.id}"
        ${state.phase !== 'trade' || state.renown < s.cost ? 'disabled' : ''}
        title="${esc(s.desc)} 花 ${s.cost} 声望">
        <span class="strategist-name">${s.name}</span>
        <span class="strategist-desc">${esc(s.desc)}</span>
        <span class="strategist-cost">${s.cost}声望</span>
        ${equipped && result ? `<span class="strategist-result ${result.beat ? 'win' : 'lose'}">${result.beat ? '🏆' : '🤖'} ${result.excess > 0 ? '+' : ''}${result.excess}%</span>` : ''}
      </button>`;
    }).join('');
    slot.innerHTML = `<div class="strategist-card">
      <div class="strategist-head"><h4>🧠 AI 军师 <span class="muted">${esc(m.name)} · 装备 1 张策略卡</span></h4>
        ${strategistCard && strategistCard.memberId === m.id ? `<button class="btn btn-mini" data-act="unequip-strategist" data-id="${m.id}">卸下</button>` : ''}
      </div>
      <div class="strategist-list">${cards}</div>
      ${strategistCard && strategistCard.memberId === m.id ? `<div class="muted strategist-note">军师将用该策略模拟此股历史走势，结算时对比「vs 军师」列</div>` : ''}
    </div>`;
  }

  async function runStrategistBacktest(state, memberId, strategyId) {
    const m = state.members.find(x => x.id === memberId);
    if (!m) return;
    const S = root.GameStrategies;
    if (!S) return;
    // 取该队员持仓最多的股票做回测标的（或默认第一只）
    const posList = E.positionsOf(m);
    const code = posList.length ? posList[0].code : (state.snapshot ? Object.keys(state.snapshot.stocks)[0] : null);
    if (!code) { toast('暂无可回测的股票'); return; }
    const klines = await M.fetchKlines(code, 120);
    if (!klines.length) { toast('历史数据不足，无法回测'); return; }
    // 成员净值曲线：用 state.history 的 afterPowerNav
    const memberCurve = state.history.map(h => {
      const r = h.rows.find(x => x.memberId === memberId);
      return r ? r.afterPowerNav : null;
    }).filter(v => v != null);
    const cmp = S.compareWithStrategist(memberCurve.length ? memberCurve : [1], strategyId, klines);
    if (!cmp.ok) { toast('回测失败：' + cmp.reason); return; }
    strategistResults[memberId] = { strategyId, ...cmp };
    renderStrategist(state);
    toast(cmp.beat ? '🏆 跑赢军师！超额 ' + cmp.excess + '%' : '🤖 被军师超越，差距 ' + Math.abs(cmp.excess) + '%');
  }

  // ===== S2 公会侦察兵：免费多指数信号扫描 + 筛选 =====
  const SCOUT_TTL = 30 * 60 * 1000; // 结果缓存 30 分钟
  // 可选扫描范围：我的股票池 / 五大指数成分股（成分股名单由服务端 /api/constituents 按需提供，不预缓存）
  const SCOUT_UNIVERSES = [
    { id: 'pool', name: '我的股票池', desc: '基础36 + 沪深300 + 科创50 + 自选' },
    { id: 'hs300', name: '沪深300', desc: '300 只' },
    { id: 'zz500', name: '中证500', desc: '500 只' },
    { id: 'kc100', name: '科创100', desc: '100 只' },
    { id: 'kc50', name: '科创50', desc: '50 只' },
    { id: 'sh50', name: '上证50', desc: '50 只' }
  ];
  let scoutIndex = 'pool';       // 当前选中的扫描范围
  let scoutResultsByUniverse = {}; // 每个范围独立缓存 {at, items, total}
  let scoutProgress = null;      // {done, total, found} 扫描进度（驱动过场浮层）
  let scoutCancel = false;       // 取消标记
  let scoutLoading = false;
  let scoutResults = null;       // 兼容旧字段：当前范围的最近结果
  // 筛选栏状态：信号条件（多选，AND）+ 评分门槛 + 评级 + 板块 + 排序
  let scoutFilters = { gold: false, vol: false, brk: false, rsi: false, minScore: 4, grade: '', sector: '', sort: 'score' };

  function scoutPoolFor(state) {
    if (scoutIndex === 'pool') {
      const base = buildStockPool(state);
      // 基础范围包含科创50：点击侦察时才按需拉取成分股并合并（不预缓存）
      return M.fetchConstituents('kc50').then(r => {
        const seen = new Set(base.map(s => s.code));
        const items = base.slice();
        for (const s of (r.items || [])) {
          if (s && s.code && !seen.has(s.code)) { seen.add(s.code); items.push(s); }
        }
        return { items, name: '我的股票池' };
      }).catch(() => ({ items: base, name: '我的股票池' }));
    }
    return M.fetchConstituents(scoutIndex).then(r => ({
      items: r.items || [], name: r.name || scoutIndex, error: r.error || ''
    }));
  }

  function showScoutOverlay(label) {
    const ov = document.getElementById('scout-overlay');
    if (!ov) return;
    ov.classList.remove('hidden');
    const lb = document.getElementById('scout-overlay-label');
    if (lb) lb.textContent = label;
    updateScoutOverlay(0, 1, 0);
  }
  function updateScoutOverlay(done, total, found) {
    const pct = total > 0 ? Math.min(100, Math.round(done / total * 100)) : 0;
    const bar = document.getElementById('scout-overlay-bar');
    if (bar) bar.style.width = pct + '%';
    const st = document.getElementById('scout-overlay-stat');
    if (st) st.textContent = '已分析 ' + done + ' / ' + total + ' 只 · 已发现 ' + found + ' 条矿脉';
    const pc = document.getElementById('scout-overlay-pct');
    if (pc) pc.textContent = pct + '%';
  }
  function hideScoutOverlay() {
    const ov = document.getElementById('scout-overlay');
    if (ov) ov.classList.add('hidden');
  }

  // 指标 → 信号与综合评分（金叉3 + 放量2 + 破轨2 + RSI适中1）
  function scoutScore(l) {
    const cross = (l && l.macdCross) || {};
    const goldRecent = cross.gold != null && cross.gold <= 3;
    const volSurge = l.volRatio != null && l.volRatio > 1.5;
    const breakUpper = l.bollPos != null && l.bollPos > 0.85;
    const score = (goldRecent ? 3 : 0) + (volSurge ? 2 : 0) + (breakUpper ? 2 : 0)
      + (l.rsi != null && l.rsi > 50 && l.rsi < 75 ? 1 : 0);
    return { goldRecent, volSurge, breakUpper, score };
  }

  async function runScout(state) {
    if (scoutLoading) return;
    scoutLoading = true;
    scoutCancel = false;
    scoutProgress = { done: 0, total: 0, found: 0 };
    const uni = SCOUT_UNIVERSES.find(u => u.id === scoutIndex) || SCOUT_UNIVERSES[0];
    showScoutOverlay('🔭 正在拉取「' + uni.name + '」成分股…');
    renderScout();
    try {
      const { items, error } = await scoutPoolFor(state);
      if (!items || !items.length) {
        hideScoutOverlay();
        toast(error ? ('成分股名单拉取失败：' + error + '（若服务端未更新，请重启 server.py）')
          : ('「' + uni.name + '」成分股名单为空，换一个范围试试'));
        return;
      }
      const codes = items.map(s => s.code);
      scoutProgress.total = codes.length;
      updateScoutOverlay(0, codes.length, 0);
      const results = [];
      const BATCH = 4; // 限速：并发 4，批间留间隔，避免触发行情源 WAF 限流
      for (let i = 0; i < codes.length; i += BATCH) {
        if (scoutCancel) { hideScoutOverlay(); toast('已取消侦察'); return; }
        const batch = codes.slice(i, i + BATCH);
        const settled = await Promise.all(batch.map(async code => {
          try {
            let d = await M.fetchIndicators(code, 60);
            if (!d || !d.latest) d = await M.fetchIndicatorsLocal(code, 60);
            return { code, data: d };
          } catch (e) { return { code, data: null }; }
        }));
        results.push(...settled);
        // 实时计分（边扫边出矿脉）
        for (const { data } of settled) {
          if (!data || !data.latest) continue;
          if (scoutScore(data.latest).score >= 4) scoutProgress.found++;
        }
        scoutProgress.done = Math.min(codes.length, i + BATCH);
        updateScoutOverlay(scoutProgress.done, scoutProgress.total, scoutProgress.found);
        renderScout();
        await new Promise(r => setTimeout(r, 120));
      }
      // 最终结果：保留全部有指标数据的股票，由筛选栏自由过滤
      const all = [];
      const snapStocks = (state.snapshot && state.snapshot.stocks) || {};
      for (const { code, data } of results) {
        if (!data || !data.latest) continue;
        const l = data.latest;
        const sig = scoutScore(l);
        const s = E.stockByCode(code) || items.find(x => x.code === code);
        const q = snapStocks[code];
        all.push({
          code, name: s ? s.name : code, sector: (s && s.sector) || '其他',
          score: sig.score, goldRecent: sig.goldRecent, volSurge: sig.volSurge, breakUpper: sig.breakUpper,
          rsi: l.rsi, adx: l.adx, volRatio: l.volRatio, bollPos: l.bollPos,
          chgPct: q && q.chgPct != null ? q.chgPct : null,
          grade: data.grade || '—'
        });
      }
      all.sort((a, b) => b.score - a.score);
      scoutResultsByUniverse[scoutIndex] = { at: Date.now(), items: all, total: codes.length };
      scoutResults = scoutResultsByUniverse[scoutIndex];
      hideScoutOverlay();
      const hitsCount = all.filter(x => x.score >= 4).length;
      toast('🔭 侦察完成！' + uni.name + ' 已分析 ' + codes.length + ' 只 · 发现 ' + hitsCount + ' 条矿脉（免费）');
    } catch (e) {
      hideScoutOverlay();
      toast('侦察失败：' + (e.message || e));
    } finally {
      scoutLoading = false;
      scoutProgress = null;
      renderScout();
      render(state);
    }
  }

  // 按筛选栏条件过滤并排序（纯函数，便于验证）
  function scoutFiltered(res) {
    const f = scoutFilters;
    const list = (res.items || []).filter(it => {
      if (it.score < f.minScore) return false;
      if (f.gold && !it.goldRecent) return false;
      if (f.vol && !it.volSurge) return false;
      if (f.brk && !it.breakUpper) return false;
      if (f.rsi && !(it.rsi != null && it.rsi > 50 && it.rsi < 75)) return false;
      if (f.grade && it.grade !== f.grade) return false;
      if (f.sector && it.sector !== f.sector) return false;
      return true;
    });
    const sorters = {
      score: (a, b) => b.score - a.score,
      chg: (a, b) => (b.chgPct == null ? -1e9 : b.chgPct) - (a.chgPct == null ? -1e9 : a.chgPct),
      rsi: (a, b) => (b.rsi == null ? -1 : b.rsi) - (a.rsi == null ? -1 : a.rsi),
      vol: (a, b) => (b.volRatio == null ? -1 : b.volRatio) - (a.volRatio == null ? -1 : a.volRatio)
    };
    list.sort(sorters[f.sort] || sorters.score);
    return list;
  }

  function renderScout() {
    const slot = sectionWriter('scout-slot');
    if (!slot) return;
    const canScan = !scoutLoading;
    const uni = SCOUT_UNIVERSES.find(u => u.id === scoutIndex) || SCOUT_UNIVERSES[0];
    const res = scoutResultsByUniverse[scoutIndex];
    const cached = res && (Date.now() - res.at < SCOUT_TTL);
    let inner = '';
    if (scoutLoading) {
      const p = scoutProgress || { done: 0, total: 0, found: 0 };
      const pct = p.total ? Math.round(p.done / p.total * 100) : 0;
      inner = `<div class="scout-progress-inline">
        <div class="muted" style="font-size:11px;margin-bottom:4px">🔭 正在扫描「${esc(uni.name)}」· 已分析 ${p.done}/${p.total} · 发现 ${p.found} 条矿脉</div>
        <div class="bar"><span style="width:${pct}%"></span></div>
      </div>`;
    } else if (res && res.items.length) {
      const f = scoutFilters;
      const filtered = scoutFiltered(res);
      const sectors = [...new Set(res.items.map(it => it.sector).filter(Boolean))].sort();
      const sigChips = [['gold', '⚡ 金叉'], ['vol', '📈 放量'], ['brk', '🎯 破轨'], ['rsi', '🔥 RSI50-75']]
        .map(([k, label]) => `<button class="scout-chip ${f[k] ? 'active' : ''}" data-act="scout-filter" data-key="${k}">${label}</button>`).join('');
      const scoreOpts = [[4, '≥4分 矿脉'], [2, '≥2分 关注'], [0, '不设门槛']]
        .map(([v, l]) => `<option value="${v}" ${f.minScore === v ? 'selected' : ''}>${l}</option>`).join('');
      const gradeOpts = ['<option value="">评级不限</option>'].concat(['S', 'A', 'B', 'C', 'D']
        .map(g => `<option value="${g}" ${f.grade === g ? 'selected' : ''}>${g} 级</option>`)).join('');
      const sectorOpts = ['<option value="">板块不限</option>'].concat(sectors
        .map(s => `<option value="${esc(s)}" ${f.sector === s ? 'selected' : ''}>${esc(s)}</option>`)).join('');
      const sortOpts = [['score', '按综合评分'], ['chg', '按涨幅'], ['rsi', '按 RSI'], ['vol', '按量比']]
        .map(([v, l]) => `<option value="${v}" ${f.sort === v ? 'selected' : ''}>${l}</option>`).join('');
      const rows = filtered.slice(0, 60).map(it => `
        <div class="scout-item" data-act="scout-jump" data-code="${it.code}">
          <div class="scout-info"><b>${esc(it.name)}</b> <span class="code">${it.code}</span>
            <span class="tag purple">${esc(it.sector)}</span>
            ${it.goldRecent ? '<span class="tag gold">金叉</span>' : ''}
            ${it.volSurge ? '<span class="tag good">放量</span>' : ''}
            ${it.breakUpper ? '<span class="tag good">破轨</span>' : ''}
          </div>
          <div class="scout-meta muted">${it.score}分 · RSI ${it.rsi != null ? it.rsi.toFixed(0) : '—'} · 量比 ${it.volRatio != null ? it.volRatio.toFixed(1) : '—'}× · 评级 ${it.grade}${it.chgPct != null ? ' · <b class="' + (it.chgPct >= 0 ? 'pnl-up' : 'pnl-down') + '">' + chgPct(it.chgPct) + '</b>' : ''}</div>
        </div>`).join('');
      inner = `<div class="scout-filters">
          <div class="scout-filter-row"><span class="scout-filter-label">信号</span>${sigChips}</div>
          <div class="scout-filter-row">
            <select data-act="scout-opt" data-key="minScore" id="scout-min-score">${scoreOpts}</select>
            <select data-act="scout-opt" data-key="grade" id="scout-grade">${gradeOpts}</select>
            <select data-act="scout-opt" data-key="sector" id="scout-sector">${sectorOpts}</select>
            <select data-act="scout-opt" data-key="sort" id="scout-sort">${sortOpts}</select>
          </div>
        </div>
        <div class="muted" style="font-size:10px;margin-bottom:4px">匹配 ${filtered.length} 只 / 已分析 ${res.total} 只${filtered.length > 60 ? ' · 仅显示前 60 只' : ''}</div>
        ${rows ? `<div class="scout-list">${rows}</div>` : '<div class="muted" style="padding:8px 0">当前筛选条件下没有匹配的股票，放宽条件试试。</div>'}`;
    } else if (res) {
      inner = `<div class="muted" style="padding:8px 0">「${esc(uni.name)}」今日暂无矿脉（已分析 ${res.total} 只），换个范围试试。</div>`;
    } else {
      inner = `<div class="muted" style="padding:8px 0">选择扫描范围后点击「开始侦察」，免费扫描金叉 / 放量 / 破轨等信号（按需拉取，不预缓存）。</div>`;
    }
    const uniChips = SCOUT_UNIVERSES.map(u =>
      `<button class="scout-chip ${u.id === scoutIndex ? 'active' : ''}" data-act="scout-index" data-id="${u.id}"
        title="${esc(u.desc)}" ${scoutLoading ? 'disabled' : ''}>${esc(u.name)}</button>`).join('');
    slot.innerHTML = `<div class="scout-card">
      <div class="scout-head"><h4>🔭 公会侦察兵 <span class="muted">免费信号扫描</span></h4>
        <button class="btn btn-small" data-act="run-scout" ${canScan ? '' : 'disabled'}>
          ${scoutLoading ? '扫描中…' : '🔭 开始侦察'}</button>
      </div>
      <div class="scout-chips">${uniChips}</div>
      ${cached ? '<div class="muted" style="font-size:10px;margin-bottom:4px">上次扫描：' + new Date(res.at).toLocaleTimeString() + ' · 范围「' + esc(uni.name) + '」' + res.total + ' 只</div>' : ''}
      ${inner}
    </div>`;
  }

  // 点击矿脉：确保该股票可买入（指数成分股不在股票池时自动登记为自选并补拉行情）
  async function pickScoutStock(state, code) {
    let info = null;
    for (const k of Object.keys(scoutResultsByUniverse)) {
      const r = scoutResultsByUniverse[k];
      const hit = r && r.items && r.items.find(x => x.code === code);
      if (hit) { info = hit; break; }
    }
    if (state.members.length && !selectedMemberId) selectedMemberId = state.members[0].id;
    if (!E.stockByCode(code)) {
      const r = E.addCustomStock(state, {
        code,
        name: info && info.name ? info.name : code,
        market: code.startsWith('6') ? 'SH' : 'SZ',
        board: code.startsWith('68') ? 'star' : (code.startsWith('30') ? 'gem' : 'main'),
        sector: info && info.sector && info.sector !== '其他' ? info.sector : '',
        tag: '侦察'
      });
      if (!r.ok) { toast(r.msg); return; }
    }
    try {
      if (state.snapshot && state.mode !== 'demo' && !state.snapshot.stocks[code]) {
        const qs = await M.fetchQuotes([code]);
        if (qs && qs[code]) state.snapshot.stocks[code] = qs[code];
      }
    } catch (e) { /* 无行情时稍后随轮询补齐 */ }
    E.saveRun(state);
    buyCodeSelected = code;
    render(state);
    const sel = document.getElementById('buy-code');
    if (sel) sel.value = code;
    loadKline(code);
    loadAppraise(code); loadRadar(code);
    toast('已定位 ' + (info ? info.name : code) + '，可直接买入');
  }

  // ===== S5 赛季名人堂 =====
  function hallHTML() {
    // 名人堂数据：当前存档 + meta 历史（本地渲染，无后端）
    const meta = E.loadMeta();
    const state = ctx.getState();
    const entries = [];
    // 当前周目
    if (state && state.members.length) {
      const a = E.portfolioAnalytics(state);
      entries.push({
        name: '当前挑战', chapter: state.chapter, phase: state.phase,
        totalValue: a.totalValue, totalPower: a.totalPower, winRate: a.winRate,
        settledCount: state.settledCount, achievements: state.runAchievements.length,
        date: state.snapshot ? state.snapshot.tradeDate : '—', current: true
      });
    }
    // 历史战绩碑（meta 统计）
    entries.push({
      name: '历史最佳', chapter: meta.bestChapter || 0, phase: meta.wins > 0 ? 'victory' : '—',
      totalValue: 0, totalPower: 0, winRate: 0, settledCount: 0,
      achievements: (meta.achievements || []).length,
      date: '累计 ' + (meta.runs || 0) + ' 局 · 胜 ' + (meta.wins || 0) + ' 次', current: false
    });
    // v4.2 历练榜（PLAN_Trial §5.6）：最高层 / 最高战力 / 最高秒伤 / 登顶用时（首次有队员 Lv500 的天数）
    const rec = Trial && Trial.hallRecord && state ? Trial.hallRecord(state) : null;
    const num = n => Number(n || 0).toLocaleString('en-US');
    const trialHTML = rec ? `
      <div class="hall-trial">
        <h4>⚔️ 历练榜</h4>
        <div class="hall-trial-grid">
          <span>🏔️ 最高层 <b>第 ${rec.bestFloor} 层</b>${rec.peakUnlocked ? ' · 巅峰层已开放' : ''}</span>
          <span>💪 最高战力 <b>${num(rec.teamPower)}</b></span>
          <span>⚡ 最高秒伤 <b>${num(rec.maxDps)}</b></span>
          <span>🏁 登顶用时 <b>${rec.summitDays ? rec.summitDays + ' 天' : '—'}</b></span>
        </div>
        <div class="muted">累计击杀 ${num(rec.kills)} · 首领 ${num(rec.bossKills)}${rec.summitDays ? '' : ' · 登顶用时 = 首场结算 → 首名队员 Lv500'}</div>
      </div>` : '';
    return `<div class="hall-card">
      <div class="hall-head"><h4>📜 赛季名人堂</h4>
        <span class="hall-btns">
          ${rec ? '<button class="btn btn-mini" data-act="share-trial-card" id="btn-share-trial">⚔️ 导出历练卡</button>' : ''}
          <button class="btn btn-mini" data-act="export-hall">📸 导出战绩卡</button>
        </span>
      </div>
      <div class="hall-list">${entries.map(e => `
        <div class="hall-item ${e.current ? 'current' : ''}">
          <div class="hall-rank">${e.current ? '🏆' : '📜'}</div>
          <div class="hall-info">
            <b>${esc(e.name)}</b> <span class="muted">第${e.chapter}周目</span>
            <div class="muted">${esc(e.date)} · 成就 ${e.achievements} 项</div>
          </div>
          <div class="hall-stats">
            ${e.totalValue ? `<span>资产 ${money(e.totalValue)}</span>` : ''}
            ${e.winRate ? `<span>胜率 ${e.winRate}%</span>` : ''}
          </div>
        </div>`).join('')}
      </div>
      ${trialHTML}
      <div class="muted hall-note">战绩卡包含：章节/天数/总输出/存活队员/称号墙，导出为 PNG 分享；历练卡包含：区域层数/转职等级称号/最高秒伤</div>
    </div>`;
  }

  async function exportHallCard(state) {
    const meta = E.loadMeta();
    const a = E.portfolioAnalytics(state);
    const canvas = document.createElement('canvas');
    canvas.width = 800; canvas.height = 400;
    const ctx2 = canvas.getContext('2d');
    const g = ctx2.createLinearGradient(0, 0, 0, 400);
    g.addColorStop(0, '#141a2e'); g.addColorStop(1, '#0b0f1c');
    ctx2.fillStyle = g; ctx2.fillRect(0, 0, 800, 400);
    ctx2.fillStyle = '#f2b63d';
    ctx2.font = 'bold 36px "Microsoft YaHei", sans-serif';
    ctx2.fillText('📜 赛季名人堂', 40, 60);
    ctx2.fillStyle = '#f5ead0';
    ctx2.font = '20px "Microsoft YaHei", sans-serif';
    ctx2.fillText('Astock-Homecoming · 回本之家', 40, 95);
    ctx2.font = '16px "Microsoft YaHei", sans-serif';
    ctx2.fillStyle = '#9a8f78';
    ctx2.fillText('第 ' + state.chapter + ' 周目 · 已结算 ' + state.settledCount + ' 交易日', 40, 130);
    ctx2.fillText('花名册总资产：' + money(a.totalValue) + ' · 折算战力 ' + money(a.totalPower), 40, 160);
    ctx2.fillText('累计输出：' + (meta.totalDamage || 0).toFixed(1) + ' 万 · 胜场：' + (meta.wins || 0) + ' 次', 40, 190);
    // 队员列表
    const members = state.members.filter(m => m.status === 'active').slice(0, 6);
    members.forEach((m, i) => {
      const y = 230 + i * 28;
      ctx2.fillStyle = '#f5ead0';
      ctx2.font = '14px "Microsoft YaHei", sans-serif';
      ctx2.fillText((i + 1) + '. ' + m.name + ' Lv.' + (m.level || 1) + ' · ' + E.titleOf(m).icon + ' ' + E.titleOf(m).name, 40, y);
    });
    ctx2.fillStyle = 'rgba(245,234,208,0.5)';
    ctx2.font = '12px "Microsoft YaHei", sans-serif';
    ctx2.textAlign = 'right';
    ctx2.fillText('github.com/Astock-Homecoming/battlestock', 760, 380);
    ctx2.textAlign = 'left';
    const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
    const a2 = document.createElement('a');
    a2.href = URL.createObjectURL(blob);
    a2.download = 'battlestock-hall-' + (state.snapshot ? state.snapshot.tradeDate : 'run') + '.png';
    document.body.appendChild(a2); a2.click(); a2.remove();
    setTimeout(() => URL.revokeObjectURL(a2.href), 4000);
    toast('名人堂战绩卡已导出');
  }

  // ===== B1 板块魔王团本 UI =====
  function renderSectorBoss(state) {
    const slot = sectionWriter('sector-boss-slot');
    if (!slot) return;
    if (!state.sectorBossOfWeek) { slot.innerHTML = ''; return; }
    const sb = D.SECTOR_BOSSES.find(x => x.id === state.sectorBossOfWeek);
    if (!sb) { slot.innerHTML = ''; return; }
    const bs = state.sectorBosses[sb.id];
    const hpRatio = bs ? Math.max(0, bs.hp / bs.maxHp) : 0;
    const relics = state.relics || [];
    const beatenCount = relics.length;
    const allBeaten = beatenCount >= D.SECTOR_BOSSES.length;
    const sectorCodes = D.STOCKS.filter(s => s.sector === sb.sectorKey).map(s => s.code);
    const sectorChgs = sectorCodes.map(c => state.snapshot && state.snapshot.stocks[c]).filter(Boolean).map(q => q.chgPct || 0);
    const sectorChg = sectorChgs.length ? sectorChgs.reduce((a, b) => a + b, 0) / sectorChgs.length : null;
    slot.innerHTML = `<div class="sector-boss-card">
      <div class="sector-head">
        <h4>🏰 板块魔王团本 ${allBeaten ? '<span class="tag gold">👑 万剑归宗已解锁</span>' : ''}</h4>
        <span class="muted" style="font-size:11px">圣物 ${beatenCount}/${D.SECTOR_BOSSES.length} · 集齐解锁隐藏周目</span>
      </div>
      <div class="sector-boss-main">
        <div class="boss-portrait" data-boss="${sb.id}" style="width:72px;flex:none">${portrait('boss', sb.id, bossSVG(sb.id), 0, bossPhase(bs))}</div>
        <div class="sector-boss-info">
          <b>${esc(sb.name)}</b> <span class="tag purple">${esc(sb.sector)} 板块</span>
          <div class="muted" style="font-size:11px">${esc(sb.quote)}</div>
          <div class="muted" style="font-size:10px">⚔️ 机制：${esc(sb.mechanicDesc)}</div>
        </div>
        <div class="sector-boss-hp">
          ${bs ? `<div class="hp-label"><span>护盾（万血量）</span><span>${bs.hp.toFixed(1)} / ${bs.maxHp.toFixed(1)} 万</span></div>
          ${hpBar(hpRatio)}
          ${sectorChg != null ? `<div class="muted" style="font-size:11px;margin-top:4px">${esc(sb.sectorKey)} 板块今日 <b class="${sectorChg >= 0 ? 'pnl-up' : 'pnl-down'}">${chgPct(sectorChg)}</b>（${sectorChgs.length} 只成分股平均）</div>` : ''}`
          : '<div class="muted">本周板块魔王已被击败</div>'}
        </div>
      </div>
      ${relics.length ? `<div class="relic-list">✨ 圣物：${relics.map(rid => {
        const r = D.SECTOR_BOSSES.find(x => x.id === rid);
        return r ? `<span class="tag gold" title="${esc(r.sector)} 板块输出+5%">${esc(r.title)}</span>` : '';
      }).join('')}</div>` : ''}
    </div>`;
  }

  // ===== B3 时光回放模式 UI =====
  async function openReplay(state) {
    const code = document.getElementById('buy-code');
    const target = code && code.value ? code.value : '600519';
    const klines = await M.fetchKlines(target, 60);
    if (!klines || klines.length < 30) { toast('历史数据不足，无法开启时光本'); return; }
    // 选最近的 20 个交易日作为时光本周目
    const startIdx = Math.max(0, klines.length - 20);
    replayData = {
      code: target,
      klines: klines.slice(startIdx),
      idx: 0,
      cash: 1000000,
      lots: [],
      history: [],
      active: true,
      allIdx: 0
    };
    renderReplay(state);
    toast('⏳ 时光本开启：' + target + ' 近 20 个交易日（存档隔离，不影响主进度）');
  }
  function renderReplay(state) {
    const modal = document.getElementById('replay-modal');
    if (!modal) return;
    const rp = replayData;
    if (!rp) { modal.classList.add('hidden'); return; }
    const body = document.getElementById('replay-body');
    const day = rp.klines[rp.idx];
    const next = rp.klines[rp.idx + 1];
    const navNow = rp.cash + rp.lots.reduce((s, l) => s + l.qty * day.close, 0);
    const navStr = (navNow / 1000000).toFixed(4);
    const totalRet = rp.history.length ? ((rp.history[rp.history.length - 1].nav / 1 - 1) * 100).toFixed(2) : '0.00';
    const maxDD = (() => {
      if (!rp.history.length) return 0;
      let peak = 1, dd = 0;
      for (const h of rp.history) { peak = Math.max(peak, h.nav); dd = Math.max(dd, (peak - h.nav) / peak); }
      return (dd * 100).toFixed(2);
    })();
    body.innerHTML = `
      <div class="replay-head">
        <b>⏳ ${esc(rp.code)} 时光本</b> <span class="muted">第 ${rp.idx + 1} / ${rp.klines.length} 日 · ${esc(day.date)}</span>
      </div>
      <div class="account-grid">
        <div class="stat-box"><small>现金</small><b>${money(rp.cash)}</b></div>
        <div class="stat-box"><small>持仓市值</small><b>${money(navNow - rp.cash)}</b></div>
        <div class="stat-box"><small>净值</small><b>${navStr}</b></div>
        <div class="stat-box"><small>累计收益</small><b class="${parseFloat(totalRet) >= 0 ? 'pnl-up' : 'pnl-down'}">${totalRet}%</b></div>
        <div class="stat-box"><small>最大回撤</small><b>-${maxDD}%</b></div>
        <div class="stat-box"><small>交易次数</small><b>${rp.trades.length}</b></div>
      </div>
      ${rp.lots.length ? `<div class="replay-positions">
        <h4>📦 持仓</h4>
        ${rp.lots.map(l => `<div class="replay-pos"><span class="code">${l.code}</span> ${l.qty}股 @${l.cost.toFixed(2)}
          <button class="btn btn-mini" data-act="replay-sell" data-code="${l.code}" data-qty="${l.qty}"
            data-price="${day.close}">全卖 @${day.close.toFixed(2)}</button></div>`).join('')}
      </div>` : ''}
      <div class="replay-actions">
        <button class="btn btn-primary" data-act="replay-buy" ${rp.cash < day.close * 100 ? 'disabled' : ''}>
          买入 100 股 @${day.close.toFixed(2)}（${money(day.close * 100)}）</button>
        <button class="btn" data-act="replay-next" ${!next ? 'disabled' : ''}>⏭️ 推进到下一日 →</button>
        <button class="btn btn-danger" data-act="replay-close">✕ 关闭时光本</button>
      </div>
      ${rp.history.length ? `<div class="replay-history">
        <h4>📜 已结算记录</h4>
        <div class="table-wrap" style="max-height:180px"><table>
          <thead><tr><th>日期</th><th>收盘价</th><th>涨跌幅</th><th>净值</th></tr></thead>
          <tbody>${rp.history.map(h => `<tr>
            <td>${esc(h.date)}</td><td>${h.close.toFixed(2)}</td>
            <td class="${h.chg >= 0 ? 'pnl-up' : 'pnl-down'}">${chgPct(h.chg)}</td>
            <td>${h.nav.toFixed(4)}</td></tr>`).join('')}</tbody>
        </table></div>
      </div>` : ''}`;
    modal.classList.remove('hidden');
  }
  function replayNext() {
    const rp = replayData;
    if (!rp) return;
    const day = rp.klines[rp.idx];
    const navNow = rp.cash + rp.lots.reduce((s, l) => s + l.qty * day.close, 0);
    rp.history.push({ date: day.date, close: day.close, chg: day.chgPct || 0, nav: round4(navNow / 1000000) });
    if (rp.idx < rp.klines.length - 1) {
      rp.idx++;
      renderReplay(ctx.getState());
    } else {
      // 周目结束
      const finalNav = rp.history.length ? rp.history[rp.history.length - 1].nav : 1;
      toast('⏳ 时光本结束！最终净值 ' + finalNav.toFixed(4) + '（' + ((finalNav - 1) * 100).toFixed(2) + '%）');
      renderReplay(ctx.getState());
    }
  }

  function renderRadar() {
    const slot = document.getElementById('radar-slot');
    if (!slot) return;
    if (!radarCode) {
      slot.innerHTML = '<div class="analysis-empty">📡 点击股票池中的 <b>🔍</b> 按钮，生成该股的战术雷达与鉴宝报告</div>';
      return;
    }
    slot.innerHTML = radarHTML();
  }
  async function loadRadar(code) {
    if (!code) return;
    if (radarCode !== code) { radarCode = code; radarData = null; }
    const seq = ++radarSeq;
    radarData = { code, latest: null, loading: true };
    renderRadar();
    try {
      let d = await M.fetchIndicators(code, 120);
      if (!d || !d.latest) d = await M.fetchIndicatorsLocal(code, 120);
      if (seq !== radarSeq) return;
      radarData = (d && d.latest) ? { ...d, code } : { code, error: (d && d.error) || '上游行情源暂时不可用（可能被限流），请稍后重试', latest: null };
    } catch (e) {
      if (seq !== radarSeq) return;
      radarData = { code, error: e.message || '指标加载失败', latest: null };
    }
    renderRadar();
  }

  // ===== A2 鉴宝报告：选股体检卡 =====
  function appraiseHTML(code) {
    const d = appraiseData;
    const s = E.stockByCode(code);
    const name = s ? s.name : code;
    if (!d || d.code !== code) return '';
    // 加载中：骨架屏（服务端拉 120 根 K 线计算六指标，通常 1~3 秒）
    if (d.loading) {
      return `<div class="appraise-card">
        <div class="appraise-head"><h4>🔍 ${esc(name)} <span class="code">${esc(code)}</span> 鉴宝报告</h4>
          <span class="tag" style="background:#8a7a5f;color:#fff">分析中…</span></div>
        <div class="appraise-loading">
          <div class="spinner"></div>
          <div class="appraise-loading-text">正在拉取 120 日K线并计算六指标<br>
            <span class="muted" style="font-size:10px">RSI · MACD · ADX · 布林 · ATR · 量比（首次查询约 2~5 秒，结果缓存 10 分钟）</span></div>
        </div>
        <div class="appraise-skeleton">
          ${'<div class="skel-row"></div>'.repeat(5)}
        </div>
      </div>`;
    }
    const rep = d.report;
    if (!rep) {
      const err = d.error ? esc(d.error) : '';
      return `<div class="appraise-card"><h4>🔍 ${esc(name)} 鉴宝报告</h4>
        <div class="muted">${err || '指标数据不足，暂无法评级'}</div>
        <div style="margin-top:8px"><button class="btn btn-mini" data-act="appraise-stock" data-code="${esc(code)}">🔄 重试</button></div>
      </div>`;
    }
    const gradeColor = { S: '#e5b63c', A: '#2fa86a', B: '#3b82f6', C: '#e67e22', D: '#c9503b' }[rep.grade] || '#888';
    const items = [
      ['趋势', rep.trend.icon + ' ' + rep.trend.text, rep.trend.detail],
      ['动量', rep.momentum.icon + ' ' + rep.momentum.text, rep.momentum.detail],
      ['位置', rep.position.icon + ' ' + rep.position.text, rep.position.detail],
      ['烈度', rep.intensity.icon + ' ' + rep.intensity.text, rep.intensity.detail + ' · 建议仓位 ' + rep.intensity.suggest],
      ['兵力', rep.force.icon + ' ' + rep.force.text, rep.force.detail]
    ];
    return `<div class="appraise-card">
      <div class="appraise-head"><h4>🔍 ${esc(name)} <span class="code">${esc(code)}</span> 鉴宝报告</h4>
        <span class="tag" style="background:${gradeColor};color:#fff;font-size:14px">${rep.grade} 级</span></div>
      <div class="appraise-grid">${items.map(it =>
        `<div class="appraise-item"><div class="appraise-label">${it[0]}</div>
         <div class="appraise-val">${it[1]}</div><div class="muted appraise-note">${it[2]}</div></div>`).join('')}
      </div>
      <div class="appraise-verdict">综合评级 <b style="color:${gradeColor}">${rep.grade}</b> · ${esc(rep.advice)}</div>
      ${appraiseFactorHTML(code)}
    </div>`;
  }

  // 鉴宝联动：该股在「当前选中队员的军师」模板下的因子得分与排名
  function appraiseFactorHTML(code) {
    const state = ctx && ctx.getState ? ctx.getState() : null;
    if (!state || !root.AutoPilot || !root.Factors) return '';
    const m = state.members.find(x => x.id === selectedMemberId);
    if (!m) return '';
    const ap = m.autoPilot || {};
    const tpl = root.AutoPilot.TEMPLATE_BY_ID[ap.templateId];
    if (!tpl) return '';
    const rep = (ap.lastReport && ap.lastReport.factorSnapshot) || {};
    const row = rep[code];
    const factors = (root.AutoPilot.resolveFactors ? null : null);
    if (!row) {
      return `<div class="appraise-factor">
        <div class="appraise-label">🤖 军师视角 · ${esc(tpl.name)}</div>
        <div class="muted appraise-note">该股未进入最近一次调仓的候选前 20 名（军师模板：${esc(tpl.name)}）。</div>
      </div>`;
    }
    const names = (ap.lastReport && ap.lastReport.factorUsed) || Object.keys(row.raw || {});
    const chips = names.map(n => {
      const def = root.Factors.FACTOR_DEFS[n];
      const raw = row.raw ? row.raw[n] : null;
      const z = row.z ? row.z[n] : null;
      if (raw == null) return '';
      const label = def ? def.label : n;
      const zTxt = z == null ? '' : (z >= 0 ? '+' : '') + Number(z).toFixed(2);
      const cls = z == null ? '' : (z >= 0 ? 'pnl-up' : 'pnl-down');
      return `<div class="appraise-item"><div class="appraise-label">${esc(label)}</div>
        <div class="appraise-val">${fmtFactorRaw(n, raw)}</div>
        <div class="muted appraise-note">截面 Z ${zTxt ? `<b class="${cls}">${zTxt}</b>` : '—'}</div></div>`;
    }).filter(Boolean).join('');
    return `<div class="appraise-factor">
      <div class="appraise-label">🤖 军师视角 · ${esc(tpl.name)}（${esc(tpl.style)}）
        · 综合得分排名 <b>#${row.rank}</b> · 得分 ${Number(row.score).toFixed(3)}</div>
      <div class="appraise-grid" style="margin-top:5px">${chips || '<div class="muted appraise-note">该股在当前模板所用因子上无有效数据。</div>'}</div>
      <div class="muted appraise-note">Z 分数为该因子在当次调仓股票池内的标准化得分，越大越受军师青睐。</div>
    </div>`;
  }

  // 因子原始值按量级挑选合适的小数位与单位
  function fmtFactorRaw(name, v) {
    const n = Number(v);
    if (!isFinite(n)) return '—';
    if (name === 'rsi_14') return n.toFixed(1);
    if (name === 'turnover_20') return n.toFixed(2) + '×';
    if (name === 'money_flow_20') return (n * 100).toFixed(1) + '%';
    if (name === 'sharpe_60') return n.toFixed(2);
    if (/pe_ttm|pb/.test(name)) return n.toFixed(2);
    if (/yield|roe_ttm|debt_to_equity|ocf_to_revenue/.test(name)) return (n * 100).toFixed(2) + '%';
    // 动量/波动/反转 → 百分比
    return (n * 100).toFixed(2) + '%';
  }
  async function loadAppraise(code) {
    if (!code) return;
    if (appraiseData && appraiseData.code === code && appraiseData.report) { renderAppraise(); return; }
    appraiseData = { code, loading: true };
    renderAppraise();
    try {
      let d = await M.fetchIndicators(code, 120);
      const upErr = d && d.error ? d.error : '';
      if (!d || !d.latest) d = await M.fetchIndicatorsLocal(code, 120);
      if (!d || !d.latest) {
        appraiseData = { code, report: null, error: upErr || '上游行情源暂时不可用（可能被限流），请稍后重试' };
        renderAppraise();
        return;
      }
      const report = buildAppraiseReport(d);
      appraiseData = { code, report, data: d };
    } catch (e) {
      appraiseData = { code, report: null, error: e.message };
    }
    renderAppraise();
  }
  function buildAppraiseReport(d) {
    const latest = d.latest || {};
    const sum = d.summary || {};
    const grade = d.grade || 'C';
    const cross = latest.macdCross || {};
    const goldDays = cross.gold != null ? cross.gold : null;
    const deadDays = cross.dead != null ? cross.dead : null;
    // 五维评级
    const trend = sum.trend === 'bull'
      ? { icon: '🟢', text: '多头排列', detail: 'ADX ' + (latest.adx || '—') + ' · MA5>MA20' + (goldDays != null ? ' · 金叉 ' + goldDays + '日' : '') }
      : sum.trend === 'bear'
      ? { icon: '🔴', text: '空头排列', detail: 'ADX ' + (latest.adx || '—') + ' · MA5<MA20' + (deadDays != null ? ' · 死叉 ' + deadDays + '日' : '') }
      : { icon: '🟡', text: '震荡整理', detail: 'ADX ' + (latest.adx || '—') + ' · 均线纠缠' };
    const rsi = latest.rsi;
    const momentum = rsi == null ? { icon: '⚪', text: '数据不足', detail: '' }
      : rsi < 30 ? { icon: '💎', text: '超卖低吸', detail: 'RSI ' + rsi.toFixed(1) + ' · 可能反弹' }
      : rsi > 75 ? { icon: '🔥', text: '超买危险', detail: 'RSI ' + rsi.toFixed(1) + ' · 追高风险' }
      : rsi > 60 ? { icon: '🟠', text: '动量偏强', detail: 'RSI ' + rsi.toFixed(1) } : { icon: '🟡', text: '动量中性', detail: 'RSI ' + rsi.toFixed(1) };
    const bp = latest.bollPos;
    const position = bp == null ? { icon: '⚪', text: '—', detail: '' }
      : bp < 0.15 ? { icon: '🔵', text: '跌破下轨', detail: '距下轨 ' + ((bp) * 100).toFixed(0) + '% · 超跌区' }
      : bp > 0.85 ? { icon: '🟣', text: '突破上轨', detail: '距上轨 ' + ((1 - bp) * 100).toFixed(0) + '% · 强势区' }
      : { icon: '🔵', text: '结界中部', detail: '布林位置 ' + (bp * 100).toFixed(0) + '%' };
    const ap = latest.atrPct;
    const intensity = ap == null ? { icon: '⚪', text: '—', detail: '', suggest: '—' }
      : ap > 6 ? { icon: '🩸', text: '极端波动', detail: 'ATR ' + ap.toFixed(1) + '% · 高危', suggest: '≤20%' }
      : ap > 3 ? { icon: '🟠', text: '高波动', detail: 'ATR ' + ap.toFixed(1) + '% · 中危', suggest: '≤40%' }
      : ap > 1.5 ? { icon: '🟡', text: '温和波动', detail: 'ATR ' + ap.toFixed(1) + '% · 可控', suggest: '≤60%' }
      : { icon: '🟢', text: '低波动', detail: 'ATR ' + ap.toFixed(1) + '% · 稳健', suggest: '≤80%' };
    const vr = latest.volRatio;
    const force = vr == null ? { icon: '⚪', text: '—', detail: '' }
      : vr > 2 ? { icon: '🔥', text: '巨量突破', detail: '量比 ' + vr.toFixed(1) + '× · 资金涌入' }
      : vr > 1.3 ? { icon: '🔥', text: '放量', detail: '量比 ' + vr.toFixed(1) + '× · 关注' }
      : vr < 0.7 ? { icon: '🧊', text: '缩量', detail: '量比 ' + vr.toFixed(1) + '× · 观望' }
      : { icon: '⚪', text: '平量', detail: '量比 ' + vr.toFixed(1) + '×' };
    const advice = {
      S: '强烈推荐：趋势+动量+放量共振，可重仓出击',
      A: '推荐关注：单项指标强势，可轻仓试探',
      B: '观望为主：信号不明，等待方向选择',
      C: '谨慎回避：超买或高波动，控制仓位',
      D: '建议回避：空头+缩量，等待企稳'
    }[grade] || '';
    return { grade, trend, momentum, position, intensity, force, advice,
      rsi: rsi, adx: latest.adx, atrPct: ap, volRatio: vr, bollPos: bp };
  }
  function renderAppraise() {
    const slot = document.getElementById('appraise-slot');
    if (!slot) return;
    if (!appraiseCode) {
      slot.innerHTML = '';
      return;
    }
    slot.innerHTML = appraiseHTML(appraiseCode || '');
  }
  let appraiseCode = null;
  let strategistCard = null;   // S1：当前选中的策略卡 {memberId, strategyId, cost}
  let strategistResults = {};  // memberId → {strategyId, stats, curve}
  // v2.1 统一股票池构建：基础池(36,含板块/职业定义) + 沪深300(universe) + 自选股，按代码去重
  function buildStockPool(state) {
    const seen = new Set();
    const out = [];
    const push = s => { if (s && s.code && !seen.has(s.code)) { seen.add(s.code); out.push(s); } };
    D.STOCKS.forEach(push);                                   // 基础池优先（保留 sector/board 完整定义）
    Object.values(state.universe || {}).forEach(push);        // 沪深300
    Object.values(state.extraStocks || {}).forEach(push);     // 自选股
    return out;
  }

  let hallData = null;         // S5：名人堂数据
  let replayData = null;       // B3：时光本状态 {klines, idx, cash, lots, history}
  let settingsMuted = false;   // A5 音效静音开关（存 localStorage）

  // A5：播放音效（带静音检查）
  function sfx(name) {
    if (settingsMuted) return;
    if (root.GameSFX) root.GameSFX.play(name);
  }
  function loadMuted() {
    try { settingsMuted = localStorage.getItem('battlestock_muted') === '1'; } catch (e) {}
    if (root.GameSFX) root.GameSFX.setMuted(settingsMuted);
    const btn = document.getElementById('btn-mute');
    if (btn) btn.textContent = settingsMuted ? '🔇 音效' : '🔊 音效';
  }
  function toggleMuted() {
    settingsMuted = !settingsMuted;
    try { localStorage.setItem('battlestock_muted', settingsMuted ? '1' : '0'); } catch (e) {}
    if (root.GameSFX) root.GameSFX.setMuted(settingsMuted);
    toast(settingsMuted ? '🔇 音效已静音' : '🔊 音效已开启');
    render(ctx.getState());
  }
  function toggleLang() {
    const I = root.GameI18n;
    if (!I) return;
    const next = I.getLang() === 'zh' ? 'en' : 'zh';
    I.setLang(next);
    const btn = document.getElementById('btn-lang');
    if (btn) btn.textContent = next === 'en' ? '🌐 中文' : '🌐 EN';
    toast(next === 'en' ? 'Language: English' : '语言：中文');
    render(ctx.getState());
    I.applyStatic(document);
  }

  function klineHTML(state, m) {
    const code = klineCode;
    if (!code) return '';
    const s = E.stockByCode(code);
    const name = s ? s.name : code;
    const d = klineData;
    let inner;
    if (!d || d.code !== code || d.loading) {
      inner = `<div class="appraise-loading" style="padding:16px 0">
        <div class="spinner"></div>
        <div class="appraise-loading-text">正在加载 ${esc(name)} ${esc(code)} 的 60 日K线…<br>
          <span class="muted" style="font-size:10px">首次查询约 1~3 秒，结果缓存 10 分钟</span></div>
      </div>`;
    } else if (d.error) {
      inner = `<div class="news-error" style="padding:10px 0">${esc(d.error)}</div>
        <div style="margin-top:6px"><button class="btn btn-mini" data-act="show-kline" data-code="${esc(code)}">🔄 重试</button></div>`;
    } else if (!d.klines || !d.klines.length) {
      inner = '<div class="muted" style="padding:14px 0">演示模式无历史数据 —— 切换实时行情后可查看真实K线。</div>';
    } else {
      const K = root.GameKline;
      inner = K ? K.renderSVG(d.klines, { height: 230 }) : '<div class="muted">K线组件未加载</div>';
    }
    return `<div class="kline-box">
      <div class="subhead" style="margin:10px 0 6px">
        <span>📈 ${esc(name)} <span class="code">${esc(code)}</span> · 60日K线</span>
        <button class="btn btn-mini" data-act="close-kline">✕ 收起</button>
      </div>${inner}
      <div class="muted" style="font-size:11px;margin-top:4px">蜡烛图 + 成交量柱 · 橙线 MA5 / 紫线 MA20 · 数据源 /api/history（腾讯日K）</div>
    </div>`;
  }

  // 异步加载某股票 K 线；序号防竞态
  async function loadKline(code) {
    if (!code) return;
    if (klineCode !== code) { klineCode = code; klineData = null; }
    const seq = ++klineSeq;
    klineData = { code, klines: [], loading: true };
    if (ctx) ctx.onRender();
    try {
      const klines = await M.fetchKlines(code, 60);
      if (seq !== klineSeq) return; // 已切换到别的股票
      klineData = { code, klines, loading: false, at: Date.now() };
    } catch (e) {
      if (seq !== klineSeq) return;
      klineData = { code, klines: [], loading: false, error: e.message || 'K线加载失败' };
    }
    if (ctx) ctx.onRender();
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
    const all = thinPoints([1, ...pts], 150);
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
      const hpNow = dead ? 0 : (m.hp == null ? C.memberMaxHp : m.hp);
      const lossStr = m.warLoss >= 0 ? ('战损 -' + m.warLoss.toFixed(4)) : ('战意 +' + Math.abs(m.warLoss).toFixed(4));
      const st = E.stanceById(m.stance);
      const lv = m.level || 1;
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
          </div>
        </div>
        <div class="hp-label" style="margin:6px 0 2px"><span>❤️ 队员血量</span><b>${hpNow} / ${C.memberMaxHp}</b></div>
        ${hpBar(clamp(hpNow / C.memberMaxHp, 0, 1))}
        <div class="hp-label" style="margin:6px 0 2px"><span>总战斗力（组合净值）</span><b>${nav(m.accountNav)}</b></div>
        ${hpBar(clamp((m.accountNav - C.liquidationNav) / (1.3 - C.liquidationNav), 0, 1), 'hero' + (m.accountNav <= 0.8 ? ' low' : ''))}
        <div class="hero-money"><span>组合净值 / 折算</span><span>${nav(m.accountNav)} · ${money(value)}</span></div>
        <div class="hero-pos">${E.positionsOf(m).length} 只持仓 · 现金 ${money(m.cash)}${m.warLoss ? ' · ' + lossStr : ''}</div>
        <div class="hero-pos">胜率 ${winRate}% · 连胜 ${m.streak || 0} · 输出 ${(m.totalDmg || 0).toFixed(1)}万</div>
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

  // v2.10 B5 装备栏：持仓市值 Top4 自动映射槽位，紫金齐装输出 +1%
  function equipHTML(state, m) {
    const eq = E.equipmentSlotsOf(state, m);
    if (!eq) return '';
    const slot = (s) => s
      ? `<span class="equip-slot filled" style="border-color:${s.tier.color}"
           title="${s.tier.name}品阶 · 市值 ${money(s.value)}">
           <b style="color:${s.tier.color}">${s.tier.name}</b>
           <span class="code">${esc((E.stockByCode(s.code) || {}).name || s.code)}</span></span>`
      : `<span class="equip-slot empty"><b>空槽</b><span class="muted">无持仓</span></span>`;
    return `<div class="equip-bar">
      <div class="talent-head"><span>🗡️ 装备栏（持仓市值 Top${E.EQUIP_SLOTS} 自动映射）</span>
        ${eq.setBonus ? '<span class="tag gold">✨ 紫金齐装 · 输出 +1%</span>'
          : `<span class="muted" style="font-size:10px">紫/金装 ${eq.golden}/${E.EQUIP_SLOTS}</span>`}</div>
      <div class="equip-slots">${eq.slots.map(slot).join('')}</div>
    </div>`;
  }

  // ===== 军师自动驾驶面板 =====
  // 面板数据：成员配置来自引擎（E.autoPilotStatus），因子面板按需拉取（M.fetchAutoPilotPanel）
  function apStatusClass(s) {
    if (s === 'armed') return 'armed';
    if (s === 'paused') return 'paused';
    if (s === 'stopped') return 'stopped';
    return 'idle';
  }
  function apStatusText(s) {
    return { armed: '托管中', paused: '已暂停', stopped: '已停止', idle: '未开启' }[s] || '未开启';
  }

  // 调仓说明书表格（预览与已执行共用）
  function apOrdersHTML(report) {
    if (!report || !report.orders || !report.orders.length) {
      return '<div class="ap-desc">本次调仓无需交易（已与目标组合一致）。</div>';
    }
    const rows = report.orders.map(o => {
      const stock = E.stockByCode(o.code);
      const name = stock ? stock.name : ((report.factorSnapshot[o.code] || {}).name || o.code);
      const flag = o.ok === true ? '✅' : (o.ok === false ? '❌' : '待执行');
      return `<tr>
        <td class="${o.side}">${o.side === 'buy' ? '买入' : '卖出'}</td>
        <td>${esc(name)}<br><span class="code">${esc(o.code)}</span></td>
        <td>${o.qty} 股<br><span class="code">${o.lots} 手 @ ${Number(o.price).toFixed(2)}</span></td>
        <td>${money(o.value)}</td>
        <td>${esc(o.reason)}</td>
        <td>${flag}</td>
      </tr>`;
    }).join('');
    return `<div class="table-wrap" style="max-height:230px"><table class="ap-orders">
      <thead><tr><th>方向</th><th>标的</th><th>数量</th><th>金额</th><th>理由</th><th>回执</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
  }

  function apDiagHTML(report) {
    const diags = (report && report.diagnostics) || [];
    if (!diags.length) return '';
    const lines = diags.slice(0, 8).map(d => {
      const stock = E.stockByCode(d.code);
      const who = stock ? stock.name : (d.code || '账户');
      return `<div>· ${esc(who)}：${esc(d.reason)}</div>`;
    }).join('');
    const more = diags.length > 8 ? `<div>· 另有 ${diags.length - 8} 条提示</div>` : '';
    return `<div class="ap-diag">${lines}${more}</div>`;
  }

  function renderAutoPilot(state, m, canTrade) {
    if (!E.setAutoPilot || !root.AutoPilot) return '';
    const st = E.autoPilotStatus(state, m.id);
    if (!st.ok) return '';
    const APM = root.AutoPilot;
    const busy = apLoading && apLoading.memberId === m.id;
    const report = apPreview && apPreview.memberId === m.id
      ? apPreview.report
      : (st.lastReport || null);
    const isPreview = !!(apPreview && apPreview.memberId === m.id);
    const tpl = APM.TEMPLATE_BY_ID[st.templateId] || null;
    const tune = apTuneOpen && apTuneOpen === m.id;
    const att = E.autoPilotAttribution ? E.autoPilotAttribution(state, m.id) : null;
    const risk = (root.AutoPilot && root.AutoPilot.normalizeRisk)
      ? root.AutoPilot.normalizeRisk((m.autoPilot || {}).risk) : null;

    const tplBtns = APM.AUTOPILOT_TEMPLATES.map(t => `
      <button class="ap-tpl ${st.templateId === t.id ? 'active' : ''}"
        data-act="ap-template" data-template="${t.id}">
        ${esc(t.name)}
        <small>${esc(t.style)} · ${APM.REBALANCE_LABEL[t.rebalanceFreq]}调仓 · Top${t.topN}</small>
      </button>`).join('');

    const statusBadge = `<span class="ap-status ${apStatusClass(st.status)}">${apStatusText(st.status)}</span>`;

    const progress = busy
      ? `<div class="ap-progress">🔍 正在计算因子（${apLoading.done}/${apLoading.total}）…</div>` : '';
    const err = apError ? `<div class="ap-error">⚠️ ${esc(apError)}</div>` : '';

    const meta = st.enabled ? `<div class="ap-meta">
        <span>调仓次数 <b>${st.rebalanceCount}</b></span>
        <span>自动成交 <b>${st.totalTrades}</b> 笔</span>
        <span>近次换手 <b>${report ? (report.turnover * 100).toFixed(1) + '%' : '—'}</b></span>
        ${st.lastRebalanceDate ? `<span>上次调仓 <b>${esc(st.lastRebalanceDate)}</b></span>` : ''}
      </div>` : '';

    // 自动驾驶贡献归因
    const attHTML = att && (att.autoTradeCount > 0 || att.enabled) ? `
      <div class="ap-att">
        <div class="ap-att-item"><small>已实现盈亏</small><b class="${att.realized >= 0 ? 'pnl-up' : 'pnl-down'}">${att.realized >= 0 ? '+' : ''}${money(att.realized)}</b></div>
        <div class="ap-att-item"><small>浮动盈亏</small><b class="${att.unrealized >= 0 ? 'pnl-up' : 'pnl-down'}">${att.unrealized >= 0 ? '+' : ''}${money(att.unrealized)}</b></div>
        <div class="ap-att-item"><small>累计费用</small><b>${money(att.fees)}</b></div>
        <div class="ap-att-item"><small>卖出胜率</small><b>${att.winRate == null ? '—' : att.winRate.toFixed(0) + '%'}</b></div>
        <div class="ap-att-item"><small>自动成交占比</small><b>${att.autoShare.toFixed(0)}%</b></div>
      </div>` : '';

    // 参数微调 + 风控面板
    const limits = APM.OVERRIDE_RANGE;
    const baseTpl = tpl || APM.TEMPLATE_BY_ID.momentum;
    const cur = Object.assign({}, baseTpl, (m.autoPilot || {}).customParams || {});
    const tuneRow = (key, label, step, fmt) => {
      const def = Number(baseTpl[key]);
      const lo = def - Math.abs(def) * limits;
      const hi = def + Math.abs(def) * limits;
      const v = Number(cur[key]);
      return `<div class="ap-tune-row">
        <span>${label}</span>
        <input type="range" data-act="ap-tune" data-field="${key}"
          min="${r4v(lo)}" max="${r4v(hi)}" step="${step}" value="${r4v(v)}">
        <b>${fmt ? fmt(v) : r4v(v)}</b>
        <span class="code">范围 ${fmt ? fmt(lo) : r4v(lo)} ~ ${fmt ? fmt(hi) : r4v(hi)}</span>
      </div>`;
    };
    const tuneHTML = tune ? `<div class="ap-tune">
        <div class="ap-tune-title">⚙️ 参数微调（核心逻辑锁定，仅允许默认值 ±${Math.round(limits * 100)}%）</div>
        ${tuneRow('topN', '持仓只数', 1, v => String(Math.round(v)))}
        ${tuneRow('maxPosition', '单只上限', 0.01, v => (v * 100).toFixed(0) + '%')}
        ${tuneRow('maxTurnover', '单次换手', 0.01, v => (v * 100).toFixed(0) + '%')}
        <div class="ap-tune-title" style="margin-top:8px">🛡️ 高级风控</div>
        <div class="ap-tune-row">
          <span>板块集中度上限</span>
          <input type="range" data-act="ap-risk" data-field="maxSectorWeight"
            min="0.1" max="1" step="0.05" value="${risk ? risk.maxSectorWeight : 0.4}">
          <b>${risk ? Math.round(risk.maxSectorWeight * 100) : 40}%</b>
          <span class="code">避免押注单一板块</span>
        </div>
        <div class="ap-tune-row">
          <span>流动性门槛</span>
          <input type="range" data-act="ap-risk" data-field="minAvgAmount"
            min="0" max="200000000" step="5000000" value="${risk ? risk.minAvgAmount : 0}">
          <b>${risk && risk.minAvgAmount > 0 ? (risk.minAvgAmount / 1e4).toFixed(0) + '万' : '不启用'}</b>
          <span class="code">日均成交额下限</span>
        </div>
        <div class="ap-tune-row">
          <span>止损线</span>
          <input type="range" data-act="ap-risk" data-field="stopLoss"
            min="-0.5" max="0" step="0.01" value="${risk ? risk.stopLoss : 0}">
          <b>${risk && risk.stopLoss < 0 ? (risk.stopLoss * 100).toFixed(0) + '%' : '不启用'}</b>
          <span class="code">浮亏触线强制清仓</span>
        </div>
        <div class="ap-tune-row">
          <span>止盈线</span>
          <input type="range" data-act="ap-risk" data-field="takeProfit"
            min="0" max="1" step="0.05" value="${risk ? risk.takeProfit : 0}">
          <b>${risk && risk.takeProfit > 0 ? (risk.takeProfit * 100).toFixed(0) + '%' : '不启用'}</b>
          <span class="code">浮盈触线锁定收益</span>
        </div>
        <div class="ap-desc">止损/止盈在每次结算时都会检查（不等调仓日），触线即离场、不受换手上限约束，但仍遵守 T+1 真实规则。</div>
        <div class="ap-desc">板块上限与流动性门槛会作用到选股与下单两侧，调仓说明书里会列出被剔除的标的与原因。</div>
      </div>` : '';

    const reportBlock = report ? `
      <div class="subhead" style="margin-top:9px">
        <span>${isPreview ? '🧾 调仓预览（尚未下单）' : '🧾 最近一次调仓说明书'}</span>
        <span class="muted">${esc(report.date || '')} · ${esc(report.templateName || '')}</span>
      </div>
      <div class="ap-meta">
        <span>股票池 <b>${report.universeSize}</b> 只</span>
        <span>入选 <b>${(report.selected || []).length}</b> 只</span>
        <span>换手 <b>${(report.turnover * 100).toFixed(1)}%</b></span>
        <span>预估费用 <b>${money(report.expectedCost)}</b></span>
        ${report.weightNote ? `<span>权重 <b>${esc(report.weightNote)}</b></span>` : ''}
        ${report.degraded ? '<span>⚠️ 已降级为技术因子替代组</span>' : ''}
        ${report.risk && report.risk.maxSectorWeight < 1
          ? `<span>板块上限 <b>${Math.round(report.risk.maxSectorWeight * 100)}%</b>`
            + (report.sectorCoverage != null && report.sectorCoverage < 0.6
              ? `（板块数据覆盖 ${Math.round(report.sectorCoverage * 100)}%，未知板块不参与封顶）`
              : '') + '</span>' : ''}
        ${report.risk && report.risk.stopLoss < 0
          ? `<span>止损线 <b>${(report.risk.stopLoss * 100).toFixed(0)}%</b></span>` : ''}
        ${report.risk && report.risk.takeProfit > 0
          ? `<span>止盈线 <b>${(report.risk.takeProfit * 100).toFixed(0)}%</b></span>` : ''}
        ${(report.protective || []).length
          ? `<span>🛑 强制离场 <b>${report.protective.length}</b> 只</span>` : ''}
        ${report.fundamentalCoverage != null
          ? `<span>基本面覆盖 <b>${Math.round(report.fundamentalCoverage * 100)}%</b>`
            + (report.fundamentalCoverage < 0.6
              ? '（PE/PB 缺失的标的不参与价值类打分）' : '') + '</span>' : ''}
      </div>
      ${report.degradeReason ? `<div class="ap-diag">· ${esc(report.degradeReason)}</div>` : ''}
      ${(report.selected || []).length ? `<div class="ap-desc">入选标的：${report.selected.map(c => {
        const s = E.stockByCode(c);
        return esc(s ? s.name : c);
      }).join('、')}</div>` : ''}
      ${apOrdersHTML(report)}
      ${apDiagHTML(report)}` : '';

    return `<div class="subhead"><span>🤖 军师自动驾驶</span><span class="muted">免费基础功能 · 因子选股自动轮动</span></div>
      <div class="ap-card ${st.enabled ? '' : 'off'}">
        <div class="ap-row">
          <label class="ap-switch">
            <input type="checkbox" data-act="ap-toggle" ${st.enabled ? 'checked' : ''} ${m.status === 'active' ? '' : 'disabled'}>
            开启智能托管
          </label>
          ${statusBadge}
        </div>
        <div class="ap-templates">${tplBtns}</div>
        <div class="ap-desc">${esc(st.templateDesc || '先选一位军师，再开启智能托管；每个交易日收盘结算前会自动按目标权重调仓。')}</div>
        ${meta}
        ${attHTML}
        <div class="ap-actions">
          <button class="btn btn-small" data-act="ap-preview" ${st.enabled && canTrade && !busy ? '' : 'disabled'}>🔎 预览调仓</button>
          <button class="btn btn-primary btn-small" data-act="ap-run" ${st.enabled && canTrade && !busy ? '' : 'disabled'}>🤖 立即调仓</button>
          <button class="btn btn-small" data-act="ap-run-all" ${canTrade && !busy ? '' : 'disabled'}>👥 全队托管调仓</button>
          <button class="btn btn-small" data-act="ap-tune-toggle" ${st.enabled ? '' : 'disabled'}>${tune ? '收起参数' : '⚙️ 参数与风控'}</button>
          <button class="btn btn-small" data-act="ap-backtest" ${busy ? 'disabled' : ''}>📊 回测</button>
          <button class="btn btn-small" data-act="ap-log" ${(m.autoPilot.history || []).length ? '' : 'disabled'}>📜 调仓日志</button>
          <button class="btn btn-small" data-act="ap-report-toggle" ${report ? '' : 'disabled'}>${apReportOpen ? '收起说明书' : '🧾 说明书'}</button>
          <button class="btn btn-small" data-act="ap-review" ${st.enabled || att ? '' : 'disabled'}>📄 复盘报告</button>
        </div>
        ${tuneHTML}
        ${progress}${err}
        ${reportBlock}
      </div>`;
  }

  // 数字保留 4 位小数的轻量格式化（模板里用）
  function r4v(v) {
    const n = Number(v);
    return isFinite(n) ? Math.round(n * 1e4) / 1e4 : 0;
  }

  // ===== 军师回测 =====
  // 回测需要较长历史：按候选池逐只拉 250 根日 K（服务端与前端都有缓存），
  // 再在浏览器里用 js/autoPilot.js 的 autoPilotBacktest 跑，避免服务端重写一套策略。
  let apBtState = {
    open: false,
    memberId: null,
    templates: [],        // 选中的模板 id 列表（多选对比）
    bars: 250,            // 回测区间（交易日）
    universe: 30,         // 候选池大小
    bench: '',            // v2.8 基准指数键（sse/star/hs300/gem/zz1000，空=不对比）
    slippage: 0,          // v2.8 滑点（单边冲击成本，0~0.02）
    volPart: 0.1,         // v4.2.2 成交量参与率上限（单笔 ≤ 上日成交量 × volPart，0 = 不约束）
    loading: false,
    progress: { done: 0, total: 0, stage: '' },
    results: [],          // [{templateId, ok, stats, curve, ...}]
    error: '',
    panel: null,          // 复用已拉取的 K 线面板（code → klines[]，保持纯净）
    panelKey: null,       // 面板缓存键（codes|bars），独立于面板对象存放
    expanded: null        // 展开查看曲线的模板 id
  };

  function apBtReset() {
    apBtState.results = [];
    apBtState.error = '';
  }

  function apBtToggleTemplate(id) {
    const i = apBtState.templates.indexOf(id);
    if (i >= 0) apBtState.templates.splice(i, 1);
    else if (apBtState.templates.length < 3) apBtState.templates.push(id);
    apBtReset();
  }

  // 净值曲线 SVG（首尾标注、回撤阴影）；有基准数据时叠加灰色虚线基准线
  function apCurveSVG(curve, opts) {
    const o = opts || {};
    const w = o.width || 420, h = o.height || 120, pad = 6;
    if (!curve || curve.length < 2) return '';
    const navs = curve.map(c => c.nav);
    const benchPts = curve.map(c => c.benchNav).filter(v => v != null);
    let lo = Math.min.apply(null, navs), hi = Math.max.apply(null, navs);
    if (benchPts.length > 1) {
      lo = Math.min(lo, Math.min.apply(null, benchPts));
      hi = Math.max(hi, Math.max.apply(null, benchPts));
    }
    if (!(hi > lo)) { hi = lo + 0.01; lo = lo - 0.01; }
    const span = hi - lo;
    const x = i => pad + (w - pad * 2) * (i / (navs.length - 1));
    const y = v => h - pad - (h - pad * 2) * ((v - lo) / span);
    let d = '';
    for (let i = 0; i < navs.length; i++) d += (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(navs[i]).toFixed(1);
    let bd = '';
    if (benchPts.length > 1) {
      let bi = 0;
      for (let i = 0; i < curve.length; i++) {
        if (curve[i].benchNav == null) continue;
        bd += (bi ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(curve[i].benchNav).toFixed(1);
        bi++;
      }
    }
    const last = navs[navs.length - 1];
    const up = last >= 1;
    const color = up ? '#d94a3d' : '#2fa86a';
    const baseY = y(1).toFixed(1);
    return `<svg class="ap-curve" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <line x1="${pad}" y1="${baseY}" x2="${w - pad}" y2="${baseY}"
        stroke="#8a6b4a" stroke-width="1" stroke-dasharray="3 3" opacity=".6"></line>
      ${bd ? `<path d="${bd}" fill="none" stroke="#8a6b4a" stroke-width="1.5" stroke-dasharray="4 3" opacity=".85"></path>` : ''}
      <path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"></path>
    </svg>`;
  }

  function apBtResultsHTML() {
    if (apBtState.error) return `<div class="ap-error">⚠️ ${esc(apBtState.error)}</div>`;
    if (apBtState.loading) {
      const p = apBtState.progress;
      return `<div class="ap-progress">${esc(p.stage || '准备中')}（${p.done}/${p.total}）…</div>`;
    }
    if (!apBtState.results.length) {
      return '<div class="ap-desc">选择 1~3 个军师与回测区间后点「运行回测」。回测严格按「收盘确认 → 次日开盘成交」执行，含 T+1、佣金与印花税。</div>';
    }
    // 对比表
    const cols = apBtState.results;
    const row = (label, fn) => `<tr><th>${label}</th>${cols.map(r =>
      `<td>${r.ok ? fn(r) : '<span class="muted">失败</span>'}</td>`).join('')}</tr>`;
    const table = `<div class="table-wrap"><table class="ap-orders">
      <thead><tr><th>指标</th>${cols.map(r => {
        const t = root.AutoPilot.TEMPLATE_BY_ID[r.templateId];
        return `<th>${esc(t ? t.name : r.templateId)}</th>`;
      }).join('')}</tr></thead>
      <tbody>
        ${row('区间', r => `${esc(r.startDate)} ~ ${esc(r.endDate)}`)}
        ${row('交易日', r => r.days + ' 天')}
        ${row('总收益', r => `<b class="${r.stats.totalReturn >= 0 ? 'pnl-up' : 'pnl-down'}">${r.stats.totalReturn >= 0 ? '+' : ''}${r.stats.totalReturn.toFixed(2)}%</b>`)}
        ${apBtState.bench ? row('基准收益', r => r.stats.benchTotalReturn == null ? '—'
          : `<span class="${r.stats.benchTotalReturn >= 0 ? 'pnl-up' : 'pnl-down'}">${r.stats.benchTotalReturn >= 0 ? '+' : ''}${r.stats.benchTotalReturn.toFixed(2)}%</span>`) : ''}
        ${apBtState.bench ? row('超额收益', r => r.stats.excessReturn == null ? '—'
          : `<b class="${r.stats.excessReturn >= 0 ? 'pnl-up' : 'pnl-down'}">${r.stats.excessReturn >= 0 ? '+' : ''}${r.stats.excessReturn.toFixed(2)}%</b>`) : ''}
        ${row('年化', r => r.stats.annualized == null ? '—' : `${r.stats.annualized >= 0 ? '+' : ''}${r.stats.annualized.toFixed(2)}%`)}
        ${row('最大回撤', r => `<span class="pnl-down">${r.stats.maxDrawdown.toFixed(2)}%</span>`)}
        ${row('夏普', r => r.stats.sharpe == null ? '—' : r.stats.sharpe.toFixed(2))}
        ${row('平均仓位', r => r.stats.avgExposure.toFixed(1) + '%')}
        ${row('调仓次数', r => String(r.stats.rebalances))}
        ${row('平均换手', r => r.stats.avgTurnover.toFixed(1) + '%')}
        ${row('成交笔数', r => `${r.stats.trades}（买 ${r.stats.buyCount} / 卖 ${r.stats.sellCount}）`)}
        ${row('卖出胜率', r => r.stats.winRate == null ? '—' : r.stats.winRate.toFixed(0) + '%')}
        ${row('强制离场', r => r.stats.protectiveSells
          ? `🛑 止损 ${r.stats.stopLossCount} 次 / 🎯 止盈 ${r.stats.takeProfitCount} 次` : '—')}
        ${row('累计费用', r => `${money(r.stats.fees)}（占本金 ${r.stats.costRatio.toFixed(2)}%）`)}
        ${apBtState.slippage > 0 ? row('滑点成本', r => `${money(r.stats.slippageCost)}（${(apBtState.slippage * 100).toFixed(1)}% 单边）`) : ''}
        ${apBtState.volPart > 0 ? row('成交量约束', r => {
          const capped = r.stats.volCappedOrders || 0, blocked = r.stats.volBlockedOrders || 0;
          return (capped || blocked)
            ? `砍量 ${capped} 笔 / 因额度不足未成交 ${blocked} 笔`
            : `未触发（≤ ${(apBtState.volPart * 100).toFixed(0)}% 上日成交量）`;
        }) : ''}
        ${row('已实现盈亏', r => `<span class="${r.stats.realized >= 0 ? 'pnl-up' : 'pnl-down'}">${r.stats.realized >= 0 ? '+' : ''}${money(r.stats.realized)}</span>`)}
      </tbody></table></div>`;
    const charts = cols.filter(r => r.ok).map(r => {
      const t = root.AutoPilot.TEMPLATE_BY_ID[r.templateId];
      return `<div class="ap-bt-chart">
        <div class="ap-meta"><b>${esc(t ? t.name : r.templateId)}</b>
          <span>净值 ${r.stats.finalNav.toFixed(4)}</span>
          <span>${esc(r.startDate)} ~ ${esc(r.endDate)}</span></div>
        ${apCurveSVG(r.curve, { width: 460, height: 130 })}
      </div>`;
    }).join('');
    return table + `<div class="ap-bt-charts">${charts}</div>
      <div class="ap-diag">说明：回测为历史模拟，${apBtState.slippage > 0 ? `已按 ${(apBtState.slippage * 100).toFixed(1)}% 单边滑点建模` : '不含滑点'}${apBtState.volPart > 0 ? `；单笔成交 ≤ ${(apBtState.volPart * 100).toFixed(0)}% 上日成交量` : '；不含成交量约束'}${apBtState.bench ? '；灰色虚线为基准指数净值' : ''}；样本内表现不代表未来收益。降级标记表示该模板的首选因子（基本面）无数据，已用技术因子替代。</div>`;
  }

  function renderApBacktest() {
    const box = document.getElementById('ap-backtest-body');
    const foot = document.getElementById('ap-backtest-foot');
    if (!box) return;
    const APM = root.AutoPilot;
    const tplBtns = APM.AUTOPILOT_TEMPLATES.map(t => {
      const on = apBtState.templates.indexOf(t.id) >= 0;
      return `<button class="ap-tpl ${on ? 'active' : ''}" data-act="ap-bt-pick" data-template="${t.id}">
        ${esc(t.name)}<small>${esc(t.style)} · ${APM.REBALANCE_LABEL[t.rebalanceFreq]}</small></button>`;
    }).join('');
    const barsOpts = [120, 250, 400].map(n =>
      `<option value="${n}" ${apBtState.bars === n ? 'selected' : ''}>${n} 个交易日</option>`).join('');
    const uniOpts = [15, 30, 45, 60].map(n =>
      `<option value="${n}" ${apBtState.universe === n ? 'selected' : ''}>${n} 只</option>`).join('');
    const BENCHES = [['', '不对比'], ['sse', '上证指数'], ['hs300', '沪深300'], ['star', '科创50'], ['gem', '创业板指'], ['zz1000', '中证1000']];
    const benchOpts = BENCHES.map(b =>
      `<option value="${b[0]}" ${apBtState.bench === b[0] ? 'selected' : ''}>${b[1]}</option>`).join('');
    const slipOpts = [[0, '无'], [0.001, '0.1%'], [0.002, '0.2%'], [0.005, '0.5%']].map(s =>
      `<option value="${s[0]}" ${Math.abs(apBtState.slippage - s[0]) < 1e-9 ? 'selected' : ''}>${s[1]}</option>`).join('');
    const volPartOpts = [[0, '不限'], [0.05, '5%'], [0.1, '10%'], [0.25, '25%']].map(s =>
      `<option value="${s[0]}" ${Math.abs(apBtState.volPart - s[0]) < 1e-9 ? 'selected' : ''}>${s[1]}</option>`).join('');
    box.innerHTML = `
      <div class="ap-desc">回测按真实交易日推进：第 t 日收盘后做决策，第 t+1 日开盘成交；当日买入次日才可卖（T+1）。
      佣金万 2.5（最低 5 元）、卖出印花税 0.05% 全部计入。</div>
      <div class="ap-row" style="margin-top:8px;gap:10px">
        <span style="font-size:12px;font-weight:900">回测区间</span>
        <select id="ap-bt-bars">${barsOpts}</select>
        <span style="font-size:12px;font-weight:900">候选池</span>
        <select id="ap-bt-universe">${uniOpts}</select>
        <span class="muted" style="font-size:11px">最多同时对比 3 个军师</span>
      </div>
      <div class="ap-row" style="margin-top:6px;gap:10px">
        <span style="font-size:12px;font-weight:900">对比基准</span>
        <select id="ap-bt-bench">${benchOpts}</select>
        <span style="font-size:12px;font-weight:900">滑点</span>
        <select id="ap-bt-slip">${slipOpts}</select>
        <span style="font-size:12px;font-weight:900">成交量上限</span>
        <select id="ap-bt-volpart">${volPartOpts}</select>
        <span class="muted" style="font-size:11px">基准用于计算超额收益并叠加到曲线；成交量上限防回测高估可成交量</span>
      </div>
      <div class="ap-templates" style="margin-top:8px">${tplBtns}</div>
      ${apBtResultsHTML()}`;
    if (foot) {
      foot.innerHTML = `<button class="btn btn-small" data-act="ap-bt-close">关闭</button>
        <button class="btn btn-primary btn-small" data-act="ap-bt-run" ${apBtState.loading || !apBtState.templates.length ? 'disabled' : ''}>
          ${apBtState.loading ? '回测中…' : '▶️ 运行回测'}</button>`;
    }
    const barsSel = document.getElementById('ap-bt-bars');
    if (barsSel && !barsSel._bound) {
      barsSel._bound = true;
      barsSel.addEventListener('change', e => { apBtState.bars = Number(e.target.value); apBtReset(); renderApBacktest(); });
    }
    const uniSel = document.getElementById('ap-bt-universe');
    if (uniSel && !uniSel._bound) {
      uniSel._bound = true;
      uniSel.addEventListener('change', e => {
        apBtState.universe = Number(e.target.value);
        apBtState.panel = null;   // 换池子要重拉
        apBtState.panelKey = null;
        apBtReset(); renderApBacktest();
      });
    }
    const benchSel = document.getElementById('ap-bt-bench');
    if (benchSel && !benchSel._bound) {
      benchSel._bound = true;
      benchSel.addEventListener('change', e => { apBtState.bench = e.target.value; apBtReset(); renderApBacktest(); });
    }
    const slipSel = document.getElementById('ap-bt-slip');
    if (slipSel && !slipSel._bound) {
      slipSel._bound = true;
      slipSel.addEventListener('change', e => { apBtState.slippage = Number(e.target.value); apBtReset(); renderApBacktest(); });
    }
    const volPartSel = document.getElementById('ap-bt-volpart');
    if (volPartSel && !volPartSel._bound) {
      volPartSel._bound = true;
      volPartSel.addEventListener('change', e => { apBtState.volPart = Number(e.target.value); apBtReset(); renderApBacktest(); });
    }
  }

  // 拉候选池历史 K 线（实时走 /api/history，离线用确定性合成数据）
  // 注意：面板对象必须纯净（仅 code → klines[]）。缓存键存独立字段 panelKey，
  // 严禁混进面板——否则回测/选股遍历 Object.keys 时会把字符串当 K 线处理而崩溃。
  async function apBtLoadPanel(state, codes, bars) {
    const key = codes.join(',') + '|' + bars;
    if (apBtState.panel && apBtState.panelKey === key) {
      return apBtState.panel;
    }
    const panel = {};
    const demo = M.getMode() === 'demo';
    let done = 0;
    for (const code of codes) {
      let ks = [];
      try {
        ks = demo ? M.demoKlines(code, bars) : await M.fetchKlines(code, bars);
      } catch (e) { ks = []; }
      if (ks && ks.length >= 30) panel[code] = ks;
      done++;
      apBtState.progress = { done, total: codes.length, stage: '拉取历史 K 线' };
      if (done % 5 === 0) renderApBacktest();
    }
    apBtState.panel = panel;
    apBtState.panelKey = key;
    return panel;
  }

  async function apBtRun(state) {
    if (apBtState.loading || !apBtState.templates.length) return;
    apBtReset();
    apBtState.loading = true;
    apBtState.progress = { done: 0, total: 0, stage: '准备候选池' };
    renderApBacktest();
    try {
      const codes = E.autoPilotUniverse(state, apBtState.universe);
      if (!codes.length) throw new Error('没有可用行情的候选标的，请先刷新行情。');
      const panel = await apBtLoadPanel(state, codes, apBtState.bars);
      const usable = Object.keys(panel);   // 面板已纯净，无杂键
      if (usable.length < 3) throw new Error('可用历史数据不足（有效 ' + usable.length + ' 只）');
      const sectors = {}, amounts = {};
      for (const c of usable) {
        const meta = E.stockByCode(c);
        if (meta && meta.sector) sectors[c] = meta.sector;
        const q = state.snapshot && state.snapshot.stocks[c];
        if (q && q.amount > 0) amounts[c] = q.amount;
      }
      // v2.8：基准指数日 K（可选）——实时走 /api/history?code=sse 等（服务端 INDEX_SECIDS 直查）
      const BENCH_NAMES = { sse: '上证指数', hs300: '沪深300', star: '科创50', gem: '创业板指', zz1000: '中证1000' };
      let benchKlines = null;
      if (apBtState.bench) {
        try {
          benchKlines = M.getMode() === 'demo'
            ? M.demoKlines(apBtState.bench, apBtState.bars)
            : await M.fetchKlines(apBtState.bench, apBtState.bars);
        } catch (e) { benchKlines = null; }
        if (!benchKlines || benchKlines.length < 10) benchKlines = null;
      }
      const results = [];
      for (const tid of apBtState.templates) {
        apBtState.progress = { done: 0, total: 1, stage: '回测 ' + tid };
        renderApBacktest();
        const r = root.AutoPilot.autoPilotBacktest(tid, panel, {
          lotSize: C.lotSize,
          commissionRate: C.commissionRate,
          stampTaxRate: C.stampTaxRate,
          maxPositions: C.maxPositions,
          sectors,
          amounts,
          minAvgAmount: 0,
          maxSectorWeight: 0.4,
          warmup: 130,
          windowBars: 130,
          benchKlines: benchKlines || undefined,
          benchName: benchKlines ? (BENCH_NAMES[apBtState.bench] || apBtState.bench) : undefined,
          slippage: apBtState.slippage,
          volPart: apBtState.volPart
        });
        results.push(Object.assign({ templateId: tid }, r));
      }
      apBtState.results = results;
      const okCount = results.filter(r => r.ok).length;
      if (!okCount) apBtState.error = '回测未能产生结果：' + (results[0] && results[0].reason || '数据不足');
      else if (M.getMode() === 'demo') toast('离线演示：回测基于合成 K 线，仅演示流程');
    } catch (e) {
      apBtState.error = (e && e.message) || '回测失败';
    } finally {
      apBtState.loading = false;
      renderApBacktest();
    }
  }

  function openApBacktest(state) {
    const m = state.members.find(x => x.id === selectedMemberId);
    apBtState.open = true;
    apBtState.memberId = m ? m.id : null;
    if (m && E.autoPilotStatus(state, m.id).templateId
        && !apBtState.templates.length) {
      apBtState.templates = [E.autoPilotStatus(state, m.id).templateId];
    }
    const modal = document.getElementById('ap-backtest-modal');
    if (modal) modal.classList.remove('hidden');
    renderApBacktest();
  }

  function closeApBacktest() {
    apBtState.open = false;
    const modal = document.getElementById('ap-backtest-modal');
    if (modal) modal.classList.add('hidden');
  }

  // ===== 策略复盘报告 =====
  // 生成 Markdown 复盘：绩效、调仓记录、因子构成、风险提示。
  function buildReviewReport(state, m) {
    const st = E.autoPilotStatus(state, m.id);
    const att = E.autoPilotAttribution(state, m.id);
    const hist = E.autoPilotHistory(state, m.id, 20);
    const tpl = root.AutoPilot.TEMPLATE_BY_ID[st.templateId];
    const risk = root.AutoPilot.normalizeRisk((m.autoPilot || {}).risk);
    const L = [];
    L.push('# 军师复盘报告 · ' + m.name);
    L.push('');
    L.push('- 生成时间：' + new Date().toLocaleString('zh-CN'));
    L.push('- 交易日：' + (state.snapshot ? state.snapshot.tradeDate : '—') + '（第 ' + state.settledCount + ' 个结算日）');
    L.push('- 军师：' + (tpl ? tpl.name + '（' + tpl.style + '）' : '未选择'));
    L.push('- 状态：' + apStatusText(st.status) + '，调仓频率 ' + (tpl ? root.AutoPilot.REBALANCE_LABEL[tpl.rebalanceFreq] : '—'));
    L.push('- 风控：板块集中度上限 ' + Math.round(risk.maxSectorWeight * 100) + '%，流动性门槛 '
      + (risk.minAvgAmount > 0 ? Math.round(risk.minAvgAmount) + ' 元' : '不启用'));
    L.push('');
    L.push('## 一、绩效归因');
    L.push('');
    L.push('| 指标 | 数值 |');
    L.push('|---|---|');
    L.push('| 组合净值 | ' + Number(m.accountNav).toFixed(4) + ' |');
    L.push('| 已实现盈亏 | ' + (att.realized >= 0 ? '+' : '') + att.realized.toFixed(2) + ' 元 |');
    L.push('| 浮动盈亏 | ' + (att.unrealized >= 0 ? '+' : '') + att.unrealized.toFixed(2) + ' 元 |');
    L.push('| 自动驾驶合计 | ' + (att.total >= 0 ? '+' : '') + att.total.toFixed(2) + ' 元 |');
    L.push('| 累计手续费 | ' + att.fees.toFixed(2) + ' 元 |');
    L.push('| 卖出胜率 | ' + (att.winRate == null ? '—' : att.winRate.toFixed(0) + '%') + '（' + att.wins + ' 胜 / ' + att.losses + ' 负） |');
    L.push('| 自动成交 | ' + att.autoTradeCount + ' 笔，占全部成交 ' + att.autoShare.toFixed(0) + '% |');
    L.push('| 调仓次数 | ' + att.rebalanceCount + ' |');
    L.push('');
    L.push('## 二、调仓记录');
    L.push('');
    if (!hist.length) {
      L.push('尚无调仓记录。');
    } else {
      for (const h of hist) {
        L.push('### ' + h.date + '（换手 ' + (Number(h.turnover) * 100).toFixed(1) + '%，成交 '
          + h.executed + '/' + h.planned + ' 笔）');
        L.push('');
        if ((h.selected || []).length) {
          L.push('入选：' + h.selected.map(c => {
            const s = E.stockByCode(c);
            return (s ? s.name : c) + '(' + c + ')';
          }).join('、'));
          L.push('');
        }
        if ((h.orders || []).length) {
          L.push('| 方向 | 标的 | 数量 | 价格 | 金额 | 结果 | 已实现 | 理由 |');
          L.push('|---|---|---|---|---|---|---|---|');
          for (const o of h.orders) {
            const s = E.stockByCode(o.code);
            L.push('| ' + (o.side === 'buy' ? '买入' : '卖出') + ' | ' + (s ? s.name : o.code) + ' | '
              + o.qty + ' | ' + Number(o.price).toFixed(2) + ' | ' + Math.round(o.value) + ' | '
              + (o.ok === false ? '未成交' : '成交') + ' | '
              + (o.realized == null ? '—' : o.realized.toFixed(2)) + ' | ' + (o.reason || '') + ' |');
          }
        } else {
          L.push('本次无成交。');
        }
        L.push('');
      }
    }
    L.push('## 三、风险与说明');
    L.push('');
    L.push('- 回测与实盘均为历史模拟，不构成投资建议。');
    L.push('- 若模板标注「已降级」，表示首选的基本面因子（PE/PB/ROE 等）当前无数据，已用技术因子替代组。');
    L.push('- 调仓受 A 股 T+1、涨跌停、佣金与持仓只数上限约束，可能存在「计划未全部成交」。');
    return L.join('\n');
  }

  function downloadReviewReport(state, m) {
    const md = buildReviewReport(state, m);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '军师复盘-' + m.name + '-' + (state.snapshot ? state.snapshot.tradeDate : 'run') + '.md';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('复盘报告已生成：' + a.download);
  }

  // 调仓日志时间线（弹窗内容）
  function apLogHTML(state, m) {
    const rows = E.autoPilotHistory(state, m.id, 20);
    if (!rows.length) return '<div class="empty-hint">还没有调仓记录。开启智能托管并在交易时段点「立即调仓」后，这里会留下完整的调仓时间线。</div>';
    const APM = root.AutoPilot || {};
    const curNav = E.accountValue(state, m);
    const scoreCell = h => {
      if (!APM.scoreRebalanceEntry) return '';
      const s = APM.scoreRebalanceEntry(h, curNav, state.settledCount);
      if (s.d5 == null && s.d10 == null && s.d20 == null) {
        return '<span class="muted">事后 5/10/20 日：未到期</span>';
      }
      const fmt = v => v == null
        ? '<b class="muted">—</b>'
        : `<b class="${v >= 0 ? 'pnl-up' : 'pnl-down'}">${v >= 0 ? '+' : ''}${v.toFixed(2)}%</b>`;
      return `<span>事后 5日 ${fmt(s.d5)} / 10日 ${fmt(s.d10)} / 20日 ${fmt(s.d20)}</span>`;
    };
    const cards = rows.map((h, i) => {
      const orders = (h.orders || []).map(o => {
        const s = E.stockByCode(o.code);
        return `<tr>
          <td class="${o.side}">${o.side === 'buy' ? '买' : '卖'}</td>
          <td>${esc(s ? s.name : o.code)}<br><span class="code">${esc(o.code)}</span></td>
          <td>${o.qty} 股 @ ${Number(o.price).toFixed(2)}</td>
          <td>${money(o.value)}</td>
          <td>${o.ok === false ? '<b class="pnl-down">未成交</b>' : '✅'}</td>
          <td>${o.realized != null ? `<span class="${o.realized >= 0 ? 'pnl-up' : 'pnl-down'}">${o.realized >= 0 ? '+' : ''}${money(o.realized)}</span>` : '—'}</td>
          <td class="code">${esc(o.reason || '')}</td>
        </tr>`;
      }).join('');
      const selNames = (h.selected || []).slice(0, 12).map(c => {
        const s = E.stockByCode(c);
        return esc(s ? s.name : c);
      }).join('、');
      return `<div class="ap-log-item">
        <div class="ap-log-head">
          <b>#${rows.length - i} · ${esc(h.date || '')}</b>
          <span class="ap-status armed">${esc(h.templateName || '')}</span>
          <span class="muted">换手 ${(Number(h.turnover) * 100).toFixed(1)}% · 成交 ${h.executed}/${h.planned} 笔 · 净值 ${Number(h.nav).toFixed(0)}</span>
        </div>
        <div class="ap-desc">入选（${(h.selected || []).length} 只）：${selNames || '—'}</div>
        <div class="ap-desc">${scoreCell(h)}</div>
        ${orders ? `<div class="table-wrap" style="max-height:200px"><table class="ap-orders">
          <thead><tr><th>方向</th><th>标的</th><th>数量</th><th>金额</th><th>回执</th><th>已实现</th><th>理由</th></tr></thead>
          <tbody>${orders}</tbody></table></div>` : '<div class="ap-desc">本次无成交。</div>'}
      </div>`;
    }).join('');
    return `<div class="ap-desc">最近 ${rows.length} 次调仓（新的在前）。每到调仓日都会留档，可回看当日的因子入选名单、实际成交与已实现盈亏。</div>${cards}`;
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
      <div class="stat-box"><small>总战斗力（组合净值）</small><b>${nav(m.accountNav)}</b></div>
      <div class="stat-box"><small>❤️ 队员血量</small><b>${m.hp == null ? C.memberMaxHp : m.hp} / ${C.memberMaxHp}</b></div>
      <div class="stat-box"><small>可用现金</small><b>${money(m.cash)}</b></div>
      <div class="stat-box"><small>🌙 距季度休整</small><b>${restDaysText(state)}</b></div>
    </div>
    <div class="stance-bar"><span>🎯 战斗姿态</span>${D.STANCES.map(st =>
      `<button class="stance-btn ${(m.stance || 'balanced') === st.id ? 'active' : ''}"
        data-act="stance" data-id="${m.id}" data-stance="${st.id}"
        title="${esc(st.desc)}" ${state.phase !== 'trade' ? 'disabled' : ''}>${st.icon} ${esc(st.name)}</button>`).join('')}</div>
    ${equipHTML(state, m)}
    <div class="subhead"><span>📈 战斗力净值曲线</span><span class="muted">折算资金 ${money(m.powerNav * C.capitalPerMember)}</span></div>
    ${navSparkline(state, m.id)}`;

    // A5：持仓迷你走势线缓存（code → klines），hover 浮盈列显示 sparkline
    const sparkCache = {};
    function sparkFor(code) {
      if (!sparkCache[code]) {
        // 懒加载：首次 hover 时异步拉取，渲染时若已有则直接用
        if (M.getMode() !== 'demo') {
          M.fetchKlines(code, 20).then(k => { sparkCache[code] = k; });
        }
        sparkCache[code] = null;
      }
      return sparkCache[code];
    }
    const holdings = posList.length ? `<div class="table-wrap"><table>
      <thead><tr><th>股票</th><th>板块</th><th>品阶</th><th>数量</th><th>成本</th><th>现价</th><th>市值</th><th>浮盈 / 走势</th><th>操作</th></tr></thead>
      <tbody>${posList.map(pos => {
        // 军师 universe 股票（沪深300成分）不在基础池，需回退快照元数据，否则渲染崩溃
        const s = (E.stockMetaOf ? E.stockMetaOf(state, pos.code) : E.stockByCode(pos.code))
          || { code: pos.code, name: pos.code, sector: '其他', board: 'main' };
        const q = state.snapshot && state.snapshot.stocks[pos.code] ? state.snapshot.stocks[pos.code].price : pos.cost;
        const mv = pos.qty * q;
        const profit = mv - pos.cost * pos.qty;
        const sellable = E.sellableQty(state, m, pos.code);
        const locked = pos.qty - sellable;
        // B2 装备品阶
        const rar = E.rarityOf(pos.code, state);
        const rarDot = `<span class="rarity-dot" style="background:${rar.color}" title="${rar.name} · 输出+${(rar.dmgBonus * 100).toFixed(0)}%"></span>${rar.name}`;
        // A5：持仓迷你走势线缓存
        const kl = sparkFor(pos.code);
        const spark = kl && kl.length > 1 && root.GameKline
          ? `<div class="spark-wrap" title="近20日走势">${root.GameKline.sparkline(kl, { width: 110, height: 30 })}</div>` : '';
        return `<tr>
          <td><span class="stock-name">${esc(s.name)}</span><br><span class="code">${s.code}</span></td>
          <td>${esc(s.sector)}</td>
          <td>${rarDot}</td>
          <td>${pos.qty}${locked ? `<br><span class="code">T+1锁${locked}</span>` : ''}</td>
          <td>${pos.cost.toFixed(2)}</td><td>${q.toFixed(2)}</td><td>${money(mv)}</td>
          <td class="${profit >= 0 ? 'pnl-up' : 'pnl-down'}">${profit >= 0 ? '+' : ''}${money(profit)}${spark}</td>
          <td><button class="btn btn-mini row-btn" data-act="sell" data-code="${s.code}" data-lots="1" ${sellable < 100 || !canTrade ? 'disabled' : ''}>卖1手</button>
          <button class="btn btn-mini row-btn" data-act="sell-half" data-code="${s.code}" ${sellable < 200 || !canTrade ? 'disabled' : ''}>半仓</button>
          <button class="btn btn-mini row-btn" data-act="sell" data-code="${s.code}" data-lots="all" ${sellable < 100 || !canTrade ? 'disabled' : ''}>全卖</button></td>
        </tr>`;
      }).join('')}</tbody></table></div>` : '<div class="empty-hint">尚未建仓。现金 100 万待命；空仓在指数下跌日也能跑赢并造成输出。</div>';

    // v2.1 股票池扩容：基础池 36 + 沪深300（universe）+ 自选股（去重）
    const pool = buildStockPool(state);
    const customCount = Object.keys(state.extraStocks || {}).length;
    const hs300Count = Math.max(0, pool.length - D.STOCKS.length - customCount);
    const options = pool.map(s => {
      const q = state.snapshot && state.snapshot.stocks[s.code];
      return `<option value="${s.code}" ${s.code === buyCodeSelected ? 'selected' : ''}>${s.code} ${esc(s.name)}${s.custom ? ' ⭐' : ''} · ${q ? q.price.toFixed(2) + ' (' + chgPct(q.chgPct) + ')' : '无行情'}</option>`;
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
        <td><button class="btn btn-mini row-btn" data-act="pick-stock" data-code="${s.code}" ${canTrade ? '' : 'disabled'}>选</button>
        <button class="btn btn-mini row-btn" data-act="show-kline" data-code="${s.code}" title="查看60日K线">📈</button>
        <button class="btn btn-mini row-btn" data-act="appraise-stock" data-code="${s.code}" title="六指标鉴宝">🔍</button></td>
      </tr>`;
    }).join('');

    const list = `<div class="subhead"><span>📋 股票池（${filtered.length}只 · 基础${D.STOCKS.length} + 沪深300 + 自选${customCount}）</span></div>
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

    // K 线展示区：选中某只股票后在表单上方画 60 日 K 线 + 成交量 + MA
    const klineBox = klineHTML(state, m);
    return head + renderAutoPilot(state, m, canTrade)
      + `<div class="subhead">💼 ${esc(m.name)} 的持仓（T+1 按真实交易日）</div>` + holdings
      + filterBox + klineBox + form + list + marketHTML;
  }

  // v2.9 战报回顾：回看历史结算明细。offset 从最新一条往前数（0 = 最近）。
  let replayIdx = -1;
  // v2.9 组合总览流水的交易日筛选（'' = 全部）
  let tradeDayFilter = '';

  function openReportReplay(state, offset) {
    const hist = state.history || [];
    if (!hist.length) { toast('还没有结算战报可回顾，先打完一个交易日吧'); return; }
    replayIdx = Math.max(0, Math.min(offset == null ? 0 : offset, hist.length - 1));
    // history[0] 是最新一条（settleDay push 后仍按时间顺序 append？统一取从末尾数）
    const report = hist[hist.length - 1 - replayIdx];
    renderReportModal(state, report, { replay: true, idx: replayIdx, total: hist.length });
  }

  function renderReportModal(state, report, opts) {
    const o = opts || {};
    const modal = document.getElementById('report-modal');
    const title = document.getElementById('report-title');
    const body = document.getElementById('report-body');
    const foot = document.getElementById('report-foot');
    const terminal = state.phase === 'victory' || state.phase === 'defeat';
    title.textContent = o.replay
      ? '📅 战报回顾 · ' + report.date + '（' + (o.idx + 1) + ' / ' + o.total + '）'
      : (state.phase === 'victory'
        ? '🏆 屠魔成功！A股大魔王倒下了'
        : (state.phase === 'defeat' ? '☠️ 本场挑战失败' : '⚔️ ' + report.date + ' · 收盘战报'));
    if (!o.replay) replayIdx = -1;

    // 军师自动驾驶贡献归因（只统计开启了托管的队员，避免污染手动交易为主的战报）
    // 回放历史战报时不展示当前归因（数字属于「现在」，放进历史视图会误导）
    const attAll = (!o.replay && E.autoPilotAttributionAll) ? E.autoPilotAttributionAll(state) : null;
    const attRow = attAll && attAll.enabledCount > 0 ? `<div class="ap-att" style="margin-top:8px">
        <div class="ap-att-item"><small>托管队员</small><b>${attAll.enabledCount} / ${attAll.activeCount}</b></div>
        <div class="ap-att-item"><small>自动驾驶合计</small><b class="${attAll.total >= 0 ? 'pnl-up' : 'pnl-down'}">${attAll.total >= 0 ? '+' : ''}${money(attAll.total)}</b></div>
        <div class="ap-att-item"><small>已实现</small><b class="${attAll.realized >= 0 ? 'pnl-up' : 'pnl-down'}">${attAll.realized >= 0 ? '+' : ''}${money(attAll.realized)}</b></div>
        <div class="ap-att-item"><small>浮动</small><b class="${attAll.unrealized >= 0 ? 'pnl-up' : 'pnl-down'}">${attAll.unrealized >= 0 ? '+' : ''}${money(attAll.unrealized)}</b></div>
        <div class="ap-att-item"><small>托管费用</small><b>${money(attAll.fees)}</b></div>
      </div>
      <div class="ap-diag">自动驾驶贡献＝军师调仓卖出后的已实现盈亏（已扣费用）＋ 当前由军师选入标的的浮动盈亏，与手动交易分开核算。</div>` : '';

    const meta = E.loadMeta();
    const cell = rr => {
      if (!rr || rr.kind === 'dead') return '<span class="muted">魔王已倒</span>';
      const diff = E.signed(rr.diffPP, 2) + 'pp';
      if (rr.kind === 'hit') return `<b class="pnl-up">${diff} → 输出 ${Number(rr.dmg || 0).toFixed(2)} 万${rr.crit ? ' 💥暴击' : ''}</b>`
        + (rr.phase && rr.phase !== '常规阶段' ? `<br><span class="code">${esc(rr.phase)}</span>` : '');
      if (rr.kind === 'hurt') {
        // 兼容旧战报（navLoss）与新规则（hpLoss）
        const txt = rr.hpLoss != null ? ('HP -' + rr.hpLoss) : ('战损 -' + Number(rr.navLoss || 0).toFixed(4));
        return `<b class="pnl-down">${diff} → ${txt}</b>`
          + (rr.phase && rr.phase !== '常规阶段' ? `<br><span class="code">${esc(rr.phase)}</span>` : '');
      }
      return `<span class="muted">${diff} 平手</span>`;
    };

    // A3：战报魔王卡片按 activeBosses 动态生成（兼容旧报告缺字段时回退 sse/star）
    const repBosses = (report.activeBosses && report.activeBosses.length)
      ? report.activeBosses : ['sse', 'star'];
    const repIndexChg = report.indexChg || {};
    const bossCards = repBosses.map(bid => {
      const b = D.BOSSES.find(x => x.id === bid);
      if (!b) return '';
      const bs = state.bosses[bid];
      const chg = repIndexChg[bid] != null ? repIndexChg[bid] : (bid === 'sse' ? report.sse : bid === 'star' ? report.star : 0);
      // 回放历史战报时用报告里的战后血量（bossHpAfter），不显示「当前」血量误导回顾
      const hpTxt = (o.replay && report.bossHpAfter && report.bossHpAfter[bid] != null)
        ? '战后剩余 ' + Number(report.bossHpAfter[bid]).toFixed(1) + ' 万（历史值）'
        : '剩余 ' + (bs ? bs.hp.toFixed(1) : '—') + ' / ' + (bs ? bs.maxHp.toFixed(1) : '—') + ' 万';
      return `<div class="index-card"><div><b>${esc(b.name)} · ${esc(b.fullName || b.indexCode)}</b><br><span class="muted">${hpTxt}</span></div>
        <div class="big ${chg >= 0 ? 'pnl-up' : 'pnl-down'}">${chgPct(chg * 100)}</div></div>`;
    }).join('');
    // 队员表格列也按本周魔王动态生成
    const bossCols = repBosses.map(bid => {
      const b = D.BOSSES.find(x => x.id === bid);
      return `<th>vs ${esc(b ? b.name : bid)}</th>`;
    }).join('');
    const bossCells = r => repBosses.map(bid => `<td>${cell(r.vs[bid])}</td>`).join('');

    body.innerHTML = `
      <div class="index-row">${bossCards}</div>
      <div class="codex-section">
        <h3>📊 出战队员战斗明细 · ${esc(report.date)} ${report.source === 'demo-simulated' ? '（离线演示行情）' : '（真实行情）'}</h3>
        <div class="table-wrap" style="max-height:none"><table>
          <thead><tr><th>队员</th><th>真实净值涨幅</th>${bossCols}<th>倍率 / 加成</th><th>战斗后总战斗力</th><th>状态</th></tr></thead>
          <tbody>${report.rows.map(r => `<tr>
            <td><span class="stock-name">${esc(r.name)}</span><br><span class="code">Lv.${r.level || 1} ${esc(r.className)}</span></td>
            <td class="${r.investRet >= 0 ? 'pnl-up' : 'pnl-down'}"><b>${pct(r.investRet)}</b></td>
            ${bossCells(r)}
            <td class="code">${r.mults ? '输出 ×' + r.mults.dmg.toFixed(2) + '<br>承伤 ×' + r.mults.taken.toFixed(2) : '—'}
              ${r.mults && r.mults.setBonus >= 2 ? `<br>${r.mults.setBonus}件套` : ''}
              ${r.mults && r.mults.blessed ? `<br>🍀抄底×${r.mults.blessed}` : ''}
              ${r.mults && r.mults.gradePenalty ? `<br>⚠️D级×${r.mults.gradePenalty}` : ''}</td>
            <td><b>${nav(r.afterPowerNav)}</b>${r.hpAfter != null ? `<br><span class="code">❤️ HP ${r.hpAfter}</span>` : ''}${r.healReceived ? `<br><span class="code pnl-up">回血 +${r.healReceived} HP</span>` : ''}</td>
            <td>${r.liquidated ? '<span class="tag bad">清盘</span>' : (r.revived ? '<span class="tag good">圣光复活</span>' : '')}</td>
          </tr>`).join('')}</tbody>
        </table></div>
      </div>
      ${report.synergies && report.synergies.length ? `<div class="codex-section">
        <h3>🧩 本日阵型与羁绊加成</h3>
        <div class="synergy-list">${report.synergies.map(s => `<span class="tag good">${esc(s)}</span>`).join('')}</div>
      </div>` : ''}
      <div class="codex-section">
        <h3>🤖 军师自动驾驶贡献</h3>
        ${attRow || '<div class="muted" style="font-size:11px">本日无队员开启智能托管。开启后这里会显示军师自动调仓的盈亏贡献。</div>'}
      </div>
      <div class="codex-section">
        <h3>🗣️ 公会频道战报</h3>
        <div class="log-list">${report.lines.map(l => `<div>${esc(l)}</div>`).join('')}</div>
      </div>
      ${terminal ? `<div class="codex-section"><h3>📜 公会战绩碑</h3>
        <p>历史通关 <b>${meta.wins}</b> 次 · 最高周目 <b>${meta.bestChapter}</b> · 累计输出 <b>${meta.totalDamage.toFixed(1)} 万</b> · 成就 <b>${meta.achievements.length}/${ALL_ACHIEVEMENTS.length}</b></p>
      </div>` : ''}
      ${state.runAchievements.length ? `<div class="codex-section"><h3>🏅 本场解锁成就</h3><div class="ach-grid">${state.runAchievements.map(id => {
        const a = achById(id);
        return a ? `<div class="ach"><b>${esc(a.name)}</b>${esc(a.desc)}</div>` : '';
      }).join('')}</div></div>` : ''}
      <div class="share-card-wrap">
        <button class="btn btn-small" data-act="share-card" id="btn-share-card">📸 生成分享卡 PNG</button>
        <span class="muted" id="share-card-status" style="font-size:11px;margin-left:8px"></span>
      </div>`;

    foot.innerHTML = o.replay
      ? `<button class="btn btn-small" data-act="replay-prev" ${o.idx >= o.total - 1 ? 'disabled' : ''}>◀ 更早一天</button>
         <button class="btn btn-small" data-act="replay-close">关闭回顾</button>
         <button class="btn btn-small" data-act="replay-next" ${o.idx <= 0 ? 'disabled' : ''}>更近一天 ▶</button>`
      : (terminal
        ? (state.phase === 'victory'
          ? `<button class="btn btn-primary" data-act="new-run">开启第 ${state.chapter + 1} 周目 →</button>`
          : `<button class="btn btn-danger" data-act="restart-run">重打本周目 ↺</button>`)
        : `<button class="btn btn-primary" data-act="next-day">进入下一交易日 →</button>`);
    modal.classList.remove('hidden');
  }

  function codexHTML() {
    return `
      <div class="codex-section"><h3>一、核心架构</h3>
        <p>玩家是「回本之家」公会团长。<b>每招募 1 名队员，就给他开一个独立的 100 万模拟账户，净值 1.0000 起步（组合净值 = 总战斗力，绿条显示）</b>。你先建队员，再单独为他组织持仓，不是团队分仓。花名册人数不限，每个交易日最多派 <b>4 人</b>出战；团队整体跑赢指数就打魔王，跑输则每名出战队员扣个人血量（红条，满血 ${C.memberMaxHp}）。</p>
      </div>
      <div class="codex-section"><h3>二、结算公式（真实行情 · v2.2 血量规则）</h3>
        <div class="formula">
          队员组合净值 = (现金 + 持仓×真实收盘价) ÷ 100万<br>
          团队当日涨幅 R = 全体出战队员组合净值合计 ÷ 上日合计 − 1<br>
          超额 Δ = (R − 对应指数当日涨幅) × 100（百分点）<br>
          Δ &gt; 0：BOSS 基准扣血 = Δ × ${C.bossDamagePerPP}（例：指数 −1%、团队 +1% → Δ=2 → 基准 2×10000 = 2 万），
          再乘旧版全部输出倍率：受击系数 × 职业 × 姿态 × 阵型 × 羁绊 × 科技 × 队长 × 套装 × 热点 × 圣物 × 抄底 × 专精(1.10) × 暴击(1.5) × 魔王机制<br>
          Δ &lt; 0：<b>每名</b>队员 HP 基准扣血 = |Δ| × ${C.memberDamagePerPP}（例：BOSS +1%、团队 −1% → Δ=−2 → 基准 200），
          再乘旧版全部承伤倍率：魔王反击系数 × 职业减伤 × 姿态 × 阵型 × 科技 × 羁绊 × 魔王机制<br>
          伤害/扣血按队员逐人计算倍率后按团队口径汇总；BOSS 血量显示单位为「万」（1 万 = 10000 点），队员满血 ${C.memberMaxHp}。<br>
          回血：牧师祷言 / 计策「复盘奶茶」等原有技能照常生效；每 <b>14 个交易日</b>自动休整，全员 HP 回满。<br>
          清盘：队员 HP 归零，或组合净值跌破 ${nav(C.liquidationNav)}，即清盘退场（可 20 声望重新募资满血回归）。
        </div>
        <p class="muted">指数采用真实上证指数 000001.SH 与科创50 000688.SH；交易按 100 股/手、T+1（按真实交易日锁定）、佣金万2.5最低5元、卖出印花税0.05%、主板±10%/科创创业板±20%。</p>
      </div>
      <div class="codex-section"><h3>三、职业模板（招募时选择）</h3>
        <div class="ach-grid">${D.CLASSES.map(c => `<div class="ach"><b>${c.icon} ${esc(c.name)}</b>【${esc(c.passiveName)}】${esc(c.passiveDesc)}<br><span class="muted">专精：${esc(c.affinitySector)}</span></div>`).join('')}</div>
      </div>
      <div class="codex-section"><h3>四、队员养成与组合机制</h3>
        <p class="muted">✅ v2.2 起：新规则只把伤害/扣血的<b>基数</b>换成「团队超额 × 10000 / 差值 × 100」；旧版倍率与魔王机制（职业/姿态/阵型/羁绊/科技/热点/套装/圣物/鉴宝/暴击/魔王机制）<b>照常叠加</b>，逐队员计算后汇总。v4.0 起等级与天赋<b>不再</b>参与主线乘区——队员养成整体搬到独立的「⚔️ 历练」线。</p>
        <ul>
          <li><b>重命名</b>：点队员卡右上角 ✏️ 随时改代号，历史战报与交易流水同步改名，持仓/等级/净值不变。</li>
          <li><b>等级与称号</b>：等级上限 500 级，经验<b>只来自历练</b>（试炼塔打怪 / 挂机 / 副本 / 离线），收盘结算不发经验；每升 1 级得 1 点属性点（力量/体魄/铁骨/锐眼/鸿运，单条上限 150，可在历练面板分配与洗点）；每 20 级晋升一个称号，从「见习韭菜」一路到「传说股神」，共 26 阶。</li>
          <li><b>历练试炼塔</b>：顶栏「⚔️ 历练」进入。500 层主塔（5 区 × 100 层，每 10 层层主、每 100 层首领），1 回合 = 1 秒自动战斗，可手点大招；自动连破默认开（败则退回挂机层），加速 ×1/×2/×3 免费；装备 4 槽 5 品阶可强化/升阶/分解；转职 5 阶（破凡→登神）；通关 500 层且任一出战队员 5 转后开放 501+ 巅峰层（层数无限 · 每周轮换词缀）。</li>
          <li><b>战斗姿态</b>：队员交易台切换「满仓突击 / 攻守均衡 / 风控守势」，分别对应进攻、均衡与回撤控制。</li>
          <li><b>阵型与羁绊</b>：均衡阵 / 锋矢阵（前 2 位主攻）/ 铁桶阵；同职业、三职业以上、满编（+1 声望）、同板块跨队员共振。</li>
          <li><b>套装与热点</b>：单人持有同板块 ≥2 只 / ≥3 只套装；金十快讯识别的热点板块命中持仓，点快讯里的 🔥 板块标签可直接筛选股票池。</li>
          <li><b>队长与公会科技</b>：指定出战队长；用声望升级投研部、风控部、交易通道（手续费折扣），最高各 3 级。</li>
          <li><b>魔王阶段</b>：魔王血量 ≤50% 进入狂暴阶段、≤25% 进入终局形态（战报会标注阶段）。</li>
          <li><b>声望</b>：每日登录自动 +30（可累计，漏登补发最多 30 天）；每个交易日结算 +2 + 累计总输出/12 的取整 + 满编 1；击破本周全部魔王额外 +25。</li>
        </ul>
        <div class="ach-grid">${D.STANCES.map(s => `<div class="ach"><b>${s.icon} ${esc(s.name)}</b>${esc(s.desc)}</div>`).join('')}</div>
        <div class="ach-grid" style="margin-top:6px">${D.FORMATIONS.map(f => `<div class="ach"><b>${f.icon} ${esc(f.name)}</b>${esc(f.desc)}</div>`).join('')}</div>
        <div class="ach-grid" style="margin-top:6px">${D.TECHS.map(t => `<div class="ach"><b>${t.icon} ${esc(t.name)}</b>${esc(t.desc)}（${t.baseCost} 起，每级 +${t.stepCost} 声望）</div>`).join('')}</div>
      </div>
      <div class="codex-section"><h3>⭐ 声望经济一览（v2.10 补充）</h3>
        <div class="table-wrap"><table>
          <thead><tr><th>方向</th><th>事项</th><th>数额</th><th>说明</th></tr></thead>
          <tbody>
            <tr><td rowspan="3"><b class="pnl-up">收入</b></td>
              <td>🎁 每日登录</td><td>+${C.dailyLoginRenown}/天</td><td>漏登按天补发，上限 ${C.dailyLoginMaxDays} 天（最高 +${C.dailyLoginRenown * C.dailyLoginMaxDays}）</td></tr>
            <tr><td>⚔️ 每日结算</td><td>+2 + ⌊累计输出/12⌋</td><td>满编出战再 +1</td></tr>
            <tr><td>🏆 击破全部值守魔王</td><td>+25</td><td>当周全部指数魔王被击破时</td></tr>
            <tr><td rowspan="4"><b class="pnl-down">支出</b></td>
              <td>🧑‍🤝‍🧑 招募队员</td><td>${C.recruitCost}</td><td>每名队员独立 100 万账户</td></tr>
            <tr><td>🏛️ 公会科技升级</td><td>${D.TECHS.map(t => t.baseCost).join('/')} 起</td><td>每级 +${D.TECHS[0].stepCost || '递增'} 声望（投研/风控/通道各 3 级）</td></tr>
            <tr><td>💰 清盘重新募资</td><td>20</td><td>满血 10000 复活、净值回归 1.0000</td></tr>
          </tbody>
        </table></div>
        <p class="muted">战术预设（⚡ 公会作战室）不消耗声望；连胜里程碑（3/7/14/30）奖励的补给箱为军功嘉奖，同样免费。</p>
      </div>
      <div class="codex-section"><h3>五、组合查看器（📊 组合总览）</h3>
        <p>顶部「组合总览」汇总全团资产、折算总战斗力、跨队员合并持仓与板块暴露、净值 vs 双指数收益曲线、累计胜率/回撤/手续费和交易流水，并可一键导出<b>持仓 CSV / 交易流水 CSV</b>。花名册上方实时显示仓位比例与前五大板块暴露。</p>
      </div>
      <div class="codex-section"><h3>六、玩法流程</h3>
        <ul>
          <li><b>招募</b>：用声望招募新队员，每人自带 1.0000 净值 / 100 万，可随时改名。</li>
          <li><b>建仓</b>：点开队员，在真实 A 股池里自行买卖（或一键配仓），T+1 按真实交易日。</li>
          <li><b>编队</b>：勾选最多 4 人出战，设置队长、姿态、阵型和公会科技；其余候补或继续各自跑净值。</li>
          <li><b>结算</b>：每个真实交易日只可结算一次，按团队组合涨幅 vs 指数结算：跑赢打 BOSS 血量，跑输扣每名队员个人血量。</li>
          <li><b>养成</b>：结算与每日登录积累声望 → 升级科技 / 招更多队员 / 重募清盘者 / 通关开更高周目。</li>
        </ul>
      </div>
      <div class="codex-section"><h3>七、成就墙</h3>
        <div class="ach-grid">${ALL_ACHIEVEMENTS.map(a => {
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
    // 顶栏指数快讯：按本周值守魔王动态显示（最多 3 个）
    const hudBossIds = (state.activeBosses && state.activeBosses.length ? state.activeBosses : ['sse', 'star']).slice(0, 3);
    ['hud-idx-sse', 'hud-idx-star', 'hud-idx-extra'].forEach((elId, i) => {
      const el = document.getElementById(elId);
      if (!el) return;
      const key = hudBossIds[i];
      if (!key) { el.style.display = 'none'; return; }
      el.style.display = '';
      const q = indexQuote(state, key);
      const b = D.BOSSES.find(x => x.id === key);
      if (!q) { el.innerHTML = '<span class="iq-name">' + (b ? b.name : key) + '</span> --'; return; }
      el.className = 'hud-chip idx-chip ' + q.dir;
      el.innerHTML = `<span class="iq-name">${esc(q.name)}</span> ${fmtIndexPrice(q.price)} `
        + `<b class="iq-chg">${q.chgStr} ${chgPct(q.chgPct)}</b>`;
    });
    const names = { roster: '招募与编队', trade: '交易进行中', report: '战报结算', victory: '屠魔成功', defeat: '挑战失败' };
    document.getElementById('phase-badge').textContent = names[state.phase] || '';
    sectionWriter('boss-list').innerHTML = renderBosses(state);
    renderSectorBoss(state);
    renderHealth(state);
    renderRisk(state);
    sectionWriter('news-slot').innerHTML = renderNews(state);
    sectionWriter('guild-slot').innerHTML = renderGuild(state);
    sectionWriter('tactic-slot').innerHTML = renderTactics(state);
    renderStrategist(state);
    renderScout();
    renderAppraise();
    renderRadar();
    // S5 名人堂：入口在「组合总览」弹窗底部，主界面不再渲染常驻卡片
    const hallSlot = document.getElementById('hall-slot');
    if (hallSlot) hallSlot.innerHTML = '';
    sectionWriter('squad-slot').innerHTML = renderRoster(state);
    sectionWriter('trade-slot').innerHTML = renderTrade(state);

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
    // v3.0.5 实时涨跌气泡：每轮行情快照都展示（含首次加载与休市时段），签名不变不重弹。
    // 弹窗（登录奖励等）打开时推迟：关掉后 1.5s 自动补弹，避免气泡被 modal-mask 压住
    if (sig && sig !== lastBubbleSig) {
      if (document.querySelector('.modal-mask:not(.hidden)')) {
        clearTimeout(bubbleDeferTimer);
        bubbleDeferTimer = setTimeout(() => {
          if (!document.querySelector('.modal-mask:not(.hidden)') && sig === lastBubbleSig + '') {
            showLiveBubbles(state); lastBubbleSig = sig;
          }
        }, 1500);
      } else {
        showLiveBubbles(state); lastBubbleSig = sig;
      }
    }
  }

  // ===== 军师自动驾驶：数据准备与执行 =====
  // 拉取候选池因子面板（实时走 /api/factors 原始值；离线用确定性合成 K 线）
  async function loadAutoPilotPanel(state, m) {
    const codes = E.autoPilotUniverse(state, 60);
    if (!codes.length) throw new Error('没有可用行情的候选标的，请先刷新行情。');
    const seq = ++apSeq;
    apLoading = { memberId: m.id, done: 0, total: codes.length };
    apError = '';
    render(state);
    try {
      const res = await M.fetchAutoPilotPanel(codes, {
        onProgress: (done, total) => {
          if (seq !== apSeq) return;
          apLoading = { memberId: m.id, done, total };
          render(state);
        }
      });
      if (seq !== apSeq) return null;
      if (!res.count) throw new Error('因子数据为空，请切换实时行情或稍后重试。');
      return res;
    } finally {
      if (seq === apSeq) { apLoading = null; render(state); }
    }
  }

  // 预览：只算不下单
  async function apPreviewFor(state, m) {
    try {
      const res = await loadAutoPilotPanel(state, m);
      if (!res) return;
      const built = E.buildAutoPilotPlan(state, m.id, res.panel, { force: true });
      if (!built.ok) { apError = built.msg || '预览失败'; apPreview = null; render(state); return; }
      apError = '';
      apPreview = { memberId: m.id, report: built.report, source: res.source };
      apReportOpen = true;
      render(state);
      if (res.source === 'demo') toast('离线演示：使用合成 K 线演示调仓，非真实行情');
    } catch (e) {
      apError = (e && e.message) || '预览失败';
      render(state);
    }
  }

  // 执行：走引擎真实下单（T+1 / 涨跌停 / 佣金 / 持仓上限全部生效）
  async function apRunFor(state, m, opts) {
    try {
      const res = await loadAutoPilotPanel(state, m);
      if (!res) return null;
      const r = E.executeAutoPilot(state, m.id, res.panel, Object.assign({ force: true }, opts || {}));
      apPreview = null;
      if (!r.ok) { apError = r.msg || '调仓失败'; render(state); return r; }
      apError = '';
      apReportOpen = true;
      toast(r.msg);
      if (res.source === 'demo') toast('离线演示：本次调仓基于合成 K 线，仅供体验');
      render(state);
      E.saveRun(state);
      return r;
    } catch (e) {
      apError = (e && e.message) || '调仓失败';
      render(state);
      return null;
    }
  }

  // 全队托管：对已开启托管的队员依次调仓
  async function apRunAll(state) {
    const targets = E.activeMembers(state).filter(mm => {
      const s = E.autoPilotStatus(state, mm.id);
      return s.ok && s.enabled;
    });
    if (!targets.length) { toast('没有队员开启智能托管，请先在队员面板里开启。'); return; }
    try {
      // 各队员共享同一候选池，只拉一次
      const first = targets[0];
      const res = await loadAutoPilotPanel(state, first);
      if (!res) return;
      const out = E.runAutoPilots(state, res.panel, { force: true });
      apPreview = null;
      apError = '';
      toast(out.msg);
      apReportOpen = true;
      selectedMemberId = first.id;
      if (res.source === 'demo') toast('离线演示：本次调仓基于合成 K 线，仅供体验');
      render(state);
      E.saveRun(state);
    } catch (e) {
      apError = (e && e.message) || '全队调仓失败';
      render(state);
    }
  }

  // 结算前检查：只对「已开启托管且到调仓日」的队员拉面板并调仓。
  // 没有任何队员到期时不发任何请求，避免拖慢普通结算。
  async function runDueAutoPilots(state) {
    if (!E.runAutoPilots) return null;
    const due = E.activeMembers(state).filter(mm => {
      const s = E.autoPilotStatus(state, mm.id);
      if (!s.ok || !s.enabled) return false;
      const tpl = root.AutoPilot && root.AutoPilot.TEMPLATE_BY_ID[s.templateId];
      if (!tpl) return false;
      return root.AutoPilot.shouldRebalance({
        rebalanceFreq: tpl.rebalanceFreq,
        lastRebalanceDay: (mm.autoPilot || {}).lastRebalanceDay,
        settledCount: state.settledCount
      });
    });
    if (!due.length) return null;
    try {
      const res = await loadAutoPilotPanel(state, due[0]);
      if (!res || !res.count) return null;
      const out = E.runAutoPilots(state, res.panel, { force: true });
      E.saveRun(state);
      return out;
    } catch (e) {
      // 行情不可用时不阻断结算，只在面板上留痕
      apError = '军师自动调仓跳过：' + ((e && e.message) || e);
      return null;
    }
  }

  // 军师滑块：参数微调（±20% 截断由引擎负责）与风控门限
  function handleApSlider(input, act) {
    const state = ctx && ctx.getState();
    if (!state || !selectedMemberId) return;
    const field = input.getAttribute('data-field');
    const val = Number(input.value);
    if (!field || !isFinite(val)) return;

    if (act === 'ap-tune') {
      const m = state.members.find(x => x.id === selectedMemberId);
      if (!m) return;
      const cur = Object.assign({}, (m.autoPilot || {}).customParams || {});
      cur[field] = val;
      const res = E.setAutoPilot(state, selectedMemberId, { customParams: cur });
      if (res.rejected && res.rejected.length) {
        // 超范围即截断，静默不打扰；只在最终保存时提示
      }
    } else {
      const res = E.setAutoPilot(state, selectedMemberId, { risk: { [field]: val } });
      if (!res.ok) { toast(res.msg || '风控设置失败'); return; }
    }
    // 滑块拖动频繁：只更新数值显示，不整页重绘（避免拖动卡顿）
    const row = input.parentElement;
    const label = row && row.querySelector('b');
    if (label) {
      if (field === 'topN') label.textContent = String(Math.round(val));
      else if (field === 'minAvgAmount') label.textContent = val > 0 ? (val / 1e4).toFixed(0) + '万' : '不启用';
      else if (field === 'stopLoss') label.textContent = val < 0 ? (val * 100).toFixed(0) + '%' : '不启用';
      else if (field === 'takeProfit') label.textContent = val > 0 ? (val * 100).toFixed(0) + '%' : '不启用';
      else label.textContent = (val * 100).toFixed(0) + '%';
    }
  }

  function bindEvents() {
    document.addEventListener('click', async ev => {
      const el = ev.target.closest('[data-act]');
      if (!el) return;
      const act = el.getAttribute('data-act');
      const id = el.getAttribute('data-id');
      const state = ctx.getState();
      let res;

      if (act === 'noop' || act === 'active-toggle') return;
      // ===== 军师自动驾驶 =====
      if (act === 'ap-toggle') {
        const mid = selectedMemberId;
        if (!mid) return;
        const want = !!el.checked;
        res = E.setAutoPilot(state, mid, { enabled: want });
        if (res.rejected && res.rejected.length) {
          toast('部分参数超出范围：' + res.rejected.map(x => x.field).join('、'));
        } else if (res.msg) toast(res.msg);
        apPreview = null; apError = '';
        render(state);
        E.saveRun(state);
        return;
      }
      if (act === 'ap-template') {
        const mid = selectedMemberId;
        const tid = el.getAttribute('data-template');
        if (!mid || !tid) return;
        res = E.setAutoPilot(state, mid, { templateId: tid });
        if (res.msg) toast(res.msg);
        apPreview = null; apError = '';
        render(state);
        E.saveRun(state);
        return;
      }
      if (act === 'ap-preview') {
        const m = state.members.find(x => x.id === selectedMemberId);
        if (m) await apPreviewFor(state, m);
        return;
      }
      if (act === 'ap-run') {
        const m = state.members.find(x => x.id === selectedMemberId);
        if (m) await apRunFor(state, m, { force: true });
        return;
      }
      if (act === 'ap-run-all') { await apRunAll(state); return; }
      if (act === 'ap-report-toggle') {
        apReportOpen = !apReportOpen;
        render(state);
        return;
      }
      if (act === 'ap-tune-toggle') {
        apTuneOpen = apTuneOpen === selectedMemberId ? null : selectedMemberId;
        render(state);
        return;
      }
      if (act === 'ap-backtest') { openApBacktest(state); return; }
      if (act === 'ap-bt-close') { closeApBacktest(); return; }
      if (act === 'ap-bt-pick') {
        const tid = el.getAttribute('data-template');
        if (tid) { apBtToggleTemplate(tid); renderApBacktest(); }
        return;
      }
      if (act === 'ap-bt-run') { await apBtRun(state); return; }
      if (act === 'ap-log') {
        const mm = state.members.find(x => x.id === selectedMemberId);
        if (!mm) return;
        const body = document.getElementById('ap-log-body');
        if (body) body.innerHTML = apLogHTML(state, mm);
        const modal = document.getElementById('ap-log-modal');
        if (modal) modal.classList.remove('hidden');
        return;
      }
      if (act === 'ap-log-close') {
        const modal = document.getElementById('ap-log-modal');
        if (modal) modal.classList.add('hidden');
        return;
      }
      if (act === 'ap-review') {
        const mm = state.members.find(x => x.id === selectedMemberId);
        if (mm) downloadReviewReport(state, mm);
        return;
      }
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
      if (act === 'share-card') {
        const st = document.getElementById('share-card-status');
        const rep = state.history && state.history.length ? state.history[state.history.length - 1] : null;
        if (!rep) { toast('暂无战报可分享'); return; }
        if (st) st.textContent = '生成中…';
        root.GameShare.download(rep, state)
          .then(name => { if (st) st.textContent = '已下载 ' + name; toast('分享卡已生成：' + name); })
          .catch(e => { if (st) st.textContent = ''; toast('生成失败：' + (e.message || e)); });
        return;
      }
      if (act === 'select-member') { selectedMemberId = id; render(state); return; }
      if (act === 'show-kline') {
        const code = el.getAttribute('data-code');
        if (!code) return;
        if (klineCode === code && klineData && !klineData.loading) {
          klineCode = null; klineData = null; klineSeq++;
          render(state);
        } else {
          loadKline(code);
        }
        return;
      }
      if (act === 'appraise-stock') {
        const code = el.getAttribute('data-code');
        if (!code) return;
        appraiseCode = code; radarCode = code;
        loadAppraise(code); loadRadar(code);
        return;
      }
      if (act === 'close-kline') {
        klineCode = null; klineData = null; klineSeq++;
        render(state);
        return;
      }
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
      if (act === 'login-close') {
        closeLoginGift();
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
      // v2.10 B7 战术预设
      else if (act === 'preset-save') {
        const slot = Number(el.getAttribute('data-slot'));
        const name = window.prompt('给这个战术预设起个名字（最多 10 字）：', '战术' + (slot + 1));
        if (name == null) return;   // 用户取消
        res = E.saveTacticPreset(state, slot, name);
      }
      else if (act === 'preset-apply') { res = E.applyTacticPreset(state, Number(el.getAttribute('data-slot'))); }
      else if (act === 'auto-selected') { res = E.autoBuild(state, selectedMemberId); }
      else if (act === 'buy') {
        const code = document.getElementById('buy-code').value;
        const lots = Number(document.getElementById('buy-lots').value);
        // A2：下单前拉鉴宝数据，注入 blessing/grade 标记
        const ind = await M.fetchIndicators(code, 120) || await M.fetchIndicatorsLocal(code, 120);
        const rep = ind ? buildAppraiseReport(ind) : null;
        res = E.tradeBuyWithMeta(state, selectedMemberId, code, lots, {
          blessing: rep && rep.rsi != null && rep.rsi < 30,
          grade: rep ? rep.grade : null
        });
        if (res.ok) sfx('buy');
        if (res.ok && rep) {
          const tag = rep.grade === 'D' ? ' ⚠️D级警告' : (rep.rsi != null && rep.rsi < 30 ? ' 🍀抄底符' : '');
          res.msg += tag;
        }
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
        const ind = await M.fetchIndicators(code, 120) || await M.fetchIndicatorsLocal(code, 120);
        const rep = ind ? buildAppraiseReport(ind) : null;
        res = E.tradeBuyWithMeta(state, selectedMemberId, code, n, {
          blessing: rep && rep.rsi != null && rep.rsi < 30,
          grade: rep ? rep.grade : null
        });
      }
      else if (act === 'sell') {
        const code = el.getAttribute('data-code');
        const lots = el.getAttribute('data-lots');
        const m = state.members.find(x => x.id === selectedMemberId);
        const pos = E.positionsOf(m).find(p => p.code === code);
        const n = lots === 'all' ? Math.floor(E.sellableQty(state, m, code) / C.lotSize) : Number(lots);
        res = E.tradeSell(state, selectedMemberId, code, n);
        if (res.ok) sfx('sell');
      }
      else if (act === 'sell-half') {
        // 半仓卖出：卖出可卖数量的一半（向下取整到整手）
        const code = el.getAttribute('data-code');
        const m = state.members.find(x => x.id === selectedMemberId);
        const sellable = m ? E.sellableQty(state, m, code) : 0;
        const n = Math.floor(sellable / 2 / C.lotSize);
        res = E.tradeSell(state, selectedMemberId, code, n);
        if (res.ok) sfx('sell');
      }
      else if (act === 'pick-stock') {
        const code = el.getAttribute('data-code');
        buyCodeSelected = code;
        const sel = document.getElementById('buy-code');
        if (sel) sel.value = code;
        const picked = E.stockMetaOf ? E.stockMetaOf(state, code) : E.stockByCode(code);
        toast('已选中 ' + (picked ? picked.name : code));
        return;
      }
      else if (act === 'pick-market') {
        pickMarketStock(state, el.getAttribute('data-code'));
        return;
      }
      else if (act === 'tactic') { res = E.chooseTactic(state, id); }
      // ===== v2.9 战报回顾（v2.10 修复：必须是 else-if——独立 if 会把
      // else-if 链切成两条，前链分支（buy/talent/tech/auto-selected 等）的
      // 统一尾部（toast/saveRun/render）会被后链兜底 else return 短路）=====
      else if (act === 'report-replay') { openReportReplay(state); return; }
      else if (act === 'replay-close') {
        document.getElementById('report-modal').classList.add('hidden');
        return;
      }
      else if (act === 'replay-prev') { openReportReplay(state, replayIdx + 1); return; }
      else if (act === 'replay-next') { openReportReplay(state, replayIdx - 1); return; }
      else if (act === 'settle') {
        // 军师自动驾驶：结算前先按目标权重重平衡（盘前下单，结算按收盘价计账）
        const apDue = state.phase === 'trade' ? await runDueAutoPilots(state) : null;
        res = E.settleDay(state);
        if (res.ok) {
          // A5：结算音效（胜利/失败/普通）
          if (state.phase === 'victory') sfx('victory');
          else if (state.phase === 'defeat') sfx('defeat');
          else sfx('bossHurt');
          if (res.report && res.report.crits > 0) sfx('crit');
          if (state.phase === 'victory' || state.phase === 'defeat') {
            if (!state.committed) { state.committed = true; E.commitRun(state); }
            E.clearRun();
          } else E.saveRun(state);
          render(state);
          renderReportModal(state, res.report);
          if (apDue && apDue.ran) toast('🤖 结算前已完成军师调仓：' + apDue.ran + ' 名队员');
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
        sfx('click');
        toast(next === 'demo' ? '已切换离线演示（模拟行情）' : '已切换实时行情（需本地代理）');
        ctx.onSnapshot(true);
        return;
      }
      else if (act === 'toggle-mute') { toggleMuted(); return; }
      else if (act === 'toggle-lang') { toggleLang(); return; }
      else if (act === 'export-hall') { exportHallCard(state); return; }
      else if (act === 'share-trial-card') {
        // v4.2 历练分享卡（share.js Canvas 1024×576 → PNG）
        const GS = root.GameShare;
        if (!GS || typeof GS.downloadTrialCard !== 'function') { toast('分享卡组件未加载'); return; }
        toast('📸 正在生成历练分享卡…');
        GS.downloadTrialCard(state).then(name => toast('📸 已导出 ' + name)).catch(e => toast('分享卡生成失败：' + (e.message || e)));
        return;
      }
      else if (act === 'open-hall') { renderHallModal(state); return; }
      else if (act === 'close-hall') { const m = document.getElementById('hall-modal'); if (m) m.classList.add('hidden'); return; }
      else if (act === 'open-replay') { openReplay(state); return; }
      else if (act === 'replay-close') { replayData = null; const m = document.getElementById('replay-modal'); if (m) m.classList.add('hidden'); return; }
      else if (act === 'replay-next') { replayNext(); return; }
      if (act === 'replay-buy') {
        const rp = replayData;
        if (!rp) return;
        const day = rp.klines[rp.idx];
        const amount = day.close * 100;
        const fee = Math.max(5, amount * 0.00025);
        if (rp.cash < amount + fee) { toast('现金不足'); return; }
        rp.cash = round4(rp.cash - amount - fee);
        const existing = rp.lots.find(l => l.code === rp.code);
        if (existing) {
          const oldCost = existing.cost * existing.qty;
          existing.qty += 100;
          existing.cost = (oldCost + amount + fee) / existing.qty;
        } else {
          rp.lots.push({ code: rp.code, qty: 100, cost: (amount + fee) / 100 });
        }
        rp.trades.push({ side: 'buy', code: rp.code, qty: 100, price: day.close, fee, idx: rp.idx });
        sfx('buy');
        renderReplay(state);
        return;
      }
      if (act === 'replay-sell') {
        const rp = replayData;
        if (!rp) return;
        const code = el.getAttribute('data-code');
        const qty = Number(el.getAttribute('data-qty'));
        const price = Number(el.getAttribute('data-price'));
        const lot = rp.lots.find(l => l.code === code);
        if (!lot || lot.qty < qty) { toast('持仓不足'); return; }
        const amount = qty * price;
        const fee = Math.max(5, amount * 0.00025) + amount * 0.0005;
        rp.cash += amount - fee;
        rp.lots = rp.lots.filter(l => l.code !== code);
        rp.trades.push({ side: 'sell', code, qty, price, fee, idx: rp.idx });
        sfx('sell');
        renderReplay(state);
        return;
      }
      if (act === 'scout-index') {
        const next = el.getAttribute('data-id');
        if (!next || next === scoutIndex || scoutLoading) return;
        scoutIndex = next;
        renderScout();
        return;
      }
      if (act === 'scout-cancel') {
        if (scoutLoading) scoutCancel = true;
        return;
      }
      if (act === 'scout-filter') {
        const key = el.getAttribute('data-key');
        if (key && typeof scoutFilters[key] === 'boolean') {
          scoutFilters[key] = !scoutFilters[key];
          renderScout();
        }
        return;
      }
      else if (act === 'run-scout') { runScout(state); return; }
      if (act === 'scout-jump') {
        const code = el.getAttribute('data-code');
        if (!code) return;
        pickScoutStock(state, code);
        return;
      }
      else if (act === 'equip-strategist') {
        const sid = el.getAttribute('data-strategy');
        const S = root.GameStrategies;
        const strat = S && S.STRATEGIES.find(s => s.id === sid);
        if (!strat) return;
        if (strategistCard && strategistCard.memberId === id && strategistCard.strategyId === sid) {
          strategistCard = null;
          toast('已卸下军师卡');
        } else {
          if (state.renown < strat.cost) { toast('声望不足，需要 ' + strat.cost); return; }
          if (strategistCard && strategistCard.memberId === id) {
            const old = S.STRATEGIES.find(s => s.id === strategistCard.strategyId);
            if (old) state.renown += old.cost;
          }
          state.renown -= strat.cost;
          strategistCard = { memberId: id, strategyId: sid };
          toast('已装备 ' + strat.name + '（-' + strat.cost + ' 声望）');
          runStrategistBacktest(state, id, sid);
        }
        E.saveRun(state);
        render(state);
        return;
      }
      else if (act === 'unequip-strategist') {
        if (strategistCard && strategistCard.memberId === id) {
          const S = root.GameStrategies;
          const strat = S && S.STRATEGIES.find(s => s.id === strategistCard.strategyId);
          if (strat) state.renown += strat.cost;
          strategistCard = null;
          strategistResults[id] = null;
          toast('已卸下军师卡，声望已退还');
          E.saveRun(state);
          render(state);
        }
        return;
      }
      else { /* 未匹配任何已知 data-act：静默返回，不落盘不重绘 */ }

      if (!res) return;
      if (!res.ok) toast(res.msg);
      else if (res.msg) toast(res.msg);
      E.saveRun(state);
      render(state);
    });

    document.addEventListener('input', ev => {
      if (ev.target.id === 'stock-keyword') {
        stockKeyword = ev.target.value;
        // 输入法组字中（isComposing）只更新变量不重绘，防止打断中文输入
        if (!ev.isComposing && !imeComposing) scheduleTradeSearch();
        return;
      }
      // 军师参数微调 / 风控滑块：拖动即生效，节流重绘
      const act = ev.target.getAttribute && ev.target.getAttribute('data-act');
      if (act === 'ap-tune' || act === 'ap-risk') {
        handleApSlider(ev.target, act);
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
      } else if (ev.target.id === 'buy-code') {
        buyCodeSelected = ev.target.value;
      } else if (ev.target.getAttribute && ev.target.getAttribute('data-act') === 'scout-opt') {
        // 侦察兵筛选栏下拉：评分门槛 / 评级 / 板块 / 排序
        const key = ev.target.getAttribute('data-key');
        if (key === 'minScore') scoutFilters.minScore = Number(ev.target.value) || 0;
        else if (key) scoutFilters[key] = ev.target.value;
        renderScout();
      } else if (ev.target.getAttribute && ev.target.getAttribute('data-act') === 'trade-day-filter') {
        // v2.9 组合总览流水按交易日筛选
        tradeDayFilter = ev.target.value || '';
        renderPortfolioModal(state);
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

  function init(context) {
    ctx = context;
    loadMuted();
    // S3：i18n 初始化——应用静态文本 + 设置语言按钮初始文本
    if (root.GameI18n) {
      root.GameI18n.applyStatic(document);
      const btn = document.getElementById('btn-lang');
      if (btn) btn.textContent = root.GameI18n.getLang() === 'en' ? '🌐 中文' : '🌐 EN';
    }
    bindEvents();
  }

  function refreshNews() {
    // 轮询刷新时若玩家正在输入关键词，不重绘以免丢失输入焦点
    const active = document.activeElement;
    if (active && active.id === 'news-keyword') return;
    return loadNews(newsKind, newsKeyword, null, false, { background: true });
  }

  root.GameUI = { init, render, toast, setError, setHealth, loadNews, refreshNews, avatarSVG, bossSVG, codexHTML, QUIPS_EXPORT,
    showLoginGift, restDaysText };
})(typeof self !== 'undefined' ? self : this);
