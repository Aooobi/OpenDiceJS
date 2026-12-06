/* ==== verify-terrain.js · W8-08 地形覆盖守卫 ====
   5 预设 × 100 种子：每张图能编译、左右翼有 12 个安全出生格、安全格不被 block。
   跑法：node js/tools/verify-terrain.js
   ============================================================== */
'use strict';
global.window = global;
global.OD = {};
require('../terrain.js');
const T = global.OD.terrain;
const presets = T.presets();
let maps = 0, bad = 0, cells = 0;
presets.forEach(p => {
  for (let seed = 0; seed < 100; seed++) {
    maps++;
    let scene, c;
    try { scene = T.generate(p, seed, { gridWidth: 14, gridHeight: 9 }); c = T.compile(scene); }
    catch (e) { bad++; console.error('✗ 生成/编译失败', p, seed, e.message); continue; }
    const safe = T.safeCells(scene, 12);
    if (safe.length !== 12) { bad++; console.error('✗ 安全格不足', p, seed, safe.length); continue; }
    for (const s of safe) {
      cells++;
      if (T.blockedAt(c, s.gx + 0.5, s.gy + 0.5)) { bad++; console.error('✗ 安全格被挡', p, seed, s); }
    }
  }
});
if (bad) { console.error('地形覆盖：失败 ' + bad + ' / ' + maps + ' 张'); process.exit(1); }
console.log('✅ 地形覆盖：' + maps + ' 张图 / ' + cells + ' 个安全格，0 个卡墙');
