/* ==== renderer.js · 软件 3D 骰台（Canvas 2D） · 2026-11-15 ====
   没有 WebGL、没有贴图、没有依赖：多边形画家算法 + 平面着色 + 透视字号。
   每个面按"面内基底"做仿射变换再画数字，所以数字会跟着透视缩短（不是贴一张图）。
   三种骰子材质（骨白/曜石/青玉）只换颜色，不换几何。
   ============================================================== */
var OD = window.OD || (window.OD = {});
OD.dice3d = OD.dice3d || {};

(function () {
  'use strict';

  var M = OD.dice3d.math;
  var V = M.V, Q = M.Q;

  var PALETTES = {
    bone: {
      name: '骨白',
      base: [235, 225, 202], ink: '#7c1f2a', inkHi: 'rgba(255,255,255,.55)',
      edge: [122, 104, 74], rim: [255, 250, 236], feltIn: '#2b1414', feltOut: '#140a0a',
      accent: '#e2b96a'
    },
    obsidian: {
      name: '曜石',
      base: [44, 46, 55], ink: '#d9b263', inkHi: 'rgba(255,226,170,.28)',
      edge: [12, 13, 18], rim: [128, 136, 158], feltIn: '#161a22', feltOut: '#080a0e',
      accent: '#c9a15a'
    },
    jade: {
      name: '青玉',
      base: [92, 116, 100], ink: '#efe6cf', inkHi: 'rgba(255,255,255,.4)',
      edge: [34, 54, 44], rim: [186, 212, 192], feltIn: '#101b18', feltOut: '#060c0a',
      accent: '#9fc3a8'
    }
  };

  var LIGHT = V.norm({ x: -0.42, y: 0.92, z: 0.38 });

  function clampByte(v) { return v < 0 ? 0 : (v > 255 ? 255 : Math.round(v)); }
  function rgb(c) { return 'rgb(' + clampByte(c[0]) + ',' + clampByte(c[1]) + ',' + clampByte(c[2]) + ')'; }
  function scaleColor(base, k) { return [base[0] * k, base[1] * k, base[2] * k]; }

  /** 桌面织物颗粒：一次性画进离屏画布，之后当 pattern 用 */
  function makeGrain(size) {
    var c = document.createElement('canvas');
    c.width = c.height = size || 160;
    var g = c.getContext('2d');
    var i;
    for (i = 0; i < 5200; i++) {
      var x = Math.random() * c.width, y = Math.random() * c.height;
      var a = Math.random() * 0.05;
      g.fillStyle = (Math.random() < 0.5 ? 'rgba(255,255,255,' : 'rgba(0,0,0,') + a + ')';
      g.fillRect(x, y, 1.4, 1.4);
    }
    // 织物经纬：细横纹 + 细竖纹（平铺后是很淡的布纹）
    for (i = 0; i < c.height; i += 4) {
      g.fillStyle = 'rgba(0,0,0,.035)';
      g.fillRect(0, i, c.width, 1);
    }
    for (i = 0; i < c.width; i += 4) {
      g.fillStyle = 'rgba(255,255,255,.022)';
      g.fillRect(i, 0, 1, c.height);
    }
    // 几道更暗的纹理线，像皮革上的磨痕
    for (i = 0; i < 26; i++) {
      g.strokeStyle = 'rgba(0,0,0,' + (0.02 + Math.random() * 0.03) + ')';
      g.lineWidth = 0.8 + Math.random() * 2;
      g.beginPath();
      var y0 = Math.random() * c.height;
      g.moveTo(0, y0);
      g.bezierCurveTo(c.width * 0.3, y0 + (Math.random() - 0.5) * 20, c.width * 0.7, y0 + (Math.random() - 0.5) * 20, c.width, y0 + (Math.random() - 0.5) * 10);
      g.stroke();
    }
    return c;
  }

  function createScene(canvas, opts) {
    opts = opts || {};
    var ctx = canvas.getContext('2d');
    var scene = {
      canvas: canvas,
      ctx: ctx,
      W: 10, H: 10, dpr: 1,
      feltRadius: opts.feltRadius || 250,
      cam: null,
      finish: opts.finish || 'bone',
      grain: null,
      palette: PALETTES[opts.finish || 'bone']
    };
    var grainCanvas = makeGrain(160);
    scene.grain = ctx.createPattern(grainCanvas, 'repeat');

    scene.setFinish = function (name) {
      scene.finish = PALETTES[name] ? name : 'bone';
      scene.palette = PALETTES[scene.finish];
    };

    scene.resize = function () {
      var rect = canvas.getBoundingClientRect();
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      var w = Math.max(280, Math.round(rect.width));
      var h = Math.max(240, Math.round(rect.height));
      if (scene.W === w && scene.H === h && scene.dpr === dpr) return false;
      scene.W = w; scene.H = h; scene.dpr = dpr;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      scene.updateCamera();
      return true;
    };

    scene.updateCamera = function () {
      var H = scene.H;
      // 视场角随画布高度微调：竖屏时退远一点，骰子不顶到边
      var camY = Math.max(430, H * 0.82);
      var camZ = Math.max(420, H * 0.66);
      scene.cam = M.makeCamera({
        eye: { x: 0, y: camY, z: camZ },
        target: { x: 0, y: 6, z: -10 },
        up: { x: 0, y: 1, z: 0 },
        fovY: 0.56
      });
      scene.focal = M.focalOf(scene.cam, H);
      scene.camY = camY; scene.camZ = camZ;
    };

    scene.project = function (p) { return M.project(scene.cam, p, scene.W, scene.H, scene.focal); };

    /** 世界点 → 屏幕坐标（给 DOM/FX 用） */
    scene.screenOf = function (p) {
      var q = scene.project(p);
      return q.ok ? { x: q.x, y: q.y } : null;
    };

    scene.projectCircle = function (radius, y, segments) {
      var n = segments || 72, out = [];
      for (var i = 0; i < n; i++) {
        var a = i / n * Math.PI * 2;
        var p = scene.project({ x: Math.cos(a) * radius, y: y || 0, z: Math.sin(a) * radius });
        if (!p.ok) return null;
        out.push(p);
      }
      return out;
    };

    scene.draw = function (state) {
      var W = scene.W, H = scene.H, dpr = scene.dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      drawBackdrop(scene, state);
      drawFelt(scene);
      drawShadows(scene, state);
      drawFx(scene, state);
      drawDice(scene, state);
    };

    return scene;
  }

  function drawBackdrop(scene, state) {
    var ctx = scene.ctx, W = scene.W, H = scene.H;
    var pal = scene.palette;
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0e0c0b');
    g.addColorStop(0.55, '#0a0908');
    g.addColorStop(1, '#060505');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // 桌沿外的一圈暖光（很淡，给深色背景一点层次）
    var rg = ctx.createRadialGradient(W * 0.5, H * 0.42, Math.min(W, H) * 0.1, W * 0.5, H * 0.42, Math.max(W, H) * 0.75);
    rg.addColorStop(0, 'rgba(120,84,48,0.10)');
    rg.addColorStop(0.55, 'rgba(60,40,24,0.04)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);
  }

  function drawFelt(scene) {
    var ctx = scene.ctx, pal = scene.palette;
    var pts = scene.projectCircle(scene.feltRadius, 0, 96);
    if (!pts) return;
    var cx = 0, cy = 0;
    pts.forEach(function (p) { cx += p.x; cy += p.y; });
    cx /= pts.length; cy /= pts.length;

    ctx.save();
    ctx.beginPath();
    pts.forEach(function (p, i) { i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
    ctx.closePath();
    ctx.save();
    ctx.clip();

    // 织物底色：中心略亮，边缘沉下去
    var rMax = 0;
    pts.forEach(function (p) { rMax = Math.max(rMax, Math.hypot(p.x - cx, p.y - cy)); });
    var g = ctx.createRadialGradient(cx, cy, rMax * 0.05, cx, cy, rMax * 1.02);
    g.addColorStop(0, pal.feltIn);
    g.addColorStop(0.62, pal.feltIn);
    g.addColorStop(1, pal.feltOut);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, scene.W, scene.H);

    // 颗粒
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = scene.grain;
    ctx.fillRect(0, 0, scene.W, scene.H);
    ctx.globalAlpha = 1;

    // 桌面中心的一束光（像头顶吊灯）
    var lg = ctx.createRadialGradient(cx, cy - rMax * 0.25, 8, cx, cy, rMax * 0.95);
    lg.addColorStop(0, 'rgba(255,220,170,0.12)');
    lg.addColorStop(0.5, 'rgba(255,190,130,0.03)');
    lg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(0, 0, scene.W, scene.H);

    // 中央蚀刻：一枚平躺的 d20 线稿（很淡，只做"桌面有东西"的暗示）
    drawInlay(scene, cx, cy);

    // 边缘压暗
    var vg = ctx.createRadialGradient(cx, cy, rMax * 0.55, cx, cy, rMax * 1.05);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, scene.W, scene.H);
    ctx.restore();

    // 黄铜包边：外沿 + 内沿 + 高光
    var brass = ['#3c2f1c', '#8a6a35', '#d6b473', '#6d5429', '#2a2113'];
    var grad = ctx.createLinearGradient(cx - rMax, cy - rMax, cx + rMax, cy + rMax);
    grad.addColorStop(0, brass[2]);
    grad.addColorStop(0.28, brass[1]);
    grad.addColorStop(0.55, brass[3]);
    grad.addColorStop(1, brass[4]);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(0,0,0,.55)';
    ctx.lineWidth = 7;
    strokePoly(ctx, pts);
    ctx.strokeStyle = grad;
    ctx.lineWidth = 3.2;
    strokePoly(ctx, pts);
    ctx.strokeStyle = 'rgba(255,236,190,.22)';
    ctx.lineWidth = 0.9;
    strokePoly(ctx, pts, -1.6);
    ctx.restore();
  }

  /** 桌面水印：一枚平躺 d20 的剪影（双线蚀刻）+ 细内环 */
  function drawInlay(scene, cx, cy) {
    var ctx = scene.ctx;
    var solid = OD.dice3d.solids.build('d20');
    var R = scene.feltRadius * 0.52;
    var pts = [];
    solid.verts.forEach(function (v) {
      var p = scene.project({ x: v.x * R, y: 0.4, z: v.z * R });
      if (p.ok) pts.push(p);
    });
    var hull = convexHull(pts);
    if (hull.length < 3) return;
    var gx = 0, gy = 0;
    hull.forEach(function (p) { gx += p.x; gy += p.y; });
    gx /= hull.length; gy /= hull.length;

    ctx.save();
    // 极淡的填充：像桌面被压出一块暗色
    ctx.beginPath();
    hull.forEach(function (p, i) { i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
    ctx.closePath();
    var fg = ctx.createLinearGradient(0, gy - 120, 0, gy + 120);
    fg.addColorStop(0, 'rgba(201,161,90,.045)');
    fg.addColorStop(1, 'rgba(0,0,0,.16)');
    ctx.fillStyle = fg;
    ctx.fill();

    ctx.strokeStyle = 'rgba(201,161,90,.13)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.beginPath();
    hull.forEach(function (p, i) {
      var x = gx + (p.x - gx) * 0.945, y = gy + (p.y - gy) * 0.945;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.closePath();
    ctx.strokeStyle = 'rgba(201,161,90,.06)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.restore();
  }

  /** 2D 凸包（单调链） */
  function convexHull(points) {
    var p = points.slice().sort(function (a, b) { return a.x - b.x || a.y - b.y; });
    if (p.length < 3) return p;
    var cross = function (o, a, b) { return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x); };
    var lower = [];
    p.forEach(function (pt) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pt) <= 0) lower.pop();
      lower.push(pt);
    });
    var upper = [];
    for (var i = p.length - 1; i >= 0; i--) {
      var q = p[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
      upper.push(q);
    }
    upper.pop(); lower.pop();
    return lower.concat(upper);
  }

  function strokePoly(ctx, pts, offset) {
    ctx.beginPath();
    pts.forEach(function (p, i) {
      var x = p.x, y = p.y;
      if (offset) {
        // 沿"从中心向外"的法线偏移，画内圈高光
        var cx = 0, cy = 0;
        pts.forEach(function (q) { cx += q.x; cy += q.y; });
        cx /= pts.length; cy /= pts.length;
        var dx = x - cx, dy = y - cy, len = Math.hypot(dx, dy) || 1;
        x += dx / len * offset; y += dy / len * offset;
      }
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.closePath();
    ctx.stroke();
  }

  function drawShadows(scene, state) {
    var ctx = scene.ctx;
    var sim = state.sim;
    if (!sim) return;
    sim.dice.forEach(function (die) {
      var pos = die.pos;
      var h = Math.max(0, pos.y - die.restY);
      var k = Math.min(1, h / 320);
      var rad = die.scale * (0.92 + k * 0.55);
      var a = 0.50 * (1 - k * 0.85) * (die.dimmed ? 0.55 : 1);
      var c = scene.screenOf({ x: pos.x + 3, y: 0.5, z: pos.z + 2 });
      if (!c) return;
      // 投影椭圆：把桌面上的圆压成椭圆，长短轴由相机俯角决定
      var pt = scene.screenOf({ x: pos.x + rad, y: 0.5, z: pos.z });
      var pb = scene.screenOf({ x: pos.x, y: 0.5, z: pos.z + rad });
      if (!pt || !pb) return;
      var rx = Math.abs(pt.x - c.x) || rad;
      var ry = Math.abs(pb.y - c.y) || rad * 0.5;
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.scale(1, Math.max(0.28, ry / rx));
      // 注意：径向渐变必须建在**变换后**的 (0,0)，否则中心会被平移两次（影子会跑到画面外）
      var g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      g.addColorStop(0, 'rgba(0,0,0,' + a.toFixed(3) + ')');
      g.addColorStop(0.42, 'rgba(0,0,0,' + (a * 0.78).toFixed(3) + ')');
      g.addColorStop(0.78, 'rgba(0,0,0,' + (a * 0.28).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fillStyle = g;
      ctx.fill();
      // 贴地核心（让骰子"坐"在桌面上而不是飘着）
      ctx.beginPath();
      ctx.arc(0, 0, rx * (0.52 + k * 0.3), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,' + (0.26 * (1 - k) * (1 - k)).toFixed(3) + ')';
      ctx.fill();
      ctx.restore();
    });
  }

  function drawDice(scene, state) {
    var sim = state.sim;
    if (!sim) return;
    var list = sim.dice.filter(function (d) { return sim.time >= d.spawnedAt - 0.0001; });
    var eye = scene.cam.eye;
    list.forEach(function (d) { d.__depth = M.depthOf(scene.cam, d.pos); });
    list.sort(function (a, b) { return b.__depth - a.__depth; });
    list.forEach(function (d) { drawDie(scene, d, state); });
  }

  function drawDie(scene, die, state) {
    var ctx = scene.ctx;
    var solid = die.solid;
    var pal = scene.palette;
    var quat = die.quat, pos = die.pos, scale = die.scale;
    var eye = scene.cam.eye;

    var visible = [];
    for (var i = 0; i < solid.faces.length; i++) {
      var f = solid.faces[i];
      var nW = Q.rotate(quat, f.normal);
      var cW = V.add(pos, V.mul(Q.rotate(quat, f.centroid), scale));
      var toEye = V.norm(V.sub(eye, cW));
      var facing = V.dot(nW, toEye);
      if (facing <= 0.045) continue;
      var pts = [], ok = true, depth = 0;
      for (var k = 0; k < f.idx.length; k++) {
        var p = scene.project(V.add(pos, V.mul(Q.rotate(quat, solid.verts[f.idx[k]]), scale)));
        if (!p.ok) { ok = false; break; }
        pts.push(p); depth += p.depth;
      }
      if (!ok) continue;
      visible.push({ f: f, n: nW, c: cW, facing: facing, pts: pts, depth: depth / pts.length });
    }
    visible.sort(function (a, b) { return b.depth - a.depth; });

    ctx.save();
    if (die.dimmed) ctx.globalAlpha = 0.5;

    visible.forEach(function (v) {
      var f = v.f;
      var shade = 0.47 + 0.61 * Math.max(0, V.dot(v.n, LIGHT));
      // 镜面感：观察方向与光照方向的半程向量
      var half = V.norm(V.add(LIGHT, V.norm(V.sub(eye, v.c))));
      var spec = Math.pow(Math.max(0, V.dot(v.n, half)), 34) * 0.16;
      var rim = Math.pow(1 - Math.min(1, v.facing), 4) * 0.12;
      var col = scaleColor(pal.base, Math.min(1.35, shade));
      var c0 = [col[0] + spec * 255 + rim * 90, col[1] + spec * 255 + rim * 90, col[2] + spec * 255 + rim * 100];

      var ys = v.pts.map(function (p) { return p.y; });
      var y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
      var g = ctx.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, rgb(scaleColor(c0, 1.05)));
      g.addColorStop(1, rgb(scaleColor(c0, 0.87)));

      ctx.beginPath();
      v.pts.forEach(function (p, idx) { idx ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
      ctx.closePath();
      ctx.fillStyle = g;
      ctx.fill();

      // 棱：暗线 + 内侧软倒角 + 一点高光
      ctx.strokeStyle = 'rgba(' + pal.edge[0] + ',' + pal.edge[1] + ',' + pal.edge[2] + ',0.72)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = 'rgba(' + pal.edge[0] + ',' + pal.edge[1] + ',' + pal.edge[2] + ',0.20)';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.restore();
      if (v.facing > 0.35) {
        ctx.strokeStyle = 'rgba(255,255,255,' + (0.04 + v.facing * 0.05).toFixed(3) + ')';
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }

      drawFaceInk(scene, die, v, pal);
    });
    ctx.restore();
  }

  /** 面上的字/点：先做面内仿射，再画 */
  function drawFaceInk(scene, die, v, pal) {
    var ctx = scene.ctx;
    var f = v.f;
    if (v.facing < 0.26) return;   // 太斜的面数字会被裁掉，宁可不画
    var area = polyArea(v.pts);
    if (area < 70) return;
    if (die.solid.pip) { drawPips(scene, die, v, pal); return; }
    if (die.solid.readMode === 'bottomFace') { drawCornerLabels(scene, die, v, pal); return; }
    drawNumeral(scene, die, v, pal);
  }

  function polyArea(pts) {
    var a = 0;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], q = pts[(i + 1) % pts.length];
      a += p.x * q.y - q.x * p.y;
    }
    return Math.abs(a) / 2;
  }

  /** 面内坐标 → 屏幕的仿射（含透视）：x 轴 rightW、y 轴朝下 */
  function affine(scene, cW, rightW, upW, scale) {
    var e = 0.05;
    var rx = V.mul(rightW, (scale || 1) * e);
    var uy = V.mul(upW, -(scale || 1) * e);
    var p0 = scene.project(cW);
    var px = scene.project(V.add(cW, rx));
    var py = scene.project(V.add(cW, uy));
    if (!p0.ok || !px.ok || !py.ok) return null;
    return {
      a: (px.x - p0.x) / e, b: (px.y - p0.y) / e,
      c: (py.x - p0.x) / e, d: (py.y - p0.y) / e,
      e: p0.x, f: p0.y,
      det: (px.x - p0.x) * (py.y - p0.y) - (px.y - p0.y) * (py.x - p0.x)
    };
  }

  /** 数字要"看着正"：面越接近水平，越用相机上方向；越竖直，越用世界上方向 */
  function textUp(nW) {
    var worldUp = { x: 0, y: 1, z: 0 };
    var wUp = V.projectOnPlane(worldUp, nW);
    var cUp = V.projectOnPlane(sceneCamUp, nW);
    if (V.len(cUp) < 1e-4) cUp = V.projectOnPlane({ x: 0, y: 0, z: -1 }, nW);
    var k = M.smoothstep(0.62, 0.985, Math.abs(V.dot(nW, worldUp)));
    var dir = V.add(V.mul(wUp, 1 - k), V.mul(cUp, k));
    if (V.len(dir) < 1e-4) dir = cUp;
    return V.norm(dir);
  }
  var sceneCamUp = { x: 0, y: 1, z: 0 };   // 由 draw 前更新

  function drawNumeral(scene, die, v, pal) {
    var ctx = scene.ctx;
    var f = v.f;
    var label = die.labelOf ? die.labelOf(f) : f.label;
    if (label == null || label === '') return;
    var up = textUp(v.n);
    var right = V.cross(up, v.n);
    var af = affine(scene, v.c, right, up, die.scale);
    if (!af || af.det <= 0) return;
    var fs = f.incircle * (String(label).length > 1 ? 0.94 : 1.36) * (0.84 + 0.16 * Math.min(1, v.facing * 2));
    if (die.solid.kind === 'd10') fs *= 0.9;
    ctx.save();
    clipPoly(ctx, v.pts);
    ctx.transform(af.a, af.b, af.c, af.d, af.e, af.f);
    ctx.font = '700 ' + fs.toFixed(3) + 'px "Palatino Linotype","Book Antiqua",Georgia,serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    var maxW = f.incircle * 1.62;
    ctx.fillStyle = pal.inkHi;
    ctx.fillText(String(label), fs * 0.035, fs * 0.05, maxW);
    ctx.fillStyle = pal.ink;
    ctx.fillText(String(label), 0, 0, maxW);
    ctx.restore();
  }

  function drawCornerLabels(scene, die, v, pal) {
    var ctx = scene.ctx;
    var f = v.f;
    if (!f.cornerLabels) return;
    var solid = die.solid;
    f.cornerLabels.forEach(function (cl) {
      var vert = solid.verts[cl.vertex];
      var dirLocal = V.projectOnPlane(V.norm(V.sub(vert, f.centroid)), f.normal);
      var upW = Q.rotate(die.quat, V.norm(dirLocal));
      var right = V.cross(upW, v.n);
      var cWorld = V.add(die.pos, V.mul(Q.rotate(die.quat, V.add(f.centroid, V.mul(V.norm(dirLocal), f.radius * 0.58))), die.scale));
      var af = affine(scene, cWorld, right, upW, die.scale);
      if (!af || af.det <= 0) return;
      ctx.save();
      clipPoly(ctx, v.pts);
      ctx.transform(af.a, af.b, af.c, af.d, af.e, af.f);
      var fs = f.incircle * 0.52;
      ctx.font = '700 ' + fs.toFixed(3) + 'px "Palatino Linotype","Book Antiqua",Georgia,serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = pal.inkHi;
      ctx.fillText(String(cl.value), fs * 0.05, fs * 0.07);
      ctx.fillStyle = pal.ink;
      ctx.fillText(String(cl.value), 0, 0);
      ctx.restore();
    });
  }

  function drawPips(scene, die, v, pal) {
    var ctx = scene.ctx;
    var f = v.f;
    if (!f.pips) return;
    var upW = Q.rotate(die.quat, f.pipW || f.basisW);
    var rightW = Q.rotate(die.quat, f.pipU || f.basisU);
    var af = affine(scene, v.c, rightW, upW, die.scale);
    if (!af || af.det <= 0) return;
    ctx.save();
    clipPoly(ctx, v.pts);
    ctx.transform(af.a, af.b, af.c, af.d, af.e, af.f);
    var unit = f.incircle;
    var r = unit * 0.115;
    f.pips.forEach(function (p) {
      var x = p[0] * unit, y = -p[1] * unit;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = pal.ink;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x - r * 0.18, y - r * 0.22, r * 0.62, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,.10)';
      ctx.fill();
    });
    ctx.restore();
  }

  function clipPoly(ctx, pts) {
    ctx.beginPath();
    pts.forEach(function (p, i) { i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
    ctx.closePath();
    ctx.clip();
  }

  function drawFx(scene, state) {
    var ctx = scene.ctx;
    var fx = state.fx || [];
    fx.forEach(function (e) {
      if (e.type === 'ring') {
        var pts = scene.projectCircle(e.radius, 0.6, 48);
        if (!pts) return;
        ctx.beginPath();
        pts.forEach(function (p, i) { i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
        ctx.closePath();
        ctx.strokeStyle = 'rgba(226,185,106,' + e.alpha.toFixed(3) + ')';
        ctx.lineWidth = e.width;
        ctx.stroke();
      } else if (e.type === 'spark') {
        var p = scene.project(e.pos);
        if (!p.ok) return;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.6, e.size), 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(232,192,116,' + e.alpha.toFixed(3) + ')';
        ctx.fill();
      }
    });
  }

  // 相机上方向每帧同步（textUp 用）

  function attachCameraUp(scene) {
    var draw = scene.draw;
    scene.draw = function (state) {
      sceneCamUp = scene.cam.up;
      draw(state);
    };
  }

  OD.dice3d.renderer = {
    PALETTES: PALETTES,
    createScene: function (canvas, opts) {
      var s = createScene(canvas, opts);
      attachCameraUp(s);
      return s;
    },
    polyArea: polyArea
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = OD.dice3d.renderer;
})();