/* ============================================================
   store.js · 存储层（localStorage 模拟游戏根目录 JSON 文件）
   对应 Unity：settings.json / characters/ / saves/ / 建团偏好
   ============================================================ */
var OD = window.OD || {};
/* Node 单测直接 require('./store.js') 时，把 kv-store 也拉进来（浏览器由 index.html 先加载） */
if (typeof require === 'function' && !OD.createKV) { try { require('./kv-store.js'); } catch (e) { /* ignore */ } }

/* ============================================================
   OD.localApi · 本机服务解析/鉴权/心跳（2026-10-17 转型 M0）
   ------------------------------------------------------------
   · 端口：http 同源页面直接用同源；file:// 页面用 ?port= 或探测 7788~7797；
   · token：从 /api/app/$ping 拿（无 token 只给回环 + 允许来源）；
   · 心跳：15s；连续 3 次失败 → down；恢复后自动 running；
   · 关闭：页面关闭 send bye；设置页 quit → closed。
   ⚠ Node 单测里**绝不发网络请求**（isNode 直接返回）。
   ============================================================ */
OD.localApi = (function () {
  const S = { base: null, port: 0, token: '', state: 'starting', clientId: '', gameId: '', hello: false,
    timer: null, beatFails: 0, retry: null, resolving: null, closed: false };
  const listeners = [];
  function isNode() { return typeof process !== 'undefined' && !!(process.versions && process.versions.node); }
  function loc() { return (typeof location !== 'undefined') ? location : null; }
  function emit() { listeners.forEach(fn => { try { fn(S.state); } catch (e) { /* ignore */ } }); }
  function set(s) { if (S.state !== s) { S.state = s; emit(); } }
  function makeId() { return 'c-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
  function queryPort() {
    const l = loc();
    if (!l) return 0;
    try { const m = /[?&]port=(\d+)/.exec(String(l.search || '')); return m ? Number(m[1]) : 0; } catch (e) { return 0; }
  }
  function probe(port) {
    if (typeof fetch !== 'function') return Promise.resolve(null);
    const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    const t = ctl ? setTimeout(() => { try { ctl.abort(); } catch (e) {} }, 700) : null;
    return fetch('http://127.0.0.1:' + port + '/api/app/$ping', ctl ? { signal: ctl.signal, cache: 'no-store' } : { cache: 'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(j => { if (t) clearTimeout(t); return (j && j.ok) ? Object.assign({ port: port }, j) : null; })
      .catch(() => { if (t) clearTimeout(t); return null; });
  }
  function resolve() {
    if (isNode()) return Promise.resolve(false);
    if (S.base !== null && S.token) return Promise.resolve(true);
    if (S.resolving) return S.resolving;
    S.resolving = (function () {
      const l = loc();
      if (!l) { S.resolving = null; return Promise.resolve(false); }
      if (l.protocol === 'http:' && l.host) {
        S.base = ''; S.port = Number(l.port) || 80;
        return fetch('/api/app/$ping', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j => {
          if (j && j.ok && j.token) { S.token = j.token; S.port = j.port || S.port; return true; }
          return false;
        }).catch(() => false).then(ok => { S.resolving = null; return ok; });
      }
      const qp = queryPort();
      const scan = [7788, 7789, 7790, 7791, 7792, 7793, 7794, 7795, 7796, 7797, 7798, 7799,
        7800, 7801, 7802, 7803, 7804, 7805, 7806, 7807];
      /* 2026-10-17：页面没关、服务重启到新端口（auto-port）时也要能找到；?port= 优先，其余顺扫。 */
      const ports = qp ? [qp].concat(scan.filter(p => p !== qp)) : scan;
      return Promise.all(ports.map(p => probe(p))).then(rs => {
        const hit = rs.find(Boolean);
        if (hit) { S.base = 'http://127.0.0.1:' + hit.port; S.port = hit.port; S.token = hit.token || ''; }
        S.resolving = null;
        return !!hit;
      }).catch(() => { S.resolving = null; return false; });
    })();
    return S.resolving;
  }
  function url(p) {
    if (S.base === null) return 'http://127.0.0.1:' + (S.port || 7788) + p;
    return S.base + p;
  }
  /* 2026-11-21：<img>/CSS background 不能带 X-OD-Token，生图地址把 token 放查询串。
     服务端 apiGuard 对 GET 也接受 ?token=；仅本机回环。 */
  function mediaUrl(p) {
    const u = url(p);
    if (!S.token) return u;
    return u + (u.indexOf('?') >= 0 ? '&' : '?') + 'token=' + encodeURIComponent(S.token);
  }
  function headers(extra) {
    const h = Object.assign({}, extra || {});
    if (S.token) h['X-OD-Token'] = S.token;
    return h;
  }
  function request(path2, opts) {
    const o = Object.assign({}, opts || {});
    return resolve().then(ok => {
      if (!ok) throw new Error('no-service');
      o.headers = headers(o.headers || {});
      return fetch(url(path2), o);
    }).then(r => {
      if (r.status === 401) {
        S.token = ''; S.base = null;
        return resolve().then(ok => {
          if (!ok) throw new Error('no-service');
          const o2 = Object.assign({}, opts || {});
          o2.headers = headers(o2.headers || {});
          return fetch(url(path2), o2);
        });
      }
      return r;
    });
  }
  function startHeartbeat() {
    if (S.timer) clearInterval(S.timer);
    S.timer = setInterval(() => {
      if (S.closed) return;
      request('/api/app/$heartbeat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: S.clientId }) })
        .then(r => { if (!r.ok) throw new Error('hb'); S.beatFails = 0; if (S.state !== 'running') set('running'); })
        .catch(() => {
          S.beatFails++;
          if (S.beatFails === 1) set('slow');
          if (S.beatFails >= 3) {
            set('down');
            if (S.timer) { clearInterval(S.timer); S.timer = null; }
            scheduleRetry();
          }
        });
    }, 15000);
  }
  function scheduleRetry() {
    if (S.retry || S.closed) return;
    S.retry = setTimeout(() => { S.retry = null; if (!S.closed) start(); }, 15000);
  }
  function start() {
    if (isNode()) return Promise.resolve(false);
    if (S.closed) return Promise.resolve(false);
    if (S.state === 'running' && S.hello) return Promise.resolve(true);
    set('starting');
    S.clientId = S.clientId || makeId();
    S.gameId = S.gameId || ('g-' + Date.now().toString(36));
    return resolve().then(ok => {
      if (!ok) { set('down'); scheduleRetry(); return false; }
      return request('/api/app/$hello', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: S.clientId, gameId: S.gameId, kind: 'game' })
      }).then(r => {
        if (!r.ok) throw new Error('hello');
        S.hello = true; S.beatFails = 0; set('running'); startHeartbeat(); return true;
      });
    }).catch(() => { set('down'); scheduleRetry(); return false; });
  }
  /** 2026-10-17：服务被关掉/崩溃后，页面里手动「重新连接」——清 closed/旧 base，重新探测端口与 token。 */
  function reconnect() {
    if (isNode()) return Promise.resolve(false);
    S.closed = false; S.hello = false; S.beatFails = 0;
    S.base = null; S.token = ''; S.state = 'starting';
    if (S.timer) { clearInterval(S.timer); S.timer = null; }
    if (S.retry) { clearTimeout(S.retry); S.retry = null; }
    emit();
    return start();
  }
  function bye() {
    if (isNode() || !S.hello || S.closed) return;
    try { request('/api/app/$bye', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: S.clientId }) }).catch(() => {}); } catch (e) {}
  }
  function quit() {
    return request('/api/app/$quit', { method: 'POST', headers: { 'Content-Type': 'application/json' } })
      .then(r => r.json()).then(j => { S.closed = true; if (S.timer) clearInterval(S.timer); if (S.retry) clearTimeout(S.retry); set('closed'); return j; })
      .catch(() => ({ ok: false }));
  }
  function consoleUrl() {
    const l = loc();
    if (l && l.protocol === 'http:' && l.host) return l.origin + '/console.html';
    return 'http://127.0.0.1:' + (S.port || 7788) + '/console.html';
  }
  function statusText() {
    const m = { starting: '正在连接本机服务…', running: '本机服务运行中（端口 ' + S.port + '）',
      slow: '本机服务响应慢…', down: '本机服务未运行（存档/源文本/BGM 都不会落盘）',
      closed: '本机服务已关闭（用户）', readonly: '数据目录不可写', local: 'Node 测试后端' };
    return m[S.state] || S.state;
  }
  return {
    start: start, resolve: resolve, request: request, url: url, mediaUrl: mediaUrl, headers: headers,
    bye: bye, quit: quit, reconnect: reconnect, consoleUrl: consoleUrl, statusText: statusText,
    state: () => S.state, isRunning: () => S.state === 'running', token: () => S.token,
    port: () => S.port, clientId: () => S.clientId, gameId: () => S.gameId,
    onChange: fn => { if (typeof fn === 'function') listeners.push(fn); },
    isNode: isNode, _state: S
  };
})();
OD.store = (function () {
  /* 2026-09-24 用户：「存档槽位太少了，我已经不小心覆盖掉第一个存档好多次了」⇒ 5 → 20 槽。
     2026-09-28 用户：「顺便把槽位缩减到 10 个」⇒ **20 → 10 槽**（真机实际只用几槽，
     多出来的槽位只是把「继续游戏」页拉得更长；管理交给新的「存档管理」页）。
     ⚠ 槽数只在这里定义一处（`getSaves` 补齐/截断、UI 渲染、写档都从它来）——原来 5 是写死在
     `getSaves` 里的魔法数，面板/写档各按自己的假设走，加槽时必漏。
     ⚠ **改小槽数不等于删数据**：`od.save.11`~`od.save.20` 这些老键仍在盘上，
     `storageReport().legacySlots` 会把它们单列出来让玩家自己决定删（见「存档管理」页）；
     `referencedCampaignIds()` 也改成**扫全部 `od.save.*` 键**，否则老槽引用的档案会被 GC 误回收。 */
  const SAVE_SLOTS = 10;
  const K = {
    settings: 'od.settings', characters: 'od.characters', saves: 'od.saves', pref: 'od.preference',
    userScripts: 'od.userScripts', userWorldbooks: 'od.userWorldbooks', campaigns: 'od.campaigns',
    seeded: 'od.seeded.v5',   // v5：深水城世界书全量重写（Dragon Heist 第 1 章 30 词条 + 怪物池 9 只）
    demoScrubbed: 'od.demoScrubbed.v1',  // 2026-09-25：一次性清扫"自动播种的演示档"的标记
    /* 2026-09-30【手册与数据库】：三类 MOD（自制怪物/物品/法术）各一个键，各存一个数组。
       与存档共用 localStorage 的 ~5MB ⇒ 写入一律走 writeEx，写满必须让调用方看得见。 */
    modMonsters: 'od.mod.monsters', modItems: 'od.mod.items', modSpells: 'od.mod.spells',
    /* 2026-10-10 片 5（能力层）：动作库 / 能力库也进【手册与数据库】——各自一个键，与三库同款。 */
    modActions: 'od.mod.actions', modAbilities: 'od.mod.abilities',
    /* 2026-10-01 用户第 4/5 条：**一个 MOD = 一个集合**（例：瓦克拉娜德的死灵法术模组 = 1 个 MOD、
       里面 N 条法术）。集合元数据单独一个键，条目靠 rec.pack 指回集合；删集合 = 连同条目一起摘。 */
    modPacks: 'od.modpacks',
    /* 2026-10-14 用户第 4 条：**BGM 曲目元信息**（谁有曲/多大/什么类型/hash）——字节走 bgm/ 真文件，
       这里只存小元信息（要跟着书走、要能被同步/自检读到）。 */
    musicMeta: 'od.music.meta'
  };
  const MOD_KEY = { monster: K.modMonsters, item: K.modItems, spell: K.modSpells,
    action: K.modActions, ability: K.modAbilities };
  /* 2026-10-17 转型 M1：同步 KV facade（读缓存 / 写 data/ write-behind）。 */
  const KV = OD.createKV({ K: K, MOD_KEY: MOD_KEY, afterInit: function () {
    try { if (OD.modData && OD.modData.mergeAll) OD.modData.mergeAll(); } catch (e) {}
    try { scrubDemoSeed(); } catch (e) {}
  } });
  /* 2026-10-05（gr241）：偏好**版本号**——`getPreference()` 是 localStorage 读 + JSON.parse，
     而 `od.preference` 里现在可能装着几百 KB 的背景图 dataURL ⇒ 读一次并不便宜。
     battle.js 拿它当"背景图缓存"的失效键（偏好每写一次 +1 ⇒ 改一次读一次）。 */
  let prefRev = 0;

  /* 06 文档 settings.json 结构（默认值） */
  const DEFAULT_SETTINGS = {
    // 2026-08-31：maxTokens 输出上限（0 = 不传用 API 默认）——ds-flash 官方规格：上下文 1M / 输出最大 384K；
    // 建团 5 模块生成 + DM 叙事防截断都吃这个额度（旧 8192 多次截断致生成失败）
    // 2026-09-12：65536 → 131072（用户实测 DM 输出被截断成半截 JSON；规格上限 384K，取 128K 留足余量又不撞 400）
    // 2026-09-12：模型名 deepseek-chat → **deepseek-flash**（用户指定）；maxTokens 65536 → 131072
    llm: { baseUrl: 'https://api.deepseek.com', apiKey: '', model: 'deepseek-flash', temperature: 0.7, maxTokens: 131072 },
    /* 2026-11-15 M4 设置体检：display.fullscreen 已删除（网页无法在加载时自动全屏，
       设置页改成**动作按钮**走 Fullscreen API）。旧档残留字段在 panel-settings.show() 里清掉。 */
    display: {},
    /* 2026-11-15 骰台接入：animEnabled/animSpeed 终于有消费点（冒险检定 + 🎲 骰台）；
       finish = 骨白/曜石/青玉；sound = 合成音效；reducedMotion = 减少动效（直接出结果）。
       ⚠ 战斗内不弹骰台（用户 2026-11-15 拍板：战斗伤害直接算）。 */
    dice: { animEnabled: true, animSpeed: 1.0, finish: 'bone', sound: true, reducedMotion: false },
    // 2026-09-12 autoAdvanceRoll：DM 发起的检定掷完后自动前进一次合并（免点「结束本轮」）。
    // **默认关**（用户真机实测后定）：开着会在"DM 每轮都要一个检定"的场景里变成
    // 掷骰→自动合并→DM 又要一个检定→再掷……玩家点了掷骰就停不下来（无限出鉴定）。
    // 想要连打的人在设置里自己开。
    /* 2026-11-15 M4：combat.logDetail 已删除（日志一直含骰面明细，该开关从未被消费）。 */
    combat: { floatersEnabled: true, aiReactDelay: 0, autoAdvanceRoll: false, turnTimeoutMs: 90000, aiAutoDefault: true, nonLethal: false, llmBattle: false, llmBattleMax: 40, llmBattleTimeoutMs: 15000, llmChoiceFallback: true, llmBattleAllies: false, llmBattleSummons: false },   // gr194（H2）：LLM 接管战斗**默认关**（开了才花 token）；llmBattleMax = 每场请求上限   // gr178：非致命开关**跨战斗记住**（用户：「战斗中点开，退出战斗就重置为否了，容易误杀」）   // 2026-09-07 aiReactDelay：AI 单位行动前思考延迟 ms（0-999，默认 0 不等待）；2026-09-16 用户⑩：AI 回合看门狗 20s → 90s（夹取 30s-600s）；用户⑥：AI 队友默认自动行动（冒险界面可改，跨战斗保留）
    /* 2026-10-14 用户第 4 条：BGM 落地——`builtinBgm` = 主菜单内置曲开关（用户可在设置页关掉）。 */
    /* 2026-10-14 用户第 3 条：「把音乐音量默认值改成 30%」——BGM 是**背景**，0.8 会盖过语音与音效。 */
    /* 2026-10-14 真机第 1 条（gr302）：「主音量默认 80 还是有点高，BGM 30 也稍高（尽量不吵到打开这个游戏的玩家），
       音效可以大一些，直接 100% 就好」⇒ 主 0.8→**0.6** · 音乐 0.3→**0.15** · 音效 0.8→**1.0**。
       生效口径是**乘积**（见 audio.js）：BGM = 主×音乐 = **0.09**（原来 0.24，砍掉六成）、
       音效 = 主×音效 = **0.60**（原来 0.64，基本持平——用户要的是「滑块拉满」，不是「更炸」）。
       ⚠ 三个数只在这里定义一处：设置页的说明文字与「恢复默认音量 / 恢复默认值」都从 `defaultSettings()` 读。 */
    audio: { masterVolume: 0.6, musicVolume: 0.15, sfxVolume: 1 },
    builtinBgm: true,
    /* 2026-10-25 外观主题：玩家自选 9 套风格（css/themes.css + js/theme.js）。
       ⚠ 默认值只在这里写一处；主题是"实时轨"（点了立即落盘），不走「保存并返回」。 */
    ui: { theme: 'default' },   // 2026-11-15 W2-18：v6 默认；老档已存 darkgold 等不会被重置
    /* W10-03：AI 绘图设置（只存地址/模型/尺寸/触发；真正生成由 comfy.js + 提示词层后续接）。 */
    /* 2026-11-21 AI 绘图 v2：触发节点/展示方式/ComfyUI 服务路径。
       service 是本机路径配置，不随联机同步给客机。 */
    art: { enabled: false, baseUrl: 'http://127.0.0.1:8188', model: '', width: 512, height: 768,
      triggers: { everyMerge: false, move: true, story: false, battle: false },
      style: 'western',   // 画风：西幻 DND / 电影概念 / 写实 / 油画 / 暗黑 / 日式动画
      delivery: 'background', bgOpacity: 0.45,
      trigger: 'auto', rating: 'sfw', adultConfirmed: false, negative: '',
      service: { dir: '', python: '', main: '' } }
  };

  function read(key, fallback) {
    try {
      const raw = KV.get(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { console.warn('store read fail', key, e); return fallback; }
  }
  function write(key, val) { KV.set(key, val); }
  /** 会**报错**的写（2026-09-25 用户真机 `QuotaExceededError`）：
      存档路径必须知道"到底写进去了没有"——原来的 `write()` 只 `console.warn`，
      存储写满时**存档静默丢失**（玩家以为存上了，其实没有）。返回 `{ok, reason, bytes}`。 */
  function writeEx(key, val) {
    try { return KV.setEx(key, val); }
    catch (e) { console.warn('store write fail', key, e); return { ok: false, reason: 'error', bytes: 0 }; }
  }
  function deepMerge(base, over) {
    /* 2026-11-15 M4（真 bug）：原来 `Object.assign({}, base)` 只浅拷一层——
       DEFAULT_SETTINGS 里**没被存档覆盖**的子对象会以**同一引用**返回。
       调用方（设置页/战斗/主题）一改就污染默认值：先 `getSettings().display.fullscreen=true`，
       之后 `defaultSettings().display` 也永远带着 fullscreen，删都删不掉。
       ⇒ 先深拷贝 base，over 里的对象也拷贝，彻底切断引用。 */
    const out = clone(base);
    for (const k in over || {}) {
      const v = over[k];
      if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') {
        out[k] = deepMerge(base[k], v);
      } else if (v && typeof v === 'object') {
        out[k] = clone(v);
      } else {
        out[k] = v;
      }
    }
    return out;
  }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }

  /* ============================================================
     源剧本文本（2026-09-26 用户第 1 项）——**只存项目内真文件 `worlds/<书id>/<章id>.md`**
     ----------------------------------------------------------------------------
     用户要求：「不是"直接粘贴"的文本，而是打开一个面板，默认给一个章节，左边是章节列表可以新建或删除，
     点选右边就是纯文本修改（此时粘贴），玩家自定义章……保存后，就可以用 LLM 生成草稿了。」
     2026-10-17 转型 M2（用户：「我其实不想用 IndexedDB 的」）：**IndexedDB 退出生产存储**——
       · 有本机服务 ⇒ 真文件（`server/source-core.js`，可用 VSCode 改、可备份、可迁移）；
       · 没服务 ⇒ **内存**（API 形状不变，但写入明确失败 `no-service`，别让用户以为"存上了"）。
     ⚠ 代价（记住，不是免费的）：① 本模块 API **全是异步的**（返回 Promise）；
       ② 大文本**不跟着书自动走** ⇒ 复制书 / 导出 JSON / 删除书这三处要**显式接线**（见各面板）。
     ⚠ 老浏览器数据（`opendice-src`）由 `js/legacy-idb.js` 一次性搬进 `worlds/` 后删除（M2）。
     数据形态：一条记录 = 一章 `{ key, bookId, id, title, text, order, updatedAt }`，
       主键 = `bookId + '/' + id`（内存表按同一形状，按书统计直接遍历）。 */
  const SRC_MAX = 250000;   // 单章上限 25 万字（2026-10-18 用户：第一章超 20 万发不出去）
  /* 2026-09-26 用户第 1 项：「冒险设定」类 LLM 草稿的**生成前提** ——
     源剧本文本非空 **且 至少一章 ≥ 200 字**（一句话/标题这种"有章但没内容"不算，别拿它去喂模型）。 */
  const SRC_MIN_CHAPTER = 200;
  const srcMem = new Map();          // 内存后端（没服务 / Node 单测；**不落盘，刷新即丢**）
  const srcKey = (bookId, chId) => String(bookId) + '/' + String(chId);
  /* ---- 后端选择（2026-09-26 用户拍板 A：源文本存**根目录文件**）----
     用户：「源文本还是存根目录文件，别存浏览器了」+「直接文件读写，单独根目录起一个文件夹」。
     ⚠ 浏览器（尤其 `file://` 直开）**无权写项目目录** ⇒ 由本机服务代写（`server/source-core.js`），
       页面走 `http://127.0.0.1:7788/api/src/...`。
     ⚠ 2026-10-17 M2：没服务时**不再退 IndexedDB**，只有一块会话内存；`srcPut` 会明确拒绝
       （`reason:'no-service'`），面板上标明"只读/不保存"。 */
  const srcApi = () => (OD.localApi && OD.localApi.url) ? OD.localApi.url('/api/src') : 'http://127.0.0.1:7788/api/src';
  /** 本机 API 的鉴权头（Node 测试里为空；浏览器里带 token） */
  const authHeaders = extra => (OD.localApi && OD.localApi.headers) ? OD.localApi.headers(extra) : (extra || {});
  let srcFileOk = null;              // null = 还没探测；true/false = 探测结果
  /* ⚠ 2026-09-26 踩的坑：单元测试在 Node 里跑，而 Node 24 **有全局 `fetch`** ⇒ 探测真的连上了
     用户开着的本机服务（7788）⇒ 测试的 `srcPut('bk-1', …)` **写进了真实 `worlds/`**，
     usage 统计里混进真书（10 章）。
     ⇒ 加一个**后端测试缝** `srcSetBackend('memory'|'file'|'auto')`：测试一律先钉死 'memory'
       （零网络、零磁盘），真机默认 'auto'（探测 + 自动降级）。 */
  let srcForce = null;
  /* 测试缝 / 自检：'memory'（旧名 'browser'，零网络零磁盘）| 'file' | 'auto'。 */
  function srcSetBackend(v) {
    srcForce = (v === 'memory' || v === 'browser') ? 'memory' : (v === 'file' ? 'file' : null);
    srcFileOk = srcForce === 'memory' ? false : (srcForce === 'file' ? true : null);
    return srcForce;
  }
  function srcProbe() {
    if (srcForce) return Promise.resolve(srcForce === 'file');
    if (srcFileOk !== null) return Promise.resolve(srcFileOk);
    if (typeof fetch !== 'function') { srcFileOk = false; return Promise.resolve(false); }
    const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    const t = ctl ? setTimeout(() => { try { ctl.abort(); } catch (e) {} }, 900) : null;
    return Promise.resolve(OD.localApi && OD.localApi.resolve ? OD.localApi.resolve() : false).then(() => fetch(srcApi() + '/$ping',
      ctl ? { signal: ctl.signal, headers: authHeaders() } : { headers: authHeaders(), cache: 'no-store' }))
      .then(r => r.json())
      .then(j => { srcFileOk = !!(j && j.ok); if (t) clearTimeout(t); return srcFileOk; })
      .catch(() => { srcFileOk = false; if (t) clearTimeout(t); return false; });
  }
  /** **强制重探**（清掉记忆化的结果再探一次）。
      ⚠ 2026-09-26（`gr134`）真机「**8 章剧情被误删**」的根因就在这条记忆化上：
      用户「先开页面、后开 `start-servers.bat`」⇒ 第一次探测失败被**永久记住** ⇒ 整页会话都读浏览器存储，
      磁盘上那 8 章（`worlds/<书id>/ch1..ch8.md`）**再也看不见**，而 `panel-source.js` 里还写着
      "每次载入顺手重探一次后端"——**那句注释是假的**（`srcProbe()` 命中缓存直接返回）。 */
  function srcReprobe() {
    if (srcForce) return Promise.resolve(srcForce === 'file');
    srcFileOk = null;
    return srcProbe();
  }
  /** **绕过后端选择**、直接问本机文件 API 要"磁盘上都有哪些书有源文本"（`{bookId: 字数}`）。
      返回 `null` = 服务没开/不可达。用途：书的 id 对不上时（比如用户「⧉ 复制」出来的新 id），
      面板能直接告诉他"磁盘上其实是这本有 8 章"，而不是干说"还没有章节"。 */
  function srcFileBooks() {
    if (srcForce === 'memory') return Promise.resolve(null);   // 同上：测试缝钉死后端 ⇒ 零网络
    if (typeof fetch !== 'function') return Promise.resolve(null);
    const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    const t = ctl ? setTimeout(() => { try { ctl.abort(); } catch (e) {} }, 900) : null;
    return fetch(srcApi() + '/$usage', ctl ? { signal: ctl.signal, headers: authHeaders() } : { headers: authHeaders(), cache: 'no-store' })
      .then(r => r.json())
      .then(j => { if (t) clearTimeout(t); return (j && j.ok && j.perBook) ? j.perBook : null; })
      .catch(() => { if (t) clearTimeout(t); return null; });
  }
  /** **绕过后端选择**、直接问本机文件 API 要**这本书**的章节目录（提示"磁盘上其实有 N 章"用）。
      返回 `null` = 服务没开/不可达；返回数组 = 磁盘上真实存在的章（带 id/title/chars）。 */
  function srcFileList(bookId) {
    /* ⚠ 测试缝：`srcSetBackend('memory')` = **零网络零磁盘**（`gr120` 的教训：这两支刻意"绕过后端"，
       不认 `srcForce` 的话，任何渲染源文本面板的测试都会真连上用户开着的 7788）。 */
    if (srcForce === 'memory') return Promise.resolve(null);
    if (typeof fetch !== 'function') return Promise.resolve(null);
    const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    const t = ctl ? setTimeout(() => { try { ctl.abort(); } catch (e) {} }, 900) : null;
    return fetch(srcApi() + '?book=' + encodeURIComponent(String(bookId || '')), ctl ? { signal: ctl.signal, headers: authHeaders() } : { headers: authHeaders(), cache: 'no-store' })
      .then(r => r.json())
      .then(j => { if (t) clearTimeout(t); return (j && j.ok && Array.isArray(j.chapters)) ? j.chapters : null; })
      .catch(() => { if (t) clearTimeout(t); return null; });
  }
  const srcBackendName = () => (srcFileOk === null ? 'unknown' : (srcFileOk ? 'file' : 'memory'));

  /* ============================================================
     🎵 BGM 曲库（2026-10-14 用户第 4 条）
     ------------------------------------------------------------
     用户口径：「主菜单播放一个 OpenDice 的内置 BGM；进游戏放的 BGM 在冒险书上传；
               进游戏多人时客机加载下载才能播放；别忘了设置界面加上对应音量设置」
     · 元信息（谁有曲、多大、什么类型、sha、**存在哪**）走 KV——键 `od.music.meta` ⇒ `data/music/index.json`；
     · **字节只落盘**到 项目根/bgm/<书id>/（2026-10-17 用户拍板 C：大文件走磁盘，本机服务写，见 server/music-core.js）；
     · 2026-10-17 转型 M2（用户：「我其实不想用 IndexedDB 的」）：**IndexedDB 退出生产存储**——
       没服务时 `musicUpload` **明确失败**（`reason:'server-off'`），不再悄悄塞进浏览器；
       只剩一块会话内存（`__builtin` 主菜单旧槽 / Node 单测用，刷新即丢）。
     · 老浏览器数据（`opendice-music`）由 `js/legacy-idb.js` 一次性搬进 `bgm/` 后删除（M2）。
     ⚠ 单曲上限 64MB（`musicMaxBytes()`，与 server/music-core.js 的 MAX_BYTES 同一把尺子）；格式白名单在 `music.js` 里判。 */
  /* 2026-10-17 用户拍板 C（「上传限制了大小，有没有什么放宽上传大小限制的方法吗？」）：
     **大文件只落盘**到 项目根/bgm/<书id>/track.<ext>（本机服务写，见 server/music-core.js）；
     没开服务 ⇒ 明确失败（M2 去掉 IndexedDB 兜底）。同一把尺子 = MUS_MAX（64MB）——
     原来那个 5MB 是拍脑袋值（且字节本来就不在 localStorage 里，那条 ~5MB 配额根本不适用）。
     ⚠ 4MB 是**单次 HTTP 请求**上限（server.js 的 MAX_MSG 口径），所以落盘按 2MB 分块发。 */
  const MUS_MAX = 64 * 1024 * 1024;
  const MUS_CHUNK = 2 * 1024 * 1024;
  const musicApi = () => (OD.localApi && OD.localApi.url) ? OD.localApi.url('/api/music') : 'http://127.0.0.1:7788/api/music';
  /* 后端探测：**每次上传现探**，不记忆化——`srcProbe` 那个坑（页面先开、服务后开 ⇒
     永久记住 false）不能再犯一遍。测试用 `musicSetBackend('memory')` 钉死零网络。 */
  let musForce = null, musBackendLast = null;
  /* 测试缝：'memory'（旧名 'browser'）| 'file' | 'auto'。 */
  function musicSetBackend(v) {
    musForce = (v === 'memory' || v === 'browser') ? 'memory' : (v === 'file' ? 'file' : null);
    musBackendLast = musForce;
    return musForce;
  }
  function musicBackendName() { return musBackendLast || 'unknown'; }
  function musicProbe() {
    if (musForce) return Promise.resolve(musForce === 'file');
    if (typeof fetch !== 'function') return Promise.resolve(false);
    const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    const t = ctl ? setTimeout(() => { try { ctl.abort(); } catch (e) {} }, 900) : null;
    return Promise.resolve(OD.localApi && OD.localApi.resolve ? OD.localApi.resolve() : false).then(() => fetch(musicApi() + '/$ping',
      ctl ? { signal: ctl.signal, headers: authHeaders() } : { headers: authHeaders(), cache: 'no-store' }))
      .then(r => r.json())
      .then(j => { if (t) clearTimeout(t); musBackendLast = (j && j.ok) ? 'file' : 'memory'; return !!(j && j.ok); })
      .catch(() => { if (t) clearTimeout(t); musBackendLast = 'memory'; return false; });
  }
  const musMem = new Map();      // 会话内存（__builtin 旧槽 / Node 单测；**不落盘**）
  const musId = bookId => String(bookId || '__builtin');
  /** 存一条曲子到**会话内存**（不落盘；生产上传走 `musicUpload` ⇒ `musicPutFile`）。
      `bytes` = Blob / ArrayBuffer / Uint8Array 都收。返回 Promise<{ok, reason?, bytes}>。 */
  function musicPut(bookId, bytes, meta) {
    const key = musId(bookId);
    const size = bytes && bytes.size != null ? bytes.size : (bytes && bytes.byteLength != null ? bytes.byteLength : 0);
    if (!bytes || !size) return Promise.resolve({ ok: false, reason: 'empty', bytes: 0 });
    if (size > MUS_MAX) return Promise.resolve({ ok: false, reason: 'too-big', bytes: size, max: MUS_MAX });
    const rec = { key: key, bytes: bytes, meta: Object.assign({}, meta || {}, { size: size, backend: 'memory' }), updatedAt: Date.now() };
    musMem.set(key, rec);
    const list = read(K.musicMeta, {}) || {};
    list[key] = Object.assign({}, rec.meta, { bookId: key, updatedAt: rec.updatedAt });
    write(K.musicMeta, list);
    return Promise.resolve({ ok: true, bytes: size, key: key, backend: 'memory', ephemeral: true });
  }
  /** 读一条曲子的**会话内存字节**（没有返回 null）。 */
  function musicGetBlob(bookId) {
    const rec = musMem.get(musId(bookId));
    return Promise.resolve(rec ? rec.bytes : null);
  }
  /** 删一条曲子（磁盘文件 / 会话内存 / 元信息一起）。 */
  function musicDel(bookId) {
    const key = musId(bookId);
    const meta = musicMeta(key) || {};
    const dropLocal = () => Promise.resolve()
      .then(() => {
        musMem.delete(key);
        const list = read(K.musicMeta, {}) || {};
        /* 只在真有条目时才写回：删书会走这里，别给没有 BGM 的书平白写一个 od.music.meta 键 */
        if (Object.prototype.hasOwnProperty.call(list, key)) { delete list[key]; write(K.musicMeta, list); }
        return { ok: true, key: key };
      }).catch(() => ({ ok: false, key: key }));
    if (meta.backend === 'file') {
      /* 落盘的曲子必须由本机服务删；服务不在就**如实失败**（别只删索引，磁盘上留个孤儿） */
      if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reason: 'server-off', key: key });
      return fetch(musicApi() + '/' + encodeURIComponent(key), { method: 'DELETE', headers: authHeaders() })
        .then(r => r.json())
        .then(j => {
          if (!j || !j.ok) { const e = new Error(String((j && j.reason) || 'delete-fail')); e.reason = String((j && j.reason) || 'delete-fail'); throw e; }
          return dropLocal();
        })
        .catch(e => ({ ok: false, reason: (e && e.reason) || 'server-off', key: key }));
    }
    return dropLocal();
  }
  /** 元信息（同步、零 IO）：`{ bookId, name, size, type, sha, backend, file, updatedAt }` 或 null。
      `backend` = 'file'（项目内 bgm/，真文件）| 'memory'（会话内存，仅 __builtin/单测）。 */
  function musicMeta(bookId) {
    const list = read(K.musicMeta, {}) || {};
    return list[musId(bookId)] || null;
  }
  /** 所有已上传曲目的元信息（面板 / 自检用）。 */
  function musicList() {
    const list = read(K.musicMeta, {}) || {};
    return Object.keys(list).map(k => Object.assign({ bookId: k }, list[k]));
  }
  /** 这条曲子**是不是**某个 sha（客机判缓存命中用——命中就不重传）。 */
  function musicHasSha(bookId, sha) {
    const m = musicMeta(bookId);
    return !!(m && sha && m.sha && m.sha === sha);
  }

  /** 落盘上传：按 2MB 分块把**原始字节**发给本机服务（不是 base64）。返回 Promise<{ok,backend,...}>。 */
  function musicPutFile(bookId, bytes, meta) {
    const key = musId(bookId);
    const src = bytes || {};
    const u8 = (src instanceof Uint8Array) ? src
      : (src.buffer ? new Uint8Array(src.buffer) : new Uint8Array(src));
    if (!u8.length) return Promise.resolve({ ok: false, reason: 'empty', bytes: 0 });
    const total = Math.max(1, Math.ceil(u8.length / MUS_CHUNK));
    const q = '?size=' + u8.length + '&total=' + total
      + '&name=' + encodeURIComponent(String((meta && meta.name) || 'bgm'))
      + '&type=' + encodeURIComponent(String((meta && meta.type) || 'audio/mpeg'))
      + '&sha=' + encodeURIComponent(String((meta && meta.sha) || ''));
    let p = Promise.resolve(null);
    for (let i = 0; i < total; i++) {
      const start = i * MUS_CHUNK, end = Math.min(u8.length, start + MUS_CHUNK);
      const part = u8.subarray(start, end);
      p = p.then(() => fetch(musicApi() + '/' + encodeURIComponent(key) + q + '&seq=' + i + '&off=' + start, {
        method: 'POST', headers: authHeaders({ 'Content-Type': 'application/octet-stream' }), body: part
      }).then(r => r.json()).then(j => {
        if (!j || !j.ok) throw new Error(String((j && j.reason) || 'http'));
        return j;
      }));
    }
    return p.then(last => {
      const list = read(K.musicMeta, {}) || {};
      list[key] = Object.assign({}, meta || {}, {
        size: u8.length, backend: 'file', file: String((last && last.file) || 'track.mp3'),
        bookId: key, updatedAt: Date.now()
      });
      /* 落盘成功后清掉会话内存里的旧副本：否则文件被手删时会回退到**旧版本**的曲子 */
      try { musMem.delete(key); } catch (e) { /* 清缓存失败不影响上传 */ }
      const w = writeEx(K.musicMeta, list);
      if (w && w.ok === false) return { ok: false, reason: 'meta-' + (w.reason || 'error'), bytes: u8.length };
      musBackendLast = 'file';
      return { ok: true, bytes: u8.length, backend: 'file', file: list[key].file };
    }).catch(e => ({ ok: false, reason: (e && e.message) || 'network', bytes: u8.length }));
  }
  /** 统一上传入口：本机服务在 ⇒ 落盘；不在 / 写失败 ⇒ **明确失败**（不再退 IndexedDB，M2）。 */
  function musicUpload(bookId, bytes, meta) {
    const key = musId(bookId);
    const size = bytes && bytes.size != null ? bytes.size : (bytes && bytes.byteLength != null ? bytes.byteLength : 0);
    if (!bytes || !size) return Promise.resolve({ ok: false, reason: 'empty', bytes: 0 });
    if (size > MUS_MAX) return Promise.resolve({ ok: false, reason: 'too-big', bytes: size, max: MUS_MAX });
    /* 主菜单曲目槽（__builtin）是历史遗留、用户已拍板不修（真正播的永远是仓库文件）⇒
       只为它留一块**会话内存**，绝不在 bgm/ 里写一份永远不播的垃圾。 */
    if (key === '__builtin') return musicPut(key, bytes, meta);
    return musicProbe().then(ok => {
      if (!ok) return { ok: false, reason: 'server-off', bytes: size, needServer: true };
      return musicPutFile(key, bytes, meta);
    });
  }
  /** 读曲目**字节**：落盘的走本机服务，其余读会话内存（联机发送 / 试听兜底用）。 */
  function musicGetBytes(bookId) {
    const key = musId(bookId);
    const meta = musicMeta(key);
    if (meta && meta.backend === 'file') {
      if (typeof fetch !== 'function') return Promise.resolve(null);
      return fetch(musicApi() + '/' + encodeURIComponent(key) + '/file', { cache: 'no-store', headers: authHeaders() })
        .then(r => r.ok ? r.arrayBuffer() : null)
        .then(ab => ab ? new Uint8Array(ab) : musicGetBlob(key))
        .catch(() => musicGetBlob(key));
    }
    return musicGetBlob(key);
  }
  /** 落盘曲目的播放 URL：file:// 直开走**项目内相对路径**（不需要服务在跑）；
      http 页面走 API（服务器不把项目根当静态目录）。 */
  function musicFileUrl(bookId, meta) {
    const key = musId(bookId);
    const m = meta || musicMeta(key) || {};
    const file = String(m.file || 'track.mp3');
    if (typeof location === 'undefined' || !location.href) return null;
    if (location.protocol === 'http:' && location.host) return musicApi() + '/' + encodeURIComponent(key) + '/file';
    const base = location.href.replace(/[#?].*$/, '').replace(/\/[^/]*$/, '/');
    return base + 'bgm/' + encodeURIComponent(key) + '/' + encodeURI(file);
  }


  /** 文件后端的一个请求（统一返回 JSON；失败抛错，由调用方决定是否退回浏览器） */
  function srcFetch(path2, opts) {
    const o = Object.assign({}, opts || {});
    o.headers = authHeaders(o.headers || {});
    return fetch(srcApi() + path2, o).then(r => r.json().then(j => {
      if (!r.ok || !j || j.ok === false) { const e = new Error((j && j.reason) || ('HTTP ' + r.status)); e.srcReason = j && j.reason; throw e; }
      return j;
    }));
  }
  /** 列某本书的**章节目录**（不带正文——别把 787KB 拉进界面） */
  function srcListBrowser(bookId) {
    const bid = String(bookId || '');
    const rows = Array.from(srcMem.values()).filter(r => r && r.bookId === bid)
      .map(r => ({ id: r.id, title: r.title, order: r.order, chars: (r.text || '').length, updatedAt: r.updatedAt }))
      .sort((a, b) => (a.order - b.order) || (a.id < b.id ? -1 : 1));
    return Promise.resolve(rows);
  }
  /** 读一章正文（`{ id, title, text, order }` 或 null） */
  function srcGetBrowser(bookId, chId) {
    return Promise.resolve(srcMem.get(srcKey(bookId, chId)) || null);
  }
  /** 写一章到**会话内存**；返回 `{ ok, reason, bytes, limit? }` —— **不外抛**，由调用方给玩家可见提示。
      ⚠ 生产路径（没服务）由 `srcPut` 拦成 `no-service`；这里只服务测试缝/显式离线模式。 */
  function srcPutBrowser(bookId, ch) {
    const c = ch || {};
    const text = String(c.text == null ? '' : c.text);
    if (!c.id) return Promise.resolve({ ok: false, reason: 'noid', bytes: 0 });
    if (text.length > SRC_MAX) return Promise.resolve({ ok: false, reason: 'toolong', bytes: text.length, limit: SRC_MAX });
    const rec = {
      key: srcKey(bookId, c.id), bookId: String(bookId || ''), id: String(c.id || ''),
      title: String(c.title || '未命名章节').slice(0, 80), text: text,
      order: Number.isFinite(c.order) ? c.order : 0, updatedAt: Date.now()
    };
    srcMem.set(rec.key, rec);
    return Promise.resolve({ ok: true, reason: '', bytes: text.length, ephemeral: true });
  }
  function srcDelBrowser(bookId, chId) {
    srcMem.delete(srcKey(bookId, chId));
    return Promise.resolve({ ok: true, ephemeral: true });
  }
  /** 清掉**整本书**的源文本（删书时回收；复制失败回滚也用） */
  function srcClearBrowser(bookId) {
    const bid = String(bookId || '');
    Array.from(srcMem.keys()).forEach(k => { if (k.indexOf(bid + '/') === 0) srcMem.delete(k); });
    return Promise.resolve({ ok: true, ephemeral: true });
  }
  /** 复制一本书的源文本到另一本（`duplicate*` 用；逐章复制，不需要跨库事务） */
  function srcCopy(fromBookId, toBookId) {
    return srcList(fromBookId).then(list => {
      if (!list.length) return { ok: true, copied: 0 };
      return list.reduce((p, meta) => p.then(acc => srcGet(fromBookId, meta.id).then(rec => {
        if (!rec) return acc;
        return srcPut(toBookId, { id: rec.id, title: rec.title, text: rec.text, order: rec.order })
          .then(r => ({ ok: acc.ok && r.ok, copied: acc.copied + (r.ok ? 1 : 0) }));
      })), Promise.resolve({ ok: true, copied: 0 }));
    });
  }
  /** 占用统计：`{ totalChars, chapters, perBook, bookChars }`（面板/设置页显示用） */
  function srcUsageBrowser(bookId) {
    const want = bookId == null ? null : String(bookId);
    const per = {};
    const all = Array.from(srcMem.values()).filter(r => r && r.text);
    all.forEach(r => { per[r.bookId] = (per[r.bookId] || 0) + (r.text || '').length; });
    const total = Object.keys(per).reduce((s, k) => s + per[k], 0);
    return Promise.resolve({ totalChars: total, chapters: all.length, perBook: per, bookChars: want == null ? total : (per[want] || 0) });
  }

  /* ============================================================
     源文本 API —— **文件优先，内存兜底**（2026-09-26 拍板 A；2026-10-17 M2 去掉 IndexedDB）
       ① 探到本机服务（`start-servers.bat`）⇒ 走**真文件** `worlds/<书id>/<章id>.md`（直接读写）；
       ② 没开服务 ⇒ 只有会话内存（读得到本页刚写的，但 `srcPut` 明确失败 `no-service`）。
     ⚠ 对外**同一套异步 API**，面板与生成流程一行不用改；`srcBackendName()` 给面板显示当前后端。
     ⚠ 文件后端的失败**不静默**：`toolong` / `no-service` 等语义原样往上传。 */
  function srcList(bookId) {
    const bid = String(bookId || '');
    return srcProbe().then(ok => ok
      ? srcFetch('?book=' + encodeURIComponent(bid)).then(j => j.chapters || []).catch(() => srcListBrowser(bid))
      : srcListBrowser(bid).then(rows => {
          /* ⚠ 2026-09-26（`gr136`）**自愈**：内存里**空**、而"没连上服务"这个结论只是**缓存**的
             ⇒ 再探一次本机文件，探到了就当场改用它。
             真机就是这么中的：**页面先开、服务后开** ⇒ `srcFileOk=false` 被永久记住；
             而 LLM 日志落盘走的是**另一个**探测（`logSinkOk`）⇒ 出现"日志能落盘、源文本却读不到"
             这种看着自相矛盾的现象（用户：「第 1/1 段……根本没提示 8 个异步 API 进度」）。
             上一轮的修法只在**进入「源剧本文本」那一段**才重探 ⇒ 直接点生成的人根本碰不到。
             ⚠ 只在"**读回空**"时补探一次：有数据时零额外请求；`srcReprobe()` 会刷新缓存，
             所以服务确实没开时也只多失败一次，不会每次都探。 */
          if (srcForce || srcFileOk !== false) return rows;
          return srcReprobe().then(ok2 => ok2
            ? srcFetch('?book=' + encodeURIComponent(bid)).then(j => j.chapters || []).catch(() => rows)
            : rows);
        }));
  }
  function srcGet(bookId, chId) {
    return srcProbe().then(ok => ok
      ? srcFetch('/' + encodeURIComponent(bookId) + '/' + encodeURIComponent(chId))
        .then(j => ({ id: j.id, title: j.title, text: j.text, order: j.order }))
        .catch(() => null)
      : srcGetBrowser(bookId, chId));
  }
  function srcPut(bookId, ch) {
    const c = ch || {};
    const text = String(c.text == null ? '' : c.text);
    if (!c.id) return Promise.resolve({ ok: false, reason: 'noid', bytes: 0 });
    if (text.length > SRC_MAX) return Promise.resolve({ ok: false, reason: 'toolong', bytes: text.length, limit: SRC_MAX });
    return srcProbe().then(ok => {
      if (!ok) {
        /* M2：没服务 ⇒ 只有会话内存。测试缝/显式离线模式允许写；生产里**明确拒绝**，
           不能让用户以为已经存进 worlds/（刷新就没了）。 */
        if (srcForce !== 'memory') return { ok: false, reason: 'no-service', bytes: text.length };
        return srcPutBrowser(bookId, c);
      }
      return srcFetch('/' + encodeURIComponent(bookId) + '/' + encodeURIComponent(c.id), {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: c.title, text: text, order: c.order })
      }).then(r => ({ ok: true, reason: '', bytes: r.bytes == null ? text.length : r.bytes }))
        .catch(e => ({ ok: false, reason: e.srcReason || 'error', bytes: text.length }));
    });
  }
  function srcDel(bookId, chId) {
    return srcProbe().then(ok => ok
      ? srcFetch('/' + encodeURIComponent(bookId) + '/' + encodeURIComponent(chId), { method: 'DELETE' })
        .then(() => ({ ok: true })).catch(e => ({ ok: false, reason: (e && e.srcReason) || 'error' }))
      : (srcForce === 'memory' ? srcDelBrowser(bookId, chId) : { ok: false, reason: 'no-service' }));
  }
  function srcClear(bookId) {
    return srcProbe().then(ok => ok
      ? srcFetch('/' + encodeURIComponent(bookId), { method: 'DELETE' })
        .then(() => ({ ok: true })).catch(e => ({ ok: false, reason: (e && e.srcReason) || 'error' }))
      : (srcForce === 'memory' ? srcClearBrowser(bookId) : { ok: false, reason: 'no-service' }));
  }
  function srcUsage(bookId) {
    const want = bookId == null ? null : String(bookId);
    return srcProbe().then(ok => {
      if (!ok) return srcUsageBrowser(bookId);
      return srcFetch('/$usage').then(j => ({
        totalChars: j.totalChars || 0, chapters: j.chapters || 0, perBook: j.perBook || {},
        bookChars: want == null ? (j.totalChars || 0) : ((j.perBook || {})[want] || 0)
      })).catch(() => srcUsageBrowser(bookId));
    });
  }


  /* ---- 用户自建（worlds/，覆盖同名内置 id 生效） ---- */
  function getUserScripts() { return read(K.userScripts, []); }
  function getUserWorldbooks() { return read(K.userWorldbooks, []); }

  /* 2026-10-19 用户：「大区域不挂 NPC」——**数据层拒绝**：书在**读出 / 写入**两端都归一化一次。
     读：面板 / 编辑器 / 建团 / 方案 1 实时书拿到的都是"没有大区域挂人"的版本；
     写：保存时顺手落成干净数据（下次读到的就是修好的）——所以面板上**不需要任何「归位」按钮**。
     只改"归属写在大区域"的人（→ 该大区域的默认抵达子区域）；无 parent 的扁平书原样返回；幂等。 */
  function normalizedBook(b) {
    try {
      if (!b || !OD.rehomeBookNpcRegions) return b;
      const view = (b.llm && !Array.isArray(b.entries) && OD.bookOfScript) ? OD.bookOfScript(b) : b;
      OD.rehomeBookNpcRegions(view);
    } catch (e) { /* 归一化失败不影响读取（读侧还有 OD.npcHomeRegion 兜底） */ }
    return b;
  }

  /* 合并层：内置 + 自建（自建覆盖同名 id），返回带 source 标注的完整列表 */
  function getAllScripts() {
    const merged = OD.SCRIPTS.map(s => normalizedBook(Object.assign(clone(s), { source: 'builtin' })));
    getUserScripts().forEach(u => {
      const i = merged.findIndex(m => m.id === u.id);
      const v = normalizedBook(Object.assign(clone(u), { source: 'user' }));
      if (i >= 0) merged[i] = v; else merged.push(v);
    });
    return merged;
  }
  function getAllWorldbooks() {
    const v2 = b => (OD.normalizeBookV2 ? OD.normalizeBookV2(b) : b);
    const merged = OD.WORLDBOOKS.map(w => v2(normalizedBook(Object.assign(clone(w), { source: 'builtin' }))));
    getUserWorldbooks().forEach(u => {
      const i = merged.findIndex(m => m.id === u.id);
      const v = v2(normalizedBook(Object.assign(clone(u), { source: 'user' })));
      if (i >= 0) merged[i] = v; else merged.push(v);
    });
    return merged;
  }
  function findScript(name) { return getAllScripts().find(s => s.name === name || s.id === name) || null; }
  function findWorldbook(name) {
    if (!name || name === '无') return null;
    return getAllWorldbooks().find(w => w.name === name || w.id === name) || null;
  }
  /* ---- 书（2026-09-24 用户拍板：剧本并入世界书） ----
     **书 = 世界书 ∪ 由老剧本派生的书**（派生视图，**不写库**）：
     这样"剧本"作为独立概念从 UI 消失，而内置夹具/用户自建剧本依然能被建团用到（零破坏性迁移）。
     ⚠ 同名 id 以内置/自建世界书优先（真书优先于派生），避免老剧本把同名书顶掉。 */
  function getAllBooks() {
    const books = getAllWorldbooks();
    const ids = new Set(books.map(b => b.id));
    getAllScripts().forEach(s => {
      if (ids.has(s.id)) return;
      const b = OD.bookOfScript(s);
      if (!b) return;
      if (OD.normalizeBookV2) OD.normalizeBookV2(b);
      b.source = s.source === 'user' ? 'user' : 'builtin';
      b.derivedFromScript = true;
      books.push(b);
    });
    return books;
  }
  /** **给界面用的书列表**：滤掉测试夹具（`fixture:true` 的旅队遇袭/遗忘大陆 + 由它们派生的书）。
      2026-09-25 用户：「下拉选项还有以前的残留」——夹具在 UI 里出现只会让人以为"多了几本书"。
      ⚠ 数据层不动：`getAllBooks()`/`getAllScripts()`/`getAllWorldbooks()` 照旧返回全部（测试与老存档要用）。 */
  function visibleBooks() { return stripFixtures(getAllBooks()); }
  /* 夹具过滤的**总开关**：界面默认隐藏；测试/工具（要拿夹具当样本）调 `setIncludeFixtures(true)`。
     为什么不干脆从数据层删掉它们：20 个测试文件、268+ 处断言引用这两个夹具，且 `OD.SCRIPTS[0]`
     还被多处代码当默认剧本取用——删数据是另一件事，这里只解决"UI 里看着像多了几本书"。 */
  let includeFixtures = false;
  function setIncludeFixtures(v) { includeFixtures = !!v; }
  function stripFixtures(list) {
    if (includeFixtures) return (list || []).slice();
    const hid = new Set();
    getAllScripts().forEach(s => { if (s.fixture) hid.add(s.id); });
    getAllWorldbooks().forEach(w => { if (w.fixture) hid.add(w.id); });
    return (list || []).filter(b => b && !b.fixture && !hid.has(b.id) && !hid.has(b.legacyScript));
  }
  function findBook(idOrName) {
    if (!idOrName || idOrName === '无') return null;
    return getAllBooks().find(b => b.id === idOrName || b.name === idOrName) || null;
  }
  /** 保存一本书：**就是世界书**（同一存储层 worlds/，用户自建覆盖同名内置）
      ⚠ 必须 `return`：2026-09-26（`gr122`）起写盘会返回 `{ok,reason,bytes}`，
        漏了 return 就会让"世界书写满"在面板侧永远看起来是成功的（`saveUserBook` 是绝大多数调用点走的路）。 */
  function saveUserBook(b) { return saveUserWorldbook(b); }
  function deleteUserBook(id) { return deleteUserWorldbook(id); }

  /* ---------------- 合并两本书（2026-09-25 用户：「把现有的深水城（自建）和深水城：龙金劫（四章）合为一个」） ----------------
     规则 = **target 为主、source 只补空缺**（与既有"只填空的 goal"同一口径，绝不覆盖用户已经写好的东西）：
       · entries        按 **id 去重**；id 不同但 **name+type 相同**也算重复（同一实体两种 id 的情况）
       · monsterPool / itemPool  并集去重
       · questItemIdeas  按 name 去重
       · chapters        按 index 合并（target 有那一章就整章不动）
       · adventure       **只填空字段**（target 空、source 有才补）
     结果写进 target 的**用户层**（`saveUserBook`），并**删掉 source 的自建副本**（内置/派生源不删——删了也只是回落）。
     返回 `{ ok, reason?, report }`；调用方（面板）据此提示"加了哪些、跳过多少"。 */
  function mergeBooks(targetId, sourceId) {
    const t = findBook(targetId), s = findBook(sourceId);
    if (!t || !s) return { ok: false, reason: '找不到书', report: null };
    if (t.id === s.id) return { ok: false, reason: '不能和自己合并', report: null };
    const merged = clone(t);
    delete merged.source; delete merged.derivedFromScript;
    const report = { entriesAdded: 0, dupSkipped: 0, poolsAdded: 0, chaptersAdded: 0, fieldsFilled: 0 };

    // ① 词条：id 去重 + name+type 去重
    const ids = new Set((merged.entries || []).map(e => e.id));
    const keys = new Set((merged.entries || []).map(e => (e.name || '') + '\u0000' + (e.type || '')));
    (s.entries || []).forEach(e => {
      if (!e) return;
      const k = (e.name || '') + '\u0000' + (e.type || '');
      if (ids.has(e.id) || (e.name && keys.has(k))) { report.dupSkipped++; return; }
      ids.add(e.id); keys.add(k);
      (merged.entries = merged.entries || []).push(clone(e));
      report.entriesAdded++;
    });
    // ② 池：并集
    ['monsterPool', 'itemPool', 'spellPool', 'modPacks'].forEach(f => {
      const before = (merged[f] || []).length;
      merged[f] = Array.from(new Set((merged[f] || []).concat(s[f] || [])));
      report.poolsAdded += merged[f].length - before;
    });
    const qSeen = new Set((merged.questItemIdeas || []).map(q => q.name));
    (s.questItemIdeas || []).forEach(q => {
      if (!q || !q.name || qSeen.has(q.name)) return;
      qSeen.add(q.name); (merged.questItemIdeas = merged.questItemIdeas || []).push(clone(q));
    });
    // ③ 章节：按 index 合并（target 已有的章不动）
    const chIdx = new Set((merged.chapters || []).map(c => c.index));
    (s.chapters || []).forEach(c => {
      if (!c || chIdx.has(c.index)) return;
      (merged.chapters = merged.chapters || []).push(clone(c));
      report.chaptersAdded++;
    });
    // ④ 冒险设定：只填空字段
    const advT = OD.adventureOf(merged), advS = OD.adventureOf(s);
    merged.adventure = Object.assign({}, advT);
    OD.ADVENTURE_FIELDS.forEach(k => {
      const empty = advT[k] == null || advT[k] === '' || (Array.isArray(advT[k]) && !advT[k].length);
      if (empty && advS[k] != null && advS[k] !== '') { merged.adventure[k] = advS[k]; report.fieldsFilled++; }
    });
    if (!merged.monsterPool) merged.monsterPool = [];
    const wr = saveUserBook(merged);
    if (wr && !wr.ok) return { ok: false, reason: '写盘失败：' + (wr.reason || 'error'), report: null };   // 2026-09-26：写失败不再假装成功
    if (s.source === 'user') deleteUserBook(s.id);   // 自建源才删；内置/派生源保持原样
    return { ok: true, reason: '', report, name: merged.name, removed: s.source === 'user' ? s.name : '' };
  }
  /* ---- 冒险档案（campaigns/，2026-08-30 重构：存档库多文件结构） ----
     用户定稿：数据按存档独立——源库（世界书/剧本/怪物/物品 = 内置 + worlds/ 自建）只读，
     存档库（本场生成的全部数据）为独立 JSON 文件：campaigns/{id}/campaign.json + npcs.json
     + regions.json + encounters.json + items.json（localStorage 模拟目录）；
     索引 od.campaigns 只存元信息（列表/数量展示用），完整数据按需读部分——不再单键整包 */
  function campPartKeys(id) {
    return { campaign: 'od.camp.' + id + '.campaign', npcs: 'od.camp.' + id + '.npcs',
      regions: 'od.camp.' + id + '.regions', encounters: 'od.camp.' + id + '.encounters',
      items: 'od.camp.' + id + '.items',
      art: 'od.camp.' + id + '.art',   // 2026-11-21 AI 画廊清单（图片字节仍在 data/art/<campaign>）
      // 2026-09-11 龙套池：独立分片（不塞进 npcs 加 bit 标记——那样要在 4 处过滤，漏一处静默漏进交互面板）
      bitparts: 'od.camp.' + id + '.bitparts' };
  }
  function getCampaigns() { return read(K.campaigns, []); }   // 元信息索引
  /* 2026-09-25（`gr104`）两处真问题：
     ⚠ ① **写满时会写出"半份档案"**——旧实现逐个 `write()` 且**忽略失败**：`.npcs` 写失败、
        `.campaign` 成功 ⇒ `findCampaign` 读回来"有档案但 regions 是空数组"，
        比直接失败更难查（玩家看到的是"开团后一个区域都没有"）。
        现在改成**原子些**：任一分片或索引写失败 ⇒ 回滚已写分片 + 摘掉索引项 + 返回 `{ok:false, reason}`。
     ⚠ ② 返回状态：建团链要靠它判断"档案到底落盘了没有"（用户真机报的
        `开团失败：Cannot read properties of null (reading 'regions')` 就是这里失败后
        `findCampaign` 返回 null、调用方直接解引用）。 */
  function saveCampaign(c) {
    const d = clone(c); delete d.source;
    const P = campPartKeys(d.id);
    const meta = { id: d.id, scriptId: d.scriptId, worldbookId: d.worldbookId, scope: d.scope,
      regionLevel: d.regionLevel, worldbookFull: d.worldbookFull, createdAt: d.createdAt, llmGenerated: !!d.llmGenerated,
      npcCount: (d.npcs || []).length, encCount: (d.encounters || []).length,
      regionCount: (d.regions || []).length, questItemCount: (d.questItems || []).length,
      artCount: (d.art || []).length };
    const parts = [
      [P.campaign, { id: d.id, scriptId: d.scriptId, worldbookId: d.worldbookId, scope: d.scope,
        regionLevel: d.regionLevel, worldSummary: d.worldSummary || [], quests: d.quests || [],
        createdAt: d.createdAt, llmGenerated: !!d.llmGenerated }],
      [P.npcs, d.npcs || []],
      [P.regions, d.regions || []],
      [P.encounters, d.encounters || []],
      [P.items, d.questItems || []],
      [P.art, d.art || []],            // 2026-11-21 AI 画廊清单（图片字节在 data/art/<campaign>）
      [P.bitparts, d.bitparts || []]   // 2026-09-11 龙套池（漏了这行 → 生成成功但读档后消失，静默）
    ];
    const writeAll = () => {
      for (let i = 0; i < parts.length; i++) {
        const r = writeEx(parts[i][0], parts[i][1]);
        if (!r.ok) return r;
      }
      const r2 = writeEx(K.campaigns, getCampaigns().filter(x => x.id !== meta.id).concat([meta]));
      return r2.ok ? { ok: true, reason: '', bytes: r2.bytes } : r2;
    };
    let r = writeAll();
    if (!r.ok && r.reason === 'quota') {   // 写满 ⇒ 先回收没被引用的旧档案，再试一次
      const g = gcCampaigns(d.id);
      if (g.freed > 0) r = writeAll();
      r = Object.assign({}, r, { freed: g.freed, recycled: g.removed.length });
    }
    if (!r.ok) {   // **回滚**：不留"半份档案"（那会表现为"开团后没有区域"）
      parts.forEach(p => { try { KV.del(p[0]); } catch (e) {} });
      write(K.campaigns, getCampaigns().filter(x => x.id !== meta.id));
      console.warn('档案落盘失败（' + r.reason + '）：' + meta.id + ' 已回滚，不会留下半份档案');
    }
    return r;
  }
  function findCampaign(id) {
    if (!id) return null;
    const meta = getCampaigns().find(c => c.id === id);
    if (meta && meta.npcs) { saveCampaign(meta); return meta; }   // 旧格式整包条目 → 迁移为多文件
    if (!meta) {
      /* 2026-10-21 真机（用户：「区域节点怎么全消失了？」）：**索引项丢了、分片文件还在**。
         判据现场：存档 slot-01 → camp-1792415674732，campaigns/<id>/regions.json 里有 **166 个区域**，
         但 campaigns/index.json 里只剩另一份档案 ⇒ findCampaign 返回 null ⇒ allRegions 空 ⇒
         区域图「大区域 · 0 个」、DM 说"冒险档案缺失"。
         **索引只是目录（缓存），分片才是数据**：这里自愈——直接按磁盘分片读一份，并把它补回索引。
         这样即便之前被 GC/写满事故清掉了索引项，玩家读老档也不会突然掉进空世界。 */
      const P0 = campPartKeys(id);
      const base0 = read(P0.campaign, null);
      if (!base0) return null;
      const fixed = {
        id: id, scriptId: base0.scriptId, worldbookId: base0.worldbookId, scope: base0.scope,
        regionLevel: base0.regionLevel, createdAt: base0.createdAt, llmGenerated: !!base0.llmGenerated,
        npcCount: (read(P0.npcs, []) || []).length, encCount: (read(P0.encounters, []) || []).length,
        regionCount: (read(P0.regions, []) || []).length, questItemCount: (read(P0.items, []) || []).length,
        artCount: (read(P0.art, []) || []).length
      };
      try { write(K.campaigns, getCampaigns().filter(x => x && x.id !== id).concat([fixed])); } catch (e) {}
      console.warn('⚠ 冒险档案索引缺了 ' + id + '——已按磁盘分片自愈（区域 ' + fixed.regionCount + ' 个）并补回索引');
      const base1 = read(P0.campaign, null);
      if (!base1) return null;
      return Object.assign({}, base1, {
        npcs: read(P0.npcs, []), regions: read(P0.regions, []),
        encounters: read(P0.encounters, []), questItems: read(P0.items, []),
        art: read(P0.art, []), bitparts: read(P0.bitparts, [])
      });
    }
    const P = campPartKeys(id);
    const base = read(P.campaign, null);
    if (!base) return null;
    return Object.assign({}, base, {
      npcs: read(P.npcs, []), regions: read(P.regions, []),
      encounters: read(P.encounters, []), questItems: read(P.items, []),
      art: read(P.art, []), bitparts: read(P.bitparts, [])
    });
  }
  /** 2026-11-21：把一张 AI 图的元数据追加进冒险档案（图片字节仍在 data/art）。 */
  function appendCampaignArt(id, item) {
    if (!id || !item || !item.id) return { ok: false, reason: 'bad' };
    const c = findCampaign(id);
    if (!c) return { ok: false, reason: 'notfound' };
    c.art = Array.isArray(c.art) ? c.art : [];
    const i = c.art.findIndex(x => x && x.id === item.id);
    if (i >= 0) c.art[i] = Object.assign({}, c.art[i], item);
    else c.art.push(item);
    const r = saveCampaign(c);
    return r.ok ? { ok: true, art: c.art } : { ok: false, reason: r.reason };
  }

  /* ⚠ 2026-09-26（`gr122`）**写失败必须能被告知**：这两行原来是 `write()`（只 `console.warn`）
     ⇒ 存储写满时"采纳并保存"**静默丢掉整本书**：面板上词条数一点没变、也没有任何提示，
     用户唯一的感受就是"按钮失效了"（真机报的就是这句：「采纳并保存按钮失效了……保存完还是只有 12 个词条」）。
     改成返回 `writeEx` 的 `{ok, reason, bytes}`；调用方（面板/编辑器）必须检查。
     ⚠ 不抛异常是**故意的**：这两个函数有 20+ 处调用点（新建/复制/导入/合并/清空…），
       抛异常会把"写满了"变成一个谁也接不住的崩溃；返回状态 + `bookWriteMsg()` 给统一人话。 */
  function saveUserScript(s) {
    const d = clone(s); delete d.source;
    normalizedBook(d);   // 2026-10-19 用户：写入端也拒绝"大区域挂 NPC"（保存即落成干净数据）
    return writeEx(K.userScripts, getUserScripts().filter(x => x.id !== d.id).concat([d]));
  }
  function saveUserWorldbook(w) {
    const d = clone(w); delete d.source;
    normalizedBook(d);   // 同上（真书）
    if (OD.normalizeBookV2) {   // W5-02：写回也落成 v2（读侧另有兜底）
      OD.normalizeBookV2(d);
      if (d.sourceInfo && d.sourceInfo.pack === 'builtin') d.sourceInfo.pack = 'local';   // 用户层书
    }
    return writeEx(K.userWorldbooks, getUserWorldbooks().filter(x => x.id !== d.id).concat([d]));
  }
  /* 删书时**顺手回收它的 BGM**（2026-10-17 拍板 C）：落盘的删 bgm/<书id>/，IDB 的删记录。
     异步、不阻塞删书（失败最多留个磁盘孤儿，设置页可手工删 bgm/ 目录）。 */
  function deleteUserScript(id) {
    const r = writeEx(K.userScripts, getUserScripts().filter(x => x.id !== id));
    try { if (musicMeta(id)) musicDel(id); } catch (e) { /* 曲库清理失败不阻塞删书 */ }
    return r;
  }
  function deleteUserWorldbook(id) {
    const r = writeEx(K.userWorldbooks, getUserWorldbooks().filter(x => x.id !== id));
    try { if (musicMeta(id)) musicDel(id); } catch (e) { /* 同上 */ }
    return r;
  }
  /** 两本书**用户层**当前占用（KB）——写失败时给用户看"是哪儿满了" */
  function booksUsageKB() {
    try {
      return Math.round((((KV.get(K.userScripts) || '').length +
        (KV.get(K.userWorldbooks) || '').length)) / 1024);
    } catch (e) { return 0; }
  }
  /** 写用户书的**统一失败人话**（成功返回空串）：面板 toast 直接用它，别各写一套口径 */
  function bookWriteMsg(r) {
    if (!r || r.ok) return '';
    const rep = storageReport();
    return r.reason === 'quota'
      ? ('⚠ 没保存成功：本地存储已满——本书 ' + Math.round((r.bytes || 0) / 1024) + ' KB、用户书共 ' +
        booksUsageKB() + ' KB、总占用 ' + rep.totalKB + (rep.backend === 'disk' ? ' KB（data/ 磁盘）' : ('/' + rep.quotaKB + ' KB')) + '。' +
        '请删掉不用的书（冒险书页左栏「☑ 多选」）或到设置页「🧹 清理无用的冒险档案」腾地方后重试' +
        '（你的改动还在编辑器里，腾完地方再点一次保存即可）。')
      : ('⚠ 没保存成功：浏览器拒绝了写入（' + (r.reason || 'error') + '）——改动还在编辑器里，可重试。');
  }


  /* ---------------- 剧本 / 世界书管理（2026-09-24 用户第 3 项） ----------------
     用户原话：「剧本模块的编辑不够直观，应该单独给子页面，管理、编辑增删改查都要有」。
     本层只做**数据**：新建模板 / 复制 / 单条导出（返回对象，下载交给面板）/ 导入（含校验）。
     渲染与二次确认都在 `js/panel-book-admin.js`。 */
  /* ⚠ 必须**避撞**：只用 `Date.now().toString(36)` 时，同一毫秒内连建两条（新建后立刻复制）
     会拿到同一个 id ⇒ 后者静默覆盖前者（复制出来的"副本"直接顶掉原件，测试当场抓到）。
     这里对两个自建库都查一遍，必要时追加序号。 */
  function newId(prefix) {
    const base = prefix + '-' + Date.now().toString(36);
    let id = base, n = 0;
    const taken = x => getUserScripts().some(y => y.id === x) || getUserWorldbooks().some(y => y.id === x);
    while (taken(id)) { n++; id = base + '-' + n.toString(36); }
    return id;
  }
  /** 新剧本模板：最小可用骨架（建团/冒险都能直接跑起来，不留半截字段） */
  function newScript() {
    return {
      id: newId('script'), name: '新剧本', description: '（在下方填写一句话简介）',
      modes: ['llm'], worldbook: '', level: 1, difficulty: 0,
      llm: {
        worldview: '', opening: '', goal: '', endCondition: '', style: '简体中文，第三人称叙述。',
        extra: '', openingLine: '', scanDepth: 5, dmRules: { useDefault: true, extra: [] }, pool: [], itemPool: [], spellPool: [], modPacks: [], entries: []
      },
      scene: { gridWidth: 12, gridHeight: 8, obstacles: [], spawns: [{ x: 2, y: 4, isPlayer: true }], defaultEnemies: [] }
    };
  }
  /** 新世界书模板 */
  function newWorldbook() {
    return { id: newId('worldbook'), name: '新世界书', description: '（在下方填写一句话简介）', entries: [], monsterPool: [], itemPool: [], spellPool: [], modPacks: [] };
  }
  function duplicateScript(id) {
    const s = getAllScripts().find(x => x.id === id);
    if (!s) return null;
    const c = clone(s); delete c.source;
    c.id = newId('script');
    c.name = (s.name || '剧本') + '（副本）';
    const wr = saveUserScript(c);
    if (wr && !wr.ok) { console.warn('duplicateScript 写盘失败', wr); return null; }   // 写失败 ⇒ 不算复制成功（否则面板会选到一本不存在的书）
    return c;
  }
  function duplicateWorldbook(id) {
    const w = getAllWorldbooks().find(x => x.id === id);
    if (!w) return null;
    const c = clone(w); delete c.source;
    c.id = newId('worldbook');
    c.name = (w.name || '世界书') + '（副本）';
    const wr = saveUserWorldbook(c);
    if (wr && !wr.ok) { console.warn('duplicateWorldbook 写盘失败', wr); return null; }
    return c;
  }
  /** 该 id 是否被自建副本覆盖着内置版（管理页据此决定要不要给「↺ 重置为内置」） */
  function hasUserCopy(kind, id) {
    const users = kind === 'script' ? getUserScripts() : getUserWorldbooks();
    const builtin = kind === 'script' ? OD.SCRIPTS : OD.WORLDBOOKS;
    return users.some(x => x.id === id) && builtin.some(x => x.id === id);
  }
  /** 单条导出：返回 `{ kind, version, data }`（**不碰 DOM**——下载由面板用 Blob 做） */
  function exportEntry(kind, id) {
    const list = kind === 'script' ? getAllScripts() : getAllWorldbooks();
    const it = list.find(x => x.id === id);
    if (!it) return null;
    const d = clone(it); delete d.source;
    return { kind, version: 1, data: d };
  }
  /** 导入单条（校验在前、写入在后）：返回 `{ ok, error?, warnings[], replaced?, item? }`
      · 接受 `{kind,version,data}` 或裸条目两种形态（用户手写 JSON 也认）
      · `forceWith` 悬空 / 剧本关联世界书不存在 ⇒ **只警告不拒绝**（导入后能自己修） */
  function importEntry(kind, payload) {
    if (!payload || typeof payload !== 'object') return { ok: false, error: '不是合法的 JSON 对象', warnings: [] };
    const d = (payload.data && payload.data.id) ? payload.data : (payload.id ? payload : null);
    if (!d) return { ok: false, error: '缺少 data.id（找不到要导入的条目）', warnings: [] };
    if (typeof d.id !== 'string' || !d.id.trim()) return { ok: false, error: 'id 为空', warnings: [] };
    if (typeof d.name !== 'string' || !d.name.trim()) return { ok: false, error: 'name 为空', warnings: [] };
    const entriesOf = x => (kind === 'script' ? ((x.llm && x.llm.entries) || []) : (x.entries || []));
    const es = entriesOf(d);
    if (!Array.isArray(es)) return { ok: false, error: '词条不是数组', warnings: [] };
    const ids = new Set(), dup = [];
    es.forEach(e => {
      if (!e || typeof e.id !== 'string' || !e.id) return;
      if (ids.has(e.id)) dup.push(e.id);
      ids.add(e.id);
    });
    if (dup.length) return { ok: false, error: '词条 id 重复：' + dup.join('、'), warnings: [] };
    const warnings = [];
    const dangling = es.filter(e => (e.forceWith || []).some(f => !ids.has(f))).map(e => e.id);
    if (dangling.length) warnings.push('有 ' + dangling.length + ' 条词条的 forceWith 指向本文件里不存在的 id（' + dangling.slice(0, 3).join('、') + '…）');
    if (kind === 'script' && d.worldbook && !getAllWorldbooks().some(w => w.id === d.worldbook)) {
      warnings.push('关联世界书「' + d.worldbook + '」不存在（建团时会回退到第一本）');
    }
    const exists = (kind === 'script' ? getAllScripts() : getAllWorldbooks()).some(x => x.id === d.id);
    const clean = clone(d);
    delete clean.source;
    const wr = (kind === 'script' ? saveUserScript(clean) : saveUserWorldbook(clean)) || { ok: true };
    if (!wr.ok) return { ok: false, error: '写盘失败（' + (wr.reason || 'error') + '）——存储可能已满', warnings: [] };   // 2026-09-26：导入也别谎报成功
    return { ok: true, warnings, replaced: exists, item: clean };
  }

  /* ⚠ 2026-09-25 **停用"首次启动植入演示档"**（用户：「我们从这轮测试开始一直都只有一本，
     除了这本深水城的其他全删掉」）：
       · 老逻辑（`seedOnce()`）会把 `OD.DEMO_SCRIPTS`/`OD.DEMO_WORLDBOOKS`（两本都叫"深水城"的演示档）
         **播进"自建"列表**——用户删掉后下次打开又回来，与真正的书（`waterdeep-dragon-heist` 四章）
         在列表里**重名**、只能靠"自建/内置"小标签区分；
       · 更实际的问题是**数据错配**：演示档的 NPC 用自己那套 region id（`wd-tavern`/`wd-port`/`wd-xoblob`…），
         在四章那本书里不存在 ⇒ 建团时全进兜底名单（用户实测「⚠ 25 个 NPC 的所属区域没能解析出来」）。
       · 演示数据仍留在 `data.js`（测试夹具与 `verify-waterdeep`/`measure-campaign-request` 还在用），
         **只是不再自动写进用户库**。老用户 localStorage 里已有的那份不会自动消失 ——
         要清就删掉列表里带"自建"标签的那本「深水城」（`js/store.js` 的 `deleteUserWorldbook('waterdeep')`）。
      ⚠ 已知旧账（2026-08-31 记过）：老 `seedOnce` 版本 bump 会**覆盖用户改过的种子词条**——
        这也是"别再自动播种"的另一个理由。 */
  /* 首次启动植入演示档：已停用，保留函数名给老代码/测试一个明确的空实现 */
  function seedOnce() { /* 2026-09-25 停用：不再自动播种演示档（见上） */ }

  /** **一次性清扫**：把"当年被自动播种进用户库的演示档"删掉（用户：「除了这本深水城的其他全删掉」）。
      安全阀（两重，任一不满足就**跳过、绝不删**）：
        ① id 必须在 `DEMO_*` 里（只清我们自己播的那两本，不碰用户自建）；
        ② 用户库那份必须与 `data.js` 里的演示档**完全一致**（用户改过 = 那是他的东西，留着）。
      只跑一次：跑完写标记，之后不再遍历。 */
  function scrubDemoSeed() {
    if (read(K.demoScrubbed, false)) return { removed: [] };
    const removed = [];
    try {
      const same = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return false; } };
      /* ⚠ 2026-09-25 实测过的坑：**别拿"手写投影"去比整份演示档**——
         `DEMO_WORLDBOOKS` 比 `{id,name,description,entries}` 多一个 `monsterPool`、
         `DEMO_SCRIPTS` 比 `{id,name,description,llm}` 多 `modes/worldbook/scene` ⇒ `JSON.stringify` 永不相等
         ⇒ **清扫静默失效、一本都没删**（用户库那本"深水城"照样在）。
         口径改成：**按演示档自己声明的字段**取签名（用户库里多出的记账字段 `source` 忽略），
         两边逐字节比 —— 用户只要动过任何一个内容字段就对不上、绝不删。 */
      const sig = (src, d) => { const out = {}; Object.keys(d).forEach(k => { if (k !== 'source') out[k] = src ? src[k] : undefined; }); return out; };
      const sameAs = (u, d) => same(sig(u, d), sig(d, d));
      const demoWb = {};
      (OD.DEMO_WORLDBOOKS || []).forEach(w => { demoWb[w.id] = w; });
      const demoSc = {};
      (OD.DEMO_SCRIPTS || []).forEach(s => { demoSc[s.id] = s; });
      getUserWorldbooks().forEach(u => {
        const d = demoWb[u.id];
        if (d && sameAs(u, d)) removed.push('wb:' + u.id);
      });
      getUserScripts().forEach(u => {
        const d = demoSc[u.id];
        if (d && sameAs(u, d)) removed.push('sc:' + u.id);
      });
      if (removed.length) {
        /* ⚠ **按对象删，不能按 id 删**：安全阀判的是"这一份没被改过"，而 id 是共享的 ——
           万一库里同时存在同 id 的另一份（例如用户复制后改过的那本），按 id 删会连它一起清掉。
           直接从刚读出来的数组里摘掉命中的那几个元素，其余原样写回。 */
        const keepW = getUserWorldbooks().filter(u => !(demoWb[u.id] && sameAs(u, demoWb[u.id])));
        const keepS = getUserScripts().filter(u => !(demoSc[u.id] && sameAs(u, demoSc[u.id])));
        write(K.userWorldbooks, keepW);
        write(K.userScripts, keepS);
        console.warn('已清理自动播种的演示档：' + removed.join('、') + '（2026-09-25 起不再自动播种）');
      }
    } catch (e) { /* 清扫失败不影响启动（宁可不清理，也不能让读档炸） */ }
    write(K.demoScrubbed, true);
    return { removed: removed };
  }

  /* ---------------- 存档槽（2026-09-25 重构：一槽一键 + 档案快照去重） ----------------
     用户真机报的 `QuotaExceededError`（`.campaign` / `.npcs` / `.regions` / `od.saves` 全写不进去，
     存档**静默失效**）。localStorage 只有 ~5MB，而旧布局有两处结构性浪费：
       · 20 个槽挤在**一个键** `od.saves` 里 ⇒ 任一槽写失败＝所有槽一起失败，且单次写入量最大 2.9MB；
       · 每个槽还**内嵌一份完整档案**（~76KB）⇒ 同一个档案存 10 次就是 10 份重复。
     改法：① 槽 → `od.save.<n>`（一槽一键：删槽/写槽互不牵连、单次写入量小得多）；
          ② 档案只留**一份快照** `od.snap.<campaignId>`，槽里只存 `campaignId`，
             读的时候再拼回 `campaign` 字段 ⇒ **对上层完全透明**（`getSaves()` 返回形状不变）；
             `clearCampaigns`（设置里的"清除冒险档案缓存"）**不删快照** ⇒ "存档自包含"语义不变。
     ⚠ 旧格式 `od.saves` 首次读取时**一次性迁移**：**先删旧键腾地方**再逐槽写
       （存储已满时不先腾地方根本写不进去），任一槽失败就把旧整包原样写回 —— **绝不丢档**。
     ⚠⚠ 2026-09-25（`gr104`）**推翻 `gr103` 的"每槽一份档案快照"**：档案本来就已经在
       `od.camp.<id>.*` 里（见 `saveCampaign`），再写一份 `od.snap.<id>` 等于**同一份内容存两遍**
       ——不同档案的槽一多（用户真机就是 15~20 个各不相同的档案），占用反而比改动前更大。
       正解 = **单一副本 + 引用保护**：
         · 槽里只留 `campaignId`（不再内嵌、不再写快照）；
         · 档案库那份 `od.camp.<id>.*` 就是唯一副本，`gcCampaigns` **不回收被任何存档引用的**；
         · `clearCampaigns`（设置里的"清除档案缓存"）也改成只清**没被引用**的（设置页是
           `clearSaves()` → `clearCampaigns()` 的顺序调用 ⇒ 语义不变，见该函数注释）；
         · 读档时 `hydrateSave` 把档案库那份拼回 `campaign`（旧档自带的内嵌副本、以及 `gr103`
           那一版写下的快照都**继续兼容**读取）。 */
  const saveKey = n => 'od.save.' + n;
  /* 2026-09-28 用户：自动存档用**独立键**（不占 10 个槽位）——见下方 getAutoSave/writeAutoSave */
  const AUTO_KEY = 'od.save.auto';
  const snapKey = id => 'od.snap.' + id;
  let activeCampaignId = '';   // 当前会话在用的档案：GC 的白名单（绝不回收）

  function snapRaw(id) {
    if (!id) return null;
    try { return KV.get(snapKey(id)); } catch (e) { return null; }
  }
  /** 落盘一份存档内容（档案**只存一份**：落进档案库，槽里留引用）；配额重试在 `writeSave` 里做。
      `key` = 目标键：槽 `od.save.<n>` 或自动存档 `od.save.auto`。 */
  function putAt(key, data) {
    if (!data) { try { KV.del(key); } catch (e) {} return { ok: true, reason: 'cleared', bytes: 0 }; }
    const payload = clone(data);
    if (payload.campaign && payload.campaign.id) {
      const id = payload.campaign.id;
      if (!payload.campaignId) payload.campaignId = id;
      // 档案落库（刷新为"存档时刻"的内容；库写成功才敢把内嵌副本去掉）
      const wr = saveCampaign(payload.campaign);
      if (wr && wr.ok) delete payload.campaign;
      else console.warn('档案没能落库（' + (wr && wr.reason) + '）——这一槽保留内嵌副本以保证可读');
    }
    return writeEx(key, payload);
  }
  function putSave(slot, data) { return putAt(saveKey(slot), data); }

  /* ---------------- 自动存档（2026-09-28 用户「专门准备一个自动存档」） ----------------
     用户原话：「每次建新团自动往后推一个槽位，所以渐渐才都满了。我建议不要初始化的时候存了。
     专门准备一个自动存档，上一个退出前的档槽位：玩家建团 → 成功后进自动存档 → 如果退出，
     下一次直接进自动存档就有 → 如果想单独存，再指定一个槽位，命名存档。
     如果退出后玩家又开了新档，那么这个档也会被存入自动存档槽位，覆盖掉上一个自动存档。
     自动存档在每个团合并请求次数达到 10 次后，都会自动覆盖一次。」
     ⇒ 独立键 `od.save.auto`（**不占 10 个槽位**）：建团成功 / 每 10 回合 / 退出页面时覆盖。
     ⚠ 它同样是存档 ⇒ `referencedCampaignIds` 与 `campaignRefs` 都把它算进去
       （前者靠 `od.save.` 前缀扫描天然覆盖）——否则自动存档引用的档案会被 GC 当无引用回收。 */
  function getAutoSave() { return hydrateSave(read(AUTO_KEY, null)); }
  function writeAutoSave(data) { return putAt(AUTO_KEY, data); }
  function clearAutoSave() { try { KV.del(AUTO_KEY); } catch (e) {} return { ok: true }; }

  /* ---------------- 联机存档（2026-10-03 用户第 5/6 项） ----------------
     用户原话：「自动存档还在挨个往后占空槽位，删了，我们自动存档专门有一个槽位就是干这个事情的，
     不要再占空槽为了。自动存档槽位和正常槽位分开，明显一点。」
     —— 自动存档早就是独立键（见上）；**真正每次都在占空槽的是"房主同步下来的那份"**：
     客机 join 时静默拉档 + 房主每次保存后的广播，原来都往"第一个空槽"写 ⇒ 进几次房就把 10 槽吃满。
     现在同样给一个**专用键**：可被反复覆盖、不占 10 槽、在「继续游戏」「存档管理」里单列一块。 */
  const MP_KEY = 'od.save.mp';
  function getMpSave() { return hydrateSave(read(MP_KEY, null)); }
  function writeMpSave(data) { return putAt(MP_KEY, data); }
  function clearMpSave() { try { KV.del(MP_KEY); } catch (e) {} return { ok: true }; }
  /** 把「最近一次存档的关键信息」写进**档案索引**（团名/时间戳/队伍/时长/回合…）——
      「冒险档案库」要显示这些，而档案本身只存内容、不知道玩家是谁（那些在存档里）。 */
  function touchCampaignSave(id, info) {
    if (!id) return { ok: false, reason: 'no-id' };
    const list = getCampaigns();
    const i = list.findIndex(c => c.id === id);
    if (i < 0) return { ok: false, reason: 'notfound' };
    list[i] = Object.assign({}, list[i], { lastSave: info || null });
    const r = writeEx(K.campaigns, list);
    return r.ok ? { ok: true } : { ok: false, reason: r.reason };
  }
  /** 读槽时把档案拼回 `campaign`：内嵌副本（老档） → 快照（`gr103` 兼容） → 档案库（`gr104` 起） */
  function hydrateSave(s) {
    if (!s) return null;
    if (!s.campaign && s.campaignId) {
      const snap = read(snapKey(s.campaignId), null);
      if (snap) { s.campaign = snap; s.__campFromSnap = true; }
      else {
        const c = findCampaign(s.campaignId);
        if (c) { s.campaign = c; s.__campFromLib = true; }
      }
    }
    return s;
  }
  function migrateSavesOnce() {
    let legacy = null;
    try { const raw = KV.get(K.saves); if (raw) legacy = JSON.parse(raw); } catch (e) { legacy = null; }
    if (!Array.isArray(legacy)) return;
    const items = legacy.slice(0, SAVE_SLOTS);
    if (!items.filter(Boolean).length) { try { KV.del(K.saves); } catch (e) {} return; }
    const fails = [];
    try { KV.del(K.saves); } catch (e) {}   // **先腾地方**
    items.forEach((s, i) => {
      if (!s) return;
      if (read(saveKey(i + 1), null)) return;                // 新格式已有更权威的那份，别覆盖
      const r = putSave(i + 1, s);
      if (!r.ok) fails.push(i + 1);
    });
    if (fails.length) {
      try { KV.setRaw(K.saves, JSON.stringify(legacy)); } catch (e) {}
      console.warn('存档迁移未完成（存储写满：槽 ' + fails.join('/') + '）——已保留旧格式，未丢档');
    } else {
      console.warn('存档已改为"一槽一键"（迁移 ' + items.filter(Boolean).length + ' 个非空槽）');
    }
  }
  /** 被任何存档引用到的档案 id（GC 白名单）
      ⚠ 2026-09-28：**扫全部 `od.save.*` 键，不只 1..SAVE_SLOTS**。槽数 20 → 10 之后，
      盘上槽 11~20 的老档仍在；若只按 10 槽算引用，那些老档要用的档案会被
      「🧹 清理无用的冒险档案」当成「无引用」回收掉 ⇒ 老档读回来就丢区域/NPC。 */
  function referencedCampaignIds() {
    const ids = {};
    const add = s => {
      if (!s) return;
      if (s.campaignId) ids[s.campaignId] = 1;
      if (s.campaign && s.campaign.id) ids[s.campaign.id] = 1;
    };
    try {
      KV.keys().forEach(k => {
        if (!k || k.indexOf('od.save.') !== 0) return;
        add(read(k, null));
      });
    } catch (e) { /* 桩/环境没有 keys() —— 下面那轮显式扫槽兜底 */ }
    /* 2026-10-21 真机事故（用户：「区域节点怎么全消失了？」）：
       老档 slot-01 引用的档案被当成"无引用"回收，索引项被删 ⇒ 读档后 findCampaign 返回 null
       ⇒ 区域图「大区域 · 0 个」。
       根因之一：磁盘后端的 `KV.keys()` **可能只列出本进程见过的键**（懒加载），
       于是"只扫 keys()"会漏掉盘上仍然存在的存档。
       ⇒ 这里**再按槽号显式扫一遍**（含历史 11~60 槽 + 自动存档 + 联机存档）。读的是内存缓存，代价可忽略。 */
    for (let i = 1; i <= SAVE_SLOTS * 6; i++) add(read(saveKey(i), null));
    add(read(AUTO_KEY, null));
    add(read(MP_KEY, null));
    return ids;
  }
  /** 某档案被哪些**槽号**引用（「存档管理」页与删除前的把关都用它） */
  function campaignRefs(id) {
    const slots = [];
    if (!id) return slots;
    try {
      KV.keys().forEach(k => {
        if (!k || k.indexOf('od.save.') !== 0) return;
        const s = read(k, null);
        if (s && (s.campaignId === id || (s.campaign && s.campaign.id === id))) {
          const n = parseInt(k.slice(8), 10);
          if (n) { if (slots.indexOf(n) === -1) slots.push(n); }
          else if (k === AUTO_KEY && slots.indexOf('auto') === -1) slots.push('auto');   // 自动存档也算引用方
          else if (k === MP_KEY && slots.indexOf('mp') === -1) slots.push('mp');           // 联机存档（房主同步）也算
        }
      });
    } catch (e) {}
    const nums = slots.filter(x => typeof x === 'number').sort((a, b) => a - b);
    if (slots.indexOf('auto') !== -1) nums.push('auto');
    if (slots.indexOf('mp') !== -1) nums.push('mp');   // 2026-10-03：联机存档（专用键）也是引用方
    return nums;
  }
  /** 删除**指定**一份冒险档案（分片 + 快照 + 索引项）。
      ⚠ 被任何槽引用 ⇒ **拒绝**（`reason:'referenced'` + `slots`）：删了就是「读档丢区域/NPC」，
      比报错更难查（与 `gcCampaigns` 的引用保护同一条原则）。要删就先删那个槽。 */
  function deleteCampaign(id) {
    if (!id) return { ok: false, reason: 'no-id', slots: [] };
    const slots = campaignRefs(id);
    if (slots.length) return { ok: false, reason: 'referenced', slots: slots };
    let freed = 0;
    const P = campPartKeys(id);
    /* ⚠ `campPartKeys` 返回的是**逻辑名 → 存储键**的映射（`{ campaign: 'od.camp.x.campaign', … }`），
       所以必须遍历**值**。写成 `Object.keys(P).forEach(k => removeItem(k))` 拿到的是
       'campaign'/'npcs' 这些逻辑名 ⇒ **一个字节都删不掉**（本函数第一版就踩了，被 roster-book 的
       「删了索引却还在盘上」用例当场抓住）。 */
    Object.keys(P).forEach(n => {
      const k = P[n];
      try { const v = KV.get(k); if (v != null) { freed += v.length; KV.del(k); } } catch (e) {}
    });
    try { const v = KV.get(snapKey(id)); if (v != null) { freed += v.length; KV.del(snapKey(id)); } } catch (e) {}
    write(K.campaigns, getCampaigns().filter(c => c.id !== id));
    return { ok: true, reason: '', slots: [], freed: freed };
  }
  /** 一份存档的**展示用元信息**（团名 / 时间戳 / 队伍[玩家 → 角色] / 人数 / 时长 / 回合 / 区域）——
      「继续游戏」「存档管理」「读档确认」「冒险档案库」**共用这一份口径**，别再各写一份。
      ⚠ 纯函数：只读传进来的存档对象，不碰会话、不写盘。`s` 传快照或会话都行（字段同构）。
      · `players[].player`：`owner` 是玩家名 / `'host'`（本机房主）/ `'ai'`（AI 队友）；
      · `playedMs` = 存档时刻 − 建档时刻（老存档没 `startedAt` ⇒ 0，界面显示「—」）。 */
  function saveMeta(s) {
    if (!s) return null;
    const t0 = s.startedAt ? new Date(s.startedAt).getTime() : 0;
    const t1 = s.savedAt ? new Date(s.savedAt).getTime() : 0;
    const party = s.party || [];
    return {
      saveName: s.saveName || s.script || '',
      script: s.script || '',
      worldbook: s.worldbook || '',
      mode: s.mode || 'llm',
      savedAt: s.savedAt || '',
      startedAt: s.startedAt || '',
      playedMs: (t0 && t1 && t1 > t0) ? (t1 - t0) : 0,
      turn: s.turn || 0,
      merges: s.dmMerges || 0,   // DM 合并请求次数（自动存档的触发口径）
      regionId: s.regionId || '',
      count: party.length,
      players: party.map(p => ({
        player: (p.owner === 'ai' || p.ai) ? 'AI' : (p.owner && p.owner !== 'host' ? p.owner : '房主'),
        char: p.name || '',
        cls: p.cls || '',
        lv: p.level || 1,
        hp: p.hp, maxHp: p.maxHp,
        ai: !!(p.ai || p.owner === 'ai')
      }))
    };
  }
  /** 删除**超出当前槽数**的旧槽键（`od.save.11` ~）：槽数从 20 收到 10 之后，这些老档
      不在任何界面里，但仍在盘上占配额 —— 「存档管理」页把它们列出来让玩家自己清。
      ⚠ 只允许删 `> SAVE_SLOTS` 的槽：1..10 是正常存档，走 `writeSave(n, null)`（带配额重试）。 */
  function deleteLegacySlot(n) {
    const no = Math.round(+n || 0);
    if (!(no > SAVE_SLOTS)) return { ok: false, reason: 'slot' };
    try { KV.del(saveKey(no)); } catch (e) { return { ok: false, reason: 'error' }; }
    return { ok: true, reason: '' };
  }
  /** **回收**"没有任何存档引用"的冒险档案与快照（真机写满的根因之一：
      每建一次团就永久留一份 ~76KB 的档案）。`keepId` = 当前会话在用的档案。
      ⚠ 被存档引用的、以及当前会话的档案**绝不删**（删了读档/游玩就丢内容）。 */
  function gcCampaigns(keepId) {
    const keep = referencedCampaignIds();
    if (keepId) keep[keepId] = 1;
    if (activeCampaignId) keep[activeCampaignId] = 1;
    const gone = [];
    let freed = 0;
    let keys = [];
    try { keys = KV.keys(); } catch (e) { keys = []; }
    keys.forEach(k => {
      let id = '';
      if (k.indexOf('od.snap.') === 0) id = k.slice(8);
      else if (k.indexOf('od.camp.') === 0) { const tail = k.slice(8); const dot = tail.lastIndexOf('.'); if (dot > 0) id = tail.slice(0, dot); }
      else return;
      if (!id || id.indexOf('.') !== -1 || keep[id]) return;
      try { freed += (KV.get(k) || '').length; KV.del(k); } catch (e) {}
      if (gone.indexOf(id) === -1) gone.push(id);
    });
    if (gone.length) {
      write(K.campaigns, getCampaigns().filter(c => gone.indexOf(c.id) === -1));
      console.warn('已回收 ' + gone.length + ' 份没有被存档引用的冒险档案（释放 ' + Math.round(freed / 1024) + 'KB）');
    }
    return { removed: gone, freed: freed };
  }
  /** 存储占用报告（真机自检：`OD.panelGame.diagStore()` 直接返回它） */
  function storageReport() {
    const top = [];
    let total = 0;
    try {
      KV.keys().forEach(k => {
        if (!k) return;
        const n = (KV.get(k) || '').length;
        total += n;
        top.push({ key: k, kb: Math.round(n / 1024) });
      });
    } catch (e) {}
    top.sort((a, b) => b.kb - a.kb);
    const saves = [];
    for (let i = 1; i <= SAVE_SLOTS; i++) {
      const s = read(saveKey(i), null);
      if (s) saves.push({ slot: i, kb: Math.round(JSON.stringify(s).length / 1024),
        campaignId: s.campaignId || '', embedded: !!s.campaign, name: s.saveName || '' });
    }
    /* 2026-09-28：槽数 20 → 10。槽 11~20 可能还有老档——它们**不在 10 槽里**，但绝不能悄悄消失
       （既不显示、也没法删、还长期占配额）。这里单列出来，交给「存档管理」页清理。 */
    const legacySlots = [];
    for (let i = SAVE_SLOTS + 1; i <= SAVE_SLOTS * 6; i++) {   // 上限 60 是防呆（历史最大 20）
      const s = read(saveKey(i), null);
      if (s) legacySlots.push({ slot: i, kb: Math.round(JSON.stringify(s).length / 1024),
        campaignId: s.campaignId || '', name: s.saveName || s.script || '' });
    }
    const campaigns = getCampaigns().map(c => {
      const P = campPartKeys(c.id);
      let kb = 0;
      /* ⚠ 同 `deleteCampaign`：遍历**值**（`P[name]` 才是 `od.camp.<id>.<part>` 键）。
         原写法 `read(k)` 读的是 'campaign'/'npcs' 这些逻辑名 ⇒ 档案体积**恒为 0KB**（静默失真）。 */
      Object.keys(P).forEach(n => { const v = read(P[n], null); if (v) kb += JSON.stringify(v).length; });
      const sk = snapRaw(c.id);
      return { id: c.id, kb: Math.round(kb / 1024), snapKB: sk ? Math.round(sk.length / 1024) : 0, npcs: c.npcCount || 0 };
    });
    let legacyKB = 0;
    try { legacyKB = Math.round(((KV.get(K.saves) || '').length) / 1024); } catch (e) {}
    /* 自动存档（2026-09-28）：单列一行给「存档管理」页与占用统计用 */
    const auto = getAutoSave();
    const autoInfo = auto ? { kb: Math.round(JSON.stringify(auto).length / 1024), savedAt: auto.savedAt || '',
      name: auto.saveName || auto.script || '', campaignId: auto.campaignId || '', turn: auto.turn || 0 } : null;
    /* 联机存档（2026-10-03）：与自动存档同款的专用键信息（「存档管理」页单列一块） */
    const mp = getMpSave();
    const mpInfo = mp ? { kb: Math.round(JSON.stringify(mp).length / 1024), savedAt: mp.savedAt || '',
      name: mp.saveName || mp.script || '', campaignId: mp.campaignId || '', turn: mp.turn || 0 } : null;
    return { totalKB: Math.round(total / 1024), quotaKB: KV.backend() === 'disk' ? 0 : 5120, top: top.slice(0, 12),
      saveSlots: SAVE_SLOTS, saves: saves, legacySlots: legacySlots, auto: autoInfo, mp: mpInfo,
      campaigns: campaigns, legacySavesKB: legacyKB, backend: KV.backend(), pendingMigration: KV.pending() };
  }

  return {
    /* ---- 本地数据层（2026-10-17 转型 M1） ---- */
    init: KV.init, flush: KV.flush, flushSoon: KV.flushSoon, canPersist: KV.canPersist,
    backendName: KV.backend, migrationInfo: KV.migrationInfo, migrateLegacy: KV.migrateLegacy,
    onPersistError: KV.onError, storageUsage: KV.stats, forceBackend: KV.forceBackend,
    dataPath: function () { return KV.backend() === 'disk' ? 'data/' : (KV.backend() === 'local' ? '浏览器 localStorage（测试/兼容）' : '内存（未连接服务）'); },
    serviceState: function () { return OD.localApi ? OD.localApi.state() : 'unknown'; },

    /* ---- settings ---- */
    /* 2026-10-25 外观主题要区分「玩家真的选过」与「合并出来的默认值」：
       返回**存储里那份**（没合并 DEFAULT_SETTINGS 的原文），主题系统据此决定是否用镜像兜底。
       ⚠ 别拿它当"当前设置"用——当前值一律走 getSettings()。 */
    storedSettings: function () { return read(K.settings, {}) || {}; },
    getSettings: function () {
      const out = deepMerge(DEFAULT_SETTINGS, read(K.settings, {}));
      // 2026-09-12 兜底：把"历史遗留的小输出上限"拉回默认。旧版本曾有 8192 硬顶，用户档里可能残留更小的值 ——
      // 那会让 DM 输出被**截断成半截 JSON**，而界面上只报"模型输出不合规"，极难归因（用户实测踩到）。
      // 注意 0 是**合法语义**（不传 max_tokens，用 API 默认）→ 只纠"大于 0 但小得离谱"的。
      if (out.llm && out.llm.maxTokens > 0 && out.llm.maxTokens < 8192) {
        out.llm.maxTokens = DEFAULT_SETTINGS.llm.maxTokens;
      }
      // 2026-09-12：模型名换代——存档里若还是**旧默认** deepseek-chat，跟随新默认。
      // （用户自定义过的别的模型名不动；只搬"从没改过"的那批。）
      if (out.llm && out.llm.model === 'deepseek-chat') {
        out.llm.model = DEFAULT_SETTINGS.llm.model;
      }
      return out;
    },
    /* 2026-10-14：**真正的**默认值快照。⚠ 别拿 `getSettings()` 当默认值——它返回的是
       "默认值 merge 当前存档" = **当前值**；设置页的「恢复默认值」原来就是这么写的 ⇒ 点了等于没点，
       老档里 `musicVolume` 存的旧值（0.8）永远拉不回新默认（0.3）。 */
    defaultSettings: function () { return clone(DEFAULT_SETTINGS); },
    /* 2026-10-14：一键把三轨音量拉回默认并落盘（设置页「恢复默认音量」的唯一实现）。
       放在 store 层是为了**可单测**——面板那层是 DOM 胶水，Node 里跑不动（见 js/test/settings-defaults.test.js）。 */
    resetAudio: function () {
      const merged = deepMerge(DEFAULT_SETTINGS, read(K.settings, {}) || {});
      merged.audio = clone(DEFAULT_SETTINGS.audio);
      write(K.settings, merged);
      return merged;
    },
    /* 2026-10-14 真机第 3 条（gr302）：「恢复默认滑块回了，但是没有赋值」——底部那颗
       「恢复默认值（保留 API Key）」原来只把表单重画一遍，**没落盘、也没让声音跟手** ⇒
       滑块看着回了默认、BGM 还是旧响度，刷新又打回旧值。
       音量是**实时轨**（三条滑块本来就是拖动即落盘）⇒ 抽一个共用的落盘点：就地写 `od.settings.audio`，
       只碰 audio 子键，别的设置一个字不动。返回写后的 audio 节（写失败也返回值，让本局照常生效）。 */
    saveAudio: function (part) {
      const next = Object.assign({}, (read(K.settings, {}) || {}).audio, part || {});
      try {
        const st = read(K.settings, {}) || {};
        st.audio = next;
        write(K.settings, st);
      } catch (e) { /* 写失败不挡这次生效 */ }
      return next;
    },
    saveSettings: function (s) { write(K.settings, s); },
    settingsPath: function () { return 'settings.json'; },

    /* ---- 角色库 characters/（数组模拟目录，一角色一 JSON） ---- */
    getCharacters: function () { return read(K.characters, []); },
    saveCharacter: function (c) {
      const list = read(K.characters, []);
      const i = list.findIndex(x => x.id === c.id);
      if (i >= 0) list[i] = c; else list.push(c);
      write(K.characters, list);
    },
    deleteCharacter: function (id) {
      write(K.characters, read(K.characters, []).filter(c => c.id !== id));
    },
    /* 2026-09-23 角色管理界面（用户第 1 项）：
       ① `deleteCharacter` 早就存在但**全库零调用点**（没有删除入口）；
       ② 角色库是**扁平数组、无外键**（存档存的是会话深拷贝），所以增删改都是纯局部操作；
       ③ 唯一要留神的是"内存里已经拿着这个对象的 UI"（建团 party / 多人 hostChars）——
          那是**调用方**的责任，本层不做级联。 */
    getCharacter: function (id) {
      return read(K.characters, []).find(c => c.id === id) || null;
    },
    /* 改名：同步改 avatarFile/fullFile 里的名字（生成规则见 editor.js saveChar：
       `images/<名字>_avatar.png`），否则角色卡图片路径会指向旧名字。 */
    renameCharacter: function (id, newName) {
      const list = read(K.characters, []);
      const i = list.findIndex(c => c.id === id);
      if (i < 0) return null;
      const name = String(newName || '').trim();
      if (!name) return null;
      const c = list[i];
      c.name = name;
      c.avatarFile = 'images/' + name + '_avatar.png';
      c.fullFile = 'images/' + name + '_full.png';
      write(K.characters, list);
      return c;
    },
    /* 复制：新 id（沿用编辑器 `名字-<base36>` 风格）+ 名字加「（副本）」。
       深拷贝：改副本不得影响原件（角色对象里 spells/attributes 是嵌套结构）。 */
    duplicateCharacter: function (id) {
      const src = read(K.characters, []).find(c => c.id === id);
      if (!src) return null;
      const copy = clone(src);
      const name = (src.name || '角色') + '（副本）';
      copy.id = name + '-' + Date.now().toString(36);
      copy.name = name;
      copy.avatarFile = 'images/' + name + '_avatar.png';
      copy.fullFile = 'images/' + name + '_full.png';
      const list = read(K.characters, []);
      list.push(copy);
      write(K.characters, list);
      return copy;
    },
    charactersPath: function () { return 'characters/（localStorage，可导出）'; },

    /* ---- 存档 saves/（2026-09-24 用户：5 槽太少、会误覆盖 ⇒ **20 槽**；
       2026-09-25 改成一槽一键 + 档案快照去重；**2026-09-28 用户：20 → 10 槽**，见上方长注释） ---- */
    saveSlots: SAVE_SLOTS,
    getSaves: function () {
      migrateSavesOnce();
      const out = [];
      for (let i = 1; i <= SAVE_SLOTS; i++) out.push(hydrateSave(read(saveKey(i), null)));
      return out;
    },
    /** 写档。返回 `{ok, reason, bytes, freed?}` —— `ok:false` 时调用方**必须**告诉玩家（别静默丢档）。
        写满（`reason:'quota'`）时先回收没被引用的旧档案，再重试一次。 */
    writeSave: function (slot, data) {
      migrateSavesOnce();
      if (!(slot >= 1 && slot <= SAVE_SLOTS)) return { ok: false, reason: 'slot', bytes: 0 };
      let r = putSave(slot, data);
      if (!r.ok && r.reason === 'quota') {
        const g = gcCampaigns(data && (data.campaignId || (data.campaign && data.campaign.id)));
        if (g.freed > 0) r = putSave(slot, data);
        r = Object.assign({}, r, { freed: g.freed, recycled: g.removed.length });
      }
      return r;
    },
    clearSaves: function () {
      for (let i = 1; i <= SAVE_SLOTS; i++) { try { KV.del(saveKey(i)); } catch (e) {} }
      write(K.saves, []);   // 旧格式也清掉
      /* 2026-10-03：两个**专用存档**（⏱ 自动 / 📥 联机）也是存档 ⇒ 一起清（设置页那句
         「清空全部存档」的对外语义不变；不然清完还留着一份，用户会以为没清干净）。 */
      clearAutoSave();
      clearMpSave();
    },
    /* 2026-09-25：当前会话在用的档案 id（GC 白名单 + 写满时重试的 keepId） */
    setActiveCampaign: function (id) { activeCampaignId = id || ''; return activeCampaignId; },
    /* 2026-09-25：回收"没有存档引用"的旧档案/快照（用户真机存储写满的根因之一） */
    gcCampaigns: gcCampaigns,
    /* 2026-09-25：存储占用报告（设置页/真机自检用） */
    storageReport: storageReport,
    /* 2026-08-30：清除冒险档案缓存（索引 + 各分片键）。
       ⚠ 2026-09-25（`gr104`）改成"**只清没被存档引用的**"（= `gcCampaigns`）：
         · 存档自包含不再靠"每槽内嵌一份档案副本"（那是每槽 ~143KB 的重复），而是靠**引用保护**——
           清了正在被存档引用的档案，读档就丢区域/NPC；
         · 设置页那对按钮是 `clearSaves()` → `clearCampaigns()` 的**顺序**调用 ⇒ 槽先清空、引用随之消失，
           所以"清除存档与档案缓存"的对外语义**没有变**（仍然是全清）；
         · 单独调用本函数的场景（测试、工具）不会再连累存档要用的档案。 */
    clearCampaigns: function () { return gcCampaigns(null); },
    savesPath: function () { return 'saves/slot_01.json … slot_0' + SAVE_SLOTS + '.json（localStorage，一槽一键）'; },
    /* 2026-09-28（「存档管理」页）：单份档案的删除 + 引用查询（被槽引用的一律拒绝删） */
    campaignRefs: campaignRefs,
    deleteCampaign: deleteCampaign,
    deleteLegacySlot: deleteLegacySlot,
    /* 2026-09-28（用户「专门准备一个自动存档」）：自动存档读写 + 档案索引上的"最近存档信息" */
    saveMeta: saveMeta,
    getAutoSave: getAutoSave,
    writeAutoSave: writeAutoSave,
    clearAutoSave: clearAutoSave,
    /* 2026-10-03 用户第 5/6 项：联机存档（房主同步）独立键 —— 不占 10 槽、界面单列一块 */
    mpPath: function () { return 'saves/mp_sync.json（localStorage 独立键 od.save.mp）'; },
    getMpSave: getMpSave,
    writeMpSave: writeMpSave,
    clearMpSave: clearMpSave,
    touchCampaignSave: touchCampaignSave,

    /* ---- 建团偏好（04 文档，应用到建团） ---- */
    prefRev: function () { return prefRev; },   // 2026-10-05：偏好版本号（缓存失效键，见文件上方注释）
    getPreference: function () { return read(K.pref, { script: '', worldbook: '无', adventureNote: '' }); },
    setPreference: function (p) { prefRev++; write(K.pref, p); },
    preferencePath: function () { return 'preference.json（localStorage）'; },

    /* ---- MOD 数据（`od.mod.*`，2026-09-30【手册与数据库】） ----
       设计：**一条 MOD = 一个对象**，存盘的那份就是运行时合并进 OD.MONSTERS/ITEMS/SPELLS/SKILLS 的同一份
       （不搞"双写两份"）—— 因此编辑必须**就地改**（沿用 gr134 的教训：重建对象会让持有旧引用的地方看不见）。
       写失败（配额）返回 { ok:false, reason }，调用方必须报警告，绝不静默。 */
    modKeys: MOD_KEY,
    getMods: function (kind) { const k = MOD_KEY[kind]; return k ? (read(k, []) || []) : []; },
    /* 2026-11-15 W7：MOD UI 退场 ⇒ 数据层**只读不写**（老档仍可读、可合并；写入口一律拒绝）。 */
    saveMod: function (kind, rec) {
      if (OD.FEATURES && OD.FEATURES.mod === false) return { ok: false, reason: 'mod-disabled', bytes: 0 };
      const k = MOD_KEY[kind];
      if (!k || !rec || !rec.id) return { ok: false, reason: 'bad-arg', bytes: 0 };
      const list = (read(k, []) || []).slice();
      const i = list.findIndex(x => x && x.id === rec.id);
      const clean = JSON.parse(JSON.stringify(rec));
      if (i >= 0) list[i] = clean; else list.push(clean);
      return writeEx(k, list);
    },
    deleteMod: function (kind, id) {
      if (OD.FEATURES && OD.FEATURES.mod === false) return { ok: false, reason: 'mod-disabled', bytes: 0 };
      const k = MOD_KEY[kind];
      if (!k || !id) return { ok: false, reason: 'bad-arg', bytes: 0 };
      const list = (read(k, []) || []).filter(x => !(x && x.id === id));
      return writeEx(k, list);
    },
    replaceMods: function (kind, list) {
      if (OD.FEATURES && OD.FEATURES.mod === false) return { ok: false, reason: 'mod-disabled', bytes: 0 };
      const k = MOD_KEY[kind];
      if (!k || !Array.isArray(list)) return { ok: false, reason: 'bad-arg', bytes: 0 };
      return writeEx(k, list);
    },
    /* ---- MOD 集合（od.modpacks，2026-10-01 用户第 4/5 条） ---- */
    getPacks: function () { return read(K.modPacks, []) || []; },
    savePack: function (pack) {
      if (OD.FEATURES && OD.FEATURES.mod === false) return { ok: false, reason: 'mod-disabled', bytes: 0 };
      if (!pack || !pack.id) return { ok: false, reason: 'bad-arg', bytes: 0 };
      const list = (read(K.modPacks, []) || []).slice();
      const i = list.findIndex(x => x && x.id === pack.id);
      const clean = JSON.parse(JSON.stringify(pack));
      if (i >= 0) list[i] = clean; else list.push(clean);
      return writeEx(K.modPacks, list);
    },
    deletePack: function (id) {
      if (OD.FEATURES && OD.FEATURES.mod === false) return { ok: false, reason: 'mod-disabled', bytes: 0 };
      if (!id) return { ok: false, reason: 'bad-arg', bytes: 0 };
      const list = (read(K.modPacks, []) || []).filter(x => !(x && x.id === id));
      return writeEx(K.modPacks, list);
    },
    replacePacks: function (list) {
      if (OD.FEATURES && OD.FEATURES.mod === false) return { ok: false, reason: 'mod-disabled', bytes: 0 };
      if (!Array.isArray(list)) return { ok: false, reason: 'bad-arg', bytes: 0 };
      return writeEx(K.modPacks, list);
    },
    /** MOD 占用（KB）：三个条目键 + 集合键的原始字符串长度加起来（比 API 自带估算准） */
    modUsageKB: function () {
      let n = 0;
      Object.keys(MOD_KEY).forEach(kind => {
        try { n += (KV.get(MOD_KEY[kind]) || '').length; } catch (e) { /* 读不到算 0 */ }
      });
      try { n += (KV.get(K.modPacks) || '').length; } catch (e) { /* 读不到算 0 */ }
      return Math.round(n / 1024);
    },

    /* ---- 用户自建（worlds/） ---- */
    getUserScripts, getUserWorldbooks, getAllScripts, getAllWorldbooks,
    findScript, findWorldbook,
    saveUserScript, saveUserWorldbook, deleteUserScript, deleteUserWorldbook,
    /* 2026-09-24 用户拍板「剧本并入世界书」：书 = 世界书 ∪ 老剧本派生的书（读写都在同一个 worlds/ 层） */
    getAllBooks, visibleBooks, stripFixtures, setIncludeFixtures, findBook, saveUserBook, deleteUserBook,
    /* 2026-09-26（`gr122`）写用户书**会返回 {ok,reason,bytes}**（原来是静默 write）：面板必须检查，
       写失败时用 `bookWriteMsg(r)` 给统一人话（含占用 KB 与"怎么腾地方"）。 */
    booksUsageKB, bookWriteMsg,
    mergeBooks,   // 2026-09-25：合并两本书（target 为主、source 补空缺）
    /* 2026-09-24 管理子页（用户第 3 项）：新建模板 / 复制 / 单条导出导入 */
    newScript, newWorldbook, duplicateScript, duplicateWorldbook, exportEntry, importEntry, hasUserCopy,
    seedOnce,      // 2026-09-25 起是空实现（不再自动播种演示档）
    scrubDemoSeed, // 一次性清扫"当年被播种进用户库的演示档"（带安全阀：只删与 data.js 完全一致的）
    userScriptsPath: function () { return 'worlds/scripts/（localStorage）'; },
    userWorldbooksPath: function () { return 'worlds/worldbooks/（localStorage）'; },

    /* ---- 源剧本文本（2026-09-26 用户第 1 项；**worlds/ 真文件**，异步 API） ---- */
    srcList, srcGet, srcPut, srcDel, srcClear, srcCopy, srcUsage,
    srcMaxChars: function () { return SRC_MAX; },
    srcMinChapter: function () { return SRC_MIN_CHAPTER; },   // 2026-09-26 用户第 1 项：草稿生成门槛（≥200 字/章）
    srcBackendName: srcBackendName,          // 'file'（真文件 worlds/）| 'memory'（会话内存）| 'unknown'
    srcProbe: srcProbe,                      // 探测（**命中缓存就直接返回**，不会再探）
    srcReprobe: srcReprobe,                  // `gr134`：**强制重探**（面板「↻ 重新探测本机文件」用它）
    srcFileList: srcFileList,                // `gr134`：绕过后端直接问文件 API（"磁盘上其实有 N 章"提示用）
    srcFileBooks: srcFileBooks,              // `gr134`：磁盘上**哪些书**有源文本（书的 id 对不上时给出路）
    srcSetBackend: srcSetBackend,            // 测试缝/设置项：'memory' 强制内存、'file' 强制文件、'auto' 探测
    sourcePath: function () {
      return srcBackendName() === 'file'
        ? 'worlds/<书 id>/<章 id>.md（真文件 · 由本机服务写）'
        : '会话内存（未连接本机服务 ⇒ 不保存，刷新即丢）';
    },

    /* ---- 🎵 BGM 曲库（2026-10-17 用户拍板 C：**大文件只落盘**，M2 去 IndexedDB） ---- */
    musicPut, musicGetBlob, musicDel, musicMeta, musicList, musicHasSha,
    musicUpload, musicPutFile, musicGetBytes, musicFileUrl,
    musicProbe, musicSetBackend, musicBackendName,
    musicMaxBytes: function () { return MUS_MAX; },
    musicChunkBytes: function () { return MUS_CHUNK; },
    musicPath: function () {
      if (musBackendLast === 'file') return 'bgm/（项目内真文件 · 由本机服务写）';
      if (musBackendLast === 'memory') return '会话内存（本机服务未运行 ⇒ BGM 不会保存）';
      return 'bgm/<书id>/（真文件 · 由本机服务写；未开服务时无法保存）';
    },

    /* ---- 冒险档案（campaigns/，2026-08-26） ---- */
    getCampaigns, saveCampaign, findCampaign, appendCampaignArt,
    campaignsPath: function () { return 'campaigns/（localStorage）'; },

    /* ---- 导出全部数据为 JSON 文件（JS 版模拟"打开数据目录"） ---- */
    exportAll: function () {
      const payload = {
        settings: this.getSettings(),
        characters: this.getCharacters(),
        saves: this.getSaves(),
        preference: this.getPreference(),
        userScripts: this.getUserScripts(),
        userWorldbooks: this.getUserWorldbooks()
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'opendice-data.json';
      a.click();
      URL.revokeObjectURL(a.href);
    },

    /* ---- 游戏会话（内存，读档/存档时落 saves） ---- */
    session: null,
    newSession: function () { this.session = null; }
  };
})();

/* 首次启动：植入官方模组示例（worlds/）—— 2026-09-25 **已停用**（见 store.js 里的长注释） */
OD.store.seedOnce();
OD.store.scrubDemoSeed();   // 并清掉"当年被播种进去的"那两本演示档（带安全阀，只删与 data.js 完全一致的）
