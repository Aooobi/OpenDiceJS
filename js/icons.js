/* ==== icons.js · v6 单色图标集（从 lab6 模板移植） · 2026-11-15 ==== */
/* 开源转向 W2-05 组件层：所有图标走 SVG，不引外部字体/图片。
   用法：OD.icons.html('dice', 16) / OD.icons.get('dice')。颜色继承 currentColor。 */
var OD = window.OD || {};
(function () {
  'use strict';
  var ICONS = {
    dice: '<path d="M12 2.5 20.6 7.3v9.4L12 21.5 3.4 16.7V7.3z"/><path d="M12 2.5 16.7 12 12 21.5 7.3 12z" opacity=".72"/><path d="M3.4 7.3 7.3 12l-3.9 4.7M20.6 7.3 16.7 12l3.9 4.7" opacity=".5"/>',
    save: '<path d="M5 3.5h10.5L19 7v13.5H5z"/><path d="M8 3.5v6h7.5v-6"/><path d="M8 20.5v-6h8v6"/>',
    archive: '<rect x="3.2" y="4" width="17.6" height="4" rx="1"/><path d="M5.2 8v12.5h13.6V8"/><path d="M10 12h4"/>',
    book: '<path d="M4 5.5A2 2 0 0 1 6 3.5h5v17H6a2 2 0 0 1-2-2z"/><path d="M20 5.5a2 2 0 0 0-2-2h-5v17h5a2 2 0 0 0 2-2z"/>',
    user: '<circle cx="12" cy="8" r="3.4"/><path d="M5 20.5c.7-4 3.6-6 7-6s6.3 2 7 6"/>',
    db: '<ellipse cx="12" cy="5.6" rx="7" ry="2.4"/><path d="M5 5.6v12.8c0 1.3 3.1 2.4 7 2.4s7-1.1 7-2.4V5.6"/><path d="M5 12c0 1.3 3.1 2.4 7 2.4s7-1.1 7-2.4"/>',
    gear: '<circle cx="12" cy="12" r="3.1"/><path d="M12 3.2v2.3M12 18.5v2.3M3.2 12h2.3M18.5 12h2.3M5.8 5.8l1.6 1.6M16.6 16.6l1.6 1.6M18.2 5.8l-1.6 1.6M7.4 16.6l-1.6 1.6"/>',
    home: '<path d="M4 10.6 12 4l8 6.6V20H4z"/><path d="M9.6 20v-5.4h4.8V20"/>',
    sword: '<path d="M14 3.5 20.5 10 11 19.5l-3.2 1.2 1.2-3.2z"/><path d="M5.5 15 9 18.5"/><path d="M3.6 20.4l3.2-3.2"/>',
    shield: '<path d="M12 3.2 19 6v6.1c0 4.4-2.9 7.4-7 8.7-4.1-1.3-7-4.3-7-8.7V6z"/>',
    scroll: '<path d="M6 4h10.5a2 2 0 0 1 2 2v12.2a1.8 1.8 0 0 0 1.8 1.8H8a2 2 0 0 1-2-2z"/><path d="M9 4a2 2 0 0 0-2 2 2 2 0 0 1-2 2h3"/><path d="M9 9.2h6.5M9 13h6.5M9 16.8h4"/>',
    map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
    clock: '<circle cx="12" cy="12" r="8.3"/><path d="M12 7.4V12l3.2 2"/>',
    bag: '<path d="M5 8h14l-1.1 12H6.1z"/><path d="M9 8V6.2a3 3 0 0 1 6 0V8"/>',
    party: '<circle cx="9" cy="8.4" r="3"/><path d="M3 20c.6-3.5 3-5.3 6-5.3s5.4 1.8 6 5.3"/><path d="M16 5.6a3 3 0 0 1 0 5.8M17.5 14.9c2 .6 3.3 2.3 3.7 5.1"/>',
    search: '<circle cx="10.8" cy="10.8" r="6.3"/><path d="M15.5 15.5 20.5 20.5"/>',
    filter: '<path d="M4 5h16l-6.3 7.2V19l-3.4 1.6v-8.4z"/>',
    trash: '<path d="M4.5 6.5h15"/><path d="M9 6.5V4h6v2.5"/><path d="M6.5 6.5 7.5 21h9l1-14.5"/><path d="M10 10.5v6.5M14 10.5v6.5"/>',
    edit: '<path d="M4 20l4.2-1 10.4-10.4a2 2 0 0 0 0-2.8l-.4-.4a2 2 0 0 0-2.8 0L5 15.8z"/><path d="M13.5 6.5 17.5 10.5"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="1.6"/><path d="M5.5 15.5H4.8A1.8 1.8 0 0 1 3 13.7V4.8A1.8 1.8 0 0 1 4.8 3h8.9A1.8 1.8 0 0 1 15.5 4.8v.7"/>',
    down: '<path d="M12 3.5v11"/><path d="M7.5 10.5 12 15l4.5-4.5"/><path d="M4.5 20.5h15"/>',
    up: '<path d="M12 20.5v-11"/><path d="M7.5 13.5 12 9l4.5 4.5"/><path d="M4.5 3.5h15"/>',
    check: '<path d="M5 12.6 9.8 17.4 19 6.8"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    info: '<circle cx="12" cy="12" r="8.4"/><path d="M12 11v5.2M12 7.7v.2"/>',
    alert: '<path d="M12 3.8 21 20H3z"/><path d="M12 9.5v4.6M12 17.2v.2"/>',
    eye: '<path d="M2.5 12S6 6.2 12 6.2 21.5 12 21.5 12 18 17.8 12 17.8 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.6"/>',
    moon: '<path d="M20 14.2A8.4 8.4 0 0 1 9.8 4 8.4 8.4 0 1 0 20 14.2z"/>',
    tent: '<path d="M12 4 3.5 20h17z"/><path d="M12 10.5 8 20M12 10.5 16 20"/>',
    chevR: '<path d="M9 5.5 15.5 12 9 18.5"/>',
    chevL: '<path d="M15 5.5 8.5 12 15 18.5"/>',
    grid: '<rect x="3.5" y="3.5" width="7" height="7"/><rect x="13.5" y="3.5" width="7" height="7"/><rect x="3.5" y="13.5" width="7" height="7"/><rect x="13.5" y="13.5" width="7" height="7"/>',
    list: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
    spark: '<path d="M12 3.5 13.7 9l5.5 1.7-5.5 1.7L12 18l-1.7-5.6L4.8 10.7 10.3 9z"/>',
    wand: '<path d="M5 19 15.5 8.5"/><path d="M14 4.5 15 7l2.5 1L15 9 14 11.5 13 9 10.5 8 13 7z"/>',
    bagpack: '<path d="M7 9.5a5 5 0 0 1 10 0V20H7z"/><path d="M9.5 9.5V7a2.5 2.5 0 0 1 5 0v2.5"/><path d="M10 14h4"/>',
    refresh: '<path d="M20.2 11.6A8.2 8.2 0 1 1 17.9 6"/><path d="M20.4 3.6v5h-5"/>',
    potion: '<path d="M9 3h6M10 3v5l4.7 8.2A2 2 0 0 1 13 19H11a2 2 0 0 1-1.7-2.8L14 8V3"/><path d="M8.2 14h7.6"/>',
    coin: '<ellipse cx="12" cy="8" rx="6.5" ry="3"/><path d="M5.5 8v5c0 1.7 2.9 3 6.5 3s6.5-1.3 6.5-3V8"/><path d="M5.5 13v4c0 1.7 2.9 3 6.5 3s6.5-1.3 6.5-3v-4"/>',
    food: '<path d="M5 10h14a7 7 0 0 1-7 7 7 7 0 0 1-7-7z"/><path d="M8 10c0-3 1.5-5 4-5s4 2 4 5"/>',
    rope: '<path d="M5 5c4 0 4 4 0 4s-4 4 0 4 4 4 0 4"/><path d="M19 5c-4 0-4 4 0 4s4 4 0 4-4 4 0 4"/>',
    torch: '<path d="M12 3c2 3 4 4 4 7a4 4 0 0 1-8 0c0-3 2-4 4-7z"/><path d="M12 14v7"/>',
    book: '<path d="M4 5.5A2 2 0 0 1 6 3.5h5v17H6a2 2 0 0 1-2-2z"/><path d="M20 5.5a2 2 0 0 0-2-2h-5v17h5a2 2 0 0 0 2-2z"/>',
    ring: '<circle cx="12" cy="15" r="5"/><path d="m9 9 3-5 3 5"/>',
    armor: '<path d="M12 3 5 6v5c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z"/><path d="M9 6v11M15 6v11"/>',
    helmet: '<path d="M4 13a8 8 0 0 1 16 0v5H4z"/><path d="M8 13h8"/>',
    boots: '<path d="M7 4v9l-3 2v4h9v-5l-3-2V4z"/><path d="M13 17h7v2h-7"/>',
    gloves: '<path d="M7 12V6a2 2 0 0 1 4 0v5-7a2 2 0 0 1 4 0v7-5a2 2 0 0 1 4 0v8c0 4-2 6-6 6s-6-2-6-6z"/>',
    cloak: '<path d="M8 4h8l3 16H5z"/><path d="M8 4c0 3 1 5 4 5s4-2 4-5"/>',
    bow: '<path d="M6 3c8 3 8 15 0 18"/><path d="M6 3v18"/><path d="m10 12 9-2-3 5z"/>',
    axe: '<path d="m6 18 9-12"/><path d="M13 4c4 0 7 3 7 7l-5 1z"/>',
    hammer: '<path d="M5 18 15 8"/><path d="m12 3 9 6-4 4-7-7z"/>',
    spear: '<path d="m5 19 12-12"/><path d="m15 3 6 3-2 6-7-7z"/>',
    lockpick: '<path d="M5 19 17 7"/><path d="m15 3 5 5-3 3-5-5z"/><path d="M4 20h4"/>',
    trap: '<path d="M4 20 12 4l8 16z"/><path d="M8 20 12 12l4 8"/>',
    scroll: '<path d="M6 4h10.5a2 2 0 0 1 2 2v12.2a1.8 1.8 0 0 0 1.8 1.8H8a2 2 0 0 1-2-2z"/><path d="M9 9h7M9 13h7"/>',
    gem: '<path d="m12 3 7 5-7 13L5 8z"/><path d="m5 8 7 3 7-3M12 11v10"/>',
    key: '<circle cx="8" cy="8" r="4"/><path d="m11 11 8 8M15 15l2-2M17 17l2-2"/>',
    pouch: '<path d="M6 8h12l-1.5 12h-9z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/><path d="M7 13h10"/>',
    lantern: '<path d="M9 4h6v3H9z"/><path d="M7 7h10v12H7z"/><path d="M8 19h8M12 9v7"/>',
    scales: '<path d="M12 3v18M5 8h14"/><path d="M5 8 2.5 15a3 3 0 0 0 5 0zM19 8l-2.5 7a3 3 0 0 0 5 0z"/>',
    fire: '<path d="M12 3c2 3 4 4 4 7a4 4 0 0 1-8 0c0-3 2-4 4-7z"/><path d="M12 14v7"/>',
    cold: '<path d="M12 3v18M4 7l16 10M20 7 4 17"/><path d="m9 4 3 2 3-2M9 20l3-2 3 2"/>',
    electric: '<path d="m13 3-7 10h6l-1 8 7-11h-6z"/>',
    radiant: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
    necrotic: '<path d="M12 3a7 7 0 0 1 7 7c0 5-4 7-7 11-3-4-7-6-7-11a7 7 0 0 1 7-7z"/><path d="M9 10h6M10 14h4"/>',
    force: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><path d="M4 4l3 3M20 4l-3 3M4 20l3-3M20 20l-3-3"/>',
    poison: '<path d="M9 3h6M12 3v5"/><path d="M6 9h12l-1 5a5 5 0 0 1-10 0z"/><path d="M9 17h6"/>',
    speaker: '<path d="M4 9.5h3.4L12 6v12l-4.6-3.5H4z"/><path d="M15.8 9.2a4.4 4.4 0 0 1 0 5.6M18.3 6.7a8 8 0 0 1 0 10.6"/>'
  };
  var icons = OD.icons = {};
  icons.get = function (name) { return ICONS[name] || ICONS.info; };
  icons.html = function (name, size) {
    var p = icons.get(name);
    var s = size ? ' style="width:' + size + 'px;height:' + size + 'px"' : '';
    return '<svg class="ic-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"' + s + ' aria-hidden="true">' + p + '</svg>';
  };
  icons.names = function () { return Object.keys(ICONS); };
})();
