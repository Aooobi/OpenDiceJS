/* ==== ui-audit.js · 全界面三档审计（R0） · 2026-11-22 ====
   运行：node js/tools/ui-audit.js [--width 1600] [--no-shots] [--strict]
   做什么：
     · 11 个主路由 × 1600/1280/1024：截图 + 自动检查
     · 查横向溢出 / 容器裁切 / 页脚重叠 / 可点元素 <24px / 图标按钮无可读名 /
       正文 <12px / 输入框无 focus 环
     · 报告：docs/开源/UI审计-<今天>.md
   说明：game/battle 需要当前会话；没有自动存档时跳过并如实写进报告，不伪造绿。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { open, findBrowser, sleep } = require('./lib/browser');

const ROOT = path.resolve(__dirname, '..', '..');
const URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const OUT_DIR = path.join(ROOT, 'scratch', '_shots', 'ui-audit');
const TODAY = new Date().toISOString().slice(0, 10);
const REPORT = path.join(ROOT, 'docs', '开源', 'UI审计-' + TODAY + '.md');

const WIDTHS = [[1600, 1000], [1280, 800], [1024, 768]];
const argv = process.argv.slice(2);
const onlyW = argv.indexOf('--width') >= 0 ? Number(argv[argv.indexOf('--width') + 1]) : 0;
const noShots = argv.indexOf('--no-shots') >= 0;
const strict = argv.indexOf('--strict') >= 0;

const ROUTES = [
  { name: 'main', label: '主菜单', prep: "OD.router.show('main')" },
  { name: 'scriptworld', label: '冒险书', prep: "OD.panelScriptworld.refresh(); OD.router.show('scriptworld')" },
  { name: 'roster', label: '角色管理', prep: "OD.panelRoster.refresh(); OD.router.show('roster')" },
  { name: 'multiplayer', label: '多人', prep: "OD.panelMultiplayer.show()" },
  { name: 'savemgr', label: '存档管理', prep: "OD.panelSaveMgr.refresh(); OD.router.show('savemgr')" },
  { name: 'phb', label: '玩家手册', prep: "OD.router.show('phb')" },
  { name: 'database', label: '图鉴', prep: "OD.panelDatabase.refresh(); OD.router.show('database')" },
  { name: 'settings', label: '设置', prep: "OD.panelSettings.openFrom('main'); OD.router.show('settings')" },
  { name: 'editor', label: '角色建立', prep: "OD.panelEditor.open({ from: 'roster' })" },
  { name: 'game', label: '冒险', prep: '', skip: '需要当前会话（本机服务 + 自动存档）' },
  { name: 'battle', label: '战斗', prep: '', skip: '需要进行中的战斗（本机服务 + 战斗存档）' }
];

function pageMetrics() {
  var out = {
    title: (document.getElementById('headerTitle') || {}).textContent || '',
    route: (document.body && document.body.dataset && document.body.dataset.route) || '',
    sw: document.documentElement.scrollWidth,
    bw: document.body ? document.body.scrollWidth : 0,
    iw: window.innerWidth,
    ih: window.innerHeight,
    overflowX: false,
    panel: null,
    smallTargets: [],
    iconNoLabel: [],
    clipped: [],
    footerOverlap: null,
    smallText: 0,
    smallTextSamples: [],
    inputsNoFocus: 0
  };
  function vis(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    if (r.right <= 0 || r.bottom <= 0) return false;
    if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return false;
    var cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) !== 0;
  }
  function rect(el) {
    var r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  }
  function short(el) {
    var t = String((el && (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent) || '')).replace(/\s+/g, ' ').trim();
    return t.slice(0, 40);
  }
  out.overflowX = out.sw > out.iw + 1 || out.bw > out.iw + 1;
  var panel = document.querySelector('.panel.active');
  if (panel) out.panel = { id: panel.id, rect: rect(panel) };
  var sel = 'button, [role="button"], input, select, textarea, a[href]';
  var nodes = document.querySelectorAll(sel);
  for (var i = 0; i < nodes.length; i++) {
    var el = nodes[i];
    if (!vis(el)) continue;
    var r = el.getBoundingClientRect();
    var itype = el.tagName === 'INPUT' ? String(el.type || '').toLowerCase() : '';
    if (itype === 'checkbox' || itype === 'radio' || itype === 'range') continue;
    if (el.closest && el.closest('label')) continue;
    if (r.width < 24 || r.height < 24) {
      if (out.smallTargets.length < 20) out.smallTargets.push({ tag: el.tagName, id: el.id, text: short(el), w: Math.round(r.width), h: Math.round(r.height) });
    }
    if ((el.tagName === 'BUTTON' || el.getAttribute('role') === 'button')) {
      var txt = String(el.textContent || '').trim();
      var label = el.getAttribute('aria-label') || el.getAttribute('title');
      if (!label && (txt === '' || /^[\s✕✖×◀▶◂▸▾▴+＋−-]+$/.test(txt))) {
        if (out.iconNoLabel.length < 20) out.iconNoLabel.push({ id: el.id, cls: el.className, text: txt, html: String(el.innerHTML || '').slice(0, 60) });
      }
    }
  }
  var all = panel ? panel.querySelectorAll('*') : [];
  for (var j = 0; j < all.length; j++) {
    var e = all[j];
    if (!vis(e)) continue;
    var cs = getComputedStyle(e);
    if ((cs.overflowY === 'hidden' || cs.overflowY === 'clip') && e.clientHeight > 40 && e.scrollHeight > e.clientHeight + 2) {
      if (out.clipped.length < 15) out.clipped.push({ tag: e.tagName, id: e.id, cls: String(e.className || '').slice(0, 50), ch: e.clientHeight, sh: e.scrollHeight });
    }

  }
  /* 焦点测试会让浏览器把输入框滚进视野；截图/滚动指标必须先存后还原，否则会把页面滚到表单中段。 */
  var scrolled = [];
  if (panel) {
    var allS = panel.querySelectorAll('*');
    for (var si = 0; si < allS.length; si++) { if (allS[si].scrollTop) scrolled.push([allS[si], allS[si].scrollTop]); }
  }
  var wx0 = window.scrollX, wy0 = window.scrollY;
  var focuses = panel ? panel.querySelectorAll('input, textarea, select') : [];
  for (var f = 0; f < focuses.length; f++) {
    var fe = focuses[f];
    if (!vis(fe)) continue;
    var ft = fe.tagName === 'INPUT' ? String(fe.type || '').toLowerCase() : '';
    if (ft === 'checkbox' || ft === 'radio' || ft === 'range' || ft === 'file' || ft === 'color') continue;
    var fb = getComputedStyle(fe);
    try { fe.focus(); } catch (e) { continue; }
    var fa = getComputedStyle(fe);
    var sameBorder = fa.borderTopColor === fb.borderTopColor && fa.borderBottomColor === fb.borderBottomColor;
    if (fa.outlineStyle === 'none' && fa.boxShadow === fb.boxShadow && sameBorder) out.inputsNoFocus++;
    try { fe.blur(); } catch (e) {}
  }
  scrolled.forEach(function (p) { try { p[0].scrollTop = p[1]; } catch (e) {} });
  try { window.scrollTo(wx0, wy0); } catch (e) {}
  var foot = panel ? panel.querySelector('.pfoot') : null;
  if (foot && vis(foot)) {
    var fr = foot.getBoundingClientRect();
    var kids = panel.children;
    var last = null;
    for (var k = kids.length - 1; k >= 0; k--) { if (kids[k] !== foot && vis(kids[k])) { last = kids[k]; break; } }
    if (last) {
      var lr = last.getBoundingClientRect();
      out.footerOverlap = { footerY: Math.round(fr.y), lastBottom: Math.round(lr.bottom), overlap: Math.round(lr.bottom - fr.y) };
    }
  }
  var root = panel || document.body;
  if (root) {
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = w.nextNode())) {
      var s = String(n.nodeValue || '').trim();
      if (!s) continue;
      var p = n.parentElement;
      if (!p || !vis(p)) continue;
      var fs = parseFloat(getComputedStyle(p).fontSize || '0');
      if (fs > 0 && fs < 12) {
        out.smallText++;
        if (out.smallTextSamples.length < 8) out.smallTextSamples.push({ fs: Math.round(fs * 10) / 10, text: s.slice(0, 24) });
      }
    }
  }
  return out;
}

