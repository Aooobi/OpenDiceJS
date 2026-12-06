/* ============================================================
   battle.js · 战斗界面（BG3 式五区，数据驱动 js/combat-core.js）
   规则状态唯一真相 = CombatCore；本文件只做视图与交互：
   装配（先攻/技能/武器/站位）/ ①先攻条 / ②2D 顶视角自由场景（圆形头像，
   点击地面平滑移动——参照 OpenDiceDND 点地纯直线移动，无精灵动画）/
   ③技能条释放（点敌/点地范围/自身）/ ④状态卡 / ⑤结束回合 /
   敌方 AI / 极简动画（抖动/高亮/飞行物）
   设计文档：Docs/JS战斗核心设计.md
   ============================================================ */
var OD = window.OD || {};

OD.battle = (function () {
  const $ = id => document.getElementById(id);
  /* 安全的静态绑定（2026-09-18 事故加固）：
     起因——index.html 第 319 行 `title="…（右键 = 投掷）` **缺了收尾引号**，
     HTML tokenizer 把后面的 `>` 吞进属性值，一路吃到下一行 `<button … id="btnBattleEndTurn"` 的引号才闭合
     → **「结束回合」按钮根本没进 DOM** → 本文件 `$('btnBattleEndTurn').onclick = …` 抛
     `TypeError: Cannot set properties of null` → **整个 IIFE 中断、`OD.battle` 永远没被赋值**
     → 所有战斗入口（fight 指令/读档/开始冒险）全废。
     教训：**battle.js 是顺序执行的单体 IIFE，任何一处静态绑定抛错都会让整个战斗模块消失。**
     所以静态绑定一律走这里：找不到元素就打 error（看得见）+ 继续装完其余部分。 */
  function bind(id, ev, fn) {
    const el = $(id);
    if (!el) {
      const m = '⚠ battle.js 绑定失败：页面里找不到 #' + id + '（index.html 可能被改坏）——'
        + '该按钮不可用，其余战斗功能继续加载';
      try { console.error(m); } catch (e) { /* ignore */ }
      try { if (OD.ui && OD.ui.toast) OD.ui.toast(m, 'warn'); } catch (e) { /* ignore */ }
      return null;
    }
    el[ev] = fn;
    return el;
  }
  const esc = OD.ui.esc;
  const R = OD.rules;
  const d20 = () => 1 + Math.floor(Math.random() * 20);
  /* ================= 战场：**固定世界 + 摄像机**（2026-10-04 用户拍板，Unity 2D 口径） =================
     用户原话：「压根分辨率就没变…大小、长短自始至终都是固定的，缩放只是起到视野放大/缩小的作用。
     Unity 举例：我拖入 Image 代表地图底部、障碍物、头像，滑动鼠标只是改 Orthographic 的 Size，
     整个屏幕依旧是 Full HD；拖动也只是摄像机相对整张地图正上方做 xy 移动。」
     ⇒ 世界（地图/障碍/头像/格距）**永远不变**；缩放与拖动**只改摄像机**。
       · 世界单位 = 像素，`CELL` 恒为基准 46（5 尺 = 46px ⇒ PX_PER_FEET 恒定）——
         「能走多远」「要花多少移动力」与缩放**彻底解耦**（正是用户要的"距离不受缩放影响"）。
       · `#battleStage` 是**世界层**：尺寸恒为 地图格数×46，内部坐标就是世界坐标（寻路/判定全用它）；
         摄像机 = 对该层做 `translate + scale`（`transform-origin: 0 0`）。
       · `#battleField` 是**视口**：`overflow:hidden`，不再有滚动条 ⇒ 拖动只改摄像机，
         不再受"滚动范围被压小"影响（旧实现正是死在这里：真机 1610px 的图只有 66px 可滚）。
       · 屏幕↔世界：`screen = world*z + t`、`world = (screen - t)/z`（见 worldOf/screenOf）。
     ⚠ 与旧实现的分界：旧版缩放改 `CELL`（连规则数值一起改，才需要 fitCell 按格数自适应）；
       新版 `CELL` 是常量，"按格数缩小格距"那一套**已删除**。 */
  const BASE_CELL = 46;
  const CELL = BASE_CELL;          // 世界格距：常量（缩放不再改它）
  const PX_PER_FEET = CELL / 5;    // 1 尺 = 9.2px（恒定）
  /* 2026-10-13（真机 A6 用户原话：「A* 对单位头像的判断太宽了…适当降低头像大小（体型）对 A* 的占格判断，
     不然有些明显就能走过去的地方，结果因为中间可能放了一个单位，A* 认为需要绕远路」）：
     **格心到单位的距离** ≤ 体型半径 + 这个余量 ⇒ 判为「这格被占了」（A* 寻路 / 可达格）。
     原来写死 CELL * 0.45（大怪 23 + 20.7 = 43.7px > 半格 23px）⇒ **站在邻格中心的大怪会把这一格判成「不可走」**，
     A* 于是绕远路。
     ⚠ 只影响**寻路**；**落地/移动的碰撞判据仍是「圆相切」**（tokenRadius(o) + tokenRadius(u)，
       见 moveUnit / clampTargetToFree）⇒ 单位照样不会真正重叠，只是从旁边过不再被算成这格走不了。
     2026-10-14 用户第 3 条（「收窄先，看看效果再说」+「怕之前那个穿墙角的问题再次出现，可以对头像和建筑区别对待吗？」）：
       · **建筑（障碍 / block 墙 / 边界）的判据一个字不改**（cellHardBlocked + 对角穿墙禁）⇒ 穿墙角不可能因本轮复现；
       · 单位的**硬圈**再收窄：0.30 → **0.20**（明显能过的地方不再判「不可走」）；
       · 单位另加**软圈**（CELL_SOFT_PAD）：软圈内不是「不可走」，而是**代价 ×2** ——
         旁边有缝就自动绕开人，没缝也能挤过去（原来只有「能过 / 不能过」两档，才会出现「明明能过却说没路」）。 */
  const CELL_OCCUPY_PAD = CELL * 0.20;
  const CELL_SOFT_PAD = CELL * 0.45;   // 软避让半径（单位）：过路代价 ×2，不阻断
  const CELL_SOFT_COST = 2;
  const px = gx => gx * CELL + CELL / 2;   // 场景格坐标 → 世界像素中心
  let MELEE_REACH = 6 * PX_PER_FEET;       // 近战触及（世界像素）——原来由 setCell 维护，现在是常量
  let MELEE_GRACE = PX_PER_FEET * 0.5;
  /** 旧接口保留（外部/测试读它）：世界格距 = 常量 */
  function setCell() { /* 世界格距不可变 */ }
  /* 摄像机：`z` = 倍率（1 = 适配 = 整张地图刚好装进视口）；`x/y` = 视口左上角对应的**世界坐标**。 */
  /* `center` = "镜头正在自动居中"（进战斗/点【🎯 居中】时为 true；玩家一旦手动拖/滚轮就置 false，
     免得夹取把他的手动静悄悄拉回中间）。 */
  const CAM = { z: 1, x: 0, y: 0, fit: 1, center: true };
  const ZOOM_MAX = 4;      // 相对"适配"最多放大 4 倍
  const ZOOM_STEP = 1.15;
  let suppressStageClick = false;   // 刚拖过视野 ⇒ 吞掉这一次 click（onStageClick 里判）
  function dragMoved() { return suppressStageClick; }   // 测试缝
  /* 2026-10-04 用户第 1 项："视野广的时候不行——格子地图的边被视为边界了，这个距离可以再拓宽 6~7 个格子"。
     ⇒ **只放宽摄像机的夹取范围**：允许在"地图本体 + 四周各 CAM_PAD_CELLS 格"的范围内移动镜头；
       **不动舞台盒子**（地图尺寸/坐标/棋盘纹全不变）。地图外那圈是视口底色（''战场外的虚空''）。
     ⚠ 曾试过"给舞台加 padding"来腾余量——**错的**：`getBoundingClientRect()` 的原点会变成 padding 外沿，
       而 `world = (screen - rect)/z` 没算这层 ⇒ 鼠标点哪儿都偏 7 格、地图看着往左上跑。已撤回。 */
  const CAM_PAD_CELLS = 7;
  const CAM_PAD = CAM_PAD_CELLS * CELL;
  /** 可看范围（**摄像机夹取用**；寻路/判定仍只看地图本体所在的 [0, mapW]）：
      世界原点 (0,0) 是**地图本体**左上角 ⇒ 余量是"往负方向也能看"，所以范围是
      `[-CAM_PAD, mapW + CAM_PAD]`——**原点要往左/上挪**，光把尺寸加大只会多出右/下的余量
      （2026-10-04 真机：「边界似乎只拓宽了右边？左上下也同样拓宽一下」）。 */
  function camBounds(sc) {
    const s = sc || (B && B.scene) || {};
    const w = (s.gridWidth || 14) * CELL, h = (s.gridHeight || 9) * CELL;
    return { lo: -CAM_PAD, hi: w + CAM_PAD, loY: -CAM_PAD, hiY: h + CAM_PAD, w: w, h: h };
  }
  /** 兼容旧名（尺寸口径：可看范围的宽高） */
  function camWorldSize(sc) {
    const b = camBounds(sc);
    return { w: b.hi - b.lo, h: b.hiY - b.loY };
  }
  /** 视口像素尺寸（取不到 → 0：调用方按"不缩放/不夹取"处理） */
  function viewSize() {
    const f = document.getElementById('battleField');
    return { w: (f && f.clientWidth) || 0, h: (f && f.clientHeight) || 0 };
  }
  /** "适配"倍率：整张地图装进视口（可能 <1 = 缩到看得见全图；取不到视口尺寸时 1） */
  function fitScale(sc) {
    const ws = camWorldSize(sc), vs = viewSize();
    if (!vs.w || !vs.h) return 1;
    return Math.min(vs.w / ws.w, vs.h / ws.h);
  }
  /** 夹取摄像机：可看范围比视口大 ⇒ 视口不越出该范围；比视口小 ⇒ 居中 */
  function clampCam(sc) {
    const b = camBounds(sc), vs = viewSize();
    const vw = vs.w || ((b.hi - b.lo) * CAM.z), vh = vs.h || ((b.hiY - b.loY) * CAM.z);
    const wW = vw / CAM.z, wH = vh / CAM.z;   // 视口覆盖的世界尺寸
    CAM.x = (b.hi - b.lo) <= wW ? CAM.x : Math.max(b.lo, Math.min(b.hi - wW, CAM.x));
    CAM.y = (b.hiY - b.loY) <= wH ? CAM.y : Math.max(b.loY, Math.min(b.hiY - wH, CAM.y));
  }
  /** 把镜头**对准战场中央**（用户 2026-10-04：「初始镜头还是在左上角…把镜头放在战场最中央」）。
      ⚠ 必须在**真实视口尺寸就绪之后**调（`renderField` 里）——
        `battle.start()` 那一刻 battleField 还没被量过（clientWidth=0），那时算出来的是"视口=整个世界"的假值，
        居中也就算歪了（这就是上一版"看着还是没居中"的原因）。 */
  function centerCam(sc) {
    const b = camBounds(sc), vs = viewSize();
    if (!vs.w || !vs.h) return;
    const wW = vs.w / CAM.z, wH = vs.h / CAM.z;
    CAM.x = (b.lo + b.hi) / 2 - wW / 2;   // 视口中心 = "可看范围"中心（= 地图中心）
    CAM.y = (b.loY + b.hiY) / 2 - wH / 2;
    CAM.center = true;
  }
  /** 网格四角（**世界坐标**，含余量）："无论什么战斗都能精准找到最中央"的唯一依据——
      中心 = (corners.x0 + corners.x1)/2。同时记一份**屏幕坐标** snapshot（`pos` 指令会打出来对照）。 */
  let gridCorners = null;
  function captureGridCorners() {
    const b = camBounds();
    const z = CAM.z;
    gridCorners = {
      x0: b.lo, y0: b.loY, x1: b.hi, y1: b.hiY,        // 可看范围（含 7 格余量）
      mapX0: 0, mapY0: 0, mapX1: b.w, mapY1: b.h,      // 地图本体四角
      cx: (b.lo + b.hi) / 2, cy: (b.loY + b.hiY) / 2,  // 中心（世界坐标）
      z: z,
      screen: { x0: 0, y0: 0, x1: b.hi * z, y1: b.hiY * z }   // 屏幕坐标用 rect 现算（见 pos）
    };
    return gridCorners;
  }
  /** 把摄像机写进 DOM：`translate(-x*z, -y*z) scale(z)`（origin 0 0） */
  function applyCam(sc) {
    clampCam(sc);                        // 玩家拖过之后只做夹取
    if (CAM.center) centerCam(sc);       // "自动居中"状态 ⇒ 对准中心（视口尺寸就绪时才有意义）
    const stage = document.getElementById('battleStage');
    const css = 'translate(' + (-CAM.x * CAM.z) + 'px,' + (-CAM.y * CAM.z) + 'px) scale(' + CAM.z + ')';
    if (stage && stage.style) {
      stage.style.transformOrigin = '0 0';
      stage.style.transform = css;
    }
  }
  /** 2026-10-04 用户：「再加一个专门重置镜头的按钮」——**只把镜头挪回中央，倍率不动**
      （「一键适配」是"整张地图装进视口"= 改倍率；两者用途不同，各一颗按钮）。 */
  function recenterCam(sc) {
    const s = sc || (B && B.scene);
    CAM.center = true;
    applyCam(s);   // 内部：夹取 + 居中
    renderField();
  }
  /** 镜头复位（= 「一键适配」）：倍率 = 适配值（整张地图装进视口） */
  function resetCam(sc) {
    const s = sc || (B && B.scene);
    CAM.fit = fitScale(s);
    CAM.z = CAM.fit;
    CAM.center = true;   // 进战斗/适配 ⇒ 镜头居中（见 clampCam 注释）
    CAM.x = 0; CAM.y = 0;
    clampCam(s);
  }
  const fitCell = () => CELL;   // 兼容旧名（世界格距 = 常量）
  function zoomPercent() { return Math.round((CAM.z / Math.max(1e-6, CAM.fit)) * 100); }
  /** 屏幕坐标（clientX/Y）→ **世界坐标**
     ⚠ 舞台带 transform，`getBoundingClientRect()` 已含缩放/平移 ⇒ 减原点再除以 z 即可。 */
  function worldOf(clientX, clientY) {
    const stage = document.getElementById('battleStage');
    const r = (stage && stage.getBoundingClientRect) ? stage.getBoundingClientRect() : { left: 0, top: 0 };
    return { x: (clientX - (r.left || 0)) / (CAM.z || 1), y: (clientY - (r.top || 0)) / (CAM.z || 1) };
  }
  /** 世界坐标 → 屏幕坐标（动画层用：光束/飘字要落在屏幕上） */
  function screenOf(wx, wy) {
    const stage = document.getElementById('battleStage');
    const r = (stage && stage.getBoundingClientRect) ? stage.getBoundingClientRect() : { left: 0, top: 0 };
    return { x: (r.left || 0) + wx * (CAM.z || 1), y: (r.top || 0) + wy * (CAM.z || 1) };
  }
  /** 滚轮缩放（**锚定鼠标下的世界点**：缩放前后该点不动）。
      推导（`transform-origin: 0 0`，舞台屏幕原点 = rect.left/top）：
        `screen = rect.left + world*z`
        锚定要求 `screen' = screen` ⇒ `rect.left' = screen - world*z'`
        `rect.left' = rect.left - (CAM.x*z')` ⇒ `CAM.x' = (CAM.x*z) - mx*(z'/z - 1)`，其中 `mx = 相对舞台的屏幕 x`
      用**上一次的 rect 与 CAM 推出偏移**（而不是先把新 transform 写进 DOM 再读 rect）——
      这样不受"浏览器何时回流"影响，真机与测试同一套算法。 */
  function zoomAt(field, deltaY, clientX, clientY) {
    if (!B) return false;
    const before = CAM.z;
    const next = CAM.z * (deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
    const z1 = Math.max(CAM.fit, Math.min(CAM.fit * ZOOM_MAX, next));
    if (Math.abs(z1 - before) < 1e-9) return false;   // 已到上下限
    const stage = document.getElementById('battleStage');
    const r = (stage && stage.getBoundingClientRect) ? stage.getBoundingClientRect() : { left: 0, top: 0 };
    /* 锚定：让鼠标下的世界点在缩放前后落回同一个屏幕位置。
       世界点 w = (clientX - off)/z（off = 视口原点在屏幕上的位置 = rect + cam*z）；
       解得 `cam' = w - mx/z'`（mx = 鼠标相对视口原点的屏幕偏移，缩放中不变）。 */
    const offX = (r.left || 0) + CAM.x * before;   // 视口左上角在屏幕上的位置
    const offY = (r.top || 0) + CAM.y * before;
    const mx = (clientX || 0) - offX;   // 鼠标相对视口左上角的屏幕偏移（与 CAM 无关的常量）
    const my = (clientY || 0) - offY;
    const lockX = ((clientX || 0) - (r.left || 0)) / before;   // 鼠标下的**世界坐标**（缩放前）
    const lockY = ((clientY || 0) - (r.top || 0)) / before;
    CAM.z = z1;
    CAM.center = false;   // 滚轮缩放后也不再自动居中（用户自己在调镜头）
    CAM.x = lockX - mx / z1;
    CAM.y = lockY - my / z1;
    clampCam(B && B.scene);
    applyCam(B && B.scene);
    /* 2026-10-06 真机 UI①（用户：「当我缩放视野时，如果我当前正在预备释放某些 AOE 法术，
       这个预览圆圈（跟随鼠标的 AOE 圆圈）……」——原话在这里被截断）：
       **严格更优的修法**：缩放后立刻按"当前光标屏幕坐标"重算预览圈锚点。
       原来 hintX/hintY 只在鼠标移动时更新 ⇒ 滚轮缩放后圈还停在旧世界坐标上（视觉上"不跟手"，
       得动一下鼠标才回位）。尺寸那半没问题：圈写在**世界坐标**、随舞台 transform 一起缩放。 */
    if (B && B.mouseScreen && B.skillMode && skillHintRadius(B.skillMode)) {
      const p0 = worldOf(B.mouseScreen.x, B.mouseScreen.y);
      B.hintX = p0.x; B.hintY = p0.y;
    }
    renderField();
    return true;
  }

  /* 2026-10-04：旧"格距缩放 + 滚动容器"方案（fitCell/自适应格距/scrollLeft 拖拽）已整段删除，
     由上面的固定世界 + 摄像机取代。 */

  /* 2026-09-15 技能条重设计（用户规格）：**板块化 + 多行网格 + `+`/`−` 调行数（默认 2 行）**，
     并**去掉「物品」组**——战斗中已有独立的 🎒 背包按钮（`openBattleBag`），
     物品使用是同一件事的第二扇门，不必再占技能条板块。
     旧实现 = 8 组平铺一行顺序追加（种族/仪式/常规/法术/职业/戏法/附赠/物品）：
     技能一多就得一路往右滑，而"持续类"（移云/续伤）恰好被追加在**最末尾**，最难受。
     现在：**常驻操作固定在最上一条**（移动/移云/续伤 + 将来的续发，不参与过滤与排序），
     其余按板块分组，每组是多行网格（列优先填充 → 先往下排满 N 行再往右，BG3 式）。 */
  const SKILL_SECTIONS = [
    // cats 顺序 = 板块内的排列顺序
    { id: 'common', name: '常用', cats: ['action', 'bonus', 'cantrip', 'race'] },   // 常规/附赠/戏法/种族天赋
    { id: 'class', name: '职业', cats: ['class', 'spell', 'ritual'] },              // 职业特性 + 法术（含仪式）
    { id: 'passive', name: '被动', cats: ['passive'] }                              // 预留：常驻光环/被动
  ];
  const SKILL_ROWS_MIN = 1, SKILL_ROWS_MAX = 5, SKILL_ROWS_DEF = 2;
  /** 技能条行数（玩家偏好：存 settings.combat.skillRows——与"检定后自动前进"同一偏好体系，跨刷新保留） */
  function skillRows() {
    const n = parseInt((((OD.store.getSettings() || {}).combat) || {}).skillRows, 10);
    return Number.isFinite(n) ? Math.max(SKILL_ROWS_MIN, Math.min(SKILL_ROWS_MAX, n)) : SKILL_ROWS_DEF;
  }
  function setSkillRows(n) {
    const st = OD.store.getSettings();
    st.combat = st.combat || {};
    st.combat.skillRows = Math.max(SKILL_ROWS_MIN, Math.min(SKILL_ROWS_MAX, n || SKILL_ROWS_DEF));
    OD.store.saveSettings(st);
  }
  /** AI 队友是否自动行动（2026-09-16 用户⑥）：默认 true，存 settings.combat.aiAutoDefault——
      冒险界面按钮改的就是它。**必须在这里读**：否则每场战斗都被重置回 true，玩家在冒险界面设的"手动"会丢。 */
  function aiAutoDefault() {
    const v = (((OD.store.getSettings() || {}).combat) || {}).aiAutoDefault;
    return v === undefined || v === null ? true : !!v;
  }
  /* 2026-10-02 用户第 17 项（真机：「【🤖 AI 队友：手动】【🤖 召唤物：手动】战斗内外同步有时有问题，
     并且不记忆缓存」）。两件事：
     ① **不记忆**：AI 开关原来只在设置里（战斗内那颗按钮只改内存 B.aiAuto，下一场又回默认）；
        召唤物开关更彻底——每场战斗 setup 都把 B.autoSummonBy 清空、按钮复位成"手动"。
        ⇒ 两个开关现在都写进 settings.combat（AI 复用既有键 aiAutoDefault；召唤物**按玩家名**记 autoSummon，
        因为它是"各控各家"的开关，不是团队开关）。
     ② **战斗内外不同步**：冒险界面那颗读设置、战斗界面那颗只改内存 ⇒ 两边显示不一致、战斗结束回冒险界面又变回旧值。
        现在战斗内那颗也写设置，两边读的是同一份。 */
  function autoSummonPrefs() {
    try { const st = OD.store.getSettings() || {}; return (st.combat && st.combat.autoSummon) || {}; } catch (e) { return {}; }
  }
  function setAutoSummonPref(name, on) {
    try {
      const st = OD.store.getSettings() || {};
      st.combat = st.combat || {};
      st.combat.autoSummon = st.combat.autoSummon || {};
      st.combat.autoSummon[name] = !!on;
      OD.store.saveSettings(st);
    } catch (e) { /* 存不上不影响本场战斗 */ }
  }
  /** 2026-10-03 用户第 2 项：**冒险界面那颗【🤖 召唤物】的写入口**——
      写设置（跨战斗/跨会话记住，与战斗内那颗同一份 `settings.combat.autoSummon`）之外，
      如果此刻正在战斗中，还要把旗子推给执行方：
        · 单人 / 房主：就地改 `B.autoSummonBy`（并立刻广播，客机按钮跟着对齐）；
        · 客机：发 `auto-summon` 指令（房主按玩家名记旗 + 广播），与战斗内那颗按钮的既有路径完全一致。
      **不新增第二份状态**（这是本条能"两边同步"的关键）。 */
  function pushSummonPref(name, on) {
    setAutoSummonPref(name, on);
    if (!B) return;   // 没在战斗中：只记设置，下一场 setup 会从 autoSummonPrefs() 恢复
    if (!B.autoSummonBy) B.autoSummonBy = {};
    B.autoSummonBy[name] = !!on;
    if (B.remote) { try { mpBattleOp('auto-summon', { on: !!on }); } catch (e) {} return; }
    try { mpBroadcastBattle(); } catch (e) {}
  }
  function setAiAutoDefault(on) {
    const st = OD.store.getSettings();
    st.combat = st.combat || {};
    st.combat.aiAutoDefault = !!on;
    OD.store.saveSettings(st);
    if (B && !B.remote) B.aiAuto = !!on;   // 战斗中就地生效
    if (B) render();
  }
  /** 2026-09-16 用户⑩（测试缝）：AI 回合看门狗超时（默认 90s，夹取 30s-600s） */
  const TURN_TIMEOUT_DEF = 90000;
  function turnTimeoutMs() {
    const n = parseInt((((OD.store.getSettings() || {}).combat) || {}).turnTimeoutMs, 10);
    return Number.isFinite(n) ? Math.max(30000, Math.min(600000, n)) : TURN_TIMEOUT_DEF;
  }

  let B = null;    // 战斗外壳（场景/模式/先攻序/移动力/技能选择/日志）
  let core = null; // CombatCore 实例（规则状态唯一真相）
  let timer = null;
  let battleSeq = 0;   // 2026-08-29 战斗序号（客机换战斗清战场——token 池复用残留旧怪物）
  let aiWatchdog = null;   // 2026-08-30 AI 行动 20s 限时（敌方/召唤物/AI 队友宕机自动跳回合防卡）
  let bcTimer = null;   // 2026-08-30 系统性广播：规则状态变更（combatantChanged）节流 30ms 合并——单一真相 → 客机

  /* ---------------- 2026-08-29 多人战斗：远端视图（客机）+ 归属权限（各控各的） ----------------
     房主权威：规则状态唯一真相在房主 CombatCore；动作后广播 battle.state 快照；
     客机 B.remote = 快照（渲染数据源），操作（移动/攻击/技能/结束回合）指令发房主执行。
     AI 队友（owner 'ai'）与敌方由房主自动行动（scheduleEnemyAct/scheduleSummonAct）。 */
  const mpMe = () => (OD.net && OD.net.me && OD.net.me.name) || 'host';
  // 2026-08-30 修：mpIn 不要求 core——客机（remote 模式 core 为 null）也必须是多人——
  // 原 `&& core` 使客机 canOperate 恒 true，客机在任何人的回合都能操作技能面板
  const mpIn = () => !!(OD.net && OD.net.connected && OD.net.roomId && OD.net.me);
  const mpHost = () => mpIn() && !!core && OD.net.isHost();   // 广播守卫：房主 + 战斗核心存在
  const phase = () => B.remote ? B.remote.phase : core.phase;
  const cur = () => B.remote ? (B.remote.combatants.find(c => c.id === B.remote.current) || null) : core.currentActor;
  const units = () => B.remote ? B.remote.combatants : B.units;
  /** 2026-09-10 连接特效：当前连接列表（房主读 core 注册表；客机读快照 payload.links） */
  const links = () => B.remote ? (B.remote.links || []) : (core ? core.links() : []);
  const orderOf = () => B.remote ? B.remote.order.map(id => B.remote.combatants.find(c => c.id === id)).filter(Boolean) : B.order;
  const curPhase = phase, curUnit = cur, curUnits = units;   // 兼容别名
  /** 谁能操作 u（多人各控各的；单人全可操作；敌方/AI 队友自动）
      2026-08-31 用户：aiAuto 关闭 → AI 队友由房主手动控制（客机仍不可操作 AI） */
  function canOperate(u) {
    if (!mpIn()) return true;
    if (!u || !u.isPlayer) return false;
    if (u.ai) {
      if (!B || B.aiAuto !== false) return false;   // 默认自动：AI 不可手操
      return !(mpIn() && !mpHost());                // 关闭：房主可操作；客机不可
    }
    // 2026-09-01 修：AI 队友的召唤物（owner 'ai'——召唤物无 ai 字段，原落 owner 匹配 'ai' ≠ 玩家名恒 false）——
    // aiAuto 关闭时召唤物不自动（summonAuto 随主人）又不可操作 → 回合卡死（"召唤物手动不能结束回合"）
    if (u.summoned && u.owner === 'ai') {
      if (!B || B.aiAuto !== false) return false;
      return !(mpIn() && !mpHost());                // 关闭：与 AI 角色一致，房主可操作；客机不可
    }
    return (u.owner || 'host') === mpMe();
  }
  /** 房主：广播战斗状态快照（动作级——wireCore 钩子/moveUnit/finish 后调）；
      combatants 深拷贝全量（Combatant 实例属性纯数据可 JSON——客机渲染/调查/技能数据完整） */
  /* 2026-10-05 用户 S-1（复核真机待测清单时发现）：**背景图这种几百 KB 的重字段不许每帧重发**。
     走线动画原来每帧直调全量广播，而快照里带着 ≤700KB 的 dataURL ⇒ 走一趟能刷出十几 MB，
     还可能顶到服务端单消息上限（`server/server.js` 的 MAX_MSG；超限直接 1009 断连 ⇒ 房主被踢、房间关闭）。
     ⇒ `bg`/`bgOpacity` 只在【换了内容 / 换了这一场（seq）/ 距上次 ≥3s】时携带，其余快照**省略这两个字段**，
        客机 `setRemote` 见到缺字段就沿用上一份（那边有对应注释）。
        3 秒兜底是给「中途进房 / 刷新页面」的客机：错过首帧后仍能拿到图，不用等下一次改设置。 */
  const BG_RESEND_MS = 3000;
  let bgSentKey = '', bgSentAt = 0;
  let bgCache = null;   // 背景偏好缓存（2026-10-05 S-1：见 bgPref 的注释）
  function mpBroadcastBattle() {
    if (!mpHost()) return;
    // 深拷贝防御：高级技能（groundFx/wall 引用）可能循环——退化精简字段保证广播不崩
    // 2026-08-29 补 isAlive（Combatant 原型 getter——JSON 序列化丢失，客机技能选目标 isAlive 全 undefined）
    let combatants;
    try { combatants = JSON.parse(JSON.stringify(core.combatants.map(c => Object.assign({}, c, { isAlive: c.isAlive })))); }
    catch (e) {
      combatants = core.combatants.map(c => ({ id: c.id, name: c.name, avatar: c.avatar, x: c.x, y: c.y,
        hp: c.hp, maxHp: c.maxHp, ac: c.armorClass, isPlayer: c.isPlayer, isDown: c.isDown, isDead: c.isDead,
        owner: c.owner || 'host', ai: !!c.ai, init: c.init, isAlive: c.isAlive }));
    }
    /* 背景图当前值（走**缓存**的 bgPref，不再每帧 getPreference）+ 「这一帧要不要带重字段」的判定 */
    const bp = bgPref();
    const bgRaw = bp.bg;
    const bgOp = bp.opacity;
    const bgKey = B.seq + '|' + bgRaw.length + '|' + bgOp;
    const bgNow = Date.now();
    const sendBg = (bgKey !== bgSentKey) || (bgNow - bgSentAt >= BG_RESEND_MS);
    if (sendBg) { bgSentKey = bgKey; bgSentAt = bgNow; }
    if (sendBg && bgRaw.length > BG_MAX_BYTES) {
      console.warn('[背景图] 超过 ' + Math.round(BG_MAX_BYTES / 1024) + 'KB 上限，未随快照广播（客机看不到背景）');
    }
    const payload = {
      scene: B.scene, seq: B.seq,
      combatants,
      order: B.order.map(c => c.id),   // 先攻序在视图层 B.order（core 无 order 字段）
      current: core.currentActor ? core.currentActor.id : null,
      phase: core.phase, round: B.round || 1, moves: B.moves, winner: B.winner,   // gr250：原来读的 core.turnCount 根本没定义（客机 round 恒 undefined）
      acted: core.actionUsed, bonus: core.bonusUsed, surge: core.surgeUsed,   // 2026-08-29 当前行动者动作状态（客机技能禁用判定）；2026-09-16 +动作如潮
      groundFx: JSON.parse(JSON.stringify(B.groundFx || [])),
      /* 2026-10-06 联机加固：deaths（含**尸体坐标**）也随快照走 —— 客机做「只能对尸体放」的门控时要用它，
         否则客机点《尸体引爆术》会被本地门控误拒（房主明明有尸体）。 */
      deaths: (B.deaths || []).slice(),
      links: core ? JSON.parse(JSON.stringify(core.links())) : [],   // 2026-09-10 连接特效（客机渲染持续连线）
      recurring: core ? JSON.parse(JSON.stringify(core.recurring())) : [],   // 2026-09-16 持续形态（客机构建「续放」按钮）
      log: B.log.slice(-40),
      /* 2026-10-02 用户第 17 项：两个开关**随快照广播**——否则客机的 B.remote 每次重建都把它们丢掉
         （召唤物按钮恒显示"手动"、AI 按钮恒"手动"；用户说的"客机的召唤物自动记得也检查"就是这条）。 */
      autoSummonBy: B.autoSummonBy || {},
      aiAuto: B.aiAuto !== false,
      repelBlast: B.repelBlast !== false   // 2026-10-20：客机的斥力被动开关状态随快照对齐
    };
    /* 2026-10-04 用户：「别忘了多人游戏加载时，也让客机加载这个图片」——背景随战斗快照同步
       （客机 setRemote 存下、renderField 应用）；2026-10-05 S-1 起**按需携带**（见本函数上方注释）：
       ⚠ 超过 BG_MAX_BYTES 就不带（服务端单消息有上限，超了整条断连）——此时客机看不到背景，但战斗数据完整。 */
    if (sendBg) {
      payload.bg = (bgRaw.length <= BG_MAX_BYTES) ? bgRaw : '';
      payload.bgOpacity = bgOp;
    }
    OD.net.broadcastToRoom('battle.state', payload);
  }
  /** 客机：接收快照 → 渲染远端战场（battle.state 订阅调用；首次进场切战斗面板）
      2026-08-29 修：换战斗（seq 变化）清战场——token 池复用会残留旧怪物/商人 */
  function setRemote(snap, enter) {
    /* 2026-10-20 用户第 7 条：客机这边也在进战斗时关升级面板（snap.seq 变了 / enter=true）。 */
    if (enter || !B || (snap && B && snap.seq !== B.seq)) {
      try { if (OD.panelGame && OD.panelGame.closeLevelUpIfOpen) OD.panelGame.closeLevelUpIfOpen(); } catch (e) {}
    }
    if (!B) {
      // 客机首帧：初始化战斗外壳（远端数据源；不建 CombatCore——规则执行在房主）
      B = { mode: 'llm', scene: snap.scene, seq: snap.seq, enemySpecs: [], units: [], order: [], sel: null, winner: null,
        log: [], moves: snap.moves || 0, dashed: false, skillMode: null, confirmSkill: null, summonPick: null,
        summonPicks: null, skillRing: null, concTag: null, moveMode: false, cloudMove: false, inspect: null, pick: null,
        groundFx: snap.groundFx || [], lastCastPos: null,   // 借机状态 oppReady 在单位快照 combatants 上（客机渲染共用，无需本地维护）
        autoSummonBy: {},   // 2026-08-31 召唤物开关分玩家（客机本地显示；指令发房主记旗）
        aiAuto: false,      // 2026-08-31 客机 AI 队友开关（本地显示用；仅房主可操作——按钮已隐藏）
        pendingScroll: null, pendingThrow: null, remote: null, repelBlast: true };
      const prevField = document.getElementById('battleField');
      if (prevField) prevField.innerHTML = '';
    } else if (snap.seq !== B.seq) {
      // 新战斗：清战场（stage 销毁 → renderField 重建，旧 token 不残留）
      B.seq = snap.seq;
      const f = document.getElementById('battleField');
      if (f) f.innerHTML = '';
    }
    // 2026-09-02 修（用户实测：主客地图不一致——单位卡障碍/界外）：换战斗必须同步 B.scene——
    // 原只在首帧创建时取 snap.scene，seq 变化（随机地图/区域切图）后客机仍用旧图尺寸与障碍渲染 → 边界/障碍检测全错位
    /* 2026-09-02 修（用户实测：主客地图不一致——单位卡障碍/界外）：换战斗必须同步 B.scene——
       原只在首帧创建时取 snap.scene，seq 变化（随机地图/区域切图）后客机仍用旧图尺寸与障碍渲染 → 边界/障碍检测全错位 */
    /* 2026-10-03 用户第 7/8 项：格距是**地图格数的纯函数**（fitCell 不再读视口）⇒ 换图就把镜头重算一次
       （倍率归 1 = "能整块看到"，与房主开局的 resetCam 同口径）。同一张图不重算——否则房主的每次操作
       都会把客机自己滚轮缩放的镜头顶掉。 */
    const sceneChanged = !!(snap.scene && (!B.scene || B.scene.gridWidth !== snap.scene.gridWidth ||
      B.scene.gridHeight !== snap.scene.gridHeight ||
      (B.scene.obstacles || []).length !== (snap.scene.obstacles || []).length));
    if (snap.scene) B.scene = snap.scene;
    if (sceneChanged) resetCam(B.scene);
    /* 2026-10-05 用户 S-1：背景图（几百 KB 的 dataURL）不再每帧广播 ⇒ 快照里**没有**这两个字段时
       沿用上一份，否则房主一走一停，客机的背景就会闪回"本机设置"（房主最迟 3 秒内会补发一次）。 */
    const prevRemote = B.remote;
    /* 2026-10-05 用户（真机）：「修了之后变成闪现过去了……不想玩家看到自己/敌人闪现移动。
       能不能分窗口判定，独立播放动画？」⇒ **可以**：房主只负责"事实"（同步落点 + 广播），
       每个窗口**各自**把位置跳变补成滑动（同速 620px/s，上限 400ms）——与房主窗口在不在前台解耦。
       网络丢包/延迟跳一下也一并受益。 */
    if (prevRemote && prevRemote.combatants && snap.combatants && !OD.__walkManual) {
      const olds = {};
      prevRemote.combatants.forEach(c => { olds[c.id] = c; });
      snap.combatants.forEach(c => {
        const o = olds[c.id];
        if (!o) return;
        const d = Math.hypot(c.x - o.x, c.y - o.y);
        if (d > 24) tweenRemote(c, o.x, o.y, d);   // 小步（正常逐帧同步）直接落点，别抖
      });
    }
    if (snap.bg === undefined && snap.bgOpacity === undefined && prevRemote &&
        (prevRemote.bg || prevRemote.bgOpacity != null)) {
      snap.bg = prevRemote.bg; snap.bgOpacity = prevRemote.bgOpacity;
    }
    B.remote = snap;
    B.log = snap.log || [];
    B.groundFx = snap.groundFx || [];
    B.deaths = snap.deaths || [];   // 2026-10-06 联机加固：尸体名单（客机门控 + 结算文案都用它）
    B.moves = snap.moves || 0;
    /* 2026-10-02 用户第 17 项：客机把房主广播的两个开关**同步进本地**（原来每次快照都重建 B.remote，
       开关恒为"手动"）——同时刷新按钮文案，做到战斗内外 / 主客两端一致。 */
    if (snap.autoSummonBy && typeof snap.autoSummonBy === 'object') B.autoSummonBy = Object.assign({}, snap.autoSummonBy);
    if (typeof snap.aiAuto === 'boolean') B.aiAuto = snap.aiAuto;
    const asBtn2 = $('btnAutoSummon');
    if (asBtn2) {
      const on2 = !!B.autoSummonBy[summonBtnKey()];
      asBtn2.textContent = on2 ? '🤖 召唤物：自动' : '🤖 召唤物：手动';
      asBtn2.classList.toggle('on', on2);
    }
    // 2026-08-31 用户：AI 队友开关仅房主可见（客机隐藏——每次快照都保证；掉线补位角色由房主统一管理）
    const aiBtn = $('btnAiAuto');
    if (aiBtn) aiBtn.style.display = 'none';
    /* 2026-10-21 用户真机：非致命**搬回底栏**（「非致命放在被动里面，似乎不够明显，很容易注意不到，重新拿出来」）。
       它仍然是房主裁决的团队开关 ⇒ 客机隐藏（底栏时代一直是这个口径；toggleNonLethal 里也有兜底提示）。
       斥力魔爆留在技能条「被动」板块（按角色可见——客机的斥力也还在那里）。
       逃离战斗同样只能房主发起 ⇒ 客机这颗按钮直接 disabled（原来是「‖ 菜单」里那颗不可点）。 */
    const nlBtn2 = $('btnNonLethal');
    if (nlBtn2) nlBtn2.style.display = 'none';
    const flBtn2 = $('btnBattleFlee');
    if (flBtn2) flBtn2.disabled = true;
    renderLog();   // 2026-08-30 客机日志：快照 log 重建 DOM（原 pushLog 只房主触发——客机日志永不显示）
    if (enter && OD.router) OD.router.show('battle');
    // 2026-08-29 客机：B.sel = 自己回合的本人（onTurnStarted 是房主钩子——客机在快照里同步行动权）
    const myAct = snap.current && snap.combatants.find(c => c.id === snap.current);
    B.sel = (myAct && myAct.isPlayer && (myAct.owner || 'host') === mpMe()) ? myAct : null;
    B.skillMode = null; B.skillRing = null; B.summonPicks = null; B.inspect = null;
    B.wallFrom = null; B.wallCells = 0; B.wallBad = null;   // 2026-09-30：墙的两步放置态
    // 2026-08-29 中途加入（battle.end 已广播过收不到）：快照带 winner → 客机自动结束战斗回冒险
    if (snap.winner) {
      setTimeout(() => { clearRemote(); if (OD.router) OD.router.show('game'); }, 400);
    }
    render();
  }
  /** 客机：把一次"位置跳变"补间成滑动（**本窗口自己的 rAF**，与房主无关） */
  function tweenRemote(c, x0, y0, dist) {
    const rafFn = (typeof requestAnimationFrame === 'function') ? requestAnimationFrame : (cb => setTimeout(() => cb(Date.now()), 16));
    const dur = Math.min(400, Math.max(60, dist / WALK_PX_PER_SEC * 1000));
    const t0 = Date.now(), x1 = c.x, y1 = c.y;
    c.x = x0; c.y = y0;
    const tick = () => {
      if (!B || !B.remote || !B.remote.combatants || B.remote.combatants.indexOf(c) === -1) return;   // 换场/战斗结束：停
      const t = Math.min(1, (Date.now() - t0) / dur);
      c.x = x0 + (x1 - x0) * t; c.y = y0 + (y1 - y0) * t;
      try { render(); } catch (e) {}
      if (t < 1) rafFn(tick);
    };
    rafFn(tick);
  }
  function clearRemote() { B.remote = null; }
  /** 2026-08-29 客机换房间/副本：战斗外壳整体清空（旧战场/旧 seq 不残留）
      2026-10-03：**同时清掉房主侧的定时器**——B 置空后它们回调时解引用 B 会抛（合并切片跑时打崩过跑者）；
      真机上也一样（中途被拉进客机镜像/回等待区时旧战斗的看门狗/广播节流不该继续跑）。 */
  function resetRemote() {
    try { if (timer) { clearTimeout(timer); timer = null; } } catch (e) {}
    try { if (aiWatchdog) { clearTimeout(aiWatchdog); aiWatchdog = null; } } catch (e) {}
    try { if (bcTimer) { clearTimeout(bcTimer); bcTimer = null; } } catch (e) {}
    rxnSeq++;   // 反应面板计时器作废（与 abortBattle 同口径）
    B = null;
    const f = document.getElementById('battleField');
    if (f) f.innerHTML = '';
  }
  /** 2026-08-30 系统性广播：combatantChanged 节流（30ms 合并——一次动作内多次状态变更只广播一次） */
  function scheduleBattleBroadcast() {
    if (bcTimer) return;
    bcTimer = setTimeout(() => { bcTimer = null; mpBroadcastBattle(); }, 30);
  }
  /** 2026-08-30 客机特效：房主广播动画事件（攻击/技能结算结果——客机无 core 事件驱动，本地播放同款动画） */
  function mpBroadcastAnim(anim) {
    if (mpHost()) OD.net.broadcastToRoom('battle.anim', anim);
  }
  /** 技能对象深拷贝（动画事件负载；防循环引用退化精简字段） */
  function safeSkillCopy(sk) {
    if (!sk) return null;
    try { return JSON.parse(JSON.stringify(sk)); } catch (e) {
      return { id: sk.id, name: sk.name, category: sk.category, beam: sk.beam, beamColor: sk.beamColor,
        tags: (sk.tags || []).slice(), multi: sk.multi, projectiles: sk.projectiles, shape: sk.shape,
        line: sk.line, heal: sk.heal, tempHp: sk.tempHp, tempHpDice: sk.tempHpDice,
        tether: sk.tether, tetherColor: sk.tetherColor, tetherStyle: sk.tetherStyle, tetherZap: sk.tetherZap };   // 2026-09-10 连接特效
    }
  }
  /** 客机：播放远端动画（battle.anim 订阅——攻击抖动/光束/飞行物/音效与房主一致） */
  function mpPlayAnim(d) {
    if (!B || !B.remote || !d) return;
    const findC = id => (B.remote.combatants || []).find(c => c.id === id);
    if (d.kind === 'summon') {   // 2026-08-31 C12：召唤圈（客机同步）
      summonFx(d.x, d.y);
      return;
    }
    if (d.kind === 'shield') {   // 2026-08-31 C12：护盾光环（客机同步）
      const t = findC(d.target);
      if (t) shieldFx(t);
      return;
    }
    if (d.kind === 'teleport') {   // 2026-08-31 C12：瞬移残影 + 闪现（客机同步）
      const u = findC(d.attacker);
      if (!u) return;
      teleportFx(u.x, u.y, u);
      u.x = d.x; u.y = d.y;
      return;
    }
    const a = findC(d.attacker);
    if (!a) return;
    /* 2026-10-11 真机 B 组新 bug（用户：「怪物释放的这个范围 AOE 要分清楚移动前释放还是移动后释放，
       现在 AI 行动时 AOE 范围都是移动前显示」）：房主是**先走位（u.x/u.y 立刻改）→ 再结算**，
       而位置快照在 anim **之后**才广播（skillResolved 里 mpBroadcastAnim 在前、mpBroadcastBattle 在后）
       ⇒ 客机拿到这条 anim 时，这个单位还站在旧位置，于是锥形/光束/飘字全画在「移动前」。
       修法：房主广播 anim 时带 `at` = 出手瞬间的坐标，客机先把它摆过去再播（不必多发一份全量快照）。 */
    if (d.at && (d.kind === 'skill' || d.kind === 'attack' || d.kind === 'rebuke')) { a.x = d.at.x; a.y = d.at.y; }
    /* 2026-10-06 真机：炼狱叱喝反击（房主广播）——客机播同款火焰反击（音效 + 火光 + 飘字） */
    if (d.kind === 'rebuke') {
      const t = findC(d.target);
      if (t) rebukeFx(a, t, d);
      return;
    }
    if (d.kind === 'attack') {
      const r = (d.results || [])[0];
      const t = r && findC(r.id);
      if (!t) return;
      animateAttack({ attacker: a, target: t, hit: r.hit, crit: r.crit, targetDied: r.targetDied, damage: r.damage });
      return;
    }
    if (d.kind === 'skill') {
      const results = (d.results || []).map(r => ({ target: findC(r.id), hit: r.hit, effectApplied: r.effectApplied, saveRoll: r.saveRoll, targetDied: r.targetDied, damage: r.damage, healed: r.healed, tempHpGained: r.tempHpGained }))
        .filter(r => r.target);
      if (d.castPos) B.lastCastPos = d.castPos;   // 线形光束（闪电束/阳炎射线）落点
      animateSkill({ attacker: a, skill: d.skill, results });
    }
  }
  /* ---------------- 日志里的技能词条（2026-10-14 用户第 1 条） ----------------
     用户：「战斗日志中当鼠标移动到日志中的技能名字时，基于一个快速预览技能效果的功能」——
     选型（用户拍板）：**点状下划线**（不是超链接/按钮）＋ 悬停浮卡（title）＋ 点击在右栏开完整详情。
     标记在**渲染时**做（不是生成时）：`B.log` 仍存纯文本 ⇒ 客机/存档/断言全不受影响。
     ⚠ 只标**当前场上真有的技能名**（长度 ≥2 全等匹配），宁可少标不可误标（"攻击/移动"这类词不标）。 */
  function skillByName() {
    /* 2026-10-20 用户第 5 条（真机：**客机**鼠标移到战斗日志里的动作/法术名不显示浮卡、也不高亮，
       房主正常）——真根因：客机没有 `B.units`（远端数据在 `B.remote.combatants`，见 `units()`），
       这张表在客机上恒为空 ⇒ `logLineHtml` 一个技能名都标不出来。统一走 `units()`。 */
    const arr = (B && units()) || [];
    if (skillByCacheFor === arr) return skillByCache;
    const map = {};
    arr.forEach(u => ((u && u.skills) || []).forEach(s => {
      if (!s || !s.name || String(s.name).length < 2) return;
      if (!map[s.name]) map[s.name] = s;   // 同名取第一条（同名的展示卡本就一样）
    }));
    skillByCache = map; skillByCacheFor = arr;
    return map;
  }
  let skillByCache = {}, skillByCacheFor = null;
  /** 一行日志 → HTML：把技能名包成 `.log-skill`（其余文本 esc 后原样保留 ⇒ 可见文本不变）。 */
  function logLineHtml(line) {
    const txt = String(line == null ? '' : line);
    const map = skillByName();
    const names = Object.keys(map).sort((a, b) => b.length - a.length);   // 长名优先（「冰墙术」先于「冰墙」）
    if (!names.length) return esc(txt);
    let out = '', i = 0, guard = 0;
    while (i < txt.length && guard++ < 400) {
      let hit = '';
      for (let k = 0; k < names.length; k++) {
        const n = names[k];
        if (n && txt.startsWith(n, i)) { hit = n; break; }
      }
      if (hit) {
        const sk = map[hit];
        const card = OD.skillCardOf ? OD.skillCardOf(sk) : { name: hit, facts: [] };
        const tip = card.facts.map(f => f.k + '：' + f.v).join('\n');
        out += '<span class="log-skill" data-skill="' + esc(sk.id) + '" title="' + esc(card.name + '\n' + tip) + '">' + esc(hit) + '</span>';
        i += hit.length;
      } else { out += esc(txt[i]); i++; }
    }
    return out;
  }
  /** 2026-08-30 客机日志：快照 log 重建 DOM（pushLog 只房主触发——客机战斗日志此前从不更新） */
  function logRow(line) {
    let kind = 'sys';
    if (line.indexOf('攻击') !== -1) kind = 'hit';
    if (line.indexOf('受到') !== -1 || line.indexOf('死亡') !== -1 || line.indexOf('倒地') !== -1) kind = 'dmg';
    const div = document.createElement('div');
    div.className = 'battle-log-row ' + kind;
    const html = logLineHtml(line);
    if (html.indexOf('log-skill') !== -1 && div.innerHTML !== undefined) div.innerHTML = html;
    else div.textContent = line;
    return div;
  }
  function renderLog() {
    const lb = $('battleLog');
    if (!lb) return;
    lb.innerHTML = '';
    (B.log || []).forEach(line => lb.appendChild(logRow(line)));
    lb.scrollTop = lb.scrollHeight;
  }
  /** 客机：操作指令发房主（各控各的——房主执行前校验 owner；remote 模式无 core，只查连接/角色） */
  function mpBattleOp(op, data) {
    if (!OD.net || !OD.net.connected || !OD.net.roomId || !OD.net.me || OD.net.isHost()) return;
    OD.net.sendToHost('player.event', { type: 'battle-op', op, player: mpMe(), ...data });
  }
  /** 客机：简化技能条（远端数据）——移动/攻击/技能按钮；技能点击弹目标选择 */
  function mpExecRemoteOp(data) {
    if (!core || !mpIn() || !OD.net.isHost()) return;
    // 2026-08-31 用户：召唤物开关 = 全员可操纵、各控各家——不归属回合，先于 owner 校验处理
    // （客机随时切自家召唤物自动/手动；房主按玩家名记旗）
    if (data.op === 'auto-summon') {
      B.autoSummonBy[data.player || 'host'] = !!data.on;
      setAutoSummonPref(data.player || 'host', !!data.on);   // 2026-10-02 用户第 17 项：客机的开关也记住
      mpBroadcastBattle();   // 顺手广播（客机自己的按钮状态由快照对齐）
      return;
    }
    /* 2026-10-20：客机的**斥力魔爆被动开关**（只作用于自己、且必须真有这条祈唤——房主权威校验）。 */
    if (data.op === 'repel-blast') {
      const a0 = core.currentActor;
      const mine = a0 && (a0.owner || 'host') === (data.player || 'host') && a0.invMech && a0.invMech.blastPush;
      if (!mine) { try { log('（联机）' + (data.player || '客机') + ' 的斥力开关被忽略：当前角色没有斥力魔爆'); } catch (e) {} return; }
      B.repelBlast = !!data.on;
      try { const st = OD.store.getSettings(); st.combat = st.combat || {}; st.combat.repelBlast = B.repelBlast; OD.store.saveSettings(st); } catch (e) {}
      mpBroadcastBattle();
      return;
    }
    /* 2026-10-06 联机加固：客机点「复原形态」/ 冒险界面「🐾 解除变身」⇒ 指令回房主执行。
       形态快照（formBackup）是**单位上的视图字段**，只在房主那份是真源；客机本地改会被下一次快照冲回来。
       与召唤物开关同款：不归属回合、先于 owner 校验处理（只允许复原**自己**那份角色）。 */
    if (data.op === 'wildoff') {
      const mine = (B.units || []).find(x => (x.owner || 'host') === (data.player || 'host') && x.formBackup);
      if (mine) { wildShapeOff(mine, { free: true }); mpBroadcastBattle(); }
      else { try { log('（联机）' + (data.player || '客机') + ' 请求解除变身，但名下没有处于形态中的角色'); } catch (e) {} }
      return;
    }
    const curAct = core.currentActor;
    if (!curAct || curAct.owner !== data.player) {
      /* 2026-10-05 真机（"客机左键点地不动"）排查：这里是**静默丢弃**——客机那边什么都看不到。
         写进战斗日志（日志随快照广播回客机），"谁的操作被谁挡了"两边立刻看得见。 */
      try {
        log('（联机）' + (data.player || '客机') + ' 的操作被忽略：当前行动者是 ' +
          (curAct ? curAct.name + '（主人 ' + (curAct.owner || 'host') + '）' : '（无）'));
      } catch (e) {}
      return;   // 只能操作自己回合的角色（AI 角色自动）
    }
    if (data.op === 'move') {
      if (curAct.isDown || curAct.isDead) return;
      /* 2026-10-05：动画播放中忽略新点地（与房主本地 onStageClick 同口径，防并行动画）。
         ⚠ 但**要说一声**：这句话原来静默 return ⇒ 客机点了没反应、两边都查不出为什么。
         log 会随快照广播回客机，客人自己就能看到"正在移动中，稍后再点"。 */
      /* 2026-10-05：动画播放中不再**丢**指令——攒下来，等这一段走完自动接着走
         （客机连点两下很常见，丢掉会让人以为"点了没反应"）。 */
      if (B.moving) {
        B._queuedMove = { id: curAct.id, x: data.x, y: data.y };
        log(curAct.name + ' 正在移动中——这次的点地已排队，走完自动继续');
        return;
      }
      // 2026-08-29 修：canOperateHost 是房主本地权限检查——客机指令 owner 校验已通过（删除误拒）
      /* 2026-10-05 真机（0-5）：「客机点地直接闪现移动」——原来这里**不带 animate**（同步应用）：
         房主一帧跳完，客机只收得到"起点/终点"两个快照 ⇒ 观感就是瞬移。
         改成与房主本地点地同一条路（分段匀速播放 + 逐帧广播，30ms 合并）⇒ 主客两端都看得到"走过去"。 */
      /* ⚠ 2026-10-05 用户真机（同机双窗口）：房主窗口在后台时 `requestAnimationFrame` **不跑**
         （浏览器行为），动画会一直卡在起点 ⇒ 表现就是"客机点了不动、切回主机才动"。
         ⇒ 后台标签页直接**同步落点**（不做动画），主客两端立刻一致；前台照常播动画。 */
      const canAnim = !(typeof document !== 'undefined' && document.hidden);
      moveUnit(curAct, data.x, data.y, { animate: canAnim });
      return;
    }
    if (data.op === 'attack') {
      const t = core.combatants.find(c => c.id === data.targetId);
      if (!t || t.isDead) return;
      // 2026-09-01 客机快捷攻击自动走位（原只查距离直接拒——客机近战够不到永远静默无动作）
      if (!inRange(curAct, t)) {
        if (!autoApproach(curAct, t, 5)) {
          log(curAct.name + ' 距 ' + t.name + ' 过远且移动力不足，无法近战攻击');
          return;
        }
      }
      core.performAttack(curAct, t);
      return;
    }
    if (data.op === 'skill') {
      // 2026-09-15 修（P5 遗留·刃之魔契）：契约武器的**形制**——客机只发一个形制 id，
      // 房主用自己那份 OD.PACT_WEAPONS 解析（不信客机带来的数值，口径同"客机 take 只认房主那份选项"）。
      // 必须在下面普通技能流程**之前**分流：它不是施法，而是"改默认武器骰 + 耗 1 动作"，
      // 落到 performSkill 会被当成技能释放（错）。
      if (data.pactWeapon) {
        const w = (OD.PACT_WEAPONS || []).find(x => x.id === data.pactWeapon);
        if (w) conjurePactBlade(curAct, w);
        return;
      }
      let sk = (curAct.skills || []).find(s => s.id === data.skillId);
      // 2026-09-16 持续形态：续放技能不在习得列表（core 现场派生）——房主用**自己的**授权重建，客机只发意图
      if (data.recast) {
        const rc = core.recastSkillFor(curAct);
        if (!rc) return;
        sk = rc.skill;
      }
      // 2026-08-30 修：动态技能/卷轴不在习得列表——本地数据重建（投掷/繁彩球是视图层临时构造）
      if (!sk && data.skillId && data.skillId.indexOf('throw:') === 0) {
        const it = OD.findItem(data.skillId.slice('throw:'.length));
        if (it) sk = makeThrowSkill(curAct, it);
      }
      if (!sk && data.skillId && data.skillId.indexOf('chromatic:') === 0) {
        const base = OD.SKILLS && OD.SKILLS['chromatic-orb'];
        const o = base && base.chromatic && base.chromatic.find(x => x.key === data.skillId.slice('chromatic:'.length));
        if (o) sk = makeChromaticSkill(o, base);
      }
      if (!sk && data.scrollId && OD.SKILLS && OD.SKILLS[data.skillId]) sk = OD.SKILLS[data.skillId];   // 卷轴：可能不是习得法术
      if (!sk) return;
      if (data.scrollId) { sk = Object.assign({}, sk, { scrollCast: true }); B.pendingScroll = data.scrollId; }   // 卷轴：不查法术位 + 房主登记待消耗
      if (data.ritual) sk = Object.assign({}, sk, { category: 'ritual', consume: 'ritual' });   // 仪式施法：不耗法术位 + 整回合
      if (data.throwId) B.pendingThrow = data.throwId;   // 背包投掷物消耗登记
      mpExecRemoteSkill(curAct, sk, data);
      return;
    }
    if (data.op === 'dash') {
      // 2026-08-30 修：客机疾走——消耗槽位 + 移动力 ×2 广播（原客机只本地改，房主不知情）
      // 2026-09-21：气点门控（武僧「疾步如风」）——客机不带 core，气点须由房主校验/扣减后才生效
      if (data.kiCost && (curAct.ki || 0) < data.kiCost) { log(curAct.name + ' 的气点不足（需 ' + data.kiCost + ' 点，剩 ' + (curAct.ki || 0) + '）'); return; }
      if (data.consume === 'bonus') { if (!core.useBonus()) return; }
      else if (!core.useAction()) return;
      if (data.kiCost) {
        curAct.ki -= data.kiCost;
        log(curAct.name + ' 消耗 ' + data.kiCost + ' 点气（剩 ' + curAct.ki + '/' + (curAct.kiMax || curAct.ki) + '）');
      }
      B.dashed = true; B.moves = curAct.speed * 2;
      log(curAct.name + (data.skillId === 'step-of-the-wind' ? ' 疾步如风！' : data.consume === 'bonus' ? ' 脚底抹油！' : ' 疾走！') + '移动力 ×2' + (data.consume === 'action' ? '（消耗动作）' : ''));
      mpBroadcastBattle();
      return;
    }
    if (data.op === 'flex') {
      // 2026-09-21 P2 灵活施法（客机）：房主权威校验附赠动作 + 资源守恒（客机不跑 core）
      if (core.bonusUsed) { log(curAct.name + ' 本回合附赠已用——灵活施法需附赠动作'); return; }
      if (!core.flexibleCast(curAct, data.mode, data.ring)) return;
      core.useBonus();
      mpBroadcastBattle();
      return;
    }
    if (data.op === 'cloud-move') {
      // 2026-09-05 云操控（客机）：引动自己专注中的死云/焚云 ≤10 尺（耗 1 动作）——房主权威执行 + 广播
      steerCloud(curAct, data.x, data.y);
      return;
    }
    if (data.op === 'bag-potion') {
      // 2026-08-30 修：客机药水——房主核心结算 + 背包消耗（客机无 core/无权威背包）
      const it = OD.findItem(data.itemId);
      if (!it || !(it.use && it.use.type === 'heal') || curAct.isDown || curAct.isDead) return;
      core.performSkill(curAct, {
        id: 'pot-heal', name: '治疗药水', category: 'item', target: 'self', consume: 'bonus',
        heal: true, damageDiceSides: it.use.dice ? diceSides(it.use.dice) : 4, damageBonus: it.use.bonus || 1
      }, [curAct]);
      const sess = OD.session.get();
      removeInvOne(sess, data.itemId);
      log(curAct.name + ' 饮用了' + it.name);
      mpBroadcastBattle();   // 2026-08-30：药水日志/HP 补广播（performSkill 的 skillResolved 广播先于 log 调用）
      if (OD.panelGame && OD.panelGame.renderSide) OD.panelGame.renderSide();   // 房主背包变更 → 快照广播
      return;
    }
    if (data.op === 'end-turn') { core.endTurn(); return; }
  }
  /** 召唤物自动判定（2026-08-31 按主人分旗：玩家只控制**自家**召唤物；AI 队友召唤物随 aiAuto——仅房主可关）
      2026-08-31 修：直接读召唤物 owner（= 施法者 owner，summonUnit 已设）——
      原只查 master（战斗内召唤物无 masterId → 恒 fallback 'host' → 联机房主按钮 key=房主名 ≠ 'host' → 按钮完全失效） */
  function summonAuto(u) {
    if (!u.summoned) return false;
    /* 2026-09-24：召唤物若没写 `owner`（老存档 / 早期战斗外召唤），按 `masterId` 找主人的归属——
       否则会被兜底成 'host'，而自动开关按**玩家名**记旗 ⇒ 两边对不上、开关点了没反应（用户真机）。 */
    let own = u.owner;
    if (!own && u.masterId && core) {
      const m = core.combatants.find(c => c.id === u.masterId);
      own = m && m.owner;
    }
    const owner = own || 'host';
    if (owner === 'ai') return B.aiAuto !== false;
    return !!B.autoSummonBy[owner];
  }
  function canOperateHost(u) { return (u.owner || 'host') === 'host'; }
  /** 2026-08-29 技能执行统一出口（战斗体验一致：客机复用 tryCastSkill 交互，最终执行点包装）：
      客机（remote）→ 完整交互状态（目标/升环/召唤位置/墙方向）打包指令发房主；房主 → 直接核心结算 */
  function mpExecSkill(u, s, targets, ro) {
    /* 2026-09-21 P2 超魔法（术士）：本次施法选中的超魔法随指令走——
       客机 → 房主（`d.mm`，房主权威校验/扣术法点）；房主 → 直接塞进 `ro` 给 core。
       **用掉即清**（拷贝已进 ro/d）：不清的话残留会污染下一次施法/甚至非施法技能。
       只对法术/戏法生效（非施法技能带 mm 会被 core 判为「不是法术」而整次拒绝）。 */
    const isCastSkill = (s.category === 'spell' || s.category === 'cantrip') && !s.scrollCast;
    const mm = (isCastSkill && B.skillMM && B.skillMM.length) ? B.skillMM.slice() : null;
    const mmOpts = mm ? (B.mmOpts ? Object.assign({}, B.mmOpts) : undefined) : undefined;
    if (mm) { B.skillMM = null; B.mmOpts = null; }
    if (B.remote) {
      const d = { skillId: s.id, targetIds: (targets || []).map(t => t.id) };
      if (mm) { d.mm = mm; if (mmOpts) d.mmOpts = mmOpts; }
      if (ro && ro.ring) d.ring = ro.ring;
      if (B.lastCastPos) { d.x = B.lastCastPos.x; d.y = B.lastCastPos.y; }
      if (B.summonPicks && B.summonPicks.length) d.picks = B.summonPicks.map(p => ({ x: p.x, y: p.y }));
      if (B.summonPick) d.summonType = B.summonPick;   // 2026-08-30 修：召唤类型（魔宠形态/骷髅vs僵尸）跨机传递
      if (B.wallDir) d.wallDir = B.wallDir;
      if (B.wallCells) d.wallLen = B.wallCells;   // 2026-09-30：墙的**实际格数**跨机传递（拖动定长）
      if (B.pendingScroll) d.scrollId = B.pendingScroll;   // 2026-08-30 修：卷轴（房主侧登记消耗 + scrollCast 不查法术位）
      if (B.pendingThrow) d.throwId = B.pendingThrow;      // 2026-08-30 修：背包投掷物消耗登记
      if (s.consume === 'ritual') d.ritual = true;         // 2026-08-30 修：仪式施法（不耗法术位 + 整回合）
      if (s.recurringCast) d.recast = true;                // 2026-09-16 持续形态：房主按自己那份授权重放（不信客机带来的技能数据）
      /* 2026-10-20 用户第 3/8 条（荒野形态面板选形）：**选中的形态 id 必须随指令走**——
         原来客机只把 B.formPick 写在自己那份镜像上，房主收不到 ⇒ 客机选什么都是房主那边 AI 选形。 */
      if (B.formPick) d.form = B.formPick;
      B.formPick = null;
      B.skillMode = null; B.skillRing = null; B.summonPicks = null; B.summonPick = null; B.concTag = null;
      B.wallDir = null; B.wallFrom = null; B.wallCells = 0; B.wallBad = null;
      B.multiPicked = null; B.pendingScroll = null; B.pendingThrow = null;
      mpBattleOp('skill', d);
      return;
    }
    if (enemyCounterCast(u, s)) return;   // 2026-08-31 敌方反制卷轴拦截（法术被取消——见 helper）
    if (mm) ro = Object.assign({}, ro || {}, { mm, mmOpts });   // 房主本地路径：超魔法进结算入参
    core.performSkill(u, s, targets, ro);
  }
  /** 2026-08-31 用户：敌方法术反制卷轴自动反制——玩家/队友施法时，有反制卷轴的敌方消耗反应取消该法术
      （日志标注卷轴；每回合一次反应；返回 true = 已反制，调用方不再执行） */
  function enemyCounterCast(u, s) {
    if (!u || !u.isPlayer || core.reactionUsed || !s ||
      !(s.category === 'spell' || s.category === 'cantrip' || s.category === 'ritual')) return false;
    const counter = core.combatants.find(c => !c.isPlayer && c.isAlive && !c.isDown && !core.hasTag(c, 'inactive') &&
      (c.skills || []).some(x => x.id === 'counterspell' && x.scrollCast));
    if (!counter) return false;
    core.useReaction();
    log('🛡 ' + counter.name + ' 反制了「' + s.name + '」——使用的是法术卷轴！');
    B.skillMode = null; B.skillRing = null; B.multiPicked = null; B.summonPicks = null;
    B.wallFrom = null; B.wallCells = 0; B.wallBad = null;
    return true;
  }
  /** 房主：远端技能结算（复现 tryCastSkill 最终段——客机已选目标/落点） */
  function mpExecRemoteSkill(u, sk, d) {
    if (enemyCounterCast(u, sk)) return;   // 2026-08-31 客机施法同样可被敌方反制卷轴取消
    // 2026-08-31 用户①：客机弹道法术同样 LOS 校验（权威端——防客机绕过本地拦截）
    const t0 = core.combatants.find(c => c.id === (d.targetIds || [])[0]);
    /* 2026-10-06 Phase 2（`ignoreLineOfSight`）：MOD 法术勾了「无视视线」（魔法飞弹那种自动巡航）
       ⇒ 不做弹道遮挡拦截，照常放行；没勾的（灼热射线那类）维持原样。 */
    if (t0 && losBlocked(u, sk, t0.x, t0.y)) {
      log('⚠ ' + sk.name + ' 的弹道路径被障碍物遮挡——施法指令被拒绝');
      return;
    }
    /* 2026-10-06（批 D 的**联机加固**）：房主权威复核两个目标门控 —— 客机的本地门控只是即时反馈，
       真闸门在这里（拒绝必须写日志：日志随快照回客机，否则客机只看到"点了没反应"）。 */
    if (sk && sk.mode === 'corpse') {
      const cx0 = d.x != null ? d.x : u.x, cy0 = d.y != null ? d.y : u.y;
      const near = (B.deaths || []).some(x => x && x.x != null && x.y != null && Math.hypot(x.x - cx0, x.y - cy0) <= CELL * 1.2);
      if (!near) { log('🦴 「' + sk.name + '」只能对**尸体**使用——这里没有尸体（指令已拒绝）'); return; }
    }
    if (sk && sk.mode === 'ally-undead' && t0 && !unitTypeMatch(t0, '不死生物')) {
      log('🦴 「' + sk.name + '」只能对**不死生物**使用——' + t0.name + ' 不是亡灵（指令已拒绝）'); return;
    }
    // 2026-09-01 近战自动走位（客机指令权威端）：够不到 → 走尽可能远（partial）；仍够不到 → 拒绝
    if (t0 && (sk.range || 5) <= 5 && !inRange(u, t0, sk.range || 5)) {
      if (autoApproach(u, t0, sk.range || 5)) {
        render();
        mpBroadcastBattle();   // 走位广播（客机看到自己走近后继续结算）
      } else {
        log(u.name + ' 距离太远（' + sk.name + ' 射程 ' + (sk.range || 5) + ' 尺）且移动力不足');
        return;
      }
    }
    const targets = (d.targetIds || []).map(id => core.combatants.find(c => c.id === id)).filter(Boolean);
    // 2026-09-01 溅射并入（客机指令权威端——与 tryCastSkill 同规则：冰刃/棘雹术 5 尺内豁免 AOE）
    if (sk.save && sk.save.radius && t0) {
      core.combatants.forEach(t => {
        if (t.isAlive && t !== t0 && !targets.some(x => x === t) &&
          Math.hypot(t.x - t0.x, t.y - t0.y) < sk.save.radius * CELL + tokenRadius(t)) targets.push(t);
      });
    }
    // 2026-09-21 P2 超魔法：客机指令带来的超魔法（`d.mm`）由房主权威校验与扣点
    let ro = d.ring ? { ring: d.ring } : undefined;
    if (d.mm && d.mm.length) ro = Object.assign({}, ro || {}, { mm: d.mm, mmOpts: d.mmOpts });
    // 2026-08-30 修：落点跨机传递（原只 summon/wall/area 分支设置——单体地形/元素反应/溅射落点缺失）
    if (d.x != null && d.y != null) B.lastCastPos = { x: d.x, y: d.y };
    if (sk.summon) {
      B.summonPicks = d.picks || (d.x != null ? [{ x: d.x, y: d.y }] : []);
      B.summonPick = d.summonType || B.summonPick;   // 2026-08-30 修：客机选的召唤类型（原恒回退默认类型）
      B.lastCastPos = B.summonPicks[0] || null;
      core.performSkill(u, sk, [], ro);
      return;
    }
    if (sk.wall) {
      const cx = d.x, cy = d.y;
      B.lastCastPos = { x: cx, y: cy };
      const ang = Math.atan2(cy - u.y, cx - u.x);
      B.wallDir = { x: Math.cos(ang), y: Math.sin(ang) };
      B.wallRing = d.ring || B.skillRing;   // 2026-08-30 修：客机升环墙伤害（原取房主 B.skillRing 恒 null）
      B.wallCells = d.wallLen || 0;         // 2026-09-30：客机按房主拖出的实际格数建墙
      core.performSkill(u, sk, [], ro);
      return;
    }
    if (sk.teleport) {
      B.lastCastPos = { x: d.x, y: d.y };
      core.performSkill(u, sk, [], ro);
      teleportUnit(u, d.x, d.y);   // 2026-08-31 C13：瞬闪（禁滑动）
      log(u.name + ' ' + sk.name + '——瞬移到 ' + Math.round(d.x / CELL) + ',' + Math.round(d.y / CELL) + ' 处！');
      mpBroadcastBattle();
      return;
    }
    /* 2026-10-09 用户第 4 条（真机：「圆心不在自己脚下」）——
       自身为中心的技能（target:'self' 的领域/光环类，如瓦尔克拉娜·负能领域）：
       落点必须 = **施法者脚下**。原来一律取鼠标点选处 ⇒ 圈画在别处，玩家看到的"初始范围"就是错的。
       判定放在 area 分支之前（self 类不走 area 分支，但同样要把 lastCastPos 摆正）。 */
    /* 2026-10-20 荒野形态：客机传来的形态 id 只在**这一次施法**期间挂到 B 上（与房主本地面板同口径），
       施法结束立刻还原——绝不能让它残留到下一个变身/下一个技能。 */
    const withForm = fn => {
      const prev = B.formPick || null;
      if (d.form) B.formPick = d.form;
      try { return fn(); } finally { B.formPick = prev; }
    };
    if (!targets.length && (sk.target === 'self' || sk.origin === 'self' || sk.shape === 'ring')) {
      B.lastCastPos = { x: u.x, y: u.y };
      withForm(() => core.performSkill(u, sk, sk.target === 'self' ? [u] : [], ro));
      return;
    }
    if (targets.length) { withForm(() => core.performSkill(u, sk, targets, ro)); return; }
    if (sk.target === 'area') {
      const cx = d.x, cy = d.y;
      let inRange = [];
      if (sk.shape === 'ring') inRange = R.CombatCore.hitRing(core.combatants, u.x, u.y, sk.radius, CELL, tokenRadius(u)).filter(t => t !== u);
      else if (sk.shape === 'line') inRange = R.CombatCore.hitLine(core.combatants, u.x, u.y, cx, cy, sk.line.length, sk.line.width, CELL, tokenRadius(u) * 0.5).filter(t => t !== u);
      else if (sk.shape === 'cone') inRange = R.CombatCore.hitCone(core.combatants, u.x, u.y, cx, cy, sk.cone.length, sk.cone.width, CELL, tokenRadius(u) * 0.5).filter(t => t !== u);
      else inRange = core.combatants.filter(t => t.isAlive && !t.isDead && t !== u &&
        Math.hypot(t.x - cx, t.y - cy) <= (sk.radius || 1) * CELL + tokenRadius(u) + tokenRadius(t));
      if (sk.heal) inRange = inRange.filter(t => t.isPlayer);   // 2026-08-30 修：AOE 治疗只对友方（对齐 tryCastSkill——原重算含敌方）
      B.lastCastPos = { x: cx, y: cy };
      core.performSkill(u, sk, inRange, ro);
      return;
    }
    core.performSkill(u, sk, targets, ro);
  }

  /* ---------------- 装配 ---------------- */
  function start(opts) {
    setup(opts.scene || {}, opts.party, opts.enemies || [], opts.mode, false, !!opts.cheatFight, opts.intro || '',
      opts.surprised || null);   // 2026-10-20 用户第 14 条：突袭（第一回合被突袭方直接跳过）
    /* 2026-11-21 AI v2：战斗开始生图（房主才执行；cheat/spawn 测试战不触发）。 */
    try {
      if (!opts.cheatFight && OD.artAuto && OD.artAuto.onBattle) OD.artAuto.onBattle(OD.session && OD.session.get ? OD.session.get() : null, opts.scene || null);
    } catch (e) {}
  }
  function restore(save) {
    setup(save.scene || {}, save.party, save.enemies || [], 'opendice', true, false, '');
  }
  /* ---------------- 2026-10-05 用户 I-5：战斗中存档 / 读档恢复战斗 ----------------
     用户口径：「如果读取的存档正在进行战斗，需要读取保存战斗时的状态，并在读档时重新加载战斗」+
     「如果存档战斗中进行存档，需要在存档档位提醒玩家」+「单机支持的话，得注意原本是玩家的单位，
     单机启动后记得变 AI」。
     ⚠ 只存重放所需：场景 + 参战单位**全字段** + 先攻序/当前回合/回合数/阶段 + 移动力 + 日志/地形/击杀/开关。
       战斗里的一切可变状态都在 `Combatant` 上（HP/效果/法术位/动作槽/位置），而它的构造器本来就是
       JSON 反序列化兼容的 ⇒ 直接 `new R.Combatant(存档数据)` 还原。
     代价：战斗中的档会比普通档大（单位带 skills 全文）——这是「能接着打」必须付的。 */
  /* 2026-10-06 真机（用户 I-5「没有效果」）：原来这条链**从头到尾都可能静默返回 null**
     （没战斗 / 打完了 / 单位序列化失败），玩家只看到「存了档但没有战斗现场」。
     ⇒ 把「为什么没带上」记成一句话，保存界面与 toast 直接念给玩家听。 */
  let saveBlock = null;   // 最近一次 captureForSave 返回 null 的原因 {reason,text}（成功则清空）
  /* 2026-10-06 真机（用户 I-5：「你把关键信息都控制台打印一下，我贴给你看」）：
     存档/读档这条链上的每一步都打一行 `[I5]`（控制台 + 环形缓冲 40 条，`i5` 指令回放）。
     ⚠ 只打**判据与结果**，不打整份战斗数据（那会把控制台刷爆）。 */
  const saveTrace = [];
  function traceSave(msg) {
    const line = '[' + new Date().toTimeString().slice(0, 8) + '] ' + msg;
    saveTrace.push(line);
    if (saveTrace.length > 40) saveTrace.shift();
    try { console.log('[I5] ' + msg); } catch (e) {}
  }
  /** 现在这一份档能不能带上战斗现场？判据与 `captureForSave` **同一处**（保存界面/槽位说人话用）。 */
  function battleSaveStatus() {
    if (!B || !core) return { ok: false, reason: 'no-battle', text: '当前不在战斗中' };
    if (B.winner || core.phase === R.TurnPhase.CombatEnded) return { ok: false, reason: 'ended', text: '这场战斗已经结束' };
    return { ok: true, reason: '', text: '第 ' + (B.round || 1) + ' 轮 · ' + core.combatants.length + ' 个单位' };
  }
  function captureForSave() {
    const st = battleSaveStatus();
    if (!st.ok) {
      saveBlock = st;
      traceSave('captureForSave ⇒ 不带战斗现场（' + st.reason + '：' + st.text + '）' +
        '｜B=' + (!!B) + ' core=' + (!!core) + ' winner=' + (B && B.winner ? B.winner : '—') + ' phase=' + (core && core.phase));
      return null;   // 打完/没打都不用恢复
    }
    let units;
    try { units = JSON.parse(JSON.stringify(core.combatants)); }
    catch (e) {
      saveBlock = { ok: false, reason: 'serialize', text: '单位数据无法序列化（' + ((e && e.message) || e) + '）' };
      traceSave('captureForSave ⇒ **单位序列化失败**：' + saveBlock.text + '（这就是「存了档但没恢复战斗」的原因，把这一行贴回来）');
      console.warn('⚠ 战斗现场没能存进档：' + saveBlock.text + '（该档将不恢复战斗）', e);
      return null;
    }
    saveBlock = null;
    const snap = {
      v: 1,
      scene: JSON.parse(JSON.stringify(B.scene || {})),
      mode: B.mode || 'opendice',
      units: units,
      order: (B.order || []).map(c => c.id),
      current: core.currentActor ? core.currentActor.id : null,
      round: B.round || 1,
      phase: core.phase,
      moves: B.moves || 0,
      /* 2026-10-20 用户第 9 条：**本回合动作/附赠/反应状态也要存**——
         它们是 core 上的字段（不在单位上），原来整份快照没带 ⇒ 读档后要么白送一个动作，
         要么（真机）玩家看着"轮到自己却什么都点不了、只能结束回合"。 */
      acted: !!core.actionUsed, bonus: !!core.bonusUsed, reaction: !!core.reactionUsed,
      surge: !!core.surgeUsed,
      log: (B.log || []).slice(-120),
      groundFx: JSON.parse(JSON.stringify(B.groundFx || [])),
      kills: JSON.parse(JSON.stringify(B.kills || [])),
      deaths: (B.deaths || []).slice(),
      keyEvents: JSON.parse(JSON.stringify(B.keyEvents || [])),
      autoSummonBy: Object.assign({}, B.autoSummonBy || {}),
      nonLethal: !!B.nonLethal,
      aiAuto: B.aiAuto !== false,
      cheatFight: !!B.cheatFight
    };
    /* 成功也留一行：真机上「到底有没有存进去」以前只能靠读档猜。 */
    traceSave('captureForSave ⇒ **带上了战斗现场**（第 ' + snap.round + ' 轮 · ' + units.length + ' 个单位 · ' +
      '约 ' + Math.round(JSON.stringify(units).length / 1024) + 'KB）');
    return snap;
  }
  /** 读档：从快照恢复一场战斗（返回 true = 已经进入战斗界面）。
      ⚠ **单机读档**（不在房间里）：原本属于别的玩家的单位一律转 AI 队友——否则它们会停在
        「等一个不在场的玩家」的状态，战斗永远轮不到它们（用户 I-5 明确要求）。 */
  function resume(snap) {
    if (!snap || !snap.units || !snap.units.length) {
      traceSave('resume ⇒ 失败：快照为空或没有单位列表（snap=' + (!!snap) + ' units=' + (snap && snap.units ? snap.units.length : '—') + '）');
      return false;
    }
    traceSave('resume ⇒ 开始恢复（第 ' + (snap.round || 1) + ' 轮 · ' + snap.units.length + ' 个单位 · phase=' + snap.phase + '）');
    /* ① 先用快照里的单位起一场（走 sp.units 通道：buildEnemies 照单全收，随后被整表替换），
          这样 setup 的脚手架（清场/相机/接线/事件）与我们自己起战斗时完全一致。 */
    setup(snap.scene || {}, [], [{ units: snap.units }], snap.mode || 'opendice', true, !!snap.cheatFight, '');
    if (!B || !core) { traceSave('resume ⇒ 失败：setup 之后没有 B/core（B=' + (!!B) + ' core=' + (!!core) + '）'); return false; }
    /* ② 整表替换成还原出来的 Combatant 实例（存档里那份是纯数据，没有原型/取值器）。 */
    let restored;
    /* ⚠ `Combatant` 构造器只吃**白名单字段**（x/y/init/oppReady/cr… 都不在里面，它们是视图层后挂的）
       ⇒ 必须 `Object.assign` 把存档那份整个盖回去，否则单位会没有坐标（实测：位置变 null）。 */
    try { restored = snap.units.map(d => Object.assign(new R.Combatant(d), d)); } catch (e) { traceSave('resume ⇒ 失败：单位还原异常 ' + ((e && e.message) || e)); console.warn('恢复战斗：单位还原失败', e); return false; }
    const byId = {};
    restored.forEach(c => { byId[c.id] = c; });
    core._combatants.length = 0;
    restored.forEach(c => core._combatants.push(c));
    B.units = restored;
    const ord = (snap.order || []).map(id => byId[id]).filter(Boolean);
    B.order = ord.length === restored.length ? ord : restored.slice();
    const ci = B.order.findIndex(c => c.id === snap.current);
    core._actorIndex = ci >= 0 ? ci : 0;
    core.currentActor = B.order[core._actorIndex] || B.order[0] || null;
    B.round = Math.max(1, snap.round || 1);
    B._lastActorIdx = core._actorIndex;
    core.phase = snap.phase || R.TurnPhase.PlayerTurn;
    core.nonLethal = !!snap.nonLethal;
    /* 2026-10-20 用户第 9 条（读档后首回合不能操控）：恢复**本回合资源状态**。
       ⚠ 这两个字段是 core 级（不是单位级）：原来读档时 setup→startCombat 会给"先攻第一位"
       开一个新回合（把动作/附赠都重置），而 resume 又把当前行动者改成存档里那位 ⇒
       两套状态打架。现在按存档里的真实状态覆盖；老档没有这些字段 ⇒ 默认 false（与从前一致）。 */
    core.turnCount = Math.max(1, snap.round || 1);
    if (snap.acted != null) core._actionUsed = !!snap.acted;
    if (snap.bonus != null) core._bonusUsed = !!snap.bonus;
    if (snap.reaction != null) core._reactionUsed = !!snap.reaction;
    if (snap.surge != null) core._surgeUsed = !!snap.surge;
    /* ③ 视图层状态 */
    B.moves = snap.moves || 0;
    B.log = (snap.log || []).slice();
    B.groundFx = snap.groundFx || [];
    B.kills = snap.kills || [];
    B.deaths = snap.deaths || [];
    B.keyEvents = snap.keyEvents || [];
    B.autoSummonBy = Object.assign({}, snap.autoSummonBy || {});
    B.repelBlast = snap.repelBlast !== false;   // 2026-10-20：客机被动开关状态
    B.nonLethal = !!snap.nonLethal;
    B.aiAuto = snap.aiAuto !== false;
    /* ④ 单机：别的玩家的角色转 AI 队友（多人房间里保持原样，等他们回来） */
    const mpOn = !!(OD.net && OD.net.connected && OD.net.roomId);
    /* 2026-10-20 用户第 9 条：**房间里的读档必须把控制权同步到战斗单位上**。
       多人读档入口（loadIntoRoom）会把会话里房主的角色从 'host' 改成房主的显示名（如 '111'），
       但战斗快照里的单位还留着存档时的 owner（可能是 'host'）⇒ canOperate() 按名字比对失败
       ⇒ 房主"点自己的角色没反应"。这里以**会话里那份**为准（它才是本房间的控制权裁决）。 */
    if (mpOn) {
      try {
        const sess0 = OD.session.get();
        ((sess0 && sess0.party) || []).forEach(p => {
          const c = restored.find(u => u.id === p.id);
          if (!c || !c.isPlayer) return;
          c.owner = p.owner || c.owner || 'host';
          c.ai = !!p.ai;
        });
      } catch (e) {}
    }
    if (!mpOn) {
      restored.forEach(c => {
        const own = c.owner || 'host';
        if (c.isPlayer && !c.ai && own !== 'host') {
          c.ai = true;
          B.log.push('🤖 ' + c.name + '（原属 ' + own + '）本机单机游玩——改由 AI 接管');
        }
      });
    }
    /* 2026-10-06：**按读档后的会话归属对齐单位**（多人房间也要）——读档时 `mpTakeOverDropped` /
       `panel-multiplayer.loadIntoRoom` 可能刚把掉线玩家的角色改成 AI，而那些改动发生在**本场战斗建立之前**，
       不同步的话战斗会停在「等一个不在场的玩家」上。⚠ 只从会话往战斗里**写 true**，绝不反向清除。 */
    try {
      const sess = OD.session.get();
      ((sess && sess.party) || []).forEach(p => {
        const c = restored.find(u => u.id === p.id);
        if (!c || !c.isPlayer) return;
        if (p.ai === true || p.owner === 'ai') { c.ai = true; c.owner = 'ai'; }
      });
    } catch (e) {}
    /* 2026-10-21：底栏「⚖ 非致命」按钮的文案跟着**存档里的** B.nonLethal 走（读档后别显示反）。 */
    syncNonLethalBtn();
    B.log.push('⚔ 从存档恢复战斗（第 ' + B.round + ' 轮 · ' +
      (core.currentActor ? core.currentActor.name + ' 的回合' : '无行动者') + '）');
    try { renderLog(); } catch (e) {}
    /* 2026-10-20 用户第 9 条：**补跑一次"回合开始"的视图侧**（规则侧不动——不能重掷充能/重复地形伤害）。
       原来 resume 直接 render：B.sel 还停在 setup 里 startCombat 选中的那个人（不是存档当前行动者），
       于是玩家点自己的角色没反应；AI 当前行动者的回合也不会自动跑（要等到下一轮）。 */
    try {
      const act0 = core.currentActor;
      B.round = Math.max(1, snap.round || 1);
      B.moves = snap.moves || 0;
      B.sel = (act0 && act0.isPlayer && canOperate(act0)) ? act0 : null;
      B.movesWarned = {};
      B.mvWarn = null;
      B.skillMode = null; B.confirmSkill = null; B.skillRing = null; B.concTag = null;
      B.moveMode = false; B.cloudMove = false; B.pick = null;
      if (act0 && !act0.isPlayer && !act0.isDown && !act0.isDead && core.phase !== R.TurnPhase.CombatEnded) {
        scheduleEnemyAct(act0);
      } else if (act0 && act0.isPlayer && act0.ai && !act0.isDown && !act0.isDead && B.aiAuto) {
        scheduleSummonAct(act0, true);
      } else if (act0 && act0.isPlayer && act0.summoned && summonAuto(act0) && !act0.isDown && !act0.isDead) {
        scheduleSummonAct(act0);
      }
    } catch (e) { console.warn('读档恢复回合视图失败（不影响可玩性）', e); }
    render();
    OD.router.show('battle');
    /* 房主在房间里读档：把恢复后的战场广播给客机（loadIntoRoom 那条路已自己补发，这里覆盖"继续游戏页读档"）。 */
    try { if (mpHost()) mpBroadcastBattle(); } catch (e) {}
    traceSave('resume ⇒ **成功**：进入战斗界面（第 ' + B.round + ' 轮 · ' + restored.length + ' 个单位 · 当前 ' +
      (core.currentActor ? core.currentActor.name : '无') + '）');
    return true;
  }

  function setup(scene, party, enemySpecs, mode, isRestore, cheatFight, intro, surprise) {
    /* 2026-10-20 用户第 7 条：开战先把「升级」面板关掉——否则玩家被卡在一个"战斗已经开始、
       升级界面还盖着战场"的状态里（房主点开始/客机收快照两条路都要）。 */
    try { if (OD.panelGame && OD.panelGame.closeLevelUpIfOpen) OD.panelGame.closeLevelUpIfOpen(); } catch (e) {}
    scene = scene || {};   // 2026-08-31 修：fight 指令传 null 场景（无剧本）→ 随机障碍生成 scene.obstacles 崩 → 战斗起不来（fight 失效）
    if (timer) { clearTimeout(timer); timer = null; }
    if (aiWatchdog) { clearTimeout(aiWatchdog); aiWatchdog = null; }   // 2026-08-30 新战斗清 AI 看门狗
    if (bcTimer) { clearTimeout(bcTimer); bcTimer = null; }   // 2026-08-30 新战斗清状态广播节流
    // 2026-08-31 用户④：所有战斗随机生成 2-4 个简单矩形障碍（测寻路；无场景障碍时生效；
    // 中间区域随机（避开玩家左 2 列/敌人右 2 列出生区）；副本化——调用方场景对象不受影响）
    if (!(scene.obstacles || []).length && (scene.gridWidth || 14) >= 10) {
      const W = scene.gridWidth || 14, H = scene.gridHeight || 9;
      const obs = [];
      const n = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) {
        let placed = false;
        for (let tryk = 0; tryk < 12 && !placed; tryk++) {   // 2026-08-31 修：重叠丢弃后重试——保证放满 n 个（原随机序列差时放不满）
          const ow = 1 + Math.floor(Math.random() * 2), oh = 1 + Math.floor(Math.random() * 2);
          const ox = 3 + Math.floor(Math.random() * Math.max(1, W - 5 - ow));
          const oy = 1 + Math.floor(Math.random() * Math.max(1, H - 2 - oh));
          if (!obs.some(o => ox < o.x + o.w + 1 && ox + ow + 1 > o.x && oy < o.y + o.h + 1 && oy + oh + 1 > o.y)) {
            obs.push({ x: ox, y: oy, w: ow, h: oh });
            placed = true;
          }
        }
      }
      scene = Object.assign({}, scene, { obstacles: obs });
    }
    // 2026-09-15 自适应格距（必须在任何 px() 布点**之前**）：把整张地图缩到能塞进战场可视区，
    // 免得随机大图（fight_N 最大 18×14）只能靠滚动、滑到最上也看不全。测试环境无真实尺寸 → 基准 46 不变。
    // 2026-09-18 用户②：改走 resetCam（= 记下自适应格距 FIT_CELL + 倍率归 1），后续滚轮缩放以它为基准。
    resetCam(scene);
    // 清空上一场战场：stage 只在首次创建且被复用（token/尸体/拾取菜单留在旧 stage 上 → 新战斗不残留）
    const prevField = document.getElementById('battleField');
    if (prevField) prevField.innerHTML = '';
    rxnSeq++;   // 2026-09-02 反应面板跨战斗防护：新战斗使旧面板计时器失效
    B = {
      mode, scene, seq: ++battleSeq,   // 2026-08-29 战斗序号（广播——客机换战斗清战场）
      enemySpecs: enemySpecs.slice(),
      units: [],                        // Combatant 列表（x/y = 像素中心坐标）
      order: [],                        // 先攻序
      sel: null,
      winner: null,
      log: [],
      moves: 0,                         // 本回合剩余移动力（尺）
    overAsk: null,                     // 2026-10-02 用户第 10 项 B：够不到时"等第二次点击确认"的落点 { id, x, y }
      dashed: false,
      skillMode: null,                  // 正在准备释放的技能（点目标模式）
      confirmSkill: null,               // 待确认的自身技能（点击闪烁 → 再点释放 → 右键取消，防误触）
      summonPick: null,                 // 召唤类型选择（pickSummonType 弹层选中后的 SUMMONS key）
      summonPicks: null,                // 召唤位置标记（2026-08-24：多召唤物逐个指定地面位置 [{x,y},...]）
      skillRing: null,                  // 升环施放环位（pickUpcastRing 选中；performSkill 传 opts.ring）
      concTag: null,                    // 专注打断提示（跟随鼠标："将打断专注：X"）
      moveMode: false,                  // 移动模式（点击地面连续移动，不耗动作）
    mvWarned: {},                     // 2026-10-02 用户第 20 项：本回合已经喊过"移动力不足"的单位（日志只喊一次）
      cloudMove: false,                 // 2026-09-05 移云模式（死云/焚云引动选方向，耗 1 动作）
      moving: false,                    // 2026-09-01 移动动画播放中（点地锁定——防并行动画）
      inspect: null,                    // 调查目标（左侧调查列，点单位显示）
      skillInfo: null,                  // 2026-10-14 用户第 1 条：点日志里的技能名 ⇒ 右栏开技能详情卡
      pick: null,                       // 重叠拾取菜单（{hits, x, y}）
      groundFx: [],                     // 地形效果（灼烧地面/冰面/毒云/沉默场/感电场，tag 系统）
      lastCastPos: null,                // 最近一次范围法术落点（生成地形用）
      // 借机攻击（2026-08-31 用户规则重做）：每单位 oppReady 状态字段（借机者自己回合开始恢复，
      // 消耗后等自己过回合——原 usedOA/usedOAPlayers 双 Set + 先攻首位清空已废弃）
      autoSummon: false,                // 自动召唤物开关（2026-08-25：开启后召唤物 AI 自己过回合，按钮文本切换）
      pendingScroll: null,              // 2026-08-25：卷轴释放待消耗（skillResolved 时移除，取消/失败不消耗）
      pendingThrow: null,               // 投掷物待消耗（背包物品投掷后移除；装备武器不消耗）
      keyEvents: [],                    // 2026-08-31 关键事件摘要（杀死/救活/倒地/死亡豁免——LLM 战况用，非全量日志）
      kills: [],                        // 2026-09-29 gr175：**结构化击杀记录**（target/attacker/playerKill——友军误伤判定用）
      deaths: [],                       // 2026-08-31 死亡名单（战斗中实时记录，战斗结束追加日志）
      cheatEnded: false,                // 2026-08-31 用户：end 作弊指令结束 → 战斗结果不交 DM 不触发合并（方便反复测试）
      aiAuto: aiAutoDefault(),          // 2026-08-31 用户：AI 队友战斗开关；2026-09-16 用户⑥：改读设置（冒险界面可设、跨战斗保留；关闭 → 房主手动控制；仅房主可见）
      nonLethal: (OD.store.getSettings().combat || {}).nonLethal === true,   // gr178：**跨战斗记住**（团队开关，设置层持久化）
      /* 2026-10-20 用户第 15 条：斥力魔爆开关（跨战斗记住；默认开 = 与历史行为一致） */
      repelBlast: ((OD.store.getSettings().combat || {}).repelBlast !== false),
      autoSummonBy: {},                 // 2026-08-31 用户：召唤物开关分玩家（{ 玩家名: bool }——各控自家召唤物；缺省 = 手动）
      cheatFight: !!cheatFight          // 2026-08-31 用户：作弊指令（fight_x）进入的战斗——正常结束也不触发合并（DM 不读档案外怪物）
    };
    /* gr194（H2）：LLM 接管战斗的运行时状态（默认关 = settings.combat.llmBattle）。
       ⚠ 用赋值而不是塞进字面量：这个对象字面量很长，少个逗号就会把整场战斗弄崩（本项目的老教训）。 */
    B.llmCalls = 0;        // 本场已请求次数（上限 settings.combat.llmBattleMax）
    B.llmBusy = false;     // 请求在途（看门狗据此续时间，不跳回合）
    B.llmTried = {};       // 本回合已让 LLM 试过的单位（回落时避免再次请求，防死循环）
    B.llmLogCursor = 0;    // 上次请求时的日志游标（「每一步的战场变化」= B.log 切片）
    B.round = 1;           // 第几轮（gr250 补：原来只有 core.turnCount，而它根本没定义过）
    B._lastActorIdx = 0;
    /* 2026-10-02 用户第 17 项：新战斗**不再把召唤物开关清成手动**——先从设置里按玩家名恢复
       （房主/单机读本机设置；客机等快照里的 autoSummonBy，见 setRemote）。 */
    if (!B.autoSummonBy || !Object.keys(B.autoSummonBy).length) {
      B.autoSummonBy = Object.assign({}, autoSummonPrefs());
    }
    const asBtn = $('btnAutoSummon');
    if (asBtn) {
      const on0 = !!B.autoSummonBy[summonBtnKey()];
      asBtn.textContent = on0 ? '🤖 召唤物：自动' : '🤖 召唤物：手动';
      asBtn.classList.toggle('on', on0);
    }
    // 2026-08-31 用户：AI 队友开关复位（默认自动——AI 槽/掉线角色回合自动行动）；**仅房主/单机可见**（客机隐藏）
    /* 2026-10-02 用户第 17 项：文案/高亮**按 B.aiAuto 画**——原来硬编码成"自动 + on"，
       玩家在冒险界面设成"手动"后，一进战斗按钮又显示"自动"（战斗内外不同步的另一半根因）。 */
    const aiBtn = $('btnAiAuto');
    if (aiBtn) {
      aiBtn.style.display = (OD.net && OD.net.me && OD.net.me.isHost === false) ? 'none' : '';
      aiBtn.textContent = B.aiAuto ? '🤖 AI 队友：自动' : '🤖 AI 队友：手动';
      aiBtn.classList.toggle('on', !!B.aiAuto);
    }
    /* 2026-10-21 用户真机：非致命回到**底栏**（技能条「被动」只留斥力）。
       状态真源没动：settings.combat.nonLethal → B.nonLethal → core.nonLethal，切换入口只有 toggleNonLethal。
       这里只负责把按钮文案画对（开战/读档/跨战斗都要复位）。 */
    syncNonLethalBtn();
    const flBtn = $('btnBattleFlee');
    if (flBtn) flBtn.disabled = !!(OD.net && OD.net.me && OD.net.me.isHost === false);
    /* 2026-10-02 用户第 24 项（真机：「进战斗，上一场战斗日志没清」）：B.log 每次都重置成空数组，
       但**日志区的 DOM 没人重画**——renderLog() 原来只在客机快照那条路被调用
       （pushLog 是"追加一行"，不会清旧的）⇒ 上一场的行一直留在面板上。 */
    renderLog();
    // 站位：玩家用 scene.spawns 前 N 个（无则左方阵），敌人右方阵
    const pSpawns = (scene.spawns || []).filter(sp => sp.isPlayer);
    const partyUnits = party.map((p, i) => {
      const c = toCombatant(p, true);
      if (pSpawns[i]) { c.x = px(pSpawns[i].x); c.y = px(pSpawns[i].y); }
      else { c.x = px(1 + (i % 2)); c.y = px(1 + Math.floor(i / 2)); }
      return c;
    });
    const enemyUnits = buildEnemies(enemySpecs, scene);
    B.units = partyUnits.concat(enemyUnits);
    /* 2026-10-20 用户第 14 条：「还没有做被突袭机制，就是小队被突袭的话，第一回合会全过掉」
       ——`surprise` 支持 'party' / 'enemies' / 'all' / [单位id] / true(=队伍)。
       被突袭方在**自己的第一个回合**直接跳过（规则层 `_startTurn` 判 `u.surprised`）。 */
    (function applySurprise() {
      if (!surprise) return;
      const ids = Array.isArray(surprise) ? surprise.map(String) : null;
      const hit = u => ids ? ids.indexOf(u.id) >= 0
        : (surprise === 'enemies' ? !u.isPlayer : surprise === 'all' ? true : !!u.isPlayer);
      const who = B.units.filter(u => u && !u.isDead && hit(u));
      if (!who.length) return;
      who.forEach(u => { u.surprised = true; });
      log('😵 突袭！' + who.map(u => u.name).join('、') + ' 被打了个措手不及——第一回合直接跳过');
    })();
    // 2026-09-02 修（用户实测：单位落点卡障碍/地图外）：落点兜底清洗——scene.spawns 与随机障碍/LLM 场景
    // 可能重叠或越界（场景数据不可信）；逐单位就近环搜自由格；环搜被围满 → 全图逐格兜底（不保持原位）
    B.units.forEach(u => {
      const W = scene.gridWidth || 14, H = scene.gridHeight || 9;
      if (u.x >= CELL && u.y >= CELL && u.x <= W * CELL && u.y <= H * CELL && !inObstacle(u.x, u.y)) return;
      let spot = null;
      for (let r = 1; r <= 12 && !spot; r++) for (let dy = -r; dy <= r && !spot; dy++) for (let dx = -r; dx <= r && !spot; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const cx = u.x + dx * CELL, cy = u.y + dy * CELL;
        if (cx < CELL || cy < CELL || cx > W * CELL - CELL || cy > H * CELL - CELL) continue;
        if (inObstacle(cx, cy)) continue;
        if (B.units.some(o => o !== u && !o.isDead && Math.hypot(o.x - cx, o.y - cy) < tokenRadius(o) + tokenRadius(u))) continue;
        spot = { x: cx, y: cy };
      }
      if (!spot) {   // 全图扫描首个自由格
        outer:
        for (let gy = 1; gy < H - 1 && !spot; gy++) for (let gx = 1; gx < W - 1 && !spot; gx++) {
          const cx = gx * CELL + CELL / 2, cy = gy * CELL + CELL / 2;
          if (inObstacle(cx, cy)) continue;
          if (B.units.some(o => o !== u && !o.isDead && Math.hypot(o.x - cx, o.y - cy) < tokenRadius(o) + tokenRadius(u))) continue;
          spot = { x: cx, y: cy };
        }
      }
      if (spot) { u.x = spot.x; u.y = spot.y; }
    });
    B.units.forEach(u => u.oppReady = true);   // 借机攻击状态：所有人开局各有 1 次（借机者回合开始恢复）
    rollInitiative();

    core = new R.CombatCore(new R.DiceEngine());
    core.nonLethal = !!B.nonLethal;   // 2026-09-29 gr173：非致命开关只作用在规则层这**一个**字段上
    // 2026-09-10 god 指令：开战时同步会话标志（cheat 1 前提；不落档——刷新/读档后失效）
    try { const ss = OD.session.get(); core.godMode = !!(ss && ss.godMode); } catch (e) {}
    wireCore();
    // 2026-09-12（用户反馈「每次玩家必须打完架出来，才能看到 DM 上次说了啥」）：
    // DM 触发的战斗把开战缘由作为日志首行——战斗面板会盖住聊天区，原来要打完整场才看得到 DM 叙事。
    // battle.state 的 payload 带 log，所以客机也能看到（无需额外同步）。
    if (intro) log('📖 ' + intro);
    log('⚔ 战斗开始 · 掷先攻：' + B.order.map(u => u.name + '(' + u.init + ')').join(' > '));
    core.startCombat(B.order);
    render();
    OD.router.show('battle');
  }

  /** 敌方单位构造：怪物库引用（sp.type/count）或直接单位（sp.units，NPC 开战传参） */
  function buildEnemies(specs, scene) {
    const list = [];
    specs.forEach(sp => {
      if (sp.units) {   // 直接单位（NPC 开战：目标 + 盟友，Combatant 同构）
        sp.units.forEach(u => {
          const c = toCombatant(u, false);
          c.cr = u.cr;   // 2026-09-02 NPC 施法怪戏法成长按 CR（怪物分支已透传——NPC 单位补上）
          // 2026-08-31 NPC 施法：法术技能标记 castFree（不耗法术位，与怪物施法一致——NPC 无法术位体系）
          if (u.castFree) {
            c.skills = c.skills.map(s => (s.category === 'spell' || s.category === 'cantrip')
              ? Object.assign({}, s, { scrollCast: true }) : s);
          }
          // 2026-08-31 用户：NPC 物品栏卷轴 → 战斗技能（非法师职业也能用魔法卷轴；
          // scrollCast 不耗法术位 + scrollFrom 来源标注——反应提示/反制文案显示"法术卷轴"；
          // 简化：战斗中不消耗 NPC 卷轴物品）
          ((u.inventory) || []).forEach(id => {
            if (typeof id !== 'string' || id.indexOf('scroll-') !== 0) return;
            const it = OD.findItem(id);
            const base = it && it.scroll && it.scroll.skill && OD.SKILLS[it.scroll.skill];
            if (base && !c.skills.some(s => s.id === base.id && s.scrollFrom)) {
              c.skills.push(Object.assign({}, base, { scrollCast: true, scrollFrom: id }));
            }
          });
          c.x = px(scene.gridWidth - 2 - (list.length % 2));
          c.y = px(1 + Math.floor(list.length / 2));
          list.push(c);
        });
        return;
      }
      const m = OD.findMonster(sp.type);
      if (!m) return;
      for (let i = 0; i < sp.count; i++) {
        const c = toCombatant(m, false);
        c.id = m.id + '-' + i;
        /* 2026-11-14 W1-05：记住"这是哪只怪"——渲染层用 OD.art.resolve('monsterToken', monId)
           找本地令牌图；找不到就回退 avatar emoji。别改成从 name 反查（重名/变身会认错）。 */
        c.monId = m.id;
        c.dex = m.dex;
        c.cr = m.cr;
        c.ranged = !!m.ranged;
        // 怪物官方动作（2026-08-25 用户：按官方数据配置所有单位技能）——actions 挂战斗技能（AI 可选），
        // 多重攻击 hits 段化（一次动作 N 次独立检定；5e 多重攻击动作，原型简化：任意攻击动作都按 N 段）
        c.hits = m.multiAttack || 1;
        /* 2026-10-02 用户第 23 项（真机：「检查各类抗性是否生效」）：**伤害抗性/免疫/易伤接进战斗单位**。
           这三个字段是本次才进 `monsters.js` 的（生成器从怪物图鉴 txt 抽取：88 条抗性 / 152 条免疫 / 19 条易伤），
           在此之前 `combat-core` 的减半/免疫分支**一次都不会命中**（数据里根本没有）。 */
        c.resistances = (m.resistances || []).slice();
        c.immuneTypes = (c.immuneTypes || []).concat(m.immunities || []);
        c.vulnerabilities = (m.vulnerabilities || []).slice();
        /* 2026-10-12（怪物规模化自检 L1）：动作 → 技能的唯一真源 = **`OD.monsterSkillsOf`**（data.js）。
           它内部先 `OD.resolveAbilities(m)` 物化引用式动作（片 3 的接缝），再按 kind 出技能；
           本处只多传一个 `multiNote`（主路径的 desc 要附「（多重攻击 N 段）」）。
           ⚠ 别再往这里塞第二份映射 —— 几千只怪的批次靠 smoke-monsters 逐只验，两份映射必然漂。 */
        c.skills.push(...OD.monsterSkillsOf(m, { multiNote: true }));
        /* 2026-10-13（用户点名：瞬移要做）：图鉴里「传送」是 utility（不产技能）、施法块里的迷踪步/任意门
           也没被映射 ⇒ 怪物**一个瞬移技能都没有**。这里补上唯一真源 `OD.monsterTeleportsOf`
           （形状与玩家侧 misty-step 同构：target:'area' + teleport:true + range）——
           执行段（算落点 → teleportUnit → 残影/客机同步）因此**一行都不用改**。 */
        c.skills.push(...OD.monsterTeleportsOf(m, c));
        /* 2026-10-13（用户：「墙，现在可以实现了，直接紧贴上面的后面开做」）：**怪物造墙**同理——
           图鉴里墙是 utility（不产技能）⇒ 怪物一条墙都没有；玩家侧的墙链路（wallLimits/wallCandidate/
           addWall/crossWall/hitWall + 元素反应）全都是现成的，这里只把动作合成为 `{target:'area', wall}`。 */
        const mWalls = OD.monsterWallsOf(m, c);
        /* ⚠ 同名去重（冰魔实测）：`act-wall-of-ice` 是**容器式条目**——生成器把它抽成了一条
           `target:'unit'` 的 10d6 单体豁免（名字也叫「冰墙」），而上面这条把它合成了真正的"造墙"。
           **墙优先**：同名时保留 `wall` 那条、丢掉单体版（墙的出现伤害由 wall.dice 走同一条通道补回）。 */
        if (mWalls.length) {
          const wallNames = {};
          mWalls.forEach(w => { wallNames[w.name] = 1; });
          for (let i = c.skills.length - 1; i >= 0; i--) {
            const sk0 = c.skills[i];
            if (sk0 && wallNames[sk0.name] && !sk0.wall) c.skills.splice(i, 1);
          }
        }
        c.skills.push(...mWalls);
        // 施法怪（extraSkills 法术 + 施法型动作）：怪物施法不查法术位（scrollCast 拷贝——SKILLS 共享对象不能原地改）
        // 2026-09-02 用户：施法怪法术位限制——等级法术每场限次（防无脑连放强法术）：6 环+ 1 次 / 4-5 环 2 次 / 1-3 环 3 次；戏法不限
        c.skills = c.skills.map(s => (s.category === 'spell' || s.category === 'cantrip')
          ? Object.assign({}, s, {
              scrollCast: true,
              uses: (s.category === 'spell' && !s.uses) ? (s.level >= 6 ? 1 : s.level >= 4 ? 2 : 3) : s.uses
            }) : s);
        c.x = px(scene.gridWidth - 2 - (list.length % 2));
        c.y = px(1 + Math.floor(list.length / 2));
        list.push(c);
      }
    });
    return list;
  }

  /** 视图单位 → Combatant（字段映射 + 技能/武器生成） */
  /** 2026-09-06 普攻段数同步：AI 走技能「近战攻击」（melee-attack）而非普攻 op 时保持 c.hits 段数
      （召唤水元素等 multiAttack=2 被选普攻技能会掉成单段的根因）。
      melee-attack 是 buildSkills 共享引用——copy-on-write 替换，勿原地改 OD.SKILLS */
  function syncBasicHits(c) {
    if (!c || !c.hits || c.hits <= 1) return;
    (c.skills || []).forEach((s, i) => {
      if (s && s.id === 'melee-attack' && !s.hits) c.skills[i] = Object.assign({}, s, { hits: c.hits });
    });
  }
  function toCombatant(u, isPlayer) {
    // 专长（2026-08-23）：灵活移动 +10 尺速度；护甲类别（重甲大师减伤判定）；
    // 双持客 AC +1 统一在 OD.calcAc（2026-08-24 修——此前双处判定冒险界面不生效）
    const feats = u.feats || [];
    let spd = u.speed || 30;
    if (feats.includes('mobile')) spd += 10;
    /* 2026-09-21 游侠扫荡：TCE「熟练探险家」三条 ——
       · L6 越野 Roving：步行速度 **+5**（并获等值攀爬/游泳速度；原型无攀爬/游泳概念）
       · L10 自然面纱 / 不知疲倦：各 **熟练加值次 / 长休**（走通用次数池 nv/tl，见 `_spendRestPool`）
       · L20 屠灭众敌：每回合一次武器命中额外 +**感知调整值**伤害
       兼职按游侠职业等级判定（与其余职业一致）。 */
    const rangerLv = OD.classLevelOf(u, 'ranger');
    const rangerProf = rangerLv >= 9 ? 4 : rangerLv >= 5 ? 3 : 2;
    if (rangerLv >= 6) spd += 5;   // 越野
    const rogueLv = OD.classLevelOf(u, 'rogue');   // 游荡者等级（2026-09-21 游荡者扫荡：多处被动按它盖章）
    // 牧师（2026-09-21 牧师扫荡）：引导神力次数按等级 1/2/3（L2 / L6 / L18）
    const clericLv = OD.classLevelOf(u, 'cleric');
    const clericCD = clericLv >= 18 ? 3 : clericLv >= 6 ? 2 : 1;
    /* 2026-09-21 野蛮人扫荡（官方职业表三列）：
       狂暴次数 L1 2 → L3 3 → L6 4 → L12 5 → L17 6 → **L20 无限制**；狂暴伤害 L1-8 +2 / L9-15 +3 / L16+ +4。
       快速移动 L5：**未着**重甲**时 +10 尺（`armorKind === 'heavy'` 时不生效）。
       原初斗士 L20：力量/体质各 +4（上限 24）——**只在战斗内盖章**，会话角色卡不同步（见 data.js desc）。 */
    const barbLv = OD.classLevelOf(u, 'barbarian');
    const barbRageMax = barbLv >= 20 ? Infinity : barbLv >= 17 ? 6 : barbLv >= 12 ? 5 : barbLv >= 6 ? 4 : barbLv >= 3 ? 3 : barbLv >= 1 ? 2 : 0;
    const barbRageDmg = barbLv >= 16 ? 4 : barbLv >= 9 ? 3 : barbLv >= 1 ? 2 : 0;
    const ac = u.ac;
    const armorIt = u.equipment && u.equipment.armor ? OD.findItem(u.equipment.armor) : null;
    const isHeavyArmor = !!(armorIt && armorIt.armorKind === 'heavy');   // 快速移动/蛮力都看它（须在 armorIt 之后）
    if (barbLv >= 5 && !isHeavyArmor) spd += 10;   // 快速移动 L5（未着重甲）
    const barbChampion = barbLv >= 20 ? 4 : 0;     // 原初斗士：力量/体质各 +4（上限 24）
    /* 2026-09-21 P1 战斗风格：把 `p.fightingStyles` 的 `mech` 合并成一份加成对象盖章给规则层
       （唯一出口 `OD.fightingStyleMech`）——规则层只读 `attacker.fstyle`，不再逐条判 id。 */
    const fstyle = (typeof OD.fightingStyleMech === 'function') ? OD.fightingStyleMech(u) : {};
    /* 2026-09-21 P3 魔能祈唤（邪术师 59 条）：把 `p.invocations` 的 `mech` 合并成一份盖章对象
       （唯一出口 `OD.invocationMech`）——规则层只读 `invMech`（`invMech.grants` 是授予法术清单），
       这里再按 grants 做三件事：① `invFree`/`invKey`/`invRest` 写进技能副本；② 重写魔能爆副本
       （推/拉/减速/射程）；③ 临时生命 / 契约武器段数。 */
    const warlockLv = OD.classLevelOf(u, 'warlock');
    const inv = (typeof OD.invocationMech === 'function') ? OD.invocationMech(u) : { grants: [] };
    /* ⚠ 次数表要**从会话里的剩余次数续起**（`u.invLeft` 由战斗结束回写）——
       否则每场战斗都从 1 重新盖章，"1 次/长休"的授予法术每场战斗都能再用一次。 */
    const invRestLeft = Object.assign({}, u.invLeft || {}), invShortKeys = [];
    (inv.grants || []).forEach(g => {
      if (g.rest && g.rest !== 'will') {
        if (invRestLeft[g.inv] == null) invRestLeft[g.inv] = 1;
        if (g.rest === 'short') invShortKeys.push(g.inv);
      }
    });
    const c = new R.Combatant({
      id: u.id,
      name: u.name,
      maxHp: u.maxHp || u.hp || 1,
      hp: u.hp,
      armorClass: ac,
      armorKind: armorIt ? armorIt.armorKind : null,   // 重甲大师减伤判定（2026-08-23）
      attackBonus: u.attackBonus,
      damageDiceSides: diceSides(u.damageDice || '1d6'),
      damageCount: diceCount(u.damageDice || '1d6'),   // 2026-08-31 修：多骰普攻（181 只怪物 2d6/4d8 只掷 1 骰）
      damageBonus: u.damageBonus || 0,
      isPlayer,
      ai: !!u.ai,   // 2026-08-28 AI 队友（多人缺人补位）：回合自动行动
      person: !!u.person,   // 2026-09-29 gr173 非致命开关：能被击晕的「人」（NPC 人形；怪物/召唤物 false）
      owner: u.owner || 'host',   // 2026-08-29 多人归属（各控各的：房主名/'ai'/客机名）
      isDead: !!(u.dead || u.isDead),   // 2026-08-31 修：会话写回用 p.isDead（原只读 u.dead——生产代码从不写 → 死亡角色二次进战斗变"倒地"，可被拉起免费复活）
      isDown: !(u.dead || u.isDead) && u.hp <= 0,
      avatar: u.avatar || (isPlayer ? '🧙' : '👺'),
      race: u.race,   // 种族特性判定（半兽人凶蛮攻击等）
      level: u.level || 1, hitDiceType: u.hitDiceType, hitDiceLeft: u.hitDiceLeft,
      spellSlots: u.spellSlots, spellSlotMax: u.spellSlotMax, unlimitedSpells: u.unlimitedSpells, pact: u.pact,
      pactRing: (u.pact && !u.unlimitedSpells) ? pactRingOf(u) : null,   // 契约位本环（2026-09-07：按职业等级盖章）
      pactBoon: u.pactBoon || null,   // 魔契恩泽（2026-09-07：chain → 魔宠免位）
      arcana: u.arcana, arcanaLeft: u.arcanaLeft,   // 玄奥秘法（2026-09-07：战斗内秘法通道）
      feats: u.feats,
      tempHp: u.tempHp || 0,
      // 2026-09-10：战斗外施放的持续效果带入战斗（doCastOutOfCombat 挂 persist:true——冰甲反伤等；clone 防共享引用）。
      // 战斗态残留（无 persist：上一场写回的效果）不带入——避免跨战斗 duration 语义错乱
      // 2026-09-24 用户第 6 项：**长期祝福**（p.blessings）永久挂上——回合不递减、休息不清、只有显式移除才没
      effects: (u.effects || []).filter(e => e && e.persist).map(e => Object.assign({}, e))
        .concat(OD.blessingEffects ? OD.blessingEffects(u) : []),
      speed: spd,   // 灵活移动专长 +10 尺（2026-08-23）
      size: u.size || 'Medium',      // 体型：Small/Medium/Large → 头像大小
      skills: OD.buildSkills(u),
      weapons: OD.buildWeapons(u),
    // 2026-09-21 官方对齐：偷袭**按游荡者职业等级**（兼职也生效——原实现只看 `u.cls`，
      //   兼职盗贼完全丢偷袭）；骰数 = ⌈游荡者等级 / 2⌉（L1 1d6 → L5 3d6 → L11 6d6 → L19 10d6）。
      //   同文件下面 `evasion`（940 行附近）本来就是按职业等级的写法，此处对齐。
      sneakAttack: OD.classLevelOf(u, 'rogue') >= 1,
      sneakDice: Math.ceil(OD.classLevelOf(u, 'rogue') / 2),
      /* 2026-09-21 法师扫荡：两条「免法术位」通道盖章给规则层（`performSkill` 读它们决定是否扣位）——
         法术精通 L18 = { 1: id, 2: id }；招牌法术 L20 = [id, id] + 每次休整各 1 次的计数。
         `signatureLeft` 缺省按「每个招牌法术 1 次」初始化（旧存档没有该字段也能用）。 */
      spellMastery: u.spellMastery || null,
      signatureSpells: u.signatureSpells || null,
      signatureLeft: (u.signatureSpells && u.signatureSpells.length)
        ? Object.assign({}, u.signatureLeft || u.signatureSpells.reduce((o, id) => { o[id] = 1; return o; }, {}))
        : null,
      /* 2026-09-21 游侠扫荡：TCE 熟练探险家的两条主动特性（各 = **熟练加值次 / 长休**）+ 屠灭众敌（L20）。
         `foeSlayer` 存的是**感知调整值**（0 = 未拥有该特性），规则层据此决定是否加伤。 */
      nv: rangerLv >= 10 ? rangerProf : 0,
      nvMax: rangerLv >= 10 ? rangerProf : 0,
      tl: rangerLv >= 10 ? rangerProf : 0,
      tlMax: rangerLv >= 10 ? rangerProf : 0,
      foeSlayer: rangerLv >= 20 ? Math.max(0, OD.mod((u.attributes && u.attributes.wis) != null ? u.attributes.wis : (u.wis || 10))) : 0,
      /* 2026-09-21 游荡者扫荡：L5 直觉闪避 / L11 可靠才能 / L14 听声辨位 / L15 圆滑心智 / L18 飘忽不定
         + L20 幸运一击（每次短休/长休各 1 次，走通用次数池 `sl`）。全部按**游荡者职业等级**盖章。 */
      uncannyDodge: rogueLv >= 5,
      reliableTalent: rogueLv >= 11,
      /* 2026-09-21 P1 战斗风格·盲斗：10 尺盲视**与游荡者 L14「听声辨位」共用同一字段，取较大者**
         （⚠ 2026-09-22 恢复：这一行在 battle.js 被写坏后重建时漏掉了——`blindSense` 的独立字段已被
            op#157 删掉，若不同时并进这里，盲斗就完全失效）。 */
      blindsense: Math.max(rogueLv >= 14 ? 10 : 0, fstyle.blindSense || 0),
      slipperyMind: rogueLv >= 15,
      elusive: rogueLv >= 18,
      sl: rogueLv >= 20 ? 1 : 0,
      slMax: rogueLv >= 20 ? 1 : 0,
      /* 2026-09-21 牧师扫荡：引导神力（L2 1 次 / L6 2 / L18 3，短休或长休恢复）
         + 神圣干预（L10，每次长休 1 次；L20 起自动回应）+ 摧毁不死生物阈值（L5 1/2 → L17 4）。 */
      cd: clericLv >= 2 ? clericCD : 0,
      cdMax: clericLv >= 2 ? clericCD : 0,
      di: clericLv >= 10 ? 1 : 0,
      diMax: clericLv >= 10 ? 1 : 0,
      destroyUndeadCR: clericLv >= 17 ? 4 : clericLv >= 14 ? 3 : clericLv >= 11 ? 2 : clericLv >= 8 ? 1 : clericLv >= 5 ? 0.5 : null,
      divineInterventionAuto: clericLv >= 20,
      /* 2026-09-21 野蛮人扫荡：狂暴次数/伤害随等级、凶蛮重击骰数、四个被动。
         ⚠ `rageMax` 为 `Infinity`（L20 无限制）——`RestRules` 里的 `c.rageMax && (c.rage = c.rageMax)`
           会把它设成 Infinity，`spendRage` 侧要按"无限"处理。 */
      rageMax: barbRageMax,
      rage: barbRageMax,
      rageDamage: barbRageDmg,
      brutalCritical: barbLv >= 17 ? 3 : barbLv >= 13 ? 2 : barbLv >= 9 ? 1 : 0,
      dangerSense: barbLv >= 2,
      relentlessRage: barbLv >= 11,
      fastMovement: barbLv >= 5 && !isHeavyArmor,
      feralInstinct: barbLv >= 7,
      indomitableMight: barbLv >= 18 ? (OD.effStr(u) + barbChampion) : 0,
      primalChampion: barbChampion > 0,
      /* 2026-09-21 P1：战斗风格 —— `fstyle` 是合并后的**加成对象**（见上，唯一出口 `OD.fightingStyleMech`）；
         `fightingStyles` 留风格 id 数组备用。盲斗的 10 尺盲视已并入上面的 `blindsense`（与游荡者 L14 取大）。 */
      fstyle,
      fightingStyles: u.fightingStyles || [],
      /* 2026-09-21 P3 魔能祈唤：合并后的 `mech` 对象 + id 数组 + 「1 次/长休（或短休）」次数表。
         ⚠ `invMech` 是规则层的唯一读取口——**别在 combat-core 里再写一份 id→含义的表**。 */
      invocations: u.invocations || [],
      invMech: inv,
      invLeft: Object.keys(invRestLeft).length ? invRestLeft : null,
      invShort: invShortKeys.length ? invShortKeys : null,
      // 2026-09-21 P3：魔鬼视界 / 巫术视界（原型无光照判定 ⇒ 作角色数据盖章备用）
      darkvision: inv.darkvision || 0,
      truesight: inv.truesight || 0,
      invDeathUsed: !!u.invDeathUsed,
      /* 2026-09-22 P6 符文骑士（TCE）：符文的**激活**次数表（每短休/长休恢复 1 次；L15「符文大师」→ 2 次）。
         ⚠ 与会话续起（`u.runeLeft` 由战斗结束回写），否则每场战斗都能白刷一次；
         `runeMax` 由 `OD.runeActiveMaxOf` 现算（不落档，避免旧档改等级后不同步）。 */
      runeLeft: (function () {
        if (!OD.isRuneKnight(u)) return null;
        const max = OD.runeActiveMaxOf(u);
        const left = Object.assign({}, u.runeLeft || {});
        OD.runesOf(u).forEach(id => { if (left[id] == null) left[id] = max; });
        return Object.keys(left).length ? left : null;
      })(),
      runeMax: OD.isRuneKnight(u) ? OD.runeActiveMaxOf(u) : 1,
      summoned: !!u.summoned,   // 2026-08-24 修：召唤物二次进战斗不丢标记——否则归零倒地进死亡豁免（应直接消失）、胜利被搀扶、写回错乱
      elementalAdept: u.elementalAdept,   // 元素导师所选伤害类型（2026-08-23）：法术伤害骰不掷 1
      subclass: u.subclass || (u.subclasses && u.subclasses[OD.clsId(u.cls)]),   // 子职业（兼职：主职业子职业效果生效）
    });
    // 2026-09-06 真·额外攻击：职业含「额外攻击」特性 → 普攻 hits 2（原 feats"简化：展示"未生效）
    // performAttack 内逐段独立检定 + playAttackFx 分段动画（战士/游侠/圣武士/野蛮人/武僧 Lv5；兼职按各职业独立等级）
    // 2026-09-16 收紧：判据由**中文特性名**改为数据字段 `extraAttack`（原来改个名字就静默失效且测试不报错）
    // 2026-09-21 官方对齐：`extraAttack` 由 `true` 改为**段数数字**，且按该职业的等级取最大——
    //   官方战士 L5/L11/L20 = 2/3/4 段（原实现恒 2 段，高等级战士永远打 2 下）；其余职业只有 L5 的 2 段。
    const xaHits = (u.classes && u.classes.length ? u.classes : [{ cls: u.cls, level: u.level || 1 }])
      .reduce((best, e) => {
        const cl = OD.CLASSES.find(x => x.id === OD.clsId(e.cls) || x.name === e.cls);
        if (!cl) return best;
        const lv = e.level || 1;
        (cl.feats || []).forEach(f => {
          if (!f.extraAttack || lv < (f.lv || 1)) return;
          const n = typeof f.extraAttack === 'number' ? f.extraAttack : 2;   // 兼容旧写法 true
          if (n > best) best = n;
        });
        return best;
      }, 0);
    if (xaHits) c.hits = xaHits;
    // 2026-09-06 通用多段透传：直构单位/NPC 数据自带 multiAttack（四元素等）→ hits 生效
    // （怪物库在 buildEnemies 里显式赋值、召唤走 SUMMONS——此兜底覆盖 sp.units 直传与旧快照路径）
    else if (u.multiAttack) c.hits = u.multiAttack;
    /* 2026-09-21 P3 魔能祈唤：饥渴魔刃 = 契约武器 2 段 / 灭世魔刃 = 3 段（官方"额外攻击"）。
       ⚠ 必须在 `syncBasicHits(c)` **之前**盖章，否则普攻技能段数不同步。 */
    if (inv.pactExtra && u.pactBoon === 'blade') c.hits = Math.max(c.hits || 1, inv.pactExtra);
    syncBasicHits(c);   // 普攻技能段数跟单位 hits（见 syncBasicHits）
    // 战斗大师战技（2026-08-26 卓越骰完整化）：子职业挂 20 个战技（23 条里除 3 条检定类）+ 4 粒 d8 卓越骰（短休恢复）；
    // 战技专家专长（2026-09-16 起由升级弹层的选择面板写入 u.maneuvers）挂所选 2 个 + 1 粒 d6；
    // 旧档/未选过（u.maneuvers 为空）回退「精确攻击 / 推撞攻击」——与 08-26 的硬编码行为兼容
    const isBM = c.subclass === 'battle-master';
    const isMA = !isBM && (u.feats || []).includes('martial-adept');
    // 2026-09-21 P1 战斗风格「卓越技巧」：习得 1 项战技 + **1 粒 d6 卓越骰**（官方：或加入已有骰池）
    const isST = (typeof OD.hasFightingStyle === 'function') && OD.hasFightingStyle(u, 'superior-technique');
    if (isBM || isMA || isST) {
      // 骰池：战斗大师 4 粒 + 战技专家 1 粒 + 卓越技巧 1 粒（三者可叠加）。
      // 2026-09-22 P5：公式**收口到 `OD.superiorityMaxOf`**（唯一真源）——原来这段内联公式
      //   与"会话角色上根本没有 superiorityMax"是两本账（game.js 的短休收益判定一直读空）。
      c.superiorityMax = c.superiorityDice = OD.superiorityMaxOf(u);
      c.skills = c.skills.filter(s => s.id !== 'superiority-die');
      const maIds = (u.maneuvers && u.maneuvers.length) ? u.maneuvers
        : (isBM ? [] : ['precision-attack', 'pushing-attack']);   // 旧档/未选过 → 回退 08-26 的硬编码两条
      (isBM ? Object.values(OD.MANEUVERS) : maIds.map(id => OD.MANEUVERS[id]).filter(Boolean))
        // 2026-09-22 P5：**检定类战技**（伏击/战术预估/领导风范，`checkOnly`）不进技能条——
        //   它们不是战斗动作，改由检定面板在匹配的检定上提供"花 1 粒卓越骰 +1d8"。
        .filter(m => m && !m.checkOnly)
        .forEach(m => { if (m && !c.skills.some(s => s.id === m.id)) c.skills.push(Object.assign({}, m)); });
    }
    // 武僧气点池（2026-09-16）：满值 = 武僧等级（Lv2 起；兼职按各职业独立等级累加），短休/长休恢复
    const monkLv = (u.classes && u.classes.length ? u.classes : [{ cls: u.cls, level: u.level || 1 }])
      .filter(e => OD.clsId(e.cls) === 'monk' || e.cls === '武僧')
      .reduce((s, e) => s + (e.level || 0), 0);
    if (monkLv >= 2) { c.kiMax = monkLv; c.ki = monkLv; }
    /* 武艺骰随武僧等级（2026-09-21 武僧扫荡，官方 L1 d4 → L5 d6 → L11 d8 → L17 d10）：
       疾风连击等**徒手**技能的伤害骰面按等级盖章（同一套 `hits` 多段机制 → 逐段动画/伤害/音效）。
       ⚠ 与诗人激励同理：buildSkills 的 add() 是按引用塞 OD.SKILLS，必须换成**本战斗单位的副本**。 */
    if (monkLv >= 1) {
      const mt = (OD.CLASSES.find(x => x.id === 'monk') || {}).monkTable;
      const artsDie = (mt && mt.artsDie) ? (mt.artsDie[Math.min(20, monkLv) - 1] || 4) : 4;
      c.artsDie = artsDie;
      const fl = (c.skills || []).find(s => s.id === 'flurry-of-blows');
      if (fl) {
        const idx = c.skills.indexOf(fl);
        c.skills[idx] = Object.assign({}, fl, {
          damageDiceSides: artsDie,
          desc: '职业特性（附赠，武僧）：消耗 1 点气——攻击动作后爆发两记徒手快拳，**两次独立攻击检定**，' +
            '每次 ' + '1d' + artsDie + ' 徒手打击（武艺骰按武僧等级 d4→d6→d8→d10；气点 = 武僧等级，短休/长休恢复）。'
        });
      }
      const ma = (c.skills || []).find(s => s.id === 'martial-arts');
      if (ma) {
        const idx = c.skills.indexOf(ma);
        c.skills[idx] = Object.assign({}, ma, {
          damageDiceSides: artsDie,
          desc: '职业特性（附赠，武僧 L1）：武艺——执行攻击动作后，以附赠动作发动一次徒手打击' +
            '（伤害骰 = 武艺骰 1d' + artsDie + '；不消耗气）。'
        });
      }
      /* 加速愈合（TCE，2026-09-21 武僧扫荡）：恢复量 = 一粒**武艺骰** + **熟练加值**——
         骰面与加值都随等级变，须按本条单位盖章（同 martial-arts 的 copy-on-write）。 */
      const qh = (c.skills || []).find(s => s.id === 'quickened-healing');
      if (qh) {
        const prof = monkLv >= 9 ? 4 : monkLv >= 5 ? 3 : 2;
        const idx = c.skills.indexOf(qh);
        c.skills[idx] = Object.assign({}, qh, {
          damageDiceSides: artsDie, damageBonus: prof,
          desc: '职业特性（动作，武僧 TCE L4）：消耗 2 点气——掷一粒武艺骰（1d' + artsDie +
            '）并恢复「掷骰结果 + ' + prof + '（熟练加值）」点生命。'
        });
      }
      /* ---- 武僧高阶**被动**特性盖章（2026-09-21 武僧扫荡「全做」）----
         官方等级节点：L2 无甲移动 / L3 拨挡飞弹 / L6 真气驻拳 / L7 反射闪避 /
         L10 百病不侵 / L14 金刚魂 / L18 空灵体(主动技) / L20 超凡入圣。
         这些都是"时刻生效"的被动，不进技能条——按等级盖章给规则层读取。
         ⚠ 无甲移动与 AC 无甲防御口径一致：**未着甲、未持盾**才生效（盾判定同 OD.calcAc：eq.off === 'shield'）。 */
      const noArmor = !(u.equipment && u.equipment.armor) && !c.armorKind;
      const noShield = !(u.equipment && u.equipment.off === 'shield');
      if (monkLv >= 2 && noArmor && noShield) {
        const mb = (mt && mt.moveBonus) ? (mt.moveBonus[Math.min(20, monkLv) - 1] || 0) : 0;
        if (mb) { c.speed += mb; c.monkMoveBonus = mb; }
      }
      if (monkLv >= 3) c.deflectMissiles = true;
      if (monkLv >= 6) c.magicUnarmed = true;
      if (monkLv >= 7) c.evasion = true;
      if (monkLv >= 10) {
        c.immuneTypes = (c.immuneTypes || []).concat(['毒素']);
        c.immuneTags = (c.immuneTags || []).concat(['poisoned']);
      }
      if (monkLv >= 14) { c.diamondSoul = true; c.saveProfAll = true; }
      if (monkLv >= 20) c.perfectSelf = true;
      c.monkLevel = monkLv;
    }
    // 反射闪避（2026-09-21）：游荡者 L7 同名特性——与武僧共用 `evasion` 标记
    // ⚠ `rogueLv` 已在 toCombatant 开头声明（2026-09-21 游荡者扫荡把多个被动一起按它盖章）——
    //   这里**不要**再声明一次（会 SyntaxError: Identifier 'rogueLv' has already been declared）。
    if (rogueLv >= 7) c.evasion = true;
    /* 诗人激励（2026-09-21 吟游诗人扫荡）：次数池 = max(1, 魅力调整值)；骰面随诗人等级
       d6(L1)/d8(L5)/d10(L10)/d12(L15)；L5 起「激励之源」短休也回满。
       ⚠ buildSkills 的 add() 是**按引用**塞 OD.SKILLS 条目 → 这里必须换成**本战斗单位的副本**
       再改骰面，否则会污染共享数据（同 856 行战技副本的做法）。 */
    const bardLv = (u.classes && u.classes.length ? u.classes : [{ cls: u.cls, level: u.level || 1 }])
      .filter(e => OD.clsId(e.cls) === 'bard' || e.cls === '吟游诗人')
      .reduce((s, e) => s + (e.level || 0), 0);
    if (bardLv >= 1) {
      const chaMod = Math.floor((((u.attributes && u.attributes.cha) || 10) - 10) / 2);
      const biDie = bardLv >= 15 ? 12 : bardLv >= 10 ? 10 : bardLv >= 5 ? 8 : 6;
      c.inspMax = c.insp = Math.max(1, chaMod);
      c.inspDie = biDie;
      c.inspShortRest = bardLv >= 5;   // 激励之源
      const bi = (c.skills || []).find(s => s.id === 'bardic-inspiration');
      if (bi) {
        const idx = c.skills.indexOf(bi);
        c.skills[idx] = Object.assign({}, bi, {
          applyEffects: [{ id: 'bardic-inspiration', name: '诗人激励', tags: ['inspired'], duration: 3, sides: biDie }]
        });
      }
    }
    /* 圣武士（2026-09-21 圣武士扫荡）：守护灵光（L6）+ 精通至圣斩（L11）。
       灵光加值 = max(1, 魅力调整值)（官方：至少 +1），范围 10 尺、L18 起 30 尺。 */
    const palLv = (u.classes && u.classes.length ? u.classes : [{ cls: u.cls, level: u.level || 1 }])
      .filter(e => OD.clsId(e.cls) === 'paladin' || e.cls === '圣武士')
      .reduce((s, e) => s + (e.level || 0), 0);
    if (palLv >= 6) {
      const chaMod = Math.floor((((u.attributes && u.attributes.cha) || 10) - 10) / 2);
      c.auraProtection = Math.max(1, chaMod);
      c.auraRange = palLv >= 18 ? 30 : 10;
    }
    if (palLv >= 11) c.improvedSmite = true;
    /* 德鲁伊（2026-09-21 德鲁伊扫荡）：荒野形态次数池 = 2（官方 L2 本职，短休/长休全部恢复）；
       L20「大德鲁伊」起次数无限。技能由 buildSkills 按职业等级挂接（原只挂月亮结社，已订正）。 */
    const druLv = (u.classes && u.classes.length ? u.classes : [{ cls: u.cls, level: u.level || 1 }])
      .filter(e => OD.clsId(e.cls) === 'druid' || e.cls === '德鲁依' || e.cls === '德鲁伊')
      .reduce((s, e) => s + (e.level || 0), 0);
    if (druLv >= 2) {
      c.wsMax = 2;
      c.ws = 2;
      if (druLv >= 20) c.wsUnlimited = true;   // 大德鲁伊
    }
    /* 战士（2026-09-21 战士扫荡）：
       · 动作如潮 = 每次短休/长休 1 次（**L17 起 2 次**，每回合限 1 次）——原实现"每回合一次、不限次"
       · 回气 = 附赠动作恢复 **1d10 + 战士职业等级**（原为固定 1d6）→ 换成本战斗单位的技能副本改恢复量
         （⚠ buildSkills 的 add() 是按引用塞 OD.SKILLS，直接改会污染共享数据） */
    const fighterLv = (u.classes && u.classes.length ? u.classes : [{ cls: u.cls, level: u.level || 1 }])
      .filter(e => OD.clsId(e.cls) === 'fighter' || e.cls === '战士')
      .reduce((s, e) => s + (e.level || 0), 0);
    if (fighterLv >= 2) {
      c.asMax = fighterLv >= 17 ? 2 : 1;    // 官方：L17 起每次休息前 2 次
      /* 2026-10-02 用户第 21 项（真机：「动作如潮需要短休才能再次释放，现在是进一次战斗就可以释放」）：
         它是**休息资源**（短休/长休才回满），必须跨战斗保留 ⇒ 建战斗单位时从会话角色读回上一次的剩余次数。
         ⚠ 会话里没记过（老档/第一次）⇒ 按满次数算（官方：进冒险时是满的）。 */
      const saved = (u.asLeft != null && isFinite(Number(u.asLeft)))
        ? Math.max(0, Math.min(c.asMax, Math.round(Number(u.asLeft)))) : c.asMax;
      c.asLeft = saved;
    }
    if (fighterLv >= 1) {
      const sw = (c.skills || []).find(s => s.id === 'second-wind');
      if (sw) {
        const idx = c.skills.indexOf(sw);
        c.skills[idx] = Object.assign({}, sw, {
          damageDiceSides: 10,                 // 官方 1d10
          damageBonus: fighterLv,              // + 战士职业等级
          desc: '附赠（战士 L1）：恢复 1d10 + 战士等级（' + fighterLv + '）= 1d10+' + fighterLv +
            ' 点生命；每次短休/长休后可用一次。'
        });
      }
    }
    /* 术士（2026-09-21 术士扫荡）：术法点上限 = 术士等级（L2 起 2 点、L20 = 20 点）；
       长休全回；L20「术法复苏」短休 +4。 */
    const sorLv = (u.classes && u.classes.length ? u.classes : [{ cls: u.cls, level: u.level || 1 }])
      .filter(e => OD.clsId(e.cls) === 'sorcerer' || e.cls === '术士')
      .reduce((s, e) => s + (e.level || 0), 0);
    const spMax = OD.sorceryPointMax ? OD.sorceryPointMax(u) : (sorLv >= 2 ? sorLv : 0);
    if (spMax > 0) {
      c.spMax = spMax;
      c.sp = spMax;
      if (sorLv >= 20) c.spRestore4 = true;   // 术法复苏
      // 2026-09-21 P2：已选超魔法（施法前弹层读它；客机随广播快照一起过来）
      c.metamagic = (u.metamagic && u.metamagic.length) ? u.metamagic.slice() : null;
    }
    /* 2026-09-21 P3 魔能祈唤：把"免记诵授予的法术"盖章到**本战斗单位的技能副本**上
       （`OD.buildSkills` 只负责 `add(id)`，这里按 grants 写 `invFree`/`invKey`/`invRest`）。
       ⚠ 必须 copy-on-write：`buildSkills` 的 `add()` 是按引用塞 `OD.SKILLS` 条目，
         原地改会污染共享数据（与武僧武艺骰 / 诗人激励骰面同款坑）。 */
    (inv.grants || []).forEach(g => {
      if (!g || !g.id || !OD.SKILLS[g.id]) return;   // 叙事类法术没有战斗技能条目 ⇒ 跳过（buildSkills 也已跳过）
      const idx = (c.skills || []).findIndex(s => s.id === g.id);
      if (idx < 0) return;
      const mod = {};
      if (!g.slot) mod.invFree = true;                       // 不耗法术位（随意 / 1 次长休）
      if (g.rest && g.rest !== 'will') { mod.invKey = g.inv; mod.invRest = g.rest; }
      c.skills[idx] = Object.assign({}, c.skills[idx], mod);
    });
    /* 魔能祈唤：魔能爆的三条改写（哈达之攫 pull / 斥力魔爆 push / 怠惰之枪 slow / 魔能长枪 range）。
       ⚠ 视图层 `applySkillEffects` 的位移单位是**格**（`dist = push * CELL`，1 格 = 5 尺）——
         15 尺 = 3（战技「推撞攻击」就是这么写的），故这里 10 尺 = 2 格。
       ⚠ push/pull 同时存在时视图层以 pull 为准（`s.pull ? -1 : 1`）——两条都选时表现为拉近。 */
    const ebIdx = (c.skills || []).findIndex(s => s.id === 'eldritch-blast');
    if (ebIdx >= 0 && (inv.blastPush || inv.blastPull || inv.blastSlow || inv.cantripRange)) {
      const eb = c.skills[ebIdx], mod = {};
      if (inv.blastPush) mod.push = Math.round(inv.blastPush / 5);
      if (inv.blastPull) mod.pull = Math.round(inv.blastPull / 5);
      if (inv.cantripRange && warlockLv > 0) mod.range = (eb.range || 0) + inv.cantripRange * warlockLv;
      let eff = Object.assign({}, eb, mod);
      if (inv.blastSlow) {
        eff = Object.assign(eff, { applyEffects: (eb.applyEffects || []).concat([
          { id: 'slowed', name: '怠惰之枪·减速', tags: ['slowed'], duration: 1 }
        ]) });
      }
      c.skills[ebIdx] = eff;
    }
    /* 2026-09-21 P3 魔能祈唤·邪魔活力：开战即获得临时生命（虚假生命取满 = 2d4+4 全取最大 = 12）。 */
    if (inv.tempHp) c.tempHp = Math.max(c.tempHp || 0, inv.tempHp);
    // 2026-09-16 用户⑪：召唤物「驱逐召唤物」——**这里也要加**：跨战斗保留的召唤物走 toCombatant 重建
    // （summonUnit 只在当次召唤时构造；写回队伍后再进战斗不会经过 summonUnit）。`consume:'free'` + `self`
    // ⇒ AI 池（只取 consume==='action'）永不自动放它，符合"不要加入 AI 随机选择"。
    if (c.summoned && !(c.skills || []).some(s => s.id === 'dismiss-summon')) {
      c.skills.push({ id: 'dismiss-summon', name: '驱逐召唤物', category: 'class', target: 'self', consume: 'free',
        desc: '职业动作（召唤物）：让它离开战场（不消耗动作/附赠；主人可随时遣散）。需**再点一次确认**。' });
    }
    c.dex = u.dex || (u.attributes && u.attributes.dex) || 10;
    c.wis = u.wis || (u.attributes && u.attributes.wis) || 10;   // 豁免结算属性（编辑器属性优先）
    c.con = (u.con || (u.attributes && u.attributes.con) || 10) + barbChampion;   // 原初斗士 L20：体质 +4
    c.ranged = !!u.ranged;   // 远程型（2026-08-24 修：召唤物写回后重建也保留——否则投掷/射箭相关字段丢失）
    c.proneImmune = !!u.proneImmune;   // 免疫倒伏（2026-08-25：水/土/气元素冰面豁免跳过）
    /* 2026-10-10（能力层计划片 1）：移动方式（飞/游/爬/掘）盖章到 `c.modes`。
       ⚠ **不许写 `c.fly`** —— 单位上的 `fly` 是「飞行中」状态（移动×2 / 免疫冰面滑倒 / 困难地形 / 荆棘，
       见本文件 1922 / 4144 / 4284 / 4309 / 4502 / 5443 六处），盖速度进去会让满地怪兽白得飞行buff。
       数值源：怪物库顶层（图鉴 CSV：fly 127 / climb 41 / swim 68 / burrow 1），也兼容 `u.modes` 已给的情形。 */
    const um = u.modes || {};
    c.modes = {
      fly: (um.fly != null ? um.fly : u.fly) || 0, swim: (um.swim != null ? um.swim : u.swim) || 0,
      climb: (um.climb != null ? um.climb : u.climb) || 0, burrow: (um.burrow != null ? um.burrow : u.burrow) || 0
    };
    // 力量（2026-08-24：调查面板 6 属性展示；2026-08-26 食人魔力量手套属性覆盖——豁免结算读 c.str）
    c.str = OD.effStr(u) + barbChampion;   // 原初斗士 L20：力量 +4
    c.spellAtkBonus = OD.spellFx(u).atk;   // 法器法术攻击/豁免 DC 加值（2026-08-26：+N 虔信护符/秘典/魔杖装备生效）
    c.spellDcBonus = OD.spellFx(u).dc;
    c.int = u.int || (u.attributes && u.attributes.int) || 10;
    c.cha = u.cha || (u.attributes && u.attributes.cha) || 10;
    c.resistances = u.resistances || [];   // 抗性（调查显示）
    /* 2026-10-02 用户第 23 项：NPC/单位身上也可能带免疫/易伤（Boss 手写数据 / MOD），一并接上 */
    c.immuneTypes = (c.immuneTypes || []).concat(u.immuneTypes || u.immunities || []);
    c.vulnerabilities = (u.vulnerabilities || []).slice();
    /* 2026-10-10 片 4（能力层）：把**能力库投影出来的字段**盖到战斗单位上（唯一读口 = OD.abilityStamps）。
       ⚠ 这一行才是"图鉴里写的挡得住"的关键：`m.immuneTags` 一直没进过 Combatant（构造器白名单里没有它），
         片 3 入库的 120 只怪的状态免疫在此之前**一条都拦不住**。 */
    const ab = OD.resolveAbilities ? OD.resolveAbilities(u) : { stamps: {}, traits: [], legendary: [] };
    const stAb = ab.stamps || {};
    c.immuneTags = (c.immuneTags || []).concat(u.immuneTags || []).concat(stAb.immuneTags || []);
    c.saveAdvantage = (stAb.saveAdvantage || []).concat(u.saveAdvantage || []);
    c.legendaryMax = stAb.legendaryActions || 0;
    c.legendaryLeft = c.legendaryMax;
    /* 上限来源两处：① 能力层（传奇抗性 ab-legendary-resistance 的 uses）② 会话里已经记着的上限
       —— 玩家通过 `~ ability add …` 或 DM 赐福拿到传奇抗性时，写的就是 `u.legendaryResistMax`。 */
    c.legendaryResistMax = stAb.legendaryResistance || u.legendaryResistMax || 0;
    /* 2026-10-11（用户：「传奇抗性每日会恢复，检查一下」）：**跨战斗续用剩余次数**——
       原来是每场开战都回满（等于每场 3 次，比官方宽太多）。官方口径 = 每日 N 次 ⇒ 与玄奥秘法/
       魔能祈唤同一套：开战读会话里的剩余值、战斗结束回写、长休由 RestRules 回满。 */
    c.legendaryResistLeft = (u.legendaryResistLeft != null) ? u.legendaryResistLeft : c.legendaryResistMax;
    /* 2026-10-10 片 5：**能力与传奇动作清单随单位**（调查面板只读单位自己的字段——
       数据是"这个单位实际拥有的"，不是回头查怪物库那份原文）。 */
    c.traits = (ab.traits || []).map(x => ({ id: x.id, name: x.name, kind: x.kind, uses: x.uses, count: x.count, desc: x.desc }));
    c.legendaryList = (stAb.legendaryActionList || []).map(x => Object.assign({}, x));
    c.legendaryTpl = (ab.legendary || []).map(x => ({ id: x.id, name: x.name, uses: x.uses }));
    /* 山丘符文**被动**（2026-09-22 P6 符文骑士 TCE）：刻符期间「对抗中毒豁免优势 + 毒素伤害抗性」——
       原型没有"符刻在哪件物品上"的模型 ⇒ 只要学过山丘符文即视为已刻（`passiveResist` 由数据给）。 */
    if (OD.isRuneKnight && OD.isRuneKnight(u)) {
      OD.runesOf(u).forEach(id => {
        const rd = OD.RUNES[id];
        (rd && rd.passiveResist ? rd.passiveResist : []).forEach(ty => {
          if (c.resistances.indexOf(ty) === -1) c.resistances.push(ty);
        });
      });
    }
    c.desc = u.desc || '';
    return c;
  }
  /** 契约位本环（2026-09-07：按 classes 里 warlock 职业等级取 pact 表行；兼职不再误取 full 槽最高键；
      无 classes 旧档按总等级近似；取不到回退 spellSlotMax 最高键） */
  function pactRingOf(u) {
    if (!u) return null;
    const classes = (u.classes && u.classes.length) ? u.classes : null;
    const row = OD.pactRowOf(classes, u.level || 1);
    if (row) return Number(Object.keys(row)[0]) || null;
    const keys = Object.keys((u.spellSlotMax || {})).map(Number).filter(k => k > 0);
    return keys.length ? Math.max(...keys) : null;
  }
  /* 2026-10-12（怪物规模化自检 L1）：唯一的真源搬到 `data.js` 的 `OD.diceSides` / `OD.diceCount`
     （`OD.monsterSkillsOf` 与冒烟工具都要用）—— 这里保留同名薄壳，调用点一个都不用改，行为逐字节一致。 */
  const diceSides = d => OD.diceSides(d);
  const diceCount = d => OD.diceCount(d);
  /** 体型 → token 尺寸类（Small 小/Medium 中/Large 大） */
  function sizeClass(u) {
    return u.size === 'Tiny' || u.size === 'Small' ? 'sm' : u.size === 'Large' ? 'lg' : 'md';
  }

  /** 先攻：d20 + 敏捷修正，降序（init 写入单位，先攻条/日志显示用） */
  function rollInitiative() {
    // 2026-08-24 子职业：刺客先攻优势（掷两次取高）/ 幽暗追猎者 +3 / 预言学派 +3（5e 3 级特性）
    B.order = B.units.map(u => {
      // 2026-09-21 野蛮人 L7「野性直觉」：骰先攻**优势**（与刺客先攻优势同一写法）
      const advInit = u.subclass === 'assassin' || u.feralInstinct;
      const roll = advInit ? Math.max(d20(), d20()) : d20();
      const init = roll + OD.mod(u.dex || 10) + ((u.feats || []).includes('alert') ? 5 : 0) +
        ((u.subclass === 'gloom-stalker' || u.subclass === 'divination') ? 3 : 0);
      return { u, init };
    })
      .sort((a, b) => b.init - a.init)
      .map(x => { x.u.init = x.init; return x.u; });
  }

  /* ---------------- 核心事件接线 ---------------- */
  /* ---------------- 关键事件摘要（2026-08-31 用户：LLM 战况只给关键信息，不给全量日志） ----------------
     记录点 = CombatCore keyEvent 钩子（杀死/救活/倒地/死亡豁免）；死亡名单 = 结束追加日志（玩家侧），
     关键事件文本 = 结束交 DM（LLM 侧）。玩家看的全量日志照旧在对应时机插入 */
  function recordKeyEvent(evt) {
    if (!B || !B.keyEvents) return;   // 快照恢复等路径无 keyEvents 时不记录
    const lv = u => '（lv' + (u.level || '?') + '）';
    const skillName = evt.skill ? evt.skill.name : null;
    let line = null;
    switch (evt.type) {
      case 'kill':
        line = evt.attacker
          ? evt.attacker.name + lv(evt.attacker) + (skillName ? ' 的「' + skillName + '」杀死了 ' : ' 的攻击杀死了 ') + evt.target.name + lv(evt.target) + '！'
          : evt.target.name + lv(evt.target) + (evt.via ? ' 因「' + evt.via + '」死亡！' : '') + (evt.skill ? ' 因「' + evt.skill.name + '」' : '') + '死亡！';   // 2026-08-31：via = 环境/dot 来源归因
        break;
      case 'down':
        /* 2026-09-29 gr177 用户：「非致命打开后，这个 NPC 没有死只是濒死」——**给 DM 的文本必须说清**
           （打晕 ≠ 倒地死亡豁免；否则 DM 下一轮会把这个人当活人继续用）。 */
        line = evt.nonLethal
          ? evt.target.name + lv(evt.target) + ' 被**打晕**了（非致命开关：HP 保留 1、濒临死亡、**没有死**）'
          : evt.target.name + lv(evt.target) + ' 倒下了！（进入死亡豁免）';
        break;
      case 'ds-fail':
        line = evt.target.name + ' 死亡豁免失败（' + evt.fail + '/3）' + (evt.roll === 1 ? '（自然 1，记 2 败）' : '');
        break;
      case 'ds-succ':
        line = evt.target.name + ' 死亡豁免成功（' + evt.success + '/3）';
        break;
      case 'death':
        line = evt.target.name + lv(evt.target) + ' 死亡' + (evt.via === 'exhaustion' ? '（力竭 6 级）' : '（死亡豁免 3 失败）') + '！';
        break;
      case 'revive':
        line = (evt.caster ? evt.caster.name + lv(evt.caster) + (skillName ? ' 的「' + skillName + '」救活了 ' : ' 协助拉起了 ') : '') +
          evt.target.name + lv(evt.target) + '！';
        break;
      case 'stand':
        line = evt.target.name + ' 死亡豁免自然 20——重新站起！';
        break;
    }
    if (!line) return;
    B.keyEvents.push(line);
    /* 2026-09-29 `gr175`：文本行给 LLM，**结构化记录给规则层**——友军误伤判定要"谁杀的谁"
       （`playerKill` = 击杀者是玩家方单位；被敌人打死不算）。 */
    if (evt.type === 'kill' || evt.type === 'death') {
      (B.kills = B.kills || []).push({
        target: evt.target.id, targetName: evt.target.name,
        attacker: evt.attacker ? evt.attacker.id : '', attackerName: evt.attacker ? evt.attacker.name : '',
        playerKill: !!(evt.attacker && evt.attacker.isPlayer)
      });
    }
    // 死亡名单（战斗结束追加日志）——kill（敌方/召唤物直接死亡）与 death（玩家死亡豁免致死）都记；
    // 2026-08-31 修：召唤物单独标注（原算"我方"→ DM 摘要"玩家 骷髅"误导）
    if ((evt.type === 'kill' || evt.type === 'death') && !B.deaths.some(d => d.name === evt.target.name)) {
      B.deaths.push({ name: evt.target.name, side: evt.target.summoned ? 'summon' : (evt.target.isPlayer ? 'player' : 'enemy'), x: evt.target.x, y: evt.target.y });   // 2026-10-06 Phase 2：补**尸体坐标**（`summon.origin='corpse'` 的前置）
      /* 2026-10-06 Phase 3（`onKill` 击杀触发）：本次击杀**所用的技能**带 `onKill.summon{id,count}`
         ⇒ 在**尸体位置**召出 N 个（这就是「爆骷髅」那类）。关键事件里本来就带 `skill`（core 的 _fireKey）。
         ⚠ 这段跑在伤害结算的监听里 ⇒ 整体 try/catch，召唤出问题也绝不打断结算。 */
      try {
        const ok = evt.skill && evt.skill.onKill && evt.skill.onKill.summon;
        if (ok && ok.id && B && !B.winner) {
          const n = Math.max(1, Math.min(4, +ok.count || 1));
          for (let i = 0; i < n; i++) summonUnit(evt.attacker, { id: ok.id, origin: 'tile' }, { x: evt.target.x, y: evt.target.y });
          log('💀 ' + (evt.skill.name || evt.skill.id) + '：击杀触发——在尸体处召出 ' + n + ' 个「' + ok.id + '」');
        }
      } catch (e) { console.warn('onKill 召唤失败（已忽略）', e); }
    }
  }

  function wireCore() {
    /* 2026-10-10（**基线全量 + 带改动全量各崩一次，都是这一类**）：战斗结束/放弃/切客机镜像会把
       `B`（必要时还有 `core`）置空，但**订阅还挂在 core 上** —— 残余回调（换回合的 onTurnStarted、
       伤害结算里的 onCombatantChanged…）继续跑就会解引用 null：
         · 第一次：`pushLog` 读 `B.log` ⇒ TypeError（已单独修）
         · 第二次：`onTurnStarted` 写 `B.round` ⇒ TypeError（**整套用例直接中断**）
       逐一打补丁永远漏（core 有 8 个订阅点）。⇒ 统一入口守卫：包装一层，
       `B` 或 `core` 为空（或订阅的 core 已不是当前 core）就**静默作废**这次回调。
       真机对应：打完架 / 放弃战斗 / 切回等待区后控制台报错、流程卡住。 */
    const wiredCore = core;   // ⚠ 必须**闭包捕获**：core 是模块级变量，之后可能换实例（测试会换）
    const aliveCb = fn => function () {
      /* ⚠⚠ 2026-10-10 踩坑：这里**不能用 `this`** 判"还是不是那个 core"——订阅回调有的是箭头函数、
         有的用 `fn.apply` 调用，`this` 根本不可靠（实测：一律 !== core ⇒ **所有回调被静默作废**，
         变身/伤害/日志全都不执行，22 条断言当场红）。改成闭包捕获。 */
      if (!B || !core || core !== wiredCore) return;   // 战斗上下文已销毁 ⇒ 这次回调无效
      return fn.apply(null, arguments);
    };
    core.onLog(aliveCb(line => pushLog(line)));
    core.onKeyEvent(aliveCb(recordKeyEvent));   // 2026-08-31 关键事件（杀死/救活/倒地/死亡豁免）
    // 2026-09-10 系结本源（守护之链/系结本源）链接共享：两端同步飘字（用户：飙字要同步——
    // 共享伤害/治疗不走 skillResolved 的 results，需独立订阅）
    core.onKeyEvent(aliveCb(evt => {
      if (!evt || evt.type !== 'link-share' || !evt.target) return;
      floatText(evt.target, (evt.kind === 'heal' ? '+' : '-') + evt.amount, evt.kind === 'heal' ? 'heal' : 'dmg');
    }));
    core.onTurnStarted(aliveCb(u => {
      /* 轮数（2026-10-06 Phase 1.3）：**唯一真源 = `core.turnCount`**（本轮刚给 core 补上；
         gr250 那版是 battle.js 自己按先攻序回绕数的，口径重复 ⇒ 已废）。 */
      B.round = core.turnCount || B.round || 1;
      B.movesWarned = {};   // 2026-10-02 用户第 20 项：新回合允许再提醒一次"移动力不足"
      B.mvWarn = null;      // （角标由 renderField 按 B.mvWarn 重画——这里不碰 DOM）
      // AI 回合看门狗（2026-08-30 起 20s；**2026-09-16 用户⑩：放宽到 90s 可调**）——敌方/召唤物/AI 队友
      // 回合启动：宕机（反应弹层/卡死）超时自动跳回合。⚠ 房主把 AI 队友设成"手动"自己操作时也走这条，
      // 所以必须给足时间（用户真机反馈 20 秒太短）。下限 30s 防误设 0 让真卡死无兜底。
      if (aiWatchdog) { clearTimeout(aiWatchdog); aiWatchdog = null; }
      if ((!u.isPlayer || u.ai) && !u.isDown && !u.isDead && core.phase !== R.TurnPhase.CombatEnded) {
        const waitMs = turnTimeoutMs();
        const wd = () => {
          aiWatchdog = null;
          /* 2026-10-03：`B`/`core` 是模块级变量——放弃战斗或切客机镜像后可能已经清空，
             到这里直接解引用会抛 Uncaught TypeError（合并切片跑时把跑者打崩过）。判空即作废。 */
          if (!B || !core) return;
          if (B.winner || core.phase === R.TurnPhase.CombatEnded) return;
          if (core.currentActor !== u) return;   // 回合已推进：看门狗作废
          if (rxnBusy) return;   // 2026-09-06 反应窗口内不跳回合（下个 turnStarted 会重挂看门狗）
          /* gr194（H2）：LLM 请求在途 ⇒ **续一段时间**而不是跳回合——LLM 往返本来就慢，
             但也不能无限等（真卡住时下一轮仍会超时兜底）。 */
          if (B.llmBusy) { aiWatchdog = setTimeout(wd, waitMs); return; }
          log('⏰ ' + u.name + ' 行动超时（' + Math.round(waitMs / 1000) + ' 秒）——自动跳过回合');
          core.advanceTurn();
        };
        aiWatchdog = setTimeout(wd, waitMs);
      }
      // 借机攻击（2026-08-31 用户规则：被消耗只能等**自己过回合**后恢复——回合开始恢复状态；
      // 原"先攻首位回合清空"会令先攻靠后者提前恢复，已废弃）
      u.oppReady = true;
      // 移动力：基础速度 + 效果修正（冷冻射线/迟缓术 -10、大步奔行/加速术 +10、力竭 -5×等级；
      // 2026-08-23 C 档：飞行术 ×2）
      let baseMoves = u.speed;
      if (core.hasTag(u, 'slowed') || core.hasTag(u, 'slow')) baseMoves = Math.max(5, baseMoves - 10);
      if (core.hasTag(u, 'longstrider')) baseMoves += 10;
      if (core.hasTag(u, 'haste')) baseMoves += 10;
      if (core.hasTag(u, 'fly')) baseMoves *= 2;   // 飞行术：移动力翻倍
      const ex = (u.effects || []).find(e => e.id === 'exhausted');
      if (ex && ex.level) baseMoves = Math.max(0, baseMoves - ex.level * 5);   // 力竭：速度 -5×等级
      B.moves = baseMoves;
      B.dashed = false;
      delete u._thornAcc;   // 2026-09-01 荆棘丛生移动距离累计按回合清零
      B.groundFx.forEach(fx => fx._hit = {});   // 2026-09-01 云类"第一次进入"结算标记每回合重置
      B.skillMode = null;
      B.confirmSkill = null;
      B.skillRing = null;
      B.concTag = null;
      B.moveMode = false;
      B.cloudMove = false;
      B.pick = null;
      B.sel = u.isPlayer ? u : null;
      if (u === B.order[0]) tickFxDuration();   // 每轮（先攻首位回合）地形时长递减
      tickGroundFx(u);                          // 地形对当前行动者的结算（灼烧/倒伏/沉默/毒云）
      tickTethers();                            // 2026-09-10 连接特效：全身掩护终止判定（房主权威）
      render();
      if (!u.isPlayer && !u.isDown && !u.isDead) scheduleEnemyAct(u);
      else if (!u.isPlayer && u.isDead) core.advanceTurn();   // 地形烧死/毒死行动者：自动推进，防卡回合
      // AI 队友（2026-08-28 多人缺人补位）：默认自动行动（复用召唤物 AI 路径，不受 autoSummon 开关影响）；
      // 2026-08-31 用户：aiAuto 关闭 → 不自动，回合停住由房主手动控制（B.sel 已选中该角色）
      else if (u.isPlayer && u.ai && !u.isDown && !u.isDead && B.aiAuto) scheduleSummonAct(u, true);
      else if (u.isPlayer && u.ai && u.isDead) core.advanceTurn();
      // 自动召唤物（2026-08-25 用户：开关开启后召唤物不再手控，AI 与敌人一致——自己过回合；
      // 2026-08-31 按主人分旗：玩家只自动自家召唤物——见 summonAuto）
      else if (u.isPlayer && u.summoned && summonAuto(u) && !u.isDown && !u.isDead) scheduleSummonAct(u);
      else if (u.isPlayer && u.summoned && summonAuto(u) && u.isDead) core.advanceTurn();
      mpBroadcastBattle();   // 2026-08-29 多人：回合切换广播（客机同步行动权）
    }));
    // 2026-08-30 系统性广播（用户：按单一真相 CombatCore 规则统一补，不再逐个修）：
    // combatantChanged = 规则状态变更的通用信号（伤害/治疗/效果/位移/法术位/死亡豁免/倒地）——
    // 节流 30ms 合并一次广播，客机任何状态变更即时同步；其余事件（turnStarted/attackResolved/
    // skillResolved/combatEnded）已有独立广播
    // 2026-10-06 Phase 4：`revertBrokenForms` = 变身载荷被摘掉（解除/到期）⇒ 变回原形
    core.onCombatantChanged(aliveCb(() => { render(); scheduleBattleBroadcast(); dispelOrphans(); revertBrokenForms(); }));   // 2026-09-02 主人死亡 → 其召唤物消散
    core.onAttackResolved(aliveCb(r => {
      animateAttack(r); render(); mpBroadcastBattle();   // 2026-08-29 攻击结算广播
      // 2026-08-30 客机特效：动画事件广播（无 core 的客机本地播放同款动画）
      /* 2026-10-11 真机（B 组新 bug）：带上**出手瞬间的坐标**（`at`）——AI 常先走位再打，
         而位置快照在本条 anim 之后才广播 ⇒ 客机播放时会用旧坐标（见 mpPlayAnim 的说明）。 */
      mpBroadcastAnim({ kind: 'attack', attacker: r.attacker && r.attacker.id,
        at: r.attacker ? { x: r.attacker.x, y: r.attacker.y } : null,
        results: [{ id: r.target && r.target.id, hit: !!r.hit, crit: !!r.crit, targetDied: !!r.targetDied, damage: r.damage }] });   // 2026-08-31 C3：客机伤害飘字
      // 2026-09-02 炼狱叱喝（被命中后反应）——受击者是本方真人才询问
      if (r.attacker && !r.attacker.isPlayer) maybeHellishRebuke(r);
      dispelOrphans();   // 2026-09-02 攻击击杀主人 → 随从同步消散（combatantChanged 双保险）
    }));
    core.onSkillResolved(aliveCb(sr => {
      // 释放后统一清空多选/升环状态（2026-08-22 用户：魔法飞弹打完虚线残留——防御任何释放路径）
      B.multiPicked = null;
      B.skillRing = null;
      animateSkill(sr);
      mpBroadcastAnim({ kind: 'skill', attacker: sr.attacker && sr.attacker.id,
        at: sr.attacker ? { x: sr.attacker.x, y: sr.attacker.y } : null,   // 2026-10-11：走位后施法的坐标（客机不再画在移动前）
        /* 2026-10-21：`hit` 要保住**三态**（true/false/null）——纯 buff 类结算没有攻击检定，
           压成 false 会让客机把「法师护甲」也弹成 MISS（房主/客机表现必须一致）。 */
        results: (sr.results || []).map(r => ({ id: r.target && r.target.id, hit: r.hit == null ? null : !!r.hit, effectApplied: !!r.effectApplied, saveRoll: r.saveRoll, targetDied: !!r.targetDied, damage: r.damage, healed: r.healed, tempHpGained: r.tempHpGained })),   // 2026-08-31 C1/C2/C3：客机治疗/豁免/伤害飘字
        skill: safeSkillCopy(sr.skill), castPos: B.lastCastPos || null });   // 2026-08-30 客机特效（光束落点/线形光束）
      applySkillEffects(sr);
      // 物品消耗（2026-08-25 用户：卷轴/投掷物实打实消耗——释放成功即销毁/移除）
      const sess = OD.session.get();
      if (sess && B.pendingScroll) {
        removeInvOne(sess, B.pendingScroll);
        log('📜 卷轴·' + (sr.skill ? sr.skill.name : '') + ' 释放完毕——卷轴销毁');
        B.pendingScroll = null;
      }
      if (sess && B.pendingThrow) {
        removeInvOne(sess, B.pendingThrow);
        log('🎯 投掷物已消耗');
        B.pendingThrow = null;
      }
      render();
      mpBroadcastBattle();   // 2026-08-29 技能结算广播（含地形/召唤/HP 全量）
    }));
    /* ⚠ combatEnded **不能**用 aliveCb 包：它就是"战斗结束"的那一下（此时 B 还在，
       回调里 finish() 才去清场）——包了就永远不会结算。 */
    core.onCombatEnded(playersWon => finish(playersWon));
    core.onConcentrationBroken(aliveCb(old => {
      // 专注打断：旧专注的地面效果（浓雾/毒云/沉默场）与墙（火墙/冰墙/力场墙/棘墙）随之消散
      // 2026-09-07 改：按施法者归属隔离（casterId）——多人放同类专注地形各自独立、互不干预；
      // 原按 type/srcSkill 粗过滤 → 会连带清掉队友/其他技能的同型地形（双雾一断俱断、
      // 炽焰法球（burning-ground）断掉会连火球灼烧地面一起清——用户拍板要隔离）
      const me = old.caster && old.caster.id;
      const fx = old.skill && old.skill.groundFx;
      if (fx && me) B.groundFx = B.groundFx.filter(g => g.type !== fx.type || g.casterId !== me);
      if (old.skill && old.skill.wall && me) B.groundFx = B.groundFx.filter(g => !(g.wall && g.casterId === me));
      render();
      mpBroadcastBattle();   // 2026-08-30 系统性广播：专注打断（地形/墙消散）同步客机
    }));
  }

  /* ===================== 2026-09-30 `gr194`（H2）：LLM 按 NPC 接管战斗 =====================
     用户口径：「按照 NPC 来——给 LLM 提供扮演提示词，让他设身处地扮演该单位；我们提供基础参战环境、数据，
     然后每一步提供战场变化数据，让它进行战术选择」。**默认关**（`settings.combat.llmBattle`，静默），
     开了才花 token；Boss 与普通敌人同待遇。
     铁律：**任何失败/超时/非法决策 ⇒ 静默回落到下面原样的本地 AI**（绝不让战斗卡住——`gr156` 的教训）。
     ⚠ 默认关 ⇒ 全量 `battle-flow` 的骰序**完全不受影响**（这条路径不进任何随机）===================== */
  function llmBattleEnabled() {
    try { return ((OD.store.getSettings() || {}).combat || {}).llmBattle === true; } catch (e) { return false; }
  }
  /** 谁归 LLM 管：**敌方**走主开关；客机不请求（房主权威，动作照既有快照广播）；被放逐/失能的在上面已早退。 */
  function llmEligible(u, cfg) {
    if (!u || B.remote) return false;
    if (u.isDead || u.isDown) return false;
    if (!OD.llm || !OD.llm.chat || !OD.battleDecisionMessages) return false;
    const c = cfg || ((OD.store.getSettings() || {}).combat || {});
    if (u.isPlayer) {
      /* 2026-10-05 用户 I-3：主开关「LLM 接管战斗」只覆盖**敌方**；
         AI 队友 / 召唤物**各自一个子开关**（默认都关）——开了它们每回合也各调一次 LLM（更费 token）。 */
      if (u.summoned) return c.llmBattleSummons === true;
      if (u.ai) return c.llmBattleAllies === true;
      return false;
    }
    return true;
  }
  /** 请求一次「这个单位要怎么做」——成功后执行，任何异常/非法/超时都回落到本地 AI。 */
  function llmTakeTurn(u, retry) {
    /* 2026-10-05（I-3）：`retry` = 失败后回落哪个本地 AI 调度器。
       敌方 = scheduleEnemyAct（默认）；**AI 队友/召唤物必须显式传 scheduleSummonAct** ——
       否则召唤物失败后会去跑"打玩家"的那套敌方逻辑（会自相残杀）。 */
    const sched = typeof retry === 'function' ? retry : (() => scheduleEnemyAct(u, 0));
    const s = OD.session.get();
    const cfg = (OD.store.getSettings() || {}).combat || {};
    const maxCalls = Math.max(1, parseInt(cfg.llmBattleMax, 10) || 40);
    const back = why => {
      if (why) log('🧠 ' + u.name + '：' + why + '——回落到本地 AI');
      delete B.llmTried[u.id];
      try { sched(); } catch (e) { core.advanceTurn(); }
    };
    if ((B.llmCalls || 0) >= maxCalls) { log('🧠 LLM 接管已达本场上限（' + maxCalls + ' 次）——本场改回本地 AI'); return back(''); }
    B.llmCalls = (B.llmCalls || 0) + 1;
    B.llmBusy = true;
    let msgs;
    try {
      const campaign = OD.store.findCampaign(s && s.campaignId) || null;
      const delta = OD.battleDeltaText(B);
      B.llmLogCursor = delta.cursor;
      msgs = OD.battleDecisionMessages(
        OD.battlePersonaFor(u, s, campaign),
        OD.battleStateText(core, u, { moves: B.moves, scene: B.scene, pxPerFeet: PX_PER_FEET }),   // 距离换算必须传真实常量
        delta.text,
        OD.battleActionOptions(u, core));
    } catch (e) { B.llmBusy = false; return back('准备请求失败（' + ((e && e.message) || e) + '）'); }
    log('🧠 ' + u.name + ' 正在按自己的打法权衡…（第 ' + B.llmCalls + '/' + maxCalls + ' 次）');
    /* W9-06：LLM 回合请求加超时兜底（默认 15s；失败/超时都回本地 AI，不让战斗卡住）。 */
    const llmTimeoutMs = Math.max(1000, Number((OD.store.getSettings().combat || {}).llmBattleTimeoutMs) || 15000);
    let llmTimer = null;
    const llmCtl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const llmTimeout = new Promise(resolve => {
      llmTimer = setTimeout(() => {
        try { if (llmCtl) llmCtl.abort(); } catch (e) {}
        resolve('__OD_LLM_TIMEOUT__');
      }, llmTimeoutMs);
    });
    Promise.race([Promise.resolve(OD.llm.chat(msgs, { json: true, profile: 'structured', tag: 'LLM 战斗·' + u.name, signal: llmCtl && llmCtl.signal })), llmTimeout]).then(txt => {
      if (llmTimer) { clearTimeout(llmTimer); llmTimer = null; }
      B.llmBusy = false;
      if (txt === '__OD_LLM_TIMEOUT__') return back('请求超时（' + Math.round(llmTimeoutMs / 1000) + 's）');
      if (!txt) return back('模型没有回复');
      const dec = OD.validateBattleDecision(OD.llm.extractJson(txt), u, core);
      if (!dec.ok) {
        /* W9-06：完整动作协议不合法时，再用「只挑候选」协议兜底一次（不会编造动作）。 */
        if (OD.ai && OD.ai.chooseWithLLM && cfg.llmChoiceFallback !== false) {
          const foes = core.combatants.filter(c => c && c.isAlive && !c.isDown && (!!c.isPlayer !== !!u.isPlayer));
          const ctx = { self: u, targets: foes, canAct: true };
          return OD.ai.chooseWithLLM(ctx, { timeoutMs: 8000 }).then(ch => {
            if (ch && ch.ok && ch.intent && ch.intent.type === 'attack') {
              delete B.llmTried[u.id];
              try { execLlmDecision(u, { action: 'attack', target: ch.intent.targetId }, retry); }
              catch (e) { back('执行异常（' + ((e && e.message) || e) + '）'); }
              return;
            }
            back('决策不合法（' + dec.why + '）');
          }).catch(() => back('决策不合法（' + dec.why + '）'));
        }
        return back('决策不合法（' + dec.why + '）');
      }
      delete B.llmTried[u.id];
      try { execLlmDecision(u, dec.plan, retry); }
      catch (e) { back('执行异常（' + ((e && e.message) || e) + '）'); }
    }).catch(() => { if (llmTimer) { clearTimeout(llmTimer); llmTimer = null; } B.llmBusy = false; back('请求失败'); });
  }
  /** 执行 LLM 选定的战术（用**既有原语**，不新造规则路径）：附赠自增益 → 走进射程 → 施放/普攻 →
     复用 `finishAiTurn` 的收尾（剩余移动力后撤/去重/推进回合）。 */
  function execLlmDecision(u, plan, retry) {
    const sched = typeof retry === 'function' ? retry : (() => scheduleEnemyAct(u, 0));
    let target = core.combatants.find(c => c && c.id === plan.target);
    if (!target || target.isDead) { log('🧠 ' + u.name + ' 的目标已不在场——本地 AI 接管'); delete B.llmTried[u.id]; sched(); return; }
    const sk = plan.action === 'attack' ? null : ((u.skills || []).find(s => s && s.id === plan.action) || null);
    if (plan.action !== 'attack' && !sk) { log('🧠 ' + u.name + ' 的动作已不可用——本地 AI 接管'); delete B.llmTried[u.id]; sched(); return; }
    if (plan.say) log('💬 ' + u.name + '：' + plan.say);
    if (plan.bonus) {
      const bs = (u.skills || []).find(s => s && s.id === plan.bonus && s.consume === 'bonus');
      if (bs && core.skillUsable(u, bs)) core.performSkill(u, bs, [u]);
    }
    /* 2026-10-11：范围动作常不写 range（吐息/火球）——按本地 AI 的同款缺省 30 尺走近，别贴脸放。 */
    const rangeFeet = sk ? (sk.range || (sk.target === 'area' ? 30 : 5)) : 5;
    if (Math.hypot(target.x - u.x, target.y - u.y) > rangeFeet * PX_PER_FEET) {
      let moved = false;
      const doMove = () => { moved = approachAlongPath(u, target, rangeFeet); };
      let byMove = false;
      if (target && OD.ai && OD.ai.execute) {
        const ex = OD.ai.execute({ type: 'move', targetId: target.id }, { self: u, targets: [target], canAct: true }, { move: doMove });
        if (ex && ex.ok) byMove = true;
      }
      if (!byMove) doMove();
      if (core.hasTag(u, 'prone') || u.isDead || u.isDown) { core.advanceTurn(); return; }
      if (!moved && Math.hypot(target.x - u.x, target.y - u.y) > rangeFeet * PX_PER_FEET) {
        log('🧠 ' + u.name + ' 走位后仍够不到 ' + target.name + '——回合结束');
        core.advanceTurn();
        return;
      }
    }
    if (core.phase === R.TurnPhase.CombatEnded || u.isDead || u.isDown) return;
    /* 2026-10-20 用户第 10 条（真机：「AI 投掷穿墙的问题还是没有解决（LLM 模式下），必须得有一个实际的方案」）——
       **LLM 这条路径原来完全没有视线闸门**：它只校验"目标还在 / 动作可用 / 走得到射程"，
       于是隔着障碍/力场墙点名一个目标也照打（本地 AI 有 2683 那道闸门，LLM 绕过了）。
       现在的硬闸门（三条，fail-closed）：
         ① 远程/投掷先找一个"看得见目标"的落脚点（与本地 AI 共用 findLosSpot）；
         ② 还看不见 ⇒ 换一个**看得见且在射程内**的敌人；
         ③ 一个都没有 ⇒ **本回合不攻击**，交回本地 AI 重规划（它走同一套 LOS 判据）。
       近战（≤5 尺）不受影响：贴脸打不需要"投掷弹道"。 */
    if (sk ? (sk.target !== 'self' && (sk.range || 5) > 5)
           : Math.hypot(target.x - u.x, target.y - u.y) > reachBound(5)) {
      if (!losClear(u.x, u.y, target.x, target.y)) {
        const spot = findLosSpot(u, target, 3);
        if (spot) {
          moveUnit(u, spot.x, spot.y, { partial: true });
          if (core.hasTag(u, 'prone')) { core.advanceTurn(); return; }
          if (u.isDead || u.isDown) { core.advanceTurn(); return; }
        }
        if (!losClear(u.x, u.y, target.x, target.y)) {
          const rangeFt = sk ? (sk.range || 5) : 60;
          const alt = core.combatants.filter(c => c && c !== target && c.isAlive && !c.isDown &&
            (!!c.isPlayer !== !!u.isPlayer) && losClear(u.x, u.y, c.x, c.y) &&
            Math.hypot(c.x - u.x, c.y - u.y) <= rangeFt * PX_PER_FEET)
            .sort((a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y))[0];
          if (alt) {
            log('🧠 ' + u.name + ' 与 ' + target.name + ' 之间隔着墙/障碍——改用看得见的 ' + alt.name);
            target = alt;
          } else {
            log('🧠 ' + u.name + ' 与 ' + target.name + ' 之间隔着墙/障碍，也没有其他看得见的目标——交回本地 AI 重规划');
            delete B.llmTried[u.id];
            sched();
            return;
          }
        }
      }
    }
    /* 2026-10-11 真机（LLM 接管战斗时红龙从不吐息）：LLM 现在也能选**范围动作**（选项清单放开了）——
       它给的 target = **瞄准锚点**（往哪个单位那边放），方向/落点/命中名单交给 aimArea
       （与本地 AI 同一份几何；优先多罩人、少罩友军）。 */
    /* 2026-10-13（第 1 项）：**自身向动作**先短路——不然会被下面"走到射程内"那段按射程 5 尺走近目标
       （回避/撤离/躲藏的目标就是自己，射程 0）⇒ 白挨一轮借机还白走。目标一律取自己。 */
    if (sk && sk.target === 'self') {
      const rs = core.performSkill(u, sk, [u], { noAutoEnd: true });
      if (rs === null) { log('🧠 ' + u.name + ' 的「' + sk.name + '」没能生效——本地 AI 接管'); delete B.llmTried[u.id]; sched(); return; }
      finishAiTurn(u, target, 0, sk);
      return;
    }
    /* 2026-10-13（用户点名：瞬移要做）：**瞬移**走"目标身边空位"那条几何（与玩家点目标瞬移同款），
       不走 aimArea（那是 AoE 的落点几何，对瞬移没意义）。执行仍走既有的 `s.teleport` 分支：
       先读 B.lastCastPos 算落点 → teleportUnit + 残影 + 客机广播。 */
    if (sk && sk.teleport) {
      const spot = teleportSpotFor(u, target);
      B.lastCastPos = spot;
      const rt = core.performSkill(u, sk, [], { noAutoEnd: true });
      if (rt === null) { log('🧠 ' + u.name + ' 的「' + sk.name + '」没能生效——本地 AI 接管'); delete B.llmTried[u.id]; sched(); return; }
      const fx0 = u.x, fy0 = u.y;
      teleportUnit(u, spot.x, spot.y);
      teleportFx(fx0, fy0, u);
      mpBroadcastAnim({ kind: 'teleport', attacker: u.id, x: spot.x, y: spot.y });
      log('✨ ' + u.name + ' 使用「' + sk.name + '」——瞬移到 ' + (target ? target.name + ' 身边' : '空位') + '！');
      finishAiTurn(u, target, 5, sk);
      return;
    }
    /* 2026-10-13（用户：「墙，现在可以实现了」）：**造墙**专用分支——target = 要挡住的敌人，
       方向/起点走 aiWallSpot（与本地 AI 同一份几何），放不下就回落普攻（不静默过回合）。 */
    if (sk && sk.wall) {
      const spot = aiWallSpot(u, sk, target);
      if (!spot) {
        log('🧱 ' + u.name + ' 的「' + sk.name + '」找不到合适的墙位——改打一次');
        core.performAttack(u, target, 0, { noAutoEnd: true });
        finishAiTurn(u, target, rangeFeet, sk);
        return;
      }
      B.lastCastPos = { x: spot.ax, y: spot.ay };
      B.wallDir = { x: spot.dx, y: spot.dy };
      B.wallCells = spot.cells;
      B.wallRing = null;   // 同上：AI 墙不吃升环
      const rw = core.performSkill(u, sk, [], { noAutoEnd: true });
      B.wallDir = null; B.wallFrom = null; B.wallCells = 0; B.wallBad = null; B.wallRing = null;   // lastCastPos 留给元素反应
      if (rw === null) { log('🧠 ' + u.name + ' 的「' + sk.name + '」没能生效——改打一次'); core.performAttack(u, target, 0, { noAutoEnd: true }); }
      else log('🧱 ' + u.name + ' 使用「' + sk.name + '」——一道墙竖了起来！');
      finishAiTurn(u, target, rangeFeet, sk);
      return;
    }
    if (sk && sk.target === 'area') {
      const foes = core.combatants.filter(c => c && c.isAlive && !c.isDown && (!!c.isPlayer !== !!u.isPlayer));
      const mates = core.combatants.filter(c => c && c !== u && c.isAlive && !c.isDown && (!!c.isPlayer === !!u.isPlayer));
      const aim = aimArea(u, sk, target, sk.heal ? mates : foes);
      if (!aim) { log('🧠 ' + u.name + '：范围动作找不到合适落点——本地 AI 接管'); delete B.llmTried[u.id]; sched(); return; }
      B.lastCastPos = aim.pos;
      const ra = core.performSkill(u, sk, aim.targets, { noAutoEnd: true });
      if (ra === null) core.performAttack(u, target, 0, { noAutoEnd: true });
      finishAiTurn(u, target, rangeFeet, sk);
      return;
    }
    /* W9-05：LLM 选定的最后一步攻击/技能走 intent 执行器（validate → handler），
       规则仍由下面同一组 performSkill/performAttack 执行；执行器缺失/拒绝时回落直调。 */
    const doHit = (t) => {
      if (sk) {
        const r = core.performSkill(u, sk, [t], { noAutoEnd: true });
        if (r === null) core.performAttack(u, t, 0, { noAutoEnd: true });
      } else {
        core.performAttack(u, t, 0, { noAutoEnd: true });
      }
    };
    let doneByIntent = false;
    if (OD.ai && OD.ai.execute) {
      const ex = OD.ai.execute({ type: 'attack', targetId: target.id },
        { self: u, targets: [target], canAct: true }, { attack: doHit });
      if (ex && ex.ok) doneByIntent = true;
      else if (ex && ex.reason === 'handler-error') { /* 交给 finishAiTurn 收尾，不重复打 */ doneByIntent = true; }
    }
    if (!doneByIntent) doHit(target);
    finishAiTurn(u, target, rangeFeet, sk);
  }

  /* 2026-10-13（AI 覆盖面第 1 项：自保/走位）：**自身向动作**里 AI 会用得上的那几条。
     ⚠ 只收这三条 + 疾走：shapeshift（荒野形态：只能自己、AI 走 pickFormForAI 另有路径）与
     breakFree（挣脱擒抱）各有专门机制，别混进来。规则层对它们的落点是实的：
       · dodge ⇒ combat-core:2737/3459（攻击者劣势 + 敏捷豁免优势）
       · hide  ⇒ tgt-dis tag（combat-core:2720）
       · disengage ⇒ battle.js:4657/4679（移动不触发借机）
       · dash  ⇒ 视图层把剩余移动力 ×2（skillUsable 仍会吃掉本回合动作） */
  const SELF_ACT = ['dodge', 'disengage', 'hide'];
  /** 这一回合这个自保动作**值不值得花**（返回原因文案；不值得返回空串）。
      判据都是"当下处境"，不掷骰（random 只在**已经决定要用**之后挑一条时用一次）。
      ⚠ 逻辑本体在 `OD.aiSelfActionWhy`（data.js，**纯函数**）：这里只负责把视图常量（触及/格距）喂进去——
        一来能被单测与离线审计直接打，二来"本地 AI"与将来的离线工具共用同一份判据（不会漂两套）。 */
  function aiSelfAction(u, s, standing, distFeet) {
    if (!OD.aiSelfActionWhy) return '';
    return OD.aiSelfActionWhy(u, s, standing, { distFeet: distFeet, adjacentPx: MELEE_REACH + CELL * 0.5 });
  }
  /* ---------------- 2026-10-13（AI 覆盖面第 2 项）：传奇动作**自动插入** ----------------
     能力层当初的拍板是"只做数据 + 池 + 用 + 日志，不做在别人回合末自动插入"（combat-core:505 的注释）——
     结果池开了 3/3 却**没有任何调用点**：玩家在调查面板看得到"传奇动作 3/3"，战斗里一次都见不到。
     现在的口径（简化，写清楚免得当成 bug）：**在它自己的回合收尾时用一条**（官方是"别的生物回合结束时"，
     那需要给每个回合结束都插钩子；先做"自己回合收尾"，玩家已经能看见表现与点数消耗）。
     铁律：① 只花**能对上技能**的条目（`OD.legendaryAutoFor`，对不上的如实写 skipped 注释）；
           ② `useLegendary` 扣点失败就**什么都不做**（绝不白放）；③ 不额外掷骰（选择不随机）。
     代价要说清：它每回合都能多打一下 ⇒ 传奇怪**明显变强**（这正是"传奇动作"的本意）。 */
  function maybeLegendaryAct(u, target, wantRangeFeet) {
    if (!u || u.isDead || u.isDown || !B || B.winner) return false;
    if (core.phase === R.TurnPhase.CombatEnded) return false;
    if (!(u.legendaryMax > 0) || !(u.legendaryLeft > 0)) return false;
    if (!OD.legendaryAutoFor || !core.useLegendary) return false;
    const auto = OD.legendaryAutoFor(u);
    if (!auto.list.length) {
      if (auto.skipped.length) log('🔱 ' + u.name + ' 的传奇动作没有可自动执行的条目（' + auto.skipped.join('/') + '）');
      return false;
    }
    /* 顺序 = 怪自己的传奇动作清单顺序（不随机）；**首选做不到就依次试下一条**
       （否则"想用尾击但目标不在触及内"会让这一回合白过——池明明还有 3 点）。 */
    const tgt = (target && !target.isDead && target.isAlive) ? target : core.combatants.filter(c => c && c.isAlive && !c.isDown &&
      (!!c.isPlayer !== !!u.isPlayer))[0];
    const reachOk = sk2 => (sk2.target === 'area') || !tgt ||
      Math.hypot(tgt.x - u.x, tgt.y - u.y) <= (sk2.range || 5) * PX_PER_FEET + 1;
    const sk = auto.list.filter(reachOk)[0] || null;
    if (!sk) {
      log('🔱 ' + u.name + ' 的传奇动作目标都不在触及内——本次不使用');
      return false;
    }
    if (sk.target === 'area') {
      const foes = core.combatants.filter(c => c && c.isAlive && !c.isDown && (!!c.isPlayer !== !!u.isPlayer));
      const aim = aimArea(u, sk, tgt, foes);
      if (!aim) { log('🔱 ' + u.name + ' 的「' + sk.name + '」找不到落点——本次不使用'); return false; }
      if (!core.useLegendary(u, sk.legendaryCost || 1, sk.name)) return false;
      B.lastCastPos = aim.pos;
      const r = core.performSkill(u, sk, aim.targets, { noAutoEnd: true });
      log(r === null ? '🔱 ' + u.name + ' 的「' + sk.name + '」没能生效' : '🔱 ' + u.name + ' 使用传奇动作「' + sk.name + '」（护住 ' + aim.targets.length + ' 个目标）');
      return true;
    }
    if (!tgt) return false;
    if (!core.useLegendary(u, sk.legendaryCost || 1, sk.name)) return false;
    /* `free:true` = 不占本回合动作（传奇动作花的是自己的池，见 combat-core 里 opts.free 的注释）。 */
    const atk = core.performAttack(u, tgt, 0, { noAutoEnd: true, skill: sk, free: true });
    log('🔱 ' + u.name + ' 使用传奇动作「' + sk.name + '」' + (atk === null ? '（没能生效）' : ''));
    return true;
  }
  /** 敌方回合：自动行动（先附赠再动作；目标=近的 或 AC 低的，随机策略）。
      2026-09-07 设置「AI 反应延迟」（aiReactDelay ms）：行动前停顿模拟思考；默认 0；显式传参（rxn 冻结重试）跳过设置值 */
  function scheduleEnemyAct(u, delayMs) {
    clearTimeout(timer);
    const cfg = (OD.store.getSettings().combat || {}).aiReactDelay || 0;
    const dly = delayMs != null ? delayMs : Math.max(0, Math.min(999, cfg));
    timer = setTimeout(() => {
      try {
      if (B.winner || core.phase === R.TurnPhase.CombatEnded) return;
      if (core.currentActor !== u) return;
      if (rxnBusy) { timer = setTimeout(() => scheduleEnemyAct(u, 0), 300); return; }   // 2026-09-06 反应面板窗口冻结推进（6s 倒计时内回合不得自行进行）
      // 被放逐/失能的敌方：无法行动，直接推进回合（防卡）
      if (core.hasTag(u, 'banished') || core._inactive(u)) { core.advanceTurn(); return; }
      /* gr194（H2）：开了「LLM 接管战斗」就**本回合交给 LLM**（它扮演这个单位做战术选择）；
         失败/超时/非法 ⇒ 打上 `llmTried` 再重排一次，这次走下面**原样的本地 AI**。 */
      if (!B.llmTried[u.id] && llmBattleEnabled() && llmEligible(u)) {
        B.llmTried[u.id] = 1;
        llmTakeTurn(u);
        return;
      }
      if (B.llmTried[u.id]) delete B.llmTried[u.id];
      let players = core.combatants.filter(c => c.isPlayer && c.isAlive && !core.hasTag(c, 'banished'));
      /* 2026-10-01（放逐专题修的真 bug）：被放逐的玩家**还活着**（isAlive && !isDown），只是选不中、打不了
         ⇒ 这份名单会被清空。原来这里直接 `return`——**没推进回合** ⇒ 敌方回合当场卡住，
         只能等 90 秒看门狗（settings.combat.turnTimeoutMs）才过得去。
         空名单 = 这回合确实无事可做 ⇒ 与下面「全员倒地」同款处理：推进。 */
      if (!players.length) { core.advanceTurn(); return; }
      // 2026-08-25 用户：优先不攻击倒地（鞭尸导致怪物能赢的局输掉）——有站立目标时绝不选倒地者；
      // **全员倒地 = 冒险结束（不补刀）**——推进回合触发 _checkCombatEnd（全员倒地即失败）
      const standing = players.filter(c => !c.isDown);
      if (!standing.length) { core.advanceTurn(); return; }
      players = standing;
      /* 2026-10-06 真机⑪（用户口径：「'敌人 AI 优先打召唤物而不是你队友'这一点，**舍弃**。
         AI 完全可以有想法去攻击召唤这些召唤物的主人，这样更真实」）——
         原来这里是**硬锁**：场上有带 taunt 的召唤物，目标池就只剩它们（比"优先"强得多）。
         现在改成**软偏向**：正常策略选完目标后，若选中的不是"受挑衅"者、且够得到，才按 2/3 概率改投它。
         受挑衅 = 召唤物的 taunt 字段（旧数据）**或**单位身上的 taunted 效果 tag（真正的状态）。 */
      const taunters = players.filter(c => (c.summoned && c.taunt) ||
        (c.effects || []).some(e => (e.tags || []).indexOf('taunted') >= 0));
      // 目标选择（2026-08-24 六策略池：条件过滤 + 池内随机）：
      // 恒在池：随机锁定 / 最近 / AC 最低 / 血量最少；条件入池：集火劣势（有带 tgt-adv 效果的玩家）/ 补尸体（有倒地玩家）
      const byDist = (a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y);
      const byAc = (a, b) => a.armorClass - b.armorClass;
      const byHp = (a, b) => (a.hp / Math.max(1, a.maxHp)) - (b.hp / Math.max(1, b.maxHp));
      const downed = players.filter(c => c.isDown);
      const disadvantaged = players.filter(c => c.effects && c.effects.some(e => (e.tags || []).includes('tgt-adv')));
      /* W9-02：六策略池/选目标迁到 OD.ai（同名同口径）；OD.ai 不在时保留旧代码作兜底。
         ⚠ 随机次数不变：先一次 strat，再一次 pick；调用方传入 Math.random。 */
      let pick = null;
      if (OD.ai && OD.ai.targetPool && OD.ai.selectTarget) {
        const pool = OD.ai.targetPool(players, { disadvantaged: disadvantaged, downed: downed });
        const strat = pool[Math.floor(Math.random() * pool.length)];
        pick = OD.ai.selectTarget(strat, u, players, { rng: Math.random, disadvantaged: disadvantaged, downed: downed });
      } else {
        const pool = ['random', 'nearest', 'low-ac', 'low-hp'];
        if (disadvantaged.length) pool.push('weak');
        if (downed.length) pool.push('downed');
        const strat = pool[Math.floor(Math.random() * pool.length)];
        if (strat === 'random') pick = players[Math.floor(Math.random() * players.length)];
        else if (strat === 'nearest') pick = players.slice().sort(byDist)[0];
        else if (strat === 'low-ac') pick = players.slice().sort(byAc)[0];
        else if (strat === 'low-hp') pick = players.slice().sort(byHp)[0];
        else if (strat === 'weak') pick = disadvantaged.slice().sort(byDist)[0];
        else pick = downed.slice().sort(byDist)[0];
      }
      /* 2026-10-06 真机⑪：**受挑衅 = 软偏向**（够得到才偏；AI 仍可能去打召唤物的主人——用户要的"更真实"）。 */
      if (taunters.length && pick && taunters.indexOf(pick) < 0) {
        const reachFt = 60;
        const cand = taunters.filter(c => Math.hypot(c.x - u.x, c.y - u.y) <= reachFt * PX_PER_FEET);
        if (cand.length && Math.random() < 2 / 3) {
          pick = cand[Math.floor(Math.random() * cand.length)];
          log('🎯 ' + u.name + ' 转向受挑衅的 ' + pick.name + '（偏向 2/3，不是硬锁）');
        }
      }
      // ===== 2026-09-02 敌方召唤优先（用户：召唤类法术在 AI 眼中优先释放——先造炮灰再作战） =====
      // 泛化启用：任何敌方单位持有可用召唤法术（skillUsable 含 uses 限次）且随从不泛滥 → 本回合先召唤
      const summonSk = (u.skills || []).find(s => s.summon && s.consume === 'action' && core.skillUsable(u, s));
      if (summonSk) {
        const myMinions = core.combatants.filter(c => !c.isPlayer && c.foeSummon && c.casterId === u.id).length;
        const allMinions = core.combatants.filter(c => !c.isPlayer && c.foeSummon).length;
        if (myMinions < 2 && allMinions < 3) {
          const doSummon = () => {
            const so = summonSk.summon;
            B.summonPick = so && so.options && so.options.length
              ? so.options[Math.floor(Math.random() * so.options.length)]   // 敌方随机选型（骷髅/僵尸/元素等）
              : (so && so.id) || null;
            const st2 = stageSize();
            const spot = { x: u.x, y: Math.min(st2.h - 40, u.y + CELL) };   // 施法者身边（召唤物落点逻辑自动找空位）
            B.summonPicks = [spot];
            B.lastCastPos = spot;
            log('🔮 ' + u.name + ' 决定先召唤援军…');
            core.performSkill(u, summonSk, [], { noAutoEnd: true });
            finishAiTurn(u, pick, 5, summonSk);
          };
          let bySummon = false;
          if (pick && OD.ai && OD.ai.execute) {
            const ex = OD.ai.execute({ type: 'attack', targetId: pick.id }, { self: u, targets: [pick], canAct: true }, { attack: doSummon });
            if (ex && ex.ok) bySummon = true;
          }
          if (!bySummon) doSummon();
          return;
        }
      }
      /* ===== 2026-10-13（用户点名：瞬移要做）：**瞬移**（迷踪步/任意门/魔怪传送）=====
         处境对了**一定用**（不掷骰）：够不到最近的敌人、或被贴身而瞬移够长。
         落点复用玩家侧几何（目标身边空位）；执行走既有 `s.teleport` 分支（先算落点再 teleportUnit）。 */
      const tpSk = (u.skills || []).find(s => s.teleport && s.consume === 'action' && core.skillUsable(u, s) &&
        OD.aiTeleportWhy && OD.aiTeleportWhy(u, s, standing, { pxPerFeet: PX_PER_FEET, cell: CELL }));
      if (tpSk) {
        const doTp = () => {
          const spot = teleportSpotFor(u, pick);
          B.lastCastPos = spot;
          log('✨ ' + u.name + ' 使用「' + tpSk.name + '」——' + OD.aiTeleportWhy(u, tpSk, standing, { pxPerFeet: PX_PER_FEET, cell: CELL }));
          const rTp = core.performSkill(u, tpSk, [], { noAutoEnd: true });
          if (rTp !== null) {
            const fx0 = u.x, fy0 = u.y;
            teleportUnit(u, spot.x, spot.y);
            teleportFx(fx0, fy0, u);
            mpBroadcastAnim({ kind: 'teleport', attacker: u.id, x: spot.x, y: spot.y });   // 与瞬移既有广播同款（单机内部即 no-op）
            unstackUnit(u);
          }
          finishAiTurn(u, pick, 5, tpSk);
        };
        let byTp = false;
        if (pick && OD.ai && OD.ai.execute) {
          const ex = OD.ai.execute({ type: 'attack', targetId: pick.id }, { self: u, targets: [pick], canAct: true }, { attack: doTp });
          if (ex && ex.ok) byTp = true;
        }
        if (!byTp) doTp();
        return;
      }
      // 附赠自增益（狂暴类）：先放——与动作疾走分槽（附赠/动作），互不冲突（2026-09-01 动作疾走定稿后附赠不再抢位）
      const bonusSk = (u.skills || []).find(s => s.consume === 'bonus' && s.target === 'self');
      if (bonusSk) core.performSkill(u, bonusSk, [u]);
      /* 2026-10-13（瞬移）：**附赠瞬移**（迷踪步/妖之步 = bonus）不会进动作清单（清单只收 consume:action）——
         这里显式挑一条：处境判据与动作瞬移同一份纯函数，够不到/被围就先用附赠贴上去（随后动作照常打）。
         花附赠不花动作 ⇒ 与上面的 self 增益**不冲突**（都是 bonus，但只挑一条，先到先得）。 */
      if (!core.bonusUsed) {
        const bTp = (u.skills || []).find(s => s.teleport && s.consume === 'bonus' && core.skillUsable(u, s) &&
          OD.aiTeleportWhy && OD.aiTeleportWhy(u, s, standing, { pxPerFeet: PX_PER_FEET, cell: CELL }));
        if (bTp) {
          const bSpot = teleportSpotFor(u, pick);
          B.lastCastPos = bSpot;
          const rb = core.performSkill(u, bTp, [], { noAutoEnd: true });
          if (rb !== null) {
            const bx = u.x, by = u.y;
            teleportUnit(u, bSpot.x, bSpot.y);
            teleportFx(bx, by, u);
            mpBroadcastAnim({ kind: 'teleport', attacker: u.id, x: bSpot.x, y: bSpot.y });
            log('✨ ' + u.name + ' 附赠「' + bTp.name + '」——' + OD.aiTeleportWhy(u, bTp, standing, { pxPerFeet: PX_PER_FEET, cell: CELL }));
            unstackUnit(u);
          }
        }
      }
      // ===== 2026-09-01 先移后选重构（用户拍板 A+B 全做）=====
      // ①可达性评估：全部可用攻击手段的最远射程 → "走到射程边界所需距离" vs 移动力
      // ②动作疾走（5e 正式，用户拍板）：够不到 → 消耗动作移动力 ×2（本回合不能再攻击）
      // ③在可达射程内分层选技能（AOE ≥2 目标 > 单体技能 > 治疗，层内随机——选能打到的最高效手段）
      // ④走位 → ⑤LOS/掩体 → ⑥攻击（noAutoEnd）→ ⑦剩余移动力后撤/躲掩体 → ⑧推进回合
      const allAtk = (u.skills || []).filter(s => s.consume === 'action' && s.target === 'unit' &&
        (!s.targetSide || s.targetSide === 'enemy') && !s.heal && core.skillUsable(u, s));
      // 2026-09-16 持续形态（A-3）：已获授权（阳炎射线/召雷术专注中）→ 把「续放」并入 AOE 候选池——
      // 它同样是 1 动作、不耗法术位；阳炎射线（线状无 save/radius）本就不在既有 AOE 候选口径内，此处同样不收
      const recastAvail = core.recastSkillFor(u);
      const recastArea = (recastAvail && recastAvail.skill.target === 'area' &&
        (recastAvail.skill.save || recastAvail.skill.radius)) ? [recastAvail.skill] : [];
      // 2026-09-02 疾走判定把范围法术也算进最远射程——否则纯范围怪（火球等）被无谓疾走吃掉动作（fireball 60 尺却 dash）
      const allArea = (u.skills || []).filter(s => s.consume === 'action' && s.target === 'area' &&
        (s.save || s.radius) && !s.heal && !s.summon && core.skillUsable(u, s));
      const reachPool = allAtk.concat(allArea);
      const maxRange = reachPool.length ? Math.max(...reachPool.map(s => s.range || 5)) : 5;
      const distFeet = Math.hypot(pick.x - u.x, pick.y - u.y) / PX_PER_FEET;
      let dashed = false;   // 动作疾走标记：本回合不再攻击（5e）
      if (distFeet - maxRange > B.moves && core.useAction()) {
        B.moves *= 2;
        dashed = true;
        log('💨 ' + u.name + ' 疾走快速接近' + pick.name + '！（消耗动作，移动力 ×2）');
      }
      const reach = B.moves;   // 疾走后可用移动力（尺）
      // 技能池 + **可达性过滤**（2026-09-01 先移后选：直线需求 ≤ 剩余移动力 +0.5 容差；A* 绕行更长由走位后兜底）
      const reachOk = s => distFeet - (s.range || 5) <= reach + 0.5;
      const unitSks = allAtk.filter(reachOk);
      // 敌人治愈魔法目标 = 敌方受伤队友（有受伤队友且该队友可达才入池，目标选血量比例最低的）
      const hurtAllies = core.combatants.filter(c => !c.isPlayer && c.isAlive && !c.isDown && c.hp < c.maxHp);
      const healSks = (u.skills || []).filter(s => s.consume === 'action' && s.target === 'unit' && s.heal &&
        core.skillUsable(u, s) &&
        hurtAllies.some(a => Math.hypot(a.x - u.x, a.y - u.y) / PX_PER_FEET - (s.range || 30) <= reach + 0.5));
      const healPool = hurtAllies.length ? healSks : [];
      /** 什么攻击手段都用不上时的**兜底**（第 1 项）：被围攻就回避，能拖住敌人就撤离；
          都没有才返回 null（保持原来的"呆站一回合"语义）。 */
      const aiFallbackSelf = (uu, st) => {
        const cand = (uu.skills || []).filter(s => s.consume === 'action' && core.skillUsable(uu, s) &&
          (s.id === 'dodge' || s.id === 'disengage') && aiSelfAction(uu, s, st, distFeet));
        if (!cand.length) return null;
        const pickS = rnd(cand);
        log('🛡 ' + uu.name + ' 选择「' + pickS.name + '」（' + aiSelfAction(uu, pickS, st, distFeet) + '·本回合无可用攻击手段）');
        return pickS;
      };
      const areaCands = (u.skills || []).concat(recastArea).filter(s => s.consume === 'action' && s.target === 'area' &&
        (s.save || s.radius) && !s.wall && core.skillUsable(u, s) &&   // 2026-10-13：墙走专门的放置分支（见下方 sk.wall 分支）
        distFeet - (s.range || 30) <= reach + 0.5);   // 2026-09-01：范围技能同样射程可达过滤（落点 = 目标位置）
      // 2026-09-02 Auto 大任务：AOE 候选把友军纳入命中统计——有"≥2 玩家且不罩友军"的方向才优先选该技能；
      // 无则回退旧规则（≥2 玩家即可）。敌方法术结算本就只命中玩家，此改动 = 施放位置/方向排序（视觉合理）
      const areaOk = areaCands.filter(ask => {
        if (ask.shape === 'cone') {   // 锥形：存在覆盖 ≥2 名站立玩家的方向才可用
          const coneLen = (ask.cone && ask.cone.length) || 3;
          const dirs = standing.map(c => {
            const ang = Math.atan2(c.y - u.y, c.x - u.x);
            const hits = R.CombatCore.hitCone(B.units, u.x, u.y, u.x + Math.cos(ang), u.y + Math.sin(ang),
              coneLen, coneLen, CELL, tokenRadius(u) * 0.5).filter(t => t !== u);
            return { ps: hits.filter(t => t.isPlayer).length, al: hits.filter(t => !t.isPlayer).length };
          });
          return dirs.some(d => d.ps >= 2 && d.al === 0) || dirs.some(d => d.ps >= 2);
        }
        // 2026-09-02 AI 施法特效修复：radius 落点 = 以"站立玩家"为圆心（与执行段 safeC/blast 候选同构）。
        // 此前以施法者 u 为圆心评分——远程范围怪（火球 60 尺站远处）永远圈不到 ≥2 人 → 范围法术被滤出 → 走近战兜底
        return standing.some(p => standing.filter(c =>
          Math.hypot(c.x - p.x, c.y - p.y) <= (ask.radius || 2) * CELL + 20).length >= 2);
      });
      /* 2026-10-11 真机（用户：「红龙只是一直在啃咬，没放过吐息，但充能完毕」+「死灵法师只会亡者丧钟/冻寒之触」）：
         上面的 areaOk 口径是「锥形/圆形里 **≥2 名玩家**」⇒ **单人场永远不成立** ⇒ 范围技能被整体滤出，
         只能落到戏法/普攻（层序第一层恒空）。
         ⚠ 第二轮教训：兜底**必须用执行段那个同一个函数**（aimArea）——上一版在这里手写了一份
         oneTargetOk、而执行段还留着"≥2 人"的老闸门，两份口径不一致 ⇒ **真机依旧不吐息**。
         现在：强口径（≥2 人）优先，空则退到 aimArea 判定的"至少罩得住 1 人"。 */
      const areaUse = areaOk.length ? areaOk : areaCands.filter(ask => !!aimArea(u, ask, pick, standing));
      // 分层选优（2026-09-01：选能打到的最高效手段；2026-09-02 用户：能放强法术就不该投掷/近战）
      // 层序：AOE（≥2 目标优先，**单人场退到"罩住 1 人"兜底**）> 攻击性法术（耗法术位/限次资源）> 攻击性戏法 > 其余攻击（近战/远程/投掷）> 治疗
      const offensive = s => !s.heal && !s.summon && !s.wall && !s.teleport && s.target !== 'self';
      const atkSpells = unitSks.filter(s => s.category === 'spell' && offensive(s));
      const atkCantrips = unitSks.filter(s => s.category === 'cantrip' && offensive(s));
      const otherAtk = unitSks.filter(s => !((s.category === 'spell' || s.category === 'cantrip') && offensive(s)));
      const rnd = arr => arr[Math.floor(Math.random() * arr.length)];
      /* 2026-10-13（第 1 项）：**自保/走位**——处境危险时优先于进攻（单人场不会调 LLM 的怪也能自保）。
         ⚠ 疾走（dash）不在这里：够不到目标时上面已有"被动疾走"分支，重复会白吃动作。
         ⚠ 挑选用 `rnd`（只掷一次、只在真的要用时）——不额外增加全局骰消耗。 */
      const selfCands = (u.skills || []).filter(s => SELF_ACT.indexOf(s.id) >= 0 && s.consume === 'action' && core.skillUsable(u, s) && aiSelfAction(u, s, standing, distFeet));
      const selSelf = selfCands.length ? rnd(selfCands) : null;
      const selReason = selSelf ? aiSelfAction(u, selSelf, standing, distFeet) : '';
      if (selSelf) log('🛡 ' + u.name + ' 选择「' + selSelf.name + '」（' + selReason + '）');
      /* 2026-10-13（用户：「墙，现在可以实现了」）：**造墙候选**——只有 aiWallWhy 说值得才入池（纯函数判据），
         层序放在 AOE 之后、攻击法术之前（墙是控制手段，不该抢 AOE 的位置）。 */
      const wallCands = (u.skills || []).filter(s => s && s.wall && s.consume === 'action' && core.skillUsable(u, s) &&
        OD.aiWallWhy && OD.aiWallWhy(u, s, standing, { distFeet: distFeet, pxPerFeet: PX_PER_FEET, cell: CELL }));
      let sk = selSelf ? selSelf
        : areaUse.length ? rnd(areaUse)
        : wallCands.length ? rnd(wallCands)
        : atkSpells.length ? rnd(atkSpells)
        : atkCantrips.length ? rnd(atkCantrips)
        : otherAtk.length ? rnd(otherAtk)
        : (healPool.length ? rnd(healPool) : aiFallbackSelf(u, standing));
      // 按所选技能射程精确走到边界（A* 寻路绕行；移动穿过玩家触及 → 借机）
      const rangeFeet = sk ? (sk.range || 5) : 5;
      const dist = Math.hypot(pick.x - u.x, pick.y - u.y);
      /* 2026-10-13（第 1 项）：**自身向动作**（回避/撤离/躲藏：射程 0、不打目标）⇒ 别朝目标走过去
         ——否则"回避"之前先白挨一轮借机攻击，纯亏。 */
      const selfish = !!(sk && sk.target === 'self');
      if (!selfish && dist > rangeFeet * PX_PER_FEET) {
        let moved = false;
        const doMove = () => { moved = approachAlongPath(u, pick, rangeFeet); };
        let byMove = false;
        if (pick && OD.ai && OD.ai.execute) {
          const ex = OD.ai.execute({ type: 'move', targetId: pick.id }, { self: u, targets: [pick], canAct: true }, { move: doMove });
          if (ex && ex.ok) byMove = true;
        }
        if (!byMove) doMove();
        if (core.hasTag(u, 'prone')) { core.advanceTurn(); return; }   // 滑倒即止并推进
        if (u.isDead || u.isDown) { core.advanceTurn(); return; }   // 借机把 AI 打死/打倒 → 回合终止（approachAlongPath 内已判定）
        if (!moved) {
          // 方案 B 兜底（2026-09-01）：绕行更长/劣势地形导致没走到 → 换射程内够得到的技能
          const nowInRange = unitSks.find(s2 => Math.hypot(pick.x - u.x, pick.y - u.y) <= (s2.range || 5) * PX_PER_FEET + 1);
          if (nowInRange) sk = nowInRange;
          else {
            log(u.name + ' 走位后仍够不到 ' + pick.name + '（移动力不足）——回合结束');
            core.advanceTurn();
            return;
          }
        }
      }
      if (dashed) { core.advanceTurn(); return; }   // 动作疾走已用 → 本回合不能再攻击（5e），走完即止
      // 2026-08-31 用户③：远程保持距离——远程单位被贴脸（<10 尺）且有移动力 → 向远离目标退一步
      //（不主动贴脸近战；已在射程内不走近由上方 dist > range 门控保证）
      if (rangeFeet > 5 && Math.hypot(pick.x - u.x, pick.y - u.y) < 10 * PX_PER_FEET && B.moves >= 10) {
        const ang = Math.atan2(u.y - pick.y, u.x - pick.x);
        const nx = u.x + Math.cos(ang) * CELL, ny = u.y + Math.sin(ang) * CELL;
        const crowd = B.units.some(o => o !== u && !o.isDead && Math.hypot(o.x - nx, o.y - ny) <= tokenRadius(o) + tokenRadius(u));
        const straightFree = !lineBlockedByObstacle(u.x, u.y, nx, ny);
        if (iceCheckBeforeMove(u, nx, ny)) {
          if (straightFree && !crowd) {   // 2026-08-31 后退同样不穿障碍（直线通且无单位 → 一步退）
            const fx = u.x, fy = u.y;
            u.x = nx; u.y = ny;
            B.moves -= CELL / PX_PER_FEET;
            checkPlayerOpportunityAttack(u, fx, fy);   // 2026-08-31 修：后退离开玩家触及 → 借机（原漏触发点）
            applyThornWalk(u, fx, fy, nx, ny);   // 2026-09-01 荆棘丛生移动伤害
            if (u.isDead || u.isDown) { core.advanceTurn(); return; }   // 借机把 AI 打倒 → 回合终止
          } else if (!crowd) {
            // 2026-09-02 用户实测：保持射程拉开一步被墙挡 → A* 绕行一步（不再干站/直穿墙）
            walkPath(u, detourPath(u.x, u.y, nx, ny, { units: false, self: u }));
            if (u.isDead || u.isDown) { core.advanceTurn(); return; }
          }
        }
      }
      // 2026-08-31 用户④：AI 弹道法术 LOS——被障碍挡 → A* 绕行到能看到目标的位置再施放
      //（approachAlongPath 终点候选 = 目标邻格 → 短视线必然通透）；仍挡 → 换 LOS 通透目标；全挡 → 普攻兜底
      if (losBlocked(u, sk, pick.x, pick.y)) {
        approachAlongPath(u, pick, rangeFeet);
        if (core.hasTag(u, 'prone')) { core.advanceTurn(); return; }
        if (u.isDead || u.isDown) { core.advanceTurn(); return; }
        if (lineBlockedByObstacle(u.x, u.y, pick.x, pick.y)) {
          const losOk = core.combatants.filter(c => c.isPlayer && c.isAlive && !c.isDown && c !== u &&
            Math.hypot(c.x - u.x, c.y - u.y) <= rangeFeet * PX_PER_FEET &&
            !lineBlockedByObstacle(u.x, u.y, c.x, c.y));
          if (losOk.length) pick = losOk[Math.floor(Math.random() * losOk.length)];
          else sk = null;   // 全被挡 → 普攻兜底（近战距离检查拦截）
        }
      }
      // 2026-08-31 用户④：远程 AI 无弹道法术（AOE/豁免型——不需视线）且有移动力 → 找障碍后掩体位施放（防守走位）
      if (rangeFeet > 5 && sk && !hasProjectile(sk) && !sk.heal && B.moves >= 10) {
        const cover = findCoverSpot(u, pick, rangeFeet);
        if (cover) {
          const fx2 = u.x, fy2 = u.y;
          moveUnit(u, cover.x, cover.y);   // 分段移动（线段/冰面/碰撞/借机统一判定）
          if (u.isDead || u.isDown) { core.advanceTurn(); return; }
          if (Math.hypot(u.x - fx2, u.y - fy2) > 4) log(u.name + ' 躲到障碍物后施放' + sk.name + '！');
        }
      }
      // 治疗分支：目标 = 敌方受伤最重队友（血量比例最低；非攻击——不触发玩家反应询问）
      if (sk && sk.heal) {
        const ally = hurtAllies.slice().sort((a, b) => (a.hp / Math.max(1, a.maxHp)) - (b.hp / Math.max(1, b.maxHp)))[0];
        const doHeal = () => {
          const r = ally ? core.performSkill(u, sk, [ally], { noAutoEnd: true }) : null;
          if (r === null) core.performAttack(u, pick, 0, { noAutoEnd: true });   // 无受伤队友/被拒（沉默等）→ 物理攻击兜底
          finishAiTurn(u, pick, rangeFeet, sk);   // 2026-09-01 攻击后利用剩余移动力（治疗者后撤/躲掩体）
        };
        let byHeal = false;
        if (OD.ai && OD.ai.execute) {
          const tg = ally || pick;
          const ex = OD.ai.execute({ type: 'attack', targetId: tg.id }, { self: u, targets: [tg], canAct: true }, { attack: doHeal });
          if (ex && ex.ok) byHeal = true;
        }
        if (!byHeal) doHeal();
        return;
      }
      /* 2026-10-13（用户：「墙，现在可以实现了」）：**造墙**分支（本地 AI）。
         放置走 aiWallSpot（与玩家 wallCandidate 同一套合法性判据），落不了墙就回落普攻。 */
      if (sk && sk.wall) {
        const doWall = () => {
          const spot = aiWallSpot(u, sk, pick);
          if (spot) {
            const why = OD.aiWallWhy ? OD.aiWallWhy(u, sk, standing, { distFeet: distFeet, pxPerFeet: PX_PER_FEET, cell: CELL }) : '';
            B.lastCastPos = { x: spot.ax, y: spot.ay };
            B.wallDir = { x: spot.dx, y: spot.dy };
            B.wallCells = spot.cells;
            B.wallRing = null;
            const rw = core.performSkill(u, sk, [], { noAutoEnd: true });
            B.wallDir = null; B.wallFrom = null; B.wallCells = 0; B.wallBad = null; B.wallRing = null;
            if (rw !== null) log('🧱 ' + u.name + ' 使用「' + sk.name + '」' + (why ? '（' + why + '）' : '') + '——一道墙竖了起来！');
            else core.performAttack(u, pick, 0, { noAutoEnd: true });
          } else core.performAttack(u, pick, 0, { noAutoEnd: true });
          finishAiTurn(u, pick, rangeFeet, sk);
        };
        let byWall = false;
        if (pick && OD.ai && OD.ai.execute) {
          const ex = OD.ai.execute({ type: 'attack', targetId: pick.id }, { self: u, targets: [pick], canAct: true }, { attack: doWall });
          if (ex && ex.ok) byWall = true;
        }
        if (!byWall) doWall();
        return;
      }
      /* 范围技能落点（cone = 覆盖最多玩家的方向；radius = 圆心候选）——
         2026-10-11：几何收口到 aimArea（本地 AI 与 LLM 决策共用一份），并且**单人场也放**（旧口径硬要求 ≥2 人）。 */
      if (sk && sk.target === 'area') {
        // 范围技能：不触发单目标反应询问（与旧行为一致）；一个都罩不住 → 普攻兜底
        const doAoe = () => {
          const aim = aimArea(u, sk, pick, standing);
          if (aim) {
            B.lastCastPos = aim.pos;
            const r = core.performSkill(u, sk, aim.targets, { noAutoEnd: true });
            if (r === null) core.performAttack(u, pick, 0, { noAutoEnd: true });   // 被拒（沉默等）→ 物理攻击兜底
          } else core.performAttack(u, pick, 0, { noAutoEnd: true });
          finishAiTurn(u, pick, rangeFeet, sk);   // 2026-09-01 攻击后利用剩余移动力（远程后撤/躲掩体）
        };
        let byAoe = false;
        if (OD.ai && OD.ai.execute) {
          const ex = OD.ai.execute({ type: 'attack', targetId: pick.id }, { self: u, targets: [pick], canAct: true }, { attack: doAoe });
          if (ex && ex.ok) byAoe = true;
        }
        if (!byAoe) doAoe();
        return;
      }
      // 攻击前询问目标反应（护盾术等，玩家才有反应技能——怪物库无法术）：
      // 异步弹层等玩家选择，确认后携带反应结算
      // 2026-08-31 距离硬校验兜底：无技能（普攻）且超出 5 尺近战射程 → 结束回合（不空打）
      // 2026-09-01 用户：别直接过回合——换目标（除当前锁定目标外的任意站立玩家），近战触及内有就打；
      // 都够不到 → 走近最近的其他目标再试（approachAlongPath 终点 = 目标邻格——正邻格 46px ≤ 6 尺圆心距）
      if (!sk && Math.hypot(pick.x - u.x, pick.y - u.y) > reachBound(5)) {   // 2026-09-07 纯圆心距（斜角贴脸 ~65px 不再够到 = v0 语义）
        const alt = players.filter(c => c !== pick && Math.hypot(c.x - u.x, c.y - u.y) <= reachBound(5));
        if (alt.length) {
          const oldPick = pick;
          pick = alt[Math.floor(Math.random() * alt.length)];
          log(u.name + ' 够不到 ' + oldPick.name + '，改攻近处的 ' + pick.name);
        } else {
          const nearest = players.slice().filter(c => c !== pick).sort(byDist)[0];
          if (nearest) {
            const nearD = Math.hypot(nearest.x - u.x, nearest.y - u.y);
            if (nearD > reachBound(5)) {
              approachAlongPath(u, nearest, 5);   // 走近最近的其他目标（最后尝试）
              if (core.hasTag(u, 'prone')) { core.advanceTurn(); return; }
              if (u.isDead || u.isDown) { core.advanceTurn(); return; }
            }
            if (Math.hypot(nearest.x - u.x, nearest.y - u.y) <= reachBound(5)) pick = nearest;
          }
        }
        if (Math.hypot(pick.x - u.x, pick.y - u.y) > reachBound(5)) {
          log(u.name + ' 距 ' + pick.name + ' 过远，无法近战攻击——回合结束');
          core.advanceTurn();
          return;
        }
      }
      /* 2026-10-02 用户第 11 项（真机：「AI 扔东西投掷，直接跨越了障碍物投掷——应该是先走到一个
         可以直线看到我方/敌方的位置再远程，近战正常」）：
         上面 1749 那段只治"**选了带弹道技能**"的情况，AI 还有一条绕过它的路——`sk=null`（没有可用技能
         或 LOS 兜底失败）→ 走普攻兜底（1864 行），远程怪（弓/投石索/投掷）照样隔墙射。
         ⇒ 执行攻击前加**统一闸门**：远程（含普攻）先找一个"看得见目标"的落脚点走过去，
         找不到就换一个看得见的玩家，再不行**本回合不攻击**（而不是穿墙打）。近战（≤5 尺）不受影响。 */
      const rangedNow = sk ? (sk.range || 5) > 5
        : (!!u.ranged || Math.hypot(pick.x - u.x, pick.y - u.y) > reachBound(5));
      /* ⚠ 2026-10-20 用户第 10 条：判据从"只有障碍"扩成 `losClear`（障碍 + **block 法术墙**）——
         LLM 与本地 AI 的穿墙投掷都是这条口径漏出去的。 */
      if (rangedNow && !losClear(u.x, u.y, pick.x, pick.y)) {
        const spot = findLosSpot(u, pick, 3);
        if (spot) {
          moveUnit(u, spot.x, spot.y, { partial: true });   // 同步分段移动（冰面/借机/移动力统一判定）
          if (core.hasTag(u, 'prone')) { core.advanceTurn(); return; }
          if (u.isDead || u.isDown) { core.advanceTurn(); return; }
        }
        if (!losClear(u.x, u.y, pick.x, pick.y)) {
          const losOk = players.filter(c => c.isAlive && !c.isDown &&
            losClear(u.x, u.y, c.x, c.y) &&
            Math.hypot(c.x - u.x, c.y - u.y) <= (sk ? (sk.range || 5) : 60) * PX_PER_FEET);
          if (losOk.length) pick = losOk[Math.floor(Math.random() * losOk.length)];
          else {
            log(u.name + ' 与 ' + pick.name + ' 之间隔着障碍/墙，找不到能看见的位置——远程攻击取消（回合结束）');
            core.advanceTurn();
            return;
          }
        }
      }
      // 2026-09-10 连接续伤（巫术箭 2024）：主攻击前先用附赠维持连接；续伤致死则回合已推进，直接返回
      if (tryLinkZap(u) === 'ended') return;
      // 2026-09-10 用户：法术反制**优先于**护盾术等所有反应——顺序改为 反制 → 其余反应；
      // 反制成功 = 对方法术无效（消耗反应 + 3 环法术位，见 askCounterSpell）+ 直接推进回合，不再弹其它反应面板。
      // 借机攻击是移动触发的独立链（见 checkOpportunityAttack），不受此顺序影响。
      const isCast = sk && (sk.category === 'spell' || sk.category === 'cantrip' || sk.category === 'ritual');
      const afterCounter = () => askReaction(pick, react => {
        const opt = { noAutoEnd: true, ...(sk && sk.recurringRing ? { ring: sk.recurringRing } : {}), ...(react ? { reaction: react } : {}) };   // 2026-09-01：AI 攻击后先走位再推进；2026-09-16：续放带首放环位
        /* 2026-10-03 用户复测第 24 项：**AI 的多段攻击也删掉「分给别人」**——
           用户拍板「多重攻击本身只能打一个目标，只是伤害分两段、出两次动画音效」。
           所以 N 段全部砸 pick（core.performAttack 默认把 hits 打满），动画由 animateAttack 逐段错时。 */
        const doHit = () => {
          const r = sk ? core.performSkill(u, sk, aiCastTargets(u, sk, pick, standing), opt) : null;
          if (r === null) {
            // 技能被拒（沉默/已用）→ 物理攻击兜底（多段仍打同一目标）
            core.performAttack(u, pick, 0, opt);
          }
          aiActionSurge(u, pick, rangeFeet);   // 2026-09-29 `gr173`：战士「攻击 → 如潮 → 再攻击」
          finishAiTurn(u, pick, rangeFeet, sk);   // 2026-09-01 攻击后利用剩余移动力
        };
        /* W9-05：本地 AI 最后一步也走 intent 执行器；拒绝/异常回落直调。 */
        let byIntent = false;
        if (OD.ai && OD.ai.execute) {
          const ex = OD.ai.execute({ type: 'attack', targetId: pick.id },
            { self: u, targets: [pick], canAct: true }, { attack: doHit });
          if (ex && (ex.ok || ex.reason === 'handler-error')) byIntent = true;
        }
        if (!byIntent) doHit();
      });
      if (isCast && !core.reactionUsed) {
        askCounterSpell(u, sk, countered => {
          if (countered) {
            core.advanceTurn();   // 2026-08-25 严重修复：反制后必须推进回合——原 return 卡死战斗
            return;
          }
          afterCounter();
        });
        return;
      }
      afterCounter();
      } catch (e) {
        // 2026-09-01 AI 行动异常兜底：任何同步异常 → 打印 + 推进回合（防"AI 不自动"卡死——真实环境数据问题可从这里看到）
        console.error('⚠ AI 行动异常（已跳过回合）：' + (u && u.name) + '\n', e && e.stack || e);
        if (core && core.currentActor === u && core.phase !== R.TurnPhase.CombatEnded) core.advanceTurn();
      }
    }, 600);
  }

  /* ---------------- 2026-10-02 用户第 20 项：移动力不足的提醒方式 ----------------
     真机：玩家在同一个回合里连点 4 次远处的目标 → 刷出 4 条一模一样的
     「无敌浩克 移动力不足（沿路径需要 43 尺，剩余 30）」。用户建议：「把'移动力不足'直接标字在玩家的头像上」。
     ⇒ ① 日志**每回合每单位只喊一次**；② 真正的位置提醒挂到**该单位的头像**上（.mv-warn 角标）。 */
  function movesWarnOnce(u, text) {
    if (!B.movesWarned) B.movesWarned = {};
    if (B.movesWarned[u.id]) return false;
    B.movesWarned[u.id] = true;
    log(text);
    return true;
  }
  /** 把"够不到"标在头像上（unitId 传空 = 清掉所有人的）。⚠ 只在**舞台已经建好**时才碰 DOM——
      renderField 每次渲染也会按 B.mvWarn 重画一遍（这条只是"悬停即刻刷新"，不等整帧 render）。 */
  function paintMoveWarn(unitId, need, left) {
    const stage = document.getElementById('battleStage');
    if (!stage || !stage.querySelector) return;
    let olds = [];
    try { olds = Array.from(stage.querySelectorAll('.mv-warn') || []); } catch (e) { olds = []; }
    olds.forEach(el => { if (el && el.remove) el.remove(); });
    if (!unitId) return;
    let tok = null;
    try { tok = stage.querySelector('.token[data-uid="' + unitId + '"]'); } catch (e) { tok = null; }
    if (!tok || !tok.appendChild) return;
    const b = document.createElement('span');
    b.className = 'mv-warn';
    b.textContent = '⛔ 需 ' + need + ' 尺 · 剩 ' + left;
    tok.appendChild(b);
  }
  /** 2026-10-02 用户第 11 项：**找一个"能看见目标"的落脚点**（远程 AI 隔着障碍走位用）——
      以自己为中心按格环 1..rMax 采样（近的先试）：落点不撞障碍/墙/单位、**从落点看得见目标**、
      **走过去不穿障碍**、且花得起移动力。找不到返回 null（调用方换目标或取消攻击，绝不穿墙）。 */
  function findLosSpot(u, target, rMax) {
    const sc = B.scene || {};
    const W = sc.gridWidth || 14, Ht = sc.gridHeight || 9;
    const gx = Math.round((u.x - CELL / 2) / CELL), gy = Math.round((u.y - CELL / 2) / CELL);
    const hard = (x, y) => {
      if (x < 0 || y < 0 || x >= W || y >= Ht) return true;
      const cx = x * CELL + CELL / 2, cy = y * CELL + CELL / 2;
      if (obstacleRects().some(r => cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h)) return true;
      if (B.groundFx.some(f => f.wall && f.block && R.CombatCore.crossWall(f, cx - CELL / 2, cy - CELL / 2, cx + CELL / 2, cy + CELL / 2))) return true;
      if (B.units.some(o => o && o !== u && !o.isDead &&
        Math.hypot(o.x - cx, o.y - cy) < tokenRadius(o) + tokenRadius(u))) return true;
      return false;
    };
    for (let r = 1; r <= (rMax || 3); r++) {
      const cands = [];
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const cx = gx + dx, cy = gy + dy;
        if (hard(cx, cy)) continue;
        const px = cx * CELL + CELL / 2, py = cy * CELL + CELL / 2;
        if (!losClear(px, py, target.x, target.y)) continue;   // 这一步就是为了"看得见"（障碍 + block 墙）
        if (!losClear(u.x, u.y, px, py)) continue;             // 走过去也别穿墙
        const cost = Math.hypot(px - u.x, py - u.y) / PX_PER_FEET;
        if (cost > B.moves + 0.01) continue;
        cands.push({ x: px, y: py, d: cost });
      }
      if (cands.length) { cands.sort((a, b) => a.d - b.d); return cands[0]; }
    }
    return null;
  }
  /** 2026-08-31 用户④：远程 AI 找掩体——目标反方向 ±角 1-3 格候选，选「从该格看目标被障碍挡」+ 可达
      + 射程仍覆盖 的最远位（防守走位；配合无弹道法术从障碍后施放） */
  function findCoverSpot(u, pick, rangeFeet) {
    const baseAng = Math.atan2(u.y - pick.y, u.x - pick.x);   // 远离目标方向
    const st2 = stageSize();
    let best = null;
    for (const [da, d] of [[0, 1], [0, 2], [0, 3], [-0.45, 2], [0.45, 2], [-0.6, 3], [0.6, 3]]) {
      // 2026-09-01 修：候选点钳制舞台内（原无钳制 → 远程 AI 打完后撤找掩体走出地图）
      const nx = Math.max(30, Math.min(st2.w - 30, u.x + Math.cos(baseAng + da) * d * CELL));
      const ny = Math.max(30, Math.min(st2.h - 30, u.y + Math.sin(baseAng + da) * d * CELL));
      if (!lineBlockedByObstacle(nx, ny, pick.x, pick.y)) continue;              // 必须掩体（从该格看目标被挡）
      if (lineBlockedByObstacle(u.x, u.y, nx, ny)) continue;                      // 走过去路线不穿障碍
      if (Math.hypot(nx - pick.x, ny - pick.y) > rangeFeet * PX_PER_FEET) continue;   // 仍覆盖目标（射程内）
      if (inObstacle(nx, ny)) continue;
      if (B.units.some(o => o !== u && !o.isDead && Math.hypot(o.x - nx, o.y - ny) <= tokenRadius(o) + tokenRadius(u))) continue;
      const d2 = Math.hypot(nx - u.x, ny - u.y);
      if (!best || d2 > best.d) best = { x: nx, y: ny, d: d2 };
    }
    return best;
  }

  /** 战士 NPC 的「攻击 → **动作如潮** → 再攻击一次」（2026-09-29 `gr173` 用户真机：
      「我看到他能放动作如潮了，战斗中却没有攻击完放动作如潮再放一次攻击」）。
      ⚠ 根因：动作如潮是 `consume:'free'` + `target:'self'` ⇒ 既不在 AI 的"动作攻击池"
      （`consume==='action'`）里，也不在"附赠自增益池"（`consume==='bonus'`）里 ⇒ **AI 永远不会用它**
      （技能条里有、规则层也支持，只是没人调）。这里在**主攻击之后**补：动作已用掉 + 如潮还有次数 ⇒
      放如潮（恢复一个动作）→ 目标还活着就再打一次（不为了"用完"去踩借机/追击）。 */
  function aiActionSurge(u, target, rangeFeet) {
    if (!u || u.isDead || u.isDown) return;
    if (core.phase === R.TurnPhase.CombatEnded || core.currentActor !== u) return;
    if (!core.actionUsed || core.surgeUsed) return;                        // 动作没用掉 → 如潮白放
    const surge = (u.skills || []).find(s => s.actionSurge && core.skillUsable(u, s));
    if (!surge) return;
    if (u.asMax && !((u.asLeft || 0) > 0)) return;                         // 次数池耗尽（短休/长休恢复）
    if (core.performSkill(u, surge, [u]) === null) return;
    let t = target;
    if (!t || t.isDead || t.isDown) {
      t = core.combatants.filter(c => c.isPlayer && c.isAlive && !c.isDown && !core.hasTag(c, 'banished'))
        .sort((a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y))[0] || null;
    }
    if (t) core.performAttack(u, t, 0, { noAutoEnd: true });
    return t;
  }

  /** 2026-09-01 AI 攻击完成后统一收尾：利用剩余移动力调整站位（远程后撤/躲掩体）→ 推进回合。
      配合 noAutoEnd（performSkill/performAttack 抑制 _afterAction）使用——攻击不自动推进，
      走位完显式 advanceTurn（与召唤物旧路径一致） */
  function finishAiTurn(u, target, rangeFeet, sk) {
    if (core.phase === R.TurnPhase.CombatEnded) return;
    if (!u.isDead && !u.isDown) {
      moveAfterAttack(u, target, rangeFeet, sk);
      if (!u.isDead && !u.isDown) unstackUnit(u);   // 2026-09-02 回合末站位去重（多召唤物汇集同点散开）
    }
    /* 2026-10-13（第 2 项）：传奇动作在**自己的回合收尾**用一条（池够 + 有能对上的条目才用；
       扣点失败就什么都不做）。放这里 = 本地 AI 与 LLM 接管两条路都覆盖（LLM 也走 finishAiTurn 收尾）。 */
    if (core.phase !== R.TurnPhase.CombatEnded && core.currentActor === u && !u.isDead && !u.isDown) {
      try { maybeLegendaryAct(u, target, rangeFeet); } catch (e) { console.warn('传奇动作执行失败（已忽略）', e); }
    }
    if (core.phase !== R.TurnPhase.CombatEnded && core.currentActor === u) core.advanceTurn();
  }

  /** 2026-09-01 用户：攻击完继续利用剩余移动力调整站位——远程后撤保持射程压制、无弹道远程躲掩体、
      近战目标失去行动能力后脱离交战。不主动送借机：近战目标存活贴脸时不动（离开 5 尺触及会被玩家借机） */
  function moveAfterAttack(u, target, rangeFeet, sk) {
    if (u.isDead || u.isDown || B.moves < 5 || !target || target === u) return;
    const isRanged = rangeFeet > 5;
    if (!isRanged && !target.isDead && !target.isDown) return;   // 近战：目标存活 → 不动（防玩家借机）
    // 无弹道远程（AOE/豁免）→ 优先找掩体（施放后藏身，防下一轮被集火）；其余 → 直线后撤
    if (isRanged && sk && !hasProjectile(sk) && !sk.heal) {
      const cover = findCoverSpot(u, target, rangeFeet);
      if (cover) {
        const bx = u.x, by = u.y;
        moveUnit(u, cover.x, cover.y, { partial: true });
        if (u.isDead || u.isDown) return;
        if (Math.hypot(u.x - bx, u.y - by) > 4) { log(u.name + ' 攻击后躲到掩体后！'); return; }
        return;   // 掩体不可达（移动力不足）→ 不再后撤
      }
    }
    const dist = Math.hypot(target.x - u.x, target.y - u.y);
    const rangePx = (isRanged ? rangeFeet : 5) * PX_PER_FEET;
    // 远程：后撤不超射程边界（超了射程下回合还得走近）+ 不超剩余移动力；近战击杀后：用掉全部剩余移动力
    const backMax = isRanged ? Math.min(B.moves * PX_PER_FEET, Math.max(0, rangePx - dist)) : B.moves * PX_PER_FEET;
    if (backMax < CELL * 0.5) return;
    const ang = Math.atan2(u.y - target.y, u.x - target.x);
    const bx = u.x, by = u.y;
    // 2026-09-01 边界钳制：后撤目标不得超出舞台（边缘贴边即止——原可能撤出地图）
    const st = stageSize();
    const tx = Math.max(30, Math.min(st.w - 30, u.x + Math.cos(ang) * backMax));
    const ty = Math.max(30, Math.min(st.h - 30, u.y + Math.sin(ang) * backMax));
    if (!lineBlockedByObstacle(u.x, u.y, tx, ty)) {
      moveUnit(u, tx, ty, { partial: true });
    } else {
      // 2026-09-02 用户实测：攻击后拉距直线被墙挡 → A* 绕行后撤（保持射程压制不再直穿墙/原地干站）
      walkPath(u, detourPath(u.x, u.y, tx, ty, { units: false, self: u }));
    }
    if (u.isDead || u.isDown) return;
    if (Math.hypot(u.x - bx, u.y - by) > 4) log(u.name + (isRanged ? ' 攻击后拉开距离（保持射程压制）' : ' 攻击后脱离交战'));
  }

  /** 自动召唤物回合（2026-08-25 用户：开关开启后召唤物不再手控，AI 与敌方一致——目标池选择 +
      直线接近 + 附赠 + 动作技能/普攻；目标 = 敌人（非玩家），同样优先不攻击倒地）。
      召唤物 isPlayer → 动作后不自动推进（_afterAction 只对非玩家），行动完显式 advanceTurn */
  function scheduleSummonAct(u, force, delayMs) {
    clearTimeout(timer);
    const cfg = (OD.store.getSettings().combat || {}).aiReactDelay || 0;   // 2026-09-07 AI 反应延迟（默认 0；rxn 重试显式 0 跳过）
    const dly = delayMs != null ? delayMs : Math.max(0, Math.min(999, cfg));
    timer = setTimeout(() => {
      try {
      if (B.winner || core.phase === R.TurnPhase.CombatEnded) return;
      if (core.currentActor !== u) return;
      if (rxnBusy) { timer = setTimeout(() => scheduleSummonAct(u, force, 0), 300); return; }   // 2026-09-06 反应窗口冻结（同 scheduleEnemyAct）
      if (!summonAuto(u) && !force) return;   // 开关已关（按主人分旗）：交回手控（AI 队友 force=true 始终自动）
      if (core.hasTag(u, 'banished') || core._inactive(u)) { core.advanceTurn(); return; }
      /* 2026-10-05 用户 I-3：AI 队友 / 召唤物开了各自子开关也交给 LLM；
         失败回落**本函数**（不是敌方那套）——retry 必须显式传。 */
      if (!B.llmTried[u.id] && llmBattleEnabled() && llmEligible(u)) {
        B.llmTried[u.id] = 1;
        llmTakeTurn(u, () => scheduleSummonAct(u, force, 0));
        return;
      }
      if (B.llmTried[u.id]) delete B.llmTried[u.id];
      let foes = core.combatants.filter(c => !c.isPlayer && c.isAlive && !core.hasTag(c, 'banished'));
      if (!foes.length) { core.advanceTurn(); return; }
      // 优先不攻击倒地（与敌方 AI 一致）；**敌人全倒 = 冒险结束（召唤物不补刀）**
      const standing = foes.filter(c => !c.isDown);
      if (!standing.length) { core.advanceTurn(); return; }
      foes = standing;
      const byDist = (a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y);
      const byAc = (a, b) => a.armorClass - b.armorClass;
      const byHp = (a, b) => (a.hp / Math.max(1, a.maxHp)) - (b.hp / Math.max(1, b.maxHp));
      const downed = foes.filter(c => c.isDown);
      const disadvantaged = foes.filter(c => c.effects && c.effects.some(e => (e.tags || []).includes('tgt-adv')));
      const pool = ['random', 'nearest', 'low-ac', 'low-hp'];
      if (disadvantaged.length) pool.push('weak');
      if (downed.length) pool.push('downed');
      const strat = pool[Math.floor(Math.random() * pool.length)];
      let pick;
      if (strat === 'random') pick = foes[Math.floor(Math.random() * foes.length)];
      else if (strat === 'nearest') pick = foes.slice().sort(byDist)[0];
      else if (strat === 'low-ac') pick = foes.slice().sort(byAc)[0];
      else if (strat === 'low-hp') pick = foes.slice().sort(byHp)[0];
      else if (strat === 'weak') pick = disadvantaged.slice().sort(byDist)[0];
      else pick = downed.slice().sort(byDist)[0];   // 补尸体
      // ===== 2026-09-01 先移后选（同敌方 AI）：可达性评估 + 动作疾走 + 可达射程内选技能 → 走位 → 攻击 → 剩余移动力走位 =====
      const actSkills = (u.skills || []).filter(s => s.consume === 'action' && s.target === 'unit' &&
        (!s.targetSide || s.targetSide === 'enemy') && !s.heal && core.skillUsable(u, s));   // 2026-08-31 修：排除治疗类（同敌方 AI）
      const maxRange = actSkills.length ? Math.max(...actSkills.map(s => s.range || 5)) : 5;
      const distFeet = Math.hypot(pick.x - u.x, pick.y - u.y) / PX_PER_FEET;
      let dashed = false;
      if (distFeet - maxRange > B.moves && core.useAction()) {   // 2026-09-01 召唤物补齐动作疾走
        B.moves *= 2;
        dashed = true;
        log('💨 ' + u.name + ' 疾走快速接近' + pick.name + '！（消耗动作，移动力 ×2）');
      }
      const reach = B.moves;
      const unitSks = actSkills.filter(s => distFeet - (s.range || 5) <= reach + 0.5);
      let sk = unitSks[Math.floor(Math.random() * unitSks.length)] || null;
      const rangeFeet = sk ? (sk.range || 5) : 5;
      const dist = Math.hypot(pick.x - u.x, pick.y - u.y);
      if (dist > rangeFeet * PX_PER_FEET) {
        const moved = approachAlongPath(u, pick, rangeFeet);   // A* 寻路接近（无路径回退直线）
        if (core.hasTag(u, 'prone')) { core.advanceTurn(); return; }   // 滑倒即止并推进
        if (!moved) {
          const nowInRange = unitSks.find(s2 => Math.hypot(pick.x - u.x, pick.y - u.y) <= (s2.range || 5) * PX_PER_FEET + 1);
          if (nowInRange) sk = nowInRange;
          else {
            log(u.name + ' 走位后仍够不到 ' + pick.name + '（移动力不足）——回合结束');
            core.advanceTurn();
            return;
          }
        }
      }
      if (dashed) { core.advanceTurn(); return; }   // 动作疾走已用 → 本回合不再攻击（5e）
      // 弹道法术 LOS（与敌方 AI 一致）——被挡 → 绕行可见位；仍挡 → 换目标/普攻
      if (losBlocked(u, sk, pick.x, pick.y)) {
        approachAlongPath(u, pick, rangeFeet);
        if (core.hasTag(u, 'prone')) { core.advanceTurn(); return; }
        if (lineBlockedByObstacle(u.x, u.y, pick.x, pick.y)) {
          const losOk = core.combatants.filter(c => !c.isPlayer && c.isAlive && !c.isDown && c !== u &&
            Math.hypot(c.x - u.x, c.y - u.y) <= rangeFeet * PX_PER_FEET &&
            !lineBlockedByObstacle(u.x, u.y, c.x, c.y));
          if (losOk.length) pick = losOk[Math.floor(Math.random() * losOk.length)];
          else sk = null;
        }
      }
      // 附赠 → 动作技能（敌方向）→ 物理攻击兜底（与敌方 AI 一致，召唤物无反应询问/法术反制——怪物无反应技能）
      const bonusSk = (u.skills || []).find(s => s.consume === 'bonus' && s.target === 'self');
      if (bonusSk) core.performSkill(u, bonusSk, [u]);
      const r = sk ? core.performSkill(u, sk, aiCastTargets(u, sk, pick, standing), { noAutoEnd: true }) : null;   // 2026-09-02 multi 展开
      if (r === null) core.performAttack(u, pick, 0, { noAutoEnd: true });
      finishAiTurn(u, pick, rangeFeet, sk);   // 2026-09-01 攻击后利用剩余移动力 → 推进回合
      } catch (e) {
        // 2026-09-01 AI 行动异常兜底（与敌方 AI 一致）：打印 + 推进回合（防"AI 不自动"卡死）
        console.error('⚠ 召唤物/AI 队友行动异常（已跳过回合）：' + (u && u.name) + '\n', e && e.stack || e);
        if (core && core.currentActor === u && core.phase !== R.TurnPhase.CombatEnded) core.advanceTurn();
      }
    }, 600);
  }

  /** 2026-09-02 主人死亡 → 召唤物消散（玩家召唤物与敌方随从统一——BG3 式：主人倒下法术崩解；
      直接置死亡不走 core 事件防递归；战斗结束的写回/消散逻辑以 isPlayer 过滤，天然跳过敌方随从） */
  function dispelOrphans() {
    const deadCasters = new Set(core.combatants.filter(c => c.isDead && !c.summoned).map(c => c.id));
    if (!deadCasters.size) return;
    let any = false;
    core.combatants.forEach(m => {
      if (m.summoned && m.isAlive && m.casterId && deadCasters.has(m.casterId)) {
        const master = core.combatants.find(c => c.id === m.casterId);
        m.hp = 0; m.isDown = false; m.isDead = true;
        log('💨 主人 ' + ((master && master.name) || m.casterId) + ' 倒下——召唤物 ' + m.name + ' 随之消散');
        any = true;
      }
    });
    if (any) { render(); mpBroadcastBattle(); }
  }

  /** 2026-10-06 Phase 4（`transform.removableBy` 解除链的**形态侧**）：变身载荷不在了 ⇒ 变回原形。
      判据 = 「效果不在了」——不管是被人解除（解除魔法/移除诅咒/高等复原术/治疗术/祈愿术）还是自己到期。
      这样 core 不必反过来认识 battle 层的 `formBackup`，两边各管各的：core 管效果，视图管外观与数值。
      ⚠ 原形快照只在**第一次**变身时留（连环变身不会把怪物形态当原形）。 */
  function revertBrokenForms() {
    let any = false;
    core.combatants.forEach(u => {
      const bk = u.formBackup;
      if (!bk || !bk.snap) return;
      /* 2026-10-06 真机⑮：两条路都算"形态没了" —— ① 载荷被摘掉（解除/到期）；② 形态血被打空
         （combat-core 的 `formPool` 分支打上 `formBroken`，那边不倒地不死亡，等这里收尾）。 */
      const broken = !!u.formBroken || !(u.effects || []).some(e => e.id === bk.id);
      if (!broken) return;
      if (u.formBroken) { u.formBroken = false; try { core.removeEffect(u, bk.id); } catch (e) {} }
      Object.keys(bk.snap).forEach(k => { u[k] = bk.snap[k]; });
      /* 真机⑮③：**读回变身前的血量**（形态那管血是独立的，不带到原形身上；也不是满血）。 */
      if (bk.snap.hp != null) u.hp = Math.max(1, Math.min(bk.snap.hp, u.maxHp));
      else if (u.hp > u.maxHp) u.hp = Math.max(1, u.maxHp);
      if (bk.snap.name) u.name = bk.snap.name;   // 2026-10-21：名字去掉「（目标物种）」后缀
      delete u.formBackup;
      delete u.formPool;
      u.formedFrom = null;
      log('🐾 ' + u.name + ' 变回原形（血量读回 ' + u.hp + '/' + u.maxHp + '）');
      any = true;
    });
    if (any) { render(); mpBroadcastBattle(); }
  }
  /** 2026-10-06 真机⑮（荒野形态）：**复原**。战斗内 = 附赠动作（官方口径）；战斗外 = `free:true`
      直接还原（会话单位也能用——冒险界面那颗按钮走这里）。返回是否真的复原了。 */
  function wildShapeOff(u, opts) {
    if (!u) return false;
    const bk = u.formBackup;
    if (!bk || !bk.snap) return false;
    /* 2026-10-06 联机加固：**客机**（战斗内 remote）不能自己改 —— 形态数据在房主那份，
       本地改会被下一次快照冲回来。发指令让房主执行（见 mpExecRemoteOp 的 wildoff）。 */
    if (B.remote) { try { mpBattleOp('wildoff', {}); } catch (e) {} return true; }
    if (!(opts && opts.free) && core && core.currentActor === u) {
      if (!core.useBonus()) { log(u.name + ' 的附赠动作已用过（复原形态需要附赠动作）'); return false; }
    }
    const inCore = !!(core && (core.combatants || []).indexOf(u) >= 0);
    if (inCore) { try { core.removeEffect(u, bk.id); } catch (e) {} }
    /* 战斗外没有 core 的 tick/事件 ⇒ 自己走一遍还原（幂等：revertBrokenForms 也会做，做了就跳过） */
    if (u.formBackup) {
      Object.keys(bk.snap).forEach(k => { u[k] = bk.snap[k]; });
      if (bk.snap.hp != null) u.hp = Math.max(1, Math.min(bk.snap.hp, u.maxHp));
      else if (u.hp > u.maxHp) u.hp = Math.max(1, u.maxHp);
      if (bk.snap.name) u.name = bk.snap.name;   // 2026-10-21：复原 = 名字也复原
      delete u.formBackup;
      delete u.formPool;
      u.formedFrom = null;
      u.effects = (u.effects || []).filter(e => e.id !== bk.id);
    }
    log('🐾 ' + u.name + ' 主动复原为原形（血量 ' + u.hp + '/' + u.maxHp + '）');
    if (inCore) revertBrokenForms();
    else render();
    return true;
  }
  /* ============ 2026-09-02 统一反应选择器（用户：所有反应收进一个二级面板——护盾/防御式决斗/
     法术反制/炼狱叱喝/借机替代（电爪等）；6s 倒计时超时自动"不反应"——修"犹豫→面板消失"） ============
     触发条件小字标注：护盾术=仅自己被攻击；法术反制=任一友方被敌方施法；炼狱叱喝=自己被命中后；
     借机替代=自己触及内单位离开时。同一时刻只弹一个（rxnBusy 期间新触发走默认行为）。 */
  let rxnBusy = false;
  let rxnSeq = 0;   // 2026-09-02 面板跨战斗防护：战斗重建（setup）自增——旧面板计时器对新战斗不再生效
  /** 通用反应面板：title/desc/options=[{key,label,sub}]/onPick(key 或 ''=放弃)；倒计时 seconds 秒（默认 6） */
  function openReactionPanel(title, desc, options, onPick, seconds) {
    if (rxnBusy) { onPick(''); return; }   // 已有反应面板打开：新触发默认放弃（防面板互相顶掉）
    rxnBusy = true;
    const seq = B && B.seq;
    const secs = seconds || 6;
    const root = document.getElementById('overlayRoot');
    root.innerHTML = '<div class="overlay" id="ovl"><div class="reaction-card">' +
      '<div class="rt">' + title + ' <span class="badge" id="rxnCount" style="float:right">' + secs + 's</span></div>' +
      '<div class="rh">' + desc + '</div>' +
      options.map(o => '<button class="nav reaction-btn" data-rk="' + esc(o.key) + '">' + esc(o.label) +
        (o.sub ? '<div style="font-size:11px;color:var(--text-dim);font-weight:normal">' + esc(o.sub) + '</div>' : '') + '</button>').join('') +
      '<button class="nav reaction-btn" data-rk="">放弃反应（继续结算）</button>' +
      '</div></div>';
    const ovl = document.getElementById('ovl');
    let done = false;
    let remain = secs;
    let tmo = null, tiv = null;
    const finish = key => {
      if (done) return;
      done = true;
      rxnBusy = false;
      if (tmo) clearTimeout(tmo);
      if (tiv) clearInterval(tiv);
      if (seq && B && B.seq !== seq) return;   // 战斗已重建：不清新战场 overlay，也不回调
      root.innerHTML = '';
      onPick(key === undefined || key === null ? '' : key);
    };
    const cntEl = document.getElementById('rxnCount');
    tiv = setInterval(() => {
      remain--;
      if (cntEl) cntEl.textContent = remain + 's';
      if (remain <= 0) finish('');
    }, 1000);
    tmo = setTimeout(() => finish(''), (secs + 0.1) * 1000);   // 兜底（interval 已处理，双保险防泄漏）
    const btns = ovl.querySelectorAll('.reaction-btn');
    if (!btns.length) { finish(''); return; }   // 环境无法渲染按钮（测试 stub 等）→ 默认放弃
    btns.forEach(btn => { btn.onclick = () => finish(btn.dataset.rk || ''); });
    ovl.onclick = e => { if (e.target === ovl) finish(''); };   // 点遮罩 = 放弃
  }

  /** 法术反制（2026-08-23 → 2026-09-02 统一面板）：敌方施法时——AI 队友（!ai 之外）自动判定反制；
      人类玩家弹面板列出各反制者（含对方所施法术名——2026-09-02 追加）；反制 = 取消敌方法术 + 扣 3 环位 + 反应 */
  function askCounterSpell(castBy, sk, cb) {
    const mages = core.combatants.filter(c => c.isPlayer && c.isAlive && !c.isDown && !core.hasTag(c, 'inactive') &&
      (c.skills || []).some(s => s.id === 'counterspell') && (c.spellSlots || {})[3] > 0 && !core.reactionUsed);
    if (!mages.length) { cb(false); return; }
    const castName = '「' + esc(sk.name) + '」' + (sk.scrollFrom ? '（法术卷轴）' : '') +
      (sk.level && sk.level >= 1 ? '（' + sk.level + ' 环）' : '');
    const aiMages = mages.filter(c => c.ai);
    // AI 队友自动判定：值得反制才反（高环/大范围/重伤害——玩家操控角色仍需手动，防误耗）
    const worth = !!(sk.level >= 3 || (sk.target === 'area' && (sk.radius || sk.save)) ||
      ((sk.damageDiceSides || 0) * Math.max(1, sk.damageCount || 1) >= 24));
    if (worth && aiMages.length) {
      const ai = aiMages[0];
      if (core.useReaction()) {
        ai.spellSlots[3] -= 1;
        log('🛡 ' + ai.name + '（AI）反制了 ' + castBy.name + ' 的 ' + castName + '——法术被取消！');
        cb(true);
        return;
      }
    }
    const humans = mages.filter(c => !c.ai);
    if (!humans.length) { cb(false); return; }
    openReactionPanel('🛡 法术反制机会', esc(castBy.name) + ' 正在施放 ' + castName + '——由谁反制？（每回合一次反应，扣 3 环法术位）',
      humans.map(c => ({ key: c.id, label: c.name + ' · 施放法术反制', sub: '反制后该法术被取消，敌方回合继续' })),
      key => {
        if (!key) { cb(false); return; }
        const mage = core.combatants.find(c => c.id === key);
        if (mage && core.useReaction()) {
          mage.spellSlots[3] -= 1;
          log('🛡 ' + mage.name + ' 反制了 ' + castBy.name + ' 的 ' + castName + '——法术被取消！');
          cb(true);
          return;
        }
        cb(false);
      });
  }

  /**
   * 反应询问：敌方攻击结算前，目标（玩家）有反应技能时弹统一面板选择（每回合一次反应；
   * 放弃/超时 = cb(null) 继续攻击）。面板列出全部可用反应并标注触发条件——护盾术=仅自己。
   * 炼狱叱喝不在被攻击前询问——它是"被命中后"反击（见 onAttackResolved 钩子）。
   */
  function askReaction(target, cb) {
    // 法术反制（counterspell）不在被攻击时询问——只在敌方施法时（见 askCounterSpell）
    const reacts = (target.skills || []).filter(s => s.consume === 'reaction' && s.id !== 'counterspell' && s.id !== 'hellish-rebuke');
    const inactive = !!(target.effects && target.effects.some(e => (e.tags || []).includes('inactive')));
    if (!reacts.length || core.reactionUsed || !target.isAlive || target.isDown || inactive || target.ai) { cb(null); return; }   // 失能者/AI 队友无法反应
    const condOf = s => s.id === 'shield' ? '仅自己被攻击时生效 · AC +5 挡下这一击'
      : s.id === 'defensive-duelist' ? '仅自己被近战命中时 · AC +2（每回合一次）'
        : '每回合一次反应';
    openReactionPanel('🛡 ' + target.name + ' 的反应机会', '敌方攻击将至——可释放一次反应，或放弃（超时自动放弃）',
      reacts.map(s => ({ key: s.id, label: s.name, sub: condOf(s) })),
      key => {
        const choice = key ? { id: key } : null;
        if (choice && choice.id === 'shield') { shieldFx(target); mpBroadcastAnim({ kind: 'shield', target: target.id }); }   // 2026-08-31 C11：护盾光环 + C12 客机同步
        cb(choice);
      });
  }
  /** 2026-09-02 炼狱叱喝（受击后反应）：敌方攻击命中本方真人单位 → 若目标会炼狱叱喝且反应未用 → 弹面板反击 */
  function maybeHellishRebuke(r) {
    if (!r || !r.hit || !r.target || !r.attacker || !r.target.isPlayer || r.target.ai) return;
    if (core.reactionUsed || !r.target.isAlive || r.target.isDown) return;
    if (Math.hypot(r.attacker.x - r.target.x, r.attacker.y - r.target.y) > 60 * PX_PER_FEET) return;   // 射程 60 尺
    const sk = (r.target.skills || []).find(s => s.id === 'hellish-rebuke');
    if (!sk) return;
    if (rxnBusy) return;   // 已有面板：默认不反击
    openReactionPanel('🔥 ' + r.target.name + ' 的炼狱叱喝机会（被命中反应）',
      r.attacker.name + ' 击中了你——以 1 环法术位施展炼狱叱喝回敬火焰伤害（每回合一次反应）？',
      [{ key: 'go', label: '🔥 释放炼狱叱喝（反击 ' + r.attacker.name + '）' }],
      key => {
        if (key !== 'go') return;
        const res = core.retaliateHellish(r.target, r.attacker, sk);
        render();   // ⚠ 必须先 render 再播特效：render 会重建战场，特效要落在新 token 上
        if (res) {
          /* 2026-10-06 真机（用户：「炼狱呵斥没有声音，也没有动效」）：反击要**看得见、听得见**——
             这条反应路径不走 skillResolved，animateSkill 从不触发（见 rebukeFx 注释）。
             房主本地播，客机由 kind:'rebuke' 广播走 mpPlayAnim 调同一个函数。 */
          rebukeFx(r.target, r.attacker, { damage: res.damage, died: !!r.attacker.isDead });
          mpBroadcastAnim({ kind: 'rebuke', attacker: r.target.id, target: r.attacker.id,
            at: r.target ? { x: r.target.x, y: r.target.y } : null,   // 2026-10-11：与 attack/skill 同口径
            damage: res.damage, died: !!r.attacker.isDead });
        }
        mpBroadcastBattle();
      });
  }

  /* ---------------- 渲染（五区） ---------------- */
  /* 2026-10-05 用户（真机）：「战斗点选技能时，每次点击都会让滚轮滑到最前面/最上方」——
     技能条/先攻条是**整块 innerHTML 重画**的，而重画会把 scrollLeft/scrollTop 归零；
     每次点技能都要 render() ⇒ 滚动位置每次都被打回原点。用户说"这个现象在项目里很常见"
     （之前「＋补 NPC」按钮那次是同一个根因，panel-book-admin 里已有 redrawKeepScroll 的先例）。
     ⇒ 统一包装：凡是"重画一个可能被滚动的容器"都走它。 */
  function keepScroll(el, fn) {
    if (!el) return fn();
    const x = el.scrollLeft || 0, y = el.scrollTop || 0;
    /* ⚠ 2026-10-06 真机**第三轮**（用户：「战斗界面施放法术…**还是**点一个法术，法术栏的滚动条
       直接就划到最左面」）——真根因：**横向滚动条不在外层容器上，而在它内部的 `.skill-grid`**
       （CSS: `.skill-grid{overflow-x:auto}`），而重画的是 `box.innerHTML`（连内层一起换）。
       上一轮只保外层的 scrollLeft/Top（外层根本不滚）⇒ 看起来像"没修"。
       现在把容器内**已经滚动**的子元素一起快照/还原（按选择器 + 出现序号配对；
       技能条只渲染一个 .skill-grid，序号稳定）。真 DOM 守卫：js/tools/verify-skill-scroll.js。 */
    const INNER = '.skill-grid';
    const snap = [];
    Array.prototype.forEach.call(el.querySelectorAll(INNER), (k, i) => {
      if (k.scrollLeft || k.scrollTop) snap.push({ i: i, x: k.scrollLeft, y: k.scrollTop });
    });
    const r = fn();
    if (snap.length) {
      Array.prototype.forEach.call(el.querySelectorAll(INNER), (k, i) => {
        const s = snap.filter(o => o.i === i)[0];
        if (!s) return;
        if (s.x && k.scrollLeft !== s.x) k.scrollLeft = s.x;
        if (s.y && k.scrollTop !== s.y) k.scrollTop = s.y;
      });
    }
    if (x && el.scrollLeft !== x) el.scrollLeft = x;
    if (y && el.scrollTop !== y) el.scrollTop = y;
    return r;
  }
  function render() {
    if (B.sel && B.sel.isDead) B.sel = null;   // 倒地保留选中（可治疗/协助）
    renderOrder();
    renderField();
    renderCam();      // 2026-09-18 用户②：镜头控件（适配按钮 + 缩放百分比）与战场同步刷新
    renderSkills();   // 2026-08-29 客机与房主完全一致（复用完整技能条——数据源远端切换）
    renderStatus();
    renderInspect();
    $('battleTitle').textContent = '战斗 · ' + (OD.session.get() ? OD.session.get().script : '');
    $('battleTurn').textContent = turnLabel();
    renderMoves();   // 2026-10-02 用户第 9 项：移动力剩余单独画成徽章（见函数注释）
    $('battleTurn').className = 'gt-world ' + (B.winner || (B.remote && B.remote.winner) ? 'turn-tag' : '');
    $('btnBattleEndTurn').disabled = phase() !== R.TurnPhase.PlayerTurn || !canOperate(cur());
    // 建议结束回合：动作已用完且移动力低于一半 → 按钮金色脉冲 + 底栏提示文字（远端模式不计算——行动状态在快照）
    const c = cur();
    const canEnd = !B.remote && !!(c && c.isPlayer && phase() === R.TurnPhase.PlayerTurn && !c.isDown &&
      core.actionUsed && B.moves < c.speed / 2);
    $('btnBattleEndTurn').classList.toggle('suggest', canEnd);
    const hint = $('battleEndHint');
    hint.textContent = canEnd ? '💡 动作已用完 · 移动力不足，可以结束回合' : '';
    hint.style.display = canEnd ? 'inline' : 'none';
  }

  /** 2026-10-02 用户第 9 项（真机：「战斗界面，移动力剩余在最上面，不够明显」）：
      移动力画成**顶栏独立徽章**：大号数字 + 按比例的细进度条；低于一半转琥珀、用完转红；
      非本方回合 / 战斗结束 / 无当前角色 ⇒ 隐藏（不留空壳）。数字取整（尺），上限 = 该角色速度。 */
  function renderMoves() {
    const el = $('battleMoves');
    if (!el) return;
    const u = cur();
    const ended = phase() === R.TurnPhase.CombatEnded || !!B.winner || !!(B.remote && B.remote.winner);
    if (!u || !u.isPlayer || ended) { el.style.display = 'none'; el.innerHTML = ''; return; }
    const left = Math.max(0, Math.floor(B.moves));
    const max = Math.max(1, Math.round(u.speed || 30));
    const pct = Math.max(0, Math.min(100, Math.round(left / max * 100)));
    el.style.display = '';
    el.className = 'mv-chip' + (left <= 0 ? ' out' : (left < max / 2 ? ' low' : ''));
    el.title = '本回合剩余移动力 ' + left + ' / ' + max + ' 尺（点地移动不耗动作；劣势地形消耗 ×2）';
    el.innerHTML = '<span class="mv-n">🚶 ' + left + '<i>/' + max + '</i> 尺</span>' +
      '<span class="mv-bar"><i style="width:' + pct + '%"></i></span>';
  }

  function turnLabel() {
    if (phase() === R.TurnPhase.CombatEnded) {
      const w = B.winner || (B.remote && B.remote.winner);
      /* 2026-10-14 用户第 2 条：撤退是第三种结局（不是胜利也不是全灭）。 */
      return w === 'escaped' ? '🏃 已撤退' : ('战斗结束 · ' + (w === 'player' ? '玩家胜利' : '全军覆没'));
    }
    const u = cur();
    if (!u) return '';
    // 2026-08-29 多人：非本方回合显示等待（含归属名）
    let label = (u.isPlayer ? '行动中 · ' : '敌方回合 · ') + u.name;
    if (u.isPlayer && mpIn() && !canOperate(u)) label = '⏳ 等待 ' + ((u.owner || 'host') === 'ai' ? 'AI 队友' : (u.owner || 'host')) + ' 行动 · ' + u.name;
    if (u.isPlayer) {
      /* 2026-10-02 用户第 9 项：移动力**从这里移走**（挤在 12px 灰字里看不清）——
         现在由顶栏独立的移动力徽章显示（renderMoves / #battleMoves）。 */
      if (B.moveMode) label += '　🚶 移动模式：点击地面移动（不耗动作）· 再点「移动」或技能退出';
      else if (B.cloudMove) label += '　🌀 移云模式：点击战场引动' + (steerableCloud(u) || { name: '云' }).name + '（消耗动作 ≤10 尺）· 再点「移云」退出';
      /* 2026-09-30 墙的两步放置：状态栏写清「现在是第一步还是第二步」+ 当前格数/为什么放不下 */
      else if (B.skillMode && B.skillMode.wall) {
        label += B.wallFrom
          ? '　📏 墙：' + (B.wallCells || 1) + ' 格' + (B.wallBad && B.wallBad.length ? '（' + wallBadText(B.wallBad) + '）' : '') + ' · 再点确认终点 · 右键取消'
          : '　📏 墙：点地面定起点（' + B.skillMode.name + '）· 右键取消';
      }
      else if (B.skillMode) label += '　🎯 选择目标（' + B.skillMode.name + '）';
      else label += '　点击地面移动 · 点单位调查';
    }
    return label;
  }

  /** ① 先攻条：长方形头像横排，当前回合高亮，死亡踢出 */
  function renderOrder() {
    const box = $('battleOrder');
    const ord = orderOf();
    keepScroll(box, () => { box.innerHTML = ord.filter(u => !u.isDead).map(u => {
      const on = u === cur() && phase() !== R.TurnPhase.CombatEnded;
      return '<div class="order-unit' + (on ? ' on' : '') + '" data-oid="' + esc(u.id) + '" title="' +
        esc(u.name) + ' · 先攻 ' + u.init + (u.isDown ? '（倒地）' : '') + '">' +
        '<span class="ou-init">' + u.init + '</span>' +
        '<span class="ou-av">' + esc(u.avatar) + '</span>' +
        '<span class="ou-n">' + esc(u.name) + (u.isDown ? '（倒）' : '') + '</span>' +
        '</div>';
    }).join('') || '<div class="pvtext" style="padding:6px">—</div>'; });
    // 2026-08-24 用户：先攻条头像可点击快速查看调查信息——不改变当前行动单位的选择/高亮
    box.querySelectorAll('.order-unit').forEach(el => {
      el.onclick = () => {
        const u = ord.find(o => o.id === el.dataset.oid);
        if (u && !u.isDead) { B.inspect = u; render(); }
      };
    });
    const c = box.querySelector('.order-unit.on');
    if (c) c.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }

  /* ---------------- 2026-09-16 用户③④：单位身上的**持续状态视觉** ----------------
     此前"状态"只在左下 chip 与调查面板里显示文字，token 上零变化 → 定身/目盲/失能等"看不出来"。
     这里补一个持续型单位级通道：**角标子元素**（`data-fx`）。
     ⚠ 刻意不用 token 类名：测试 stub 的 `classList` 是 no-op（加了也测不到），且 `.token` 断言用
     `indexOf('sm')` 子串匹配（新类名含 sm 会误命中）；角标方案两者都绕开。
     数组顺序 = 显示优先级（定身类排最前——用户点名的就是它）。 */
  const FX_BADGE = [
    /* 2026-10-01：**放逐排最前**——它自带 inactive tag，排在失能后面会被显示成「💫 失能」，
       而玩家需要一眼看出"这是被放逐（到期会回来），不是被震慑"。 */
    ['banished', '🌫', 'fx-banished', '放逐（无法行动 / 不可选中，到期返回）'],
    ['paralyzed', '⛓', 'fx-paralyzed', '定身 / 麻痹'],        // 定身/麻痹（人类定身术/怪物定身术）
    ['restrained', '⛓️', 'fx-restrained', '束缚'],             // 束缚（诱捕打击/藤蔓）
    ['petrified', '🗿', 'fx-petrified', '石化'],
    ['sleeping', '💤', 'fx-sleeping', '睡眠'],
    ['stunned', '⚡', 'fx-stunned', '震慑'],
    ['laughing', '🤣', 'fx-laughing', '狂笑（塔莎狂笑术）'],
    ['hypnotized', '🌀', 'fx-hypnotized', '被催眠图纹迷惑'],
    ['dancing', '💃', 'fx-dancing', '奥图迷舞（不由自主起舞）'],
    ['sphere', '🔮', 'fx-sphere', '被困弹力法球'],
    ['confused', '❓', 'fx-confused', '困惑'],
    ['commanded', '📢', 'fx-commanded', '被命令束缚'],
    ['dominated', '👑', 'fx-dominated', '被支配'],
    ['nauseated', '🤢', 'fx-nauseated', '反胃'],
    ['inactive', '💫', 'fx-inactive', '失能'],   // 失能兜底（具体状态在上面都有自己的条目）
    ['blinded', '🕶️', 'fx-blinded', '目盲'],
    ['silenced', '🔇', 'fx-silenced', '沉默'],
    ['frightened', '😱', 'fx-frightened', '恐慌'],
    ['poisoned', '💧', 'fx-poisoned', '中毒'],
    ['charmed', '💘', 'fx-charmed', '魅惑'],
    ['raging', '🔥', 'fx-raging', '狂暴'],
    ['haste', '💨', 'fx-haste', '加速'],
    ['slow', '🐌', 'fx-slow', '迟缓'],
    ['prone', '🌀', 'fx-prone', '倒伏']
  ];
  /* 2026-09-18 用户①：光看 emoji 认不出是什么 buff ⇒ 角标加**状态名称**。
     实现走 `.fx-tip` 子元素 + CSS `:hover`（**不用原生 title**：原生提示有 ~1s 延迟且不可控样式，
     玩家在战斗里悬浮要"立刻可读"）。CSS 里 `.fx-badge` 的 `pointer-events:none` 也要一起放开，
     否则 hover 事件根本落不到角标上。 */
  const fxLabelOf = k => (FX_BADGE.find(x => x[0] === k) || [])[3] || k;
  /** 单位当前应显示的状态角标 key 列表（取第一个命中；纯函数——渲染与测试缝共用） */
  function fxKindsOf(u) {
    const ids = new Set(), tags = new Set();
    ((u && u.effects) || []).forEach(e => { ids.add(e.id); (e.tags || []).forEach(t => tags.add(t)); });
    const hit = FX_BADGE.find(([k]) => ids.has(k) || tags.has(k));
    return hit ? [hit[0]] : [];
  }

  /** ② 场景：2D 顶视角自由空间（棋盘纹装饰地板）· 点地平滑移动 · token 池复用 */
  function renderField() {
    const sc = B.scene;
    const field = $('battleField');
    let stage = document.getElementById('battleStage');
    if (!stage) {
      field.innerHTML = '<div class="battle-stage" id="battleStage" style="width:' +
        (sc.gridWidth * CELL) + 'px;height:' + (sc.gridHeight * CELL) + 'px"></div>';
      stage = document.getElementById('battleStage');
      // 相对战场的鼠标坐标（offsetX 相对事件目标——移到 token 上会错位，必须用 clientX - 舞台矩形）
      /* 2026-10-04 摄像机重构：鼠标屏幕坐标 → **世界坐标**（`world = (screen - 舞台屏幕原点)/z`）。
         舞台带 `transform: scale(z)`，所以同一个屏幕位移在不同缩放下对应的世界位移不同——
         所有"点在哪"的判定都必须走这一层，否则放大后点哪儿都不准。 */
      const pos = e => worldOf(e.clientX || 0, e.clientY || 0);
      // 点击拾取：点与头像圆求交——0=空地 / 1=直接 / 多=重叠选择菜单
      stage.onclick = e => {
        if (B.pick) { hidePickMenu(); render(); return; }   // 点击别处关闭菜单
        const p = pos(e);
        const hit = pickAt(p.x, p.y);
        if (hit.length > 1) { showPickMenu(hit, p.x, p.y); return; }
        onStageClick(p.x, p.y, hit[0] || null, e);   // 2026-10-02：把事件带上——Shift 点 = 直接走最远（用户第 10 项 B）
      };
      // 鼠标离开战场：清掉悬停预览（A）——否则路径线和标签会留在原地
      stage.onmouseleave = () => { clearPathLine(); clearPathHint(); paintMoveWarn(null); };
      // 地面效果 hover tag + 范围法术预览圈（跟随鼠标，token 上也不跳走）
      stage.onmousemove = e => {
        B.mouseScreen = { x: e.clientX || 0, y: e.clientY || 0 };   // 2026-10-06 真机 UI①：缩放后据此重算预览圈
        const p = pos(e);
        updateMovePreview(p.x, p.y);   // 2026-10-02 用户第 10 项 A：悬停即预览（虚线路径 + 要花多少/还剩多少）
        // 地面圈 / 墙（点到线段距离 ≤ 半宽）：优先最近的圈，其次最近的墙
        let fx = B.groundFx.find(f => !f.wall && Math.hypot(p.x - f.x, p.y - f.y) <= f.radius * CELL);
        if (!fx) {
          let best = null, bestD = 1e9;
          B.groundFx.forEach(f => {
            if (!f.wall) return;
            const w = f.wall;
            const dx = w.bx - w.ax, dy = w.by - w.ay;
            const len2 = dx * dx + dy * dy;
            let t = len2 ? ((p.x - w.ax) * dx + (p.y - w.ay) * dy) / len2 : 0;
            t = Math.max(0, Math.min(1, t));
            const d = Math.hypot(p.x - (w.ax + t * dx), p.y - (w.ay + t * dy));
            if (d <= f.width * CELL / 2 + 8 && d < bestD) { best = f; bestD = d; }
          });
          fx = best;
        }
        let fxTagEl = stage.querySelector('.gfx-hover');
        if (fx) {
          if (!fxTagEl) { fxTagEl = document.createElement('div'); fxTagEl.className = 'gfx-hover'; stage.appendChild(fxTagEl); }
          fxTagEl.textContent = fx.name + ' · ' + fx.remaining + ' 回合' +
            (fx.tags.includes('difficult-terrain') ? ' · 劣势地形' : '') +
            (fx.wall ? (fx.block ? ' · 阻挡移动' : ' · 穿过受伤') : '');
          fxTagEl.style.left = (p.x + 12) + 'px';
          fxTagEl.style.top = (p.y - 28) + 'px';
          fxTagEl.style.display = 'block';
        } else if (fxTagEl) { fxTagEl.style.display = 'none'; }
        // 范围提示跟随鼠标：圆形圈（area/溅射）与线形矩形（闪电束/墙）都需实时更新 hintX/hintY——
        // 否则 line/wall 预览只在进入战场时定位一次、不跟手（2026-08-23 修复）
        // ring（哈达之臂/雷鸣波等自身为中心）不跟鼠标——圈固定在施法者（2026-08-25 修：脱离施法者跟随鼠标）
        if (B.skillMode && B.skillMode.shape !== 'ring' &&
          (skillHintRadius(B.skillMode) || B.skillMode.shape === 'line' || B.skillMode.shape === 'cone' || B.skillMode.wall)) {
          B.hintX = p.x; B.hintY = p.y;
          /* 2026-09-30 墙的两步放置：起点已定 ⇒ 鼠标决定方向与长度（量化成格 + 非法判定） */
          if (B.skillMode.wall && B.wallFrom) {
            const cand = wallCandidate(p.x, p.y);
            B.hintX = cand.x; B.hintY = cand.y;
            B.wallCells = cand.cells;
            B.wallBad = cand.bad;
          }
          // 2026-09-01 溅射圈跟随目标（冰刃/棘雹术悬停单位 → 圈以目标为中心）
          const hov = splashHoverTarget();
          const hx = hov ? hov.x : p.x, hy = hov ? hov.y : p.y;
          const hint = field.querySelector('.range-hint');
          if (hint) {
            /* 2026-10-09 用户第 13 项：鼠标侧与 render 侧**同一套判定**（整圈在图外 ⇒ 不显示），
               否则"移动鼠标时圈又冒出来"，两侧口径必须一致。 */
            const rr = skillHintRadius(B.skillMode) * CELL;
            const bb = camBounds();
            const away = (hx + rr < 0) || (hy + rr < 0) || (hx - rr > bb.w) || (hy - rr > bb.h);
            hint.style.display = away ? 'none' : 'block';
            /* 2026-10-20 用户追加（真机：缩放后 AOE 圈错位/跑到战场外）——
               预览圈改挂**未变换的 battlefield**（屏幕坐标 + 半径×z），不再依赖 stage 的 transform：
               left/top 永远等于光标在视口里的位置，缩放多少都不会错。 */
            const sp = screenOf(hx, hy), fr = field.getBoundingClientRect();
            const pr = rr * (CAM.z || 1);
            hint.style.left = (sp.x - (fr.left || 0)) + 'px';
            hint.style.top = (sp.y - (fr.top || 0)) + 'px';
            hint.style.width = hint.style.height = (pr * 2) + 'px';
            hint.style.margin = (-pr) + 'px 0 0 ' + (-pr) + 'px';
          }
          updateLinePreview();   // 矩形预览直接刷新（mousemove 不触发 render）
          updateLosLine();   // 2026-09-01 修：冰刃/棘雹术（unit 溅射 = 弹道+豁免混合）也走此分支——LOS 虚线原只 render 定位一次、不跟鼠标
        } else if (B.skillMode && hasProjectile(B.skillMode)) {
          B.hintX = p.x; B.hintY = p.y;   // 2026-08-31 弹道法术：视线虚线实时跟随（被障碍挡 = 红虚线，点目标会被拦截）
          updateLosLine();
        }
      };
      stage.onmouseenter = e => { const p = pos(e); B.hintX = p.x; B.hintY = p.y; };   // 进入战场即定位圈
      stage.onmouseleave = () => { /* 保留最后位置（圈不跳走） */ };
    }
    // 2026-09-18 用户②（zoom）：**每次渲染都写舞台尺寸**（不能只在创建时写一次）。
    // 缩放改的是 CELL，而 stage 是复用元素 ⇒ 不重写尺寸的话 DOM 里还是旧格距的宽高：
    // 会看到"格子在放大、舞台边框没变"的错位，滚动范围也不对。必须放在 if (!stage) 之外。
    if (stage && stage.style) {
      /* 世界层尺寸 = 地图格数 × 世界格距（**与缩放无关**，缩放只写 transform） */
      stage.style.width = (sc.gridWidth * CELL) + 'px';
      stage.style.height = (sc.gridHeight * CELL) + 'px';
      /* 2026-10-03 用户第 8 项（真机：「我点适配或者滑动滚轮放大缩小，格子直接动态变大变小了，
         障碍物也巨大变化」）——棋盘纹原来**写死在 CSS 里 46px**（css/style.css .battle-stage），
         而格距一旦不是 46（大图 27 / 滚轮放大到 100）网格与逻辑格就完全错位：
         看起来"障碍物巨大、格子对不上"，实际几何是对的、只是**画出来的网格是错的**。
         这里每次渲染把条纹尺寸跟 CELL 对齐（内联样式优先于 CSS，缩放即时生效）。 */
      stage.style.backgroundSize = CELL + 'px ' + CELL + 'px';
      /* 2026-10-04 用户（真机二轮追报）：头像/角标与格子的**尺度必须锁在一起**——
         格距写在 `--cell` 上，CSS 里所有头像尺寸由它派生（见 style.css 的 .token 段）。
         这样"放大后头像比格子小、缩小后比格子大"的错位从根上消失。 */
      /* `--cell` = **世界**格距（常量）：头像尺寸因此永远与格子同尺度，缩放只影响"看起来多大"。 */
      if (stage.style.setProperty) stage.style.setProperty('--cell', CELL + 'px');
    }
    applyCam(sc);            // 摄像机每帧写一次（拖拽/缩放/重画都走这里，不会"有的路径忘了应用"）
    captureGridCorners();    // 网格四角/中心成变量（测试缝 + pos 自检用）
    applyBattleBg(battleBgPack());   // 战斗背景（房主=偏好 / 客机=快照；没设置就隐藏）
    // 2026-08-31 随机障碍渲染（用户：寻路有判定但看不到障碍——补视觉；每次 render 重建——与 gfx 同模式；
    // 清理用 Array.from——真实 DOM children 是 HTMLCollection 无 filter（测试 stub 是数组所以未暴露——fight 不进战斗根因）
    Array.from(stage.children).filter(el => el.className === 'obstacle').forEach(el => el.remove());
    (B.scene.obstacles || []).forEach(o => {
      const el = document.createElement('div');
      el.className = 'obstacle';
      el.style.left = o.x * CELL + 'px';
      el.style.top = o.y * CELL + 'px';
      el.style.width = o.w * CELL + 'px';
      el.style.height = o.h * CELL + 'px';
      stage.appendChild(el);
    });
    /* W8-03：圆/多边形/调试格子走 SVG；矩形仍由上面的 .obstacle div 画，避免双层。
       纯视觉层，pointer-events:none；不改变 A* 与碰撞（W8-04 才接）。 */
    try {
      if (OD.terrain && OD.terrain.svg && stage && stage.querySelector) {
        const old = stage.querySelector('.terrain-layer');
        if (old && old.remove) old.remove();
        const markup = OD.terrain.svg(B.scene, { cell: CELL });
        if (markup) {
          const layer = document.createElement('div');
          layer.className = 'terrain-layer';
          layer.innerHTML = markup;
          stage.appendChild(layer);
        }
      }
    } catch (e) { /* 地形只是视觉层，失败不拖垮整场战斗 */ }
    units().forEach(u => {
      /* 放逐（2026-08-23 C 档；**2026-10-01 用户改口径**）——用户原话：
         「实际上还在，先攻列表也在，但是只是无法行动，并把头像隐藏（或者是半透明？），代表被放逐。
           被放逐的话，只能一直过回合，直到放逐术效果到期重新显现就好了。」
         ⇒ ① **不再 display:none**（原来整块藏起来，分不清"死了"还是"被放逐"）；
            ② 半透明 + 灰化 = 看得见但碰不到；
            ③ **pointerEvents:none** 把"无法选择"在 DOM 这一层也堵上（上层还有 pickAt 的判定；
               原来它是 display:none，点击本来也是穿透到地板的，所以这一条不改变旧手感）。 */
      const banished = B.remote ? false : core.hasTag(u, 'banished');   // 2026-08-29 客机远端：快照无 core
      if (banished && u._banishFrom == null) u._banishFrom = { x: u.x, y: u.y };
      if (!banished && u._banishFrom) { u.x = u._banishFrom.x; u.y = u._banishFrom.y; u._banishFrom = null; }
      let el = stage.querySelector('[data-uid="' + u.id + '"]');
      if (!el) {
        el = document.createElement('div');
        el.dataset.uid = u.id;
        stage.appendChild(el);
      }
      /* ⚠⚠ 2026-10-06 真机（用户：「加载战斗中的存档，进入后队友包括自己全变红圈（敌人标识），无法操控；
         不是旧存档的缘故」）：token 元素是按 `data-uid` **复用**的 ⇒ 下面三样**必须每帧重写**，
         不能只在创建时写一次（原来就是只在 `if (!el)` 里写 ⇒ 这一整类 bug）：
         ① **阵营/体型 class** —— 读档恢复战斗时 `resume` 分两步走：第 ① 步先用 `{units}` 通道把快照里的单位
            当**敌人**建一批脚手架（`buildEnemies` 一律 `toCombatant(u, false)`）并渲染出**红色** token；
            第 ② 步整表换成真正的玩家单位后再 `render()` —— 元素被复用、class 从没刷新 ⇒ **全员红圈**
            （`core.combatants` 里的 `isPlayer` 是对的，坏的是 DOM）。
         ② **onclick 闭包** —— 原来捕获的是**上一批的单位对象** ⇒ 点自己的头像 = 选中一个不在 core 里的
            幽灵对象（`B.inspect` 指着它，技能/操作落不到真单位上）——「无法操控」就是这么来的。
         ③ **头像** —— 同一个坑（变身/换形换了 avatar，DOM 不跟着变）。 */
      const sideCls = 'token ' + (u.isPlayer ? 'friend' : 'foe') + ' ' + sizeClass(u);
      if (el.dataset.side !== sideCls) {   // ⚠ 只在真变了时才整体重写（保住 hl/down/dying 这些临时 class）
        el.dataset.side = sideCls;
        el.className = sideCls;
      }
      el.onclick = e => { e.stopPropagation(); onTokenClick(u); };
      const avTxt = String(u.avatar == null ? '' : u.avatar);
      /* 2026-11-14 W1-05：令牌优先用本地抓来的图（assets/art/monsters/<source>/<id>.token.webp），
         没有就回退 emoji。索引是**运行时补载**的（assets/art-index.js）⇒ 这里每帧都解析一次：
         索引到达后 dataset.av 的签名变了，下一帧自然换成图，不需要额外的重绘通知。 */
      const art = (u.monId && OD.art) ? OD.art.resolve('monsterToken', u.monId, { emoji: u.avatar }) : null;
      const hasImg = !!(art && art.kind === 'img');
      const avSig = hasImg ? 'img:' + art.src : 'emoji:' + avTxt;
      if (el.dataset.av !== avSig) {
        el.dataset.av = avSig;
        el.innerHTML = hasImg
          ? '<img class="tok-img" src="' + esc(art.src) + '" alt="" draggable="false">'
          : '<span>' + esc(u.avatar) + '</span>';   // 后面的 hpmini/角标本帧会重建
      }
      /* 2026-10-04 第二批：**不再用 CSS 补间**（`left/top` 的 transition 与"匀速 + 分段"冲突）——
         走路改由 rAF 逐帧定量推进（见 walkAlongPath）。位置每帧都是真值，缩放也不会有过渡漂移。 */
      el.style.display = '';                                   // 2026-10-01：放逐不再隐藏（改半透明，见上）
      el.style.opacity = banished ? '0.35' : '';
      el.style.filter = banished ? 'grayscale(1)' : '';
      el.style.pointerEvents = banished ? 'none' : '';
      el.style.left = u.x + 'px';
      el.style.top = u.y + 'px';
      let hpmini = el.querySelector('.hpmini');
      if (!hpmini) { hpmini = document.createElement('span'); hpmini.className = 'hpmini'; el.appendChild(hpmini); }
      hpmini.textContent = Math.max(0, u.hp) + '/' + u.maxHp;
      /* 2026-10-09 用户第 25 条（「战斗界面，人物头像上面只显示生命 xx/xx，建议**额外显示临时生命值，黄色字体**」）
         ——头像上再挂一条 🛡N（黄字，只在有临时生命时出现）。扣减仍由规则层负责，这里只显示。 */
      let thp0 = el.querySelector('.thpmini');
      if ((u.tempHp || 0) > 0) {
        if (!thp0) { thp0 = document.createElement('span'); thp0.className = 'thpmini'; el.appendChild(thp0); }
        thp0.textContent = '🛡' + u.tempHp;
      } else if (thp0 && thp0.remove) thp0.remove();
      /* 2026-10-09 用户第 40 条：显示名称（战斗界面右上角勾选，默认关） */
      let nmEl = el.querySelector('.tokname');
      if (B.showNames) {
        if (!nmEl) { nmEl = document.createElement('span'); nmEl.className = 'tokname'; el.appendChild(nmEl); }
        nmEl.textContent = u.name + (u.isDown && !u.isDead ? '（倒）' : '');
      } else if (nmEl && nmEl.remove) nmEl.remove();
      // 2026-08-30 修：multi 已选目标高亮按 id 匹配（原引用比较——客机快照刷新后 B.multiPicked
      // 里的旧 combatant 引用失效，魔法飞弹选目标不高亮）
      el.classList.toggle('hl', u === B.sel || (B.multiPicked || []).some(t => t && t.id === u.id));
      el.classList.toggle('down', u.isDown && !u.isDead);
      el.classList.toggle('dead', u.isDead);
      /* 2026-10-02 用户第 13 项（真机：「倒地死亡豁免和真正死亡头像没有区分」）：
         原来只有 opacity .45 / .2 的深浅差，一眼分不出"还在死亡豁免"和"已经死了"。
         现在给倒地/死亡各挂一个**文字角标**：倒地 = 🩸 倒地 + 死亡豁免 ✓✗ 计数；死亡 = ☠ 死亡（且整体灰度化）。 */
      let tstate = el.querySelector('.tstate');
      if (!tstate) { tstate = document.createElement('span'); tstate.className = 'tstate'; el.appendChild(tstate); }
      if (u.isDead) {
        tstate.textContent = '☠ 死亡';
        tstate.style.display = '';
      } else if (u.isDown) {
        tstate.textContent = '🩸 倒地 ' + '✓'.repeat(Math.max(0, u.deathSaveSuccess || 0)) +
          '✗'.repeat(Math.max(0, u.deathSaveFail || 0));
        tstate.style.display = '';
      } else {
        tstate.textContent = '';
        tstate.style.display = 'none';
      }
      // 2026-09-16 用户③④：状态角标（幂等——先清掉不再适用的，再补当前该有的）
      // 2026-09-18 用户①：角标内嵌状态名称（hover 立即可读，见 fxLabelOf 注释）
      // ⚠ 必须 Array.from(el.children)：真实 DOM 是 HTMLCollection（没有 .filter）
      /* 2026-10-06 Phase 2（`summon.light`）：自带光源 —— 在头像上挂一圈**幂等**的光晕（纯视觉、不参与判定）。
         与下面角标同一套做法：先清掉不该有的，再补当前该有的（每帧重画也不会堆叠）。 */
      Array.from(el.children || []).filter(c => c && c.dataset && c.dataset.light).forEach(g => g.remove());
      /* 2026-10-06 Phase 2（`orbit` 环绕物件）：效果载荷 `e.orbit{icon,count,radius}` ⇒ 绕头像画 N 个图标（纯视觉）。 */
      Array.from(el.children || []).filter(c => c && c.dataset && c.dataset.orbit).forEach(g => g.remove());
      const orbits = (u.effects || []).map(e => e && e.orbit).filter(Boolean);
      orbits.forEach(ob => {
        const n = Math.max(1, Math.min(8, +ob.count || 1));
        const rr = Math.max(10, (+ob.radius || 0.6) * CELL);
        for (let i = 0; i < n; i++) {
          const ang = (Math.PI * 2 * i) / n;
          const g = document.createElement('span');
          g.className = 'orbit-icon';
          g.dataset.orbit = '1';
          g.textContent = ob.icon || '✨';
          /* 2026-10-06 真机⑭（用户：「这三个骷髅头不会动，可以给它加一些特效」）：
             半径与相位交给 CSS 变量（css/style.css 的 @keyframes od-orbit 让它绕头像转圈）；
             下面那行静态 transform 保留为**兜底**（CSS 没加载 / 用户关动画时仍摆在对的位置）。 */
          g.style.cssText = 'position:absolute;left:50%;top:50%;pointer-events:none;font-size:12px;line-height:1;' +
            '--orbit-r:' + Math.round(rr) + 'px;--orbit-delay:' + (-(i / Math.max(1, n)) * 5).toFixed(2) + 's;' +
            'transform:translate(-50%,-50%) translate(' + Math.round(Math.cos(ang) * rr) + 'px,' + Math.round(Math.sin(ang) * rr) + 'px);';
          el.appendChild(g);
        }
      });
      if (u.light && u.light.radius > 0) {
        const g = document.createElement('span');
        g.className = 'summon-light';
        g.dataset.light = '1';
        const lc = u.light.color || '#ffd76a';
        g.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border-radius:50%;pointer-events:none;' +
          'width:' + Math.round(u.light.radius * CELL) + 'px;height:' + Math.round(u.light.radius * CELL) + 'px;' +
          'background:radial-gradient(circle, ' + lc + '33 0%, transparent 70%);box-shadow:0 0 12px ' + lc + '55;';
        el.appendChild(g);
      }
      const wantFx = fxKindsOf(u)[0] || null;
      Array.from(el.children || []).filter(c => c && c.dataset && c.dataset.fx).forEach(bd => {
        if (bd.dataset.fx !== wantFx) { bd.remove(); }
      });
      if (wantFx) {
        const meta = FX_BADGE.find(x => x[0] === wantFx);
        let bd = Array.from(el.children || []).find(c => c && c.dataset && c.dataset.fx === wantFx);
        if (!bd) {
          bd = document.createElement('span');
          bd.className = 'fx-badge ' + (meta ? meta[2] : '');
          bd.dataset.fx = wantFx;
          el.appendChild(bd);
        }
        // 每次渲染都刷新文案（角标元素复用——只换效果内容时不重建）
        // 双保险给出状态名：① 原生 title（一定生效，测试按它断言）
        //                    ② .fx-tip 子元素 + CSS :hover（零延迟、样式可控——原生提示有 ~1s 延迟）
        const label = fxLabelOf(wantFx);
        bd.title = label;
        bd.innerHTML = (meta ? meta[1] : '✦') + '<span class="fx-tip">' + esc(label) + '</span>';
      }
    });
    // 地形效果圈（半透明颜色圈，在 token 之下；hover 走 mousemove tag）
    const oldFx = stage.querySelectorAll('.gfx');
    oldFx.forEach(el => el.remove());
    B.groundFx.forEach(fx => {
      if (fx.wall) {
        // 墙（2026-08-23）：旋转矩形（从起点向终点延伸 width 格宽）
        const el = document.createElement('div');
        el.className = 'gfx gfx-wall ' + (FX_CLASS[fx.type] || 'fx-force') + (fx.born ? ' spawn' : '');
        fx.born = false;   // 2026-08-31 C10：生成扩散动画只播一次
        const L = Math.hypot(fx.wall.bx - fx.wall.ax, fx.wall.by - fx.wall.ay) || 1;
        const WH = Math.max(6, fx.wall.width * CELL);
        el.style.width = L + 'px';
        el.style.height = WH + 'px';
        el.style.left = fx.wall.ax + 'px';
        el.style.top = (fx.wall.ay - WH / 2) + 'px';   // 2026-08-24：旋转轴 left center——top 偏移半宽使线段对齐矩形中心线（否则墙整体偏离线段半宽）
        el.style.transform = 'rotate(' + Math.atan2(fx.wall.by - fx.wall.ay, fx.wall.bx - fx.wall.ax) + 'rad)';
        el.style.transformOrigin = 'left center';
        /* 2026-09-30 用户：「冰墙术 = 画出一堵由几块冰板拼成的墙」——`segments` 做**视觉分板**
           （用重复渐变切出几道缝），碰撞与伤害仍按整条线段算（crossWall 零改动）。 */
        if (fx.segments > 1) {
          el.style.backgroundImage = 'repeating-linear-gradient(90deg, rgba(0,0,0,.55) 0 2px, transparent 2px ' + (100 / fx.segments) + '%)';
        }
        stage.appendChild(el);
        return;
      }
      const el = document.createElement('div');
      el.className = 'gfx ' + (FX_CLASS[fx.type] || 'fx-fire') + (fx.born ? ' spawn' : '');
      fx.born = false;   // 2026-08-31 C10：生成扩散动画只播一次
      const r = fx.radius * CELL;
      el.style.width = el.style.height = (r * 2) + 'px';
      el.style.left = fx.x + 'px';
      el.style.top = fx.y + 'px';
      el.style.margin = (-r) + 'px 0 0 ' + (-r) + 'px';
      // 2026-09-05 云操控可视化：本人专注的可移云（死云/焚云）亮金环标示——一眼认出能引动哪朵云
      // （云雾术不可移不高亮；他人/非专注的云无标记）
      if (steerableCloud(cur()) === fx) el.classList.add('mine');
      stage.appendChild(el);
    });
    /* 2026-10-02 用户第 20 项：把"够不到"的提醒**重画到该单位头像上**（每次渲染都按 B.mvWarn 重来，
       不会因为重画而丢，也不会残留别人身上的旧提示）。 */
    stage.querySelectorAll('.mv-warn').forEach(el => el.remove());
    if (B.mvWarn && B.mvWarn.id) {
      const t = stage.querySelector('.token[data-uid="' + B.mvWarn.id + '"]');
      if (t && t.appendChild) {
        const w = document.createElement('span');
        w.className = 'mv-warn';
        w.textContent = '⛔ 需 ' + B.mvWarn.need + ' 尺 · 剩 ' + B.mvWarn.left;
        t.appendChild(w);
      }
    }
    /* C（2026-10-02 用户第 10 项）：本回合**可达范围**——浅色格铺在 token 之下，随移动力实时缩小 */
    stage.querySelectorAll('.reach-cell').forEach(el => el.remove());
    if (canPreviewMove()) {
      reachableCells(cur()).forEach(c => {
        const el = document.createElement('div');
        el.className = 'reach-cell';
        el.style.left = (c.x * CELL) + 'px';
        el.style.top = (c.y * CELL) + 'px';
        el.style.width = el.style.height = CELL + 'px';
        stage.appendChild(el);
      });
    }
    // 多目标选择虚线（2026-08-22 用户）：施法者 → 每个已选目标（金色虚线，SVG overlay）；
    // 仅在技能选中态渲染。⚠ 创建必须用 setAttribute('class')——SVG 元素的 className 是只读
    // SVGAnimatedString，直接赋值不生效 → querySelector 找不到 → 释放后无法 remove → 虚线残留（曾致 bug）
    let ml = stage.querySelector('.multi-line');
    if (B.skillMode && B.multiPicked && B.multiPicked.length && core.currentActor) {
      if (!ml) {
        ml = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        ml.setAttribute('class', 'multi-line');
        stage.appendChild(ml);
      }
      const a = core.currentActor;
      ml.setAttribute('width', stage.offsetWidth || 800);
      ml.setAttribute('height', stage.offsetHeight || 500);
      ml.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;z-index:6;overflow:visible;';
      // 2026-09-02 统一多选引导（用户：魔能爆逐发虚线手感 → 应用到所有多选目标法术）：
      // 每个已选目标一条金色虚线 + 目标名标签（同目标多发显示 ×N——魔法飞弹/灼热射线/魔能爆/定身升环共用）
      const pickedOrder = [];
      B.multiPicked.forEach(t => {
        if (t && !pickedOrder.some(o => o.t.id === t.id)) {
          pickedOrder.push({ t, n: B.multiPicked.filter(x => x && x.id === t.id).length });
        }
      });
      ml.innerHTML = pickedOrder.map(o =>
        '<line x1="' + a.x + '" y1="' + a.y + '" x2="' + o.t.x + '" y2="' + o.t.y +
        '" stroke="var(--gold)" stroke-width="2" stroke-dasharray="6,4" />' +
        '<text x="' + (o.t.x + 18) + '" y="' + (o.t.y - 16) + '" fill="var(--gold)" font-size="12" font-weight="bold">' +
        (o.n > 1 ? esc(o.t.name) + ' ×' + o.n : esc(o.t.name)) + '</text>').join('');
    } else {
      // 清掉全部残留（含历史遗留的 className 未生效 SVG——多保险）
      stage.querySelectorAll('.multi-line').forEach(el => el.remove());
    }
    renderTethers(stage);   // 2026-09-10 连接特效：持续连线（每次 render 重建，内容坐标随 token 自动跟随）
    // 2026-08-31 用户①：弹道法术视线虚线（施法者 → 鼠标；被障碍遮挡 = 红色虚线，禁止释放）。
    // 与 updateLinePreview 同模式：render 与 mousemove 共用同一现查元素（避免双实例残留）
    function updateLosLine() {
      let losEl = stage.querySelector('.los-line');
      if (B.skillMode && hasProjectile(B.skillMode) && cur()) {
        if (!losEl) {
          losEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          losEl.setAttribute('class', 'los-line');
          stage.appendChild(losEl);
        }
        const a = cur();
        const x2 = B.hintX != null ? B.hintX : a.x, y2 = B.hintY != null ? B.hintY : a.y;
        // 2026-08-31 用户⑥修：三态与释放判定一致（LOS + 距离）——白 = 可释放；红 = 障碍挡；黄 = 超射程
        const blocked = lineBlockedByObstacle(a.x, a.y, x2, y2);
        const range = mmRange(B.skillMode) || (B.skillMode.id.indexOf('throw') === 0 ? 20 + Math.max(0, OD.mod(a.str || 10)) * 5 : 5);
        const outOfRange = Math.hypot(x2 - a.x, y2 - a.y) > range * PX_PER_FEET;
        const color = blocked ? '#e74c3c' : (outOfRange ? '#e6c300' : 'rgba(255,255,255,.55)');
        losEl.setAttribute('width', stage.offsetWidth || 800);
        losEl.setAttribute('height', stage.offsetHeight || 500);
        losEl.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;z-index:6;overflow:visible;';
        losEl.innerHTML = '<line x1="' + a.x + '" y1="' + a.y + '" x2="' + x2 + '" y2="' + y2 +
          '" stroke="' + color + '" stroke-width="2" stroke-dasharray="6,4" />';
      } else if (losEl) losEl.remove();
    }
    // 技能范围提示：始终跟随鼠标（进入战场即定位；移到单位头像上不受影响，透过单位选其背后地面）
    // area 法术 = radius 格范围圈（ring 环状显示）；line = 从施法者到鼠标的线状矩形；unit 带溅射也显示小圈
    let hint = field.querySelector('.range-hint');   // 2026-10-20：预览圈挂在 battlefield（屏幕坐标），不随 stage transform 漂
    // 线状矩形预览（抽成函数：render 与 mousemove 共用——mousemove 只更新 hintX 不重渲染，必须直接刷新）
    // ⚠ 每次调用现查 .range-line（2026-08-24 修「双矩形」）：mousemove 闭包与 renderField 各自持有独立
    // lineEl 引用——一方创建的元素另一方不可见 → 各自新建 → 点击技能后出现两个矩形（一个卡在进入时的
    // 旧位置、一个跟随鼠标）。统一现查保证全闭包共享同一元素。
    // top 偏移 -H/2（2026-08-24 修「起点在顶点」）：旋转轴为 left center，若 top 对齐施法者则矩形整体
    // 偏离方向线半高、起点落在宽边角上——偏移后施法者 = 近边宽边中点（命中判定 hitLine 同为线段中心线）
    function updateLinePreview() {
      let lineEl = stage.querySelector('.range-line');
      if (B.skillMode && (B.skillMode.shape === 'line' || B.skillMode.shape === 'cone' || B.skillMode.wall) && cur()) {
        // line（闪电束/雷鸣波）从施法者指向鼠标；wall（火墙/冰墙/力场墙/棘墙，2026-08-23）起点 = 鼠标落点，沿施法者→鼠标方向延伸
        // cone（寒冰锥/龙息，2026-08-26）：三角形——顶点（左侧中点）在施法者，远端全宽 = width 格（clip-path 裁切，命中判定 hitCone 同几何）
        const u = cur();
        if (!lineEl) { lineEl = document.createElement('div'); lineEl.className = 'range-line'; stage.appendChild(lineEl); }
        const x2 = B.hintX != null ? B.hintX : u.x, y2 = B.hintY != null ? B.hintY : u.y;
        if (B.skillMode.wall) {
          /* 2026-09-30 墙的两步放置预览：
             起点 = B.wallFrom（第一次点击定的格心）；未定起点时只画一格"起点指示"；
             长度 = B.wallCells（拖动量化出来的实际格数）——**不再是数据里固定那 6 格**；
             非法（越界/太短/超射程/重叠）⇒ 加 .invalid 变红，与"放不下"联动。 */
          const w = B.skillMode.wall;
          const W = Math.max(8, (w.width || 1) * CELL);
          const a = B.wallFrom || { x: x2, y: y2 };
          const dx = x2 - a.x, dy = y2 - a.y;
          const len = Math.hypot(dx, dy) || 1;
          const cells = B.wallFrom ? (B.wallCells || 1) : 1;
          lineEl.style.width = (cells * CELL) + 'px';
          lineEl.style.height = W + 'px';
          lineEl.style.left = a.x + 'px';
          lineEl.style.top = (a.y - W / 2) + 'px';
          lineEl.style.transform = 'rotate(' + Math.atan2(B.wallFrom ? dy : 0, B.wallFrom ? dx : 1) + 'rad)';
          lineEl.style.transformOrigin = 'left center';
          lineEl.style.clipPath = '';
          if (lineEl.classList) lineEl.classList.toggle('invalid', !!(B.wallBad && B.wallBad.length));
          lineEl.style.display = 'block';
          return;
        }
        const cfg = B.skillMode.line || B.skillMode.cone;
        /* 2026-10-14 用户第 5 条（真机「寒冰锥的范围 AOE 是否显示错误（过大）？对比一下官方数据」）：
           对账后**几何数据没错**（5e 锥形远端直径 = 长度 ⇒ 60 尺锥就是 12 格长 × 12 格宽），
           错的在**预览**：命中判定 `hitCone` 的轴向长度吃的是 `length`，而这里画的三角高度只取 `width`
           ⇒ `width < length` 时**能打到的地方比看到的三角更长**（观感就是「范围对不上」）。
           修法：预览的轴向长取 max(length, width)、远端宽也取 max（等腰三角两支都盖住）。 */
        const axial = Math.max(cfg.length || 1, cfg.width || 1);
        const L = axial * CELL;
        const H = Math.max(8, Math.max(cfg.width || 1, 1) * CELL);
        lineEl.style.width = L + 'px';
        lineEl.style.height = H + 'px';
        lineEl.style.left = u.x + 'px';
        lineEl.style.top = (u.y - H / 2) + 'px';
        lineEl.style.transform = 'rotate(' + Math.atan2(y2 - u.y, x2 - u.x) + 'rad)';
        lineEl.style.transformOrigin = 'left center';
        lineEl.style.clipPath = B.skillMode.shape === 'cone' ? 'polygon(0 50%, 100% 0, 100% 100%)' : '';
        if (lineEl.classList) lineEl.classList.remove('invalid');
        lineEl.style.display = 'block';
      } else if (lineEl) lineEl.style.display = 'none';
    }
    updateLinePreview();
    updateLosLine();   // 2026-08-31 弹道视线虚线（render 时定位一次，mousemove 实时刷）
    if (B.skillMode && skillHintRadius(B.skillMode)) {
      if (!hint) { hint = document.createElement('div'); hint.className = 'range-hint'; field.appendChild(hint); }
      const r = skillHintRadius(B.skillMode) * CELL;
      // ring（哈达之臂/雷鸣波）：圈固定以施法者为中心，不跟随鼠标（2026-08-25 修）；
      // 2026-09-01 溅射圈跟随目标（unit 溅射技能悬停单位 → 以目标为中心，与 mousemove 同判定）
      const ringFix = B.skillMode.shape === 'ring' && cur();
      const hov = splashHoverTarget();
      const cx0 = (ringFix ? ringFix.x : hov ? hov.x : (B.hintX != null ? B.hintX : 0));
      const cy0 = (ringFix ? ringFix.y : hov ? hov.y : (B.hintY != null ? B.hintY : 0));
      /* 2026-10-09 用户第 13 项（原话）：「我建议**边缘不再阻断 AOE 覆盖**……最完美应该是：预览圈**完全不阻断**——
         如果释放的圆圈**完全在地图外**，那么就不显示；如果圆圈和地图**相交或在内部**，那么就**完整展示圈**。」
         ⇒ 只保留这一条判定：圈心到**地图本体**（不含摄像机那 7 格余量）的距离 > 半径 ⇒ 整个圈都在图外 ⇒ 不画。
           其余一律**完整画整圈**（不再有任何夹取/裁边/偏移补偿）。 */
      const b0 = camBounds();
      const offMap = (cx0 + r < 0) || (cy0 + r < 0) || (cx0 - r > b0.w) || (cy0 - r > b0.h);
      if (offMap) { hint.style.display = 'none'; }
      else {
        hint.style.display = 'block';
        /* 屏幕坐标 + 半径×z（与 mousemove 同一套；见上方 2026-10-20 注释） */
        const sp = screenOf(cx0, cy0), fr = field.getBoundingClientRect();
        const pr = r * (CAM.z || 1);
        hint.style.left = (sp.x - (fr.left || 0)) + 'px';
        hint.style.top = (sp.y - (fr.top || 0)) + 'px';
        hint.style.width = hint.style.height = (pr * 2) + 'px';
        hint.style.margin = (-pr) + 'px 0 0 ' + (-pr) + 'px';
      }
      hint.classList.toggle('ring', B.skillMode.shape === 'ring');
    } else if (hint) hint.remove();
    // 召唤位置标记圈（2026-08-24 用户：指定地面召唤——点击一处放一个小圆圈，代表将在此召唤；
    // 2026-09-02 多召唤统一引导：圈内序号 + 施法者到各落点的紫色虚线（与多目标法术逐发引导手感一致））
    stage.querySelectorAll('.summon-pick').forEach(el => el.remove());
    stage.querySelectorAll('.summon-line').forEach(el => el.remove());
    if (B.summonPicks && B.summonPicks.length && B.skillMode && core.currentActor) {
      const sl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      sl.setAttribute('class', 'summon-line');
      stage.appendChild(sl);
      const a2 = core.currentActor;
      sl.setAttribute('width', stage.offsetWidth || 800);
      sl.setAttribute('height', stage.offsetHeight || 500);
      sl.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;z-index:6;overflow:visible;';
      sl.innerHTML = B.summonPicks.map(p =>
        '<line x1="' + a2.x + '" y1="' + a2.y + '" x2="' + p.x + '" y2="' + p.y +
        '" stroke="#a78bfa" stroke-width="2" stroke-dasharray="6,4" />').join('');
    }
    (B.summonPicks || []).forEach((p, i) => {
      const el = document.createElement('div');
      el.className = 'summon-pick';
      el.style.left = p.x + 'px';
      el.style.top = p.y + 'px';
      const idx = document.createElement('span');
      idx.textContent = (i + 1);
      idx.style.cssText = 'display:flex;align-items:center;justify-content:center;width:100%;height:100%;' +
        'font-size:15px;font-weight:bold;color:var(--gold);text-shadow:0 0 4px #000;';
      el.appendChild(idx);
      stage.appendChild(el);
    });
  }

  function onStageClick(x, y, u, ev) {
    /* 2026-10-04：刚拖过视野（左键拖拽）就吞掉这次 click——否则"拖完手一松"会顺手走一步。 */
    if (typeof suppressStageClick !== 'undefined' && suppressStageClick) return;
    if (B.winner) return;
    if (B.skillMode) { tryCastSkill(u, x, y); return; }   // u 为 null = 空地落点（客机同款交互——mpExecSkill 包装最终执行）
    // 2026-09-05 云操控：移云模式（死云/焚云引动 ≤10 尺）——点地面定方向，不选单位
    if (B.cloudMove) {
      if (B.remote) mpBattleOp('cloud-move', { x, y });
      else steerCloud(B.sel, x, y);
      B.cloudMove = false;
      render();
      return;
    }
    if (u) { onTokenClick(u); return; }
    if (phase() !== R.TurnPhase.PlayerTurn || !B.sel) return;
    // 死亡/倒地单位禁止移动（2026-08-22 用户：丧尸死亡后还能点地移动）
    if (cur() !== B.sel || B.sel.isDead || B.sel.isDown) return;
    if (!canOperate(B.sel)) return;   // 2026-08-29 各控各的：非本方角色不可操作
    if (B.moving) return;   // 2026-09-01 移动动画播放中——忽略新点地（防并行动画）
    if (B.remote) { mpBattleOp('move', { x, y }); return; }   // 2026-08-29 客机：移动指令（等快照广播回渲染）
    B.inspect = null;   // 点空白收起调查
    /* 2026-10-02 用户第 10 项 B（够不到 → 先预览再确认）：旧行为是"一步不走、只在日志里写一行"
       （用户体感 = 点了没反应）。现在：第一次点**只提示差多少**（红路径 + 标签），
       在同一个点**再点一次**（或按住 Shift 点）才真的"走到最远"（走最远复用既有 partial 语义）。 */
    const path = computePath(B.sel, x, y);
    const pc = pathCostOf(B.sel, path, x, y);
    if (pc.cost > B.moves) {
      const oa = B.overAsk;
      const same = !!(oa && oa.id === B.sel.id && Math.abs(oa.x - x) <= CELL * 0.6 && Math.abs(oa.y - y) <= CELL * 0.6);
      if (!same && !(ev && ev.shiftKey)) {
        B.overAsk = { id: B.sel.id, x: x, y: y };
        updateMovePreview(x, y);
        return;   // 第一次：不动，先让玩家看清差多少
      }
      B.overAsk = null;
      clearPathHint();
      moveUnit(B.sel, x, y, { animate: true, partial: true });
      return;
    }
    B.overAsk = null;
    clearPathHint();
    moveUnit(B.sel, x, y, { animate: true });   // moveMode 下连续移动不退出；动画移动（先画线沿线播放）
  }
  /** 近战/借机统一触及距离（2026-09-01 用户：近战攻击与借机攻击范围须一致——5 尺 + 1 尺判定容差：
      差 1 尺内算够（原"还差 0 尺"但攻击被拒 + 离开"近战范围"不触发借机）） */
  /** 2026-09-07 触及判定回**纯圆心距**（用户拍板：皮肤间距口径把 Medium 上限推到 ~7.9 尺观感太远——回退 v0 语义）：
      两**圆心距** ≤ 触及基准即可命中（OpenDice 自由移动不套占据空间，头像不参与判定）。
      5 尺贴身默认按 MELEE_REACH（= 5 尺 + 1 尺判定容差，"差 1 尺内算够"惯例）；
      触及武器（5 < 触及 ≤ 10 尺，如气/土元素猛击 reach:10）按 N 尺纯圆心距；
      远程（> 10 尺）同口径。斜角贴脸（~65px ≈ 7 尺 > 6 尺）不再够到 = v0 行为，需走近直角格。 */
  function reachBound(feet) {
    const rf = feet || 5;
    return rf <= 5 ? MELEE_REACH : rf * PX_PER_FEET;
  }
  // （MELEE_GRACE 已上移——世界常量）
  /** 距离校验（尺 → 像素）：触及类（≤10 尺）圆心距 ≤ reachBound（+0.5 尺攻击容差）；远程按纯圆心距 */
  function inRange(u, t, rangeFeet) {
    const rf = rangeFeet || 5;
    if (rf <= 10) return Math.hypot(u.x - t.x, u.y - t.y) <= reachBound(rf) + MELEE_GRACE;
    return Math.hypot(u.x - t.x, u.y - t.y) <= rf * PX_PER_FEET;
  }
  /** 技能范围提示圈半径（格）：area = radius；unit 带豁免溅射（冰刃/棘雹术）= save.radius */
  function skillHintRadius(s) {
    if (!s) return 0;
    if (s.radius) return s.radius;
    if (s.save && s.save.radius) return s.save.radius;
    return 0;
  }
  /** 溅射圈跟随目标（2026-09-01 用户：范围"不跟随"——unit 目标溅射技能（冰刃/棘雹术）悬停单位时
      圈应以目标为中心而非鼠标地面点）：悬停到单位头像上返回该单位，否则 null（render 与 mousemove 共用） */
  function splashHoverTarget() {
    if (!B.skillMode || B.skillMode.target !== 'unit' || B.skillMode.shape === 'ring') return null;
    if (!skillHintRadius(B.skillMode) || B.hintX == null) return null;
    return pickAt(B.hintX, B.hintY)[0] || null;   // 悬停单位（pickAt 依头像圆拾取，与点选一致）
  }
  /** 单位施法等级（2026-09-02 戏法成长判定）：玩家 = 角色总等级（兼职也算——5e 按总等级）；
      怪物/敌 NPC = CR 折算（Combatant.level 对怪物恒为默认 1——须以 cr 为准） */
  function unitCastLevel(u) {
    if (!u) return 1;
    if (u.level && u.level > 1) return u.level;
    if (u.cr != null) {
      const cr = String(u.cr);
      const f = { '1/8': 0.125, '1/4': 0.25, '1/2': 0.5 }[cr];
      const v = f != null ? f : parseFloat(cr);
      if (v > 0) return v;
    }
    return u.level || 1;
  }
  function cantripTier(u) { const lv = unitCastLevel(u); return lv >= 17 ? 4 : lv >= 11 ? 3 : lv >= 5 ? 2 : 1; }
  /** 升环后的多目标数（视图层"选够自动释放/提示 N/M"用——核心 performSkill 内部才复制 upcast 增加
      multi，视图层判断须自行按升环环位折算，否则魔法飞弹升环仍按基础 3 发选——2026-08-24 用户）
      2026-09-02：魔能爆 = 戏法 tier 射线数（总等级 Lv5/11/17 → 2/3/4 道，基础 1）——数据层无 static multi */
  /* 2026-10-20 用户第 17 条（「邪术师魔能爆 2 级就能打两下？」）——
     **射线数必须由"施法者"决定，不能拿当前行动者顶替**：原来这里读 `cur()`，而 UI 只保证
     "点技能的是当前行动者"这一条弱假设；一旦 cur() 与技能拥有者不是同一人（客机镜像/演出/残留），
     射线数就会按别人（例如队里 9 级法师）算，低等级邪术师也会打出多发。
     ⇒ 显式传 caster（拿不到时才回退 cur()）。等级口径见 unitCastLevel：玩家 = 角色总等级，
       怪物/NPC = CR 折算；Lv5/11/17 → 2/3/4 道。 */
  function effMulti(s, ring, caster) {
    if (!s) return 0;
    if (s.id === 'eldritch-blast') return Math.max(1, cantripTier(caster || cur() || {}));
    if (!s.multi) return 0;
    if (!s.upcast || !ring || ring <= (s.level || 0)) return s.multi;
    return s.multi + (ring - s.level) * (s.upcast.perTarget || 0);
  }
  /** 2026-09-02 AI 多目标展开（魔法飞弹/灼热射线/魔能爆只打第 1 发根因修复）：
      按 multi/射线数把目标展开为结算条目（同目标可重复 = 每发独立攻击检定与伤害；目标不足循环补）；
      m≤1（单体/无多目标）保持原 [pick] 语义 */
  function aiCastTargets(u, sk, pick, pool) {
    if (!sk || !pick) return pick ? [pick] : [];
    const m = sk.id === 'eldritch-blast' ? Math.max(1, cantripTier(u)) : (sk.multi || 0);
    if (m <= 1) return [pick];
    const foes = (pool || []).filter(c => c && c.isAlive && !c.isDown);
    const src = foes.length ? foes : [pick];
    const out = [];
    for (let i = 0; i < m; i++) out.push(src[i % src.length]);
    return out;
  }
  /** 头像圆半径（按体型：Small 13 / Medium 17 / Large 23）——拾取/落点/范围相交判定用 */
  function tokenRadius(u) {
    // 头像半径随格距等比缩放（2026-09-15）：自适应缩小格距时若不缩，小格子里头像会互相挤压，
    // 且命中判定（圆相交）会相对放大 → 范围法术看起来"多打到人"
    const k = CELL / BASE_CELL;
    return (u.size === 'Small' ? 13 : u.size === 'Large' ? 23 : 17) * k;
  }
  /* 2026-10-11 真机（用户：「红龙只是一直在啃咬，没放过吐息，**但是充能完毕**」——那局开着 LLM 接管战斗）：
     范围动作（吐息/火球/锥形法术）的**方向·落点 + 命中名单**唯一真源 —— 本地 AI 与 LLM 决策执行共用这一份几何。
     ⚠ 旧口径在两处都硬要求「锥形/圆形里 **≥2 名敌人**」：
       ① 候选池（scheduleEnemyAct 的 areaOk）② **执行**（best.length >= 2 / inR.length >= 2）；
       上一版只放开了 ①，② 照样把"选了吐息"打回普攻 ⇒ **单人场依旧不吐息**（这就是改了却看不出效果的原因）。
     现在分层：**≥2 人 > 罩 1 人（尽量不罩友军）**，一个都罩不住才返回 null（调用方回落普攻）。
     `pool` = 希望打到的那些单位（敌方 AI 传站立玩家；AI 队友/召唤物传播它的敌人；治疗传友军）。 */
  function aimArea(u, sk, anchor, pool) {
    if (!u || !sk || sk.target !== 'area') return null;
    const sameSide = c => !!c.isPlayer === !!u.isPlayer;
    const cand = (pool || []).filter(c => c && c.isAlive && !c.isDown && !sameSide(c));
    /* 2026-10-13 真机 B1（用户：「锥形吐息吐到了其他龙，其他龙也要过鉴定受伤害」+「其他也检查一下」）：
       **命中名单 = 几何范围内的全体**（含友军），不再只留敌人。
       原来 `best = hits.filter(t => !sameSide(t))` ⇒ 玩家的第二条龙明明在锥里却**一点事都没有**；
       同一口径的 `inR` 也只留敌人。用户 2026-10-13 拍板 = **所有伤害型 AOE 一律误伤**
       （治疗类仍只对友方，见 tryCastSkill / castSkill 的 `if (sk.heal)`）。
       ⚠ **选向评分一字不改**（仍然 ps * 100 - al：优先罩敌人、同覆盖少罩友军）——改的只是"结算给谁"。 */
    const allIn = c => c && c !== u && c.isAlive && !c.isDown;
    if (sk.shape === 'cone') {
      const coneLen = (sk.cone && sk.cone.length) || 3;
      const coneW = (sk.cone && sk.cone.width) || coneLen;
      let best = [], bestAng = 0, bestScore = 0, bestFoes = 0;
      cand.forEach(c => {
        const ang = Math.atan2(c.y - u.y, c.x - u.x);
        const hits = R.CombatCore.hitCone(units(), u.x, u.y, u.x + Math.cos(ang), u.y + Math.sin(ang),
          coneLen, coneW, CELL, tokenRadius(u) * 0.5).filter(t => t !== u);
        const ps = hits.filter(t => !sameSide(t)).length;   // 想打到的
        const al = hits.filter(t => sameSide(t)).length;    // 会一并罩住的友军
        if (ps < 1) return;
        const score = ps * 100 - al;   // 人数优先、同覆盖少罩友军（≥2 人恒压过 1 人 ⇒ 多人场行为与旧版一致）
        if (score > bestScore) { bestScore = score; best = hits.slice(); bestAng = ang; bestFoes = ps; }
      });
      if (!best.length) return null;
      return { targets: best, foesHit: bestFoes,
        pos: { x: u.x + Math.cos(bestAng) * coneLen * CELL, y: u.y + Math.sin(bestAng) * coneLen * CELL } };
    }
    // 圆形/其他范围：圆心候选 = 想打到的人身上（优先"≥2 人且圈内无友军"），无则用 LLM/AI 选的锚点
    const rad = (sk.radius || 2) * CELL + 20;
    const blast = (x, y) => ({
      ps: cand.filter(c => Math.hypot(c.x - x, c.y - y) <= rad).length,
      al: (core.combatants || []).filter(c => c && c !== u && c.isAlive && !c.isDown && sameSide(c) &&
        Math.hypot(c.x - x, c.y - y) <= rad).length
    });
    const safe = cand.filter(c => { const b = blast(c.x, c.y); return b.ps >= 2 && b.al === 0; });
    const cen = safe.length ? safe[Math.floor(Math.random() * safe.length)] : (anchor || cand[0]);
    if (!cen) return null;
    /* 2026-10-13：圆心候选仍是敌人（选向不变），但**结算名单 = 圈内全体**（含友军）。 */
    const inR = (core.combatants || []).filter(c => allIn(c) && Math.hypot(c.x - cen.x, c.y - cen.y) <= rad);
    const foes = inR.filter(c => !sameSide(c)).length;
    if (!foes && !inR.length) return null;
    if (!foes) return null;   // 一个敌人都没罩到 ⇒ 不值得放（保持旧行为）
    return { targets: inR, foesHit: foes, pos: { x: cen.x, y: cen.y } };
  }
  /* 2026-10-13 用户第 38 条（真机：「多个单位叠在一起时（有尸体的情况），攻击鼠标会点不到单位」）：
     ① 尸体**不进拾取**（`u.isDead` 早退）——它们走右侧【地面】搜刮/死者交谈/复生那条路，
        不会跟活人抢点击（这条一直如此，现在有用例钉住）；
     ② **命中排序改成"离点击点近的在前"**：菜单第一项 = 你真正点到的那个，
        全等距离时才按先攻顺序（零随机、可断言）。原来只按 units() 顺序 ⇒ 叠放时"先攻靠前的"
        永远排第一，玩家点谁都得先看一眼菜单。 */
  /** 拾取：点击点与所有存活头像圆求交（0=空地，多=重叠需选择菜单）；
      banished（放逐移出战场）不可选中；死者复活（revive）施法时允许拾取死亡友方。 */
  function pickAt(x, y) {
    const reviveMode = B.skillMode && B.skillMode.revive;
    const hits = [];
    units().forEach((u, i) => {
      if (!B.remote && core.hasTag(u, 'banished')) return;   // 2026-08-29 客机远端：快照无 core
      if (u.isDead && !(reviveMode && u.isPlayer)) return;
      const d = Math.hypot(u.x - x, u.y - y);
      if (d <= tokenRadius(u)) hits.push({ u: u, d: d, i: i });
    });
    hits.sort((a, b) => (a.d - b.d) || (a.i - b.i));
    return hits.map(h => h.u);
  }
  function onTokenClick(u) {
    if (B.winner) return;
    if (B.skillMode) { tryCastSkill(u, u.x, u.y); return; }   // 客机同款交互（mpExecSkill 包装最终执行）
    /* 死亡单位不可选中/调查（2026-08-22 用户）。
       2026-10-13 用户第 38 条：这条同时保证**尸体不会抢活人的点击**——即使真机上有任何路径
       让点击落到尸体 token 上，也在这一行被挡住（尸体的一切交互走右侧【地面】，不靠点头像）。 */
    if (u.isDead) return;
    // 2026-09-11 用户：**去掉点敌人快捷攻击**（法师点单位想调查，结果冲上去近战）——点击单位统一 = 调查/查看；
    //   攻击走技能条（「近战攻击」/技能 → 点目标），该路径本来就吃 狂暴+2/重甲大师-3/神恩+1d4 等武器加成
    //   （旧快捷攻击走 performAttack 不带技能对象 → 这些加成不生效，两条路径结果不一致的问题随之消除）。
    //   借机攻击（移动触发自动链）与 AI 普攻（performAttack 兜底）不受影响；
    //   敌方护盾术卷轴自动反应已迁移到 tryCastSkill 的近战攻击分支。
    B.inspect = u;
    render();
  }

  /** 劣势地形判定：点在困难地形效果圈内（含 token 半径；起点/终点任一是即 ×2） */
  function onDiffTerrain(px, py, u) {
    return B.groundFx.some(fx => fx.tags.includes('difficult-terrain') &&
      Math.hypot(px - fx.x, py - fx.y) <= fx.radius * CELL + tokenRadius(u));
  }
  /** 冰面移动前豁免（2026-08-25 用户：移动**前**判定——试图在冰面上移动就豁免，失败倒伏且移动取消；
      此前移动到位后才检定——敌人可先走到冰面攻击位再倒伏，冰面失去威慑）。
      返回 false = 已滑倒（prone 效果已挂，调用方处理回合结束）；飞行/免疫倒伏（水/土/气元素）跳过。
      玩家 moveUnit 与 AI 直线接近共用 */
  /** 2026-08-31 随机障碍：像素点是否在障碍矩形内（obstacles 网格单位 {x,y,w,h}——矩形含边界） */
  function inObstacle(px, py) {
    const obs = (B.scene && B.scene.obstacles) || [];
    return obs.some(o => px >= o.x * CELL && px <= (o.x + o.w) * CELL && py >= o.y * CELL && py <= (o.y + o.h) * CELL);
  }
  /* ---------------- 2026-08-31 弹道视线 + 绕墙（用户三需求：LOS 拦截/魔法飞弹绕墙/移动绕墙插值） ---------------- */
  /** 障碍矩形像素化（{x,y,w,h} 像素） */
  function obstacleRects() {
    return (B.scene && B.scene.obstacles || []).map(o => ({ x: o.x * CELL, y: o.y * CELL, w: o.w * CELL, h: o.h * CELL }));
  }
  /** 线段-矩形相交（SLAB 法，闭区间）：移动段/弹道/LOS 共用——段中间穿过矩形也命中（不只查终点） */
  /* 2026-10-05（0-4 的第二层）：**边界属于"可走"一侧**。
     绕行路径贴着障碍角走时，会出现"沿着障碍边"的段（例如 (184,230)→(276,230) 正好压在矩形下边界上）——
     点/线在闭区间里算"在矩形内"，于是路径生成（hugCorners 用同一个函数判前后段通不通）说它能走，
     而 moveUnit 的逐步检查说它被挡 ⇒ 单位走到角点后**原地卡住**（真机 + 用例都抓到了）。
     ⇒ 判定矩形统一**内缩 0.01px**：贴着边=擦着走（放行），真穿进去（≥ 0.01px）照样拦。
       与上面"只在一点上擦到不算撞"同一条口径。 */
  const RECT_EPS = 0.01;
  function segHitsRect(x1, y1, x2, y2, r0) {
    const r = { x: r0.x + RECT_EPS, y: r0.y + RECT_EPS, w: Math.max(0, r0.w - 2 * RECT_EPS), h: Math.max(0, r0.h - 2 * RECT_EPS) };
    const dx = x2 - x1, dy = y2 - y1;
    /* 2026-10-05：退化成**一个点**（起终点重合）⇒ 按"点在矩形内（闭区间）"判，
       别让下面那条"擦角不算撞"的容差把"终点就在障碍里"也放过去。 */
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) {
      return x1 >= r.x && x1 <= r.x + r.w && y1 >= r.y && y1 <= r.y + r.h;
    }
    let tmin = 0, tmax = 1;
    for (const [d, q, lo, hi] of [[dx, x1, r.x, r.x + r.w], [dy, y1, r.y, r.y + r.h]]) {
      if (Math.abs(d) < 1e-9) { if (q < lo || q > hi) return false; continue; }
      let t1 = (lo - q) / d, t2 = (hi - q) / d;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) return false;
    }
    /* 2026-10-05 真机（0-4）：**只在一点上擦到**（tmin == tmax）不算撞墙 ——
       绕行虚线本来就是贴着障碍角画的（hugCorners 把转折点吸附到角点，前后两段都从那个角点出发/终止），
       原实现用闭区间，把这种"擦角"也判成阻挡 ⇒ 从角点迈出的**第一步**就报「前方被障碍物挡住」。
       真正的穿越是一段有长度的区间（格宽 46px / 段长 ⇒ 1e-2 量级），留 1e-6 余量足够区分。 */
    return (tmax - tmin) > 1e-6;
  }
  /** 圆与矩形是否相交（2026-10-20 用户第 16 条：强制位移要"和墙面相切"，不是只看圆心）。 */
  function circleHitsRect(cx, cy, r, rc) {
    const nx = Math.max(rc.x, Math.min(cx, rc.x + rc.w));
    const ny = Math.max(rc.y, Math.min(cy, rc.y + rc.h));
    return Math.hypot(cx - nx, cy - ny) < Math.max(0, r - 0.01);
  }
  /** 点到墙线段的距离（墙 = groundFx.wall 的 ax/ay→bx/by，粗细 width×CELL）。 */
  function distToSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }
  /** 强制位移的落点是否"站不住"：圆心在障碍/block 墙里、或头像圆与它们相交，都算撞。
      ⚠ **按圆判、不按圆心判**——用户原话「不是圆心，而是和墙面相切」。 */
  function displaceBlockedAt(t, px, py) {
    const r = tokenRadius(t);
    /* 边界按**地图格数**算（与出生点清洗同一把尺子）——不能用舞台可视尺寸：
       画面缩放/窗口大小一变，同一个位移就会被夹到不同的地方。 */
    const sc = B.scene || {};
    const W = (sc.gridWidth || 14) * CELL, H = (sc.gridHeight || 9) * CELL;
    if (px < r + 4 || py < r + 4 || px > W - r - 4 || py > H - r - 4) return true;
    if (obstacleRects().some(rc => circleHitsRect(px, py, r, rc))) return true;
    const tc = terrainCompiled(B.scene);
    if (tc) {
      const cx = px / CELL, cy = py / CELL, rr = r / CELL;
      if (OD.terrain.blockedAt(tc, cx, cy)) return true;
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        if (OD.terrain.blockedAt(tc, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr)) return true;
      }
    }
    if (B.groundFx.some(f => f.wall && f.block &&
      distToSeg(px, py, f.wall.ax, f.wall.ay, f.wall.bx, f.wall.by) < r + (f.wall.width || 1) * CELL / 2)) return true;
    if (B.units.some(o => o !== t && !o.isDead &&
      Math.hypot(o.x - px, o.y - py) < tokenRadius(o) + r)) return true;
    return false;
  }
  /** 把强制位移的终点夹到"墙外相切"处：从起点到终点二分，返回最远的合法落点。
      2026-10-20 用户第 16 条（真机：斥力魔爆/荆棘之鞭/雷鸣波把单位推进墙里）——
      原实现只按 25%/50%/75% 回退 4 次，既可能仍落在墙内（回退不够），也可能停在离墙老远。
      二分 24 次 = 亚像素精度，视觉上就是"贴着墙面停住"。 */
  function clampDisplacement(t, px, py) {
    /* ⚠ 只看终点是不够的：薄墙/一格障碍完全可以"终点在墙外、路径从中间穿过去"。
       强制位移必须沿**整条线段**扫，停在**第一次撞墙之前**（= 与墙面相切）。 */
    const dist = Math.hypot(px - t.x, py - t.y);
    if (dist < 0.5) return { x: px, y: py, clipped: false };
    const steps = Math.max(16, Math.min(400, Math.ceil(dist / 4)));   // 4px 采样
    let lastFree = 0, firstBad = -1;
    for (let i = 1; i <= steps; i++) {
      const m = i / steps;
      if (displaceBlockedAt(t, t.x + (px - t.x) * m, t.y + (py - t.y) * m)) { firstBad = m; break; }
      lastFree = m;
    }
    if (firstBad < 0) return { x: px, y: py, clipped: false };
    let lo = lastFree, hi = firstBad;
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2;
      if (displaceBlockedAt(t, t.x + (px - t.x) * m, t.y + (py - t.y) * m)) hi = m; else lo = m;
    }
    return { x: t.x + (px - t.x) * lo, y: t.y + (py - t.y) * lo, clipped: true };
  }
  /** 线段是否被任意障碍遮挡（LOS / 移动穿墙判定）。
      `pad`（像素）= "留出的余量"：只给**路线选择**用（见 computePath 的折线校验）——
      移动的最后一步判定一律 pad=0，否则贴着墙点的落点会被自己拦掉。 */
  function lineBlockedByObstacle(x1, y1, x2, y2, pad) {
    const p = pad || 0;
    if (obstacleRects().some(r => segHitsRect(x1, y1, x2, y2,
      p ? { x: r.x - p, y: r.y - p, w: r.w + 2 * p, h: r.h + 2 * p } : r))) return true;
    const tc = terrainCompiled(B.scene);
    /* 新地形只做精确线段判定；pad 是路线净空，仍由旧矩形负责（新形状暂不扩边）。 */
    return !!(tc && OD.terrain.segmentBlocked(tc, [x1 / CELL, y1 / CELL], [x2 / CELL, y2 / CELL]));
  }
  /** 弹道飞行判定（与 animateSkill 的飞弹/光束分支同标准）：unit 目标、非触击（>5 尺）、非治疗、
      非豁免闪光、非 autoHit（魔法飞弹——总能命中，LOS 豁免但绕墙飞） */
  function hasProjectile(s) {
    if (!s || s.target !== 'unit') return false;
    if (s.touchFx) return false;   // 2026-09-02 直接作用（冻寒之触/枯萎术：目标发光，无飞行物/LOS）
    if (s.autoHit) return false;
    if (s.heal || s.tempHp || s.tempHpDice) return false;
    if (s.summon || s.wall || s.teleport) return false;
    const range = s.range || (s.id.indexOf('throw') === 0 ? 20 + Math.max(0, OD.mod(cur() ? cur().str || 10 : 10)) * 5 : 5);
    if (range <= 5) return false;
    // 2026-08-31 用户⑤修：冰刃术（save.radius = 攻击检定 + 溅射豁免）**有弹道**——豁免排除只对纯豁免型
    // （眩晕/睡眠等闪光结算无飞行物）；beam 豁免少见但放行
    if (s.save && !s.beam && !s.save.radius) return false;
    return true;
  }
  /** 2026-10-06 真机⑨（用户：「测试·无视视线…弹道路径被障碍物遮挡——无法释放」）：
      MOD 法术勾了 `ignoreLineOfSight` ⇒ **每一处**弹道 LOS 闸门都必须放行。
      上一版只改了客机指令侧（mpExecRemoteSkill）——玩家本地这一刀（tryCastSkill）漏了
      ⇒ 真机照旧被拦（battle-flow「LOS 拦截」那条断言实测 2 过 / 1 红）。
      **以后新增 LOS 闸门一律走这里**（别再多写一处 hasProjectile + lineBlockedByObstacle）。 */
  /** 2026-10-20 用户第 10 条（真机：LLM 模式下 AI 投掷穿墙）——**墙也是一道视线遮挡**。
      原来所有 LOS 判据只查 `scene.obstacles`（石头/建筑），**法术墙（力场墙/冰墙/火墙）完全不在里面**
      ⇒ 隔着墙投掷/射箭/放法术全都放行。block 墙（力场墙/冰墙）按"全身掩护"拦下；
      非 block 墙（火墙）可以穿过（官方：火墙不阻挡视线），只造成穿越伤害。 */
  function wallBlocksLine(x1, y1, x2, y2) {
    return (B.groundFx || []).some(f => f.wall && f.block && R.CombatCore.crossWall(f, x1, y1, x2, y2));
  }
  /** 视线是否畅通（障碍 + block 墙）——AI 远程/投掷与玩家弹道共用这一份判据。 */
  function losClear(x1, y1, x2, y2) {
    return !lineBlockedByObstacle(x1, y1, x2, y2) && !wallBlocksLine(x1, y1, x2, y2);
  }
  function losBlocked(u, s, x, y) {
    return !!s && hasProjectile(s) && !s.ignoreLineOfSight && !losClear(u.x, u.y, x, y);
  }
  /** CR 字符串 → 数字（'1/4' → 0.25）：荒野形态按 CR 上限筛野兽用。 */
  function crNum(c) {
    const str = String(c == null ? '' : c).trim();
    const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(str);
    if (frac) return (+frac[1]) / (+frac[2]);
    const n = parseFloat(str);
    return isNaN(n) ? 0 : n;
  }
  /** 单位是否属于某个**生物类型**（中文名，如「不死生物」）——2026-10-06 真机⑥（负能量场光环的分支）
      与骸骨易位的「友方亡灵」门控共用。判据三级（都不命中才算"不是"）：
      ① 形态载荷改过的 `u.creatureType`（transform 会写）② 单位自带的 `creatureType/tags`
      ③ 用名字回查怪物库拿 tags（怪物/召唤物走这条）。 */
  function unitTypeMatch(u, name) {
    if (!u || !name) return false;
    const norm = String(name);
    const hit = t => String(t || '') === norm;
    if (hit(u.creatureType)) return true;
    if ((u.tags || []).some(hit)) return true;
    if ((u.types || []).some(hit)) return true;
    const mon = (u.name && OD.findMonster) ? OD.findMonster(u.name) : null;
    return !!(mon && (mon.tags || []).some(hit));
  }
  /** 2026-10-06 真机⑮（荒野形态）：可变形态列表 ——
      `beasts:true` ⇒ 按**德鲁伊等级的 CR 上限**从怪物库现筛（官方 L2 = 1/4、L4 = 1/2、L8 = 1）；
      MOD 的 `monsterId` ⇒ 作者点名的那些（数组则弹面板选）。 */
  function shapeshiftForms(sh, u) {
    if (sh && sh.beasts) {
      const lv = (u && u.level) || 1;
      const cap = lv >= 8 ? 1 : lv >= 4 ? 0.5 : 0.25;
      const noFly = lv < 8, noSwim = lv < 4;   // 官方 5e：L4 起可游、L8 起可飞（data.js 德鲁伊特性原文）
      const all = (OD.MONSTERS || []).filter(m => m && (m.tags || []).indexOf('野兽') >= 0 && crNum(m.cr) <= cap);
      const ids = new Set((OD.MONSTERS || []).map(m => m && m.id));
      const out = [];
      const seenKey = {};
      all.forEach(m => {
        if (String(m.desc || '').indexOf('召唤兽并入') >= 0) return;            // ① 召唤兽不是野兽形态（用户第 8 条）
        /* ③ 不能飞 / 不能游（掘穴同属水生/地下那一类限制）——2026-10-10 片 1：判据收口到
           `OD.hasMode()`（与战斗单位上的 `c.modes` 同一把尺子；原来直接读 `m.fly`，换个字段名就失效）。 */
        if (noFly && OD.hasMode(m, 'fly')) return;                              // ③ 不能飞
        if (noSwim && (OD.hasMode(m, 'swim') || OD.hasMode(m, 'burrow'))) return;   // ③ 不能游
        const bare = String(m.id).replace(/^familiar-/, '');
        if (bare !== m.id && ids.has(bare)) return;                             // ② 去重：只留图鉴那份
        const key = bare + '|' + (m.name || '');
        if (seenKey[key]) return;
        seenKey[key] = 1;
        out.push(m.id);
      });
      return out;
    }
    const ids = Array.isArray(sh && sh.monsterId) ? sh.monsterId : [(sh && sh.monsterId)];
    return ids.filter(Boolean);
  }
  /** 2026-10-09 用户第 12 条：**AI（或没挑形态的调用方）选一只野兽**——纯确定性，零随机。
      排序口径：① CR 高者优先（更强）② 伤害期望高者 ③ 攻击加值高 ④ id 字典序（保证可复现）。
      `bias` 用施法者 id 做一次稳定错位，免得同一场里几个德鲁伊 AI 清一色变同一只。 */
  function pickFormForAI(forms, caster) {
    const list = (forms || []).filter(Boolean);
    if (!list.length) return null;
    const info = id => {
      const m = (OD.findMonster && OD.findMonster(id)) || {};
      const dice = parseInt(String(m.damageDice || '1d6').replace(/^\d*d/, ''), 10) || 6;
      const cnt = parseInt(String(m.damageDice || '1d6').replace(/d.*$/, ''), 10) || 1;
      return { id, cr: crNum(m.cr), dps: cnt * (dice + 1) / 2 + (m.damageBonus || 0), hit: m.attackBonus || 0 };
    };
    const arr = list.map(info).sort((a, b) =>
      (b.cr - a.cr) || (b.dps - a.dps) || (b.hit - a.hit) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const bias = caster && caster.id ? String(caster.id).length % 3 : 0;   // 稳定错位（同一施法者恒定）
    return arr[Math.min(bias, arr.length - 1)].id;
  }

  /** 路径贴合障碍（用户：绕墙插值动画）：A* 格中心折线的转折点邻近障碍角点时吸附到角点（前后段不穿才采用） */
  function hugCorners(pathPts) {
    if (!pathPts || pathPts.length < 3) return pathPts;
    const rects = obstacleRects();
    const out = [pathPts[0]];
    for (let i = 1; i < pathPts.length - 1; i++) {
      const p = pathPts[i], a = pathPts[i - 1], c = pathPts[i + 1];
      // 转折点才吸附（前后同向（夹角 <90°）跳过）
      const sameDir = (a.x - p.x) * (c.x - p.x) + (a.y - p.y) * (c.y - p.y) > 0;
      let best = null, bestD = 1e9;
      if (!sameDir) {
        for (const r of rects) {
          for (const [cx, cy] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]) {
            const d = Math.hypot(p.x - cx, p.y - cy);
            if (d < bestD && d <= CELL * 0.8) { bestD = d; best = { x: cx, y: cy }; }
          }
        }
      }
      if (best && !lineBlockedByObstacle(a.x, a.y, best.x, best.y) && !lineBlockedByObstacle(best.x, best.y, c.x, c.y)) {
        out.push(best);   // 吸附后前后段不穿障碍 → 贴合角点（沿障碍边缘插值）
      } else out.push(p);
    }
    out.push(pathPts[pathPts.length - 1]);
    return out;
  }
  /** **绳拉平滑**（string-pulling，2026-10-03 用户第 22 项）：把 A* 的格心折线拉成尽量直的折线。
      贪心：从锚点 i 出发，找**最远**的 j 使 i→j 直线既不被障碍挡、也不穿过别的单位占格——
      中间的 j 全丢掉。首尾两点一律保留（首 = 真实起点，尾 = 真实终点/goal）。
      ⚠ 与 detourPath 的终点分支同口径：goal 段（真实落点可能不是格心）只查障碍、不查单位——
        终点被占时由 moveUnit 的「终点占据回退」处理，这里判死会让「点自己被队友挡住的格子」整条路径作废。
      ⚠ 一律保留首尾 ⇒ 既有的「路径首尾 = 真实起终点」契约不受影响。 */
  function smoothPath(pts, opts) {
    if (!pts || pts.length < 3) return pts;
    const unitsOpt = opts && opts.units;
    const self = opts && opts.self;
    const goal = opts && opts.goal;
    /* 2026-10-05（gr249）：绳拉的**障碍判据净空**（缺省 0 = 旧行为）。
       ⚠ 写死 0 会把 A* 刚绕出来的折线又"拉直"回那条**斜穿尖角**的直线——真机现象就是
         「尖角明明该绕，改完还是斜着连线」。所以由 detourPath 把它**实际用的那一档净空**传进来。 */
    const pad = (opts && opts.pad) || 0;
    const lastIdx = pts.length - 1;
    const sameCell = (a, b) => Math.round((a.x - CELL / 2) / CELL) === Math.round((b.x - CELL / 2) / CELL) &&
      Math.round((a.y - CELL / 2) / CELL) === Math.round((b.y - CELL / 2) / CELL);
    /** 这一段能不能直连（障碍必查；单位占格只在中间候选点上查——见上方 goal 说明） */
    const clear = (a, b, isGoalSeg) => {
      if (lineBlockedByObstacle(a.x, a.y, b.x, b.y, pad)) return false;
      if (!isGoalSeg && unitsOpt !== false && !sameCell(a, b)) {
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        const n = Math.max(1, Math.ceil(d / (CELL * 0.5)));
        for (let k = 1; k < n; k++) {
          const t = k / n, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
          if (cellBlockedAt(Math.round((x - CELL / 2) / CELL), Math.round((y - CELL / 2) / CELL), { units: true, self: self })) return false;
        }
      }
      return true;
    };
    const out = [pts[0]];
    let i = 0, guard = 0;
    while (i < lastIdx && guard++ < 400) {
      /* ⚠ 找到"能直连的最远点"就必须**停下**（`break`）——第一版写成 `while (j > i+1 && !clear(...)) j--`，
         于是"最远点本来就通"时循环会一路退到 j = i+1 ⇒ 任何直线路径都被抹成 2 个点（格心折线白生成）。
         2026-10-04 合并切片跑时被"途经点是格心"那条断言抓出来。 */
      let j = lastIdx;   // 先试最远的
      while (j > i + 1) { if (clear(pts[i], pts[j], j === lastIdx)) break; j--; }
        if (j === i + 1 && !clear(pts[i], pts[i + 1], (i + 1) === lastIdx)) j = i + 1;   // 相邻点直连（不查单位，保证不停滞）
      out.push(pts[j]);
      i = j;
    }
    if (out[out.length - 1] !== pts[lastIdx]) out.push(pts[lastIdx]);
    /* 保险：终点必须真等于调用方给的 goal（首尾契约） */
    if (goal) { const t = out[out.length - 1]; t.x = goal.x; t.y = goal.y; }
    return out;
  }
  /* ---------------- 2026-10-03 寻路收口（用户第 22 项：直线与绕弯共用一套） ----------------
     用户原话：「这里干脆优化一下，我看到你直接点选可以走到对应位置了，直接改：直线和绕弯共用一套寻路逻辑，
     但是依然允许格子内的小数量尺数移动」。
     做法两层：
       ① **阻挡判定只写一份**（cellBlockedAt）：障碍 / block 墙 / 边界 / 单位占格 ——
          detourPath、astarPath、reachableCells（浅绿可达格）全部改走它。
          原来三处各抄一遍（口径靠人肉同步），改一条就得记得改另两条。
       ② **绳拉平滑**（smoothPath）：A* 出来的是格心折线，绕弯时会走成锯齿（看着不像人走路）。
          平滑后 = 尽量直的折线 + 贴障碍角；直线本来就通时仍是 2 个点（起终点）——
          **终点永远是用户点的那个像素点**（不吸附格心），格子内的小距离照样能停。 */
  /** 格心像素坐标 */
  const cellCenterPx = (gx, gy) => ({ x: gx * CELL + CELL / 2, y: gy * CELL + CELL / 2 });
  /* W8-04：新地形（scene.terrain）才走编译结果；老场景完全走原矩形，行为不变。 */
  function hasTerrain(sc) { return !!(sc && Array.isArray(sc.terrain) && sc.terrain.length); }
  function terrainCompiled(sc) {
    if (!OD.terrain || !hasTerrain(sc)) return null;
    if (!B._terrain || B._terrain.scene !== sc) B._terrain = { scene: sc, c: OD.terrain.compile(sc) };
    return B._terrain.c;
  }
  /** 单元格是否**硬**阻挡：出界 / 障碍矩形 / 新地形 / block 墙（单位不算——终点候选与 astarPath 要用） */
  function cellHardBlocked(gx, gy, scene, pad) {
    const sc = scene || B.scene || {};
    const W = sc.gridWidth || 14, H = sc.gridHeight || 9;
    if (gx < 0 || gy < 0 || gx >= W || gy >= H) return true;
    const c = cellCenterPx(gx, gy);
    const pd = pad || 0;   // 2026-10-05：可选净空（A* 用它给障碍留余量——用户要的"阈值"）
    if (obstacleRects().some(r => c.x >= r.x - pd && c.x <= r.x + r.w + pd && c.y >= r.y - pd && c.y <= r.y + r.h + pd)) return true;
    const tc = terrainCompiled(sc);
    if (tc && OD.terrain.blockedAt(tc, gx + 0.5, gy + 0.5)) return true;
    if (B.groundFx.some(f => f.wall && f.block && R.CombatCore.crossWall(f, c.x - CELL / 2, c.y - CELL / 2, c.x + CELL / 2, c.y + CELL / 2))) return true;   // block 墙
    return false;
  }
  /** 单元格是否**不可走**（硬阻挡 + 单位占格）；opts.units === false 忽略单位（飞弹/绕行插值用），
      opts.self 排除自己（起点格被自己占 → 否则无路径、回退直线穿墙） */
  function cellBlockedAt(gx, gy, opts) {
    if (cellHardBlocked(gx, gy, opts && opts.scene, opts && opts.pad)) return true;
    if (opts && opts.units === false) return false;
    const c = cellCenterPx(gx, gy), self = opts && opts.self;
    /* 2026-10-13：占格余量收口到常量 CELL_OCCUPY_PAD（真机 A6：0.45 会把邻格的大怪判成占格 ⇒ A* 绕远）。
       2026-10-14：`opts.cost === true` ⇒ 返回**代价倍率**（1 / CELL_SOFT_COST / Infinity）供 A* 做软避让；
       缺省仍是布尔（既有调用方全部不变）。 */
    if (opts && opts.cost) return cellCostAt(gx, gy, opts);
    return B.units.some(o => o && !o.isDead && o !== self &&
      Math.hypot(o.x - c.x, o.y - c.y) < tokenRadius(o) + CELL_OCCUPY_PAD);
  }
  /** 软避让代价（2026-10-14 用户第 3 条）：硬圈内 ⇒ Infinity（不可走）；软圈内 ⇒ CELL_SOFT_COST；否则 1。
      ⚠ 只算**单位**——建筑永远走 cellHardBlocked 那一档（区别对待，用户点名要的）。 */
  function cellCostAt(gx, gy, opts) {
    if (cellHardBlocked(gx, gy, opts && opts.scene, opts && opts.pad)) return Infinity;
    if (opts && opts.units === false) return 1;
    const c = cellCenterPx(gx, gy), self = opts && opts.self;
    let cost = 1;
    const skip = opts && opts.skip;
    for (let i = 0; i < B.units.length; i++) {
      const o = B.units[i];
      if (!o || o.isDead || o === self || o === skip) continue;
      const d = Math.hypot(o.x - c.x, o.y - c.y);
      if (d < tokenRadius(o) + CELL_OCCUPY_PAD) return Infinity;      // 硬圈：这格真的走不了
      if (d < tokenRadius(o) + CELL_SOFT_PAD) cost = CELL_SOFT_COST;  // 软圈：能过，但宁可绕
    }
    return cost;
  }
  /** 绕行路径：起点→终点直线被障碍挡 → A* 网格绕行点序列（像素，首尾 = 真实起终点，中间**绳拉平滑**）；
      直线未被挡 → null（调用方直飞/直走）；opts.units=false 时忽略单位占格（飞弹穿过单位）。
      2026-09-01 重构（用户：依旧不绕墙——目标格恰是障碍格时 astarBetween 找不到终点 → null → 回退直线被拦）：
      hard（障碍/墙/边界）与单位分层；终点候选 1→2 格环（不查单位）——目标格=障碍格也有绕行路径，末段直线由线段检查兜底 */
  function detourPath(x1, y1, x2, y2, opts) {
    /* 2026-10-05：`force` = 直线虽然通，但**格心折线**切了尖角（见 computePath）⇒ 照样要 A* 绕。
       其它调用方（飞弹绕墙/终点候选）保持原语义：直线通就返回 null。 */
    if (!(opts && opts.force) && !lineBlockedByObstacle(x1, y1, x2, y2)) return null;
    const sc = B.scene || {};
    const W = sc.gridWidth || 14, H = sc.gridHeight || 9;
    const gx = v => Math.round((v - CELL / 2) / CELL), gy = v => Math.round((v - CELL / 2) / CELL);
    const hard = (x, y) => cellHardBlocked(x, y, sc);
    /* 2026-10-05（gr249）用户拍板：「这个阈值直接做一个固定值，大概 3~4 尺」。
       净空（= Unity NavMeshObstacle 的 agent 半径口径）**逐级放宽**：先按最宽的一档找路，
       找不到就降一档，最后退到 0。开阔图 ⇒ 路线离墙留一条缝；1 格宽的缝 / 窄走廊 ⇒ 自动退档，
       照样过得去（A* 的"斜穿尖角禁"与净空无关：退到 0 也不会切角，只是贴着墙走）。 */
    const padWant = (opts && opts.pad) || 0;
    const pads = padWant > 0 ? [padWant, Math.min(padWant, 1.5 * PX_PER_FEET), 0] : [0];
    const sx = gx(x1), sy = gy(y1), tx = gx(x2), ty = gy(y2);
    if (hard(sx, sy)) return null;   // 起点在障碍里（正常不会——移动被拦）
    const cands = [];
    for (let r = 1; r <= 2 && !cands.length; r++)   // 终点 1 格环优先，无可达 → 2 格环（不查单位）
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const cx = tx + dx, cy = ty + dy;
        if (!hard(cx, cy)) cands.push({ x: cx, y: cy });
      }
    if (!cands.length) return null;
    /* 候选打分 = **实际要走的总长**（A* 折线长 + 候选格到真实落点那一段）——
       不能只看节点数最少：1/2 格环里等长的候选谁先被遍历谁赢，会挑到**越过目标再折回来**的那条
       （虚线凭空多一个钩，移动消耗也多算一格 46px ≈ 5 尺）。 */
    const plen = arr => arr.reduce((s, q, i) => i ? s + Math.hypot(q.x - arr[i - 1].x, q.y - arr[i - 1].y) : 0, 0);
    let best = null, usedPad = 0, bestScore = Infinity;
    for (const pd of pads) {
      const blocked = (x, y) => cellBlockedAt(x, y, { units: opts && opts.units, self: opts && opts.self, scene: sc, pad: pd });
      /* 2026-10-14（用户第 3 条）：软避让代价——与 blocked 同一套 opts（含 pad），
         单位在软圈内 ⇒ 这条路代价高一点（A* 自然会挑从缝里过的那条）。 */
      const costAt = (x, y) => cellCostAt(x, y, { units: opts && opts.units, self: opts && opts.self, scene: sc, pad: pd });
      for (const c of cands) {
        /* 2026-10-05（gr249）真机「拐角依旧误判」的**真根因**：候选环里可能就有**起点格自己**
           （起点与终点相邻/相隔一格时必然如此——正是用户说的"障碍物一角、分别垂直于两条边的两个格子之间"）。
           A* 从起点走到起点 = 1 个点的退化路径，而"取最短"这条判据让它**一路胜出**
           ⇒ 下面 best.length < 2 成立 ⇒ detourPath **恒返回 null** ⇒ computePath 的
           "折线切了尖角 → 强制 A* 绕" 分支永远拿不到绕行结果，只好把那条**斜穿尖角**的折线原样返回
           —— 用户看到的"虚线直接斜着连线、尖角被阻塞"就是这个。
           ⇒ 起点格不再作为候选；并给 A* 结果加 length >= 2 的护栏（任何退化结果都不算数）。 */
        if (c.x === sx && c.y === sy) continue;
        const p = astarBetween(W, H, sx, sy, c.x, c.y, blocked, costAt);
        if (!p || p.length < 2) continue;
        const cd = Math.hypot(c.x * CELL + CELL / 2 - x2, c.y * CELL + CELL / 2 - y2);
        const score = plen(p) + cd;   // 折线长 + 末段（候选格心 → 真实落点）
        if (score < bestScore - 1e-9) { best = p; bestScore = score; }
      }
      if (best) { usedPad = pd; break; }   // 这一档找到路了就不再放宽
    }
    if (!best || best.length < 2) return null;
    best[0].x = x1; best[0].y = y1;   // 首点替换为真实起点
    best.push({ x: x2, y: y2 });   // 2026-09-01 修：终点**追加**而非替换——候选格中心是绕行转折点，替换后上一段直线飞向终点会穿障碍
    /* ⚠ 平滑必须带上**实际用的那一档净空**，否则绳拉会把刚绕出来的折线拉回"斜穿尖角"的直线 */
    const out2 = smoothPath(hugCorners(best), { units: opts && opts.units, self: opts && opts.self, goal: { x: x2, y: y2 }, pad: usedPad });
    /* 相邻重复点（候选格心恰好 = 真实落点时会出）→ 去掉，免得虚线上出现一个原地折返的点 */
    return out2.filter((q, i) => !i || Math.hypot(q.x - out2[i - 1].x, q.y - out2[i - 1].y) > 0.01);
  }
  /** 目标点修正（2026-09-01 用户：点到障碍物内部 → 拉出到最近边缘 + 移动单位头像圆半径——防目标点过度贴墙） */
  function clampTargetToFree(x, y, u) {
    const r = tokenRadius(u);
    for (const rc of obstacleRects()) {
      if (x < rc.x || x > rc.x + rc.w || y < rc.y || y > rc.y + rc.h) continue;
      const dx1 = x - rc.x, dx2 = rc.x + rc.w - x, dy1 = y - rc.y, dy2 = rc.y + rc.h - y;
      const m = Math.min(dx1, dx2, dy1, dy2);
      if (m === dx1) return { x: rc.x - r, y };
      if (m === dx2) return { x: rc.x + rc.w + r, y };
      if (m === dy1) return { x, y: rc.y - r };
      return { x, y: rc.y + rc.h + r };
    }
    return { x, y };
  }
  /** 完整移动路径（2026-09-01 用户拍板：点地移动 = 先算起点→目标完整路径）：目标修正（障碍内→边缘+半径）→
      直线被挡走 A* 绕行 → 返回像素点序列（首点=起点）；直线通 → [起点, 目标] */
  /* 2026-10-05（gr249）用户拍板：「这个阈值我们直接做一个固定值，大概 3~4 尺就可以——
     能让 A* 判定要先拐弯，而不是直线过去结果被阻塞」（= Unity NavMeshObstacle 那圈
     「障碍物周边非寻路」阈值 / agent 半径的口径）。
     ⚠ 实测：**3~4 尺在本网格上会给不出手**——一格 46px、格心离墙 23px，净空一旦 > 23px（= 2.5 尺），
       紧贴障碍的那一整排格子全部变成"不可走"：① 一次尖角拐弯（下格→右格，直线 65px）会被绕成
       **341px 的大圈**；② 1 格宽（46px）的缝直接被判死，绕到 598px。
     ⇒ 取**半格线以下的最大值 2.4 尺（≈22px）**：尖角照样必须绕（这正是用户要的那条），
       而拐弯仍是"贴着角转一下"（65px，与最短线等长），窄缝照常通过。数值只有这一处。
     ⚠ 净空在 `detourPath` 里还会**逐级放宽**（2.4 尺 → 1.5 尺 → 0）——那是窄图的保险，
       不是"越大越好"的许可：A* 找不到路才退档，**找得到但绕一大圈时不会自动退档**。 */
  const CLEAR_PX = 2.4 * PX_PER_FEET;
  function computePath(u, x, y) {
    const p = clampTargetToFree(x, y, u);
    const detour = detourPath(u.x, u.y, p.x, p.y, { units: true, self: u, pad: CLEAR_PX });
    if (detour) { const t = detour[detour.length - 1]; t.x = p.x; t.y = p.y; return detour; }
    /* 2026-10-04 用户（真机二轮·寻路）：**直线也要沿格子走**——
       「之前不是要去障碍物后面时，线路会按照格子顺序显示连线虚线嘛，这个功能我觉得很好，
         是要一起用在直线情况的：直线现在是直直的一条虚线，我希望虚线也能依托格子走」。
       ⇒ 直线可达时也生成一条**格心折线**（Bresenham 逐格步进）作为路线；
         但它只是**路线形状**：移动消耗仍按真实直线距离算（见 pathCostOf 的 _open），
         所以"明明直线最近却要绕格子多花行动力"不会发生。 */
    /* ⚠ **不要**在这里做绳拉平滑：绳拉的定义就是"把直线可达的中间点全删掉"，
       而用户要的正是"直线也要依托格子走"——两者天然打架（2026-10-04 第一版就是这么把格心折线拉回 2 个点的，
       被"途经点是格心"那条断言当场抓出来）。
       ⇒ 直线段：格心折线**原样保留**（拐角不抹平，虚线才依托格子）；
         绕行段：仍走 detourPath 的绳拉（那段目标是"别贴着格子走锯齿"，不是"依托格子"）。 */
    const grid = cellPathPoints(u.x, u.y, p.x, p.y);
    const out = [{ x: u.x, y: u.y }]
      .concat(grid.map(c => ({ x: c.x * CELL + CELL / 2, y: c.y * CELL + CELL / 2 })), [{ x: p.x, y: p.y }]);
    /* 2026-10-05 用户（真机）：「拐角依旧误判——虚线直接斜着连线，A* 觉得走得过去，实际尖角那里有遮挡被阻塞」。
       根因一：**直线通 ≠ 格心折线通**。两个对角相邻的格心之间那条斜线正好压在障碍角点上，
       于是"直线可达"分支画出一条一步都走不动的虚线。
       ⇒ 折线**逐段验一遍**（留 `CLEAR_PX` 净空：贴着角走虽然合法，但观感很差，也容易被半步误差卡住）；
          有段不合格就用 force 走 A*（A* 本来就禁止斜穿尖角，见 astarBetween 的那条规则）。
       根因二（`gr249` 补，**这才是"改了还是斜着连线"的原因**）：force 走 A* 的这条分支对**短移动**
       （起终点相隔 ≤2 格——正是"尖角对角那两格"）恒返回 null（见 detourPath 里候选环那段注释），
       于是兜底回上面那条折线。两条一起修，尖角才真的会绕。 */
    let bad = false;
    for (let i = 1; i < out.length; i++) {
      if (lineBlockedByObstacle(out[i - 1].x, out[i - 1].y, out[i].x, out[i].y, CLEAR_PX)) { bad = true; break; }
    }
    if (bad) {
      const d2 = detourPath(u.x, u.y, p.x, p.y, { units: true, self: u, force: true, pad: CLEAR_PX });
      if (d2 && d2.length >= 2) { const t2 = d2[d2.length - 1]; t2.x = p.x; t2.y = p.y; return d2; }
    }
    out._open = true;
    return out;
  }
  /** 两个像素点之间的**逐格路线**（Bresenham 式步进，2026-10-04）：返回途经格的 {x,y}（不含起点格，含终点格）。
      用途只有一个——让"虚线依托格子走"；消耗与判定仍走真实几何。 */
  function cellPathPoints(x1, y1, x2, y2) {
    const gx = v => Math.round((v - CELL / 2) / CELL), gy = v => Math.round((v - CELL / 2) / CELL);
    let cx = gx(x1), cy = gy(y1);
    const tx = gx(x2), ty = gy(y2);
    const out = [];
    /* 每两格一个途经点（用户看的是"依托格子的连线"，不需要逐格打点——但**拐角不能跳**，
       否则线会斜切过格子）。实现 = 先斜走 min(|dx|,|dy|) 格，再直线走剩下的（L 形拐角天然保留）。 */
    const dx = tx - cx, dy = ty - cy;
    const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
    const nDiag = Math.min(Math.abs(dx), Math.abs(dy));
    for (let i = 0; i < nDiag; i++) { cx += sx; cy += sy; out.push({ x: cx, y: cy }); }
    const restX = tx - cx;
    for (let i = 0; i < Math.abs(restX); i++) { cx += restX > 0 ? 1 : -1; out.push({ x: cx, y: cy }); }
    const restY = ty - cy;
    for (let i = 0; i < Math.abs(restY); i++) { cy += restY > 0 ? 1 : -1; out.push({ x: cx, y: cy }); }
    return out;
  }
  /** 2026-10-02 用户第 10 项（A/B/C）：**路径消耗的唯一算法**——真正移动（moveUnit）与悬停预览共用一处，
      免得两处各算一遍再漂（本项目历史教训：手抄公式漂了会量出假数据）。 */
  function pathCostOf(u, path, x, y) {
    /* ⚠ 2026-10-05 真机（0-5）：「客机没有虚线」——根因就在这一行：客机**没有 CombatCore**（core 为 null），
       `core.hasTag` 直接在 mousemove 里抛异常 ⇒ `updateMovePreview` 半路中断，虚线永远画不出来
       （浅绿可达格没事，因为 reachableCells 早就补过同款守卫）。
       ⇒ 与那边同口径：没有 core 就读快照单位上的 `u.fly`。 */
    const flies = core ? core.hasTag(u, 'fly') : !!u.fly;
    const mult = (flies ? false : onDiffTerrain(u.x, u.y, u) || onDiffTerrain(x, y, u)) ? 2 : 1;   // 起点或终点在劣势地形 → ×2
    /* 2026-10-04 用户（真机二轮·寻路）：「直线也依托格子，距离是不是会模糊？明明直线最近，
       但是非要依托格子反而会浪费行动距离，你怎么看？」
       ⇒ 我的口径：**路线形状走格子，消耗按真实几何算**。
          · `_open`（直线可达）⇒ 花**起点到目标的直线距离**（格子折线只是显示形状，不多花一尺）；
          · 绕行（被障碍挡住）⇒ 花**绕行路径的实际长度**（绕路本来就该多花——5e 也是这么算的）。
       `only` 给 moveUnit 用：沿折线逐段走时，每一段的"真正代价"按比例摊（只算直线那部分，不把折线的绕行算进去）。 */
    const straight = Math.hypot(x - u.x, y - u.y) / PX_PER_FEET * mult;
    const walked = path.reduce((s, p, i) => i ? s + Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y) : s, 0) / PX_PER_FEET * mult;
    const open = !!(path && path._open);
    /* ⚠ 不能"只收直线钱"（第一版这么写）：那样 `cost` 会比实际要走的路短，
       预算是按 `cost` 封顶的 ⇒ 单位**走不到终点就停下**（用户点一下却没到位，比多花一尺糟糕得多）。
       正确口径 = **取小者**：直线可达时最终就按直线距离结算（格子折线不额外收钱），
       但它足够支撑走完全程（折线与直线长度差得极少，`Math.min` 顶多抹掉那点零头）。 */
    return { cost: Math.min(walked, straight), mult: mult, straight: straight, walked: walked, open: open };
  }
  /** 2026-10-05 测试缝：在"**客机没有 CombatCore**"的前提下跑一段代码（core 临时置 null，跑完还原）。
      真机上 core 只在房主侧存在（客机不建 CombatCore）；Node 测试里它一直有 ⇒ "客机分支"本来验不到 ——
      0-5「客机悬停没有虚线」就是这么漏的（pathCostOf 里一句 core.hasTag 抛异常，整条预览链中断）。 */
  function withNoCore(fn) {
    const saved = core;
    core = null;
    try { return fn(); } finally { core = saved; }
  }
  /** 路径画线（SVG polyline 虚线——玩家移动可见要走的路）；AI/召唤物不画（每回合闪）。
      2026-10-02 加可选 stroke：悬停预览里"走得过去"白、"走不过去"红（用户第 10 项 A/B）。 */
  function drawPathLine(pts, stroke) {
    const stage = document.getElementById('battleStage');
    if (!stage) return;
    let pl = stage.querySelector('.path-line');
    if (!pl) {
      pl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      pl.setAttribute('class', 'path-line');
      stage.appendChild(pl);
    }
    pl.setAttribute('width', stage.offsetWidth || 800);
    pl.setAttribute('height', stage.offsetHeight || 500);
    pl.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;z-index:5;overflow:visible;';
    pl.innerHTML = '<polyline points="' + pts.map(p => p.x + ',' + p.y).join(' ') +
      '" fill="none" stroke="' + (stroke || 'rgba(255,236,170,.95)') + '" stroke-width="2.5" stroke-dasharray="7,5" stroke-linecap="round" />';
    /* 2026-10-04：默认色从"半透明白"改成**暖金**并加粗——原来那条线在深色地板上几乎看不见，
       玩家根本没法判断"我是不是按线走的"（用户反馈的手感问题有一半来自这里）。 */
    pl._pts = pts.map(p => ({ x: p.x, y: p.y }));   // 测试缝：留下的轨迹点（断言"走的就是这条线"用）
  }
  function clearPathLine() {
    const stage = document.getElementById('battleStage');
    if (stage) stage.querySelectorAll('.path-line').forEach(el => el.remove());
  }
  /* ---------------- 2026-10-02 用户第 10 项：寻路手感 A/B/C ----------------
     用户原话：「寻路系统还是需要优化，手感方面」，选定做 A（悬停即预览）B（够不到先预览再确认）C（可达范围）。 */
  /** A：悬停时的"要花多少 / 还剩多少"标签（跟着鼠标落点） */
  function drawPathHint(x, y, html) {
    const stage = document.getElementById('battleStage');
    if (!stage) return;
    let h = stage.querySelector('.path-hint');
    if (!h) { h = document.createElement('div'); h.className = 'path-hint'; stage.appendChild(h); }
    h.innerHTML = html;
    h.style.left = x + 'px';
    h.style.top = y + 'px';
  }
  function clearPathHint() {
    const stage = document.getElementById('battleStage');
    if (stage) stage.querySelectorAll('.path-hint').forEach(el => el.remove());
  }
  /** A/B：此刻能不能预览移动（本方玩家回合、非客机镜像、不在动画里、没有技能/移云/拾取菜单） */
  function canPreviewMove() {
    /* 2026-10-03 用户第 7 项（「客机寻路方面和主机不一样，这个不行，必须同步」）：
       **客机也开预览**（原来这里一句 `B.remote` 直接把客机的悬停预览/可达范围全关掉了）。
       能这么做的前提是 ① 格距已是纯函数（两端恒等，见 fitCell）② 客机渲染的就是房主快照
       （scene/units/groundFx/moves 全是房主的）⇒ 本地算出来的路径与房主真正执行的完全一致。
       客机点地仍然只发指令（onStageClick 的 `B.remote` 分支），**本地不改坐标**——权威仍在房主。 */
    if (B.winner || B.moving || B.skillMode || B.cloudMove || B.pick) return false;
    if (phase() !== R.TurnPhase.PlayerTurn) return false;
    const u = cur();
    return !!(u && u.isPlayer && !u.isDead && !u.isDown && canOperate(u));
  }
  /** A（悬停即预览）：虚线路径 + 消耗/剩余；超出移动力 → 红路径 + "再点一次走到最远"（B 的提示） */
  let lastPreviewAt = { x: -999, y: -999 };
  let lastPreviewPos = null;   // 上一帧预览的"单位位置+落点+预算"签名（缓存是否仍成立）
  function updateMovePreview(px, py) {
    /* 2026-10-04 用户（真机二轮·寻路）：「虽然 A* 寻路的虚线路径正常显示，但是头像真正移动的时候，
       不是按照虚线轨迹插值移动的，而是"模仿轨迹"、或者说移动的和虚线指示的不一样，这个是影响手感最大的问题。」
       ⇒ 两个真问题：① 动画期间鼠标一动就走这个早退分支，把**正在引导移动的虚线**擦掉了 ——
         玩家只能凭记忆对齐，观感立刻就变成"它好像没按线走"。移动播放中**保留**这条线（`moveUnit` 自己在结束时清）。
          ② 行走的路径与悬停预览的路径现在**同一份数据**（computePath 的格子折线，见该函数注释）。 */
    if (B.moving) { clearPathHint(); return; }   // 动画中：保住引导线，只收掉"花多少"标签
    if (!canPreviewMove()) { clearPathLine(); clearPathHint(); paintMoveWarn(null); lastPreviewAt = { x: -999, y: -999 }; return; }
    /* 鼠标给的已经是**世界坐标**（`pos = worldOf(clientX, clientY)`，见 renderField 的 pos 注释） */
    const wx = px, wy = py;
    const u = cur();
    /* ⚠ 缓存签名必须带**单位位置 + 落点 + 预算**：只按鼠标位移会漏
       "移开 → 单位走一步 → 移回同一点"——缓存里的旧路径/旧消耗会继续用，
       头像上的"移动力不足"提醒也就擦不掉（2026-10-04 被断言抓到：need 还是上一帧的 67）。 */
    const sig = u.x + ',' + u.y + ',' + Math.round(B.moves * 10) + ',' + Math.round(wx) + ',' + Math.round(wy);
    if (lastPreviewPos === sig) {
      if (B.mvWarn) { clearPathLine(); clearPathHint(); B.mvWarn = null; paintMoveWarn(null); }
      return;
    }
    lastPreviewPos = sig;
    lastPreviewAt = { x: px, y: py };
    const path = computePath(u, wx, wy);
    const pc = pathCostOf(u, path, wx, wy);
    const over = pc.cost > B.moves;
    const left = Math.max(0, Math.floor(B.moves));
    /* 用户第 20 项：够不到 ⇒ 直接在**头像**上标出来（比日志醒目，也不会刷屏） */
    if (over) { B.mvWarn = { id: u.id, need: Math.ceil(pc.cost), left: left, x: wx, y: wy }; paintMoveWarn(u.id, Math.ceil(pc.cost), left); }
    else { B.mvWarn = null; paintMoveWarn(null); }
    drawPathLine(path, over ? 'rgba(224,86,74,.9)' : 'rgba(255,255,255,.55)');
    drawPathHint(wx, wy, over
      ? '<b>⚠ 需要 ' + Math.ceil(pc.cost) + ' 尺</b> · 只剩 ' + left + (pc.mult > 1 ? '（劣地 ×2）' : '') + '<br>再点一次 = 走到最远'
      : '🚶 ' + Math.ceil(pc.cost) + ' 尺 · 剩 ' + left + (pc.mult > 1 ? '（劣地 ×2）' : ''));
  }
  /** C（可达范围）：Dijkstra 走格子（8 向）——阻挡口径与 detourPath **完全一致**（障碍 / block 墙 / 单位 / 出界），
      每步消耗 = 格心距离（5 或 7.07 尺）× 劣势地形 ×2。⚠ 这是**近似**（真实移动是自由直线 + A* 绕行），
      只用来看"大概能到哪"，不作为判据；缓存键 = 自己位置 + 剩余移动力 + 场上单位/地形签名。 */
  let rangeCache = null;
  function reachableCells(u) {
    if (!u) return [];   // 2026-10-03 用户第 7 项：客机也画可达范围（数据全来自房主快照）
    const sc = B.scene || {};
    const W = sc.gridWidth || 14, Ht = sc.gridHeight || 9;
    const sig = B.units.map(o => Math.round(o.x) + ',' + Math.round(o.y) + (o.isDead ? 'd' : '')).join(';') +
      '|' + B.groundFx.length + '|' + B.groundFx.map(f => f.wall ? 'w' : 'g').join('');
    const key = [u.id, Math.round(u.x), Math.round(u.y), Math.floor(B.moves), sig].join('#');
    if (rangeCache && rangeCache.key === key) return rangeCache.cells;
    /* 2026-10-03 用户第 22 项：阻挡口径收口到 cellHardBlocked / cellBlockedAt（与 detourPath 同一份） */
    const hard = (x, y) => cellHardBlocked(x, y, sc);
    const blocked = (x, y) => cellBlockedAt(x, y, { units: true, self: u, scene: sc });
    const sx = Math.round((u.x - CELL / 2) / CELL), sy = Math.round((u.y - CELL / 2) / CELL);
    const cells = [];
    if (!hard(sx, sy)) {
      const best = {};
      best[sx + ',' + sy] = 0;
      const pq = [{ x: sx, y: sy, d: 0 }];
      while (pq.length) {
        pq.sort((a, b) => a.d - b.d);
        const p = pq.shift();
        if (p.d > best[p.x + ',' + p.y]) continue;
        /* ⚠ 客机没有 CombatCore（`core` 为 null）——飞行的判据在快照单位上（`u.fly`）。
           2026-10-03 客机开可达范围时补的这条守卫：原来只在房主侧跑，`core.hasTag` 不会为空。 */
        const flies = core ? core.hasTag(u, 'fly') : !!u.fly;
        const mul = (flies ? false : onDiffTerrain(p.x * CELL + CELL / 2, p.y * CELL + CELL / 2, u)) ? 2 : 1;
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          if (!dx && !dy) continue;
          const nx = p.x + dx, ny = p.y + dy;
          if (blocked(nx, ny)) continue;
          if (dx && dy && (blocked(p.x, ny) || blocked(nx, p.y))) continue;   // 斜穿墙角：两个正交邻居都要空
          const nd = p.d + (dx && dy ? 7.0710678 : 5) * mul;
          if (nd > B.moves + 0.01) continue;
          const k = nx + ',' + ny;
          if (best[k] != null && best[k] <= nd) continue;
          best[k] = nd;
          pq.push({ x: nx, y: ny, d: nd });
        }
      }
      Object.keys(best).forEach(k => {
        const xy = k.split(','), x = +xy[0], y = +xy[1];
        if (x === sx && y === sy) return;
        cells.push({ x: x, y: y, d: best[k] });
      });
    }
    rangeCache = { key: key, cells: cells };
    return cells;
  }
  function iceCheckBeforeMove(u, nx, ny) {
    const ice = !core.hasTag(u, 'fly') && !u.proneImmune &&
      B.groundFx.find(fx => fx.prone && Math.hypot(fx.x - nx, fx.y - ny) <= fx.radius * CELL + tokenRadius(u));
    if (!ice) return true;
    const roll = d20() + OD.mod(u.dex || 10);
    if (roll < ice.save.dc) {
      log(u.name + ' 试图踏上冰面滑倒！豁免 ' + roll + ' < DC ' + ice.save.dc + ' → 倒伏，回合结束（未能移动）');
      core.addEffect(u, { id: 'prone', name: '倒伏', tags: ['prone', 'atk-dis', 'tgt-adv'], duration: 1 });
      return false;
    }
    log(u.name + ' 冰面豁免成功（' + roll + ' ≥ DC ' + ice.save.dc + '），继续移动');
    return true;
  }
  /* ---------------- 2026-10-04 用户第 2 项：**分段匀速走线**（Dotween 口径） ----------------
     用户原话：「每个转折点都应该被记作一个节点，插值应该分段：起点→转折1 DoMove OnFinished⇒
     转折1→转折2 OnFinished⇒……移动到对应位置后再继续下一步，分段、平滑移动，
     但确保时间和总距离线性正比。」
     ⇒ 不用 CSS 补间（那是"每段固定时长"，远近距离速度差巨大），改 rAF 逐帧推进：
       · 速度恒为 `WALK_PX_PER_SEC`（世界像素/秒）⇒ **总时长 ∝ 总距离**；
       · 到节点**吸附落点**再走下一段（不会"抄近路"把折线走圆）；
       · 每帧写 token 位置 + `render()`（位置即真值，缩放/适配都不会有过渡漂移）。 */
  const WALK_PX_PER_SEC = 620;   // ≈ 6.5 格/秒（跨 10 格约 1.6s，与旧观感接近）
  /** 一帧的位移（纯函数，测试缝）：沿折线从 cursor 前进 step，返回新位置 + 本段是否走完 */
  function stepAlongPath(pts, cursor, step) {
    let { i, x, y } = cursor;
    let left = step;
    while (i < pts.length && left > 0) {
      const tx = pts[i].x, ty = pts[i].y;
      const d = Math.hypot(tx - x, ty - y);
      if (d <= left) { left -= d; x = tx; y = ty; i++; }
      else { x += (tx - x) / d * left; y += (ty - y) / d * left; left = 0; }
    }
    return { i: i, x: x, y: y, done: i >= pts.length };
  }
  /** 逐帧推进（rAF）：把单位沿 `moves`（像素序列）**匀速**走完；到每段终点都精确落点再继续 */
  function walkAlongPath(u, moves, onDone, origin) {
    /* ⚠ 测试环境（`battle-flow` 的 DOM 桩）把 `requestAnimationFrame` 实现成**同步执行**——
       直接跑循环会一帧走完（看不到"移动中"的中间态，也没法逐帧喂 dt）。
       所以：**只有真机才自动跑循环**；测试用 `OD.battleDriveWalk(dtMs)` 手动喂帧（等价于 rAF 回调）。 */
    const canRaf = typeof requestAnimationFrame === 'function' && !OD.__walkManual;   // 测试可置 __walkManual 手动驱动
    const raf = canRaf ? requestAnimationFrame : (cb => setTimeout(() => cb(Date.now()), 16));
    let cursor = { i: 0, x: origin ? origin.x : u.x, y: origin ? origin.y : u.y };
    let last = null;
    let hideOff = null;   // visibilitychange 监听（见下面的 finishNow）
    /* 暴露"推进一帧"给测试：rAF 在 DOM 桩里可能被同步执行（一帧走完），测不到中间态。
       测试把 `B._walkTick` 拿走后自己喂 dt 即可逐帧验收。 */
    const frame = (dtMs, noLoop) => {
      cursor = stepAlongPath(moves, cursor, WALK_PX_PER_SEC * Math.min(64, dtMs) / 1000);
      u.x = cursor.x; u.y = cursor.y;
      /* 2026-10-09 用户第 4 条：「后续移动没有跟随头像**插值动画**移动」——
         跟随型光环/地形（负能领域那类）在**每一帧插值**里就跟到施法者脚下（否则圈留在原地、
         走完才"啪"地跳一下）。零随机、零副作用，只改坐标；render() 紧接着就会重画。 */
      try { syncFollowFx(); } catch (e) { /* 无地形/无 B：忽略 */ }
      /* ⚠ 2026-10-05：这两句一旦抛异常，rAF 链就断了、`B.moving` **永远停在 true** ⇒
         全场（房主自己 + 客机的指令）从此再也走不动——真机"点地没反应"最难查的一种。
         ⇒ 包一层：出错只记日志，位移照常推进到终点。 */
      try {
        render();
        /* 2026-10-05 用户 S-1：这里原来是**每帧直调全量广播**（≈60 次/秒、每次深拷贝全场，快照里还带背景图）——
           改成走 30ms 合并的那条路（≈33 次/秒；发的是**发送那一刻**的最新状态，终帧位置不会丢）。 */
        scheduleBattleBroadcast();   // 客机同步移动过程（节流后仍能看到走近）
      } catch (e) { console.error('[走线动画] 重画/广播抛异常（已忽略，避免 B.moving 卡死）：', e); }
      if (cursor.done) {
        B.moving = false;
        B._walkTick = null;
        if (hideOff) { try { hideOff(); } catch (e) {} hideOff = null; }
        if (onDone) onDone();
        return true;
      }
      return false;
    };
    if (origin) { u.x = origin.x; u.y = origin.y; }   // 回到起点再开播（见 moveUnit 里 origin 的注释）
    B.moving = true;
    B._walkTick = frame;   // 测试缝：`OD.battleDriveWalk(dt)` 手动喂 dt（见函数头注释）
    /* 2026-10-05 用户真机（同机双窗口）：「客机点地不动，**切回主机窗口**时那一步才生效、插值动画也有」。
       根因：**rAF 在后台标签页根本不跑**（浏览器行为，不是我们的节流）——主机窗口在后台时，
       动画循环永远不推进 ⇒ 单位停在起点，直到主机窗口被激活才开始播。
       ⇒ ① 动画中途被切到后台：**立刻走完**（一步到位，别让单位停在半路）；
          ② 后台标签页里收到远端点地：干脆不做动画（见 mpExecRemoteOp 的 document.hidden 判断）。 */
    const finishNow = () => {
      if (!B || B._walkTick !== frame) return;
      cursor = stepAlongPath(moves, cursor, Infinity);   // 直接推到终点
      u.x = cursor.x; u.y = cursor.y;
      try { render(); mpBroadcastBattle(); } catch (e) {}
      B.moving = false; B._walkTick = null;
      if (hideOff) { try { hideOff(); } catch (e) {} hideOff = null; }
      if (onDone) onDone();
    };
    if (typeof document !== 'undefined' && document.addEventListener) {
      const onHide = () => { if (document.hidden) finishNow(); };
      try { document.addEventListener('visibilitychange', onHide); hideOff = () => document.removeEventListener('visibilitychange', onHide); } catch (e) {}
    }
    B._walkFinish = finishNow;   // 测试缝：模拟"切到后台"（等价于 visibilitychange 触发）
    if (!canRaf) return;   // 测试环境：不自动跑，交给测试逐帧驱动
    const loop = ts => {
      const now = ts || Date.now();
      const dt = last == null ? 16 : (now - last);   // 卡帧时由 stepAlongPath 那边夹取
      last = now;
      if (!B._walkTick) return;          // 已被外部推进完/取消
      if (!B._walkTick(dt)) raf(loop);
    };
    raf(loop);
  }
  /** 点地移动：像素直线距离 → 尺（参照 OpenDiceDND 点地纯直线，无跳格）；落点圆占用检测 + 劣势地形 ×2
      冰面（fx.prone）：在冰面上移动时触发敏捷豁免——失败倒伏并自动结束回合（站着不动不检定） */
  function moveUnit(u, x, y, opts) {   // 2026-09-01 opts.animate：逐段动画播放（点地）；缺省同步（测试/AI/客机指令）
    if (B.remote) return;   // 2026-08-29 客机：移动走指令（onStageClick 拦截），本地不执行
    // 死亡/倒地/被放逐单位禁止移动（2026-08-22 用户：死单位还能点地移动；08-23：放逐）
    if (u.isDead || u.isDown || core.hasTag(u, 'banished')) return;
    // 移动限制：受擒/昏迷/麻痹/石化（no-move tag）速度 0 无法移动（行动自如 freedom 免疫，2026-08-23 C 档）
    if (!core.hasTag(u, 'freedom') && u.effects && u.effects.some(e => (e.tags || []).includes('no-move'))) {
      // 2026-10-01（用户：控制效果文本要与真实状态相符）：不再统一写「受擒/昏迷/麻痹/石化」，
      // 而是读这个单位身上**实际**那个 no-move 状态（data.js 的 OD.blockedReason 唯一真源）。
      log(u.name + ' 无法移动（' + ((OD.blockedReason && OD.blockedReason(u, 'no-move')) || '受擒/昏迷/麻痹/石化') + '）');
      return;
    }
    // 2026-09-01 用户拍板：**先算完整路径 → 画线 → 沿线插值移动**——目标点修正（障碍内→边缘+头像半径）
    // → 直线被挡 A* 绕行（detourPath：hard/单位分层 + 终点候选 + hugCorners 角点贴合）；每段 ≤70px 直线插值
    const path = computePath(u, x, y);
    /* 2026-09-01 用户：移动力预检按**虚线路径**实际长度（绕行更长——原按直线距离，日志"需要 X 尺"误导）。
       2026-10-02 用户第 10 项：抽成 pathCostOf —— 悬停预览与真正移动**共用一处**，别两处各算一遍。 */
    const pc = pathCostOf(u, path, x, y);
    const mult = pc.mult, cost = pc.cost;
    /* 沿折线逐段扣费：`movesLeft` = 这一次移动的**应付总额**（`cost = min(实走, 直线)`）。
       ⚠ 每段的单价按 `cost / 实走总长` **归一化**：否则折线实走比 `cost` 长一丝（浮点零头），
         走到最后一段就会发现"预算差 0.1 尺"而停在离终点几像素的地方（2026-10-04 被"动画终点"断言抓到）。
       归一化后：只要 `B.moves` 付得起 `cost`，就一定能走完全程，而且总额**正好**是 `cost`。 */
    const totalLen = path.reduce((s, p, i) => i ? s + Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y) : s, 0) / PX_PER_FEET;
    const costScale = totalLen > 0.01 ? (cost / totalLen) : 1;
    let movesLeft = cost;
    B.overAsk = null;   // 任何一次真正移动都让"够不到 → 再点一次走最远"的待确认失效
    B.mvWarn = null;       // 2026-10-02 用户第 20 项：开始移动了 ⇒ 摘掉头像上的提醒
    paintMoveWarn(null);
    lastPreviewPos = null;   // 单位位置变了 ⇒ 预览缓存作废（见 updateMovePreview 注释）
    if (cost > B.moves) {
      if (!(opts && opts.partial)) {   // 2026-09-01 partial：自动走位/攻击后撤允许走部分（不整段拒绝——分段内逐段扣移动力）
        /* 2026-10-02 用户第 20 项：这条日志**每回合每单位只喊一次**（原样连点几次就刷几行）； */
        movesWarnOnce(u, u.name + ' 移动力不足（沿路径需要 ' + Math.ceil(cost) + ' 尺，剩余 ' + Math.floor(B.moves) + '）' +
          (mult > 1 ? '（劣势地形消耗 ×2）' : ''));
        paintMoveWarn(u.id, Math.ceil(cost), Math.floor(B.moves));   // …并把提醒挂到**头像**上
        return;
      }
    }
    const showLine = u.isPlayer && !u.ai && !B.remote;   // 真人玩家画路径线（AI/召唤物不画——每回合闪）
    if (showLine) drawPathLine(path);
    // 2026-09-01 重构：**预计算移动段序列**（所有判定同步执行——线段/冰面/碰撞/移动力/借机；
    // 借机伤害立即结算，动画只播放位移）→ 同步应用（测试/AI/客机指令）或逐段动画播放（点地）
    const moves = [];
    /* ⚠ 段循环会把 `u.x/u.y` 一路推着走（借机判定要用 mover 的**实时**位置）。
       动画模式必须在开播前**把它放回起点**，否则 rAF 从终点往回走（2026-10-04 真机反馈"还是不行"的真根因）。 */
    const startX = u.x, startY = u.y;
    let cx = u.x, cy = u.y;   // 模拟位置（动画模式下 u 会被推着走，播完后要还原）
    const goals = path.slice(1);   // 首点 = 起点
    let stopped = false;   // 一段受阻 → 后续途经点不再走（绕行路径受阻即整路不通）
    let rePlan = 0;        // 2026-10-05：被挡时"从当前位置重规划"的次数上限
    for (let gi = 0; gi < goals.length; gi++) {
      const g = goals[gi];
      const gd = Math.hypot(g.x - cx, g.y - cy);
      let remain = gd;
      let seg = 0;
      while (!stopped && remain > 0.5 && seg++ < 30) {
        const step = Math.min(70, remain);
        // 2026-08-31 修：比例须按**当前剩余距离**（原用段总距离 gd——每步更新后向量缩短但分母不变
        // → 每步移动距离逐渐衰减，绕行路径后半程走不动，终点点不到）
        const rem = Math.hypot(g.x - cx, g.y - cy) || 1;
        const nx = cx + (g.x - cx) * (step / rem);
        const ny = cy + (g.y - cy) * (step / rem);
        if (lineBlockedByObstacle(cx, cy, nx, ny)) {
          /* 2026-10-05 用户（真机反复报）：规划出来的路和"一步一查"的判定不一致时，
             原来**整条路就地掐断**（"前方被障碍物挡住，无法继续移动"）。
             ⇒ 现在从**当前位置**重新规划剩余段（A* 强制 + 留净空），成功就接着走；失败才停。 */
          const re = (rePlan++ < 3) ? detourPath(cx, cy, x, y, { units: true, self: u, force: true, pad: CLEAR_PX }) : null;
          if (re && re.length >= 2) {
            goals.length = gi;                                        // 丢掉旧的后半段（含当前目标点）
            for (let k = 1; k < re.length; k++) goals.push({ x: re[k].x, y: re[k].y });
            gi--;                                                     // 同一个 gi 重新走（新目标 = re[1]）
            break;                                                    // 跳出内层 while，交给外层重来
          }
          log('前方被障碍物挡住，无法继续移动'); stopped = true; break;
        }   // 线段检查：段中间切角也拦
        // 墙（2026-09-01 移到每段：block 墙由 detourPath hard 绕行——直线检查会误拒绕行路径；非 block 墙（火墙/冰墙）穿过受伤一次）
        const wf = B.groundFx.find(f => f.wall && R.CombatCore.crossWall(f, cx, cy, nx, ny));
        if (wf) {
          if (wf.block) { log(wf.name + ' 阻挡了去路，无法通过'); stopped = true; break; }
          if (wf.dice) {
            const dmg = rollDiceStr(wf.dice);
            log(u.name + ' 穿过' + wf.name + '受到 ' + dmg + ' 点伤害');
            core.applyEnvDamage(u, dmg, wf.name);
          }
        }
        // 冰面滑倒（2026-08-25 用户：移动**前**判定——失败倒伏且移动取消；飞行/免疫倒伏跳过）
        if (!iceCheckBeforeMove(u, nx, ny)) { if (showLine) clearPathLine(); core.endTurn(); render(); return; }
        // 2026-09-01 用户：穿越人群允许（借机攻击已处理威胁——离开触及才触发）——原段内"途经单位"拦截
        // 导致一大片空地中间有人 → 整路拒走（"该位置已被其他单位占据"刷屏）；占据检查移到终点（下方回退）
        const mult = (core.hasTag(u, 'fly') ? false : onDiffTerrain(cx, cy, u) || onDiffTerrain(nx, ny, u)) ? 2 : 1;
        let segCost = (step / PX_PER_FEET) * mult * costScale;
        /* 预算 = 这条路径的**应付总额**（直线可达 = 直线距离；绕行 = 绕行长度），
           而不是每段实走长度之和——格子折线比直线长的那一截不该由玩家买单。
           ⚠ 最后一段要**夹到预算余量**：浮点累加的零头会让 `segCost` 比 `movesLeft` 大一丝，
             结果"差半像素走不到终点"（2026-10-04 被"到位"断言抓到）。 */
        if (segCost > B.moves + 0.01) {
          movesWarnOnce(u, u.name + ' 移动力不足（剩余 ' + Math.floor(B.moves) + ' 尺）');   // 用户第 20 项：每回合只喊一次
          stopped = true; break;
        }
        if (segCost > movesLeft) { if (movesLeft <= 0) { stopped = true; break; } segCost = movesLeft; }
        movesLeft = Math.max(0, movesLeft - segCost);
        u.x = nx; u.y = ny;   // 直接更新（借机判定内部用 mover 实时位置——预计算须同步；动画播放时幂等重设）
        checkOpportunityAttack(u, cx, cy);   // 借机（段起点判定——cx/cy = 移动前坐标）；命中立即结算伤害
        // 2026-09-01 云类进入结算（官方：第一次进入法术区域受豁免/伤害——每回合一次，fx._hit 标记防重复）
        const enterFx = B.groundFx.find(fx => fx.tags.includes('trap') && (fx.dice || fx.save) && !fx.wall &&
          Math.hypot(nx - fx.x, ny - fx.y) <= fx.radius * CELL + tokenRadius(u) &&
          Math.hypot(cx - fx.x, cy - fx.y) > fx.radius * CELL + tokenRadius(u) &&
          (!fx._hit || !fx._hit[u.id]));
        if (enterFx) {
          if (!enterFx._hit) enterFx._hit = {};
          enterFx._hit[u.id] = true;
          /* 2026-10-06 Phase 2（H-4 P1 1.7 的第四个时机）：**进入区域** ⇒ 结算该单位身上 `on:'enterArea'` 的触发。
             与上面同一处去重（`fx._hit[u.id]`＝本次进入只算一次，官方「每回合一次」口径）。 */
          try { core._fireTriggers(u, 'enterArea'); } catch (e) { console.warn('enterArea 触发异常（已忽略）', e); }
          if (enterFx.save) {
            const er = core._resolveSave(u, u, { stat: enterFx.save.stat, dc: enterFx.save.dc, type: enterFx.save.type, dice: enterFx.dice, halfOnSuccess: !!enterFx.save.halfOnSuccess }, null);
            if (!er.saved && enterFx.save.nauseate) {
              core.addEffect(u, { id: 'nauseated', name: '呕吐', tags: ['inactive'], duration: 1 });
              log(u.name + ' 冲入' + enterFx.name + '呕吐蹒跚——本回合动作浪费了！');
            }
          } else {
            const dmg = rollDiceStr(enterFx.dice);
            log(u.name + ' 冲入' + enterFx.name + '受到 ' + dmg + ' 点' + (enterFx.dmgLabel || '') + '伤害');
            core.applyEnvDamage(u, dmg, enterFx.name);
          }
        }
        if (u.isDead || u.isDown) { if (showLine) clearPathLine(); render(); return; }   // 借机把移动者打倒 → 移动终止
        moves.push({ x: nx, y: ny });
        applyThornWalk(u, cx, cy, nx, ny);   // 2026-09-01 荆棘丛生移动伤害（每 5 尺 2d4，段内裁剪）
        cx = nx; cy = ny;
        B.moves -= segCost;
        remain -= step;
      }
      /* 2026-10-05 真机（0-4）：「准备拐角时明明有移动力，却打印『前方被障碍物挡住，无法继续移动』」——
         真根因是 `remain > 0.5` 这个容差：每个途经点最多差半个像素**没走到位**，
         而绕行虚线的转折点恰恰是**吸附在障碍角点**上的 ⇒ 那半个像素可能已经落在障碍里，
         下一段的第一步就被 lineBlockedByObstacle 判成"被挡住"，整条路就地掐断（用户：虚线是白的、人其实过得去）。
         ⇒ 每个途经点**精确吸附**（与"到节点再拐"同一口径）。只在"这一段正常走完"时吸附：
           被挡住 / 移动力用完 / 30 步上限截断，一律不吸附（那些本来就该停在半路）。 */
      if (!stopped && remain <= 0.5 + 1e-9 && (cx !== g.x || cy !== g.y)) {
        moves.push({ x: g.x, y: g.y });
        cx = g.x; cy = g.y;
      }
    }
    // 终点占据回退（2026-09-01 用户：只拦停入单位，不拦穿越——终点被占则回退到最后合法点，partial 语义）
    while (moves.length && B.units.some(t => t !== u && !t.isDead &&
        Math.hypot(t.x - moves[moves.length - 1].x, t.y - moves[moves.length - 1].y) <= tokenRadius(t) + tokenRadius(u))) {
      moves.pop();
      log('该位置已被其他单位占据');
    }
    if (!moves.length) { if (showLine) clearPathLine(); render(); return; }   // 一步没走
    if (!(opts && opts.animate)) {
      moves.forEach(m => { u.x = m.x; u.y = m.y; });   // 同步应用（测试/AI/客机指令）
      if (showLine) clearPathLine();
      render();
      mpBroadcastBattle();   // 2026-08-29 移动广播（规则钩子不触发）
      return;
    }
    /* 动画模式（2026-10-04 第二批改成**分段匀速**，见 walkAlongPath）：
       旧的 `setTimeout(tick, 55)` 是"每 70px 一跳"——步长被 70px 上限切碎 ⇒ 看似匀速但**跳帧**、
       且与"每段固定时长"的 CSS 补间混用，转折点会被圆过去（用户：到不了节点就拐）。
       现在：恒定世界速度逐帧推进，到节点精确吸附落点再走下一段，线保留到走完才清。 */
    walkAlongPath(u, moves, () => {
      if (showLine) clearPathLine();
      render();
      mpBroadcastBattle();
      /* 2026-10-05：动画期间排队的点地指令 → 接着走（客机连点不丢） */
      const q = B._queuedMove;
      B._queuedMove = null;
      if (q && q.id === u.id && !u.isDead && !u.isDown) moveUnit(u, q.x, q.y, { animate: true });
    }, { x: startX, y: startY });
  }
  /**
   * 借机攻击判定（2026-08-23 按 5e 战斗规则）：移动者从敌人 5 尺触及内离开 → 该敌人以反应做一次近战攻击。
   * - 撤离动作（disengaging）免疫；倒地的移动者不触发
   * - 每个借机者各有 oppReady 状态（每回合 1 次，自己回合开始恢复——2026-08-31 用户规则）
   * - 借机命中把移动者打倒在地 → 移动终止（moveUnit 检查）
   */
  function checkOpportunityAttack(mover, fromX, fromY) {
    if (mover.isDead || mover.isDown) return;
    const inReach = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= reachBound(5);   // 2026-09-07 借机触及 = 近战统一判定（纯圆心距 ≤ 6 尺；坐标点/单位同口径）
    // 移动前在攻击者 5 尺触及内、移动后离开 → 该借机者触发
    // 2026-08-31 用户规则：**每个**符合条件的借机者各自触发（原只取 [0]——多敌人只借机第一个）；
    // 借机者失能（inactive tag：震慑/麻痹/睡眠等）不能借机
    let enemies = B.units.filter(t => t !== mover && !t.isDead && !t.isDown && !core.hasTag(t, 'inactive') &&
      t.isPlayer !== mover.isPlayer &&
      inReach(t, { x: fromX, y: fromY }) &&   // 2026-09-07 圆心口径（回退 09-06 半径边缘语义——坐标点即圆心）
      !inReach(t, mover));
    // 撤离免疫——哨兵专长（2026-08-23）：即使敌人撤离仍可借机攻击
    if (core.hasTag(mover, 'disengaging')) enemies = enemies.filter(e => (e.feats || []).includes('sentinel'));
    for (const enemy of enemies) {
      if (enemy.oppReady === false) continue;   // 借机状态已消耗——等自己回合开始才恢复
      enemy.oppReady = false;
      log('⚔ ' + enemy.name + ' 抓住 ' + mover.name + ' 离开的破绽——发动借机攻击！');
      core.makeOpportunityAttack(enemy, mover);
      if (mover.isDead || mover.isDown) break;   // 移动者已被打死/打倒 → 后续借机者不再补刀
    }
    if (enemies.length) render();
  }
  /**
   * 玩家侧借机攻击（2026-08-31 用户拍板规则：**先进入触及范围、再离开才触发**，每回合一次）：
   * 敌方移动前在玩家 5 尺触及内、移动后离开 → 该玩家以反应做一次近战攻击（与 checkOpportunityAttack 对称）
   * - 每借机者 oppReady 每回合一次（自己回合开始恢复）；撤离免疫；哨兵专长可对撤离者借机
   * - 借机把移动者打死/打倒 → 敌方行动终止（调用方检查 isDead/isDown）
   */
  function checkPlayerOpportunityAttack(mover, fromX, fromY) {
    if (mover.isPlayer || mover.isDead || mover.isDown) return;
    const inReach = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= reachBound(5);   // 2026-09-07 借机触及 = 近战统一判定（纯圆心距 ≤ 6 尺）
    // 移动前在玩家 5 尺触及内、移动后离开 → 每个符合条件的玩家各自借机（与敌方侧对称）
    let players = B.units.filter(t => t !== mover && t.isPlayer && !t.isDead && !t.isDown && !core.hasTag(t, 'inactive') &&
      inReach(t, { x: fromX, y: fromY }) && !inReach(t, mover));   // 2026-09-07 圆心口径（移动前坐标点不带半径）
    if (core.hasTag(mover, 'disengaging')) players = players.filter(p => (p.feats || []).includes('sentinel'));   // 撤离免疫（哨兵破）
    for (const player of players) {
      if (player.oppReady === false) continue;   // 借机状态已消耗——等自己回合开始才恢复
      player.oppReady = false;   // 占用（选择电爪/放弃也视为本回合已处置——防路径多段重复询问）
      // 2026-09-02 有替代才弹（用户拍板）：真人角色会电爪 → 借机可选近战/⚡电爪/放弃；
      // 无替代（或已有反应面板打开）→ 维持默认近战借机自动（AI 队友同样自动）
      const shock = !player.ai && (player.skills || []).find(s => s.id === 'shocking-grasp');
      if (shock && !rxnBusy) {
        openReactionPanel('⚡ ' + player.name + ' 的借机攻击机会',
          mover.name + ' 离开了你的触及——以反应选择借机方式（每回合一次；超时 = 放弃）',
          [
            { key: 'melee', label: '⚔ 近战借机攻击', sub: '以武器做一次近战攻击（5e 标准借机）' },
            { key: 'shock', label: '⚡ 以「电爪」施法借机', sub: '替代近战——法术攻击检定 + 1d8 闪电（命中有麻痹特效）' }
          ],
          key => {
            if (key === 'melee') { core.makeOpportunityAttack(player, mover); }
            else if (key === 'shock') { core.opportunitySpellAttack(player, mover, shock); }
            render();
            mpBroadcastBattle();
          });
        continue;   // 该借机者待面板选择后异步结算
      }
      log('⚔ ' + player.name + ' 抓住 ' + mover.name + ' 离开的破绽——发动借机攻击！');
      core.makeOpportunityAttack(player, mover);
      if (mover.isDead || mover.isDown) break;   // 移动者已被打死/打倒 → 后续借机者不再补刀
    }
    if (players.length) render();
  }

  /** 自动接近目标到攻击距离（无 A* 路径时的直线兜底）：沿直线走到能攻击的位置；
      2026-08-31 重构：复用 moveUnit 分段移动——障碍/冰面/墙/碰撞/移动力/借机判定统一同一套
      （原一次性到位：①离开玩家触及不触发借机 ②路径穿过触及的中间段无判定）；
      返回是否已就位（抵达射程内） */
  function autoApproach(u, target, rangeFeet) {
    const dist = Math.hypot(target.x - u.x, target.y - u.y);
    const range = (rangeFeet || 5) <= 10 ? reachBound(rangeFeet || 5) : (rangeFeet || 5) * PX_PER_FEET;   // 2026-09-07 触及类同 reachBound 纯圆心距
    if (dist <= range) return true;   // 已在攻击范围内
    const ratio = dist > 0 ? (dist - range) / dist : 0;
    // 2026-09-01 partial：移动力不足也走尽可能远（原 moveUnit 整段拒绝 → 一步不走 → 近战永远"距离太远"误拒）
    moveUnit(u, u.x + (target.x - u.x) * ratio, u.y + (target.y - u.y) * ratio, { partial: true });
    return Math.hypot(target.x - u.x, target.y - u.y) <= range;
  }

  /* ---------------- 2026-08-31 A* 网格寻路（用户拍板：头像圆单位 → 战场网格化） ----------------
     网格 = scene.gridWidth × gridHeight（格 = CELL 像素）；不可走格 = 障碍矩形 + 其他单位 + block 墙；
     8 方向、对角穿墙禁止（斜向两邻格任一不可走则禁止）；路径平滑去共线点；
     终点候选 = 目标周围 8 邻格（可达者），取 A* 最短路径——AI 移动绕障 + 自然落到射程边界 */
  /* 2026-10-14 用户第 3 条：`costAt` = 可选**软避让代价**（返回倍率，Infinity = 不可走）。
     ⚠ `blocked`（布尔）仍然是**合法性的唯一判据**——对角穿墙禁那两行读的就是它，
     所以建筑（障碍/墙/边界）的行为与改前逐位一致；`costAt` 只影响「挑哪条路」。 */
  function astarBetween(W, H, sx, sy, tx, ty, blocked, costAt) {
    const key = (x, y) => x + ',' + y;
    const open = [{ g: 0, h: Math.abs(tx - sx) + Math.abs(ty - sy), x: sx, y: sy }];
    const came = new Map();
    const gScore = new Map([[key(sx, sy), 0]]);
    const closed = new Set();   // 2026-08-31 修：closed 集合（缺它 → 节点反复重新入队 → came 回溯成环 → while(k) 死循环 OOM）
    const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    let found = null;
    let _iter = 0;   // 2026-08-31 护栏：异常数据防死循环（正常路径 ≤ 网格格数×8）
    while (open.length) {
      if (++_iter > 5000) { console.error('A* 寻路异常中止（迭代超限）', sx, sy, '→', tx, ty); break; }
      open.sort((a, b) => (a.g + a.h) - (b.g + b.h));
      const cur = open.shift();
      const ck = key(cur.x, cur.y);
      if (closed.has(ck)) continue;
      closed.add(ck);
      if (cur.x === tx && cur.y === ty) { found = cur; break; }
      for (const [dx, dy] of DIRS) {
        const nx = cur.x + dx, ny = cur.y + dy;
        if (blocked(nx, ny)) continue;
        if (dx !== 0 && dy !== 0 && (blocked(cur.x + dx, cur.y) || blocked(cur.x, cur.y + dy))) continue;   // 对角穿墙禁
        const mult = costAt ? costAt(nx, ny) : 1;
        if (!isFinite(mult)) continue;   // 软避让把它判成不可走（硬圈/建筑）
        const ng = cur.g + (dx !== 0 && dy !== 0 ? 14 : 10) * mult;
        const k = key(nx, ny);
        if (!closed.has(k) && ng < (gScore.get(k) || Infinity)) {
          gScore.set(k, ng);
          came.set(k, ck);
          open.push({ g: ng, h: Math.abs(tx - nx) + Math.abs(ty - ny), x: nx, y: ny });
        }
      }
    }
    if (!found) return null;
    const pts = [];
    let k = key(tx, ty);
    while (k) {
      const [px, py] = k.split(',').map(Number);
      pts.push({ x: px * CELL + CELL / 2, y: py * CELL + CELL / 2 });
      k = came.get(k);
    }
    pts.reverse();
    // 路径平滑：删除共线中间点（前后两段方向相同则跳过）
    const smooth = [];
    for (let i = 0; i < pts.length; i++) {
      if (i > 0 && i < pts.length - 1) {
        const a = pts[i - 1], b = pts[i], c = pts[i + 1];
        if ((b.x - a.x) * (c.y - b.y) === (b.y - a.y) * (c.x - b.x)) continue;
      }
      smooth.push(pts[i]);
    }
    return smooth;
  }
  /** A* 路径：起点 → 目标周围可达邻格（取最短路径）；无路径返回 null（调用方回退直线）
      2026-08-31 用户追加修（**所有单位都不绕墙**根因）：
      - 候选原来只查 1 格环且 blocked 含单位——目标被围（玩家方阵/队友贴身）→ 候选全 null → 直线兜底被线段检查拦 → 停在障碍前；
        → 候选放宽到 2 格环且**不查单位**（单位占的候选格也可达——分段移动 occupied 兜底）
      - 起点格不做 blocked 预检（起点格被队友占也曾 null——A* 从起点格出发天然处理）
      - 终点格只查硬阻挡（障碍/墙/边界；单位不挡终点） */
  function astarPath(u, target) {
    const scene = B.scene || {};
    const W = scene.gridWidth || 14, H = scene.gridHeight || 9;
    // 2026-08-31 修：格坐标反推——格中心像素 = x*CELL+CELL/2，须先减半格再 round（原 round(px/CELL) 对格中心 +1 偏移 → 起点误判障碍格）
    const gx = v => Math.round((v - CELL / 2) / CELL), gy = v => Math.round((v - CELL / 2) / CELL);
    /* 2026-10-03 用户第 22 项：与 detourPath 共用同一份阻挡判定；目标本身不挡自己的终点格 */
    const hard = (x, y) => cellHardBlocked(x, y, scene);   // 硬阻挡（障碍/墙/边界）——候选与终点判定用（单位不算）
    const blocked = (x, y) => {
      if (cellHardBlocked(x, y, scene)) return true;
      /* 2026-10-13：与 cellBlockedAt 共用同一个占格余量常量（真机 A6——原来这里也写死 0.45）。 */
      return B.units.some(o => o !== u && o !== target && !o.isDead &&
        Math.hypot(o.x - (x * CELL + CELL / 2), o.y - (y * CELL + CELL / 2)) < tokenRadius(o) + CELL_OCCUPY_PAD);
    };
    /* 2026-10-14（用户第 3 条）：软避让——**目标自己不算障碍**（要走到它身边）。 */
    const costAt = (x, y) => cellCostAt(x, y, { scene: scene, self: u, skip: target });
    const sx = gx(u.x), sy = gy(u.y), tx = gx(target.x), ty = gy(target.y);
    if (hard(tx, ty)) return null;   // 终点格在障碍/墙里 → 无路（单位不可能站在障碍里，防御）
    const cands = [];
    for (let r = 1; r <= 2 && !cands.length; r++)   // 1 格环优先，无可达 → 2 格环
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const cx = tx + dx, cy = ty + dy;
        if (!hard(cx, cy)) cands.push({ x: cx, y: cy });
      }
    if (!cands.length) return null;
    let best = null;
    for (const c of cands) {
      const p = astarBetween(W, H, sx, sy, c.x, c.y, blocked, costAt);
      if (p && (!best || p.length < best.length)) best = p;
    }
    return best;
  }
  /** 2026-08-31 A* 寻路接近（用户拍板）：沿路径逐段移动（每段 ice/借机/碰撞/移动力判定），
      能走多少走多少（移动力自然分配）；无路径 → 回退直线 autoApproach；返回是否抵达射程内 */
  function approachAlongPath(u, target, rangeFeet) {
    const range = (rangeFeet || 5) <= 10 ? reachBound(rangeFeet || 5) : (rangeFeet || 5) * PX_PER_FEET;   // 2026-09-07 触及类同 reachBound 纯圆心距（终点 = 正邻格 46px ≤ 6 尺够到；斜角邻格 65px 不够 = 下回合走近）
    if (Math.hypot(target.x - u.x, target.y - u.y) <= range) return true;
    let path = astarPath(u, target);
    if (!path) return autoApproach(u, target, rangeFeet);
    path = hugCorners(path);   // 2026-08-31 用户③：转折点吸附障碍角点——移动贴合障碍边缘插值（绕墙动画）
    if (path.length) { path[0].x = u.x; path[0].y = u.y; }   // 2026-08-31 修：起点格被其他单位占（贴队友出发）→ 首点=该单位位置 → occupied 拦 → 原地卡死；替换为真实起点
    let i = 0;
    let guard = 0;   // 2026-08-31 调试：循环守卫
    while (i < path.length) {
      if (++guard > 500) { console.error('A* LOOP GUARD', u.name, 'moves=' + B.moves, 'path=' + path.length); break; }
      const p = path[i];
      const dist = Math.hypot(p.x - u.x, p.y - u.y);
      if (dist < 1) { i++; continue; }
      const step = Math.min(70, dist);
      const nx = u.x + (p.x - u.x) * (step / dist);
      const ny = u.y + (p.y - u.y) * (step / dist);
      if (lineBlockedByObstacle(u.x, u.y, nx, ny)) return false;   // 2026-08-31 线段检查：段中间切角也拦（吸附后理论不穿，双保险）
      if (!iceCheckBeforeMove(u, nx, ny)) return false;   // 滑倒：倒伏已挂，停止
      // 2026-09-01 用户：穿越人群允许（借机攻击已处理威胁）——原单位段拦截（2082）→ 空地中间有人
      // 整路放弃 → AI 走位中断"不自动"观感（与 moveUnit 同规则：只拦终点停入，此处终点 = 目标邻格不拦）
      const mult = onDiffTerrain(u.x, u.y, u) || onDiffTerrain(nx, ny, u) ? 2 : 1;
      const cost = (step / PX_PER_FEET) * mult;
      if (cost > B.moves) break;
      const fx = u.x, fy = u.y;   // 2026-08-31 借机根因修复：判定须用**移动前**坐标（原传新坐标恒不触发）
      u.x = nx; u.y = ny;
      B.moves -= cost;
      checkPlayerOpportunityAttack(u, fx, fy);   // 每段移动后：离开玩家触及 → 借机
      applyThornWalk(u, fx, fy, nx, ny);   // 2026-09-01 荆棘丛生移动伤害（与 moveUnit 同规则）
      if (u.isDead || u.isDown) return false;
      if (Math.hypot(target.x - u.x, target.y - u.y) <= range) return true;
      // 2026-09-01 修：**不推进 i**——持续走向当前点直到到达（dist < 1 分支自然推进到下一个点）。
      // 原每点只走一步 70px 即 i++：路径平滑（去共线）后的长直段（如 100→483px）永远走不到
      // → 开阔地直路只挪 ~70px 就返回"够不到"（用户"AI 傻傻往前挪"的深层根因）
    }
    return Math.hypot(target.x - u.x, target.y - u.y) <= range;
  }
  /* 2026-09-02 沿给定像素路径逐段走（与 approachAlongPath 同款每段判定：线段穿墙/冰面滑倒/荆棘伤害/
     借机/移动力；能走多少走多少）——后撤/拉距的 A* 绕行共用（用户实测：远程拉开直穿墙不行 → 绕行）
     返回是否发生位移 */
  function walkPath(u, path) {
    if (!path || path.length < 2) return false;
    const pts = path.slice();
    pts[0] = { x: u.x, y: u.y };   // 首点 = 真实起点
    let i = 0, movedAny = false, guard = 0;
    while (i < pts.length) {
      if (++guard > 500) break;
      const p = pts[i];
      const dist = Math.hypot(p.x - u.x, p.y - u.y);
      if (dist < 1) { i++; continue; }
      const step = Math.min(70, dist);
      const nx = u.x + (p.x - u.x) * (step / dist);
      const ny = u.y + (p.y - u.y) * (step / dist);
      if (lineBlockedByObstacle(u.x, u.y, nx, ny)) break;   // 线段穿墙即止（吸附后理论不穿，双保险）
      if (!iceCheckBeforeMove(u, nx, ny)) break;            // 冰面滑倒：倒伏已挂
      const cost = (step / PX_PER_FEET) * (onDiffTerrain(u.x, u.y, u) || onDiffTerrain(nx, ny, u) ? 2 : 1);
      if (cost > B.moves) break;
      const fx = u.x, fy = u.y;
      u.x = nx; u.y = ny;
      B.moves -= cost;
      movedAny = true;
      checkPlayerOpportunityAttack(u, fx, fy);
      applyThornWalk(u, fx, fy, nx, ny);
      if (u.isDead || u.isDown) break;
    }
    return movedAny;
  }
  /** 2026-09-02 站位去重（用户实测：多召唤物/多 AI 汇集到同一落点——重叠则就近挪开自由位，微调不触发借机） */
  function unstackUnit(u) {
    const tol = (a, b) => tokenRadius(a) + tokenRadius(b) - 4;
    if (!B.units.some(o => o !== u && !o.isDead && Math.hypot(o.x - u.x, o.y - u.y) < tol(u, o))) return;
    const W = (B.scene && B.scene.gridWidth) || 14, H = (B.scene && B.scene.gridHeight) || 9;
    for (let r = 1; r <= 3; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const nx = u.x + dx * CELL, ny = u.y + dy * CELL;
      if (nx < CELL || ny < CELL || nx > W * CELL - CELL || ny > H * CELL - CELL) continue;
      if (inObstacle(nx, ny)) continue;
      if (B.units.some(o => o !== u && !o.isDead && Math.hypot(o.x - nx, o.y - ny) < tol(u, o))) continue;
      u.x = nx; u.y = ny; return;
    }
  }

  /* ---------------- 地形效果（tag 系统：灼烧地面/冰面/毒云/沉默场/感电场） ---------------- */
  /* 2026-10-21 用户真机：「臭云术颜色似乎变红了，顺手改绿色」。
     根因：臭云术（data.js 的 groundFx.type = 'stinking-cloud'）**没登记在这张表里** ⇒ 渲染落兜底 'fx-fire'（橙红）。
     ⇒ ① 补 'stinking-cloud' = 毒气绿；② 顺手把同一批「不登记就会被兜底成红色」的地形都登记上。
     ⚠ 这里**只管配色**：不改任何判定/结算（伤害、豁免、walk 效果都在别处，见 applyThornWalk / 回合结算）。
     ⚠ 兜底仍是 'fx-fire'（没有改成中性色）：那是历史行为，MOD 作者不写 type 时看到的仍是红圈。 */
  const FX_CLASS = { 'burning-ground': 'fx-fire', 'ice-ground': 'fx-ice', 'water-ground': 'fx-water', 'fire-cloud': 'fx-fire',
    'thorn-ground': 'fx-thorn', 'poison-cloud': 'fx-poison', 'silence-field': 'fx-silence', 'electric-ground': 'fx-electric',
    'fog-ground': 'fx-fog', 'grease-ground': 'fx-grease',
    /* 2026-10-21 补登记（原来属于「没登记 ⇒ 落兜底红色」的那一批） */
    'stinking-cloud': 'fx-poison',
    'entangle-ground': 'fx-thorn', 'plant-growth': 'fx-thorn', 'grasping-vine': 'fx-thorn',
    'web-ground': 'fx-web', 'insect-plague': 'fx-insect',
    'black-tentacles': 'fx-shadow', 'hunger-hadar': 'fx-shadow', 'darkness-field': 'fx-shadow',
    'moonbeam': 'fx-radiant', 'dagger-cloud': 'fx-steel', 'arrow-trap': 'fx-steel',
    'wall-fire': 'fx-fire', 'wall-ice': 'fx-ice', 'wall-force': 'fx-force', 'wall-thorn': 'fx-thorn' };

  /** 战场像素尺寸（推离/位移落点边界判定用）——2026-08-24 修：此前调用 stageSize() 未定义，
      任何 push/pull 位移（雷鸣波/荆棘之鞭）首次结算即 ReferenceError 崩溃，位移静默失效 */
  function stageSize() {
    const st = document.getElementById('battleStage');
    const w = st && st.offsetWidth ? st.offsetWidth : B.scene.gridWidth * CELL;
    const h = st && st.offsetHeight ? st.offsetHeight : B.scene.gridHeight * CELL;
    return { w, h };
  }

  /** 施法者可引动的云（2026-09-05）：本人专注施放的移动云（死云术/焚云术——官方：动作引动 ≤10 尺）；
      云雾术官方不可移动 → 不在此列。conc 打断时 onConcentrationBroken 已清 fx，存在即 = 专注保持中 */
  function steerableCloud(u) {
    if (!u) return null;
    return B.groundFx.find(fx => fx.casterId === u.id && fx.moving && fx.remaining > 0 &&
      (fx.type === 'poison-cloud' || fx.type === 'fire-cloud')) || null;
  }
  /** 引动云：云中心向目标方向移动 ≤10 尺（2 格，吸向目标但不超过步长），消耗 1 动作，专注保持；
      房主权威执行（客机经 mpExecRemoteOp 'cloud-move' 到达此处；AI 不引动——云留原地至消散） */
  function steerCloud(u, tx, ty) {
    const fx = steerableCloud(u);
    if (!fx) { log('⚠ 没有可引动的云（死云/焚云）'); return; }
    if (core.actionUsed) { log(u.name + ' 本回合动作已用——移云需 1 动作'); return; }
    core.useAction();
    const dx = tx - fx.x, dy = ty - fx.y;
    const d = Math.hypot(dx, dy) || 1;
    const step = Math.min(d, 2 * CELL);   // 官方：动作移动 10 尺 = 2 格
    let nx = fx.x + dx / d * step, ny = fx.y + dy / d * step;
    const st = stageSize();   // 舞台边缘钳制（防大圈出界）
    // 2026-09-05 修（用户实测：死云不朝点击方向动）：原 30+2r 边距使半径 4 格云在矮图上钳制带为空
    // → min(max()) 恒落边界、云被吸到图底。改为整圆落图内 [r, s-r]（生成时本就允许圆贴边/略越界）；
    // 图仍放不下（s<2r）才退化为居中。
    const clamp = (v, s) => {
      const rPx = fx.radius * CELL;
      const lo = Math.min(rPx, s / 2), hi = Math.max(s - rPx, s / 2);
      return Math.max(lo, Math.min(hi, v));
    };
    nx = clamp(nx, st.w);
    ny = clamp(ny, st.h);
    fx.x = nx; fx.y = ny;
    log('🌫 ' + u.name + ' 引动' + fx.name + '移动 10 尺（消耗动作，专注保持）');
    mpBroadcastBattle();
  }
  /** 技能结算后：命中者附加效果 + 范围落点生成地形 + 元素反应
      元素反应触发点 = 范围落点 + 所有命中目标的位置（单体元素法术打中圈内目标也会改变地形；Miss 不触发） */
  function applySkillEffects(sr) {
    const s = sr.skill;
    const SH = s && s.shapeshift;   // 2026-10-06 真机⑮：变身 / 荒野形态（下面那一整块按它走）
    /* 2026-10-06 Phase 3（`shapeshift` 变身 / 换形）：把目标**就地换成**怪物形态——
       保留 id / 坐标 / 先攻位 / 阵营 / 效果，其余按怪物数据改写（头像 / 技能 / AC / 攻防 / 抗性）。
       ⚠ **不换实例**（不做 replaceCombatant）：id 与先攻位不变 ⇒ 快照、存档、客机渲染全都不用动；
         `keepHp:false` 则连血一起换成新形态的满血。`keepMental` 天然满足（心智三属性不在改写清单里）。 */
    /* 2026-10-10（全量回归抓到）：**"只能对自己"只适用于荒野形态（`beasts:true`）**。
       原来那条失败闭合对**所有** shapeshift 生效 ⇒ MOD 的变形术（作者点名 `monsterId:'goblin'`，
       本来就是"把目标变成地精"）被整段拒掉（日志写"只能对自己使用"，目标一点没变）。
       判据：`SH.beasts` = 德鲁伊的荒野形态（只能自己）；`SH.monsterId` = 作者点名的换形（按作者写的目标走）。 */
    if (SH && (SH.monsterId || SH.beasts) && sr.attacker) {
      /* ⚠ **变身只能对自己**（2026-10-06 用户：「你现在的变身成狼还会对所有单位释放，
         但是荒野形态只能对自己释放」）——目标不是施法者本人 ⇒ 拒绝（fail-closed，不静默改目标）。 */
      const rTargets = (sr.results || []).map(r => r && r.target).filter(Boolean);
      const tg = SH.beasts ? rTargets.filter(t => t === sr.attacker)[0] : (rTargets[0] || sr.attacker);
      if (!tg) { log('⚠ ' + (s.name || s.id) + ' 只能对自己使用（变身 / 荒野形态）'); }
      else {
        const forms = shapeshiftForms(SH, sr.attacker);
        /* 2026-10-09 用户第 12 条（真机：「看到 AI 德鲁伊可以变化了，但是**都是老鼠**」）——
           真根因：面板选形写的是 `B.formPick`，**玩家不选就没有值** ⇒ 这里兜底成 `forms[0]`，
           而 forms[0] 恒是词典序第一只（巨鼠）⇒ AI 每次都变同一只。
           ⇒ AI（没有 formPick）改走 `pickFormForAI`：**确定性**（零 Math.random，与全项目骰序口径一致）
             按 CR 最高 → 伤害期望最高 → id 稳定 来挑，且"谁变的"也参与（同队不都变同一只）。 */
        /* 注意方向：**玩家方的单位也走 AI 选形**（AI 队友 / 测试里直调 performSkill 都属这类，
           它们没有 formPick）——只有"真怪物施法者"（isPlayer === false）才沿用 forms[0]（保持既有行为）。 */
        /* ⚠ 2026-10-10 全量回归抓到的真回归：**作者点名的形态不能被 AI 选形顶掉**——
           MOD 的变形术写的是 `shapeshift: { monsterId: 'goblin' }`（不是 beasts），
           原来这里无条件走 `pickFormForAI` ⇒ 变成另一只怪（测试断言"上限按地精模板"当场红）。
           判据：`SH.beasts` 才是"德鲁伊自己挑野兽"；作者点名（monsterId）按作者写的来。 */
        /* ⚠ 2026-10-20（用户第 3/8 条）：`B.formPick` 必须是**本形态表里的 id**——
           客机指令会带过来，也可能残留上一个技能/上一次变形的值；不在 forms 里就当没选（回落 AI 选形），
           绝不拿一个任意 id 直接 findMonster（那会变成"选中什么就变什么"的越权入口）。 */
        const picked = (B.formPick && forms.indexOf(B.formPick) >= 0) ? B.formPick : null;
        if (B.formPick && !picked) log('⚠ ' + (s.name || s.id) + '：所选形态不在本次可用列表里——按默认形态变形');
        const mid = picked || (SH.beasts
          ? ((sr.attacker && sr.attacker.isPlayer === false) ? forms[0] : pickFormForAI(forms, sr.attacker))
          : (SH.monsterId ? (Array.isArray(SH.monsterId) ? forms[0] : SH.monsterId) : forms[0]));
        B.formPick = null;
        const mon = OD.findMonster && OD.findMonster(mid);
        if (mon) {
          const tpl = toCombatant(mon, tg.isPlayer);
          tpl.monId = mon.id;   // 2026-11-14 W1-05：变形后显示"变成的那只"的图
          /* 2026-10-09 用户第 10/14 条：形态头像要**看得出变的是什么**——
             怪物库 400+ 条的 avatar 都是同一个 👹（生成器写死），"老鼠 → 翼龙"在屏幕上毫无区别，
             玩家只能理解成"没变"。这里在套模板前给它一个按名字/类型派生的 emoji（纯表现，不进规则）。 */
          if (OD.MONSTER_EMOJI) { const e0 = OD.MONSTER_EMOJI(mon.name, mon.tags); if (e0) tpl.avatar = e0; }
          /* 2026-10-09 用户第 11 条：荒野形态下不能投掷。真根因 = toCombatant 给模板挂的是玩家通用动作表
             （近战攻击/疾走/投掷/撤离/闪避/躲藏/协助），而 FORM_KEYS 又把 skills 整表换到单位上，
             于是野猪也能扔标枪。这里只放这具野兽自己的动作 + 任何生物都会的疾走。 */
          {
            const beastSkills = [];
            /* ⚠ 2026-10-12（L1）：这里**故意不共用** `OD.monsterSkillsOf` —— 它是给玩家变身用的**另一种投影**
               （只收 melee/ranged、desc 前缀「野兽动作：」、ranged 分支无 hits 且带 ranged:true、bonus/dmgType 有兜底）。
               改这里请一并看 `monster-skills.test.js` 的野兽金标准；图鉴怪物的转换请走唯一真源。 */
            OD.resolveAbilities(mon).actions.forEach(function (a) {   // 片 3：引用式动作先物化（见 buildEnemies 处的说明）
              if (!a || !a.name) return;
              if (a.kind === "melee") {
                beastSkills.push({ id: "mon-" + a.name, name: a.name, category: "action", target: "unit", consume: "action",
                  range: a.reach || 5, hit: a.hit, damageDiceSides: diceSides(a.dice), damageCount: diceCount(a.dice),
                  damageBonus: a.bonus || 0, dmgType: a.dmgType || "", hits: mon.multiAttack || 1,
                  desc: "野兽动作：" + a.name + " " + (a.dice || "") + (a.bonus ? "+" + a.bonus : "") + (a.dmgType ? " " + a.dmgType : "") });
              } else if (a.kind === "ranged") {
                beastSkills.push({ id: "mon-" + a.name, name: a.name, category: "action", target: "unit", consume: "action",
                  range: a.range || 60, hit: a.hit, damageDiceSides: diceSides(a.dice), damageCount: diceCount(a.dice),
                  damageBonus: a.bonus || 0, ranged: true, dmgType: a.dmgType || "",
                  desc: "野兽远程动作：" + a.name });
              }
            });
            beastSkills.push({ id: "dash", name: "疾走", category: "action", target: "self", consume: "action", dash: true,
              desc: "本回合移动力翻倍（消耗动作）。" });
            if (!beastSkills.some(function (x) { return x.id === "melee-attack"; })) {
              beastSkills.push({ id: "melee-attack", name: "近战攻击", category: "action", target: "unit", consume: "action", range: 5,
                hit: mon.attackBonus || 3, damageDiceSides: diceSides(mon.damageDice || "1d6"), damageCount: diceCount(mon.damageDice || "1d6"),
                damageBonus: mon.damageBonus || 0, dmgType: mon.dmgType || "",
                desc: "野兽的基础近战攻击（" + (mon.damageDice || "1d6") + "）。" });
            }
            tpl.skills = beastSkills;
          }
          const FORM_KEYS = ['maxHp', 'armorClass', 'attackBonus', 'damageDiceSides', 'damageCount', 'damageBonus', 'skills',
            'avatar', 'monId', 'size', 'cr', 'dmgType', 'resistances', 'immuneTypes', 'vulnerabilities', 'weapons', 'speed'];   // monId：W1-05 形态图随复原归还
          /* 2026-10-06 Phase 4（`transform.removableBy` 解除链的**形态侧**）：改写之前先留一份**原形快照**。
             只有第一次变身留（连环变身不会把上一副怪物形态当原形）。挂的这条形态载荷带技能声明的
             `transform` 载荷（含 `removableBy`）⇒ 解除魔法/移除诅咒那几条解除链能把它摘掉，摘掉即变回原形
             （`revertBrokenForms`）；载荷有 `durationRounds` 时**到期也会变回来**。 */
          const effId = 'shapeshift-' + (s.id || 'skill');
          if (!tg.formBackup) {
            const snap = {};
            FORM_KEYS.forEach(k => { snap[k] = tg[k]; });
            snap.hp = tg.hp;   // 真机⑮③：原形**当前血量**（解除 / 被打空时读回这一份——不是满血）
            /* 2026-10-21 用户第 6 条：名字要带「（目标物种）」⇒ 变身期间改 name，
               复原时从这份快照读回**原形名字**（不然名字会带着形态名一辈子）。 */
            snap.name = tg.name;
            tg.formBackup = { id: effId, snap: snap };
          }
          FORM_KEYS.forEach(k => { if (tpl[k] !== undefined) tg[k] = tpl[k]; });
          /* 真机⑮（用户：「记得去重狼的疾走、投掷等等动作和原形的动作」）—— 技能表按 id / 名去重 */
          if (Array.isArray(tg.skills)) {
            const seen = {};
            tg.skills = tg.skills.filter(x => {
              const k = (x && (x.id || x.name)) || '';
              if (!k) return true;
              if (seen[k]) return false;
              seen[k] = 1;
              return true;
            });
          }
          /* 2026-10-09 用户第 11 条（真机：「荒野形态下正常来说**不能投掷**，AI 也是」）——
             5e 口径：能不能投掷取决于**这具野兽的身体**；绝大多数野兽没有投掷/用武器这回事
             （猿类那类例外——它们自带投掷动作，走野兽模板自己的技能，不受这刀影响）。
             判据：清掉"原形带来的"武器类动作（投掷 / 远程武器攻击），保留野兽模板自带的动作。 */
          {
            const MON = {};
            (tpl.skills || []).forEach(x => { if (x) MON[x.id || x.name] = 1; });
            const WEAPON_IDS = { 'throw': 1, 'ranged-attack': 1, 'bow': 1, 'crossbow': 1, 'sling': 1 };
            tg.skills = (tg.skills || []).filter(x => {
              if (!x) return false;
              if (MON[x.id || x.name]) return true;   // 野兽自带（含猿类投掷）⇒ 留着
              if (WEAPON_IDS[x.id]) return false;     // 原形武器动作 ⇒ 形态期间不可用
              return true;
            });
          }
          /* 形态期间原形法术全部不可用（技能表已换成野兽的）⇒ 给形态补一颗**附赠动作复原**按钮 */
          tg.skills = (tg.skills || []).concat([{ id: 'wild-shape-off', name: '复原形态', category: 'class',
            target: 'self', consume: 'bonus',
            desc: '附赠动作：从野兽形态复原为原形（原形血量在变形那一刻已保存，复原时读回）。' }]);
          tg.formedFrom = tg.formedFrom || tg.name;   // 记下原形（调查面板看得出「这不是它本来的样子」）
          /* 2026-10-09 用户第 14 条（真机：「调查时不能看到它荒野形态到底是变了什么，判断依据目前只有头像 Emoji」）
             ⇒ 把**形态名**也写进单位（原来只有 formPool.form = 形态 id，面板拿不到中文名）。 */
          tg.formName = mon.name || mid;
          /* 2026-10-21 用户（真机）：「现在只能通过日志和 emoji 头像判断变了个什么东西，不太方便，
             建议所有荒野形态（**敌人德鲁伊也要有**），名字后面带括号（目标物种），比如：玛法里奥（巨海马）」。
             ⇒ 直接改单位名（而不是逐处改渲染）：日志 / 头像牌 / 技能条 / 调查面板 / 客机镜像
             全都会自动带上；复原时由 formBackup.snap.name 读回。 */
          {
            const baseName = (tg.formBackup && tg.formBackup.snap && tg.formBackup.snap.name) || tg.formedFrom || tg.name;
            tg.name = String(baseName).replace(/（[^（）]*）\s*$/, '') + '（' + (mon.name || mid) + '）';
          }
          tg.hp = Math.max(1, tpl.hp || tpl.maxHp || 1);   // 真机⑮②：形态自带**一管独立的血** = 目标物满血
          tg.formPool = { restoreHp: tg.formBackup.snap.hp, form: mid };
          core.addEffect(tg, { id: effId, name: '变身（' + (s.name || s.id) + '）', tags: ['transform', 'shapeshift'],
            duration: s.durationRounds || -1, casterId: sr.attacker.id,
            transform: Object.assign({ shapeshift: true, form: mid }, s.transform || {}) });
          log('🐾 ' + tg.name + ' 变形为「' + (mon.name || mid) + '」（形态 ' + tg.maxHp + ' HP；原形 ' +
            tg.formPool.restoreHp + ' HP 已记住，复原时读回）');
        } else log('⚠ 变身失败：找不到形态「' + mid + '」（OD.MONSTERS 里没有）');
      }
    }
    if (!s) return;
    /* 2026-10-06 真机⑥（骸骨易位）：swap:true = 施法者与目标**交换位置**（不是伤害法术）。
       任一侧落点被别的活单位占着 ⇒ 拒绝并写日志（不静默挪位——挪了就不是"交换"了）。 */
    if (s.swap && sr.attacker) {
      const stg = (sr.results || []).map(r => r && r.target).filter(Boolean)[0];
      if (stg && stg !== sr.attacker) {
        const a2 = sr.attacker;
        const ax = a2.x, ay = a2.y;
        const taken = (who, nx, ny) => (B.units || []).some(o => o !== who && o !== a2 && o !== stg && !o.isDead &&
          Math.hypot(o.x - nx, o.y - ny) <= tokenRadius(o) + tokenRadius(who));
        if (taken(a2, stg.x, stg.y) || taken(stg, ax, ay)) {
          log('🦴 「' + (s.name || s.id) + '」交换失败——有一侧落点被占（换不了）');
        } else {
          a2.x = stg.x; a2.y = stg.y; stg.x = ax; stg.y = ay;
          log('🦴 ' + a2.name + ' 与 ' + stg.name + ' **交换了位置**（' +
            Math.round(ax / CELL) + ',' + Math.round(ay / CELL) + ' ⇄ ' + Math.round(a2.x / CELL) + ',' + Math.round(a2.y / CELL) + '）');
          render();
          mpBroadcastBattle();
        }
      }
    }
    // 效果附加：无豁免类（祝福/猎人印记/加速术等）视图层附加；
    // 带 save 的效果（灾祸/妖火/命令术）由 core 在豁免失败时附加（2026-08-22 统一到规则层）
    if (s.applyEffects && sr.results.length && !s.save) {
      sr.results.forEach(r => {
        const t = r.target;
        if (!t || !t.isAlive || !r.hit) return;
        s.applyEffects.forEach(ef => core.addEffect(t, ef));
      });
    }
    /* 强制位移：推离（雷鸣波 push）/ 拉近（荆棘之鞭 pull）/ **斥力吐息（s.displace）**——
       沿施法者连线方向，落点碰撞则逐格回退。
       2026-10-13（用户：「斥力吐息…做，接着做」）：技能可以**用英尺**给位移距离（`displace:{feet,dir:'away'}`），
       语义与 push 完全一致（都是从施法者往目标外侧推），只是单位不同——
       `push` 的语义是"格数"（战技/雷鸣波），斥力吐息原文写的是"推后 30/40/60 尺"，换算成格会丢精度。
       ⚠ 带 save 的技能（斥力吐息 = 力量豁免）也要走到这里：豁免失败的 r.hit === false ⇒ 判据是
         「有 save 时看 `r.saved === false`，无 save 时看 `r.hit`」（原实现只认 r.hit ⇒ 豁免型位移恒不触发）。 */
    /* 2026-10-20 用户第 15 条：斥力魔爆由施法者自由开关——关掉时**只有伤害、没有位移**。
       （判据只看魔能爆的 push/pull：那是祈唤改写的字段；别的技能（雷鸣波/荆棘之鞭）不受这个开关影响。） */
    /* ⚠ 只关**斥力**（push）：哈达之攫是另一条祈唤（pull），不能被这个开关误伤；
       两条都选时视图层本来以 pull 为准（见 data.js），所以"有 pull"就照常走。 */
    const repelOff = !!(s.id === 'eldritch-blast' && s.push && !s.pull && B.repelBlast === false);
    if (repelOff) {
      log('💥 斥力魔爆已关闭——「' + (s.name || '魔能爆') + '」不再推离目标');
    } else if ((s.push || s.pull || (s.displace && s.displace.feet)) && sr.attacker) {
      const src = sr.attacker;
      const dist = s.displace ? (Number(s.displace.feet) || 0) * PX_PER_FEET : (s.push || s.pull) * CELL;
      sr.results.forEach(r => {
        if (!r.target || r.target.isDead || r.target === src) return;
        /* 命中判据：**有豁免 ⇒ 豁免失败才算**（斥力吐息：`r.saved === false`）；
           无豁免 ⇒ 看攻击是否命中（雷鸣波/战技）。⚠ `saved` 是结果对象上的字段，不是 target 上的。 */
        const landed = s.save ? (r.saved === false) : !!r.hit;
        if (!landed) return;
        const t = r.target;
        const d = Math.hypot(t.x - src.x, t.y - src.y) || 1;
        const sign = s.pull ? -1 : 1;   // 拉近 = 反向（目标移向施法者）
        const ux = (t.x - src.x) / d, uy = (t.y - src.y) / d;
        let px = t.x + sign * ux * dist, py = t.y + sign * uy * dist;
        /* 2026-10-20 用户第 16 条（真机：「所有强行位移的技能，会把单位推/拉到墙里」）——
           改成**按头像圆与墙面/障碍/其他单位求切点**（二分到亚像素），落点一定在墙外、
           且贴着墙面停住。原来的 4 次 25% 回退既可能仍落在墙里，也可能离墙老远。 */
        const free = clampDisplacement(t, px, py);
        if (free.clipped) log('↩ ' + t.name + ' 被墙/障碍挡住——停在墙外（不是被推进墙里）');
        px = free.x; py = free.y;
        if (Math.hypot(px - t.x, py - t.y) > 4) core.displaceUnit(t, px, py, s.name);
      });
    }
    // 召唤生物（2026-08-22）：战斗内生成友方单位（玩家控制），插入施法者之后的先攻位置；
    // 类型 = B.summonPick（选择弹层），落点 = B.summonPicks（2026-08-24 逐个指定地面位置——每个召唤物一个位置，
    // 位置不足时循环首位置）
    if (s.summon && sr.attacker) {
      const sm = Object.assign({}, s.summon, { id: B.summonPick || s.summon.id });
      const cnt = s.summon.count || 1;
      const picks = B.summonPicks || (B.lastCastPos ? [B.lastCastPos] : null);
      for (let i = 0; i < cnt; i++) summonUnit(sr.attacker, sm, picks ? picks[i % picks.length] : null);
      B.summonPick = null;
      B.summonPicks = null;
    }
    if (s.groundFx && B.lastCastPos) {
      // casterId：死云/焚云标记施法者——2026-09-05 起云由施法者动作引动（steerCloud），不再自动飘移
      addGroundFx(Object.assign({}, s.groundFx, { x: B.lastCastPos.x, y: B.lastCastPos.y, casterId: sr.attacker && sr.attacker.id }));
      /* 2026-10-09 用户第 4 条：**跟随型**光环放下的那一刻就对中施法者**（不等下一次回合 tick）——
         用户报的"圆心不在自己脚下"就是这里：落点曾取鼠标处 / 回合才开始跟随。 */
      syncFollowFx();
    }
    // 墙（2026-08-23）：落点 + 方向（施法者→落点）→ 线形区域
    let freshWall = null;
    if (s.wall && sr.attacker && B.lastCastPos && B.wallDir) {
      freshWall = addWall(s, sr.attacker, B.lastCastPos.x, B.lastCastPos.y, B.wallDir.x, B.wallDir.y, B.wallCells);
      B.wallDir = null; B.wallFrom = null; B.wallCells = 0; B.wallBad = null;
      // 2026-09-16 用户⑫：**出现时伤害**（官方火墙/冰墙/棘墙都有"墙出现时范围内生物豁免/受伤"；
      // 原型此前只在"移动穿过"与"回合开始"结算 → 首放当回合零反馈）。无豁免 = 沿用墙的既有口径。
      if (freshWall && freshWall.dice) {
        units().forEach(c => {
          if (!c || c === sr.attacker || c.isDead || c.isDown) return;
          if (!R.CombatCore.hitWall(freshWall, c.x, c.y, CELL, tokenRadius(c))) return;   // 与回合开始同一判据
          const dmg = rollDiceStr(freshWall.dice);
          log(c.name + ' 在「' + freshWall.name + '」出现时受到 ' + dmg + ' 点伤害');
          core.applyEnvDamage(c, dmg, freshWall.name);
        });
      }
    }
    const pts = [];
    // 2026-09-05 元素反应触发点净化：lastCastPos 仅当本次施法确实产生落点才入列（area / 单体带地面效果 / 墙）。
    // 纯单体技能（冷冻射线等）不写 lastCastPos——原样残留上一发火球落点 → "冰法术熄灭战场远处的火焰"
    if (B.lastCastPos && (s.target === 'area' || s.groundFx || s.wall)) pts.push(B.lastCastPos);
    /* 2026-10-13 真机 A5（用户：「闪电箭打水面没有感电」）：
       ① **打空（miss）也要触发地形反应**——原来只收 r.hit，而闪电箭是「远程攻击检定 + 豁免」的混合口径，
          攻击检定一旦打空，脚下那片水面就**整条不反应**（日志里什么都没有，看着像反应没实现）；
       ② **施法者自己的位置**也是触发点——元素法术从手里发出，自己站在水里同样该被自己的电系法术波及。
       ⚠ 仍然跳过 isDead（尸体坐标是死前的位置，不该再拿它当地形触发点）。 */
    if (sr.attacker && sr.attacker.x != null) pts.push({ x: sr.attacker.x, y: sr.attacker.y });
    (sr.results || []).forEach(r => {
      if (r.target && !r.target.isDead && r.target.x != null) pts.push({ x: r.target.x, y: r.target.y });
    });
    if (pts.length) elementReactions(s, pts, freshWall);
  }

  /** 2026-10-06 真机⑪：把怪物库的一条记录**当成召唤模板**用（字段名对齐 OD.SUMMONS 的形状）。 */
  function monsterAsSummon(id) {
    const m = OD.findMonster && OD.findMonster(id);
    if (!m) return null;
    return {
      name: m.name, avatar: m.avatar, size: m.size, speed: m.speed, dex: m.dex,
      hp: m.hp != null ? m.hp : (m.maxHp || 1), maxHp: m.maxHp != null ? m.maxHp : m.hp,
      ac: m.ac, attackBonus: m.attackBonus, damageDice: m.damageDice, damageBonus: m.damageBonus,
      undead: (m.tags || []).indexOf('不死生物') >= 0, ranged: !!m.ranged,
      multiAttack: m.multiAttack, actions: OD.resolveAbilities(m).actions, desc: m.desc   // 片 3：引用式动作先物化
    };
  }
  /* 召唤生物（2026-08-22）：OD.SUMMONS 数据 → Combatant（isPlayer=玩家控制），
     落点 = B.lastCastPos（玩家点击位置，碰撞则 8 方向找空位）；插入先攻（施法者之后）；战斗结束随 finish 清理 */
  let summonSeq = 0;
  function summonUnit(caster, sm, pos) {
    /* 2026-10-06 Phase 2（`summon.origin='corpse'`）：作者要「指定尸体位」⇒ 落点吸附到**最近的尸体**上
       （`B.deaths` 这一轮补了坐标）。2 格内没有尸体就退回玩家点选的位置并写日志：**不静默、也不阻断**。 */
    if (sm && sm.origin === 'corpse') {
      const px0 = pos ? pos.x : caster.x, py0 = pos ? pos.y : caster.y;
      let best = null, bd = Infinity;
      (B.deaths || []).forEach(d => {
        if (!d || d.x == null || d.y == null) return;
        const dd = Math.hypot(d.x - px0, d.y - py0);
        if (dd < bd) { bd = dd; best = d; }
      });
      if (best && bd <= CELL * 2) { pos = { x: best.x, y: best.y }; log('🦴 ' + sm.id + ' 从尸体（' + best.name + '）处出现'); }
      else log('⚠ ' + sm.id + ' 需要尸体，但 2 格内没有尸体——落在点选位置');
    }
    /* 2026-10-06 真机⑪：召唤 id 在 OD.SUMMONS 里找不到时**回落到 OD.MONSTERS** ——
       「MOD 法术引用怪物库里的怪」是最自然的写法（骷髅牛头人就在库里，只是没登记进召唤表），
       原来直接报「召唤数据缺失」= 作者写了不生效。这也是「MOD 内容含怪物」的第一个接缝。 */
    const data = (OD.SUMMONS && OD.SUMMONS[sm.id]) || monsterAsSummon(sm.id);
    if (!data) { log('⚠ 召唤数据缺失：' + sm.id + '（召唤表与怪物库里都没有）'); return; }
    // id 防重复（2026-08-24 修）：上一场战斗的召唤物已保留入队（id 如 'summon-skeleton-1'），
    // 序号从 1 重数会与队伍中旧召唤物撞 id → 写回/调查/先攻全部错乱——递增到全局唯一为止
    let id;
    do { id = 'summon-' + sm.id + '-' + (++summonSeq); } while (B.units.some(u => u.id === id));
    // 2026-09-02 敌方施法者召唤 = 敌方随从（isPlayer=false + foeSummon——进敌方 AI 自动行动轮，
    // 不参与队伍写回/长休消散/玩家召唤物逻辑）；玩家召唤维持 isPlayer=true 原语义
    const foeSide = !caster.isPlayer;
    const c = new R.Combatant({
      id,
      name: data.name, maxHp: data.hp, hp: data.hp, armorClass: data.ac,
      attackBonus: data.attackBonus, damageDiceSides: diceSides(data.damageDice), damageCount: diceCount(data.damageDice),   // 2026-08-31 修：召唤物多骰（熊 2d10/水元素 4d8 只掷 1 骰）
      damageBonus: data.damageBonus,
      isPlayer: !foeSide, avatar: data.avatar, size: data.size || 'Medium', speed: data.speed || 30, dex: data.dex || 10,
      summoned: true, undead: !!data.undead,
      owner: caster.owner   // 2026-08-30 修：召唤物归属施法者（客机召唤物各控各的——原缺省 host 客机无法操作）
    });
    c.foeSummon = foeSide;   // 2026-09-02 构造器白名单丢自定义字段（同 ranged 教训）——事后赋值
    /* 2026-11-14 W1-05：召唤物同享有令牌图（召唤表 id 与怪物库 id 同名时） */
    if (OD.findMonster && OD.findMonster(sm.id)) c.monId = sm.id;
    /* 2026-10-06 Phase 2（召唤三件套）：`sm` 就是技能里的 `summon` 对象 ⇒ 把作者填的 extras 带到单位上。
       ⚠ 构造器白名单会丢自定义字段，所以必须**事后赋值**（同上面 foeSummon 的教训）。 */
    c.taunt = !!sm.taunt;        // 吸引敌人攻击（敌方 AI 目标池提权，见 scheduleEnemyAct）
    c.light = sm.light || null;  // Phase 2（summon.light）：自带光源 { radius, color }——纯视觉，render 里画光圈
    c.ranged = !!data.ranged;   // 远程型标记（2026-08-24 修：写回队伍时保留——否则二次进战斗 buildSkills 不挂射箭）
    c.proneImmune = !!data.proneImmune;   // 免疫倒伏（2026-08-25：水/土/气元素召唤物冰面豁免跳过）
    // 2026-08-25 修：cls 空（原 'fighter' 硬编码致召唤物误挂战斗喘息——骷髅用战斗喘息不合理；
    // 战士职业动作只给明确战士职业的玩家角色）
    c.skills = OD.buildSkills({ cls: '', race: '', inventory: [], ranged: c.ranged });   // 远程型（骷髅弓箭手）挂射击
    c.skills = c.skills.filter(s => s.id !== 'throw');   // 2026-09-01 修：投掷是 buildSkills 全员通用动作——召唤物无物品/装备（狼"居然能投掷"根因）
    // 2026-09-16 用户⑪：召唤物加「驱逐召唤物」——**自己回合**自由驱散（不耗动作/附赠）。
    // 用 `consume:'free'` + `target:'self'`：AI 池按 `consume==='action'` 过滤，天然不会自动放（用户要求"不要加入 AI 随机选择"）。
    if (!c.skills.some(s => s.id === 'dismiss-summon')) {
      c.skills.push({ id: 'dismiss-summon', name: '驱逐召唤物', category: 'class', target: 'self', consume: 'free',
        desc: '职业动作（召唤物）：让它离开战场（不消耗动作/附赠；主人可随时遣散）。需**再点一次确认**。' });
    }
    // 官方动作挂接（2026-08-25 用户：元素多重攻击——水/火/土/气元素 2 段撞击，同 buildEnemies）
    c.hits = data.multiAttack || 1;
    /* 2026-10-12（L1）：与 buildEnemies 同一个转换器（`multiNote:false` = desc 不附多重攻击段数）。 */
    c.skills.push(...OD.monsterSkillsOf(data, { multiNote: false }));
    // 召唤物施法（extraSkills + 施法型动作）：不查法术位（scrollCast 拷贝）
    c.skills = c.skills.map(s => (s.category === 'spell' || s.category === 'cantrip')
      ? Object.assign({}, s, { scrollCast: true }) : s);
    syncBasicHits(c);   // 普攻技能段数跟单位 hits（AI 若选「近战攻击」保持 multiAttack 段数）
    // 落点：2026-08-24 指定位置（pos，多召唤物逐个）→ B.lastCastPos → 施法者身边；被占用则 8 方向找空位
    const lx = pos ? pos.x : (B.lastCastPos ? B.lastCastPos.x : caster.x + CELL);
    const ly = pos ? pos.y : (B.lastCastPos ? B.lastCastPos.y : caster.y);
    /* ⚠ 2026-10-06 真机⑲：`summonFx` **必须在落点定完之后**才调（见本函数尾部）——
       原来它在这里、挪位之前 ⇒ 尸体格被占时"绿圈画在尸体上、骷髅落在旁边"，
       用户看到的就是「骷髅没从尸体位置爆出来」。
       ------------------------------------------------------------------
       2026-10-09 用户第 15 项（真机：「召唤物**召唤点位点击位置**，和召唤物**实际出现位置**不一致」）：
       真根因 = ① 点选时算出来的是**原始像素**，而面板标记圈走 `snapToCell`（格心）⇒ 两个坐标天生差半格；
                ② 落点被占时挪位用 `+ dx*CELL*0.85`——既不是格心、也不足一格 ⇒ "圈画在这儿、怪站在半格外"。
       ⇒ 收口：**先试格心**（与标记圈/走位同一套），被占才退到原始位置；再被占才按 8 方向挪**整格**
          （挪到的也是格心）。这样：玩家点选 ⇒ 怪就站在圈心那一格；击杀触发（ corpses 落点）
          ⇒ 仍然优先站在尸体那一格（真机⑲ 的口径），占不下才挪到隔壁格心并写日志。 */
    const snapAll = v => (typeof snapToCell === 'function' ? snapToCell(v) : v);
    const freeAt = (x, y) => !B.units.some(o => !o.isDead && Math.hypot(o.x - x, o.y - y) <= tokenRadius(o) + tokenRadius(c));
    /* 候选集合：① **落点所在格的格心**（玩家点选时落点本来就是格心；onKill 时它是尸体处）
                 ② 落点原样  ③ 8 方向各挪**整格**的格心
       被占就**按离落点的距离**挑最近的空位（不是固定方向序——上边缘那种落点会被甩很远），并写日志。 */
    const inField = (x, y) => {
      const W = (B.scene && B.scene.gridWidth) || 14, H = (B.scene && B.scene.gridHeight) || 9;
      return x >= CELL && y >= CELL && x <= W * CELL - CELL && y <= H * CELL - CELL;   // 与下面环搜同一套边界口径
    };
    /* 落点吸附**只在格心落在场内时**做——顶边/左边那一排的格心会算到界外（如 y=26 的格心是 y=23 < CELL），
       一旦吸附就等于把落点踢出地图、再被环搜拉回一格 ⇒ 召唤物离落点更远（实测 103px 的假红就是这么来的）。 */
    const snapOK = inField(snapAll(lx), snapAll(ly));
    const home = snapOK ? { x: snapAll(lx), y: snapAll(ly) } : { x: lx, y: ly };
    const cand = snapOK ? [home, { x: lx, y: ly }] : [home];

    const gx0 = home.x, gy0 = home.y;
    [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]
      .forEach(([dx, dy]) => cand.push({ x: gx0 + dx * CELL, y: gy0 + dy * CELL }));
    let px = null, py = null;
    {   /* 2026-10-09：按**距离**排序后取最近空位（原来按固定方向序取第一个 ⇒ 上边缘落点会被甩出一格多） */
      const byDist = cand.slice().sort((a, b) =>
        ((a.x - lx) * (a.x - lx) + (a.y - ly) * (a.y - ly)) - ((b.x - lx) * (b.x - lx) + (b.y - ly) * (b.y - ly)));
      for (let i = 0; i < byDist.length; i++) {
        if (!freeAt(byDist[i].x, byDist[i].y)) continue;
        px = byDist[i].x; py = byDist[i].y;
        if (Math.hypot(px - lx, py - ly) > 1) log('✨ ' + c.name + ' 的落点被占——挪到旁边一格');
        break;
      }
    }

    if (px == null) { px = lx; py = ly; }   // 全被占：交给下面的环搜兜底（它保证界内不压障碍）

    c.x = px; c.y = py;
    // 2026-09-02 修（实测单位卡障碍/界外）：召唤落点在障碍内/地图外（墙边点地召唤）→ 就近环搜自由格拉出；
    // 环搜被大量召唤物围满 → 全图逐格兜底——保证落点永在界内且不压障碍
    if (inObstacle(c.x, c.y) || c.x < CELL || c.y < CELL ||
        c.x > ((B.scene && B.scene.gridWidth) || 14) * CELL - CELL || c.y > ((B.scene && B.scene.gridHeight) || 9) * CELL - CELL) {
      const W = (B.scene && B.scene.gridWidth) || 14, H = (B.scene && B.scene.gridHeight) || 9;
      let spot = null;
      for (let r = 1; r <= 12 && !spot; r++) for (let dy = -r; dy <= r && !spot; dy++) for (let dx = -r; dx <= r && !spot; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = c.x + dx * CELL, ny = c.y + dy * CELL;
        if (nx < CELL || ny < CELL || nx > W * CELL - CELL || ny > H * CELL - CELL) continue;
        if (inObstacle(nx, ny)) continue;
        if (B.units.some(o => o !== c && !o.isDead && Math.hypot(o.x - nx, o.y - ny) <= tokenRadius(o) + tokenRadius(c))) continue;
        spot = { x: nx, y: ny };
      }
      if (!spot) {   // 环搜被围满 → 全图扫描首个自由格
        outer:
        for (let gy = 1; gy < H - 1 && !spot; gy++) for (let gx = 1; gx < W - 1 && !spot; gx++) {
          const nx = gx * CELL + CELL / 2, ny = gy * CELL + CELL / 2;
          if (inObstacle(nx, ny)) continue;
          if (B.units.some(o => o !== c && !o.isDead && Math.hypot(o.x - nx, o.y - ny) <= tokenRadius(o) + tokenRadius(c))) continue;
          spot = { x: nx, y: ny };
        }
      }
      if (spot) { c.x = spot.x; c.y = spot.y; }
    }
    /* 2026-10-06 真机⑲：落点被占时**不许静默挪**——写明白挪到哪一格（尸体格被占是最常见的形态）。 */
    if (Math.hypot(c.x - lx, c.y - ly) > 4) {
      log('🦴 ' + (data.name || sm.id) + ' 的落点被占——挪到 (' + Math.round(c.x / CELL) + ',' + Math.round(c.y / CELL) +
        ') 格（原落点 (' + Math.round(lx / CELL) + ',' + Math.round(ly / CELL) + ')）');
    }
    summonFx(c.x, c.y);   // 2026-08-31 C9：召唤圈（绿色扩散环——召唤物不是凭空出现）
    mpBroadcastAnim({ kind: 'summon', x: c.x, y: c.y });   // 2026-08-31 C12：客机召唤圈同步
    c.casterId = caster.id;   // 记录召唤者（战斗结束写回队伍时名片紧跟召唤者）
    B.units.push(c);
    unstackUnit(c);   // 2026-09-02 批量召唤（多只同落点循环）入队即散开，防起点堆叠
    // 先攻：召唤物正常掷先攻（d20 + 敏捷修正），按标准降序插入行动列表——
    // 同分时排同分组末尾（后行动，确定性无歧义）；B.order 与 core.combatants 同步（用 insertCombatant
    // 修正 _actorIndex——直接 splice 数组中间会破坏轮转布局导致回合卡死）
    c.init = d20() + OD.mod(data.dex || 10);
    let ins = B.order.length;
    for (let i = 0; i < B.order.length; i++) {
      if (B.order[i].init < c.init) { ins = i; break; }   // 找到第一个先攻更低的；同分单位保持在前
    }
    B.order.splice(ins, 0, c);
    core.insertCombatant(c, ins);
    log(c.foeSummon
      ? '✊ ' + caster.name + ' 召唤了 ' + c.name + ' 加入敌方（先攻 ' + c.init + '——敌方随从，随战斗结束消散）'
      : '✨ ' + caster.name + ' 召唤了 ' + c.name + '（先攻 ' + c.init + '，战斗结束保留入队，长休消散）');
    render();
  }
  /* ============================================================
     墙的两步放置（2026-09-30 用户口径：点技能 → 点墙的起点 → 鼠标拖方向/长度 → 再点/松开确认终点）
     ------------------------------------------------------------------
     背景：原实现是**一次点击**（点下去同时定起点 + 方向，长度写死在 wall.length），
     没有拖拽定长、也没有「放不下」的红色反馈。这里补齐三件事：
       ① B.wallFrom（起点，吸附格心）——第一次点击只定起点，**不施法**；
       ② 拖拽时把「起点→鼠标」量化成格数（clamp 到 minLength..maxLength）并实时预览；
       ③ 非法（越界 / 太短 / 超射程 / 与已有墙重叠）⇒ 预览转红 + 拒绝确认，并说明原因。
     半球罩（dome）/冰板分段（segments）只做数据与视觉预留，几何仍走 crossWall。
     ============================================================ */
  /** 吸附到格心（墙的起点/终点都对齐格子，避免"半格墙"的观感） */
  const snapToCell = v => Math.round(v / CELL) * CELL + CELL / 2;
  const wallLimits = sk => {
    const w = (sk && sk.wall) || {};
    const max = Math.max(1, w.maxLength || w.length || 6);
    const min = Math.max(1, Math.min(max, w.minLength || 1));
    return { min: min, max: max, width: w.width || 1, range: w.range || 0 };
  };
  /** 点到线段的距离（重叠判定用） */
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    if (!len2) return Math.hypot(px - ax, py - ay);
    let t = ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }
  /** 候选墙：起点 B.wallFrom → 鼠标点 ⇒ { x, y, cells, bad[] }（纯几何，可单测） */
  function wallCandidate(px, py) {
    const sk = B.skillMode || {};
    const lim = wallLimits(sk);
    const a = B.wallFrom || { x: px, y: py };
    let dx = px - a.x, dy = py - a.y;
    const dist = Math.hypot(dx, dy);
    const bad = [];
    let cells = Math.max(1, Math.min(lim.max, Math.round(dist / CELL)));
    if (dist < 1) { dx = 1; dy = 0; bad.push('还没拖出方向'); }
    else { dx /= dist; dy /= dist; }
    if (cells < lim.min) bad.push('太短（至少 ' + lim.min + ' 格）');
    const ex = a.x + dx * cells * CELL, ey = a.y + dy * cells * CELL;
    const st = document.getElementById('battleStage');
    const stageW = (st && st.offsetWidth) || 800, stageH = (st && st.offsetHeight) || 500;
    if (a.x < 0 || a.y < 0 || a.x > stageW || a.y > stageH || ex < 0 || ey < 0 || ex > stageW || ey > stageH) bad.push('越出战场边界');
    const u = cur();
    if (lim.range > 0 && u && Math.hypot(a.x - u.x, a.y - u.y) > lim.range * PX_PER_FEET) bad.push('起点超出射程 ' + lim.range + ' 尺');
    if ((B.groundFx || []).some(g => g.wall && segDist((a.x + ex) / 2, (a.y + ey) / 2, g.wall.ax, g.wall.ay, g.wall.bx, g.wall.by) < CELL * 0.5)) bad.push('与已有墙重叠');
    return { x: ex, y: ey, cells: cells, bad: bad };
  }
  const wallBadText = bad => (bad && bad.length) ? ('⚠ 放不下：' + bad.join('；')) : '';
  /** 墙（2026-08-23）：从落点 (px,py) 沿方向 (dx,dy) 延伸 length 格的线形区域；
      fx.wall = { ax, ay, bx, by, width }；升环每环 +1d8（wall.dice 为 '2d8' 字符串，按次数解析） */
  function rollDiceStr(s) {
    const m = String(s).match(/(\d+)d(\d+)([+-]\d+)?/);
    if (!m) return 0;
    let total = 0;
    for (let i = 0; i < +m[1]; i++) total += 1 + Math.floor(Math.random() * +m[2]);
    return total + (+(m[3] || 0));
  }
  function addWall(s, caster, px, py, dx, dy, cells) {
    const w = s.wall;
    /* 2026-09-30：cells = 拖动定出的实际格数（缺省回落到数据的 length）——
       预览用的是它、落墙也必须用它，否则「看着 2 格、放下 6 格」。 */
    const n = (cells && cells > 0) ? cells : w.length;
    const L = n * CELL;
    const fx = {
      wall: { ax: px, ay: py, bx: px + dx * L, by: py + dy * L, width: w.width || 1 },
      segments: w.segments || 1,   // 2026-09-30：冰墙的「几块冰板」——视觉分板，几何仍按整条线段（crossWall 零改动）
      type: 'wall-' + (w.tags[0] || 'force'), name: s.name, tags: w.tags,
      dice: w.dice, block: !!w.block, remaining: w.duration || 3, duration: w.duration || 3,
      srcSkill: s.id, casterId: caster.id
    };
    // 升环伤害：perDice = 每升一环 +1d8（火墙/冰墙/棘墙）
    if (s.upcast && s.upcast.perDice && B.wallRing) {
      const extra = Math.max(0, B.wallRing - (s.level || 0));
      if (extra > 0 && fx.dice) {
        const m = String(fx.dice).match(/^(\d+)d(\d+)/);
        if (m) fx.dice = (+m[1] + extra) + 'd' + m[2];
      }
    }
    B.wallRing = null;
    fx.born = true;   // 2026-08-31 C10：首次渲染播生成动画
    B.groundFx.push(fx);
    log(s.name + ' 在战场中竖立起来（' + fx.remaining + ' 回合，' +
      (fx.block ? '阻挡移动' : '穿过受 ' + fx.dice + ' 伤害') +
      (fx.dice ? '，墙内每回合再受 ' + fx.dice + ' 伤害' : '') + '）');
    return fx;   // 2026-09-05 元素反应：返回新墙供本次施法的触发面判定（勿扫全量旧墙）
  }
  function addGroundFx(fx) {
    fx.remaining = fx.duration != null ? fx.duration : 3;
    // 2026-09-06 用户拍板：同类型地形不再做"圆心重合抑制"——每发施法各自独立成圈（可覆盖/叠层），
    // 重叠区由各圈各自结算（tick 伤害/荆棘移动伤害按圈数叠加）；原抑制刷新 remaining 语义作废
    fx.born = true;   // 2026-08-31 C10：首次渲染播生成动画
    B.groundFx.push(fx);
    log(fx.name + ' 覆盖了地面（' + fx.remaining + ' 回合' + (fx.tags.includes('difficult-terrain') ? ' · 劣势地形' : '') + '）');
  }
  /** 2026-10-09 用户第 4 条：「后续移动没有跟随头像**插值动画**移动」——
      跟随型地形/光环（`fx.follow`：负能领域/灵体卫士/绑定自身的 MOD 光环）要在**移动动画的每一帧**
      就跟到施法者脚下。原来只在回合 tick 里同步一次（`tickFxDuration`）⇒ 走一路、圈留在原地。
      ⇒ 抽成这两个小函数：**动画帧里调 syncFollowFx()**（零随机、零副作用，只改坐标）；
        tick 里仍调一次（保持"回合开始也对齐"的既有语义，两处同一根线）。 */
  function syncFollowFx() {
    if (!B || !Array.isArray(B.groundFx)) return;
    B.groundFx.forEach(fx => {
      if (!fx || !fx.follow || !fx.casterId) return;
      const owner = (B.units || []).find(x => x.id === fx.casterId);
      if (owner) { fx.x = owner.x; fx.y = owner.y; }
    });
  }
  /** 每轮递减地形时长，到 0 消散 */
  function tickFxDuration() {
    /* 2026-10-01【手册与数据库】MOD 字段 followCaster ⇒ groundFx.follow（用户第 6i 条「绑定自身：直接实现一下」）：
       打了 follow 的地形/光环每回合跟到施法者脚下（灵体卫士那类）。官方地形数据没有 follow ⇒ 零行为变化。
       2026-10-09 用户第 4 条：抽成 syncFollowFx（移动动画帧里也调它，见该函数注释）。 */
    syncFollowFx();
    // 2026-09-05 云不再自动飘移：死云/焚云位置由施法者在其回合用 1 动作引动（steerCloud，官方规则）；
    // 云雾术官方不可移动（fog 无 moving 标记）。fx.moving 保留为数据标记（移云按钮资格判断用）
    B.groundFx.forEach(fx => fx.remaining--);
    const gone = B.groundFx.filter(fx => fx.remaining <= 0);
    gone.forEach(fx => { B.groundFx.splice(B.groundFx.indexOf(fx), 1); log(fx.name + ' 的效果消散了'); });
  }
  /** 荆棘丛生移动伤害（2026-09-01 官方规则：生物在荆棘上移动每 5 尺受 2d4 穿刺——释放无伤、站立无伤）：
      线段裁剪求"走进去的距离"，按单位跨段累计（u._thornAcc），每满 5 尺掷 2d4；飞行免疫；
      moveUnit 与 approachAlongPath 每段移动后调用（共享——AI/玩家/召唤物同规则） */
  function applyThornWalk(u, ax, ay, bx, by) {
    if (core.hasTag(u, 'fly')) return;
    let inside = 0;
    B.groundFx.forEach(fx => {
      if (fx.type !== 'thorn-ground') return;
      const r = fx.radius * CELL + tokenRadius(u);   // 边缘判定（同 tickGroundFx：头像圆与荆棘圆相交）
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      if (len2 <= 0) return;
      const ex = ax - fx.x, ey = ay - fx.y;
      const b2 = ex * dx + ey * dy;
      const c2 = ex * ex + ey * ey - r * r;
      const disc = b2 * b2 - len2 * c2;
      if (disc <= 0) return;
      const sq = Math.sqrt(disc);
      const t0 = Math.max(0, (-b2 - sq) / len2), t1 = Math.min(1, (-b2 + sq) / len2);
      if (t1 <= t0) return;
      inside += Math.hypot(dx, dy) * (t1 - t0) / PX_PER_FEET;   // 段内在荆棘内走过的尺数
    });
    if (inside <= 0) return;
    u._thornAcc = (u._thornAcc || 0) + inside;
    while (u._thornAcc >= 5) {
      u._thornAcc -= 5;
      const dmg = rollDiceStr('2d4');
      log(u.name + ' 在荆棘丛生中移动受 ' + dmg + ' 点穿刺伤害');
      core.applyEnvDamage(u, dmg, '荆棘丛生');
    }
  }

  /* ---------------- 2026-09-10 连接特效（tether）：持续连线渲染 + 终止判定 + AI 续伤 ---------------- */
  /** 持续连线渲染（巫术箭闪电弧/汲能术触须/心灵点线）——每次 render 全清重建，坐标用内容坐标
      （随 token 移动自动对齐，与 .multi-line/.summon-line 同款；无每帧循环）。
      ⚠ SVG 必须 setAttribute('class')——直接赋 className 无效（曾致残留 bug，见多选虚线实现注释） */
  function renderTethers(stage) {
    stage.querySelectorAll('.tether-line').forEach(el => el.remove());
    const ls = links();
    if (!ls.length) return;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'tether-line');
    svg.setAttribute('width', stage.offsetWidth || 800);
    svg.setAttribute('height', stage.offsetHeight || 500);
    svg.innerHTML = ls.map(l => {
      const a = units().find(c => c.id === l.aId);
      const b = units().find(c => c.id === l.bId);
      if (!a || !b) return '';
      const col = l.color || '#9fd8ff';
      const nx0 = -(b.y - a.y), ny0 = (b.x - a.x);
      const len = Math.hypot(nx0, ny0) || 1;
      let geom;
      if (l.style === 'mind') {
        geom = '<line x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y +
          '" stroke="' + col + '" stroke-width="2" stroke-dasharray="3,7" class="tether-mind"/>';
      } else if (l.style === 'tendril') {
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        geom = '<path d="M' + a.x + ' ' + a.y + ' Q' + (mx + nx0 / len * 10) + ' ' + (my + ny0 / len * 10) + ' ' + b.x + ' ' + b.y +
            '" fill="none" stroke="' + col + '" stroke-width="3" class="tether-tendril" opacity="0.85"/>' +
          '<path d="M' + a.x + ' ' + a.y + ' Q' + (mx - nx0 / len * 10) + ' ' + (my - ny0 / len * 10) + ' ' + b.x + ' ' + b.y +
            '" fill="none" stroke="' + col + '" stroke-width="1.5" class="tether-tendril" opacity="0.6"/>';
      } else {   // arc 闪电弧：确定性锯齿（不用随机数——否则每次 render 抖动跳变）
        const pts = [];
        for (let i = 0; i <= 8; i++) {
          const t = i / 8;
          const off = (i === 0 || i === 8) ? 0 : Math.sin(i * 2.4) * 7;
          pts.push((a.x + (b.x - a.x) * t + nx0 / len * off).toFixed(1) + ',' + (a.y + (b.y - a.y) * t + ny0 / len * off).toFixed(1));
        }
        geom = '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + col +
          '" stroke-width="2.5" class="tether-arc" style="filter:drop-shadow(0 0 4px ' + col + ')"/>';
      }
      return geom +
        '<circle cx="' + a.x + '" cy="' + a.y + '" r="5" fill="none" stroke="' + col + '" opacity="0.8"/>' +
        '<circle cx="' + b.x + '" cy="' + b.y + '" r="5" fill="none" stroke="' + col + '" opacity="0.8"/>';
    }).join('');
    stage.appendChild(svg);
  }
  /** 连接 LOS（全身掩护）终止——core 无场景数据，此判定在视图层（房主权威；客机读快照 links 渲染） */
  function tickTethers() {
    if (B.remote || !core) return;
    core.links().filter(l => l.needsLos).slice().forEach(l => {
      const a = core.combatants.find(c => c.id === l.aId);
      const b = core.combatants.find(c => c.id === l.bId);
      if (a && b && lineBlockedByObstacle(a.x, a.y, b.x, b.y)) core.dropLink(l.id, '目标处于全身掩护');
    });
  }
  /** 客机：从快照 link 条目构造续伤技能（与 core.zapSkillFor 同构——客机无 core） */
  function zapFromLink(l) {
    const m = String(l.dice || '1d12').match(/^(\d+)d(\d+)$/);
    return { id: l.kind + '-zap', name: l.zapName || (l.skillName + '·续伤'), category: 'action', target: 'unit',
      consume: 'bonus', range: 60, autoHit: true, tetherZap: true,
      damageCount: m ? +m[1] : 1, damageDiceSides: m ? +m[2] : 12, damageBonus: 0,
      tags: l.tags || [], lifesteal: !!l.lifestealHalf };
  }
  /** AI 连接续伤（巫术箭 2024）：主攻击前先用附赠动作维持连接。
      返回 false=无链接/不可用；'ended'=续伤致死已推进回合（调用方直接 return）；true=已续伤继续行动 */
  function tryLinkZap(u) {
    if (!core || B.remote || !u) return false;
    const z = core.zapSkillFor(u);
    if (!z || !z.target || core.bonusUsed) return false;
    core.performSkill(u, z.skill, [z.target], { noAutoEnd: true });
    if (z.target.isDead || z.target.isDown) { core.advanceTurn(); return 'ended'; }
    return true;
  }
  /** 客机：从快照 recurring 条目构造「续放」技能（与 core.recastSkillFor 同构——客机无 core） */
  function recastFromEntry(r) {
    return {
      skill: Object.assign({}, r.skill, {
        id: r.kind + '-recast', name: r.name, category: 'action', consume: 'action',
        recurringCast: true, recurringRing: r.ring, concentration: false
      }),
      ring: r.ring
    };
  }
  /** 回合开始：当前行动者所在的地形结算（灼烧 dot / 冰面倒伏豁免 / 毒云沉默映射效果） */
  function tickGroundFx(u) {
    if (u.isDead) return;
    const fxList = B.groundFx.filter(fx => Math.hypot(u.x - fx.x, u.y - fx.y) <= fx.radius * CELL + tokenRadius(u));
    fxList.forEach(fx => {
      /* 2026-10-06 真机⑥（负能量场）：**跟随型光环**（`aura` 由 derive 投影成 groundFx + auraTick）——
         回合开始时按 `branchBy` 分支：**命中的**（亡灵）回复 dice、**其余**受伤 dice。
         原来 aura 在模型里标着"引擎未实现"，而"跟随 + 每回合"这套机器**早就有了**（tickFxDuration 的 follow）。 */
      if (fx.aura) {
        /* 作者写 `perTurn:false` = 这个光环**不做每回合结算**（只当范围标记用，如恐惧骷髅那条）。 */
        const perTurn = fx.aura.perTurn !== false;
        const mine = unitTypeMatch(u, fx.aura.branchBy);
        const dice = fx.aura.dice || fx.dice || '';
        if (perTurn && dice) {
          if (mine) {
            const heal = rollDiceStr(dice);
            const before = u.hp;
            u.hp = Math.min(u.maxHp, u.hp + heal);
            log('🌑 ' + u.name + ' 在' + fx.name + '中回复 ' + (u.hp - before) + ' 点生命（' + (fx.aura.branchBy || '同类') + '增益）');
            core._fire(core._listeners.combatantChanged, u);
          } else {
            const dmg = rollDiceStr(dice);
            log(u.name + ' 在' + fx.name + '中受到 ' + dmg + ' 点' + (fx.dmgLabel || '') + '伤害');
            core.applyEnvDamage(u, dmg, fx.name);
          }
        }
        return;   // 光环自己结算过 ⇒ 不再走下面的通用伤害（否则同一次回合开始扣两次）
      }
      if (fx.applyEffect) core.addEffect(u, fx.applyEffect);   // 毒云→中毒 / 沉默场→沉默 / 黑暗→目盲
      // 区域持续伤害（灼烧地面 1d4 / 感电场 1d4 / 警戒之箭 2d8，2026-08-23 通用 dice）
      // 2026-09-01 云类豁免：fx.save 存在 → 官方豁免结算（死云/焚云 体质/敏捷失败 5d8/10d8 减半；臭云失败呕吐浪费动作）
      if ((fx.dice || fx.save) && (fx.tags.includes('burning') || fx.tags.includes('electric') || fx.tags.includes('trap'))) {
        if (fx.save) {
          const r = core._resolveSave(u, u, { stat: fx.save.stat, dc: fx.save.dc, type: fx.save.type, dice: fx.dice, halfOnSuccess: !!fx.save.halfOnSuccess }, null);
          if (!r.saved && fx.save.nauseate) {   // 臭云：豁免失败 → 呕吐蹒跚（inactive 浪费本回合动作）
            core.addEffect(u, { id: 'nauseated', name: '呕吐', tags: ['inactive'], duration: 1 });
            log(u.name + ' 在' + fx.name + '中呕吐蹒跚——本回合动作浪费了！');
          }
        } else {
          const dmg = rollDiceStr(fx.dice);
          log(u.name + ' 站在' + fx.name + '上受到 ' + dmg + ' 点' + (fx.dmgLabel || '') + '伤害');
          core.applyEnvDamage(u, dmg, fx.name);
        }
      }
      // 冰面（fx.prone）豁免已移出回合开始：改为"在冰面上移动时"触发（见 moveUnit），站着不动不检定
    });
    // 墙（2026-08-23）：站在墙内每回合开始受 dice 伤害（火墙 2d8 火 / 冰墙 2d8 寒 / 棘墙 2d8 挥砍；力场墙无伤）
    B.groundFx.filter(fx => fx.wall && fx.dice).forEach(fx => {
      if (!R.CombatCore.hitWall(fx, u.x, u.y, CELL, tokenRadius(u))) return;
      const dmg = rollDiceStr(fx.dice);
      log(u.name + ' 在' + fx.name + '内受到 ' + dmg + ' 点伤害');
      core.applyEnvDamage(u, dmg, fx.name);
    });
  }
  /** 2026-10-13（真机 A5）：最近一次元素反应的现场快照——`OD.battle.diagGround()` 读它。
      ⚠ 只读诊断，**不参与任何结算**（写它本身零副作用、零随机）。 */
  let LAST_REACT = null;
  /**
   * 元素反应：元素魔法对劣势地形的改变（2026-08-22 扩展）
   * 触发点 pts = 范围落点 + 单体命中目标位置 + **施法者自身位置**（2026-10-13 A5：Miss 也触发）；
   * 关系表：
   *   火 → 冰面：融化为一滩水（可再被电击通电）
   *   火 → 油面：点燃为燃烧地面（劣势 + 每回合 1d4 火伤）
   *   火 → 荆棘：烧毁
   *   冰 → 灼烧地面：熄灭消失
   *   电 → 水面：通电为感电场
   */
  function elementReactions(skill, pts, freshWall) {
    /* 2026-10-09 用户第 36/37 条（真机：「**火墙术不能消散冰面**」+「排查所有元素反应是否触发」）——
       **真根因**：墙类法术的元素标签写在 `skill.wall.tags` 里（火墙 = wall.tags:['fire']），
       而这里只读 `skill.tags` ⇒ **所有墙法术一次都没触发过元素反应**（火墙化冰面/冰墙熄火）。
       ⇒ 标签口径改成"技能标签 ∪ 墙标签"（新竖起来的墙才会走到这里，见 freshWall 注释）。 */
    const tags = (skill.tags || []).concat((freshWall && freshWall.tags) || [], (skill.wall && skill.wall.tags) || []);
    const isFire = tags.indexOf('fire') >= 0;
    const isCold = tags.indexOf('cold') >= 0;
    const isElectric = tags.indexOf('electric') >= 0;
    /* 2026-10-13 真机 A5：**留下诊断现场**（OD.battle.diagGround() 读它）——
       真机报「没有感电」时，一眼就能分清是「压根没水面」「元素标签没认出来」还是「触发点不在圈里」。 */
    LAST_REACT = { at: Date.now(), skill: (skill && skill.name) || '', tags: tags.slice(),
      pts: (pts || []).map(p => ({ x: Math.round(p.x), y: Math.round(p.y) })),
      grounds: B.groundFx.map(f => f.type), changed: [] };
    if (!isFire && !isCold && !isElectric) return;
    // 墙（2026-08-23）：新竖起的墙（本次施法产物）作为触发面——线段与地面圈相交即触发
    // （火墙化冰面/点燃油面、冰墙熄灭灼烧地面；力场墙/棘墙无元素 tag 不参与）
    // 2026-09-05 净化：只取 freshWall——原扫 B.groundFx 全量同元素墙，任何冷/火法术都会经旧墙扫全场
    const wallSegs = freshWall && freshWall.wall ? [freshWall.wall] : [];
    B.groundFx.slice().forEach(fx => {
      const before = fx.type;   // 2026-10-13 A5 诊断：记下这一圈的"反应前类型"
      // 2026-09-05 触发距离收紧：
      //  AOE（skill.radius>0）→ 爆炸圈与地形圈相交（圆心距 ≤ r地形 + r爆炸）；
      //  单体命中/锥形端点/墙起点 → "点"触发——须落入地形圈内（≤ r地形 + 半格容差）。
      //  原统一默认 +1 格缓冲：点触时圈外 5 尺也会把整圈（如 20 尺灼烧地面）一次性全部清除
      const blastR = (skill.radius || 0) * CELL;
      const pointR = fx.radius * CELL + CELL * 0.6;
      const hit = pts.some(p => Math.hypot(fx.x - p.x, fx.y - p.y) <= (blastR ? fx.radius * CELL + blastR : pointR)) ||
        wallSegs.some(sgm => {
          if (fx.wall) return false;   // 墙 vs 墙不反应
          const dx = sgm.bx - sgm.ax, dy = sgm.by - sgm.ay;
          const len2 = dx * dx + dy * dy;
          let t = len2 ? ((fx.x - sgm.ax) * dx + (fx.y - sgm.ay) * dy) / len2 : 0;
          t = Math.max(0, Math.min(1, t));
          const d = Math.hypot(fx.x - (sgm.ax + t * dx), fx.y - (sgm.ay + t * dy));
          return d <= fx.radius * CELL + sgm.width * CELL / 2;
        });
      if (!hit) return;
      if (isFire && fx.type === 'ice-ground') {
        fx.type = 'water-ground'; fx.name = '水面'; fx.remaining = Math.max(fx.remaining, 2);
        fx.tags = ['water', 'difficult-terrain']; delete fx.dice; delete fx.save; fx.prone = false; delete fx.applyEffect;
        log('🔥 火融冰面——冰面化为水面！');
      } else if (isFire && fx.type === 'grease-ground') {
        // 油面被点燃 → 燃烧地面（劣势 + 每回合 1d4 火伤，3 回合）
        fx.type = 'burning-ground'; fx.name = '燃烧地面'; fx.remaining = Math.max(fx.remaining, 3);
        fx.tags = ['fire', 'difficult-terrain', 'burning']; fx.dice = '1d4';
        delete fx.save; fx.prone = false; delete fx.applyEffect;
        log('🔥 油面被点燃——燃烧地面！（站上去每回合 1d4 火伤）');
      } else if (isFire && fx.type === 'thorn-ground') {
        // 2026-09-05 用户：烧毁的荆棘原地燃成灼烧地面（与油腻术点燃同构——同位置同半径同 tag 体系；
        // type 切换后 applyThornWalk 移动伤害自然失效，改吃灼烧每回合 1d4 站立伤害）
        fx.type = 'burning-ground'; fx.name = '灼烧地面';
        fx.tags = ['fire', 'difficult-terrain', 'burning']; fx.dice = '1d4';
        fx.remaining = Math.max(fx.remaining, 3);
        delete fx.save; fx.prone = false; delete fx.applyEffect;
        log('🔥 荆棘被烧毁——原地燃成灼烧地面！（站上去每回合 1d4 火伤）');
      } else if (isCold && fx.type === 'burning-ground') {
        // 冰魔法熄灭灼烧地面（火球/火焰箭留下的）
        B.groundFx.splice(B.groundFx.indexOf(fx), 1);
        log('❄ 冰魔法熄灭了灼烧地面！');
      } else if (isElectric && fx.type === 'water-ground') {
        fx.type = 'electric-ground'; fx.name = '感电场'; fx.remaining = Math.max(fx.remaining, 2);
        fx.tags = ['electric', 'difficult-terrain']; fx.dice = '1d4';
        log('⚡ 水流通电——感电场！');
      }
      if (fx.type !== before) LAST_REACT.changed.push(before + '→' + fx.type);
    });
  }
  /** 状态效果图标（状态卡/调查面板）：OD.CONDITIONS 定义表优先（15 官方状态），其余按 tag 兜底 */
  const FX_ICON = { fire: '🔥', burning: '🔥', silenced: '🔇', electric: '⚡', cold: '❄️', mark: '🎯', longstrider: '👟', blade_ward: '🛡' };
  function condIcon(e) {
    const c = OD.CONDITIONS && OD.CONDITIONS[e.id];
    if (c) return c.icon;
    return e.tags.map(t => FX_ICON[t]).find(Boolean) || '✨';
  }
  function fxHtml(u) {
    return (u.effects || []).map(e => {
      const c = OD.CONDITIONS && OD.CONDITIONS[e.id];
      const extra = e.level ? 'Lv' + e.level : (e.duration > 0 ? e.duration + ' 回合' : '持续');
      return '<span class="fx-chip" title="' + esc(e.name) + '（' + extra + '）' +
        (c ? '·' + esc(c.desc) : '') + '">' +
        condIcon(e) + (e.level ? 'Lv' + e.level : e.duration > 0 ? e.duration : '') + '</span>';
    }).join('');
  }

  /* ---------------- 重叠拾取菜单（点与多单位头像圆相交时选择） ---------------- */
  function showPickMenu(hits, x, y) {
    B.pick = { hits, x, y };
    const stage = document.getElementById('battleStage');
    let menu = stage.querySelector('.pick-menu');
    if (!menu) { menu = document.createElement('div'); menu.className = 'pick-menu'; stage.appendChild(menu); }
    menu.innerHTML = '<div class="pm-title">选择目标（头像重叠）</div>' + hits.map((u, i) =>
      '<div class="pm-item" data-i="' + i + '"><span class="pm-av">' + esc(u.avatar) + '</span>' +
      '<span class="pm-n">' + esc(u.name) + (u.isDown ? '（倒）' : '') + '</span>' +
      '<span class="pm-hp">' + Math.max(0, u.hp) + '/' + u.maxHp + '</span></div>').join('');
    /* 2026-10-04 摄像机重构：菜单挂在**世界层**舞台里 ⇒ 位置用世界坐标，边界也用世界尺寸
       （舞台已无 clientWidth 语义，改读 style 尺寸）。 */
    const stW = parseFloat(stage.style.width) || 640, stH = parseFloat(stage.style.height) || 480;
    menu.style.left = Math.min(x + 14, stW - 190) + 'px';
    menu.style.top = Math.min(y + 14, stH - 40 * hits.length - 30) + 'px';
    menu.querySelectorAll('.pm-item').forEach(el => {
      el.onclick = () => {
        const u = B.pick.hits[+el.dataset.i];
        B.pick = null;
        menu.remove();
        onTokenClick(u);   // 选中/攻击/调查/技能目标统一走单位点击
      };
    });
  }
  function hidePickMenu() {
    const stage = document.getElementById('battleStage');
    if (stage) { const m = stage.querySelector('.pick-menu'); if (m) m.remove(); }
    B.pick = null;
  }

  /* ---------------- ③ 技能条（8 组小方块） ---------------- */
  /** 2026-10-20 用户：斥力魔爆是**被动开关**，放进技能条「被动」板块；只对拥有该魔能祈唤的当前行动者显示。
      2026-10-21 用户真机：「**非致命**放在被动里面，似乎不够明显，很容易注意不到，**重新拿出来**」
      ⇒ 非致命搬回底栏（#btnNonLethal），本板块只剩斥力。
      ⚠ 一个都没有时返回空数组 ⇒ renderSkills 不会留下空的「被动」板块（见那里的 if (pt.length)）。 */
  function passiveTogglesOf(u) {
    const out = [];
    const hasRepel = !!(u && u.invMech && u.invMech.blastPush);
    if (hasRepel) {
      out.push({ id: '__repel__', name: '💥 斥力魔爆', passive: true, on: B.repelBlast !== false,
        sub: B.repelBlast !== false ? '开' : '关', tip: '斥力魔爆（你的魔能祈唤）：魔能爆命中时把目标推离 10 尺；关掉只造成伤害' });
    }
    return out;
  }
  function renderSkills() {
    const box = $('battleSkills');
    const u = cur();
    if (!u || !u.isPlayer || phase() !== R.TurnPhase.PlayerTurn || !canOperate(u)) {   // 2026-08-29 各控各的：非本方角色不显示技能
      keepScroll(box, () => {
        box.innerHTML = '<div class="pvtext" style="padding:8px">' +
          (phase() === R.TurnPhase.CombatEnded ? '战斗结束' : (u && u.isPlayer && !canOperate(u) ? '⏳ 等待 ' + ((u.owner || 'host') === 'ai' ? 'AI 队友' : (u.owner || 'host')) + ' 行动…' : '敌方行动中…')) + '</div>';
      });
      return;
    }
    const skills = u.skills || [];
    let html = '';
    // 2026-09-05 云操控：专注中的死云/焚云可用 1 动作引动 ≤10 尺（官方）；云雾术不可移动故不在列
    const cloudFx = steerableCloud(u);
    // 2026-09-10 连接续伤（巫术箭 2024）：持有连接 → 「⚡ 续伤」按钮（房主读 core；客机读快照 links + 本地构造）
    const zapInfo = (() => {
      if (B.remote) {
        const l = (B.remote.links || []).find(x => x.casterId === u.id && x.dice);
        if (!l) return null;
        const t = (B.remote.combatants || []).find(c => c.id === l.bId);
        return t ? { skill: zapFromLink(l), target: t } : null;
      }
      return core ? core.zapSkillFor(u) : null;
    })();
    // 2026-09-16 持续形态（阳炎射线/召雷术）：持有授权 → 「🔆 续放」按钮（每回合 1 动作，不耗法术位；battle.js:3170 注释里的"将来"已落地）
    const recastInfo = (() => {
      if (B.remote) {
        const r = (B.remote.recurring || []).find(x => x.casterId === u.id);
        return r ? recastFromEntry(r) : null;
      }
      return core ? core.recastSkillFor(u) : null;
    })();
    // 2026-09-18 用户拍板：**魔宠不再有「让击」**——它就是一个普通的独立召唤物（BG3 口径），
    // 在自己回合用通用的「近战攻击」（buildSkills 无条件挂的 melee-attack），
    // 于是这里原本的「🐾 让击」常驻按钮连同 familiarOf/reactionUsedOf/mpFamiliarStrike 一并删除。
    // —— 常驻条（2026-09-15 重设计）：移动 / 移云 / 续伤 / 续放 固定在最上，**不参与板块过滤与排序** ——
    //   用户痛点：这三项原来混在"行动"组，而技能条是顺序追加 → 技能一多就得一路往右滑才够得着；
    //   而"持续类"（移云/续伤，含将来的阳炎射线续发/召雷续发）天生是"少数几个、长期存在"，正适合固定位。
    const persist = '<div class="skill-btn move' + (B.moveMode ? ' active' : '') + '" data-sid="__move__" title="移动（不耗动作）">' +
      '<span class="sb-name">🚶 移动</span><span class="sb-sub">不耗动作</span></div>' +
      /* 2026-10-03 用户复测第 24 项：**「🎯 分段」开关整颗删掉**——用户原话：
         「我的意思是多重攻击在 DND 规则里面，本身就只能打一个目标，只不过这个伤害计算是分两段，
          出两次动画音效、仅此而已。多目标的删了。」
         ⇒ 多段武器攻击（额外攻击 / 怪物 Multiattack）**全部段数砸在同一个目标**上；
            分两段动画音效由 `animateAttack` 的段间错时（每段 +260ms）负责，本来就是对的。
         ⚠ 法术类多目标（魔法飞弹 / 灼热射线 / 魔能爆，`s.multi`）**不受影响**，走自己的多选路。 */
      (cloudFx ? '<div class="skill-btn cloud' + (B.cloudMove ? ' active' : '') +
        ((B.remote ? B.remote.acted : core.actionUsed) ? ' disabled' : '') + '" data-sid="__cloud__" title="引动专注中的' + cloudFx.name +
        '：消耗 1 动作，点击战场，云中心向点击处移动 ≤10 尺（专注保持）">' +
        '<span class="sb-name">🌀 移云</span><span class="sb-sub">引动 10 尺</span></div>' : '') +
      (zapInfo ? '<div class="skill-btn zap' + ((B.remote ? B.remote.bonus : core.bonusUsed) ? ' disabled' : '') +
        '" data-sid="__zap__" title="连接续伤：附赠动作，自动命中 ' + esc(zapInfo.skill.name) + '（目标 ' + esc(zapInfo.target.name) + '）">' +
        '<span class="sb-name">⚡ 续伤</span><span class="sb-sub">附赠</span></div>' : '') +
      (recastInfo ? '<div class="skill-btn recast' + (B.skillMode && B.skillMode.recurringCast ? ' active' : '') +
        ((B.remote ? B.remote.acted : core.actionUsed) ? ' disabled' : '') +
        '" data-sid="__recast__" title="' + esc(recastInfo.skill.name) + '：消耗 1 动作，每回合可再放一次（不耗法术位、专注保持）">' +
        '<span class="sb-name">🔆 续放</span><span class="sb-sub">动作</span></div>' : '') +
      /* 2026-09-21 P2 灵活施法（术士 L2）：附赠动作双向兑换术法点 / 法术位（官方上限 5 环） */
      ((u.spMax || 0) > 0 ? '<div class="skill-btn flex' + ((B.remote ? B.remote.bonus : core.bonusUsed) ? ' disabled' : '') +
        '" data-sid="__flex__" title="灵活施法（术士 L2 · 附赠动作）：用术法点生成法术位，或消耗法术位换回术法点（不能生成/消耗高于 5 环）">' +
        '<span class="sb-name">✨ 灵活施法</span><span class="sb-sub">附赠</span></div>' : '');
    const rows = skillRows();
    const curSec = B.skillSection || 'all';
    // 一条 strip：板块 chip + 常驻按钮（移动/移云/续伤）+ 行数控件 + 折叠
    // 2026-09-15 第二版修复：原来"顶栏一行 + 常驻一行"占两行，且**每个板块各一个 N 行网格**
    // ⇒ 「全部」模式 3 板块 = 3N 行，把 flex:1 的 `.battle-body`（地图在里面）直接挤没。
    // 现在：strip 一行 + **整条共用一个 N 行网格**（行数 = 玩家设定的总数，与板块数无关）。
    // 选择器用 [data-sec]/[data-rows]/[data-fold] 通用 data 选择器（测试 DOM stub 认，便于加用例）
    html += '<div class="skill-strip">' +
      '<span class="ss-chips">' +
      '<span class="ss-chip' + (curSec === 'all' ? ' on' : '') + '" data-sec="all">全部</span>' +
      SKILL_SECTIONS.map(S => '<span class="ss-chip' + (curSec === S.id ? ' on' : '') + '" data-sec="' + S.id + '">' + S.name + '</span>').join('') +
      '</span>' + persist +
      '<span class="ss-rows"><span class="ss-rb" data-rows="-1" title="减少一行">−</span>' +
      '<span class="ss-rn">' + rows + ' 行</span><span class="ss-rb" data-rows="1" title="增加一行">＋</span>' +
      '<span class="ss-rb ss-fold" data-fold="1" title="收起 / 展开技能条">' + (B.skillCollapsed ? '▴' : '▾') + '</span></span></div>';
    // 组装当前视图的技能序列 → **整条共用一个多行网格**（关键修复）
    // secStart = 该子节第一项：用左侧竖线标出分节（不额外占行、不占行高）
    const items = [];
    (curSec === 'all' ? SKILL_SECTIONS : SKILL_SECTIONS.filter(S => S.id === curSec)).forEach(S => {
      const subs = [];
      if (S.id === 'passive') {
        const pt = passiveTogglesOf(u);
        if (pt.length) subs.push(pt);
      } else if (S.id === 'class') {
        // 2026-09-10 用户：法术按环位分区排列（1 环/2 环… 分节——莉娜全法术测试好找）；职业特性单独一节
        const spl = [], rest = [];
        skills.forEach(s => {
          if (s.consume === 'reaction' || S.cats.indexOf(s.category) === -1) return;   // 反应技能（护盾术）不在技能条显示
          if (s.category === 'spell' || s.category === 'ritual') spl.push(s); else rest.push(s);
        });
        if (rest.length) subs.push(rest);
        const byLv = {};
        spl.forEach(s => { const lv = s.level || 1; (byLv[lv] = byLv[lv] || []).push(s); });
        Object.keys(byLv).map(Number).sort((a, b) => a - b).forEach(lv => subs.push(byLv[lv]));
      } else {
        const list = [];
        S.cats.forEach(c => skills.forEach(s => { if (s.category === c && s.consume !== 'reaction') list.push(s); }));
        if (list.length) subs.push(list);
      }
      subs.forEach(sub => sub.forEach((s, i) => items.push({ s, secStart: i === 0 })));
    });
    const gridHtml = items.map(it => {
        const s = it.s, secStart = it.secStart;
        if (s.passive) {
          return '<div class="skill-btn passive-toggle' + (s.on ? ' on' : '') + (secStart ? ' sec-start' : '') +
            '" data-ptoggle="' + esc(s.id) + '" title="' + esc(s.tip || '') + '">' +
            '<span class="sb-name">' + s.name + '</span><span class="sb-sub">' + s.sub + '</span></div>';
        }
          const active = B.skillMode && B.skillMode.id === s.id;
          const confirming = B.confirmSkill && B.confirmSkill.id === s.id;   // 待二次确认：闪烁提示
          // 2026-09-16 动作如潮：consume 'free' = 不占动作/附赠 → 禁用判据换成"本回合是否已用过"
          // 2026-09-21 武僧：`free` 现在有两类——动作如潮（每回合一次）与「震慑拳/凝神聚气」（**无次数限制**，
          //   可与动作/附赠并用）。原写法把整类 `free` 都挂在 `surgeUsed` 上 → 一旦用过动作如潮（或将来任何
          //   会置该 flag 的技能）就会把无限制的 free 技能一起灰掉。改按 `s.actionSurge` 精确判定。
          const used = s.consume === 'bonus' ? (B.remote ? B.remote.bonus : core.bonusUsed)
            : s.actionSurge ? (B.remote ? !!B.remote.surge : core.surgeUsed)
              : s.consume === 'free' ? false
                : (B.remote ? B.remote.acted : core.actionUsed);
          /* 2026-10-21 用户真机（武僧 L5 震慑拳）：**蓄势类（next-hit）同一施法者已有同 id 的那一层** ⇒ 置灰。
             用户日志里连点两次「使用「震慑拳」…获得效果「震慑拳蓄势」（1 回合）」——气白扣、层数不叠加。
             规则层 combat-core._performSkill 也拦（不扣气），这里只负责让它一眼看出来点不了。
             ⚠ 只比同 id：炽焰斩/雷鸣斩/诱捕打击是不同 id 的蓄势，可以并存（一次命中各触发各的）。 */
          const charged = !!(u.effects || []).some(e => e && e.id === s.id && (e.tags || []).indexOf('next-hit') >= 0);
          const isSpellCat = s.category === 'spell' || s.category === 'cantrip' || s.category === 'ritual';
          const muted = (B.remote ? (u.effects || []).some(e => (e.tags || []).includes('silenced')) : core.hasTag(u, 'silenced')) && isSpellCat;   // 沉默只禁法术类
          // 法术位：法术（非戏法/仪式）显示余位角标；耗尽/未达环级 → 禁用（莉娜 unlimitedSpells 豁免）
          // 2026-09-02 契约魔法（邪术师）：看契约本环而非法术自身环（1 环法术也用 3/5 环槽，自动升环）
          // 2026-09-07：契约本环 = pactRingOf（按职业等级，兼职不取 full 槽）；玄奥秘法 6-9 环走独立每日通道
          const isArc = s.category === 'spell' && s.level >= 6 && !u.unlimitedSpells &&
            !!(u.arcana && u.arcana[s.level] === s.id);
          const isChainFam = !u.unlimitedSpells && u.pactBoon === 'chain' && s.id === 'find-familiar';   // 魔宠免费（魔法动作）
          const slotRing = isChainFam ? s.level
            : isArc ? s.level
              : (s.category === 'spell' && s.level >= 1 && u.pact && !u.unlimitedSpells) ? (pactRingOf(u) || s.level)
                : s.level;
          const pactSlot = !isArc && u.pact && !u.unlimitedSpells && s.category === 'spell' && s.level >= 1;
          const slotLeft = isChainFam ? null
            : isArc ? ((u.arcanaLeft && u.arcanaLeft[s.level]) || 0)
              : (s.category === 'spell' && s.level >= 1 && !u.unlimitedSpells) ? (u.spellSlots[slotRing] || 0) : null;
          const slotOut = slotLeft != null && slotLeft <= 0;
          const slotMax = isArc ? 1 : (slotLeft != null ? ((u.spellSlotMax && u.spellSlotMax[slotRing]) || 0) : 0);
          // 战技（2026-08-26 战斗大师）：卓越骰角标 + 耗尽禁用
          const supLeft = s.maneuver ? (u.superiorityDice || 0) : null;
          const supOut = supLeft != null && supLeft <= 0;
          // 气点（2026-09-16 武僧）：角标 + 不足禁用（与卓越骰同款展示）
          const kiLeft = s.kiCost ? (u.ki || 0) : null;
          const kiOut = kiLeft != null && kiLeft < (s.kiCost || 1);
          // 诗人激励（2026-09-21 吟游诗人）：角标 + 次数不足禁用（与气点/卓越骰同款展示）
          const inspLeft = s.inspCost ? (u.insp || 0) : null;
          const inspOut = inspLeft != null && inspLeft < (s.inspCost || 1);
          // 荒野形态（2026-09-21 德鲁伊）：次数角标 + 用完禁用（L20 大德鲁伊无限次）
          const wsLeft = s.wsCost ? (u.wsUnlimited ? Infinity : (u.ws || 0)) : null;
          const wsOut = wsLeft != null && !u.wsUnlimited && wsLeft < (s.wsCost || 1);
          // 游侠（2026-09-21）：TCE 熟练探险家的两条主动特性——各「熟练加值次 / 长休」（同款角标 + 禁用）
          const nvLeft = s.nvCost ? (u.nv || 0) : null;
          const nvOut = nvLeft != null && nvLeft < (s.nvCost || 1);
          const tlLeft = s.tlCost ? (u.tl || 0) : null;
          const tlOut = tlLeft != null && tlLeft < (s.tlCost || 1);
          // 幸运一击（2026-09-21 盗贼 L20）：每次短休/长休各 1 次（同款角标 + 禁用）
          const slLeft = s.slCost ? (u.sl || 0) : null;
          const slOut = slLeft != null && slLeft < (s.slCost || 1);
          // 牧师（2026-09-21 牧师扫荡）：引导神力（短休或长休恢复）/ 神圣干预（长休恢复）
          const cdLeft = s.cdCost ? (u.cd || 0) : null;
          const cdOut = cdLeft != null && cdLeft < (s.cdCost || 1);
          const diLeft = s.diCost ? (u.di || 0) : null;
          const diOut = diLeft != null && diLeft < (s.diCost || 1);
          // 野蛮人（2026-09-21 野蛮人扫荡）：狂暴次数（L20「原初斗士」无限制 → 不显示"用尽"、不置灰）
          const rageLeft = s.rageCost ? (u.rageMax === Infinity ? Infinity : (u.rage || 0)) : null;
          const rageOut = rageLeft != null && rageLeft !== Infinity && rageLeft < (s.rageCost || 1);
          const sub = s.consume === 'action' ? '动作' : s.consume === 'bonus' ? '附赠' : s.consume === 'ritual' ? '仪式' : s.consume === 'free' ? '职业动作' : '动作';
          // 多目标技能选中态：按钮变「✓ 释放（已选 N/M）」——选不够也可提前释放（BG3，2026-08-22 用户）
          // N/M 的 M 用升环后数量（魔法飞弹升环 +1 发/环——2026-08-24 用户）
          const multiPick = active && s.multi ? ((B.multiPicked || []).length) : 0;
          const multiMax = active && s.multi ? effMulti(s, B.skillRing, u) : s.multi;
          // 召唤（2026-08-24 用户）：已标记位置 N/M 可提前释放（指定地面召唤；M 含升环 perSummon 折算）
          const sumPick = active && s.summon ? ((B.summonPicks || []).length) : 0;
          const sumMax = active && s.summon
            ? (s.summon.count || 1) + (B.skillRing && B.skillRing > (s.level || 0)
              ? (B.skillRing - s.level) * ((s.upcast && s.upcast.perSummon) || 0) : 0) : 0;
          const canRelease = multiPick > 0 || sumPick > 0;
          const releaseTxt = sumPick ? '召唤位置 ' + sumPick + '/' + sumMax : '已选 ' + multiPick + '/' + multiMax;
          return '<div class="skill-btn' + (active ? ' active' : '') + (confirming ? ' confirming' : '') +
            (used || muted || slotOut || supOut || kiOut || inspOut || wsOut || nvOut || tlOut || slOut || cdOut || diOut || rageOut || charged ? ' disabled' : '') + (secStart ? ' sec-start' : '') +
            '" data-sid="' + esc(s.id) + '" title="' +
            (canRelease ? '✓ 点击释放（' + releaseTxt + '，选不够也可释放 · 右键取消）'
              : confirming ? '再点一次释放 · 鼠标右键取消'
              : esc(s.name) + '（' + sub + '）' +
              (charged ? '——**已经蓄势**（先打中一次触发，再来一次）' : '') +
              (slotLeft != null ? (slotOut ? (isArc ? '——今日秘法已使用（长休恢复）' : (u.spellSlots[s.level] == null ? '未达到该环级' : '法术位已耗尽')) : (isArc ? '——秘法 ' + slotLeft + '/' + slotMax : '——余 ' + slotLeft + '/' + slotMax + ' 位')) : '') +
              (supLeft != null ? (supOut ? '——卓越骰已耗尽（短休恢复）' : '——需 1 粒卓越骰（剩 ' + supLeft + '）') : '') +
              (kiLeft != null ? (kiOut ? '——气点不足（需 ' + (s.kiCost || 1) + ' 点，剩 ' + kiLeft + '；短休恢复）' : '——需 ' + (s.kiCost || 1) + ' 点气（剩 ' + kiLeft + '/' + (u.kiMax || kiLeft) + '）') : '') +
              (inspLeft != null ? (inspOut ? '——诗人激励已用完（长休恢复' + (u.inspShortRest ? '，或短休' : '') + '）'
                : '——需 1 次诗人激励（剩 ' + inspLeft + '/' + (u.inspMax || inspLeft) + '，骰 d' + (u.inspDie || 6) + '）') : '') +
              /* 2026-09-22 恢复：以下 6 段（游侠 nv/tl、盗贼 sl、牧师 cd/di、野蛮人 rage）的
                 角标 `*Left`/`*Out` 早已在函数上方算好，但**标题提示串**在 battle.js 归零事故重建时整段丢失，
                 这里按同一 idiom 补回（不参与任何断言，纯提示文案）。 */
              (nvLeft != null ? (nvOut ? '——自然面纱已用完（长休恢复）' : '——需 1 次自然面纱（剩 ' + nvLeft + '/' + (u.nvMax || nvLeft) + '，长休恢复）') : '') +
              (tlLeft != null ? (tlOut ? '——不知疲倦已用完（长休恢复）' : '——需 1 次不知疲倦（剩 ' + tlLeft + '/' + (u.tlMax || tlLeft) + '，长休恢复）') : '') +
              (slLeft != null ? (slOut ? '——幸运一击已用完（短休或长休恢复）' : '——需 1 次幸运一击（剩 ' + slLeft + '/' + (u.slMax || slLeft) + '，短休或长休恢复）') : '') +
              (cdLeft != null ? (cdOut ? '——引导神力已用完（短休或长休恢复）' : '——需 1 次引导神力（剩 ' + cdLeft + '/' + (u.cdMax || cdLeft) + '，短休或长休恢复）') : '') +
              (diLeft != null ? (diOut ? '——神圣干预已用过（长休恢复）' : '——需 1 次神圣干预（剩 ' + diLeft + '/' + (u.diMax || diLeft) + '，长休恢复）') : '') +
              (rageLeft != null ? (rageOut ? '——狂暴已用完（长休恢复）'
                : (rageLeft === Infinity ? '——原初斗士：狂暴次数无限' : '——需 1 次狂暴（剩 ' + rageLeft + '/' + (u.rageMax || rageLeft) + '，长休恢复）')) : '') +
              (wsLeft != null ? (u.wsUnlimited ? '——大德鲁伊：荒野变形次数无限'
                : (wsOut ? '——荒野形态次数已用完（短休或长休恢复）' : '——需 1 次荒野形态（剩 ' + wsLeft + '/' + (u.wsMax || wsLeft) + '）')) : '')) + '">' +
            '<span class="sb-ic">' + (function () {
              if (!OD.icons || !OD.icons.html) return '';
              const tag = (s.tags || []).find(t => ['fire', 'cold', 'electric', 'radiant', 'necrotic', 'force', 'poison'].includes(t));
              const nm = tag || (s.heal ? 'potion' : (s.target === 'self' ? 'shield' : (s.category === 'action' ? 'sword' : 'spark')));
              return OD.icons.html(nm, 15);
            })() + '</span>' +
            '<span class="sb-name">' + esc(s.name) +
            (s.hits && s.hits > 1 ? ' <span class="sb-hits">×' + s.hits + '</span>' : '') +   // 2026-09-06 多重攻击段数徽记
            (slotLeft != null ? '<span class="sb-slot">' + slotLeft + '/' + slotMax + '</span>' : '') +
            (supLeft != null ? '<span class="sb-slot">🎲' + supLeft + '</span>' : '') +
            (kiLeft != null ? '<span class="sb-slot">☯' + kiLeft + '</span>' : '') +
            (inspLeft != null ? '<span class="sb-slot">🎵' + inspLeft + '</span>' : '') +
            (wsLeft != null ? '<span class="sb-slot">🐺' + (u.wsUnlimited ? '∞' : wsLeft) + '</span>' : '') +
            (nvLeft != null ? '<span class="sb-slot">🌫' + nvLeft + '</span>' : '') +
            (tlLeft != null ? '<span class="sb-slot">💪' + tlLeft + '</span>' : '') +
            (slLeft != null ? '<span class="sb-slot">🍀' + slLeft + '</span>' : '') +
            (cdLeft != null ? '<span class="sb-slot">🕊' + cdLeft + '</span>' : '') +
            (diLeft != null ? '<span class="sb-slot">🙏' + diLeft + '</span>' : '') +
            (rageLeft != null ? '<span class="sb-slot">🐗' + (rageLeft === Infinity ? '∞' : rageLeft) + '</span>' : '') + '</span><span class="sb-sub">' +
            (canRelease ? '✓ 释放（' + releaseTxt + '）' : confirming ? '再点释放' : charged ? '已蓄势' : slotOut ? '位耗尽' : supOut ? '骰耗尽' : kiOut ? '气不足' : inspOut ? '激励用尽' : wsOut ? '形态用尽' : nvOut ? '面纱用尽' : tlOut ? '次数用尽' : slOut ? '幸运用尽' : cdOut ? '神力用尽' : diOut ? '已祈求' : rageOut ? '狂暴用尽' : sub) + '</span></div>';
        });
    // 折叠 / 无技能 的两种退路（折叠时只留 strip——把地图最大化）
    if (B.skillCollapsed) { /* 只留 strip */ }
    else if (items.length) html += '<div class="skill-grid" style="--rows:' + rows + '">' + gridHtml.join('') + '</div>';
    else html += '<div class="pvtext" style="padding:6px">本板块暂无技能</div>';
    keepScroll(box, () => { box.innerHTML = html; });
    // 板块 chip / 行数控件（2026-09-15 重设计）：点 chip 过滤板块，点 ± 调行数（存设置、跨刷新保留）
    box.querySelectorAll('[data-sec]').forEach(el => {
      el.onclick = () => { B.skillSection = el.dataset.sec; renderSkills(); };
    });
    box.querySelectorAll('[data-rows]').forEach(el => {
      el.onclick = () => { setSkillRows(skillRows() + (parseInt(el.dataset.rows, 10) || 0)); renderSkills(); };
    });
    // 折叠/展开（2026-09-15 第二版）：需要最大地图时一键收起技能条（strip 仍在，随时展开）
    box.querySelectorAll('[data-fold]').forEach(el => {
      el.onclick = () => { B.skillCollapsed = !B.skillCollapsed; renderSkills(); };
    });
    box.querySelectorAll('.skill-btn').forEach(btn => {
      btn.onclick = () => {
        /* 2026-10-20：被动开关（非致命 / 斥力魔爆）——切换后重画技能条 */
        if (btn.dataset.ptoggle) {
          if (btn.dataset.ptoggle === '__nonlethal__') toggleNonLethal();
          else if (btn.dataset.ptoggle === '__repel__') toggleRepelBlast();
          return;
        }
        if (btn.dataset.sid === '__recast__') {
          // 2026-09-16 持续形态（阳炎射线/召雷术）：消耗 1 动作续放——进入"选方向/落点"，复用既有 area 施法流程。
          // 开关式：再点一次取消；取消同时清空落点预览（与技能按钮的 toggle 语义一致）
          if (btn.classList.contains('disabled')) { log(u.name + ' 本回合动作已用——续放需 1 动作'); return; }
          if (!recastInfo) return;
          if (B.skillMode && B.skillMode.recurringCast) { B.skillMode = null; B.skillRing = null; B.concTag = null; render(); return; }
          B.confirmSkill = null;
          B.concTag = null;
          B.cloudMove = false;
          B.moveMode = false;
          B.multiPicked = null;
          B.skillRing = recastInfo.ring;          // 续放沿用首放环位（升环效果保留，且不再消耗法术位）
          B.skillMode = recastInfo.skill;
          render();
          log(u.name + ' 续放「' + recastInfo.skill.name + '」——选择' + (recastInfo.skill.shape === 'line' ? '方向' : '落点') + '（不耗法术位 · 右键取消）');
          return;
        }
        if (btn.dataset.sid === '__zap__') {
          // 2026-09-10 连接续伤：附赠动作，自动命中（客机由 mpExecSkill 转指令 → 房主结算）
          if (btn.classList.contains('disabled')) { log(u.name + ' 本回合附赠已用——续伤需附赠动作'); return; }
          if (!zapInfo) return;
          mpExecSkill(u, zapInfo.skill, [zapInfo.target]);
          return;
        }
        if (btn.dataset.sid === '__cloud__') {
          // 移云模式：切换（与移动/技能选目标互斥），点击地面定方向 → 云引动 ≤10 尺（耗动作）
          if (btn.classList.contains('disabled')) { log(u.name + ' 本回合动作已用——移云需 1 动作'); return; }
          B.confirmSkill = null;
          B.concTag = null;
          B.cloudMove = !B.cloudMove;
          B.skillMode = null;
          B.moveMode = false;
          render();
          return;
        }
        if (btn.dataset.sid === '__flex__') {
          // 2026-09-21 P2 灵活施法（术士 L2）：附赠动作双向兑换（面板内再选方向与环阶）
          if (btn.classList.contains('disabled')) { log(u.name + ' 本回合附赠已用——灵活施法需 1 附赠动作'); return; }
          askFlexibleCasting(u);
          return;
        }
        if (btn.dataset.sid === '__move__') {
          // 移动模式：切换（与技能选目标互斥），点击地面连续移动
          B.confirmSkill = null;
          B.concTag = null;
          B.moveMode = !B.moveMode;
          if (B.moveMode) B.skillMode = null;
          B.cloudMove = false;
          render();
          return;
        }
        if (btn.dataset.sid === 'dismiss-summon') {   // 2026-09-16 用户⑪：驱逐召唤物（自己回合，不耗动作）
          if (!u.summoned) return;
          // 2026-09-18 用户⑧：**二次确认**（与自身增益法术的"再点一次释放"同一套语义）——
          // 原实现一次点击就永久离场，误触代价太大。首次点击只进确认态（按钮转 confirming），
          // 再点一次才真的驱逐；右键/选别的技能会取消（B.confirmSkill 统一被清）。
          if (!(B.confirmSkill && B.confirmSkill.id === 'dismiss-summon')) {
            B.confirmSkill = { id: 'dismiss-summon', name: '驱逐召唤物' };
            B.skillMode = null;
            render();
            log('再点一次「驱逐召唤物」确认——' + u.name + ' 将永久离开战场（右键取消）');
            return;
          }
          B.confirmSkill = null;
          log('🕊 ' + u.name + ' 被驱逐——离开战场');
          u.hp = 0; u.isDead = true; u.isDown = false;   // 复用"召唤物死亡即移除渲染/不可复活"的既有路径
          B.sel = null; B.skillMode = null;
          if (core) {
            core._fire(core._listeners.combatantChanged, u);
            core._checkCombatEnd();
          }
          render();
          mpBroadcastBattle();
          if (core && core.phase !== R.TurnPhase.CombatEnded) core.advanceTurn();   // 该单位回合结束
          return;
        }
        const s = skills.find(x => x.id === btn.dataset.sid);
        if (!s) return;
        /* 2026-10-06 真机⑮（荒野形态）：形态期间技能表被换成野兽的（原形法术看不见也放不了），
           所以给形态补了一颗「复原形态」按钮——官方口径是**附赠动作主动复原**。 */
        if (s.id === 'wild-shape-off') { wildShapeOff(u); return; }
        if (btn.classList.contains('disabled')) {
          /* 2026-10-21 用户真机：蓄势类（next-hit）已经有一层 ⇒ 点了给**明确说明**（不只是「点不动」）。
             判据与上面置灰那一处同源；规则层 combat-core 也会拒绝（不扣气），这里只为让人看得懂。 */
          if ((u.effects || []).some(e => e && e.id === s.id && (e.tags || []).indexOf('next-hit') >= 0)) {
            OD.ui.toast('「' + s.name + '」已经蓄势——先打中一次（命中后触发）再来', 'warn');
            return;
          }
          if (s.category === 'spell' && s.level >= 1 && !u.unlimitedSpells && !(u.pactBoon === 'chain' && s.id === 'find-familiar') && !(u.spellSlots[s.level] > 0)) {
            // 玄奥秘法 6-9 环：独立每日通道（2026-09-07）
            if (s.level >= 6 && u.arcana && u.arcana[s.level] === s.id) {
              if (!((u.arcanaLeft && u.arcanaLeft[s.level]) > 0)) {
                OD.ui.toast('「' + s.name + '」今日秘法已使用（长休恢复）', 'warn');
              }
              return;
            }
            // 2026-09-02 契约魔法：检查契约本环位（法术自动以契约本环施放；2026-09-07 改 pactRingOf——兼职不取 full 槽）
            const pring = (u.pact) ? (pactRingOf(u) || s.level) : s.level;
            const pleft = (u.pact ? (u.spellSlots[pring] || 0) : (u.spellSlots[s.level] || 0));
            if (u.pact && pleft > 0) { /* 契约位可用——放行 */ }
            else OD.ui.toast(((u.pact ? u.spellSlots[pring] : u.spellSlots[s.level]) == null
              ? '未达到 ' + (u.pact ? pring : s.level) + ' 环法术位' : (u.pact ? pring : s.level) + ' 环法术位已耗尽') + '——' + s.name, 'warn');
          }
          return;
        }
        if (s.id === 'throw') { pickThrowItem(u); return; }   // 投掷：先选投掷物（武器/特化物）
        /* 超魔法（2026-09-21 P2 术士）：施法前弹一次多选层（可「不应用超魔法」直接跳过）。
           确认后用 `B.mmDone` 原地**重入本 handler**（第二遍跳过本段），选中结果存 `B.skillMM`。
           · 未学超魔法 / 非法术 / 卷轴 / 已进入选目标态的第二次点击 → 一律不进本段（既有流程零改动）。
           · `B.mmDone` 是"递归护栏"：handler 是同步的，try/finally 保证立刻复位。 */
        if (!B.mmDone && OD.metamagicOf(u).length && !s.scrollCast && !s.ritual &&
            (s.category === 'spell' || s.category === 'cantrip') &&
            !(B.skillMode && B.skillMode.id === s.id) &&
            !(B.confirmSkill && B.confirmSkill.id === s.id)) {   // 自身法术的"再点一次释放"二次点击不再弹层
          askMetamagic(u, s, (ids, mmOpts) => {
            B.skillMM = ids.length ? ids : null;
            B.mmOpts = mmOpts || null;   // 转化法术的目标伤害类型（其余超魔法用不到）
            B.mmDone = true;
            try { btn.onclick(); } finally { B.mmDone = false; }
          });
          return;
        }
        if (s.id === 'throw') { pickThrowItem(u); return; }   // 投掷：先选投掷物（武器/特化物）
        if (s.id === 'pact-blade-summon') { pickPactBlade(u); return; }   // 2026-09-07 刃之魔契：动作召唤契约武器（面板选形制）
        if (s.chromatic) { pickChromatic(u, s); return; }   // 繁彩球：先选元素（2026-08-25 用户：6 元素二级面板）
        // 多目标技能已选部分目标：再次点击技能按钮 = 提前释放（BG3 式，2026-08-22 用户；
        // 选不够也可释放，如魔法飞弹 3 枚只打 2 目标）
        if (s.multi && B.multiPicked && B.multiPicked.length && B.skillMode && B.skillMode.id === s.id) {
          const picked = B.multiPicked;
          const ring = B.skillRing;
          B.skillMode = null;
          B.concTag = null;
          B.multiPicked = null;
          B.skillRing = null;
          mpExecSkill(u, s, picked, ring ? { ring } : undefined);
          return;
        }
        B.moveMode = false;
        // 专注打断提示：**自己**已专注（含同名——2026-09-07 同名重放也打断旧专注）时，点击专注法术
        // → 鼠标跟随"将打断专注：X"（2026-08-25：专注按施法者独立——只看自己的专注，队友的不提示）
        const oldConc = B.remote ? null : core.concentration;   // 2026-08-29 客机远端：专注提示跳过（数据在房主）
        B.concTag = (s.concentration && oldConc && oldConc.caster === u)
          ? '⚠ 将打断专注：' + oldConc.skill.name
          : null;
        if (s.target === 'self') {
          // 2026-09-01 修：可升环自身法术（虚假生命等）升环优先——原 self 二次确认分支在 upcast 检查之前，
          // 虚假生命点技能恒走确认流程、永远到不了升环弹层（"虚假生命不能升环"）
          if (s.upcast) {
            const rings = upcastRings(u, s);   // 2026-09-16：原为硬编码 `r <= 6`（6 环法术永远升不了环）
            // 2026-09-01 修：确认状态（skillMode=null 但 confirmSkill 挂起）不得再弹升环——否则二次确认第三次点击又弹层、永远释放不了
            if (rings.length && !(B.skillMode && B.skillMode.id === s.id) && !(B.confirmSkill && B.confirmSkill.id === s.id)) {
              pickUpcastRing(u, s, rings);
              return;
            }
          }
          // 自身技能（疾走/增益/药水等）：二次确认防误触——首次点击闪烁，再次点击才释放
          if (B.confirmSkill && B.confirmSkill.id === s.id) {
            B.confirmSkill = null;
            /* 荒野形态（2026-10-06 真机⑮）：多种形态 ⇒ 先弹面板挑一只野兽，再走正常释放。 */
            if (s.shapeshift && !u.formBackup) {
              const forms = shapeshiftForms(s.shapeshift, u);
              if (forms.length > 1) { pickWildForm(u, s, forms); return; }
            }
            if (s.dash) {
              // 疾走消耗动作（5e 规则，2026-08-22 修：此前动作疾走不扣槽——可疾走后又施法/攻击）；
              // 附赠疾走（脚底抹油/疾步如风）消耗附赠槽
              // 2026-09-21 武僧「疾步如风」：疾走走的是**本视图分支**（不经 mpExecSkill / core._performSkill），
              //   气点必须在此自行校验与扣减——否则「花 1 点气疾走」会白嫖。与 core 同口径：气不足则动作也不消耗。
              if (s.kiCost && !B.remote && (u.ki || 0) < s.kiCost) {
                log(u.name + ' 的气点不足（需 ' + s.kiCost + ' 点，剩 ' + (u.ki || 0) + '；短休恢复）'); return;
              }
              if (s.consume === 'bonus') {
                if (!B.remote && !core.useBonus()) { log(u.name + ' 的附赠动作已用过（每回合一次）'); return; }
              } else if (!B.remote && !core.useAction()) { log(u.name + ' 的动作已用过（每回合一次）'); return; }
              // 客机疾走发指令（原只本地改，房主不知情/不广播）——气点随指令带过去，由房主权威扣减
              if (B.remote) { mpBattleOp('dash', { consume: s.consume, kiCost: s.kiCost, skillId: s.id }); return; }
              if (s.kiCost) {
                u.ki = Math.max(0, (u.ki || 0) - s.kiCost);
                log(u.name + ' 消耗 ' + s.kiCost + ' 点气（剩 ' + u.ki + '/' + (u.kiMax || u.ki) + '）');
              }
              B.dashed = true; B.moves = u.speed * 2; B.skillMode = null; B.concTag = null; render();
              log(u.name + (s.id === 'step-of-the-wind' ? ' 疾步如风！' : s.consume === 'bonus' ? ' 脚底抹油！' : ' 疾走！') +
                '移动力 ×2' + (s.consume === 'action' ? '（消耗动作）' : ''));
              mpBroadcastBattle();   // 2026-08-30 多人：疾走移动力广播（客机同步）
              return;
            }
            if (s.consume === 'ritual') { B.skillMode = null; B.concTag = null; log(u.name + ' 进行仪式……（本回合结束）'); mpExecSkill(u, s, [u]); return; }
            mpExecSkill(u, s, [u], B.skillRing ? { ring: B.skillRing } : undefined);   // 2026-09-01 修：self 升环（虚假生命）释放须传环位——原只有 tryCastSkill 路径传，二次确认分支丢失 → 升环选了也按基础环放
            B.skillRing = null;   // 释放后清环位（防残留影响下次施放）
            B.concTag = null;
            return;
          }
          B.confirmSkill = s;
          B.skillMode = null;
          render();
          return;
        }
        // 仪式法术（2026-08-26 官方仪式标签）：弹层选施放方式——正常施法（耗环位）/ 仪式施法（不耗位、消耗整回合）
        if (s.ritual && !(B.skillMode && B.skillMode.id === s.id)) {
          askRitualCast(u, s);
          return;
        }
        // 可升环法术（有更高可用环位）：先选施放环位（弹层），再进入选目标（2026-08-22 用户）
        // 2026-08-24 用户：allspells（unlimitedSpells）也列出全部可升环位——此前直接跳过升环弹层
        // 只能按基础环位施放，无法测试升环效果（魔法飞弹 +1 发/环、火球 +1d6/环等）
        if (s.upcast) {
          const rings = upcastRings(u, s);   // 2026-09-16：原为硬编码 `r <= 6`（与 self 分支两处一起改）
          if (rings.length && !(B.skillMode && B.skillMode.id === s.id)) {
            pickUpcastRing(u, s, rings);
            return;
          }
        }
        // 召唤技能：先选类型（多选项弹层），再点空地召唤（2026-08-22）
        if (s.summon) {
          // 2026-08-24 用户：已标记召唤位置 → 再点技能按钮 = 提前释放（指定地面召唤，位置不足也可放）
          if (B.skillMode && B.skillMode.id === s.id && B.summonPicks && B.summonPicks.length) {
            B.lastCastPos = B.summonPicks[0];
            B.skillMode = null;
            B.concTag = null;   // 2026-08-30 修：此处不置空 summonPick——applySkillEffects 需要它（原提前释放恒召默认类型）
            mpExecSkill(u, s, [], B.skillRing ? { ring: B.skillRing } : undefined);
            return;
          }
          if (B.skillMode && B.skillMode.id === s.id) {
            B.skillMode = null; B.summonPick = null; B.summonPicks = null; B.concTag = null; render(); return;
          }
          if (s.summon.options && s.summon.options.length > 1) { pickSummonType(u, s); return; }
          B.summonPick = s.summon.id;
          B.skillMode = s;
          B.concTag = null;
          render();
          return;
        }
        // 切换法术/取消选中：清多选虚线/升环状态（2026-08-22 用户——换法术释放或再点取消时
        // 已选目标虚线必须消失；曾致「魔法飞弹打完虚线不消失」）
        const switching = !(B.skillMode && B.skillMode.id === s.id);
        B.confirmSkill = null;
        B.skillMode = B.skillMode && B.skillMode.id === s.id ? null : s;
        if (switching || !B.skillMode) { B.multiPicked = null; B.skillRing = null; }
        // 超魔法残留清理（2026-09-21 P2）：只在"取消选中"时清——施法中段重入（B.mmDone）不能清掉刚选好的
        if (!B.skillMode && !B.mmDone) { B.skillMM = null; B.mmOpts = null; }
        if (!B.skillMode) B.concTag = null;   // 再次点击取消选中 → 提示消失
        render();
      };
    });
  }

  /** 升环环位选择弹层（2026-08-22 用户）：可升环法术点击 → 选施放环位（基础环 + 各升环档，显示效果预览） */
  /** 仪式施放方式弹层（2026-08-26 官方仪式法术：沉默术等）：
      正常施法 = 消耗法术位 + 动作；仪式施法 = 不耗法术位 + 消耗整回合（category 改 'ritual' 豁免环位检查——
      performSkill 法术位检查只认 category 'spell'；consume 'ritual' 与 action 同为推进回合） */
  function askRitualCast(u, s) {
    const slotLeft = (u.spellSlots || {})[s.level] || 0;
    const body = OD.ui.openOverlay('', { title: '⭕ 施放方式 · ' + s.name, cls: 'popup' });
    body.innerHTML =
      '<div class="ia-row clickable" data-mode="normal" style="cursor:pointer"><span class="ia-p">' +
      esc(s.name) + '　<span class="eq-ac">正常施法 · 消耗 ' + s.level + ' 环法术位（剩 ' + slotLeft + '）</span></span></div>' +
      '<div class="ia-row clickable" data-mode="ritual" style="cursor:pointer"><span class="ia-p">' +
      esc(s.name) + '　<span class="eq-ac">⭕ 仪式施法 · 不耗法术位 · 消耗整回合</span></span></div>' +
      '<div class="pvtext" style="color:var(--text-dim);margin-top:6px">官方仪式规则：施法时间 +10 分钟、不耗法术位；战斗中原型简化为消耗整回合。</div>';
    body.querySelectorAll('[data-mode]').forEach(el => {
      el.onclick = () => {
        OD.ui.closeOverlay();
        const ritual = el.dataset.mode === 'ritual';
        B.skillMode = ritual ? Object.assign({}, s, { category: 'ritual', consume: 'ritual' }) : s;
        B.concTag = null;
        render();
        log(u.name + (ritual ? ' 开始仪式施法「' + s.name + '」——选择目标（右键取消）' : ' 将以 ' + s.level + ' 环位施放「' + s.name + '」——选择目标（右键取消）'));
      };
    });
  }

  /**
   * 超魔法选择弹层（2026-09-21 P2 术士，10 条官方选项）：
   * 每次施法前弹一次，勾选后点「就按这样施放」→ `done(ids)`；点「不应用超魔法」→ `done([])`。
   * 规则层仍会**再校验一次**（法术类型/前提/点数），面板只负责"别让玩家点出明显非法的组合"：
   * · 一道法术只能一种超魔法 ⇒ 勾新的会清掉旧的（**强效/追踪**两条官方可与其他合用，故保留）；
   * · 合计点数超过当前术法点 ⇒ 该行置灰不可选；
   * · 转化法术额外给一个"目标伤害类型"下拉（官方 6 选 1）。
   */
  function askMetamagic(u, s, done) {
    const known = OD.metamagicDefs(u);
    const sp = u.sp || 0;
    let sel = [];
    let transmute = 'fire';
    const CN = { acid: '强酸', cold: '冷冻', fire: '火焰', lightning: '闪电', poison: '毒素', thunder: '雷鸣' };
    const body = OD.ui.openOverlay('', { title: '✨ 超魔法 · ' + s.name, cls: 'popup' });
    const paint = () => {
      const cost = OD.metamagicCost(sel);
      body.innerHTML = known.map(m => {
        const on = sel.indexOf(m.id) !== -1;
        const cant = !on && (cost + m.cost > sp);
        return '<div class="ia-row clickable" data-mm="' + m.id + '" style="cursor:pointer;opacity:' + (cant ? '.4' : '1') + '">' +
          '<span class="ia-p">' + (on ? '☑ ' : '☐ ') + esc(m.name) +
          '　<span class="eq-ac">' + m.cost + ' 点' + (cant ? '（术法点不足）' : '') + '</span>' +
          '<br><span style="color:var(--text-dim);font-size:11px">' + esc(String(m.desc).split('。')[0]) + '。</span></span></div>';
      }).join('') +
        (sel.indexOf('transmuted') !== -1
          ? '<div class="ia-row"><span class="ia-p">转化目标类型　<select data-mmt="1">' +
            Object.keys(CN).map(k => '<option value="' + k + '"' + (k === transmute ? ' selected' : '') + '>' + CN[k] + '</option>').join('') +
            '</select></span></div>' : '') +
        '<div class="ia-row clickable" data-mmok="1" style="cursor:pointer"><span class="ia-p">✔ 就按这样施放' +
        '　<span class="eq-ac">合计 ' + cost + ' / ' + sp + ' 点</span></span></div>' +
        '<div class="ia-row clickable" data-mmskip="1" style="cursor:pointer"><span class="ia-p">✖ 不应用超魔法（正常施放）</span></div>' +
        '<div class="pvtext" style="color:var(--text-dim);margin-top:6px">官方：除非特别说明，一道法术只能应用一种超魔法' +
        '（**强效法术 / 追踪法术**两条明写可与其他超魔法合用）。</div>';
      body.querySelectorAll('[data-mm]').forEach(el => {
        el.onclick = () => {
          const id = el.dataset.mm;
          const i = sel.indexOf(id);
          if (i !== -1) { sel.splice(i, 1); paint(); return; }
          if (OD.metamagicCost(sel) + (OD.METAMAGIC.find(m => m.id === id) || {}).cost > sp) {
            OD.ui.toast('术法点不足——无法再选「' + (OD.METAMAGIC.find(m => m.id === id) || {}).name + '」', 'warn');
            return;
          }
          // 单选语义：新选项不是"可合用"的那两条 → 清掉其他不可合用的
          if (id !== 'empowered' && id !== 'seeking') {
            sel = sel.filter(x => x === 'empowered' || x === 'seeking');
          }
          sel.push(id);
          paint();
        };
      });
      /* ⚠ 用 `querySelectorAll(...)[0]` 而不是 `querySelector(...)`：测试 DOM 桩只实现了
         `querySelectorAll('[data-xxx]')` 这一族（与既有弹层代码同款），用 querySelector 会在桩里拿到 null。 */
      const sel4t = body.querySelectorAll('[data-mmt]')[0];
      if (sel4t) sel4t.onchange = () => { transmute = sel4t.value; };
      body.querySelectorAll('[data-mmok]')[0].onclick = () => {
        OD.ui.closeOverlay();
        /* ⚠ 转化法术的"目标类型"是**面板局部状态**，必须随回调一起交出去
           （只传 ids 会让 `mmOpts` 永远是 undefined ⇒ 规则层判"未指定目标类型"直接拒绝）。 */
        done(sel.slice(), sel.indexOf('transmuted') !== -1 ? { transmuted: transmute } : null);
      };
      body.querySelectorAll('[data-mmskip]')[0].onclick = () => { OD.ui.closeOverlay(); done([]); };
    };
    paint();
  }

  /**
   * 灵活施法弹层（2026-09-21 P2 术士 L2）：**附赠动作**双向兑换术法点 ⇄ 法术位。
   * 价目与上界读唯一真源 `OD.SORCERY_SLOT_COST`（1 环 2 点 … 5 环 7 点；官方不能生成/消耗高于 5 环）。
   * 房主本地直接结算；客机发 `flex` 指令由房主权威扣附赠动作与资源。
   */
  function askFlexibleCasting(u) {
    const sp = u.sp || 0, spMax = u.spMax || 0;
    const slots = u.spellSlots || {}, max = u.spellSlotMax || {};
    const body = OD.ui.openOverlay('', { title: '✨ 灵活施法 · 术法点 ' + sp + '/' + spMax, cls: 'popup' });
    const rows = [1, 2, 3, 4, 5].map(r => {
      const cost = OD.SORCERY_SLOT_COST[r];
      const cur = slots[r] || 0, cap = max[r];
      if (cap == null) return '';
      const canMake = sp >= cost && cur < cap;
      return '<div class="ia-row clickable" data-fm="slot" data-fr="' + r + '" style="cursor:pointer;opacity:' + (canMake ? '1' : '.4') + '">' +
        '<span class="ia-p">用 ' + cost + ' 点术法点 → 生成 1 枚 ' + r + ' 环位' +
        '　<span class="eq-ac">现有 ' + cur + '/' + cap + (canMake ? '' : (sp < cost ? '（点数不足）' : '（已满）')) + '</span></span></div>' +
        (cur > 0 ? '<div class="ia-row clickable" data-fm="point" data-fr="' + r + '" style="cursor:pointer">' +
          '<span class="ia-p">消耗 1 枚 ' + r + ' 环位 → 换回 ' + r + ' 点术法点' +
          '　<span class="eq-ac">现有 ' + cur + '/' + cap + '</span></span></div>' : '');
    }).join('');
    body.innerHTML = rows +
      '<div class="pvtext" style="color:var(--text-dim);margin-top:6px">官方：灵活施法消耗 <b>1 附赠动作</b>；' +
      '不能生成或消耗**高于 5 环**的法术位，生成的位在长休后消散。</div>';
    body.querySelectorAll('[data-fm]').forEach(el => {
      el.onclick = () => {
        const mode = el.dataset.fm, ring = +el.dataset.fr;
        OD.ui.closeOverlay();
        if (B.remote) { mpBattleOp('flex', { mode, ring }); return; }   // 客机：房主权威执行
        if (core.bonusUsed) { log(u.name + ' 的附赠动作已用过（每回合一次）'); return; }
        if (!core.flexibleCast(u, mode, ring)) return;   // 资源不满足：core 内已写日志，**不白扣附赠**
        core.useBonus();
        render();
        mpBroadcastBattle();
      };
    });
  }

  /** 升环候选环位（2026-09-16 修）：
      原实现是**两处硬编码 `r <= 6`**（self 分支 + 主分支），语义上把"遍历上界"和"最高可升到几环"写成了同一个数 ——
      后果：6 环法术（冰墙术/棘墙术）`s.level+1 = 7 > 6` ⇒ rings 恒空、**升环面板永不弹出**；
      而它当时对普通施法者"碰巧正确"（`OD.SPELL_SLOTS.full` 只到 12 级/6 环），一旦法术位表补到 20 级就会变成新 bug。
      现在上限由**角色实际法术位表**推出（`u.spellSlotMax` 最高键，回退 `u.spellSlots` 最高键），
      测试角色 `unlimitedSpells` 放开到 9 环（官方最高环；学徒莉娜的法术书铺到 7/8 环，此前永远看不到这些档）。
      core 侧仍有权威校验（`combat-core performSkill`：未达环级/位不足即拒绝），本函数只管"面板列哪些档"。 */
  function upcastRings(u, s) {
    const keys = Object.keys(u.spellSlotMax || {}).map(Number).filter(k => k > 0);
    let cap = keys.length ? Math.max.apply(null, keys) : 0;
    if (!cap) cap = Object.keys(u.spellSlots || {}).map(Number).filter(k => k > 0).reduce((m, k) => Math.max(m, k), 0);
    cap = Math.max(cap, 6);   // 法术位表缺失（旧档/直构单位）→ 保持此前 6 环行为，不制造新分支
    if (u.unlimitedSpells) cap = 9;
    const rings = [];
    for (let r = (s.level || 0) + 1; r <= cap; r++) {
      if (u.unlimitedSpells || (u.spellSlots || {})[r] > 0) rings.push(r);
    }
    return rings;
  }

  /** 超魔法·远程法术（2026-09-21 P2 术士）：本次施法的**有效射程**。
   *  未选「远程法术」→ 原值（行为与加超魔法之前**完全一致**，既有用例零影响）。 */
  function mmRange(s) {
    if (!s) return undefined;
    if ((B.skillMM || []).indexOf('distant') === -1) return s.range;
    const r0 = s.range || 0;
    return r0 <= 5 ? 30 : r0 * 2;
  }

  function pickUpcastRing(u, s, rings) {
    const eff = d => (s.upcast.perDice ? '伤害骰 +' + (d * s.upcast.perDice) + ' 枚' : '')
      + (s.upcast.perTarget ? '目标/飞弹 +' + (d * s.upcast.perTarget) + ' 个' : '')
      + (s.upcast.perSummon ? '召唤数量 +' + (d * s.upcast.perSummon) + ' 个' : '')
      + (s.upcast.perTempHp ? '临时生命 +' + (d * s.upcast.perTempHp) + '（反伤同步）' : '');   // 2026-08-24：艾嘉西斯之铠/援助术
    const body = OD.ui.openOverlay('', { title: '✨ 施放环位 · ' + s.name, cls: 'popup' });
    body.innerHTML =
      '<div class="ia-row clickable" data-ring="' + s.level + '" style="cursor:pointer"><span class="ia-p">' +
      esc(s.name) + '　<span class="eq-ac">' + s.level + ' 环位（基础）</span></span></div>' +
      rings.map(r =>
        '<div class="ia-row clickable" data-ring="' + r + '" style="cursor:pointer"><span class="ia-p">' +
        esc(s.name) + '　<span class="eq-ac">' + r + ' 环位 · ' + eff(r - s.level) + '（剩余 ' +
        (u.unlimitedSpells ? '测试·不限' : (u.spellSlots[r] || 0)) + '）</span></span></div>'
      ).join('') +
      '<div class="pvtext" style="color:var(--text-dim);margin-top:6px">升环 = 消耗更高环位获得强化效果（官方升环规则）。</div>';
    body.querySelectorAll('[data-ring]').forEach(el => {
      el.onclick = () => {
        OD.ui.closeOverlay();
        B.skillRing = +el.dataset.ring;
        B.skillMode = s;
        B.concTag = null;
        // 升环召唤（2026-08-24 修）：选环位后直接弹召唤类型——原流程需再点技能按钮（但会触发取消，要点三次）
        if (s.summon && s.summon.options && s.summon.options.length > 1) { pickSummonType(u, s); return; }
        if (s.summon) B.summonPick = s.summon.id;
        render();
        log('将以 ' + B.skillRing + ' 环位施放「' + s.name + '」——选择目标（右键取消）');
      };
    });
  }

  /** 召唤类型选择弹层（唤起死灵：僵尸/骷髅弓箭手；召唤元素：四系+执政官；魔宠：15 形态） */
  function pickSummonType(u, s) {
    const opts = (s.summon.options || []).map(k => OD.SUMMONS[k]).filter(Boolean);
    if (!opts.length) { B.summonPick = s.summon.id; B.skillMode = s; render(); return; }
    const body = OD.ui.openOverlay('', { title: '✨ 召唤 · 选择 ' + s.summon.name + ' 类型', cls: 'popup' });
    body.innerHTML = opts.map((d, i) =>
      '<div class="ia-row clickable" data-sm="' + i + '" style="cursor:pointer">' +
      '<span class="ia-p">' + d.avatar + ' ' + esc(d.name) + '　<span class="eq-ac">HP ' + d.hp + ' · AC ' + d.ac +
      ' · 攻 +' + d.attackBonus + ' · ' + esc(d.damageDice) + '</span>' +
      (d.desc ? '<br><span style="color:var(--text-dim);font-size:11px">' + esc(d.desc) + '</span>' : '') +
      '</span></div>').join('') +
      '<div class="pvtext" style="color:var(--text-dim);margin-top:6px">选择类型后，点击战场空地完成召唤（可点单位所在处）· 右键取消</div>';
    body.querySelectorAll('[data-sm]').forEach(el => {
      el.onclick = () => {
        OD.ui.closeOverlay();
        // 用 options 的 key（SUMMONS 条目对象无 id 字段——此前取 opts[i].id 恒为 undefined → 回退默认类型，
        // 导致魔宠/骷髅/水元素等永远召不出）
        B.summonPick = (s.summon.options || [])[+el.dataset.sm] || s.summon.id;
        B.skillMode = s;
        B.concTag = null;
        render();
        log('选择召唤 ' + esc(OD.SUMMONS[B.summonPick].name) + '——点击空地完成召唤（右键取消）');
      };
    });
  }
  /** 2026-10-06 真机⑮（荒野形态）：**形态选择弹层** —— 按德鲁伊等级的 CR 上限筛出来的野兽。
      选完立刻变形（荒野形态只能对自己，不用再点目标）。 */
  function pickWildForm(u, s, forms) {
    /* ⚠ 2026-10-20 真机（用户第 3/8 条：「选巨山羊，变巨蜈蚣」「变什么都是巨山羊」）——
       **下标错位**：面板 DOM 写的是 opts（过滤掉解析不到的形态后）的下标，点击却取 forms[下标]
       ⇒ 只要形态表里有一个 id 在怪物库里查不到，后面每个选项都会**整体错一格**（选 A 变 B）。
       现在 DOM 里存的是**形态 id**，点击直接取 id；并且只渲染**真正能解析**的那几条。 */
    const opts = [];
    forms.forEach(id => {
      const d = OD.findMonster && OD.findMonster(id);
      if (d && id) opts.push({ id: String(id), d: d });
    });
    if (!opts.length) { log('⚠ ' + (s.name || s.id) + '：没有可用形态（怪物库里筛不到符合 CR 上限的野兽）'); return; }
    const body = OD.ui.openOverlay('', { title: '🐺 荒野形态 · 选择野兽', cls: 'popup' });
    body.innerHTML = opts.map(o =>
      '<div class="ia-row clickable" data-sf="' + esc(o.id) + '" style="cursor:pointer">' +
      '<span class="ia-p">' + (o.d.avatar || '🐾') + ' ' + esc(o.d.name) + '　<span class="eq-ac">CR ' + (o.d.cr || '—') +
      ' · HP ' + (o.d.hp != null ? o.d.hp : '?') + ' · AC ' + (o.d.ac != null ? o.d.ac : '?') +
      (o.d.attackBonus != null ? ' · 攻 +' + o.d.attackBonus : '') + '</span>' +
      (o.d.desc ? '<br><span style="color:var(--text-dim);font-size:11px">' + esc(String(o.d.desc).slice(0, 120)) + '</span>' : '') +
      '</span></div>').join('') +
      '<div class="pvtext" style="color:var(--text-dim);margin-top:6px">选完<b>立刻变形</b>（荒野形态只能对自己）；形态被打空会自动变回来 · 右键取消</div>';
    body.querySelectorAll('[data-sf]').forEach(el => {
      el.onclick = () => {
        OD.ui.closeOverlay();
        /* 存**形态 id**（不是下标）——这是本次错位 bug 的根因，别再改回 forms[+el.dataset.sf]。 */
        B.formPick = el.dataset.sf;
        mpExecSkill(u, s, [u], B.skillRing ? { ring: B.skillRing } : undefined);
        B.formPick = null;   // 客机分支由 mpExecSkill 带走 d.form，这里清掉本地残留
        B.skillRing = null;
        B.confirmSkill = null;
        B.concTag = null;
      };
    });
  }

  /**
   * 投掷选物（2026-08-25 用户双通道）：
   * - 方案 A：点[投掷]技能 → 本面板（装备投掷词条武器 + 背包可投物全列）
   * - 方案 B：背包右键可投掷物 → pickThrowItem(u, 指定 id) 直接进入选目标
   * **背包物品投掷消耗**（用户：投掷花费实打实的物品）；装备槽武器投掷不消耗（手持武器扔了还在手里）
   * 选中后进入选目标模式，动态生成投掷技能（武器骰 + 角色伤害加值；特化物自带骰/点燃）
   */
  function pickThrowItem(u, fixedId) {
    const sess = OD.session.get();
    const items = [];
    const fromInv = {};   // id → true（背包物品——投掷后消耗）
    const add = (it, fromBag) => { if (it && !items.some(x => x.id === it.id)) { items.push(it); if (fromBag) fromInv[it.id] = true; } };
    ['main', 'off', 'ranged'].forEach(slot => {
      let it = u.equipment && u.equipment[slot] ? OD.findItem(u.equipment[slot]) : null;
      // 2026-08-30 修：客机快照无 equipment 字段——用武器对象 id 回退（buildWeapons 装备武器带 itemId）
      if (!it && u.weapons && u.weapons[slot] && u.weapons[slot].id) it = OD.findItem(u.weapons[slot].id);
      if (it && it.dice && it.props && it.props.some(p => p.indexOf('投掷') !== -1)) add(it, false);   // 装备武器：不消耗
    });
    (sess.inventory || []).forEach(id => {
      const it = OD.findItem(id);
      if (!it) return;
      if (it.dice && it.props && it.props.some(p => p.indexOf('投掷') !== -1)) add(it, true);
      else if (it.throwable) add(it, true);
    });
    if (fixedId) {
      // 方案 B：背包右键指定物品——直接用该物品（无需面板）
      const it = OD.findItem(fixedId);
      if (!it) { OD.ui.toast('物品不存在', 'warn'); return; }
      startThrow(u, it, fromInv[it.id]);
      return;
    }
    if (!items.length) { OD.ui.toast('没有可投掷的物品（武器需带投掷词条，或持有强酸/圣水/炽火胶）', 'warn'); return; }
    const body = OD.ui.openOverlay('', { title: '选择投掷物（背包物品投掷后消耗 · 装备武器不消耗）', cls: 'popup' });
    body.innerHTML = items.map((it, i) =>
      '<div class="ia-row"><span class="ia-p">' + esc(it.name) + '　' +
      esc(it.throwable ? it.throwable.dice + ' ' + it.throwable.dmgType : it.dice + ' ' + it.dmgType) +
      (it.throwable && it.throwable.ignite ? ' · 🔥 点燃' : '') +
      (fromInv[it.id] ? '　<span class="eq-ac">背包 ×' + (sess.inventory.filter(x => x === it.id).length) + '（消耗）</span>' : '　<span class="eq-ac">装备（不消耗）</span>') +
      '</span><button class="pvbtn" data-t="' + i + '">投掷</button></div>').join('');
    body.querySelectorAll('[data-t]').forEach(btn => {
      btn.onclick = () => {
        const it = items[+btn.dataset.t];
        OD.ui.closeOverlay();
        startThrow(u, it, fromInv[it.id]);
      };
    });
  }
  /** 2026-09-07 刃之魔契：契约武器形制选择面板（战斗内动作——每次召唤可选形制，替代升级时选定） */
  function pickPactBlade(u) {
    const body = OD.ui.openOverlay('', { title: '⚔ 召唤契约武器 · 选择形制（近战 · 熟练 · 视为魔法武器）', cls: 'popup' });
    body.innerHTML = (OD.PACT_WEAPONS || []).map((w, i) =>
      '<div class="ia-row"><span class="ia-p">' + esc(w.name) + '　<span class="eq-ac">' + w.dice +
      (w.ability === 'dex' ? ' · 灵巧（敏捷）' : ' · 力量') + '</span></span>' +
      '<button class="pvbtn" data-w="' + i + '">⚔ 召唤</button></div>').join('') +
      '<div class="pvtext" style="color:var(--text-dim);margin-top:6px">消耗 1 个动作。召唤后武器成为你的默认攻击武器（伤害骰即时生效）。</div>';
    body.querySelectorAll('[data-w]').forEach(btn => {
      btn.onclick = () => {
        const w = (OD.PACT_WEAPONS || [])[+btn.dataset.w];
        if (!w) return;
        OD.ui.closeOverlay();
        conjurePactBlade(u, w);
      };
    });
  }
  /** 结算：记录形制 + 替换普攻骰 + 消耗动作（疾走同款 useAction；多人远端由房主执行） */
  function conjurePactBlade(u, w) {
    // 2026-09-15 修（P5 遗留）：客机**必须发指令**，不能本地改。原实现直接改本地镜像
    // （u.damageDice + 镜像 core 的 damageDiceSides）并用 `!B.remote` 跳过动作消耗——
    // 房主完全不知情，下一次权威广播就把这笔"召唤"抹掉（玩家看到武器闪一下又没了）。
    // 只发形制 id：房主按自己的表解析（数值不信客机）。
    if (B.remote) { mpBattleOp('skill', { skillId: 'pact-blade-summon', pactWeapon: w && w.id }); return; }
    u.pactBlade = { id: w.id, name: w.name, dice: w.dice, ability: w.ability };
    u.damageDice = w.dice;
    const c = core.combatants && core.combatants.find(x => x.isPlayer && x.id === u.id);
    if (c) { c.damageDiceSides = diceSides(w.dice); c.damageCount = diceCount(w.dice); }
    /* 2026-10-20 用户第 18 条：**攻击实际读的是 weapons.main**（core 的 isWeaponSkill 分支），
       只改 damageDice 不改武器 ⇒ 调查面板照旧显示匕首 1d4、普攻也照旧掷 1d4。
       契约武器"召到手里" ⇒ 直接把主手换成它（含 equipped 标记，core 才会采信）。 */
    const pactW = { name: w.name, dice: w.dice, pact: true, id: w.id, ability: w.ability, equipped: true, bonus: 0, props: [] };
    u.weapons = u.weapons || {};
    u.weapons.main = pactW;
    if (c) {
      c.weapons = c.weapons || {};
      c.weapons.main = Object.assign({}, pactW);
    }
    if (OD.session && OD.session.get) {   // 冒险界面 / 下一场战斗也要看到这把契约武器
      const ss = OD.session.get();
      const p = ss && (ss.party || []).find(x => x && x.id === u.id);
      if (p) p.pactBlade = Object.assign({}, u.pactBlade);
    }
    if (!B.remote && !core.useAction()) { log(u.name + ' 的动作已用过（每回合一次）'); return; }
    log('⚔ ' + u.name + ' 召唤契约武器「' + w.name + '」（' + w.dice + '）——视为熟练魔法武器');
    render();
    if (typeof mpBroadcastBattle === 'function') mpBroadcastBattle();
  }

  /** 进入投掷目标模式（动态投掷技能 + 记录消耗来源） */
  function startThrow(u, it, fromBag) {
    B.skillMode = makeThrowSkill(u, it);
    B.pendingThrow = fromBag ? it.id : null;   // 背包投掷物 → 释放后消耗；装备武器不消耗
    log('🎯 ' + u.name + ' 准备投掷「' + it.name + '」——点击目标（右键取消）' + (fromBag ? '（消耗一份）' : ''));
    render();
  }
  /** 投掷动态技能（2026-08-30 抽出：startThrow 与客机远端重建 mpExecRemoteOp 共用） */
  function makeThrowSkill(u, it) {
    return {
      id: 'throw:' + it.id, name: '投掷·' + it.name, category: 'action', target: 'unit', consume: 'action',
      range: 20 + Math.max(0, OD.mod(u.str || 10)) * 5,   // 2026-08-24 修：投掷射程随力量（悬浮提示同步正确）
      damageDiceSides: diceSides(it.throwable ? it.throwable.dice : it.dice),
      damageBonus: it.throwable ? 0 : (u.damageBonus || 0),
      tags: (it.throwable && it.throwable.tags) || [],
      applyEffects: (it.throwable && it.throwable.ignite)
        ? [{ id: 'burning', name: '灼烧', tags: ['fire', 'dot', 'burning'], duration: 3, dice: '1d4' }] : undefined
    };
  }

  /* 2026-10-13（用户点名：瞬移要做）：**瞬移落点**（AI 用）。
     · 有目标 ⇒ 复用玩家侧那条路径：`findAdjacentSpot`（目标身边 8 方向空位，间距 0.85 格）——
       "点目标 = 瞬移到它身边"是 2026-08-25 用户拍的板，AI 走同一份几何；
     · 没目标（空放）⇒ 沿"远离最近敌人"的方向退，再拉出障碍物。
     返回世界坐标。 */
  /* 2026-10-13（用户：「墙，现在可以实现了」）：**AI 造墙的落点/方向**（本地 AI 与 LLM 决策共用一份）。
     · 方向 = 施法者 → 锚点（LLM 给的目标 / 本地 AI 锁定的那个敌人）；
     · 起点 = 沿该方向距施法者 **1 格**处（别贴着自己脸，也别落在自己脚下）；
     · 长度 = 数据里的 wall.length（墙类动作没有"拖动定长"这回事，AI 一律用满长）；
     · **合法性复用 `wallCandidate`**（越界 / 太短 / 超射程 / 与已有墙重叠 —— 判据只有一份），
       并在其上补一条：墙的**两端**也不能压到障碍里（否则会出现"半截墙陷在石头里"的观感）。
     返回 { ax, ay, dx, dy, cells } 或 null（null ⇒ 调用方回落普攻，绝不静默失败）。 */
  function aiWallSpot(u, sk, anchor) {
    if (!u || !sk || !sk.wall || !anchor) return null;
    const lim = wallLimits(sk);
    const d = Math.hypot(anchor.x - u.x, anchor.y - u.y);
    if (d < CELL * 0.5) return null;   // 锚点就在自己身上 ⇒ 方向无意义
    const dx = (anchor.x - u.x) / d, dy = (anchor.y - u.y) / d;
    const ax = snapToCell(u.x + dx * CELL), ay = snapToCell(u.y + dy * CELL);
    /* ⚠ 2026-10-13 实测坑：直接把 `lim.max`（冰墙 = 10 格 = 460px）当"要走多远"去问 wallCandidate，
       在**敌人在 9 格内**时会被射程判据判成非法（12 格 > 60 尺/2 = 6 格 ⇒ `bad` 非空）⇒ 恒返回 null。
       正确做法 = 墙长取「**数据里的长度**」与「**锚点还有多远**」的较小值（够到敌人就够，别越过它）。 */
    const want = Math.max(1, Math.min(lim.max, Math.floor((d - CELL * 0.5) / CELL)));
    if (want < 2) return null;          // 连 2 格都摆不下 ⇒ 不值得放（调用方回落普攻）
    const prev = B.wallFrom;
    B.wallFrom = { x: ax, y: ay };       // wallCandidate 读 B.wallFrom / B.skillMode
    const prevMode = B.skillMode;
    B.skillMode = sk;
    let cand = null;
    try { cand = wallCandidate(ax + dx * want * CELL, ay + dy * want * CELL); } catch (e) { cand = null; }
    B.wallFrom = prev; B.skillMode = prevMode;
    if (!cand || cand.bad.length || !cand.cells) return null;
    const bx = ax + dx * cand.cells * CELL, by = ay + dy * cand.cells * CELL;
    if (cellHardBlocked(Math.round((bx - CELL / 2) / CELL), Math.round((by - CELL / 2) / CELL), B.scene)) return null;
    return { ax: ax, ay: ay, dx: dx, dy: dy, cells: cand.cells };
  }
  function teleportSpotFor(u, target) {
    if (target) {
      const spot = findAdjacentSpot(u, target);
      if (spot) return spot;
    }
    const foes = core.combatants.filter(c => c && c.isAlive && !c.isDown && (!!c.isPlayer !== !!u.isPlayer));
    let ang = 0;
    if (foes.length) {
      const near = foes.slice().sort((a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y))[0];
      ang = Math.atan2(u.y - near.y, u.x - near.x);
    }
    const st = stageSize();
    return clampTargetToFree(Math.max(30, Math.min(st.w - 30, u.x + Math.cos(ang) * CELL * 2)),
      Math.max(30, Math.min(st.h - 30, u.y + Math.sin(ang) * CELL * 2)), u);
  }
  /** 目标身边空位（2026-08-25 用户：瞬移点到目标单位——8 方向找不与其他单位重叠的落点，间距 0.85 格防贴脸重叠） */
  function findAdjacentSpot(u, target) {
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
    for (const [dx, dy] of dirs) {
      const nx = target.x + dx * CELL * 0.85, ny = target.y + dy * CELL * 0.85;
      const blocked = B.units.some(o => !o.isDead && Math.hypot(o.x - nx, o.y - ny) <= tokenRadius(o) + tokenRadius(u));
      if (!blocked) return { x: nx, y: ny };
    }
    return null;
  }

  /** 繁彩球元素选择（2026-08-25 用户：仿召唤/投掷二级面板——6 元素，命中 3d8 对应元素 + 1 格溅射 + 地形） */
  function pickChromatic(u, s) {
    const opts = s.chromatic || [];
    if (!opts.length) { B.skillMode = s; render(); return; }
    const body = OD.ui.openOverlay('', { title: '✨ 繁彩球 · 选择元素', cls: 'popup' });
    body.innerHTML = opts.map((o, i) =>
      '<div class="ia-row clickable" data-el="' + i + '" style="cursor:pointer">' +
      '<span class="ia-p">' + esc(o.name) + '　<span class="eq-ac">3d8 ' + esc(o.dmgLabel) +
      (o.groundFx ? ' · 地形 ' + esc(o.groundFx.name) + '（劣势 ' + o.groundFx.duration + ' 回合）' : '') +
      '</span></span></div>').join('') +
      '<div class="pvtext" style="color:var(--text-dim);margin-top:6px">选择元素后点击目标单位释放（命中溅射 1 格）· 右键取消</div>';
    body.querySelectorAll('[data-el]').forEach(el => {
      el.onclick = () => {
        const o = opts[+el.dataset.el];
        OD.ui.closeOverlay();
        B.skillMode = makeChromaticSkill(o, s);
        render();
      };
    });
  }
  /** 繁彩球元素动态技能（2026-08-30 抽出：pickChromatic 与客机远端重建 mpExecRemoteOp 共用） */
  function makeChromaticSkill(o, base) {
    return {
      id: 'chromatic:' + o.key, name: '繁彩球·' + o.name, category: 'spell', level: 1,
      target: 'unit', consume: 'action', range: base.range || 90,
      tags: [o.key === 'lightning' ? 'electric' : o.key === 'thunder' ? 'thunder' : o.key],
      damageDiceSides: 8, damageCount: 3, damageBonus: 0, upcast: { perDice: 1 },
      save: { stat: 'dex', dc: 12, type: o.dmgLabel, dice: '1d8', radius: 1 },   // 小 AOE：目标 1 格溅射豁免
      groundFx: o.groundFx,
      desc: '繁彩球·' + o.name + '：远程法术攻击 3d8 ' + o.dmgLabel +
        (o.groundFx ? '，命中处形成' + o.groundFx.name + '（劣势地形 ' + o.groundFx.duration + ' 回合）' : '') +
        '；目标 1 格内溅射豁免（DC12，失败 1d8 ' + o.dmgLabel + '）。'
    };
  }

  /** 技能选目标释放：unit 点单位 / area 点地或点单位（头像圆与爆炸圆相交，体型大更容易被刮到）/ heal 点我方
      2026-08-22 法术效果实现：shape（ring 自身环状 / line 线状矩形）、multi 多目标连续选择、heal AOE 只治疗友方 */
  function tryCastSkill(target, x, y) {
    const s = B.skillMode;
    const u = cur();
    // 2026-08-29 客机远端：数据源切换（交互完整复用）
    // 2026-08-30 防御：客机只能操作自己的回合（技能面板显示已按 canOperate——这里兜底任何进入路径）
    if (mpIn() && !canOperate(u)) { log('⏳ 当前不是你的回合——无法释放技能'); return; }
    const ro = B.skillRing ? { ring: B.skillRing } : {};   // 升环施放环位（升环法术）；近战攻击时另附敌方护盾卷轴反应（见下）
    /* 2026-10-06 真机⑥：两个「模型里早就声明、引擎一直没做」的目标门控（都在这里统一拦，不烧法术位/动作）：
       ① mode: corpse（尸体引爆术）= **只能对尸体放**：点的地方 1 格内没有尸体 ⇒ 拒绝并说明；
       ② mode: ally-undead（骸骨易位）= 目标必须是**不死生物**。 */
    if (s.mode === 'corpse') {
      const cx0 = target ? target.x : x, cy0 = target ? target.y : y;
      const near = (B.deaths || []).some(d => d && d.x != null && d.y != null && Math.hypot(d.x - cx0, d.y - cy0) <= CELL * 1.2);
      if (!near) { log('🦴 「' + s.name + '」只能对**尸体**使用——这里没有尸体（先击杀一个目标再来）'); return; }
    }
    if (s.mode === 'ally-undead' && target && !unitTypeMatch(target, '不死生物')) {
      log('🦴 「' + s.name + '」只能对**不死生物**使用——' + target.name + ' 不是亡灵'); return;
    }
    if (s.target === 'area') {
      if (s.summon) {
        // 召唤（2026-08-24 用户：指定地面召唤——多召唤物逐个点位置，点一处放一个圈；距离限制 = 技能 range）
        const cx = target ? target.x : x, cy = target ? target.y : y;
        const sRange = s.range || 30;
        if (Math.hypot(cx - u.x, cy - u.y) > sRange * PX_PER_FEET) {
          log(u.name + ' 距离太远（' + s.name + ' 召唤射程 ' + sRange + ' 尺）');
          return;
        }
        // 升环召唤数量（2026-08-24：perSummon 视图层折算——唤起死灵升 4 环 = 2 只）
        const cnt = (s.summon.count || 1) + (B.skillRing && B.skillRing > (s.level || 0)
          ? (B.skillRing - s.level) * ((s.upcast && s.upcast.perSummon) || 0) : 0);
        B.summonPicks = B.summonPicks || [];
        if (B.summonPicks.length >= cnt) {   // 已有标记 + 再点 = 提前释放（BG3 手感）
          B.lastCastPos = B.summonPicks[0];
          B.skillMode = null;
          B.skillRing = null;
          B.concTag = null;
          mpExecSkill(u, s, [], ro);
          return;
        }
        B.summonPicks.push({ x: cx, y: cy });
        if (B.summonPicks.length >= cnt) {
          B.lastCastPos = B.summonPicks[0];
          B.skillMode = null;
          B.skillRing = null;
          B.concTag = null;
          mpExecSkill(u, s, [], ro);
        } else {
          render();
          log('已标记 ' + B.summonPicks.length + '/' + cnt + ' 个召唤位置（' + s.name + '）——再点或点「✓ 召唤」提前释放 · 右键取消');
        }
        return;
      }
      if (s.wall) {
        /* 墙的两步放置（2026-09-30 用户口径：点技能 → 点起点 → 拖方向/长度 → 再点/松开确认终点）。
           原来一次点击就把起点与方向一起定了、长度写死 ⇒ 现在：
             第一次点击 = 只定起点（吸附格心，**不施法、不耗动作**）；
             第二次点击 = 确认终点（校验通过才落墙，格数按拖动算）；
           非法时只提示不落墙（动作/法术位一点都不消耗）。 */
        const cx = snapToCell(x), cy = snapToCell(y);
        if (!B.wallFrom) {
          B.wallFrom = { x: cx, y: cy };
          B.wallCells = 0; B.wallBad = null;
          const lim = wallLimits(s);
          log('📏 「' + s.name + '」起点已定（格 ' + Math.round(cx / CELL) + ',' + Math.round(cy / CELL) + '）——拖动鼠标决定方向与长度（' +
            lim.min + '~' + lim.max + ' 格），再点一下确认终点 · 右键取消');
          render();
          return;
        }
        const cand = wallCandidate(x, y);
        B.wallCells = cand.cells; B.wallBad = cand.bad;
        if (cand.bad.length) { log(wallBadText(cand.bad) + '——换个位置再点（本次不消耗动作）'); render(); return; }
        const ax = B.wallFrom.x, ay = B.wallFrom.y;
        const ang = Math.atan2(cand.y - ay, cand.x - ax);
        B.lastCastPos = { x: ax, y: ay };
        B.wallDir = { x: Math.cos(ang), y: Math.sin(ang) };
        B.wallRing = B.skillRing;   // 升环环位（addWall 里算伤害加成，须在清空前保存）
        B.skillMode = null;
        B.skillRing = null;
        B.concTag = null;
        mpExecSkill(u, s, [], ro);
        return;
      }
      if (s.teleport) {
        // 迷踪步/暗影步/妖之步/任意门（2026-08-23）：附赠传送到落点（不耗移动力，可空放）
        // 2026-08-25 用户：点击目标单位 = 直接瞬移到其身边空位（不再套用移动落点，直观）
        let cx, cy;
        if (target) {
          const spot = findAdjacentSpot(u, target);
          if (!spot) { log('目标周围没有空位，无法瞬移过去'); return; }
          cx = spot.x; cy = spot.y;
        } else { cx = x; cy = y; }
        B.lastCastPos = { x: cx, y: cy };
        B.skillMode = null;
        B.skillRing = null;
        B.concTag = null;
        mpExecSkill(u, s, [], ro);   // 消耗附赠槽
        const fromX = u.x, fromY = u.y;    // 2026-08-25：瞬移特效——旧位残影 + 新位闪现（原直接设坐标无视觉反馈）
        teleportUnit(u, cx, cy);   // 2026-08-31 C13：瞬闪（禁滑动）
        teleportFx(fromX, fromY, u);   // 残影保留
        log(u.name + ' ' + s.name + '——瞬移到 ' + (target ? target.name + ' 身边' : Math.round(cx / CELL) + ',' + Math.round(cy / CELL) + ' 处') + '！');
        mpBroadcastAnim({ kind: 'teleport', attacker: u.id, x: cx, y: cy });   // 2026-08-31 C12：客机瞬移动画同步
        return;
      }
      let inRange = [];
      if (s.shape === 'ring') {
        // 雷鸣波：以施法者为中心的 1 格环（15 尺立方简化），不含自身
        inRange = R.CombatCore.hitRing(units(), u.x, u.y, s.radius, CELL, tokenRadius(u)).filter(t => t !== u);
        B.lastCastPos = { x: u.x, y: u.y };
      } else if (s.shape === 'line') {
        // 线状矩形（闪电束/雷鸣波/阳炎射线）：从施法者向目标方向延伸 length 格、宽 width 格——
        // 施法者自身不受影响（5e 线/立方法术自施法者发出；2026-08-24 雷鸣波改矩形后统一排除，原闪电束会误伤自己）
        const cx = target ? target.x : x, cy = target ? target.y : y;
        inRange = R.CombatCore.hitLine(units(), u.x, u.y, cx, cy, s.line.length, s.line.width, CELL, tokenRadius(u) * 0.5)
          .filter(t => t !== u);
        B.lastCastPos = { x: cx, y: cy };
      } else if (s.shape === 'cone') {
        // 锥形（2026-08-26 寒冰锥/龙息吐息）：顶点 = 施法者，向点击方向延伸 length 格、远端全宽 width 格——
        // 官方锥形远端宽度 = 长度（等腰三角形）；施法者自身不受影响（同线状，从自身发出）
        const cx = target ? target.x : x, cy = target ? target.y : y;
        inRange = R.CombatCore.hitCone(units(), u.x, u.y, cx, cy, s.cone.length, s.cone.width, CELL, tokenRadius(u) * 0.5)
          .filter(t => t !== u);
        B.lastCastPos = { x: cx, y: cy };   // 供 skillResolved 生成地形/元素反应（锥形落点 = 方向指向）
      } else {
        const cx = target ? target.x : x, cy = target ? target.y : y;   // 点单位 = 以其中心为落点
        // 边缘判定（2026-08-23 用户定：范围圆与目标头像圆**相交**（相切不算）——体型大的单位更容易被波及，符合直觉与战斗策略）
        inRange = units().filter(t => t.isAlive &&
          Math.hypot(t.x - cx, t.y - cy) < s.radius * CELL + tokenRadius(t));
        B.lastCastPos = { x: cx, y: cy };   // 供 skillResolved 生成地形/元素反应
      }
      if (s.heal) inRange = inRange.filter(t => t.isPlayer);   // 治疗祷言：AOE 治疗只对友方
      // 2026-08-24：允许空 AOE——范围内无单位也可释放（落点地形/元素反应照常生效；治疗空放 = 白费动作）
      B.skillMode = null;
      B.skillRing = null;
      B.concTag = null;
      mpExecSkill(u, s, inRange, ro);
      return;
    }
    if (!target) { log('请点击目标单位'); return; }
    // 投掷（2026-08-24 用户）：射程随力量属性调整——力量修正每 +1 投掷 +5 尺（力量 16 → 35 尺）；
    // 2026-08-24 修：动态投掷技能 id = 'throw:物品id'（pickThrowItem），原 === 'throw' 恒不匹配 → 力量加成从未生效
    const range = s.id.indexOf('throw') === 0 ? 20 + Math.max(0, OD.mod(u.str || 10)) * 5 : mmRange(s);
    if (!inRange(u, target, range)) {
      if (B.remote) {
        // 2026-09-01 客机：本地不执行移动——直接发技能指令，房主权威端 autoApproach 后执行
        // （原本地 moveUnit 对 remote 直接 return → autoApproach 恒失败 → 客机近战永远"距离太远"）
        mpExecSkill(u, s, [target], ro);
        return;
      }
      // 近战（射程 ≤5 尺）：自动走位到攻击距离再打（2026-09-01 partial：够不到也先靠近，日志明确还差几尺）；
      // 远程距离不够仍提示
      // 2026-09-07 差 0~0.5 尺（MELEE_GRACE 攻击容差内，inRange 已含）→ 不弹提示直接放行攻击结算
      const meleeAtk = range && range <= 5;
      // 2026-09-11 用户：敌方护盾术卷轴自动反应——原挂在"点敌人快捷攻击"上（快捷攻击已去掉），迁移至技能条近战攻击路径
      if (meleeAtk && !B.remote && !core.reactionUsed && target && (target.skills || []).some(x => x.id === 'shield' && x.scrollCast)) {
        log('🛡 ' + esc(target.name) + ' 使用了护盾术（法术卷轴）');
        shieldFx(target);
        mpBroadcastAnim({ kind: 'shield', target: target.id });   // C11/C12：护盾光环 + 客机同步
        ro.reaction = { id: 'shield' };
      }
      if (meleeAtk) {
        if (autoApproach(u, target, range)) {
          render();
        } else if (!inRange(u, target, range)) {
          const left = Math.round((Math.hypot(target.x - u.x, target.y - u.y) - reachBound(5)) / PX_PER_FEET);
          log(u.name + ' 已尽力靠近，还差 ' + Math.max(0, left) + ' 尺进入攻击距离（移动力不足）——可点地移动继续靠近');
          return;
        }
      } else if (!inRange(u, target, range)) {
        log(u.name + ' 距离太远（' + s.name + ' 射程 ' + range + ' 尺）');
        return;
      }
    }
    // 目标阵营（2026-08-24 放宽）：'ally' 仅友方（buff/治疗/协助）；'enemy'/'both' 敌我均可——
    // 攻击/法术可对队友施放（5e 允许攻击任意生物，BG3 同；便于测试队友伤害/治疗验证）
    const side = s.targetSide || (s.heal ? 'ally' : 'enemy');
    // 2026-08-24 用户：濒死（死亡豁免中）单位不可被「协助」——干扰敌人给队友攻击优势的动作对无意识目标
    // 无意义（治疗/复活例外——拉起濒死队友必须可点）
    if (s.id === 'help' && target.isDown) {
      log(target.name + ' 已倒地濒死（死亡豁免中）——无法协助（先治疗拉起）');
      return;
    }
    if (side === 'ally' ? target.isPlayer : true) {
      // 2026-08-31 用户①：弹道法术视线判定——施法者→目标连线被障碍遮挡 → 禁止释放
      // （魔法飞弹 autoHit / AOE 豁免；近战触击无弹道不查）
      if (losBlocked(u, s, target.x, target.y)) {
        log('⚠ ' + s.name + ' 的弹道路径被障碍物遮挡——无法释放（移开或换目标）');
        return;
      }
      // 多目标技能（祝福术/灾祸术/魔法飞弹 multi: N；2026-09-02 + 魔能爆射线数 = 角色 tier 动态）：
      // 连续点选，够数自动释放或点「✓ 释放」提前释放；
      // stack 技能（魔法飞弹/灼热射线/魔能爆）可对同一目标打多发——再点已选 = 加一发（2026-08-22 用户）；
      // 非 stack（祝福/灾祸/定身）再点已选 = 取消选择
      const ebMulti = s.id === 'eldritch-blast';   // 魔能爆：按总等级动态射线数（数据层无 static multi）
      if (s.multi || ebMulti) {   // 2026-10-03 用户第 24 项：`segSplit` 整条删掉（多段武器攻击只打同一目标）
        const m = effMulti(s, B.skillRing, u);   // 2026-08-24 修：升环后的多目标数；2026-10-20：射线数按**施法者 u**（别用 cur()）
        if (m > 1) {
          B.multiPicked = B.multiPicked || [];
          // 2026-08-30 修：已选判定按 id（原引用比较——客机快照刷新后旧引用失效，同目标重复入列/无法取消）
          const pickedIdx = B.multiPicked.findIndex(x => x && x.id === target.id);
          if (pickedIdx >= 0) {
            if (s.stack || ebMulti) {
              B.multiPicked.push(target);   // 同一目标再打一发（魔法飞弹/灼热射线/魔能爆）
            } else {
              B.multiPicked = B.multiPicked.filter(x => x.id !== target.id);
              render();
              log('已取消 ' + target.name + '（已选 ' + B.multiPicked.length + '/' + m + '）');
              return;
            }
          } else {
            // 2026-09-02 升环定身约束（官方）：新目标须与某个已选目标相距 30 尺内（链式满足即可）
            if ((s.id === 'hold-person' || s.id === 'hold-monster') && B.multiPicked.length &&
              !B.multiPicked.some(p => Math.hypot(p.x - target.x, p.y - target.y) <= 30 * PX_PER_FEET)) {
              log('⚠ ' + s.name + '：目标需与已选目标相距 30 尺内（升环多目标约束——' + target.name + ' 太远了）');
              return;
            }
            B.multiPicked.push(target);
          }
          if (B.multiPicked.length >= m) {
            const picked = B.multiPicked;
            B.skillMode = null;
            B.concTag = null;
            B.multiPicked = null;
            B.skillRing = null;
            mpExecSkill(u, s, picked, ro);
          } else {
            render();
            log((s.stack || ebMulti)
              ? '已分配 ' + B.multiPicked.length + '/' + m + ' 发（' + s.name + '）——再点已选目标 = 加打一发 · 或点「✓ 释放」提前施放 · 右键取消'
              : '已选 ' + B.multiPicked.length + '/' + m + ' 名目标（' + s.name + '），继续点击选择 · 或点技能按钮「✓ 释放」提前施放 · 右键取消');
          }
          return;
        }
        // 射线数 = 1（低等级魔能爆）：走常规单体施放
      }
      B.skillMode = null;
      B.skillRing = null;
      B.concTag = null;
      // 带豁免溅射的技能（冰刃/棘雹术）：目标 5 尺内单位并入结算（核心对首目标攻击检定 + 全员豁免）——
      // 2026-09-01 修：splash 此前只计算未传入 mpExecSkill（死代码）→ 溅射 AOE 从未生效（"只有单体伤害"）
      const splash = s.save && s.save.radius
        ? units().filter(t => t.isAlive && t !== target &&
            Math.hypot(t.x - target.x, t.y - target.y) < s.save.radius * CELL + tokenRadius(t))   // 边缘判定（同范围法术）
        : [];
      // 单体技能带地形（2026-08-25 繁彩球）：命中处生成地面效果——lastCastPos = 目标位置（原只 area 技能设置）
      if (s.groundFx) B.lastCastPos = { x: target.x, y: target.y };
      // 横扫攻击（2026-08-26 战技）：触及内另一目标（距目标 5 尺内）并入 targets[1]——core 结算连带 1d8
      const sweepT = s.maneuver === 'sweep'
        ? units().filter(t => t.isAlive && t !== target && t !== u &&
            Math.hypot(t.x - target.x, t.y - target.y) <= CELL + tokenRadius(t) + tokenRadius(target) &&
            (s.targetSide === 'ally' ? t.isPlayer : !t.isPlayer))
        : [];
      mpExecSkill(u, s, [target].concat(splash).concat(sweepT), ro);   // 2026-09-01 修：溅射目标并入结算（原只传 target+sweepT）
    } else {
      log('只能对友方单位使用（' + s.name + '）');   // 仅 ally 类（buff/治疗）会走到这里
    }
  }

  /* ---------------- ④ 状态卡（当前行动者） ---------------- */
  function renderStatus() {
    const box = $('battleStatus');
    const u = cur();   // 2026-08-29 修：客机远端 core 为 null——原 core.currentActor 使 render() 崩（左下角无头像/调查/操作全断）
    if (!u) { box.innerHTML = ''; return; }
    const pct = Math.max(0, Math.round(u.hp / u.maxHp * 100));
    const w = u.weapons || {};
    const ds = u.isDown ? '<span class="bs-ds">死亡豁免 ' + '✓'.repeat(u.deathSaveSuccess) + '✗'.repeat(u.deathSaveFail) + '</span>' : '';
    box.innerHTML =
      '<div class="bs-av">' + esc(u.avatar) + '</div>' +
      '<div class="bs-main">' +
      '<div class="bs-n">' + esc(u.name) + (u.isDown ? '（倒地）' : u.isStable ? '（昏迷）' : '') +
      (u.isPlayer ? '' : ' <span class="badge" style="margin-left:6px">敌方</span>') + '</div>' +
      '<div class="bs-hp">HP ' + Math.max(0, u.hp) + '/' + u.maxHp +
      (u.tempHp > 0 ? ' <span style="color:var(--ok)">+临时 ' + u.tempHp + '</span>' : '') +
      '<span class="hpbar"><span class="hpfill' + (pct < 35 ? ' low' : '') + '" style="width:' + pct + '%"></span></span></div>' +
      '<div class="bs-meta">AC ' + u.armorClass +
      (w.main ? ' · 主手 ' + esc(w.main.name) : '') +
      (w.off ? ' · 副手 ' + esc(w.off.name) : '') +
      (w.ranged ? ' · 远程 ' + esc(w.ranged.name) : '') +
      '</div>' + (fxHtml(u) ? '<div class="bs-fx">' + fxHtml(u) + '</div>' : '') + ds +
      '</div>';
  }

  /* ---------------- 调查面板（左侧列，点单位显示 / 点空白收起） ---------------- */
  function sizeName(s) { return s === 'Small' ? '小型' : s === 'Large' ? '大型' : '中型'; }
  /** 战斗调查卡头像：与战场 token 共用 monId；缺图才回退 emoji。
      2026-11-21 用户真机：战场 token 有图、左侧调查卡仍 emoji——两处各自画头像，调查卡没接 OD.art。 */
  function inspectAvatarHtml(u) {
    const raw = (u && u.avatar) || '👹';
    if (u && u.monId && OD.art && OD.art.html) {
      try {
        return '<span class="insp-av">' +
          OD.art.html('monsterToken', u.monId, { cls: 'insp-av-art', alt: (u && u.name) || '', emoji: raw }) +
          '</span>';
      } catch (err) {}
    }
    return '<span class="insp-av">' + esc(raw) + '</span>';
  }
  function renderInspect() {
    const col = $('battleInspect');
    const u = B.inspect;
    /* 2026-10-14 用户第 1 条：**技能详情卡**复用同一列**（点日志里的技能名打开）——
       它优先于单位调查：两者同时存在时，最近点的那个说话（点技能名会清 inspect）。 */
    if (B.skillInfo) {
      col.classList.toggle('open', true);
      const box0 = $('inspectContent');
      box0.innerHTML = skillCardHtml(B.skillInfo);
      const c0 = document.getElementById('btnSkillCardClose');
      if (c0) c0.onclick = () => { B.skillInfo = null; render(); };
      const cs = box0.querySelectorAll ? box0.querySelectorAll('[data-skill-close]') : [];
      Array.prototype.forEach.call(cs, el => { el.onclick = () => { B.skillInfo = null; render(); }; });
      return;
    }
    col.classList.toggle('open', !!u);
    const box = $('inspectContent');
    if (!u) { box.innerHTML = ''; return; }
    const w = u.weapons || {};
    const status = [];
    if (u.isDead) status.push('死亡');
    else {
      if (u.isDown) status.push('倒地（死亡豁免 ' + '✓'.repeat(u.deathSaveSuccess) + '✗'.repeat(u.deathSaveFail) + '）');
      if (u.isStable) status.push('稳定昏迷');
      if (u.tempHp > 0) status.push('临时生命 ' + u.tempHp);
    }
    const row = (k, v) => '<div class="ig-row"><b>' + k + '</b><span>' + v + '</span></div>';
    box.innerHTML =
      '<div class="insp-head">' + inspectAvatarHtml(u) +
      '<div><div class="insp-name">' + esc(u.name) +
      (u.isPlayer ? '' : ' <span class="badge red" style="margin-left:4px">敌方</span>') + '</div>' +
      '<div class="insp-sub">' + sizeName(u.size) + ' · 先攻 ' + (u.init != null ? u.init : '—') + '</div></div>' +
      /* 2026-10-06 Phase 4（`transform.appearance` / 变身原形）：变身过的单位在调查面板里标明
         「这不是它本来的样子」——数据 = `formedFrom`（shapeshift 记的）或效果载荷里的 `transform.appearance` 文案。 */
      (function () {
        const tf = (u.effects || []).map(e => e && e.transform).filter(Boolean)[0];
        const extra = (u.formedFrom ? '原形：' + esc(u.formedFrom) : '') +
          (tf && tf.appearance ? (u.formedFrom ? ' · ' : '') + esc(tf.appearance) : '');
        return extra ? '<div class="insp-sub" style="color:var(--gold)">🐾 ' + extra + '</div>' : '';
      })() +
      /* 2026-10-06 Phase 4（`transform.removableBy` 移除方式）：把「这个形态能被谁拆掉」写在面板上
         —— 数据 = 形态载荷声明的 `removableBy`；中文名 = `OD.rules.removal.label`
         （与 MOD 表单 `removableBy` 的 opts 是同一张表，`combat-core.test.js` 有断言盯着它们一致）。 */
      (function () {
        const tf = (u.effects || []).map(e => e && e.transform).filter(Boolean)[0];
        const lab = (OD.rules && OD.rules.removal && OD.rules.removal.label) || {};
        const rm = ((tf && tf.removableBy) || []).map(m => lab[m] || m);
        return rm.length ? '<div class="insp-sub" style="color:var(--ok)">🔓 可被解除：' + esc(rm.join(' / ')) + '</div>' : '';
      })() +
      /* 2026-10-06 真机②（用户：「调查目标，应该要能看出来他正在专注什么法术」）：
         数据源 = core.concentrationOf(unit)（宿主）；客机**快照里没有专注**（既有口径「数据在房主」，
         见选技能时的 concTag 提示）⇒ 客机若有 B.remote.conc 就用，没有就不显示，不瞎编。 */
      (function () {
        const c = (!B.remote && core && core.concentrationOf) ? core.concentrationOf(u)
          : (B.remote && B.remote.conc ? B.remote.conc[u.id] : null);
        if (!c || !c.skill) return '';
        return '<div class="insp-sub" style="color:var(--gold)">🌀 专注中：' + esc(c.skill.name || c.skill.id) + '</div>';
      })() +
      '<button class="insp-close" id="btnInspectClose" title="关闭调查">✕</button></div>' +
      // 2026-08-25 用户：6 项属性顶部一字排开（大字号直观——原挤在 grid 一行太小）
      '<div class="insp-attrs">' +
      ['str', 'dex', 'con', 'int', 'wis', 'cha'].map(k =>
        '<div class="ia"><span class="ia-name">' + ({ str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' }[k]) + '</span>' +
        '<span class="ia-val">' + (u[k] || 10) + '</span></div>').join('') +
      '</div>' +
      '<div class="insp-grid">' +
      row('AC', u.armorClass) +
      row('HP', Math.max(0, u.hp) + '/' + u.maxHp) +
      row('攻击检定', 'd20+' + u.attackBonus + (w.main && w.main.equipped && w.main.bonus ? '+' + w.main.bonus : '')) +
      // 法器加值（2026-08-26：+N 虔信护符/秘典/魔杖等装备 → 法术攻击/豁免 DC 提升）
      ((u.spellAtkBonus || u.spellDcBonus) ? row('法术攻击', 'd20+' + (u.attackBonus + (u.spellAtkBonus || 0))) +
        row('法术豁免DC', '各法术 DC +' + (u.spellDcBonus || 0)) : '') +
      row('伤害', (w.main && w.main.equipped && w.main.dice
        ? w.main.dice + ((w.main.bonus + u.damageBonus) ? '+' + (w.main.bonus + u.damageBonus) : '')
        : '1d' + (u.damageDiceSides || 6) + (u.damageBonus ? '+' + u.damageBonus : ''))) +
      row('主手', w.main ? esc(w.main.name) + ' ' + (w.main.dice || '') : '—') +
      row('副手', w.off ? esc(w.off.name) : '—') +
      row('远程', w.ranged ? esc(w.ranged.name) : '—') +
      '</div>' +
      (u.resistances && u.resistances.length ? '<div class="insp-line"><b>抗性</b> ' + u.resistances.join('、') + '</div>' : '') +
      /* 2026-10-02 用户第 23 项：抗性/免疫/易伤要在调查面板**一眼看全**（战斗日志里另有"具体怎么算"的行） */
      (u.immuneTypes && u.immuneTypes.length ? '<div class="insp-line"><b>免疫</b> ' + u.immuneTypes.join('、') + '</div>' : '') +
      (u.vulnerabilities && u.vulnerabilities.length ? '<div class="insp-line"><b>易伤</b> ' + u.vulnerabilities.join('、') + '（伤害翻倍）</div>' : '') +
      /* 2026-10-10 片 4（能力层）：**状态免疫**与**传奇池**也要在调查面板一眼看全
         —— 免疫挡下的效果在日志里只有一行，不给个"它免疫什么"的常驻展示没法核。 */
      /* 2026-10-10 片 5（用户 B2：「改中文」）：状态免疫/豁免优势的 tag 走 OD.effectTagLabel 中文化
         （唯一词表 = mod-data 的 OPT.effectTag；查不中仍显示原 tag，绝不显示空白）。 */
      (u.immuneTags && u.immuneTags.length ? '<div class="insp-line"><b>状态免疫</b> ' + esc(OD.effectTagLabels(u.immuneTags)) + '</div>' : '') +
      (u.saveAdvantage && u.saveAdvantage.length ? '<div class="insp-line"><b>豁免优势</b> 对 ' + esc(OD.effectTagLabels(u.saveAdvantage)) + '</div>' : '') +
      (u.legendaryMax ? '<div class="insp-line"><b>传奇动作</b> ' + (u.legendaryLeft || 0) + '/' + u.legendaryMax +
        (u.legendaryResistMax ? ' ｜ <b>传奇抗性</b> ' + (u.legendaryResistLeft || 0) + '/' + u.legendaryResistMax : '') + '</div>' : '') +
      /* 2026-10-10 片 5（用户真机要求）：「给调查面板加上这个目标**可以做的所有动作**和**所有可施展的法术**
         —— 不仅帮测试（覆盖面不用猜），也让玩家据此思考战斗策略」。
         数据源 = 战斗单位自己的 \`skills\`（引擎真正会用的那一份）⇒ **显示与实战必然一致**；
         特质/传奇动作来自怪物库记录（它们不是战斗技能）。用 <details> 折叠，卡片不会被撑爆。 */
      (function () {
        const skills = (u.skills || []).filter(s => s && s.id && s.id.indexOf('__') !== 0);
        const isSpell = s => s.category === 'spell' || s.category === 'cantrip';
        const consOf = s => s.consume === 'bonus' ? '附赠' : s.consume === 'reaction' ? '反应'
          : s.consume === 'free' ? '自由' : '动作';
        const acts = skills.filter(s => !isSpell(s));
        const sps = skills.filter(isSpell);
        /* ⚠ 数据源 = **单位自己**（`u.traits` / `u.legendaryList`，开战时由 OD.resolveAbilities 盖章）。
           用户 2026-10-10 明确要求：「这个数据是根据**单位的实际情况**来的，不是把 5eTools 的数据贴上去就完事了」
           —— 所以这里**不去查怪物库记录**（那样 MOD 改过的怪、被改过的记录、变身/召唤出来的单位都会串味）；
           单位没有这些字段（本版之前存的老档）就**不显示**，不拿库里的原文充数。 */
        const abil = (u.traits || []).map(x => (x.name || x.id || '') +
          (x.count ? '（' + x.count + '）' : x.uses ? '（' + x.uses + ' 次）' : ''));
        const leg = (u.legendaryList || []);
        /* 每行：名字 + 右侧"次数/充能" + 下面一行详情（与技能悬浮提示同一个 skillMetaParts） */
        const rowOf = s => {
          const right = s.uses ? '每场 ' + s.uses + ' 次' : (s.recharge ? '充能 ' + s.recharge + '~6' : '');
          const parts = skillMetaParts(s);
          if (s.hits > 1) parts.unshift('×' + s.hits + ' 段');
          parts.unshift(consOf(s));
          return '<div class="if-item"><span class="if-name">' + esc(s.name) + '</span>' +
            (right ? '<span class="if-from">' + right + '</span>' : '') +
            (parts.length ? '<div class="if-desc">' + esc(parts.join(' · ')) + '</div>' : '') +
            '</div>';
        };
        const block = (label, html) => html
          ? '<details class="insp-feats"><summary>' + label + '</summary>' + html + '</details>' : '';
        return block('⚔ 可以做的动作 ' + acts.length + ' 项（点开看全部）', acts.map(rowOf).join('')) +
          block('✨ 可以施展的法术 ' + sps.length + ' 项（点开看全部）', sps.map(rowOf).join('')) +
          block('🏷 特质 ' + abil.length + ' 项', abil.length ? '<div class="if-item">' + esc(abil.join(' · ')) + '</div>' : '') +
          block('🔱 传奇动作 ' + leg.length + ' 项（池 ' + (u.legendaryLeft || 0) + '/' + (u.legendaryMax || 0) + '）',
            leg.map(a => '<div class="if-item"><span class="if-name">' + esc(a.name) + '</span>' +
              '<span class="if-from">消耗 ' + (a.cost || 1) + ' 点</span>' +
              (a.desc ? '<div class="if-desc">' + esc(a.desc) + '</div>' : '') + '</div>').join(''));
      })() +

      ((u.effects && u.effects.length) ? '<div class="insp-line"><b>效果（含 tags）</b></div>' +
        '<div class="insp-fx">' + u.effects.map(e => {
          const icon = condIcon(e);
          return '<div class="fx-row"><span class="fx-chip">' + icon + (e.level ? 'Lv' + e.level : e.duration > 0 ? e.duration : '∞') + '</span>' +
            '<span class="fx-name">' + esc(e.name) + '</span>' +
            e.tags.map(t => '<span class="tag-badge" title="' + esc(t) + '">' + esc(OD.effectTagLabel(t)) + '</span>').join('') + '</div>';
        }).join('') + '</div>' : '') +
      (status.length ? '<div class="insp-line"><b>状态</b> ' + status.join('；') + '</div>' : '') +
      (u.desc ? '<div class="insp-desc">' + esc(u.desc) + '</div>' : '');
    const close = document.getElementById('btnInspectClose');
    if (close) close.onclick = () => { B.inspect = null; render(); };
  }

  /* ---------------- 技能详情卡（2026-10-14 用户第 1 条） ----------------
     内容来自唯一真源 `OD.skillCardOf`（data.js）——技能条悬浮卡（`skillMetaParts`）稍后也并到它那份，
     这里只负责把它渲染成「右栏详情卡」的 HTML。 */
  function skillCardHtml(sk) {
    const c = OD.skillCardOf ? OD.skillCardOf(sk) : { name: (sk && sk.name) || '技能', sub: '', facts: [], desc: '' };
    return '<div class="insp-head"><span class="insp-av">✦</span>' +
      '<div><div class="insp-name">' + esc(c.name) + '</div>' +
      '<div class="insp-sub">' + esc(c.sub || '') + '</div></div>' +
      '<button class="insp-close" id="btnSkillCardClose" title="关闭详情">✕</button></div>' +
      (c.facts.length ? '<div class="insp-grid">' + c.facts.map(f =>
        '<div class="ig-row"><b>' + esc(f.k) + '</b><span>' + esc(f.v) + '</span></div>').join('') + '</div>' : '') +
      (c.desc ? '<div class="insp-desc">' + esc(c.desc) + '</div>' : '') +
      /* 2026-10-20：底部再给一颗大号关闭按钮（右上角 ✕ 太小/被挡时也能关） */
      '<div class="ia-drop"><button class="pvbtn" data-skill-close="1">✕ 关闭详情</button></div>';
  }
  /** 打开技能详情卡（日志词条点击 / 测试缝）：同一时刻只显示一个技能。 */
  function showSkillCard(idOrSkill) {
    const sk = (typeof idOrSkill === 'string')
      ? (skillByName()[idOrSkill] || (OD.SKILLS && OD.SKILLS[idOrSkill]) || null)
      : idOrSkill;
    if (!sk) return false;
    /* 2026-10-20 用户追加（真机：「客机/主机点击战斗日志动作详情，调查界面不能关闭」）——
       同一个技能名再点一次 = 关掉详情卡（toggle），并给卡片补一颗**底部关闭**按钮 + 事件委托兜底。 */
    if (B.skillInfo === sk) { B.skillInfo = null; render(); return true; }
    B.skillInfo = sk;
    B.inspect = null;   // 最近点的那个说话
    render();
    return true;
  }
  /* 兜底关闭：不管卡片是重画出来的、还是行内绑定丢了，点 ✕ / 底部关闭都能关。
     挂一次在 #battleInspect 上（元素常驻，不随 render 重建）。 */
  (function bindInspectCloseOnce() {
    const col = document.getElementById('battleInspect');
    if (!col || !col.addEventListener) return;
    col.addEventListener('click', e => {
      let el = e.target || null;
      for (let i = 0; el && i < 4; i++) {
        if (el.id === 'btnSkillCardClose' || el.id === 'btnInspectClose' ||
            (el.dataset && el.dataset.skillClose)) {
          if (B) { B.skillInfo = null; B.inspect = null; }
          render();
          return;
        }
        el = el.parentNode || null;
      }
    });
  })();
  /* 日志里技能词条的点击（事件委托——日志行是动态增删的，别逐行绑）：
     ⚠ 列表用 `closest`（真实浏览器有），桩里没有 ⇒ 兜底手动向上找。 */
  (function bindLogSkillClick() {
    const lb = $('battleLog');
    if (!lb || !lb.addEventListener) return;
    lb.addEventListener('click', e => {
      let el = e.target || null;
      let hit = null;
      for (let i = 0; el && i < 6; i++) {
        if (el.dataset && el.dataset.skill) { hit = el; break; }
        if (el.className && String(el.className).indexOf('log-skill') >= 0) { hit = el; break; }
        el = el.parentNode || null;
      }
      if (hit && hit.dataset && hit.dataset.skill) showSkillCard(hit.dataset.skill);
    });
  })();

  /* ---------------- 技能悬浮详细描述（伤害/范围/半径/持续/效果） ---------------- */
  /* 2026-10-10 片 5：详情片段抽成 skillMetaParts（数组）——**悬浮提示与调查面板共用同一份**。
     2026-10-14「技能文案合一」：本函数改成 OD.skillFactLines（data.js）的**投影**——
     文案唯一真源 = OD.skillCardOf，这里不再自己拼字符串。原来它与日志浮卡 / 右栏详情卡是**两份**，
     同一个技能会出现两种说法（调查面板写"命中推离 2 格"、日志浮卡写"推离 10 尺"）；
     现在新增字段只改 skillCardOf 一处，日志浮卡 / 技能条悬浮卡 / 调查面板 / 右栏详情卡四处一起长。 */
  function skillMetaParts(s) {
    return (s && OD.skillFactLines) ? OD.skillFactLines(s) : [];
  }
  /** 技能悬浮提示（技能条用）：名称 + 详情 + 描述（详情片段与调查面板同一个来源） */
  function skillDescHtml(s) {
    if (!s) return '';
    const parts = skillMetaParts(s);
    return '<div class="st-n">' + esc(s.name) + '</div>' +
      (parts.length ? '<div class="st-meta">' + parts.join(' · ') + '</div>' : '') +
      (s.desc ? '<div class="st-d">' + esc(s.desc) + '</div>' : '');
  }
  (function bindSkillTip() {
    const box = $('battleSkills');
    let tipEl = null;
    const hide = () => { if (tipEl) tipEl.style.display = 'none'; };
    box.addEventListener('mouseover', e => {
      const btn = e.target.closest ? e.target.closest('.skill-btn') : null;
      if (!btn) return;
      const s = btn.dataset.sid === '__move__'
        ? { name: '🚶 移动', desc: '移动模式：点击地面连续移动（不耗动作/附赠），移动力 30 尺（劣势地形消耗 ×2）。再点「移动」或技能退出。' }
        : OD.SKILLS[btn.dataset.sid];
      if (!s) return;
      if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'sq-tip-fixed'; document.body.appendChild(tipEl); }
      tipEl.innerHTML = skillDescHtml(s);
      tipEl.style.display = 'block';
      // 技能条靠屏幕底部：悬浮卡向上展开（向下会被视口截断，信息多时看不见）；
      // 顶部/右侧留边保护，防止贴边溢出
      tipEl.style.left = Math.min(e.clientX + 14, window.innerWidth - tipEl.offsetWidth - 14) + 'px';
      tipEl.style.top = Math.max(8, e.clientY - tipEl.offsetHeight - 14) + 'px';
    });
    box.addEventListener('mousemove', e => {
      if (tipEl && tipEl.style.display !== 'none') {
        tipEl.style.left = Math.min(e.clientX + 14, window.innerWidth - tipEl.offsetWidth - 14) + 'px';
        tipEl.style.top = Math.max(8, e.clientY - tipEl.offsetHeight - 14) + 'px';
      }
    });
    box.addEventListener('mouseout', e => {
      const btn = e.target.closest ? e.target.closest('.skill-btn') : null;
      if (btn && btn.contains(e.relatedTarget)) return;
      hide();
    });
    // 右键取消技能选择（BG3 手感）：战斗内一律阻止浏览器菜单；确认态（self 二次确认）与选目标
    // 模式（unit/area）都取消并回归默认移动（点地移动）；不在战斗时不拦截
    document.addEventListener('contextmenu', e => {
      if (!B) return;
      e.preventDefault();
      if (B.confirmSkill || B.skillMode) {
        B.confirmSkill = null;
        B.skillMode = null;
        B.multiPicked = null;
        B.summonPick = null;
        B.pendingScroll = null;   // 2026-08-25：取消技能选择 → 卷轴/投掷物不消耗
        B.pendingThrow = null;
        B.summonPicks = null;   // 2026-08-24：召唤位置标记随右键取消清除
        B.wallFrom = null; B.wallCells = 0; B.wallBad = null;   // 2026-09-30：墙的两步放置态一并取消（不消耗动作/法术位）
        B.skillRing = null;
        B.moveMode = false;   // 回归默认移动模式（点击地面直接移动）
        B.concTag = null;
        render();
      }
    });
    // 专注打断提示标签：B.concTag 存在时跟随鼠标显示（"将打断专注：X"）
    let concTagEl = null;
    document.addEventListener('mousemove', e => {
      if (B && B.concTag && !B.winner) {
        if (!concTagEl) {
          concTagEl = document.createElement('div');
          concTagEl.className = 'conc-tag';
          document.body.appendChild(concTagEl);
        }
        concTagEl.textContent = B.concTag;
        concTagEl.style.left = (e.clientX + 16) + 'px';
        concTagEl.style.top = (e.clientY + 16) + 'px';
        concTagEl.style.display = 'block';
      } else if (concTagEl) {
        concTagEl.style.display = 'none';
      }
    });
    // 2026-09-06 AOE 预示圈出地图（用户拍板 B 语义）：范围/弹道瞄准 + 移云期间 document 级跟踪——
    // 鼠标移出舞台预示圈仍跟手（舞台内由 stage.onmousemove 负责，此监听只管出界）；
    // 出界左键释放 = 落点吸附回地图内最近点（逐轴 clamp = 矩形最近直线距离点，"不论多远"）
    const skillAimLive = () => B && !B.winner &&
      (B.skillMode || B.cloudMove);
    const clampPx = (v, mx) => Math.max(0, Math.min(mx, v));
    /** 取当前战斗舞台（限定在 battleField 容器内查——防历史舞台/隐藏副本 rect/offsetWidth 异常 → 吸附错位到 0,0） */
    const liveStage = () => {
      const f0 = document.getElementById('battleField');
      const st = f0 ? (f0.querySelector('#battleStage') || f0.querySelector('.battle-stage')) : null;
      return (st && st.offsetWidth > 0 && st.offsetHeight > 0) ? st : null;
    };
    document.addEventListener('mousemove', e => {
      if (B) B.mouseScreen = { x: e.clientX || 0, y: e.clientY || 0 };   // 2026-10-06 真机 UI①（同 stage.onmousemove）
      if (!skillAimLive()) return;
      const st = liveStage();
      if (!st) return;
      const r = st.getBoundingClientRect();
      const p = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (p.x >= 0 && p.y >= 0 && p.x <= st.offsetWidth && p.y <= st.offsetHeight) return;   // 舞台内：原 stage 处理器负责
      /* 2026-10-20：预览圈已改挂 battlefield（屏幕坐标）——这里同样换算，别再写 stage 相对坐标。 */
      const wp = worldOf(e.clientX || 0, e.clientY || 0);
      B.hintX = wp.x; B.hintY = wp.y;
      const hint = st.querySelector('.range-hint') || document.querySelector('#battleField .range-hint');
      if (hint) {
        const sp = screenOf(wp.x, wp.y), fr = (document.getElementById('battleField') || st).getBoundingClientRect();
        const pr = parseFloat(hint.style.width || '0') / 2 || 0;
        hint.style.left = (sp.x - (fr.left || 0)) + 'px';
        hint.style.top = (sp.y - (fr.top || 0)) + 'px';
        if (pr) { hint.style.margin = (-pr) + 'px 0 0 ' + (-pr) + 'px'; }
      }
    });
    document.addEventListener('click', e => {
      if (!skillAimLive()) return;
      const f = document.getElementById('battleField');
      if (!f) return;
      const st = liveStage();
      if (!st) return;
      // 只劫持落在战场背景（舞台外）的左键：target 须属于 battleField 容器（或 body 底）且非可交互元素
      // （预示圈/特效元素出界溢出仍是舞台子元素——f.contains 放行；按钮/输入/标签/[onclick] 一律不劫持）
      const t0 = e.target;
      const hitField = (t0 === f || t0 === document.body ||
        (f.contains(t0) && !(t0.closest && t0.closest('button,.skill-btn,.btn,a,input,select,textarea,label,.sq-cell,[onclick],[data-cast]'))));
      if (!hitField) return;
      const r = st.getBoundingClientRect();
      const p = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (p.x >= 0 && p.y >= 0 && p.x <= st.offsetWidth && p.y <= st.offsetHeight) return;   // 舞台内走原流程
      const cx = clampPx(p.x, st.offsetWidth), cy = clampPx(p.y, st.offsetHeight);   // 吸附：圆心不出地图、贴边（最近边垂线点）
      // 2026-09-06 诊断：出界释放直接写进战斗日志（无 devtools 也能回读数字——排查错位落点用）
      log('📐 界外落点修正：鼠标(' + Math.round(e.clientX) + ',' + Math.round(e.clientY) + ') 相对舞台(' + Math.round(p.x) + ',' +
        Math.round(p.y) + ')（' + st.offsetWidth + 'x' + st.offsetHeight + '）→ 圆心贴边(' + Math.round(cx) + ',' + Math.round(cy) + ')');
      if (B.cloudMove) {
        steerCloud(B.sel, cx, cy);
        B.cloudMove = false;
        render();
        return;
      }
      if (B.skillMode && B.skillMode.target === 'area') {
        onStageClick(cx, cy, null);   // 出界释放：圆心吸附贴边（圆本身可越出地图一半）
        // ⚠ onStageClick(x, y, u) 签名——曾误传 (null, cx, cy) → target=数字 → target.x=undefined
        // → lastCastPos=(NaN,NaN) → 云元素 left/top NaN 被 CSS 忽略 → 圈落左上角原点（2026-09-06 根因）
      }
    });
  })();

  /* ---------------- 极简动画 ---------------- */
  function tokenEl(u) {
    const stage = document.getElementById('battleStage');
    return stage ? stage.querySelector('[data-uid="' + u.id + '"]') : null;
  }
  /** 2026-09-06 多重攻击分段节奏：performAttack hits>1 → attackResolved 逐段同帧到达（观感=一次）。
      按攻击者排队：第 1 段即时、每后段 +260ms 错时播（各自挥击弧光/抖动/飘字/音效）；
      技能多段（怪物多段动作/疾风连击）的 attackResolved 同源受益；远端动画事件单段不受影响 */
  const _atkSeq = {};
  function animateAttack(r) {
    const aid = r.attacker && r.attacker.id;
    const n = (_atkSeq[aid] = (_atkSeq[aid] || 0) + 1);
    const delay = (n - 1) * 260;
    const run = () => playAttackFx(r);
    if (delay) setTimeout(run, delay); else run();
    setTimeout(() => { delete _atkSeq[aid]; }, delay + 900);
  }
  function playAttackFx(r) {
    const tgt = tokenEl(r.target);
    if (!r.hit) {
      // 未命中：目标头像旁飙 MISS + 轻快上滑音
      OD.audio.play('miss');
      if (tgt) {
        const miss = document.createElement('div');
        miss.className = 'miss-tag';
        miss.textContent = 'MISS';
        tgt.appendChild(miss);
        setTimeout(() => miss.remove(), 900);
      }
      return;
    }
    const atk = tokenEl(r.attacker);
    if (atk) {
      atk.classList.add('hl');
      setTimeout(() => atk.classList.remove('hl'), 900);
      // 2026-08-31 C4：近战挥砍弧光（攻击者侧扫光）——**只给近战**（普攻/近战技能）；
      // 修：投掷/远程法术攻击也触发 attackResolved → 原挥舞+投掷物双重奏
      const meleeHit = !r.skill || !(r.skill.range) || r.skill.range <= 5;
      if (meleeHit) {
        atk.classList.add('striking');
        setTimeout(() => atk.classList.remove('striking'), 420);
      }
    }
    if (tgt) {
      tgt.classList.add('shake');
      setTimeout(() => tgt.classList.remove('shake'), 500);
    }
    if (r.crit && tgt) {
      // 暴击：目标头像上方飘 💥（伤害骰翻倍事件）
      const ct = document.createElement('div');
      ct.className = 'crit-tag';
      ct.textContent = '💥 暴击！';
      tgt.appendChild(ct);
      setTimeout(() => ct.remove(), 1000);
      OD.audio.play('crit');
    }
    // 2026-08-31 C3：普攻伤害飘字（floatersEnabled 门控）
    if (r.damage != null) floatText(r.target, '-' + r.damage, 'dmg');
    if (r.targetDied) deathFx(r.target);   // 2026-08-31 B10：死亡动画（召唤物淡出移除）
    // 音效：玩家打中 = 打击声，玩家被打 = 受击声；目标死亡补下坠音
    OD.audio.play(r.attacker.isPlayer ? 'hit' : 'hurt');
    if (r.targetDied) OD.audio.play('die');
  }
  /* 光束兜底色（按 tags 自动映射；skill.beamColor 数据优先——2026-08-24 射线动画） */
  const BEAM_COLORS = {
    fire: '#ff7a3c', cold: '#6ad8ff', force: '#b06af0', electric: '#9fd8ff',
    poison: '#8aff5e', radiant: '#ffd75e', necrotic: '#8b5cf6'
  };
  function beamColorOf(sk) {
    if (sk.beamColor) return sk.beamColor;
    const tag = (sk.tags || []).find(t => BEAM_COLORS[t]);
    return tag ? BEAM_COLORS[tag] : '#ffd75e';
  }
  /* ---------------- 2026-08-31 C 级动画增强：通用特效 helper ----------------
     命中闪光（抖动+类型色闪）/ 飘字（伤害红/治疗绿——floatersEnabled 门控）/ 爆炸环 / 护盾光环 / 召唤圈 */
  function hitFx(t, color) {
    const tEl = tokenEl(t);
    if (!tEl) return;
    tEl.classList.add('shake');
    setTimeout(() => tEl.classList.remove('shake'), 500);
    if (color) {
      const f = document.createElement('div');
      f.className = 'hit-flash';
      f.style.background = color;
      tEl.appendChild(f);
      setTimeout(() => f.remove(), 420);
    }
  }
  function floatText(t, text, kind) {
    try {
      if (!OD.store.getSettings().combat.floatersEnabled) return;   // 2026-08-31 C3：伤害飘字开关（原设置项死配置）
    } catch (e) { return; }
    const tEl = tokenEl(t);
    if (!tEl) return;
    const f = document.createElement('div');
    f.className = 'float-text ' + (kind === 'heal' ? 'heal' : 'dmg');
    f.textContent = text;
    tEl.appendChild(f);
    setTimeout(() => f.remove(), 950);
  }
  /** 2026-10-11 真机第 1 条（用户）：「敌人释放法术其实没有实际的 AOE 动画（除了长时间存在的劣势地形），
     吐息之类完全没有 AOE 动画，所以自然看不见范围」——
     结算时把**范围本身**画一次（锥形 / 线形 / 圆形，约 0.5 秒），玩家与敌方走同一条路。
     为什么以前看不见：瞄准期的 .range-line 只在**玩家瞄准时**存在（AI 直接执行、没有瞄准期），
     而且一点下去就没了 ⇒ 敌方 AOE 从头到尾没有任何形状。 */
  function aoeFlash(caster, sk, pos) {
    try {
      /* ⚠ 2026-10-11 真机 A3（用户："还是没观察到"）的真根因：#battleStage 是 renderField **懒创建**的，
         模块作用域里**根本没有 stage 这个变量**——第一版这里直接写 `if (!stage ...)` ⇒ ReferenceError
         被本函数的 try/catch 吞掉 ⇒ **一次都没画过**（安静失败，日志/测试全绿）。
         必须像 explosionFx 那样**本地取**。 */
      const stage = document.getElementById('battleStage');
      if (!stage || !caster || !pos) return;
      const el = document.createElement('div');
      el.className = 'aoe-flash';
      const cone = (sk.shape === 'cone' && sk.cone) ? sk.cone : null;
      const line = (sk.shape === 'line' && sk.line) ? sk.line : null;
      if (cone || line) {
        const cfg = cone || line;
        const L = Math.max(1, cfg.length || 1) * CELL, H = Math.max(1, (cfg.width || 1)) * CELL;
        el.style.width = L + 'px'; el.style.height = H + 'px';
        el.style.left = caster.x + 'px'; el.style.top = (caster.y - H / 2) + 'px';
        el.style.transform = 'rotate(' + Math.atan2(pos.y - caster.y, pos.x - caster.x) + 'rad)';
        el.style.transformOrigin = 'left center';
        if (cone) el.style.clipPath = 'polygon(0 50%, 100% 0, 100% 100%)';
      } else {
        const r = Math.max(1, sk.radius || 1) * CELL;   // 圆形：以落点为心
        el.style.width = (r * 2) + 'px'; el.style.height = (r * 2) + 'px';
        el.style.left = (pos.x - r) + 'px'; el.style.top = (pos.y - r) + 'px';
        el.style.borderRadius = '50%';
      }
      stage.appendChild(el);
      setTimeout(function () { try { el.remove(); } catch (e) { /* 已移除 */ } }, 800);   // 与 CSS 的 .aoe-flash 动画时长一致
    } catch (e) { /* 纯表现：绝不打断结算 */ }
  }

  function explosionFx(x, y, color) {
    const stage = document.getElementById('battleStage');
    if (!stage) return;
    const e = document.createElement('div');
    e.className = 'explosion';
    e.style.left = x + 'px';
    e.style.top = y + 'px';
    e.style.borderColor = color || '#ff7a3c';
    stage.appendChild(e);
    setTimeout(() => e.remove(), 520);
  }
  function shieldFx(u) {
    const tEl = tokenEl(u);
    if (!tEl) return;
    const ring = document.createElement('div');
    ring.className = 'shield-ring';
    tEl.appendChild(ring);
    setTimeout(() => ring.remove(), 700);
  }
  function summonFx(x, y) {
    const stage = document.getElementById('battleStage');
    if (!stage) return;
    const e = document.createElement('div');
    e.className = 'summon-ring';
    e.style.left = x + 'px';
    e.style.top = y + 'px';
    stage.appendChild(e);
    setTimeout(() => e.remove(), 800);
  }
  function deathFx(t) {
    const tEl = tokenEl(t);
    if (!tEl) return;
    tEl.classList.add('dying');
    // 召唤物：死亡即消失（淡出后移除 token 元素——归零即消失约定）
    if (t.summoned) setTimeout(() => { if (tEl.parentNode) tEl.parentNode.removeChild(tEl); }, 550);
  }
  /* 2026-10-06 真机（用户：「炼狱呵斥没有声音，也没有动效」）：炼狱叱喝的反击走 core.retaliateHellish
     → 内部 `_resolveSave`，**不经过 skillResolved 事件** ⇒ `animateSkill` 从来没被调用过（两条不同的路）
     ⇒ 反击那一刻零表现。这里补一套与其它火焰法术同款的表现：灼烧呼啸音 + 施法者射向攻击者一道火光
     + 命中闪光 / 伤害飘字 / 死亡表现。房主本地播，客机走 kind:'rebuke' 广播调同一个函数（两端同款）。 */
  function rebukeFx(caster, target, res) {
    OD.audio.play('beam_fire');   // 火焰：灼烧呼啸（audio.js 的 beam_fire，与射线类同款）
    if (!caster || !target) return;
    beam(caster, target, { color: '#ff7a3c', width: 5 });   // 反手一道火光（炼狱叱喝 = 火焰反伤）
    hitFx(target, '#ff7a3c');
    OD.audio.play('hit');
    if (res && res.damage != null) floatText(target, '-' + res.damage, 'dmg');
    if ((res && (res.died || res.targetDied)) || target.isDead) { OD.audio.play('die'); deathFx(target); }
  }

  function animateSkill(sr) {
    const a = sr.attacker;
    const sk = sr.skill;
    // 施法音：治疗/增益类 = 上行双音；射线类（beam）= 类型专属音（2026-08-24）；否则 = 魔法滑音
    if (sk && (sk.heal || sk.tempHp || sk.tempHpDice)) OD.audio.play('heal');
    else if (sk && sk.beam) OD.audio.play('beam_' + beamTagOf(sk));
    else OD.audio.play('skill');
    /* W1-12：带元素标签的施法在施法者脚下播一段程序化光环；不替代原 beam/爆炸/范围层。 */
    try {
      const fxt = sk && (sk.tags || []).find(t => ['force', 'fire', 'cold', 'electric', 'radiant', 'necrotic', 'poison'].includes(t));
      if (fxt && OD.fx && OD.fx.play && a) OD.fx.play(fxt, a.x, a.y, { selector: '#battleStage', size: 110 });
    } catch (e) {}
    let hitPlayed = false;   // 多目标命中只播一次打击音
    // 多目标技能（魔法飞弹/灼热射线）：先统计每目标分配的发数——动画按目标发射对应贴图数
    // （2026-08-22 用户：选地精 2 发 + 半食人魔 1 发 → 地精飞 2 个贴图、半食人魔飞 1 个）
    let perTarget = null;
    if (sk && sk.multi) {
      perTarget = {};
      sr.results.forEach(res => { if (res.target) perTarget[res.target.id] = (perTarget[res.target.id] || 0) + 1; });
    }
    // line AOE 射线（闪电束/阳炎射线）：从施法者到落点一条加宽光束（2026-08-24），不逐目标
    if (sk && sk.beam && sk.shape === 'line' && B.lastCastPos) {
      beamLine(a, B.lastCastPos, sk);
    }
    // 2026-08-31 C5：范围技能落点爆炸（火球/冰风暴等——非光束 AOE 的标志性表现；落点 = 施放位置）
    if (sk && sk.target === 'area' && B.lastCastPos && sr.results.some(r => r.hit)) {
      explosionFx(B.lastCastPos.x, B.lastCastPos.y, beamColorOf(sk));
    }
    /* 2026-10-11 真机第 1 条：**范围本身**也要看得见（锥形吐息 / 线形 / 圆形）——
       上面那圈爆炸只是"落点有个响"，看不出"罩住了哪几格"；敌方 AOE 更是连瞄准期都没有。 */
    if (sk && B.lastCastPos && (sk.shape === 'cone' || sk.shape === 'line' || sk.radius)) {
      aoeFlash(a, sk, B.lastCastPos);
    }
    const seenTargets = new Set();
    let beamIdx = 0;   // 多目标射线错时计数（灼热射线 3 道连续射出）
    // 2026-09-06 近战多段（怪物多段动作/疾风连击/额外攻击等 hits>1）：逐段错时表现，
    // 飘字/闪光/死亡与 attackResolved 段的弧光同节奏；miss 的 MISS 也由攻击事件段负责
    const meleeSkMulti = !!(sk && !sk.beam && !sk.touchFx && (!sk.range || sk.range <= 5) && sr.results.length > 1);
    sr.results.forEach((res, ri) => {
      const t = res.target;
      if (!t) return;
      // 2026-08-31 C1：治疗/临时生命——绿光 + 治疗飘字（原结果无 hit 字段被整体跳过，零视觉）
      if (res.healed != null || res.tempHpGained != null) {
        hitFx(t, '#6fdc6f');
        if (res.healed != null) floatText(t, '+' + res.healed, 'heal');
        else floatText(t, '+' + res.tempHpGained + '❤', 'heal');
        return;
      }
      // 2026-08-31 C2：豁免结算——非光束类目标闪光 + 伤害飘字（原直接 return 零视觉——龙息/燃烧之手等一大半法术）
      if (res.saveRoll != null && !(sk && sk.beam)) {
        if (!hitPlayed) { OD.audio.play(a.isPlayer ? 'hit' : 'hurt'); hitPlayed = true; }
        if (res.targetDied) OD.audio.play('die');
        hitFx(t, beamColorOf(sk));
        if (res.damage != null) floatText(t, '-' + res.damage, 'dmg');
        if (res.targetDied) deathFx(t);
        return;
      }
      // 2026-09-02 AI 施法特效全面修复：miss 此前直接 return（零视觉——敌方高 AC 时常"没特效"）。
      // 分类判定提前（miss 也需要知道该不该画弹道）：
      const meleeSk = !(sk && sk.range) || sk.range <= 5;
      const touchSk = !!(sk && sk.touchFx);
      const touchColor = touchSk ? (typeof sk.touchFx === 'string' ? sk.touchFx : '#3cb371') : null;
      const distM = Math.hypot(a.x - t.x, a.y - t.y);
      /* 2026-10-21 用户真机（A3）：「BUFF 类的法术（法师护甲 / 猎人印记…）给队友、敌人时，特效都弹了个 MISS」。
         真根因：`res.hit` 对**没有攻击检定**的结算结果是 `undefined`（纯效果分支只回 `{target, effectApplied}`、
         召唤回 `{target, summoned}`、易位回 `{target, swapped}`…），而这里写的是 `!res.hit` ⇒ 一律当成失手。
         现在只有**明确失手**（`res.hit === false`，即真的掷过攻击检定/被豁免）才弹 MISS；
         纯 buff/debuff 给一个正向飘字（获得效果），蓄势/召唤/易位这类干脆不弹。
         ⚠ 客机那条路（mpBroadcastAnim）已改成 `hit: r.hit == null ? null : !!r.hit`，两端表现一致。 */
      if (res.hit == null && res.damage == null) {
        const efName = (res.effectApplied && sk && sk.applyEffects && sk.applyEffects[0])
          ? sk.applyEffects[0].name : null;
        if (efName) floatText(t, '✨ ' + efName, 'heal');   // 正向（绿）——绝不弹红字 MISS
        else hitFx(t, '#7fd1a8');                          // 蓄势/召唤/易位：只闪一下，不飘字
        return;
      }
      if (res.hit === false) {
        // 失手仍给视觉：弹道/光束照飞 + MISS 飘字（melee/touch 仅飘字）
        // 2026-09-06 近战多段：MISS 交由 attackResolved 段错时处理（此处跳过防同帧重复）
        if (!touchSk && !meleeSkMulti) floatText(t, 'MISS', 'dmg');
        if (!touchSk && !meleeSk && distM >= CELL * 2) {
          if (sk && sk.beam) {
            for (let i = 0; i < (sk.multi ? (perTarget[t.id] || 1) : ((sk && sk.projectiles) || 1)); i++) {
              setTimeout(() => beam(a, t, { color: beamColorOf(sk), onDone: null }), (i * 100));
            }
          } else {
            projectile(a, t, sk && sk.category !== 'action' ? 'magic' : 'arrow', null, 0, '');
          }
        }
        return;
      }
      if (meleeSkMulti) {
        // 2026-09-06 近战多段命中：逐段错时 260ms（与 playAttackFx 弧光同拍）——段内闪光+飘字+死亡
        const segFx = () => {
          if (res.targetDied) OD.audio.play('die');
          hitFx(t, '#ffd75e');
          if (res.damage != null) floatText(t, '-' + res.damage, 'dmg');
          if (res.targetDied) deathFx(t);
        };
        if (ri) setTimeout(segFx, ri * 260); else segFx();
        return;
      }
      if (!hitPlayed) { OD.audio.play(a.isPlayer ? 'hit' : 'hurt'); hitPlayed = true; }
      if (res.targetDied) OD.audio.play('die');
      // 2026-08-31 修：近战技能（射程 ≤5 尺/无射程，如近战攻击/袖剑）不发射弹——命中抖动+闪光
      // （此前任何技能距离 ≥2 格都飞投射物——NPC 近战攻击被画成飞弹动画）
      hitFx(t, touchSk ? touchColor : meleeSk ? '#ffd75e' : beamColorOf(sk));
      if (res.damage != null) floatText(t, '-' + res.damage, 'dmg');
      if (res.targetDied) deathFx(t);
      const dist = distM;
      // 2026-08-31 C8：贴脸施法（<2 格）——无飞行物但有闪光（原零视觉）
      if (touchSk) return;   // 直接作用：暗绿光芒已闪，不发射弹
      if (!meleeSk && dist < CELL * 2) return;
      if (!meleeSk && dist >= CELL * 2) {
        const n = sk.multi ? (perTarget[t.id] || 1) : ((sk && sk.projectiles) || 1);
        if (sk.multi && seenTargets.has(t.id)) return;   // 同目标多发：动画按目标去重（该目标只发射一轮）
        seenTargets.add(t.id);
        if (sk && sk.tetherZap) {
          // 2026-09-10 连接续伤：沿既有弧再打一道光束（必须拦截——category 'action' 否则会落 projectile 把闪电画成箭）
          beam(a, t, { color: beamColorOf(sk) || '#9fd8ff', width: 4 });
        } else if (sk && sk.beam) {
          // 射线光束（2026-08-24）：纯光柱从施法者射向目标——错时 100ms 逐道（灼热射线连续射击感），
          // 每道命中播轻击音 pelt（多道时）；命中处目标闪光
          for (let i = 0; i < n; i++) {
            setTimeout(() => {
              beam(a, t, {
                color: beamColorOf(sk),
                onDone: n > 1 ? () => OD.audio.play('pelt') : null
              });
            }, beamIdx * 100 + i * 100);
          }
          beamIdx++;
        } else {
          // 多投射物（魔法飞弹）：多枚飞弹错时发射（90ms 间隔）+ 起点错位，每枚命中播轻击音 pelt；
          // 2026-08-31 C6：投掷物显示物品名首字（原一律 'arrow' 横条——投掷与射箭无法区分）
          const throwIt = sk && sk.throwId ? OD.findItem(sk.throwId) : null;
          // 2026-08-31 用户②：魔法飞弹隔墙释放——飞行轨迹绕墙（直线未被挡则直飞；绕行路径一次算全枚共享）
          const detour = sk.autoHit ? detourPath(a.x, a.y, t.x, t.y, { units: false }) : null;
          for (let i = 0; i < n; i++) {
            setTimeout(() => {
              // 2026-08-31 修：点到点（同起点同终点、错时 90ms）——原起点扇形错位（(i-(n-1)/2)*9）用户反馈像扇形投射
              projectile(a, t, sk && sk.category !== 'action' ? 'magic' : (throwIt ? 'item' : 'arrow'),
                n > 1 ? () => OD.audio.play('pelt') : null, 0, throwIt ? (throwIt.name || '').charAt(0) : '', detour);
            }, i * 90);
          }
        }
      }
    });
  }
  /** 光束音效名（tags → beam_xxx；无匹配回退 force） */
  function beamTagOf(sk) {
    const tag = (sk.tags || []).find(t => ['force', 'fire', 'cold', 'electric', 'radiant', 'necrotic', 'poison'].includes(t));
    return tag || 'force';
  }
  /** 飞行物：offset 起点错位（多投射物区分），onDone 命中回调（每枚音效）；label = 投掷物品名首字（C6）；
      path = 绕墙途经点（2026-08-31 用户②：舞台像素坐标序列——魔法飞弹隔墙沿障碍绕行，逐段 0.16s 线性插值） */
  function projectile(a, t, kind, onDone, offset, label, path) {
    const atk = tokenEl(a), tgt = tokenEl(t);
    if (!atk || !tgt) return;
    const r1 = atk.getBoundingClientRect(), r2 = tgt.getBoundingClientRect();
    const fly = document.createElement('div');
    fly.className = 'fly ' + (kind || 'magic');
    if (label) { fly.classList.add('item'); fly.textContent = label; }
    const xEnd = r2.left + r2.width / 2 + (offset || 0);
    const yEnd = r2.top + r2.height / 2 + (offset || 0);
    fly.style.left = (r1.left + r1.width / 2 + (offset || 0)) + 'px';
    fly.style.top = (r1.top + r1.height / 2 + (offset || 0)) + 'px';
    document.body.appendChild(fly);
    if (!path || !path.length) {   // 无遮挡：直飞（原动画）
      requestAnimationFrame(() => {
        fly.style.transition = 'left .3s ease-in, top .3s ease-in';
        fly.style.left = xEnd + 'px';
        fly.style.top = yEnd + 'px';
      });
      setTimeout(() => { fly.remove(); if (onDone) onDone(); }, 350);
      return;
    }
    // 绕墙：舞台坐标 → 屏幕坐标（body 定位，加 stage 偏移）→ 逐段插值动画（每段 0.16s linear）
    const stage = document.getElementById('battleStage');
    /* ⚠ 2026-10-04 全量第三跑实测：这里原来只判 `stage ?` —— 若元素上**没有** getBoundingClientRect
       （DOM 桩 / 极端环境），这一抛就发生在**定时器回调**里，Node 直接终止整个进程（整轮测试被腰斩）。
       与上面 worldOf / screenOf / 缩放锚定三处同款守卫：缺方法就按「舞台原点 = 屏幕原点」兜底。 */
    const sr = (stage && stage.getBoundingClientRect) ? stage.getBoundingClientRect() : { left: 0, top: 0 };
    const pts = path.map(p => ({ x: p.x + sr.left, y: p.y + sr.top }));
    pts.push({ x: xEnd, y: yEnd });
    let i = 0;
    const step = () => {
      if (i >= pts.length) { fly.remove(); if (onDone) onDone(); return; }
      const p = pts[i++];
      fly.style.transition = 'left .08s linear, top .08s linear';   // 2026-08-31 用户：魔法飞弹太慢——绕墙段速度 ×2
      fly.style.left = p.x + 'px';
      fly.style.top = p.y + 'px';
      setTimeout(step, 90);
    };
    requestAnimationFrame(step);
  }
  /** 射线光束（2026-08-24）：纯光柱——白芯渐变 + 类型色辉光，从施法者射向目标。
      三段动画：射出（scaleX 0→1）→ 亮度脉动 → 渐隐；命中处目标闪光 */
  function beam(a, t, opts) {
    if (!document.body) return;   // 测试环境无 body 时静默
    const atk = tokenEl(a), tgt = tokenEl(t);
    if (!atk || !tgt) return;
    const r1 = atk.getBoundingClientRect(), r2 = tgt.getBoundingClientRect();
    const x1 = r1.left + r1.width / 2, y1 = r1.top + r1.height / 2;
    const x2 = r2.left + r2.width / 2, y2 = r2.top + r2.height / 2;
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const deg = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
    const color = opts.color || '#ffd75e';
    const w = opts.width || 6;
    const el = document.createElement('div');
    el.className = 'beam';
    el.style.left = x1 + 'px';
    el.style.top = (y1 - w / 2) + 'px';
    el.style.width = dist + 'px';
    el.style.height = w + 'px';
    el.style.transform = 'rotate(' + deg + 'deg) scaleX(0)';
    el.style.transformOrigin = 'left center';   // 2026-08-31 C7：光柱从施法者端射出（原从中间向两端生长）
    el.style.background = 'linear-gradient(to right, #fff 0%, ' + color + ' 45%, ' + color + ' 100%)';
    el.style.boxShadow = '0 0 8px ' + color + ', 0 0 20px ' + color;
    document.body.appendChild(el);
    requestAnimationFrame(() => {
      el.style.transition = 'transform .07s ease-out';   // 2026-08-24 用户：射线总时长 ≤290ms（0.08s → 0.07s）
      el.style.transform = 'rotate(' + deg + 'deg) scaleX(1)';
    });
    // 到位后亮度脉动（闪光）→ 渐隐移除
    setTimeout(() => {
      el.style.filter = 'brightness(1.7)';
      setTimeout(() => { el.style.filter = 'brightness(1)'; }, 45);
    }, 60);
    setTimeout(() => {
      el.style.transition = 'opacity .1s ease-in, filter .1s ease-in';
      el.style.opacity = '0';
    }, 160);
    setTimeout(() => { el.remove(); }, 270);
    impactFlash(t, color);
    if (opts.onDone) setTimeout(opts.onDone, 70);   // 光柱到位时刻 = 命中时刻
  }
  /** line AOE 光束（闪电束/阳炎射线）：从施法者延伸到落点，宽度 = line.width 格 */
  function beamLine(a, pos, sk) {
    if (!document.body || !pos) return;
    const atk = tokenEl(a);
    if (!atk) return;
    const r1 = atk.getBoundingClientRect();
    const x1 = r1.left + r1.width / 2, y1 = r1.top + r1.height / 2;
    // 2026-08-25 修：方向错误——pos 是战场内容坐标，rect 是视口坐标，直接混用 atan2 算错方向。
    // 用内容坐标系向量（pos - a.x/y）+ 视口施法者位置换算，与滚动/缩放无关
    const x2 = x1 + (pos.x - a.x), y2 = y1 + (pos.y - a.y);
    // 2026-09-16 用户⑯：线状 AOE（闪电束/阳炎射线）光束**贯穿全长**——原长度只到"落点"（点到目标就缩水），
    // 而命中判定 hitLine 本就按 line.length 算（预览矩形也是全长）⇒ 现在预览 = 实际开火。
    // 用 Math.max 兜底：客机副本若缺 line 字段则退化为旧行为，而不是 0 长度。
    const dist = Math.max(Math.hypot(x2 - x1, y2 - y1), ((sk.line && sk.line.length) || 0) * CELL);
    if (dist < 1) return;
    const deg = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
    const color = beamColorOf(sk);
    const w = ((sk.line && sk.line.width) || 1) * CELL;
    const el = document.createElement('div');
    el.className = 'beam beam-line';
    el.style.left = x1 + 'px';
    el.style.top = (y1 - w / 2) + 'px';
    el.style.width = dist + 'px';
    el.style.height = w + 'px';
    el.style.transform = 'rotate(' + deg + 'deg) scaleX(0)';
    el.style.background = 'linear-gradient(to right, #fff 0%, ' + color + ' 45%, ' + color + ' 100%)';
    el.style.boxShadow = '0 0 12px ' + color + ', 0 0 26px ' + color;
    document.body.appendChild(el);
    requestAnimationFrame(() => {
      el.style.transition = 'transform .1s ease-out';   // 2026-08-24：与单目标光束同节奏（总时长 ≤290ms）
      el.style.transform = 'rotate(' + deg + 'deg) scaleX(1)';
    });
    setTimeout(() => {
      el.style.transition = 'opacity .1s ease-in';
      el.style.opacity = '0';
    }, 180);
    setTimeout(() => el.remove(), 290);
  }
  /** 瞬移特效（2026-08-25 用户：迷踪步等直接设坐标无视觉反馈）：
      旧位置头像残影（放大渐隐）+ 新位置闪光（impactFlash 复用） */
  /** 2026-08-31 C13：瞬移瞬闪——token 本体禁滑动（原 CSS transition 把瞬移渲染成 0.35s 滑行，与语义冲突） */
  function teleportUnit(u, x, y) {
    const tEl = tokenEl(u);
    if (tEl) { tEl.classList.add('teleporting'); tEl.style.transition = 'none'; }
    u.x = x; u.y = y;
    render();
    if (tEl) setTimeout(() => { tEl.classList.remove('teleporting'); tEl.style.transition = ''; }, 80);
  }

  function teleportFx(fromX, fromY, u) {
    const stage = document.getElementById('battleStage');
    if (!stage || !document.body) return;
    const ghost = document.createElement('div');
    ghost.className = 'teleport-ghost';
    ghost.textContent = u.avatar || '🧙';
    ghost.style.left = fromX + 'px';
    ghost.style.top = fromY + 'px';
    stage.appendChild(ghost);
    requestAnimationFrame(() => {
      ghost.style.transition = 'opacity .45s ease-in, transform .45s ease-in';
      ghost.style.opacity = '0';
      ghost.style.transform = 'scale(1.7)';
    });
    setTimeout(() => ghost.remove(), 500);
    impactFlash(u, '#9fd8ff');   // 新位置闪现（电蓝色光团，与光束命中同款）
  }
  /** 命中闪光：目标 token 处小光团扩散渐隐（光柱到位时刻） */
  function impactFlash(t, color) {
    const tgt = tokenEl(t);
    if (!tgt || !document.body) return;
    const r = tgt.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = 'beam-flash';
    el.style.left = (r.left + r.width / 2 - 18) + 'px';
    el.style.top = (r.top + r.height / 2 - 18) + 'px';
    el.style.background = 'radial-gradient(circle, rgba(255,255,255,.9), ' + color + ' 60%, transparent 70%)';
    document.body.appendChild(el);
    requestAnimationFrame(() => {
      el.style.transition = 'transform .22s ease-out, opacity .22s ease-in';
      el.style.transform = 'scale(1.6)';
      el.style.opacity = '0';
    });
    setTimeout(() => el.remove(), 240);
  }

  /* ---------------- ⑤ 结束回合 ---------------- */
  bind('btnBattleEndTurn', 'onclick', () => {
    if (!B || B.winner) return;
    if (phase() !== R.TurnPhase.PlayerTurn) return;
    if (!canOperate(cur())) return;   // 2026-08-29 各控各的：非本方回合不可结束
    if (B.remote) { mpBattleOp('end-turn', {}); return; }   // 2026-08-29 客机：结束回合指令
    core.endTurn();
  });

  /* ---------------- AI 队友战斗开关（2026-08-31 用户：AI 槽/掉线补位角色是否自动行动） ----------------
     开启（默认）：AI 队友回合自动行动；关闭：回合停住交房主手动控制。客机按钮发指令房主驱动。 */
  /* ---------------- 非致命开关（2026-09-29 gr173 用户：团队被动，一人开全队生效） ----------------
     开启后规则层任何队员的攻击都不会打死「人」（`person` 单位），改为 HP 保留 1 + 濒死；怪物照常死。
     濒死单位立即退出战斗（不再行动、不计入「敌方还能打」）——用户：「非致命濒死+死亡都算战斗可结束标签」。 */
  /* 2026-10-21：底栏「⚖ 非致命」按钮的文案/高亮与 B.nonLethal 对齐。
     调用点 = 开战复位（startBattle）、切换后（toggleNonLethal）——状态真源始终只有 B.nonLethal /
     core.nonLethal / settings.combat.nonLethal 这一个开关，这里**不新增**任何状态。 */
  function syncNonLethalBtn() {
    const btn = $('btnNonLethal');
    if (!btn) return;
    const on = !!B.nonLethal;
    btn.textContent = on ? '⚖ 非致命：开' : '⚖ 非致命：关';
    btn.classList.toggle('on', on);
  }
  function toggleNonLethal() {
    if (!B || !core) return;
    if (B.remote) { OD.ui.toast('非致命开关仅房主可操作', 'warn'); return; }
    B.nonLethal = !B.nonLethal;
    core.nonLethal = B.nonLethal;
    /* gr178：写回设置（团队开关跨战斗/跨会话记住；用户：「容易误杀」）。 */
    try { const st = OD.store.getSettings(); st.combat = st.combat || {}; st.combat.nonLethal = B.nonLethal; OD.store.saveSettings(st); } catch (e) {}
    log('⚖ 非致命' + (B.nonLethal ? '开启' : '关闭') + '（全队生效）：' + (B.nonLethal ? '只打晕人，不会打死（怪物除外）' : '恢复致命'));
    OD.ui.toast(B.nonLethal ? '非致命已开启（全队）：人类 NPC 只会被打晕' : '非致命已关闭：恢复致命', B.nonLethal ? 'ok' : 'warn');
    syncNonLethalBtn();   // 2026-10-21：底栏那颗按钮的文案/高亮
    renderSkills();       // 技能条「被动」里已没有非致命，但斥力等同批状态照旧重画
  }
  /* 2026-10-21 用户真机：非致命从技能条「被动」搬回底栏（#btnNonLethal）——绑回这颗按钮。 */
  bind('btnNonLethal', 'onclick', () => toggleNonLethal());

  /* ---------------- 2026-10-20 用户第 15 条：斥力魔爆开关（施法者自由开关） ----------------
     开着：魔能爆命中 → 推离 10 尺（既有行为）；关掉：只造成伤害，不产生任何强制位移
     （用户场景：把敌人推出队伍射程 / 推进墙边反而不好打）。跨战斗记住，客机由房主裁决。 */
  function toggleRepelBlast() {
    if (!B) return;
    /* 2026-10-20：客机的斥力开关 = 自己的被动，发指令给房主裁决（不再"仅房主可操作"）。 */
    if (B.remote) {
      B.repelBlast = !(B.repelBlast !== false);
      mpBattleOp('repel-blast', { on: B.repelBlast });
      renderSkills();
      return;
    }
    B.repelBlast = !B.repelBlast;
    try { const st = OD.store.getSettings(); st.combat = st.combat || {}; st.combat.repelBlast = B.repelBlast; OD.store.saveSettings(st); } catch (e) {}
    log('💥 斥力魔爆' + (B.repelBlast ? '开启' : '关闭') + '（魔能爆命中' + (B.repelBlast ? '会推离 10 尺' : '不再推离目标') + '）');
    OD.ui.toast(B.repelBlast ? '斥力魔爆已开启：魔能爆会推开目标' : '斥力魔爆已关闭：魔能爆不再推开目标', B.repelBlast ? 'ok' : 'warn');
    renderSkills();
  }
  /* 2026-10-21：斥力魔爆**仍在技能条「被动」板块**（用户没反对，且它本来就是按角色可见的），
     所以底栏没有对应的 bind —— 点击走 renderSkills 里的 data-ptoggle 分支。 */

  bind('btnAiAuto', 'onclick', () => {
    if (!B) return;
    if (B.remote) { OD.ui.toast('AI 队友开关仅房主可操作', 'warn'); return; }   // 2026-08-31 用户：按钮已对客机隐藏——防御兜底
    /* 2026-10-02 用户第 17 项：**写设置**——否则下一场战斗（读 settings.combat.aiAutoDefault）又弹回默认，
       冒险界面那颗按钮也读设置 ⇒ 战斗内外显示不同步。setAiAutoDefault 顺带把 B.aiAuto 一起改了。 */
    setAiAutoDefault(!B.aiAuto);
    const btn = $('btnAiAuto');
    btn.textContent = B.aiAuto ? '🤖 AI 队友：自动' : '🤖 AI 队友：手动';
    btn.classList.toggle('on', B.aiAuto);
    OD.ui.toast(B.aiAuto ? 'AI 队友自动行动开启（掉线角色即时 AI 接管）' : 'AI 队友交回手动控制（房主操作）', B.aiAuto ? 'ok' : 'warn');
    // 开启时若当前正是 AI 队友回合且未行动 → 立即由 AI 接管（不用等下一轮）
    if (B.aiAuto && core && core.currentActor && core.currentActor.ai &&
      !core.currentActor.isDown && !core.currentActor.isDead && !B.winner) {
      scheduleSummonAct(core.currentActor, true);
    }
  });

  /* ---------------- 自动召唤物开关（2026-08-25 用户：与行动法术区分开的独立按钮） ----------------
     开启：召唤物回合由 AI 自动行动（见 scheduleSummonAct）；关闭：交回手控。文本/高亮随状态切换。
     2026-08-31 用户：主机客机都可操纵，**对自家召唤物生效**（按玩家名分旗——房主 B.autoSummonBy 驱动） */
  const summonBtnKey = () => (OD.net && OD.net.me && OD.net.me.name) || 'host';
  bind('btnAutoSummon', 'onclick', () => {
    if (!B) return;
    if (!B.autoSummonBy) B.autoSummonBy = {};   // 客机镜像 B 每次广播重建——缺省兜底
    const key = summonBtnKey();
    if (B.remote) {
      const next = !B.autoSummonBy[key];
      B.autoSummonBy[key] = next;
      const btn = $('btnAutoSummon');
      btn.textContent = next ? '🤖 召唤物：自动' : '🤖 召唤物：手动';
      btn.classList.toggle('on', next);
      mpBattleOp('auto-summon', { on: next });   // 房主按玩家名记旗（B.autoSummonBy[data.player]）
      return;
    }
    B.autoSummonBy[key] = !B.autoSummonBy[key];
    setAutoSummonPref(key, B.autoSummonBy[key]);   // 2026-10-02 用户第 17 项：跨战斗记住（按玩家名）
    const btn = $('btnAutoSummon');
    btn.textContent = B.autoSummonBy[key] ? '🤖 召唤物：自动' : '🤖 召唤物：手动';
    btn.classList.toggle('on', B.autoSummonBy[key]);
    OD.ui.toast(B.autoSummonBy[key] ? '你的召唤物自动行动开启（与敌人 AI 一致）' : '你的召唤物交回手动控制', B.autoSummonBy[key] ? 'ok' : 'warn');
    // 开启时若当前正是自家召唤物回合 → 立即由 AI 接管（不用等下一轮）
    if (B.autoSummonBy[key] && core && core.currentActor && core.currentActor.summoned && summonAuto(core.currentActor) &&
      !core.currentActor.isDown && !core.currentActor.isDead && !B.winner) {
      scheduleSummonAct(core.currentActor);
    }
  });

  /* ---------------- 调查面板关闭（2026-08-25 用户） ---------------- */
  bind('btnInspectClose', 'onclick', () => {
    if (!B) return;
    B.inspect = null;
    render();
  });

  /* ---------------- 战斗背包（2026-08-25 用户：卷轴释放 / 药水使用 / 投掷物投掷）
     卷轴 = 从背包释放（耗动作、不查法术位、任何人可用、使用后销毁——performSkill 已支持 scrollCast 豁免）；
     投掷双通道：方案 A 点[投掷]技能 → 选物面板；方案 B 背包右键可投掷物 → 投掷（消耗背包物品） ---------------- */
  function openBattleBag() {
    const sess = OD.session.get();
    if (!sess || B.winner) return;
    const cu = cur();   // 2026-08-30 修：客机远端无 core——core.currentActor 使背包弹层直接崩
    // 2026-08-25 用户：召唤物回合不能打开背包用东西（召唤物无装备/物品使用权）
    if (cu && cu.summoned) {
      OD.ui.toast('召唤物无法使用背包物品', 'warn');
      return;
    }
    const body = OD.ui.openOverlay('', { title: '🎒 背包 · ' + (cu ? cu.name : ''), cls: 'popup' });
    const drawBag = () => {
      const counts = {};
      sess.inventory.forEach(id => {
        const obj = id && typeof id === 'object';
        const it = OD.findItem(obj ? id.id : id);
        if (!it) return;
        const key = obj ? 'gold' : id;
        if (!counts[key]) counts[key] = { it, n: 0 };
        counts[key].n += obj ? id.n : 1;
      });
      // 2026-08-25 用户：战斗不能使用的物品直接过滤（只显示 卷轴/药水/可投掷物）
      const rows = Object.values(counts).map(({ it, n }) => {
        const isScroll = it.category === 'scroll';
        const isPotion = !!(it.use && it.use.type === 'heal');
        const throwable = it.throwable || (it.dice && it.props && it.props.some(p => p.indexOf('投掷') !== -1));
        if (!isScroll && !isPotion && !throwable) return '';
        const hint = isScroll ? '释放（卷轴·' + esc(it.scroll && it.scroll.skill ? (OD.SKILLS[it.scroll.skill] ? OD.SKILLS[it.scroll.skill].name : '') : '') + '，消耗卷轴）'
          : isPotion ? '使用（附赠动作，消耗一份）'
          : '左键投掷 / 右键投掷';
        return '<div class="ia-row clickable" data-bag="' + esc(it.id) + '">' +   // 2026-08-25：clickable = hover 高亮
          '<span class="ia-p">' + esc(it.name) + (n > 1 ? ' ×' + n : '') +
          '　<span class="eq-ac">' + esc(hint) + '</span></span>' +
          // 2026-08-25 用户：悬浮查看物品讯息（名称/属性/描述——与背包 cell 同款 sq-tip）
          '<div class="sq-tip"><div class="st-n">' + esc(it.name) + (n > 1 ? ' ×' + n : '') + '</div>' +
          '<div class="st-meta">' + esc([it.cost, it.dice, it.category === 'armor' ? 'AC ' + it.acBase : '', it.weight].filter(Boolean).join(' · ')) + '</div>' +
          '<div class="st-d">' + esc(it.desc || '') + '</div></div></div>';
      }).filter(Boolean);
      body.innerHTML = (rows.length ? rows.join('') : '<div class="pvtext">背包中没有可在战斗中使用的物品（卷轴/药水/投掷物）。</div>') +
        '<div class="pvtext" style="color:var(--text-dim);margin-top:8px">左键 = 使用/释放 · 右键可投掷物 = 投掷 · 操作后消耗物品</div>';
      body.querySelectorAll('[data-bag]').forEach(row => {
        const id = row.dataset.bag;
        row.onclick = () => bagUse(id);
        row.oncontextmenu = e => {
          e.preventDefault();
          const it = OD.findItem(id);
          const throwable = it && (it.throwable || (it.dice && it.props && it.props.some(p => p.indexOf('投掷') !== -1)));
          if (!throwable) { OD.ui.toast('「' + it.name + '」不可投掷', 'warn'); return; }
          OD.ui.closeOverlay();
          pickThrowItem(core.currentActor, id);   // 方案 B：背包右键 → 投掷（指定物品）
        };
      });
    };
    const bagUse = id => {
      const it = OD.findItem(id);
      if (!it) return;
      const u = cur();   // 2026-08-30 修：客机远端无 core（原 core.currentActor 崩）
      if (!u || !u.isPlayer || u.isDown || u.isDead) { OD.ui.toast('当前行动者无法使用物品', 'warn'); return; }
      if (it.category === 'scroll') {
        const sk = it.scroll && OD.SKILLS[it.scroll.skill];
        if (!sk) { OD.ui.toast('卷轴数据缺失', 'warn'); return; }
        // 2026-08-25 用户：动作已用过（本回合）→ 不允许再展开卷轴（召唤/施法后展开另一卷轴会被拒）
        if (B.remote ? B.remote.acted : core.actionUsed) { OD.ui.toast(u.name + ' 的动作已用过（每回合一次）——无法再展开卷轴', 'warn'); return; }
        OD.ui.closeOverlay();
        // 卷轴释放：skillMode = 技能 + scrollCast（不查法术位）+ 记录待消耗卷轴；
        // 客机同款交互——mpExecSkill 打包 scrollId → 房主登记消耗（2026-08-30 修：原客机无消耗/不查位路径）
        B.skillMode = Object.assign({}, sk, { scrollCast: true, range: sk.range || 60 });
        B.pendingScroll = id;
        B.pendingThrow = null;   // 2026-08-25 修：展开卷轴时清投掷残留（曾致"投掷物已消耗"误日志）
        B.concTag = null;
        log('📜 ' + u.name + ' 展开卷轴·' + sk.name + '——选择目标（使用后卷轴销毁）');
        render();
        return;
      }
      if (it.use && it.use.type === 'heal') {
        // 2026-08-30 修：客机药水 → 指令房主结算（房主核心 + 权威背包消耗，快照回全量覆盖）
        if (B.remote) {
          OD.ui.closeOverlay();
          mpBattleOp('bag-potion', { itemId: id });
          return;
        }
        // 2026-08-25 修：不依赖 pot-heal 技能挂接（战斗内 Combatant 无 inventory 字段 → buildSkills 不挂 pot-heal，
        // 药水此前"不能使用"）；直接构造 heal 技能——满血也可用（无血量限制，BG3 式附赠动作）
        OD.ui.closeOverlay();
        B.pendingScroll = null;
        B.pendingThrow = null;
        core.performSkill(u, {
          id: 'pot-heal', name: '治疗药水', category: 'item', target: 'self', consume: 'bonus',
          heal: true, damageDiceSides: it.use.dice ? diceSides(it.use.dice) : 4, damageBonus: it.use.bonus || 1
        }, [u]);
        removeInvOne(sess, id);
        log('💊 ' + u.name + ' 饮用了' + it.name);
        return;
      }
      const throwable = it.throwable || (it.dice && it.props && it.props.some(p => p.indexOf('投掷') !== -1));
      if (throwable) {
        OD.ui.closeOverlay();
        pickThrowItem(u, id);   // 指定物品进入投掷目标模式
        return;
      }
      OD.ui.toast('「' + it.name + '」战斗中无法直接使用', 'warn');
    };
    drawBag();
  }
  /** 背包移除一份（battle.js 内独立实现——session 共享背包） */
  function removeInvOne(sess, id) {
    const i = sess.inventory.findIndex(x => x === id || (x && x.id === id));
    if (i >= 0) sess.inventory.splice(i, 1);
  }
  bind('btnBattleBag', 'onclick', () => { if (B && !B.winner) openBattleBag(); });
  /* 2026-10-05 用户 I-4：战斗里的菜单——**只有设置和保存**（用户口径：与冒险界面的暂停菜单不一样）。
     ⚠ 用了 `bind()` 而不是直接 `$().onclick=`：静态绑定抛错会让整个 battle IIFE 中断（见文件头注释）。 */
  /* 2026-10-14 用户第 2 条：**逃离战斗**（纯逻辑；按钮/确认框走 menu 那条路）。
     口径（用户拍板）：全队组检定、DC = 8 + 场上最强敌 CR、**只有房主/单人能发起**；
     成功 ⇒ `B.winner='escaped'`（不结算战利品/XP/不解锁遭遇）；失败 ⇒ 本回合动作/附赠/移动全没。
     两种情况都写进战斗日志 + **合并请求队列**（用户：「要记得加入合并请求文本队列」）。 */
  function fleeFromBattle() {
    if (!B || B.winner || !core) return null;
    if (core.phase === R.TurnPhase.CombatEnded || core.phase === R.TurnPhase.NotStarted) return null;
    if (B.remote || !OD.net || !OD.net.isHost || !OD.net.isHost()) {
      if (mpIn()) { log('⏳ 逃离只能由房主发起'); return null; }
    }
    if (B.fleeTried) { log('本回合已经试过逃离了——喘口气再来'); return null; }
    const me = cur();
    const chk = OD.fleeCheck(core.combatants.filter(c => c.isPlayer), core.combatants.filter(c => !c.isPlayer));
    const roll = 1 + Math.floor(Math.random() * 20);
    const total = roll + chk.best;
    const natr = OD.natCheck ? OD.natCheck(roll, total >= chk.dc) : { success: total >= chk.dc, nat: '' };
    const natTag = natr.nat === 'crit' ? '【大成功】' : natr.nat === 'fail' ? '【大失败】' : '';
    const ok = !!natr.success;
    B.fleeTried = true;
    log('🏃 ' + natTag + '逃离检定（全队，' + (chk.bestName || '全队') + ' 代掷）：d20=' + roll +
      (chk.best >= 0 ? '+' : '') + chk.best + ' = ' + total + '（DC ' + chk.dc + '）——' + (ok ? '成功脱离！' : '失败，被死死咬住'));
    /* 2026-10-14 用户真机（A2）：「**从控制台调用的**战斗逃离，就不用加消息队列了」——
       控制台/菜单是验证路径，别在 DM 的合并请求里留一条"队伍撤退了"的叙事事件。
       判据走 `OD.panelGame.consoleBusy()`（game.js 在跑控制台指令时立的标记）⇒ 这种来源**只写战斗日志**、
       不登记 `stage.pending`；战报本身照旧由 battle 事件带给 DM（不会瞒着 DM 战斗结束了）。
       ⚠ 玩家从**战斗菜单按钮**发起时标记不在（`confirmDlg` 的执行在 consoleExec 之外）⇒ 照常登记。 */
    const fromConsole = !!(OD.panelGame && OD.panelGame.consoleBusy && OD.panelGame.consoleBusy());
    /* 2026-10-14 用户真机（N1 复报）：「我直接 fight/spawn 出来的怪物，出来后还会提示
       「📋 已阻塞消息 · 🏃 队伍脱离了战斗」」——真根因：`consoleBusy` 只覆盖「正在跑控制台指令」那一瞬，
       而 fight/spawn 是**先 900ms 再开战**、玩家之后才点菜单逃离 ⇒ 标记早就没了。
       这类战斗整场都带 `cheatFight`（收尾本来就 `skipDm` 不交 DM）⇒ **作弊战斗的撤离同样不进合并队列**。
       判据与收尾共用 `B.cheatFight`（别在战斗侧另发明一个开关）。 */
    const cheatBattle = !!(B.cheatFight || B.cheatEnded);
    if (OD.panelGame && OD.panelGame.stageAdd && !fromConsole && !cheatBattle) {
      OD.panelGame.stageAdd({ type: 'flee', escaped: ok, dc: chk.dc, roll: roll, total: total,
        best: chk.best, bestName: chk.bestName, foes: (B.enemySpecs || []).map(e => e.type || e.id).filter(Boolean) });
    } else {
      log(fromConsole ? '（控制台发起的撤离——本次不进合并请求队列）'
        : '（作弊战斗（fight/spawn）的撤离——本次不进合并请求队列）');
    }
    if (ok) {
      B.escaped = true;
      /* 直接走 `finish`（战斗收尾的唯一入口）——核心的 combatEnded 是**打出来的**结局触发的，
         主动撤退不属于「一方被打没」，别去伪造核心事件（会在 core 里留下假的胜负态）。
         finish 自己会置 B.winner='escaped'、广播、走 LLM/非 LLM 两条收尾。 */
      try { finish('escaped'); } catch (e) { /* 收尾异常不该把玩家卡在战斗界面 */ 
        try { if (OD.router) OD.router.show('game'); } catch (e2) {} }
    } else {
      core.useAction(); core.useBonus();
      B.moves = 0;
    }
    render();
    return { ok: ok, dc: chk.dc, roll: roll, total: total };
  }
  /* 2026-10-14 用户真机（N1 后半）：「你可以专门加一个作弊指令 escape 来直接成功逃离吗？」
     口径 = **直接成功**：不掷骰、不吃动作/附赠/移动、战斗日志里也不写「逃离检定」。
     收尾走与菜单撤离**同一条路** `finish('escaped')`——广播 / 战斗日志 / 不结算战利品·经验·不解锁遭遇一条不少。
     来源是控制台（`consoleBusy()` 为真）本来就不进合并队列；作弊战斗再加一层 `cheatFight` 保险。 */
  function forceFlee() {
    if (!B || B.winner || !core) return null;
    if (core.phase === R.TurnPhase.CombatEnded || core.phase === R.TurnPhase.NotStarted) return null;
    if (B.remote || !OD.net || !OD.net.isHost || !OD.net.isHost()) {
      if (mpIn()) { log('⏳ 逃离只能由房主发起'); return null; }
    }
    B.fleeTried = true;   // 与菜单撤离共用同一回合闸门（escape 之后本回合也不能再赌一次）
    B.escaped = true;
    log('🏃 【escape】直接脱离战斗（作弊指令——不掷骰、必成功；本次不进合并请求队列）');
    try { finish('escaped'); } catch (e) { /* 收尾异常不该把玩家卡在战斗界面 */
      try { if (OD.router) OD.router.show('game'); } catch (e2) {}
    }
    render();
    return { ok: true, dc: 0, roll: null, total: null, forced: true };
  }
  /* 2026-10-21 用户真机：「**逃跑按钮从菜单拿出来**，和召唤物/AI 队友/背包/非致命并排」
     ⇒ 确认框抽成 askFlee()，由底栏 #btnBattleFlee 触发；「‖ 菜单」只剩设置 + 保存。
     （判定/结算一个字没动：fleeFromBattle 仍是唯一入口，房主权威、同一回合一次。） */
  function askFlee() {
    if (!B || B.winner || !core) return;
    if (mpIn() && (!OD.net || !OD.net.isHost || !OD.net.isHost())) { log('⏳ 逃离只能由房主发起'); return; }
    const chk = OD.fleeCheck(core.combatants.filter(c => c.isPlayer), core.combatants.filter(c => !c.isPlayer));
    const rate = Math.max(5, Math.min(95, (21 - (chk.dc - chk.best)) * 5));
    OD.ui.confirmDlg('🏃 逃离战斗',
      '全队抱头鼠窜：由「' + (chk.bestName || '全队') + '」代掷（加值 ' + chk.best + '）对抗 DC ' + chk.dc +
      '（≈ ' + rate + '% 成功）。\n\n成功：脱离战斗返回冒险界面——**没有战利品、没有经验**，这段遭遇也不算清。' +
      '\n失败：本回合动作、附赠与移动全部作废。\n\n（同一回合只能试一次；战斗日志会告诉 DM 你们的选择。）',
      () => { fleeFromBattle(); }, '就这么跑', false);
  }
  bind('btnBattleFlee', 'onclick', () => askFlee());
  bind('btnBattleMenu', 'onclick', () => {
    if (!B || B.winner) return;
    const guest = mpIn() && (!OD.net || !OD.net.isHost || !OD.net.isHost());
    const body = OD.ui.openOverlay('', { title: '菜单', cls: 'pause-card' });
    body.innerHTML =
      '<button class="nav" id="bmSettings">⚙ 设置</button>' +
      '<button class="nav" id="bmSave">💾 保存（选槽位）</button>' +
      '<div class="pvtext" style="color:var(--text-dim)">战斗中的设置与冒险界面同一份（改完立刻生效）。' +
      '保存会写进你选的槽位，并自动分发给在线客机。' +
      '<br>🏃 逃离战斗已移到<b>战斗底栏</b>（失败的代价见按钮提示）。' +
      (guest ? '<br>逃离由<b>房主</b>发起（客机不能单独跑）。' : '') + '</div>';
    $('bmSettings').onclick = () => {
      OD.ui.closeOverlay();
      try { OD.panelSettings.openFrom('battle'); } catch (e) {}
      OD.router.show('settings');
    };
    $('bmSave').onclick = () => {
      OD.ui.closeOverlay();
      /* 保存弹层在 game.js 的 OD.panelGame 里（唯一入口：选槽位 + 命名 + 广播）——别在这儿再抄一份 */
      if (OD.panelGame && OD.panelGame.openSaveOverlay) OD.panelGame.openSaveOverlay();
      else OD.ui.toast('保存入口不可用（panelGame 未就绪）', 'warn');
    };
  });

  /* ---------------- 水平滚动容器滚轮滑动（2026-08-25 用户：allspells 后技能按钮多、等级高先攻列表长，
     滑动条只能拖动——滚轮快速浏览） ---------------- */
  function bindWheelHScroll(el) {
    if (!el) return;
    el.addEventListener('wheel', e => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;   // 本来就在横向滚动（触控板/Shift）→ 不干预
      const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * el.clientWidth : e.deltaY;
      el.scrollLeft += step;
      e.preventDefault();   // 阻止页面纵向滚动（面板固定布局，防止误滚）
    }, { passive: false });
  }
  bindWheelHScroll($('battleSkills'));
  bindWheelHScroll($('battleOrder'));

  /* ---------------- 2026-10-04 用户：战斗背景图（设置里上传/调透明度/重置） ----------------
     存放：偏好 battleBg（dataURL）+ battleBgOpacity（0~1）。
     ⚠ 用 localStorage 而不是"读根目录文件"：应用是 file:// 直开的，浏览器读本地文件会被拦
       （这也是本项目所有数据都走"生成物 JS + localStorage"的同一个原因）。
     ⚠ 多人：背景随战斗快照同步（battle.state 带 bg/bgOpacity）——客机不用自己设置也能看到同一张图。 */
  /* 服务端单消息上限 2026-10-06 由 1MB 抬到 4MB；这里**仍然是 700KB 的瘦身预算**（快照里还要放战况；
     S-1 的教训是"重字段不该每帧发"——上限抬高不等于把背景放大）。 */
  const BG_MAX_BYTES = 700 * 1024;
  /* 2026-10-05（gr241 S-1）：这里改成**缓存** —— `getPreference()` 是 localStorage 读 + JSON.parse，
     而背景图是几百 KB 的 dataURL；原来每帧 `renderField`（battleBgPack → 这里）与每次广播都要读一遍。
     失效键 = `OD.store.prefRev()`（偏好每写一次 +1）⇒ 改一次读一次，平时零成本。 */
  function bgPref() {
    const rev = (OD.store && OD.store.prefRev) ? OD.store.prefRev() : -1;
    if (bgCache && bgCache.rev === rev) return bgCache;
    try {
      const p = (OD.store && OD.store.getPreference) ? OD.store.getPreference() : {};
      bgCache = { rev: rev, bg: p.battleBg || '', opacity: (typeof p.battleBgOpacity === 'number' ? p.battleBgOpacity : 0.45) };
    } catch (e) { bgCache = { rev: rev, bg: '', opacity: 0.45 }; }
    return bgCache;
  }
  /** 把背景应用到视口（房主读偏好 / 客机读快照） */
  function applyBattleBg(pack) {
    const el = document.getElementById('battleBg');
    if (!el) return;
    const src = (pack && pack.bg) || '';
    const op = (pack && typeof pack.opacity === 'number') ? pack.opacity : 0.45;
    if (!src) { el.style.display = 'none'; el.src = ''; return; }
    if ((el.getAttribute ? el.getAttribute('src') : el.src) !== src) el.src = src;
    el.style.display = '';
    el.style.opacity = String(Math.max(0, Math.min(1, op)));
  }
  /** 当前该用的背景：客机用快照里那份（房主同步过来的），其余用本机偏好 */
  function battleBgPack() {
    if (B && B.remote && (B.remote.bg || B.remote.bgOpacity != null)) {
      return { bg: B.remote.bg || '', opacity: (typeof B.remote.bgOpacity === 'number' ? B.remote.bgOpacity : 0.45) };
    }
    return bgPref();
  }
  /* ---------------- 视角拖拽（摄像机平移，2026-10-04 第四版） ----------------
     真机两轮：中键在浏览器里被 autoscroll 抢（`preventDefault` 也拦不住部分环境），
     而"滚动容器"方案的滚动范围还被布局压小（1610px 的图只有 66px 可滚）。
     ⇒ 随摄像机重构一起改：**没有滚动容器了**，拖动 = 直接改摄像机 `CAM.x/y`（屏幕位移 ÷ 缩放 = 世界位移），
       所以四个方向都拖得到、范围就是整张地图，与浏览器行为彻底解耦。
       · 左键在空地按下并移动 > 4px = 拖视野（**没移动就是原来的"点地移动"**，靠阈值区分）；
       · 中键同样可拖（顺手 preventDefault 挡 autoscroll）；
       · pointer 事件 + `touch-action:none`（触屏/触控板同样能拖）；
       · 拖动期间挂 `.dragging`（禁选中 + 抓取光标），并抑制随后的 click（防"拖完又走了一步"）。 */
  (function bindDragPan() {
    const field = $('battleField');
    let drag = null;
    const DRAG_MIN = 4;   // 位移阈值（px）：小于它算点击，不算拖拽（摄像机方案不再需要动容器布局）
    /* 2026-10-05 用户拍板（真机）：「不管是不是拖拽视角影响，把左键拖拽视角去掉，只做中键拖拽视角」。
       左键拖拽和"点地移动"抢同一个手势：位移超过 4px 就算拖拽、并把随后的 click 吞掉
       （真机现象正是"客机左键点地不动"——手一抖点击就没了）。⇒ 左键专心点地，拖视角只留中键。 */
    const start = e => {
      if (e.button !== 1) return false;   // **只认中键**（辅助键）
      const tgt = e.target;
      if (tgt && tgt.closest) {
        if (tgt.closest('button,.cam-btn,input,select,textarea,label,[onclick]')) return false;   // 控件上不拖视野
        if (tgt.closest('.token')) return false;   // 头像上按下 = 选中/调查，不拖视野
      }
      drag = { x: e.clientX, y: e.clientY, cx: CAM.x, cy: CAM.y, moved: false };   // 记**摄像机**起点
      CAM.center = false;   // 玩家要自己掌握镜头（见 clampCam 注释）
      if (field.classList && field.classList.add) field.classList.add('dragging');
      return true;
    };
    const move = e => {
      if (!drag) return false;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dx) < DRAG_MIN && Math.abs(dy) < DRAG_MIN) return true;   // 还没过阈值
      drag.moved = true;
      /* 摄像机平移：屏幕位移 ÷ 缩放 = 世界位移（放大时拖同样的像素移动更少的世界距离——与 Unity 一致） */
      CAM.x = drag.cx - dx / (CAM.z || 1);
      CAM.y = drag.cy - dy / (CAM.z || 1);
      clampCam(B && B.scene);
      applyCam(B && B.scene);
      if (e.preventDefault) e.preventDefault();   // 防选中/自动滚动
      return true;
    };
    const end = () => {
      const moved = !!(drag && drag.moved);
      if (moved) {
        suppressStageClick = true;   // 吞掉随后那次 click（click 在 pointerup 之后触发）
        setTimeout(() => { suppressStageClick = false; }, 0);
      }
      drag = null;
      if (field.classList && field.classList.remove) field.classList.remove('dragging');
      return moved;
    };
    field.addEventListener('pointerdown', e => {
      if (!start(e)) return;
      if (e.button === 1 && e.preventDefault) e.preventDefault();   // 中键：顺手挡 autoscroll
    });
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    /* 鼠标中键兜底（部分环境 pointer 事件对中键不完整） */
    field.addEventListener('mousedown', e => { if (e.button === 1) { start(e); if (e.preventDefault) e.preventDefault(); } });
    window.addEventListener('mousemove', e => { if (drag && e.buttons & 4) move(e); }, { passive: false });
    window.addEventListener('mouseup', () => { if (drag) end(); });
    field.addEventListener('auxclick', e => { if (e.button === 1 && e.preventDefault) e.preventDefault(); });   // 中键自动滚动图标
    OD.battlePan = { panStart: start, panMove: move, panEnd: end, isDragging: () => !!drag, moved: dragMoved };   // 测试缝
  })();
  /* ---------------- 滚轮缩放（落在这里 = 与上面的拖拽同一时机绑定，DOM 桩也能观察到） ----------------
     ⚠ 上面那版"中键 mousedown 挡 autoscroll"的真机实测**仍然拖不动**（用户两次追问），
       所以拖拽已整体换成指针事件 + 左键为主（见 bindDragPan）。这里只剩滚轮。 */
  (function bindWheelZoom() {
    const field = $('battleField');
    /* 2026-10-04 用户（真机二轮追报）：「战斗地图鼠标中键**完全无法拖动视角**」——真因有两条：
       ① 中键在浏览器里默认触发**自动滚动（autoscroll）**：它从 `mousedown` 那一刻就接管了鼠标，
          我们后面收到的 mousemove 全是 autoscroll 的、`scrollLeft` 赋值被它覆盖 ⇒ 看起来"完全拖不动"。
          原来只在 `auxclick`（松开之后）挡，太晚了 ⇒ 必须在 **mousedown** 就 `preventDefault()`。
       ② 拖动过程中浏览器会**选中文本/头像**，鼠标带着选区走会卡顿甚至中断拖拽 ⇒ 给容器挂 `.dragging`
          （`user-select:none` + 抓取光标）。
       顺带：`.battle-field` 是 flex 居中容器，内容比可视区大时**左/上溢出区滚不到**，
       这里在拖动开始时把"居中留白"收掉（内容从左上角开始），保证四个方向都能拖到。 */
    // 2026-09-18 用户②：滚轮缩放（锚定鼠标下的地图点）。preventDefault 阻止页面滚动；
    // 到上下限时不再重渲染（避免白耗）；缩放后比例变化即时反映到「一键适配」按钮的百分比上。
    field.addEventListener('wheel', e => {
      if (!B || B.winner) return;
      e.preventDefault();
      if (zoomAt(field, e.deltaY, e.clientX, e.clientY)) renderCam();
    }, { passive: false });
  })();

  /** 镜头控件随缩放刷新（2026-10-04："适配"按钮已删——镜头自动居中，适配无必要；
      这里只剩"缩放百分比"回写标题，供 🎯 居中的提示用）。 */
  function renderCam() {
    const btn = document.getElementById('btnBattleRecenter');
    if (!btn) return;
    const pct = zoomPercent();
    btn.title = '🎯 镜头居中：把镜头挪回战场中央（倍率不变，当前 ' + pct + '%）。' +
      '滚轮缩放 · 按住左键/中键拖拽移动视野 · 定位自检请在 ~ 控制台敲 pos';
    if (btn.classList && btn.classList.toggle) btn.classList.toggle('on', CAM.center !== true);
  }
  /* 2026-10-04 用户：「定位自检也删掉，改为 pos 指令」——战斗页那颗 📍 按钮已删，
     自检统一走 `~` 控制台的 `pos`（`OD.panelGame.consoleExec('pos')`，打印逻辑坐标/所在格/样式像素/
     镜头格距/四角+中心/视口尺寸）。这里不再保留战斗日志版出口。 */
  bind('btnBattleRecenter', 'onclick', () => {
    if (!B) return;
    recenterCam(B.scene);
    renderCam();
    OD.ui.toast('🎯 镜头已回到战场中央（' + zoomPercent() + '%）', 'ok');
  });
  /* 2026-10-09 用户第 40 条：**显示名称**开关（战斗界面右上角，默认关）——
     打开后每个头像下方挂一行名字（含"（倒）"），朋友之间商量"打哪个"时可以直接念名字。
     纯视图开关：不改规则、不进快照、不落档（刷新即回默认）。 */
  bind('chkShowNames', 'onchange', ev => {
    B.showNames = !!(ev && ev.target && ev.target.checked);
    try { render(); } catch (e) {}
  });

  /* ---------------- 战斗结束：HP 同步 + 结算回传 ---------------- */
  /** 2026-10-02 用户第 21 项：把**休息类资源**（目前只有战士【动作如潮】的剩余次数）写回会话角色——
      战斗结束/放弃时都要调，否则下一场又满（「进一次战斗就能再放一次」）。 */
  function syncRestLeft() {
    try {
      const s0 = OD.session.get();
      if (!s0 || !core) return;
      core.combatants.filter(c => c.isPlayer && c.asMax).forEach(c => {
        const p = (s0.party || []).find(x => x && (x.name === c.name || x.id === c.id));
        if (p) p.asLeft = Math.max(0, Math.round(c.asLeft || 0));
      });
    } catch (e) { /* 同步失败不影响战斗 */ }
  }
  /* 2026-10-14 用户第 2 条：`res` 可以是 **true（玩家胜）/ false（全灭）/ 'escaped'（撤退）** 三态。
     撤退 = 「没赢」但也不是全灭 ⇒ 不扶起倒地者、不掷战利品、不发 XP、不解锁遭遇。 */
  function finish(res) {
    const escaped = (res === 'escaped');
    const playersWon = (res === true || res === 'player');
    B.winner = escaped ? 'escaped' : (playersWon ? 'player' : 'enemy');
    B.sel = null;
    B.skillMode = null;
    B.moveMode = false;
    B.cloudMove = false;
    B.inspect = null;
    B.pick = null;
    mpBroadcastBattle();   // 2026-08-29 多人：战斗结束最终态广播（客机看胜负/收尾）
    // 战斗胜利：倒地（未死亡）队友自动恢复 1 HP 站起（BG3 惯例——威胁消除，濒死状态结束；
    // 5e 无此规则；全灭时不恢复，队伍覆灭无搀扶一说）。日志入序列 → 模式一回传 DM 叙事
    if (playersWon) {
      core.combatants.forEach(c => {
        // 召唤物不搀扶：生命归零直接死亡消失（core _dealDamage 已处理为直接死亡，不会走到倒地）
        if (c.isPlayer && !c.summoned && c.isDown && !c.isDead) {
          c.hp = 1;
          c.isDown = false;
          c.isStable = false;
          c.deathSaveSuccess = 0;
          c.deathSaveFail = 0;
          pushLog('🏥 ' + c.name + ' 被搀扶起来（1 HP）');
        }
      });
    }
    const s = OD.session.get();
    if (s) {
      // 召唤物跨战斗处理（2026-08-31 修——原只处理存活召唤物，两个缺陷：
      // ① 无条件 splice 插入 → 连续战斗（无长休）同 id 召唤物双份（双 token/双行动）；
      // ② 死亡召唤物被 filter 移出 core 后不写回 → 队中旧条目残留旧 HP，下战满血复活）
      // 约定：召唤物保留入队（长休才消散）——名片紧跟召唤者；归零即消失（死亡召唤物剔除）
      // 2026-09-02 敌方召唤随从（foeSummon，isPlayer=false）不参与队伍写回/保留逻辑——只随战斗结束移除
      const deadSummons = core.combatants.filter(c => c.summoned && c.isPlayer && c.isDead);
      const aliveSummons = core.combatants.filter(c => c.summoned && c.isPlayer && !c.isDead);
      if (aliveSummons.length || deadSummons.length) {
        B.units = B.units.filter(u => !u.summoned);
        const kept = core.combatants.filter(c => !c.summoned);
        core.combatants.splice(0, core.combatants.length, ...kept);
        B.order = B.order.filter(o => !o.summoned);
        // 死亡召唤物：队中同 id 条目剔除（归零即消失）
        if (deadSummons.length) {
          const deadIds = new Set(deadSummons.map(c => c.id));
          s.party = s.party.filter(p => !(p.summoned && deadIds.has(p.id)));
          pushLog('💨 召唤物消散：' + deadSummons.map(c => c.name).join('、'));
        }
        // 存活召唤物：按 id upsert（上战已入队 → 更新状态不重复插入）
        aliveSummons.forEach(c => {
          const old = s.party.find(p => p.id === c.id);
          if (old) {
            Object.assign(old, { hp: c.hp, maxHp: c.maxHp, ac: c.armorClass, attackBonus: c.attackBonus,
              damageDice: '1d' + (c.damageDiceSides || 6), damageBonus: c.damageBonus || 0, ranged: !!c.ranged,
              proneImmune: !!c.proneImmune,
              owner: c.owner || 'host',   // 2026-09-01 修：召唤物归属跨战斗保留——原丢失 → 二次进战斗 owner 'host' → 联机按钮按玩家名分旗失配
              attributes: { dex: c.dex || 10, str: c.str || 10, wis: c.wis || 10, con: c.con || 10 } });
          } else {
            const caster = s.party.find(p => p.id === c.casterId);
            const idx = caster ? s.party.indexOf(caster) + 1 : s.party.length;
            s.party.splice(idx, 0, {
              id: c.id, name: c.name, avatar: c.avatar, race: '', cls: '', hp: c.hp, maxHp: c.maxHp,
              ac: c.armorClass, attackBonus: c.attackBonus, damageDice: '1d' + (c.damageDiceSides || 6),
              damageBonus: c.damageBonus || 0, ranged: !!c.ranged,   // 2026-08-24 修：不存则二次进战斗丢射箭技能
              proneImmune: !!c.proneImmune,   // 2026-08-25：元素召唤物免疫倒伏跨战斗保留
              owner: c.owner || 'host',   // 2026-09-01 修：召唤物归属跨战斗保留（联机各控各的按钮分旗依赖）
              attributes: { dex: c.dex || 10, str: c.str || 10, wis: c.wis || 10, con: c.con || 10 },
              spells: null, summoned: true, undead: !!c.undead, masterId: c.casterId || null, order: 0
            });
          }
        });
        s.party.forEach((p, i) => p.order = i);   // 重排 order（插入后保持与索引一致）
        if (aliveSummons.length) pushLog('✨ 召唤物保留在队伍中（长休后消散）：' + aliveSummons.map(c => c.name).join('、'));
      }
      core.combatants.forEach(c => {
        const p = s.party.find(x => x.id === c.id);
        if (!p) return;
        p.hp = c.hp;
        p.tempHp = c.tempHp;
        p.effects = c.effects.slice();
        p.spellSlots = JSON.parse(JSON.stringify(c.spellSlots));   // 战斗消耗的法术位回写会话
        if (c.arcanaLeft) p.arcanaLeft = JSON.parse(JSON.stringify(c.arcanaLeft));   // 2026-09-07 玄奥秘法消耗回写（每日 1 次跨战斗保留）
        /* 2026-09-21 P3 魔能祈唤：**"1 次/长休（或短休）"的授予法术消耗必须回写会话**——
           否则 `toCombatant` 每场战斗都从 1 重新盖章 ⇒ 一场战斗用完还能在下一场接着用
           （与玄奥秘法同一口径：每日次数跨战斗保留，休整时由 RestRules 恢复）。
           `invDeathUsed`（守护馈赠）同理。 */
        if (c.invLeft) p.invLeft = JSON.parse(JSON.stringify(c.invLeft));
        if (c.invDeathUsed) p.invDeathUsed = true;
        if (c.runeLeft) p.runeLeft = JSON.parse(JSON.stringify(c.runeLeft));   // 2026-09-22 P6：符文激活次数战后回写会话
        /* 2026-10-11（用户：「传奇抗性每日会恢复，检查一下」）：**传奇抗性剩余次数回写会话**——
           不回写的话 toCombatant 每场都从 max 重新盖章 ⇒ "每日 3 次"变成"每场 3 次"。
           长休由 RestRules.longRest 回满（同玄奥秘法/祈唤/符文那一套）。 */
        if (c.legendaryResistMax) p.legendaryResistLeft = c.legendaryResistLeft;
        if (c.legendaryResistMax) p.legendaryResistMax = c.legendaryResistMax;
        p.hitDiceLeft = c.hitDiceLeft;
        /* 2026-09-22 P5 卓越骰：**战后回写会话**（此前只有法术位/玄奥秘法/祈唤次数回写，卓越骰是
           "两本账" ⇒ 战斗里花光的骰子一出战斗又变回满值，而检定面板与短休判定读的都是会话值）。
           `toCombatant` 拿到的 `u` 就是这里的会话角色对象，`OD.superiorityMaxOf(u)` 是同一函数，
           故回写幂等（非战斗大师 → max=0，写回 0 也不会污染）。 */
        p.superiorityMax = c.superiorityMax;
        p.superiorityDice = c.superiorityDice;
        p.level = c.level;
        // 2026-08-23 修：死亡标记必须回写 isDead——此前只写 state 字符串，冒险界面 isDead 恒 undefined，
        // 死亡角色仍能被短休/药水恢复 HP（但一直显示「死亡」）
        p.isDead = !!c.isDead;
        p.state = c.isDead ? '死亡' : (c.isDown ? '倒地' : '');
      });
      s.enemies = B.enemySpecs;
    }
    B.groundFx = [];   // 地形效果不入档（战斗结束消散）
    // 2026-08-31 用户：战斗结束给 DM 的总结明确阵亡/存活单位（DM 描述时知道谁死了谁活着）；
    // 2026-08-31 修：召唤物排除出阵亡/存活名单（归零即消失，不算玩家/敌方单位——死亡名单单独标注）
    const dead = core.combatants.filter(c => c.isDead && !c.summoned);
    const deadParty = dead.filter(c => c.isPlayer).map(c => c.name);
    const deadEnemy = dead.filter(c => !c.isPlayer).map(c => c.name);
    const aliveParty = core.combatants.filter(c => c.isPlayer && !c.summoned && !c.isDead).map(c => c.name);
    const aliveEnemy = core.combatants.filter(c => !c.isPlayer && !c.summoned && !c.isDead).map(c => c.name);
    const fate = '☠ 阵亡：' +
      (deadParty.length ? '玩家 ' + deadParty.join('、') : '玩家方无') +
      (deadEnemy.length ? ' ｜ 敌方 ' + deadEnemy.join('、') : '') + '\n' +
      '❤ 存活：' +
      (aliveParty.length ? '玩家 ' + aliveParty.join('、') : '玩家方全灭') +
      (aliveEnemy.length ? ' ｜ 敌方 ' + aliveEnemy.length + ' 名（' + aliveEnemy.slice(0, 8).join('、') + (aliveEnemy.length > 8 ? '…' : '') + '）' : ' ｜ 敌方全灭');
    /* 2026-09-29 gr177 用户：「结束后的战斗日志，以及要加入合并式请求的文本，一定要告诉 DM，非致命打开后
       这个 NPC 没有死只是濒死」——濒死（被打晕）单独一行：**不在死亡名单里**，但也不是「还能打的活敌人」。 */
    const downed = core.combatants.filter(c => c.npcDown && !c.isDead && !c.summoned);
    const downLine = downed.length
      ? '⚖ 被打晕（非致命·HP 1·濒临死亡·**未死亡**）：' + downed.map(c => c.name).join('、')
      : '';
    const line = escaped ? '🏃 队伍撤退了——这场遭遇没有打完。'
      : (playersWon ? '🏆 战斗胜利！' : '☠ 队伍全灭……冒险在此终结。');
    // 2026-08-31 用户：死亡名单（战斗中实时记录）战斗结束追加日志——阵亡的敌人和队友一目了然
    const deathLine = '💀 本场阵亡：' + (B.deaths.length
      ? B.deaths.map(d => d.name + (d.side === 'summon' ? '（召唤物）' : d.side === 'player' ? '（我方）' : '（敌方）')).join('、') : '无');
    const sequence = B.log.join('\n');
    // 2026-08-31 用户：LLM 战况只给关键事件摘要（杀死/救活/倒地/死亡豁免）+ 死亡名单——全量日志不进 API
    const keyText = '【关键战况】' + ((B.keyEvents || []).length ? B.keyEvents.join('\n') : '无关键事件') + '\n' +
      (downLine ? downLine + '\n' : '') + deathLine;
    log(escaped ? '🏃 队伍撤退了' : (playersWon ? '🏆 战斗胜利！' : '☠ 队伍全灭……'));
    if (downLine) log(downLine);   // gr177：玩家也要看见「打晕了几个」
    log(deathLine);
    // 2026-09-02 用户：多人战斗结束后完整日志单独打一份到服务器控制台（net.sendLog → server.js llm.log 分支打印）
    if (OD.net && OD.net.sendLog && OD.net.isHost()) {
      OD.net.sendLog('⚔ 多人战斗日志 · ' + (escaped ? '撤退' : (playersWon ? '胜利' : '失败')) + ' · ' +
        (B.scene ? B.scene.gridWidth + '×' + B.scene.gridHeight : '未知地图') + ' · ' + B.log.length + ' 条',
        line + '\n' + fate + '\n' + (downLine ? downLine + '\n' : '') + deathLine + '\n\n【完整日志】\n' + sequence);
    }
    setTimeout(() => {
      /* 2026-10-03：B 可能已经没了（放弃战斗/重置远端会清空模块级 B）——
         原来这里直接读 `B.mode` ⇒ 那种时刻会抛 Uncaught TypeError（合并切片跑时把整个跑者打崩过）。
         判空后当"没有战斗"处理：不交 DM、只做通用收尾。 */
      if (!B) { try { OD.router.show('game'); } catch (e) {} return; }
      if (B.mode === 'llm' && s) {
        // 2026-08-31 用户：end 作弊结束 → 战斗结果不交 DM、不触发合并（掉落/XP/解锁照常，反复测试用）
        // 2026-09-12 修（用户实测「战斗无法结束」+ 控制台 Uncaught TypeError）：原来三句顺序执行，
        // 结算或渲染一旦抛异常，**切屏那步永远到不了** → 玩家卡在战斗界面，而核心其实已结束
        // （输入 end 会答"当前没有进行中的战斗"）。切屏是兜底，必须无条件执行。
        try {
        // 2026-10-14 用户第 2 条：**撤退**要单独告诉 game.js（否则 `playersWon:false` 会被当成全灭 → 弹「冒险终结」）。
        OD.panelGame.battleEnded(line + '\n' + fate + '\n' + keyText, { skipDm: !!B.cheatEnded || !!B.cheatFight, playersWon: !!playersWon, escaped: escaped });   // 2026-08-31：end 指令/作弊战斗（fight_x）结束都不交 DM（DM 不读档案外怪物）；playersWon 结构化胜负（TPK 判定用——原字符串匹配失效）
        OD.panelGame.renderSide();
        } finally { OD.router.show('game'); }
      } else {
        // 2026-08-31 修：全灭不掉落（原无条件 rollLoot——失败也有战利品，与 llm 路径不一致）
        // 2026-10-14：**撤退也不掉落/不发 XP**（用户口径：逃了就没有收益）。
        const loot = playersWon ? rollLoot() : [];
        if (s) loot.forEach(id => s.inventory.push(id));   // 多份 = 多件（背包显示 ×N 合并）
        // 2026-08-29 经验值：队伍共享池——胜利按怪物 CR 官方表发放（NPC 战斗 units 无 type 不计）
        const xpGain = playersWon ? OD.battleXp(B.enemySpecs) : 0;
        if (s && xpGain > 0) OD.session.addXp(s, xpGain);
        OD.ui.jsonCard(escaped ? '🏃 已撤退' : (playersWon ? '🏆 战斗胜利' : '☠ 战斗失败'),
          line + '<br>' + fate.replace('\n', '<br>') +
          '<br>战利品：' + (loot.length ? loot.map(id => OD.findItem(id).name).join('、') : '无') +
          '（已入背包——保存请到暂停菜单选槽位）' + (xpGain > 0 ? '<br>【经验】队伍获得 ' + xpGain + ' XP（累计 ' + s.xp + '）' : ''),
          {
            battle: B.winner,
            party: core.combatants.filter(c => c.isPlayer).map(c => ({ name: c.name, hp: c.hp + '/' + c.maxHp })),
            loot: loot.map(OD.findItem).map(i => i.name),
            xp: xpGain
          },
          () => OD.router.show('main'), '返回主菜单');
      }
    }, playersWon ? 900 : 400);   // 2026-08-24：全灭快速结算（400ms）——防用户已开新战斗时旧回传晚到
  }

  /** d12 战利品（按怪物 CR 查表；战利品不让 LLM 定掉落） */
  function rollLoot() {
    const loot = [];
    B.enemySpecs.forEach(e => {
      const m = OD.findMonster(e.type);
      if (!m) return;
      for (let i = 0; i < e.count; i++) {
        const table = OD.LOOT_TABLE[m.cr] || OD.LOOT_TABLE['1/8'];
        const roll = 1 + Math.floor(Math.random() * 12);
        loot.push(table[Math.min(11, Math.max(0, roll - 1))]);
      }
    });
    return loot;
  }

  /* ---------------- 日志 ---------------- */
  function pushLog(line) {
    /* 2026-10-10（**基线全量实测暴露的真 bug，HEAD 上就在**）：战斗结束会把 `B` 置空，
       但 `core.onLog` 的监听还挂在 core 上——残余的日志回调（如换回合时给"倒地单位"补的一行）
       会走到这里读 `B.log` ⇒ **TypeError: Cannot read properties of null (reading 'log')**，
       真机表现 = 打完架后控制台报错 / 流程中断（全量跑就是在某条用例的 endTurn 上崩掉的）。
       ⇒ 没有战斗上下文时**静默丢弃**（日志本来就是"当前这场战斗的显示缓冲"）。 */
    if (!B) return;
    B.log.push(line);
    const box = $('battleLog');
    if (box) {
      box.appendChild(logRow(line));   // 2026-08-30 与客机 renderLog 共用行构造（样式一致）
      box.scrollTop = box.scrollHeight;
    }
  }
  function log(text) { pushLog(text); }

  /* 2026-11-21 用户真机：开战瞬间 art-index 还在异步补载 ⇒ 首帧全是 emoji；
     原来只有点「调查」触发一次重绘才换成图。索引到达后主动重绘一次，令牌自己会更新。 */
  if (OD.art && OD.art.onChange) {
    OD.art.onChange(function () {
      try { if (B && core && OD.router && OD.router.current === 'battle') render(); } catch (e) {}
    });
  }

  return { start, restore, captureForSave, resume,   // 2026-10-05 I-5：战斗中存档 / 读档恢复战斗
    battleSaveStatus, lastSaveBlock: () => saveBlock,   // 2026-10-06：保存界面据此说明「这份档带不带战斗现场」
    traceSave, saveTrace,   // 2026-10-06：`[I5]` 存档/读档追踪（控制台打点 + `i5` 指令回放）
    getCore: () => core, getB: () => B,   // 2026-08-31 getB 导出（开关分旗测试用）
    checkPlayerOpportunityAttack, checkOpportunityAttack, moveUnit, approachAlongPath, astarPath,   // 2026-08-31 导出（借机双向判定 / 移动真实调用链 / A* 寻路测试用）
    tryCastSkill, detourPath, lineBlockedByObstacle, segHitsRect, hasProjectile, computePath, clampTargetToFree,   // 2026-08-31 导出（弹道 LOS 拦截 / 绕墙路径测试用）
    losClear, wallBlocksLine, clampDisplacement,   // 2026-10-20 用户第 10/16 条测试缝：视线（障碍 + block 墙）/ 强制位移贴墙
    effMulti,   // 2026-10-20 用户第 17 条测试缝：魔能爆射线数（按施法者，不按 cur()）
    renderSkills, passiveTogglesOf, toggleNonLethal, toggleRepelBlast,   // 2026-10-20 测试缝：被动板块（非致命/斥力）
    wildShapeOff, shapeshiftForms, pickWildForm,   // 2026-10-06 真机⑮（荒野形态）：复原 / 形态列表 / 选形面板（2026-10-20 加了"下标错位"回归锁）
    elementReactions, addGroundFx,   // 2026-10-09 用户第 36/37 条测试缝：元素反应表（火化冰/点火油/烧荆棘/冰熄火/电通电）
    /* 2026-10-13 真机 A5 自检缝（用户：「闪电箭打水面没有感电」）——
       真机复现失败时跑 `OD.battle.diagGround()`：一眼分清「没水面」「元素标签没认出来」「触发点不在圈里」。 */
    aiWallSpot,   // 2026-10-13 B3 测试缝：AI 造墙的落点/方向（纯几何，复用 wallCandidate 的合法性判据）
    diagGround: () => ({
      cell: CELL,
      groundFx: (B.groundFx || []).map(f => ({ type: f.type, name: f.name, tags: (f.tags || []).slice(),
        dice: f.dice, x: Math.round(f.x), y: Math.round(f.y), radius: f.radius, remaining: f.remaining })),
      lastReaction: LAST_REACT
    }),
    hidePickMenu, pickAt,            // 2026-10-13 用户第 38 条测试缝：重叠选择菜单 / 拾取（纯几何：点头像圆求交 + 按距离排序）
    clickWorldAt: (x, y) => { const h = pickAt(x, y); onStageClick(x, y, h[0] || null, {}); },   // 测试缝：绕开舞台 transform，按世界坐标点
    showSkillCard, logLineHtml,      // 2026-10-14 用户第 1 条测试缝：日志技能词条（标记 HTML）/ 点开右栏技能详情卡
    fleeFromBattle, forceFlee, skillCardHtml,   // 2026-10-14 测试缝：逃离战斗（纯逻辑）/ escape 指令的必成功逃离 / 技能详情卡 HTML
    skillMetaParts, skillDescHtml,   // 2026-10-14「技能文案合一」测试缝：技能条悬浮卡 / 调查面板的事实行（= skillCardOf 的投影）
    syncFollowFx,                    // 2026-10-09 用户第 4 条测试缝：跟随型光环对齐（移动动画帧与回合 tick 共用）
    animateSkill,                    // 2026-10-21 测试缝：技能特效层（MISS / 正向飘字的三态判据——buff 类不再弹 MISS）
    pathCostOf, withNoCore,   // 2026-10-05：路径消耗唯一算法 + "客机（core=null）分支"测试缝
    setRemote, clearRemote, resetRemote, mpExecRemoteOp, mpExecSkill, mpBroadcastBattle, mpBattleOp, mpPlayAnim,   // 2026-08-31 mpExecSkill 导出（卷轴反制测试用）
    conjurePactBlade,   // 2026-09-15 刃之魔契契约武器（测试缝）：客机分支要断言"只发指令、不改本地"
    getCell: () => CELL,   // 世界格距（2026-10-04 起是常量 46：缩放不再改它）
    camera: () => ({ z: CAM.z, x: CAM.x, y: CAM.y, fit: CAM.fit, center: CAM.center }),   // 2026-10-04 摄像机（测试缝）
    recenterCam,   // 测试缝：🎯 镜头居中（倍率不变）
    centerCam, gridCorners: () => gridCorners,   // 测试缝：镜头中心 / 网格四角（世界坐标）
    applyBattleBg, battleBgPack, BG_MAX_BYTES,   // 测试缝：战斗背景（应用 / 取值 / 上限）
    /* 纯公式测试缝："鼠标下的世界点 + 视口偏移 + 新倍率" → 新摄像机（不含夹取/DOM）。
       端到端锚定由真机验收（DOM 桩没有真实布局，量不准）。 */
    camLock: (cam, z1, lockWorld, mx, my) => ({ x: lockWorld.x - mx / z1, y: lockWorld.y - my / z1, z: z1 }),
    worldOf, screenOf,     // 屏幕↔世界换算（测试缝：缩放下点地/悬停必须仍然准）
    /* 2026-10-04 测试缝：分段匀速走线的纯函数（沿折线前进 step 后的位置 + 段游标）。
       逐帧动画本身由真机验收（rAF / CSS 补间在 DOM 桩里量不出观感）。 */
    stepAlongPath,
    walkPxPerSec: () => WALK_PX_PER_SEC,
    /* 手动推进走线动画一帧（测试缝）：等价于真机 rAF 回调；返回是否已走完。 */
    driveWalk: dtMs => {
      const B0 = B;
      if (!B0 || !B0._walkTick) return true;
      return !!B0._walkTick(dtMs || 16);
    },
    /* 2026-09-30 墙的两步放置（测试缝）：纯几何 + 边界校验，可在 Node 里直测 */
    wallLimits, wallCandidate, segDist, snapToCell,
    /* 2026-10-11（测试缝）：范围动作的**方向/落点/命中名单**（本地 AI 与 LLM 决策共用同一份几何）——
       "单人场也放得出来"这条口径就钉在它身上（旧版硬要求 ≥2 人 ⇒ 龙永远不吐息）。 */
    aimArea,
    aoeFlash,   // 2026-10-11（测试缝）：AOE 范围闪现——"真的挂到世界层上了吗"只有它能验（第一版是静默 ReferenceError）
    zoomAt, resetCam, zoomPercent,   // 2026-09-18 用户②（测试缝）：战场缩放（滚轮锚定鼠标）/ 复位 / 当前百分比
    /* 2026-10-03（测试缝）：镜头复位的真实动作 = resetCam + renderField。
       ⚠ 2026-10-04 用户：「删掉适配按钮」—— #btnBattleFit 已不存在（原来点它就走这里）。
       这条缝留着是因为它等于"进战斗时的初始镜头"（resetCam 会把 fit/center 置 true）——
       测试靠它验「初始镜头正对网格中心」与「缩放后重画」。
       只调 resetCam 不会重画（格距变了、DOM 还是旧的）。 */
    fitCamera: sc => { resetCam(sc); renderField(); renderCam(); },
    turnTimeoutMs,   // 2026-09-16 用户⑩（测试缝）：AI 回合看门狗超时（默认 90s，夹取 30s-600s）
    aiAutoDefault, setAiAutoDefault,   // 2026-09-16 用户⑥（测试缝）：AI 队友默认自动/手动（冒险界面按钮读写）
    autoSummonPrefs, setAutoSummonPref, pushSummonPref,   // 2026-10-03 用户第 2 项：冒险界面的【🤖 召唤物】与战斗内那颗**同一真源**
    fxKindsOf,       // 2026-09-16 用户③④（测试缝）：单位效果 → 状态角标 key（定身类优先）
    mpAiNow: u => {   // 2026-08-29 多人战斗：远端视图 + 客机指令执行；掉线角色立即 AI 行动
      // 2026-08-31 用户：aiAuto 关闭 → 掉线角色不自动接管（房主手动控制）
      if (B && B.aiAuto !== false) scheduleSummonAct(u, true);
    },
    endBattle: () => {   // 2026-08-30 控制台 end：直接结束当前战斗（胜利结算——倒地队友扶起 1 HP、死亡敌人不再出现、活的保留）
      if (!B || B.winner || !core || core.phase === R.TurnPhase.CombatEnded) {
        /* 2026-09-26（gr156）用户真机卡死：`end` 提示「当前没有进行中的战斗」，但此后每一次遭遇触发都被
           「已有战斗进行中」挡住。真根因 = `B.winner` 已置（如 abortBattle 放弃过）而 `core.phase` 从没人推过终点。
           这里补一刀：即便没有「可结束的战斗」，也把状态机推到 CombatEnded（幂等）。 */
        try { if (core) core.forceEndCombat('状态机兜底'); } catch (e) {}
        OD.ui.toast('当前没有进行中的战斗', 'warn');
        return;
      }
      log('⚡ 控制台 end——战斗直接结束（胜利结算）');
      // 2026-08-31 用户：cheat 结束标记——战斗结果不交 DM、不触发合并（反复测试用）
      B.cheatEnded = true;
      finish(true);
      try { if (core) core.forceEndCombat('控制台 end'); } catch (e) {}   // 2026-09-26（gr156）：正常结束也要让 phase 到终点（否则「已有战斗进行中」闸门永真）
    },
    abortBattle: () => {   // 2026-09-07 控制台 quit：直接放弃当前战斗（无结算/无掉落/不交 DM——静默退出）
      syncRestLeft();   // 2026-10-02 用户第 21 项：放弃也要把"动作如潮剩几次"写回会话（不能靠放弃白嫖）
      if (!B || B.winner) return;
      if (timer) { clearTimeout(timer); timer = null; }
      if (aiWatchdog) { clearTimeout(aiWatchdog); aiWatchdog = null; }
      if (bcTimer) { clearTimeout(bcTimer); bcTimer = null; }
      rxnSeq++;                                  // 2026-09-02 反应面板跨战斗防护：旧面板计时器失效
      B.winner = 'quit';                         // 置胜者态——endBattle/finish 不再触发（结算弹层/DM 回传/掉落全跳过）
      /* 2026-09-26（gr156）用户真机卡死的真根因：这里置了 winner 却**没推 core.phase** ⇒ 状态机停在活跃态，
         之后每一次遭遇触发都被 `triggerEncounter` 的「已有战斗进行中」闸门挡掉（end 又说「没有战斗」）。 */
      try { if (core) core.forceEndCombat('控制台 quit 放弃'); } catch (e) {}
      B.groundFx = [];
      log('⚡ 控制台 quit——战斗已放弃（无结算，返回主菜单）');
      OD.ui.toast('战斗已放弃', 'warn');
    },
    forceEnd: () => {   // 2026-09-26 用户第 5 项：**强制清场**——正常结束路径卡死/抛异常时的兜底（end 会先走 endBattle，没离开战斗再调这里）
      try {
        if (timer) { clearTimeout(timer); timer = null; }
        if (aiWatchdog) { clearTimeout(aiWatchdog); aiWatchdog = null; }
        if (bcTimer) { clearTimeout(bcTimer); bcTimer = null; }
        rxnSeq++;                            // 反应面板跨战斗防护：旧面板计时器失效
        if (B) { B.winner = B.winner || 'force'; B.groundFx = []; B.sel = null; B.skillMode = null; B.moveMode = false; B.cloudMove = false; }
        if (core) core.forceEndCombat('控制台 end 强制清场');   // 2026-09-26（gr156）：状态机也要到终点（原来只清定时器/置 winner ⇒ 闸门永真）
        log('⚡ 控制台 end（强制）——战斗清场');
      } catch (e) { console.warn('forceEnd 异常（已忽略）', e); }
      try { if (OD.router) OD.router.show('game'); } catch (e) {}   // 无条件离开战斗界面（切屏是兜底）
      try { OD.ui.toast('战斗已强制结束', 'warn'); } catch (e) {}
    }
  };
})();
