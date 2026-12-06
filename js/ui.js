/* ============================================================
   ui.js · 通用 UI（toast / 确认框 / 弹层 / 预览渲染）
   预览渲染 = 01 文档"快速预览弹层"，按 08 v2 结构
   ============================================================ */
var OD = window.OD || {};

OD.ui = (function () {
  const root = () => document.getElementById('overlayRoot');
  /* W2-12：当前浮层若是 L2 确认，ESC 要恢复下层而不是清空整棵浮层树。 */
  let escRestore = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /* ---------------- toast ---------------- */
  let toastTimer = null;
  function toast(msg, kind) {
    const r = document.getElementById('toastRoot');
    r.innerHTML = '<div id="toast" class="' + (kind || '') + '">' + esc(msg) + '</div>';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { r.innerHTML = ''; }, 2400);
  }

  /* ---------------- 通用弹层 ----------------
     2026-09-24 用户真机：LLM 草稿预览面板"点到 panel 外面就关了"，没来得及采纳 ⇒ 草稿白丢、
     要重新花一次 API 请求生成。⇒ 新增 `opts.maskClose === false`（**点遮罩不关闭**，✕ 仍可用）。
     ⚠ 与既有 `closable:false`（✕ 也不渲染）区分：那个是"连 ✕ 都不给"（检定面板防跳过），
        这个是"给 ✕ 但别让手滑点外面把重要内容点掉"。 */
  function openOverlay(innerHTML, opts) {
    opts = opts || {};
    /* 2026-11-15 W2-12：L1/L2/L3 层级语义。仍复用单宿主 #overlayRoot/#ovl（45 个调用点零改动），
       用 .ovl-l* 控制 z-index；确认框（L2）会暂存下层内容并在关闭后恢复。
       opts.layer：1 面板（默认）/ 2 确认 / 3 全屏工作面。 */
    const layer = opts.layer === 3 ? 3 : (opts.layer === 2 ? 2 : 1);
    escRestore = null;
    const prevFocus = document.activeElement || null;
    /* W2-12：L1/L2/L3 各有独立宿主容器（仍是单弹层语义；关闭时整棵清空）。 */
    root().innerHTML = '<div class="ovl-host" id="ovlHostL1"></div><div class="ovl-host" id="ovlHostL2"></div><div class="ovl-host" id="ovlHostL3"></div>';
    const hosts = root().querySelectorAll('.ovl-host');
    const host = hosts[layer - 1] || root();
    host.innerHTML =
      '<div class="overlay ovl-l' + layer + (opts.top ? ' overlay-top' : '') + '" id="ovl" role="dialog" aria-modal="true">' +
      '<div class="' + (opts.cls || 'popup') + '">' +
      (opts.title !== undefined
        ? '<div class="popuphead"><span class="pt">' + opts.title + '</span>' +
          // 2026-09-12：closable:false 的弹层不渲染 ✕（检定面板用——见 openRollPanel 的超时自动投掷）
          (opts.closable === false ? '' : '<button class="close" data-close="1">✕</button>') + '</div>' : '') +
      '<div class="popupbody" id="ovlBody">' + innerHTML + '</div>' +
      (opts.foot ? '<div class="popupfoot">' + opts.foot + '</div>' : '') +
      '</div></div>';
    const ovl = document.getElementById('ovl');
    // 供其它钩子（如 panel-book-admin 的"点 ✕ 中断在途请求"）判断"点遮罩算不算关闭手势"
    ovl.__maskClose = opts.maskClose !== false;
    ovl.__restoreFocus = prevFocus;
    /* 2026-10-20 用户第 7 条：给弹层打**类型标记**——战斗开始时要把「升级」这种会被战斗打断的
       面板自动关掉（原来只能靠标题猜，别的弹层标题里也可能有"升级"两个字）。 */
    try { ovl.dataset.kind = opts.kind || ''; } catch (e) {}
    ovl.onclick = function (e) {
      if (opts.closable === false) return;   // 不可关闭：遮罩点击也无效（否则玩家能靠点外面跳过检定）
      if (e.target === ovl && ovl.__maskClose === false) return;   // 重要弹层：手滑点外面不关
      if (e.target === ovl || e.target.getAttribute('data-close') === '1') closeOverlay();
    };
    const body = document.getElementById('ovlBody');
    // 2026-09-12：给弹层 body 打**归属标记**。所有弹层共用 id="ovlBody"，
    // 外部"跟随世界状态刷新"的钩子（如交易面板）必须据此判断自己是否还显示着——
    // 否则别的弹层（检定/偷窃/升级…）一开就会被前一个面板的内容画进去。
    body.__ovlCls = opts.cls || 'popup';
    /* 打开后把焦点送进面板；没有可聚焦项就不抢（测试桩的 querySelector 返回 null）。 */
    try {
      const f = ovl.querySelector && ovl.querySelector('input,textarea,select,button:not(.close)');
      if (f && f.focus) f.focus({ preventScroll: true });
    } catch (e) {}
    return body;
  }
  function closeOverlay() {
    escRestore = null;
    const ov0 = document.getElementById('ovl');
    const back = ov0 && ov0.__restoreFocus;
    root().innerHTML = '';
    /* 2026-10-20 用户第 7 条：关闭时把**类型标记**也清掉——否则测试桩（#ovl 节点常驻）
       会让下一次开战误以为"升级面板还开着"，把别的弹层关掉。 */
    try { const ov0 = document.getElementById('ovl'); if (ov0 && ov0.dataset) ov0.dataset.kind = ''; } catch (e) {}
    // 2026-09-12：关闭时**清掉归属标记**——原实现只清 DOM，标记留着"看起来还开着"。
    // 跟随刷新类钩子（交易面板）与检定面板的 30 秒计时器都靠它判断面板还在不在，
    // 不清就会拿一个已关闭的面板当活的（检定计时器尤其危险：超时会把骰子掷进一个不存在的面板）。
    const b = document.getElementById('ovlBody');
    if (b) b.__ovlCls = null;
    /* W2-12：关闭后焦点回到打开它的控件（已从 DOM 移除的就跳过）。 */
    try { if (back && back.isConnected && back.focus) back.focus({ preventScroll: true }); } catch (e) {}
  }

  /* ---------------- 二次确认框 ----------------
     2026-09-24 用户真机：剧本/世界书编辑器关闭时应提供「保存并退出」，只给"取消 / 放弃改动"
     等于**逼玩家做破坏性选择**。⇒ 新增可选第二动作 `altLabel/altOnOk`（渲染成普通按钮，
     主按钮仍是 `okLabel`）。参数**追加在末尾**，既有 20+ 个调用点零改动。 */
  function confirmDlg(title, desc, onOk, okLabel, noCancel, altLabel, altOnOk, onCancel) {
    // 2026-08-30 noCancel：只保留确认按钮（冒险终结等不可取消场景）——遮罩点击等同确认
    /* 2026-10-17 真测前：二次确认必须压在任何面板之上（服务面板 z-index 9999）——
       原来用普通 .overlay（20）会被服务面板盖住，点「关闭服务」看不到确认框。
       overlay-top = 12000（见 style.css），高于服务面板与普通弹层。 */
    /* 保留**原 DOM 节点**（不是 innerHTML）：下层面板上的事件监听不能因为序列化而丢。 */
    let underNodes = null;
    let underHTML = '';
    try {
      if (root().childNodes && root().removeChild) {
        underNodes = Array.prototype.slice.call(root().childNodes);
        underNodes.forEach(function (n) { root().removeChild(n); });
      }
    } catch (e) { underNodes = null; }
    if (!underNodes) { underHTML = root().innerHTML; root().innerHTML = ''; }
    const underFocus = document.activeElement || null;
    root().innerHTML =
      '<div class="overlay overlay-top ovl-l2" id="ovl" role="alertdialog" aria-modal="true"><div class="dlgcard">' +
      '<div class="dt">' + esc(title) + '</div>' +
      '<div class="dd">' + desc + '</div>' +
      '<div class="dbtns">' +
      (noCancel ? '' : '<button class="nav" id="dlgCancel">取消</button>') +
      (altLabel ? '<button class="nav" id="dlgAlt">' + esc(altLabel) + '</button>' : '') +
      '<button class="nav primary" id="dlgOk">' + esc(okLabel || '确定') + '</button>' +
      '</div></div></div>';
    const ovl = document.getElementById('ovl');
    /* W2-12：L2 确认层**不销毁**下层 L1/L3；关闭后把下层原样恢复（取消时回到原面板）。 */
    const restoreUnder = function () {
      escRestore = null;
      root().innerHTML = '';
      if (underNodes) {
        try { underNodes.forEach(function (n) { root().appendChild(n); }); } catch (e) {}
      } else {
        root().innerHTML = underHTML;
      }
      try { if (underFocus && underFocus.isConnected && underFocus.focus) underFocus.focus({ preventScroll: true }); } catch (e) {}
    };
    escRestore = restoreUnder;
    const cancel = document.getElementById('dlgCancel');
    if (cancel) cancel.onclick = function () { restoreUnder(); onCancel && onCancel(); };
    const alt = document.getElementById('dlgAlt');
    if (alt) alt.onclick = function () { restoreUnder(); altOnOk && altOnOk(); };
    document.getElementById('dlgOk').onclick = function () { restoreUnder(); onOk && onOk(); };
    ovl.onclick = function (e) {
      if (e.target !== ovl) return;
      if (noCancel) { restoreUnder(); onOk && onOk(); }   // 不可取消：点遮罩 = 确认
      else { restoreUnder(); onCancel && onCancel(); }
    };
  }

  /* ---------------- JSON 展示卡（开局配置等） ---------------- */
  function jsonCard(title, desc, obj, onConfirm, confirmLabel) {
    root().innerHTML =
      '<div class="overlay ovl-l1" id="ovl"><div class="jsoncard">' +
      '<div class="dt">' + esc(title) + '</div>' +
      '<div class="dd">' + desc + '</div>' +
      '<pre>' + esc(JSON.stringify(obj, null, 2)) + '</pre>' +
      '<div class="dbtns">' +
      '<button class="nav" id="jsonBack">返回修改</button>' +
      (onConfirm ? '<button class="nav primary" id="jsonGo">' + esc(confirmLabel || '确认') + ' ▸</button>' : '') +
      '</div></div></div>';
    const ovl = document.getElementById('ovl');
    document.getElementById('jsonBack').onclick = closeOverlay;
    const go = document.getElementById('jsonGo');
    if (go) go.onclick = function () { closeOverlay(); onConfirm && onConfirm(); };
    ovl.onclick = function (e) { if (e.target === ovl) closeOverlay(); };
  }

  /* ---------------- 词条通用渲染（01 文档预览：名称/clue/来源/关键词/强关联/正文） ---------------- */
  function renderEntries(entries, source) {
    let h = '';
    entries.forEach(e => {
      const clue = e.tags && e.tags.indexOf('clue') !== -1;
      h += '<div class="' + (clue ? 'pvclue' : 'pvch') + '">' +
        '<div class="' + (clue ? 'pc-l' : 'pc-t') + '">' + esc(e.name) +
        (clue ? '<span class="pvkw" style="color:#6fae7a;border-color:#3a5242;background:#1e2a20;margin-left:6px;">clue</span>' : '') +
        (source ? '<span class="pvsrc">' + esc(source) + '</span>' : '') + '</div>';
      if (e.keywords && e.keywords.length) {
        h += '<div class="pvkwrow">' + e.keywords.map(k => '<span class="pvkw">' + esc(k) + '</span>').join('') + '</div>';
      }
      if (e.forceWith && e.forceWith.length) {
        h += '<div class="pc-b">强关联：' + e.forceWith.map(id => esc(OD.worldbookEntryName(id))).join(' / ') + '</div>';
      }
      h += '<div class="pc-b">' + esc(e.content) + '</div></div>';
    });
    return h;
  }

  /* 空关键词警告条目（对应编辑器保存校验） */
  function renderEntryWarn(e) {
    return '<div class="pvch pvwarn"><div class="pc-t">' + esc(e.name) +
      '<span class="warn-tag">⚠ 永不触发</span></div>' +
      '<div class="pc-b">非常驻 + 空关键词，此条目永远不会被注入（编辑器保存时警告）</div></div>';
  }

  /* ---------------- 剧本预览（08 二） ---------------- */
  function renderScriptPreview(data) {
    const llm = data.llm;
    let html = '<div class="pvmeta">id <b>' + esc(data.id) + '</b> · 支持 ' + data.modes.join(' / ') +
      ' · 关联世界书 <b>' + esc(data.worldbook) + '</b></div>';
    const secs = [['世界观', llm.worldview], ['开场背景', llm.opening], ['目标', llm.goal],
      ['结束条件', llm.endCondition], ['文风', llm.style], ['附加规则', llm.extra]];
    secs.forEach(s => {
      if (!s[1]) return;   // 空段跳过
      html += '<div class="pvblock"><div class="ph">' + s[0] + '</div><div class="pvtext">' + esc(s[1]) + '</div></div>';
    });
    html += '<div class="pvblock"><div class="ph">开场与规则</div>';
    if (llm.openingLine) html += '<div class="pvkv"><b>开场白</b> ' + esc(llm.openingLine) + '</div>';
    const extraRules = (llm.dmRules && llm.dmRules.extra) || [];
    html += '<div class="pvkv"><b>DM 规则</b> ' + (llm.dmRules && llm.dmRules.useDefault ? '内置反作弊 ✓' : '内置反作弊 ✗') +
      ' · 追加 ' + extraRules.length + ' 条' + (extraRules.length ? '：' + extraRules.map(esc).join('；') : '') + '</div>';
    if (llm.pool && llm.pool.length) html += '<div class="pvkv"><b>数据池</b> ' + llm.pool.join(' / ') + '</div>';
    html += '</div>';
    if (llm.entries && llm.entries.length) {
      html += '<div class="pvblock"><div class="ph">内嵌词条 · 剧本 ' + llm.entries.length + '</div>' +
        renderEntries(llm.entries, '剧本内嵌') + '</div>';
    }
    const sc = data.scene;
    html += '<div class="pvblock"><div class="ph">场景</div>' +
      '<div class="pvkv"><b>尺寸</b> ' + sc.gridWidth + '×' + sc.gridHeight +
      ' · <b>障碍</b> ' + sc.obstacles.length + ' 个 · <b>玩家位</b> ' + sc.spawns.filter(s => s.isPlayer).length + ' 个</div>';
    if (sc.defaultEnemies && sc.defaultEnemies.length) {
      html += '<div class="pvkv"><b>默认敌人</b> ' + sc.defaultEnemies.map(e => e.type + '×' + e.count).join(' / ') + '</div>';
    }
    return html + '</div>';
  }

  /* ---------------- 世界书预览（08 一） ---------------- */
  function renderWorldbookPreview(data) {
    const consts = data.entries.filter(e => e.priority === 'constant');
    const triggers = data.entries.filter(e => e.priority !== 'constant');
    const warn = triggers.filter(e => !(e.keywords && e.keywords.length));
    const okTriggers = triggers.filter(e => e.keywords && e.keywords.length);
    let html = '<div class="pvmeta">id <b>' + esc(data.id) + '</b></div>';
    html += '<div class="pvblock"><div class="pvtext">' + esc(data.description) + '</div></div>';
    html += '<div class="pvblock"><div class="ph">常驻词条 · ' + consts.length +
      ' <span class="pvsrc">constant · 开团进 systemPrompt</span></div>' +
      (consts.length ? renderEntries(consts) : '<div class="pvtext">无</div>') + '</div>';
    html += '<div class="pvblock"><div class="ph">触发词条 · ' + okTriggers.length +
      ' <span class="pvsrc">trigger · 关键词命中注入，解锁后本局常驻</span></div>' +
      (okTriggers.length ? renderEntries(okTriggers) : '<div class="pvtext">无</div>') + '</div>';
    if (warn.length) {
      html += '<div class="pvblock"><div class="ph">⚠ 警告条目 · ' + warn.length +
        ' <span class="pvsrc">编辑器保存时校验</span></div>' + warn.map(renderEntryWarn).join('') + '</div>';
    }
    return html;
  }

  /* 世界书词条名（forceWith 显示用）
     2026-09-24 修：原来只查**内置** `OD.WORLDBOOKS` ⇒ 自建世界书（含 seed 的深水城）的
     forceWith 在预览里显示成裸 id。改走合并层（内置 + worlds/ 自建）。 */
  OD.worldbookEntryName = function (id) {
    const all = (OD.store && OD.store.getAllWorldbooks) ? OD.store.getAllWorldbooks() : OD.WORLDBOOKS;
    for (const w of all) {
      const e = (w.entries || []).find(x => x.id === id);
      if (e) return e.name;
    }
    return id;
  };

  /* W2-12：ESC 关闭当前浮层；关闭后焦点由 closeOverlay/restoreUnder 还原。 */
  try {
    if (document.addEventListener) document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (!document.getElementById('ovl')) return;
      e.preventDefault();
      if (escRestore) { const r = escRestore; escRestore = null; r(); }
      else closeOverlay();
    });
  } catch (e) {}

  return { esc, toast, openOverlay, closeOverlay, confirmDlg, jsonCard,
    renderScriptPreview, renderWorldbookPreview, renderEntries };
})();