function prepGame() {
  return (async function () {
    try {
      if (!OD.store || !OD.store.getAutoSave) return { ok: false, reason: 'store 不可用' };
      var auto = null;
      for (var i = 0; i < 60; i++) {
        auto = OD.store.getAutoSave();
        if (auto) break;
        await new Promise(function (r) { setTimeout(r, 200); });
      }
      if (!auto) return { ok: false, reason: '没有自动存档（服务=' + (OD.localApi && OD.localApi.state ? OD.localApi.state() : '?') + '）' };
      if (!OD.session || !OD.session.load) return { ok: false, reason: 'session 不可用' };
      OD.session.load(auto);
      await new Promise(function (r) { setTimeout(r, 1400); });
      OD.router.show('game');
      if (OD.panelGame && OD.panelGame.show) OD.panelGame.show();
      await new Promise(function (r) { setTimeout(r, 400); });
      return { ok: true };
    } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
  })();
}

(async () => {
  if (!findBrowser()) { console.log('⚠ 没找到 Edge/Chrome —— 跳过 UI 审计'); process.exit(0); }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  const b = await open(URL, { width: 1600, height: 1000, settle: 3000 });
  const rows = [];
  let skippedGame = '';
  try {
    for (const [w, h] of WIDTHS) {
      if (onlyW && onlyW !== w) continue;
      await b.setViewport(w, h);
      for (const route of ROUTES) {
        const key = w + '-' + route.name;
        let prep = route.prep;
        let skip = route.skip || '';
        if (route.name === 'game' || route.name === 'battle') {
          const g = await b.evaluate('(' + prepGame.toString() + ')()');
          if (!g || !g.ok) { skip = skip + (g && g.reason ? '：' + g.reason : ''); }
          else if (route.name === 'game') { skip = ''; prep = "OD.router.show('game'); if (OD.panelGame && OD.panelGame.show) OD.panelGame.show();"; }
          else skip = '没有进行中的战斗状态';
        }
        if (skip) { rows.push({ w: w, route: route.name, label: route.label, skipped: skip }); continue; }
        let err = '';
        try {
          await b.evaluate(prep);
          await sleep(800);
          if (!noShots) await b.screenshot(path.join(OUT_DIR, key + '.png'));
          const m = await b.evaluate('(' + pageMetrics.toString() + ')()');
          m.w = w; m.h = h; m.route = route.name; m.label = route.label; m.skipped = '';
          rows.push(m);
          console.log('  ' + w + ' ' + route.label + (m.overflowX ? '  ⚠ 横向溢出' : '') + (m.clipped.length ? '  ⚠ 裁切 ' + m.clipped.length : ''));
        } catch (e) {
          err = String(e && e.message || e);
          rows.push({ w: w, route: route.name, label: route.label, skipped: '', error: err });
          console.log('  ' + w + ' ' + route.label + '  ✗ ' + err);
        }
      }
    }
  } finally {
    try { await b.close(); } catch (e) {}
  }

  const lines = [];
  lines.push('# UI 审计 · ' + TODAY + '（R0）');
  lines.push('');
  lines.push('> 自动生成：node js/tools/ui-audit.js。三档 1600/1280/1024；截图在 scratch/_shots/ui-audit/。');
  lines.push('> game/battle 需要当前会话；没有自动存档/战斗状态时跳过，不伪造绿。');
  lines.push('');
  lines.push('## 总览');
  lines.push('');
  lines.push('| 页面 | 1600 | 1280 | 1024 |');
  lines.push('|---|---|---|---|');
  for (const r of ROUTES) {
    const cells = WIDTHS.map(([w]) => {
      const x = rows.find(y => y.route === r.name && y.w === w);
      if (!x) return '未跑';
      if (x.skipped) return '跳过';
      if (x.error) return '✗ ' + x.error.slice(0, 40);
      const marks = [];
      if (x.overflowX) marks.push('溢出');
      if (x.clipped.length) marks.push('裁切' + x.clipped.length);
      if (x.iconNoLabel.length) marks.push('无标签' + x.iconNoLabel.length);
      if (x.smallTargets.length) marks.push('小目标' + x.smallTargets.length);
      return marks.length ? marks.join(' / ') : '✓';
    });
    lines.push('| ' + r.label + ' | ' + cells.join(' | ') + ' |');
  }
  const skips = [];
  rows.forEach(x => { if (x.skipped && skips.indexOf(x.label + '：' + x.skipped) < 0) skips.push(x.label + '：' + x.skipped); });
  if (skips.length) { lines.push(''); lines.push('> 跳过：' + skips.join('；')); }
  lines.push('');
  lines.push('## 明细问题');
  lines.push('');
  let issues = 0;
  for (const r of rows) {
    if (!r || r.skipped || r.error) continue;
    const bits = [];
    if (r.overflowX) bits.push('横向溢出（文档 ' + r.sw + ' / 视口 ' + r.iw + '）');
    if (r.clipped.length) bits.push('容器裁切 ' + r.clipped.length + ' 处：' + r.clipped.slice(0, 3).map(x => (x.id || x.tag) + '(' + x.sh + '>' + x.ch + ')').join('、'));
    if (r.footerOverlap && r.footerOverlap.overlap > 2) bits.push('内容与页脚重叠 ' + r.footerOverlap.overlap + 'px');
    if (r.smallTargets.length) bits.push('可点元素 <24px ' + r.smallTargets.length + ' 个：' + r.smallTargets.slice(0, 3).map(x => (x.id || x.text || x.tag) + ' ' + x.w + '×' + x.h).join('、'));
    if (r.iconNoLabel.length) bits.push('图标按钮无可读名 ' + r.iconNoLabel.length + ' 个：' + r.iconNoLabel.slice(0, 3).map(x => (x.id || x.text || x.cls || 'button')).join('、'));
    if (r.smallText) bits.push('正文 <12px ' + r.smallText + ' 处：' + r.smallTextSamples.slice(0, 3).map(x => x.fs + 'px ' + x.text).join('、'));
    if (r.inputsNoFocus) bits.push('输入框获得焦点后仍无 outline/边框变化 ' + r.inputsNoFocus + ' 个');
    if (!bits.length) continue;
    issues++;
    lines.push('### ' + r.w + '×' + r.h + ' · ' + r.label + '（' + r.route + '）');
    bits.forEach(x => lines.push('- ' + x));
    lines.push('');
  }
  if (!issues) lines.push('（没有发现自动可查的问题；仍需人工看截图确认视觉/交互。）');
  lines.push('');
  lines.push('## 截图索引');
  lines.push('');
  lines.push('scratch/_shots/ui-audit/<宽>-<路由>.png（每个 1600/1280/1024 档一张）。');
  lines.push('');
  lines.push('## 本轮已修（相对 R0）');
  lines.push('');
  lines.push('- 冒险页 AI 图片下方不再显示原始提示词（改为「AI 插图」；prompt 只留在 data 属性/画廊）。');
  lines.push('- 图鉴打开即选中第一行；列表底部有「加载更多」；详情枚举已中文化；特效框有「点左侧播放」空态。');
  lines.push('- 玩家手册筛选框高度 30px；图标按钮补 aria-label；toast 加 role=status/aria-live；输入框补 :focus-visible 环。');
  lines.push('- 路由切换重置面板内部滚动（1024 冒险书/设置截图已恢复顶部；此前截图是审计工具聚焦输入框造成的假象，已修工具）。');
  lines.push('- 冒险页 1024 书名有 title 全名提示。');
  lines.push('');
  lines.push('## 仍待处理');
  lines.push('');
  lines.push('- 战斗页未审计：需要在自动存档里有进行中的战斗。');
  lines.push('- 全站仍有大量 10.5–11.5px 小字（本轮只修关键控件）。');
  lines.push('- 无服务时顶部红横幅 + 书页/源文本红块重复告警（P1）。');
  lines.push('- 冒险书左栏书卡在 1400×950 旧截图贴页脚；1600 当前未复现，需真机复核。');
  lines.push('- 内容包 UI / 发布相关入口尚未接入（R1/R2）。');
  lines.push('');
  fs.writeFileSync(REPORT, lines.join('\n'), 'utf8');
  console.log('\n报告：' + REPORT);
  const bad = rows.filter(r => r && !r.skipped && !r.error && (r.overflowX || r.clipped.length || r.iconNoLabel.length));
  if (strict && bad.length) { console.log('❌ strict：' + bad.length + ' 个页面有 P0 级问题'); process.exit(1); }
  process.exit(0);
})().catch(e => { console.error('UI 审计失败：' + (e && e.message || e)); process.exit(1); });
