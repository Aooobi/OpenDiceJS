/* ==== art.js · 素材渲染层（回退链 + 缺图计数） · 2026-11-14 ==== */
/* 开源转向 W1-04。所有图像只经这一层解析：OD.art.resolve / OD.art.html。
   数据源 = assets/art-index.js（本地生成物，运行时用 script 标签补载；公开仓没有它 ⇒ 全走 emoji）。
   设计要点见 assets/README.md：缺图回退 emoji、不刷 error、img 带宽高防跳动、默认不远程回退。 */
var OD = window.OD || {};
(function () {
  'use strict';

  const INDEX = OD.ART_INDEX = (OD.ART_INDEX || {});
  const stats = { hit: 0, miss: 0, warned: false };
  const missingSeen = {};
  let localState = 'idle';   // idle | loading | done

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* 本地生成索引补载：file:// 下 fetch/JSON 受 CORS 限制，但**脚本标签**可以读本地文件。
     公开仓没有 assets/ 也不报错（onerror 静默，缺图走 emoji）。 */
  function loadLocalIndex(force) {
    if (typeof document === 'undefined' || !document.createElement) return;
    if (localState !== 'idle' && !force) return;
    localState = 'loading';
    const s = document.createElement('script');
    s.src = 'assets/art-index.js';
    s.async = true;
    s.onload = () => { localState = 'done'; emit(); };
    s.onerror = () => { localState = 'done'; };            // 没有 assets 是常态，不是错误
    (document.head || document.documentElement).appendChild(s);
  }

  const listeners = [];
  function emit() { listeners.forEach(fn => { try { fn(); } catch (e) {} }); }
  function onChange(fn) { if (typeof fn === 'function') listeners.push(fn); }

  function key(kind, id) { return kind + ':' + id; }

  /** → { kind:'img', src, w, h } | { kind:'emoji', emoji } */
  function resolve(kind, id, opts) {
    opts = opts || {};
    id = String(id == null ? '' : id);
    /* 2026-11-21 用户真机：图鉴请求 monsterArt，但本地素材库绝大多数只有
       monsterToken（441 token / 2 art）⇒ 图鉴永远 emoji。立绘缺失时回退到同一只怪的
       token 图；反过来 token 缺失也可用 art。仍由同一 art-index 命中，不额外请求网络。 */
    let it = id ? INDEX[key(kind, id)] : null;
    if (!it && kind === 'monsterArt') it = INDEX[key('monsterToken', id)];
    if (!it && kind === 'monsterToken') it = INDEX[key('monsterArt', id)];
    if (it && it.p) { stats.hit++; return { kind: 'img', src: it.p, w: it.w || null, h: it.h || null }; }
    stats.miss++;
    if (kind === 'monsterToken' || kind === 'monsterArt') loadLocalIndex();   // 第一次缺图才去补载
    return { kind: 'emoji', emoji: opts.emoji || '🎲', missing: true };
  }

  /** 战斗/面板用：画图或退 emoji。cls 追加在容器上（tok-img/panel-img） */
  function html(kind, id, opts) {
    opts = opts || {};
    const r = resolve(kind, id, opts);
    dbgMiss(kind, id, r);
    if (r.kind === 'img') {
      const wh = (r.w && r.h) ? ' width="' + r.w + '" height="' + r.h + '"' : '';
      return '<img class="art-img ' + esc(opts.cls || '') + '" src="' + esc(r.src) + '" alt="' +
        esc(opts.alt || '') + '" draggable="false" loading="lazy"' + wh + '>';
    }
    return '<span class="art-emoji ' + esc(opts.cls || '') + '">' + esc(r.emoji) + '</span>';
  }

  /* 缺图只记一次（一场仗 30 个怪 ⇒ 30 行 warn 会把控制台刷爆） */
  function dbgMiss(kind, id, r) {
    if (!r.missing || !OD.art || !OD.art.debug) return;
    const k = key(kind, id);
    if (missingSeen[k]) return;
    missingSeen[k] = 1;
    if (!stats.warned) { stats.warned = true; console.warn('[art] 缺图回退 emoji：' + k + '（后续同类不再提示）'); }
  }

  function preload(list) {
    if (typeof Image === 'undefined') return 0;
    let n = 0;
    (list || []).forEach(x => {
      const r = Array.isArray(x) ? resolve(x[0], x[1]) : resolve(x.kind, x.id);
      if (r.kind === 'img') { try { const im = new Image(); im.src = r.src; n++; } catch (e) {} }
    });
    return n;
  }

  OD.art = {
    debug: false,
    index: INDEX,
    resolve,
    html,
    preload,
    onChange,
    loadLocalIndex,
    stats: () => ({ hit: stats.hit, miss: stats.miss, keys: Object.keys(INDEX).length, local: localState })
  };
})();
