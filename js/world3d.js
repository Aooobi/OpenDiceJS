/* ==== world3d.js · 2D 区域布局 → 3D world.json（OpenDice 适配层） · 2026-11-21 ====
   外部渲染器只认 world.json；这里把 region 数据、layout、links 变成它的格式。
   硬约束：world.regions 的 id 集合必须与 book.regions/当前区域图完全一致；
   所有 region 用 fixed 坐标；2D layout 是唯一坐标真源。 */
'use strict';
var OD = window.OD || {};
OD.world3d = (function () {
  const VERSION = 1;
  const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  function arr(v) { return Array.isArray(v) ? v.slice() : []; }
  function regionsOf(book) {
    if (!book) return [];
    const out = [];
    const seen = new Set();
    (book.regions || []).forEach(r => {
      if (!r || !r.id || seen.has(r.id)) return;
      seen.add(r.id); out.push(r);
    });
    /* 兼容只写了 region 词条、没写 book.regions 的书 */
    (book.entries || []).forEach(e => {
      if (!e || e.type !== 'region' || !e.id || seen.has(e.id)) return;
      const r = Object.assign({}, e.region || {}, { id: e.id, name: e.name });
      seen.add(e.id); out.push(r);
    });
    return out;
  }
  function edgesOf(regions) {
    const list = regions || [];
    const byId = new Map(list.map(r => [r.id, r]));
    const seen = new Set(), edges = [];
    const wOf = r => Math.max(1, Math.round(Number(r && (r.distance != null ? r.distance : 6)) || 6));
    list.forEach(r => {
      const a = r.from;
      if (!a || a === r.id || !byId.has(a)) return;
      const key = [a, r.id].sort().join('|');
      if (seen.has(key)) return;
      seen.add(key); edges.push({ a: a, b: r.id, kind: 'tree', w: wOf(r) });
    });
    list.forEach(r => {
      arr(r.links).forEach(o => {
        if (!o || o === r.id || !byId.has(o)) return;
        const key = [r.id, o].sort().join('|');
        if (seen.has(key)) return;
        seen.add(key); edges.push({ a: r.id, b: o, kind: 'link', w: Math.max(1, Math.round((wOf(r) + wOf(byId.get(o))) / 2)) });
      });
    });
    return edges;
  }
  function layoutOf(regions) {
    const edges = edgesOf(regions);
    const pos = OD.regionLayout(regions, { edges: edges });
    const list = regions || [];
    const out = {};
    list.forEach(r => { const p = pos[r.id]; if (p) out[r.id] = { x: Math.round(p.x), y: Math.round(p.y) }; });
    return { w: pos.w || 1000, h: pos.h || 720, pos: out, edges: edges };
  }
  function colorOf(r) {
    try { if (OD.regionColorOf) return OD.regionColorOf(r); } catch (e) {}
    return (r && r.color) || '#6b8fb8';
  }
  function urbanOf(r) {
    if (r && r.urban != null) return Math.max(0, Math.min(1, Number(r.urban) || 0));
    const k = String((r && r.kind) || '');
    if (/wild|forest|park|墓|荒野|森林|公园|墓地/.test(k)) return 0.08;
    if (/tavern|shop|market|酒馆|商店|市场/.test(k)) return 0.75;
    return 0.35;
  }
  function placeAngle(i) { return (i * 2.399) % (Math.PI * 2); }
  function makePlaceId(name, i) {
    const base = String(name || 'place').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-+|-+$/g, '');
    return 'poi-' + (base || 'x') + '-' + (i + 1);
  }
  /** 由 regions 生成本地 world；places 可为 [] 或 [{name,kind,size,region,desc}]。
      parent 先取 layout；子区已由 regionLayout 围绕父区，fixed 直接落位。 */
  function build(book, opts) {
    const o = opts || {};
    const regions = regionsOf(book);
    if (!regions.length) return null;
    const lay = layoutOf(regions);
    const maxRange = Math.max(lay.w, lay.h, 1);
    const scale = Math.min(1, 300 / Math.max(320, maxRange));
    const cx = lay.w / 2, cy = lay.h / 2;
    const idByName = {};
    regions.forEach(r => { idByName[r.name] = r.id; idByName[r.id] = r.id; });
    const worldRegions = regions.map(r => {
      const p = lay.pos[r.id] || { x: 0, y: 0 };
      const parent = r.parent || '';
      return {
        id: r.id, name: r.name, tier: parent ? 2 : 1, parent: parent,
        fixed: [Number(((p.x - cx) * scale).toFixed(2)), Number(((p.y - cy) * scale).toFixed(2))],
        radius: (parent ? 10 : 16), urban: urbanOf(r), color: colorOf(r),
        desc: String(r.desc || '')
      };
    });
    /* 用户口径：父节点先成 3D，子节点再围绕父节点落位。layout 已按 regionLayout 的父子层级算过；
       导出时也把父区排前、子区排后，渲染器建地表/建筑时父区先成立。 */
    worldRegions.sort((a, b) => (a.tier - b.tier));
    const parentById = new Map(worldRegions.map(r => [r.id, r]));
    const worldPlaces = [];
    (o.places || []).forEach((pl, i) => {
      if (!pl || !pl.name) return;
      const rid = pl.region ? (idByName[pl.region] || pl.region) : '';
      const parent = parentById.get(rid) || worldRegions[0];
      if (!parent) return;
      const rad = 8 + (i % 5) * 3;
      const a = placeAngle(i);
      worldPlaces.push({
        id: makePlaceId(pl.name, i), name: pl.name, kind: pl.kind || 'site',
        size: pl.size != null ? Math.max(0, Math.min(3, Number(pl.size) || 1)) : 1,
        region: parent.id, desc: String(pl.desc || ''),
        fixed: [Number((parent.fixed[0] + Math.cos(a) * rad).toFixed(2)), Number((parent.fixed[1] + Math.sin(a) * rad).toFixed(2))]
      });
    });
    const terrain = Object.assign({
      size: Math.max(180, Math.round(maxRange * scale * 2.2)),
      seaDir: 225, coastAt: Math.max(80, Math.round(maxRange * scale * 0.9)),
      base: 8, relief: 5, wild: 0.06
    }, o.terrain || {});
    const links = edgesOf(regions).map(e => ({ from: e.a, to: e.b }));
    const nodes = regions.map(r => ({ id: r.id, name: r.name, tier: r.parent ? 2 : 1, parent: r.parent || '' }));
    const world = {
      meta: { title: (o.title || (book && book.name) || '世界'), scope: 'city', summary: String(o.summary || '') },
      terrain: terrain, regions: worldRegions, places: worldPlaces, links: links
    };
    return {
      version: VERSION, generatedAt: new Date().toISOString(),
      phases: ['parents', 'children'],
      layout: { w: lay.w, h: lay.h, scale: scale, center: [cx, cy], pos: lay.pos },
      nodes: nodes, world: world,
      warnings: worldPlaces.filter(p => !parentById.has(p.region)).map(p => 'place 指向不存在区域：' + p.name)
    };
  }
  function validate(book, data) {
    const errors = [];
    if (!data || !data.world) return ['缺少 world'];
    const regions = regionsOf(book);
    const want = new Set(regions.map(r => r.id));
    const got = new Set();
    (data.world.regions || []).forEach(r => {
      if (!r || !r.id) errors.push('region 缺 id');
      else { if (got.has(r.id)) errors.push('region id 重复：' + r.id); got.add(r.id); }
      if (!Array.isArray(r.fixed) || r.fixed.length !== 2) errors.push('region 缺 fixed：' + (r && r.id));
    });
    if (want.size !== got.size) errors.push('节点数不一致：2D ' + want.size + ' / 3D ' + got.size);
    want.forEach(id => { if (!got.has(id)) errors.push('3D 缺少节点：' + id); });
    got.forEach(id => { if (!want.has(id)) errors.push('3D 多出节点：' + id); });
    (data.world.links || []).forEach(l => {
      if (!got.has(l.from) || !got.has(l.to)) errors.push('link 指向不存在节点：' + l.from + '→' + l.to);
    });
    (data.world.places || []).forEach(p => {
      if (!p.region || !got.has(p.region)) errors.push('place region 不存在：' + (p && p.name));
    });
    if (!data.layout || !data.layout.pos) errors.push('缺少 layout.pos');
    else want.forEach(id => { if (!data.layout.pos[id]) errors.push('layout 缺节点：' + id); });
    return errors;
  }
  /** 当前 2D 层只画这些节点时，给渲染器发对应子集；nodes/links/places 一起裁。 */
  function subset(data, ids) {
    if (!data || !data.world) return null;
    const set = new Set(ids || []);
    const world = Object.assign({}, data.world, {
      regions: (data.world.regions || []).filter(r => set.has(r.id)),
      places: (data.world.places || []).filter(p => set.has(p.region)),
      links: (data.world.links || []).filter(l => set.has(l.from) && set.has(l.to))
    });
    return Object.assign({}, data, { world: world });
  }
  function overlayPos(book, pos) {
    const saved = book && book.world3d;
    if (!saved || !saved.layout || !saved.layout.pos || !pos) return pos;
    Object.keys(saved.layout.pos).forEach(id => {
      if (!pos[id]) return;
      pos[id] = { x: saved.layout.pos[id].x, y: saved.layout.pos[id].y };
    });
    if (saved.layout.w) pos.w = saved.layout.w;
    if (saved.layout.h) pos.h = saved.layout.h;
    return pos;
  }
  /** 单一世界生成请求：已有 regions 只产视觉；没有 regions 才产区域+世界。
     不调用外部 extract.mjs，也不把 2D/3D 拆成两个请求。
     DeepSeek JSON 模式偶发空 content；空回执降级重试一次（同一个生成会话，不是第二次世界构建）。 */
  function generate(book, sourceText, opts) {
    const o = opts || {};
    const existing = regionsOf(book);
    const src = String(sourceText || '').slice(0, 14000);
    if (!src.trim()) return Promise.reject(new Error('没有剧本原文，无法生成世界'));
    if (!OD.llm || !OD.llm.chat || !OD.llm.enabled || !OD.llm.enabled()) return Promise.reject(new Error('未配置 LLM'));
    const sys = existing.length
      ? '你是 D&D 世界地图视觉设计师。下面是本书已经确定的区域节点（id|名称|父区）。只根据剧情原文为这些**既有节点**补 terrain、urban、color、desc 和 places；绝对不要新增、删除、改名或重排 region 节点。places 只能引用给定 region id。只返回严格 JSON：{"terrain":{"size":340,"seaDir":225,"coastAt":110,"base":8,"relief":5,"wild":0.1},"regions":[{"id":"原样回抄","urban":0-1,"color":"#hex","desc":"≤40字"}],"places":[{"name":"","kind":"tavern|town|temple|noble|shop|danger|site|port|gate|park|arena|under","size":0-3,"region":"原样id","desc":"≤40字"}]}。'
      : '你是 D&D 跑团地图抽取器。只从剧情原文抽取空间信息，绝不输出绝对坐标。输出严格 JSON：{"meta":{"title":"","summary":""},"terrain":{"size":340,"seaDir":225,"coastAt":110,"base":8,"relief":5,"wild":0.1},"regions":[{"id":"可选","name":"","tier":1,"parent":"","offset":{"from":"名称","dir":"N|NE|E|SE|S|SW|W|NW","dist":4-200},"urban":0-1,"desc":"≤40字"}],"places":[{"name":"","kind":"site","size":1,"region":"区域名或id","desc":"≤40字"}],"links":[{"from":"名称","to":"名称"}]}。tier=2 必须有 parent，offset.from 必须是 parent。只画有名字、玩家会专程去的地点。';
    const usr = '【区域骨架】\n' + (existing.length ? existing.map(r => r.id + '|' + r.name + '|' + (r.parent || '')).join('\n') : '（无，需从原文建立）') +
      '\n\n【剧情原文】\n' + src;
    const parse = txt => {
      let spec = null;
      try { spec = OD.llm.extractJson ? OD.llm.extractJson(txt) : JSON.parse(txt); } catch (e) { spec = null; }
      return spec;
    };
    const ask = (useJson, text) => OD.llm.chat(
      [{ role: 'system', content: sys }, { role: 'user', content: '【原文开始】\n' + text + '\n【原文结束】' }],
      useJson ? { json: true, tag: 'LLM 生成世界（2D+3D）', temperature: 0.2, maxTokens: 3200 }
        : { tag: 'LLM 生成世界（2D+3D）·重试', temperature: 0.2, maxTokens: 3200 }
    );
    const finish = spec => {
      if (!spec || typeof spec !== 'object') throw new Error('LLM 没有返回合法 JSON');
      if (existing.length) {
        const styles = {};
        (spec.regions || []).forEach(x => { if (x && x.id) styles[x.id] = x; });
        const styled = Object.assign({}, book, {
          regions: existing.map(r => Object.assign({}, r, styles[r.id] || {}))
        });
        return build(styled, {
          terrain: spec.terrain, places: spec.places || [], title: book.name,
          summary: spec.summary || book.description || ''
        });
      }
      return buildFromSpec(book, spec);
    };
    const attempt = spec => { try { return finish(spec); } catch (e) { return null; } };
    return ask(true, src).then(txt => {
      const spec = parse(txt);
      const first = spec ? attempt(spec) : null;
      if (first) return first;
      /* 空/非法/缺 regions：缩短原文、关 json 模式重试一次（仍是同一个世界生成会话） */
      return ask(false, src.slice(0, 7000)).then(txt2 => {
        const spec2 = parse(txt2);
        const second = spec2 ? attempt(spec2) : null;
        if (!second) throw new Error('LLM 两次都没有返回合法的 world JSON（可重试；若仍空，检查输出上限/模型）');
        return second;
      });
    });
  }
  /** 无区域书：一次 LLM spec → region entries + world；区域图由这本书再派生。 */
  function buildFromSpec(book, spec) {
    const srcRegs = (spec.regions || []).filter(r => r && r.name);
    if (!srcRegs.length) throw new Error('LLM 没有返回 regions');
    const used = new Set();
    const idOf = name => {
      let base = 'w3d-' + String(name).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-+|-+$/g, '');
      if (!base || base === 'w3d-') base = 'w3d-region';
      let id = base, n = 2;
      while (used.has(id)) id = base + '-' + (n++);
      used.add(id); return id;
    };
    const byName = {};
    const regions = srcRegs.map(r => {
      const id = idOf(r.name);
      byName[r.name] = id;
      return { id: id, name: r.name, tier: r.tier === 2 ? 2 : 1, parent: r.parent || '',
        offset: r.offset || null, urban: r.urban, color: r.color, desc: r.desc || '' };
    });
    regions.forEach(r => { if (r.parent) r.parent = byName[r.parent] || r.parent; });
    const entries = regions.map(r => {
      const parent = r.parent ? (byName[r.parent] || r.parent) : '';
      return {
        id: r.id, name: r.name, priority: 'constant', type: 'region', keywords: [r.name],
        content: String(r.desc || ''), chapters: [1],
        region: { level: 1, from: parent, parent: parent,
          distance: r.offset && r.offset.dist != null ? Number(r.offset.dist) : 6,
          gridWidth: 10, gridHeight: 7 },
        aliases: []
      };
    });
    const links = (spec.links || []).map(l => {
      if (!l) return null;
      const a = byName[l.from] || l.from, b = byName[l.to] || l.to;
      return a && b ? { from: a, to: b } : null;
    }).filter(Boolean);
    const linkById = {};
    links.forEach(l => { (linkById[l.from] = linkById[l.from] || []).push(l.to); (linkById[l.to] = linkById[l.to] || []).push(l.from); });
    entries.forEach(e => { if (linkById[e.id]) e.region.links = Array.from(new Set(linkById[e.id])); });
    const regsForWorld = entries.map(e => Object.assign({}, e.region, { id: e.id, name: e.name, desc: e.content, distance: e.region.distance, parent: e.region.parent, links: e.region.links || [] }));
    const temp = Object.assign({}, book, { regions: regsForWorld, entries: (book.entries || []).concat(entries) });
    const data = build(temp, {
      terrain: spec.terrain, places: spec.places || [], title: (spec.meta && spec.meta.title) || book.name,
      summary: (spec.meta && spec.meta.summary) || book.description || ''
    });
    data.regionsPatch = {
      regions: regsForWorld,
      entries: entries,
      links: links
    };
    return data;
  }
  return { VERSION, regionsOf, edgesOf, layoutOf, build, generate, buildFromSpec, validate, subset, overlayPos };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD.world3d;
