/* ==== physics.js · 翻滚与落定（确定性、可单测） · 2026-11-15 ====
   要解决的事只有一件：**骰子乱翻一通，最后必须停在掷出的那一面**。
   做法是两段式：
   ① 自由段：重力 + 地面弹跳 + 摩擦 + 骰子互撞 + 圆周桌面边界；
   ② 落定段：继续积分角速度（自然减速），同时把姿态朝"目标面朝上"的方向
      按缓入缓出的权重揉过去，最后一帧精确对齐。观察到的效果是"越转越慢，停下即结果"。
   四面体例外：它只能以**面**着地，结果读的是朝下那面（见 solids.js 文件头）。
   ============================================================== */
var OD = window.OD || (window.OD = {});
OD.dice3d = OD.dice3d || {};

(function () {
  'use strict';

  var M = OD.dice3d.math;
  var V = M.V, Q = M.Q;

  var DEFAULTS = {
    gravity: 3200,
    restitution: 0.36,
    wallRestitution: 0.5,
    floorY: 0,
    trayRadius: 240,
    settleAfter: 0.62,     // 自由段最短时长
    settleMax: 1.25,       // 再赖着不落就强制定住
    settleDur: 0.34,
    maxStep: 1 / 120
  };

  function create(opts) {
    var cfg = Object.assign({}, DEFAULTS, opts || {});
    var sim = {
      cfg: cfg,
      time: 0,
      dice: [],
      events: [],
      rng: OD.dice3d.random.adapt(opts && opts.rng)
    };

    sim.addDie = function (spec) {
      var rng = sim.rng;
      var solid = spec.solid;
      var scale = spec.scale || 26;
      var home = spec.home || { x: 0, y: 0, z: 0 };
      var face = spec.face;
      if (!face) throw new Error('落定需要目标面');
      var delay = spec.delay || 0;

      // 目标姿态：目标面法线朝上（d4 朝下，因为它读的是"朝下那面"）
      var wantUp = solid.readMode === 'bottomFace' ? { x: 0, y: -1, z: 0 } : { x: 0, y: 1, z: 0 };
      var align = Q.fromUnitVectors(face.normal, wantUp);
      var spin = Q.fromAxisAngle({ x: 0, y: 1, z: 0 }, (rng.float() * 2 - 1) * Math.PI);
      var targetQuat = Q.norm(Q.mul(spin, align));
      var restY = -lowestY(solid, targetQuat, scale);

      // 出生点：从镜头这一侧上方抛进来（lateral 抖动让每次都不一样）
      var ang = rng.float() * Math.PI * 2;
      var rad = 40 + rng.float() * (cfg.trayRadius * 0.28);
      var spawn = {
        x: home.x + Math.cos(ang) * rad,
        y: 300 + rng.float() * 150,
        z: home.z + Math.sin(ang) * rad * 0.55 + 90
      };
      var die = {
        solid: solid,
        scale: scale,
        face: face,
        value: spec.value,
        label: spec.label || null,
        pos: spawn,
        vel: {
          x: (home.x - spawn.x) * 0.55 + (rng.float() * 2 - 1) * 55,
          y: -40 - rng.float() * 130,
          z: (home.z - spawn.z) * 0.55 + (rng.float() * 2 - 1) * 40
        },
        quat: Q.fromAxisAngle(V.norm({ x: rng.float() - 0.5, y: rng.float() - 0.5, z: rng.float() - 0.5 }), rng.float() * 6.28),
        angVel: V.mul(V.norm({ x: rng.float() - 0.5, y: rng.float() - 0.5, z: rng.float() - 0.5 }), 10 + rng.float() * 9),
        home: { x: home.x, y: restY, z: home.z },
        restY: restY,
        targetQuat: targetQuat,
        delay: delay,
        age: 0,
        bounces: 0,
        state: 'fly',
        settleT: 0,
        settledAt: null,
        spawnedAt: sim.time + delay
      };
      sim.dice.push(die);
      return die;
    };

    /** 直接定住（减少动态/自检用） */
    sim.settleNow = function () {
      sim.dice.forEach(function (d) {
        d.pos = { x: d.home.x, y: d.home.y, z: d.home.z };
        d.quat = d.targetQuat;
        d.vel = { x: 0, y: 0, z: 0 };
        d.angVel = { x: 0, y: 0, z: 0 };
        d.state = 'done';
        d.settledAt = sim.time;
      });
      sim.time = Math.max(sim.time, 0.4);
    };

    sim.step = function (dtIn) {
      var dt = Math.min(dtIn || 1 / 60, cfg.maxStep);
      sim.time += dt;
      sim.events.length = 0;
      var active = 0;

      sim.dice.forEach(function (d) {
        if (sim.time < d.spawnedAt) return;
        d.age += dt;
        if (d.state === 'done') return;
        active++;
        if (d.state === 'fly') stepFly(d, dt);
        if (d.state === 'settle') stepSettle(d, dt);
      });

      // 只让还在动的骰子互相撞（落地静止的当障碍物也无所谓，反正都贴地）
      collideDice(sim, dt);
      return sim.events;
    };

    function stepFly(d, dt) {
      d.vel.y -= cfg.gravity * dt;
      d.pos.x += d.vel.x * dt;
      d.pos.y += d.vel.y * dt;
      d.pos.z += d.vel.z * dt;
      d.quat = integrate(d.quat, d.angVel, dt);

      // 地面
      var low = lowestY(d.solid, d.quat, d.scale);
      if (d.pos.y + low < cfg.floorY) {
        d.pos.y = cfg.floorY - low;
        var impact = Math.abs(d.vel.y);
        if (impact > 25) sim.events.push({ type: 'impact', die: d, strength: Math.min(1, impact / 900) });
        d.vel.y = -d.vel.y * cfg.restitution;
        d.vel.x *= 0.88;
        d.vel.z *= 0.88;
        d.angVel = V.mul(d.angVel, 0.72);
        // 落地时给一点"滚动"的角速度（看起来才像在桌上蹭）
        d.angVel = V.add(d.angVel, V.mul(V.cross({ x: 0, y: 1, z: 0 }, d.vel), 0.0035));
        d.bounces++;
        // 落稳判据：弹起很矮 + 水平速度小 + 转得慢了
        var slow = Math.abs(d.vel.y) < 90 && Math.hypot(d.vel.x, d.vel.z) < 110;
        if (d.age > cfg.settleAfter && (slow || d.bounces >= 3)) startSettle(d);
        else if (d.age > cfg.settleMax) startSettle(d);
      }

      // 圆周桌面边界
      var r = Math.hypot(d.pos.x, d.pos.z);
      var lim = cfg.trayRadius - d.scale * 0.32;
      if (r > lim) {
        var k = lim / r;
        d.pos.x *= k; d.pos.z *= k;
        var nx = -d.pos.x / (r || 1), nz = -d.pos.z / (r || 1);
        var vn = d.vel.x * nx + d.vel.z * nz;
        if (vn < 0) {
          d.vel.x -= (1 + cfg.wallRestitution) * vn * nx;
          d.vel.z -= (1 + cfg.wallRestitution) * vn * nz;
        }
        d.angVel = V.mul(d.angVel, 0.9);
      }

      if (d.age > cfg.settleMax + 0.6) startSettle(d);
    }

    function startSettle(d) {
      if (d.state !== 'fly') return;
      d.state = 'settle';
      d.settleT = 0;
      d.settleFrom = { x: d.pos.x, y: d.pos.y, z: d.pos.z };
      d.quatAtSettle = d.quat;
      sim.events.push({ type: 'land', die: d });
    }

    function stepSettle(d, dt) {
      d.settleT += dt;
      var t = Math.min(1, d.settleT / cfg.settleDur);
      var e = 1 - Math.pow(1 - t, 3);          // 位置：缓出
      var qe = 1 - Math.pow(1 - t, 2.2);       // 姿态：更晚地收紧，像"转着停下"

      // 自由转动继续（阻尼衰减），再按权重揉向目标姿态
      d.angVel = V.mul(d.angVel, Math.pow(0.02, dt));
      d.quat = integrate(d.quat, d.angVel, dt);
      d.quat = Q.slerp(d.quat, d.targetQuat, qe);

      var rest = -lowestY(d.solid, d.quat, d.scale);   // 正数：贴地所需的中心高度
      d.pos.x = d.settleFrom.x + (d.home.x - d.settleFrom.x) * e;
      d.pos.z = d.settleFrom.z + (d.home.z - d.settleFrom.z) * e;
      d.pos.y = d.settleFrom.y + ((cfg.floorY + rest) - d.settleFrom.y) * e;
      // 落定段姿态变化可能比位置插值更快 ⇒ 再夹一次，绝不陷进桌面
      if (d.pos.y + lowestY(d.solid, d.quat, d.scale) < cfg.floorY) {
        d.pos.y = cfg.floorY - lowestY(d.solid, d.quat, d.scale);
      }

      if (t >= 1) {
        d.pos = { x: d.home.x, y: d.restY, z: d.home.z };
        d.quat = d.targetQuat;
        d.vel = { x: 0, y: 0, z: 0 };
        d.angVel = { x: 0, y: 0, z: 0 };
        d.state = 'done';
        d.settledAt = sim.time;
        sim.events.push({ type: 'settled', die: d });
      }
    }

    sim.isDone = function () {
      return sim.dice.every(function (d) { return d.state === 'done'; });
    };
    return sim;
  }

  /** 姿态积分：q' = q + 0.5·ω⊗q·dt，再归一化 */
  function integrate(q, w, dt) {
    var dq = Q.mul({ x: w.x, y: w.y, z: w.z, w: 0 }, q);
    return Q.norm({
      x: q.x + dq.x * 0.5 * dt,
      y: q.y + dq.y * 0.5 * dt,
      z: q.z + dq.z * 0.5 * dt,
      w: q.w + dq.w * 0.5 * dt
    });
  }

  /** 当前姿态下最低顶点离中心的"下沉量"（负值） */
  function lowestY(solid, quat, scale) {
    var min = Infinity;
    for (var i = 0; i < solid.verts.length; i++) {
      var p = Q.rotate(quat, solid.verts[i]);
      if (p.y < min) min = p.y;
    }
    return min * scale;
  }

  /** 骰子互撞：球近似 + 位置分离 + 沿法线交换速度；顺手给一点自旋 */
  function collideDice(sim, dt) {
    var arr = sim.dice;
    for (var i = 0; i < arr.length; i++) {
      var a = arr[i];
      if (sim.time < a.spawnedAt) continue;
      for (var j = i + 1; j < arr.length; j++) {
        var b = arr[j];
        if (sim.time < b.spawnedAt) continue;
        var ra = a.scale * 0.86, rb = b.scale * 0.86;
        var dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y, dz = b.pos.z - a.pos.z;
        var dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        var minD = ra + rb;
        if (dist >= minD || dist < 1e-6) continue;
        var nx = dx / dist, ny = dy / dist, nz = dz / dist;
        var overlap = minD - dist;
        // 位置修正（双方各让一半；已落定的不动）
        var aFixed = a.state === 'done', bFixed = b.state === 'done';
        var aShare = aFixed ? 0 : (bFixed ? 1 : 0.5);
        var bShare = bFixed ? 0 : (aFixed ? 1 : 0.5);
        a.pos.x -= nx * overlap * aShare; a.pos.y -= ny * overlap * aShare; a.pos.z -= nz * overlap * aShare;
        b.pos.x += nx * overlap * bShare; b.pos.y += ny * overlap * bShare; b.pos.z += nz * overlap * bShare;
        // 相对速度沿法线的分量
        var rvx = b.vel.x - a.vel.x, rvy = b.vel.y - a.vel.y, rvz = b.vel.z - a.vel.z;
        var vn = rvx * nx + rvy * ny + rvz * nz;
        if (vn > 0) continue;
        if (!aFixed) {
          var fx = -0.5 * (1 + 0.3) * vn * nx, fz = -0.5 * (1 + 0.3) * vn * nz;
          a.vel.x -= fx; a.vel.z -= fz;
          a.angVel = V.add(a.angVel, V.mul(V.cross({ x: 0, y: 1, z: 0 }, a.vel), 0.002));
          sim.events.push({ type: 'knock', die: a, strength: Math.min(1, Math.abs(vn) / 700) });
        }
        if (!bFixed) {
          b.vel.x += -0.5 * (1 + 0.3) * vn * nx;
          b.vel.z += -0.5 * (1 + 0.3) * vn * nz;
          b.angVel = V.add(b.angVel, V.mul(V.cross({ x: 0, y: 1, z: 0 }, b.vel), 0.002));
        }
      }
    }
  }

  OD.dice3d.physics = { create: create, lowestY: lowestY, DEFAULTS: DEFAULTS };

  if (typeof module !== 'undefined' && module.exports) module.exports = OD.dice3d.physics;
})();