/* ============================================================
   transfer.js · 传输可视化 + 客户端日志上报（2026-10-17 转型 M0）
   ------------------------------------------------------------
   · OD.transfer：所有内容型传输（存档/档案/BGM/未来资产）的显式进度；
     发送端“正在发送 XXX”、接收端“正在下载 XXX”，带百分比/字节/对端；
     UI：右下角 #xferDock + 开始/完成/失败各一次 toast；不按块刷屏。
   · OD.clientLog：把客户端 warn/error/关键事件/传输事件送到本机服务
     （POST /api/app/$log），控制台页就能看到；服务 down 时内存排队，恢复后补发。
   ⚠ 加载期不碰 DOM（Node 测试/严格 DOM 桩安全）；容器在第一次 start 时懒创建。
   ============================================================ */
var OD = window.OD || {};

OD.clientLog = (function () {
  const queue = [];
  const MAX_Q = 200;
  let installed = false;
  function push(tag, text, meta, level) {
    const rec = { level: level || 'info', tag: tag || 'client', text: String(text == null ? '' : text).slice(0, 4000), meta: meta || null };
    const post = () => {
      try {
        OD.localApi.request('/api/app/$log', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rec)
        }).then(r => { if (!r.ok) throw new Error('log'); }).catch(() => { queue.push(rec); if (queue.length > MAX_Q) queue.shift(); });
      } catch (e) { queue.push(rec); if (queue.length > MAX_Q) queue.shift(); }
    };
    if (OD.localApi && OD.localApi.isRunning && OD.localApi.isRunning()) post();
    else { queue.push(rec); if (queue.length > MAX_Q) queue.shift(); }
  }
  function flush() {
    if (!queue.length || !(OD.localApi && OD.localApi.isRunning && OD.localApi.isRunning())) return;
    const batch = queue.splice(0, queue.length);
    batch.forEach(rec => push(rec.tag, rec.text, rec.meta, rec.level));
  }
  function install() {
    if (installed) return;
    installed = true;
    if (typeof process !== 'undefined' && process.versions && process.versions.node) return;
    if (!OD.localApi || !OD.localApi.onChange) return;
    OD.localApi.onChange(s => { if (s === 'running') flush(); });
    try {
      const ow = console.warn, oe = console.error;
      console.warn = function () { push('client', Array.prototype.map.call(arguments, a => String(a)).join(' '), null, 'warn'); return ow.apply(console, arguments); };
      console.error = function () { push('client', Array.prototype.map.call(arguments, a => String(a)).join(' '), null, 'error'); return oe.apply(console, arguments); };
    } catch (e) { /* ignore */ }
    try {
      if (typeof window !== 'undefined' && window.addEventListener) {
        window.addEventListener('error', ev => push('client', '页面错误：' + ((ev && ev.message) || '') + ' @' + ((ev && ev.filename) || ''), null, 'error'));
        window.addEventListener('unhandledrejection', ev => push('client', '未处理 Promise：' + String((ev && ev.reason) || ''), null, 'error'));
        window.addEventListener('pagehide', () => { try { if (OD.localApi && OD.localApi.bye) OD.localApi.bye(); } catch (e) {} });
      }
    } catch (e) { /* ignore */ }
  }
  return { event: push, flush: flush, install: install, queued: () => queue.length };
})();

