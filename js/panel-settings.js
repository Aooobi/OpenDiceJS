/* ============================================================
   panel-settings.js · 设置面板（06 文档）
   单屏分组滚动 + 左导航 · 修改不即时落盘，[保存并返回] 才写
   ============================================================ */
var OD = window.OD || {};

OD.panelSettings = (function () {
  const $ = id => document.getElementById(id);
  let from = 'main';       // 打开来源：main / start（返回路径）

  const GROUPS = [
    /* 2026-10-25 用户拍板：外观（主题）单独成组，放第一组——玩家一进来就能换风格 */
    { id: 'theme', name: '外观', ic: '🎨' },
    { id: 'llm', name: 'LLM 连接', ic: '🔌' },
    { id: 'display', name: '显示', ic: '🖥' },
    { id: 'art', name: 'AI 绘图', ic: '✨' },   // W10-03：ComfyUI 地址/模型/尺寸/触发
    { id: 'bg', name: '战斗背景', ic: '🖼' },   // 2026-10-04 用户：「战斗背景单独来一栏」
    { id: 'dice', name: '骰子', ic: '🎲' },   // 2026-11-15 骰台接入：从「骰子/战斗」拆出独立一栏
    { id: 'combat', name: '战斗', ic: '⚔' },
    { id: 'audio', name: '声音', ic: '🔊' },
    { id: 'data', name: '数据', ic: '💾' }
  ];

  let form = {};   // 编辑中的表单值（保存时才写盘）
  let dirty = false;   // W4-05：有未保存改动（只做“保存并返回 •”提示，不拦路由）

  function openFrom(src) { from = src; }

  /** 三轨音量的**默认值**（唯一真源 = store 的 DEFAULT_SETTINGS；这里只写「取不到时」的兜底）。
      ⚠ 别在文案/兜底里各写一份数字：`gr299` 把音乐 0.8→0.3、`gr302` 又把三个数一起调了。 */
  function defaultAudio() {
    const d = (OD.store && OD.store.defaultSettings) ? OD.store.defaultSettings() : null;
    return (d && d.audio) || { masterVolume: 0.6, musicVolume: 0.15, sfxVolume: 1 };
  }
  /** 把一组三轨音量**当场赋值**：① 表单同口径（否则「保存并返回」又把旧值写回去）
      ② 落盘（`store.saveAudio`，只动 audio 子键）③ 三条滑块 + 百分比文本 ④ 声音跟手（BGM 立刻变、音效试听一声）。
      「恢复默认音量」与「恢复默认值」共用本函数——2026-10-14 用户真机第 3 条就是后者漏了这一步。 */
  function applyAudioDefaults(da) {
    const v = Object.assign({}, defaultAudio(), da || {});
    form.audio = Object.assign({}, form.audio, v);
    if (OD.store && OD.store.saveAudio) OD.store.saveAudio(v);
    const setTriple = (id, vid, x) => {
      if ($(id)) $(id).value = x;
      if ($(vid)) $(vid).textContent = Math.round(x * 100) + '%';
    };
    setTriple('setVolume', 'setVolumeV', v.masterVolume);
    setTriple('setMusicVolume', 'setMusicVolumeV', v.musicVolume);
    setTriple('setSfxVolume', 'setSfxVolumeV', v.sfxVolume);
    if (OD.audio && OD.audio.setMusicVolume) OD.audio.setMusicVolume();
    if (OD.audio && OD.audio.play) OD.audio.play('click');
    return v;
  }

  function show() {
    const s = OD.store.getSettings();
    form = JSON.parse(JSON.stringify(s));
    /* 2026-11-15 M4 设置体检：两个已退役的死键——老档里残留的值在保存时顺手清掉。 */
    if (form.display) delete form.display.fullscreen;
    if (form.combat) delete form.combat.logDetail;
    /* 2026-10-25：老档没有 ui.theme ⇒ 以当前生效的主题为准（别把玩家刚选好的主题打回默认） */
    if (!form.ui) form.ui = {};
    if (!form.ui.theme) form.ui.theme = (OD.theme && OD.theme.current ? OD.theme.current() : 'darkgold');
    renderNav();
    renderGroups();
    dirty = false;
    const saveBtn0 = document.getElementById('btnSetSave');
    if (saveBtn0) { saveBtn0.textContent = '保存并返回'; saveBtn0.title = ''; }
  }

  function renderNav() {
    /* 2026-11-15 v6：图标从 emoji 换成 js/icons.js 的 SVG（与主菜单同一套） */
    const IC = { theme: 'spark', llm: 'wand', display: 'eye', art: 'spark', bg: 'map', dice: 'dice', combat: 'sword', audio: 'speaker', data: 'archive' };
    const ic = g => (OD.icons && OD.icons.html) ? OD.icons.html(IC[g.id] || 'gear', 15) : g.ic;
    $('setNav').innerHTML = GROUPS.map(g =>
      '<div class="navitem" data-g="' + g.id + '"><span class="ni-ic">' + ic(g) + '</span>' + g.name + '</div>').join('');
    $('setNav').querySelectorAll('.navitem').forEach(el => {
      el.onclick = () => {
        $('setNav').querySelectorAll('.navitem').forEach(x => x.classList.remove('on'));
        el.classList.add('on');
        const card = document.getElementById('grp-' + el.dataset.g);
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    });
  }

  function renderGroups() {
    /* 2026-11-15 v6 版式：卡头（.v6-card-h）+ 卡身（.v6-card-b），与 lab6 的 .card/.card-h/.card-b 同构。
       行内容仍是旧的 .set-row（CSS 在 v6-pages.css 里按 v6 令牌重排）。 */
    $('setScroll').innerHTML = GROUPS.map(g =>
      '<div class="v6-card" id="grp-' + g.id + '">' +
        '<div class="v6-card-h"><span class="ct">' + g.name + '</span></div>' +
        '<div class="v6-card-b">' + groupBody(g.id) + '</div>' +
      '</div>').join('');
    bindGroupEvents();
  }

  function groupBody(id) {
    const f = form;
    switch (id) {
      /* 2026-10-25 外观：9 套主题卡片（点一下立即生效并存档——主题是"实时轨"，不等保存按钮） */
      case 'theme': {
        const cur = (OD.theme && OD.theme.current) ? OD.theme.current() : (f.ui && f.ui.theme) || 'darkgold';
        const list = (OD.theme && OD.theme.list) ? OD.theme.list() : [];
        return '<div class="pvtext" style="color:var(--text-sub);margin-bottom:12px">' +
            '选一套界面风格：<b>点一下立即生效并存档</b>（不用点「保存并返回」）。' +
            '主题只换<b>颜色 / 字体 / 纹理</b>，不改任何布局与功能。</div>' +
          '<div class="theme-grid">' + list.map(t => {
            const esc = OD.ui.esc;
            return '<button type="button" class="theme-card' + (t.id === cur ? ' on' : '') + '" data-theme-id="' + esc(t.id) + '">' +
              '<span class="tc-swatch" aria-hidden="true">' +
                (t.sw || []).map(c => '<i style="background:' + esc(c) + '"></i>').join('') + '</span>' +
              '<span class="tc-body"><b>' + esc(t.name) + '</b><small>' + esc(t.desc) + '</small></span>' +
              '<span class="tc-check" aria-hidden="true">✓</span></button>';
          }).join('') + '</div>' +
          '<div class="pvtext" style="margin-top:12px;color:var(--text-dim)">' +
            '当前：<b id="setThemeCur" style="color:var(--gold)">' + (() => {
              const t = list.find(x => x.id === cur);
              return t ? t.name : cur;
            })() + '</b> · 主题定义在 <code>css/themes.css</code>（一套主题 = 一组颜色/字体 token）</div>';
      }
      case 'llm': return `
        <div class="set-row"><label>API 地址</label><div class="ctrl">
          <input type="text" id="setBaseUrl" value="${OD.ui.esc(f.llm.baseUrl)}" style="width:100%"></div></div>
        <div class="set-row"><label>API Key</label><div class="ctrl">
          <input type="text" id="setApiKey" placeholder="sk-…（仅本地存储）" value="${OD.ui.esc(f.llm.apiKey)}" style="width:100%"></div></div>
        <div class="set-row"><label>模型名</label><div class="ctrl">
          <input type="text" id="setModel" list="modelPreset" value="${OD.ui.esc(f.llm.model)}">
          <datalist id="modelPreset">
            <option value="deepseek-chat"></option><option value="deepseek-reasoner"></option>
            <option value="qwen-max"></option><option value="glm-4-plus"></option>
          </datalist></div></div>
        <div class="set-row"><label>温度</label><div class="ctrl slider-wrap">
          <input type="range" id="setTemp" min="0" max="2" step="0.1" value="${f.llm.temperature}">
          <span id="setTempV" class="desc">${f.llm.temperature}</span></div></div>
        <div class="set-row"><label>输出上限</label><div class="ctrl">
          <input type="number" id="setMaxTokens" min="0" step="1024" value="${f.llm.maxTokens != null ? f.llm.maxTokens : 131072}" style="width:140px">
          <span class="desc">每次请求最大输出 tokens；0 = 不传（API 默认）。ds-flash 官方规格：上下文 1M · 输出最大 384K（393216）——推荐 131072。
            <b style="color:var(--gold)">填小了会让 DM 输出被截断成半截 JSON</b>（界面只会报"模型输出不合规"，很难归因）；填超模型上限会报 400，调低即可</span></div></div>
        <div class="set-row"><label></label><div class="ctrl">
          <button class="action" id="btnSetTest">测试连接</button>
          <button class="action" id="btnSetModels">检测模型</button>
          <span class="desc" id="setTestResult"></span></div></div>
        <div class="set-row"><label></label><div class="ctrl" id="setModelList"></div></div>`;
      case 'display': return `
        <div class="set-row"><label>全屏</label><div class="ctrl">
          <button class="action" id="btnSetFullscreen" type="button">进入全屏</button>
          <span class="desc" id="setFsState">浏览器全屏（与 F11 等价，Esc 退出）；不写进设置，刷新后按浏览器状态。</span>
        </div></div>
        <div class="set-row"><label>区域图特效</label><div class="ctrl">
          <label class="radio"><input type="checkbox" id="setMapFx"${f.display.mapFx !== false ? ' checked' : ''}> 开</label>
          <span class="desc">区域连通图的星空、行进动画与到达光环。关掉后只留节点与连线（图本身照常可用）。</span></div></div>
        <!-- W1-12：程序化法术特效预览（零外部素材；战斗内接入留给后续） -->
        <div class="set-row"><label>法术特效</label><div class="ctrl">
          <div class="fx-demo"><div id="fxDemoStage"></div></div>
          <div class="rowbtns" style="margin-top:6px">
            <button class="pvbtn" data-fx="fire">火焰</button>
            <button class="pvbtn" data-fx="cold">冰霜</button>
            <button class="pvbtn" data-fx="electric">闪电</button>
            <button class="pvbtn" data-fx="radiant">光耀</button>
            <button class="pvbtn" data-fx="necrotic">暗蚀</button>
            <button class="pvbtn" data-fx="force">力场</button>
            <button class="pvbtn" data-fx="poison">毒素</button>
          </div>
          <span class="desc">点击预览 7 种元素光环；不会自动改战斗表现。</span></div></div>`;
      case 'art': {
        const artGuest0 = !!(OD.artSettings && OD.artSettings.isGuest && OD.artSettings.isGuest());
        const a = (artGuest0 && OD.artSettings.get) ? OD.artSettings.get()
          : (OD.artSettings && OD.artSettings.normalize ? OD.artSettings.normalize(f.art || {}) : (f.art || {}));
        const ad = (OD.artSettings && OD.artSettings.DEFAULTS) || { baseUrl: 'http://127.0.0.1:8188', model: '', width: 512, height: 768, trigger: 'off', rating: 'sfw' };
        const tg = a.triggers || { everyMerge: false, move: true, story: false, battle: false };
        const guest = !!(OD.artSettings && OD.artSettings.isGuest && OD.artSettings.isGuest());
        const svc = a.service || {};
        const dis = guest ? ' disabled' : '';
        return `
        <div class="set-row"><label>ComfyUI 服务</label><div class="ctrl" style="flex-wrap:wrap;gap:8px">
          <span id="artSvcStatus" class="badge">未检测</span>
          <button class="action" type="button" id="btnComfyCheck"${dis}>检测</button>
          <button class="action" type="button" id="btnComfyStart"${dis}>启动服务</button>
          <button class="action" type="button" id="btnComfyStop"${dis}>停止服务</button>
        </div></div>
        <div class="set-row"><label>ComfyUI 安装目录</label><div class="ctrl">
          <input type="text" id="setComfyDir" value="${OD.ui.esc(svc.dir || '')}" placeholder="例如 …/ComfyUI_windows_portable" style="flex:1;max-width:520px"${dis}>
          <span class="desc">本机绝对路径；默认找 python_embeded/python.exe 和 ComfyUI/main.py。客机不显示/不使用路径。</span></div></div>
        <div class="set-row"><label>Python / main.py</label><div class="ctrl">
          <input type="text" id="setComfyPython" value="${OD.ui.esc(svc.python || '')}" placeholder="可留空，自动推导" style="width:250px"${dis}>
          <input type="text" id="setComfyMain" value="${OD.ui.esc(svc.main || '')}" placeholder="可留空，自动推导" style="width:250px"${dis}>
          <span class="desc">只有非 portable 安装或自定义位置才需要填。</span></div></div>
        <div class="set-row"><label>启用 AI 绘图</label><div class="ctrl">
          <label class="radio"><input type="checkbox" id="setArtEnabled"${a.enabled === true ? ' checked' : ''}${dis}> 开</label>
          <span class="desc">默认关。开启后由本机服务/房主调 ComfyUI 生成；客机不能生图。</span></div></div>
        <div class="set-row"><label>ComfyUI 地址</label><div class="ctrl">
          <input type="text" id="setArtBase" value="${OD.ui.esc(a.baseUrl || ad.baseUrl)}" style="flex:1;max-width:360px"${dis}>
          <span class="desc">默认 ${ad.baseUrl}；客机不直连，只由本机服务/房主发起。</span></div></div>
        <div class="set-row"><label>模型 / checkpoint</label><div class="ctrl">
          <input type="text" id="setArtModel" value="${OD.ui.esc(a.model || '')}" placeholder="如 DreamShaper_8.safetensors" style="flex:1;max-width:360px"${dis}>
          <span class="desc">填 ComfyUI 的 CheckpointLoaderSimple 文件名；留空 = 用工作流里的默认值。</span></div></div>
        <div class="set-row"><label>默认尺寸</label><div class="ctrl">
          <input type="number" id="setArtW" min="64" max="2048" step="64" value="${Number(a.width) || ad.width}" style="width:100px"${dis}> ×
          <input type="number" id="setArtH" min="64" max="2048" step="64" value="${Number(a.height) || ad.height}" style="width:100px"${dis}>
          <span class="desc">NPC 立绘默认 ${ad.width}×${ad.height}；场景建议 1024×576。</span></div></div>
        <div class="set-row"><label>画风</label><div class="ctrl">
          <select id="setArtStyle"${dis}>
            <option value="western"${a.style === 'western' ? ' selected' : ''}>西幻 DND 插画（默认）</option>
            <option value="painterly"${a.style === 'painterly' ? ' selected' : ''}>油画 / 水彩</option>
            <option value="concept"${a.style === 'concept' ? ' selected' : ''}>电影概念设定</option>
            <option value="realistic"${a.style === 'realistic' ? ' selected' : ''}>写实人物 / 场景</option>
            <option value="dark"${a.style === 'dark' ? ' selected' : ''}>暗黑奇幻</option>
            <option value="anime"${a.style === 'anime' ? ' selected' : ''}>日式动画（仅画面风格）</option>
          </select>
          <span class="desc">内置西幻/DND 方向仍会保留；东方主体描述仍可生成对应建筑/人物。</span></div></div>
        <div class="set-row"><label>生图节点</label><div class="ctrl" style="flex-wrap:wrap;gap:10px">
          <label class="radio"><input type="checkbox" id="setArtEveryMerge"${tg.everyMerge ? ' checked' : ''}${dis}> 每次合并消息</label>
          <label class="radio"><input type="checkbox" id="setArtMove"${tg.move ? ' checked' : ''}${dis}> 移动节点</label>
          <label class="radio"><input type="checkbox" id="setArtStory"${tg.story ? ' checked' : ''}${dis}> 非移动节点</label>
          <label class="radio"><input type="checkbox" id="setArtBattle"${tg.battle ? ' checked' : ''}${dis}> 战斗开始</label>
          <span class="desc">后三项互斥于“每次合并”；三项全选按“每次合并”处理。全不选 = 只手动测试。客机跟随房主。</span></div></div>
        <div class="set-row"><label>生成图用于</label><div class="ctrl" style="flex-wrap:wrap;gap:12px">
          <label class="radio"><input type="radio" name="setArtDelivery" id="setArtDeliveryBg" value="background"${a.delivery !== 'dm' ? ' checked' : ''}${dis}> 聊天背景（默认）</label>
          <label class="radio"><input type="radio" name="setArtDelivery" id="setArtDeliveryDm" value="dm"${a.delivery === 'dm' ? ' checked' : ''}${dis}> 作为 DM 消息接续发送</label>
          <span class="desc">战斗图始终应用到战斗背景，不受此项影响。</span></div></div>
        <div class="set-row"><label>背景透明度</label><div class="ctrl">
          <input type="range" id="setArtBgOpacity" min="10" max="90" step="5" value="${Math.round((a.bgOpacity || 0.45) * 100)}"${dis}>
          <span id="setArtBgOpacityV">${Math.round((a.bgOpacity || 0.45) * 100)}%</span>
          <span class="desc">仅“聊天背景”生效；DM 模式忽略。</span></div></div>
        <div class="set-row"><label>内容分级</label><div class="ctrl">
          <select id="setArtRating"${dis}>
            <option value="sfw"${a.rating === 'sfw' || !a.rating ? ' selected' : ''}>SFW（默认）</option>
            <option value="suggestive"${a.rating === 'suggestive' ? ' selected' : ''}>暗示（suggestive）</option>
            <option value="mature"${a.rating === 'mature' ? ' selected' : ''}>成熟主题（mature，非露骨）</option>
          </select>
          <label class="radio" style="margin-left:12px"><input type="checkbox" id="setArtAdult"${a.adultConfirmed === true ? ' checked' : ''}${dis}> 我已满 18 岁</label>
          <span class="desc">未勾选年龄确认时，分级强制回落 SFW；不生成露骨内容。</span></div></div>
        <div class="set-row"><label>负向提示词</label><div class="ctrl">
          <input type="text" id="setArtNegative" value="${OD.ui.esc(a.negative || ad.negative || '')}" maxlength="500" placeholder="额外排除项，如：extra fingers, modern clothing" style="flex:1;max-width:420px"${dis}>
          <span class="desc">会追加到内置负向词后；最多 500 字。</span></div></div>
        <div class="set-row" id="artAdultWarn" style="display:none"><label></label><div class="ctrl"><span class="desc">⚠ 选了非 SFW 但未确认年龄——保存时会强制回落 SFW。</span></div></div>
        <div class="set-row" id="artManualRow" style="display:${guest ? 'none' : ''}"><label>手动测试</label><div class="ctrl" style="flex-wrap:wrap;gap:8px">
          <input type="text" id="setArtManualPrompt" placeholder="测试画面描述，如：雨夜城门，一名骑士" maxlength="300" style="flex:1;max-width:420px">
          <button class="action" type="button" id="btnArtManual">测试生成</button>
          <button class="action" type="button" id="btnArtManualSave" disabled>保存到画廊</button>
          <span class="desc" id="artManualResult">只测试，不改背景/不发 DM；保存后可进画廊。</span>
          <div id="artManualPreview" style="width:100%;margin-top:8px"></div>
        </div></div>
        <div class="set-row"><label>连接测试</label><div class="ctrl">
          <button class="action" type="button" id="btnArtTest"${dis}>测试 ComfyUI</button>
          <button class="action" type="button" id="btnArtGallery">打开画廊</button>
          <span class="desc" id="artTestResult">未测试</span></div></div>
        ${guest ? '<div class="desc" style="color:var(--warn)">联机模式：AI 绘图设置由房主控制，客机只读；客机不生图、不启停服务。</div>' : ''}`;
      }
      /* 2026-11-15 骰台接入：骰子独立一栏。战斗内**不弹**骰台（用户拍板：战斗伤害直接算）。 */
      case 'dice': {
        const d = f.dice || {};
        const dd = (OD.store.defaultSettings && OD.store.defaultSettings().dice) || { animSpeed: 1, finish: 'bone' };
        return `
        <div class="set-row"><label>掷骰动画</label><div class="ctrl">
          <label class="radio"><input type="checkbox" id="setAnim"${d.animEnabled !== false ? ' checked' : ''}> 开</label>
          <span class="desc">关掉 = 检定直接出数字，不弹骰台。</span></div></div>
        <div class="set-row"><label>动画速度</label><div class="ctrl">
          <input type="range" id="setAnimSpeed" min="0.5" max="2" step="0.1" value="${d.animSpeed || dd.animSpeed}" style="flex:1;max-width:300px">
          <span class="desc" id="setAnimSpeedV">${d.animSpeed || dd.animSpeed}x</span>
          <span class="desc">1x = 默认；数值越大停得越快</span></div></div>
        <div class="set-row"><label>骰子材质</label><div class="ctrl">
          <select id="setDiceFinish">
            <option value="bone"${(d.finish || dd.finish) === 'bone' ? ' selected' : ''}>骨白（默认）</option>
            <option value="obsidian"${(d.finish || dd.finish) === 'obsidian' ? ' selected' : ''}>曜石</option>
            <option value="jade"${(d.finish || dd.finish) === 'jade' ? ' selected' : ''}>青玉</option>
          </select>
          <span class="desc">只换骰子材质，不影响主题色。</span></div></div>
        <div class="set-row"><label>骰子音效</label><div class="ctrl">
          <label class="radio"><input type="checkbox" id="setDiceSound"${d.sound !== false ? ' checked' : ''}> 开</label>
          <span class="desc">落地 / 停稳 / 暴击 / 大失败，全部现场合成，无音频文件。</span></div></div>
        <div class="set-row"><label>减少动效</label><div class="ctrl">
          <label class="radio"><input type="checkbox" id="setDiceReduced"${d.reducedMotion === true ? ' checked' : ''}> 开</label>
          <span class="desc">勾选后骰子直接落定出结果（不播翻滚）；系统「减少动态效果」也会自动生效。</span></div></div>
        <div class="set-row"><label>使用范围</label><div class="ctrl"><span class="desc">
          <b>只在战斗外</b>：冒险检定、顶栏「🎲 骰台」自由掷。战斗内的攻击 / 伤害仍<b>直接出结果</b>，不弹动画骰子。
        </span></div></div>`;
      }
      case 'combat': {
        const cd = (OD.store.defaultSettings && OD.store.defaultSettings().combat) || { llmBattleTimeoutMs: 15000 };
        return `
        <div class="set-row"><label>伤害飘字</label><div class="ctrl">
          <label class="radio"><input type="checkbox" id="setFloaters"${f.combat.floatersEnabled ? ' checked' : ''}> 开</label></div></div>
        <div class="set-row"><label>检定后自动前进</label><div class="ctrl">
          <label class="radio"><input type="checkbox" id="setAutoAdvRoll"${f.combat.autoAdvanceRoll === true ? ' checked' : ''}> 开</label>
          <span class="desc">DM 要求你掷的检定，掷完自动把结果发给 DM（省掉一次「结束本轮」）。
            默认关：DM 连续要检定时会变成掷骰停不下来。链式检定（偷窃→游说）始终不自动。</span></div></div>
        <div class="set-row"><label>AI 反应延迟</label><div class="ctrl">
          <input type="number" id="setAiDelay" min="0" max="999" step="50" value="${f.combat.aiReactDelay || 0}" style="width:100px"${(OD.net && OD.net.connected && OD.net.roomId && OD.net.me && !OD.net.me.isHost) ? ' disabled' : ''}>
          <span class="desc">${(OD.net && OD.net.connected && OD.net.roomId && OD.net.me && !OD.net.me.isHost)
            ? '（由房主设置——多人战斗中 AI 行为只在房主端执行，客机调整不影响房间节奏）'
            : '毫秒。每个 AI 控制的单位（敌方/AI 队友/召唤物）行动前先停顿这么久，模拟 AI"思考"的感觉；0 = 不停顿。默认 0，实际游玩时手动调（0~999）'}</span></div></div>
        <div class="set-row"><label>LLM 接管战斗</label><div class="ctrl">
          <label class="radio"><input type="checkbox" id="setLlmBattle"${f.combat.llmBattle === true ? ' checked' : ''}> 开</label>
          <span class="desc">默认<b>关</b>：普通冒险战斗走本地 AI（简单、免费）。开启后<b>每个敌方单位每回合</b>都会调用一次 LLM，
            按它自己的身份/性格/<b>打法</b>做战术选择（**消耗 token**）。请求失败、超时或输出不合法 ⇒ 自动回落到本地 AI，不会卡住战斗。
            只有房主侧会请求（客机靠快照）。</span></div></div>
        <div class="set-row"><label>↳ LLM 请求超时</label><div class="ctrl">
          <input type="number" id="setLlmBattleTimeout" min="1000" max="60000" step="1000" value="${Number(f.combat.llmBattleTimeoutMs) || cd.llmBattleTimeoutMs}" style="width:120px"> ms
          <span class="desc">默认 15000；超时后 abort 并回落到本地 AI。</span></div></div>
        <div class="set-row"><label>↳ 非法决策二次选择</label><div class="ctrl">
          <label class="radio"><input type="checkbox" id="setLlmChoiceFallback"${f.combat.llmChoiceFallback !== false ? ' checked' : ''}> 开</label>
          <span class="desc">完整动作协议不合法时，再用「只挑候选」协议请求一次；关掉可省 token，直接回落本地 AI。</span></div></div>
        <!-- 2026-10-05 用户 I-3：两个子开关（默认都关；开启 = 这些单位每回合也各调一次 LLM） -->
        <div class="set-row"><label>↳ 由 LLM 接管的 AI 队友</label><div class="ctrl">
          <label class="radio"><input type="checkbox" id="setLlmBattleAllies"${f.combat.llmBattleAllies === true ? ' checked' : ''}> 开</label>
          <span class="desc">默认<b>关</b>：AI 队友（含掉线补位角色）走本地 AI。开启后它们<b>每回合也各调一次 LLM</b>，按自己的打法行动。
            ⚠ <b>会增加 API 请求用量</b>（人越多越贵）；只在上面主开关开着时生效。</span></div></div>
        <div class="set-row"><label>↳ 由 LLM 接管的 AI 召唤物</label><div class="ctrl">
          <label class="radio"><input type="checkbox" id="setLlmBattleSummons"${f.combat.llmBattleSummons === true ? ' checked' : ''}> 开</label>
          <span class="desc">默认<b>关</b>：召唤物走本地 AI。开启后<b>每个召唤物每回合也各调一次 LLM</b>。
            ⚠ <b>会明显增加 API 请求用量</b>（召唤物通常好几个）；只在上面主开关开着时生效。</span></div></div>`;
      }
      case 'bg': {
        /* 2026-10-04 用户：「战斗背景单独来一栏，默认就是咱现在用的这种纯色，支持上传一张图片，
           然后能调透明度，支持重置为默认。」 */
        const bpref = OD.store.getPreference() || {};
        const bg = bpref.battleBg || '';
        const bop = typeof bpref.battleBgOpacity === 'number' ? bpref.battleBgOpacity : 0.45;
        return '<div class="set-row"><label>背景图</label><div class="ctrl">' +
          '<input type="file" id="setBgFile" accept="image/*">' +
          '<span class="desc">选一张图作为战斗地图的背景（铺满整个战场面板）。默认是纯色（不上传就是现在的样子）。' +
            '图片存在本机 localStorage 里，<b>不会上传到任何服务器</b>；建议 &lt; 400KB。</span></div></div>' +
        '<div class="set-row"><label>预览</label><div class="ctrl">' +
          '<img id="setBgPreview" alt="" style="max-width:260px;max-height:120px;border:1px solid var(--border);border-radius:6px;background:#12161b" src="' + OD.ui.esc(bg) + '">' +
          '<span class="desc" id="setBgInfo">' + (bg ? ('已设置（约 ' + Math.round(bg.length / 1024) + 'KB）') : '未设置 —— 使用默认纯色') + '</span></div></div>' +
        '<div class="set-row"><label>透明度</label><div class="ctrl slider-wrap">' +
          '<input type="range" id="setBgOpacity" min="0" max="1" step="0.05" value="' + bop + '">' +
          '<span id="setBgOpacityV" class="desc">' + Math.round(bop * 100) + '%</span></div></div>' +
        '<div class="set-row"><label></label><div class="ctrl">' +
          '<button class="action" id="setBgReset">重置为默认（纯色）</button>' +
          '<span class="desc">透明度也可以调到 0（等于不上传）</span></div></div>' +
        /* W1-13：主菜单/冒险背景槽（与战斗背景同一条偏好上传路径，不新增设置键） */
        '<div class="set-row"><label>主菜单背景</label><div class="ctrl">' +
          '<input type="file" id="setBgMainFile" accept="image/*">' +
          '<img id="setBgMainPreview" alt="" style="max-width:220px;max-height:90px;border:1px solid var(--border);border-radius:6px;background:#12161b" src="' + OD.ui.esc((OD.store.getPreference() || {}).mainBg || '') + '">' +
          '<span class="desc" id="setBgMainInfo">' + ((OD.store.getPreference() || {}).mainBg ? '已设置' : '未设置 —— 使用主题背景') + '</span>' +
          '<button class="action" id="setBgMainReset">重置</button></div></div>' +
        '<div class="set-row"><label>冒险背景</label><div class="ctrl">' +
          '<input type="file" id="setBgGameFile" accept="image/*">' +
          '<img id="setBgGamePreview" alt="" style="max-width:220px;max-height:90px;border:1px solid var(--border);border-radius:6px;background:#12161b" src="' + OD.ui.esc((OD.store.getPreference() || {}).gameBg || '') + '">' +
          '<span class="desc" id="setBgGameInfo">' + ((OD.store.getPreference() || {}).gameBg ? '已设置' : '未设置 —— 使用主题背景') + '</span>' +
          '<button class="action" id="setBgGameReset">重置</button></div></div>';
      }
      case 'audio': {
        /* 2026-10-14：默认值**从 store 拿**，别在文案里硬写数字（`gr299` 刚把音乐默认 0.8 → 0.3，
           硬写的说明文字会立刻过时）。 */
        const da = defaultAudio();
        const pct = v => Math.round((v == null ? 0 : v) * 100) + '%';
        return `
        <div class="set-row"><label>主音量</label><div class="ctrl slider-wrap">
          <input type="range" id="setVolume" min="0" max="1" step="0.05" value="${f.audio.masterVolume}">
          <span id="setVolumeV" class="desc">${Math.round(f.audio.masterVolume * 100)}%</span></div></div>
        <div class="set-row"><label>音乐音量</label><div class="ctrl slider-wrap">
          <input type="range" id="setMusicVolume" min="0" max="1" step="0.05" value="${f.audio.musicVolume}">
          <span id="setMusicVolumeV" class="desc">${Math.round(f.audio.musicVolume * 100)}%</span></div></div>
        <div class="set-row"><label>音效音量</label><div class="ctrl slider-wrap">
          <input type="range" id="setSfxVolume" min="0" max="1" step="0.05" value="${f.audio.sfxVolume}">
          <span id="setSfxVolumeV" class="desc">${Math.round(f.audio.sfxVolume * 100)}%</span></div></div>
        <!-- 2026-10-14 用户第 4 条：BGM（内置曲开关 + 主菜单曲目替换/试听）——音量三个滑块都实时生效。 -->
        <div class="set-row"><label>内置 BGM</label><div class="ctrl">
          <button class="pvbtn${f.builtinBgm === false ? '' : ' on'}" id="btnSetBuiltinBgm">${f.builtinBgm === false ? '🔇 已关闭（主菜单静音）' : '🎵 主菜单播放内置曲'}</button>
          <span class="desc">默认 = 仓库自带的 <b>bgm/HJLL - 辺境国の町.mp3</b>（缺失时回落程序合成的主题）；进冒险后会切成本书上传的曲目</span></div></div>
        <div class="set-row"><label>主菜单曲目</label><div class="ctrl">
          <button class="pvbtn" id="btnSetBgmUp">＋ 上传替换</button>
          <button class="pvbtn" id="btnSetBgmPlay">▶ 试听</button>
          <button class="pvbtn danger" id="btnSetBgmDel">🗑 删除</button>
          <span class="desc">${(() => { const m = (OD.music && OD.music.trackMeta) ? OD.music.trackMeta('__builtin') : null; return m && m.hasTrack ? '当前：' + OD.ui.esc(m.name || '（未命名）') + ' · ' + Math.round((m.size || 0) / 1024) + ' KB' : '（未上传 ⇒ 用程序合成的内置主题）'; })()}</span></div></div>
        <div class="set-row"><label></label><div class="ctrl"><span class="desc">
          音效 = 主音量 × 音效音量；BGM = 主音量 × 音乐音量（拖动立刻生效）。单曲上限 ${Math.round((OD.store.musicMaxBytes ? OD.store.musicMaxBytes() : 67108864) / 1024 / 1024)} MB；
          存 ${OD.store.musicPath ? OD.store.musicPath() : '项目内 bgm/'}</span></div></div>
        <!-- 2026-10-14：一键回默认音量——**改默认值不影响老档**（老档里存着旧值），这里给一条不删档的回退路。 -->
        <div class="set-row"><label></label><div class="ctrl">
          <button class="action" id="setAudioReset">恢复默认音量</button>
          <span class="desc">主音量 ${pct(da.masterVolume)} · 音乐 ${pct(da.musicVolume)} · 音效 ${pct(da.sfxVolume)}（立即生效并落盘，不用点「保存并返回」）</span></div></div>`;
      }
      case 'data': return `
        <div class="set-row"><label>本机服务</label><div class="ctrl">
          <span class="desc" id="setSvcState">${OD.localApi ? OD.localApi.statusText() : '不可用'}</span>
          <button class="pvbtn" id="btnSetSvcConsole">打开控制台页</button>
          <button class="pvbtn danger" id="btnSetSvcQuit">关闭本机服务</button>
        </div></div>
        <div class="set-row"><label></label><div class="ctrl">
          <button class="action" id="btnSetOpenDir">导出全部数据（JSON）</button>
          <span class="desc">${OD.store.dataPath ? OD.store.dataPath() : 'localStorage'}：${OD.store.settingsPath()} / ${OD.store.savesPath()}</span></div></div>
        <div class="set-row"><label>本地存储</label><div class="ctrl">
          <span class="desc" id="setStoreUse">${storageLine()}</span></div></div>
        <!-- W5-17：服务端内容包（.odpack → data/books/packs）；本机服务未连接时给空态 -->
        <div class="set-row"><label>内容包</label><div class="ctrl">
          <input type="file" id="setPackFile" accept=".odpack">
          <button class="action" id="btnSetPackInstall">安装到本机</button>
          <button class="pvbtn" id="btnSetPackRefresh">刷新</button>
          <span class="desc" id="setPackInfo">读取中…</span>
          <button class="pvbtn" id="btnSetSrdOpen">SRD 5.1 数据源</button></div></div>
        <div class="set-row"><label>内容包（数据）</label><div class="ctrl">
          <button class="action" id="btnSetContentPacks">打开内容包管理</button>
          <span class="desc">怪物/法术/物品/手册；放在本机 data/packs/，仓库不内置第三方内容。</span></div></div>
        <div class="set-row"><label>本机数据备份</label><div class="ctrl">
          <button class="action" id="btnSetDataBackup">📦 立即备份</button>
          <select id="setBkSel" class="bk-sel"><option value="">（读取中…）</option></select>
          <button class="action" id="btnSetDataRestore">♻ 恢复所选备份</button>
          <span class="desc">备份 <b>data/ + worlds/ + bgm/</b> 到 data/backups/&lt;时间戳&gt;/；恢复会覆盖当前数据，<b>恢复前会自动再备份一次</b>当前状态</span></div></div>
        <div class="set-row"><label></label><div class="ctrl">
          <button class="action" id="btnSetDataGc">🧹 清理无引用档案</button>
          <span class="desc">只清 data/campaigns/ 里<b>没有任何索引/存档引用</b>的目录（先预览数量再确认）；worlds/、bgm/ 不动</span></div></div>
        <div class="set-row"><label>日志</label><div class="ctrl">
          <span class="desc">服务日志自动保留 <b>30 天 / 最多 200 份</b>（logs/server-*.jsonl、logs/*-llm.log），超出自动清最旧；其余日志不删</span></div></div>
        <div class="set-danger-zone">
          <div class="set-danger-title">⚠ 危险操作</div>
          <div class="set-row"><label></label><div class="ctrl">
            <button class="action" id="btnSetGc">🧹 清理无用的冒险档案</button>
            <span class="desc">回收"没有任何存档引用"的旧档案（data/ 或本页内存；被存档引用的不回收）</span></div></div>
          <div class="set-row"><label></label><div class="ctrl">
            <button class="action" id="btnSetClearSaves" style="color:var(--danger)">清除存档与档案缓存</button>
            <span class="desc">二次确认后清空全部 ${OD.store.saveSlots || 10} 个槽位 + 全部冒险档案缓存</span></div></div>
        </div>`;
    }
    return '';
  }

  /* ---------------- 本机数据备份 / 恢复 / 无引用回收（2026-10-17 转型 M4） ---------------- */
  function dataApi(p, opts) {
    if (!OD.localApi || !OD.localApi.request) return Promise.reject(new Error('本机服务不可用'));
    if (OD.localApi.isRunning && !OD.localApi.isRunning()) return Promise.reject(new Error('本机服务未运行'));
    return OD.localApi.request('/api/data/' + p, opts || {}).then(r => r.json());
  }
  function fmtKB(n) { n = Number(n) || 0; return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB'; }
  function loadBackups() {
    const sel = $('setBkSel');
    if (!sel) return;
    dataApi('$backups').then(j => {
      const list = (j && j.ok && j.backups) || [];
      sel.innerHTML = list.length
        ? list.map(b => '<option value="' + OD.ui.esc(b.name) + '">' + OD.ui.esc(b.name) + ' · ' + fmtKB(b.bytes) + '</option>').join('')
        : '<option value="">（还没有备份）</option>';
    }).catch(e => { sel.innerHTML = '<option value="">（' + OD.ui.esc((e && e.message) || '本机服务未运行') + '）</option>'; });
  }

  /** 2026-09-25（`gr104`）：存储占用一行话——真机"开团/存档失败"的根因是 5MB 写满，
      但界面上原来**看不到任何占用信息**，玩家只能靠猜。 */
  function storageLine() {
    try {
      const r = OD.store.storageReport();
      const base = '非空存档槽 ' + r.saves.length + '/' + r.saveSlots + ' · 冒险档案 ' + r.campaigns.length + ' 份';
      if (r.backend === 'disk') return 'data/ 已占 ' + r.totalKB + 'KB（不占浏览器 5MB）· ' + base + (r.pendingMigration ? ' · ⚠ 旧数据未迁移' : '');
      if (r.backend === 'memory') return '未连接本机服务：本局可玩但不存档 · ' + base;
      const pct = Math.round(r.totalKB / r.quotaKB * 100);
      const warn = pct >= 85 ? '⚠ 快满了——建议删掉不用的存档槽或点下面的清理' : '正常';
      return '已占 ' + r.totalKB + 'KB / 约 ' + r.quotaKB + 'KB（' + pct + '%）· ' + base + ' · ' + warn;
    } catch (e) { return '（读取占用失败：' + e.message + '）'; }
  }

  function collect() {
    form.llm.baseUrl = $('setBaseUrl').value.trim();
    form.llm.apiKey = $('setApiKey').value.trim();
    form.llm.model = $('setModel').value.trim();
    form.llm.temperature = +$('setTemp').value;
    form.llm.maxTokens = parseInt($('setMaxTokens').value, 10) || 0;   // 2026-08-31 输出上限（0 = 不传用 API 默认）
    form.display.mapFx = $('setMapFx') ? $('setMapFx').checked : true;   // 2026-09-23 区域连通图特效开关
    form.dice.animEnabled = $('setAnim').checked;
    form.dice.animSpeed = +$('setAnimSpeed').value;
    if ($('setDiceFinish')) form.dice.finish = $('setDiceFinish').value;
    if ($('setDiceSound')) form.dice.sound = $('setDiceSound').checked;
    if ($('setDiceReduced')) form.dice.reducedMotion = $('setDiceReduced').checked;
    form.combat.floatersEnabled = $('setFloaters').checked;
    form.combat.autoAdvanceRoll = $('setAutoAdvRoll').checked;   // 2026-09-12 检定后自动前进
    form.combat.aiReactDelay = Math.max(0, Math.min(999, parseInt($('setAiDelay').value, 10) || 0));   // 2026-09-07 AI思考延迟（0-999ms）
    form.combat.llmBattle = !!($('setLlmBattle') && $('setLlmBattle').checked);   // gr194（H2）：LLM 接管战斗（默认关）
    form.combat.llmBattleAllies = !!($('setLlmBattleAllies') && $('setLlmBattleAllies').checked);      // I-3：AI 队友（默认关）
    form.combat.llmBattleSummons = !!($('setLlmBattleSummons') && $('setLlmBattleSummons').checked);   // I-3：召唤物（默认关）
    if ($('setLlmBattleTimeout')) form.combat.llmBattleTimeoutMs = Math.max(1000, Math.min(60000, parseInt($('setLlmBattleTimeout').value, 10) || 15000));
    form.combat.llmChoiceFallback = !!($('setLlmChoiceFallback') && $('setLlmChoiceFallback').checked);
    form.audio.masterVolume = +$('setVolume').value;
    form.audio.musicVolume = +$('setMusicVolume').value;
    form.audio.sfxVolume = +$('setSfxVolume').value;
    /* 2026-11-21 AI 绘图 v2：触发/展示/服务路径。客机只读，不把房主设置写进本地。 */
    const artGuest = !!(OD.artSettings && OD.artSettings.isGuest && OD.artSettings.isGuest());
    if ($('setArtEnabled') && !artGuest) {
      form.art = form.art || {};
      form.art.enabled = $('setArtEnabled').checked;
      form.art.baseUrl = $('setArtBase').value.trim() || 'http://127.0.0.1:8188';
      form.art.model = $('setArtModel').value.trim();
      form.art.width = Math.max(64, Math.min(2048, parseInt($('setArtW').value, 10) || 512));
      form.art.height = Math.max(64, Math.min(2048, parseInt($('setArtH').value, 10) || 768));
      form.art.style = ($('setArtStyle') && $('setArtStyle').value) || 'western';
      form.art.triggers = {
        everyMerge: !!($('setArtEveryMerge') && $('setArtEveryMerge').checked),
        move: !!($('setArtMove') && $('setArtMove').checked),
        story: !!($('setArtStory') && $('setArtStory').checked),
        battle: !!($('setArtBattle') && $('setArtBattle').checked)
      };
      form.art.delivery = ($('setArtDeliveryDm') && $('setArtDeliveryDm').checked) ? 'dm' : 'background';
      form.art.bgOpacity = Math.max(0.1, Math.min(0.9, (parseInt(($('setArtBgOpacity') || {}).value, 10) || 45) / 100));
      form.art.rating = ($('setArtRating') && $('setArtRating').value) || 'sfw';
      form.art.adultConfirmed = !!($('setArtAdult') && $('setArtAdult').checked);
      form.art.negative = String(($('setArtNegative') && $('setArtNegative').value) || '').slice(0, 500);
      form.art.service = {
        dir: String(($('setComfyDir') && $('setComfyDir').value) || '').trim(),
        python: String(($('setComfyPython') && $('setComfyPython').value) || '').trim(),
        main: String(($('setComfyMain') && $('setComfyMain').value) || '').trim()
      };
      form.art.trigger = 'auto';
      form.art = OD.artSettings.normalize(form.art);
      if (form.art.rating !== 'sfw' && !form.art.adultConfirmed) {
        form.art.rating = 'sfw';
        if (OD.ui && OD.ui.toast) OD.ui.toast('未确认年龄：内容分级已强制回落 SFW', 'warn');
      }
    }
  }

  /** W4-05：离开设置页时若有未保存改动 → 二次确认；返回 true = 已拦截。 */
  function leaveGuard(target) {
    try {
      if (!dirty || target === 'settings') return false;
      if (OD.router && OD.router.current !== 'settings') return false;
      if (!OD.ui || !OD.ui.confirmDlg) return false;
      OD.ui.confirmDlg('设置有未保存的改动', '离开会丢失刚才的修改。要保存请点「保存并返回」；这里可以放弃改动离开。',
        () => { dirty = false; OD.router.show(target); }, '放弃改动离开');
      return true;
    } catch (e) { return false; }
  }
  function markDirty() {
    if (dirty) return;
    dirty = true;
    const b = document.getElementById('btnSetSave');
    if (b) { b.textContent = '保存并返回 •'; b.title = '有未保存的改动'; }
  }
  function bindGroupEvents() {
    /* W4-05：任意输入/选择/主题卡改动 → 保存按钮加“•”，不再“改了没反应”。 */
    const sc0 = document.getElementById('setScroll');
    if (sc0 && !sc0.__dirtyBound) {
      sc0.__dirtyBound = true;
      sc0.addEventListener('input', markDirty, true);
      sc0.addEventListener('change', markDirty, true);
    }

    /* W1-12：法术特效预览（与战斗无关，只是播放器演示） */
    if (OD.fx) document.querySelectorAll('[data-fx]').forEach(btn => {
      btn.onclick = () => {
        try { OD.fx.play(btn.getAttribute('data-fx'), 110, 65, { selector: '#fxDemoStage' }); } catch (e) {}
      };
    });
    /* 2026-11-21：ComfyUI 状态 / 启停 / 手动测试 */
    const artGuest = !!(OD.artSettings && OD.artSettings.isGuest && OD.artSettings.isGuest());
    const artSvc = $('artSvcStatus');
    function artSvcPaint(r) {
      if (!artSvc) return;
      r = r || {};
      if (r.ok) {
        artSvc.className = 'badge green';
        artSvc.textContent = '✅ ' + (r.managed ? '本应用启动' : '外部运行') + (r.latencyMs != null ? ' · ' + r.latencyMs + 'ms' : '');
      } else {
        artSvc.className = 'badge';
        artSvc.textContent = '⚪ ' + (r.message || r.reason || '未连接');
      }
      if (r.modelFound === false) artSvc.textContent += ' · ⚠ 模型缺失';
      const st = $('btnComfyStart'), sp = $('btnComfyStop');
      if (st) st.disabled = artGuest || !!r.ok;
      if (sp) sp.disabled = artGuest || !r.managed;
      if (r.ok && !r.managed) artSvc.title = '外部启动的 ComfyUI：本应用不会强杀，请用原启动方式关闭';
    }
    function artCfgFromForm() {
      return {
        dir: String(($('setComfyDir') || {}).value || '').trim(),
        python: String(($('setComfyPython') || {}).value || '').trim(),
        main: String(($('setComfyMain') || {}).value || '').trim(),
        baseUrl: String(($('setArtBase') || {}).value || 'http://127.0.0.1:8188').trim(),
        model: String(($('setArtModel') || {}).value || '').trim(),
        style: String(($('setArtStyle') || {}).value || 'western')
      };
    }
    function refreshArtStatus() {
      if (artGuest) { if (artSvc) artSvc.textContent = '由房主控制'; return Promise.resolve(null); }
      if (!OD.comfyStatus) { if (artSvc) artSvc.textContent = '状态模块未加载'; return Promise.resolve(null); }
      const c = artCfgFromForm();
      if (artSvc) artSvc.textContent = '检测中…';
      return OD.comfyStatus.check(c).then(r => { artSvcPaint(r); return r; }).catch(e => { artSvcPaint({ ok: false, message: e.message || e }); return null; });
    }
    const artBtn = $('btnArtTest');
    if (artBtn) artBtn.onclick = () => {
      const out = $('artTestResult');
      if (out) out.textContent = '连接中…';
      artBtn.disabled = true;
      refreshArtStatus().then(r => {
        if (out) out.textContent = (r && r.ok) ? ('✅ 已连接' + (r.modelFound === false ? '（模型不在列表）' : '')) : ('❌ ' + ((r && (r.message || r.reason)) || '连不上'));
      }).then(() => { artBtn.disabled = false; });
    };
    const cbtn = $('btnComfyCheck');
    if (cbtn) cbtn.onclick = () => {
      if (artGuest) return;
      const c = artCfgFromForm();
      const out = $('artTestResult');
      if (c.dir && OD.comfyStatus && OD.comfyStatus.start) {
        if (out) out.textContent = '检测路径…';
        return OD.comfyStatus.start(Object.assign({}, c, { dryRun: true })).then(r => {
          if (out) out.textContent = r && r.ok ? '✅ 路径可用' : ('❌ ' + ((r && (r.message || r.reason)) || '路径不可用'));
          return refreshArtStatus();
        });
      }
      return refreshArtStatus();
    };
    const sbtn = $('btnComfyStart');
    if (sbtn) sbtn.onclick = () => {
      if (artGuest) { if (OD.ui && OD.ui.toast) OD.ui.toast('联机模式：服务由房主控制', 'warn'); return; }
      const out = $('artTestResult'); if (out) out.textContent = '启动中…';
      sbtn.disabled = true;
      OD.comfyStatus.start(artCfgFromForm()).then(r => {
        if (out) out.textContent = r && r.ok ? ('✅ ' + (r.message || '已启动')) : ('❌ ' + ((r && (r.message || r.reason)) || '启动失败'));
        if (OD.artNet && OD.artNet.publishStatus) OD.artNet.publishStatus({ ok: !!(r && r.ok), state: r && r.state });
        return refreshArtStatus();
      }).then(() => { sbtn.disabled = false; });
    };
    const stbtn = $('btnComfyStop');
    if (stbtn) stbtn.onclick = () => {
      if (artGuest) { if (OD.ui && OD.ui.toast) OD.ui.toast('联机模式：服务由房主控制', 'warn'); return; }
      const out = $('artTestResult'); if (out) out.textContent = '停止中…';
      stbtn.disabled = true;
      OD.comfyStatus.stop().then(r => {
        if (out) out.textContent = r && r.ok ? '✅ 已停止' : ('❌ ' + ((r && (r.message || r.reason)) || '停止失败（外部服务不会被强杀）'));
        if (OD.artNet && OD.artNet.publishStatus) OD.artNet.publishStatus({ ok: !!(r && r.ok), state: r && r.state });
        return refreshArtStatus();
      }).then(() => { stbtn.disabled = false; });
    };
    /* 触发互斥 + 全选归一 */
    const trigIds = ['setArtEveryMerge', 'setArtMove', 'setArtStory', 'setArtBattle'];
    function syncTriggers(fromId) {
      const e = $('setArtEveryMerge'), m = $('setArtMove'), s = $('setArtStory'), b = $('setArtBattle');
      if (!e || !m || !s || !b) return;
      if (fromId === 'setArtEveryMerge' && e.checked) { m.checked = false; s.checked = false; b.checked = false; }
      if (m.checked && s.checked && b.checked) { e.checked = true; m.checked = false; s.checked = false; b.checked = false; }
      if (e.checked) { m.checked = false; s.checked = false; b.checked = false; }
      if ((m.checked || s.checked || b.checked) && e.checked) e.checked = false;
    }
    trigIds.forEach(id => { const el = $(id); if (el) el.onchange = () => syncTriggers(id); });
    /* 展示方式：DM 时透明度禁用 */
    const artBgOp = $('setArtBgOpacity'), bopV = $('setArtBgOpacityV'), dmR = $('setArtDeliveryDm'), bgR = $('setArtDeliveryBg');
    function syncDelivery() {
      const dm = !!(dmR && dmR.checked);
      if (artBgOp) artBgOp.disabled = artGuest || dm;
      if (bopV) bopV.textContent = Math.round(Number(artBgOp && artBgOp.value || 45)) + '%';
      /* 2026-11-21 用户：DM 模式下聊天背景恢复主题默认；切回背景时按当前冒险恢复最新一张。 */
      if (OD.artSurface) {
        try {
          if (dm) OD.artSurface.clearChat();
          else if (!artGuest) OD.artSurface.restore(OD.session && OD.session.get ? OD.session.get() : null);
        } catch (e) {}
      }
    }
    if (artBgOp) artBgOp.oninput = () => { if (bopV) bopV.textContent = Math.round(Number(artBgOp.value) || 45) + '%'; };
    if (dmR) dmR.onchange = syncDelivery;
    if (bgR) bgR.onchange = syncDelivery;
    syncDelivery();
    /* 手动测试：只预览/可选保存，不走 artAuto、不改背景/不发消息 */
    let manualLast = null;
    const mbtn = $('btnArtManual'), msave = $('btnArtManualSave');
    function manualSetPreview(bytes, prompt) {
      const box = $('artManualPreview'); if (!box) return;
      try {
        const old = box.querySelector('img');
        if (old && old.src && old.src.indexOf('blob:') === 0) URL.revokeObjectURL(old.src);
        const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
        box.innerHTML = '<img src="' + url + '" alt="测试预览" style="max-width:240px;border:1px solid var(--border);border-radius:8px">';
      } catch (e) {}
      manualLast = { bytes: bytes, prompt: prompt };
      if (msave) msave.disabled = !bytes;
    }
    if (mbtn) mbtn.onclick = () => {
      if (artGuest) return;
      const out = $('artManualResult');
      const subject = String(($('setArtManualPrompt') || {}).value || '').trim();
      if (!subject) { if (OD.ui && OD.ui.toast) OD.ui.toast('先写一句测试描述', 'warn'); return; }
      const c = artCfgFromForm();
      if (out) out.textContent = '生成中…';
      mbtn.disabled = true;
      const ctx = OD.artContext && OD.artContext.build ? OD.artContext.build('manual', { subject: subject }) : { subject: subject, context: '', visual: '' };
      const client = OD.comfy ? OD.comfy.create({ baseUrl: c.baseUrl, timeoutMs: 15000 }) : null;
      const prep = (OD.artPrompt && OD.artPrompt.refine) ? OD.artPrompt.refine({
        kind: 'scene', subject: subject, context: ctx.context, visual: ctx.visual, characters: ctx.characters,
        sceneName: ctx.sceneName, style: c.style, width: parseInt(($('setArtW') || {}).value, 10) || 512,
        height: parseInt(($('setArtH') || {}).value, 10) || 768,
        rating: ($('setArtRating') || {}).value || 'sfw', adultConfirmed: !!($('setArtAdult') || {}).checked,
        negative: ($('setArtNegative') || {}).value || ''
      }) : Promise.resolve({ prompt: '', source: 'fallback' });
      prep.then(ref => OD.artGen.generate({ kind: 'scene', subject: subject, context: ctx.context, promptText: ref && ref.prompt, style: c.style,
        client: client, model: c.model, width: parseInt(($('setArtW') || {}).value, 10) || 512,
        height: parseInt(($('setArtH') || {}).value, 10) || 768,
        rating: ($('setArtRating') || {}).value || 'sfw', adultConfirmed: !!($('setArtAdult') || {}).checked,
        negative: (ref && ref.negative) || ($('setArtNegative') || {}).value || '' })).then(r => {
        if (!r || !r.ok) { if (out) out.textContent = '❌ ' + ((r && (r.message || r.reason)) || '生成失败'); return; }
        const bytes = r.images && r.images[0] && r.images[0].bytes;
        if (!bytes) { if (out) out.textContent = '❌ 没有图片字节'; return; }
        manualSetPreview(bytes, r.prompt);
        if (out) out.textContent = '✅ 预览完成（未改背景/未发消息）';
      }).catch(e => { if (out) out.textContent = '❌ ' + (e.message || e); })
        .then(() => { mbtn.disabled = false; });
    };
    if (msave) msave.onclick = () => {
      if (artGuest || !manualLast) return;
      const s = OD.session && OD.session.get ? OD.session.get() : null;
      const camp = (s && s.campaignId) || 'default';
      msave.disabled = true;
      OD.artGen.save([{ bytes: manualLast.bytes }], { campaign: camp, prompt: manualLast.prompt, width: parseInt(($('setArtW') || {}).value, 10) || 512, height: parseInt(($('setArtH') || {}).value, 10) || 768 })
        .then(r => {
          if (!r || !r.ok) { if (OD.ui) OD.ui.toast('保存失败：' + ((r && (r.reason || r.message)) || ''), 'warn'); return; }
          if (OD.artGallery && OD.artGallery.remember) OD.artGallery.remember({ id: r.id, campaign: camp, prompt: manualLast.prompt, width: parseInt(($('setArtW') || {}).value, 10) || 512, height: parseInt(($('setArtH') || {}).value, 10) || 768, trigger: 'manual' });
          if (OD.ui) OD.ui.toast('已保存到画廊', 'ok');
          const out = $('artManualResult'); if (out) out.textContent = '✅ 已保存到画廊';
        }).catch(e => { if (OD.ui) OD.ui.toast('保存失败：' + e.message, 'warn'); })
        .then(() => { msave.disabled = false; });
    };
    refreshArtStatus();
    /* W10-08：分级/年龄确认的即时提示（保存时还会再强制一次）。 */
    const artRating = $('setArtRating'), artAdult = $('setArtAdult'), artWarn = $('artAdultWarn');
    const syncArtWarn = () => {
      if (!artWarn || !artRating) return;
      artWarn.style.display = (artRating.value !== 'sfw' && !(artAdult && artAdult.checked)) ? '' : 'none';
    };
    if (artRating) artRating.onchange = syncArtWarn;
    if (artAdult) artAdult.onchange = syncArtWarn;
    syncArtWarn();
    /* W5-17：内容包列表/安装（服务端 data/books/packs） */
    const packInfo = $('setPackInfo');
    const refreshPacks = () => {
      if (!packInfo) return;
      if (!OD.localApi || !OD.localApi.request) { packInfo.textContent = '本机服务不可用'; return; }
      packInfo.textContent = '读取中…';
      OD.localApi.request('/api/pack').then(r => r.json()).then(j => {
        const items = (j && j.items) || [];
        if (!items.length) { packInfo.textContent = '还没有安装内容包'; return; }
        packInfo.innerHTML = '已安装 ' + items.length + ' 个：' + items.map(x =>
          '<span class="pack-item">' + OD.ui.esc(x.name || x.id) + (x.tier ? '（' + OD.ui.esc(x.tier) + '）' : '') +
          ' <button class="pvbtn" data-pack-import="' + OD.ui.esc(x.id) + '">导入书库</button></span>').join('、');
        packInfo.querySelectorAll('[data-pack-import]').forEach(btn => {
          btn.onclick = () => {
            const id = btn.getAttribute('data-pack-import');
            btn.disabled = true;
            OD.localApi.request('/api/pack/' + encodeURIComponent(id) + '/file').then(r => {
              if (!r.ok) throw new Error('HTTP ' + r.status);
              return r.arrayBuffer();
            }).then(ab => {
              if (!OD.contentPack) throw new Error('导入器未加载');
              return OD.contentPack.installBuffer(new Uint8Array(ab));
            }).then(r => {
              OD.ui.toast('已导入书库：' + (r.name || id) + '（' + r.chapters + ' 章）', 'ok');
              if (OD.bookAdmin && OD.bookAdmin.render) OD.bookAdmin.render();
            }).catch(e => OD.ui.toast('导入失败：' + e.message, 'warn'))
              .then(() => { btn.disabled = false; });
          };
        });
      }).catch(e => { packInfo.textContent = '读不到（本机服务未启动）'; });
    };
    const packRefreshBtn = $('btnSetPackRefresh');
    if (packRefreshBtn) packRefreshBtn.onclick = refreshPacks;
    const packInstallBtn = $('btnSetPackInstall');
    if (packInstallBtn) packInstallBtn.onclick = () => {
      const inp = $('setPackFile');
      const f = inp && inp.files && inp.files[0];
      if (!f) { OD.ui.toast('先选一个 .odpack 文件', 'warn'); return; }
      if (f.size > 80 * 1024 * 1024) { OD.ui.toast('包超过 80MB', 'warn'); return; }
      if (!OD.localApi || !OD.localApi.request) { OD.ui.toast('本机服务未连接，无法安装', 'warn'); return; }
      packInstallBtn.disabled = true;
      packInfo.textContent = '安装中…';
      f.arrayBuffer().then(ab => {
        const b = new Uint8Array(ab);
        if (b.length < 2 || b[0] !== 0x1f || b[1] !== 0x8b) throw new Error('不是 gzip/.odpack 文件（魔数不对）');
        return OD.localApi.request('/api/pack?force=1', { method: 'POST', headers: { 'Content-Type': 'application/gzip' }, body: b });
      })
        .then(r => r.json()).then(j => {
          if (j && j.ok) { OD.ui.toast('已安装：' + (j.name || j.id), 'ok'); refreshPacks(); }
          else OD.ui.toast('安装失败：' + ((j && j.message) || (j && j.reason) || '未知'), 'warn');
        }).catch(e => OD.ui.toast('安装失败：' + e.message, 'warn'))
        .then(() => { packInstallBtn.disabled = false; });
    };
    refreshPacks();
    const srdBtn = $('btnSetSrdOpen');
    if (srdBtn) srdBtn.onclick = () => { try { if (OD.srdPanel) OD.srdPanel.open(); } catch (e) {} };
    const cpBtn = $('btnSetContentPacks');
    if (cpBtn) cpBtn.onclick = () => { if (OD.packsPanel) OD.packsPanel.open(); else if (OD.ui) OD.ui.toast('内容包面板未加载', 'warn'); };
    const artGal = $('btnArtGallery');
    if (artGal) artGal.onclick = () => { try { if (OD.artGallery) OD.artGallery.open(); } catch (e) {} };
    /* ---------------- 外观主题（2026-10-25） ----------------
       点卡片 = 立即生效 + 立即落盘（与音量滑块同一套"实时轨"口径）。
       ⚠ 只改 form.ui.theme 不够：form 是深拷贝，点「保存并返回」会用 form 覆盖设置，
         所以这里必须**同时**写 store 与 form，否则保存一次就把主题打回默认。 */
    const themeBox = $('setScroll');
    if (themeBox) themeBox.querySelectorAll('[data-theme-id]').forEach(card => {
      card.onclick = () => {
        const id = card.getAttribute('data-theme-id');
        if (!OD.theme) return;
        OD.theme.save(id);
        if (!form.ui) form.ui = {};
        form.ui.theme = id;
        themeBox.querySelectorAll('[data-theme-id]').forEach(c => c.classList.toggle('on', c === card));
        const t = OD.theme.list().find(x => x.id === id);
        const cur = $('setThemeCur');
        if (cur) cur.textContent = (t && t.name) || id;
        if (OD.ui && OD.ui.toast) OD.ui.toast('外观已切换：' + ((t && t.name) || id), 'ok');
      };
    });
    /* ---------------- 全屏（2026-11-15 M4：退役 display.fullscreen，改成动作按钮） ---------------- */
    const fsBtn = $('btnSetFullscreen');
    if (fsBtn) {
      const syncFs = () => {
        const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
        fsBtn.textContent = on ? '退出全屏' : '进入全屏';
        const st = $('setFsState');
        if (st) st.textContent = on
          ? '已全屏（Esc 退出）——不写进设置，刷新后按浏览器状态。'
          : '浏览器全屏（与 F11 等价，Esc 退出）；不写进设置，刷新后按浏览器状态。';
      };
      fsBtn.onclick = () => {
        try {
          const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
          if (on) {
            const p = document.exitFullscreen ? document.exitFullscreen() : null;
            if (p && p.catch) p.catch(() => {});
          } else {
            const el = document.documentElement;
            const fn = el.requestFullscreen || el.webkitRequestFullscreen;
            if (!fn) { if (OD.ui && OD.ui.toast) OD.ui.toast('这个浏览器不支持全屏 API，请按 F11', 'warn'); return; }
            const p = fn.call(el);
            if (p && p.catch) p.catch(e => { if (OD.ui && OD.ui.toast) OD.ui.toast('全屏失败：' + ((e && e.message) || e), 'warn'); });
          }
        } catch (e) { if (OD.ui && OD.ui.toast) OD.ui.toast('全屏失败：' + e.message, 'warn'); }
        setTimeout(syncFs, 120);
      };
      document.onfullscreenchange = syncFs;
      syncFs();
    }

    /* ---------------- 战斗背景（2026-10-04 用户：设置里单独一栏） ----------------
       ⚠ 背景**不放进 form**（不走"保存并返回才落盘"那套：上传/滑杆即时生效更好用）——
         直接写偏好，保存按钮对它是无操作。 */
    const bgFile = $('setBgFile');
    const bgOp = $('setBgOpacity');
    const setPref = (k, v) => {
      const p = OD.store.getPreference() || {};
      p[k] = v;
      OD.store.setPreference(p);
    };
    if (bgOp) bgOp.oninput = () => {
      $('setBgOpacityV').textContent = Math.round(bgOp.value * 100) + '%';
      setPref('battleBgOpacity', parseFloat(bgOp.value));
      if (OD.battle && OD.battle.applyBattleBg) {
        /* 预览：把当前设置（含刚改的透明度）应用一次——战斗界面若开着会立刻变 */
        OD.battle.applyBattleBg({ bg: (OD.store.getPreference() || {}).battleBg || '', opacity: parseFloat(bgOp.value) });
      }
    };
    if (bgFile) bgFile.onchange = () => {
      const f = bgFile.files && bgFile.files[0];
      if (!f) return;
      /* 大小闸门：快照里要带这张图给客机（服务端单消息上限 2026-10-06 起是 4MB；这里的 400KB 是**故意留瘦**）⇒ 原图先卡 400KB，
         base64 后约 ×1.37（400KB → ~547KB），再留战况余量。 */
      if (f.size > 400 * 1024) {
        OD.ui.toast('图片太大（' + Math.round(f.size / 1024) + 'KB）——请压到 400KB 以内（否则多人时传不给客机）', 'warn');
        return;
      }
      const fr = new FileReader();
      fr.onload = () => {
        const url = String(fr.result || '');
        const maxB = (OD.battle && OD.battle.BG_MAX_BYTES) || (700 * 1024);
        if (url.length > maxB) { OD.ui.toast('编码后太大（' + Math.round(url.length / 1024) + 'KB > ' + Math.round(maxB / 1024) + 'KB）——换张小图', 'warn'); return; }
        setPref('battleBg', url);
        if ($('setBgPreview')) $('setBgPreview').src = url;
        if ($('setBgInfo')) $('setBgInfo').textContent = '已设置（约 ' + Math.round(url.length / 1024) + 'KB）';
        if (OD.battle && OD.battle.applyBattleBg) OD.battle.applyBattleBg({ bg: url, opacity: parseFloat((bgOp && bgOp.value) || 0.45) });
        OD.ui.toast('战斗背景已设置（多人战斗会自动同步给客机）', 'ok');
      };
      fr.onerror = () => OD.ui.toast('读取图片失败', 'warn');
      fr.readAsDataURL(f);
    };
    const bgReset = $('setBgReset');
    if (bgReset) bgReset.onclick = () => {
      setPref('battleBg', '');
      setPref('battleBgOpacity', 0.45);
      if ($('setBgPreview')) $('setBgPreview').src = '';
      if ($('setBgInfo')) $('setBgInfo').textContent = '未设置 —— 使用默认纯色';
      if (bgOp) { bgOp.value = '0.45'; $('setBgOpacityV').textContent = '45%'; }
      if (OD.battle && OD.battle.applyBattleBg) OD.battle.applyBattleBg({ bg: '', opacity: 0.45 });
      OD.ui.toast('已重置为默认纯色背景', 'warn');
    };
    /* W1-13：主菜单/冒险背景。与战斗背景同口径：≤400KB、data URL 存偏好、不上传服务器。 */
    function bindPageBg(kind, fileId, previewId, infoId, resetId) {
      const f = $(fileId), pv = $(previewId), info = $(infoId), reset = $(resetId);
      if (f) f.onchange = () => {
        const file = f.files && f.files[0];
        if (!file) return;
        if (file.size > 400 * 1024) { OD.ui.toast('图片太大（' + Math.round(file.size / 1024) + 'KB）——请压到 400KB 以内', 'warn'); return; }
        const fr = new FileReader();
        fr.onload = () => {
          const url = String(fr.result || '');
          if (OD.pageBg && OD.pageBg.set) OD.pageBg.set(kind, url); else setPref(kind, url);
          if (pv) pv.src = url;
          if (info) info.textContent = '已设置（约 ' + Math.round(url.length / 1024) + 'KB）';
          OD.ui.toast('背景已设置（只存本机，不上传服务器）', 'ok');
        };
        fr.onerror = () => OD.ui.toast('读取图片失败', 'warn');
        fr.readAsDataURL(file);
      };
      if (reset) reset.onclick = () => {
        if (OD.pageBg && OD.pageBg.set) OD.pageBg.set(kind, ''); else setPref(kind, '');
        if (pv) pv.src = '';
        if (info) info.textContent = '未设置 —— 使用主题背景';
        OD.ui.toast('已重置背景', 'warn');
      };
    }
    bindPageBg('mainBg', 'setBgMainFile', 'setBgMainPreview', 'setBgMainInfo', 'setBgMainReset');
    bindPageBg('gameBg', 'setBgGameFile', 'setBgGamePreview', 'setBgGameInfo', 'setBgGameReset');

    $('setTemp').oninput = () => $('setTempV').textContent = $('setTemp').value;
    $('setAnimSpeed').oninput = () => $('setAnimSpeedV').textContent = $('setAnimSpeed').value + 'x';
    // 音量三轨：拖动实时显示百分比；音效音量拖动即时试听（主/音效共同生效）
    const volV = (el, fmt) => el.textContent = fmt;
    $('setVolume').oninput = () => volV($('setVolumeV'), Math.round($('setVolume').value * 100) + '%');
    $('setMusicVolume').oninput = () => volV($('setMusicVolumeV'), Math.round($('setMusicVolume').value * 100) + '%');
    $('setSfxVolume').oninput = () => {
      volV($('setSfxVolumeV'), Math.round($('setSfxVolume').value * 100) + '%');
      if (OD.audio) OD.audio.play('click');   // 拖动试听音效
    };
    /* 2026-10-14 用户第 4 条：「别忘了设置界面加上对应音量设置」——三轨**实时生效**（不只改百分比文本）：
       BGM 那条要落 `OD.audio.setMusicVolume()`（内部 = 主音量 × 音乐音量），拖动立刻听得到变化。 */
    if ($('setVolume')) $('setVolume').oninput = () => {
      volV($('setVolumeV'), Math.round($('setVolume').value * 100) + '%');
      /* 2026-10-14 用户第 3 条（「总音量不起作用」）：**拖动即落盘**（与音乐/音效两条同口径）——
         原来主音量只改表单值、不写盘 ⇒ 不点「保存并返回」就白调（刷新 / 换面板后打回 0.8）。 */
      /* ⚠ gr302：落盘点收口到 `store.saveAudio`（拖动 / 恢复默认音量 / 恢复默认值三处共用一份）。 */
      if (OD.store && OD.store.saveAudio) OD.store.saveAudio({ masterVolume: +$('setVolume').value });
      if (OD.audio && OD.audio.setMusicVolume) OD.audio.setMusicVolume();   // 音乐轨立刻跟
      if (OD.audio && OD.audio.play) OD.audio.play('click');                // 音效轨立刻能听见
    };
    if ($('setMusicVolume')) $('setMusicVolume').oninput = () => {
      volV($('setMusicVolumeV'), Math.round($('setMusicVolume').value * 100) + '%');
      /* ⚠ 只改 `form`（未保存）也要**立刻生效**：音量是体验项，不该逼用户先点保存 */
      if (OD.store && OD.store.saveAudio) OD.store.saveAudio({ masterVolume: +$('setVolume').value, musicVolume: +$('setMusicVolume').value });
      if (OD.audio && OD.audio.setMusicVolume) OD.audio.setMusicVolume();
    };
    /* 2026-10-14：一键恢复默认音量（老档里 `musicVolume` 存着旧默认 0.8 ⇒ 改默认值对老档无效）。
       口径与三条滑块一致：**立即生效 + 立即落盘**（不点「保存并返回」也算数）。 */
    if ($('setAudioReset')) $('setAudioReset').onclick = () => {
      let da = null;
      try { da = OD.store.resetAudio ? OD.store.resetAudio().audio : null; } catch (e) { /* 落盘失败也要生效 */ }
      const v = applyAudioDefaults(da);   // 表单 + 落盘 + 三滑块 + 声音跟手（一处实现，两处共用）
      OD.ui.toast('已恢复默认音量（主 ' + Math.round(v.masterVolume * 100) + '% · 音乐 ' + Math.round(v.musicVolume * 100) +
        '% · 音效 ' + Math.round(v.sfxVolume * 100) + '%）', 'warn');
    };
    /* 内置 BGM 开关 + 主菜单曲目（上传/试听/删除） */
    if ($('btnSetBuiltinBgm')) $('btnSetBuiltinBgm').onclick = () => {
      try { const st = OD.store.getSettings(); st.builtinBgm = (st.builtinBgm === false); OD.store.saveSettings(st); } catch (e) {}
      if (OD.music && OD.music.setScene) OD.music.setScene(OD.router && OD.router.current || 'main');
      show();
    };
    if ($('btnSetBgmUp')) $('btnSetBgmUp').onclick = () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'audio/*';
      inp.onchange = () => {
        const fl = inp.files && inp.files[0];
        if (!fl || !OD.music) return;
        OD.music.upload('__builtin', fl).then(r => {
          if (r && r.ok) OD.ui.toast('🎵 主菜单 BGM 已替换（' + Math.round(r.bytes / 1024) + ' KB）', 'ok');
          else OD.ui.toast('上传失败：' + ((r && r.reason) || '未知'), 'warn');
          show();
        });
      };
      inp.click();
    };
    if ($('btnSetBgmPlay')) $('btnSetBgmPlay').onclick = () => {
      if (OD.music && OD.music.setScene) { OD.music._reset && OD.music._reset(); OD.music.setScene('main'); OD.ui.toast('试听：主菜单曲目', 'ok'); }
    };
    if ($('btnSetBgmDel')) $('btnSetBgmDel').onclick = () => {
      if (!OD.music) return;
      OD.music.remove('__builtin').then(() => { OD.ui.toast('已删除（回落到程序合成的内置主题）', 'ok'); if (OD.music.setScene) OD.music.setScene('main'); show(); });
    };

    /* 测试连接：用当前表单值真实调一次 LLM API（OpenAI 兼容 /chat/completions） */
    $('btnSetTest').onclick = async () => {
      collect();
      const r = $('setTestResult');
      if (!form.llm.apiKey) { r.textContent = '请先填写 API Key'; r.style.color = 'var(--danger)'; return; }
      r.textContent = '连接中…'; r.style.color = 'var(--text-sub)';
      try {
        /* 2026-09-28 用户：「所有 LLM 请求消息和收到的消息，都应该在 start-servers.bat 打开的控制台打印」
           ⇒ 设置页的「测试连接」也是一次**真实 LLM 请求**，必须走唯一日志链路 `OD.llm.logApi`
           （它内部 = devtools console + 服务端终端 + logs/ 落盘，与 `chat()` 完全同一条路）。 */
        const testBody = { model: form.llm.model, messages: [{ role: 'user', content: '回复"ok"两个字' }], max_tokens: 8 };
        if (OD.llm && OD.llm.logApi) OD.llm.logApi('🧠 LLM 请求全文 [设置页·测试连接] → ' + form.llm.baseUrl + '（模型 ' + form.llm.model + '）', JSON.stringify(testBody, null, 1));
        const res = await fetch(form.llm.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + form.llm.apiKey },
          body: JSON.stringify(testBody)
        });
        if (!res.ok) {
          const err = await res.text().catch(() => '');
          if (OD.llm && OD.llm.logApi) OD.llm.logApi('✗ LLM 请求失败 HTTP ' + res.status + ' [设置页·测试连接]', err || '（无响应体）', true);
          // 2026-08-30：401 明确提示 Key 无效（DeepSeek "Authentication Fails"）
          r.textContent = res.status === 401
            ? '⚠ API Key 无效或已过期（DeepSeek: ' + (err || 'Authentication Fails').slice(0, 60) + '）——核对 Key'
            : '失败：HTTP ' + res.status + (err ? ' · ' + err.slice(0, 80) : '');
          r.style.color = 'var(--danger)';
          return;
        }
        const j = await res.json();
        const reply = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content || '').trim();
        if (OD.llm && OD.llm.logApi) OD.llm.logApi('← LLM 回复全文 [设置页·测试连接]（HTTP ' + res.status + '）', '【回复 content】\n' + (reply || '（空）'));
        r.textContent = '连接成功 · 回应 ' + reply.slice(0, 20);
        r.style.color = 'var(--ok)';
      } catch (e) {
        if (OD.llm && OD.llm.logApi) OD.llm.logApi('✗ LLM 请求异常 [设置页·测试连接]', (e && e.message) || String(e), true);
        r.textContent = '失败：' + e.message.slice(0, 80) + '（网络/跨域/Key 错误）';
        r.style.color = 'var(--danger)';
      }
    };

    /* 检测模型：GET {baseUrl}/models（OpenAI 兼容）→ 列出模型名，点击填入模型框 */
    $('btnSetModels').onclick = async () => {
      collect();
      const r = $('setTestResult');
      const box = $('setModelList');
      if (!form.llm.apiKey) { r.textContent = '请先填写 API Key'; r.style.color = 'var(--danger)'; return; }
      r.textContent = '查询模型列表…'; r.style.color = 'var(--text-sub)';
      box.innerHTML = '';
      try {
        /* 2026-09-28：`GET /models` 也是打到 LLM 服务商的 API 请求 ⇒ 同样进日志链路（用户要求「所有」）。 */
        const modelsUrl = form.llm.baseUrl.replace(/\/+$/, '') + '/models';
        if (OD.llm && OD.llm.logApi) OD.llm.logApi('🧠 LLM API 请求 [设置页·模型列表] GET → ' + modelsUrl, '（GET /models，无请求体；只带 Authorization 头）');
        const res = await fetch(modelsUrl, {
          headers: { 'Authorization': 'Bearer ' + form.llm.apiKey }
        });
        if (!res.ok) {
          const err = await res.text().catch(() => '');
          if (OD.llm && OD.llm.logApi) OD.llm.logApi('✗ LLM API 请求失败 HTTP ' + res.status + ' [设置页·模型列表]', err || '（无响应体）', true);
          r.textContent = res.status === 401
            ? '⚠ API Key 无效或已过期（DeepSeek: ' + (err || 'Authentication Fails').slice(0, 60) + '）——核对 Key'
            : '失败：HTTP ' + res.status + (err ? ' · ' + err.slice(0, 60) : '');
          r.style.color = 'var(--danger)';
          return;
        }
        const j = await res.json();
        const list = (j.data || []).map(m => m.id).filter(Boolean);
        if (OD.llm && OD.llm.logApi) OD.llm.logApi('← LLM API 回复 [设置页·模型列表]（HTTP ' + res.status + '）', list.length ? list.join('\n') : '（空列表）');
        if (!list.length) { r.textContent = '返回空列表（该 API 不支持 /models？）'; r.style.color = 'var(--danger)'; return; }
        r.textContent = '找到 ' + list.length + ' 个模型——点击填入：';
        r.style.color = 'var(--ok)';
        box.innerHTML = list.map(id =>
          '<button class="action" style="margin:2px 4px 2px 0;padding:4px 10px;font-size:12px" data-m="' + OD.ui.esc(id) + '">' +
          OD.ui.esc(id) + (id === form.llm.model ? ' ✓' : '') + '</button>').join('');
        box.querySelectorAll('[data-m]').forEach(b => {
          b.onclick = () => {
            $('setModel').value = b.dataset.m;
            OD.ui.toast('模型已填入：' + b.dataset.m, 'ok');
            box.innerHTML = '';
            r.textContent = '';
          };
        });
      } catch (e) {
        if (OD.llm && OD.llm.logApi) OD.llm.logApi('✗ LLM API 请求异常 [设置页·模型列表]', (e && e.message) || String(e), true);
        r.textContent = '失败：' + e.message.slice(0, 80);
        r.style.color = 'var(--danger)';
      }
    };

    $('btnSetOpenDir').onclick = () => { collect(); OD.store.exportAll(); OD.ui.toast('已导出 opendice-data.json', 'ok'); };
    /* 2026-09-25：手动回收"没有存档引用"的旧冒险档案（真机存储写满、存档失败时的应急手段） */
    /* 2026-10-17 转型 M0：本机服务状态 / 打开控制台 / 关闭服务 */
    if ($('btnSetSvcConsole')) $('btnSetSvcConsole').onclick = () => {
      try { window.open(OD.localApi.consoleUrl(), '_blank'); } catch (e) { OD.ui.toast('打不开控制台页', 'warn'); }
    };
    if ($('btnSetSvcQuit')) $('btnSetSvcQuit').onclick = () => {
      OD.ui.confirmDlg('关闭本机服务', '关闭后本页的存档/源文本/BGM 写入会失败；旧页面不会自动重连。<br>重新启动请双击 <b>OpenDice.vbs</b>，再刷新本页（或回到「服务」面板点重新连接）。', () => {
        OD.localApi.quit().then(() => { OD.ui.toast('本机服务已关闭', 'warn'); show(); });
      }, '关闭服务', false);
    };
    if (OD.localApi && OD.localApi.onChange) OD.localApi.onChange(() => {
      const el = $('setSvcState');
      if (el) el.textContent = OD.localApi.statusText();
    });
    /* 2026-10-17 M4：本机数据备份 / 恢复 / 无引用档案回收 */
    if ($('btnSetDataBackup')) $('btnSetDataBackup').onclick = () => {
      dataApi('$backup', { method: 'POST' }).then(j => {
        if (!j || !j.ok) throw new Error((j && j.reason) || '备份失败');
        OD.ui.toast('📦 已备份 data/ + worlds/ + bgm/ → ' + (j.dir || 'data/backups/'), 'ok');
        loadBackups();
      }).catch(e => OD.ui.toast('备份失败：' + ((e && e.message) || e), 'warn'));
    };
    if ($('btnSetDataRestore')) $('btnSetDataRestore').onclick = () => {
      const sel = $('setBkSel');
      const name = sel && sel.value;
      if (!name) { OD.ui.toast('先选一个备份（没有就点「📦 立即备份」）', 'warn'); return; }
      OD.ui.confirmDlg('恢复本机数据', '用备份 <b>' + OD.ui.esc(name) + '</b> 覆盖当前 <b>data/ + worlds/ + bgm/</b>？<br>' +
        '恢复前会自动把当前状态再备份一次（出问题还能退回来）。恢复后页面会自动刷新。', () => {
        dataApi('$restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name }) })
          .then(j => {
            if (!j || !j.ok) throw new Error((j && j.reason) || '恢复失败');
            OD.ui.toast('♻ 已恢复备份（当前状态先备份为 ' + (j.safety || '安全备份') + '），正在刷新…', 'ok');
            setTimeout(() => { try { location.reload(); } catch (e) {} }, 900);
          }).catch(e => OD.ui.toast('恢复失败：' + ((e && e.message) || e), 'warn'));
      }, '恢复');
    };
    if ($('btnSetDataGc')) $('btnSetDataGc').onclick = () => {
      dataApi('$gc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apply: false }) })
        .then(j => {
          const list = (j && j.orphans) || [];
          if (!list.length) { OD.ui.toast('没有无引用的档案目录（' + ((j && j.refs && j.refs.length) || 0) + ' 份被引用）', 'ok'); return; }
          const names = list.slice(0, 6).map(x => '· ' + x.id + '（' + fmtKB(x.bytes) + '）').join('<br>') + (list.length > 6 ? '<br>…' : '');
          OD.ui.confirmDlg('清理无引用档案', '发现 <b>' + list.length + '</b> 个没有任何索引/存档引用的档案目录：<br>' + names +
            '<br><br>只删这些目录，<b>worlds/、bgm/ 不动</b>。继续？', () => {
            dataApi('$gc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apply: true }) })
              .then(r => {
                if (!r || !r.ok) throw new Error((r && r.reason) || '清理失败');
                OD.ui.toast('🧹 已删 ' + r.deleted + ' 个无引用档案目录（释放 ' + fmtKB(r.freed) + '）', 'ok');
              }).catch(e => OD.ui.toast('清理失败：' + ((e && e.message) || e), 'warn'));
          }, '清理');
        }).catch(e => OD.ui.toast('读取失败：' + ((e && e.message) || e), 'warn'));
    };
    loadBackups();
    const gcBtn = $('btnSetGc');
    if (gcBtn) gcBtn.onclick = () => {
      const r = OD.store.gcCampaigns(null);
      const rep = OD.store.storageReport ? OD.store.storageReport() : { totalKB: 0 };
      OD.ui.toast(r.removed.length
        ? '已回收 ' + r.removed.length + ' 份旧档案（释放 ' + Math.round(r.freed / 1024) + 'KB），当前占用 ' + rep.totalKB + 'KB'
        : '没有可回收的旧档案（当前占用 ' + rep.totalKB + 'KB）', r.removed.length ? 'ok' : 'warn');
    };
    $('btnSetClearSaves').onclick = () => {
      // 2026-08-30：存档 + 冒险档案缓存一并清除（旧测试数据；重新建团将重新生成档案）
      OD.ui.confirmDlg('清除存档与档案缓存', '将清空 saves/ 全部 ' + (OD.store.saveSlots || 10) + ' 个槽位 + campaigns/ 全部冒险档案缓存（下次建团重新生成）。角色库不受影响。', () => {
        OD.store.clearSaves();
        OD.store.clearCampaigns();
        OD.ui.toast('存档与档案缓存已清空', 'warn');
      }, '清除');
    };
  }

  $('btnSetSave').onclick = () => {
    collect();
    OD.store.saveSettings(form);
    dirty = false;
    OD.ui.toast('设置已保存', 'ok');
    try { if (OD.artNet && OD.artNet.publishSettings) OD.artNet.publishSettings(); } catch (e) {}
    /* 2026-10-05 用户 I-4：战斗里也能进设置 ⇒ 返回要回到**战斗界面**（原来只认 game/main）。 */
    const target = from === 'game' ? 'game' : (from === 'battle' ? 'battle' : 'main');   // 2026-09-28：`from === 'start'`（建团页）随单机模式一起删
    OD.router.show(target);
  };
  $('btnSetDefault').onclick = () => {
    collect();
    const key = form.llm.apiKey;   // 恢复默认不清 API Key
    /* ⚠ 2026-10-14 修真 bug：原来取的是 `OD.store.getSettings()`——那是**当前值**（默认值 merge 存档），
       点「恢复默认值」等于把表单原样拷一遍 ⇒ 一点作用都没有（老档的音乐音量永远拉不回新默认）。
       现在取 `defaultSettings()`（真默认值快照）。 */
    const def = OD.store.defaultSettings ? OD.store.defaultSettings() : JSON.parse(JSON.stringify(form));
    def.llm.apiKey = key;
    form = def;
    if (!form.ui) form.ui = { theme: (OD.theme && OD.theme.DEFAULT) || 'darkgold' };
    /* 外观也是"实时轨"：恢复默认必须当场把主题也切回去（否则只回表单、画面不变）。 */
    if (OD.theme) OD.theme.save(form.ui.theme);
    renderGroups();
    /* 2026-10-14 用户真机第 3 条：「恢复默认滑块回了，**但是没有赋值**」——三轨音量是**实时轨**
       （三条滑块本来就拖动即落盘）⇒ 恢复默认也必须当场赋值（落盘 + 声音跟手），
       否则玩家看到的是「滑块回了、BGM 没变、刷新又打回旧值」。
       其余项仍按面板契约等「保存并返回」——文案里写明，别让人以为全都生效了。 */
    applyAudioDefaults(def.audio);
    OD.ui.toast('已恢复默认值（保留 API Key）· 声音与外观已立即生效；其余项点「保存并返回」后生效', 'warn');
  };

  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('beforeunload', e => {
      if (!dirty) return;
      e.preventDefault();
      e.returnValue = '';
      return '';
    });
  }
  /** 联机：房主 art.settings 到达时，若设置页开着就重画 art 组（客机只读）。 */
  function refreshArt() {
    try { if (OD.router && OD.router.current === 'settings') renderGroups(); } catch (e) {}
  }
  function onArtStatus(d) {
    const el = $('artSvcStatus');
    if (!el || !d) return;
    el.className = 'badge ' + (d.ok ? 'green' : '');
    el.textContent = d.ok ? ('✅ ' + (d.state === 'stopped' ? '已停止' : '已连接')) : ('⚪ ' + (d.reason || '状态更新'));
  }
  return { openFrom, show, leaveGuard, isDirty: () => dirty, refreshArt, onArtStatus };
})();
