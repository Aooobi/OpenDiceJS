/* ==== terrain.js · 地形形状模型 + 几何编译（W8-01/02） · 2026-11-15 ====
   单位：**格**（与 scene.obstacles / gridWidth 同口径；渲染/战斗再乘 CELL）。
   形状：rect {x,y,w,h} / circle {cx,cy,r} / poly {points:[[x,y],...]}。
   block 默认 true；difficult 默认 false；旧 scene.obstacles 自动编译成 rect。
   纯几何、零 DOM；battle 后续读 compile 结果（W8-04）。
   ============================================================== */
'use strict';
var OD = window.OD || {};
OD.terrain = (function () {
  const EPS = 1e-9;
  const TYPES = { rect: 1, circle: 1, poly: 1 };

  function num(v, dflt) { const n = Number(v); return isFinite(n) ? n : dflt; }
  function normShape(s, i) {
    if (!s || typeof s !== 'object') throw new Error('terrain[' + i + '] 不是对象');
    const type = String(s.type || '');
    if (!TYPES[type]) throw new Error('terrain[' + i + '] 未知形状：' + type);
    const block = s.block !== false;
    const difficult = s.difficult === true;
    if (type === 'rect') {
      const x = num(s.x, NaN), y = num(s.y, NaN), w = num(s.w, NaN), h = num(s.h, NaN);
      if (![x, y, w, h].every(isFinite) || w <= 0 || h <= 0) throw new Error('rect 参数非法');
      return { type: type, x: x, y: y, w: w, h: h, block: block, difficult: difficult, id: s.id || ('rect-' + i) };
    }
    if (type === 'circle') {
      const cx = num(s.cx, NaN), cy = num(s.cy, NaN), r = num(s.r, NaN);
      if (![cx, cy, r].every(isFinite) || r <= 0) throw new Error('circle 参数非法');
      return { type: type, cx: cx, cy: cy, r: r, block: block, difficult: difficult, id: s.id || ('circle-' + i) };
    }
    const pts = Array.isArray(s.points) ? s.points.map(p => [num(p && p[0], NaN), num(p && p[1], NaN)]) : null;
    if (!pts || pts.length < 3 || pts.some(p => !isFinite(p[0]) || !isFinite(p[1]))) throw new Error('poly 参数非法');
    return { type: type, points: pts, block: block, difficult: difficult, id: s.id || ('poly-' + i) };
  }

  function compile(scene) {
    scene = scene || {};
    const width = Math.max(1, Math.round(num(scene.gridWidth, 14)));
    const height = Math.max(1, Math.round(num(scene.gridHeight, 9)));
    const shapes = [];
    (Array.isArray(scene.terrain) ? scene.terrain : []).forEach((s, i) => shapes.push(normShape(s, i)));
    /* 旧数据兼容：obstacles 是格单位矩形，全部转为 block rect（不重复加 terrain 里已有的） */
    const seen = new Set(shapes.filter(s => s.type === 'rect').map(s => [s.x, s.y, s.w, s.h].join(',')));
    (Array.isArray(scene.obstacles) ? scene.obstacles : []).forEach((o, i) => {
      if (!o || !isFinite(Number(o.x)) || !isFinite(Number(o.y))) return;
      const w = Math.max(0.01, num(o.w, 1)), h = Math.max(0.01, num(o.h, 1));
      const key = [Number(o.x), Number(o.y), w, h].join(',');
      if (seen.has(key)) return;
      seen.add(key);
      shapes.push({ type: 'rect', x: Number(o.x), y: Number(o.y), w: w, h: h, block: true, difficult: false, id: 'legacy-' + i });
    });
    const bounds = shapes.length ? {
      x1: Math.min.apply(null, shapes.map(boundsOf).map(b => b.x1)),
      y1: Math.min.apply(null, shapes.map(boundsOf).map(b => b.y1)),
      x2: Math.max.apply(null, shapes.map(boundsOf).map(b => b.x2)),
      y2: Math.max.apply(null, shapes.map(boundsOf).map(b => b.y2))
    } : { x1: 0, y1: 0, x2: width, y2: height };
    return { width: width, height: height, shapes: shapes, bounds: bounds };
  }

  function boundsOf(s) {
    if (s.type === 'rect') return { x1: s.x, y1: s.y, x2: s.x + s.w, y2: s.y + s.h };
    if (s.type === 'circle') return { x1: s.cx - s.r, y1: s.cy - s.r, x2: s.cx + s.r, y2: s.cy + s.r };
    const xs = s.points.map(p => p[0]), ys = s.points.map(p => p[1]);
    return { x1: Math.min.apply(null, xs), y1: Math.min.apply(null, ys), x2: Math.max.apply(null, xs), y2: Math.max.apply(null, ys) };
  }

  function pointInRect(s, x, y) { return x >= s.x - EPS && x <= s.x + s.w + EPS && y >= s.y - EPS && y <= s.y + s.h + EPS; }
  function pointInCircle(s, x, y) { const dx = x - s.cx, dy = y - s.cy; return dx * dx + dy * dy <= s.r * s.r + EPS; }
  function pointInPoly(s, x, y) {
    let inside = false;
    const p = s.points;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const xi = p[i][0], yi = p[i][1], xj = p[j][0], yj = p[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  function pointIn(s, x, y) {
    if (!s) return false;
    if (s.type === 'rect') return pointInRect(s, x, y);
    if (s.type === 'circle') return pointInCircle(s, x, y);
    return pointInPoly(s, x, y);
  }

  function orient(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
  function segSeg(a, b, c, d) {
    const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
    if (o1 * o2 < -EPS && o3 * o4 < -EPS) return true;
    const on = (p, q, r) => Math.abs(orient(p, q, r)) <= EPS && r[0] >= Math.min(p[0], q[0]) - EPS && r[0] <= Math.max(p[0], q[0]) + EPS && r[1] >= Math.min(p[1], q[1]) - EPS && r[1] <= Math.max(p[1], q[1]) + EPS;
    return on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b);
  }
  function segRect(s, a, b) {
    if (pointInRect(s, a[0], a[1]) || pointInRect(s, b[0], b[1])) return true;
    const corners = [[s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h]];
    for (let i = 0; i < 4; i++) if (segSeg(a, b, corners[i], corners[(i + 1) % 4])) return true;
    return false;
  }
  function segCircle(s, a, b) {
    if (pointInCircle(s, a[0], a[1]) || pointInCircle(s, b[0], b[1])) return true;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((s.cx - a[0]) * dx + (s.cy - a[1]) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = a[0] + t * dx, py = a[1] + t * dy;
    const ddx = px - s.cx, ddy = py - s.cy;
    return ddx * ddx + ddy * ddy <= s.r * s.r + EPS;
  }
  function segPoly(s, a, b) {
    if (pointInPoly(s, a[0], a[1]) || pointInPoly(s, b[0], b[1])) return true;
    const p = s.points;
    for (let i = 0; i < p.length; i++) if (segSeg(a, b, p[i], p[(i + 1) % p.length])) return true;
    return false;
  }
  function segmentIntersects(s, a, b) {
    if (!s) return false;
    if (s.type === 'rect') return segRect(s, a, b);
    if (s.type === 'circle') return segCircle(s, a, b);
    return segPoly(s, a, b);
  }

  function blockedAt(compiled, x, y) {
    if (!compiled || !compiled.shapes) return false;
    return compiled.shapes.some(s => s.block && pointIn(s, x, y));
  }
  function difficultAt(compiled, x, y) {
    if (!compiled || !compiled.shapes) return false;
    return compiled.shapes.some(s => s.difficult && pointIn(s, x, y));
  }
  function segmentBlocked(compiled, a, b) {
    if (!compiled || !compiled.shapes) return false;
    return compiled.shapes.some(s => s.block && segmentIntersects(s, a, b));
  }
  /** 旧渲染兼容：只返回矩形（圆/多边形由 W8-03 的 SVG 层画；不要拿包围盒冒充） */
  function toObstacles(compiled) {
    return (compiled && compiled.shapes ? compiled.shapes : []).filter(s => s.type === 'rect').map(s => ({ x: s.x, y: s.y, w: s.w, h: s.h }));
  }

  /** W8-03：纯 SVG 字符串（不碰 DOM）。cell=世界像素/格；矩形交给旧 obstacle div，SVG 只画圆/多边形/调试格。 */
  function svg(scene, opts) {
    opts = opts || {};
    const cell = Number(opts.cell) > 0 ? Number(opts.cell) : 1;
    const c = compile(scene);
    const shapes = c.shapes.filter(s => s.type !== 'rect');
    const debug = scene && scene.debugTerrain === true;
    if (!shapes.length && !debug) return '';
    const w = c.width * cell, h = c.height * cell;
    const parts = [];
    shapes.forEach(s => {
      const cls = 'terrain-shape ' + (s.block ? 'block' : 'pass') + (s.difficult ? ' difficult' : '');
      if (s.type === 'circle') {
        parts.push('<circle class="' + cls + '" cx="' + (s.cx * cell) + '" cy="' + (s.cy * cell) + '" r="' + (s.r * cell) + '"/>');
      } else {
        const pts = s.points.map(p => (p[0] * cell) + ',' + (p[1] * cell)).join(' ');
        parts.push('<polygon class="' + cls + '" points="' + pts + '"/>');
      }
    });
    if (debug) {
      const lines = [];
      for (let x = 0; x <= c.width; x++) lines.push('<line x1="' + (x * cell) + '" y1="0" x2="' + (x * cell) + '" y2="' + h + '"/>');
      for (let y = 0; y <= c.height; y++) lines.push('<line x1="0" y1="' + (y * cell) + '" x2="' + w + '" y2="' + (y * cell) + '"/>');
      parts.push('<g class="terrain-debug">' + lines.join('') + '</g>');
    }
    return '<svg class="terrain-svg" viewBox="0 0 ' + w + ' ' + h + '" width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true">' + parts.join('') + '</svg>';
  }

  /* ---------------- W8-05：程序化生成 5 预设 + 种子（纯确定性，零 Math.random） ---------------- */
  function hash32(s) {
    const str = String(s == null ? '' : s);
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rngOf(seed) {
    let a = hash32(seed) || 0x9e3779b9;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const PRESETS = ['open', 'pillars', 'cave', 'ruins', 'forest'];
  function generate(preset, seed, opts) {
    preset = String(preset || 'open');
    if (PRESETS.indexOf(preset) < 0) throw new Error('未知地形预设：' + preset);
    opts = opts || {};
    const W = Math.max(8, Math.round(num(opts.gridWidth, 14)));
    const H = Math.max(6, Math.round(num(opts.gridHeight, 9)));
    const r = rngOf(String(seed == null ? '0' : seed) + '|' + preset + '|' + W + 'x' + H);
    const range = (a, b) => a + r() * (b - a);
    const int = (a, b) => Math.floor(range(a, b + 1));
    const m = 2.2;                        // 出生环：左右各留 ~2 格，怪不会卡墙
    const terrain = [];
    const add = (s) => { s.id = preset + '-' + terrain.length; terrain.push(s); };
    if (preset === 'open') {
      const n = int(1, 2);
      for (let i = 0; i < n; i++) add({ type: 'circle', cx: range(m + 2, W - m - 2), cy: range(m, H - m), r: range(0.8, 1.5), block: false, difficult: true });
    } else if (preset === 'pillars') {
      const n = int(5, 8);
      for (let i = 0; i < n; i++) {
        add({ type: 'circle', cx: range(m + 1, W - m - 1), cy: range(m, H - m), r: range(0.55, 1.05), block: true });
      }
    } else if (preset === 'cave') {
      const n = int(3, 5);
      for (let i = 0; i < n; i++) {
        const cx = range(m + 1.5, W - m - 1.5), cy = range(m, H - m), rr = range(1.2, 2.0);
        const k = int(5, 7);
        const pts = [];
        for (let j = 0; j < k; j++) {
          const a = j * Math.PI * 2 / k + range(-0.22, 0.22);
          const rad = rr * range(0.75, 1.15);
          pts.push([+ (cx + Math.cos(a) * rad).toFixed(3), + (cy + Math.sin(a) * rad).toFixed(3)]);
        }
        add({ type: 'poly', points: pts, block: true, difficult: i === 0 });
      }
    } else if (preset === 'ruins') {
      const n = int(8, 12);
      for (let i = 0; i < n; i++) {
        add({ type: 'rect', x: range(m, W - m - 2), y: range(m, H - m - 2), w: range(0.5, 1.4), h: range(0.5, 1.4), block: true });
      }
      add({ type: 'rect', x: range(m, W - m - 3), y: range(m, H - m - 2), w: range(1.5, 2.5), h: range(1.0, 2.0), block: false, difficult: true });
    } else if (preset === 'forest') {
      const n = int(5, 9);
      for (let i = 0; i < n; i++) add({ type: 'circle', cx: range(m + 1, W - m - 1), cy: range(m, H - m), r: range(0.6, 1.2), block: true });
      const d = int(2, 4);
      for (let i = 0; i < d; i++) add({ type: 'circle', cx: range(m + 1, W - m - 1), cy: range(m, H - m), r: range(1.0, 1.8), block: false, difficult: true });
    }
    const scene = { gridWidth: W, gridHeight: H, terrain: terrain, obstacles: [] };
    scene.seed = String(seed == null ? '0' : seed);
    scene.preset = preset;
    return scene;
  }
  /** W8-08 的“安全出生格”辅助：从左/右两翼挑未被 block 的格中心（格坐标），不掷随机。 */
  function safeCells(scene, count, opts) {
    const c = compile(scene);
    opts = opts || {};
    const out = [];
    const n = Math.max(0, Math.round(count || 0));
    for (let i = 0; i < n; i++) {
      const edge = i % 2 ? 'right' : 'left';
      let found = null;
      for (let ring = 1; ring < Math.max(c.width, c.height); ring++) {
        for (let y = 1; y < c.height - 1; y++) {
          const gx = edge === 'left' ? ring : c.width - 1 - ring;
          if (gx <= 0 || gx >= c.width - 1) continue;
          if (!blockedAt(c, gx + 0.5, y + 0.5)) { found = { gx: gx, gy: y }; break; }
        }
        if (found) break;
      }
      if (found) out.push(found);
    }
    return out;
  }

  return { compile, pointIn, segmentIntersects, blockedAt, difficultAt, segmentBlocked, toObstacles, boundsOf, svg, generate, presets: () => PRESETS.slice(), safeCells };
})();
