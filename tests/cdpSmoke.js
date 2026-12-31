/* CDP 真实浏览器冒烟测试（node tests/cdpSmoke.js）
 *
 * 与 tests/uiSmoke.test.js（DOM 桩）互补：本脚本用真实 Chromium 内核（Edge/Chrome）
 * 加载真实 server 页面并真实点击，验证「招募 → 买入 → 结算 → 回顾 → 日程 →
 * 装备栏 → 预设 → 组合总览筛选」全链路与零 JS 报错。
 *
 * 前置：本机装有 Edge 或 Chrome、Python 3、Git（脚本在临时目录导出净拷贝，
 * 不触碰主仓库的工作区与存档）。退出码 0 = 全部通过。
 */
'use strict';
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PORT = 8767;
const CDP_PORT = 9223;
const TMP = path.join(os.tmpdir(), 'battlestock-cdp-' + Date.now());
const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
];

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
async function waitFor(fn, timeout, label) {
  const t0 = Date.now();
  let lastErr = null;
  while (Date.now() - t0 < timeout) {
    try { const v = await fn(); if (v) return v; } catch (e) { lastErr = e; }
    await sleep(300);
  }
  throw new Error('等待超时：' + label + (lastErr ? ' — ' + lastErr.message : ''));
}

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('✓ ' + name); }
  else { fail++; console.log('✗ ' + name + (extra ? ' — ' + String(extra).slice(0, 200) : '')); }
}

