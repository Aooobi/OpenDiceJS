/* ==== table.js · 可嵌入的骰台组件 · 2026-11-15 ====
   用法（宿主页面只需要一个容器）：
     var table = OD.dice3d.createTable(document.querySelector('#stage'), { finish: 'bone' });
     table.show(result, { title: '敏捷检定', meta: '优势 · DC 15', total: 22, verdict: '成功', tone: 'good' });
   result 就是 OD.dice3d.roll(...) 的返回值（or rules.check/attack/damage 的返回值，里面有 .roll）。
   组件自己管画布、物理、音效、结果铭牌与用尽生命周期的 rAF，宿主只负责"掷什么"。
   ============================================================== */
var OD = window.OD || (window.OD = {});
OD.dice3d = OD.dice3d || {};

(function () {
  'use strict';

  var S = OD.dice3d.solids;
  var P = OD.dice3d.physics;
  var RND = OD.dice3d.random;
  var RD = OD.dice3d.renderer;
  var SFX = OD.dice3d.sound;

  var MAX_VISUAL_DICE = 16;

  function make(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  /** 把掷骰结果展开成"物理骰子"（d100 = 十位 + 个位两粒 d10） */
  function physicalDice(result) {
    var out = [];
    (result.dice || []).forEach(function (d) {
      if (d.sides === 100 && d.faces) {
        out.push({
          solid: S.forSides(10), value: d.faces[0], kept: d.kept, unit: 'tens',
          labelOf: function (f) { return S.tensLabel(f.value); }
        });
        out.push({
          solid: S.forSides(10), value: d.faces[1], kept: d.kept, unit: 'units',
          labelOf: function (f) { return S.unitsLabel(f.value); }
        });
      } else {
        out.push({ solid: S.forSides(d.sides), value: d.value, kept: d.kept });
      }
    });
    return out;
  }

  function createTable(host, opts) {
    opts = opts || {};
    /* 2026-11-15 生产适配：动画速度（设置 dice.animSpeed，0.5~2）。dice/ 原型不带这个参数。 */
    var timeScale = clamp(opts.timeScale || 1, 0.25, 4);
    var root = make('div', 'dt-stage');
    var canvas = make('canvas', 'dt-canvas');
    canvas.setAttribute('aria-hidden', 'true');
    var plaque = make('div', 'dt-plaque');
    plaque.setAttribute('role', 'status');
    plaque.setAttribute('aria-live', 'polite');
    plaque.setAttribute('aria-atomic', 'true');
    root.appendChild(canvas);
    root.appendChild(plaque);
    host.appendChild(root);

    var scene = RD.createScene(canvas, { finish: opts.finish || 'bone' });
    scene.resize();

    var state = { sim: null, fx: [] };
    var raf = 0, last = 0, token = 0;
    var reduced = !!opts.reducedMotion;
    var pending = null;

    function drawIdle() {
      scene.draw({ sim: state.sim, fx: state.fx });
    }

    function paintIdle() {
      plaque.dataset.tone = 'idle';
      plaque.classList.remove('is-rolling', 'is-revealed');
      plaque.innerHTML = '';
      var ctx = make('div', 'dt-plaque__ctx', '骰 台');
      var hint = make('div', 'dt-plaque__hint', '点「掷骰」或按空格');
      plaque.appendChild(ctx);
      plaque.appendChild(hint);
    }

    function paintRolling(pres) {
      plaque.dataset.tone = pres.tone || 'mute';
      plaque.innerHTML = '';
      var ctx = make('div', 'dt-plaque__ctx');
      ctx.textContent = pres.title || '掷骰';
      if (pres.meta) {
        var m = make('span', 'dt-plaque__meta', pres.meta);
        ctx.appendChild(m);
      }
      var score = make('div', 'dt-plaque__score');
      score.appendChild(make('b', 'dt-plaque__total', '· · ·'));
      plaque.appendChild(ctx);
      plaque.appendChild(score);
      plaque.classList.remove('is-revealed');
      plaque.classList.add('is-rolling');
    }

    function paintResult(pres) {
      plaque.dataset.tone = pres.tone || 'mute';
      plaque.innerHTML = '';
      var ctx = make('div', 'dt-plaque__ctx');
      ctx.textContent = pres.title || '掷骰';
      if (pres.meta) ctx.appendChild(make('span', 'dt-plaque__meta', pres.meta));
      var score = make('div', 'dt-plaque__score');
      var total = make('b', 'dt-plaque__total', pres.total == null ? '' : String(pres.total));
      score.appendChild(total);
      if (pres.verdict) score.appendChild(make('i', 'dt-plaque__verdict', pres.verdict));
      plaque.appendChild(ctx);
      plaque.appendChild(score);
      if (pres.detail) plaque.appendChild(make('div', 'dt-plaque__detail', pres.detail));
      if (pres.note) plaque.appendChild(make('div', 'dt-plaque__note', pres.note));
      plaque.classList.add('is-revealed');
      plaque.classList.remove('is-rolling');
    }

    /**
     * 落点布局：
     * · 1 颗居中；2~6 颗排成"牌桌式"网格/三角（比圆环更好认，透视下不容易叠在一起）
     * · 7 颗以上用黄金螺旋（像随手一撒），最后整体缩进桌面
     */
    function layoutHomes(count, scale, feltR) {
      var gap = Math.max(scale * 2.72, 78);
      var homes = [];
      if (count === 1) return [{ x: 0, z: 4 }];
      if (count === 2) {
        homes = [{ x: -gap * 0.55, z: 0 }, { x: gap * 0.55, z: 0 }];
      } else if (count === 3) {
        homes = [
          { x: -gap * 0.56, z: -gap * 0.34 },
          { x: gap * 0.56, z: -gap * 0.34 },
          { x: 0, z: gap * 0.62 }
        ];
      } else if (count <= 6) {
        var cols = count === 4 ? 2 : 3;
        var rows = Math.ceil(count / cols);
        for (var i = 0; i < count; i++) {
          var c = i % cols, r = Math.floor(i / cols);
          homes.push({
            x: (c - (cols - 1) / 2) * gap,
            z: (r - (rows - 1) / 2) * gap * 0.98
          });
        }
      } else {
        var step = gap * 0.62;
        for (var k = 0; k < count; k++) {
          var rr = step * Math.sqrt(k + 0.35);
          var ang = k * 2.39996 + 0.6;
          homes.push({ x: Math.cos(ang) * rr, z: Math.sin(ang) * rr * 0.92 });
        }
      }
      // 整体缩放到桌面内 + 轻微朝镜头方向下移
      var maxR = 0;
      homes.forEach(function (h) { maxR = Math.max(maxR, Math.hypot(h.x, h.z)); });
      var lim = feltR * 0.84 - scale;
      var k2 = maxR > lim ? lim / maxR : 1;
      homes.forEach(function (h) { h.x *= k2; h.z = h.z * k2 + gap * 0.14; });
      return homes;
    }

    /** 闲置时摆在桌上的几颗骰子（只是装饰，不产生结果） */
    function buildIdleDice() {
      var specs = opts.idleDice;
      if (!specs || !specs.length) return;
      var felt = scene.feltRadius;
      var scale = felt * 0.125;
      var homes = layoutHomes(specs.length, scale, felt);
      var sim = P.create({ rng: RND.make('idle'), trayRadius: felt - scale * 0.4 });
      specs.forEach(function (sp, i) {
        var solid = S.forSides(sp.sides);
        var face = null;
        for (var k = 0; k < solid.faces.length; k++) if (solid.faces[k].value === sp.value) { face = solid.faces[k]; break; }
        if (!face) face = solid.faces[0];
        sim.addDie({ solid: solid, face: face, scale: scale, value: sp.value, home: homes[i] });
      });
      sim.settleNow();
      state.sim = sim;
      scene.draw({ sim: sim, fx: state.fx });
    }

    function spawnFxRing(pos, scale, alpha) {
      state.fx.push({
        type: 'ring', x: pos.x, z: pos.z, radius: scale * 0.4, alpha: alpha || 0.5,
        width: 1.4, life: 0, maxLife: 0.5, growth: scale * 3.4
      });
    }

    function spawnCritBurst(pos, scale) {
      for (var i = 0; i < 18; i++) {
        var a = (i / 18) * Math.PI * 2 + Math.random() * 0.5;
        var sp = 90 + Math.random() * 190;
        state.fx.push({
          type: 'spark', pos: { x: pos.x, y: 8 + Math.random() * 10, z: pos.z },
          vel: { x: Math.cos(a) * sp, y: 150 + Math.random() * 190, z: Math.sin(a) * sp * 0.7 },
          size: 1.2 + Math.random() * 1.8, life: 0, maxLife: 0.7 + Math.random() * 0.5, alpha: 0.95
        });
      }
      spawnFxRing(pos, scale * 1.6, 0.75);
      state.fx.push({
        type: 'ring', x: pos.x, z: pos.z, radius: scale * 0.6, alpha: 0.65,
        width: 2.2, life: 0, maxLife: 0.7, growth: scale * 5.2
      });
    }

    function updateFx(dt) {
      var out = [];
      state.fx.forEach(function (e) {
        e.life += dt;
        var k = e.life / e.maxLife;
        if (k >= 1) return;
        if (e.type === 'ring') {
          e.radius += (e.growth || 60) * dt;
          e.alpha = (1 - k) * 0.55;
        } else if (e.type === 'spark') {
          e.vel.y -= 900 * dt;
          e.pos.x += e.vel.x * dt;
          e.pos.y += e.vel.y * dt;
          e.pos.z += e.vel.z * dt;
          if (e.pos.y < 0) { e.pos.y = 0; e.vel.y *= -0.35; e.vel.x *= 0.6; e.vel.z *= 0.6; }
          e.alpha = Math.max(0, 1 - k) * 0.95;
        }
        out.push(e);
      });
      state.fx = out;
    }

    function stepSim(dt) {
      var budget = dt, guard = 0;
      while (budget > 0 && guard++ < 10) {
        var s = Math.min(1 / 120, budget);
        state.sim.step(s);
        budget -= s;
        state.sim.events.forEach(function (ev) {
          if (ev.type === 'impact') {
            SFX.clack(ev.strength, ev.die.solid.sides);
            spawnFxRing(ev.die.pos, ev.die.scale * 0.7, 0.18 + ev.strength * 0.35);
          } else if (ev.type === 'settled') {
            SFX.tap();
          }
        });
      }
    }

    function finish() {
      raf = 0;
      scene.draw({ sim: state.sim, fx: state.fx });
      if (pending) {
        var p = pending;
        pending = null;
        paintResult(p.pres);
        if (p.pres.tone === 'crit') {
          SFX.crit();
          var d = state.sim && state.sim.dice[0];
          if (d) spawnCritBurst({ x: d.pos.x, z: d.pos.z }, d.scale);
        } else if (p.pres.tone === 'fail') {
          SFX.thud();
        }
        if (state.fx.length) { last = performance.now(); raf = requestAnimationFrame(frame); }
        p.resolve(p.result);
      }
    }

    function frame(now) {
      raf = 0;
      if (!last) last = now;
      var dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      if (state.sim && !state.sim.isDone()) stepSim(dt * timeScale);
      updateFx(dt * timeScale);
      scene.draw({ sim: state.sim, fx: state.fx });
      var busy = (state.sim && !state.sim.isDone()) || state.fx.length > 0;
      /* 2026-11-21 真机修复「骰台卡在跳过按钮/永远不揭晓」：
         物理停稳后 pending 仍然存在（要等铭牌揭晓），原来 if (busy || pending) 会一直
         重新排 rAF ⇒ finish() 永远不执行。pending 不是继续渲染的理由：
         只要画面已经静止，就必须 finish() 揭晓铭牌并 resolve。 */
      if (busy) {
        raf = requestAnimationFrame(frame);
      } else {
        finish();
      }
    }

    function loop() {
      if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
    }

    var ctrl = {
      el: root,
      canvas: canvas,
      scene: scene,
      reducedMotion: reduced,
      setFinish: function (name) {
        scene.setFinish(name);
        scene.draw({ sim: state.sim, fx: state.fx });
      },
      setReducedMotion: function (v) { reduced = !!v; },
      resize: function () {
        if (scene.resize()) scene.draw({ sim: state.sim, fx: state.fx });
      },
      clear: function () {
        token++;
        state.sim = null;
        state.fx = [];
        pending = null;
        paintIdle();
        buildIdleDice();
        if (!state.sim) drawIdle();
      },
      /**
       * 播一次掷骰。返回 Promise（骰子停稳、铭牌揭晓后 resolve）。
       * pres: { title, meta, total, verdict, tone, detail, note }
       */
      show: function (result, pres, o) {
        o = o || {};
        var myToken = ++token;
        if (pending) { pending.resolve(pending.result); pending = null; }
        pres = pres || {};
        var phys = physicalDice(result);
        var note = pres.note || '';
        if (phys.length > MAX_VISUAL_DICE) {
          var extra = phys.length - MAX_VISUAL_DICE;
          phys = phys.slice(0, MAX_VISUAL_DICE);
          note = (note ? note + ' · ' : '') + '另有 ' + extra + ' 颗未绘制';
        }

        scene.resize();
        var felt = scene.feltRadius;
        var n = Math.max(1, phys.length);
        // 骰子的世界尺寸跟**桌面半径**挂钩（不跟画布像素挂钩），这样窄屏和宽屏上"骰子/桌面"的比例一致
        var base = felt * 0.155;
        var mult = n === 1 ? 1.5 : (n === 2 ? 1.24 : (n === 3 ? 1.08 : 1));
        var scale = clamp(base * mult * (n > 8 ? 0.74 : (n > 4 ? 0.86 : 1)), felt * 0.08, felt * 0.24);
        var homes = layoutHomes(n, scale, felt);

        var sim = P.create({
          rng: RND.make(o.seed != null ? o.seed : (result.seed + ':' + myToken)),
          trayRadius: felt - scale * 0.4
        });
        phys.forEach(function (p, i) {
          var face = null;
          for (var k = 0; k < p.solid.faces.length; k++) {
            if (p.solid.faces[k].value === p.value) { face = p.solid.faces[k]; break; }
          }
          if (!face) face = p.solid.faces[0];
          var die = sim.addDie({
            solid: p.solid, face: face, scale: scale, value: p.value,
            home: homes[Math.min(i, homes.length - 1)],
            delay: 0.05 * i + (o.extraDelay || 0)
          });
          die.labelOf = p.labelOf || null;
          die.dimmed = p.kept === false;
          die.unitOf = p.unit || null;
          die.result = result;
        });

        state.sim = sim;
        state.fx = [];
        if (reduced || o.instant) {
          sim.settleNow();
          scene.draw({ sim: sim, fx: state.fx });
          paintResult(Object.assign({}, pres, { note: note }));
          if (pres.tone === 'crit') SFX.crit();
          state.fx = [];
          scene.draw({ sim: sim, fx: state.fx });
          return Promise.resolve(result);
        }

        paintRolling(Object.assign({}, pres, { note: note }));
        if (SFX.isEnabled()) SFX.swell();
        return new Promise(function (resolve) {
          pending = { resolve: resolve, pres: Object.assign({}, pres, { note: note }), result: result };
          loop();
        });
      },
      /** 测试/截图用：手动把物理推进 n 秒并重画（headless 的 rAF 不可靠） */
      advance: function (seconds) {
        var left = Math.max(0, seconds || 0);
        if (state.sim) {
          while (left > 0) {
            var s = Math.min(1 / 120, left);
            stepSim(s);
            left -= s;
          }
        }
        updateFx(seconds || 0);
        scene.draw({ sim: state.sim, fx: state.fx });
        if (pending && state.sim && state.sim.isDone()) finish();
      },
      destroy: function () {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        if (ro) ro.disconnect();
        if (root.parentNode) root.parentNode.removeChild(root);
      }
    };

    var ro = null;
    if (window.ResizeObserver) {
      ro = new ResizeObserver(function () { ctrl.resize(); });
      ro.observe(root);
    } else {
      window.addEventListener('resize', ctrl.resize);
    }

    paintIdle();
    buildIdleDice();
    if (!state.sim) scene.draw({ sim: null, fx: [] });
    return ctrl;
  }


  OD.dice3d.createTable = createTable;

  if (typeof module !== 'undefined' && module.exports) module.exports = createTable;
})();