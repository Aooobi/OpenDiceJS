/* ============================================================
   region-map.js · 区域连通图（2026-09-23 用户新增优先项）
   ----------------------------------------------------------------------------
   用户原话：「区域（大的区域）转移界面太过于单调了，直接参考
   `区域联通参考html/区域联通示意.html` 这个页面……这种"图"的模式很直观，按这个改。」

   与参考页的**刻意差异**（勿当 bug 修）：
     ① **可达语义保留现状**：参考页只允许"相邻区域"移动；本项目 `travelTo` 的既有规则是
        **任意已解锁区域直达**（只校验 `regionUnlockState`）。图上相邻边画实线，
        可前往集合 = 「所有已解锁且非当前」——非相邻目标在弹窗里标一句「需途经」。
     ② 区域数据**没有坐标、没有类型** ⇒ 坐标走 `OD.regionLayout`（确定性分层，见 data.js），
        配色走 `region.kind`，缺省按区域等级分档（**不硬造类型**）。
     ③ 行程日志**复用 `s.worldLog`**（`logEvent('region',…)` 早就在写），不新建一套日志。
     ④ 解锁判定与前进都调 `OD.panelGame` 的**唯一真源**（`regionUnlockState` / `travelTo`），
        本文件只画图，不复制规则、不做结算。

   多人：前进仍是**房主权威** —— 客机点「前往」→ `travelTo` 内部转发房主 → 等快照回来
   （`renderSide()` 里有 `refreshIfOpen()` 钩子）再重画。所以本文件**不本地改 `s.regionId`**。

   2026-09-25 用户：「区域图节点都堆在一起去了，区域太多的时候——**不过我们当然不是减少区域**，
   而是把区域图节点遍布一个更多的画布上，然后用鼠标**拖动**预览它」
   ⇒ 本文件多了**世界/视口两层**：世界尺寸来自 `OD.regionGraph().width/height`（随区域数量长大），
   `#rmMap` 的 viewBox 是视口，变换 `translate·scale` 施加在 `<g id="rmWorld">` 上
   ⇒ **按住拖动平移 / 滚轮以光标为焦点缩放 / ⤢ 铺满**（星空刻意留在组外，不跟着跑）。
   ⚠ `clampView` 的平移区间、`zoomAt` 的焦点公式别"简化"（各自踩过符号坑，注释在原地写清了）。
   ⚠⚠ 2026-09-28 `gr165` **量纲**：`vw.x/y` 是**视口坐标**（viewBox 单位；`applyView` =
   `translate(x,y) scale(k)` 先平移后缩放 ⇒ 世界点 p 落在 `x + p·k`）⇒ 凡是拿它跟"内容多宽"比大小的地方，
   内容宽一律要**先乘缩放**（`cw · k`）。`clampView` 与 `focusPoint` 原来都少乘了这个 k，
   ⇒ 放大后合法平移区间只有真实需要的 `1/k`（右侧永远拖不到）、点标签也不居中（用户 `gr165` 真机报的）。
   ============================================================ */
var OD = window.OD || {};

