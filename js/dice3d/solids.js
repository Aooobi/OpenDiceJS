/* ==== solids.js · 七种骰子的多面体几何 · 2026-11-15 ====
   这一步只做"形状与面值"，不做渲染、不碰 DOM——单测可以逐条验：
   · 面的顶点数 / 欧拉公式 / 面法线朝外 / 面内顶点共面
   · d6 对面点数和 = 7、d8 = 9、d12 = 13、d20 = 21（真骰子口径）
   · d4 的"读法"：四面体只能以**面**着地 ⇒ 结果 = 朝下那面，
     所以每个面在**顶点**旁刻三个数字（顶点对跖面的值）——掷完顶端三个数字一致。
   d10（五角梯形面体）用"正五角反棱柱的极对偶"生成：保证面共面、面数 10、顶点 12，
   高度比另给了个手调系数（0.82R）——均匀反棱柱的对偶太尖，不像真骰子。
   ============================================================== */
var OD = window.OD || (window.OD = {});
OD.dice3d = OD.dice3d || {};

(function () {
  'use strict';

  var M = OD.dice3d.math;
  var V = M.V;

  var PHI = (1 + Math.sqrt(5)) / 2;

  /** Newell 法：多边形法线（顶点顺序必须是环序） */
  function polygonNormal(pts) {
    var nx = 0, ny = 0, nz = 0;
    for (var i = 0; i < pts.length; i++) {
      var a = pts[i], b = pts[(i + 1) % pts.length];
      nx += (a.y - b.y) * (a.z + b.z);
      ny += (a.z - b.z) * (a.x + b.x);
      nz += (a.x - b.x) * (a.y + b.y);
    }
    return V.norm({ x: nx, y: ny, z: nz });
  }

  function centroidOf(pts) {
    var s = { x: 0, y: 0, z: 0 };
    for (var i = 0; i < pts.length; i++) { s.x += pts[i].x; s.y += pts[i].y; s.z += pts[i].z; }
    return V.mul(s, 1 / pts.length);
  }

  function distToLine(p, a, b) {
    var ab = V.sub(b, a), ap = V.sub(p, a);
    var t = V.dot(ap, ab) / Math.max(1e-12, V.dot(ab, ab));
    var proj = V.add(a, V.mul(ab, t));
    return V.dist(p, proj);
  }

  /**
   * 把一组顶点索引整理成一张"规整"的面：
   * ① 先取"中心→面质心"当外法线（凸体且中心在原点，一定朝外）
   * ② 用它建面内基底、按角度排序（顶点索引的原始顺序不保证是环序）
   * ③ 再用 Newell 法校正一次，记录质心 / 内切圆半径 / 面内基底
   */
  function makeFace(allVerts, idx, solidCenter) {
    var pts = idx.map(function (i) { return allVerts[i]; });
    var c = centroidOf(pts);
    var outward = V.norm(V.sub(c, solidCenter));
    if (V.len(outward) < 1e-9) outward = { x: 0, y: 1, z: 0 };

    var helper = Math.abs(outward.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    var u0 = V.norm(V.cross(helper, outward));
    var w0 = V.norm(V.cross(outward, u0));
    var sorted = pts.map(function (p) {
      var d = V.sub(p, c);
      return { p: p, a: Math.atan2(V.dot(d, w0), V.dot(d, u0)) };
    }).sort(function (x, y) { return x.a - y.a; }).map(function (o) { return o.p; });

    var n = polygonNormal(sorted);
    if (V.dot(n, outward) < 0) { sorted.reverse(); n = V.neg(n); }

    var sortedIdx = sorted.map(function (p) { return allVerts.indexOf(p); });
    var basisU = V.norm(V.sub(sorted[0], c));
    var basisW = V.norm(V.cross(n, basisU));
    var incircle = Infinity, radius = 0, planeDev = 0;
    for (var i = 0; i < sorted.length; i++) {
      incircle = Math.min(incircle, distToLine(c, sorted[i], sorted[(i + 1) % sorted.length]));
      radius = Math.max(radius, V.dist(c, sorted[i]));
      planeDev = Math.max(planeDev, Math.abs(V.dot(V.sub(sorted[i], c), n)));
    }
    return {
      idx: sortedIdx, normal: n, centroid: c,
      basisU: basisU, basisW: basisW,
      incircle: incircle, radius: radius, planeDev: planeDev, edges: sorted.length
    };
  }

  /** 用"面法线方向"挑出每个面的顶点（法线 = 对偶多面体的顶点方向） */
  function facesFromNormals(verts, normals, expectN, center) {
    return normals.map(function (n0) {
      var n = V.norm(n0);
      var max = -Infinity;
      var i;
      for (i = 0; i < verts.length; i++) max = Math.max(max, V.dot(verts[i], n));
      var idx = [];
      for (i = 0; i < verts.length; i++) if (V.dot(verts[i], n) > max - 1e-6) idx.push(i);
      if (idx.length !== expectN) {
        throw new Error('面顶点数不对：期望 ' + expectN + '，实际 ' + idx.length);
      }
      return makeFace(verts, idx, center);
    });
  }

  /** 正三角面多面体：互相等边且边长取最小的三顶点就是一张面（d20 = 20 张） */
  function facesFromTriangles(verts, center) {
    var i, j, k, minD = Infinity;
    for (i = 0; i < verts.length; i++) for (j = i + 1; j < verts.length; j++) {
      minD = Math.min(minD, V.dist(verts[i], verts[j]));
    }
    var out = [];
    for (i = 0; i < verts.length; i++) for (j = i + 1; j < verts.length; j++) for (k = j + 1; k < verts.length; k++) {
      var d1 = V.dist(verts[i], verts[j]), d2 = V.dist(verts[j], verts[k]), d3 = V.dist(verts[i], verts[k]);
      if (d1 < minD * 1.02 && d2 < minD * 1.02 && d3 < minD * 1.02) {
        out.push(makeFace(verts, [i, j, k], center));
      }
    }
    return out;
  }

  function unitize(verts) {
    var maxR = 0;
    verts.forEach(function (v) { maxR = Math.max(maxR, V.len(v)); });
    return verts.map(function (v) { return V.mul(v, 1 / maxR); });
  }

  /**
   * 凸多面体的极对偶（原点在体内）。
   * 对偶顶点 = 面法线 / 面到原点距离；对偶面 = 原顶点所连的面（绕该顶点排序）。
   * 这一步保证产出的面**严格共面**（对偶面的平面就是 x·v = 1）。
   */
  function polarDual(verts, faces) {
    var planes = faces.map(function (f) {
      var pts = f.map(function (i) { return verts[i]; });
      var c = centroidOf(pts);
      var n = polygonNormal(pts);
      if (V.dot(n, c) < 0) n = V.neg(n);
      return { n: n, d: V.dot(n, c) };
    });
    var dVerts = planes.map(function (pl) { return V.mul(pl.n, 1 / Math.max(1e-9, pl.d)); });
    var inc = verts.map(function () { return []; });
    faces.forEach(function (f, fi) { f.forEach(function (vi) { inc[vi].push(fi); }); });
    var dFaces = inc.map(function (list, vi) {
      var nRef = V.norm(verts[vi]);
      var c0 = centroidOf(list.map(function (fi) { return dVerts[fi]; }));
      var u0 = V.norm(V.sub(dVerts[list[0]], V.mul(nRef, V.dot(dVerts[list[0]], nRef))));
      var w0 = V.norm(V.cross(nRef, u0));
      var ordered = list.slice().sort(function (a, b) {
        var da = V.sub(dVerts[a], c0), db = V.sub(dVerts[b], c0);
        return Math.atan2(V.dot(da, w0), V.dot(da, u0)) - Math.atan2(V.dot(db, w0), V.dot(db, u0));
      });
      var nn = polygonNormal(ordered.map(function (fi) { return dVerts[fi]; }));
      if (V.dot(nn, nRef) < 0) ordered.reverse();
      return ordered;
    });
    return { verts: dVerts, faces: dFaces };
  }

  /**
   * 正 n 角反棱柱 → 极对偶 ⇒ n 角梯形面体（n=5 即 d10）。
   * heightRatio = 上下两圈相对半径的高度（0.82 是手调：均匀反棱柱的 0.5 太尖）。
   */
  function trapezohedron(n, heightRatio) {
    var R = 1 / (2 * Math.sin(Math.PI / n));
    var hy = R * (heightRatio || 0.82);
    var verts = [], i, a, b;
    for (i = 0; i < n; i++) {
      a = 2 * Math.PI * i / n;
      verts.push({ x: R * Math.cos(a), y: hy, z: R * Math.sin(a) });
    }
    for (i = 0; i < n; i++) {
      b = 2 * Math.PI * (i + 0.5) / n;
      verts.push({ x: R * Math.cos(b), y: -hy, z: R * Math.sin(b) });
    }
    var faces = [], top = [], bot = [];
    for (i = 0; i < n; i++) top.push(i);
    for (i = n - 1; i >= 0; i--) bot.push(i + n);
    faces.push(top); faces.push(bot);
    for (i = 0; i < n; i++) {
      var i2 = (i + 1) % n;
      faces.push([i, i2, n + i]);
      faces.push([n + i, i2, n + i2]);
    }
    var d = polarDual(verts, faces);
    var maxR = 0;
    d.verts.forEach(function (v) { maxR = Math.max(maxR, V.len(v)); });
    return {
      verts: d.verts.map(function (v) { return V.mul(v, 1 / maxR); }),
      faces: d.faces
    };
  }

  /** 对跖面对配对：保证 d6/d8/d12/d20 的"对面点数和 = N+1" */
  function assignPairedValues(faces, n) {
    var used = new Array(faces.length);
    var k = 0;
    for (var i = 0; i < faces.length; i++) {
      if (used[i]) continue;
      var partner = -1;
      for (var j = i + 1; j < faces.length; j++) {
        if (used[j]) continue;
        if (V.dot(faces[i].normal, faces[j].normal) < -0.999) { partner = j; break; }
      }
      k++;
      faces[i].value = k; used[i] = true;
      if (partner >= 0) { faces[partner].value = n + 1 - k; used[partner] = true; }
    }
    var missing = [];
    faces.forEach(function (f, i) { if (!f.value) missing.push(i); });
    missing.forEach(function (i, j) { faces[i].value = missing.length - j; });
  }

  /** d4：每个顶点旁刻"顶点对跖面"的值（读法见文件头） */
  function assignCornerLabels(verts, faces) {
    var occupy = verts.map(function (_, vi) {
      for (var fi = 0; fi < faces.length; fi++) if (faces[fi].idx.indexOf(vi) < 0) return fi;
      return -1;
    });
    faces.forEach(function (f) {
      f.cornerLabels = f.idx.map(function (vi) {
        return { vertex: vi, value: occupy[vi] >= 0 ? faces[occupy[vi]].value : 0 };
      });
    });
    return occupy;
  }

  /** d6 点数图案（局部坐标：x 右、y 上，单位 = 内切圆半径） */
  function pipDots(value) {
    var k = 0.56;
    var map = {
      1: [[0, 0]],
      2: [[-k, k], [k, -k]],
      3: [[-k, k], [0, 0], [k, -k]],
      4: [[-k, k], [k, k], [-k, -k], [k, -k]],
      5: [[-k, k], [k, k], [0, 0], [-k, -k], [k, -k]],
      6: [[-k, k], [-k, 0], [-k, -k], [k, k], [k, 0], [k, -k]]
    };
    return map[value] || [[0, 0]];
  }

  var cache = {};

  function build(kind) {
    if (cache[kind]) return cache[kind];
    var verts = [], faces = [], readMode = 'top', pip = false;
    var C = { x: 0, y: 0, z: 0 };
    var a, b, c;

    if (kind === 'd4') {
      verts = unitize([
        { x: 1, y: 1, z: 1 }, { x: -1, y: -1, z: 1 },
        { x: -1, y: 1, z: -1 }, { x: 1, y: -1, z: -1 }
      ]);
      faces = [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]].map(function (t) { return makeFace(verts, t, C); });
      faces.sort(function (x, y) { return y.normal.y - x.normal.y; });
      faces.forEach(function (f, i) { f.value = i + 1; });
      assignCornerLabels(verts, faces);
      readMode = 'bottomFace';

    } else if (kind === 'd6') {
      for (c = -1; c <= 1; c += 2) for (b = -1; b <= 1; b += 2) for (a = -1; a <= 1; a += 2) verts.push({ x: a, y: b, z: c });
      verts = unitize(verts);
      faces = facesFromNormals(verts, [
        { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 },
        { x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 },
        { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }
      ], 4, C);
      assignPairedValues(faces, 6);
      pip = true;

    } else if (kind === 'd8') {
      verts = [{ x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }];
      var n8 = [];
      for (a = -1; a <= 1; a += 2) for (b = -1; b <= 1; b += 2) for (c = -1; c <= 1; c += 2) n8.push({ x: a, y: b, z: c });
      faces = facesFromNormals(verts, n8, 3, C);
      assignPairedValues(faces, 8);

    } else if (kind === 'd10') {
      var tr = trapezohedron(5, 0.82);
      verts = tr.verts;
      faces = tr.faces.map(function (f) { return makeFace(verts, f, C); });
      faces.sort(function (x, y) {
        return Math.atan2(x.normal.z, x.normal.x) - Math.atan2(y.normal.z, y.normal.x);
      });
      faces.forEach(function (f, i) { f.value = i + 1; });

    } else if (kind === 'd20') {
      var P2 = PHI;
      var v20 = [], a2, b2;
      for (a2 = -1; a2 <= 1; a2 += 2) for (b2 = -1; b2 <= 1; b2 += 2) {
        v20.push({ x: 0, y: a2, z: b2 * P2 });
        v20.push({ x: a2, y: b2 * P2, z: 0 });
        v20.push({ x: a2 * P2, y: 0, z: b2 });
      }
      verts = unitize(v20);
      faces = facesFromTriangles(verts, C);
      assignPairedValues(faces, 20);

    } else if (kind === 'd12') {
      // 正十二面体 = 正二十面体的极对偶（顺手绕开"二十面体顶点表/面法线表配错朝向"的坑）
      var ico = build('d20');
      var dodeca = polarDual(ico.verts, ico.faces.map(function (f) { return f.idx; }));
      var maxR = 0;
      dodeca.verts.forEach(function (v) { maxR = Math.max(maxR, V.len(v)); });
      verts = dodeca.verts.map(function (v) { return V.mul(v, 1 / maxR); });
      faces = dodeca.faces.map(function (f) { return makeFace(verts, f, C); });
      assignPairedValues(faces, 12);

    } else {
      throw new Error('未知骰型：' + kind);
    }

    faces.forEach(function (f) {
      // 只有 d10 的 10 才显示成 0（真骰口径）；d12/d20 的 10 必须写 10
      f.label = String(kind === 'd10' && f.value === 10 ? 0 : f.value);
      if (pip) {
        f.pips = pipDots(f.value);
        // 点数网格必须与方块的棱平行：用第一条棱当 x 轴（basisU 指向顶点，是 45° 斜的）
        var v0 = verts[f.idx[0]], v1 = verts[f.idx[1]];
        f.pipU = V.norm(V.sub(v1, v0));
        f.pipW = V.norm(V.cross(f.normal, f.pipU));
      }
    });

    var solid = {
      kind: kind,
      sides: parseInt(kind.slice(1), 10),
      verts: verts,
      faces: faces,
      radius: 1,
      readMode: readMode,
      pip: pip
    };
    cache[kind] = solid;
    return solid;
  }

  function forSides(sides) {
    if (sides === 100) return build('d10');
    var k = 'd' + sides;
    if (['d4', 'd6', 'd8', 'd10', 'd12', 'd20'].indexOf(k) < 0) throw new Error('不支持的骰面：d' + sides);
    return build(k);
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  OD.dice3d.solids = {
    build: build,
    forSides: forSides,
    /** d100 的十位骰显示（面值 1..10 ⇒ 00..90） */
    tensLabel: function (v) { return pad2((v - 1) * 10); },
    /** d100 的个位骰显示（面值 1..10 ⇒ 0..9） */
    unitsLabel: function (v) { return String(v - 1); }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = OD.dice3d.solids;
})();