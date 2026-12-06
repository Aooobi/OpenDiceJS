/* ==== adapter.js · 骰台生产适配（P0 骰台 + P1 冒险检定） · 2026-11-15 ====
   职责：
   · 顶栏「🎲 骰台」浮层：自由掷 + 材质/音效，只在战斗外显示（战斗内 CSS 隐藏）。
   · showCheck(data)：把**主项目已经算好的**检定结果交给骰台演，停稳后 resolve；可跳过。
   · 设置读取：dice.animEnabled / animSpeed（暂只做时长预留）/ finish / sound / reducedMotion。
   · 硬约束：绝不二次掷骰；动画只是表现层。战斗内不弹骰台（用户 2026-11-15 拍板）。
   ============================================================== */
var OD = window.OD || {};
(function () {
  'use strict';

  var D = OD.dice3d;
  if (!D || !D.createTable) return;

  var overlay = null, stageBox = null, table = null, curMode = 'tray';
  var pendingResolve = null, pendingRoll = null, busy = false;

  function cfg() {
    try {
      var s = OD.store && OD.store.getSettings ? OD.store.getSettings() : null;
      return (s && s.dice) || {};
    } catch (e) { return {}; }
  }
  function reduced() {
    var c = cfg();
    if (c.reducedMotion === true) return true;
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function enabled() { return cfg().animEnabled !== false; }
  function finish() { return cfg().finish || 'bone'; }
  function soundOn() { return cfg().sound !== false; }

  function saveCfg(patch) {
    try {
      var s = OD.store.getSettings();
      s.dice = Object.assign({}, s.dice || {}, patch);
      OD.store.saveSettings(s);
    } catch (e) { /* 设置写失败不影响本次动画 */ }
  }

  function makePanel() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.id = 'diceOverlay';
    overlay.className = 'v6-dice-ovl';
    overlay.style.display = 'none';
    var exprBtns = ['1d20', '2d6', '4d6', '1d100'].map(function (x) {
      return '<button type="button" data-d="' + x + '">' + x + '</button>';
    }).join('');
    overlay.innerHTML =
      '<div class="v6-dice-panel" role="dialog" aria-modal="true" aria-label="骰台">' +
        '<div class="v6-dice-head">' +
          '<span class="v6-dice-title">🎲 骰台</span>' +
          '<span class="v6-dice-sub" id="diceSub">只演结果 · 不二次掷骰</span>' +
          '<div class="v6-dice-head-actions">' +
            '<select id="diceFinishSel" title="骰子材质">' +
              '<option value="bone">骨白</option><option value="obsidian">曜石</option><option value="jade">青玉</option>' +
            '</select>' +
            '<button type="button" id="diceSoundBtn" title="音效开关">🔊 音效</button>' +
            '<button type="button" id="diceCloseBtn" title="关闭（Esc）">✕</button>' +
          '</div>' +
        '</div>' +
        '<div class="v6-dice-stage" id="diceStageBox"></div>' +
        '<div class="v6-dice-foot">' +
          '<div class="v6-dice-pool" id="dicePool">' + exprBtns +
            '<input id="diceExpr" value="1d20" aria-label="骰子记法" spellcheck="false">' +
            '<button type="button" class="v6-dice-roll" id="diceRollBtn">掷骰</button>' +
          '</div>' +
          '<button type="button" class="v6-dice-skip" id="diceSkipBtn" style="display:none">跳过</button>' +
          '<button type="button" class="v6-dice-confirm" id="diceConfirmBtn" style="display:none">确认结果</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);
    stageBox = document.getElementById('diceStageBox');
    overlay.querySelector('#diceCloseBtn').addEventListener('click', close);
    overlay.querySelector('#diceSkipBtn').addEventListener('click', skip);
    overlay.querySelector('#diceConfirmBtn').addEventListener('click', confirmResult);
    overlay.querySelector('#diceRollBtn').addEventListener('click', function () {
      rollExpr(document.getElementById('diceExpr').value);
    });
    overlay.querySelectorAll('[data-d]').forEach(function (b) {
      b.addEventListener('click', function () {
        document.getElementById('diceExpr').value = b.getAttribute('data-d');
        rollExpr(b.getAttribute('data-d'));
      });
    });
    overlay.querySelector('#diceExpr').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') rollExpr(this.value);
    });
    var sel = overlay.querySelector('#diceFinishSel');
    sel.value = finish();
    sel.addEventListener('change', function () {
      saveCfg({ finish: sel.value });
      /* 2026-11-21 用户真机：检定结果出来后切材质，原实现 destroy 整张桌子重建成
         idle 骰台 ⇒ 骰子消失、结果铭牌被重置。检定模式只换材质，保留当前物理骰子/结果/待确认态。 */
      if (curMode === 'check' && table) {
        try { table.setFinish(sel.value); return; } catch (e) {}
      }
      if (table) { table.destroy(); table = null; }
      makeTable();
    });
    overlay.querySelector('#diceSoundBtn').addEventListener('click', function () {
      var on = !soundOn();
      saveCfg({ sound: on });
      D.sound.setEnabled(on);
      if (on && D.sound.unlock) D.sound.unlock();
      syncSoundBtn();
    });
    overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) close(); });
    document.addEventListener('keydown', function (e) {
      if (!overlay || overlay.style.display === 'none') return;
      if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    syncSoundBtn();
  }

  function syncSoundBtn() {
    var b = overlay && overlay.querySelector('#diceSoundBtn');
    if (!b) return;
    var on = soundOn();
    b.textContent = on ? '🔊 音效' : '🔇 静音';
    b.style.opacity = on ? '' : '.6';
  }

  function showConfirm(v) {
    if (!overlay) return;
    var c = overlay.querySelector('#diceConfirmBtn');
    var s = overlay.querySelector('#diceSkipBtn');
    if (c) c.style.display = v ? '' : 'none';
    if (s) s.style.display = (v || curMode !== 'check') ? 'none' : '';
  }

  function confirmResult() {
    if (!overlay || overlay.style.display === 'none') return;
    close();
  }

  function makeTable() {
    if (table) { table.destroy(); table = null; }
    D.sound.setEnabled(soundOn());
    table = D.createTable(stageBox, {
      finish: finish(),
      timeScale: cfg().animSpeed || 1,
      reducedMotion: reduced(),
      idleDice: curMode === 'tray' ? [{ sides: 20, value: 20 }, { sides: 6, value: 5 }] : null
    });
  }

  function open(mode, sub) {
    makePanel();
    curMode = mode;
    if (overlay) {
      var fs = overlay.querySelector('#diceFinishSel');
      if (fs) fs.value = finish();
      syncSoundBtn();
    }
    overlay.style.display = 'flex';
    document.getElementById('diceSub').textContent = sub || '只演结果 · 不二次掷骰';
    document.getElementById('dicePool').style.display = mode === 'tray' ? 'flex' : 'none';
    showConfirm(false);
    makeTable();
    var x = document.getElementById('diceCloseBtn');
    if (x) x.focus();
  }

  function resolvePending(roll) {
    var r = pendingResolve;
    pendingResolve = null;
    pendingRoll = null;
    if (r) r(roll);
  }

  function close() {
    if (!overlay || overlay.style.display === 'none') return;
    overlay.style.display = 'none';
    if (table) { table.destroy(); table = null; }
    resolvePending(pendingRoll);
    busy = false;
  }

  function skip() {
    if (!table) { close(); return; }
    /* 2026-11-21 用户拍板：跳过只快进动画，**不替玩家确认/关闭**。
       推进到铭牌揭晓后就停住，底部换成「确认结果」，由玩家自己收尾。 */
    for (var i = 0; i < 260; i++) {
      try { table.advance(0.05); } catch (e) { break; }
      var pl = overlay && overlay.querySelector('.dt-plaque');
      if (pl && pl.classList.contains('is-revealed')) break;
    }
    var done = overlay && overlay.querySelector('.dt-plaque');
    if (!done || !done.classList.contains('is-revealed')) {
      try { table.advance(2); } catch (e) {}
      done = overlay && overlay.querySelector('.dt-plaque');
    }
    if (done && done.classList.contains('is-revealed')) showConfirm(true);
    else if (busy) { resolvePending(pendingRoll); close(); }   // 极端兜底：别把整局卡死
  }

  /** 演一条主项目算好的结果。opts.instant = 不播动画（设置关/减少动效）。 */
  function show(roll, pres, opts) {
    opts = opts || {};
    if (!enabled() || opts.instant || reduced()) return Promise.resolve(roll);
    if (D.sound.unlock) D.sound.unlock();
    makePanel();
    if (overlay.style.display === 'none' || curMode !== 'check') open('check', pres && pres.title ? pres.title : '检定');
    busy = true;
    return new Promise(function (resolve) {
      pendingResolve = resolve;
      pendingRoll = roll;
      table.show(roll, pres, { instant: reduced() }).then(function () {
        busy = false;
        /* 停稳后**不自动关**：铭牌先把 d20 + 加值/减值 + 总结果摆出来，
           底部显示「确认结果」，玩家点确认（或 Esc/✕）后才 resolve。 */
        if (curMode === 'check') showConfirm(true);
      }).catch(function () {
        busy = false;
        close();
      });
    });
  }

  /** 冒险检定入口：data = { roll, dice?, mod, total, dc, success, nat, label, by, meta, detail } */
  function showCheck(data) {
    data = data || {};
    if (!enabled()) return Promise.resolve(data);
    var roll = data.roll == null ? 0 : data.roll;
    var dice = data.dice && data.dice.length ? data.dice : [{ sides: 20, value: roll, kept: true }];
    var nat = data.nat || '';
    var tone = nat === 'crit' ? 'crit' : (nat === 'fail' ? 'fail' : (data.success ? 'good' : 'bad'));
    var verdict = nat === 'crit' ? '大成功' : (nat === 'fail' ? '大失败' : (data.success ? '成功' : '失败'));
    var mod = data.mod == null ? 0 : data.mod;
    var detail = data.detail || ('d20 ' + roll + (mod >= 0 ? ' +' : ' ') + mod + ' = ' + data.total);
    var result = { seed: 'chk-' + Date.now(), dice: dice, total: data.total == null ? roll : data.total };
    return show(result, {
      title: data.label || '检定',
      meta: data.meta || (data.dc != null ? 'DC ' + data.dc : ''),
      total: data.total == null ? roll : data.total,
      verdict: verdict,
      tone: tone,
      detail: detail,
      note: data.by ? (data.by + (data.note ? ' · ' + data.note : '')) : (data.note || '')
    });
  }

  function rollExpr(expr) {
    expr = String(expr || '').trim();
    if (!expr) return;
    var item;
    try { item = D.compat.roll(expr); } catch (e) { item = { ok: false, error: e.message }; }
    if (!item || item.ok === false) {
      if (OD.ui && OD.ui.toast) OD.ui.toast('记法不对：' + ((item && item.error) || expr), 'warn');
      return;
    }
    busy = true;
    D.sound.unlock && D.sound.unlock();
    table.show(item.raw, {
      title: '自由掷骰',
      meta: expr + (item.mode && item.mode !== 'normal' ? ' · ' + (item.mode === 'adv' ? '优势' : '劣势') : ''),
      total: item.total,
      verdict: item.crit ? '大成功' : (item.fumble ? '大失败' : ''),
      tone: item.crit ? 'crit' : (item.fumble ? 'fail' : 'mute'),
      detail: expr
    }, { instant: reduced() }).then(function () { busy = false; });
  }

  function openTray() {
    if (OD.router && OD.router.current === 'battle') {
      if (OD.ui && OD.ui.toast) OD.ui.toast('战斗中不弹骰台（战斗直接出结果）', 'warn');
      return;
    }
    open('tray', '自由掷骰 · 只演结果');
  }

  function init() {
    D.sound.setEnabled(soundOn());
    var btn = document.getElementById('btnDiceTray');
    if (btn) btn.addEventListener('click', openTray);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && overlay && overlay.style.display !== 'none') close();
    });
  }

  /* table() 是给真 DOM 守卫/截图用的观察口（不是业务 API） */
  OD.diceTray = { open: openTray, close: close, show: show, showCheck: showCheck, enabled: enabled, finish: finish, table: function () { return table; } };
  OD.dice3d.ui = OD.diceTray;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
