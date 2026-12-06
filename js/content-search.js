/* ==== content-search.js · 怪物/物品/法术检索（两阶段配怪共用） · 2026-10-18 ====
   职责：给 LLM/书稿/建团/DM 提供**确定性**的紧凑候选；不做 prompt、不碰 DOM。
   ⚠ 不用 Math.random；排序固定（分数 → CR → 名称），同输入同输出。 */
var OD = window.OD || {};
OD.contentSearch = (function () {
  function asArr(v) { return Array.isArray(v) ? v.slice() : (v == null || v === '' ? [] : [v]); }
  function norm(s) { return String(s == null ? '' : s).toLowerCase(); }
  function band(level) {
    const B = OD.LEVEL_BANDS || {};
    return { crMin: B.crMin ? B.crMin(level || 1) : 0, crMax: B.crMax ? B.crMax(level || 1) : 30 };
  }
  function monType(m) { return (m && m.tags && m.tags[0]) || ''; }
  function compactMon(m) {
    return { id: m.id, name: m.name, cr: m.cr, tags: (m.tags || []).slice(0, 3), size: m.size,
      type: monType(m), env: (m.environment || []).slice(0, 4), source: m.source || '',
      edition: m.edition || '', playable: m.playable !== false };
  }
  function lineMon(m) {
    return m.id + '|' + m.name + '|CR' + m.cr + '|' + (m.tags || []).join('/') +
      (m.environment && m.environment.length ? '|' + m.environment.join('/') : '');
  }
  /** 怪物检索。type/env 可字符串或数组；tags 是“包含任一”；kw 查名字/描述。 */
  function monsters(o) {
    o = o || {};
    const lv = o.level || 1;
    const B = band(lv);
    const crMin = o.crMin != null ? Number(o.crMin) : B.crMin;
    const crMax = o.crMax != null ? Number(o.crMax) : B.crMax;
    const types = asArr(o.type).map(norm);
    const envs = asArr(o.env).map(norm);
    const tags = asArr(o.tags).map(norm);
    const kw = norm(o.kw);
    const src = norm(o.source);
    const ed = norm(o.edition);
    const useLevel = o.level != null || o.crMin != null || o.crMax != null;
    const out = [];
    (OD.MONSTERS || []).forEach(function (m) {
      if (!m || !m.id) return;
      if (o.includeNonPlayable !== true && m.playable === false) return;
      if (o.pool && o.pool.length && o.pool.indexOf(m.id) < 0 && o.pool.indexOf(m.name) < 0) return;
      const cr = OD.crValue ? OD.crValue(m.cr) : 0;
      if (useLevel && (cr < crMin || cr > crMax)) return;
      if (src && norm(m.source) !== src) return;
      if (ed && norm(m.edition || '') !== ed) return;
      const mt = norm(monType(m));
      if (types.length && types.indexOf(mt) < 0) return;
      if (tags.length && !tags.some(function (t) { return (m.tags || []).some(function (x) { return norm(x).indexOf(t) >= 0; }); })) return;
      if (envs.length && !envs.some(function (t) { return (m.environment || []).some(function (x) { return norm(x).indexOf(t) >= 0; }); })) return;
      if (kw && norm(m.name + ' ' + (m.en || '') + ' ' + (m.desc || '')).indexOf(kw) < 0) return;
      const scoreParts = [];
      const center = (crMin + crMax) / 2;
      let score = -Math.abs(cr - center);
      if (types.length && types.indexOf(mt) >= 0) score += 8;
      if (envs.length) score += 2;
      if (kw) score += 6;
      if (o.preferSource && norm(m.source) === norm(o.preferSource)) score += 4;
      out.push({ m: m, score: score, cr: cr });
    });
    out.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      if (a.cr !== b.cr) return a.cr - b.cr;
      return String(a.m.name).localeCompare(String(b.m.name), 'zh');
    });
    const rows = out.map(function (x) { return compactMon(x.m); });
    return o.limit ? rows.slice(0, o.limit) : rows;
  }
  /** 物品检索（紧凑行）。 */
  function items(o) {
    o = o || {};
    const cat = norm(o.category), kw = norm(o.kw), rar = norm(o.rarity);
    const out = [];
    (OD.ITEMS || []).forEach(function (it) {
      if (!it || !it.id) return;
      if (cat && norm(it.category) !== cat) return;
      if (rar && norm(it.rarity) !== rar) return;
      if (o.maxCost != null && Number(it.costValue) > Number(o.maxCost)) return;
      if (kw && norm(it.name + ' ' + (it.desc || '')).indexOf(kw) < 0) return;
      out.push({ id: it.id, name: it.name, cost: it.cost || '', category: it.category || '', rarity: it.rarity || '' });
    });
    out.sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'zh'); });
    return o.limit ? out.slice(0, o.limit) : out;
  }
  /** 按字符预算取行（替代固定 40/90 的硬截断；超出预算就停，至少 1 行）。 */
  function takeByChars(rows, maxChars, fmt) {
    const out = [];
    let n = 0;
    const f = fmt || function (r) { return typeof r === 'string' ? r : lineMon(r); };
    const list = rows || [];
    for (let i = 0; i < list.length; i++) {
      const line = f(list[i]);
      if (out.length && n + line.length + 1 > maxChars) break;   // 真截断：预算到了就停，别跳过再收后面的短行
      out.push(line); n += line.length + 1;
    }
    return out;
  }
  /** 源文本里**点名出现**的怪物（长名优先；最多 limit 条）。这是"剧本写了什么怪就配什么怪"的硬检索。 */
  function mentionedMonsters(text, limit) {
    const s = String(text || '');
    if (!s) return [];
    const out = [], seen = new Set();
    (OD.MONSTERS || []).forEach(function (m) {
      if (!m || !m.id || !m.name || m.name.length < 2 || seen.has(m.id)) return;
      if (s.indexOf(m.name) >= 0) { seen.add(m.id); out.push(compactMon(m)); }
    });
    /* 2026-10-18：别名/译名也是"点名的怪"（匪徒/泥怪/间谍/穴蜥人/呓语之口/巨人…）——
       否则源文本里写的是模组译名，池子只预填到本地图鉴名的那一半。 */
    const alias = OD.MONSTER_ALIAS || {};
    Object.keys(alias).forEach(function (a) {
      if (!a || s.indexOf(a) < 0) return;
      const m = OD.resolveMonsterRef ? OD.resolveMonsterRef(a) : null;
      if (m && m.id && !seen.has(m.id)) { seen.add(m.id); out.push(compactMon(m)); }
    });
    out.sort(function (a, b) { return String(b.name).length - String(a.name).length; });
    return out.slice(0, Math.max(1, limit || 40));
  }
  /** 从一本书的词条/区域/剧本里取检索意图（确定性，不调用 LLM）。 */
  function seedOf(wb, script) {
    const text = [];
    const entries = (wb && wb.entries) || [];
    entries.forEach(function (e) {
      if (!e) return;
      if (e.type === 'region' && e.region) text.push(e.region.desc || '');
      if (e.type === 'npc' && e.npc) text.push(e.npc.role || '', e.npc.story || '');
      text.push(e.name || '', e.content || '');
    });
    text.push((wb && wb.description) || '', (script && script.description) || '', (script && script.llm && script.llm.goal) || '');
    const s = text.join(' ');
    const TYPE_WORDS = [
      ['不死生物', ['亡灵', '不死', '尸', '墓', '骷髅', '幽魂']],
      ['邪魔', ['魔', '邪魔', '魔鬼', '恶魔', '炼狱', '地狱']],
      ['野兽', ['狼', '熊', '野兽', '林', '荒野', '兽']],
      ['类人生物', ['盗', '匪', '卫', '兵', '佣兵', '教团', ' cult']],
      ['异怪', ['眼魔', '触手', '异怪', '心灵', '夺心魔']],
      ['龙类', ['龙', '龙巢', '吐息']],
      ['泥怪', ['泥', '腐', '史莱姆']],
      ['构装生物', ['构装', '魔像', '机关', '机械']],
      ['植物', ['树', '林', '藤', '植物']]
    ];
    const types = [];
    TYPE_WORDS.forEach(function (x) { if (x[1].some(function (k) { return s.indexOf(k) >= 0; })) types.push(x[0]); });
    const ENV_WORDS = [
      ['城市', ['城', '街', '码头', '酒馆', '市集', '下水道', '港']],
      ['森林', ['林', '树', '森', '荒野']],
      ['幽暗地域', ['地下', '幽暗', '洞', '地底']],
      ['海岸', ['海', '港', '船', '潮']],
      ['山地', ['山', '峰', '岩']]
    ];
    const env = [];
    ENV_WORDS.forEach(function (x) { if (x[1].some(function (k) { return s.indexOf(k) >= 0; })) env.push(x[0]); });
    return { types: types, env: env, sample: s.slice(0, 200) };
  }
  return { monsters: monsters, items: items, compact: compactMon, line: lineMon,
    takeByChars: takeByChars, seedOf: seedOf, mentionedMonsters: mentionedMonsters, band: band };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD;