async function main() {
  const browser = BROWSERS.find(b => fs.existsSync(b));
  if (!browser) throw new Error('未找到 Edge/Chrome（检查 BROWSERS 路径列表）');

  // 1) 净拷贝：git archive 只含已跟踪文件（天然排除密钥/存档/缓存/.git）
  //    Windows 下分两步走（cmd 管道对路径转义不可靠）：导出 zip → 系统 bsdtar 解压
  fs.mkdirSync(TMP, { recursive: true });
  const zipPath = path.join(TMP, '_src.zip');
  // 无 shell 调用（execFileSync + 参数数组）：路径不经字符串拼进命令行，杜绝命令注入
  execFileSync('git', ['archive', '--format=zip', '-o', zipPath, 'HEAD'], { cwd: ROOT });
  // 注意：PATH 里可能是 MSYS tar（会把 C: 当远程主机），显式用系统自带的 bsdtar
  const sysTar = process.platform === 'win32' ? 'C:/Windows/System32/tar.exe' : 'tar';
  execFileSync(sysTar, ['-xf', zipPath, '-C', TMP]);
  fs.rmSync(zipPath, { force: true });

  // 2) 隔离 server（临时目录里跑，data/ 写在拷贝里，不污染主仓库）
  const server = spawn('python', ['server.py', String(PORT)], { cwd: TMP, stdio: 'ignore' });
  server.on('error', e => { throw new Error('server 启动失败：' + e.message); });

  // 3) headless 浏览器
  const profile = path.join(TMP, 'profile');
  const brw = spawn(browser, [
    '--headless=new', '--remote-debugging-port=' + CDP_PORT,
    '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--window-size=1400,900', 'about:blank'
  ], { stdio: 'ignore' });

  let ws = null;
  const consoleErrors = [];
  let msgId = 0;
  const pending = new Map();

  const handleIncoming = m => {
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Log.entryAdded' && m.params.entry && m.params.entry.level === 'error') {
      // 过滤网络资源加载错误（如金十未配置的 /api/news 502 是预期行为）；
      // 只保留真正的 JS 运行时错误
      const text = m.params.entry.text || '';
      if (!/Failed to load resource|net::|ERR_/.test(text)) consoleErrors.push(text);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      consoleErrors.push((d.exception && d.exception.description) || d.text || 'JS exception');
    }
  };
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, m => m.error ? reject(new Error(m.error.message)) : resolve(m.result));
    ws.send(JSON.stringify({ id, method, params }));
  });

  try {
    // 4) CDP 连接（headless=new 下 Page.navigate 会重置 target，导航后需重连）
    const connect = async () => {
      const target = await waitFor(async () => {
        const res = await fetch('http://127.0.0.1:' + CDP_PORT + '/json');
        const list = await res.json();
        return list.find(t => t.type === 'page');
      }, 20000, 'CDP target');
      if (ws) { try { ws.close(); } catch (e) { /* ignore */ } }
      ws = new WebSocket(target.webSocketDebuggerUrl);
      ws.onmessage = ev => handleIncoming(JSON.parse(ev.data));
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('WS 连接失败')); });
      await send('Runtime.enable');
      await send('Log.enable');
      await send('Page.enable');
    };

    const evalJson = async expr => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) {
        const d = r.exceptionDetails;
        throw new Error('页面执行异常: ' + ((d.exception && d.exception.description) || d.text));
      }
      return r.result && r.result.value;
    };
    const click = async sel => evalJson(
      `(() => { const el = document.querySelector(${JSON.stringify(sel)});
        if (!el) return 'MISS'; el.click(); return 'OK'; })()`);
    const pageWait = ms => evalJson(`new Promise(r => setTimeout(() => r('OK'), ${ms}))`);
    const clickAndWait = async (sel, ms) => {
      const r = await click(sel);
      if (r !== 'OK') throw new Error('点击失败 ' + sel + ' → ' + r);
      await pageWait(ms || 500);
      return 'OK';
    };

    await connect();
    await send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/' });
    await sleep(1500);          // 给 target 一点时间稳定
    await connect();            // 导航后重连
    await waitFor(async () => (await evalJson('document.readyState')) === 'complete', 20000, '页面加载');
    ok((await evalJson(`document.querySelectorAll('.boss-card').length`)) >= 1, '页面加载：魔王卡渲染');
    // v3.0.5 实时涨跌气泡：等首份行情快照渲染（异步，约 2~3s）后应出现 .quote-bubble。
    // 登录弹窗打开时气泡会推迟 1.5s 补弹（v3.0.5 视觉调优），故先关弹窗再等
    await clickAndWait('[data-act="login-close"]', 300).catch(() => {});
    let bubbleSeen = true;
    try {
      await waitFor(async () =>
        (await evalJson(`document.querySelectorAll('.quote-bubble').length`)) >= 1,
        12000, '实时涨跌气泡出现');
    } catch (e) { bubbleSeen = false; }
    ok(bubbleSeen, '实时涨跌气泡出现（v3.0.5：行情快照渲染后即弹，含数字）');

    // 6) 切离线演示（确定性合成行情，不依赖上游）
    await clickAndWait('[data-act="toggle-mode"]', 1500);
    ok((await evalJson(`document.body.innerHTML.includes('演示')`)) === true, '切换离线演示模式');

    // 7) 招募 → 出战
    await clickAndWait('[data-act="open-recruit"]', 500);
    ok((await evalJson(`!document.getElementById('recruit-modal').classList.contains('hidden')`)) === true, '招募弹窗打开');
    await clickAndWait('[data-act="do-recruit"]', 800);
    ok((await evalJson(`document.querySelectorAll('.hero-slot').length`)) >= 1, '花名册出现队员');
    // v2.10：招募即默认上阵（active=true）——不要点击勾选框，点了反而下阵
    const toggleState = await evalJson(`(() => {
      const el = document.querySelector('input[data-act="active-toggle"]');
      return JSON.stringify({ checked: el ? el.checked : null });
    })()`);
    ok((await evalJson(`document.querySelector('input[data-act="active-toggle"]').checked`)) === true,
      '队员默认已上阵（active=true）', toggleState);

    // 左栏公会面板诊断信息（失败时用于定位）
    const guildInfo = await evalJson(`(() => {
      const g = document.getElementById('guild-slot');
      return JSON.stringify({ len: g ? g.innerHTML.length : -1,
        presets: document.querySelectorAll('.preset-item').length });
    })()`);
    ok((await evalJson(`document.querySelectorAll('.preset-item').length`)) === 3,
      '战术预设 3 槽位（B7）', guildInfo);

    // 8) 买入茅台 1 手（交易台随招募自动选中队员）
    ok((await evalJson(`!!document.getElementById('buy-code')`)) === true, '交易台买入表单就绪');
    ok((await evalJson(`(() => { const sel = document.getElementById('buy-code');
        const opt = [...sel.options].find(o => o.value === '600519');
        if (!opt) return 'NO_OPT'; sel.value = '600519';
        sel.dispatchEvent(new Event('change', { bubbles: true })); return 'OK'; })()`)) === 'OK', '选择贵州茅台 600519');
    await clickAndWait('[data-act="buy"]', 900);
    const holdInfo = await evalJson(`(() => {
      const rows = document.querySelectorAll('.holdings-table tbody tr, [data-act="sell"]').length;
      return JSON.stringify({ bodyHas: document.body.innerHTML.includes('600519'), sellBtns: rows,
        equip: document.querySelectorAll('.equip-slot.filled').length });
    })()`);
    ok((await evalJson(`document.body.innerHTML.includes('600519')`)) === true, '持仓出现 600519', holdInfo);
    ok((await evalJson(`!!document.querySelector('.equip-slot.filled')`)) === true, '装备栏槽位已装备（B5）', holdInfo);

    // 9) 结算 → 回顾（B8）
    await clickAndWait('#btn-settle', 1200);
    ok((await evalJson(`!document.getElementById('report-modal').classList.contains('hidden')`)) === true, '结算战报弹出');
    await clickAndWait('#btn-report-close', 500);
    await clickAndWait('[data-act="report-replay"]', 600);
    const title = await evalJson(`document.getElementById('report-title').textContent`);
    ok(/战报回顾/.test(title), '战报回顾打开：' + title);
    ok((await evalJson(`!!document.querySelector('[data-act="replay-prev"]')`)) === true, '回顾导航按钮存在');
    await clickAndWait('[data-act="replay-close"]', 400);

    // 10) 魔王阶段日程（B6，结算后 basedOnDays>=1 才渲染）
    ok((await evalJson(`document.querySelectorAll('.boss-cal').length`)) >= 1, '魔王阶段日程渲染（B6）');

    // 11) 战术预设（B7；不点「保存」避免 prompt 阻塞 headless）
    ok((await evalJson(`document.querySelectorAll('[data-act="preset-save"]').length`)) === 3, '预设保存按钮就绪（B7）');

    // 12) 组合总览 + 流水筛选（B8）
    await clickAndWait('#btn-portfolio', 800);
    ok((await evalJson(`!!document.querySelector('[data-act="trade-day-filter"]')`)) === true, '流水交易日筛选下拉（B8）');
    await clickAndWait('#btn-portfolio-close', 400);

    // 13) v4.1 历练系统：打开面板 → 挑战第 1 层 → 状态行 → 首通入账 → 自动连破 → 关闭无残留定时器 → 重开切页签 → 关闭
    //     断言以「持久化结果」为准（localStorage 的 trial.bestFloor，每次结算同步落盘）；推进时舞台会被重绘，DOM 瞬态不可靠
    ok((await evalJson(`!!document.getElementById('btn-trial')`)) === true, '顶栏「⚔️ 历练」入口存在');
    await clickAndWait('#btn-trial', 600);
    ok((await evalJson(`!!document.getElementById('trial-modal') && document.querySelectorAll('.trial-unit.ally').length >= 1`)) === true,
      '历练面板打开且出战队员上舞台');
    ok((await evalJson(`!!document.getElementById('trial-share')`)) === true, '历练：分享卡入口（📸 分享）存在');
    ok((await evalJson(`!!document.querySelector('.trial-speeds .trial-speed.active[data-speed="1"]')`)) === true, '历练：加速 ×1/×2/×3 按钮存在且默认 ×1');
    const trialRun = async () => evalJson(`(() => { try {
        const r = JSON.parse(localStorage.getItem('battlestock_v2_run')); const t = (r && r.trial) || {}; const s = t.stats || {};
        return { bestFloor: t.bestFloor || 0, wins: s.wins || 0, battles: s.battles || 0, autoBreak: !!t.autoBreak, speed: t.speed || 1 };
      } catch (e) { return null; } })()`);
    const trialStatus = async () => evalJson(`(document.getElementById('trial-status')||{}).textContent || ''`);
    const before = await trialRun();
    await clickAndWait('[data-trial="start"]', 1300); // 1 拍 = 1s：第一拍后状态行必须已离开「准备就绪」
    const status1 = await trialStatus();
    ok(/战斗中|连破|挂机中/.test(status1), '历练：开打后状态行显示战斗中（而非「准备就绪」）', status1);
    // 第 1 层 Lv1 单人 6 回合可解；结束停留一拍后推进。首通 → bestFloor=1 入账
    const after = await waitFor(async () => { const s = await trialRun(); return s && s.bestFloor >= 1 ? s : null; }, 45000, '历练第 1 层首通');
    ok(after.wins >= 1 && after.bestFloor > (before && before.bestFloor || 0),
      '历练：第 1 层首通已入账（bestFloor=' + after.bestFloor + ' · wins=' + after.wins + '）', JSON.stringify(after));
    // 自动连破默认开：首通后下一拍自动开打 bestFloor+1，状态行带「连破 ×2」
    const chained = await waitFor(async () => /连破 ×2/.test(await trialStatus()) ? true : null, 8000, '自动连破进入第 2 层').catch(() => false);
    ok(chained === true, '历练：自动连破推进到第 2 层', await trialStatus());
    // 战斗进行中直接关面板：立即 clearInterval（§6.2），之后 battles 计数不再变化
    await clickAndWait('[data-trial="close"]', 400);
    ok((await evalJson(`!document.getElementById('trial-modal')`)) === true, '历练：面板关闭即移除');
    const b1 = (await trialRun()).battles;
    await pageWait(2500);
    const b2 = (await trialRun()).battles;
    ok(b1 === b2, '历练：关闭后无残留战斗定时器（battles ' + b1 + ' → ' + b2 + '）');
    // 重开 → 切页签 → 关闭
    await clickAndWait('#btn-trial', 600);
    ok((await evalJson(`!!document.getElementById('trial-modal')`)) === true, '历练：面板可重开');
    await clickAndWait('[data-trial="tab"][data-tab="equip"]', 400);
    ok((await evalJson(`!!document.querySelector('.trial-bag')`)) === true, '历练：装备页签可切换');
    await clickAndWait('[data-trial="tab"][data-tab="attr"]', 400);
    ok((await evalJson(`/属性点/.test(document.getElementById('trial-body').textContent)`)) === true, '历练：属性页签可切换');
    ok((await evalJson(`document.querySelectorAll('[data-trial="attr-member"]').length >= 1`)) === true, '历练：属性页有队员切换（每名队员可各自加点/转职）');
    await clickAndWait('[data-trial="close"]', 400);
    ok((await evalJson(`!document.getElementById('trial-modal')`)) === true, '历练：面板再次关闭即移除');
    // 13b) v4.2 名人堂「历练榜」（组合总览 → 名人堂）：最高层 / 最高战力 / 最高秒伤 / 登顶用时 + 导出历练卡入口
    await clickAndWait('#btn-portfolio', 600);
    await clickAndWait('[data-act="open-hall"]', 400);
    const hallTxt = await evalJson(`(document.getElementById('hall-body')||{}).textContent || ''`);
    ok(/历练榜/.test(hallTxt) && /最高层/.test(hallTxt) && /最高战力/.test(hallTxt) && /最高秒伤/.test(hallTxt) && /登顶用时/.test(hallTxt), '名人堂：历练榜四项齐全', hallTxt.slice(0, 160));
    ok((await evalJson(`/第 1 层/.test((document.getElementById('hall-body')||{}).textContent||'')`)) === true, '名人堂：历练榜最高层与存档 bestFloor 一致（第 1 层）');
    ok((await evalJson(`!!document.getElementById('btn-share-trial')`)) === true, '名人堂：导出历练卡入口存在');
    await clickAndWait('[data-act="close-hall"]', 300);
    await clickAndWait('[data-act="close-portfolio"]', 300);

    // 14) 全程零 JS 报错
    ok(consoleErrors.length === 0, '全程零 JS 报错', consoleErrors.slice(0, 3).join(' | '));

  } finally {
    try { if (ws) ws.close(); } catch (e) { /* ignore */ }
    try { brw.kill(); } catch (e) { /* ignore */ }
    try { server.kill(); } catch (e) { /* ignore */ }
    await sleep(600);
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* 尽力清理 */ }
  }

  console.log('');
  console.log(pass + ' 通过, ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
}

main().catch(e => {
  console.error('✗ CDP 冒烟失败：' + (e && e.message || e));
  process.exit(1);
});
