/* ==== art-gen.js · ComfyUI 生成管线（W10-06/07） · 2026-11-15 ====
   提示词 → 工作流 fill → /prompt → /history → /view 字节 → 可选存 /api/art。
   不绑定 DOM；没有服务/模型时返回人话错误，不抛。 */
'use strict';
var OD = window.OD || {};
OD.artGen = (function () {
  function generate(opts) {
    opts = opts || {};
    const st0 = (OD.artSettings && OD.artSettings.get()) || {};
    const popts = Object.assign({}, opts, {
      negative: opts.negative != null ? opts.negative : (st0.negative || ''),
      style: opts.style || st0.style || 'western'
    });
    const fixedPrefix = (OD.artPrompt && OD.artPrompt.FIXED_QUALITY) || '{masterpiece}, {best quality}, {Western D&D fantasy illustration}, {high detail}';
    const prompt = OD.artPrompt ? (opts.promptText
      ? {
        prompt: (String(opts.promptText).indexOf(fixedPrefix) === 0 ? String(opts.promptText) : fixedPrefix + ', ' + String(opts.promptText)).slice(0, 1800),
        negative: opts.negative != null ? opts.negative : (st0.negative || ''),
        style: popts.style,
        width: Math.max(64, Math.min(2048, Number(opts.width) || 512)),
        height: Math.max(64, Math.min(2048, Number(opts.height) || 768))
      }
      : (opts.kind === 'npc'
        ? OD.artPrompt.forNpc(opts.subject, popts)
        : OD.artPrompt.forScene(opts.subject || 'a quiet fantasy crossroads', popts))) : null;
    if (!prompt) return Promise.resolve({ ok: false, reason: 'no-prompt' });
    if (!OD.WORKFLOWS) return Promise.resolve({ ok: false, reason: 'no-workflow' });
    const tpl = OD.WORKFLOWS[opts.template || (opts.kind === 'npc' ? 'npcportrait' : 'txt2img')];
    if (!tpl) return Promise.resolve({ ok: false, reason: 'no-workflow' });
    let client = opts.client;
    if (!client) {
      if (!OD.comfy) return Promise.resolve({ ok: false, reason: 'no-client' });
      try { client = OD.artSettings ? OD.artSettings.client() : OD.comfy.create({}); } catch (e) { return Promise.resolve({ ok: false, reason: 'no-client' }); }
    }
    if (!client) return Promise.resolve({ ok: false, reason: 'no-client' });
    const st = (OD.artSettings && OD.artSettings.get()) || {};
    const seed = opts.seed != null ? Number(opts.seed) : Math.floor(Math.random() * 1e9);
    const vars = {
      seed: seed, steps: opts.steps || 24, cfg: opts.cfg || 7,
      model: opts.model || st.model || '', prompt: prompt.prompt, negative: prompt.negative,
      width: opts.width || prompt.width, height: opts.height || prompt.height
    };
    let wf;
    try { wf = client.fill(tpl, vars); } catch (e) { return Promise.resolve({ ok: false, reason: 'fill', message: String(e.message || e) }); }
    return client.submit(wf, opts.clientId).then(s => client.wait(s.promptId, { timeoutMs: opts.timeoutMs || 120000, intervalMs: opts.intervalMs || 500 }))
      .then(w => Promise.all((w.images || []).map(im => client.imageBytes(im).then(bytes => ({ image: im, bytes: bytes })))))
      .then(rows => ({ ok: true, prompt: prompt.prompt, negative: prompt.negative, width: vars.width, height: vars.height, images: rows }))
      .catch(e => ({ ok: false, reason: 'generate', message: (OD.comfy && OD.comfy.describeError ? OD.comfy.describeError(e).message : String(e.message || e)) }));
  }
  /** 把一张生成图 POST 到本机 /api/art；返回 art 描述（url 仍由画廊取）。 */
  function save(images, opts) {
    opts = opts || {};
    if (!OD.localApi || !OD.localApi.request) return Promise.resolve({ ok: false, reason: 'no-service' });
    const img = (images && images[0]) || null;
    if (!img || !img.bytes) return Promise.resolve({ ok: false, reason: 'no-image' });
    const camp = String(opts.campaign || 'default');
    const q = '/api/art?campaign=' + encodeURIComponent(camp) +
      '&prompt=' + encodeURIComponent((opts.prompt || '').slice(0, 1000)) +
      '&width=' + (opts.width || '') + '&height=' + (opts.height || '') +
      '&npcId=' + encodeURIComponent(opts.npcId || '') + '&role=' + encodeURIComponent(opts.role || '');
    return OD.localApi.request(q, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: img.bytes })
      .then(r => r.json()).then(j => (j && j.ok) ? { ok: true, id: j.id, campaign: camp } : { ok: false, reason: (j && j.reason) || 'save' })
      .catch(e => ({ ok: false, reason: 'save', message: String(e.message || e) }));
  }
  return { generate: generate, save: save };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD.artGen;
