/* ==== comfy.js · ComfyUI 客户端（W10-01） · 2026-11-15 ====
   零依赖：探活 / 提交工作流 / 轮询 history / 取图 URL / 中断。
   不绑定 DOM；不自动发起网络请求（设置/画廊后续接）。假服务器可完整测试。
   ============================================================== */
'use strict';
var OD = window.OD || {};
OD.comfy = (function () {
  function create(opts) {
    opts = opts || {};
    const base = String(opts.baseUrl || 'http://127.0.0.1:8188').replace(/\/+$/, '');
    const f = opts.fetch || (typeof fetch !== 'undefined' ? fetch : null);
    const timeoutMs = opts.timeoutMs || 15000;
    const sleep = opts.sleep || (ms => new Promise(r => setTimeout(r, ms)));
    let aborter = null;
    function req(path, init, timeout) {
      if (!f) return Promise.reject(new Error('fetch 不可用'));
      const ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const t = setTimeout(() => { try { if (ctl) ctl.abort(); } catch (e) {} }, timeout || timeoutMs);
      const o = Object.assign({}, init || {});
      if (ctl) o.signal = ctl.signal;
      return f(base + path, o).then(r => {
        clearTimeout(t);
        if (!r.ok) {
          return r.text().then(body => {
            const err = new Error('HTTP ' + r.status);
            err.status = r.status;
            err.body = body || '';
            throw err;
          });
        }
        const ct = (r.headers && r.headers.get && r.headers.get('content-type')) || '';
        return ct.indexOf('application/json') >= 0 ? r.json() : r.text();
      }, e => { clearTimeout(t); throw e; });
    }
    return {
      base: base,
      ping: () => req('/system_stats', { method: 'GET' }).then(j => ({ ok: true, stats: j })),
      safePing: () => req('/system_stats', { method: 'GET' }).then(j => ({ ok: true, stats: j }))
        .catch(e => Object.assign({ ok: false }, describeError(e))),
      /* 2026-11-21：完整状态（system_stats + 可选模型列表）；浏览器直连兜底。 */
      status: (model) => req('/system_stats', { method: 'GET' }).then(stats => {
        const out = { ok: true, baseUrl: base, latencyMs: 0, system: (stats && stats.system) || stats || {}, devices: (stats && stats.devices) || [] };
        if (!model) return out;
        return req('/object_info/CheckpointLoaderSimple', { method: 'GET' }).then(oi => {
          const req2 = oi && oi.CheckpointLoaderSimple && oi.CheckpointLoaderSimple.input && oi.CheckpointLoaderSimple.input.required;
          const list = req2 && req2.ckpt_name && req2.ckpt_name[0];
          out.models = Array.isArray(list) ? list.map(String) : [];
          out.model = String(model);
          out.modelFound = out.models.indexOf(String(model)) >= 0;
          return out;
        }).catch(() => out);
      }).catch(e => Object.assign({ ok: false, baseUrl: base }, describeError(e))),
      objectInfo: () => req('/object_info', { method: 'GET' }),
      submit: (workflow, clientId) => req('/prompt', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: workflow, client_id: clientId || 'opendice' })
      }).then(j => {
        if (!j || (!j.prompt_id && !j.promptId)) throw new Error('无 prompt_id');
        return { promptId: j.prompt_id || j.promptId, number: j.number };
      }),
      history: id => req('/history/' + encodeURIComponent(id), { method: 'GET' }),
      viewUrl: (img) => base + '/view?filename=' + encodeURIComponent((img && img.filename) || '') +
        '&subfolder=' + encodeURIComponent((img && img.subfolder) || '') + '&type=' + encodeURIComponent((img && img.type) || 'output'),
      /* W10-01/06：取实际图片字节（/view 不是 JSON）；返回 Uint8Array。 */
      imageBytes: (img) => {
        if (!f) return Promise.reject(new Error('fetch 不可用'));
        const ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        const t = setTimeout(() => { try { if (ctl) ctl.abort(); } catch (e) {} }, timeoutMs);
        const o = { method: 'GET', cache: 'no-store' };
        if (ctl) o.signal = ctl.signal;
        return f(base + '/view?filename=' + encodeURIComponent((img && img.filename) || '') +
          '&subfolder=' + encodeURIComponent((img && img.subfolder) || '') +
          '&type=' + encodeURIComponent((img && img.type) || 'output'), o).then(r => {
          clearTimeout(t);
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.arrayBuffer();
        }).then(ab => new Uint8Array(ab), e => { clearTimeout(t); throw e; });
      },
      imagesOf: (hist, id) => {
        const h = (hist && id && hist[id]) || hist || {};
        const outs = h.outputs || {};
        const images = [];
        Object.keys(outs).forEach(k => (outs[k].images || []).forEach(im => images.push(im)));
        return images;
      },
      wait: (id, o) => {
        o = o || {};
        const interval = Math.max(100, o.intervalMs || 800);
        const deadline = Date.now() + (o.timeoutMs || 120000);
        return new Promise((resolve, reject) => {
          (function poll() {
            if (Date.now() > deadline) { reject(new Error('等待超时')); return; }
            req('/history/' + encodeURIComponent(id), { method: 'GET' }).then(h => {
              const imgs = (function () {
                const hh = (h && h[id]) || null;
                if (!hh) return [];
                const outs = hh.outputs || {};
                const out = [];
                Object.keys(outs).forEach(k => (outs[k].images || []).forEach(x => out.push(x)));
                return out;
              })();
              if (imgs.length) { resolve({ history: h, images: imgs }); return; }
              sleep(interval).then(poll, poll);
            }).catch(e => { sleep(interval).then(poll, poll); });
          })();
        });
      },
      /* W10-02：递归替换 {{key}}；整串就是一个占位符时保留数值/布尔类型（seed/width/steps）。 */
      fill: (value, vars) => {
        vars = vars || {};
        const walk = (v) => {
          if (typeof v === 'string') {
            const whole = /^\{\{([a-zA-Z0-9_]+)\}\}$/.exec(v);
            if (whole && Object.prototype.hasOwnProperty.call(vars, whole[1])) return vars[whole[1]];
            return v.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m));
          }
          if (Array.isArray(v)) return v.map(walk);
          if (v && typeof v === 'object') {
            const out = {};
            Object.keys(v).forEach(k => { out[k] = walk(v[k]); });
            return out;
          }
          return v;
        };
        return walk(value);
      },
      interrupt: () => req('/interrupt', { method: 'POST' }),
      free: (body) => req('/free', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
    };
  }
  /** W10-10：把网络/HTTP/ComfyUI 错误翻成人话 + 可恢复标记。 */
  function describeError(e) {
    const msg = String((e && (e.message || e)) || '');
    const body = String((e && e.body) || '');
    const status = Number((e && e.status) || 0);
    if (/Failed to fetch|fetch failed|ECONNREFUSED|NetworkError|ENOTFOUND|no-service/i.test(msg)) {
      return { reason: 'no-service', recoverable: true, message: 'ComfyUI 未启动或地址不对——先启动服务再试' };
    }
    if (/AbortError|aborted|超时|timeout/i.test(msg)) {
      return { reason: 'timeout', recoverable: true, message: 'ComfyUI 响应超时——可能正在加载模型，稍后重试' };
    }
    if (/out of memory|CUDA|VRAM|显存/i.test(msg + ' ' + body)) {
      return { reason: 'vram', recoverable: true, message: '显存不足——换小尺寸/小模型，或先释放显存' };
    }
    if (status === 400) return { reason: 'bad-request', recoverable: false, message: '工作流/提示词被 ComfyUI 拒绝（检查模型名与节点）' };
    if (status === 401 || status === 403) return { reason: 'auth', recoverable: false, message: 'ComfyUI 拒绝访问（鉴权/来源限制）' };
    if (status === 404) return { reason: 'not-found', recoverable: false, message: '接口不存在（ComfyUI 版本/路径不对）' };
    if (status >= 500) return { reason: 'server', recoverable: true, message: 'ComfyUI 内部错误（' + status + '）——看服务端日志' };
    return { reason: 'unknown', recoverable: false, message: '未知错误：' + (msg || '无详情') };
  }
  return { create: create, describeError: describeError };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD.comfy;
