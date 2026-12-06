/* ============================================================
   panel-multiplayer.js · 多人游戏（2026-08-28 v4：槽位卡即角色入口）
   职责边界：连接/房间/4 槽位等待区/开始游戏（队伍 = 槽位顺序：房主 + 客机提交 + AI 队友）；
   跑团世界由 game.js 处理（房主权威 + 阶段合并式 API + 广播）。
   - 槽位 = 核心交互：槽 1 = 房主（默认玩家一），客机按进房顺序填槽 2~4
   - 每人点自己的槽位卡 → 选/编辑角色（角色库/内置/世界书预设/新建自定义）——客机同样界面
   - 所有槽位卡可见全员选角状态（含 AI 队友）；+AI 是房主特权
   - 房主首次选角后弹「开局配置」（冒险书／规模；2026-09-25 起与建团页同一个下拉）→ 开始游戏队伍 = 槽位顺序
   - 无重连：离开即退出；房主离开 = 房间关闭（全员回主菜单）

   2026-10-27 用户（本轮）：「单机实际上就是没有开服，我创了个房间这样子，然后游玩。
   这个选项不用单独暴露出来，没开服还想游玩自动就路由到单机模式就可以了」
   ------------------------------------------------------------------
   ① 主菜单删掉【⟳ 继续游戏（本机）】+ `#panel-save` 整页（见 `panel-main.js` / `index.html`）。
   ② 进【🎲 开始/继续跑团】时：**本机服务没开**（`OD.localApi.state()` = down/closed）⇒ 直接落
      `state='local'` 的**本机模式页**（创房间 / 继续存档 / 尝试连接服务器）；
      连本机 ws 失败（localhost 目标）也同样落本机；连的是**别人的 IP** 失败时**不**自动落本机
      ——那是在尝试联机，给正常报错。
   ③ 本机房间 = **零 WebSocket 的同构房间**：`roomView()` 让房主等待区（槽位/开局配置/+AI/开始游戏）
      同一套代码同时服务联机与本机；`OD.net.connected` 始终 false ⇒ game.js 的 `mpActive()` false，
      整局按单机跑（自动存档 / 暂停菜单 / 存档管理照旧）。
   ④ 读档：本机房间「📂 读取存档继续」直接走 `OD.panelSave.loadSave`（战斗现场恢复、多人档确认都不变）。
   ============================================================ */
var OD = window.OD || {};

