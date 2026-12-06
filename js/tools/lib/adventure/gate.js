/* ==== gate.js · 章节/季节/区域门控生成（W5-06） · 2026-11-15 ====
   输入：W5-03 的章节 + W5-05 的逐章抽取（可含规则锚点）；
   输出：可直接交给 OD.registerChapterScript / verifyChapters 的 pack：
     { script, regions[], npcs[], chapters[], items[] }
   原则：只做确定性合并/补 id；不掷骰、不写库。缺连线/缺父级只标 warning，由 verifyChapters 报告。
   ============================================================== */
'use strict';

function arr(v) { return Array.isArray(v) ? v : (v == null ? [] : [v]); }
function str(v, n) { return String(v == null ? '' : v).trim().slice(0, n || 400); }
function slug(v, fallback) {
  const s = str(v).toLowerCase().replace(/[^\w\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '');
  return s || fallback;
}
function uniq(a) { return Array.from(new Set((a || []).filter(Boolean))); }

/** 生成一个可校验的章节包。opts:
    { id, name, description, chapters:[{id,index,title,text?}], extractions:[{chapterId,index,title,extraction}], linkStrategy:'none'|'chain' } */
function buildGatedBook(opts) {
  opts = opts || {};
  const bookId = str(opts.id || 'adventure-book', 80);
  const chaptersIn = (opts.chapters || []).slice();
  const extractions = (opts.extractions || []).slice();
  const byChapter = {};
  extractions.forEach((x, i) => {
    const idx = x && x.index != null ? Number(x.index) : (i + 1);
    byChapter[idx] = (x && x.extraction) || {};
  });
  const warnings = [];
  const regionMap = new Map();   // key -> region
  const npcMap = new Map();
  const regionAlias = new Map(); // name/id -> key
  const npcAlias = new Map();

  function ensureRegion(ref, chapterIdx, hint) {
    const raw = str(ref || hint, 100);
    if (!raw) return '';
    const key0 = regionAlias.get(raw) || (regionMap.has(raw) ? raw : '');
    if (key0) {
      const r = regionMap.get(key0);
      if (chapterIdx != null) r.chapters = uniq(r.chapters.concat([chapterIdx]));
      return key0;
    }
    /* chapterIdx=null ⇒ 只是被 from/links 引用，不算"本章出现"（区域是常驻实体）。 */

    const id = raw.indexOf('r-') === 0 ? raw : ('r-' + slug(raw, 'region-' + (regionMap.size + 1)));
    if (regionMap.has(id)) return id;
    const r = { id: id, name: raw, type: 'region', desc: '', chapters: chapterIdx != null ? [chapterIdx] : [], from: '', links: [], chapterNotes: {}, unlockType: '', unlockNote: '' };
    regionMap.set(id, r);
    regionAlias.set(raw, id); regionAlias.set(id, id); regionAlias.set(r.name, id);
    return id;
  }

  /* ---- 1. 区域：先收显式区域，再收 NPC/遭遇引用的地名 ---- */
  Object.keys(byChapter).map(Number).sort((a, b) => a - b).forEach(ci => {
    const ex = byChapter[ci] || {};
    arr(ex.regions).forEach(r => {
      if (!r || (!r.name && !r.id)) return;
      const id = ensureRegion(r.id || r.name, ci, r.name);
      const cur = regionMap.get(id);
      if (!cur) return;
      cur.name = str(r.name || cur.name, 100) || cur.name;
      if (r.type) cur.type = str(r.type, 40);
      if (r.desc) cur.desc = str(r.desc, 2000);
      if (r.from) cur.from = ensureRegion(r.from, null, r.from);
      if (Array.isArray(r.links)) cur.links = uniq(cur.links.concat(r.links.map(l => ensureRegion(l, null, l))));
      if (r.parent) cur.parent = ensureRegion(r.parent, null, r.parent);
      if (r.unlockType) cur.unlockType = str(r.unlockType, 40);
      if (r.unlockNote) cur.unlockNote = str(r.unlockNote, 400);
      if (r.chapterNotes && typeof r.chapterNotes === 'object') cur.chapterNotes = Object.assign({}, cur.chapterNotes, r.chapterNotes);
      cur.chapters = uniq(cur.chapters.concat([ci]));
    });
    arr(ex.npcs).forEach(n => {
      if (!n || (!n.name && !n.id)) return;
      const rid = n.region ? ensureRegion(n.region, ci, n.region) : '';
      addNpc(n, ci, rid);
    });
    arr(ex.encounters).forEach(e => {
      if (!e || typeof e !== 'object') return;
      const rid = e.region ? ensureRegion(e.region, ci, e.region) : '';
      addEncounter(e, ci, rid);
    });
    arr(ex.clues).forEach(c => {
      if (!c || typeof c !== 'object') return;
      if (c.region) ensureRegion(c.region, ci, c.region);
    });
  });

  function addNpc(n, ci, rid) {
    const raw = str(n.id || n.name, 100);
    if (!raw) return null;
    const key0 = npcAlias.get(raw) || (npcMap.has(raw) ? raw : '');
    let npc = key0 ? npcMap.get(key0) : null;
    if (!npc) {
      const id = raw.indexOf('npc-') === 0 ? raw : ('npc-' + slug(raw, 'npc-' + (npcMap.size + 1)));
      if (npcMap.has(id)) return npcMap.get(id);
      npc = { id: id, name: str(n.name || raw, 100), role: '', region: rid || '', desc: '', attitude: 50, chapters: [] };
      npcMap.set(id, npc);
      npcAlias.set(raw, id); npcAlias.set(id, id); npcAlias.set(npc.name, id);
    }
    npc.name = str(n.name || npc.name, 100) || npc.name;
    if (n.role) npc.role = str(n.role, 80);
    if (rid) npc.region = rid;
    if (n.desc) npc.desc = str(n.desc, 1200);
    if (n.attitude != null) npc.attitude = Math.max(0, Math.min(100, parseInt(n.attitude, 10) || 50));
    npc.chapters = uniq(npc.chapters.concat([ci]));
    return npc.id;
  }

  /* ---- 2. 章节：把抽取结果落到章节表；遭遇/线索带 chapter 标记 ---- */
  const usedEnc = new Set(), usedClue = new Set();
  const outChapters = chaptersIn.map((ch, i) => {
    const ci = ch && ch.index != null ? Number(ch.index) : (i + 1);
    const ex = byChapter[ci] || {};
    const row = {
      index: ci, title: str((ch && ch.title) || ex.title || ('第 ' + ci + ' 章'), 120),
      goal: str(ex.goal || (Array.isArray(ex.beats) && ex.beats[0]) || '', 800),
      levelRange: Array.isArray(ex.levelRange) ? ex.levelRange.slice(0, 2) : [1, 1],
      summary: str(ex.summary || '', 2000),
      beats: arr(ex.beats).map(x => str(x, 200)).filter(Boolean).slice(0, 30),
      regions: [], npcs: [], encounters: [], clues: [], quests: []
    };
    arr(ex.regions).forEach(r => { if (r && (r.name || r.id)) { const id = ensureRegion(r.id || r.name, ci, r.name); if (id) row.regions.push(id); } });
    arr(ex.npcs).forEach(n => {
      if (!n) return;
      const rid = n.region ? ensureRegion(n.region, ci, n.region) : '';
      const id = addNpc(n, ci, rid); if (id) row.npcs.push(id);
    });
    arr(ex.encounters).forEach((e, k) => {
      if (!e) return;
      const rid = e.region ? ensureRegion(e.region, ci, e.region) : '';
      const enc = addEncounter(e, ci, rid, k, usedEnc);
      if (enc) row.encounters.push(enc);
    });
    arr(ex.clues).forEach((c, k) => {
      if (!c) return;
      if (c.region) ensureRegion(c.region, ci, c.region);
      const clue = addClue(c, ci, k, function (raw) {
        const k0 = npcAlias.get(raw) || (npcMap.has(raw) ? raw : '');
        if (!k0) warnings.push('第 ' + ci + ' 章线索引用了未知人物，已忽略：' + raw);
        return k0 || '';
      }, usedClue);
      if (clue) row.clues.push(clue);
    });
    arr(ex.quests).forEach((q, k) => {
      if (!q) return;
      row.quests.push({ id: str(q.id || ('q-' + ci + '-' + (k + 1)), 80), title: str(q.title || '任务', 120), desc: str(q.desc || '', 600) });
    });
    row.regions = uniq(row.regions);
    row.npcs = uniq(row.npcs);
    row.regions = uniq(row.regions.concat(row.encounters.map(e => e.region).filter(Boolean)));
    row.npcs = uniq(row.npcs.concat(row.clues.reduce((a, c) => a.concat(c.npcs || []), [])));
    return row;
  });

  /* 章节按 index 排序；重号给 warning（verifyChapters 会报 E0/E1） */
  const seenIdx = new Set();
  outChapters.forEach(ch => { if (seenIdx.has(ch.index)) warnings.push('章节 index 重复：' + ch.index); seenIdx.add(ch.index); });
  outChapters.sort((a, b) => a.index - b.index);

  const regions = Array.from(regionMap.values());
  const npcs = Array.from(npcMap.values());
  /* 可选兜底连线：按章节顺序串成一条路（只在显式要求时做，避免编造地理） */
  if (opts.linkStrategy === 'chain' && regions.length > 1) {
    regions.forEach((r, i) => {
      if (i > 0 && !r.from) r.from = regions[i - 1].id;
      if (i > 0) r.links = uniq(r.links.concat([regions[i - 1].id]));
      if (i + 1 < regions.length) r.links = uniq(r.links.concat([regions[i + 1].id]));
    });
    warnings.push('linkStrategy=chain：区域按出现顺序串成一条路（仅兜底，建议人工补真实路网）');
  }
  regions.forEach(r => { if (r.from && !regionMap.has(r.from)) r.from = ''; r.links = (r.links || []).filter(id => regionMap.has(id)); });

  const pack = {
    script: {
      id: bookId, name: str(opts.name || bookId, 120), description: str(opts.description || '', 2000),
      goal: str(opts.goal || '', 800), worldview: '', opening: '', openingLine: '', endCondition: '',
      style: '', extra: ''
    },
    regions: regions, npcs: npcs, chapters: outChapters, items: []
  };
  return { pack, warnings, stats: { chapters: outChapters.length, regions: regions.length, npcs: npcs.length, encounters: outChapters.reduce((n, c) => n + c.encounters.length, 0), clues: outChapters.reduce((n, c) => n + c.clues.length, 0) } };
}

function addEncounter(e, ci, rid, k, used) {
  const id0 = str(e.id || ('enc-' + ci + '-' + ((k || 0) + 1)), 80);
  let id = id0.replace(/^enc-/, '');
  if (!id) id = 'enc-' + ci + '-' + ((k || 0) + 1);
  if (used) { let base = id, n = 2; while (used.has(id)) id = base + '-c' + ci + '-' + n++; used.add(id); }
  const enemies = arr(e.enemies).map(x => ({ type: str(x && x.type, 80), count: Math.max(1, Math.min(99, parseInt(x && x.count, 10) || 1)) })).filter(x => x.type);
  if (!enemies.length) return null;
  return {
    id: id, label: str(e.label || id || '遭遇', 80),
    region: rid || '', season: str(e.season || '', 20), enemies: enemies.slice(0, 20),
    trigger: arr(e.trigger).map(x => str(x, 40)).filter(Boolean).slice(0, 8),
    note: str(e.note || '', 800)
  };
}
function addClue(c, ci, k, resolveNpc, used) {
  const text = str(c.text || c.content || '', 2000);
  if (!text) return null;
  let id = str(c.id || ('clue-' + ci + '-' + ((k || 0) + 1)), 80);
  if (used) { let base = id, n = 2; while (used.has(id)) id = base + '-c' + ci + '-' + n++; used.add(id); }
  const npcs = arr(c.npcs).map(x => {
    const raw = str(x, 100); if (!raw) return '';
    /* 线索里可能写人名/id；沿用 NPC 别名，找不到就忽略（避免悬空） */
    return resolveNpc ? resolveNpc(raw) : raw;
  }).filter(Boolean);
  return {
    id: id, name: str(c.name || c.title || text.slice(0, 40), 100),
    keywords: arr(c.keywords).map(x => str(x, 40)).filter(Boolean).slice(0, 8),
    content: text, howToGet: str(c.howToGet || '', 600), npcs: npcs
  };
}

module.exports = { buildGatedBook };
