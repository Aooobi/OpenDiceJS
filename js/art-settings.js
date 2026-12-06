/* ==== art-settings.js · AI 绘图设置读取（W10-03） · 2026-11-21 v2 ====
   设置页只写 settings.art；这里给提示词/生成/触发层一个唯一读取口。
   - 触发节点四选一归一：每次合并 / 移动 / 非移动 / 战斗；A 与 B/C/D 互斥；
     B/C/D 全选时按产品口径归一为 A。
   - 联机客机使用房主广播的只读覆盖层；不写回客机本地设置。 */
'use strict';
var OD = window.OD || {};
OD.artSettings = (function () {
  const DEFAULT_TRIGGERS = { everyMerge: false, move: true, story: false, battle: false };
  /* 2026-11-21 用户：画风要可控；键必须与 art-prompt.STYLES 一致。 */
  const STYLE_KEYS = ['western', 'painterly', 'concept', 'realistic', 'dark', 'anime'];
  const DEFAULT_STYLE = 'western';
  const FALLBACK = {
    enabled: false, baseUrl: 'http://127.0.0.1:8188', model: '', width: 512, height: 768,
    triggers: Object.assign({}, DEFAULT_TRIGGERS), style: 'western', delivery: 'background', bgOpacity: 0.45,
    trigger: 'auto', rating: 'sfw', adultConfirmed: false, negative: '',
    service: { dir: '', python: '', main: '' }
  };
  /* W4-06：默认值的唯一真源 = store.defaultSettings().art；拿不到时才用本地兜底。 */
  const DEF = (function () {
    try {
      const d = (OD.store && OD.store.defaultSettings) ? OD.store.defaultSettings() : null;
      return Object.assign({}, FALLBACK, (d && d.art) || {});
    } catch (e) { return Object.assign({}, FALLBACK); }
  })();
  let hostCfg = null;   // 联机客机：房主 AI 设置的只读覆盖层

  function raw() {
    try { return (OD.store && OD.store.getSettings && OD.store.getSettings().art) || {}; } catch (e) { return {}; }
  }
  function clampNum(v, min, max, d) { const n = Number(v); return isFinite(n) ? Math.max(min, Math.min(max, n)) : d; }
  function normTriggers(a) {
    let t = { everyMerge: false, move: false, story: false, battle: false };
    if (a && a.triggers && typeof a.triggers === 'object') {
      t.everyMerge = !!a.triggers.everyMerge;
      t.move = !!a.triggers.move;
      t.story = !!a.triggers.story;
      t.battle = !!a.triggers.battle;
    } else if (a && a.trigger === 'auto') {
      t.move = true;   // 旧版 auto 的唯一真实行为就是移动节点
    }
    if (t.everyMerge) { t.move = false; t.story = false; t.battle = false; }
    else if (t.move && t.story && t.battle) { t.everyMerge = true; t.move = false; t.story = false; t.battle = false; }
    return t;
  }
  function normalize(a) {
    a = a || {};
    const t = normTriggers(a);
    const delivery = (a.delivery === 'dm') ? 'dm' : 'background';
    const rating = (['sfw', 'suggestive', 'mature'].indexOf(a.rating) >= 0 && (a.rating === 'sfw' || a.adultConfirmed === true))
      ? a.rating : 'sfw';
    return {
      enabled: a.enabled === true,
      baseUrl: String(a.baseUrl || DEF.baseUrl).replace(/\/+$/, ''),
      model: String(a.model || ''),
      width: clampNum(a.width, 64, 2048, DEF.width || 512),
      height: clampNum(a.height, 64, 2048, DEF.height || 768),
      style: STYLE_KEYS.indexOf(a.style) >= 0 ? a.style : (STYLE_KEYS.indexOf(DEF.style) >= 0 ? DEF.style : DEFAULT_STYLE),
      triggers: t,
      delivery: delivery,
      bgOpacity: clampNum(a.bgOpacity, 0.1, 0.9, 0.45),
      trigger: ['off', 'manual', 'auto'].indexOf(a.trigger) >= 0 ? a.trigger : (Object.keys(t).some(k => t[k]) ? 'auto' : 'manual'),
      rating: rating,
      adultConfirmed: a.adultConfirmed === true,
      negative: String(a.negative || '').slice(0, 500),
      service: {
        dir: String((a.service && a.service.dir) || ''),
        python: String((a.service && a.service.python) || ''),
        main: String((a.service && a.service.main) || '')
      }
    };
  }
  function isGuest() {
    try { return !!(OD.net && OD.net.me && OD.net.isHost && !OD.net.isHost()); } catch (e) { return false; }
  }
  function baseRaw() {
    if (isGuest() && hostCfg) return hostCfg;
    return raw();
  }
  function get() { return normalize(baseRaw()); }
  /** 联机：房主广播的 AI 设置（不含本机 service 路径）。 */
  function setHost(a) {
    const n = normalize(a);
    n.service = { dir: '', python: '', main: '' };   // 路径不广播
    hostCfg = n;
    return n;
  }
  function clearHost() { hostCfg = null; }
  function hostPayload() {
    const n = get();
    return Object.assign({}, n, { service: { dir: '', python: '', main: '' } });
  }
  function client() {
    if (!OD.comfy) return null;
    return OD.comfy.create({ baseUrl: get().baseUrl });
  }
  return { DEFAULTS: DEF, STYLE_KEYS: STYLE_KEYS, get: get, client: client, normalize: normalize,
    isGuest: isGuest, setHost: setHost, clearHost: clearHost, hostPayload: hostPayload };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD.artSettings;