OD.panelMultiplayer = (function () {
  const $ = id => document.getElementById(id);
  const esc = OD.ui.esc;
  const DEFAULT_URL = 'ws://localhost:7788';

  /* ============================================================
     2026-10-27：本机房间（未开服的单机模式）——见文件头 2026-10-27 段
     ------------------------------------------------------------
     `localRoom` = 唯一状态源；非 null 时等待区/开局全部走它，**一个 WebSocket 都不开**。
     联机代码仍读 `OD.net.*`（本机模式下那些值不会被动到）。
     ============================================================ */
  let localRoom = null;   // { id, name, mode, me:{name,isHost:true}, players:[{slot,name,host,ai,charName}] } | null
  const isLocal = () => !!localRoom;
  /** 本机服务是不是**确定**没开（down/closed）——starting/running 都按"能连"处理，交给 WS 探测 */
  function serviceDown() {
    try {
      if (!OD.localApi || typeof OD.localApi.state !== 'function') return false;   // 测试/无探测：按能连
      const st = OD.localApi.state();
      return st === 'down' || st === 'closed';
    } catch (e) { return false; }
  }
  /** 目标地址是不是本机（localhost）——只有连本机失败才自动落单机；连朋友 IP 失败要正常报错 */
  function isLocalTarget(url) {
    const n = normalizeServerUrl(url || '');
    if (!n.ok) return false;
    const m = n.url.match(/^wss?:\/\/([^\/:]+|\[[^\]]+\])(?::\d+)?/i);
    const host = m ? m[1].toLowerCase() : '';
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  }
  /** 等待区代码的**房间门面**：本机房间 = 无 WebSocket 的同构房间；否则原样返回 `OD.net`。
      ⚠ 只包「等待区需要的只读 + 槽位同步 + 广播」这一小面；连接/建房/加入/协议订阅仍直接用 `OD.net`。 */
  function roomView() {
    if (!localRoom) return OD.net;
    return {
      get players() { return localRoom.players; },
      get me() { return localRoom.me; },
      get connected() { return false; },
      get roomId() { return localRoom.id; },
      isHost() { return true; },
      charName(slot, name) {
        const p = localRoom.players.find(x => x && x.slot === slot);
        if (p) p.charName = name;
      },
      aiSlot(slot, aiChar) {
        const i = localRoom.players.findIndex(x => x && x.slot === slot);
        if (!aiChar) { if (i >= 0) localRoom.players.splice(i, 1); return; }
        const nm = aiChar.name || aiChar.charName || 'AI';
        const rec = { slot: slot, name: nm, host: false, ai: true, disconnected: false, charName: aiChar.charName || nm };
        if (i >= 0) localRoom.players[i] = rec; else localRoom.players.push(rec);
      },
      adventuring() { /* 本机没有房间列表，无需标记 */ },
      broadcastToRoom(kind, data) { if (kind === 'room.view') viewSlots = data; },
      kick() { /* 本机没有其他玩家 */ },
      takeoverSlot() { /* 本机没有接管 */ }
    };
  }

  /* 2026-10-20 用户第 1 条（真机：「客机联机还是得完整输入 ws://（我的IP）:7788，希望抽象为直接填 IP」）——
     **地址归一化**：允许只填 `192.0.2.10` / `localhost` / `192.0.2.10:9000`。
     规则：① http(s) → ws(s)；② 没写 scheme 自动补 `ws://`；③ 没写端口补 `7788`；
     ④ 去掉首尾空白与尾斜杠；⑤ 只要主机为空就拒绝（给一句人话）。
     ⚠ 这是**纯函数**（不碰 DOM/网络），面板输入与测试共用这一份。 */
  function normalizeServerUrl(raw) {
    let v = String(raw == null ? '' : raw).trim().replace(/^[/~＝=]+/, '');
    if (!v) return { ok: false, url: '', error: '请填写服务器地址（房主的 IP，例如 192.0.2.10）' };
    v = v.replace(/\/+$/, '');   // 去尾斜杠（保留根路径）
    if (/^https:\/\//i.test(v)) v = 'wss://' + v.slice(8);
    else if (/^http:\/\//i.test(v)) v = 'ws://' + v.slice(7);
    else if (!/^wss?:\/\//i.test(v)) v = 'ws://' + v.replace(/^\/\//, '');
    const m = v.match(/^(wss?):\/\/([^\/]+)(\/.*)?$/i);
    if (!m) return { ok: false, url: '', error: '地址格式不对：填房主的 IP 或域名即可（例如 192.0.2.10）' };
    let host = m[2];
    const path = m[3] || '';
    if (!host) return { ok: false, url: '', error: '地址里缺少主机（IP / 域名）' };
    // 端口判定：IPv6 用 [..]:port，普通主机用 host:port；都没写就补 7788
    const hasPort = /^\[[^\]]+\]:\d+$/.test(host) || /^[^:]+:\d+$/.test(host);
    if (!hasPort) host += ':7788';
    return { ok: true, url: m[1].toLowerCase() + '://' + host + path };
  }
  OD.normalizeServerUrl = normalizeServerUrl;   // 测试缝（mp-preview 里锁三个例子）
  /** 2026-10-20 用户第 1 条（追加）：「IP 要单独一个填写框，组合成 ws://IP:7788 的部分隐藏来做」——
      把完整 URL 拆成 { ip, port } 供两个输入框回显；拆不出来就给默认端口。 */
  function splitServerUrl(raw) {
    const n = normalizeServerUrl(raw || DEFAULT_URL);
    if (!n.ok) return { ip: '', port: '7788', url: '' };
    const m = n.url.match(/^wss?:\/\/([^\/]+)(\/.*)?$/i);
    const host = m ? m[1] : '';
    const pm = host.match(/^(.*):(\d+)$/);
    return { ip: pm ? pm[1] : host, port: pm ? pm[2] : '7788', url: n.url, path: (m && m[2]) || '' };
  }
  OD.splitServerUrl = splitServerUrl;   // 测试缝
  /** 从两个输入框组合出连接地址（IP 里如果贴了完整 ws:// 地址就原样归一，不重复拼端口）。 */
  function composeServerForm() {
    const ipEl = $('mpServerIp'), portEl = $('mpServerPort');
    const ip = ((ipEl && ipEl.value) || '').trim();
    const port = ((portEl && portEl.value) || '7788').trim() || '7788';
    if (!ip) return '';
    if (/^wss?:\/\//i.test(ip)) return ip;
    return 'ws://' + ip + ((/:\d+$/.test(ip) || /\]:\d+$/.test(ip)) ? '' : ':' + port);
  }
  OD.composeServerForm = composeServerForm;   // 测试缝

  /* 2026-10-02 用户第 3 项：**上次连上的地址要记住**——刷新页面/隔天再进不用反复输入。
     `OD.store` 在 panel-multiplayer.js 之前加载（index.html 里 store.js 在它上面），加载期读没问题。 */
  function prefGet(k, dflt) { try { const p = OD.store.getPreference() || {}; return p[k] || dflt; } catch (e) { return dflt; } }
  function prefSet(k, v) { try { const p = OD.store.getPreference() || {}; if (p[k] !== v) { p[k] = v; OD.store.setPreference(p); } } catch (e) {} }
  let serverUrl = prefGet('mpServerUrl', DEFAULT_URL);
  let state = 'browse';        // browse / host / guest
  let backAction = null;       // 【← 返回】的一次性覆盖（默认行为随 state 走；只被"返回=离开房间"这类语义用）
  let pollTimer = null;        // 浏览页的房间列表轮询（让"房主创建后列表自动刷新"从口号变成真的）
  let roomMode = 'llm';
  let roomName = '';
  let guestChar = null;        // 客机已选角色（提交房主）
  let roomAdventuring = false; // 2026-08-29 房间冒险状态（join 时从 room.joined 拿——中途加入提醒/接管流程）
  let hostAssembly = null;     // 房主开局配置（冒险书／规模——首次选角色后弹层确认）
  /* 2026-09-24 ⑤：tier → 中文标签统一走 `OD.scopeOf`（原来手写 short/long/epic 三分支，
     档位改名/扩容就漂——`short` 这个 tier 其实早就不存在了）。未知值回退档位表的默认标签。 */
  const scopeLabelOf = s => OD.scopeOf(s).label;
  const fmtTime = iso => {   // 2026-08-30 读档列表时间戳
    if (!iso) return '';
    const d = new Date(iso);
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  };
  let hostChars = [];          // 房主自己的角色（槽 1）
  let guestChars = {};         // 房主：玩家名 → 提交角色
  let aiSlots = {};            // 房主：槽位号 → AI 队友角色 { 1: char, 2: char }
  let viewSlots = null;        // 客机：最新 room.view（4 槽渲染数据）
  let hostSetup = null;        // 客机：房主开局配置预览（冒险书／规模；2026-09-25 起与建团页同一个下拉）
  /* 2026-10-02 用户第 7 项：房主**选好但还没点「确认开局配置」**时的选择。
     原来只认 hostAssembly（已确认的）⇒ 队友一进房触发 renderHost → 下拉弹回 books[0]（用户："会直接刷新成默认"）。
     现在：选择一改就记在这里并广播给队友，重画时优先用它（"不刷新，而是从房主选项同步"）。 */
  let hostDraft = null;        // { bookId, scopeTier }
  let midJoin = false;         // 2026-08-31：中途加入/接管流程中——room.view/players 更新不覆盖槽位面板
  /* 2026-10-03 用户第 4 项（"明明没有进存档，但进房就弹接管选人界面"）：
     `renderClaimPick` 原来拿**自己本地全部旧存档**当接管候选（merge 里混了 `OD.store.getSaves()`）——
     只要本地还留着上一局的档，一进房就把"接管选人"顶出来，哪怕房主根本没开团。
     ⇒ 两道闸：① `roomAdventuring` 每次进房/回等待区都重新取（并订 room.status）；
                ② 接管面板**只认房主同步下来的那份存档**（保存中显示的等待态见 renderSaveWait）。 */
  /* ⚠ 不另立"档到没到"的布尔：**接管候选只读 `OD.store.getMpSave()`（房主 save.data 落的那份）**，
     它为空 ⇒ 候选自然为空，不需要第二个状态去跟数据打架。这里只记一个等待中的玩家名给等待页用。 */
  let claimWaitName = '';      // 正在等待房主存档的玩家名（renderSaveWait 用）
  let saveWaitTimer = null;    // 2026-10-05 用户第 3 条：拉档的 4 秒超时兜底（见 requestSaveFromHost）

  /** 2026-08-29 接管/重连的唯一收口（接管 / 占据 / AI 让位 / 房主主动让位都走这里）：
      改 owner + 清掉线标记 + 战斗单位同步 + 广播 claim.ok。2026-10-05 从 subscribe() 里提到模块作用域
      （房主"让位"弹窗 handoverTo 也要用它；原来只在订阅闭包里，外面拿不到）。 */
  function mpRestoreOwner(player, charName, force) {
    const s = OD.session.get();
    if (!s || !s.campaignId) return false;
    const p = (s.party || []).find(x => x.name === charName);
    if (!p) return false;
    // 2026-08-31 安全校验：重连只允许角色原主/prevOwner（防绕过 UI 的恶意请求）；
    // force = 房主已同意的接管（弹窗同意 / 房主主动让位）
    if (!force && p.owner !== player && p.prevOwner !== player) return false;
    // 2026-09-14 用户需求：**新加入**（不是重连）时告诉 DM——DM 完全不知道队伍多了个人，
    // 叙事里不会介绍他、也不会给他留位置。判据：这角色之前是不是就归他（原主/掉线原主 = 重连，不打扰）。
    const rejoining = (p.owner === player || p.prevOwner === player);
    p.owner = player;
    p.ai = false;
    delete p.prevOwner;   // 2026-08-30：恢复控制权清除掉线标记（重连/占据后角色归新主）
    if (!rejoining && OD.router && OD.router.current === 'game' &&
        OD.panelGame && OD.panelGame.announceJoin) {
      OD.panelGame.announceJoin(player);
    }
    const core = OD.battle && OD.battle.getCore ? OD.battle.getCore() : null;
    if (core) {
      const c = core.combatants.find(x => x.id === p.id);
      if (c) { c.owner = player; c.ai = false; }
    }
    OD.net.broadcastToRoom('claim.ok', { player, charName });
    if (OD.panelGame && OD.panelGame.mpIsHost && OD.panelGame.mpIsHost()) {
      /* 2026-10-03 用户新报第 3 项（真机：「同意后，房主侧队伍→角色 林间猎手那里还是显示 AI 操作，
         但实际已经是玩家操作了，应该只是 UI 文本没有同步」）——**确实是 UI 没同步**：
         p.owner 已经改对了，但队伍面板（game.js renderRight 的 ownerTag）没人重画，
         要等下一次快照/其它操作才更新。这里改完就地重画一次（房主自己的界面 + 槽位卡），
         客机侧由紧随其后的快照广播刷新。 */
      try { if (OD.panelGame.renderSide) OD.panelGame.renderSide(); } catch (e) {}
      OD.panelGame.broadcastSnapshot();
      /* ⚠ 战斗中才广播战斗态：mpBroadcastBattle 读的是 battle 模块的**模块级 B**，
         没有进行中的战斗时 B 是 null ⇒ 直接调会抛（2026-10-03 合并切片跑时踩到）。 */
      try { if (OD.battle && OD.battle.getB && OD.battle.getB() && OD.battle.mpBroadcastBattle) OD.battle.mpBroadcastBattle(); } catch (e) {}
    }
    OD.ui.toast(player + ' 已接管「' + charName + '」', 'ok');
    return true;
  }
  /* ---------------- 2026-10-05 用户第 3 条：中途加入的**房主侧** ----------------
     真机原话：「客机中途加入时……此时，主机那边什么提示都没有，客机无法加入，主机也无法选择让其接管的 AI。
     但是如果两人一起在房间里，然后进存档，客机倒是会默认接管第一个 AI 队友。逻辑上不一致。」
     ⇒ 房主侧补两件事：① 有人（冒险中）进房 → 房主**立刻**收到提示；
        ② 房主**主动**挑一个 AI 队友让位（原来是"客机点槽位 → 房主才弹窗"的单向流程，房主全程无感）。
     客机点 AI 卡申请接管那条路仍在（player.claim 弹窗），这里补的是房主主动的那一半。 */
  /* ⚠ 必须是 null 起步：第一次 room 更新只**记基线**、不提示——
     否则"房主自己在等待区重画一次"就会被当成"有人刚进来"（真机上就是每次刷新都弹让位窗）。 */
  let knownGuestNames = null;
  function announceMidJoin() {
    const list = (OD.net.players || []).filter(p => p.name && !p.host && !p.ai && !p.disconnected);
    if (knownGuestNames === null) { knownGuestNames = list.map(p => p.name); return; }
    const prev = new Set(knownGuestNames);
    const fresh = list.filter(p => !prev.has(p.name));
    knownGuestNames = list.map(p => p.name);
    if (!fresh.length || !roomAdventuring) return;
    fresh.forEach(p => {
      try { OD.ui.toast('「' + p.name + '」加入了房间（冒险中）——他需要一个角色', 'ok'); } catch (e) {}
      showHandoverPick(p.name);
    });
  }
  /** 房主：把某个 AI 队友的控制权**主动**交给刚进来的玩家（房主挑人，不再是客机求接管） */
  function showHandoverPick(playerName) {
    const s = OD.session.get();
    if (!s || !s.campaignId) return;
    /* 2026-10-21 用户（真机）：客机进入时房主弹的「让他接管哪个 AI 队友？」里居然列出了
       **德鲁伊的召唤物**（熊 / 巨蜘蛛 / 羊蹄人）—— 召唤物不是队友、不能被接管。
       判据与 B2 的槽位状态机同一口径：召唤物（summoned）/ 怪物 / 已死亡 一律不算可接管角色。 */
    const ais = (s.party || []).filter(p => p && p.owner === 'ai' &&
      !p.summoned && !p.monster && p.status !== 'dead');
    const rows = ais.map(p => '<button class="nav" data-hand="' + esc(p.name) + '" style="display:block;width:100%;text-align:left;margin:6px 0">' +
      '<b>' + esc(p.name) + '</b>' + (p.cls ? ' · ' + esc(p.cls) : '') + (p.level ? ' Lv' + p.level : '') +
      ' <span class="desc">（AI 队友）</span></button>').join('');
    const body = OD.ui.openOverlay('', { title: '🤝 让谁接管？', cls: 'popup' });
    body.innerHTML = '<div class="pvtext" style="font-size:15px;line-height:1.7">「<b>' + esc(playerName) + '</b>」加入了这个房间（冒险中）。' +
      (ais.length ? '让他接管哪个 AI 队友？' : '你的队伍里现在没有 AI 队友可让位——可以先在等待区加一个 AI 队友，或等他申请占据掉线角色。') + '</div>' +
      (rows || '') +
      '<div class="rowbtns" style="margin-top:12px;justify-content:flex-end"><button class="nav" id="handNo">暂不</button></div>';
    body.querySelectorAll('[data-hand]').forEach(el => {
      el.onclick = () => { OD.ui.closeOverlay(); handoverTo(playerName, el.dataset.hand); };
    });
    const no = $('handNo');
    if (no) no.onclick = () => {
      OD.ui.closeOverlay();
      /* 2026-10-05 用户复测：「房主拒绝，客机点再拉一次没有反应」——两个原因都在这里：
         ① 客人不知道房主拒了（原来只是关掉自己的窗）；
         ② `askedHandover` 是"只弹一次"的锁 ⇒ 客人再怎么点【再拉一次】，房主那边**再也不会弹**。
         ⇒ 关窗时：**撤锁** + 给客人回执（他能再请求，也能改点某个 AI 角色卡）。 */
      delete askedHandover[playerName];
      try { OD.net.broadcastToRoom('host.decline', { player: playerName }); } catch (e) {}
      OD.ui.toast('已告诉「' + playerName + '」暂不让位（他还可以再请求）', 'warn');
    };
  }
  /** 让位：角色改归该玩家（房主权威，force 跳过"原主"校验）+ 同步房间槽 + 腾出原来的 AI 槽 */
  function handoverTo(playerName, charName) {
    /* 2026-10-21：**第二道闸**——就算有人从控制台/旧快照调进来，召唤物也不许被接管
       （用户真机：熊 / 巨蜘蛛 / 羊蹄人 出现在「让谁接管」列表里）。 */
    const s0 = OD.session.get();
    const who = s0 && (s0.party || []).find(p => p && p.name === charName);
    if (who && (who.summoned || who.monster)) {
      OD.ui.toast('「' + charName + '」是召唤物/怪物，不是队友——不能把控制权交出去', 'warn');
      return;
    }
    if (!mpRestoreOwner(playerName, charName, true)) { OD.ui.toast('让位失败：队伍里没有「' + charName + '」', 'warn'); return; }
    /* 2026-10-05：满房先进来的那位占的是"待接管位"（pending）——交接要走 room.takeover
       （普通槽是 room.char）。判别看 players 里的 pending 标记。 */
    const slot = (OD.net.players || []).find(x => x.name === playerName);
    if (slot && slot.pending && OD.net.takeoverSlot) OD.net.takeoverSlot(slot.slot, charName);
    else if (slot && OD.net.charName) OD.net.charName(slot.slot, charName);
    Object.keys(aiSlots).forEach(k => {
      const c = aiSlots[k];
      if (c && (c.name === charName || c.charName === charName)) { try { OD.net.aiSlot(+k, null); } catch (e) {} delete aiSlots[k]; }
    });
    try { renderHost(); } catch (e) {}
    OD.ui.toast('已让「' + playerName + '」接管「' + charName + '」', 'ok');
  }
  /* ---------------- 协议订阅 ---------------- */
  let subscribed = false;
  function subscribe() {
    if (subscribed) return;
    subscribed = true;
    /* 2026-10-05 用户第 3 条复现：这两类"消息没发出去 / 被服务器拒绝"原来**完全不可见**，
       表现就是"点了按钮什么都没发生"。现在一律 toast + 控制台留痕。 */
    OD.net.on('err', e => { try { OD.ui.toast('⚠ 联机错误：' + ((e && e.msg) || '未知'), 'warn'); } catch (e2) {} });
    OD.net.on('sendfail', d => { try { OD.ui.toast('⚠ 消息没发出去（与服务器的连接已断开）：' + ((d && d.kind) || ''), 'warn'); } catch (e2) {} });
    OD.net.on('status', d => {
      paintConn(d.state);
      if (d.state === 'connected' && state === 'browse') refreshRooms();
      if (d.state === 'disconnected' && state !== 'browse') {
        OD.ui.toast('与服务器断开连接', 'warn');
        resetRoomState();
        OD.router.show('main');
      }
    });
    OD.net.on('room', d => {
      /* 2026-10-03 用户第 4 项：`players.update` 那条链在 net.js 里**不带 adventuring**，
         而 join 时带 ⇒ 每次进房都用真实值重取一次（有才取，别把服务端标记抹掉）。 */
      if (d && typeof d.adventuring === 'boolean') roomAdventuring = d.adventuring;
      if (state === 'host' && OD.net.isHost()) {
        announceMidJoin();   // 2026-10-05 用户第 3 条：冒险中有人进房 → 房主立刻知道 + 能就地让位
        broadcastView(); renderHost(); broadcastSetupState();
      }
      // 2026-08-31 修：midJoin（中途加入/接管槽位面板）期间不覆盖——此前房主广播 room.view → 客机 renderGuest 顶掉接管面板
      if (state === 'guest' && !midJoin) renderGuest();
    });
    /* 2026-10-03 用户第 4 项：房主开团/回房间的服务端回执（server.js 的 room.status 广播）——
       原来只有 join 那一刻会赋值，房主中途改状态客机完全不知道（陈旧标记 ⇒ 误弹接管面板）。 */
    OD.net.onApp('room.status', d => { if (d && typeof d.adventuring === 'boolean') roomAdventuring = !!d.adventuring; });
    OD.net.on('room.closed', d => {
      /* 2026-10-05 用户 I-1：房主离开 = 房关 ⇒ 客机**留在房间列表**（原来是直接回主菜单）。 */
      OD.ui.toast((d.msg || '房间已关闭') + '——已回到房间列表', 'warn');
      resetRoomState();
      show();
    });
    /* 2026-10-09 用户第 1 条：**被房主移出房间**——与 room.closed 分开提示，同样回到房间列表
       （服务器随后断开连接；这里先把本地房间状态清干净，免得残留槽位/角色显示）。 */
    OD.net.on('room.kicked', d => {
      OD.ui.toast((d && d.msg) || '你已被房主移出房间', 'warn');
      resetRoomState();
      show();
    });
    /* 2026-10-02 用户第 6 项：房主在冒险里点【返回房间】→ 广播全员一起回等待区
       （不再"主机带着客机们回主菜单"；各回各的会让客机掉队）。 */
    OD.net.onApp('room.return', () => { OD.ui.closeOverlay(); returnToRoom(); });
    // 2026-10-05：mpRestoreOwner 已提到模块作用域（房主主动"让位"也要用它，见 handoverTo）
    // 2026-08-29 接管/重连流程：客机请求（接管 = 房主弹窗同意；重连 = 自动恢复）→ owner 改回 + 广播 → 客机进场
    OD.net.onApp('player.reconnect', d => {
      // 2026-08-29 重连：玩家名匹配掉线槽——自动恢复角色（无需弹窗）
      if (!OD.net.isHost()) return;
      if (!mpRestoreOwner(d.player, d.charName)) {
        OD.ui.toast('重连恢复失败：队伍中没有「' + d.charName + '」', 'warn');
        // 2026-08-31：回执客机回槽位面板重选（此前永久卡"重连中"——本地存档角色房主会话可能不存在）
        OD.net.broadcastToRoom('claim.denied', { player: d.player, charName: d.charName });
      }
    });
    OD.net.onApp('player.claim', d => {
      if (!OD.net.isHost()) return;
      const s = OD.session.get();
      if (!s || !s.campaignId) { OD.ui.toast('尚未开团，无需接管', 'warn'); return; }
      const deny = reason => {
        OD.ui.toast('「' + d.charName + '」' + reason, 'warn');
        OD.net.broadcastToRoom('claim.denied', { player: d.player, charName: d.charName });   // 2026-08-31：回执客机（否则永远卡"等待同意"）
      };
      const p = (s.party || []).find(x => x.name === d.charName);
      if (!p) { deny('不在队伍中'); return; }
      const onlineNames = new Set((OD.net.players || []).filter(x => x.name && !x.ai && !x.disconnected).map(x => x.name));
      // 2026-08-31 占据规则（用户）：
      // · owner/prevOwner = 请求者 → 直接恢复（名字匹配语义，无需弹窗）
      // · 掉线角色（prevOwner）→ 房主弹窗同意（控他人需批准）
      // · AI/无人控制（owner='ai' 无 prevOwner）→ 直接放行（玩家从槽位卡明确选择）
      // · 名称不符（owner 是不在线的其他玩家名/旧存档主）→ 房主弹窗同意（2026-08-31 新需求：同意后控制玩家名绑定新玩家）
      if (p.owner === d.player || p.prevOwner === d.player) { mpRestoreOwner(d.player, d.charName); return; }
      if (p.prevOwner) {
        const body = OD.ui.openOverlay('', { title: '⚔ 接管请求', cls: 'popup' });
        body.innerHTML = '<div class="pvtext" style="font-size:15px;line-height:1.7">「<b>' + esc(d.player) + '</b>」想要控制「<b>' + esc(p.name) + '</b>」的角色' +
          '（<span class="desc">原主 ' + esc(p.prevOwner) + ' · 掉线中</span>），是否同意？</div>' +
          '<div class="rowbtns" style="margin-top:14px;justify-content:flex-end">' +
          '<button class="nav" id="claimNo">不同意</button>' +
          '<button class="nav primary" id="claimYes">同意接管</button></div>';
        $('claimYes').onclick = () => { OD.ui.closeOverlay(); mpRestoreOwner(d.player, d.charName, true); };
        $('claimNo').onclick = () => { OD.ui.closeOverlay(); deny('接管被拒绝（原主 ' + esc(p.prevOwner) + ' 的掉线角色）'); };
        return;
      }
      // 2026-09-02 用户：AI 角色被客机选择也需房主弹窗同意（原自动放行）——拒绝后客机可重新申请
      if (p.owner === 'ai') {
        const aiBody = OD.ui.openOverlay('', { title: '⚔ 接管请求（AI 角色）', cls: 'popup' });
        aiBody.innerHTML = '<div class="pvtext" style="font-size:15px;line-height:1.7">「<b>' + esc(d.player) + '</b>」想要控制 AI 角色「<b>' +
          esc(p.name) + '</b>（🤖 AI）」，是否同意？</div>' +
          '<div class="rowbtns" style="margin-top:14px;justify-content:flex-end">' +
          '<button class="nav" id="claimAiNo">不同意</button>' +
          '<button class="nav primary" id="claimAiYes">同意控制</button></div>';
        $('claimAiYes').onclick = () => { OD.ui.closeOverlay(); mpRestoreOwner(d.player, d.charName, true); };
        $('claimAiNo').onclick = () => { OD.ui.closeOverlay(); deny('（AI 角色）控制被拒绝'); };
        return;
      }
      if (onlineNames.has(p.owner)) {
        deny('有控制者（' + esc(p.owner) + '）——不可占据');
        return;
      }
      // 名称不符（2026-08-31 用户）：允许点加入 → 房主弹窗同意；同意后存档角色控制玩家名绑定新玩家
      const body = OD.ui.openOverlay('', { title: '⚠ 名称不符接管请求', cls: 'popup' });
      body.innerHTML = '<div class="pvtext" style="font-size:15px;line-height:1.7"><b>' + esc(d.player) + '</b> 正试图控制一个玩家名与存档不一致的角色「<b>' + esc(p.name) + '</b>」' +
        '（<span class="desc">原主 ' + esc(p.owner) + '</span>），是否允许？<br><span style="color:var(--text-dim);font-size:12px">允许后，此存档该角色的控制玩家名将和新玩家绑定。</span></div>' +
        '<div class="rowbtns" style="margin-top:14px;justify-content:flex-end">' +
        '<button class="nav" id="claimNo">不允许</button>' +
        '<button class="nav primary" id="claimYes">允许</button></div>';
      $('claimYes').onclick = () => { OD.ui.closeOverlay(); mpRestoreOwner(d.player, d.charName, true); };
      $('claimNo').onclick = () => { OD.ui.closeOverlay(); deny('接管被拒绝（玩家名与存档不一致）'); };
    });
    /* 2026-09-26 用户第 1 项：客机**带自己的新角色**申请加入（空位）——房主弹窗同意后：
       角色进队（`session.addCompanion`，与建团同一套构造）+ 槽位 charName + **合并式请求列表告诉 DM**（`announceJoin`）。 */
    OD.net.onApp('player.join', d => {
      if (!OD.net.isHost()) return;
      const s = OD.session.get();
      if (!s || !s.campaignId) { OD.ui.toast('尚未开团，无需加入', 'warn'); return; }
      const ch = d.char || {};
      const denyJoin = reason => {
        OD.ui.toast('「' + (ch.name || d.player) + '」' + reason, 'warn');
        OD.net.broadcastToRoom('claim.denied', { player: d.player, charName: ch.name || '' });
      };
      if (!ch.name) { denyJoin('角色数据不合法'); return; }
      if ((s.party || []).some(p => p && p.name === ch.name)) { denyJoin('同名角色已在队伍中'); return; }
      /* ===== 2026-10-21 任务 B2-b · **房间只有 4 个槽位**，带新角色加入必须占一个空槽 ===== 用户真机：
         "点带入新角色加入，客机选个新角色，冒险队伍会变成 5 个人"。
         根因：`session.addCompanion` 只往 `s.party` 末尾 push，没人看槽位还剩几个。
         现在用**同一份纯函数**（mpSlotPlan，与客机面板同一真源）先算账：
         ① 队伍里"人"的角色（扣掉怪物/召唤物/NPC/龙套）必须 < 4 —— 这就是"必须占一个空槽"：
            4 个座位最多 4 个人，新角色只能补最后一个空位；
         ② 落槽用请求里带的 slot（必须是**他自己那个座位**或真空位），否则退回按玩家名找座位。 */
      const seatOf = (OD.net.players || []).find(x => x && x.name === d.player) || null;
      const joinPlan = mpSlotPlan({
        party: (s.party || []), players: OD.net.players || [], myName: (OD.net.me && OD.net.me.name) || '',
        npcNames: (s.npcs || []).map(n => n && n.name).filter(Boolean),
        bitpartNames: (s.bitparts || []).map(b => b && b.name).filter(Boolean)
      });
      if (!seatOf) { denyJoin('你不在房间槽位里了——请退出重进房间'); return; }
      if (joinPlan.teamSize >= 4) {
        denyJoin('队伍已经有 4 个角色（房间只有 4 个槽位）——请先在槽位列表里接管一个现有角色');
        return;
      }
      const body = OD.ui.openOverlay('', { title: '🎉 新伙伴加入请求', cls: 'popup' });
      body.innerHTML = '<div class="pvtext" style="font-size:15px;line-height:1.7">「<b>' + esc(d.player) + '</b>」想带着角色「<b>' + esc(ch.name) + '</b>」' +
        '（' + esc(ch.race || '') + (ch.cls ? ' · ' + esc(ch.cls) : '') + (ch.level ? ' Lv' + ch.level : '') + '）加入冒险，是否同意？<br>' +
        '<span style="color:var(--text-dim);font-size:12px">同意后这个角色进入队伍，并会在下一轮合并请求里告诉 DM"有新伙伴加入"。</span></div>' +
        '<div class="rowbtns" style="margin-top:14px;justify-content:flex-end">' +
        '<button class="nav" id="joinNo">不同意</button>' +
        '<button class="nav primary" id="joinYes">同意加入</button></div>';
      $('joinYes').onclick = () => {
        OD.ui.closeOverlay();
        const r = (OD.session.addCompanion ? OD.session.addCompanion(ch, d.player) : { ok: false, reason: '接口未加载' });
        if (!r.ok) { denyJoin('加入失败：' + r.reason); return; }
        /* 2026-10-21 任务 B2-b：角色落在他点的那张**空位卡**上（那本来就是他的座位）；
           请求里没带座位号、或带的是别人的座位 ⇒ 退回"按玩家名找座位"。
           ⚠ 绝不因为"座位号相同"就把角色默认归谁（B2-c 的铁律）。 */
        const wantSlot = (d.slot == null || d.slot === '') ? null : Number(d.slot);
        const mineSeat = (OD.net.players || []).find(x => x && x.name === d.player && !x.ai) || null;
        const slotOk = (wantSlot != null && !isNaN(wantSlot) && (wantSlot >= 0) && (wantSlot < 4) &&
          ((OD.net.players || []).some(x => x && x.slot === wantSlot && (x.name === d.player || !x.name))));
        const targetSlot = slotOk ? wantSlot : (mineSeat ? mineSeat.slot : (seatOf && seatOf.slot));
        if (targetSlot != null && OD.net.charName) OD.net.charName(targetSlot, ch.name);
        if (OD.panelGame && OD.panelGame.announceJoin) OD.panelGame.announceJoin(d.player);   // 合并请求：告诉 DM
        OD.net.broadcastToRoom('claim.ok', { player: d.player, charName: ch.name });
        if (OD.panelGame && OD.panelGame.mpIsHost && OD.panelGame.mpIsHost()) {
          if (OD.panelGame.renderSide) OD.panelGame.renderSide();
          if (OD.panelGame.broadcastSnapshot) OD.panelGame.broadcastSnapshot();
        }
        OD.ui.toast('已同意 ' + d.player + ' 带着「' + ch.name + '」加入', 'ok');
      };
      $('joinNo').onclick = () => { OD.ui.closeOverlay(); OD.net.broadcastToRoom('claim.denied', { player: d.player, charName: ch.name }); };
    });
    /* 2026-10-05：房主点了【暂不】（让位窗）——必须让客人**看见**，否则他只会觉得"点了没反应" */
    OD.net.onApp('host.decline', d => {
      if (!OD.net.me || d.player !== OD.net.me.name) return;
      OD.ui.toast('房主暂不安排让位——你可以再点【🔄 再拉一次】，或直接点下面的 AI 角色卡申请接管', 'warn');
      if (state === 'guest' && midJoin) renderSaveWait(claimWaitName || OD.net.me.name, false, true);
    });
    OD.net.onApp('claim.denied', d => {   // 2026-08-31：房主拒绝接管 → 回接管选择重新挑
      if (!OD.net.me || d.player !== OD.net.me.name) return;
      OD.ui.toast('接管被拒绝：' + (d.charName || '该角色'), 'warn');
      renderClaimPick(OD.net.me.name);
    });
    OD.net.onApp('claim.ok', d => {
      if (d.player !== (OD.net.me && OD.net.me.name)) return;
      midJoin = false;   // 2026-08-31：接管完成 → 恢复正常 guest 渲染
      /* 2026-10-03 用户第 3 项：客机侧也把"这角色现在归谁"的文案同步（队伍面板的 ownerTag 读 owner）。 */
      try { if (OD.panelGame && OD.panelGame.renderSide) OD.panelGame.renderSide(); } catch (e) {}
      OD.ui.toast('已接管角色「' + d.charName + '」——进入冒险', 'ok');
      if (OD.panelGame && OD.panelGame.show) OD.panelGame.show();   // 进场（快照/战斗广播继续同步）
    });
    OD.net.onApp('player.char', d => {
      // 2026-08-29 用户：不同玩家不允许选同一角色——房主侧重复校验（防绕过 UI 的并发提交）
      const dup = (hostChars[0] && hostChars[0].id === d.char.id) ||
        Object.values(guestChars).some(c => c && c.id === d.char.id) ||
        Object.values(aiSlots).some(c => c && c.id === d.char.id);
      if (dup) { OD.ui.toast('拒绝：角色「' + d.char.name + '」已被其他玩家选择', 'warn'); return; }
      guestChars[d.player] = d.char;
      // 2026-08-29 槽位角色名同步（掉线保留槽的接管候选——重连/接管按名字匹配）
      const pslot = (OD.net.players || []).find(p => p.name === d.player);
      if (pslot) OD.net.charName(pslot.slot, d.char.name);
      // 2026-08-28 修：broadcastView 只更新广播数据——必须 renderHost 刷新房主本地槽位卡（此前客机选完房主看不到）
      if (state === 'host' && OD.net.isHost()) { broadcastView(); renderHost(); }
      if (OD.panelGame && OD.panelGame.mpIsHost && OD.panelGame.mpIsHost()) OD.panelGame.broadcastSnapshot();
    });
    OD.net.onApp('room.view', d => {   // 客机：槽位视图渲染
      viewSlots = d;
      if (state === 'guest' && !midJoin) renderGuest();
    });
    OD.net.onApp('host.setup', d => {   // 客机：开局配置预览（房主编辑广播）
      hostSetup = d;
      if (state === 'guest' && !midJoin) renderGuest();
    });
    OD.net.onApp('game.start', d => {   // 2026-08-28 修：game.js 的订阅只在 show() 注册——客机从未进 game 面板收不到广播；
      // 由 panelMultiplayer 兜底转发（panelGame.show 内部 mpIsGuest → mpShow + 注册后续订阅）
      if (OD.panelGame && OD.panelGame.show) OD.panelGame.show();
    });
  }
  function resetRoomState() {
    guestChar = null; hostChars = []; hostAssembly = null; guestChars = {}; aiSlots = {}; viewSlots = null; hostSetup = null;
    midJoin = false;
    claimWaitName = '';                           // 2026-10-03 用户第 4 项：换房间/断开时接管等待态一并复位
    stopSaveWaitTimer();                          // 2026-10-05：拉档超时计时器也停（别在别的房间/主菜单里回调）
    knownGuestNames = null;                       // 2026-10-05：中途加入提示的基线复位（下次进房重新记，别拿旧房的人比）
    saveAskCount = 0;                             // 2026-10-05：拉档计数一并复位
    Object.keys(askedHandover).forEach(k => { delete askedHandover[k]; });
    roomAdventuring = false;                      // 用户第 4 项：冒险标记也复位（原来从 join 之后一直留着）
  }

  /** 2026-09-14 用户真机：等待区 3/4 槽残留着**很久以前的** AI 名字（铁臂/老兵泽尔），
      队伍里根本没有他们——新玩家看到以为是"位置被占了"，还会被服务器按"冒险中 AI 占位不可顶替"挡回去
      （server-core 的 joinRoom：`!room.adventuring` 才允许顶 AI 槽）。
      AI 占位的**使命**（开团时组成队伍）在 session.begin 时已经完成——他们现在是 party 成员，占位没有意义。
      所以：**进入冒险即清空 AI 占位槽**（服务端 room.ai 一并移除 → players.update 广播 → 全员槽位面板
      立刻显示为「空位」），新玩家可以直接选/创角色进来；战斗/接管流程读的是 party，不受影响。 */
  function clearStaleAiSlots() {
    const R = roomView();
    Object.keys(aiSlots).forEach(si => { try { R.aiSlot(+si, null); } catch (e) {} delete aiSlots[si]; });
  }

  function loadIntoRoom(s) {
    if (!s) return;
    /* 2026-10-27：本机房间读档**没有房间这一层** —— 直接走唯一读档入口
       （战斗现场恢复、多人档确认、mode 分流都在 `OD.panelSave.loadSave` 里，别再抄一份）。 */
    /* ⚠ 两个入口都算"本机"：① 已在本机房间里（isLocal）
          ② 还停在单机模式页（state==='local'，从「📂 读取存档…」进来）——此时 localRoom 还是 null，
             不这样判就会掉进下面**联机读档**分支（找 OD.net 分控制权、广播 game.start）。 */
    if (isLocal() || state === 'local') {
      /* 本机房间保留（暂停菜单的【🏠 返回房间】还能回来换本书再开一局）；
         读档本身走唯一入口 `OD.panelSave.loadSave`（含战斗现场恢复 / 多人档确认）。 */
      OD.ui.closeOverlay();
      OD.panelSave.loadSave(s);
      return;
    }
    if (s.mode !== 'llm') { OD.ui.toast('仅支持 LLM 团存档多人继续（OpenDice 请单机）', 'warn'); return; }
    OD.ui.closeOverlay();
    OD.session.load(s);
    // 2026-08-31 控制权分配（用户链路：房主建房不选角 + 客机在场 → 读档）：
    // 在场玩家（房主+客机）按玩家名匹配存档 owner → 控制权保留；不在场 → 掉线（prevOwner+AI 接管，可请求占据）；
    // 老档 owner='host' 角色归当前房主。与客机槽位位置无关——按名字匹配，不挤占
    const meName2 = OD.net.me && OD.net.me.name;
    const online = new Set((OD.net.players || []).filter(p => p.name && !p.ai && !p.disconnected).map(p => p.name));
    (s.party || []).forEach(p => {
      if (!p.owner) { p.owner = 'ai'; p.ai = true; return; }
      if (p.owner === 'host') {
        // 2026-09-01 修：老档 AI 队友（owner 'host' + ai 标记）→ 归 'ai' 保留自动——原直接归房主+清 ai
        // → AI 队友变普通角色（联机实测：AI 不自动，全部角色 owner=房主 ai=false）
        if (p.ai) p.owner = 'ai';
        else p.owner = meName2;
        return;
      }
      if (online.has(p.owner)) { p.ai = false; return; }   // 在场玩家 → 控制权归他（清 AI 残留——canOperate 先查 p.ai）
      if (p.owner !== 'ai' && !p.prevOwner) { p.prevOwner = p.owner; p.owner = 'ai'; p.ai = true; }
    });
    console.log('[读档分配] 在场玩家=' + [...online].join('、') + ' ｜ party=' +
      (s.party || []).map(p => p.name + '(' + p.owner + ',ai:' + !!p.ai + (p.prevOwner ? ',prev:' + p.prevOwner : '') + ')').join(' / '));
    // 在场玩家角色名同步到各自服务端槽位（中途加入面板/等待区显示准确——不只房主）
    (OD.net.players || []).forEach(sl => {
      if (sl.name && !sl.ai && !sl.disconnected) {
        const c2 = (s.party || []).find(p => p.owner === sl.name);
        if (c2 && OD.net.charName) OD.net.charName(sl.slot, c2.name);
      }
    });
    OD.net.adventuring(true);
    clearStaleAiSlots();   // 2026-09-14 用户真机：等待区残留旧 AI 名字 → 进冒险即清（见函数注释）
    OD.net.broadcastToRoom('game.start', {});
    setTimeout(() => { if (OD.panelGame && OD.panelGame.mpIsHost()) OD.panelGame.broadcastSnapshot(); }, 400);
    /* ⚠⚠ 2026-10-06 真机 I-5 的**真根因**：多人读档走的是**这条**路径（不是 `OD.panelSave.loadSave`）——
       原来直接 `router.show('game')` ⇒ 档里的战斗现场**从来没被恢复过**。
       用户原话：「存档是能正常加载，只是没加载战斗」+ `i5` 自检里 `⑥ 最近 [I5] 记录（0 条）`
       （一行追踪都没有 = 根本没走 loadSave 那条链）⇒ 存档槽标着「⚔ 战斗中 5 个单位」也白搭。
       口径与 `panel-save.loadSave` **完全一致**：能恢复 ⇒ 进战斗界面（并把战斗态广播给客机）；
       不能 ⇒ 按普通档进冒险界面，但**必须说出来**（有 battle 却恢复失败时 toast + 控制台）。 */
    let resumed2 = false, why2 = '';
    if (s.battle && OD.battle && OD.battle.resume) {
      try { resumed2 = !!OD.battle.resume(s.battle); }
      catch (e) { why2 = (e && e.message) || String(e); console.warn('恢复战斗失败（按普通档进入）', e); }
      if (!resumed2 && !why2) why2 = '战斗现场数据不完整（缺少单位列表）';
    }
    if (!resumed2) OD.router.show('game');
    else if (OD.battle.mpBroadcastBattle) { try { OD.battle.mpBroadcastBattle(); } catch (e) {} }   // 客机跟着进战斗视图
    if (!resumed2 && s.battle) {
      OD.ui.toast('⚠ 这份档有战斗现场，但恢复失败（已按普通档进入）：' + why2, 'warn');
      console.warn('⚠ 战斗现场恢复失败：' + why2 + '｜battle=' + JSON.stringify({ v: s.battle.v, units: (s.battle.units || []).length, round: s.battle.round }));
    }

    OD.ui.toast('已读档继续：「' + (s.saveName || s.script) + '」' + (resumed2 ? '（已恢复战斗现场）' : '') +
      '——按存档控制权分配（AI/无人直接接管，掉线角色需你同意）', 'ok');
  }

  /* ---------------- 槽位视图（房主权威组装 4 槽） ---------------- */
  function charInfoOf(name) {
    const c = guestChars[name];
    return c ? { name: c.name, sub: c.race + ' · ' + c.cls + ' Lv' + (c.level || 1) } : { name: '', sub: '' };
  }
  function buildView() {
    // 2026-08-29 槽位以服务端为准（playersOf 带 ai/disconnected/charName——AI 占位/掉线保留/接管匹配）
    // 2026-10-27：本机房间由 roomView() 提供同构 players/me（零网络）。
    const R = roomView();
    const players = R.players || [];
    const meName = R.me && R.me.name;
    return { me: meName, slots: [0, 1, 2, 3].map(si => {
      const p = players.find(x => x.slot === si);
      if (p) {
        const ci = p.name === meName ? { name: hostChars[0] ? hostChars[0].name : '', sub: hostChars[0] ? hostChars[0].race + ' · ' + hostChars[0].cls + ' Lv' + (hostChars[0].level || 1) : '' }
          : p.ai ? charInfoOf(p.name) : charInfoOf(p.name);
        return { slot: si, name: p.name, host: !!p.host, ai: !!p.ai, disconnected: !!p.disconnected,
          charName: p.charName || ci.name, charSub: ci.sub };
      }
      return { slot: si, name: null, host: false, ai: false, disconnected: false };
    }) };
  }
  /** 房主：重建槽位视图并广播（全员渲染同一份） */
  function broadcastView() {
    const R = roomView();
    if (!R.isHost()) return;
    const view = buildView();
    R.broadcastToRoom('room.view', view);
    viewSlots = view;
  }

  /* ---------------- 槽位卡（点击自己的槽 = 选/编辑角色） ---------------- */
  function slotCardHtml(s) {
    const R = roomView();
    const meName = R.me && R.me.name;
    const isMe = s.name === meName;
    let title, badge, sub, btn = '', cls = '';
    if (s.ai) {
      title = '🤖 ' + esc(s.name); badge = '<span class="badge gold">AI 队友</span>'; sub = esc(s.charSub || '');
      if (R.isHost()) btn = '<button class="action" data-ai-rm="' + s.slot + '" title="移除 AI 队友">✕</button>';
    } else if (s.disconnected) {
      // 2026-08-29 掉线保留槽：AI 接管中，可重连/接管
      title = esc(s.name) + ' <span class="badge red">掉线</span>'; badge = '<span class="badge gold">AI 接管中</span>';
      sub = s.charName ? esc(s.charName) + '　<span class="desc">等待重连或接管…</span>' : '<span class="desc">等待重连…</span>';
    } else if (s.name) {
      /* 2026-10-27：本机房间里没有"房主"这个概念——槽 1 就是"我"。 */
      title = esc(s.name) + (isLocal() ? ' <span class="badge green">我</span>'
        : (s.host ? ' <span class="badge gold">👑 房主</span>' : (isMe ? ' <span class="badge green">我</span>' : '')));
      badge = '<span class="badge green">✔</span>';
      sub = s.charName ? esc(s.charName) + '　' + esc(s.charSub)
        : (isMe ? '<span class="desc">点击选择角色…</span>' : '<span class="desc">选择角色中…</span>');
      if (isMe) { cls = ' pick'; btn = '<button class="action" data-slot-pick="' + s.slot + '">' + (s.charName ? '更换角色' : '选择角色') + '</button>'; }
      /* 2026-10-09 用户第 1 条（真机「房主在房间等待时不能踢出玩家」）：房主可以把在线真人移出房间。
         等待区/冒险中都给（服务端按 hostSlot 判权，客户端按钮只是入口）。房主自己的槽不给（离开 = 关房）。 */
      if (R.isHost() && !s.host && !isMe && !isLocal()) {
        btn += '<button class="action danger" data-slot-kick="' + s.slot + '" title="把这位玩家移出房间">⛔ 移出</button>';
      }
    } else {
      // 2026-10-27：本机房间没人能"加入"——别写「玩家N / 等待加入…」误导，直接说槽位 + 可加 AI。
      title = isLocal() ? ('槽 ' + (s.slot + 1)) : ('玩家' + (s.slot + 1));
      badge = '<span class="badge">空位</span>';
      sub = '<span class="desc">' + (isLocal() ? '本机空位（可 + AI 队友）' : '等待加入…') + '</span>';
      if (R.isHost()) btn = '<button class="action" data-ai-add="' + s.slot + '">+ AI 队友</button>';
    }
    return '<div class="mp-slot' + cls + '"><div class="ms-top"><div class="ms-name">' + title + '</div>' + badge + '</div>' +
      '<div class="ms-sub">' + sub + '</div>' + (btn ? '<div class="ms-btn">' + btn + '</div>' : '') + '</div>';
  }
  function bindSlotEvents() {
    document.querySelectorAll('[data-slot-pick]').forEach(x => x.onclick = () => pickOwnChar());
    /* 2026-10-09 用户第 1 条：房主踢人（二次确认；被踢方会收到明确提示，不是静默掉线） */
    document.querySelectorAll('[data-slot-kick]').forEach(x => x.onclick = () => {
      const si = +x.dataset.slotKick;
      const who = ((viewSlots && viewSlots.slots) || []).find(s => s.slot === si);
      const nm = (who && who.name) || ('玩家' + (si + 1));
      OD.ui.confirmDlg('移出玩家', '把 <b>' + esc(nm) + '</b> 移出房间？<br>' +
        '<span class="desc">他会立刻断开并回到房间列表（不是掉线保留，无法靠同名重连回来）。</span>',
        () => { roomView().kick(si); }, '⛔ 移出');
    });
    document.querySelectorAll('[data-ai-add]').forEach(x => x.onclick = () => pickAiChar(+x.dataset.aiAdd));
    document.querySelectorAll('[data-ai-rm]').forEach(x => x.onclick = () => {
      delete aiSlots[+x.dataset.aiRm];
      roomView().aiSlot(+x.dataset.aiRm, null);   // 2026-08-29 服务端 AI 槽移除（本机 = 本地槽位表）
      broadcastView();
      renderHost();
    });
  }
  function renderSlotsCard(extraHint) {
    // 2026-08-31 修：viewSlots 未收到广播（加入残留房/房主不再广播）→ 渲染 4 个空槽，不 crash（null.slots）
    const slots = viewSlots && viewSlots.slots
      ? viewSlots.slots
      : [0, 1, 2, 3].map(si => ({ slot: si, name: null, host: false, ai: false, disconnected: false }));
    return '<div class="card mp-block"><div class="cardtitle">队伍槽位 <span class="hint">' +
      (isLocal() ? '本机 · 点槽 1 选角色，空槽可 +AI 队友' : '点自己的槽位选择角色 · 全员可见') + '</span></div>' +
      '<div class="mp-slots">' + slots.map(slotCardHtml).join('') + '</div>' +
      (extraHint ? '<div class="pvtext" style="margin-top:6px;color:var(--text-dim)">' + extraHint + '</div>' : '') + '</div>';
  }

  /* ---------------- 角色选择（每人点自己的槽位 → 统一弹层） ---------------- */
  /** 角色选择弹层（房主/客机/AI 共用）：角色库 + 内置 + 世界书预设（现算 HP/AC）+ 新建自定义
      2026-08-29 用户：不同玩家不允许选同一角色——takenIds/takenNames 已占用集合（行禁用 + 徽标） */
  function openCharPicker(title, onPick, takenIds, takenNames, claimRows, onClaim) {
    const takenId = takenIds || new Set();
    const takenNm = takenNames || new Set();
    const body = OD.ui.openOverlay('', { title: title + ' <span class="suffix">可新建自定义</span>', cls: 'popup' });
    // 2026-08-30 占据区（团已开的冒险角色——AI/无人控制，直接选不新建；玩家用过的留重连）
    const claimHtml = (claimRows && claimRows.length)
      ? '<div class="pvhead" style="margin:4px 0 6px">⚔ 占据冒险角色 <span class="hint">团已开 · 直接接管（不新建角色）</span></div>' +
        claimRows.map(r =>
          '<div class="chrow" data-claim="' + esc(r.name) + '" style="cursor:pointer">' +
          '<div class="av">' + esc(r.avatar || '🧙') + '</div>' +
          '<div class="info"><div class="nm">' + esc(r.name) + ' <span class="badge gold">可占据</span></div>' +
          '<div class="sub">' + esc(r.cls || '') + ' · Lv' + (r.level || 1) + '</div></div>' +
          '<div class="bads"><span class="badge gold">HP ' + (r.hp ?? '—') + '</span><span class="badge">AC ' + (r.ac ?? '—') + '</span></div></div>').join('') +
        '<div class="pvhead" style="margin:8px 0 6px">或从角色库选择（新角色）</div>'
      : '';
    const rows = [];
    OD.store.getCharacters().forEach(c => rows.push({ c, tag: '' }));
    OD.LIBRARY.forEach(c => rows.push({ c, tag: '内置' }));
    OD.PRESETS.forEach(p => {   // 世界书预设：按等级现算（与 panel-start renderLibrary 同款）
      const cls = OD.CLASSES.find(x => x.id === p.cls);
      const hd = parseInt(String(cls && cls.hitDice || 'd8').slice(1), 10);
      const avgHp = { 6: 4, 8: 5, 10: 6, 12: 7 }[hd] || 5;
      const lv = p.level || 1;
      /* 2026-09-24 修：熟练加值原来写死三档（`lv>=9?4:lv>=5?3:2`），与 `panel-start` 用的
         `OD.PROF_BY_LEVEL` **已漂**（L13+ 应该是 +5/+6）⇒ 同一个预设角色在两个面板里攻值不同。
         收口到唯一真源 `OD.PROF_BY_LEVEL`。 */
      const prof = (OD.PROF_BY_LEVEL && OD.PROF_BY_LEVEL[lv]) || 2;
      rows.push({ c: {
        id: p.id, name: p.name, cls: cls ? cls.name : '',
        race: OD.RACES.find(x => x.id === p.race).name + (p.subrace ? '·' + OD.RACES.find(x => x.id === p.race).subraces.find(x => x.id === p.subrace).name : ''),
        hp: cls.baseHp + OD.mod(p.attrs.con) + (lv - 1) * (avgHp + OD.mod(p.attrs.con)), maxHp: 0,
        ac: 10 + OD.mod(p.attrs.dex), attackBonus: prof + OD.mod(p.attrs[cls.primary]),
        avatar: p.avatar, skills: p.skills, attributes: p.attrs,
        spells: p.spells ? JSON.parse(JSON.stringify(p.spells)) : null,
        level: p.level || 1, unlimitedSpells: !!p.unlimitedSpells,
        cantrip: p.cantrip, breath: p.breath
      }, tag: '世界书' });
    });
    body.innerHTML = claimHtml +
      '<div class="rowbtns" style="margin-bottom:8px"><button class="action" id="btnNewChar">✚ 新建自定义角色</button></div>' +
      (rows.length ? rows.map(r => {
        const taken = takenId.has(r.c.id) || takenNm.has(r.c.name);
        /* 2026-09-23 用户第 1 项：自建角色行尾给 🗑（未被占用时才给——占用中删除会让别人掉角色）。
           删除后要清掉房主侧的内存引用（hostChars/guestChars/aiSlots），并重开本弹层。 */
        const del = (!taken && r.tag === '')
          ? '<button class="pvbtn danger" data-del="' + esc(r.c.id) + '" title="删除这个角色（不可恢复）">🗑</button>'
          : '';
        return '<div class="chrow' + (taken ? ' taken' : '') + '" data-id="' + esc(r.c.id) + '"' + (taken ? ' style="opacity:.5;cursor:not-allowed"' : '') + '>' +
          '<div class="av">' + esc(r.c.avatar || '🧙') + '</div>' +
          '<div class="info"><div class="nm">' + esc(r.c.name) + (taken ? ' <span class="badge red">已被选择</span>' : '') + '</div>' +
          '<div class="sub">' + esc(r.c.race) + ' · ' + esc(r.c.cls) + ' · Lv' + (r.c.level || 1) + '</div></div>' +
          '<div class="bads"><span class="badge gold">HP ' + r.c.hp + '</span><span class="badge">AC ' + r.c.ac + '</span>' +
          (r.tag ? '<span class="tag gold-tag">' + r.tag + '</span>' : '') + '</div>' + del + '</div>';
      }).join('')
        : '<div class="pvtext">角色库为空——点上方 [新建自定义角色]。</div>');
    $('btnNewChar').onclick = () => {
      OD.ui.closeOverlay();
      OD.panelEditor.open({ from: 'mp' });   // 编辑器保存后回多人面板（onEditorSaved 重开弹层）
    };
    // 删除自建角色（stopPropagation：行点击 = 选中）
    body.querySelectorAll('[data-del]').forEach(el => {
      el.onclick = e => {
        e.stopPropagation();
        const id = el.dataset.del;
        const c = rows.find(r => String(r.c.id) === String(id)).c;
        if (!c) return;
        OD.ui.confirmDlg('删除角色', '确定删除「' + esc(c.name) + '」？此操作不可恢复。', () => {
          OD.store.deleteCharacter(id);
          hostChars = hostChars.filter(x => x && x.id !== id);
          Object.keys(guestChars).forEach(k => { if (guestChars[k] && guestChars[k].id === id) delete guestChars[k]; });
          Object.keys(aiSlots).forEach(k => { if (aiSlots[k] && aiSlots[k].id === id) delete aiSlots[k]; });
          OD.ui.toast('已删除：' + c.name, 'warn');
          openCharPicker(title, onPick, takenIds, takenNames, claimRows, onClaim);   // 重开弹层（列表少一行）
        }, '删除');
      };
    });
    body.querySelectorAll('[data-id]').forEach(el => {
      el.onclick = () => {
        const c = rows.find(r => r.c.id === el.dataset.id).c;
        if (takenId.has(c.id) || takenNm.has(c.name)) { OD.ui.toast('该角色已被其他玩家选择', 'warn'); return; }
        OD.ui.closeOverlay();
        onPick(c);
      };
    });
    // 占据区点击：直接请求占据（房主侧校验 AI 占位 + 放行）
    if (onClaim) {
      body.querySelectorAll('[data-claim]').forEach(el => {
        el.onclick = () => {
          OD.ui.closeOverlay();
          onClaim(el.dataset.claim);
        };
      });
    }
  }
  /** 点自己的槽位：选/更换角色（开局配置是房间内卡片，随时可编辑——不在此弹）
      2026-08-29 用户：不同玩家不允许选同一角色——已选集合传递 */
  function pickOwnChar() {
    if (roomView().isHost()) {
      const taken = new Set();
      Object.values(guestChars).forEach(c => c && taken.add(c.id));
      Object.values(aiSlots).forEach(c => c && taken.add(c.id));
      openCharPicker('配置我的角色（房主 · 槽 1）', char => {
        hostChars = [char];
        broadcastView();
        renderHost();
      }, taken);
    } else {
      // 客机：通过槽位广播知道其他玩家选的角色名（id 不可见——按名字匹配）
      const taken = new Set();
      (viewSlots && viewSlots.slots || []).forEach(s => {
        if (s.name && s.name !== (OD.net.me && OD.net.me.name) && s.charName) taken.add(s.charName);
      });
      // 2026-08-30 团已开（读档继续/中途加入）：占据区 = 冒险角色中 AI 占位/无人控制（玩家用过的留重连，不开放）
      const me = OD.net.me && OD.net.me.name;
      const s = OD.session.get();
      const myChar = (s && s.party || []).find(p => p.owner === me);
      const claimRows = roomAdventuring && s && s.party
        ? (s.party || []).filter(p => p.owner === 'ai' && !p.prevOwner && (!myChar || p.name !== myChar.name))
            .map(p => ({ name: p.name, avatar: p.avatar, cls: p.cls, level: p.level, hp: p.hp, ac: p.ac }))
        : [];
      openCharPicker('选择我的角色', char => {
        guestChar = char;
        OD.net.sendToHost('player.char', { player: OD.net.me.name, char });
        OD.ui.toast('角色「' + char.name + '」已提交，等待房主开始', 'ok');
      }, null, taken, claimRows, charName => {
        // 占据：直接请求（房主校验 AI 占位放行；claim.ok 广播后进场）
        OD.net.sendToHost('player.claim', { player: OD.net.me.name, charName });
        OD.ui.toast('已请求占据「' + charName + '」——放行后进入冒险', 'ok');
      });
    }
  }
  /** 2026-08-30 用户：预览冒险书**将交给 DM 的详细内容**。
      2026-10-19 用户：「似乎只是把冒险书的词条直接丢过来了，建议配备更全面的信息」
      ⇒ 结构从"词条平铺"改成**全书画像**：统计 / 冒险设定 / 区域层级 / 人物归属 / 章节 /
        遭遇组 / 配比；词条明细保留在最后（折叠，仍可查原文）。
      数据来自 `OD.bookPreviewModel`（纯数据、可单测）；这里只负责排版。 */
  function previewBookHtml(wb) {
    const pv = OD.bookPreviewModel ? OD.bookPreviewModel(wb) : null;
    if (!pv) return '<div class="pvtext" style="color:var(--danger)">预览数据不可用（数据层未加载）</div>';
    const chip = (k, n) => '<span class="badge">' + k + ' ' + n + '</span> ';
    const longField = (label, val, max) => {
      const s = String(val == null ? '' : val).trim();
      if (!s) return '';
      const m = max || 260;
      if (s.length <= m) return '<div class="e-b" style="margin:3px 0"><b>' + label + '</b>：' + esc(s) + '</div>';
      return '<details style="margin:3px 0"><summary><b>' + label + '</b>：' + esc(s.slice(0, 100)) +
        '…（共 ' + s.length + ' 字，点开看全文）</summary>' +
        '<div class="e-b" style="white-space:pre-wrap">' + esc(s) + '</div></details>';
    };
    const adv = pv.adventure || {};
    const advHtml = [
      longField('世界观', adv.worldview), longField('开场', adv.opening), longField('开场白', adv.openingLine),
      longField('冒险目标', adv.goal), longField('结束条件', adv.endCondition), longField('文风', adv.style),
      longField('附加设定', adv.extra)
    ].filter(Boolean).join('') ||
      '<div class="pvtext" style="color:var(--text-dim)">（这本书没有冒险设定——建团时由模板/LLM 兜底）</div>';
    /* 区域层级：大区域 → 默认抵达子区域；人物按 `npcs`（名册，已按"大区域不挂 NPC"归一） */
    const regById = {};
    pv.regions.forEach(r => { regById[r.id] = r; });
    const kids = {};
    pv.regions.forEach(r => {
      const p = (r.parent && regById[r.parent] && r.parent !== r.id) ? r.parent : '';
      (kids[p] = kids[p] || []).push(r);
    });
    const roleOf = {};
    pv.npcs.forEach(n => { if (n && n.name) roleOf[n.name] = n.role || ''; });
    const regionRow = (r, depth) => {
      const names = (r.npcs || []).map(n => n + (roleOf[n] ? '（' + roleOf[n] + '）' : ''));
      const kid = (kids[r.id] || []).find(k => k.arrival) || (kids[r.id] || [])[0];
      return '<div class="e-b" style="margin:2px 0' + (depth ? ';margin-left:18px;border-left:2px solid var(--line);padding-left:8px' : '') + '">' +
        '<b>' + esc(r.name) + '</b>' +
        ' <span class="tag">' + (depth ? '子区域' : ((kids[r.id] || []).length ? '大区域' : '地点')) + '</span>' +
        (r.kind ? ' <span class="tag">' + esc(r.kind) + '</span>' : '') +
        ' <span class="tag">Lv' + (r.level || 1) + '</span>' +
        (r.arrival ? ' <span class="tag gold-tag">默认抵达</span>' : '') +
        ' <span class="tag' + (names.length ? '' : ' gold-tag') + '">人物 ' + names.length + '</span>' +
        (kid ? '<div class="hint" style="color:var(--text-dim)">大区域不挂 NPC——队伍抵达时默认落脚子区域「' + esc(kid.name) + '」</div>' : '') +
        (names.length ? '<div class="hint">👤 ' + esc(names.slice(0, 12).join('、')) +
          (names.length > 12 ? ' 等 ' + names.length + ' 人' : '') + '</div>' : '') +
        '</div>';
    };
    const seen = {};
    const out = [];
    const walk = (list, depth) => (list || []).forEach(r => {
      if (seen[r.id]) return;
      seen[r.id] = 1;
      out.push(regionRow(r, depth));
      if (depth < 2) walk(kids[r.id], depth + 1);
    });
    walk(kids[''], 0);
    pv.regions.filter(r => !seen[r.id]).forEach(r => out.push(regionRow(r, 0)));   // 成环/悬空兜底
    const unassigned = (pv.unassigned || []).map(n => n.name).filter(Boolean);
    const regionHtml = out.join('') || '<div class="pvtext">（这本书还没有区域词条）</div>';
    /* 章节 */
    const chapterHtml = pv.chapters.length
      ? pv.chapters.map(c => {
        const lv = Array.isArray(c.levelRange) ? c.levelRange.join('–') : String(c.levelRange || '');
        return '<div class="e-b" style="margin:4px 0"><b>第 ' + esc(c.index) + ' 章 · ' + esc(c.title || '（未命名）') + '</b>' +
          (lv ? ' <span class="tag">Lv ' + esc(lv) + '</span>' : '') +
          ' <span class="tag">地点 ' + ((c.regions || []).length) + '</span>' +
          ' <span class="tag">遭遇 ' + ((c.encounters || []).length) + '</span>' +
          ' <span class="tag">线索 ' + ((c.clues || []).length) + '</span>' +
          ' <span class="tag">任务 ' + ((c.quests || []).length) + '</span>' +
          (c.goal ? '<div class="hint">目标：' + esc(c.goal) + '</div>' : '') +
          ((c.beats || []).length ? '<div class="hint">关键节拍：' + esc(c.beats.join(' → ')) + '</div>' : '') +
          '</div>';
      }).join('')
      : '<div class="pvtext" style="color:var(--text-dim)">（无章节表——整本一次性发放，不做章节门控）</div>';
    /* 遭遇组 */
    const setLine = st => {
      const specs = (OD.encounterSetSpecs ? OD.encounterSetSpecs(st) : null) || [];
      const tag = st.kind === 'ambient' ? '非剧情' : (st.kind === 'public' ? '公用' : '剧情');
      return '<div class="e-b" style="margin:2px 0"><b>' + esc(st.label || st.id) + '</b>' +
        ' <span class="tag">' + tag + '</span> <span class="tag">CR ' + (st.cr != null ? esc(st.cr) : '?') + '</span>' +
        (st.chapter ? ' <span class="tag">第' + esc(st.chapter) + '章</span>' : '') +
        (st.region ? ' <span class="tag">' + esc(st.region) + '</span>' : '') +
        '<div class="hint">' + esc(specs.map(x => x.type + '×' + x.count).join('、') || '（无有效怪物）') +
        (st.note ? ' · ' + esc(st.note) : '') + '</div></div>';
    };
    const setBlock = (title, list) => list.length
      ? '<div class="pvtext" style="margin-top:4px"><b>' + title + ' · ' + list.length + '</b></div>' + list.map(setLine).join('')
      : '';
    const setsHtml = (setBlock('剧情遭遇组', pv.sets.story) + setBlock('非剧情遭遇', pv.sets.ambient) + setBlock('公用组', pv.sets.public)) ||
      '<div class="pvtext" style="color:var(--text-dim)">（还没有 CR 遭遇组——建团/冒险时按怪物池与 CR 带兜底）</div>';
    /* 配比 */
    const poolLine = (label, arr, fmt) => arr.length
      ? '<div class="e-b" style="margin:3px 0"><b>' + label + ' ' + arr.length + '</b>：' + esc(arr.slice(0, 36).map(fmt).join('、')) +
        (arr.length > 36 ? ' 等 ' + arr.length + ' 项' : '') + '</div>'
      : '<div class="e-b" style="margin:3px 0;color:var(--text-dim)"><b>' + label + ' 0</b>（空——建团按等级带兜底）</div>';
    const packNames = {};
    try {
      if (OD.modData && OD.modData.allPacks) OD.modData.allPacks().forEach(p => { packNames[p.id] = p.name || p.id; });
    } catch (e) { /* MOD 层未加载不影响预览 */ }
    const poolsHtml = poolLine('👹 怪物池', pv.pools.monsters, x => x.name + (x.cr ? '（CR ' + x.cr + '）' : '')) +
      poolLine('🎁 物品池', pv.pools.items, x => x.name) +
      poolLine('✨ 法术池', pv.pools.spells, x => x.name) +
      (pv.pools.modPacks.length ? '<div class="e-b" style="margin:3px 0"><b>🧩 MOD 集合 ' + pv.pools.modPacks.length + '</b>：' +
        esc(pv.pools.modPacks.map(id => packNames[id] || id).join('、')) + '</div>' : '');
    /* 词条明细（保留旧信息，折叠） */
    const typeCn = { region: '地点', npc: '人物', monster: '遭遇', item: '道具' };
    const entryHtml = pv.entries.map(e =>
      '<div class="entry-box"><div class="e-n">' + esc(e.name) +
      (e.type ? ' <span class="tag">' + esc(typeCn[e.type] || e.type) + '</span>' : '') +
      (e.priority === 'constant' ? ' <span class="badge gold">常驻</span>' : '') +
      ((e.tags || []).indexOf('clue') !== -1 ? ' <span class="badge green">线索</span>' : '') +
      ((e.chapters || []).length ? ' <span class="badge">第 ' + e.chapters.join('/') + ' 章</span>' : '') + '</div>' +
      '<div class="e-b">' + esc(e.content) + '</div></div>').join('') ||
      '<div class="pvtext">这本书还没有词条内容。</div>';
    const st = pv.stats;
    return (
      '<div class="pvtext" style="margin-bottom:6px;color:var(--text-dim)">' +
        '<b style="font-size:15px">' + esc(pv.name) + '</b>' +
        (pv.description ? '　' + esc(pv.description) : '') + '<br>' +
        '来源：<b>' + (pv.source === 'user' ? '自建' : '内置') + '</b>' +
        (pv.derived ? ' · <b>原剧本</b>（改动写回剧本层）' : '') +
        '　·　共 <b>' + st.entries + '</b> 个词条</div>' +
      '<div style="margin-bottom:8px">' +
        chip('词条', st.entries) + chip('区域', st.regions) + chip('人物', st.npcs) + chip('章节', st.chapters) +
        chip('线索', st.clues) + chip('遭遇词条', st.monsters) + chip('道具词条', st.items) +
        chip('剧情遭遇组', st.storySets) + chip('非剧情遭遇', st.ambientSets) +
        chip('怪物池', st.monsterPool) + chip('物品池', st.itemPool) + chip('法术池', st.spellPool) +
      '</div>' +
      '<div class="bk-sec">📜 冒险设定 <span class="hint">建团时整段交给 LLM 定调</span></div>' + advHtml +
      '<div class="bk-sec">🗺 区域结构 · ' + pv.regions.length + ' <span class="hint">大区域只是路网节点，队伍抵达时落到默认抵达子区域</span></div>' + regionHtml +
      (unassigned.length ? '<div class="pvtext" style="color:var(--danger)">⚠ 未归属人物 ' + unassigned.length + '：' + esc(unassigned.join('、')) + '</div>' : '') +
      '<div class="bk-sec">📖 章节 · ' + pv.chapters.length + '</div>' + chapterHtml +
      '<div class="bk-sec">⚔ 遭遇组 · ' + (pv.sets.story.length + pv.sets.ambient.length + pv.sets.public.length) +
        ' <span class="hint">剧情组按章/区域取用；非剧情遭遇随时可触发、不推进剧情</span></div>' + setsHtml +
      '<div class="bk-sec">🎒 配比 <span class="hint">作者勾选的明确层——只影响建团生成，不影响规则</span></div>' + poolsHtml +
      '<div class="bk-sec">🧾 词条明细 · ' + pv.entries.length + '</div>' +
      '<details><summary><b>展开全部词条</b>（名称 / 类型 / 优先级 / 章节 / 正文——DM 引用的原始事实）</summary>' + entryHtml + '</details>' +
      '<div class="pvtext" style="margin-top:8px;color:var(--text-dim)">📌 预览 = <b>全书</b>内容；进游戏后 DM 只注入<b>当前章</b>的线索与遭遇（章节门控），人物/地点是常驻实体。</div>'
    );
  }
  /** 打开预览浮层（开局配置两处按钮的唯一入口） */
  function openWorldbookPreview(idOrName) {
    const wb = (idOrName && idOrName !== '无')
      ? (OD.store.findBook(idOrName) || OD.findWorldbook(idOrName)) : null;
    if (!wb) { OD.ui.toast('未选择冒险书（或数据缺失）', 'warn'); return; }
    const body = OD.ui.openOverlay('', {
      title: '📖 冒险书预览 · ' + wb.name + '（结构 · 章节 · 人物 · 遭遇 · 配比）', cls: 'popup world-panel'
    });
    body.innerHTML = previewBookHtml(wb);
  }
  /** 开局配置卡（房间内）：房主可编辑（冒险书 / 规模）→ 广播 host.setup；客机只读预览。
      2026-09-25 用户真机：「多人游戏的开局配置下拉菜单有遗留」——原来这里是**两个**下拉
      （剧本 + 世界书，且列的是 `getAllScripts`/`getAllWorldbooks` ⇒ 连测试夹具「旅队遇袭/遗忘大陆」
      都在里面），而单机建团页早已合成一个「冒险（书）」下拉。现在两边**同一个口径**：`visibleBooks()`。 */
  function setupCardHtml() {
    const isHost = roomView().isHost();
    if (!isHost) {
      // 客机：只读预览（未收到广播时显示等待）；内容可本地预览
      return '<div class="card mp-block"><div class="cardtitle">开局配置 <span class="hint">房主编辑 · 只读预览</span></div>' +
        (hostSetup
          ? '<div class="pvtext">📖 冒险（书）：<b>' + esc(hostSetup.script || '（未选）') + '</b>' +
            ((hostSetup.worldbook || hostSetup.script) ? ' <button class="pvbtn" id="hsWbPreview">📖 预览内容</button>' : '') +
            '<br>📏 规模：<b>' + esc(hostSetup.scopeLabel) + '</b>' +
            /* 2026-10-02 用户第 7 项：房主还在挑（draft）也照样同步过来，并标明"未确认"——
               原来只有确认后才广播，队友那栏一直是"等待房主选择…"，看着像默认值。 */
            (hostSetup.draft ? ' <span class="badge">房主选择中 · 未确认</span>' : ' <span class="badge green">✔ 已确认</span>') +
            '</div>'
          : '<div class="pvtext desc">等待房主选择冒险书与规模…</div>') + '</div>';
    }
    const books = OD.store.visibleBooks();   // 与建团页同一个口径（测试夹具不在下拉里）
    const cur = hostAssembly || {};
    // 老配置只有书名字（script）没有 id（worldbook）⇒ 两种都认
    // 2026-10-02 用户第 7 项：**优先用"房主正在挑的那个"**（hostDraft），其次才是已确认的配置，最后才回默认第一本
    const curBook = OD.store.findBook((hostDraft && hostDraft.bookId) || '') ||
      OD.store.findBook(cur.worldbook) || OD.store.findBook(cur.script) || books[0] || null;
    /* 2026-09-24 ⑤：档位选择项**从 `OD.scopeOptions()` 取**——原来这里手写了一份
       "短篇 NPC ≤ 4 · 遭遇 ≤ 2"，与 `SCOPE_TIERS` **早已漂了**（那份短篇数字现在哪个档都对不上）。
       顺带：旧档存的 `long` 在选项里没有对应项，直接渲染会让浏览器**默默选第一项（速通）**——
       静默降档比报错更坏，所以这里把 `long` 归一到 `standard`（两者内容量本就相同）。 */
    let scopeTier = (hostDraft && hostDraft.scopeTier) || ((cur.scope && cur.scope.tier) || cur.scope || '') || 'standard';
    if (scopeTier === 'long') scopeTier = 'standard';
    if (!OD.SCOPE_TIERS[scopeTier]) scopeTier = 'standard';
    return '<div class="card mp-block"><div class="cardtitle">开局配置 <span class="hint">' +
      (isLocal() ? '本机编辑' : '房主编辑 · 客机可预览') + '</span></div>' +
      '<div class="set-row"><label>冒险（书）</label><div class="ctrl"><select id="hsBook" style="width:100%">' +
      books.map(b => '<option value="' + esc(b.id) + '"' + (curBook && b.id === curBook.id ? ' selected' : '') + '>' +
        esc(b.name) + (b.derivedFromScript ? '（原剧本）' : '') + '</option>').join('') + '</select></div></div>' +
      (books.length ? '' : '<div class="pvtext" style="color:var(--danger)">没有可用的书——先去主菜单「冒险书」页新建或生成一本</div>') +
      // 2026-08-30 用户：内容预览（点开看将交给 DM 的详细内容）
      '<button class="pvbtn" id="hsWbPreview" style="margin-top:6px">📖 预览这本书的内容</button>' +
      '<div class="set-row" style="margin-top:6px"><label>冒险规模</label><div class="ctrl"><select id="hsScope" style="width:100%">' +
      OD.scopeOptions().map(o => '<option value="' + o.tier + '"' + (scopeTier === o.tier ? ' selected' : '') + '>' +
        esc(o.text) + '</option>').join('') + '</select></div></div>' +
      '<div class="rowbtns" style="margin-top:8px"><button class="nav primary" id="hsOk">' + (hostAssembly ? '更新配置' : '确认开局配置') + '</button>' +
      (hostAssembly ? '<span class="badge green" style="align-self:center">✔ 已配置</span>' : '') + '</div>' +
      // 2026-08-30 读档继续：单机/多人共用（控制权按存档 owner 玩家名分配；AI/无人角色可被新玩家占据）
      // 2026-10-27：本机房间读档直接走单机读档入口（见 loadIntoRoom），不再经过服务端 room。
      '<div class="rowbtns" style="margin-top:6px"><button class="pvbtn" id="hsLoadSave" style="width:100%">' +
      (isLocal() ? '📂 读取存档继续（本机）' : '📂 读取存档继续（单机/多人共用）') + '</button></div>' +
      '<div class="pvtext" style="margin-top:6px;color:var(--text-dim)">' + (isLocal() ? '本机房间：配置只在这台机器上生效；开始游戏后不可修改。' : '配置广播给全员预览；开始游戏后不可修改。') + '</div></div>';
  }
  /** 「📂 读取存档继续」弹层（本机房间 / 联机房主共用；2026-10-27 从 bindSetupEvents 里抽出）：
      槽位行与 ⏱ 自动存档行**共用这一套入口**（点下去最终都走 loadIntoRoom，别抄两份）。
      2026-09-28 用户真机三条（全在这一个弹层上）：
        ①「保存到第一个退出来了，再进只有一个槽位」——旧实现只列非空槽 ⇒ 看着像槽位丢了；
           现在**空槽也画出来**（灰掉、点不了）+ 顶部报「共 N 槽 · 非空 M」。
        ②「读取存档直接看不到自动存档」⇒ 置顶加一行 ⏱ 自动存档，点它同样继续。
        ③ 动作条「太高 / 按钮下面镂空」⇒ CSS（`.ovl-foot` + `.popupbody:has()`）那侧修。 */
  function openSavePicker() {
    const saves = OD.store.getSaves();
    const auto = OD.store.getAutoSave ? OD.store.getAutoSave() : null;
    const nonEmpty = saves.filter(Boolean).length;
    if (!nonEmpty && !auto) { OD.ui.toast('没有存档——先建团并在冒险中存档', 'warn'); return; }
    const body = OD.ui.openOverlay('', {
      title: '📂 读取存档继续 <span class="suffix">' + ((isLocal() || state === 'local') ? '本机读档' : '控制权按存档 owner 分配') + '</span>', cls: 'popup'
    });
    /* 副标题口径与「💾 存档管理」共用（`OD.panelSave.subLine`）：人数 · 玩家→角色 · 最后存档 · 回合 · 历时。 */
    const info = (OD.panelSave && OD.panelSave.subLine)
      ? OD.panelSave.subLine
      : (x => (x.party || []).length + ' 人 · ' + fmtTime(x.savedAt));
    const aRow = auto ? ('<div class="chrow" data-auto="1" style="cursor:pointer">' +
      '<div class="info"><div class="nm">⏱ 自动存档 <span class="desc">(上一个退出前的档 · 不占槽位)</span></div>' +
      '<div class="sub">' + esc(info(auto)) + '</div></div>' +
      '<div class="bads"><span class="badge gold">自动</span></div></div>') : '';
    const slotRows = saves.map((s, i) => {
      const no = i + 1;
      if (!s) {
        return '<div class="chrow used"><div class="info"><div class="nm">槽 ' + no + ' · （空）</div>' +
          '<div class="sub">还没存过</div></div></div>';
      }
      return '<div class="chrow" data-slot="' + no + '" style="cursor:pointer">' +
        '<div class="info"><div class="nm">槽 ' + no + ' · ' + esc(s.saveName || s.script) +
        (s.saveName ? ' <span class="desc">(' + esc(s.script) + ')</span>' : '') +
        (s.mode === 'llm' ? '' : ' <span class="badge red">OpenDice（仅单机）</span>') + '</div>' +
        '<div class="sub">' + esc(info(s)) + '</div></div>' +
        '<div class="bads"><span class="badge">' + esc(fmtTime(s.savedAt)) + '</span></div></div>';
    }).join('');
    body.innerHTML = '<div class="selnote" style="margin:2px 2px 10px">共 ' + saves.length + ' 槽 · 非空 ' + nonEmpty +
      (auto ? ' · ⏱ 自动存档 1 份' : '') + '（灰掉的空槽只是还没存过，点不了）</div>' + aRow + slotRows +
      /* 2026-09-26 用户第 7 项（同族问题）：长列表弹层的**动作条吸底**。 */
      '<div class="ovl-foot"><button class="nav" data-close="1">取消</button></div>';
    body.querySelectorAll('[data-auto]').forEach(el => { el.onclick = () => loadIntoRoom(auto); });
    body.querySelectorAll('[data-slot]').forEach(el => {
      el.onclick = () => loadIntoRoom(saves[+el.dataset.slot - 1]);
    });
  }
  function bindSetupEvents() {
    /* 2026-10-02 用户第 7 项：房主改了「冒险（书）/ 规模」下拉 ⇒ **立刻记住 + 广播**给队友预览
       （不必等点「确认开局配置」）。这样队友看到的是房主的当前选择，而不是默认值/空等。 */
    const bookSel = $('hsBook');
    if (bookSel && roomView().isHost()) bookSel.onchange = () => broadcastDraft();
    const scopeSel = $('hsScope');
    if (scopeSel && roomView().isHost()) scopeSel.onchange = () => broadcastDraft();
    // 内容预览（房主：当前下拉选中的；客机：hostSetup 的）——绑定须在 hsOk 检查前（客机无 hsOk）
    const wbBtn = $('hsWbPreview');
    if (wbBtn) {
      wbBtn.onclick = () => {
        const sel = roomView().isHost() ? ($('hsBook') ? $('hsBook').value : null)
          : (hostSetup && (hostSetup.worldbook || hostSetup.script));
        openWorldbookPreview(sel);
      };
    }
    const ok = $('hsOk');
    if (!ok) return;
    ok.onclick = () => {
      // 2026-09-25：一个下拉 = 一本书；`worldbook` 存 id（协议/存档兼容字段名不动），`script` 存名字
      const b = OD.store.findBook($('hsBook') ? $('hsBook').value : '');
      const setup = {
        mode: roomMode,
        script: b ? b.name : '',
        worldbook: b ? b.id : '',
        party: [hostChars[0] ? hostChars[0].name + '.json' : ''],
        enemies: [],
        scope: $('hsScope').value   // 2026-08-30 修：存 tier 字符串（消费端 scopeOf 转换）——此前存对象致 scopeOf 回退长篇
      };
      setHostAssembly(setup, hostChars);
      OD.ui.toast(isLocal() ? '开局配置已更新（本机）' : '开局配置已更新并广播给全员', 'ok');
    };
    /* 2026-08-30 读档继续（单机/多人共用）：房主选槽读档 → 广播 game.start + 快照 → 全员进场；
       控制权按存档 owner 玩家名分配（在场玩家自动匹配；AI/无人角色可被新玩家占据） */
    const ld = $('hsLoadSave');
    if (!ld) return;
    /* 2026-10-27：弹层内容抽到模块级 `openSavePicker` —— 本机模式的「📂 读取存档…」也用它
       （同一个弹层、同一份 10 槽 + ⏱ 自动存档口径；读档动作仍统一走 `loadIntoRoom`）。 */
    ld.onclick = openSavePicker;
  }
  /** 编辑器保存后回调（editor.js from:'mp'）——重开角色选择（新角色已在库） */
  function onEditorSaved() {
    if (state === 'host' || state === 'guest') pickOwnChar();
  }

  /** AI 队友（房主特权）：空槽占位 */
  function pickAiChar(slot) {
    const taken = new Set();
    if (hostChars[0]) taken.add(hostChars[0].id);
    Object.values(guestChars).forEach(c => c && taken.add(c.id));
    Object.values(aiSlots).forEach(c => c && taken.add(c.id));
    openCharPicker('AI 队友 · 槽 ' + (slot + 1), char => {
      aiSlots[slot] = char;
      roomView().aiSlot(slot, { name: char.name, charName: char.name });   // 2026-08-29 服务端 AI 占位（本机 = 本地槽位表）
      broadcastView();
      renderHost();
      OD.ui.toast('AI 队友「' + char.name + '」已占槽 ' + (slot + 1), 'ok');
    }, taken);
  }

  /* ---------------- 状态 1：连接浏览 ---------------- */
  /* 2026-10-02 用户第 1 项：连接状态徽章**按真实 state 画**。
     原来 `renderBrowse()` 把「⚪ 未连接」写死在 HTML 里，而 `OD.net.connect()` 在"已经连着"时会**直接 return
     且不发 status 事件** ⇒ 面板一重画徽章就永远是 ⚪、点【连接】也不动
     （用户真机原话：「本地：⚪ 未连接 【连接】点击后，服务器跑的时间久了，⚪ 未连接 不变 🟢 已连接」）。 */
  const CONN_BADGE = {
    idle: ['⚪ 未连接', ''], connecting: ['⏳ 连接中…', ''],
    connected: ['🟢 已连接 · 可创建', 'green'], disconnected: ['🔴 连接断开', 'red']
  };
  /* 2026-10-21 任务 B1：提示语跟着"自动探测"改口径——不再让人先点【重新连接】。
     【创建房间】【刷新】【加入】点下去会**先自动探测服务**（没连上就自动连一次再执行原动作），
     房主 IP / 端口两框的 change/blur（Unity 侧 OnValueChanged 语义）同样触发一次轻探测。 */
  function connHint(st) {
    if (st === 'connected') return '已连接服务器：可以创建房间 / 刷新房间列表。';
    if (st === 'connecting') return '正在连接服务器…（点【创建房间】/【刷新】会等它连完，不用先点【连接】）';
    if (st === 'disconnected') return '连接已断开：点【创建房间】/【刷新】/【加入】会自动重连一次（也可以点【连接】显式重试）。';
    return '未连接：点【创建房间】/【刷新】/【加入】会自动探测并连接一次；填完 IP / 端口也会自动连。';
  }
  /** 2026-10-17 真测反馈：状态徽章、创建按钮、连接按钮、提示行必须一起变，
     否则会出现“显示已连接但创建不了房”的误导。 */
  function syncConnControls(st) {
    const create = $('btnMpCreate');
    if (create) {
      /* 2026-10-21 任务 B1（用户老 bug 的**直接原因**）：这里原来在未连接时把【创建房间】
         disabled = true —— 被 disable 的按钮**连点击事件都不触发**，所以"不点【重新连接】就不能创房"。
         现在**永不 disable**：点下去先自动探测服务（见 ensureConnected），连上了再建房。 */
      create.disabled = false;
      create.title = (st === 'connected') ? '' : '未连接：点它会先自动重连服务器，连上了再创建';
    }
    const btn = $('btnMpConn');
    if (btn) {
      btn.textContent = (st === 'connecting') ? '连接中…' : (st === 'connected' ? '重新连接' : '连接');
      btn.disabled = (st === 'connecting');
    }
    const hint = $('mpConnHint');
    if (hint) hint.textContent = connHint(st);
  }
  function paintConn(st) {
    const s = st || (OD.net && OD.net.state) || 'idle';
    const el = $('mpConn');
    if (el) {
      const m = CONN_BADGE[s] || CONN_BADGE.idle;
      el.className = 'badge ' + m[1];
      el.textContent = m[0];
    }
    syncConnControls(s);
  }
  /* 房间列表轮询：只在「浏览页 + 面板可见」时跑，切进房间/离开面板立刻停。
     用户第 1 项：「房主创建后列表自动刷新」原来是提示语里的一句**空话**（没有任何机制），
     客机干等在浏览页永远看不到新房 ⇒ 3 秒一轮，房主一建房客机就出现。 */
  function stopPoll() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
  function startPoll() {
    stopPoll();
    if (typeof setInterval !== 'function') return;
    pollTimer = setInterval(() => {
      if (state !== 'browse' || !OD.router || OD.router.current !== 'multiplayer') { stopPoll(); return; }
      if (OD.net.connected) refreshRooms();
    }, 3000);
  }
  /** 连接（或重连）到指定地址——**地址写进偏好**（用户第 3 项：刷新后不用反复输） */
  function connectTo(url, opts) {
    /* 2026-10-20 用户第 1 条：**先归一再连**——客机只填 IP 也能连（见 normalizeServerUrl）。 */
    const norm = normalizeServerUrl(url || DEFAULT_URL);
    if (!norm.ok) {
      if (!opts || !opts.silent) OD.ui.toast(norm.error, 'warn');
      return Promise.resolve(false);
    }
    serverUrl = norm.url;
    prefSet('mpServerUrl', serverUrl);
    /* 只在"用户明确点连接/进房"时把归一后的地址回显到 IP/端口两框——打字中途（silent）回写会顶光标。 */
    if (!(opts && opts.silent)) {
      const sp = splitServerUrl(serverUrl);
      const ipEl = $('mpServerIp'), portEl = $('mpServerPort');
      if (ipEl && ipEl.value !== sp.ip) ipEl.value = sp.ip;
      if (portEl && portEl.value !== sp.port) portEl.value = sp.port;
    }
    /* 正在连接时不要叠第二条 socket；给用户看到 ⏳ 即可。 */
    if (OD.net.state === 'connecting' && !(opts && opts.force)) { paintConn('connecting'); return Promise.resolve(false); }
    /* 已经连着也强制重来一次（2026-10-17 真测反馈：刷新后 badge 显示已连接、但创建房间失败；
       多半是僵尸连接 / 旧 server 已重启）。浏览页不在房间里，断开无副作用。 */
    if (OD.net.connected) OD.net.disconnect();
    paintConn('connecting');
    return OD.net.connect(serverUrl).then(() => {
      paintConn('connected');
      if (!opts || !opts.silent) OD.ui.toast('已连接 ' + serverUrl, 'ok');
      refreshRooms();
      return true;
    }).catch(() => {
      paintConn();
      if (!opts || !opts.silent) OD.ui.toast('连接失败：' + serverUrl + '（服务器没开？）', 'warn');
      return false;
    });
  }
  /* ============================================================
     2026-10-21 任务 B1 · 自动检测服务重连（用户老 bug 原话摘要）：
     「不论点刷新还是点创房，这些按钮都没有按照我说的去给创房、刷新、和输入框的 OnValueChanged
      加自动检测服务重连，还是依旧必须点一下那个【重新连接】我才能连接，不点就不能创房」
     ⇒ 【创建房间】【刷新】【加入】点下去**先自动探测一次服务**（没连上就自动连），连上了再执行原动作；
        房主 IP / 端口两框的 change/blur（Unity 侧 OnValueChanged 的语义）也触发同一个探测 —— "填完就能连"。
     四条纪律（用户要求"轻、防抖、不许刷屏"）：
     ① **复用既有连接逻辑**：一律走 connectTo → OD.net.connect，绝不另写第二套协议/探测 socket；
     ② **并发闸**：同一时刻只跑一次自动探测（连续点击共享同一个 probePromise，不叠 socket）；
     ③ **失败静默**：只把连接徽章画回"未连接"，**不弹 toast**（打字 / 连点不该刷屏）；
     ④ **冷却**：一次失败后 1.5 秒内不再探测（input 事件一秒能来好几次）。
     【重新连接】按钮保留：那是**显式**重试（会弹 toast、不看冷却）。
     ============================================================ */
  let probePromise = null;      // 正在跑的那次自动探测（并发闸：连点共享同一个）
  let probeCoolUntil = 0;       // 探测失败后的冷却截止（毫秒时间戳）
  const PROBE_COOL_MS = 1500;
  /** 等连接状态从 connecting 落地（net.js 自带 3 次 × 800ms 重试；**别在这里再开一条 socket**） */
  function waitConnSettled(budgetMs) {
    return new Promise(resolve => {
      const t0 = Date.now();
      const tick = () => {
        const st = (OD.net && OD.net.state) || 'idle';
        if (st === 'connected') return resolve(true);
        if (st !== 'connecting') return resolve(false);
        if (Date.now() - t0 >= (budgetMs || 5000)) return resolve(false);
        setTimeout(tick, 120);
      };
      tick();
    });
  }
  /** **自动探测服务**（静默）：已经连着且地址没变 ⇒ 直接 true；否则自动重连一次。
      ⚠ 绝不弹 toast（失败只重画徽章）；连点/打字共用同一个 probePromise。 */
  function ensureConnected() {
    const raw = composeServerForm() || serverUrl || DEFAULT_URL;
    const norm = normalizeServerUrl(raw);
    const target = norm.ok ? norm.url : '';
    if (OD.net.connected && (!target || target === serverUrl)) { paintConn('connected'); return Promise.resolve(true); }
    if (probePromise) return probePromise;                       // ② 并发闸
    if (Date.now() < probeCoolUntil) { paintConn(); return Promise.resolve(false); }   // ④ 冷却
    const run = () => (OD.net.state === 'connecting')            // net.js 正在重试 ⇒ 等它，不再开 socket
      ? waitConnSettled(5000)
      : connectTo(raw, { silent: true });                        // ① 复用 connectTo
    probePromise = run().then(ok => {
      probePromise = null;
      probeCoolUntil = ok ? 0 : Date.now() + PROBE_COOL_MS;
      paintConn();                                               // ③ 只画状态：🟢 / 🔴 未连接
      return !!ok;
    }, () => {
      probePromise = null;
      probeCoolUntil = Date.now() + PROBE_COOL_MS;
      paintConn();
      return false;
    });
    return probePromise;
  }
  /** 探测 + 顺手刷房（浏览页的输入框 / 刷新按钮共用）——失败一字不说 */
  function probeAndRefresh() {
    return ensureConnected().then(ok => { if (ok && state === 'browse') refreshRooms(); return ok; });
  }
  /** 按钮用：探测失败**给一句人话**（只在用户主动点按钮时说话；输入框打字一律静默） */
  function probeForAction() {
    return ensureConnected().then(ok => {
      if (!ok) {
        OD.ui.toast('服务器未连接（已自动重连一次）：' + serverUrl + ' —— 确认房主开了 node server/server.js，或检查 IP / 端口', 'warn');
        paintConn();
        return false;
      }
      return true;
    });
  }
  /* 2026-10-21 B1 测试缝：自动探测三件套（纯行为，单测直调；见 js/test/multiplayer-slot-plan.test.js） */
  OD.mpProbe = { ensureConnected, probeAndRefresh, probeForAction, waitConnSettled };
  function show() {
    subscribe();
    state = 'browse';
    backAction = null;
    localRoom = null;          // 从菜单/离开房间进来：先按联机判定（没开服会立刻落本机）
    renderBrowse();
    OD.router.show('multiplayer');
    /* 2026-10-27 用户：没开服 ⇒ 自动落单机（本机模式），不再让人对着连接失败发呆。
       down/closed 是**确定**结论（心跳已判死 / 用户关了服务）⇒ 立刻切；
       starting 期间不抢跑（可能服务正在起，WS 探测更快更准）。 */
    /* ⚠ 只在本机目标上抢跑：如果上次连的是**别人的 IP**（remote），本机服务没开也不该把人踢去单机
       ——先试着连那台远程服务器；连不上再按正常报错（用户可以自己把 IP 改回 localhost 进单机）。 */
    if (serviceDown() && isLocalTarget(serverUrl)) { enterLocalMode(); return; }
    /* 2026-10-17 真测反馈：进入页面（含 F5 后）默认必须真连一次。
       原来只在 !OD.net.connected 时连；如果上一轮留下了僵尸 connected 状态就跳过，
       看起来是已连接、实际创建房间失败。 */
    if (OD.net.state !== 'connecting') {
      connectTo(serverUrl, { silent: true, force: true }).then(ok => {
        /* 连本机失败 ⇒ 自动落本机（用户："没开服还想游玩自动就路由到单机模式"）；
           连的是别人的 IP 失败时保持原样（那是想联机，正常报错，别把人踢去单机）。 */
        if (!ok && isLocalTarget(serverUrl) && !localRoom) enterLocalMode();
      });
    }
  }

  function refreshRooms(manual) {
    if (!OD.net.connected) {
      if (manual) OD.ui.toast('还没连上服务器——先点 [连接]', 'warn');
      return;
    }
    OD.net.listRooms().then(rooms => {
      if (state !== 'browse') return;
      const box = $('mpRoomList');
      if (!box) return;
      box.innerHTML = rooms.length
        ? rooms.map(r => '<div class="room-row"><div class="r-main"><div class="r-n">' + esc(r.name) + ' <span class="badge gold">' +
          (r.mode === 'llm' ? 'LLM' : 'OpenDice') + '</span>' +
          // 2026-08-29 冒险中/AI 可接管提示（中途加入提醒）
          (r.adventuring ? ' <span class="badge red">冒险中</span>' : '') + '</div>' +
          '<div class="r-s">房主「' + esc(r.host) + '」 · ' + r.players + '/' + r.max + ' 人' +
          (r.ai > 0 ? ' · 🤖 AI 可接管 ' + r.ai + ' 位' : '') +
          (r.disconnected > 0 ? ' · ⚠ 掉线 ' + r.disconnected + ' 位' : '') + '</div></div>' +
          '<button class="action" data-join="' + esc(r.id) + '">' + (r.adventuring ? '中途加入 ▸' : '加入 ▸') + '</button></div>').join('')
        : '<div class="pvtext">暂无房间——房主创建后这里会自动出现（每 3 秒刷一次，也可以点 [🔄 刷新]）。</div>';
      box.querySelectorAll('[data-join]').forEach(b => {
        b.onclick = () => { joinRoomId = b.dataset.join; state = 'join'; renderJoin(); };
      });
      if (manual) OD.ui.toast('房间列表已刷新（' + rooms.length + ' 个房间）', 'ok');
    }).catch(e => {
      /* 2026-10-21 任务 B1：轮询失败**不弹 toast**（3 秒一条 = 刷屏）；只有用户主动点【刷新】才说一句。 */
      console.warn('[联机] 获取房间列表失败：' + ((e && e.message) || e));
      if (manual) OD.ui.toast('获取房间列表失败：' + e.message, 'warn');
    });
  }

  function renderBrowse() {
    stopPoll();          // 重画浏览页 = 重新开始一轮轮询（别叠定时器）
    backAction = null;   // 默认返回语义：浏览页 → 主菜单
    $('headerTitle').textContent = '开始跑团';   // 2026-09-28 用户：主菜单条目改名「开始跑团」，面板抬头同步
    // 2026-09-22：服务器搬进 `server/`（根目录瘦身）——界面提示同步
    let html = '<div class="card mp-block"><div class="cardtitle">服务器 <span class="hint">node server/server.js 启动 · 零依赖</span></div>' +
      '<div class="set-row inline"><label>地址</label>' +
      /* 2026-10-20 用户第 1 条：**IP 单独一框、端口单独一框**，ws:// 与拼接口径在后台完成（不上屏）。 */
      '<input type="text" id="mpServerIp" value="' + esc(splitServerUrl(serverUrl).ip) + '" placeholder="房主 IP（如 26.241.144.0）" title="只填房主的 IP / 主机名；ws:// 由程序自动拼接" style="width:190px">' +
      '<label style="width:auto;margin-left:6px">端口</label>' +
      '<input type="text" id="mpServerPort" value="' + esc(splitServerUrl(serverUrl).port) + '" title="默认 7788；一般不用改" style="width:64px">' +
      '<span class="badge ' + (CONN_BADGE[OD.net.state] || CONN_BADGE.idle)[1] + '" id="mpConn">' +
        (CONN_BADGE[OD.net.state] || CONN_BADGE.idle)[0] + '</span>' +
      '<button class="action" id="btnMpConn">连接</button>' +
      '<button class="action" id="btnMpRefresh" title="重新拉取房间列表（浏览页每 3 秒也会自动刷一次）">🔄 刷新</button></div>' +
      '<div class="pvtext" id="mpConnHint" style="margin-top:6px;color:var(--text-dim)">' + connHint(OD.net.state) + '</div>' +
      '<div class="pvtext" style="margin-top:6px;color:var(--text-dim)"><b>只填房主的 IP</b>（如 <b>26.241.144.0</b>），端口默认 7788 一般不用改——<b>ws:// 与拼接都由程序隐藏完成</b>；本机测试 IP 填 localhost。离开房间 → <b>回到这个房间列表</b>（可以再进 / 换一间）；房主离开 = 房间关闭，客机也回到这里。</div></div>';

    html += '<div class="card mp-block"><div class="cardtitle">房间列表 <span class="hint">房主创建后自动刷新（3 秒一轮）</span></div>' +
      '<div id="mpRoomList">' +
      (OD.net.connected ? '<div class="pvtext">刷新中…</div>' : '<div class="pvtext">未连接——点【刷新】/【创建房间】会自动连一次（也可以点【连接】）。</div>') +
      '</div></div>';

    html += '<div class="card mp-block"><div class="cardtitle">创建房间</div>' +
      '<div class="set-row inline"><label>房间名</label>' +
      '<input type="text" id="mpRoomName" value="' + esc(prefGet('mpRoomName', '旅队遇袭')) + '" style="width:160px">' +
      '<select id="mpRoomMode"><option>LLM</option><option>OpenDice</option></select></div>' +
      '<div class="set-row inline"><label>我的名字</label>' +
      '<input type="text" id="mpHostName" value="' + esc((OD.store.getPreference().mpName) || '') + '" style="width:160px" placeholder="房主显示名">' +
      /* 2026-10-21 任务 B1：**不再 disabled**（disable 的按钮点下去没有事件 = "不点重新连接就不能创房"）。 */
      '<button class="nav primary" id="btnMpCreate" title="未连接时会自动重连服务器，连上了再建">创建房间</button></div>' +
      '<div class="pvtext" style="margin-top:8px">房主持有 API（LLM 团）。创建后进入等待区——点自己的槽位选择角色，加入者按进房顺序填槽 2~4，缺人可 +AI 队友。</div></div>';

    html += '<div class="card mp-block"><div class="pvtext" style="color:var(--text-dim)">联机机制：房主权威世界状态 + 方法即指令（客机操作 = 事件广播 → 房主串行执行）→ 阶段合并式 API 单点（房主跑 LLM）→ 结果广播回房间。战斗在房主浏览器主持，客机等待战况。</div></div>';
    $('mpBody').innerHTML = html;
    $('mpNavMid').textContent = '连接浏览';
    $('btnMpAction').classList.add('gone');
    $('btnMpBack').classList.remove('gone');
    $('btnMpBack').textContent = '← 返回';

    /* 2026-10-20 用户第 1 条：IP / 端口两框，组合后的完整 URL 只记在偏好里（界面上看不到 ws://）。
       内容一变（OnValueChanged）→ 记进偏好；和当前连的不是同一个服务器就自动连过去 + 刷房。
       600ms 防抖：别一个字连一次。
       2026-10-21 任务 B1（用户原话摘要）：「输入框的 OnValueChanged 也要加自动检测服务重连……
       还是依旧必须点一下那个【重新连接】我才能连接」
       ⇒ 三个事件都挂上，但**只有 input 走 600ms 防抖**（打字中途不连）：
         · input  = 打字（600ms 防抖，轻）
         · change = OnValueChanged（填完 / 回车，立即排一次）
         · blur   = 离开输入框（= 填完了，立即排一次；和 change 撞车时靠 probePromise 去重）
         三者最终都走同一个 ensureConnected()（并发闸 + 失败冷却 + 静默），绝不另开连接。 */
    const wireServerInputs = () => {
      const ipEl = $('mpServerIp'), portEl = $('mpServerPort');
      let urlTimer = null;
      const onEdit = (delay) => {
        if (urlTimer) clearTimeout(urlTimer);
        urlTimer = setTimeout(() => {
          urlTimer = null;
          const v = composeServerForm();
          if (!v) return;                      // IP 还空着：不连、不覆盖旧偏好
          prefSet('mpServerUrl', v);
          probeAndRefresh();                   // 自动探测（静默）+ 连上了顺手刷房
        }, delay || 0);
      };
      [ipEl, portEl].forEach(el => {
        if (!el || !el.addEventListener) return;
        el.addEventListener('input', () => onEdit(600));
        el.addEventListener('change', () => onEdit(0));
        el.addEventListener('blur', () => onEdit(0));
      });
    };
    wireServerInputs();
    $('btnMpConn').onclick = () => connectTo(composeServerForm());   // 显式重试（会弹 toast，保留）
    /* 2026-10-21 任务 B1：【刷新】= 先自动探测（没连上就自动连），**连上了才刷**。
       原来的毛病：连接失败就直接 return，用户看不到列表也不明白为什么（必须先点【重新连接】）。 */
    $('btnMpRefresh').onclick = () => {
      probeForAction().then(ok => { if (ok) refreshRooms(true); });
    };
    /* 2026-10-21 任务 B1：【创建房间】= 先自动探测服务，连上了再建房（原来未连接时按钮是 disabled，点了没反应）。 */
    $('btnMpCreate').onclick = () => {
      const name = ($('mpRoomName').value || '未命名').trim();
      const hname = ($('mpHostName').value || '').trim();
      /* 2026-10-05 用户第 1 条（真机）：**空名阻断** —— 存档里每个主控角色都记着它原来的玩家名
         （party[i].owner）；名字空着（或填了个跟存档不一致的）载入存档后会被判"原主掉线"、**静默交给 AI**。
         原来这里 `|| '房主'` 把空输入悄悄变成了"房主" ⇒ 用户以为"没填名字也能进"，进档角色全变 AI。
         现在直接拦下，让人先写清楚自己叫什么。 */
      if (!hname) { OD.ui.toast('请先填写「我的名字」——存档里的角色按这个名字认主（空名会让角色被 AI 接管）', 'warn'); return; }
      /* 2026-10-21 任务 B1：**先自动探测服务**（未连上就自动重连一次），连上了再建房。
         原来这里是 `if (!OD.net.connected) { toast('请先连接服务器'); return; }`（加上按钮 disabled）——
         用户说的"不点【重新连接】就不能创房"就是这两行造成的。 */
      probeForAction().then(ok => {
        if (!ok) {
          /* 2026-10-27 用户：「没开服还想游玩自动就路由到单机模式」——
             连本机失败（真的没开服）⇒ 直接落本机模式，别让【创建房间】变成一句 toast。
             连的是别人的 IP 时不落（那是在联机，失败原因应该原样告诉人）。 */
          if (isLocalTarget(composeServerForm() || serverUrl)) enterLocalMode();
          return;
        }
        const pref = OD.store.getPreference();
        pref.mpName = hname; OD.store.setPreference(pref);
        roomMode = $('mpRoomMode').value === 'LLM' ? 'llm' : 'opendice';
        roomName = name;
        prefSet('mpRoomName', name);   // 2026-10-03 用户第 1 项：上次建房成功后的名字要记住（下次建房预填）
        OD.net.createRoom({ name, mode: roomMode, hostName: hname }).then(() => {
          state = 'host';
          broadcastView();
          renderHost();
        }).catch(e => OD.ui.toast('创建房间失败：' + e.message, 'warn'));
      });
    };
    refreshRooms();
    startPoll();   // 「房主创建后列表自动刷新」从口号变真的（用户第 1 项）
    paintConn();   // 2026-10-17：徽章/提示/创建按钮/连接按钮同帧同步
  }

  /* ============================================================
     2026-10-27：本机模式页（未开服自动落这里）——单机不再有独立菜单入口
     ============================================================ */
  /** 落到本机模式：断掉可能残留的 WS，重画「创本机房间 / 继续存档 / 试着连服务器」页 */
  function enterLocalMode() {
    stopPoll();
    try { if (OD.net && (OD.net.connected || OD.net.state === 'connecting')) OD.net.disconnect(); } catch (e) {}
    localRoom = null;
    renderLocal();
    OD.router.show('multiplayer');
  }
  function renderLocal() {
    stopPoll();
    state = 'local';
    backAction = null;
    $('headerTitle').textContent = '开始跑团 · 单机（本机模式）';
    let pref = {};
    try { pref = OD.store.getPreference() || {}; } catch (e) { /* store 未就绪：用默认 */ }
    const auto = OD.store.getAutoSave ? OD.store.getAutoSave() : null;
    const autoLine = auto
      ? '<div class="save-slot" data-local-auto="1" style="cursor:pointer" title="点击继续这份自动存档">' +
        '<span class="slot-no">⏱</span><div class="s-main"><div class="s-n">' + esc(auto.saveName || auto.script || '（未命名）') + '</div>' +
        '<div class="s-s">' + esc(OD.panelSave && OD.panelSave.subLine ? OD.panelSave.subLine(auto) : '') + '</div></div>' +
        '<span class="s-arrow">▸</span></div>'
      : '<div class="pvtext" style="color:var(--text-dim)">还没有自动存档——创建一个本机房间开新局。</div>';
    let html = '<div class="card mp-block"><div class="cardtitle">🖥 单机模式 <span class="badge">未检测到本机服务</span></div>' +
      '<div class="pvtext">联机房间需要本机服务（双击 <b>OpenDice.vbs</b>，或运行 <code>node server/server.js</code>）。' +
      '现在没有服务，已自动切到<b>单机</b>——创一个本机房间就能开始，不需要开服。</div>' +
      '<div class="pvtext" style="color:var(--text-dim)">⚠ 本机服务没开时，这一局的进度只在本页内存里（不写 data/，刷新即丢）；要存进 data/ 请先启动服务。</div>' +
      '<div class="rowbtns" style="margin-top:8px"><button class="action" id="mpLocalRetry">🔌 检测并连接服务器</button></div></div>' +
      '<div class="card mp-block"><div class="cardtitle">创建本机房间 <span class="hint">单机 · 不需要服务器</span></div>' +
      '<div class="set-row inline"><label>房间名</label><input type="text" id="mpLocalRoomName" value="' + esc(pref.mpRoomName || '本机冒险') + '" style="width:190px">' +
      /* 2026-10-27：本机档的 owner 固定 'host'（存档/读档同口径）⇒ 这里的名字只是**显示名**，
         别写"按这个名字认主"（那是联机房主/客机的语义，单机不适用）。 */
      '<label style="width:auto;margin-left:6px">显示名</label><input type="text" id="mpLocalName" value="' + esc(pref.mpName || '房主') + '" style="width:140px" placeholder="本机里显示的名字（不影响存档）"></div>' +
      '<div class="set-row inline"><label>模式</label><select id="mpLocalMode" style="width:170px"><option>LLM</option><option>OpenDice</option></select>' +
      '<button class="nav primary" id="btnMpLocalCreate">创建本机房间</button></div>' +
      '<div class="pvtext" style="margin-top:8px;color:var(--text-dim)">创建后进入等待区：点槽 1 选自己的角色，空槽可 +AI 队友，再选冒险书和规模就能开始。' +
      'LLM 模式需先在【设置 → LLM】配置 API Key（没配就不会有 DM 回复）。</div></div>' +
      '<div class="card mp-block"><div class="cardtitle">继续存档 <span class="hint">本机存档槽 + ⏱ 自动存档</span></div>' +
      autoLine +
      '<div class="rowbtns" style="margin-top:8px"><button class="action" id="mpLocalLoad">📂 读取存档…</button></div></div>';
    $('mpBody').innerHTML = html;
    $('mpNavMid').textContent = '单机 · 本机模式';
    $('btnMpAction').classList.add('gone');
    $('btnMpBack').classList.remove('gone');
    $('btnMpBack').textContent = '← 返回';
    const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    on('btnMpLocalCreate', createLocalRoom);
    on('mpLocalRetry', tryReconnectFromLocal);
    on('mpLocalLoad', () => openSavePicker());
    const body = $('mpBody');
    if (body && body.querySelectorAll) body.querySelectorAll('[data-local-auto]').forEach(el => {
      el.onclick = () => { if (auto) OD.panelSave.loadSave(auto); };
    });
  }
  /** 建本机房间：和联机建房同一个等待区（roomView 提供假 players/me/isHost），但不碰网络 */
  function createLocalRoom() {
    const nameEl = $('mpLocalRoomName'), meEl = $('mpLocalName'), modeEl = $('mpLocalMode');
    const name = ((nameEl && nameEl.value) || '').trim() || '本机冒险';
    const meName = ((meEl && meEl.value) || '').trim() || '房主';
    roomMode = (modeEl && modeEl.value === 'OpenDice') ? 'opendice' : 'llm';
    roomName = name;
    prefSet('mpRoomName', name);
    prefSet('mpName', meName);
    localRoom = {
      id: 'local-' + Date.now(), name: name, mode: roomMode,
      me: { name: meName, isHost: true },
      players: [{ slot: 0, name: meName, host: true, ai: false, disconnected: false }]
    };
    hostChars = []; aiSlots = {}; guestChars = {}; hostAssembly = null; hostDraft = null; viewSlots = null;
    state = 'host';
    broadcastView();
    renderHost();
    OD.ui.toast('已创建本机房间「' + name + '」——选好角色和冒险书就能开始', 'ok');
  }
  /** 本机模式页的「检测并连接服务器」：先重扫本机服务端口（auto-port），再连 WS，成功后切回联机浏览页 */
  function tryReconnectFromLocal() {
    OD.ui.toast('正在探测本机服务…', '');
    const p = (OD.localApi && OD.localApi.reconnect) ? OD.localApi.reconnect() : Promise.resolve(false);
    Promise.resolve(p).catch(() => false).then(() => {
      const port = (OD.localApi && OD.localApi.port) ? OD.localApi.port() : 0;
      if (port) serverUrl = 'ws://localhost:' + port;
      return connectTo(serverUrl, { silent: true });
    }).then(ok => {
      if (!ok) { OD.ui.toast('仍连不上本机服务：先双击 OpenDice.vbs（或 node server/server.js），再点一次', 'warn'); return; }
      localRoom = null;
      state = 'browse';
      renderBrowse();
      OD.ui.toast('已连接服务器——可以联机了', 'ok');
    });
  }

  /* ---------------- 状态 2：房主等待区（4 槽 + 开局配置卡） ---------------- */
  function renderHost() {
    stopPoll();                      // 进房间等待区 = 不再轮询房间列表（浏览页才需要）
    const R = roomView();            // 2026-10-27：本机房间也走同一套（players/me/isHost 由门面提供）
    if (!viewSlots) viewSlots = buildView();
    $('headerTitle').textContent = (isLocal() ? '本机房间 · ' : '房间 · ') + esc(roomName) + (isLocal() ? '（本机）' : '（房主）');
    // 2026-08-29 修：players 含 AI 槽（服务端注册）——ready 校验须排除（AI 角色在 aiSlots 不在 guestChars）
    const humanPlayers = (R.players || []).filter(p => !p.host && !p.ai && !p.disconnected);
    const ready = hostChars[0] && hostAssembly && humanPlayers.every(p => guestChars[p.name]);
    let html = isLocal()
      ? '<div class="card mp-block"><div class="pvtext" style="color:var(--text-dim)">🖥 <b>本机模式</b>（未连接服务器）——这一局只有你自己；' +
        '空槽可加 AI 队友。开始后按<b>单机</b>运行：自动存档 / 暂停菜单 / 存档管理都照常。</div></div>'
      : '';
    html += renderSlotsCard(isLocal()
      ? '你是本机玩家——点槽 1 选择自己的角色；空槽可 +AI 队友（单机）。'
      : '你是玩家 1（房主）——点槽 1 选择角色；加入者按进房顺序填槽 2~4。AI 队友由你添加（房主特权）。');
    html += setupCardHtml();   // 开局配置（房主编辑，广播全员预览）
    html += '<div class="card mp-block"><div class="pvtext" style="color:var(--text-dim)">' +
      (isLocal() ? '选好角色与冒险书后可 [开始游戏]（本机）。' : '全员就绪后可 [开始游戏]——队伍 = 槽位顺序：你的角色 + 各加入者角色 + AI 队友。') +
      (ready ? '' : '<br>当前：' + (hostChars[0] ? '' : '①你未选择角色 ') +
        (hostAssembly ? '' : (hostChars[0] ? '②未确认开局配置（冒险书/规模） ' : '')) +
        (humanPlayers.filter(p => !guestChars[p.name]).map(p => '③' + p.name + ' 未选择角色').join(' ')) +
        (Object.keys(aiSlots).length ? '' : ' ④空槽可 +AI 队友')) + '</div></div>';
    $('mpBody').innerHTML = html;
    bindSlotEvents();
    bindSetupEvents();
    $('mpNavMid').textContent = (isLocal() ? '本机 · ' : '等待就绪 · ') + (R.players || []).length + '/4 人';
    $('btnMpAction').textContent = '开始游戏';
    $('btnMpAction').classList.remove('gone');
    $('btnMpAction').disabled = !ready;
    $('btnMpAction').onclick = () => startGame();
    $('btnMpBack').textContent = '离开房间';
    backAction = leaveToMain;   // 一次性覆盖：这是"离开房间"，不是"上一步"
  }

  /** 房主开始游戏：槽位顺序收集角色（房主 + 客机提交 + AI）→ session.begin → 广播 game.start → 快照 */
  function startGame() {
    if (!hostAssembly || !hostChars[0]) { OD.ui.toast('先配置你的角色（槽 1）', 'warn'); return; }
    const R = roomView();              // 2026-10-27：本机房间 = 同一个等待区，但不碰网络
    const meName = R.me && R.me.name;
    const view = buildView();
    const chars = view.slots.map(s => {
      if (s.ai) return aiSlots[s.slot];
      if (s.name === meName) return hostChars[0];
      return guestChars[s.name];
    }).filter(Boolean);
    // 2026-08-29 多人战斗各控各的：角色 owner = 槽位玩家名 / 'ai'（freshParty 透传 → Combatant 操作权限判定）
    // 2026-10-27：本机房间的"我"落 owner='host'（与单机档同口径，之后联机读档不会弹出"原主不认识"）。
    view.slots.forEach(s => {
      const c = s.ai ? aiSlots[s.slot] : (s.name === meName ? hostChars[0] : guestChars[s.name]);
      if (c) {
        c.owner = s.ai ? 'ai' : (isLocal() ? 'host' : s.name);
        if (isLocal()) c.ai = !!s.ai;
        R.charName(s.slot, c.name);   // 2026-08-29 槽位角色名同步（AI 槽 setAi 已带）
      }
    });
    if (chars.length < view.slots.filter(s => s.name).length) { OD.ui.toast('还有玩家未选择角色', 'warn'); return; }
    hostAssembly.party = chars.map(c => c.name + '.json');
    try {
      // AI 队友标记（battle.js u.ai 自动行动）
      const aiChars = Object.values(aiSlots);
      chars.forEach(c => { if (aiChars.indexOf(c) !== -1) c.ai = true; });
      OD.session.begin(hostAssembly, chars);   // 房主建团（模拟档案同步生成；LLM 增强异步替换）
      /* 2026-10-03 用户第 1 项：房间名进存档显示名——存档管理里看到的是
         「旅队遇袭」这种房间名，而不是通用剧本名（用户原话：「房间名也加一下缓存，上次建房成功后的缓存」）。 */
      try { if (OD.session.setSaveName) OD.session.setSaveName(roomName); } catch (e) {}
      R.adventuring(true);   // 2026-08-29 房间标记冒险中（房间列表提醒中途加入；本机 no-op）
      clearStaleAiSlots();   // 2026-09-14 用户真机：等待区残留旧 AI 名字 → 进冒险即清（见函数注释）
      R.broadcastToRoom('game.start', {});   // 客机进场（只读视图；本机 no-op）
      /* 2026-10-14 用户第 4 条（联机 BGM）：「联机 BGM 搁置，后面联机测试的时候提醒我」。
         这里埋一句**开团时的一次性提醒**：本机这本书传了 BGM ⇒ 提示"联机 BGM 分发还没真机测过"，
         顺便把自检指令一起给出来（联机测试那天不用翻记忆）。
         ⚠ 只在**真的传了曲**且**有客机**时提示一次/局，不打扰单机与没传曲的局。 */
      try {
        const s0 = OD.session.get();
        /* 2026-10-19 gr332：这里原来取 `s0.bookId || s0.scriptId` —— 会话里**从来没有这两个字段**
           （只有 `worldbook`（书 id）与 `script`（书名））⇒ bk 恒 null ⇒ 提醒**一次都不会弹**；
           另外 players 的元素是 `{name, host, ai, ...}`，没有 `isHost/slotIsAi` ⇒ guests 把房主也数进去。
           两处都用既有唯一口径（同 §1167 的 humanPlayers / 全书 bookId 取 `worldbook || script`）。 */
        const bk = (s0 && (s0.worldbook || s0.script)) || null;
        const hasBgm = !!(OD.music && OD.music.trackMeta && bk && OD.music.trackMeta(bk).hasTrack);
        const guests = (R.players || []).filter(p => p && !p.host && !p.ai && !p.disconnected).length;
        if (hasBgm && guests > 0 && !window.__bgmMpReminded) {
          window.__bgmMpReminded = true;
          OD.ui.toast('🎵 这本书有 BGM：联机分发（客机下载后播放）还没真机验过——测的时候看客机是否先提示"正在接收房主的 BGM"；自检用 OD.music.diag()', 'ok');
          try { console.log('[联机 BGM 提醒] 本书有 BGM：客机应显示"正在接收房主的 BGM…"→ 就绪后播放同一首；自检 OD.music.diag()'); } catch (e) {}
        }
      } catch (e) { /* 提醒失败不影响开团 */ }
      // 2026-08-30 修：客机首次进场错过 gen.started（订阅在 mpShow 才注册，广播在 game.start 之前）——
      // 生成中由房主补发一次，客机等待档案加载界面恢复显示。
      // 2026-10-27：本机房间没有客机/快照——这两条**只在联机房主**下跑。
      if (!isLocal()) {
        setTimeout(() => {
          if (OD.net.isHost() && OD.panelGame && OD.panelGame.mpIsGenerating()) OD.net.broadcastToRoom('gen.started', {});
        }, 800);
        setTimeout(() => { if (OD.panelGame.mpIsHost()) OD.panelGame.broadcastSnapshot(); }, 400);
      }
    } catch (e) {
      OD.ui.toast('开团失败：' + e.message, 'warn');
      console.error(e);
    }
  }
  /** 2026-10-02 用户第 7 项：把配置状态广播给房间（draft = 房主"选而未确认"）。
      房主改下拉时发一次；**新队友进房时也补发一次**（否则他只能看到"等待房主选择…"，像默认值）。 */
  function sendSetupMsg(draft, bookId, tier) {
    const R = roomView();
    if (!R.isHost()) return;
    const b = OD.store.findBook(bookId || '');
    R.broadcastToRoom('host.setup', {
      draft: !!draft,
      script: b ? b.name : '',
      worldbook: b ? b.id : '',
      scopeLabel: scopeLabelOf(tier || 'standard')
    });
  }
  /** 房主改了「冒险（书）/ 规模」下拉 ⇒ 记住 + 广播（队友标「房主选择中 · 未确认」） */
  function broadcastDraft() {
    if (!roomView().isHost()) return;
    const b = OD.store.findBook(($('hsBook') || {}).value || '');
    const tier = (($('hsScope') || {}).value) || 'standard';
    hostDraft = { bookId: b ? b.id : '', scopeTier: tier };
    sendSetupMsg(true, hostDraft.bookId, tier);
  }
  /** 新队友进房时补发一次"房主当前的配置"（已确认优先，其次未确认的下拉选择） */
  function broadcastSetupState() {
    if (!roomView().isHost()) return;
    if (hostAssembly) sendSetupMsg(false, hostAssembly.worldbook, hostAssembly.scope);
    else if (hostDraft) sendSetupMsg(true, hostDraft.bookId, hostDraft.scopeTier);
  }
  /** 房主开局配置确认 → 保存 assembly + 广播 host.setup（客机只读预览） */
  function setHostAssembly(assembly, chars) {
    hostAssembly = assembly;
    hostDraft = null;   // 已确认 ⇒ 以 hostAssembly 为准（2026-10-02 用户第 7 项）
    hostChars = chars || [];
    broadcastView();
    roomView().broadcastToRoom('host.setup', {
      script: assembly.script, worldbook: assembly.worldbook,
      scopeLabel: scopeLabelOf(assembly.scope),
    });
    if (state === 'host') renderHost();
  }

  /* ---------------- 状态 3：加入者 ---------------- */
  function renderJoin() {
    $('headerTitle').textContent = '加入房间';
    // 2026-08-29 用户定稿：匹配的是玩家自己的名字（重连掉线槽）；操控角色从游戏内已有角色**选择**（不输入）
    $('mpBody').innerHTML = '<div class="card mp-block"><div class="cardtitle">加入房间</div>' +
      '<div class="set-row inline"><label>我的名字</label>' +
      '<input type="text" id="mpJoinName" style="width:200px" placeholder="队友看到的显示名（重连用这个名字匹配）">' +
      '<button class="action" id="btnJoinGo">加入 ▸</button></div>' +
      '<div class="pvtext" style="margin-top:8px;color:var(--text-dim)">冒险中房间：加入后从「AI 接管/掉线」的已有角色中选择接管（需房主同意）；名字对上的掉线玩家自动重连。' +
      /* 2026-10-27：「继续游戏（本机）」页已删，联机存档（📥）现在只在【💾 存档管理】里看。 */
      '💡 没玩过本团的新玩家：进房后房主会同步存档；也可先在主菜单【💾 存档管理】看「📥 联机存档」。' +
      '离开房间 → 回到房间列表（可以再进 / 换一间）。</div></div>';
    $('mpNavMid').textContent = '步骤 1/2：名字';
    $('btnMpAction').classList.add('gone');
    $('btnMpBack').textContent = '← 返回';
    /* 2026-10-02 用户第 4 项（真机：中途加入页点【← 返回】回服务器页 → 再点【← 返回】失效）：
       这里原来**永久覆写**了 #btnMpBack.onclick，回到浏览页后它还挂着"回浏览页"那个闭包
       ⇒ 第二次点只是把自己又重画一遍，看着像失效。现在不再覆写：默认处理器按 state 走（见文件底部）。 */
    backAction = null;
    stopPoll();
    /* 2026-10-21 任务 B1：【加入 ▸】同样**先自动探测服务**（没连上就自动重连一次），连上了再发加入请求。 */
    $('btnJoinGo').onclick = () => {
      const name = ($('mpJoinName').value || '').trim();
      if (!name) { OD.ui.toast('请输入名字', 'warn'); return; }
      probeForAction().then(ok => {
        if (!ok) return;
        OD.net.joinRoom(joinRoomId, name).then(m => {
          const pref = OD.store.getPreference();
          pref.mpName = name; OD.store.setPreference(pref);
          // 2026-08-29 副本切换：加入新房间前清多人状态（旧副本快照/阶段/战斗外壳——否则显示"还在上次的战斗"）
          if (OD.panelGame && OD.panelGame.mpResetForNewRoom) OD.panelGame.mpResetForNewRoom();
          roomAdventuring = !!m.room.adventuring;
          state = 'guest';
          // 2026-08-29 重连：服务端按玩家名匹配掉线槽（claimed）→ 房主自动恢复角色 → 进场
          if (m.claimed && m.reconnect) {
          OD.net.sendToHost('player.reconnect', { player: name, charName: m.charName });
          renderClaimWait('重连中…（' + (m.charName || '原角色') + '）', true);
          return;
          }
          if (roomAdventuring) {
          // 2026-08-31：自动拉取房主存档（静默落档）——槽位卡可显示存档 AI 角色（新玩家免手动下载）
          // 2026-10-05：改走 requestSaveFromHost（多一个 4 秒超时兜底：房主没回执时不再干等）
          requestSaveFromHost();
          /* 2026-10-03 用户第 4 项：**先等房主的档到**再画接管面板。
          原来这里立刻 renderClaimPick(name)，而候选池里混着本地旧存档 ⇒
          "房主根本没开团 / 这是全新房间"也会弹出一屏接管选人（用户报的正是这个）。 */
          midJoin = true;            // 等待期间别被 room.view 顶掉（与接管面板同一语义）
          claimWaitName = name;
          renderSaveWait(name);
          return;
          }
          renderGuest();
        }).catch(e => OD.ui.toast('加入失败：' + e.message, 'warn'));
      });
    };
  }
  /** 2026-08-31 中途加入专用面板（用户定稿流程）：4 槽位卡——
      · 在房玩家（在线）：灰卡不可操控
      · 名字匹配角色（owner/prevOwner=输入名，会话或本地存档）：重连直接进入（名字正确就能加入）
      · AI 槽 / 无人控制角色：请求接管——房主弹窗同意后进入（2026-09-02 用户定）
      · 掉线/名称不符角色：请求占据（房主弹窗同意——同意后控制玩家名绑定新玩家）
      · 空槽无角色：灰卡
      join 时已自动拉取房主存档（save.download）；本地旧存档角色（第一次进房控过）也进候选池 */
  /** 2026-10-03 用户第 4 项：等待房主存档的中转态（**绝不**在这之前列任何接管候选——
      候选只认房主的档，本地旧档不算数）。到档后由 refreshClaimPick 切进 renderClaimPick。
      ⚠ 函数名不能叫 `renderClaimWait`：下面已有"等待房主同意"那个同名函数（**同作用域重名 = 后者赢**，
      dom-load 守卫当场抓到过）——本函数是"等存档到位"，语义不同，名字也分开。 */
  let claimErrMsg = '';   // 2026-10-05：房主回执的具体原因（原来不管什么错都写"没有进行中的冒险"）
  function renderSaveWait(name, err, late) {
    midJoin = true;
    $('headerTitle').textContent = err ? '无法接管' : (late ? '房主还没有回应' : '正在读取房主存档…');
    /* 2026-10-05 用户第 3 条（真机）：这一页原来只有一句"请稍候…"——
       房主那边一旦没有回执（或档太大发不过来），客机就**卡死在这一页**，房主那边也毫无提示。
       现在三件事：① 把**这个房间里能接管的 AI 角色**直接列出来（点它 = 申请接管，走的是 player.claim，
         本来就不依赖房主的存档）；② 超时给【🔄 再拉一次】；③ 至少让人看到自己在等什么。 */
    const aiRows = (OD.net.players || []).filter(p => p && p.ai && !p.disconnected);
    const aiHtml = aiRows.length
      ? '<div class="cardtitle" style="margin-top:10px">🤖 这个房间里可接管的 AI 角色</div><div class="mp-slots">' +
        aiRows.map(p => {
          const nm = p.charName || p.name || 'AI';
          return '<div class="mp-slot pick" data-ai-claim="' + esc(nm) + '" style="cursor:pointer">' +
            '<div class="ms-top"><div class="ms-name">🤖 ' + esc(nm) + '</div><span class="badge gold">AI 队友</span></div>' +
            '<div class="ms-sub"><span class="desc">点它 = 直接向房主申请接管（房主同意后进入）</span></div>' +
            '<div class="ms-btn"><span class="badge gold">请求接管 ▸</span></div></div>';
        }).join('') + '</div>'
      : '<div class="pvtext" style="margin-top:8px;color:var(--text-dim)">（房间里还没有登记可接管的 AI 角色——等房主的档到了会列出存档里的角色）</div>';
    $('mpBody').innerHTML = '<div class="card mp-block"><div class="cardtitle">' +
      (err ? '⚠ 房主当前没有进行中的冒险' : (late ? '⏳ 房主还没有回执' : '⏳ 正在从房主读取存档')) + '</div>' +
      '<div class="pvtext">' + (err
        ? '房主回执：<b>' + esc(claimErrMsg || '房主当前没有进行中的冒险') + '</b>。' +
          '如果是"没有进行中的冒险"，说明房间标记与房主实际状态不一致（刚开局又被取消？），稍后会自动回等待区；' +
          '其它原因（比如存档太大）可以直接告诉房主。也可以点下方【← 返回】退出房间。'
        : (late
          ? '玩家名：<b>' + esc(name || '') + '</b>。已向房主发出 <b>' + saveAskCount + '</b> 次请求（每次间隔 3 秒）还没收到存档——' +
            '房主可能不在冒险中、正在忙，或者存档太大发不过来。下面这些 AI 角色**现在就能申请接管**；' +
            '也可以点【🔄 再拉一次】，或让房主看一眼服务器窗口/控制台（F12）有没有报错。'
          : '玩家名：<b>' + esc(name || '') + '</b>。正在按房主的存档分配角色控制权（名字匹配 = 直接重连，AI 角色 = 请求接管）。请稍候…')) + '</div>' +
      aiHtml +
      '<div class="pvtext" style="margin-top:8px;color:var(--text-dim)">💡 这里的候选<b>只</b>来自房主的存档与房间登记——你本机的旧存档不会出现。</div></div>';
    $('mpNavMid').textContent = err ? '无进行中的冒险' : (late ? '等待房主' : '读取房主存档…');
    /* 超时态：把【🔄 再拉一次】摆出来（原来这颗按钮是藏着的——卡住就只能退回主菜单） */
    if (late && !err) {
      $('btnMpAction').textContent = '🔄 再拉一次';
      $('btnMpAction').classList.remove('gone');
      $('btnMpAction').onclick = () => {
        /* 2026-10-05 用户复测："点了没反应"——现在**点了立刻有反应**：toast + 回到"读取中"态
           （三秒一轮的自动重拉继续跑），别让人对着同一个画面发呆。 */
        OD.ui.toast('已再次向房主请求存档…', 'ok');
        saveAskCount = 0;
        renderSaveWait(claimWaitName || (OD.net.me && OD.net.me.name) || '', false, false);
        requestSaveFromHost();
      };
    } else {
      $('btnMpAction').classList.add('gone');
    }
    $('btnMpBack').classList.remove('gone');
    $('btnMpBack').textContent = '← 返回';
    backAction = leaveToMain;
    // AI 角色卡：直接走 player.claim（房主弹窗同意）——不依赖房主的档到没到
    $('mpBody').querySelectorAll('[data-ai-claim]').forEach(el => {
      el.onclick = () => {
        const charName = el.dataset.aiClaim;
        OD.net.sendToHost('player.claim', { player: name || (OD.net.me && OD.net.me.name), charName });
        renderClaimWait(charName);
      };
    });
  }
  /* 2026-10-05 用户第 3 条：拉档 + **4 秒超时兜底**（原来发完就干等，房主没回执时这一页是死路）。
     超时只切到"等待房主"态（可重拉 / 可点 AI 角色申请接管），**不**自动退出房间。 */
  let saveAskCount = 0;   // 向房主要过几次档（等待页会显示——"消息到底发出去没有"看得见）
  function requestSaveFromHost() {
    saveAskCount++;
    /* 2026-10-05：**带上玩家名** —— 房主据此知道"是谁在等"，并**主动弹让位窗**
       （不再只依赖房间事件的差分，那条路一旦基线不对就静默失效）。 */
    OD.net.sendToHost('save.download', { silent: true, player: claimWaitName || (OD.net.me && OD.net.me.name) || '' });
    stopSaveWaitTimer();
    saveWaitTimer = setTimeout(() => {
      saveWaitTimer = null;
      if (state !== 'guest' || !midJoin) return;
      if (OD.store.getMpSave && OD.store.getMpSave()) return;            // 档已落库（只是回执晚到）
      if (saveAskCount < 3) { requestSaveFromHost(); return; }            // 自动再拉两次（3 秒一次）
      renderSaveWait(claimWaitName || (OD.net.me && OD.net.me.name) || '', false, true);
    }, 3000);
  }
  /** 房主侧：收到"有人在等我发档"→ 弹一次让位窗（同一个玩家只弹一次；已经有角色的不弹） */
  const askedHandover = {};
  function askHandoverOnce(playerName) {
    if (!playerName || askedHandover[playerName]) return;
    const s = OD.session.get();
    if (!s || !s.campaignId) return;
    /* ⚠ 2026-10-05 真机（房主没弹窗的真根因之一）：原来这里把 prevOwner 也算成"他本来就有角色"——
       而 prevOwner = 他掉线前的角色、现在正挂在 AI 上，**恰恰是最该还给他的那个**
       （真机数据：林间猎手(ai,prev:222)，客人 222 一进来就被这句跳过 ⇒ 房主永远不弹让位窗）。
       现在只认 owner === 他（真的还握着控制权）。 */
    if ((s.party || []).some(p => p && p.owner === playerName)) return;
    askedHandover[playerName] = true;
    try { OD.ui.toast('「' + playerName + '」在等一个角色——挑个 AI 队友让他接管吧', 'ok'); } catch (e) {}
    showHandoverPick(playerName);
  }
  function stopSaveWaitTimer() { if (saveWaitTimer) { clearTimeout(saveWaitTimer); saveWaitTimer = null; } }

  /* ============================================================
     2026-10-21 任务 B2 · 槽位列表的**唯一真源**（纯函数：零 DOM / 零网络 / 不读模块状态）
     用户真机原话（摘要）：
     「房主 111，带了一个叫 222（且在槽位 4）的客机，然后从房间中加载到一个除房主外有一个
      叫 CDSFSG 的存档……客机被拒，但是弹了『房间冒险中——选择要接管的槽位』：
      丧尸（怪物）被算成了一个槽位（点它直接显示"接管被拒绝：丧尸"）；
      点"带入新角色加入"，客机选个新角色，冒险队伍会变成 5 个人；
      第 4 个位置（222 是以第 4 个槽位加入的）在客机读其他档的时候，直接就变成默认 222 控制了
      （然而主机那边却没显示）。」
     ⇒ 三条规则（面板**只渲染本函数的输出**，绝不在渲染层另算一份）：
     ① **存档里每个角色的控制者 = 存档里的 owner 玩家名**；
     ② 这个名字在房间里（在线、非 AI 槽、非掉线槽）→ 直接给他：
        是我 = 'mine'（重连直接进），是别人 = 'inroom'（不可操控）；
        ⚠ **绝不按"客机坐哪个座位"推断角色归属** —— 座位号只是一个号码，不是身份；
     ③ 名字不在房间 → 掉线（AI 接管，可被请求占据 'claim-dc'）；
        owner='ai' 且无 prevOwner → 'claim-ai'；老档里根本没有的玩家名 → 'claim-any'
        （名称不符，房主弹窗同意后才绑定新玩家名）。
     两条硬约束：
     ④ **怪物 / 召唤物 / 非玩家角色 / bitpart 龙套不是槽位**
        （用户看到的「丧尸」是 summon 召唤物：s.party 里带 summoned:true，不是玩家角色）；
     ⑤ 槽位永远 4 个（玩家1-4）：带新角色加入必须**占一个空槽**，
        队伍里"人"的成员满 4 个就拒绝（绝不允许第 5 人）。
     输入：{ party, players, myName, npcNames, bitpartNames, isMonster }
       · party   = 存档 party（调用方已按名字去重）——owner/prevOwner 就是归属依据
       · players = 服务端槽位（OD.net.players：slot/name/host/ai/disconnected/pending/charName）
       · myName  = 我自己的玩家名
       · npcNames / bitpartNames = 存档里的 NPC / 龙套名字（不是玩家角色）
       · isMonster = 判怪谓词（默认 OD.isMonsterNpc；测试可注入）
     输出：{ cards:[{slot,kind,char,player,mySeat}×4], hasMine, canAddNew, teamSize, freeSlots, counts, filtered }
       kind ∈ mine | reconnect | inroom | claim-ai | claim-dc | claim-any | empty | locked
     ============================================================ */
  function mpSlotPlan(inp) {
    const o = inp || {};
    const players = (Array.isArray(o.players) ? o.players : []).filter(Boolean);
    const myName = String(o.myName || '');
    const toSet = v => (v instanceof Set ? v : new Set(Array.isArray(v) ? v : []));
    const npcNames = toSet(o.npcNames);
    const bpNames = toSet(o.bitpartNames);
    const isMonster = typeof o.isMonster === 'function' ? o.isMonster
      : (typeof OD.isMonsterNpc === 'function' ? OD.isMonsterNpc : () => false);
    const party = (Array.isArray(o.party) ? o.party : []).filter(p => p && p.name);

    /* ---- ① 给每个存档角色定性：召唤物/怪物、龙套、NPC、玩家角色 ---- */
    const whyNot = p => {
      if (p.monster === true || p.summoned === true) return 'monster';   // 召唤物（丧尸/骷髅）/ 怪物 stat block
      if (isMonster(p)) return 'monster';
      if (bpNames.has(p.name)) return 'bitpart';
      if (npcNames.has(p.name)) return 'npc';
      return '';
    };
    const filtered = { monster: [], npc: [], bitpart: [] };
    const chars = [];          // 有资格进槽位的"人"（含 AI 队友）
    party.forEach(p => {
      const why = whyNot(p);
      if (why) { filtered[why].push(p.name); return; }
      chars.push(p);
    });
    const onlineNames = new Set(players.filter(p => p.name && !p.ai && !p.disconnected).map(p => p.name));

    /* ---- ② 座位 → 角色：**只按 owner 名认**（② 铁律）；seat.charName 是可能过期的服务端缓存，不认 ---- */
    const used = new Set();
    const cards = [0, 1, 2, 3].map(si => ({ slot: si, kind: 'empty', char: null, player: null, mySeat: false }));
    cards.forEach(card => {
      const seat = players.find(p => p.slot === card.slot) || null;
      card.player = seat;
      if (!seat) return;                                            // 真空位（可带新角色加入）
      if (seat.ai) {
        /* AI 占位槽：服务端本来就是按**角色名**登记的（name/charName = 角色名）——
           这是唯一允许按"名字相等"认领的路径（建槽时就是这个名字）。 */
        const nm = seat.charName || seat.name;
        const c = chars.find(x => x.name === nm && !used.has(x.name)) || null;
        if (c) used.add(c.name);
        card.kind = 'claim-ai';
        card.char = c || { name: nm };
        return;
      }
      if (seat.pending) { card.kind = 'inroom'; return; }           // 满房先进来的"待接管位"：还不是槽位主人
      const owned = chars.find(x => x.owner === seat.name && !used.has(x.name)) || null;
      if (seat.disconnected) {
        if (owned) used.add(owned.name);
        card.kind = (seat.name === myName) ? 'reconnect' : 'claim-dc';
        card.char = owned;
        return;
      }
      if (seat.name === myName) {
        if (owned) { used.add(owned.name); card.kind = 'mine'; card.char = owned; }
        else { card.kind = 'empty'; card.mySeat = true; }           // 我进房了但还没角色 → 我的座位可带新角色
        return;
      }
      /* 在房间的**别人**：他名下的角色归他（不可操控），顺手认走，别让它又进候选池 */
      if (owned) { used.add(owned.name); card.char = owned; }
      card.kind = 'inroom';
    });

    /* ---- ③ 剩下的角色按"原主还在不在房间"分级（0 我的 / 1 AI / 2 掉线 / 3 名称不符） ---- */
    const gradeOf = p => {
      if (p.owner === myName || p.prevOwner === myName) return 0;        // 我的 → 重连直接进
      if (p.owner === 'ai' && !p.prevOwner) return 1;                    // AI 队友（无人控制）
      if (p.prevOwner && !onlineNames.has(p.prevOwner)) return 2;        // 掉线角色（原主不在房间）
      if (!p.owner || p.owner === 'ai') return 2;
      if (!onlineNames.has(p.owner)) return 3;                           // 原主根本不在房间（名称不符）
      return 9;                                                          // 原主还在线：不许抢（座位已认走）
    };
    const KIND_OF = { 0: 'mine', 1: 'claim-ai', 2: 'claim-dc', 3: 'claim-any' };
    const pool = chars.filter(p => !used.has(p.name))
      .map(p => ({ p, g: gradeOf(p) })).filter(x => x.g < 9).sort((a, b) => a.g - b.g);

    /* ---- ④ 候选按顺序填进空槽；填不满的就是真空位（可带新角色加入） ----
       ⚠ 顺序：**我自己的座位放在最后**才填候选角色——否则"可接管的存档角色"会占掉我这一格，
       我既看不到「＋ 选角色加入」，房主那边还会误判"没有空槽"（B2-b 的假拒绝）。 */
    const order = cards.map((c, i) => i).sort((a, b) => (cards[a].mySeat ? 1 : 0) - (cards[b].mySeat ? 1 : 0));
    let pi = 0;
    order.forEach(i => {
      if (cards[i].kind !== 'empty' || pi >= pool.length) return;
      const hit = pool[pi++];
      const seat = cards[i].player, mine = cards[i].mySeat;
      cards[i] = { slot: cards[i].slot, kind: KIND_OF[hit.g], char: hit.p, player: seat || null, mySeat: !!mine };
    });

    /* ---- ⑤ 有"我自己的角色" ⇒ 只能重连自己的（2026-08-31 用户规则：防同名多控） ---- */
    let hasMine = false;
    cards.forEach(c => { if (c.kind === 'mine' || c.kind === 'reconnect') hasMine = true; });
    if (hasMine) {
      cards.forEach(c => {
        if (c.kind === 'mine' || c.kind === 'reconnect') return;
        c.lockedFrom = c.kind; c.kind = 'locked';
      });
    }

    /* ---- ⑥ 队伍容量（硬约束 ⑤）：带新角色加入必须占空槽，且队伍"人"数必须 < 4 ---- */
    const teamSize = chars.length;                                   // 怪物/NPC/龙套已在 ① 扣掉
    const freeSlots = cards.filter(c => c.kind === 'empty').length;
    const canAddNew = !hasMine && freeSlots > 0 && teamSize < 4;
    return {
      cards, hasMine, canAddNew, teamSize, freeSlots,
      counts: { party: chars.length, monster: filtered.monster.length, npc: filtered.npc.length, bitpart: filtered.bitpart.length },
      filtered
    };
  }
  OD.mpSlotPlan = mpSlotPlan;   // 测试缝：纯逻辑直调（js/test/multiplayer-slot-plan.test.js）

  function renderClaimPick(name) {
    midJoin = true;   // 2026-08-31：接管流程中——房主广播 room.view 不覆盖本面板
    $('headerTitle').textContent = '冒险中 · 选择要接管的槽位';
    /* 2026-10-21 任务 B2：数据源 + 槽位列表**全部交给 mpSlotPlan（唯一真源）**，这里只渲染。
       · 数据源：房主同步下来的那份存档（mpSave）优先；只有「镜像与它是同一份冒险」时才用镜像
         （镜像更新，快照实时同步）。原来无条件把镜像并进来 ⇒ 客机读别的档时，上一局
         "阿斯带轮归 222"还挂在候选里，而房主的队伍里根本没这个人（用户报的第三个 bug 的根因）。
       · 槽位归属：只按存档 owner 名解析（见 mpSlotPlan 的 ①②③），**绝不按座位号推断**。 */
    const mir = OD.session.get();
    const mpSave = OD.store.getMpSave ? OD.store.getMpSave() : null;
    const sameCamp = !!(mir && mpSave && mir.campaignId && mpSave.campaignId && mir.campaignId === mpSave.campaignId);
    const src = (sameCamp && ((mir.party || []).length)) ? mir
      : ((mpSave && ((mpSave.party || []).length)) ? mpSave : mir);
    const partySrc = (src && src.party) || [];
    const players = OD.net.players || [];
    /* 存档里的 NPC / 龙套名字（不是玩家角色——2026-10-21 B2-a：它们不是槽位） */
    const npcNames = [], bpNames = [];
    [src, mpSave, mir].forEach(x => {
      if (!x) return;
      (x.npcs || []).forEach(n => { if (n && n.name) npcNames.push(n.name); });
      (x.bitparts || []).forEach(b => { if (b && b.name) bpNames.push(b.name); });
      Object.keys(x.spawnedNpcs || {}).forEach(k => { const n = x.spawnedNpcs[k]; if (n && n.name) npcNames.push(n.name); });
    });
    const plan = mpSlotPlan({ party: partySrc, players, myName: name, npcNames, bitpartNames: bpNames });
    /* 渲染层只认这 4 张卡（槽位号 = 房间座位号，0-3）；字段名 si/p/ps 是既有渲染分支的约定 */
    const cards = plan.cards.map(c => ({ si: c.slot, kind: c.kind, p: c.player, ps: c.char, mySeat: !!c.mySeat }));
    const hasMine = plan.hasMine;
    const subOf = ps => ps && (ps.cls || ps.level) ? esc(ps.cls || '') + (ps.level ? ' · Lv' + ps.level : '') : '';
    const cardHtml = c => {
      switch (c.kind) {
        case 'inroom': {
          /* 2026-10-21 B2-c：**不再拿服务端槽位的 charName 当角色名**（那是上一局/上一份档的缓存）。
             座位主人的角色只按 owner 名解析（mpSlotPlan），解析不到就是"选择角色中…"。 */
          const rn = (c.ps && c.ps.name) || '选择角色中…';
          return '<div class="mp-slot" style="opacity:.55;cursor:default"><div class="ms-top"><div class="ms-name">' +
            esc(c.p.name) + (c.p.host ? ' <span class="badge gold">👑 房主</span>' : '') + '</div><span class="badge">在房间</span></div>' +
            '<div class="ms-sub">' + esc(rn) + '</div>' +
            '<div class="ms-btn"><span class="badge red">不可操控</span></div></div>';
        }
        case 'mine': {
          const r = c.ps || { name: '?' };
          return '<div class="mp-slot pick" data-claim="' + esc(r.name) + '" data-mine="1" style="cursor:pointer;border-color:var(--ok-border)">' +
            '<div class="ms-top"><div class="ms-name">↩ ' + esc(r.name) + '</div><span class="badge green">你的角色</span></div>' +
            '<div class="ms-sub">' + subOf(r) + '<br><span class="desc">玩家名匹配存档——直接进入</span></div>' +
            '<div class="ms-btn"><span class="badge green">重连进入 ▸</span></div></div>';
        }
        case 'claim-ai': {
          const r = c.ps || { name: '?' };
          return '<div class="mp-slot pick" data-claim="' + esc(r.name) + '" style="cursor:pointer">' +
            '<div class="ms-top"><div class="ms-name">🤖 ' + esc(r.name) + '</div><span class="badge gold">AI 队友</span></div>' +
            '<div class="ms-sub">' + subOf(r) + '<br><span class="desc">AI 角色——需房主同意后接管</span></div>' +
            '<div class="ms-btn"><span class="badge gold">请求接管 ▸</span></div></div>';
        }
        case 'reconnect': {
          const r = c.ps || { name: c.p.name };
          return '<div class="mp-slot pick" data-reconnect="' + esc(r.name) + '" style="cursor:pointer;border-color:var(--ok-border)">' +
            '<div class="ms-top"><div class="ms-name">↩ ' + esc(r.name) + '</div><span class="badge green">你的角色</span></div>' +
            '<div class="ms-sub">' + esc(c.p.name) + (subOf(r) ? ' · ' + subOf(r) : '') + '</div>' +
            '<div class="ms-btn"><span class="badge green">重连进入 ▸</span></div></div>';
        }
        case 'claim-dc': {
          /* 2026-10-21 B2：原主 = 存档里的 owner / prevOwner（按名字）；座位还挂着就标明是哪个座位掉线。 */
          const r = c.ps || { name: (c.p && c.p.name) || '?' };
          const src = (c.p && c.p.disconnected)
            ? esc(c.p.name) + ' · 掉线（原主不在房间）'
            : '原主 ' + esc((r.prevOwner || r.owner) || '?') + ' · 已不在房间';
          return '<div class="mp-slot pick" data-claim="' + esc(r.name) + '" style="cursor:pointer">' +
            '<div class="ms-top"><div class="ms-name">⚠ ' + esc(r.name) + '</div><span class="badge red">掉线</span></div>' +
            '<div class="ms-sub">' + src + '<br><span class="desc">占据需房主同意</span></div>' +
            '<div class="ms-btn"><span class="badge gold">请求占据 ▸</span></div></div>';
        }
        case 'claim-any': {
          // 2026-08-31 新需求：名称不符的存档角色——允许点加入，房主同意后绑定新玩家名
          const r = c.ps || { name: '?' };
          return '<div class="mp-slot pick" data-claim="' + esc(r.name) + '" data-mismatch="1" style="cursor:pointer">' +
            '<div class="ms-top"><div class="ms-name">⚠ ' + esc(r.name) + '</div><span class="badge gold">名称不符</span></div>' +
            '<div class="ms-sub">' + '原主 ' + esc((r.prevOwner || r.owner) || '?') + '<br><span class="desc">玩家名与存档不一致——需房主同意</span></div>' +
            '<div class="ms-btn"><span class="badge gold">请求占据 ▸</span></div></div>';
        }
        case 'locked': {
          // 2026-08-31 用户：已有名字匹配角色 → 其他候选锁定（防同名多控）
          const r = c.ps || { name: '?' };
          return '<div class="mp-slot" style="opacity:.5;cursor:default"><div class="ms-top"><div class="ms-name">' +
            esc(r.name || (c.p && c.p.name) || '?') + '</div><span class="badge">已锁定</span></div>' +
            '<div class="ms-sub"><span class="desc">已有名字匹配的角色——先接管自己的角色</span></div>' +
            '<div class="ms-btn"><span class="badge red">不可操控</span></div></div>';
        }
        case 'empty': {
          /* 2026-09-26 用户第 1 项：空位**可以带自己的新角色加入**（原来只是"无可接管角色"灰卡）。
             2026-10-21 任务 B2-b：**必须占这个空槽** —— 队伍（扣掉怪物/NPC/龙套）已经有 4 个角色就
             绝不再加第 5 个（原来 addCompanion 直接往 party 里 push ⇒ 用户看到的"冒险队伍变成 5 个人"）。 */
          const who = c.mySeat ? '你的座位' : ('玩家' + (c.si + 1));
          if (!plan.canAddNew) {
            return '<div class="mp-slot" style="opacity:.5;cursor:default"><div class="ms-top"><div class="ms-name">' + who + '</div>' +
              '<span class="badge">空位</span></div><div class="ms-sub"><span class="desc">队伍已有 ' + plan.teamSize +
              ' 个角色（房间就 4 个槽位）——请先接管一个现有角色</span></div>' +
              '<div class="ms-btn"><span class="badge red">不可加入</span></div></div>';
          }
          return '<div class="mp-slot pick" data-newsolo="' + c.si + '" style="cursor:pointer;border-color:var(--ok-border)">' +
            '<div class="ms-top"><div class="ms-name">' + who + '</div><span class="badge">空位</span></div>' +
            '<div class="ms-sub"><span class="desc">可以带自己的新角色加入（占这个槽位，不会多出第 5 人）</span></div>' +
            '<div class="ms-btn"><span class="badge green">＋ 选角色加入 ▸</span></div></div>';
        }
        default:
          return '<div class="mp-slot" style="opacity:.5;cursor:default"><div class="ms-top"><div class="ms-name">玩家' + (c.si + 1) + '</div>' +
            '<span class="badge">空位</span></div><div class="ms-sub"><span class="desc">无可接管角色</span></div></div>';
      }
    };
    $('mpBody').innerHTML = '<div class="card mp-block"><div class="cardtitle">房间冒险中——选择要接管的槽位 <span class="hint">玩家名来自上一步</span></div>' +
      '<div class="mp-slots">' + cards.map(cardHtml).join('') + '</div>' +
      '<div class="pvtext" style="margin-top:8px;color:var(--text-dim)">' +
      (hasMine
        ? '已有玩家名与存档一致的角色——只能接管自己的角色（重连进入），其他槽位锁定。'
        : '**空位**可以带**自己的新角色**加入（房主同意后进队，并告诉 DM；一个空槽 = 一个队员，房间永远只有 4 个槽位）；玩家名与存档一致的角色直接重连进入；AI 槽/无人控制角色请求接管（房主弹窗同意后进入）；掉线或名称不符的角色可请求占据（房主同意后控制玩家名绑定你）。拒绝后可留在本界面重新申请其他角色或返回主菜单。') +
      /* 2026-10-21 B2-a：把"被过滤掉的怪物/召唤物/龙套"如实说出来——它们是**槽位之外**的东西，
         不能让玩家以为"这里本来应该有一个格子"。 */
      (plan.counts.monster + plan.counts.npc + plan.counts.bitpart > 0
        ? '<div style="margin-top:6px;color:var(--text-dim);font-size:12px">已排除 ' +
          (plan.counts.monster ? plan.counts.monster + ' 个怪物/召唤物' : '') +
          (plan.counts.npc ? (plan.counts.monster ? '、' : '') + plan.counts.npc + ' 个非玩家角色' : '') +
          (plan.counts.bitpart ? ((plan.counts.monster || plan.counts.npc) ? '、' : '') + plan.counts.bitpart + ' 个龙套' : '') +
          '（不是槽位、不能接管）：' + esc((plan.filtered.monster.concat(plan.filtered.npc, plan.filtered.bitpart)).join('、')) + '</div>'
        : '') +
      '</div></div>';
    $('mpBody').querySelectorAll('[data-claim]').forEach(el => {
      el.onclick = () => {
        const charName = el.dataset.claim;
        OD.net.sendToHost('player.claim', { player: name, charName });
        // 2026-08-31：mine 卡（名字匹配）→ 房主直接恢复，等待文案用"重连中"（不误导显示"等待同意"）；
        // 名称不符角色 → 明确提示"玩家名不符，请等待主机同意"
        renderClaimWait(charName, el.dataset.mine === '1', el.dataset.mismatch === '1');
      };
    });
    $('mpBody').querySelectorAll('[data-reconnect]').forEach(el => {
      el.onclick = () => {
        const charName = el.dataset.reconnect;
        OD.net.sendToHost('player.reconnect', { player: name, charName });
        renderClaimWait(charName, true);
      };
    });
    /* 2026-10-21 任务 B2-b：把**选中的那个空槽号**一起带给房主——新角色必须落在这个槽里，
       不能由 game.js 的 addCompanion 往 party 末尾追加（那正是"队伍变 5 人"的机制）。 */
    $('mpBody').querySelectorAll('[data-newsolo]').forEach(el => {
      el.onclick = () => pickAndJoin(name, +el.dataset.newsolo);
    });
    $('mpNavMid').textContent = '槽位选择';
    $('btnMpAction').textContent = '取消';
    $('btnMpAction').classList.remove('gone');
    $('btnMpAction').onclick = leaveToMain;
    $('btnMpBack').classList.add('gone');
    backAction = null;
    stopPoll();
  }
  /** 2026-09-26 用户第 1 项：空位带**自己的新角色**加入——先选角色（客机本地角色库/内置/新建），
      再把角色 JSON 发给房主申请；房主同意后进队 + 进合并式请求列表告诉 DM。 */
  function pickAndJoin(name, slot) {
    const mir = OD.session.get() || {};
    const takenIds = new Set(((mir.party) || []).map(p => p && p.id).filter(Boolean));
    const takenNs = new Set(((mir.party) || []).map(p => p && p.name).filter(Boolean));
    openCharPicker('加入冒险 · 选择你的角色', char => {
      if (!char || !char.name) return;
      /* slot = 玩家点的那张空位卡的座位号（2026-10-21 B2-b）：房主**必须**把新角色放进这个槽，
         不许追加成第 5 个队员。 */
      OD.net.sendToHost('player.join', { player: name, char: char, slot: (slot == null ? null : slot) });
      renderClaimWait(char.name, false, false, true);
    }, takenIds, takenNs);
  }
  /** 2026-08-29 等待房主同意（重连 = 自动恢复 / 接管 = 弹窗同意；mismatch = 名称不符角色——2026-08-31；
      joining = 带新角色加入——2026-09-26） */
  function renderClaimWait(charName, isReconnect, mismatch, joining) {
    midJoin = true;   // 2026-08-31：等待中同样防覆盖
    $('headerTitle').textContent = isReconnect ? '重连中…' : (joining ? '等待房主同意加入' : '等待房主同意接管');
    $('mpBody').innerHTML = '<div class="card mp-block"><div class="cardtitle">' + (isReconnect ? '重连' : (joining ? '加入请求' : '接管请求')) + '已发送</div>' +
      '<div class="pvtext">' + (isReconnect ? '按玩家名匹配到原角色 <b>' + esc(charName) + '</b>——恢复中…'
        : joining ? '已请求带着新角色 <b>' + esc(charName) + '</b> 加入冒险——等待房主同意…'
        : mismatch ? '你正在尝试控制存档中玩家名不符的角色 <b>' + esc(charName) + '</b>——请等待主机同意'
          : '已请求接管 <b>' + esc(charName) + '</b>——等待房主同意…') + '</div>' +
      '<div class="pvtext" style="color:var(--text-dim);margin-top:6px">' +
      (isReconnect ? '角色恢复后自动进入冒险/战斗。'
        : joining ? '房主同意后新角色进队、并入下一轮合并请求告诉 DM。房主拒绝则回到角色选择界面。'
        : mismatch ? '房主同意后进入冒险，存档该角色的控制玩家名将绑定为你。房主拒绝则回到角色选择界面。'
          : '房主同意后自动进入冒险/战斗。房主拒绝则回到房间。') + '</div></div>';
    $('mpNavMid').textContent = (isReconnect ? '重连 · ' : (joining ? '加入 · ' : '接管 · ')) + esc(charName);
    $('btnMpAction').textContent = '取消';
    $('btnMpAction').classList.remove('gone');
    $('btnMpAction').onclick = leaveToMain;
    $('btnMpBack').classList.add('gone');
    backAction = null;
    stopPoll();
  }

  function renderGuest() {
    // 2026-08-31 修：join 后未收到房主 room.view 广播（残留房无人在线）→ 用本地 players 兜底渲染，不 crash
    if (!viewSlots) viewSlots = buildView();
    $('headerTitle').textContent = '房间 · 等待房主开始';
    let html = renderSlotsCard('你是 ' + esc(OD.net.me.name) + '——点自己的槽位选择/更换角色；全员选角状态（含 AI）实时可见。');
    html += setupCardHtml();   // 开局配置只读预览（房主广播 host.setup）
    html += '<div class="card mp-block"><div class="pvtext" style="color:var(--text-dim)">房主开始后自动进入冒险（世界状态由房主主持——背包 / 交易 / 休息 / 升级实时同步操作，向 DM 发消息、与 NPC 聊天）。离开房间 → 回到房间列表（房间不散，可以再进）。</div></div>';
    $('mpBody').innerHTML = html;
    bindSlotEvents();
    bindSetupEvents();   // 2026-08-30 客机世界书内容预览按钮绑定
    $('mpNavMid').textContent = '加入者 · ' + esc(OD.net.me.name);
    $('btnMpAction').textContent = '离开房间';
    $('btnMpAction').classList.remove('gone');
    $('btnMpAction').disabled = false;
    $('btnMpAction').onclick = leaveToMain;
    $('btnMpBack').classList.add('gone');
    backAction = null;
    stopPoll();
  }

  /* ---------------- 公共 ---------------- */
  /* 2026-10-05 用户 I-1：「主客机离开房间不是在多人游戏大厅，直接就会主菜单了，
     让客机离开房间时留在房间列表那个界面」（房主同样处理）。
     ⇒ 走 `show()`（= 房间列表浏览页：重置 state、重画、自动连服务器），不再回主菜单。 */
  function leaveToMain() {
    stopPoll();
    if (isLocal()) {
      /* 2026-10-27：本机房间"离开" = 丢掉这个房间（没有服务端房间可关）——
         回到哪由 show() 重新判定：没开服就再落本机模式页。 */
      localRoom = null;
      resetRoomState();
      OD.ui.toast('已离开本机房间', '');
      show();
      return;
    }
    OD.net.leaveRoom();
    resetRoomState();
    OD.ui.toast('已离开房间——回到房间列表，可以再进或换一间', '');
    show();
  }

  /* 2026-10-02 用户第 4 项：`#btnMpBack` 的 onclick **只在这里装一次**，行为随 state 走。
     原来 renderJoin / renderHost / onGameStart 各覆写一次，而覆写是**永久**的 —— 中途加入页返回浏览页后
     处理器还停在"回浏览页"⇒ 第二次点【← 返回】看着像失效（真机报的正是这一条）。
     需要"返回 = 离开房间"这类特殊语义时，用 `backAction` 一次性覆盖（用完即清）。 */
  $('btnMpBack').onclick = () => {
    const act = backAction;
    backAction = null;
    if (act) { act(); return; }
    /* 2026-10-27：本机模式页（state='local'）与等待区都直接回主菜单——没有"上一页"可退。 */
    if (state === 'browse' || state === 'local' || isLocal()) OD.router.show('main');
    else { state = 'browse'; renderBrowse(); }
  };

  /** 2026-10-02 用户第 6 项：冒险中【‖ 菜单】→【返回房间】——**不散伙回主菜单**，
      回等待区换本冒险书再开一局（用户原话：「主机带着客机们直接回房间开其他冒险」）。
      房主：清「冒险中」标记 + 广播 room.return（**全员一起回**——各回各的会让客机掉队）→ 等待区；
      客机：自己回等待区（房间还开着，等房主再开一局）。 */
  /** 2026-10-03 用户复测第 6 项：「返回房间后 AI 队友没了，加上」——
      根因：进冒险时 `clearStaleAiSlots()` 把**本地 aiSlots + 服务端 AI 槽**一起清了
      （当时的语义没问题：AI 占位的使命已经完成，他们已经是 party 成员）；
      但【返回房间】没人把它们放回等待区 ⇒ 房主看不到、`startGame` 也组不进队伍。
      这里按**当前 party 的 AI 成员**把槽位补回来（服务端 + 本地一起），已经选过角色的槽不动。 */
  function restoreAiSlotsFromParty() {
    const R = roomView();
    if (!R.isHost()) return 0;
    const s = OD.session.get();
    if (!s || !s.party) return 0;
    const players = R.players || [];
    const used = new Set(players.map(p => p.slot));
    const listed = new Set(players.filter(p => p.ai).map(p => p.charName || p.name));
    // party 里的 AI 队友：ai 标记 / owner='ai' 且不是"掉线保留"（有 prevOwner 的等原主重连，别人再补就乱了）
    const want = s.party.filter(p => p && !p.summoned && p.name &&
      (p.ai === true || (p.owner === 'ai' && !p.prevOwner)) && !listed.has(p.name));
    let n = 0;
    want.forEach(c => {
      const slot = [1, 2, 3].find(i => !used.has(i));
      if (slot == null) return;
      used.add(slot);
      aiSlots[slot] = c;
      try { R.aiSlot(slot, { name: c.name, charName: c.name }); } catch (e) {}
      n++;
    });
    return n;
  }

  function returnToRoom() {
    stopPoll();
    /* 2026-10-27：本机房间同样可以【🏠 返回房间】——回等待区换本书再开一局（无广播/无断线语义）。 */
    if (isLocal()) {
      midJoin = false;
      roomAdventuring = false;
      viewSlots = null;
      try { if (OD.panelGame && OD.panelGame.mpResetForNewRoom) OD.panelGame.mpResetForNewRoom(); } catch (e) {}
      restoreAiSlotsFromParty();
      state = 'host';
      OD.router.show('multiplayer');
      renderHost();
      broadcastView();
      OD.ui.toast('已回到本机房间等待区——换本书就能再开一局（AI 队友已带回槽位）', 'ok');
      return;
    }
    if (!OD.net.connected || !OD.net.roomId || !OD.net.me) { OD.router.show('main'); return; }
    midJoin = false;
    roomAdventuring = false;          // 回等待区 ⇒ 「冒险中」标记本地立刻落到 false（服务端由下方房主分支广播）
    viewSlots = null;                 // 房间成员可能变了 ⇒ 槽位视图重画
    /* 清多人副本外壳（快照/阶段/远端战场）——与"加入新房间"同一口径（panelGame.mpResetForNewRoom）：
       否则客机再开一局时会带着上一场的战斗外壳（历史真机："还在上次的战斗"）。 */
    try { if (OD.panelGame && OD.panelGame.mpResetForNewRoom) OD.panelGame.mpResetForNewRoom(); } catch (e) {}
    const host = OD.net.isHost();
    if (host) {
      OD.net.adventuring(false);      // 房间列表不再标「冒险中」（否则新玩家以为要"中途加入"）
      restoreAiSlotsFromParty();      // 用户第 6 项：AI 队友一并带回等待区槽位
      OD.net.broadcastToRoom('room.return', {});
      state = 'host';
      OD.router.show('multiplayer');
      renderHost();
      broadcastView();
    } else {
      state = 'guest';
      OD.router.show('multiplayer');
      renderGuest();
    }
    OD.ui.toast(host ? '已回到房间等待区——换本冒险书就能再开一局（AI 队友已带回槽位）' : '已回到房间等待区——等房主再开一局', 'ok');
  }

  /** 2026-08-31：save.data 落盘后刷新槽位面板（join 拉档异步——全新玩家面板渲染时存档未到，落档后候选可见） */
  function refreshClaimPick(ok) {
    if (state !== 'guest' || !OD.net.me) return;
    stopSaveWaitTimer();   // 2026-10-05：房主回执到了（成功或明确失败）→ 撤掉超时兜底
    /* 2026-10-03 用户第 4 项：save.data 的回执分两种——成功落档 ⇒ 开接管面板；err（房主没开团）⇒ 回等待区，
       绝不弹"接管选人"（那正是用户看到的错乱界面）。
       ⚠ 只有 midJoin（正在等待的那位）才切面板；已经在冒险界面/等待区的客机不受影响。 */
    if (ok === false) {   // 只有显式 false（房主回执 err）才进等待/失败态
      if (midJoin) renderSaveWait(claimWaitName || OD.net.me.name, true);
      return;
    }
    claimErrMsg = '';     // 成功回执 ⇒ 清掉上一次的失败原因
    if (midJoin) renderClaimPick(OD.net.me.name);
  }

  /** 2026-08-31：客机进场后无自己的角色（等待区读档链路：名字未匹配存档 owner）→ 中途加入槽位面板接管 */
  function showClaimForGuest(me) {
    if (!OD.net.me) return;
    state = 'guest';
    OD.router.show('multiplayer');
    renderClaimPick(me || OD.net.me.name);
  }

  /** 2026-08-31 用户：房主读档/开局 → 等待区客机不直接进——显示过渡提示，快照到达后按角色归属判定
      （名字匹配直接进 / 不匹配槽位面板；判定在 game.js mpApplySnapshot） */
  function onGameStart() {
    if (state === 'guest' && !midJoin) {
      $('headerTitle').textContent = '房主已开始冒险';
      $('mpBody').innerHTML = '<div class="card mp-block"><div class="cardtitle">⏳ 房主已读档/开始冒险</div>' +
        '<div class="pvtext">正在按玩家名分配角色控制权——名字匹配存档角色的玩家将直接进入；未匹配的将显示槽位选择面板。请稍候…</div></div>';
      $('mpNavMid').textContent = '角色分配中…';
      $('btnMpAction').classList.add('gone');
      $('btnMpBack').classList.remove('gone');
      $('btnMpBack').textContent = '← 返回';
      backAction = leaveToMain;   // 这一步的"返回"就是退出房间（用一次性覆盖，别永久改 onclick）
    }
  }

  /* 2026-10-03：`subscribe` 也导出——多人面板的协议/应用订阅**挂在具体的 net 对象上**，
     测试换掉 OD.net 后需要重订一次（房主侧 player.claim 的接管弹窗就在这份订阅里）。 */
  /** 2026-10-05：game.js 收到房主 err 回执时把原因传进来（等待页如实显示，不再一句"没有进行中的冒险"） */
  function setClaimErr(msg) { claimErrMsg = String(msg || ''); }
  return { show, renderHost, setHostAssembly, onEditorSaved, showClaimForGuest, onGameStart, refreshClaimPick, returnToRoom, subscribe,
    loadIntoRoom,   // 2026-10-06 I-5：房主「📂 读取存档继续」的读档入口（原来嵌在 UI 绑定函数里、漏了战斗恢复；测试缝同此）
    askHandoverOnce, setClaimErr,
    previewBookHtml,   // 2026-10-19：开局配置「📖 预览」的纯渲染函数（零 DOM，测试直调）
    mpSlotPlan,        // 2026-10-21 B2：槽位状态机（纯函数；也可从 OD.mpSlotPlan 直调）
    isLocalRoom: isLocal,   // 2026-10-27：game.js 暂停菜单据此显示【🏠 返回房间】
    /* 2026-10-27：本机模式测试缝（纯行为）——没开服自动落单机 / 创建本机房间 / 开局。 */
    mpLocal: {
      enter: enterLocalMode, create: createLocalRoom, start: startGame,
      isLocal, room: () => localRoom, pickSave: openSavePicker,
      /* 测试缝：清本机房间**并**把面板状态复位（否则后续"联机读档"用例会撞上 state==='local' 分叉）。 */
      leave: () => {
        const wasLocal = !!localRoom || state === 'local';
        localRoom = null;
        if (wasLocal) { state = 'browse'; backAction = null; }
      }
    }
  };
})();

/* 2026-10-21：与 combat-core.js / net.js 同一个写法——Node 单测能 require 这个文件，
   浏览器里 module 不存在，这一行什么也不做。纯逻辑测试见 js/test/multiplayer-slot-plan.test.js */
if (typeof module !== 'undefined' && module.exports) module.exports = OD;