OD.regionMap = (function () {
  const NS = 'http://www.w3.org/2000/svg';
  const $ = id => document.getElementById(id);
  const esc = OD.ui.esc;

  let traveling = false;   // 行进取景中（期间锁点击、不跟随刷新，避免动画被打断）
  let focused = null;      // 弹窗当前展示的节点 id
  let opened = false;      // 本组件是否处于"已打开"状态（配合 DOM 存在性判断真实开合）
  /* 2026-11-21：3D 视图。只在这个区域弹层里懒加载 iframe；没有 world3d 时显示空态。 */
  let mode3d = false;      // 当前是否切到 3D 页签
  let frame = null;        // iframe
  let frameReady = false;  // 收到渲染器 ready
  let frameLoaded = false; // 已经发过 world3d:load
  let pendingWorld = null; // 等待 iframe ready 后发送的 world
  let last3dKey = '';      // 当前已发送的 层+world 签名，切层才重发

  /* ---------------- 画布视图（2026-09-25 用户：拖动预览） ----------------
     用户原话：「区域点都堆在一起去了，区域太多的时候——不过我们当然不是减少区域，
     而是把区域图节点遍布一个更多的画布上，然后用鼠标拖动预览它」。
     ⇒ 两层分工：
       · **世界**（`OD.regionGraph().width/height`）= 内容尺寸，随区域数量长大（见 data.js 的 regionLayout）；
       · **视口**（`#rmMap` 的 viewBox，固定 `VPW×VPH`）= 屏幕那一格窗；
     视图变换施加在 `<g id="rmWorld">` 上（`translate·scale`），**所有图元都随它动**——
     星空刻意留在组外（它是背景装饰，不该跟着拖动跑）。
     ⚠ 与 `positionPopup` 必须共用**同一个** `view()`（否则节点弹窗会跟节点脱节）。 */
  const K_MIN = 0.12, K_MAX = 3.2, K_STEP = 1.12;   // 缩放下限允许"装下一座城"（51 区域 ≈ 2000px 宽）
  /* 开局镜头（对准当前区域）的缩放档：**"一屏大约看多宽的世界"**（世界单位）——
     900 ≈ 3.2 个节点宽（节点列距 248），既能看清当前区域、又能看到它的近邻。
     ⚠ 别写成"按视口比例"（`FOCUS_NODES * min(VPW,VPH)/1000`）：默认视口 1000×720 会算出 ≈1.3，
     但小屏 900×620 会算出 1.1，而大图（2000+ 宽）在 k=1 时**根本没法把当前区域摆到中间**
     （视口 ≈928 世界单位，当前区域落在世界左上角时只能贴边）。按"目标跨度"算就与视口大小无关。 */
  let FOCUS_SPAN = 900;
  /* 视口（viewBox）尺寸 = 世界坐标里的"一屏"，默认 1000×720（与 `#rmMap` 的 viewBox 一致）。
     ⚠ 测试桩的舞台是 900×620 ⇒ 比例略有差，会让"能不能拖动"的边界变得难算；
     测试用 `_setVp` 摆成与桩一致，算出来的数就是可手算的整数（真实浏览器用默认值，行为不变）。 */
  let VPW = 1000, VPH = 720;
  let suppressClick = false;   // 拖动/滚轮刚结束 → 吞掉紧随其后的那次 click（别关弹窗/别误点节点）
  let lastGraph = null;        // 当前画出来的图（视口变化时用它把弹窗锚回节点）
  let fitPending = false;      // open 后首次渲染要铺满一次；此后重画**保持用户的视角**（不重置人家拖到的位置）
/* 2026-09-25 用户第 6 条（跨区域连线让图变乱）：默认把"跨大区域"的连线**按大区域对收成一束**；
   `showAllCross` = 用户点了 `⇄` 要全看；`edgeFocus` = 鼠标悬停的节点（临时铺开**它自己**的跨区明细）。 */
let showAllCross = false;
let edgeFocus = '';
/* 2026-09-28 `gr165` 用户第 2 项：「鼠标悬浮在除了玩家当前所在节点外，显示玩家连通该节点的
   最快路线的线段高亮」。`routeWp` = 该路线的**途经点**（已投影到当前层，见 `routeOnLayer`）；
   空数组 = 不高亮（没有路线 / 悬停的就是当前点）。**只影响画法，不改任何规则。** */
let routeWp = [];
let lastFull = null;   // 当前**全图**（`render` 里存）：悬停算路线、行进动画投影都要它
  const vw = { k: 1, x: 0, y: 0, cw: 1000, ch: 720 };
  /** 平移量在"内容比视口小 ⇒ 允许居中（正偏移）/ 大 ⇒ 只许贴边（负偏移）"下的合法区间。
      ⚠ **入参一律是视口坐标（viewBox 单位）**：内容尺寸要**先乘缩放**再进来（`cw * k`、视口 = `VPW`）。
      2026-09-28 `gr165` 用户报「放大到 150/168 后画面没法继续拖、点标签也不居中」——
      根因就是这里量纲混了：拿**世界尺寸** `cw` 去跟 `VPW/k` 比，而 `vw.x` 是视口坐标
      ⇒ 合法区间随缩放漂（`k>1` 时只有真实需要的 `1/k`，放大后右侧永远拖不到；
      `k<1` 时又宽了 `1/k`，缩小时能把整幅图拖出屏幕）。`focusPoint` 的居中公式同理（少了 `*k`）。
      ⚠ **只此一处**：`clampView` 与 `focusPoint` 都必须走它——手抄一遍就会把正负两侧抄反
      （2026-09-25 真踩过：开局镜头因此算不出"居中"，反而把画面顶到边上）。 */
  function offsetRange(content, viewport) {
    const m = Math.max(0, content - viewport), M = Math.max(0, viewport - content);
    return { lo: -m, hi: M };
  }
  /** 内容在视口坐标系里的包围盒——平移量必须落在 `[min(0, cw-vpW), max(0, cw-vpW)]`：
      · 内容比视口**大**：区间 `[0, cw-vpW]`（0 = 贴左/上边界，不许拖出空白）；
      · 内容比视口**小**：区间 `[cw-vpW, 0]`——**两端都是负数**时，合法 x 是"负偏移"，
        居中的 `(vpW-cw)/2` 就落在其中。所以两端要分别取 `min(0, ·)` 与 `max(0, ·)`，
      且**哪个大哪个小取决于内容与视口谁大**：这里用 `cw-vpW` 为正/负两个候选值直接定区间。
      ⚠ 写这段时连踩三坑（都被测试当场抓到，别再"简化"回去）：
      ① 分支式 `cw<=vpW ? 居中 : clamp(0, cw-vpW)` ⇒ 把 `zoomAt` 的负偏移夹回 0 ⇒ **以光标为焦点缩放失效**；
      ② 两端都取 `cw-vpW`（负数）⇒ 区间退化成 `[负, 负]` ⇒ 缩小时内容跑出画面；
      ③ 两端取成 `[min(0,·), max(0,·)]`（负数在下）⇒ **居中整个失效**（世界被顶到左下角）。
      正解：区间 = `[min(0,d), max(0,d)]` 其中 `d = cw - vpW`，且 `d<0` 时居中的正偏移必须落在区间内
      ⇒ 区间只能写作 `[d, 0]`（d 负）或 `[0, d]`（d 正），即 **min 用 d 而不是 min(0,d)**。 */
  function clampView() {
    /* 内容尺寸换算成视口坐标（`cw * k`）——别拿"世界宽 vs 世界单位视口宽"来比（见 `offsetRange` 注释）。 */
    const rx = offsetRange(vw.cw * vw.k, VPW), ry = offsetRange(vw.ch * vw.k, VPH);
    vw.x = Math.max(rx.lo, Math.min(rx.hi, vw.x));
    vw.y = Math.max(ry.lo, Math.min(ry.hi, vw.y));
  }
  function applyView() {
    const g = $('rmWorld');
    clampView();
    if (g) g.setAttribute('transform', 'translate(' + vw.x + ',' + vw.y + ') scale(' + vw.k + ')');
  }
  /** 世界坐标 → 视口坐标（与 applyView 同一套数，别在两处各算一份） */
  function world2view(x, y) { return { x: vw.x + x * vw.k, y: vw.y + y * vw.k }; }
  const view = () => ({ k: vw.k, x: vw.x, y: vw.y, cw: vw.cw, ch: vw.ch });
  /** 测试缝/工具用：直接摆一个视角（`_zoomBy` 的取反会被 clamp 夹住 ⇒ 用例没法"精确摆状态"） */
  function setView(v) {
    if (v && Number.isFinite(v.k)) vw.k = Math.max(K_MIN, Math.min(K_MAX, v.k));
    if (v && Number.isFinite(v.x)) vw.x = v.x;
    if (v && Number.isFinite(v.y)) vw.y = v.y;
    applyView();
    afterViewChange();
  }
  /** 测试缝：摆视口尺寸（默认 1000×720）。真实浏览器不需要它。 */
  function setVp(w, h) {
    if (Number.isFinite(w) && w > 0) VPW = w;
    if (Number.isFinite(h) && h > 0) VPH = h;
    const svg = $('rmMap');
    if (svg && svg.setAttribute) svg.setAttribute('viewBox', '0 0 ' + VPW + ' ' + VPH);
    applyView();
  }
  /** 整幅铺满视口（「⤢ 铺满」按钮用）：区域多时缩小到能看全局，此时节点小、但可拖动/缩放细看 */
  function fitView() {
    /* 2026-09-26 第 2 项：铺满 = **当前这一层**铺满（世界层 12 个大区域 / 本地层一个片区的子区域），
       不再拿整幅世界当参照——那正是"所有东西挤在一个画布"的观感来源。 */
    const bb = layerBBox();
    const cw = bb ? bb.w : vw.cw, ch = bb ? bb.h : vw.ch;
    const k = Math.min(VPW / Math.max(1, cw), VPH / Math.max(1, ch));
    vw.k = Math.max(K_MIN, Math.min(K_MAX, k));
    vw.x = bb ? -(bb.x * vw.k) : 0;
    vw.y = bb ? -(bb.y * vw.k) : 0;
    clampView();
    applyView();
    /* ⚠ 2026-09-25 `gr112` 补：这里原来**不调** `afterViewChange` ⇒ 点「⤢ 铺满」后右下角百分比角标
       还停在上一个档（实测按了铺满、角标仍写 85%，而世界其实已经缩到 40%）——角标是玩家判断
       "我现在看多远"的唯一依据，不能撒谎。 */
    afterViewChange();
  }
  /** **把镜头对准某个节点**（进入时的默认视角）。
      2026-09-25 用户：「镜头最好初始化在玩家剧本开始的时候」——
      原来一进来是"整幅铺满"，51 个地点缩到 0.55 倍、字都糊了，**看不出自己站在哪**。
      现在开局把**当前区域**摆到视口正中；缩放取"够看清一屏"的档（世界越大看得越远，但有下限）。 */
  function focusNode(n, minK) {
    if (!n) return;
    focusPoint(n.x, n.y, minK);
  }
  /** 把镜头对准世界坐标里某一点（`focusNode` 与"对准片区重心"共用；别在两处各抄一份钳制公式）。
      `exactK`（可选，2026-09-26 用户第 3 项新增）：**直接指定缩放档**，跳过下面那套"够看清一屏"的推导——
      点标签定位要用它（不许把镜头拉近，只许保持/拉远，见 `centerOn`）。 */
  function focusPoint(px, py, minK, exactK) {
    /* 显示比例 = `min(VPW,VPH) / FOCUS_SPAN`。
       下限 0.85：对"世界比视口大一点点"的小剧本（1000×720 装进 900×620 = 0.86）
       不该为了硬塞而再缩一档——那时铺满反而更难看。真·大图不受影响（它本来就 < 0.85）。 */
    const kRead = Math.min(VPW, VPH) / FOCUS_SPAN;
    vw.k = Number.isFinite(exactK)
      ? Math.max(K_MIN, Math.min(K_MAX, exactK))
      : Math.max(K_MIN, Math.min(K_MAX, Math.max(0.85, Math.min(kRead, minK || 1))));
    /* 目标位置 = 把这个点摆到视口正中；**再钳进合法区间**（世界比视口小时"正中"会越界）。
       走 `offsetRange`（与 `clampView` 同一个函数）——别在这里手抄公式。 */
    /* ⚠ `gr165`：`vw.x/y` 是**视口坐标** ⇒ "把世界点 px 摆到视口正中" = `VPW/2 - px*k`。
       原来写成 `(VPW/k)/2 - px`（世界坐标的量纲）⇒ `k≠1` 时**根本没居中**，离视口中心越远偏得越多
       ——用户报的"点标签没能正确聚焦"就是这个。 */
    const rx = offsetRange(vw.cw * vw.k, VPW), ry = offsetRange(vw.ch * vw.k, VPH);
    vw.x = Math.max(rx.lo, Math.min(rx.hi, VPW / 2 - px * vw.k));
    vw.y = Math.max(ry.lo, Math.min(ry.hi, VPH / 2 - py * vw.k));
    clampView();
    applyView();
    afterViewChange();
  }
  /** 测试缝：开局镜头的缩放档（纯算式，便于断言"对准当前区域时看多远"） */
  function focusZoom() {
    const kRead = Math.min(VPW, VPH) / FOCUS_SPAN;
    return Math.max(K_MIN, Math.min(K_MAX, Math.max(0.85, Math.min(kRead, 1))));
  }
  /** 镜头对准"当前区域"（拿不到就退回铺满）。
      2026-09-25 `gr112`：目标是"我所在的**片区**"，不是"我脚下这一格"——
      原来把当前区域**节点**摆在正中，而它常在这个片区的边缘 ⇒ 一进来半个屏幕是空的（看着像图坏了）。
      改成对准**它所在片区的重心**；孤立地点（没有兄弟）重心就是它自己，行为与从前**逐字节一致**。 */
  function focusCurrent() {
    const n = lastGraph && lastGraph.nodes.find(x => x.current);
    if (!n) { fitView(); return; }
    const sibs = (lastGraph && lastGraph.nodes.filter(x => x.cluster === n.cluster)) || [];
    if (sibs.length < 2) { focusNode(n, 1); return; }
    let cx = 0, cy = 0;
    sibs.forEach(x => { cx += x.x; cy += x.y; });
    focusPoint(cx / sibs.length, cy / sibs.length, 1);
  }
  /** 2026-09-26 用户第 3 项：**点标签 = 在地图上定位**，不再"点了就直接把队伍挪过去"。
      用户原话：「我建议这个地方的标签按钮逻辑改一下，不要移动逻辑，而是点击之后，地图视角将该区域点居中，
      让玩家快速看到这个区域点在整个大地图上的位置，要不要去玩家自己会点开区域节点的」。
      口径：**居中 + 只可能拉远**（`TAG_FOCUS_K`）——拉近就丢了"它在整张图的哪儿"这个全局感；
      要真去，玩家在那个节点自己的弹窗里点「前往 →」（那条路一点没变）。 */
  const TAG_FOCUS_K = 0.62;
  function centerOn(id) {
    const d = graph();
    if (!d) return;
    const n = d.g.nodes.find(x => x.id === id);
    if (!n) return;
    /* 2026-09-26 用户第 7 项：标签点击后「镜头不设在目标点」——真根因是**目标不在当前层**：
       世界层只画大区域、本地层只画一个片区的子区域，点到别的层的节点时 `focusPoint`
       把镜头移到它的世界坐标、那里却没画任何东西（只有 ping 闪一下，玩家什么也看不到）。
       ⇒ 先切到「能看见它」的那一层，再居中。 */
    const cluster = n.cluster || id;
    const inLayer = !!(lastGraph && lastGraph.nodes.some(x => x.id === id));
    if (!inLayer) {
      if (id === cluster) layer = 'world';
      else { layer = 'local'; localRoot = cluster; }
      fitPending = false;
      render();
    }
    /* 2026-10-19：切完层之后必须用**层坐标**居中（上面 render 已经重排过）。 */
    const ln = layerNodeOf(id);
    focusPoint(ln ? ln.x : n.x, ln ? ln.y : n.y, 1, Math.min(vw.k, TAG_FOCUS_K));
    pingNode(id);
  }
  /** 居中之后**闪一下**（1.4s 自动撤）——不然镜头飞过去了，几十个点里玩家还不知道刚说的是哪个 */
  function pingNode(id) {
    const nodes = $('rmNodes');
    if (!nodes || !nodes.querySelectorAll) return;
    const el = Array.prototype.slice.call(nodes.querySelectorAll('.rm-node'))
      .find(x => x && x.dataset && x.dataset.id === id);
    if (!el || !el.classList) return;
    el.classList.add('ping');
    setTimeout(() => { try { el.classList.remove('ping'); } catch (e) {} }, 1400);
  }
  /** 以视口内某点为焦点缩放（滚轮/按钮）：焦点处的内容**钉住不动**（否则放大时内容会跑掉） */
  function zoomAt(fx, fy, k2) {
    const k1 = vw.k, nk = Math.max(K_MIN, Math.min(K_MAX, k2));
    if (nk === k1) return;
    const wx = (fx - vw.x) / k1, wy = (fy - vw.y) / k1;
    vw.k = nk;
    vw.x = fx - wx * nk;
    vw.y = fy - wy * nk;
    applyView();
    afterViewChange();
  }
  /** 中间缩放（按钮用，焦点 = 视口中心） */
  function zoomBy(f) { zoomAt(VPW / 2, VPH / 2, vw.k * f); }
  /** 平移（拖动用，单位 = 视口坐标） */
  function panBy(dx, dy) {
    vw.x += dx; vw.y += dy;
    applyView();
    afterViewChange();
  }
  /** 视口变了：节点弹窗跟着它锚定的节点走（否则拖一下弹窗就飘在别处了） */
  function afterViewChange() {
    const n = focused && lastGraph && lastGraph.nodes.find(x => x.id === focused);
    if (n) positionPopup(n);
    applyHereVisibility();   // 缩得太小时把「你在这里」牌收起来（见 HERE_TAG_MIN_K）
    const zl = $('rmZoom');
    if (zl) zl.textContent = Math.round(vw.k * 100) + '%';
  }

  /** 绑定拖动 / 滚轮 / 缩放按钮（每次 open 重画后绑一次；幂等——元素是新的） */
  function bindViewControls() {
    const stage = $('rmStage'), svg = $('rmMap');
    if (stage && svg) {
      /* 拖动平移：用**指针事件**的视口坐标差值（`e.clientX`）——不要用 world 坐标，
         否则 zoom≠1 时拖动速度与鼠标不一致。拖动判定阈值 4px：低于它的算"点节点"。 */
      let drag = null;
      const vp = el => { const r = el.getBoundingClientRect(); return { w: r.width || VPW, h: r.height || VPH }; };
      const local = e => {   // 指针 → 视口坐标（viewBox 单位）
        const r = stage.getBoundingClientRect();
        const v = vp(stage);
        return { x: (e.clientX - r.left) / v.w * VPW, y: (e.clientY - r.top) / v.h * VPH };
      };
      svg.onmousedown = e => {
        if (e.button !== 0 || (e.target.closest && e.target.closest('.rm-node'))) return;
        const v = vp(stage);
        drag = { sx: e.clientX, sy: e.clientY, moved: 0, scaleX: VPW / v.w, scaleY: VPH / v.h };
        svg.classList.add('dragging');
        if (e.preventDefault) e.preventDefault();
      };
      svg.onmousemove = e => {
        if (!drag) return;
        const dx = (e.clientX - drag.sx) * drag.scaleX, dy = (e.clientY - drag.sy) * drag.scaleY;
        drag.x = dx; drag.y = dy;
        drag.moved = Math.max(drag.moved, Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy));
        panBy(dx - (drag.px || 0), dy - (drag.py || 0));
        drag.px = dx; drag.py = dy;
      };
      const endDrag = () => {
        if (!drag) return;
        /* 拖过 = 本次不当点击（否则用户拖动画布顺手就关掉了节点弹窗/误点节点）。
           阈值与 mousedown 放行一致：>4px 就算拖动。 */
        if (drag.moved > 4) { suppressClick = true; if (typeof setTimeout === 'function') setTimeout(() => { suppressClick = false; }, 0); }
        drag = null;
        svg.classList.remove('dragging');
      };
      svg.onmouseup = endDrag;
      svg.onmouseleave = endDrag;
      svg.onwheel = e => {
        if (e.preventDefault) e.preventDefault();
        const p = local(e);
        zoomAt(p.x, p.y, vw.k * (e.deltaY < 0 ? K_STEP : 1 / K_STEP));
        if (typeof setTimeout === 'function') setTimeout(() => { suppressClick = false; }, 0);
      };
      const zin = $('rmZoomIn'), zout = $('rmZoomOut'), zfit = $('rmZoomFit');
      if (zin) zin.onclick = () => zoomBy(K_STEP);
      if (zout) zout.onclick = () => zoomBy(1 / K_STEP);
      if (zfit) zfit.onclick = () => fitView();
      /* 🎯 = 回到"我在这里"（与开局镜头同一套算式，见 `focusCurrent`） */
      const zhere = $('rmZoomHere');
      if (zhere) zhere.onclick = () => focusCurrent();
      /* ⚠ 2026-09-26 第 2 项：原来的「⇄ 跨区道路 全画/隐藏」按钮**已撤掉**——
         两层视图把它要解决的问题整体消掉了：世界层只画片区之间的路（15 条）、
         本地层只画同片区内的路；"横穿全图的长线"再也没有出现的机会。
         （`showAllCross` / `edgeFocus` / `.far-detail` 这套代码保留但**不再有入口**，
          `buildEdges` 里 `hasHier` 在两个层里都恒为假/无跨簇边 ⇒ 全部按普通线画。） */
    }
  }

  /** 图是否开着 = 「open() 过」且「节点 DOM 还在」（弹层可被 ✕/遮罩关掉，DOM 存在性最可信） */
  function isOpen() { return opened && !!$('rmMap'); }
  /** 世界状态变了就跟随刷新（game.js renderSide 调；没开着时是空操作） */
  function refreshIfOpen() {
    if (!isOpen()) return false;
    if (traveling) return true;   // 行进动画期间不重画
    render();
    return true;
  }

  function fxOn() {
    const st = OD.store.getSettings ? OD.store.getSettings() : null;
    return !(st && st.display && st.display.mapFx === false);
  }

  /* ---------------- 2026-10-20 用户第 12 条：区域搜索 ----------------
     用户：「区域节点多了不容易看到 DM 建议要走的地方」——搜索按**全图**（名字 / id 都认），
     点结果 = 切到能看见它的层 + 居中 + 展开它的弹窗（与 `openAt` 等价，但不重开整个面板）。 */
  /** 模糊匹配打分（纯函数，测试缝）：0 = 不匹配；越大越像。
      - 前缀匹配 100 / 子串 80-20（越靠前越高）/ id 命中 70 / 子序列（如 "mtt" → "Mirt"）10-60。 */
  function fuzzyScore(name, id, kw) {
    const n = String(name == null ? '' : name).toLowerCase();
    const i = String(id == null ? '' : id).toLowerCase();
    if (!kw) return 0;
    if (n.indexOf(kw) === 0 || i.indexOf(kw) === 0) return 100;
    const at = n.indexOf(kw);
    if (at >= 0) return 80 - Math.min(20, at);
    if (i.indexOf(kw) >= 0) return 70;
    let p = -1, gaps = 0;
    for (let k = 0; k < kw.length; k++) {
      const q = n.indexOf(kw[k], p + 1);
      if (q < 0) return 0;
      gaps += q - p - 1; p = q;
    }
    return Math.max(10, 60 - gaps - Math.round(n.length * 0.5));
  }
  function bindSearch() {
    const inp = $('rmSearch'), box = $('rmSearchHits');
    if (!inp || !box) return;
    let hits = [], active = 0;
    const hide = () => { box.innerHTML = ''; box.style.display = 'none'; hits = []; active = 0; };
    const listOf = q => {
      const kw = String(q == null ? '' : q).trim().toLowerCase();
      const d = graph();
      if (!kw || !d) return [];
      return d.g.nodes.map(n => ({ n: n, sc: fuzzyScore(n.name, n.id, kw) }))
        .filter(x => x.sc > 0)
        .sort((a, b) => (b.sc - a.sc) || String(a.n.name || '').localeCompare(String(b.n.name || '')))
        .slice(0, 8).map(x => x.n);
    };
    const go = id => {
      hide(); inp.value = '';
      try { centerOn(id); openPopup(id); } catch (e) { /* 定位失败不影响图 */ }
    };
    const paint = () => {
      hits = listOf(inp.value);
      if (!hits.length) {
        box.style.display = 'block';
        box.innerHTML = '<div class="rm-search-empty">没有匹配的区域（试试只输入名字里的 1-2 个字）</div>';
        active = 0;
        return;
      }
      if (active >= hits.length) active = 0;
      box.style.display = 'block';
      box.innerHTML = hits.map((n, i) => '<div class="rm-search-hit' + (i === active ? ' active' : '') +
        '" data-goto="' + esc(n.id) + '">' + (n.unlocked === false ? '🔒 ' : '📍 ') + esc(n.name || n.id) +
        ' <span class="rm-search-sub">' + esc(n.parent ? '子区域' : '大区域') +
        (n.current ? ' · 你在这里' : '') + '</span></div>').join('');
      box.querySelectorAll('[data-goto]').forEach(el => {
        el.onmousedown = e => e.preventDefault();   // 别让 input 先失焦（否则 click 前就 hide 了）
        el.onclick = () => go(el.dataset.goto);
      });
    };
    inp.oninput = paint;
    inp.onfocus = paint;
    inp.onblur = () => { setTimeout(hide, 120); };
    inp.onkeydown = e => {
      if (e.key === 'ArrowDown') { if (hits.length) { active = (active + 1) % hits.length; paint(); e.preventDefault(); } }
      else if (e.key === 'ArrowUp') { if (hits.length) { active = (active - 1 + hits.length) % hits.length; paint(); e.preventDefault(); } }
      else if (e.key === 'Enter') { const pick = hits[active] || hits[0]; if (pick) go(pick.id); }
      else if (e.key === 'Escape') { hide(); inp.blur && inp.blur(); }
    };
  }

  /* ---------------- 打开 ---------------- */
  function open() {
    const s = OD.session.get();
    if (!s) { OD.ui.toast('当前没有进行中的冒险', 'warn'); return; }
    OD.ui.openOverlay('', {
      title: '🗺 区域连通图 <span class="suffix">点节点看详情 · 按住拖动预览 · 滚轮缩放 · ⇄ 看跨区道路</span>',
      /* ⚠ **不要 `top: true`**（2026-09-28 用户：「区域连通图面板层级不应该在 cheat 控制台面板上面」）。
         `overlay-top` = z-index 12000，而 `~` cheat 控制台 `.console-bar` = 9999
         ⇒ 地图一开就把控制台整条盖住，开图期间敲不了 `enc`/`end`/`cheat 1`（实测就是靠这几个指令验图的）。
         改为普通 `.overlay`（z 20）：地图在控制台**之下**，控制台仍然可点可敲。
         （`top: true` 只留给「从控制台里开出来的面板」，如 `additem` 面板——那个必须在控制台之上。） */
      cls: 'popup region-map',
      layer: 3   // W2-12：全屏工作面 = L3（仍在 cheat 控制台 9999 之下）
    });
    const body = $('ovlBody');
    body.innerHTML =
      '<div class="rm-wrap">' +
        '<div class="rm-stage" id="rmStage">' +
          /* 2026-09-26 用户第 2 项：**两层页签**（用户点名要的两个导航栏）——
               世界版图 = 只画大区域；当前区域 = 只画玩家所在片区的子区域。
             两层的坐标**沿用同一套世界坐标**（子区域本来就绕着父区域摆）⇒ 换层不跳点。 */
          '<div class="rm-tabs" id="rmTabs"></div>' +
          /* 2026-10-20 用户第 6 条：子区域层'名字不够明显' ⇒ 左上角加一块**大标题**
             （世界版图 / 「码头区」· 子区域 N 个地点），不占侧栏空间。 */
          '<div class="rm-layer-title" id="rmLayerTitle"></div>' +
          /* 2026-10-20 用户第 12 条：「区域节点多了不容易看到 DM 建议要走的地方」——
             加一个**搜索框**（按名字/id 搜全图，点结果 = 切层 + 居中 + 展开该区域弹窗）。 */
          '<div class="rm-search"><input type="text" id="rmSearch" placeholder="🔍 搜索区域（名字 / id）" autocomplete="off">' +
          '<div class="rm-search-hits" id="rmSearchHits"></div></div>' +
          '<div class="rm-3d" id="rm3d"></div>' +
          /* viewBox 固定 = **视口**；`#rmWorld` 是**世界**（随区域数量长大，见 regionLayout），
             拖动/缩放只改它的 transform ⇒ 图元（连线/节点/玩家标记/到达特效）整体随动。
             ⚠ 星空留在 `#rmWorld` **外面**：它是背景装饰，跟着拖动跑会露馅（而且它不是"地图内容"）。 */
          '<svg id="rmMap" viewBox="0 0 ' + VPW + ' ' + VPH + '" preserveAspectRatio="xMidYMid meet">' +
            '<g id="rmStars"></g>' +
            /* `rmEdgeLabels` 单独一层、且在连线**之上**：中点徽章要盖住线，但不遮节点 */
            '<g id="rmWorld"><g id="rmHulls"></g><g id="rmEdges"></g><g id="rmEdgeLabels"></g><g id="rmNodes"></g><g id="rmFx"></g><g id="rmPlayer"></g></g>' +
          '</svg>' +
          '<div class="rm-zoomtools">' +
            '<button class="rm-zbtn" id="rmZoomIn" title="放大（滚轮上滚）">＋</button>' +
            '<button class="rm-zbtn" id="rmZoomOut" title="缩小（滚轮下滚）">－</button>' +
            '<button class="rm-zbtn fit" id="rmZoomFit" title="铺满整幅（区域多时自动全览）">⤢</button>' +
            /* 2026-09-25 用户：「玩家在哪里的标识还是不够清晰」——
               拖远/缩乱之后必须能**一键找回自己**（否则"标得清楚"也白搭：屏幕上根本没有它）。 */
            '<button class="rm-zbtn" id="rmZoomHere" title="回到我所在的位置（重对准当前区域）">🎯</button>' +
            '<span class="rm-zlv" id="rmZoom">100%</span>' +
          '</div>' +
          '<div class="rm-popup" id="rmPopup"></div>' +
          /* 2026-09-25 用户：二级面板（前往确认）**不许关掉这张图** ⇒ 它必须是图自己的浮层，
             不能走 `OD.ui.openOverlay`/`confirmDlg`（那两个会整块重写 `#overlayRoot`，图就没了）。 */
          '<div class="rm-modal" id="rmTravel"></div>' +
        '</div>' +
        '<aside class="rm-side">' +
          /* 2026-09-30 `gr197b`（用户真机）：「本章进度，探索进程依旧在最下面…**放到最上面并固定、独立出来**」
             ⇒ 侧栏拆两段：#rmPinned **固定不滚动**（探索进度 + 世界层的本章线索），
             #rmScroll 才滚动（当前所在 / 行程日志）。顺序按用户口径：探索进度在最上面。 */
          /* 2026-10-20 用户第 6 条追加（真机）：右边「本章线索 / 本片区人物」太长，把下面的
             「当前所在 + 前往标签」整个顶出屏幕 ⇒ **固定区只留探索进度**，长列表挪进滚动区、
             并排在「当前所在」**之后**；这样一开图先看到的是"我在哪、能去哪"。 */
          '<div class="rm-pinned" id="rmPinned">' +
            '<div class="rm-card"><div class="rm-label">探 索 进 度</div>' +
              '<div class="rm-progress"><div class="rm-bar" id="rmBar"></div></div>' +
              '<div class="rm-ptext" id="rmPText">—</div>' +
              '<div class="rm-legend" id="rmLegend"></div></div>' +
          '</div>' +
          '<div class="rm-scroll" id="rmScroll">' +
            /* 「当前所在」卡片可点 = 把镜头移回我在这里（与 🎯 同一个动作；玩家第一反应就是点这里） */
            '<div class="rm-card clickable" id="rmCurCard" title="点击把镜头移回我所在的位置">' +
              '<div class="rm-label">当 前 所 在</div>' +
              '<div class="rm-curname" id="rmCurName">—</div>' +
              '<div class="rm-curmeta" id="rmCurMeta">—</div>' +
              '<p class="rm-desc" id="rmCurDesc">—</p>' +
              /* 2026-09-26 用户第 3 项：标签的语义改了（定位 ≠ 移动），得在界面上说一句 */
              '<div class="rm-exits-hint">点名字 = 在地图上定位它（不会移动队伍）</div>' +
              '<div class="rm-exits" id="rmCurExits"></div></div>' +
            /* 2026-09-26 用户第 2 项追加：章节/人物卡只在世界层显示；现在放到"当前所在"下面滚动。 */
            '<div class="rm-card" id="rmWorldCard" style="display:none">' +
              '<div class="rm-label">本 章 线 索 <span class="rm-label-sub" id="rmClueCh"></span></div>' +
              '<div class="rm-linebox" id="rmClues"></div>' +
              '<div class="rm-label" style="margin-top:12px">本 片 区 人 物</div>' +
              '<div class="rm-linebox" id="rmNpcs"></div></div>' +
            '<div class="rm-card"><div class="rm-label">行 程 日 志</div>' +
              '<ul class="rm-log" id="rmLog"></ul></div>' +
          '</div>' +
        '</aside>' +
      '</div>';
    focused = null;
    traveling = false;
    opened = true;
    mode3d = false;
    frame = null; frameReady = false; frameLoaded = false; pendingWorld = null; last3dKey = '';
    const st0 = $('rmStage'); if (st0 && st0.classList) st0.classList.remove('mode3d');
    /* 2026-09-26 第 2 项：开局落在**哪一层**按"玩家在哪"——
       站在子区域里 ⇒ 本地层（看脚下这片）；他自己就是大区域 ⇒ 世界层。 */
    (function initLayer() {
      const camp = OD.store.findCampaign(s.campaignId);
      localRoot = '';
      playerRootSeen = '';   // 新开一次图：片区追踪从零开始（见 render）
      defaultLayerFor(OD.regionGraph(s, camp), s);
    })();
    fitPending = true;   // 首次渲染后铺满一次（区域多时先给全局视角，再让用户拖）
    closeTravel();       // 上一轮留下的确认浮层别带进新开的图（DOM 是新的，这里只是保险）
    render();
  }

  /** `gr180`：**从别处定位到某个区域**（叙事法术面板的「在地图上定位」）——
      开图 + 切到能看见它的那一层 + 居中 + 直接展开它的节点弹窗（调用者的下一步通常就是在那儿施法）。
      与 `centerOn` 的分工：那个只居中（标签点击用），这个还要把弹窗打开。 */
  function openAt(id) {
    open();
    if (!opened || !id) return;
    try { centerOn(id); openPopup(id); } catch (e) { /* 定位失败不影响"图已经开了" */ }
  }

  /* ---------------- 取数 ---------------- */
  function graph() {
    const s = OD.session.get();
    if (!s) return null;
    const campaign = OD.store.findCampaign(s.campaignId);
    return { s, g: OD.regionGraph(s, campaign) };
  }

  /* ---------------- 两层视图（2026-09-26 用户第 2 项） ----------------
     用户原话：「当时我们约定的大区域节点和大区域内小节点互联的导航栏**没有实现**，全量大团开始后
     整个地图非常巨大卡得很……一个只展示大区域连接点，另一个当前区域只展示此大区域下的小区域连接情况，
     这样就不会所有都挤在一个画布了」。
     `layer` = `'world'`（只画大区域）| `'local'`（只画 `localRoot` 这个片区里的子区域）；
     `localRoot` = 正在看的片区根 id（派生 + 用户点「进入」时设置，**不落库**：`s.regionId` 仍是唯一权威）。
     ⚠ **行程计划 / 解锁 / 结算一律仍走全图**（`graph()`）——两层只决定"画什么"，规则零改动。 */
  let layer = 'world';
  let localRoot = '';
  let playerRootSeen = '';   // 上一次渲染时玩家所在的片区根（判"真的换片区了"，见 render）
  const clusterOfId = (full, id) => {
    const n = full && full.nodes.find(x => x.id === id);
    return (n && n.cluster) || id;
  };
  /** 当前要画的子图 + 全图 + 片区根 */
  function viewGraph() {
    const s = OD.session.get();
    if (!s) return null;
    const campaign = OD.store.findCampaign(s.campaignId);
    const full = OD.regionGraph(s, campaign);
    const root = localRoot || clusterOfId(full, s.regionId);
    if (layer === 'local' && root) return { s: s, g: OD.regionLocalGraph(s, campaign, root), full: full, root: root };
    return { s: s, g: OD.regionWorldGraph(s, campaign), full: full, root: root };
  }
  /** 打开时的默认层：玩家站在**子区域**里 ⇒ 本地层（看脚下这片）；他自己就是大区域 ⇒ 世界层 */
  function defaultLayerFor(full, s) {
    const root = clusterOfId(full, s.regionId);
    localRoot = root;
    layer = (root && root !== s.regionId) ? 'local' : 'world';
    return layer;
  }
  /** 进入某个大区域（看它的子区域）——**不关面板**，只换层 */
  function enterCluster(id) {
    if (!id) return;
    layer = 'local';
    localRoot = id;
    fitPending = true;
    closePopup();
    render();
  }
  /** 回世界版图（并**高亮**刚才那个大区域，免得"我刚刚在看哪儿"丢了） */
  function backToWorld(highlightId) {
    layer = 'world';
    fitPending = true;
    closePopup();
    render();
    if (highlightId) pingNode(highlightId);
  }
  /* 2026-10-19（用户真机：「移动插值动画目标位置错位严重」）——
     层图各自布局之后，**全图坐标和层坐标不是同一个坐标系**。动画 / 弹窗 / 居中一律只能用层坐标。
     下面两个小函数就是"取层坐标"的唯一入口（别再拿 graph() 的节点去画）。 */
  function layerNodeOf(id) {
    return (lastGraph && lastGraph.nodes.find(x => x.id === id)) || null;
  }
  /** 在**当前层**上的落点：本层画了它就用它；没画就投影到它所属片区根（世界层画的就是大区域）；都没有 → null */
  function layerPosOf(id) {
    const n = layerNodeOf(id);
    if (n) return { x: n.x, y: n.y };
    const c = lastFull ? clusterOfId(lastFull, id) : '';
    const m = c ? layerNodeOf(c) : null;
    return m ? { x: m.x, y: m.y } : null;
  }
  /** 玩家标记落点：世界层落在**片区根**上（子区域没画），本地层落在玩家自己身上 */
  function markerIdIn(g, regionId) {
    if (g.nodes.some(n => n.id === regionId)) return regionId;
    const cur = g.nodes.find(n => n.current);
    return cur ? cur.id : regionId;
  }
  /** 当前层的包围盒（`⤢ 铺满` 用：世界层把 12 个大区域铺满一屏，不再按整幅世界缩放） */
  function layerBBox() {
    const g = lastGraph;
    const ns = (g && g.nodes) || [];
    if (!ns.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    ns.forEach(n => { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); });
    const PAD = 170;
    return { x: x0 - PAD, y: y0 - PAD, w: (x1 - x0) + PAD * 2, h: (y1 - y0) + PAD * 2 };
  }

  /* ---------------- 渲染 ---------------- */
  /** 两层页签 + 面包屑（用户点名的"两个导航栏"）；就地重画，不碰 view 状态 */
  function buildTabs() {
    const box = $('rmTabs');
    if (!box) return;
    /* 3D 模式没有世界版图/当前区域之分：只留一个可再次点击关闭的 3D 按钮。 */
    if (mode3d) {
      box.innerHTML = '<button class="rm-tab rm-3dtab on" data-view3d="1" title="再次点击回到 2D 区域联通图">🏙 3D 世界（全部区域）</button>' +
        '<button class="rm-tab" data-view3d="close" title="回到 2D 区域联通图">✕ 回到 2D</button>';
      box.querySelectorAll('[data-view3d]').forEach(b => {
        b.onclick = () => { close3dView(); render(); };
      });
      return;
    }
    const full = (viewGraph() || {}).full || lastGraph;
    const worldN = (OD.regionWorldGraph ? OD.regionWorldGraph(OD.session.get(), OD.store.findCampaign(OD.session.get().campaignId)).nodes.length : 0);
    const localN = localRoot ? OD.regionLocalGraph(OD.session.get(), OD.store.findCampaign(OD.session.get().campaignId), localRoot).nodes.length : 0;
    const rootName = (() => {
      const n = full && full.nodes.find(x => x.id === localRoot);
      return (n && n.name) || localRoot || '—';
    })();
    box.innerHTML =
      '<button class="rm-tab' + (layer === 'world' && !mode3d ? ' on' : '') + '" data-layer="world">🌍 世界版图 · ' + worldN + '</button>' +
      '<button class="rm-tab' + (layer === 'local' && !mode3d ? ' on' : '') + '" data-layer="local"' + (localN ? '' : ' disabled') + '>📍 ' +
        (layer === 'local' ? OD.ui.esc(rootName) : '当前区域') + ' · ' + localN + '</button>' +
      '<button class="rm-tab rm-3dtab' + (mode3d ? ' on' : '') + '" data-view3d="1" title="同一个区域节点的 3D 视图（懒加载）">🏙 3D 世界</button>' +
      (layer === 'local' && !mode3d
        ? '<button class="rm-crumb" data-layer="back">← 回世界版图（' + OD.ui.esc(rootName) + '）</button>'
        : '');
    box.querySelectorAll('[data-layer]').forEach(b => {
      b.onclick = () => {
        const keep3d = mode3d;       // 3D 里切层：保持 3D，只换节点子集
        if (!keep3d) close3dView();
        const v = b.dataset.layer;
        if (v === 'world') backToWorld(localRoot);
        else if (v === 'local') enterCluster(localRoot || clusterOfId(lastGraph, OD.session.get().regionId));
        else if (v === 'back') backToWorld(localRoot);
        if (keep3d) { mode3d = true; const st = $('rmStage'); if (st && st.classList) st.classList.add('mode3d'); }
        buildTabs();
        if (keep3d) sync3d(true);
      };
    });
    const b3 = box.querySelector('[data-view3d]');
    if (b3) b3.onclick = () => open3dView();
  }
  /* ---------------- 3D 视图（2026-11-21） ----------------
     渲染器在 iframe 里，主页面不加载 three；只传 book.world3d 的当前层子集。
     ⚠ 外部渲染器 load 后发 worldmap:loaded（不是 ready）；宿主每次 ready 只 load 一次。 */
  function bookFor3d() {
    const s = OD.session.get();
    if (!s) return null;
    try { return (OD.store.findBook && (OD.store.findBook(s.worldbook) || OD.store.findBook(s.script))) || null; } catch (e) { return null; }
  }
  function current3dData() {
    const s = OD.session.get();
    if (!s) return { error: '当前没有进行中的冒险' };
    const book = bookFor3d();
    if (!book) return { error: '找不到这本书' };
    const data = book.world3d;
    if (!data || !data.world) return { empty: true, book: book };
    if (!OD.world3d) return { error: '3D 数据模块未加载' };
    const errors = OD.world3d.validate(book, data);
    if (errors && errors.length) return { error: '3D 与区域图不一致：' + errors.slice(0, 4).join('；') };
    /* 3D 是一张完整地图：父子节点全在一起，不再跟 2D 的世界版图/当前区域分层。 */
    const full = graph();
    const ids = (((full || {}).g || {}).nodes || []).map(n => n.id);
    const sub = OD.world3d.subset(data, ids);
    if (!sub || !sub.world.regions.length) return { error: '当前没有可显示的 3D 节点' };
    if (sub.world.regions.length !== ids.length) return { error: '3D 节点数不一致：' + sub.world.regions.length + ' / ' + ids.length };
    return { data: sub, book: book, ids: ids, key: 'all|' + (data.generatedAt || '') + '|' + ids.join(',') };
  }
  function empty3dHtml(msg, isError) {
    return '<div class="rm-3d-empty"><b>🏙 3D 世界视图</b>' +
      '<div class="' + (isError ? 'rm-3d-error' : '') + '">' + esc(msg) + '</div>' +
      (isError ? '' : '<div class="hint">去冒险书页点「🌍 LLM 生成世界（区域联通图 + 3D）」后回来。</div>') +
      '</div>';
  }
  function close3dView() {
    mode3d = false;
    const wrap = $('rm3d');
    if (wrap) wrap.innerHTML = '';
    frame = null; frameReady = false; frameLoaded = false; pendingWorld = null; last3dKey = '';
    const stage = $('rmStage');
    if (stage && stage.classList) stage.classList.remove('mode3d');
  }
  function ensure3dFrame() {
    if (frame) return frame;
    const wrap = $('rm3d');
    if (!wrap) return null;
    wrap.innerHTML = '';
    frame = document.createElement('iframe');
    frame.src = 'world3d/world-map.html?embed=1';
    frame.title = '3D 区域世界';
    frame.setAttribute('loading', 'lazy');
    wrap.appendChild(frame);
    frameReady = false; frameLoaded = false; pendingWorld = null;
    window.addEventListener('message', on3dMessage, false);
    return frame;
  }
  function send3dWorld(data) {
    if (!frame || !frame.contentWindow || !frameReady || !data) return;
    pendingWorld = data;
    frame.contentWindow.postMessage({ type: 'worldmap:load', world: data.world }, '*');
    frameLoaded = false;
  }
  function on3dMessage(e) {
    if (!frame || e.source !== frame.contentWindow) return;
    const d = e.data || {};
    if (d.type === 'worldmap:ready') {
      frameReady = true;
      if (pendingWorld) {
        const w = pendingWorld; pendingWorld = null;
        send3dWorld(w);
      }
    } else if (d.type === 'worldmap:loaded') {
      frameLoaded = true;
      pendingWorld = null;
      const wrap = $('rm3d'); if (wrap && wrap.dataset) wrap.dataset.loaded = '1';
    } else if (d.type === 'worldmap:error') {
      const wrap = $('rm3d');
      if (wrap) wrap.innerHTML = empty3dHtml('3D 渲染失败：' + (d.message || '未知错误'), true);
    } else if (d.type === 'worldmap:travel' && d.id) {
      /* 3D SITE 卡片的【前往】与 2D 节点弹窗同一个唯一入口。
         3D 下没有 2D 的确认浮层位置，先回 2D 再走同一套 travel（多跳/补给不足时仍会弹确认）。 */
      try { close3dView(); render(); travel(d.id); }
      catch (e) { OD.ui.toast('前往失败：' + ((e && e.message) || e), 'warn'); }
    }
  }
  function sync3d(force) {
    if (!mode3d) return;
    const v = current3dData();
    const wrap = $('rm3d');
    if (!wrap) return;
    if (!v || v.error) {
      wrap.innerHTML = empty3dHtml((v && v.error) || '3D 数据不可用', true);
      return;
    }
    if (v.empty) {
      wrap.innerHTML = empty3dHtml('这本书还没有生成 3D 世界。', false);
      return;
    }
    if (!force && v.key === last3dKey && frameLoaded) return;
    last3dKey = v.key;
    if (!frame) ensure3dFrame();
    if (!frame) return;
    if (frameReady) send3dWorld(v.data);
    else { pendingWorld = v.data; ensure3dFrame(); }
  }
  function open3dView() {
    mode3d = true;
    const stage = $('rmStage');
    if (stage && stage.classList) stage.classList.add('mode3d');
    const v = current3dData();
    if (!v || v.error || v.empty) {
      sync3d(true); buildTabs(); return;
    }
    buildTabs();
    sync3d(true);
  }

  function render() {
    const d = graph();
    const v = viewGraph();
    if (!d || !v) return;
    const s = d.s;
    const full = v.full;
    const g = v.g;                 // **这一层**要画的节点/边
    const stage = $('rmStage');
    if (!stage) return;
    if (stage.classList) {
      stage.classList.toggle('world', layer === 'world');
      stage.classList.toggle('local', layer !== 'world');
    }
    /* 2026-10-20 用户第 6 条：子区域层"名字不够明显" ⇒ 左上角大标题写明**是哪一片的子区域**，
       并把玩家当前所在子区域也标在下面（不再靠一个不明显的页签小字）。 */
    (function paintLayerTitle() {
      const lt = $('rmLayerTitle');
      if (!lt) return;
      const rootName = (g.parent && g.parent.name) || (full && (full.nodes.find(x => x.id === localRoot) || {}).name) || localRoot || '当前片区';
      const curName = (full && (full.nodes.find(x => x.id === s.regionId) || {}).name) || s.regionId;
      if (layer === 'local') {
        lt.innerHTML = '📍 ' + esc(rootName) + ' <span class="lt-sub">子区域 · ' + g.nodes.length + ' 个地点</span>' +
          '<span class="lt-cur">当前：' + esc(curName) + '</span>';
      } else {
        lt.innerHTML = '🌍 世界版图 <span class="lt-sub">大区域 · ' + g.nodes.length + ' 个</span>' +
          '<span class="lt-cur">当前：' + esc(curName) + '</span>';
      }
    })();
    lastGraph = g;
    lastFull = full;
    /* 悬停是**瞬时**状态：任何外部重画（换层 / 行进结束 / 别的面板触发 refresh）都从零开始，
       否则行进结束后还挂着一条"上一次悬停"的假路线（用户在图上会看到一条指向错误的路）。 */
    edgeFocus = '';
    routeWp = [];
    /* 玩家**换了片区**（跨大区域移动 / DM 带队 scene-change）⇒ 本地层要跟着换：
       否则你人在新片区、图还停在老片区（"我过了桥怎么还在原来的院子"）。
       判据用 `s.regionId` 的簇根（唯一权威），不依赖任何新状态。 */
    /* 玩家**换了片区**（跨大区域移动 / DM 带队 scene-change）⇒ 本地层要跟着换：
       否则你人在新片区、图还停在老片区（"我过了桥怎么还在原来的院子"）。
       ⚠ 2026-09-26 用户第 7 项：判据改成**玩家片区是否真的变了**（比较上一次渲染时的片区根），
       而不是"localRoot 是否等于玩家片区"——后者会把"主动进入别的大区域看子区域"
       （`enterCluster` / 点标签定位）当成跨区、当场把人弹回世界层（实测踩到）。 */
    const rootNow = clusterOfId(full, s.regionId);
    if (!playerRootSeen) {
      playerRootSeen = rootNow;
      if (!localRoot) localRoot = rootNow;
    } else if (rootNow !== playerRootSeen) {
      playerRootSeen = rootNow;
      localRoot = rootNow;
      if (layer === 'local') { layer = 'world'; fitPending = true; }   // 跨区落地 ⇒ 给世界层（看自己在哪）
    }
    /* 世界尺寸变了（换书 / DM 新建了区域）⇒ **镜头重新对准当前区域**：
       否则视图还停在旧比例/旧位置，新区域会落到画面外（一片空白，用户以为图坏了）。
       只在**尺寸真的变了**时重置——同一剧本内的刷新不该把用户拖到的位置掀掉。 */
    /* 2026-10-19 v2：层图各自布局 ⇒ 世界尺寸要按**当前层**算（full 的尺寸不再是画布真值）。 */
    const cw = g.width || 1000, ch = g.height || 720;
    if (cw !== vw.cw || ch !== vw.ch) fitPending = true;
    vw.cw = cw;
    vw.ch = ch;
    const fx = fxOn();
    buildStars(fx);
    buildTabs();
    buildHulls(g);
    const nodeEls = buildEdges(g);
    buildNodes(g, nodeEls, full);
    buildPlayer(g, markerIdIn(g, s.regionId));
    buildSide(s, full);
    buildWorldCards(s, full);
    buildLog(s);
    /* 首次打开 / 世界变了 ⇒ **镜头对准当前区域**（2026-09-25 用户：「镜头最好初始化在玩家剧本开始的时候」）；
       此后重画保持用户视角（`applyView` 里的 clamp 负责把越界的位置收回来）。 */
    if (fitPending) { fitPending = false; focusCurrent(); } else applyView();
    bindViewControls();
    bindSearch();   // 2026-10-20 用户第 12 条：搜索框（DOM 在 stage 里，重画不清它）
    afterViewChange();
    if (focused) openPopup(focused);
    if (mode3d) sync3d(false);
  }

  function buildStars(on) {
    const box = $('rmStars');
    if (!box) return;
    if (!on) { box.innerHTML = ''; return; }
    let html = '';
    for (let i = 0; i < 90; i++) {
      // 确定性星空：位置/大小/延迟全部来自 hash，**不用 Math.random**（会平移 battle-flow 的全局 LCG）
      const h = OD.hash32('star-' + i);
      const cx = (h % 1000), cy = ((h >>> 10) % 720);
      const r = (((h >>> 20) % 125) / 100 + 0.3).toFixed(2);
      const delay = (((h >>> 24) % 500) / 100).toFixed(2);
      html += '<circle class="rm-star" cx="' + cx + '" cy="' + cy + '" r="' + r + '" ' +
        'style="animation-delay:' + delay + 's;opacity:' + (((h >>> 3) % 40 + 10) / 100).toFixed(2) + '"></circle>';
    }
    box.innerHTML = html;
  }

  function edgeKey(a, b) { return [a, b].sort().join('|'); }

  /** 每个**大区域**画一块"片区底盘"（圆角矩形 + 名字 + 子区域数）——`gr110` 加、`gr112` 改形状。
      为什么需要它：把跨区连线收掉之后，如果只剩一圈圈"辐条"，玩家还是看不出
      "这 5 个点属于码头区" ⇒ 底盘把"大区域/子区域"的层级**画出来**（这是用户第 2 条要的东西）。
      ⚠ 2026-09-25 `gr112`（用户：「优化一下现在的区域连接图，现在区域连接图显得很乱」）：
        `gr110` 画的是**圆**（半径 = 最远子区域 + 46）⇒ 大片区就是一个巨大的空心圆环：
        ① 虚线弧横穿整屏、还紧贴自己最外圈的点；② 名字被甩到圆心正上方一百多像素（实测最远 157px，
        和它的点完全不挨着）；③ 圆之间"看着"叠在一起。
        改成**紧贴内容包围盒的圆角矩形**（片区色块），名字贴在左上角**外侧**（像地图上的街区名）——
        包围盒不重叠由 `regionLayout` 的矩形避让保证（见那边的 `rectPass`）。
      ⚠ 只给**有孩子的簇**画（孤立地点画个圈像徽章，反而更乱）；⚠ 底盘画在 `#rmHulls`（连线之下）。 */
  const HULL_PAD_X = 46, HULL_PAD_TOP = 44, HULL_PAD_BOT = 60;
  /** 章节标题（`第 N 章 · 需要帮助的朋友`）——书里没有章节表就只显示"第 N 章" */
  function chapterTitle(idx) {
    try {
      const s = OD.session.get() || {};
      const findBook = OD.store && OD.store.findBook;
      const book = findBook && (findBook(s.worldbook) || findBook(s.script));
      const chs = (OD.chaptersOf && OD.chaptersOf(book)) || [];
      const hit = chs.find(c => c && Number(c.index) === idx);
      return (hit && hit.title) || '';
    } catch (e) { return ''; }
  }
  /** 章节区块框（2026-09-25 用户：「可以按照章节触发解锁顺序分块儿放置他们吗？」）——
      布局层已经把"同一章的大区域"摆成一块（见 `data.js` 的 `packBlock`/网格排布），
      这里只把**块**画出来：包住本章所有地点的圆角框 + 左上角标题。
      ⚠ 只有**≥2 个章**时才画：没有章信息的书（老剧本/夹具）画出来就是"一个大框套住全图"，纯噪音。
      ⚠ 框比"片区矩形"大一圈（108/78/96 > 46/44/60），所以片区框一定落在章节框里面。 */
  const CH_PAD_X = 108, CH_PAD_TOP = 78, CH_PAD_BOT = 96;
  function buildChapterFrames(g) {
    const byCh = {};
    /* 用 `block`（所在**大区域**最早的章），不是节点自己的章 —— 与布局的分块口径**同一个**
       （详见 `data.js` 的 `tagChapterBlock`：否则框会互相穿插）。 */
    g.nodes.forEach(n => {
      const b = n.block != null ? n.block : n.chapter;
      if (b > 0) (byCh[b] = byCh[b] || []).push(n);
    });
    const keys = Object.keys(byCh).map(Number).sort((a, b) => a - b);
    if (keys.length < 2) return [];
    const boxes = keys.map(ch => {
      const arr = byCh[ch];
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      arr.forEach(n => {
        x1 = Math.min(x1, n.x - CH_PAD_X); x2 = Math.max(x2, n.x + CH_PAD_X);
        y1 = Math.min(y1, n.y - CH_PAD_TOP); y2 = Math.max(y2, n.y + CH_PAD_BOT);
      });
      return { ch: ch, n: arr.length, x1: x1, y1: y1, x2: x2, y2: y2 };
    });
    /* 2026-10-19 v2：布局可能选了"不分块"（分块会制造交叉，见 data.js 的章块取舍）——
       这时章节在地图上互相穿插，硬画框就是一坨互相压住的矩形。⇒ 先验框两两不相交，
       有相交就整批不画（章信息仍在节点与侧栏上，不丢）。 */
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const A = boxes[i], B = boxes[j];
        if (Math.min(A.x2, B.x2) - Math.max(A.x1, B.x1) > 0 && Math.min(A.y2, B.y2) - Math.max(A.y1, B.y1) > 0) return [];
      }
    }
    return boxes.map(b => {
      const t = chapterTitle(b.ch);
      return '<rect class="rm-chap" x="' + b.x1.toFixed(1) + '" y="' + b.y1.toFixed(1) + '" width="' + (b.x2 - b.x1).toFixed(1) +
        '" height="' + (b.y2 - b.y1).toFixed(1) + '" rx="54" data-chapter="' + b.ch + '"></rect>' +
        '<text class="rm-chap-name" x="' + (b.x1 + 6).toFixed(1) + '" y="' + (b.y1 - 16).toFixed(1) + '">第 ' + b.ch + ' 章' +
        (t ? ' · ' + esc(t) : '') + ' <tspan class="rm-chap-n">· ' + b.n + ' 处</tspan></text>';
    });
  }
  function buildHulls(g) {
    const box = $('rmHulls');
    if (!box) return;
    const byCl = {};
    g.nodes.forEach(n => { (byCl[n.cluster] = byCl[n.cluster] || []).push(n); });
    const parts = buildChapterFrames(g);          // 章节框在最底层（片区框画在它上面）
    Object.keys(byCl).forEach(cid => {
      const arr = byCl[cid];
      if (arr.length < 2) return;                       // 没有子区域 ⇒ 不画
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      arr.forEach(n => {
        x1 = Math.min(x1, n.x - HULL_PAD_X); x2 = Math.max(x2, n.x + HULL_PAD_X);
        y1 = Math.min(y1, n.y - HULL_PAD_TOP); y2 = Math.max(y2, n.y + HULL_PAD_BOT);
      });
      const root = arr.find(n => n.id === cid) || (g.parent && g.parent.id === cid ? g.parent : arr[0]);
      parts.push('<rect class="rm-hull" x="' + x1.toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + (x2 - x1).toFixed(1) +
        '" height="' + (y2 - y1).toFixed(1) + '" rx="36"></rect>' +
        '<text class="rm-hull-name" x="' + (x1 + 2).toFixed(1) + '" y="' + (y1 - 12).toFixed(1) + '">' +
        esc(root.name || cid) + ' <tspan class="rm-hull-n">· ' + arr.length + '</tspan></text>');
    });
    box.innerHTML = parts.join('');
  }

  /** 抵达消耗的显示换算（与 `OD.TRAVEL_COST.UNITS` 同一把尺子：3 权重 ≈ 1 回合） */
  const turnsOf = w => Math.max(1, Math.ceil((w || 6) / (OD.TRAVEL_COST ? OD.TRAVEL_COST.UNITS : 3)));
  /** 连线中点：用 `<path>.getPointAtLength(len/2)`（真实浏览器有；DOM 桩里回退到首尾中点）
      ⚠ 2026-09-25 加防线：**某些浏览器/状态下对尚未参与渲染（`getTotalLength()` 为 0 或抛错）的
      SVG 路径取长度会抛异常**，而这里在 `buildEdges` 的循环里 ⇒ 一旦抛出，后面 `buildNodes/buildPlayer`
      全不执行 —— 症状是"**区域图上面什么都没有**"（超难归因）。所以取值整段 try 住并回退。 */
  function midOf(p, A, B) {
    try {
      if (p && typeof p.getTotalLength === 'function' && typeof p.getPointAtLength === 'function') {
        const L = p.getTotalLength();
        if (L > 0) { const q = p.getPointAtLength(L / 2); return { x: q.x, y: q.y }; }
      }
    } catch (e) { /* 桩/异常/未渲染：回退到几何中点 */ }
    return { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
  }

  /** 2026-09-28 `gr165` 用户第 2 项：某个区域 id 在**这一层**上的落点。
      · 画出来了 ⇒ 用它自己的坐标；
      · 没画出来（世界层的子区域）⇒ 用它**片区根**的坐标（世界层画的就是大区域）；
      · 连片区根都没画（本地层**不画父节点**，而"玩家 → 兄弟区域"的路线几乎都要经过父节点）
        ⇒ 直接用片区根在**全图**里的坐标当**途经点**——否则本地层里这段路一段都画不出来。 */
  function layerPointOf(g, full, id) {
    const n = g.nodes.find(x => x.id === id);
    if (n) return { id: id, x: n.x, y: n.y };
    const c = clusterOfId(full, id);
    const m = g.nodes.find(x => x.id === c);
    if (m) return { id: c, x: m.x, y: m.y };
    /* 2026-10-19 v2：层图各自布局 ⇒ full 坐标和层坐标**不是同一个坐标系**，绝不能混用。
       查不到就跳过（这条路这一层画不出来，宁可不画）。 */
    return null;
  }
  /** 把"**全图**上的路线"投影到当前这一层：返回 `{ wp: [途经点…], keys: {边键:1} }`。
      ⚠ 为什么高亮画的是**折线**（`rm-route`）而不是"给匹配上的边加个类"：
      世界层只画大区域（子区域的段要归并到片区根）、本地层根本不画父节点
      ⇒ 按"边"匹配常常一段都点不亮。`keys` 只给**行进动画**用（它要点亮正在走的那几条边）。 */
  function routeOnLayer(plan, g, full) {
    const out = { wp: [], keys: {} };
    if (!plan || !plan.ok || !g || !full) return out;
    const drawn = {};
    g.edges.forEach(e => { drawn[edgeKey(e.a, e.b)] = 1; });
    /* ⚠ `gr181` 真机：「子区域之间的连线怎么有折线（好像是都连到一个空的地方又连过去了）」——
       本地层**不画父节点**，而「我 → 兄弟区域」的路线按 `from` 链**几乎都要经过父节点**；
       `layerPointOf` 会把没画出来的节点投影成「它在全图里的坐标」当途经点 ⇒ 那条青色折线
       **扎向片区正中央（一个空点）再折回来**。
       ⇒ 只保留**这一层真的画出来**的点：世界层里「子区域 → 片区根」的投影仍然保留（那片区的节点确实画着），
       中间那些没画出来的（本地层的父节点）一律跳过，两端**直连**。
       （取舍：这条线不再代表「真的要经过父节点」，但总好过画一条扎向空点的折线。） */
    const inLayer = id => g.nodes.some(x => x.id === id);
    (plan.nodes || []).forEach(id => {
      const p = layerPointOf(g, full, id);
      if (!p || !inLayer(p.id)) return;
      if (out.wp.length && out.wp[out.wp.length - 1].id === p.id) return;
      out.wp.push(p);
    });
    for (let i = 0; i + 1 < out.wp.length; i++) {
      const kk = edgeKey(out.wp[i].id, out.wp[i + 1].id);
      if (drawn[kk]) out.keys[kk] = 1;
    }
    return out;
  }
  /** 悬停某节点 ⇒ 算"玩家当前区域 → 它"的**最快路线**（规则唯一真源 = `OD.regionPlan`：
      锁定区域不可途经、权重取 `region.distance`，与弹窗里那句"将消耗 N 回合"是同一份计划）。
      ⚠ 玩家当前所在点在这一层**没有落点**时（在别的片区、却切进这个片区看）⇒ 整条不高亮：
      宁可不画，也不画一条"从半路开始"的假路线。 */
  function routeOf(s, g, full, toId) {
    if (!s || !g || !full || !toId || toId === s.regionId) return { wp: [], keys: {} };
    const has = id => g.nodes.some(x => x.id === id);
    if (!has(s.regionId) && !has(clusterOfId(full, s.regionId))) return { wp: [], keys: {} };
    const r = routeOnLayer(planOf(full, s, toId), g, full);
    /* 投影后只剩一个点 = "目标就是代表我的那个点"（世界层里悬停自己所在的大区域）⇒ 不高亮
       —— 正是用户的口径「**除了玩家当前所在节点外**」。 */
    return r.wp.length > 1 ? r : { wp: [], keys: {} };
  }
  function buildEdges(g) {
    const box = $('rmEdges');
    if (!box) return {};
    const byId = {};
    g.nodes.forEach(n => { byId[n.id] = n; });
    const out = {};
    /* ---- 2026-09-25 `gr110`：跨大区域的连线**默认整条不画**（用户第二张截图：
       「节点还是像天上的星星一样乱排」——他指的就是这些**横穿整幅图的长线**）----
       实测真书：簇内连线 34 条、长度 92–123px；跨簇 19 条、长度 **457–2000px**，其中 14 条 > 600px。
       所以"乱"的不是节点位置，是那 19 条"激光束"。规则（渐进披露，三层）：
         · **同一大区域内部**的线：照画（短、贴着父区域 = 这个片区的路网）；
         · **跨大区域**的线：**默认不画**。只在三种情况下出现——
             ① 鼠标悬停某节点（只看"它自己"通向外面哪几条）
             ② **玩家当前所在区域**的跨区道路（"我这儿能去哪"是玩的时候最常问的）
             ③ 点 `⇄` 全部画出来（一对大区域之间 ≥3 条才收成一束，否则逐条画）
         · 没有层级数据的书（每个点自成簇）：**没有可收的东西 ⇒ 全部照画**，否则会画成空白图。 */
    const clusterOf = id => ((byId[id] && byId[id].cluster) || id);
    const seenCl = {};
    g.nodes.forEach(n => { seenCl[n.cluster] = 1; });
    const hasHier = Object.keys(seenCl).length < g.nodes.length;   // 有没有"大区域/子区域"这回事
    const near = [], farByPair = {}, far = [];
    g.edges.forEach(e => {
      const A = byId[e.a], B = byId[e.b];
      if (!A || !B) return;
      const ca = clusterOf(e.a), cb = clusterOf(e.b);
      if (!hasHier || ca === cb) { near.push(e); return; }
      const k = ca < cb ? ca + '|' + cb : cb + '|' + ca;
      (farByPair[k] = farByPair[k] || []).push(e);
      far.push(e);
    });
    const drawList = near.slice();
    const curS = OD.session.get() || {};
    const focus = {};
    if (edgeFocus) focus[edgeFocus] = 1;
    if (curS.regionId && byId[curS.regionId]) focus[curS.regionId] = 1;
    if (showAllCross) {
      Object.keys(farByPair).forEach(k => {
        const arr = farByPair[k];
        if (arr.length <= 2) { arr.forEach(e => drawList.push(Object.assign({ detail: true }, e))); return; }
        let best = arr[0];
        arr.forEach(e => { if (e.w < best.w) best = e; });
        drawList.push({ agg: true, kind: best.kind, a: clusterOf(best.a), b: clusterOf(best.b), w: best.w, n: arr.length });
      });
    } else {
      far.forEach(e => { if (focus[e.a] || focus[e.b]) drawList.push(Object.assign({ detail: true }, e)); });
    }
    let eh = drawList.map(e => {
      const A = byId[e.a], B = byId[e.b];
      if (!A || !B) return '';
      // 交替方向的弧线（照参考页）：避免多条边叠在一条直线上
      const dx = B.x - A.x, dy = B.y - A.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len;
      const dir = (OD.hash32(edgeKey(e.a, e.b)) % 2 === 0) ? 1 : -1;
      const off = dir * Math.min(len * 0.14, e.agg ? 90 : 46);
      const cx = (A.x + B.x) / 2 + nx * off, cy = (A.y + B.y) / 2 + ny * off;
      const k = edgeKey(e.a, e.b);
      const cls = 'rm-edge' + (e.kind === 'link' ? ' link' : '') + (e.agg ? ' agg' : '') +
        (e.detail ? ' far-detail' : '') + (focus[e.a] || focus[e.b] ? ' lit' : '');
      return '<path class="' + cls + '" d="M ' + A.x + ' ' + A.y + ' Q ' + cx + ' ' + cy + ' ' + B.x + ' ' + B.y +
        '" data-edge="' + esc(k) + '" data-agg="' + (e.agg ? '1' : '') + '" data-mid="' + Math.round((A.x + B.x) / 2) + ',' + Math.round((A.y + B.y) / 2) + '"></path>';
    }).join('');
    /* 2026-09-28 `gr165` 用户第 2 项：悬停某节点 ⇒ 把"玩家 → 它"的**最快路线**画成一条青色流动折线
       （`.rm-route`）。画在 `#rmEdges` 里 ⇒ 跟着世界一起拖动/缩放；节点画在它后面（上面）⇒ 不盖字。 */
    /* 2026-10-19 v2：数据里"没有任何 from/links"的节点（全图孤立）必须**看得见**：
       画一条红色告警虚线连到最近节点，绝不静默。它不进 edges（不影响行程/解锁）。 */
    if (g.ghostEdges && g.ghostEdges.length) {
      eh += g.ghostEdges.map(e => {
        const A = byId[e.a], B = byId[e.b];
        if (!A || !B) return '';
        return '<path class="rm-edge ghost" d="M ' + A.x + ' ' + A.y + ' L ' + B.x + ' ' + B.y + '" data-ghost="' + esc(e.a) + '"><title>未接线：这个地点没有任何 from/links</title></path>';
      }).join('');
    }
    if (routeWp.length > 1) {
      eh += '<path class="rm-route" d="' +
        routeWp.map((p, i) => (i ? 'L ' : 'M ') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join(' ') +
        '" data-route="' + esc(routeWp.map(p => p.id).join(' ')) + '"></path>';
    }
    /* 2026-10-21 用户：「所有节点连线汇聚到同一个点……纯多余」——
       不再画「子区域 → 片区中心那个看不见的点」。只经片区内最热闹的地点（spine）相连的地方，
       画一条**淡虚线**连到那个**真实地点**（两端都是有名字、可点的节点），并注明"经片区中心绕"。
       这样每一层的图都是一棵树/一张网，而不是一把伞。 */
    if (layer === 'local' && g.anchorEdges && g.anchorEdges.length) {
      const label = (g.parent && g.parent.name) || '片区中心';
      g.anchorEdges.forEach(e => {
        const A = byId[e.a], B = byId[e.b];
        if (!A || !B) return;
        eh += '<path class="rm-edge anchor" d="M ' + A.x.toFixed(1) + ' ' + A.y.toFixed(1) +
          ' L ' + B.x.toFixed(1) + ' ' + B.y.toFixed(1) +
          '"><title>经「' + esc(label) + '」相连（本片区内的迁回路线）</title></path>';
      });
    }
    box.innerHTML = eh;
    box.querySelectorAll('[data-edge]').forEach(p => { out[p.dataset.edge] = p; });
    /* 2026-09-25 用户第 2 项「为节点的连线加上消耗的时间」：**每条线中点标一个回合数**
       （3 权重 ≈ 1 回合，与 `OD.TRAVEL_COST.UNITS` 同一把尺子）。
       画在 `#rmEdges` 里 ⇒ 跟着世界一起拖动/缩放（不用单独同步坐标）。
       ⚠ 2026-09-25 `gr112`（用户：「优化一下……显得很乱」）：**徽章降噪**——真书簇内 34 条边里
       24 条权重都是 3（都标"1"）⇒ 一团一模一样的"1"等于没有信息、只剩噪声。
       规则：同一个大区域里**最常见的那种消耗**不再逐条标（"这片区里走动都是一个回合"是常识），
       只有"和兄弟不一样"的那几条（更远的地点）才标；**悬停节点**或点 `⇄` 时全部照标（用户主动要看）。
       ⚠ 聚合线只标"这对大区域之间最省的回合数"；悬停/当前区域临时铺开的明细线本来就不标。 */
    const badgeStat = {};
    near.forEach(e => {
      const c = hasHier ? clusterOf(e.a) : '_all';
      const m = badgeStat[c] || (badgeStat[c] = { n: 0, w: {} });
      m.n++; m.w[e.w] = (m.w[e.w] || 0) + 1;
    });
    const modeOfCl = c => {
      const m = badgeStat[c];
      if (!m) return null;
      let best = null, bw = -1;
      Object.keys(m.w).forEach(w => { if (m.w[w] > bw) { bw = m.w[w]; best = Number(w); } });
      return best;
    };
    const labels = [];
    drawList.forEach(e => {
      /* 悬停/当前区域临时铺开的那几条**不标徽章**（一标就盖住邻居）；
         `⇄` 全显是用户主动要看的 ⇒ 照标。 */
      if (e.detail && !showAllCross) return;
      const A = byId[e.a], B = byId[e.b];
      if (!A || !B) return;
      const edgeLit = !!(edgeFocus && (e.a === edgeFocus || e.b === edgeFocus));
      if (!e.agg && !edgeLit) {
        const c = hasHier ? clusterOf(e.a) : '_all';
        const m = badgeStat[c];
        if (m && m.n >= 4 && e.w === modeOfCl(c)) return;   // 兄弟边里的"常见消耗"⇒ 不标
      }
      const p = out[edgeKey(e.a, e.b)];
      const m2 = midOf(p, A, B);
      const t = turnsOf(e.w);
      labels.push('<g class="rm-ew' + (e.agg ? ' agg' : '') + '"><circle cx="' + m2.x.toFixed(1) + '" cy="' + m2.y.toFixed(1) + '" r="11"></circle>' +
        '<text x="' + m2.x.toFixed(1) + '" y="' + (m2.y + 4).toFixed(1) + '">' + t + '</text></g>');
    });
    const lab = $('rmEdgeLabels');
    if (lab) lab.innerHTML = labels.join('');
    return out;
  }

  function buildNodes(g, edgeEls, full) {
    const box = $('rmNodes');
    if (!box) return;
    const byId = {};
    g.nodes.forEach(n => { byId[n.id] = n; });
    const adj = {};
    g.nodes.forEach(n => { adj[n.id] = []; });
    g.edges.forEach(e => { if (adj[e.a] && adj[e.b]) { adj[e.a].push(e.b); adj[e.b].push(e.a); } });
    /* 2026-10-19 v2：标签避让 —— 默认挂下方；正下方 58px 内已经有邻居就翻到上方
       （新布局的链式节点经常挨得近，固定下方会压住下面那个点的名字）。 */
    const labelDy = n => {
      const R0 = (layer === 'world') ? 30 : 24;
      const R = n.hub ? R0 + 4 : R0;
      const below = !g.nodes.some(m => m !== n && Math.abs(m.x - n.x) < 54 && (m.y - n.y) > 0 && (m.y - n.y) < 58);
      return below ? (R + 15) : -(R + 7);
    };
    /* 2026-10-20 用户第 6 条：父区域**彻底不画**（连铭牌都不要）；本地层只剩子区域节点。
       只经父区域相连的子区域由 `buildEdges` 的 anchorEdges 淡虚线表示「经片区中心绕」，不造假节点、也不汇聚到一个看不见的点（2026-10-21）。 */
    box.innerHTML = g.nodes.filter(n => !n.hub).map(n => {
      const st = (n.current ? ' current' : '') + (n.visited ? ' visited' : '') + (n.unlocked ? '' : ' locked');
      /* 2026-09-26 第 2 项：**两层不再挤在一个画布** ⇒ 每层都能画大一点（冻结文档 §5）：
         世界层 r=30（12 个大区域，字 18px）；本地层 r=24（一片区 ≤16 个子区域，字 15px）。 */
      const R = (layer === 'world') ? 30 : 24;
      const icon = n.unlocked ? (layer === 'world' ? '🌍' : '🗺') : '🔒';
      const sub = (layer === 'world' && n.childCount)
        ? '<text class="rm-sub" y="' + (R + 30) + '">子 ' + n.childCount + ' · NPC ' + (n.npcCount || 0) + '</text>'
        : '';
      return '<g class="rm-node' + st + '" data-id="' + esc(n.id) + '" transform="translate(' + n.x + ',' + n.y + ')" ' +
        'style="--c:' + n.color + '">' +
        '<circle class="rm-halo" r="' + Math.round(R * 1.9) + '"></circle>' +
        '<circle class="rm-base" r="' + R + '"></circle>' +
        '<circle class="rm-ring" r="' + (R - 1) + '"></circle>' +
        '<circle class="rm-core" r="' + Math.round(R * 0.62) + '"></circle>' +
        '<text class="rm-icon" y="1">' + icon + '</text>' +
        '<text class="rm-label" y="' + labelDy(n) + '">' + esc(n.name) + '</text>' + sub +
        '</g>';
    }).join('');
    box.querySelectorAll('.rm-node').forEach(el => {
      const id = el.dataset.id;
      /* 2026-10-19：弹窗里任何异常都不许"静默无反应"——至少给一句人话（真机排查用）。 */
      el.onclick = e => {
        e.stopPropagation();
        if (suppressClick) return;
        try { openPopup(id); }
        catch (err) { OD.ui.toast('这个区域打不开：' + (err && err.message || err), 'warn'); }
      };
      el.onmouseenter = () => {
        (adj[id] || []).forEach(o => { const p = edgeEls[edgeKey(id, o)]; if (p) p.classList.add('lit'); });
        /* 悬停 = ① 临时把这个节点的**跨区连线明细**铺开（默认收成一束，见 buildEdges）；
                  ② 高亮"玩家 → 它"的**最快路线**（2026-09-28 `gr165` 用户第 2 项；
                     悬停当前所在节点 ⇒ 空 ⇒ 不高亮，正是用户要的口径）。
           ⚠ 重画时必须**带着这两件状态**一起重画（`buildEdges` 每次都重建 DOM）。 */
        edgeFocus = id;
        routeWp = routeOf(OD.session.get(), g, full, id).wp;
        buildEdges(g);
      };
      el.onmouseleave = () => {
        (adj[id] || []).forEach(o => { const p = edgeEls[edgeKey(id, o)]; if (p && !p.classList.contains('active')) p.classList.remove('lit'); });
        if (edgeFocus === id) edgeFocus = '';
        routeWp = [];
        buildEdges(g);
      };
    });
    const stage = $('rmStage');
    if (stage) stage.onclick = e => {
      if (suppressClick) return;   // 刚拖完/刚滚轮 → 不当成"点空白关弹窗"
      if (!e.target.closest('.rm-node') && !e.target.closest('.rm-popup') && !e.target.closest('.rm-zoomtools')) closePopup();
    };
  }

  function buildPlayer(g, regionId) {
    const box = $('rmPlayer');
    if (!box) return;
    const n = g.nodes.find(x => x.id === regionId);
    if (!n) { box.innerHTML = ''; return; }
    /* 2026-09-25 用户：「玩家在哪里的标识还是不够清晰」——原来只有两圈**金色**细环 + 呼吸光晕，
       而金色正是节点配色之一（`town` 类型、4 级、部分等级档都是金色；码头区本身就是金色节点）
       ⇒ 标记淹在自己的环里。三件套**缺一不可**：
         ① **地图针**：靠**形状**识别，不吃颜色（地图上的通行惯例）；
         ② **白环**：全场唯一一个白环，压住"金撞金"；
         ③ **「你在这里」文字牌**：缩小时形状也会变小，文字是最后的保险
            （缩太小反而糊 ⇒ `HERE_TAG_MIN_K` 以下自动收起，见 `applyHereVisibility`）。
       整组都挂在 `#rmPlayerMark` 里 ⇒ 行进动画时**针 + 牌 + 环一起走**（`movePlayer` 只改它的 transform）。
      ⚠ 2026-09-26 用户第 2 项：「**有挡住区域节点的情况**，但标记挺重要的」——两个毛病都出在这里：
        ① SVG 图形是**可点中的**：标记盖住谁，谁就点不动（pan 也从标记上拖不起来）；
        ② 针 + 牌**摞在节点正上方**，整组高 134px ⇒ 正上方 90~120px 处那个邻居节点被整块压住
           （子区域绕父区域成圈，正上方有邻居是常态）。
      ⇒ 修法：① CSS 给 `.rm-player` 整组 `pointer-events: none`（标记只是标识，不该抢点击）；
              ② 装饰缩到 **0.8**，且「你在这里」文字牌**挪到针头右侧**——占的高度 134px → 67px 左右，
                 横向只多出 ~88px（比"正上方那一条带子"安全得多：邻居离得最近的也在 92px 开外）。
      标记本身照旧是**三件套**（白环 + 红针 + 文字牌），可见性一点没减。 */
    box.innerHTML = '<g class="rm-player" id="rmPlayerMark">' +
      '<circle class="rm-pring" r="28"></circle><circle class="rm-pglow" r="26"></circle>' +
      '<g class="rm-heredec" transform="scale(0.8)">' +
        '<g class="rm-herepin">' +
          '<ellipse class="shadow" cx="0" cy="5" rx="19" ry="6.5"></ellipse>' +
          '<path class="pin" d="M0,-24 C -13,-42 -22,-50 -22,-62 A22,22 0 1 1 22,-62 C 22,-50 13,-42 0,-24 Z"></path>' +
          '<circle class="dot" cx="0" cy="-62" r="8.5"></circle>' +
        '</g>' +
        '<g class="rm-heretag">' +
          '<line x1="10" y1="-62" x2="26" y2="-72"></line>' +
          '<rect x="26" y="-84" width="86" height="24" rx="12"></rect>' +
          '<text x="69" y="-67">你在这里</text>' +
        '</g>' +
      '</g>' +
      '</g>';
    movePlayer(n.x, n.y, 0);
    applyHereVisibility();
  }
  /** 「你在这里」文字牌的显隐阈值：缩到比这更小就收起（那时字已经糊了，留着只是噪点）。
      测试缝 `_hereTagVisible()` 读的就是这个判据。 */
  const HERE_TAG_MIN_K = 0.55;
  function applyHereVisibility() {
    const stage = $('rmStage');
    if (stage) stage.classList.toggle('zoom-far', vw.k < HERE_TAG_MIN_K);
  }

  /** 玩家标记：走 CSS transform（SVG 元素的 `transform` **属性**改不了过渡，照参考页用 style） */
  function movePlayer(x, y, dur) {
    const el = $('rmPlayerMark');
    if (!el) return;
    el.style.transition = dur ? ('transform ' + dur + 'ms cubic-bezier(.45,.05,.3,1)') : 'none';
    el.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
  }

  /** 客机判定（与 game.js 的 mpIsGuest 同判据；这里只用来决定"动画后要不要回弹"） */
  function isGuest() {
    return !!(OD.net && OD.net.connected && OD.net.roomId && OD.net.me && !OD.net.isHost());
  }

  function burst(x, y) {
    if (!fxOn()) return;
    const box = $('rmFx');
    if (!box) return;
    for (let i = 0; i < 3; i++) {
      const c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', 22);
      c.setAttribute('class', 'rm-burst');
      c.style.animationDelay = (i * 95) + 'ms';
      box.appendChild(c);
      setTimeout(() => { if (c.parentNode) c.parentNode.removeChild(c); }, 1400);
    }
  }

  /* ---------------- 侧栏 ---------------- */
  function buildSide(s, g) {
    const kindName = n => { const k = OD.regionKindOf(n.kind); return k ? k.name : '未指定类型'; };
    const cur = g.nodes.find(n => n.id === s.regionId) || g.nodes.find(n => n.current);
    if ($('rmCurName')) $('rmCurName').innerHTML = cur
      ? '<span class="rm-ic">' + (cur.unlocked ? '📍' : '🔒') + '</span>' + esc(cur.name)
      : '—';
    if ($('rmCurMeta')) $('rmCurMeta').textContent = cur
      ? kindName(cur) + ' · 区域等级 Lv' + cur.level + (cur.npcs ? ' · NPC ' + cur.npcs + ' 人' : '') +
        (cur.shops ? ' · 商店 ' + cur.shops : '')
      : '—';
    if ($('rmCurDesc')) $('rmCurDesc').textContent = cur ? (cur.desc || '（无描述）') : '—';
    // 出口 = 所有已解锁且非当前的区域（**保留现状可达语义**，见文件头）
    /* 2026-10-19 v2：本地层画出了片区中心（hub），但它不是"出口"——不进侧栏标签。 */
    const exits = g.nodes.filter(n => n.unlocked && n.id !== s.regionId && !n.hub);
    /* 出口标签（2026-09-26 用户第 3 项：**点名字 = 在地图上定位**，不再直接把队伍挪过去。
       ⚠ 落点仍按"所有已解锁且非当前的区域"，可达语义一个字没改，改的只是"点下去发生什么"。
       ---- 2026-09-26 用户第 8 项：**按大区域分层展示**（几十个标签平铺看不清）----
       按 `cluster` 分组：组头 = 大区域（有子区域时点它 = 进入该片区的本地层；没有子区域时点它 = 定位它），
       组内 = 它的子区域标签。`g` 是**全图**（render 传的是 full）⇒ 两层都能看到完整分组。 */
    const groups = {}, order = [];
    exits.forEach(n => {
      const c = n.cluster || n.id;
      if (!groups[c]) { groups[c] = []; order.push(c); }
      groups[c].push(n);
    });
    const nameOfId = id => ((g.nodes.find(x => x.id === id) || {}).name || id);
    if ($('rmCurExits')) {
      if (!exits.length) $('rmCurExits').innerHTML = '<span class="rm-noexit">尚无其它已解锁区域</span>';
      else $('rmCurExits').innerHTML = order.map(c => {
        const arr = groups[c];
        const self = arr.find(x => x.id === c) || null;
        const kids = arr.filter(x => x.id !== c);
        const headName = self ? self.name : nameOfId(c);
        const headColor = (self && self.color) || (kids[0] && kids[0].color) || '';
        const headAttr = kids.length ? ('data-nav="' + esc(c) + '"') : ('data-focus="' + esc(c) + '"');
        return '<div class="rm-navgrp">' +
          '<div class="rm-navhead" ' + headAttr + ' style="--c:' + headColor + '" title="' +
            (kids.length ? '进入这个片区（看它的子区域）' : '点一下把地图视角移到它') + '">' +
            esc(headName) + (kids.length ? '<span class="rm-navn">' + kids.length + ' 处</span>' : '') + '</div>' +
          '<div class="rm-navchips">' + (kids.length
            ? kids.map(n => '<span class="rm-chip" data-focus="' + esc(n.id) + '" title="点一下把地图视角移到它（不会移动队伍）" style="--c:' + n.color + '">' + esc(n.name) + '</span>').join('')
            : '<span class="rm-noexit">（暂无已解锁子区域）</span>') + '</div></div>';
      }).join('');
    }
    $('rmCurExits') && $('rmCurExits').querySelectorAll('[data-focus]').forEach(el => {
      el.onclick = () => centerOn(el.dataset.focus);
    });
    $('rmCurExits') && $('rmCurExits').querySelectorAll('[data-nav]').forEach(el => {
      el.onclick = () => enterCluster(el.dataset.nav);
    });
    const un = g.nodes.filter(n => n.unlocked || n.visited).length;
    if ($('rmBar')) $('rmBar').style.width = (g.progress.total ? (un / g.progress.total * 100) : 0) + '%';
    if ($('rmPText')) $('rmPText').textContent = '已解锁 ' + un + ' / ' + g.progress.total + ' 个区域' +
      (g.progress.visited ? '（到访过 ' + g.progress.visited + '）' : '');
    if ($('rmLegend')) {
      const used = {};
      g.nodes.forEach(n => { const k = OD.regionKindOf(n.kind); const key = k ? k.id : '_lv'; used[key] = k ? k.name : '按等级取色'; });
      $('rmLegend').innerHTML = Object.keys(used).map(k =>
        '<span class="rm-lg"><i style="background:' + (k === '_lv' ? 'var(--text-dim)' : OD.regionKindOf(k).color) + '"></i>' + esc(used[k]) + '</span>').join('');
    }
    // 节点点击的"前往"按钮在弹窗里；这里再绑一次画布上的 busy 态
    $('rmNodes') && $('rmNodes').classList.toggle('busy', traveling);
    /* 「当前所在」卡片：点一下把镜头移回我在这里（`focusCurrent` 与 🎯 同一个动作） */
    const curCard = $('rmCurCard');
    if (curCard) curCard.onclick = () => focusCurrent();
  }

  /** **世界层左侧的剧情/人物卡**（2026-09-26 用户第 2 项追加：「章节与剧情、npc 信息，我希望展示在
      '世界版图'这一侧」）。口径：**只读、只展示，不改任何状态**——
        · 本章线索：当前章的线索词条（`chapters` 含本章；没写章节的老书一律算本章），✔ = 已获得；
        · 本片区人物：当前**片区**（根 + 它的子区域）里登记过的人物（`npc.region` 归属）。 */
  function buildWorldCards(s, full) {
    const card = $('rmWorldCard');
    if (!card) return;
    const on = (layer === 'world' && !!localRoot);
    card.style.display = on ? '' : 'none';
    if (!on) return;
    try {
      const book = (OD.store && OD.store.findBook) ? OD.store.findBook(s.worldbook || s.script) : null;
      const sc = book ? OD.scriptOfBook(book) : null;
      const ents = OD.allEntries(s, sc, OD.findWorldbook(s.worldbook));
      const atCh = OD.sessionChapter(s);
      const got = new Set(s.unlockedEntries || []);
      const mine = ents.filter(e => e && e.name)
        .filter(e => !(e.chapters && e.chapters.length) || e.chapters.indexOf(atCh) !== -1)
        .filter(e => e.type !== 'monster' && e.type !== 'region')
        .slice(0, 16);
      if ($('rmClueCh')) $('rmClueCh').textContent = '第 ' + atCh + ' 章';
      if ($('rmClues')) $('rmClues').innerHTML = mine.length
        ? mine.map(e => '<div class="rm-line' + (got.has(e.id) ? ' got' : '') + '">' +
            '<span class="rm-line-ic">' + (got.has(e.id) ? '✔' : '◻') + '</span>' + esc(e.name) + '</div>').join('')
        : '<div class="rm-noexit">本章没有挂在本片区的线索词条</div>';
      const ids = {};
      full.nodes.forEach(n => { if ((n.cluster || n.id) === localRoot) ids[n.id] = 1; });
      const camp = OD.store.findCampaign(s.campaignId);
      const ppl = OD.allNpcs(s, camp).filter(n => n && n.region && ids[n.region]);
      if ($('rmNpcs')) {
        /* 2026-09-30 `gr197b`（用户真机）：「我看调查远在千里的 NPC 也会进合并请求队列，我建议整个节点这个
           NPC 面板不要提供调查按钮了，但是提供 NPC 列表，让玩家看得到有什么人，**但是不能调查**」——
           这张世界层卡列的是**整个片区**（根 + 所有子区域）的人，绝大多数玩家够不着；
           在这些地方开调查卡会往合并请求里塞事件（inspect）⇒ 改成**纯展示**。
           调查/交谈的唯一入口 = 右侧「交互」面板（它只列**当前所在区域**的人，`OD.npcsInRegion`）。 */
        $('rmNpcs').innerHTML = ppl.length
          ? ppl.slice(0, 18).map(n => {
              const r = full.nodes.find(x => x.id === n.region);
              return '<div class="rm-line">' + esc(n.name) +
                '<span class="rm-line-sub">' + esc((r && r.name) || '') + (n.role ? ' · ' + esc(n.role) : '') + '</span></div>';
            }).join('')
          : '<div class="rm-noexit">这个片区还没有登记人物</div>';
      }
    } catch (e) { /* 面板信息缺失不该影响地图（最坏情况就是这两块空着） */ }
  }

  function buildLog(s) {
    const box = $('rmLog');
    if (!box) return;
    let hot = [];
    try { hot = (OD.panelGame.getWorldLog() || {}).hot || []; } catch (e) { hot = []; }
    const rows = hot.filter(e => e && e.type === 'region').slice(-30).reverse();
    /* 2026-09-25 用户第 2 项：「真的前往后，记得冒险日志打印转移信息」——
       转移消耗（回合/补给/合并请求/途经点）写进 `logEvent('region', …, {cause})`，
       这里把它显示出来（老记录没有 cause 就只显示"抵达 X"）。 */
    box.innerHTML = rows.length
      ? rows.map(e => '<li' + (e.target === s.regionId ? ' class="hl"' : '') + '>第 ' + e.turn + ' 回合 · 抵达 <b>' +
          esc(e.targetName || e.target) + '</b>' +
          (e.cause ? '<span class="rm-lcause">' + esc(e.cause) + '</span>' : '') + '</li>').join('')
      : '<li class="rm-empty">还没有行程记录（切换区域后这里会累积）</li>';
  }

  /* ---------------- 前往确认（2026-09-25 用户：二级面板打开时**不要关掉区域连通图**） ----------------
     口径：**行程计划 = `OD.regionPlan`（唯一真源）**，本文件只负责"问一次、显示、带去执行"。
     · 直连（起终点相邻）⇒ 不问，直接走（消耗照样扣，"连线上的数字"就是这条线的权重）；
     · 非直连 ⇒ 弹**二级面板**列出"将要经过 / 回合 / 营地补给 / 合并请求"，确认后才走。
     ⚠ 2026-09-25 用户真机反馈②：「前往时需要花费多个回合的二级面板打开时**不要关闭区域联通图**」。
       根因：`OD.ui.openOverlay` / `OD.ui.confirmDlg` 都是**整块重写 `#overlayRoot`**
       （ui.js 是"单层弹层"设计，交易面板那边也踩过同一个坑）——图就挂在这个 root 里，
       于是弹确认面板 = 把图连 DOM 一起干掉（`isOpen()` 变假、view 状态还在但元素没了）。
       修法：二级面板改成**图自己的浮层**（`.rm-stage` 里的 `#rmTravel`，z-index 高于 svg），
       不再碰 `#overlayRoot`；面板里同时给出消耗明细与「出发 / 再想想」。
       顺带把原来"先 openOverlay 画明细、紧接着 confirmDlg 又把它盖掉"的真 bug 修了
       （旧代码里那张明细表**根本没机会被看见**）。 */
  function tradeRowsHtml(g, s, plan, cost, toId) {
    const byId = {};
    g.nodes.forEach(n => { byId[n.id] = n; });
    const nm = id => ((byId[id] || {}).name || id);
    const via = plan.byRegion.filter(id => id !== toId).map(nm);
    const have = cost.have != null ? cost.have : supplyHave(s);
    /* 2026-09-26 第 2 项：补给按**补给值**算，且只有**跨大区域**才吃；同一片区内移动不耗补给。 */
    const sup = cost.cheat
      ? '<span class="tc-line">🎒 营地补给 <b>不消耗</b><span class="tc-note">（作弊模式 cheat 1）</span></span>'
      : cost.suppliesNeed
        ? ('<span class="tc-line">🎒 营地补给 <b>' + cost.suppliesNeed + ' 值</b>' +
           '<span class="tc-note">（跨大区域 ' + cost.worldLegs + ' 段 × 40 值；背包有 ' + have + ' 值' +
           (cost.blocked ? '——<b style="color:var(--danger)">为 0，不能走</b>'
             : cost.shortfall ? '——不够，强行赶路全队损失体力' : '') + '）</span></span>')
        : '<span class="tc-line">🎒 营地补给 <b>不消耗</b><span class="tc-note">（同一片区内移动不吃补给）</span></span>';
    return '<div class="tc-wrap">' +
        '<div class="tc-row"><span class="tc-k">将要经过</span><span class="tc-v">' +
          (via.length ? via.map(v => '<span class="rm-chip">' + esc(v) + '</span>').join('<span class="tc-arrow">→</span>') : '（直连，不经过其它区域）') +
          '<span class="tc-arrow">→</span><span class="rm-chip on">' + esc(nm(toId)) + '</span></span></div>' +
        '<div class="tc-row"><span class="tc-k">需要消耗</span><span class="tc-v tc-cost">' +
          '<span class="tc-line">⏳ 回合 <b>×' + cost.turns + '</b><span class="tc-note">（本地段每点 1 回合；跨大区域每段 10 回合——持续效果一并计时）</span></span>' +
          sup +
          '<span class="tc-line">🔀 合并请求 <b>×' + cost.mergeCount + '</b><span class="tc-note">（走一次 = 换一次场景）</span></span>' +
        '</span></div>' +
        '<div class="tc-row"><span class="tc-k">路 线</span><span class="tc-v tc-note">' +
          plan.nodes.map(id => esc(nm(id))).join(' → ') + '</span></div>' +
      '</div>';
  }
  /** 打开图内二级面板；返回 `{ html, go, back }`（测试缝：DOM 桩不点按钮，直接调 `go()`）
      ⚠ 2026-09-26 第 2 项：**补给不足时「出发」按钮直接禁用**（用户拍板"不让走"，不是"照走但告警"）；
      `go()` 里也再拦一道（`_confirmTravel` 被测试/指令直接调用时不能绕过）。 */
  function confirmTravel(g, s, plan, cost, toId) {
    const byId = {};
    g.nodes.forEach(n => { byId[n.id] = n; });
    const nm = id => ((byId[id] || {}).name || id);
    const blocked = !!cost.blocked;
    const html = '<div class="rm-tcard">' +
      '<div class="rm-thead">🧭 确认前往「' + esc(nm(toId)) + '」<span class="suffix">途经 ' + plan.hops + ' 段' +
        (cost.worldLegs ? ' · 跨大区域 ' + cost.worldLegs + ' 段' : '') + '</span></div>' +
      tradeRowsHtml(g, s, plan, cost, toId) +
      (blocked
        ? '<div class="rm-tdesc" style="color:var(--danger)">⛔ ' + esc(cost.reason) + '——补给为 0，不能跨大区域出发（同一片区内的地方仍可走）。</div>'
        : (cost.shortfall
          ? '<div class="rm-tdesc" style="color:var(--danger)">⚠ 补给不够（还差 ' + cost.shortfall + ' 值）——出发会吃掉背包剩余补给，并让全队损失体力。仍要出发吗？</div>'
          : '<div class="rm-tdesc">将消耗 ' + cost.turns + ' 回合' +
            (cost.cheat ? '（作弊模式：不耗补给）' : cost.suppliesNeed ? '、营地补给 ' + cost.suppliesNeed + ' 值' : '（同一片区内，不耗补给）') +
            '、' + cost.mergeCount + ' 次合并请求。</div>')) +
      '<div class="rm-tbtns">' +
        '<button class="nav" id="rmTravelBack">再想想</button>' +
        '<button class="nav primary" id="rmTravelGo"' + (blocked ? ' disabled' : '') + '>出发</button>' +
      '</div></div>';
    const box = $('rmTravel');
    if (box) { box.innerHTML = html; box.classList.add('open'); }
    const api = {
      html: html,
      go: () => {
        if (blocked) { closeTravel(); if (OD.ui) OD.ui.toast('补给为 0，不能出发：' + cost.reason, 'warn'); return; }
        closeTravel(); travel(toId, plan, cost);
      },
      back: () => { closeTravel(); }
    };
    const goBtn = $('rmTravelGo'), backBtn = $('rmTravelBack');
    if (goBtn) goBtn.onclick = api.go;
    if (backBtn) backBtn.onclick = api.back;
    return api;
  }
  function closeTravel() {
    const box = $('rmTravel');
    if (box) { box.classList.remove('open'); box.innerHTML = ''; }
  }
  /** 算一次行程计划：起终点 + 锁定集合（未解锁区域**不可途经**） */
  function planOf(g, s, toId) {
    const byId = {};
    g.nodes.forEach(n => { byId[n.id] = n; });
    const lockedIdSet = new Set(g.nodes.filter(n => !n.unlocked).map(n => n.id));
    return OD.regionPlan({ from: s.regionId, to: toId, edges: g.edges, regionById: byId, lockedIdSet: lockedIdSet });
  }
  /** 队伍**补给值**总值（2026-09-26 第 2 项：补给改用"补给值"口径，与长休同一把尺子）。
      ⚠ 旧实现数的是 `s.party[].inventory` 里的 `camp-supplies` **件数**，而真正的背包是
      **会话级 `s.inventory`**（建团塞 4 件 = 160 值）⇒ 旧实现基本永远数到 0（"扣到 0 为止、不阻断"）。
      唯一真源 = `OD.supplyTotal`（data.js）；拿不到就返回 0（老测试桩/异常环境不炸）。 */
  function supplyHave(s) {
    try { return (OD.supplyTotal ? OD.supplyTotal(s) : 0) || 0; } catch (e) { return 0; }
  }
  /** 消耗预览（**与真正执行时同一套参数**：同一份 plan、同一个"背包现有补给值"，
      确认面板与结算不会对不上 —— 2026-09-26 换成补给值口径）。 */
  function costPreview(plan, s) {
    return OD.travelCostOf(plan, { have: supplyHave(s), cheat: !!(s && s.cheatMode === 1) });   // 2026-09-26 用户第 2 项
  }
  /* ---------------- 节点弹窗 ---------------- */
  function adjacency(g) {
    const adj = {};
    g.nodes.forEach(n => { adj[n.id] = []; });
    g.edges.forEach(e => { if (adj[e.a] && adj[e.b]) { adj[e.a].push(e.b); adj[e.b].push(e.a); } });
    return adj;
  }

  /** 一行消耗摘要（弹窗里"还没前往"时先看要花多少）——`{ text, warn }`
      2026-09-26 第 2 项：本地段（同一大区域内）**不吃补给**，只有跨大区域才按 40 值/段算。 */
  function costLineOf(g, s, toId) {
    /* 2026-10-19：算路线失败**不能把弹窗一起带崩**（用户："节点不能查看和前往了"）。
       任何异常都降级成一行提示，弹窗照常打开。 */
    let plan;
    try { plan = planOf(g, s, toId); }
    catch (e) { return { text: '⚠ 路线算不出来（这个区域可能不在当前路网里）', warn: true }; }
    if (!plan.ok) return { text: '⚠ ' + plan.reason, warn: true };
    const cost = costPreview(plan, s);
    const bits = ['⏳ ' + cost.turns + ' 回合'];
    if (cost.mergeCount) bits.push('🔀 ' + cost.mergeCount + ' 次合并');
    if (cost.cheat) bits.push('🎒 作弊模式：不耗补给');
    else if (cost.suppliesNeed) bits.push('🎒 补给 ' + cost.suppliesNeed + ' 值' +
      (cost.blocked ? '（为 0，不能走）' : cost.shortfall ? '（不够，强行赶路会损失体力）' : ''));
    else if (cost.worldLegs === 0) bits.push('🎒 同片区，不耗补给');
    const via = plan.byRegion.filter(x => x !== toId);
    return {
      text: bits.join(' · ') + (via.length ? ' · 途经 ' + via.length + ' 地' : ''),
      warn: !!cost.blocked
    };
  }
  /** 补给不够时的**硬提示**（2026-09-26 用户拍板：跨大区域补给不足 ⇒ **不让走**，不是"照走但告警"） */
  function campWarnHtml(s) {
    const cheat = !!(s && s.cheatMode === 1);
    return '<div class="rm-campwarn">' + (cheat
      ? ('🎒 现有营地补给 <b>' + supplyHave(s) + '</b> 值 · <b>作弊模式开启：跨大区域移动不消耗补给</b>')
      : ('🎒 现有营地补给 <b>' + supplyHave(s) + '</b> 值（跨大区域每段要 40 值；同一片区内的移动不耗补给；' +
        '不够仍可强行赶路但全队损失体力，<b>为 0</b> 才不能跨区）。')) + '</div>';
  }

  function openPopup(id) {
    const d = graph();
    if (!d) return;
    const { s, g } = d;
    const box = $('rmPopup');
    const n = g.nodes.find(x => x.id === id);
    if (!box || !n) return;
    focused = id;
    const adj = adjacency(g)[id] || [];
    const isHere = id === s.regionId;
    const canGo = n.unlocked && !isHere;
    const kindName = (OD.regionKindOf(n.kind) || {}).name || '未指定类型';
    /* 2026-09-26 第 2 项：**世界层**上点一个大区域 ⇒ 可以直接「进入」看它的子区域（不关面板、不移动队伍）；
       本地层的面包屑则负责回世界层。这就是用户点名的"两个导航栏"的联动方式。 */
    const hasKids = (layer === 'world') && g.nodes.some(x => x.id !== id && (x.cluster || x.id) === id);
    const kidN = hasKids ? g.nodes.filter(x => x.id !== id && (x.cluster || x.id) === id).length : 0;
    const enterHtml = hasKids
      ? '<div class="rm-sub">下 级 区 域<span class="n">' + kidN + '</span></div><div class="rm-list">' +
        '<button class="rm-link" data-enter="' + esc(id) + '"><span class="rm-dot" style="--c:' + n.color + '"></span>' +
        '<span class="rm-lname">进入「' + esc(n.name) + '」</span><span class="rm-lgo">看下级区域 →</span></button></div>'
      : '';
    let body = '';
    if (isHere) {
      /* 2026-09-30 `gr197`（用户真机）：「点开当前所在区域，突然出现了一堆文本，似乎是可以抵达的地方，
         **但是不需要在这里展示**」——旧实现把**全部已解锁区域**逐条铺成按钮（他的档 **205 个**！）
         ⇒ 弹窗被撑成一大坨、排版全糊（转移区域后点当前区域同样如此）。
         地图本身就是「去哪儿」的选择器 ⇒ 这里只留一行摘要，**不再铺清单**。 */
      const unN = g.nodes.filter(x => x.unlocked && x.id !== id).length;
      const adjN = adj.filter(x => x.unlocked).length;
      body = campWarnHtml(s) +
        '<div class="rm-sub">可 以 去 哪<span class="n">' + unN + '</span></div>' +
        '<p class="rm-desc" style="margin-top:0">已解锁 ' + unN + ' 个区域（其中本区直连 ' + adjN +
        ' 个）。在图上点任意节点即可看到花费并前往——这里不再逐条铺清单。</p>';
    } else if (canGo) {
      /* 2026-09-25 用户第 1 条：点目标节点（**还没前往**）就要看到"去那儿要花多少" */
      const cl = costLineOf(g, s, id);
      body = campWarnHtml(s) +
        '<div class="rm-sub">去 这 里 要 花</div>' +
        '<div class="rm-costbox' + (cl.warn ? ' warn' : '') + '">' + esc(cl.text) + '</div>' +
        '<div class="rm-sub">操 作</div><div class="rm-list">' +
        linkRow(n, adj.indexOf(s.regionId) === -1 ? '需途经（本团规则允许直达已解锁区域）' : '', g) + '</div>';
    } else {
      /* `gr180` 用户 E2：「点开区域节点，没提示能释放」——锁着的节点以前只印一句「🔒 尚未解锁」，
         而规则层其实早就算好了 `canTry`（含"谁会这个法术／背包里有没有卷轴"）。这里把它显示出来：
         法术类的路**直接给按钮**（点了施放并开门），条件类的路（钥匙/击败/线索/强行突破）只列标签。
         ⚠ 门信息走 `OD.panelGame.gateInfoFor`（唯一真源在 game.js），这里**不复制解锁判据**。 */
      const gi = (OD.panelGame && OD.panelGame.gateInfoFor) ? OD.panelGame.gateInfoFor(id) : null;
      const ct = (gi && gi.canTry) || [];
      const spellWays = ct.filter(x => x.kind === 'spell');
      const otherWays = ct.filter(x => x.kind !== 'spell');
      body = '<div class="rm-sub">状 态</div><p class="rm-desc" style="margin-top:0">🔒 ' +
        esc(n.reason || '尚未解锁') + '</p>';
      if (ct.length) {
        body += '<div class="rm-sub">怎 么 开</div><div class="rm-list">' +
          spellWays.map(w => '<button class="rm-link" data-gcast="' + esc(id) + '" data-spell="' +
            esc(w.spell || '') + '"' + (w.usable ? '' : ' disabled style="opacity:.5"') +
            ' title="' + esc(w.label || '') + '">' +
            '<span class="rm-lname">' + (w.usable ? '🔓 ' : '🔒 ') +
              esc(w.label || ('需要「' + (w.spellName || w.spell) + '」')) + '</span>' +
            '<span class="rm-lgo">' + (w.usable ? '施放 →' : '现在做不到') + '</span></button>').join('') +
          otherWays.map(w => '<div class="rm-noexit" style="padding:6px 8px">· ' +
            esc(w.label || w.kind) + '</div>').join('') +
          '</div>';
      }
    }
    /* 「进入」放在**最上面**（世界层上这是最自然的下一步：先看看里面有什么，再决定去不去） */
    /* 2026-09-30 `gr196`（C4 重做，用户真机建议）：「本片区人物」原来只在**世界层左侧卡**上，
       而站在子区域里开局是**本地层** ⇒ 那张卡根本不显示（用户：「按钮直接没有」）。
       用户点名的新位置：**放进区域节点弹窗**——点开哪个区域就看哪个区域的人（按约定大区域节点不放 NPC，
       所以实际就是子区域）；行可点，直接开调查卡（`OD.panelGame.inspectNpc`，取不到就只读）。 */
    const npcList = (function () {
      try {
        const camp = OD.store.findCampaign(s.campaignId);
        /* 2026-10-19：走唯一真源 `npcsInRegion`（大区域归属的人算到默认抵达子区域；大区域节点本来就不放 NPC） */
        const list = OD.npcsInRegion ? OD.npcsInRegion(s, camp, id)
          : (OD.allNpcs(s, camp) || []).filter(x => x && x.region === id);
        return (list || []).slice(0, 20);
      } catch (e) { return []; }
    })();
    /* 2026-09-30 `gr197b`（用户真机）：这里**只列人、不给调查入口**——
       点开的可能是**远在千里**的区域，在那里开调查卡会往合并请求里塞 inspect 事件（用户实测到了）。
       调查/交谈的唯一入口 = 右侧「交互」面板（只列当前所在区域的人）。 */
    const npcHtml = npcList.length
      ? '<div class="rm-sub">本 区 人 物<span class="n">' + npcList.length + '</span></div>' +
        '<div class="rm-linebox">' + npcList.map(x => {
          const band = OD.attitudeBand ? OD.attitudeBand(x.attitude != null ? x.attitude : 50) : { label: '' };
          const st = x.status === 'dead' ? '☠ ' : x.status === 'down' ? '⚖ ' : '';
          return '<div class="rm-line">' + st + esc(x.name) +
            '<span class="rm-line-sub">' + (x.role ? esc(x.role) + ' · ' : '') + esc(band.label || '') + '</span></div>';
        }).join('') + '</div>' +
        '<p class="rm-desc" style="margin-top:6px">这里只是「谁在这一带」的名册——<b>不在场不能调查</b>；要调查/交谈请走到他们所在的区域，用右侧「交互」面板。</p>'
      : '';
    body = enterHtml + body + npcHtml;
    box.innerHTML =
      '<div class="rm-phead">' +
        '<div class="rm-picon" style="--c:' + n.color + '">' + (n.unlocked ? '🗺' : '🔒') + '</div>' +
        '<div class="rm-ptitle"><h3>' + esc(n.name) + '</h3><div class="rm-ptags">' +
          '<span class="rm-tag">' + esc(kindName) + '</span>' +
          '<span class="rm-tag">Lv' + n.level + '</span>' +
          (n.visited ? '<span class="rm-tag ok">已到访</span>' : '') +
        '</div></div>' +
        '<button class="rm-pclose" aria-label="关闭">×</button>' +
      '</div>' +
      (isHere ? '<div class="rm-here">◈ 你正在此处</div>' : '') +
      '<p class="rm-desc">' + esc(n.desc || '（无描述）') + '</p>' + body;
    box.classList.add('open');
    box.querySelectorAll('.rm-pclose').forEach(b => { b.onclick = () => closePopup(); });
    /* 弹窗里的两类按钮：`data-go` = 真移动（节点自己的「前往 →」）；`data-focus` = 只定位（可到达清单） */
    box.querySelectorAll('[data-go]').forEach(b => { b.onclick = () => travel(b.dataset.go); });
    box.querySelectorAll('[data-focus]').forEach(b => { b.onclick = () => centerOn(b.dataset.focus); });
    box.querySelectorAll('[data-enter]').forEach(b => { b.onclick = () => enterCluster(b.dataset.enter); });
    /* gr197b：这里**没有** [data-npcinspect] 绑定——地图侧的人物名册是纯展示（见上面 npcHtml 的注释），
       调查入口只在右侧「交互」面板（当前区域在场者）。 */
    /* gr180：锁着的节点上**直接施法开门**（敲击术/秘法锁…）——执行仍在游戏面板（唯一真源） */
    box.querySelectorAll('[data-gcast]').forEach(b => {
      b.onclick = () => {
        if (OD.panelGame && OD.panelGame.castGateSpell) OD.panelGame.castGateSpell(b.dataset.gcast, b.dataset.spell);
        openPopup(id);   // 门开了/失败都要把弹窗刷成新状态（不再复制一份判定）
      };
    });
    /* 2026-10-19：弹窗按**当前层**坐标定位（层图各自布局后，全图坐标是另一套，会飘到屏幕外）。 */
    const lnPopup = layerNodeOf(id);
    positionPopup(lnPopup || n);
    // 焦点高亮（照参考页的 focus/nbr 两态）
    $('rmNodes') && $('rmNodes').querySelectorAll('.rm-node').forEach(el => {
      el.classList.toggle('focus', el.dataset.id === id);
      el.classList.toggle('nbr', adj.indexOf(el.dataset.id) !== -1);
    });
  }

  /** 前往／定位 按钮的一行：`note` = 旧语义的备注（"需途经"）；`cost` = 该目标要花多少（第 1 条）；
      `act`（2026-09-26 用户第 3 项）：`'go'`（默认，真移动）| `'focus'`（**只把地图视角移过去**，
      队伍不动——"可到达"清单里的标签走这条）。 */
  function linkRow(n, note, g, cost, warn, act) {
    const focus = act === 'focus';
    return '<button class="rm-link" data-' + (focus ? 'focus' : 'go') + '="' + esc(n.id) + '"' +
      (focus ? ' title="点一下把地图视角移到它（不会移动队伍；要前往请点开那个节点）"' : '') + '>' +
      '<span class="rm-dot" style="--c:' + n.color + '"></span>' +
      '<span class="rm-lname">' + esc(n.name) +
        (cost ? '<span class="rm-lcost' + (warn ? ' warn' : '') + '">' + esc(cost) + '</span>' : '') + '</span>' +
      (note ? '<span class="rm-lnote">' + esc(note) + '</span>' : '') +
      '<span class="rm-lgo">' + (focus ? '在地图上定位 →' : '前往 →') + '</span></button>';
  }

  function positionPopup(n) {
    const box = $('rmPopup'), stage = $('rmStage');
    if (!box || !stage) return;
    const sw = stage.clientWidth || 900, sh = stage.clientHeight || 620;
    const w = box.offsetWidth || 300, h = box.offsetHeight || 240;
    /* 2026-09-25：节点现在住在**世界坐标系**里（可拖动/缩放）⇒ 定位必须走 `world2view`
       再折算成像素。原来假定 viewBox 恰好铺满舞台（`n.x/1000*sw`），加了平移缩放后会飘。 */
    const v = world2view(n.x, n.y);
    const px = (v.x / VPW) * sw, py = (v.y / VPH) * sh;
    let x = px + 44;
    if (x + w > sw - 14) x = px - 44 - w;
    if (x < 14) x = Math.max(14, Math.min(px - w / 2, sw - w - 14));
    let y = py - h / 2;
    y = Math.max(14, Math.min(y, sh - h - 14));
    box.style.left = x + 'px';
    box.style.top = y + 'px';
  }

  function closePopup() {
    const box = $('rmPopup');
    if (box) { box.classList.remove('open'); box.innerHTML = ''; }
    focused = null;
    const nodes = $('rmNodes');
    if (nodes) nodes.querySelectorAll('.rm-node').forEach(el => el.classList.remove('focus', 'nbr'));
    const edges = $('rmEdges');
    if (edges) edges.querySelectorAll('.rm-edge').forEach(el => el.classList.remove('lit'));
  }

  /* ---------------- 前进 ---------------- */
  /** `travel(id)` / `travel(id, plan, cost)`：
      不带 plan 时**先算计划**——非直连会弹二级面板（用户第 2 项），确认后带着同一份计划回来。 */
  function travel(id, plan, cost) {
    const d = graph();
    if (!d || traveling) return;
    /* 2026-10-21 用户（真机）：「点结束本轮，然后去区域移动，还是能移动」——
       在途拦截必须在**动画开始之前**（原来 1150ms 后才在 travelTo 里拦，观感上就是"能走"）。 */
    if (OD.panelGame && OD.panelGame.mergeInFlightNow && OD.panelGame.mergeInFlightNow()) {
      OD.ui.toast('合并请求还没回来——等 DM 回复后再移动区域', 'warn');
      return;
    }
    const { s, g } = d;
    if (id === s.regionId) { OD.ui.toast('队伍已在此区域', 'warn'); return; }
    const n = g.nodes.find(x => x.id === id);
    if (!n) return;
    if (!n.unlocked) { OD.ui.toast('该区域未解锁：' + (n.reason || ''), 'warn'); return; }
    if (!plan) {
      let p;
      try { p = planOf(g, s, id); }
      catch (e) { OD.ui.toast('无法前往：路线算不出来（这个区域可能不在当前路网里）', 'warn'); return; }
      if (!p.ok) { OD.ui.toast('无法前往：' + p.reason, 'warn'); return; }
      const cp = costPreview(p, s);
      /* 非直连 ⇒ 先给**二级面板**（"将要经过 X，需要消耗…"）；直连直接走，只扣消耗不打扰。
         ⚠ 2026-09-26 第 2 项：**补给不够时连直连也要先弹面板**——那里写着"差多少 / 不能出发"，
         否则玩家只会看到队伍走了动画、然后什么都没有（"点了没反应"那类观感）。 */
      if (!p.linked || cp.blocked) { confirmTravel(g, s, p, cp, id); return; }
      plan = p; cost = cp;
    }
    /* 动画：**起点 → 终点直线插值**（2026-09-26 用户第 1 项：「跨 2 个及以上节点的话，
       直接就把动画做成初始点和末尾点的插值动画平移过去就好，现在的效果是默认走一段」）。
       原实现是取 `plan.nodes[1]`（第一个途经点）慢慢走过去 ⇒ 跨 3 段时只走了一段、看着像卡住/走错。
       现在：**直连与多跳都是"一次插值到终点"**，时长随跳数略增（1 跳 1.1s，之后每跳 +150ms，上限 2.2s）。 */
    const hops = Math.max(1, (plan.nodes || []).length - 1);
    /* ⚠ 动画坐标必须取**当前层**的（层图各自布局后，全图坐标是另一套）。 */
    const posTo = layerPosOf(id);
    const posFrom = layerPosOf(s.regionId);
    /* 2026-09-26 用户第 4a 项：目标是**带子区域的大区域**时 game.js 会把队伍落到它的默认抵达子区域
       ⇒ 结束后判"是否已结算"不能只比 `id`，否则标记会被当成"没走过去"弹回起点（视觉回退）。 */
    const arriveId = (function () {
      try {
        const camp = OD.store.findCampaign(s.campaignId);
        const regs = (OD.allRegions ? OD.allRegions(s, camp) : []);
        const reg = regs.find(r => r.id === id);
        if (reg && OD.arrivalRegionOf) return OD.arrivalRegionOf(reg, regs).id;
      } catch (e) {}
      return id;
    })();
    traveling = true;
    closePopup();
    closeTravel();     // 确认浮层收起（走 `_confirmTravel().go()` 时已经收过一次，这里是幂等的保险）
    const nodes = $('rmNodes');
    if (nodes) nodes.classList.add('busy');
    /* 路线上**每一段**都点亮（不再只点第一段）——一次插值过去时，玩家靠这条线看懂走了哪条路。
       ⚠ 边缘可能没画（跨层/跨大区域默认收成一束）⇒ 取不到就跳过，不影响动画。 */
    const lit = [];
    /* ⚠ 2026-09-28 `gr165`：原来直接拿 `plan.nodes`（**全图**上的连续点）去查边，
       而世界层只画大区域、本地层只画本片区 ⇒ 跨层的段**一条都点不亮**（"走了哪条路"看不见）。
       改走 `routeOnLayer` 投影（与悬停高亮同一套）。 */
    const rk = routeOnLayer(plan, lastGraph, lastFull);
    for (let i = 0; i + 1 < rk.wp.length; i++) {
      const e = $('rmEdges') && $('rmEdges').querySelector('[data-edge="' + edgeKey(rk.wp[i].id, rk.wp[i + 1].id) + '"]');
      if (e) { e.classList.add('active'); lit.push(e); }
    }
    if (fxOn() && posTo) movePlayer(posTo.x, posTo.y, Math.min(2200, 1100 + (hops - 1) * 150));
    setTimeout(() => {
      lit.forEach(e => e.classList.remove('active'));
      traveling = false;
      if (nodes) nodes.classList.remove('busy');
      // 前进走**唯一真源**：房主立即结算（内部会 renderSide → refreshIfOpen 重画）；
      // 客机只是转发房主（内部 toast），等快照到达再重画。
      // 2026-09-25：亮一个"这次转移是图发起的"标记——动画期间用户关掉图时，
      // `travelTo` 的兜底**不能再把老卡片面板弹出来**（用户真机报的 bug，见 game.js 那处注释）。
      // 行程计划随指令一起交给 game.js（房主/客机各扣各的；客机的计划随 `move` 指令转发给房主）。
      if (OD.ui) OD.ui.__regionMapTravel = true;
      try { OD.panelGame.travelTo(id, { plan: plan, cost: cost }); }
      catch (e) { OD.ui.toast('前进失败：' + ((e && e.message) || e), 'warn'); }
      finally { if (OD.ui) OD.ui.__regionMapTravel = false; }
      const after = OD.session.get();
      if (after && (after.regionId === id || after.regionId === arriveId)) {
        render();                                        // 房主/单人：已结算 → 重画（含标记归位；大区域落到默认子区域也算）
        const p = layerPosOf(id) || posTo;
        if (p) burst(p.x, p.y);
        /* 2026-10-21 用户（真机）：「移动 = 进队列 + 结束本轮之后，关掉区域界面，让玩家看到消息前进即可」。
           到达特效用 0.5s 收个尾就撤图——接下来该看的是聊天区的「⏳ DM 思考中」和 DM 的回复，
           而不是继续盯着一张静态地图。**只有真的走成了才关**（被拦/未结算时不关，别把人从图上赶走）。 */
        if (typeof setTimeout === 'function') {
          setTimeout(() => { try { OD.ui.closeOverlay && OD.ui.closeOverlay(); } catch (e) {} }, 500);
        }
      } else {
        if (posTo) burst(posTo.x, posTo.y);
        if (!isGuest() && posFrom) movePlayer(posFrom.x, posFrom.y, 0);   // 客机保持"已出发"画面，等快照；其余情况回弹
      }
    }, 1150);
  }

  /* Esc 关节点弹窗（整图仍用弹层的 ✕/遮罩关闭） */
  document.addEventListener('keydown', e => {
    if (e && e.key === 'Escape' && isOpen()) closePopup();
  });

  return {
    open, isOpen, refreshIfOpen, refresh: render, travel: travel,
    // 2026-09-23 测试缝：节点弹窗是"点节点"才会开的（DOM 桩不模拟点击绑定），
    // 而它的三态（当前/可前往/未解锁）与解锁原因文案是**最该被断言**的部分
    _openPopup: openPopup,
    openAt,   // 2026-09-29 gr180：从叙事法术面板"定位到某个区域"（开图 + 换层 + 居中 + 展开它的弹窗）
    // 2026-09-25 测试缝：视图变换（拖动/缩放/铺满）——DOM 桩不模拟鼠标事件，
    // 但"画布按内容长大 + 缩放钳制 + 铺满比例"是这次用户反馈的**核心**，必须锁得住
    _view: view, _setView: setView, _setVp: setVp, _zoomBy: zoomBy, _panBy: panBy, _fit: fitView,
    // 2026-09-25 测试缝：转移消耗（规划/预览）——DOM 桩不点"确认前往"按钮，
    // 但"直连不问、非直连先弹面板""锁定区域不可途经""消耗算得对"这些都是用户点名要的，必须锁得住
    _planOf: planOf, _costPreview: costPreview, _supplyHave: supplyHave, _confirmTravel: confirmTravel,
    _closeTravel: closeTravel,
    _focusZoom: focusZoom, _focusCurrent: focusCurrent,
    // 2026-09-25 测试缝：「你在这里」文字牌的显隐判据（`classList` 在 DOM 桩里是空实现，读不到 class）
    _hereTagVisible: () => vw.k >= HERE_TAG_MIN_K,
    // 2026-09-26 用户第 3 项测试缝：点标签 = **定位**（镜头居中、队伍不动）——DOM 桩不模拟点击
    _centerOn: centerOn,
    _fuzzyScore: fuzzyScore,   // 2026-10-20 用户第 7 条测试缝：模糊搜索打分（纯函数）
    _tagFocusK: () => TAG_FOCUS_K,
    // 2026-09-26 第 2 项测试缝：两层视图（页签/进入/回世界层/当前层的节点与边）
    _layer: () => layer,
    _localRoot: () => localRoot,
    _viewGraph: viewGraph,
    _enterCluster: enterCluster,
    _backToWorld: backToWorld,
    // 2026-09-28 测试缝（`gr165` 用户第 2 项）：DOM 桩不模拟 hover ⇒ 用这两个缝走一遍
    // "悬停/移开"真正做的事（设状态 + 重画边），并回报高亮的途经点与边键
    _hoverRoute: id => {
      const v = viewGraph();
      if (!v) return { wp: [], keys: [] };
      const r = routeOf(v.s, v.g, v.full, id);
      edgeFocus = id; routeWp = r.wp; buildEdges(v.g);
      return { wp: r.wp.map(p => p.id), keys: Object.keys(r.keys) };
    },
    _unhover: () => { edgeFocus = ''; routeWp = []; const v = viewGraph(); if (v) buildEdges(v.g); }
  };
})();
