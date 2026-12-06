/* ==== art-status.js · ComfyUI 状态/启停客户端 · 2026-11-21 ====
   服务可用时统一走本机 /api/comfy/*（服务控制台也能看到）；
   没有本机服务时退回浏览器直连 /system_stats 只读探活。 */
'use strict';
var OD = window.OD || {};
OD.comfyStatus = (function () {
  function svc() { return !!(OD.localApi && OD.localApi.isRunning && OD.localApi.isRunning()); }
  function baseUrl(opts) { return String((opts && opts.baseUrl) || (OD.artSettings ? OD.artSettings.get().baseUrl : '') || 'http://127.0.0.1:8188').replace(/\/+$/, ''); }
  function model(opts) { return String((opts && opts.model) || (OD.artSettings ? (OD.artSettings.get().model || '') : '')); }
  function check(opts) {
    const b = baseUrl(opts), m = model(opts);
    if (svc()) {
      return OD.localApi.request('/api/comfy/status?baseUrl=' + encodeURIComponent(b) + '&model=' + encodeURIComponent(m))
        .then(r => r.json()).catch(e => ({ ok: false, reason: 'service', message: String((e && e.message) || e) }));
    }
    if (!OD.comfy) return Promise.resolve({ ok: false, reason: 'no-client', message: 'ComfyUI 客户端未加载' });
    return OD.comfy.create({ baseUrl: b, timeoutMs: 4000 }).status(m).then(r => Object.assign({ service: false }, r));
  }
  function start(cfg) {
    if (!svc()) return Promise.resolve({ ok: false, reason: 'no-service', message: '本机服务未运行，无法启动 ComfyUI' });
    return OD.localApi.request('/api/comfy/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg || {}) })
      .then(r => r.json()).catch(e => ({ ok: false, reason: 'service', message: String((e && e.message) || e) }));
  }
  function stop() {
    if (!svc()) return Promise.resolve({ ok: false, reason: 'no-service', message: '本机服务未运行' });
    return OD.localApi.request('/api/comfy/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then(r => r.json()).catch(e => ({ ok: false, reason: 'service', message: String((e && e.message) || e) }));
  }
  function deviceLine(r) {
    const d = (r && r.devices && r.devices[0]) || null;
    if (!d) return '';
    return (d.name || d.type || '设备') + (d.vram_total ? (' · ' + Math.round(d.vram_total / 1048576) + 'MB') : '');
  }
  function lines(r) {
    r = r || {};
    const out = [];
    out.push('ComfyUI：' + (r.ok ? '✅ 已连接' : '❌ ' + (r.message || r.reason || '未连接')));
    out.push('地址：' + (r.baseUrl || baseUrl()));
    if (r.ok) {
      out.push('延迟：' + (r.latencyMs != null ? r.latencyMs + 'ms' : '—'));
      out.push('服务：' + (r.managed ? '由本应用启动' : (r.external === false ? '本机服务' : '外部/其他进程')));
      if (deviceLine(r)) out.push('设备：' + deviceLine(r));
      if (r.model) out.push('模型：' + r.model + (r.modelFound === true ? '（可用）' : r.modelFound === false ? '（**不在 checkpoint 列表**）' : '（未检查）'));
      if (r.service === false) out.push('（本机服务未运行，当前为浏览器直连）');
    } else if (r.reason) out.push('原因：' + r.reason);
    return out;
  }
  function print() {
    if (OD.panelGame && OD.panelGame.consoleLog) OD.panelGame.consoleLog('🖼 ComfyUI 状态检查中…');
    return check().then(r => {
      const ls = lines(r);
      if (OD.panelGame && OD.panelGame.consoleLog) OD.panelGame.consoleLog('🖼 ' + ls.join('\n🖼 '));
      return r;
    });
  }
  return { check: check, start: start, stop: stop, lines: lines, print: print, baseUrl: baseUrl };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD.comfyStatus;
