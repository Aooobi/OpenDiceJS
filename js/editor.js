/* ============================================================
   editor.js · 角色编辑器（07 文档，8 步向导）
   移植自 UI原型/角色编辑器.html；数据引用 data.js
   保存 → store.characters（characters/角色名.json）
   ============================================================ */
var OD = window.OD || {};

OD.panelEditor = (function () {
  const $ = id => document.getElementById(id);
  const { RACES, CLASSES, BACKGROUNDS, SPELLS, RECOMMEND, PRESETS, ATTRS, COST, ANAME, mod, fmt } = OD;

  /* ================= 状态 ================= */
  const S = {
    step: 0, fromPreset: null,
    race: null, subrace: null, cantrip: null, breath: null,
    cls: null, skills: [], bg: null,
    attrs: { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 },
    p2: 'str', p1: 'con',
    spells: { cantrips: [], level1: [] },
    name: '', avatarUrl: null, fullUrl: null, appearance: '',
    saved: false, maxStep: 0,
    /* 2026-09-23 角色管理界面（用户第 1 项）：编辑已有角色
       editId = 正在编辑的原角色 id（保存时**必须沿用**，否则每次保存都攒出一条新角色）
       orig   = 原角色对象（保存时继承"向导管不到的字段"：专长 / 2 环以上法术 / 剩余次数…）
       attrFinal = **老档语义**：该记录的 `attributes` 已经是"含种族与背景加值的最终值"，
                   而老档没有 `attrPlan`（背景 +2/+1 分配没存过）⇒ 反算会猜错，
                   所以这类记录一律「原样显示、不再叠加种族/背景」——绝不静默改动玩家数值。 */
    editId: null, orig: null, attrFinal: false
  };

  function open(opts) {
    reset();
    S.from = (opts && opts.from) || null;   // 2026-08-28 客机多人面板进入：保存/返回回多人面板
    if (opts && opts.char) loadChar(opts.char);   // 2026-09-23：从角色管理/选人弹层进"编辑已有角色"
    if (S.editId) { S.step = 1; S.maxStep = Math.max(S.maxStep, 1); }   // 2026-09-24：编辑态跳过【出身】步骤
    render();
    OD.router.show('editor');
    $('headerTitle').textContent = S.editId ? '角色编辑' : '角色建立';
  }
  /** 返回来源（多人面板 from:'mp' → 回多人 + 刷新角色选择；角色管理 from:'roster' → 回管理页） */
  function backTo() {
    if (S.from === 'mp') {
      OD.router.show('multiplayer');
      if (OD.panelMultiplayer && OD.panelMultiplayer.onEditorSaved) OD.panelMultiplayer.onEditorSaved();
    } else if (S.from === 'roster') {
      OD.router.show('roster');
      if (OD.panelRoster) OD.panelRoster.refresh();
    } else {
      OD.router.show('main');   // 2026-09-28：单机建团面板已删（归档在项目外）——无来源时回主菜单，别指向不存在的面板
    }
  }
  function reset() {
    Object.assign(S, {
      step: 0, fromPreset: null, race: null, subrace: null, cantrip: null, breath: null,
      cls: null, skills: [], bg: null, level: 1,   // 等级（预设可带 Lv9 如莉娜；新建默认 Lv1）
      attrs: { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 },
      p2: 'str', p1: 'con', spells: { cantrips: [], level1: [] },
      name: '', avatarUrl: null, fullUrl: null, appearance: '', saved: false, maxStep: 0,
      editId: null, orig: null, attrFinal: false
    });
  }

  /* ================= 编辑已有角色（2026-09-23） =================
     背景：角色库里 `race/cls/bg` 存的是**名字**（不是 id），`attributes` 存的是**最终值**
     （= 购点基础 + 种族加值 + 背景 +2/+1），而向导的 finalAttr() 会再叠一次种族/背景。
     ⇒ 载入时必须**反算回基础值**，否则每编辑一次属性就自动涨一次（滚雪球）。
     老档没有 `attrPlan`（背景加值分配没存过）⇒ 把 p2/p1 置空（向导不再加背景加值），
     这样 `finalAttr()` 仍精确等于原值（不加任何东西），不会篡改老角色的属性。 */
  function loadChar(c) {
    S.editId = c.id;
    S.orig = c;
    S.name = c.name || '';
    S.appearance = String(c.appearance || '');
    S.level = c.level || 1;
    S.race = (RACES.find(r => r.name === c.race) || {}).id || null;
    S.cls = (CLASSES.find(x => x.name === c.cls) || {}).id || null;
    S.bg = (BACKGROUNDS.find(b => b.name === c.bg) || {}).id || null;
    S.subrace = c.subrace || null;
    S.cantrip = c.cantrip || null;
    S.breath = c.breath || null;
    if (!S.race) OD.ui.toast('⚠ 原角色种族「' + (c.race || '?') + '」已不在数据表中，需重新选择', 'warn');
    if (!S.cls) OD.ui.toast('⚠ 原角色职业「' + (c.cls || '?') + '」已不在数据表中，需重新选择', 'warn');
    if (!S.bg) OD.ui.toast('⚠ 原角色背景「' + (c.bg || '?') + '」已不在数据表中，需重新选择', 'warn');
    // 技能：库里存的是 职业+背景+种族自动熟练 的并集；向导保存时会自己并回种族熟练 ⇒ 载入先剥掉
    const raceSkills = (() => { const r = RACES.find(x => x.id === S.race); return (r && Array.isArray(r.raceSkills)) ? r.raceSkills : []; })();
    S.skills = (c.skills || []).filter(sk => raceSkills.indexOf(sk) === -1);
    // 属性：老档（attrFinal）原样使用，属性面板里直接改；新档从"最终值"反算回购点基础值
    const plan = c.attrPlan || null;
    if (!plan || plan.final) {
      /* 老档 / 由老版本建的角色：`attributes` 就是最终值，**不反算、不叠加**（见 S.attrFinal 注释）。
         反算会猜错（背景 +2/+1 的分配当年没存），clamp 到购点区间还会静默改掉玩家数值。 */
      S.attrFinal = true;
      S.p2 = null; S.p1 = null;
      const keep = {};
      ATTRS.forEach(a => { keep[a.k] = (c.attributes && c.attributes[a.k] != null) ? c.attributes[a.k] : 8; });
      S.attrs = keep;
    } else {
      S.attrFinal = false;
      S.p2 = plan.p2 || null;
      S.p1 = plan.p1 || null;
      const rb = raceBonus();
      const base = {};
      ATTRS.forEach(a => {
        const fin = (c.attributes && c.attributes[a.k] != null) ? c.attributes[a.k] : 8;
        let v = fin - (rb[a.k] || 0);
        if (S.p2 === a.k) v -= 2;
        if (S.p1 === a.k) v -= 1;
        base[a.k] = Math.max(8, Math.min(15, v));   // 购点区间（向导 bump 的合法范围）
      });
      S.attrs = base;
    }
    // 法术：向导只负责 戏法 + 1 环；2 环以上原样留在 S.orig 里，保存时深合并回去
    const sp = (c.spells && typeof c.spells === 'object') ? c.spells : {};
    S.spells = { cantrips: (sp.cantrips || []).slice(), level1: (sp.level1 || []).slice() };
    S.saved = false;
  }

  /* ================= 派生计算 ================= */
  function raceBonus() {
    /* 老档（S.attrFinal）：attributes 已是最终值，种族/背景**一律不再叠加** */
    if (S.attrFinal) return { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
    const b = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
    const r = RACES.find(x => x.id === S.race);
    if (!r) return b;
    for (const k in r.bonus) if (ANAME[k]) b[k] += r.bonus[k];
    if (S.subrace) {
      const sr = (r.subraces || []).find(x => x.id === S.subrace);
      if (sr) for (const k in sr.bonus) b[k] += sr.bonus[k];
    }
    return b;
  }
  function finalAttr() {
    const f = {}, rb = raceBonus();
    for (const a of ATTRS) f[a.k] = S.attrs[a.k] + rb[a.k] + (S.p2 === a.k ? 2 : 0) + (S.p1 === a.k ? 1 : 0);
    return f;
  }
  function attrSources(k) {
    const srcs = [], rb = raceBonus();
    if (rb[k]) srcs.push('种族' + fmt(rb[k]));
    if (S.p2 === k) srcs.push('背景+2');
    if (S.p1 === k) srcs.push('背景+1');
    return srcs;
  }
  function spent() { let t = 0; for (const a of ATTRS) t += (COST[S.attrs[a.k]] || 0); return t; }   // 老档属性可能 >15（无购点价）→ 按 0 计，避免 NaN
  /** 熟练加值（2026-08-29 按经验表 1-20 查：1-4 +2 / 5-8 +3 / 9-12 +4 / 13-16 +5 / 17-20 +6） */
  const profBonus = lv => (OD.PROF_BY_LEVEL && OD.PROF_BY_LEVEL[lv]) || 4;
  function derived() {
    const c = curCls(), f = finalAttr();
    const lv = S.level || 1;
    const avg = { 6: 4, 8: 5, 10: 6, 12: 7 }[parseInt(String(c ? c.hitDice : 'd8').slice(1))] || 5;
    return {
      hp: c ? c.baseHp + (lv - 1) * (avg + mod(f.con)) : '—',   // 每级平均生命骰 + 体质修正（简化不掷骰）
      ac: 10 + mod(f.dex),
      atk: c ? profBonus(lv) + mod(f[c.primary]) : '—',   // 熟练加值随等级
      dmg: c ? c.weapon.dice + fmt(mod(f[c.weapon.ability])) : '—',
      speed: S.race ? RACES.find(r => r.id === S.race).speed + (S.subrace === 'wood-elf' ? 5 : 0) : '—',
      size: S.race ? RACES.find(r => r.id === S.race).size : '—'
    };
  }
  const curRace = () => RACES.find(r => r.id === S.race);
  const curCls = () => CLASSES.find(c => c.id === S.cls);
  const curBg = () => BACKGROUNDS.find(b => b.id === S.bg);
  const raceHasSub = () => { const r = curRace(); return !!(r && r.subraces && r.subraces.length); };
  const isCaster = clsId => !!(SPELLS[clsId] && (SPELLS[clsId].pickCantrips > 0 || SPELLS[clsId].pickLevel1 > 0));

  function raceInnate() {
    const r = curRace();
    if (!r) return null;
    if (S.subrace && r.subraces) {
      const sr = r.subraces.find(x => x.id === S.subrace);
      if (sr && sr.innateSpell) return sr.innateSpell;
    }
    return r.innateSpell || null;
  }
  const raceSpellOpts = () => { const sp = raceInnate(); return sp ? sp.options : []; };
  const hasRaceSpellPick = () => raceSpellOpts().length > 0;
  const raceSpellSel = () => {
    const sp = raceInnate();
    if (!sp) return null;
    return sp.type === 'cantrip' ? S.cantrip : S.breath;
  };
  const raceSpellName = () => {
    const sp = raceInnate(), sel = raceSpellSel();
    if (!sp || !sel) return '';
    const o = sp.options.find(x => x.id === sel);
    return o ? o.name : '';
  };
  const hasAnySpellPick = () => hasRaceSpellPick() || (curCls() && isCaster(curCls().id));
  function spellDone() {
    if (hasRaceSpellPick() && !(S.cantrip || S.breath)) return false;
    if (curCls() && isCaster(curCls().id)) {
      const sp = SPELLS[S.cls];
      // 2026-09-07 表驱动职业（邪术师）：L1 选择数 = 官方职业表值（known[0]/cantrips[0]）——严格相等；
      // 无表职业维持下限宽松（旧公式可超）
      const clsDef = OD.CLASSES.find(x => x.id === curCls().id);
      const strict = !!(clsDef && clsDef.spellTable);
      if (strict ? S.spells.cantrips.length !== sp.pickCantrips : S.spells.cantrips.length < sp.pickCantrips) return false;
      if (strict ? S.spells.level1.length !== sp.pickLevel1 : S.spells.level1.length < sp.pickLevel1) return false;
    }
    return true;
  }

  /* ================= 步骤链 ================= */
  function stepChain() {
    /* 2026-09-24 用户第 2 项：**编辑已有角色时不提供【出身】步骤**——
       那一页的「✦ 从预设角色开始 · 当前世界书提供 N 名可直选角色」会整体覆盖当前角色
       （用户实测：编辑时点一下就换人了）。编辑态直接从「种族」开始，也就没有回头路可走。 */
    const chain = S.editId ? [] : [{ s: 0, label: '出身' }, { s: 0.5, label: '预设', cond: true }];
    chain.push({ s: 1, label: '种族' });
    const r = curRace();
    if (r && r.subraces && r.subraces.length) chain.push({ s: 2, label: '亚种' });
    chain.push({ s: 4, label: '职业' });
    if (hasAnySpellPick()) chain.push({ s: 4.5, label: '法术', cond: true });
    chain.push({ s: 5, label: '背景' }, { s: 6, label: '属性' }, { s: 6.5, label: '角色名' }, { s: 6.7, label: '外貌' }, { s: 7, label: '确认' });
    return chain;
  }
  function stepDone(s) {
    switch (s) {
      case 0: return S.maxStep >= 1;
      case 0.5: return !!S.fromPreset;
      case 1: return !!S.race;
      case 2: return raceHasSub() && !!S.subrace;
      case 4: return !!S.cls;
      case 4.5: return spellDone();
      case 5: return !!S.bg;
      case 6: return S.maxStep >= 6;
      case 6.5: return !!S.name.trim();
      case 6.7: return S.maxStep >= 6.7;   // 外貌可留空，但必须经过这一步
      case 7: return S.saved;
    }
    return false;
  }
  function stepUnlocked(s) {
    const chain = stepChain();
    const idx = chain.findIndex(c => c.s === s);
    if (idx < 0) return false;
    for (let i = 0; i < idx; i++) if (!stepDone(chain[i].s)) return false;
    return true;
  }

  /* ================= 各步渲染 ================= */
  function bonusText(b) {
    const parts = Object.entries(b).filter(([, v]) => v).map(([k, v]) => {
      if (k === '自由加点') return '自选两项各 +1';
      return (ANAME[k] || k) + fmt(v);
    });
    return parts.length ? parts.join(' ') : '无加成';
  }
  const esc = OD.ui.esc;

  function renderStep0() {
    $('edLeft').innerHTML = '<div class="listhead">出 身</div>';
    $('edRight').innerHTML = `
      <div class="card"><h2>出身</h2>
        <p class="desc">选择自定义创建，或直接从当前世界书提供的预设角色开始（已带推荐加点）。</p>
        <div class="entry">
          <div class="entrycard" onclick="OD.panelEditor.startCustom()">
            <div class="ec-main">＋ 自定义创建</div>
            <div class="ec-sub">完整走一遍种族 → 职业 → 背景 → 属性</div>
          </div>
          <div class="entrycard" onclick="OD.panelEditor.goStep(0.5)">
            <div class="ec-main">✦ 从预设角色开始</div>
            <div class="ec-sub">当前世界书 · 遗忘大陆提供 ${PRESETS.length} 名可直选角色</div>
          </div>
        </div>
      </div>`;
    hideNext();
  }
  function renderStepPreset() {
    $('edLeft').innerHTML = '<div class="listhead">预 设 角 色</div>';
    $('edRight').innerHTML = `
      <div class="card"><h2>从预设角色开始</h2>
        <p class="desc">选择后直接进入属性微调（可全部调整）。这些角色来自当前所选世界书。</p>
      </div>` +
      PRESETS.map(p => `
        <div class="card presetcard" onclick="OD.panelEditor.loadPreset('${p.id}')">
          <div class="avatar">${p.avatar}</div>
          <div><div class="pp-name">${esc(p.name)}</div>
          <div class="pp-sub">${esc(p.note)}</div></div>
        </div>`).join('');
    hideNext();
  }
  function renderStep1() {
    $('edLeft').innerHTML = '<div class="listhead">种 族</div>' +
      RACES.map(r => `
        <div class="listitem ${S.race === r.id ? 'sel' : ''}" onclick="OD.panelEditor.pickRace('${r.id}')">
          <div class="li-name">${r.name}</div>
          <div class="li-sub">${bonusText(r.bonus)}${r.subraces ? ' · 有亚种' : ''}${r.innateSpell ? ' · 有特殊选择' : ''}</div>
        </div>`).join('');
    const r = curRace();
    $('edRight').innerHTML = r ? `
      <div class="card"><h2>${r.name}</h2>
        <div class="row">
          <span class="badge">速度 ${r.speed} 尺</span>
          <span class="badge">${r.size}</span>
          <span class="badge gold">${bonusText(r.bonus)}</span>
        </div>
        ${r.features.map(f => `<div class="feat"><b>${f.n}</b>　${f.d}</div>`).join('')}
        ${r.subraces ? `<div class="hint">✦ 该种族有亚种，下一步选择</div>` : ''}
        ${r.innateSpell && (!r.subraces || r.innateSpell.type === 'breath') ? `<div class="hint">✦ 有${r.innateSpell.label}，将在"法术"步骤选择</div>` : ''}
      </div>`
      : '<div class="card"><p class="desc">← 从左侧选择一个种族</p></div>';
    setNext(nextFromRace(), '下一步');
  }
  function renderStep2() {
    const r = curRace();
    $('edLeft').innerHTML = '<div class="listhead">亚 种 · ' + r.name + '</div>' +
      r.subraces.map(sr => `
        <div class="listitem ${S.subrace === sr.id ? 'sel' : ''}" onclick="OD.panelEditor.pickSubrace('${sr.id}')">
          <div class="li-name">${sr.name}</div>
          <div class="li-sub">${bonusText(sr.bonus)}</div>
        </div>`).join('');
    const sr = (r.subraces || []).find(x => x.id === S.subrace);
    $('edRight').innerHTML = sr ? `
      <div class="card"><h2>${sr.name}</h2>
        <div class="row"><span class="badge gold">${bonusText(sr.bonus)}</span></div>
        ${sr.features.map(f => `<div class="feat"><b>${f.n}</b>　${f.d}</div>`).join('')}
        ${sr.innateSpell ? `<div class="hint">✦ ${sr.innateSpell.label}：${sr.innateSpell.desc}（后续"法术"步骤选择）</div>` : ''}
      </div>` : '<div class="card"><p class="desc">← 选择亚种</p></div>';
    setNext(4, '下一步');
  }
  function renderStep4() {
    $('edLeft').innerHTML = '<div class="listhead">职 业</div>' +
      CLASSES.map(c => `
        <div class="listitem ${S.cls === c.id ? 'sel' : ''}" onclick="OD.panelEditor.pickClass('${c.id}')">
          <div class="li-name">${c.name}</div>
          <div class="li-sub">${c.hitDice} · 主属性 ${ANAME[c.primary]}</div>
        </div>`).join('');
    const c = curCls();
    $('edRight').innerHTML = c ? `
      <div class="card"><h2>${c.name}</h2>
        <div class="row">
          <span class="badge">生命骰 ${c.hitDice}（基础 ${c.baseHp} HP）</span>
          <span class="badge">熟练 +2</span>
          <span class="badge gold">主属性 ${ANAME[c.primary]}</span>
          <span class="badge">豁免 ${c.saving.join(' / ')}</span>
          <span class="badge">默认武器 ${c.weapon.name} ${c.weapon.dice}</span>
        </div>
        <h3>职业特性</h3><div class="feat">${c.feature}</div>
        <h3>技能池（可选 ${skillPickCount()} 项${halfElfExtra() ? ' · 半精灵多才多艺 +2' : ''}）</h3>
        <div class="skills">${c.skills.map(sk =>
          `<span class="skillchip ${S.skills.includes(sk) ? 'on' : ''}" onclick="OD.panelEditor.toggleSkill('${sk}')">${sk}</span>`).join('')}</div>
        ${hasAnySpellPick() ? `<div class="hint">✦ 有可选的戏法/法术，下一步进入"法术"步骤选择</div>` : ''}
      </div>` : '<div class="card"><p class="desc">← 从左侧选择一个职业</p></div>';
    setNext(hasAnySpellPick() ? 4.5 : 5, '下一步', !(c && S.skills.length >= skillPickCount()));
  }
  function renderStepSpell() {
    /* 2026-09-18 用户③：建团法术面板重排
       ① 左栏**只放可选列表**（原来是"列表+已选摘要"混在一起）；已选状态用小标签标在行上
       ② 右侧**陈列全部已选法术的完整详情**（原来详情区只显示"最后点的那个"）
       ③ 职业戏法 / 1 级法术 / 种族天赋三块**显式分区**（表头 + 色条 + 计数） */
    const groups = [];
    if (hasRaceSpellPick()) {
      const sp = raceInnate(), sel = raceSpellSel();
      groups.push({ label: `种族天赋 · ${sp.label}`, key: 'race', kind: 'race',
        need: 1, have: sel ? 1 : 0,
        list: sp.options.map(o => ({ id: o.id, name: o.name, desc: o.desc, sel: sel === o.id })) });
    }
    if (curCls() && isCaster(S.cls)) {
      const sp = SPELLS[S.cls];
      if (sp.pickCantrips > 0) {   // 游侠等无戏法职业不显示戏法分组
        groups.push({ label: '职业戏法', key: 'cantrips', kind: 'cantrip',
          need: sp.pickCantrips, have: S.spells.cantrips.length,
          list: sp.cantrips.map(o => ({ id: o.id, name: o.name, desc: o.desc, sel: S.spells.cantrips.includes(o.id) })) });
      }
      groups.push({ label: '1 级法术', key: 'level1', kind: 'level1',
        need: sp.pickLevel1, have: S.spells.level1.length,
        list: sp.level1.map(o => ({ id: o.id, name: o.name, desc: o.desc, sel: S.spells.level1.includes(o.id) })) });
    }
    const KIND_TXT = { race: '种族天赋', cantrip: '职业戏法', level1: '1 级法术' };
    $('edLeft').innerHTML = groups.map(g => {
      const done = g.have >= g.need;
      return `<div class="listhead sp-head sp-${g.kind}">${g.label}
          <span class="sp-count ${done ? 'done' : ''}">已选 ${g.have} / ${g.need}${done ? ' ✓' : ''}</span></div>` +
        g.list.map(o => `
        <div class="listitem sp-item ${o.sel ? 'sel' : ''}" data-spkind="${g.kind}" onclick="OD.panelEditor.toggleSpell('${g.key}','${o.id}')">
          <div class="li-name">${o.sel ? '✓ ' : ''}${o.name}</div>
          <div class="li-sub">${esc((o.desc || '').slice(0, 34))}${(o.desc || '').length > 34 ? '…' : ''}</div>
        </div>`).join('');
    }).join('');
    $('edRight').innerHTML = `
      <div class="card"><h2>戏法与法术</h2>
        <p class="desc">选择已习得的法术：种族天赋（天生戏法 / 吐息）与职业法术<b>在同一界面管理，随时可改</b>。
          左栏点名字选中 / 再点取消——右侧实时陈列你选到的全部内容。</p>
        <div id="spellSummary"></div>
      </div>`;
    updateSpellSummary();
    setNext(5, '下一步', !spellDone());
  }
  function updateSpellSummary() {
    /* 已选详情：按 种族天赋 / 职业戏法 / 1 级法术 三块分区陈列（标题 + 色条 + 计数 + 逐条完整描述） */
    const cards = [];
    const push = (kind, title, items) => {
      if (!items.length) return;
      cards.push('<div class="sp-group sp-' + kind + '">' +
        '<div class="sp-group-head">' + title + '<span class="sp-count">' + items.length + '</span></div>' +
        items.map(o => '<div class="cart-item"><div class="cart-head">' + esc(o.name) +
          '<span class="cart-kind">' + esc(o.kind) + '</span></div>' +
          '<div class="cart-desc">' + esc(o.desc || '') + '</div></div>').join('') + '</div>');
    };
    if (hasRaceSpellPick()) {
      const sp = raceInnate(), sel = raceSpellSel();
      const items = [];
      if (sel) { const o = findSpellById(sel) || (sp.options || []).find(x => x.id === sel); if (o) items.push({ kind: sp.label, name: o.name, desc: o.desc }); }
      if (!items.length) cards.push('<div class="sp-group sp-race"><div class="sp-group-head">种族天赋 · ' + esc(sp.label) +
        '<span class="sp-count">0</span></div><div class="sp-empty">尚未选择——回左栏「' + esc(sp.label) + '」区点一个</div></div>');
      else push('race', '种族天赋 · ' + esc(sp.label), items);
    }
    if (curCls() && isCaster(S.cls)) {
      const sp = SPELLS[S.cls];
      const pick = (ids, find, kind) => ids.map(id => { const o = find(id); return o ? { kind, name: o.name, desc: o.desc } : null; }).filter(Boolean);
      if (sp.pickCantrips > 0) push('cantrip', '职业戏法（' + S.spells.cantrips.length + ' / ' + sp.pickCantrips + '）',
        pick(S.spells.cantrips, id => sp.cantrips.find(x => x.id === id), '职业戏法'));
      push('level1', '1 级法术（' + S.spells.level1.length + ' / ' + sp.pickLevel1 + '）',
        pick(S.spells.level1, id => sp.level1.find(x => x.id === id), '1 级法术'));
    }
    const box = $('spellSummary');
    if (box) box.innerHTML = cards.join('') || '<div class="sp-empty">还没有选择任何法术</div>';
  }
  /* 法术 id 列表 → 中文名（**空值安全**）。2026-09-23：编辑已有角色后，库里可能留着
     当前职业法术列表里没有的 id（种族戏法 / 子职授予 / 旧版数据）——
     原来写的是 `.find(...).name`，遇到这种 id 会在渲染期直接抛 TypeError。 */
  function spellNames(ids, pool) {
    return (ids || []).map(i => { const o = (pool || []).find(x => x.id === i); return o ? o.name : i; }).join('、');
  }
  function findSpellById(id) {
    const sp = raceInnate();
    if (sp) { const o = sp.options.find(x => x.id === id); if (o) return o; }
    if (curCls() && isCaster(S.cls)) {
      const sp2 = SPELLS[S.cls];
      const o = sp2.cantrips.find(x => x.id === id) || sp2.level1.find(x => x.id === id);
      if (o) return o;
    }
    return null;
  }
  function renderStep5() {
    /* 2026-09-18 用户④：背景按 5e 不全书原文展示
       左栏 = 名字 + 技能/工具熟练（**这两个是机制项，玩家最需要**）+ 一点点 flavor
       右栏 = 官方引言 + 技能/工具/语言/装备 + 特性全文（原来只有一句白话特性） */
    const tag = (t, cls) => '<span class="tag' + (cls ? ' ' + cls : '') + '">' + esc(t) + '</span>';
    $('edLeft').innerHTML = '<div class="listhead">背 景</div>' +
      BACKGROUNDS.map(b => `
        <div class="listitem ${S.bg === b.id ? 'sel' : ''}" onclick="OD.panelEditor.pickBg('${b.id}')">
          <div class="li-name">${b.name}</div>
          <div class="li-sub">技能：${b.skills.join(' / ')}${b.tools && b.tools.length ? '　工具：' + b.tools.join(' / ') : ''}</div>
        </div>`).join('');
    const b = curBg();
    $('edRight').innerHTML = b ? `
      <div class="card">
        <h2>${b.name}</h2>
        <div class="bg-flavor">${esc(b.flavor || '')}</div>
        <div class="pvhead">熟练项 <span class="hint">技能熟练直接进角色卡（判定加值）；工具/语言为叙述依据</span></div>
        <div class="tagrow">
          ${b.skills.map(s => tag(s + ' 熟练', 'skill')).join('')}
          ${(b.tools || []).map(t => tag(t, 'tool')).join('')}
          ${b.langs ? tag(b.langs, 'lang') : ''}
        </div>
        <div class="pvhead">起始装备</div>
        <div class="bg-equip">${esc(b.equip || '')}</div>
        <div class="pvhead">特性</div>
        <div class="feat"><b>${esc(b.feature.n)}</b><div class="feat-d">${esc(b.feature.d)}</div></div>
      </div>` : '<div class="card"><p class="desc">← 从左侧选择一个背景</p></div>';
    setNext(6, '下一步', !b);
  }
  /* 角色名步骤（独立表单页：属性之后、确认之前） */
  function renderStep65() {
    const c = curCls(), r = curRace();
    const f = finalAttr(), d = derived();
    $('edLeft').innerHTML = '<div class="listhead">角 色 名</div>' +
      `<div class="listitem"><div class="li-name" id="edNameSum">${esc(S.name || '（未命名）')}</div>
       <div class="li-sub">${r ? r.name : ''}${S.subrace ? '·' + r.subraces.find(x => x.id === S.subrace).name : ''}
       ${c ? '·' + c.name : ''}${curBg() ? '·' + curBg().name : ''}</div></div>`;
    $('edRight').innerHTML = `
      <div class="card" style="border-color:var(--gold-border)">
        <h2 style="color:var(--gold)">给你的角色命名</h2>
        <p class="desc">名字会用于角色库、队伍列表与对话。想好了随时可回到这一步修改。</p>
        <input type="text" id="edName" class="name-input" placeholder="在这里输入角色名…（例如：灰羽、铁锤）" value="${esc(S.name)}">
      </div>
      <div class="card"><h3>角色摘要</h3>
        <div class="row">${ATTRS.map(a => `<span class="badge gold">${a.name} ${f[a.k]} (${fmt(mod(f[a.k]))})</span>`).join('')}</div>
        <div class="desc" style="margin-top:8px">${r ? r.name : ''}${S.subrace ? '·' + r.subraces.find(x => x.id === S.subrace).name : ''}
        ${raceSpellName() ? '· 种族天赋 ' + raceSpellName() : ''}
        ${c ? '· ' + c.name : ''} ${curBg() ? '· ' + curBg().name : ''}
        ${S.skills.length ? '· 技能：' + S.skills.join('、') : ''}
        ${isCaster(S.cls) && S.spells.cantrips.length ? '· 戏法：' + spellNames(S.spells.cantrips, SPELLS[S.cls].cantrips) : ''}</div>
      </div>
      <div class="card"><h3>派生值预览</h3>
        <div class="finalgrid">
          <div class="fcell"><div class="fl">HP</div><div class="fv">${d.hp}</div></div>
          <div class="fcell"><div class="fl">AC</div><div class="fv">${d.ac}</div></div>
          <div class="fcell"><div class="fl">攻击</div><div class="fv">${d.atk}</div></div>
          <div class="fcell"><div class="fl">伤害</div><div class="fv">${d.dmg}</div></div>
          <div class="fcell"><div class="fl">速度</div><div class="fv">${d.speed} 尺</div></div>
          <div class="fcell"><div class="fl">体型</div><div class="fv">${d.size}</div></div>
        </div>
      </div>`;
    const input = $('edName');
    input.oninput = () => {
      S.name = input.value;
      // 不整页重渲染（避免丢焦点），只更新左栏摘要/导航/按钮
      const sum = $('edNameSum');
      if (sum) sum.textContent = S.name || '（未命名）';
      $('edNavMid').textContent = navMidText();
      $('btnEdNext').disabled = !S.name.trim();
    };
    setNext(6.7, '下一步', !S.name.trim());
  }
  function renderStep67() {
    const c = curCls(), r = curRace();
    $('edLeft').innerHTML = '<div class="listhead">A I 外 貌</div>' +
      '<div class="listitem"><div class="li-name">' + esc(S.name || '未命名角色') + '</div>' +
      '<div class="li-sub">' + esc(r ? r.name : '') + (S.subrace && r ? '·' + esc((r.subraces.find(x => x.id === S.subrace) || {}).name || '') : '') +
      (c ? '·' + esc(c.name) : '') + '</div></div>';
    $('edRight').innerHTML = `
      <div class="card"><h2>AI 绘图外貌提示词</h2>
        <p class="desc">写清楚角色长相、发型/发色、眼睛、肤色、体型、穿着、气质和标志性特征。生成冒险插图时会把它和种族、职业、队伍、在场 NPC、当前区域/任务一起送进 ComfyUI。</p>
        <textarea id="edAppearance" rows="6" maxlength="400" style="width:100%" placeholder="例如：银灰色短发，灰蓝色眼睛，肤色偏白；旧皮甲外披深绿斗篷，左眼下有一道旧疤，神情克制">${esc(S.appearance || '')}</textarea>
        <div class="desc">可留空；留空时用种族/职业/头像做兜底。<span id="edAppearanceCount">${(S.appearance || '').length}/400</span></div>
        <div class="card" style="margin-top:12px;background:var(--bg-item)">
          <div class="desc">💡 这段描述对 AI 的权重很高，建议用具体的视觉词，而不是性格评价。以后也可以在冒险界面「队伍 → 角色卡」里随时修改。</div>
        </div>
      </div>
      <div class="card"><h2>提示词预览</h2>
        <div class="desc">最终提示词会自动加上种族/${esc(c ? c.name : '职业')}、队伍、当前区域、NPC、任务和内置西幻/DND 风格。</div>
      </div>`;
    const ap = $('edAppearance');
    if (ap) ap.oninput = () => {
      S.appearance = String(ap.value || '').slice(0, 400);
      const n = $('edAppearanceCount');
      if (n) n.textContent = S.appearance.length + '/400';
    };
    setNext(7, '下一步：确认与形象', false);
  }
  function renderStep6() {
    const c = curCls(), rec = c ? RECOMMEND[c.id] : null;
    const remain = 27 - spent();
    const f = finalAttr(), d = derived();
    $('edLeft').innerHTML = '<div class="listhead">属 性 加 点</div>' +
      ATTRS.map(a => {
        const srcs = attrSources(a.k);
        return `
        <div class="attrline">
          <div class="an">${a.name}</div>
          <div class="av">${f[a.k]}</div>
          <div class="am">修正 ${fmt(mod(f[a.k]))}</div>
          <button class="btn" onclick="OD.panelEditor.bump('${a.k}',-1)">−</button>
          <button class="btn" onclick="OD.panelEditor.bump('${a.k}',1)">＋</button>
          <div class="srcs">${srcs.map(s => `<span class="badge gold">${s}</span>`).join('')}
            ${srcs.length ? '' : '<span class="badge">购点 ' + COST[S.attrs[a.k]] + ' 点</span>'}</div>
        </div>`;
      }).join('') +
      `<div class="hint">购点剩余 <b class="pts ${remain < 0 ? 'neg' : ''}" id="ptsNum">${remain}</b> / 27　（15=9 点 … 8=0 点）</div>` +
      (S.attrFinal ? `<div class="hint" style="color:var(--text-sub)">该角色来自旧存档：属性显示的是<b>最终值</b>（当年没记录种族/背景加值的分配），这里的增减会直接生效。</div>` : '');
    $('edRight').innerHTML = `
      ${rec ? `<div class="reco-bar">
        <span class="rt">✦ 推荐（${c.name}）：</span>
        <span class="rv">${ATTRS.map(a => `${a.name}${rec.attrs[a.k]}`).join('　')}</span>
        <button class="action" onclick="OD.panelEditor.applyRecommend()">应用推荐</button>
      </div>` : ''}
      <div class="card"><h2>实时派生预览</h2>
        <div class="finalgrid">
          <div class="fcell"><div class="fl">生命值 HP</div><div class="fv">${d.hp}</div></div>
          <div class="fcell"><div class="fl">护甲等级 AC</div><div class="fv">${d.ac}</div></div>
          <div class="fcell"><div class="fl">攻击加值</div><div class="fv">${d.atk}</div></div>
          <div class="fcell"><div class="fl">伤害</div><div class="fv">${d.dmg}</div></div>
          <div class="fcell"><div class="fl">速度</div><div class="fv">${d.speed} 尺</div></div>
          <div class="fcell"><div class="fl">体型</div><div class="fv">${d.size}</div></div>
        </div>
      </div>
      <div class="card"><h3>当前设定</h3>
        <div class="desc">${S.race ? RACES.find(r => r.id === S.race).name : ''}${S.subrace ? '·' + RACES.find(r => r.id === S.race).subraces.find(x => x.id === S.subrace).name : ''}
        ${raceSpellName() ? '· 种族天赋 ' + raceSpellName() : ''}
        ${c ? '· ' + c.name : ''} ${curBg() ? '· ' + curBg().name : ''}
        ${S.skills.length ? '· 技能：' + S.skills.join('、') : ''}
        ${isCaster(S.cls) && S.spells.cantrips.length ? '· 戏法：' + spellNames(S.spells.cantrips, SPELLS[S.cls].cantrips) : ''}
        ${isCaster(S.cls) && S.spells.level1.length ? '· 1 级：' + spellNames(S.spells.level1, SPELLS[S.cls].level1) : ''}</div>
      </div>`;
    setNext(6.5, '下一步', remain < 0);
  }
  function renderStep7() {
    const f = finalAttr(), d = derived(), c = curCls(), r = curRace();
    $('edLeft').innerHTML = '<div class="listhead">确 认 与 形 象</div>' +
      `<div class="listitem"><div class="li-name">${S.name || '未命名角色'}</div>
       <div class="li-sub">${r ? r.name : ''}${S.subrace ? '·' + r.subraces.find(x => x.id === S.subrace).name : ''}
       ${c ? '·' + c.name : ''}${curBg() ? '·' + curBg().name : ''}</div></div>`;
    $('edRight').innerHTML = `
      <div class="card"><h2>角色名 <span class="badge gold">${esc(S.name || '未命名（可回"角色名"步骤修改）')}</span></h2></div>
      <div class="card"><h2>形象（2D · 上传图片）</h2>
        <p class="desc">图片将保存到游戏根目录 images/ 下（编辑器模式与游戏模式路径由代码区分，07 文档）。</p>
        <div class="imgbox">
          <div class="imgup avatar">
            <div class="ph" onclick="document.getElementById('fileAvatar').click()">
              ${S.avatarUrl ? `<img src="${S.avatarUrl}">` : '<span class="ic">🖼</span>点击上传头像'}
            </div>
            <div class="cap">头像（方形，列表/对话用）</div>
          </div>
          <div class="imgup">
            <div class="ph" onclick="document.getElementById('fileFull').click()">
              ${S.fullUrl ? `<img src="${S.fullUrl}">` : '<span class="ic">🧍</span>点击上传全身照'}
            </div>
            <div class="cap">全身照（竖版，角色卡展示用）</div>
          </div>
          <input type="file" id="fileAvatar" accept="image/*" class="gone">
          <input type="file" id="fileFull" accept="image/*" class="gone">
        </div>
      </div>
      <div class="card"><h2>AI 绘图外貌提示词</h2>
        <p class="desc">用自己的话描述角色长相/穿着/气质；生图时会和种族、职业、队伍、在场 NPC、当前区域/剧情一起进提示词。</p>
        <textarea id="edAppearance" rows="3" maxlength="400" style="width:100%" placeholder="例如：银灰色短发、灰蓝色眼睛、旧皮甲外披深绿斗篷、左眼下有一道旧疤">${OD.ui.esc(S.appearance || '')}</textarea>
        <div class="desc">可留空；留空时用种族/职业/头像做兜底。</div>
      </div>
      <div class="card"><h2>最终预览</h2>
        <div class="row">${ATTRS.map(a => `<span class="badge gold">${a.name} ${f[a.k]} (${fmt(mod(f[a.k]))})</span>`).join('')}</div>
        <div class="finalgrid" style="margin-top:12px">
          <div class="fcell"><div class="fl">HP</div><div class="fv">${d.hp}</div></div>
          <div class="fcell"><div class="fl">AC</div><div class="fv">${d.ac}</div></div>
          <div class="fcell"><div class="fl">攻击</div><div class="fv">${d.atk}</div></div>
          <div class="fcell"><div class="fl">伤害</div><div class="fv">${d.dmg}</div></div>
          <div class="fcell"><div class="fl">豁免</div><div class="fv">${c ? c.saving.join('/') : '—'}</div></div>
          <div class="fcell"><div class="fl">技能</div><div class="fv" style="font-size:13px">${S.skills.join('、') || '—'}</div></div>
        </div>
        ${isCaster(S.cls) ? `<h3 style="margin-top:14px">习得法术</h3>
          <div class="desc">${S.spells.cantrips.length ? '戏法：' + spellNames(S.spells.cantrips, SPELLS[S.cls].cantrips) + '<br>' : ''}1 级：${spellNames(S.spells.level1, SPELLS[S.cls].level1)}</div>` : ''}
        <div class="okmark">✓ 数据合法（购点 ${27 - spent()} 余 · 数值完整）</div>
      </div>
      ${S.saved ? `<div class="card" style="border-color:var(--ok-border)"><span class="badge green">✓ 已保存 characters/${esc(S.name || '角色')}.json</span></div>` : ''}`;
    $('fileAvatar').onchange = (e) => { S.avatarUrl = e.target.files[0] ? URL.createObjectURL(e.target.files[0]) : null; renderStep7(); };
    $('fileFull').onchange = (e) => { S.fullUrl = e.target.files[0] ? URL.createObjectURL(e.target.files[0]) : null; renderStep7(); };
    const ap = $('edAppearance');
    if (ap) ap.oninput = () => { S.appearance = String(ap.value || '').slice(0, 400); };
    if (S.saved) {
      // 已保存：主按钮变"完成，返回建团"
      const b = $('btnEdNext');
      b.textContent = '✓ 完成，' + (S.from === 'roster' ? '返回角色管理' : '返回建团');
      b.className = 'nav success';
      b.dataset.done = '1';
      b.disabled = false;
      b.classList.remove('gone');
    } else {
      setNext(7, '保存角色', !S.name);
      $('btnEdNext').dataset.done = '0';
    }
  }

  function hideNext() { $('btnEdNext').classList.add('gone'); }
  function showNext() { $('btnEdNext').classList.remove('gone'); }
  function setNext(target, label, disabled) {
    showNext();
    const b = $('btnEdNext');
    b.textContent = label;
    b.dataset.target = target;
    b.disabled = !!disabled;
  }

  /* ================= 交互 ================= */
  function goStep(n) { S.step = n; S.maxStep = Math.max(S.maxStep, n); render(); }
  function startCustom() { S.fromPreset = null; goStep(1); }
  function pickRace(id) {
    /* 2026-09-23：**再点一次同一个种族 = 空操作**。原实现每次点击都清空技能/亚种/戏法——
       编辑已有角色时用户随手点一下自己的种族，就会把已选技能默默清掉（保存即丢失）。 */
    if (S.race === id) { render(); return; }
    S.race = id;
    const r = RACES.find(x => x.id === id);
    S.subrace = null; S.cantrip = null; S.breath = null;
    S.skills = [];   // 2026-09-01 换种族重选技能（种族技能来源不同）
    if (r.subraces && r.subraces.length) S.subrace = r.subraces[0].id;
    else if (r.innateSpell) S.breath = r.innateSpell.options[0].id;
    if (r.innateSpell && S.subrace === 'high-elf') S.cantrip = r.innateSpell.options[0].id;
    render();
  }
  function pickSubrace(id) {
    S.subrace = id;
    const sr = curRace().subraces.find(x => x.id === id);
    S.cantrip = null;
    if (sr && sr.innateSpell) S.cantrip = sr.innateSpell.options[0].id;
    render();
  }
  function pickClass(id) {
    const same = (S.cls === id);
    S.cls = id;
    /* 2026-09-23：同职业重选不清空已选技能/法术（编辑已有角色时点一下就掉法术，保存即丢失） */
    if (!same) { S.skills = []; S.spells = { cantrips: [], level1: [] }; }
    render();
  }
  /** 2026-09-01 熟练项：技能可选数 = 职业技能池（官方 skillPick）+ 半精灵多才多艺额外 2 项 */
  function skillPickCount() {
    const c = curCls();
    return (c ? (c.skillPick || 2) : 2) + halfElfExtra();
  }
  const halfElfExtra = () => (curRace() && curRace().raceSkills === 2 && S.cls) ? 2 : 0;   // 半精灵多才多艺（职业已选才计入——顺序：技能选择在职业之后）
  function toggleSkill(sk) {
    if (S.skills.includes(sk)) S.skills = S.skills.filter(x => x !== sk);
    else if (S.skills.length < skillPickCount()) S.skills.push(sk);
    render();
  }
  function pickBg(id) {
    S.bg = id;
    // 2026-09-01 背景技能并入熟练项（官方：背景提供 2 项技能熟练，不占职业名额）
    const b = BACKGROUNDS.find(x => x.id === id);
    if (b) b.skills.forEach(sk => { if (!S.skills.includes(sk)) S.skills.push(sk); });
    render();
  }
  function bump(k, d) {
    const v = S.attrs[k], nv = v + d;
    if (nv < 8 || nv > 15) return;
    if (spent() + COST[nv] - COST[v] > 27) return;
    S.attrs[k] = nv; render();
  }
  function applyRecommend() {
    const c = curCls(); if (!c) return;
    const rec = RECOMMEND[c.id];
    S.attrs = { ...rec.attrs };
    S.p2 = rec.p2; S.p1 = rec.p1;
    render();
  }
  function loadPreset(id) {
    const p = PRESETS.find(x => x.id === id);
    S.fromPreset = id; S.name = p.name;
    S.level = p.level || 1;   // 预设等级（莉娜 Lv9 等）
    S.race = p.race; S.subrace = p.subrace; S.cantrip = p.cantrip; S.breath = p.breath;
    S.cls = p.cls; S.skills = [...p.skills]; S.bg = p.bg;
    S.attrs = { ...p.attrs }; S.p2 = p.p2; S.p1 = p.p1;
    S.spells = p.spells ? JSON.parse(JSON.stringify(p.spells)) : { cantrips: [], level1: [] };   // 全环级复制（含预设 2-6 环）
    S.saved = false;
    goStep(6);
  }
  function toggleSpell(key, id) {
    if (key === 'race') {
      const sp = raceInnate();
      if (sp.type === 'cantrip') S.cantrip = id; else S.breath = id;
    } else {
      const sp = SPELLS[S.cls];
      const pick = key === 'cantrips' ? sp.pickCantrips : sp.pickLevel1;
      const arr = S.spells[key];
      if (arr.includes(id)) S.spells[key] = arr.filter(x => x !== id);
      else if (arr.length < pick) S.spells[key] = [...arr, id];
    }
    render();
    updateSpellSummary();   // 2026-09-18 用户③：详情改由右栏"已选全部陈列"承载（原来写 #spellDetail，
                            // 那个容器在这次改版里已被移除 —— 留着就是每次点选一次 null 报错）
  }

  /* ================= 保存（写 characters/） =================
     2026-09-23 角色管理界面：**编辑已有角色**（S.editId 非空）走"合并保存"——
     向导只管它管得到的东西（种族/职业/背景/购点属性/技能/戏法与 1 环/派生值），
     其余一律从原角色继承，避免"用向导编一次就掉特性"：
       · feats（专长）—— saveChar 原来硬编码 `feats: []`，直接编老角色会把专长清空
       · spells 的 2 环以上（升级链习得的，向导的列表里根本没有）
       · hp/maxHp —— 升级链才是权威（向导公式是"建卡时的平均生命骰近似"），编辑不重算
       · unlimitedSpells / isPlayer / isDead 等运行期标记
     只有属性派生的 AC / 攻击 / 伤害 / 速度 / 体型随编辑重算（它们本就该跟着属性走）。 */
  function saveChar() {
    if (S._saving) return;
    if (!S.name.trim()) { OD.ui.toast('请输入角色名', 'warn'); return; }
    const c = curCls(), r = curRace(), b = curBg();
    const f = finalAttr();
    const lv = S.level || 1;
    const prev = S.orig || null;
    const slotMax = c ? OD.slotsAtLevel(c.id, lv) : null;   // 职业法术位满表（升级/长休恢复基准）
    const data = {
      id: S.editId || (S.name + '-' + Date.now().toString(36)),
      name: S.name,
      appearance: String(S.appearance || '').slice(0, 400),
      appearancePrompt: prev ? (prev.appearance === String(S.appearance || '').slice(0, 400) ? String(prev.appearancePrompt || '') : '') : '',
      race: r ? r.name : '', subrace: S.subrace, cantrip: S.cantrip, breath: S.breath,
      cls: c ? c.name : '', skills: [...S.skills, ...(Array.isArray(r && r.raceSkills) ? r.raceSkills : [])],   // 2026-09-01 种族自动熟练并入（精灵察觉/半兽人威吓）
      bg: b ? b.name : '',
      attributes: f,
      attrPlan: { p2: S.p2, p1: S.p1, final: !!S.attrFinal },   // 2026-09-23：背景 +2/+1 的分配 + 是否"最终值语义"（编辑时精确反算属性用）
      level: lv,
      hp: derived().hp, maxHp: derived().hp, ac: derived().ac, attackBonus: derived().atk,
      damageDice: c ? c.weapon.dice : '', damageBonus: mod(f[c ? c.weapon.ability : 'str']),
      speed: derived().speed, size: derived().size,
      spellSlotMax: slotMax, spellSlots: slotMax ? JSON.parse(JSON.stringify(slotMax)) : {},
      hitDiceType: c ? (OD.CLASS_REST[c.id] || {}).hitDiceType : 8, hitDiceLeft: lv,
      feats: [],
      spells: isCaster(S.cls) ? JSON.parse(JSON.stringify(S.spells)) : null,   // 全环级写回（创建时只有 戏法+1环）
      isPlayer: true,
      avatarFile: 'images/' + S.name + '_avatar.png',
      fullFile: 'images/' + S.name + '_full.png'
    };
    if (prev) {
      // ① 专长 / 运行期标记：原样继承
      data.feats = Array.isArray(prev.feats) ? prev.feats.slice() : [];
      ['unlimitedSpells', 'isPlayer', 'isDead', 'owner', 'ai', 'prevOwner'].forEach(k => {
        if (prev[k] !== undefined) data[k] = prev[k];
      });
      // ② 法术：向导管 戏法/1环，其余环级从原角色深合并回来
      if (data.spells && prev.spells) {
        const merged = JSON.parse(JSON.stringify(S.spells));
        Object.keys(prev.spells).forEach(k => {
          if (k === 'cantrips' || k === 'level1') return;
          if (Array.isArray(prev.spells[k]) && prev.spells[k].length) merged[k] = prev.spells[k].slice();
        });
        data.spells = merged;
      }
      // ③ 生命值：升级链权威，不按向导公式重算（否则 L8 角色的 HP 会被"平均生命骰"改小/改大）
      data.maxHp = prev.maxHp != null ? prev.maxHp : data.maxHp;
      data.hp = prev.hp != null ? Math.max(0, Math.min(data.maxHp, prev.hp)) : data.maxHp;
      data.hitDiceType = prev.hitDiceType != null ? prev.hitDiceType : data.hitDiceType;
      data.hitDiceLeft = Math.min(prev.hitDiceLeft != null ? prev.hitDiceLeft : lv, lv);
      // ④ 法术位：上限按新等级重算，已用掉的部分保留（按新上限钳制；新出现的环级给满）
      if (slotMax) {
        const rem = {}, old = prev.spellSlots || {};
        Object.keys(slotMax).forEach(k => {
          rem[k] = (old[k] == null) ? slotMax[k] : Math.max(0, Math.min(slotMax[k], old[k]));
        });
        data.spellSlots = rem;
      } else {
        data.spellSlots = {};
        data.spellSlotMax = prev.spellSlotMax || null;
      }
    }
    const persist = () => {
      OD.store.saveCharacter(data);
      S.saved = true;
      S.editId = data.id;
      S.orig = data;
      S._saving = false;
      OD.ui.toast((prev ? '角色已更新：' : '角色已保存：') + S.name + '（characters/）', 'ok');
      // 2026-08-24 用户：保存角色后顺便关闭编辑器，返回建团面板（多人 from:'mp' 回多人面板）
      backTo();
    };
    /* 2026-11-21 用户：外貌保存时让 LLM 提炼成英文视觉提示词，存 appearancePrompt；
       多人同框时 art-context 优先用它，比每次临时翻中文更稳。失败不阻塞保存。 */
    let canRefine = false;
    try { canRefine = !!(OD.artPrompt && OD.artPrompt.refineCharacter && OD.llm && OD.llm.enabled && OD.llm.enabled() && data.appearance); } catch (e) { canRefine = false; }
    if (!canRefine) { persist(); return; }
    S._saving = true;
    OD.ui.toast('正在提炼外貌英文提示词…', 'item');
    OD.artPrompt.refineCharacter(data.appearance).then(out => {
      if (out && out.prompt) data.appearancePrompt = out.prompt;
      persist();
    }).catch(() => persist());
  }

  /* ================= 渲染入口 ================= */
  function render() {
    renderStepsBar();
    switch (S.step) {
      case 0: renderStep0(); break;
      case 0.5: renderStepPreset(); break;
      case 1: renderStep1(); break;
      case 2: renderStep2(); break;
      case 4: renderStep4(); break;
      case 4.5: renderStepSpell(); break;
      case 5: renderStep5(); break;
      case 6: renderStep6(); break;
      case 6.5: renderStep65(); break;
      case 6.7: renderStep67(); break;
      case 7: renderStep7(); break;
    }
    $('btnEdPrev').textContent = prevStepOf(S.step) === null ? backLabel() : '◂ 上一步';
    $('btnEdPrev').disabled = false;
    $('edNavMid').textContent = navMidText();
  }
  function renderStepsBar() {
    $('edSteps').innerHTML = stepChain().map(c => {
      const cur = S.step === c.s;
      const done = stepDone(c.s);
      const un = stepUnlocked(c.s);
      const cls = (cur ? ' on' : '') + (done && !cur ? ' done' : '') + (c.cond ? ' cond' : '') +
        (un && !cur ? ' clickable' : '');
      return `<span class="stepdot${cls}" ${un ? `onclick="OD.panelEditor.goStep(${c.s})" style="cursor:pointer"` : ''}>${c.label}</span>`;
    }).join('');
  }
  function nextFromRace() {
    if (raceHasSub()) return 2;
    return 4;
  }
  function navMidText() {
    const s = S.step;
    if (s === 1) return curRace() ? (raceHasSub() ? '下一步：选择亚种' : '下一步：选择职业') : '';
    if (s === 2) return '下一步：选择职业';
    if (s === 4) return hasAnySpellPick() ? '下一步：选择戏法与法术' : '下一步：选择背景';
    if (s === 4.5) return '下一步：选择背景';
    if (s === 5) return '下一步：属性加点';
    if (s === 6) return '下一步：角色命名';
    if (s === 6.5) return S.name.trim() ? '下一步：外貌' : '⚠ 先输入角色名（必填）';
    if (s === 6.7) return '下一步：确认与形象';
    if (s === 7) return S.saved ? '已保存' : '确认无误后保存';
    return '';
  }

  /* ================= 导航 =================
     2026-10-02 用户第 2 项（真机：「捏人界面不能自由地上一步——【🧙 角色管理】打开的面板不能上一步，
     而多人游戏房间 + 自定义角色那里又可以，这两个界面实际上是两个不同的界面，统一一下口径」）：
     **其实只有一个编辑器**（同一个 OD.panelEditor，只是 from 不同）。旧实现有两处不一致：
     ① 回退按**数值 -1**：职业(4) → 3，而 3 **不在步骤链上** ⇒ 渲染空白页（这就是"有些可以，有些不行"）；
     ② 编辑已有角色时（链上没有【出身】）在种族页点「◂ 上一步」直接**退出编辑**——文案说"上一步"、行为是"退出"。
     现在口径唯一：**回退目标 = 步骤链上比当前步小的最大那一步；已经在第一步时按钮文案写明回哪儿（点击才退出）**。 */
  function prevStepOf(cur) {
    const before = stepChain().map(c => c.s).filter(s => s < cur);
    return before.length ? before[before.length - 1] : null;
  }
  /** 第一步上的返回文案（回哪个面板由 from 决定——同一颗按钮，三个入口三种落点） */
  function backLabel() {
    if (S.from === 'mp') return '◂ 返回房间';
    if (S.from === 'roster') return '◂ 返回角色管理';
    return '◂ 返回主菜单';
  }
  $('btnEdPrev').onclick = () => {
    const p = prevStepOf(S.step);
    if (p === null) { backTo(); return; }   // 真正的第一步：退出编辑器（文案已写明返回哪儿）
    goStep(p);
  };
  $('btnEdNext').onclick = () => {
    const b = $('btnEdNext');
    if (b.dataset.done === '1') { backTo(); return; }   // 已保存 → 回建团（多人回多人面板）
    const t = +b.dataset.target;
    if (t === 7) { saveChar(); return; }
    goStep(t);
  };
  /* 关闭按钮：返回建团（未保存的修改直接丢弃） */
  $('btnEdClose').onclick = () => {
    backTo();
  };

  return {
    open, goStep, startCustom, pickRace, pickSubrace, pickClass, toggleSkill,
    pickBg, bump, applyRecommend, loadPreset, toggleSpell,
    saveChar,   // 2026-09-23：角色管理/测试需要直接触发保存（UI 走 btnEdNext = 同一函数）
    _state: S   // 只读用途：测试与角色管理页查 editId / orig
  };
})();
