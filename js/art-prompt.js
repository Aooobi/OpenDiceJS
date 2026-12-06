/* ==== art-prompt.js · ComfyUI 提示词构造器（W10-05） · 2026-11-15 ====
   场景/NPC/立绘 → 正向 + 负向提示词；风格/分级是白名单，不拼接用户原文之外的指令。
   分级只到 suggestive/mature（非露骨）；未确认成年 ⇒ 强制回落 sfw。 */
'use strict';
var OD = window.OD || {};
OD.artPrompt = (function () {
  const STYLES = {
    western: 'Western fantasy illustration, Dungeons & Dragons rulebook art, painterly digital painting, European medieval material culture',
    painterly: 'painterly digital painting, soft brushwork, rich color, cinematic lighting',
    concept: 'cinematic fantasy concept art, matte painting, dramatic scale, atmospheric haze',
    realistic: 'semi-realistic character art, detailed materials, soft rim light',
    dark: 'dark fantasy, moody low-key lighting, desaturated palette, film grain',
    anime: 'anime illustration, clean lineart, expressive face, cel shading'
  };
  const STYLE_LABEL = { western: 'Western D&D illustration', painterly: 'painterly fantasy', concept: 'cinematic concept art', realistic: 'semi-realistic', dark: 'dark fantasy', anime: 'anime illustration' };
  const KINDS = { scene: 'tabletop fantasy RPG scene', npc: 'character portrait of', portrait: 'bust portrait of' };
  /* 2026-11-21 用户：内置西幻/DND 视觉方向，压住默认滑向中式/日式；不写反向词，
     所以明确描述东方建筑/人物时仍能正常呈现。 */
  const DND_STYLE = 'Dungeons & Dragons 5e, Western medieval fantasy, European folklore, Forgotten Realms-inspired tabletop RPG illustration';
  const CULTURE = 'Western European medieval and Forgotten Realms material culture; avoid Chinese, Japanese and other East Asian architecture unless the user explicitly asks for it';
  /* 2026-11-21 用户指定：每个质量词单独一对大括号，不再整体框住。
     ComfyUI/模型会把整段当一个词组；分开后每项独立生效。 */
  const FIXED_QUALITY = '{masterpiece}, {best quality}, {Western D&D fantasy illustration}, {high detail}';
  /* 2026-11-21 用户：模型自身的中式/东方式建筑倾向靠负向词压住；
     只压建筑与庭院/屋顶，不压角色。 */
  const NEG = 'text, watermark, logo, signature, lowres, blurry, bad anatomy, extra limbs, deformed hands, ' +
    'Chinese architecture, East Asian architecture, Japanese architecture, pagoda, Chinese roof, Chinese courtyard, Asian temple, Japanese castle';
  function build(opts) {
    opts = opts || {};
    const kind = KINDS[opts.kind] ? opts.kind : 'scene';
    const subject = String(opts.subject || '').trim().replace(/\s+/g, ' ');
    const styleKey = STYLES[opts.style] ? opts.style : 'western';
    const want = String(opts.rating || 'sfw');
    const adult = opts.adultConfirmed === true;
    const rating = (want === 'sfw' || adult) ? (want === 'explicit' ? 'mature' : want) : 'sfw';
    const gated = rating !== want;
    const parts = [FIXED_QUALITY, KINDS[kind] + (kind === 'scene' ? '' : ' ' + (subject || 'an adventurer')), DND_STYLE, CULTURE, STYLES[styleKey]];
    if (kind === 'scene' && subject) parts.splice(1, 0, subject);
    if (kind === 'scene' && !subject) parts.splice(1, 0, 'a quiet crossroads at dusk');
    /* 2026-11-21：玩家/队伍/在场 NPC/区域/任务上下文。 */
    if (opts.context) parts.splice(parts.length - 1, 0, String(opts.context).slice(0, 900));
    if (Array.isArray(opts.characters) && opts.characters.length) parts.splice(parts.length - 1, 0, opts.characters.join('；').slice(0, 500));
    if (rating === 'suggestive') parts.push('suggestive mood, tasteful composition');
    if (rating === 'mature') parts.push('mature themes, dramatic composition');
    parts.push('high detail, coherent composition, no text');
    const extraNeg = String(opts.negative || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    const width = Math.max(64, Math.min(2048, Number(opts.width) || 512));
    const height = Math.max(64, Math.min(2048, Number(opts.height) || 768));
    return {
      kind: kind, style: styleKey, rating: rating, gated: gated,
      prompt: parts.join(', ').slice(0, 1800),
      negative: NEG + (extraNeg ? ', ' + extraNeg : ''),
      width: width, height: height
    };
  }
  function forScene(subject, opts) { return build(Object.assign({ kind: 'scene', subject: subject }, opts || {})); }
  function forNpc(subject, opts) { return build(Object.assign({ kind: 'npc', subject: subject }, opts || {})); }
  /** 把任意（LLM 精炼后的）文本包成最终提示词：仍保留内置 DND 方向/画风/负向词。 */
  function fromText(text, opts) {
    opts = opts || {};
    const styleKey = STYLES[opts.style] ? opts.style : 'western';
    const body = String(text == null ? '' : text).replace(/^\s*(prompt|提示词)\s*[:：]\s*/i, '')
      .replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 900);
    const extraNeg = String(opts.negative || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    const parts = body ? [FIXED_QUALITY, body, DND_STYLE, CULTURE, STYLES[styleKey], 'high detail, coherent composition, no text']
      : [FIXED_QUALITY, KINDS.scene, DND_STYLE, CULTURE, STYLES[styleKey], 'high detail, coherent composition, no text'];
    return {
      kind: 'scene', style: styleKey, rating: 'sfw', gated: false,
      prompt: parts.join(', ').slice(0, 1800),
      negative: NEG + (extraNeg ? ', ' + extraNeg : ''),
      width: Math.max(64, Math.min(2048, Number(opts.width) || 512)),
      height: Math.max(64, Math.min(2048, Number(opts.height) || 768))
    };
  }
  function shortSubject(text) {
    const t = String(text == null ? '' : text).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    return (t.split(/[。！？.!?]/)[0] || t).slice(0, 120);
  }
  function fallbackOf(opts) {
    opts = opts || {};
    const subject = String(opts.sceneName || '').trim() || shortSubject(opts.subject) || 'a quiet fantasy crossroads at dusk';
    return build({
      kind: 'scene', subject: subject,
      context: String(opts.visual || '').slice(0, 700),
      characters: Array.isArray(opts.characters) ? opts.characters : [],
      style: opts.style, width: opts.width, height: opts.height,
      rating: opts.rating, adultConfirmed: opts.adultConfirmed, negative: opts.negative
    });
  }
  /** 单独请求一次 LLM：把本轮 DM 叙事 + 人物/区域上下文压成 ComfyUI 提示词。
      API 不可达/未配置时**不阻塞生图**，回退到确定性的视觉提示词。 */
  function refine(opts) {
    opts = opts || {};
    const styleKey = STYLES[opts.style] ? opts.style : 'western';
    const fb = () => {
      const p = fallbackOf(Object.assign({}, opts, { style: styleKey }));
      return { ok: true, source: 'fallback', prompt: p.prompt, negative: p.negative, style: styleKey };
    };
    let can = false;
    try { can = !!(OD.llm && OD.llm.chat && OD.llm.enabled && OD.llm.enabled()); } catch (e) { can = false; }
    if (!can) return Promise.resolve(fb());
    const system = 'You are a senior ComfyUI prompt engineer for a Dungeons & Dragons 5e tabletop game. ' +
      'Convert the supplied scene beat and visual context into ONE concise English positive image prompt. ' +
      'Prioritise concrete visual facts: subjects, faces, hair, clothing, architecture, landscape, composition, lighting, camera and mood. ' +
      'Use Western fantasy / Forgotten Realms art direction by default. Do not introduce East Asian architecture; preserve only explicitly requested character cues. ' +
      'Do not invent story outcomes, dialogue, numbers or rules. Do not add a negative prompt, markdown, labels or explanation. Output only the prompt, under 120 words.';
    const beat = String(opts.subject || '').replace(/\s+/g, ' ').trim().slice(0, 700);
    const visual = String(opts.visual || opts.context || '').replace(/\s+/g, ' ').trim().slice(0, 900);
    const chars = Array.isArray(opts.characters) ? opts.characters.join('；').slice(0, 500) : '';
    const user = [
      'Scene beat (DM narration, may contain dialogue; extract only the visual moment): ' + (beat || '(none)'),
      'Visual context: ' + (visual || '(none)'),
      'Characters: ' + (chars || '(none)'),
      'Requested art direction: ' + (STYLE_LABEL[styleKey] || styleKey),
      'Output the ComfyUI prompt only.'
    ].join('\n');
    const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch (e) {} }, 12000) : null;
    return Promise.resolve().then(() => OD.llm.chat([
      { role: 'system', content: system },
      { role: 'user', content: user }
    ], { tag: 'AI 绘图提示词', temperature: 0.35, maxTokens: 420, signal: ctl ? ctl.signal : undefined }))
      .then(txt => {
        const clean = String(txt == null ? '' : txt).replace(/^\s*```[a-z]*\s*/i, '').replace(/```\s*$/i, '')
          .replace(/^(prompt|提示词)\s*[:：]\s*/i, '').replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim();
        if (!clean) return fb();
        const wrapped = fromText(clean, {
          style: styleKey, width: opts.width, height: opts.height,
          rating: opts.rating, adultConfirmed: opts.adultConfirmed, negative: opts.negative
        });
        return { ok: true, source: 'llm', prompt: wrapped.prompt, negative: wrapped.negative, style: styleKey };
      })
      .catch(e => {
        const out = fb();
        out.error = String((e && e.message) || e);
        return out;
      })
      .then(out => { if (timer) clearTimeout(timer); return out; });
  }
  /** 2026-11-21 用户：角色外貌保存时单独提炼成英文视觉提示词。
      只输出可见外貌（发型/眼睛/肤色/年龄/体型/服饰/武器/伤疤），不写名字、剧情、画风、画质。
      失败/未配置时返回 raw，不阻塞角色保存。 */
  function refineCharacter(text, opts) {
    opts = opts || {};
    const raw = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!raw) return Promise.resolve({ ok: true, source: 'empty', prompt: '' });
    let can = false;
    try { can = !!(OD.llm && OD.llm.chat && OD.llm.enabled && OD.llm.enabled()); } catch (e) { can = false; }
    if (!can) return Promise.resolve({ ok: true, source: 'raw', prompt: '' });
    const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch (e) {} }, 15000) : null;
    return Promise.resolve().then(() => OD.llm.chat([
      { role: 'system', content: 'You convert a D&D character appearance description into ONE concise English visual prompt for a text-to-image model. Keep only visible facts: age, build, face, skin, hair, eyes, distinctive marks, clothing, armor, weapons and accessories. Preserve every scar, tattoo and equipment detail. Do not invent facts. Do not include the character name, personality, backstory, class labels, art style, camera, quality tags or negative prompt. Output only one English line, under 70 words.' },
      { role: 'user', content: raw }
    ], { tag: '角色外貌英文提示词', temperature: 0.2, maxTokens: 260, signal: ctl ? ctl.signal : undefined }))
      .then(txt => {
        const clean = String(txt == null ? '' : txt).replace(/^\s*```[a-z]*\s*/i, '').replace(/\`\`\`\s*$/i, '')
          .replace(/^(prompt|提示词)\s*[:：]\s*/i, '').replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim().slice(0, 500);
        if (!clean || /[\u4e00-\u9fff]/.test(clean)) return { ok: true, source: 'raw', prompt: '' };
        return { ok: true, source: 'llm', prompt: clean };
      })
      .catch(() => ({ ok: true, source: 'raw', prompt: '' }))
      .then(out => { if (timer) clearTimeout(timer); return out; });
  }
  return { STYLES: STYLES, STYLE_LABEL: STYLE_LABEL, NEG: NEG, FIXED_QUALITY: FIXED_QUALITY,
    build: build, forScene: forScene, forNpc: forNpc, fromText: fromText, refine: refine,
    refineCharacter: refineCharacter };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD.artPrompt;
