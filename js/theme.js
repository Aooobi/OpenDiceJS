/* ============================================================
   theme.js · 外观主题（2026-11-15 W2-18：10 套 = v6 默认 + 9 套旧主题）
   ------------------------------------------------------------------
   职责只有三件：① 把选中的主题写到 <html data-theme="…">；
                ② 记住它（localStorage 镜像，供首帧无闪烁引导用）；
                ③ 与设置（od.settings.ui.theme）对账。
   真·样式在 css/themes.css（只换皮、不换布局）。
   ⚠ 主题是"实时轨"（像音量滑块）：点一下立即生效并落盘，
     不等设置页的「保存并返回」——否则会出现"预览了没保存、刷新打回原样"。
   ============================================================ */
var OD = window.OD || {};

OD.theme = (function () {
  /* ⚠ 这个 key 在 index.html 的 <head> 内联脚本里**也写了一次**（首帧引导，必须早于 CSS 生效）。
     改这里记得同步改那边（check-dom 守卫不管这一条，靠人）。 */
  const KEY = 'od.ui.theme';
  const DEFAULT = 'default';

  /* 顺序 = 设置页卡片顺序：先给玩家看最稳的两套，再是风格化的 */
  const LIST = [
    { id: 'default', name: '默认', desc: 'v6 墨绿石灰 + 铜金，开源默认', sw: ['#0b100e', '#151c18', '#d6b16d'] },
    { id: 'darkgold', name: '暗金', desc: '石墨蓝底 + 金线，克制耐看', sw: ['#14181d', '#1c222a', '#c9a15a'] },
    { id: 'ledger', name: '古籍', desc: '暖棕皮革 + 细金双框 + 四角角标', sw: ['#221a12', '#2f2418', '#dcb76d'] },
    { id: 'forest', name: '森林', desc: '墨绿/苔绿 + 微金，像林间营地', sw: ['#0f1712', '#16221a', '#c9b271'] },
    { id: 'texture', name: '纹理', desc: '纸纹噪点 + 暖灰，低对比不抢字', sw: ['#171614', '#201f1c', '#c8a865'] },
    { id: 'gilded', name: '描金', desc: '深墨底 + 强金描边与角标', sw: ['#07090f', '#171c27', '#f2c86b'] },
    { id: 'glow', name: '发光', desc: '近黑底 + 金/冷光晕', sw: ['#05070b', '#101826', '#f0c873'] },
    { id: 'serif', name: '衬线', desc: '只换字体：宋体/衬线，书卷气', sw: ['#0f1217', '#1a1f27', '#e0ba76'] },
    { id: 'wood', name: '原木', desc: '暖棕木纹 + 大圆角木框', sw: ['#1b120a', '#2a1d11', '#d6ab61'] },
    { id: 'cobble', name: '圆石', desc: '石灰色 + 厚重圆角，沉稳', sw: ['#101316', '#1d2329', '#d2af6c'] }
  ];
  const IDS = LIST.map(x => x.id);

  function normalize(id) { return IDS.indexOf(id) >= 0 ? id : DEFAULT; }
  function root() {
    try { return (typeof document !== 'undefined' && document.documentElement) ? document.documentElement : null; }
    catch (e) { return null; }
  }
  function readMirror() {
    try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; }
  }
  function writeMirror(id) {
    try { localStorage.setItem(KEY, id); } catch (e) { /* file:// 隐私模式等：忽略，靠设置兜底 */ }
  }

  /** 应用主题（只写 DOM 属性 + 镜像；**不碰设置**——落盘由 save() 负责） */
  function apply(id) {
    const v = normalize(id);
    const el = root();
    if (el) { try { el.setAttribute('data-theme', v); } catch (e) { /* 桩 */ } }
    writeMirror(v);
    return v;
  }

  /** 当前生效的主题（以 DOM 为准；DOM 上没有就退回默认） */
  function current() {
    const el = root();
    let v = '';
    try { v = (el && el.getAttribute) ? (el.getAttribute('data-theme') || '') : ''; } catch (e) {}
    return normalize(v);
  }

  /** 从设置里读并应用（store 初始化完之后调；老档没有 ui.theme 就用默认） */
  function sync() {
    let id = DEFAULT;
    try {
      /* ⚠ 必须读**存储里那份**（storedSettings），不能用 getSettings()：
         它会把 DEFAULT_SETTINGS 合并进来 ⇒ ui.theme 永远是 'darkgold'，
         于是"玩家上次选的"永远被默认值盖掉（重载后主题打回暗金）。 */
      const raw = (OD.store && OD.store.storedSettings) ? OD.store.storedSettings() : null;
      const saved = raw && raw.ui && raw.ui.theme;
      id = saved || readMirror() || DEFAULT;   // 没存过（首装/老档）⇒ 尊重 localStorage 镜像（与首帧脚本一致，不闪）
    } catch (e) { id = readMirror() || DEFAULT; }
    return apply(id);
  }

  /** 落盘（设置页点卡片时调）：只碰 ui.theme，别的设置一个字不动 */
  function save(id) {
    const v = apply(id);
    try {
      if (OD.store && OD.store.getSettings && OD.store.saveSettings) {
        const st = OD.store.getSettings();
        st.ui = st.ui || {};
        st.ui.theme = v;
        OD.store.saveSettings(st);
      }
    } catch (e) { /* 落盘失败也先把这一局的主题用上（下次再存） */ }
    return v;
  }

  /** 首帧引导：只在 DOM 已就绪时用（<head> 里那段内联脚本已经做过一次，这里兜底） */
  function boot() {
    return apply(readMirror() || DEFAULT);
  }

  boot();

  return {
    KEY, DEFAULT, LIST,
    ids: () => IDS.slice(),
    list: () => LIST.map(x => Object.assign({}, x)),
    normalize, apply, current, sync, save, boot
  };
})();
