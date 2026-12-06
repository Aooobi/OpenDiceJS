/* ==== math3d.js · 三维数学（向量 / 四元数 / 透视相机） · 2026-11-15 ====
   骰台实验的第一层：**零 DOM、零依赖**，Node 里可直接 require 跑单测。
   约定：
   - 向量是可变对象 {x,y,z}（渲染每帧几十次运算，够用且好读）；
   - 四元数 {x,y,z,w}，右乘语义 q = q1 ⊗ q2 表示"先 q2 后 q1"；
   - 相机朝 +forward 看，depth = dot(p-eye, forward) > 0 为可见。
   ============================================================== */
var OD = window.OD || (window.OD = {});
OD.dice3d = OD.dice3d || {};
OD.dice3d.version = OD.dice3d.version || '2026-11-15.1';

(function () {
  'use strict';

  var V = {
    v: function (x, y, z) { return { x: x || 0, y: y || 0, z: z || 0 }; },
    clone: function (a) { return { x: a.x, y: a.y, z: a.z }; },
    add: function (a, b) { return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }; },
    sub: function (a, b) { return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }; },
    mul: function (a, s) { return { x: a.x * s, y: a.y * s, z: a.z * s }; },
    neg: function (a) { return { x: -a.x, y: -a.y, z: -a.z }; },
    dot: function (a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; },
    cross: function (a, b) {
      return {
        x: a.y * b.z - a.z * b.y,
        y: a.z * b.x - a.x * b.z,
        z: a.x * b.y - a.y * b.x
      };
    },
    len: function (a) { return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z); },
    dist: function (a, b) {
      var dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
      return Math.sqrt(dx * dx + dy * dy + dz * dz);
    },
    norm: function (a) {
      var l = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
      if (l < 1e-9) return { x: 0, y: 0, z: 0 };
      return { x: a.x / l, y: a.y / l, z: a.z / l };
    },
    lerp: function (a, b, t) {
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
    },
    /** 把一个向量投影到以 n 为法线的平面上（去掉了沿 n 的分量） */
    projectOnPlane: function (a, n) {
      var d = V.dot(a, n);
      return { x: a.x - n.x * d, y: a.y - n.y * d, z: a.z - n.z * d };
    }
  };

  var Q = {
    identity: function () { return { x: 0, y: 0, z: 0, w: 1 }; },
    fromAxisAngle: function (axis, angle) {
      var a = V.norm(axis);
      var h = angle * 0.5, s = Math.sin(h);
      return { x: a.x * s, y: a.y * s, z: a.z * s, w: Math.cos(h) };
    },
    mul: function (a, b) {
      return {
        w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
        x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
        y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
        z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w
      };
    },
    norm: function (q) {
      var l = Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
      if (l < 1e-9) return Q.identity();
      return { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l };
    },
    /** 用四元数旋转向量：v' = v + 2w(q×v) + 2 q×(q×v) */
    rotate: function (q, v) {
      var qv = { x: q.x, y: q.y, z: q.z };
      var t = V.mul(V.cross(qv, v), 2);
      return V.add(V.add(v, V.mul(t, q.w)), V.cross(qv, t));
    },
    slerp: function (a, b, t) {
      var d = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
      var bb = { x: b.x, y: b.y, z: b.z, w: b.w };
      if (d < 0) { d = -d; bb = { x: -b.x, y: -b.y, z: -b.z, w: -b.w }; }
      if (d > 0.9995) {
        return Q.norm({
          x: a.x + (bb.x - a.x) * t, y: a.y + (bb.y - a.y) * t,
          z: a.z + (bb.z - a.z) * t, w: a.w + (bb.w - a.w) * t
        });
      }
      var theta = Math.acos(Math.min(1, d));
      var s = Math.sin(theta);
      var wa = Math.sin((1 - t) * theta) / s;
      var wb = Math.sin(t * theta) / s;
      return Q.norm({
        x: a.x * wa + bb.x * wb, y: a.y * wa + bb.y * wb,
        z: a.z * wa + bb.z * wb, w: a.w * wa + bb.w * wb
      });
    },
    /** 把单位向量 a 转到 b 的最短弧 */
    fromUnitVectors: function (a, b) {
      var d = V.dot(a, b);
      if (d > 0.999999) return Q.identity();
      if (d < -0.999999) {
        // 反向：绕任一垂直轴转 180°
        var axis = V.norm(V.cross(a, { x: 1, y: 0, z: 0 }));
        if (V.len(axis) < 1e-6) axis = V.norm(V.cross(a, { x: 0, y: 1, z: 0 }));
        return Q.fromAxisAngle(axis, Math.PI);
      }
      var axis = V.cross(a, b);
      return Q.norm({ x: axis.x, y: axis.y, z: axis.z, w: 1 + d });
    }
  };

  /**
   * 透视相机。
   * opts: { eye, target, up, fovY(弧度) }
   * 返回 { eye, forward, right, up, focal }，focal 由调用方给画布高度换算：
   *   focal = (H/2) / tan(fovY/2)
   */
  function makeCamera(opts) {
    var eye = opts.eye;
    var target = opts.target || V.v(0, 0, 0);
    var upHint = opts.up || V.v(0, 1, 0);
    var forward = V.norm(V.sub(target, eye));
    /* 右手系：right = forward × up（相机看向 -z 时 right = +x）。
       写反了会让整幅画面左右镜像（文字会反着长）。 */
    var right = V.norm(V.cross(forward, upHint));
    var up = V.norm(V.cross(right, forward));
    return {
      eye: V.clone(eye),
      target: V.clone(target),
      forward: forward,
      right: right,
      up: up,
      fovY: opts.fovY || 0.56
    };
  }

  /** 焦距（像素）：视口高度与垂直视场角决定 */
  function focalOf(cam, H) {
    return (H * 0.5) / Math.tan(cam.fovY * 0.5);
  }

  /** 相机空间深度（正数在相机前方） */
  function depthOf(cam, p) {
    return V.dot(V.sub(p, cam.eye), cam.forward);
  }

  /**
   * 世界点 → 屏幕点。
   * 返回 { x, y, depth, ok }；depth ≤ 近裁剪面时 ok=false（调用方跳过该面）。
   */
  function project(cam, p, W, H, focal) {
    var d = V.sub(p, cam.eye);
    var z = V.dot(d, cam.forward);
    if (z < 1) return { x: 0, y: 0, depth: z, ok: false };
    var f = focal != null ? focal : focalOf(cam, H);
    return {
      x: W * 0.5 + f * V.dot(d, cam.right) / z,
      y: H * 0.5 - f * V.dot(d, cam.up) / z,
      depth: z,
      ok: true
    };
  }

  /** 世界方向向量 → 屏幕上的 2D 向量（用于文字/图案的仿射基底，含透视缩短） */
  function projectDir(cam, p, dir, W, H, focal, eps) {
    var e = eps || 0.01;
    var a = project(cam, p, W, H, focal);
    var b = project(cam, V.add(p, V.mul(dir, e)), W, H, focal);
    if (!a.ok || !b.ok) return { x: 0, y: 0, ok: false };
    return { x: (b.x - a.x) / e, y: (b.y - a.y) / e, ok: true };
  }

  /** 平滑阶跃（比 smoothstep 好写，闭区间外夹紧） */
  function smoothstep(e0, e1, x) {
    var t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  OD.dice3d.math = {
    V: V,
    Q: Q,
    makeCamera: makeCamera,
    focalOf: focalOf,
    depthOf: depthOf,
    project: project,
    projectDir: projectDir,
    smoothstep: smoothstep,
    clamp: clamp
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = OD.dice3d.math;
})();