/* ==== comfy-core.js · ComfyUI 探活（server） · 2026-11-21 ====
   只读：GET /system_stats，可选查 CheckpointLoaderSimple 模型列表。
   零依赖；浏览器侧同口径走 /api/comfy/status。 */
'use strict';
const http = require('http');
const https = require('https');
const { URL } = require('url');

function normalizeBaseUrl(v) {
  const s = String(v || 'http://127.0.0.1:8188').trim().replace(/\/+$/, '');
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    if (!u.hostname) return '';
    return u.protocol + '//' + u.host;
  } catch (e) { return ''; }
}
function getJson(url, timeoutMs) {
  return new Promise(resolve => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    let req;
    try {
      const u = new URL(url);
      const mod = u.protocol === 'https:' ? https : http;
      req = mod.get(u, { timeout: Math.max(500, Number(timeoutMs) || 4000) }, res => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', c => { body += c; if (body.length > 2 * 1024 * 1024) { try { req.destroy(); } catch (e) {} finish({ ok: false, reason: 'too-large' }); } });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) return finish({ ok: false, reason: 'http-' + res.statusCode, status: res.statusCode });
          try { finish({ ok: true, json: JSON.parse(body) }); } catch (e) { finish({ ok: false, reason: 'bad-json' }); }
        });
      });
      req.on('timeout', () => { try { req.destroy(new Error('timeout')); } catch (e) {} finish({ ok: false, reason: 'timeout' }); });
      req.on('error', e => finish({ ok: false, reason: 'offline', message: String((e && e.message) || e) }));
    } catch (e) { finish({ ok: false, reason: 'bad-url', message: String((e && e.message) || e) }); }
  });
}
async function probe(baseUrl, opts) {
  opts = opts || {};
  const base = normalizeBaseUrl(baseUrl);
  const startedAt = Date.now();
  if (!base) return { ok: false, baseUrl: String(baseUrl || ''), reason: 'bad-url', message: 'ComfyUI 地址必须是 http(s) URL' };
  const st = await getJson(base + '/system_stats', opts.timeoutMs || 4000);
  const latencyMs = Date.now() - startedAt;
  if (!st.ok) return { ok: false, baseUrl: base, latencyMs, reason: st.reason, message: st.message || st.reason, checkedAt: new Date().toISOString() };
  let modelFound = null, models = [];
  const model = String(opts.model || '').trim();
  if (model) {
    const oi = await getJson(base + '/object_info/CheckpointLoaderSimple', opts.timeoutMs || 4000);
    if (oi.ok && oi.json && oi.json.CheckpointLoaderSimple) {
      const req = oi.json.CheckpointLoaderSimple.input && oi.json.CheckpointLoaderSimple.input.required;
      const list = req && req.ckpt_name && req.ckpt_name[0];
      models = Array.isArray(list) ? list.map(String) : [];
      modelFound = models.indexOf(model) >= 0;
    }
  }
  return {
    ok: true, baseUrl: base, latencyMs, checkedAt: new Date().toISOString(),
    system: (st.json && st.json.system) || {}, devices: (st.json && st.json.devices) || [],
    model: model || '', modelFound, models
  };
}
module.exports = { normalizeBaseUrl, probe, getJson };
