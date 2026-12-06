/* ==== covers.js · 程序化书封（W5-09 / W2-08） · 2026-11-15 ====
   零网络、零版权：按书 id/name 生成确定性 SVG 封面；将来有真封面（cover.kind='img'）优先。
   ============================================================== */
'use strict';
var OD = window.OD || {};

OD.covers = (function () {
  const PALETTES = [
    { bg1: '#101713', bg2: '#1b2a22', ink: '#efe6d2', gold: '#d6b16d', accent: '#7e9c88' },
    { bg1: '#171313', bg2: '#2a1d1a', ink: '#f1e5d6', gold: '#d9a56a', accent: '#a87862' },
    { bg1: '#101318', bg2: '#1b2530', ink: '#e7ecf2', gold: '#c7b37a', accent: '#7d98b4' },
    { bg1: '#151217', bg2: '#271d2b', ink: '#eee4ed', gold: '#cba66b', accent: '#9b7fa8' },
    { bg1: '#15140f', bg2: '#2a2619', ink: '#f2ecd7', gold: '#d8bd72', accent: '#a49a66' },
    { bg1: '#0f1416', bg2: '#1d2b2e', ink: '#e7f0ef', gold: '#c9b27a', accent: '#71a4a0' }
  ];
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function hash32(s) {
    let h = 2166136261;
    const x = String(s == null ? '' : s);
    for (let i = 0; i < x.length; i++) { h ^= x.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function wrapTitle(name) {
    const s = String(name || '冒险').trim();
    if (s.length <= 9) return [s];
    const lines = [];
    for (let i = 0; i < s.length && lines.length < 3; i += 9) lines.push(s.slice(i, i + 9));
    return lines;
  }
  function palette(seed) { return PALETTES[hash32(seed) % PALETTES.length]; }

  /** 只生成 SVG 字符串（不依赖 DOM）；同 id/name 永远同图。 */
  function svg(book) {
    const b = book || {};
    const seed = String((b.cover && b.cover.seed) || b.id || b.name || 'book');
    const p = palette(seed);
    const title = wrapTitle(b.name || b.title || '冒险');
    const lineH = 34;
    const startY = 176 - (title.length - 1) * lineH / 2;
    const num = String(seed).replace(/[^0-9]/g, '').slice(-3) || String(hash32(seed) % 997);
    const d20 = 'M150 58 L232 108 L212 232 L150 278 L88 232 L68 108 Z';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420" viewBox="0 0 300 420" role="img" aria-label="' + esc(b.name || '冒险书封面') + '">' +
      '<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + p.bg2 + '"/><stop offset="1" stop-color="' + p.bg1 + '"/></linearGradient>' +
      '<radialGradient id="glow" cx="50%" cy="34%" r="62%"><stop offset="0" stop-color="' + p.accent + '" stop-opacity=".24"/><stop offset="1" stop-color="' + p.accent + '" stop-opacity="0"/></radialGradient></defs>' +
      '<rect width="300" height="420" fill="url(#bg)"/><rect width="300" height="420" fill="url(#glow)"/>' +
      '<path d="' + d20 + '" fill="none" stroke="' + p.gold + '" stroke-opacity=".34" stroke-width="2"/>' +
      '<path d="M150 58 L150 278 M68 108 L212 232 M232 108 L88 232" stroke="' + p.gold + '" stroke-opacity=".14" stroke-width="1"/>' +
      '<circle cx="150" cy="168" r="42" fill="none" stroke="' + p.gold + '" stroke-opacity=".2"/>' +
      '<text x="150" y="178" text-anchor="middle" font-family="Georgia, serif" font-size="24" fill="' + p.gold + '" fill-opacity=".8">' + esc(num) + '</text>' +
      '<text x="24" y="28" font-family="Georgia, serif" font-size="11" letter-spacing="3" fill="' + p.gold + '" fill-opacity=".8">OPENDICE</text>' +
      '<text x="24" y="44" font-family="Georgia, serif" font-size="8" letter-spacing="2" fill="' + p.ink + '" fill-opacity=".5">ADVENTURE ARCHIVE</text>' +
      title.map((line, i) => '<text x="24" y="' + (startY + i * lineH) + '" font-family="Noto Serif SC, Songti SC, SimSun, serif" font-size="28" font-weight="700" fill="' + p.ink + '">' + esc(line) + '</text>').join('') +
      '<line x1="24" y1="330" x2="276" y2="330" stroke="' + p.gold + '" stroke-opacity=".45"/>' +
      '<text x="24" y="354" font-family="Georgia, serif" font-size="10" letter-spacing="2" fill="' + p.gold + '" fill-opacity=".85">' + esc((b.edition || '2014') + ' · ' + (b.rating === 'mature' ? 'MATURE' : 'SAFE')) + '</text>' +
      '<text x="24" y="374" font-family="Georgia, serif" font-size="9" fill="' + p.ink + '" fill-opacity=".45">' + esc(b.sourceInfo && b.sourceInfo.code ? b.sourceInfo.code : 'LOCAL') + '</text>' +
      '<rect x="8" y="8" width="284" height="404" fill="none" stroke="' + p.gold + '" stroke-opacity=".22"/>' +
      '</svg>';
  }
  function dataUri(book) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg(book));
  }
  /** 封面地址：真封面（kind=img + src）优先；否则程序化 SVG。 */
  function srcOf(book) {
    const c = book && book.cover;
    if (c && c.kind === 'img' && c.src) return c.src;
    return dataUri(book);
  }
  function img(book, cls) {
    return '<img class="' + esc(cls || 'od-cover') + '" src="' + esc(srcOf(book)) + '" alt="' + esc((book && book.name) || '冒险书封面') + '" loading="lazy" decoding="async">';
  }
  return { svg: svg, dataUri: dataUri, srcOf: srcOf, img: img, palette: palette };
})();
