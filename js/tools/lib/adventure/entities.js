/* ==== entities.js · 冒险书规则实体抽取（W5-04） · 2026-11-15 ====
   零 LLM：用现有怪物/物品/地名库做**最长匹配**，从章节正文里抽实体与次数。
   用途：给 W5-05 的 LLM 抽取提供"零成本锚点"，不是最终分类器。
   · 中文无词边界 ⇒ 用 Trie 最长匹配，避免"哥布林"把"哥布林王"切走
   · 英文名加词边界（orc 不匹配 orcs 内部）
   · 地名只匹配**传入的已知地名库**（书的 regions / 世界书地区），不做"XX城"猜测，避免噪声
   ============================================================== */
'use strict';

const ASCII_WORD = /[A-Za-z0-9_]/;
const GENERIC = new Set(['人类', '平民', '物品', '东西', '地方', '区域', '房间', '大门', '城市', '村庄', '怪物']);

function normName(n) { return String(n == null ? '' : n).trim(); }
function isAsciiName(n) { return /^[\x00-\x7F]+$/.test(n); }

/** 建字典：names 可以是字符串，或 {name, alias?}；aliases 额外映射到 canonical */
function buildDict(names, opts) {
  opts = opts || {};
  const root = { next: Object.create(null), term: null };
  let size = 0;
  const add = (raw, canonical) => {
    const name = normName(raw);
    if (name.length < 2 || GENERIC.has(name)) return;
    if (opts.skip && opts.skip(name)) return;
    const key = name.toLowerCase();
    let node = root;
    for (const ch of key) {
      if (!node.next[ch]) node.next[ch] = { next: Object.create(null), term: null };
      node = node.next[ch];
    }
    if (!node.term) { node.term = { name: canonical || name }; size++; }
  };
  (names || []).forEach(x => {
    if (typeof x === 'string') add(x);
    else if (x && x.name) add(x.name, x.canonical || x.name);
  });
  if (opts.aliases) {
    Object.keys(opts.aliases).forEach(a => add(a, opts.aliases[a]));
  }
  return { root, size };
}

function boundaryOk(text, start, len) {
  const name = text.slice(start, start + len);
  if (!isAsciiName(name)) return true;
  const before = start > 0 ? text[start - 1] : '';
  const after = start + len < text.length ? text[start + len] : '';
  return !(ASCII_WORD.test(before) || ASCII_WORD.test(after));
}

/** 最长匹配；返回 [{name,count}]，按次数降序 */
function extract(text, dict) {
  const src = String(text || '');
  const low = src.toLowerCase();
  const counts = new Map();
  let i = 0;
  while (i < src.length) {
    let node = dict.root, j = i, last = null;
    while (j < low.length && node.next[low[j]]) {
      node = node.next[low[j]];
      j++;
      if (node.term) last = { name: node.term.name, len: j - i };
    }
    if (last && boundaryOk(src, i, last.len)) {
      counts.set(last.name, (counts.get(last.name) || 0) + 1);
      i += last.len;
    } else {
      i++;
    }
  }
  return Array.from(counts, ([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'));
}

/** 一次抽三类；dicts = {monsters, items, places}（places 可为 null） */
function extractEntities(text, dicts) {
  return {
    monsters: dicts.monsters ? extract(text, dicts.monsters) : [],
    items: dicts.items ? extract(text, dicts.items) : [],
    places: dicts.places ? extract(text, dicts.places) : []
  };
}

/** 逐章抽 + 全书汇总；chapters 是 W5-03 的章节对象数组 */
function extractChapters(chapters, dicts) {
  const per = (chapters || []).map((ch, i) => {
    const r = extractEntities(ch.text || '', dicts);
    return { index: ch.index != null ? ch.index : i + 1, title: ch.title || '', monsters: r.monsters, items: r.items, places: r.places };
  });
  const sum = (key) => {
    const m = new Map();
    per.forEach(c => (c[key] || []).forEach(x => m.set(x.name, (m.get(x.name) || 0) + x.count)));
    return Array.from(m, ([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'));
  };
  return { chapters: per, totals: { monsters: sum('monsters'), items: sum('items'), places: sum('places') } };
}

/** 从主项目数据建三本字典；places 传书的 regions（数组，元素可为 {name}） */
function fromGame(OD, places, opts) {
  OD = OD || {};
  opts = opts || {};
  /* 默认**不**展开 MONSTER_ALIAS：别名表里有"巨人→独眼巨人"这种宽词，会把正文所有"巨人"
     都算成独眼巨人（W5-04 实测 1680 次假阳性）。需要别名的场景显式 opts.aliases=true。 */
  return {
    monsters: buildDict(OD.MONSTERS || [], opts.aliases ? { aliases: OD.MONSTER_ALIAS || {} } : {}),
    items: buildDict(OD.ITEMS || []),
    places: places && places.length ? buildDict(places) : null
  };
}

module.exports = { buildDict, extract, extractEntities, extractChapters, fromGame };