OD.transfer = (function () {
  const KIND = { save: '存档', campaign: '冒险档案', bgm: 'BGM', asset: '资源', snapshot: '世界状态' };
  const rows = new Map();
  let dock = null;
  function hasDom() { return typeof document !== 'undefined' && document && document.body; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }
  function kindCn(k) { return KIND[k] || k || '内容'; }
  function ensureDock() {
    if (!hasDom()) return null;
    if (dock && dock.parentNode) return dock;
    dock = document.createElement('div');
    dock.id = 'xferDock';
    document.body.appendChild(dock);
    return dock;
  }
  function makeRow(tx) {
    const d = ensureDock();
    if (!d) return null;
    const el = document.createElement('div');
    el.className = 'xfer-row';
    el.innerHTML = '<div class="xfer-top"><span class="xfer-name"></span><span class="xfer-pct"></span></div>' +
      '<div class="xfer-bar"><i></i></div><div class="xfer-sub"></div>';
    el.querySelector('.xfer-name').textContent = (tx.direction === 'send' ? '📤 ' : '📥 ') + kindCn(tx.kind) + '《' + (tx.name || '') + '》';
    d.appendChild(el);
    return el;
  }
  function paint(tx) {
    if (!tx.el) return;
    const pct = tx.total ? Math.max(0, Math.min(100, Math.round(tx.done / tx.total * 100))) : 0;
    const p = tx.el.querySelector('.xfer-pct'); if (p) p.textContent = pct + '%';
    const b = tx.el.querySelector('.xfer-bar > i'); if (b) b.style.width = pct + '%';
    const s = tx.el.querySelector('.xfer-sub');
    if (s) s.textContent = (tx.direction === 'send' ? '发送给 ' : '来自 ') + (tx.peer || (tx.direction === 'send' ? '房间' : '房主')) +
      ' · ' + fmtBytes(tx.done) + ' / ' + fmtBytes(tx.total) + (tx.phase ? ' · ' + tx.phase : '');
  }
  function log(tx, phase, text, level) {
    try {
      OD.clientLog.event('transfer', text, {
        txId: tx.id, kind: tx.kind, direction: tx.direction, name: tx.name || '',
        peer: tx.peer || '', done: tx.done || 0, total: tx.total || 0, phase: phase || ''
      }, level || 'info');
    } catch (e) { /* ignore */ }
  }
  function start(opts) {
    const o = opts || {};
    const tx = {
      id: o.txId || ('tx-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6)),
      kind: o.kind || 'save', direction: o.direction || 'send', name: o.name || '',
      total: Number(o.total) || 0, done: 0, peer: o.peer || '', target: o.target || '',
      phase: '', lastPct: -1, lastLog: 0, el: null
    };
    tx.el = makeRow(tx);
    rows.set(tx.id, tx);
    const text = tx.direction === 'send'
      ? '📤 正在发送' + kindCn(tx.kind) + '《' + tx.name + '》 ' + fmtBytes(tx.total) + ' → ' + (tx.peer || '房间')
      : '📥 正在从' + (tx.peer || '房主') + '下载' + kindCn(tx.kind) + '《' + tx.name + '》 ' + fmtBytes(tx.total);
    log(tx, 'start', text);
    if (o.toast !== false) { try { if (OD.ui && OD.ui.toast) OD.ui.toast(text, 'ok'); } catch (e) {} }
    paint(tx);
    return tx;
  }
  function progress(tx, done, phase) {
    if (!tx) return;
    tx.done = Math.max(0, Number(done) || 0);
    if (phase && phase !== tx.phase) { tx.phase = phase; }
    paint(tx);
    const pct = tx.total ? Math.floor(tx.done / tx.total * 100) : 0;
    const now = Date.now();
    if (pct >= tx.lastPct + 25 || (phase && phase !== tx.lastPhase && pct >= 100)) {
      tx.lastPct = pct; tx.lastPhase = phase;
      if (phase === 'writing') log(tx, phase, '💾 正在写入 ' + (tx.target || '磁盘') + '…');
      else log(tx, 'progress', (tx.direction === 'send' ? '📤 发送 ' : '📥 下载 ') + pct + '%（' + fmtBytes(tx.done) + '/' + fmtBytes(tx.total) + '）');
    }
  }
  function finish(tx, ok, extra) {
    if (!tx) return;
    tx.done = tx.total || tx.done;
    paint(tx);
    const tag = ok ? 'done' : 'fail';
    const text = ok
      ? (tx.direction === 'send' ? '✅ ' + kindCn(tx.kind) + '已发送' : '✅ ' + kindCn(tx.kind) + '已下载并保存到 ' + (tx.target || '本地')) + '（' + fmtBytes(tx.total) + '）'
      : '❌ ' + kindCn(tx.kind) + '传输失败：' + String((extra && extra.reason) || '未知原因') + '（已传 ' + fmtBytes(tx.done) + '/' + fmtBytes(tx.total) + '）';
    log(tx, tag, text, ok ? 'info' : 'error');
    try { if (OD.ui && OD.ui.toast) OD.ui.toast(text, ok ? 'ok' : 'warn'); } catch (e) {}
    if (tx.el) tx.el.classList.add(ok ? 'ok' : 'bad');
    setTimeout(() => { try { if (tx.el && tx.el.parentNode) tx.el.parentNode.removeChild(tx.el); } catch (e) {} rows.delete(tx.id); }, ok ? 5000 : 10000);
  }
  function done(tx, extra) { finish(tx, true, extra); }
  function fail(tx, reason) { finish(tx, false, { reason: reason }); }
  function cancel(tx, reason) { finish(tx, false, { reason: reason || '已取消' }); }

  return { start: start, progress: progress, done: done, fail: fail, cancel: cancel,
    fmtBytes: fmtBytes, kindCn: kindCn, _rows: rows };
})();
