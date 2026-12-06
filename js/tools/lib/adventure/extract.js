/* ==== extract.js · 冒险书逐章 LLM 抽取（W5-05） · 2026-11-15 ====
   纯函数层：提示词 / JSON 解析 / 白名单清洗 / token 估算 / mock。
   CLI（gen-adventure.js）负责断点、限流、dry-run、真正调用 API。
   ============================================================== */
'use strict';

const FIELDS = {
  A: {
    regions: ['id', 'name', 'type', 'desc', 'chapterNotes', 'from', 'links', 'parent', 'unlockType', 'unlockNote'],
    npcs: ['id', 'name', 'role', 'region', 'desc', 'attitude'],
    encounters: ['id', 'label', 'region', 'level', 'enemies', 'season'],
    clues: ['id', 'text', 'region', 'npcs'],
    quests: ['id', 'title', 'desc'],
    beats: []
  },
  B: {
    regions: ['id', 'name', 'type', 'desc', 'from', 'links', 'parent'],
    npcs: ['id', 'name', 'role', 'region', 'desc'],
    encounters: ['id', 'label', 'region', 'level', 'enemies', 'season']
  }
};

function fieldsFor(tier) { return FIELDS[String(tier || 'A').toUpperCase()] || FIELDS.A; }

function clip(s, n) {
  s = String(s == null ? '' : s);
  return s.length > n ? s.slice(0, n) + '…（截断）' : s;
}

/** 规则层锚点：只给名字和次数，不把 JSON 塞满 */
function anchorsText(anchors) {
  const a = anchors || {};
  const fmt = (arr, n) => (arr || []).slice(0, n || 12).map(x => x.name + '×' + x.count).join('、') || '（无）';
  return '怪物锚点：' + fmt(a.monsters, 12) + '\n物品锚点：' + fmt(a.items, 12) + '\n地名锚点：' + fmt(a.places, 8);
}

function buildPrompt(opts) {
  const tier = String(opts.tier || 'A').toUpperCase();
  const f = fieldsFor(tier);
  const keys = Object.keys(f);
  const schema = {};
  keys.forEach(k => {
    if (k === 'beats') schema[k] = ['本章节拍 1', '本章节拍 2'];
    else if (k === 'encounters') schema[k] = [{ id: 'enc-1', label: '遭遇名', region: '区域 id/名', level: 1, season: '', enemies: [{ type: '怪物名', count: 2 }] }];
    else if (k === 'npcs') schema[k] = [{ id: 'npc-1', name: '人物名', role: '身份', region: '区域 id/名', desc: '一句话' }];
    else if (k === 'regions') schema[k] = [{ id: 'region-1', name: '地名', type: 'region', desc: '一句话', from: '', links: [] }];
    else if (k === 'clues') schema[k] = [{ id: 'clue-1', text: '线索原文', region: '区域 id/名', npcs: [] }];
    else if (k === 'quests') schema[k] = [{ id: 'quest-1', title: '任务名', desc: '一句话' }];
  });
  return [
    '你是 DND 5e 冒险书的结构化抽取器。只输出一个 JSON 对象，不要 Markdown、不要解释。',
    '本章标题：' + (opts.title || ''),
    '章节正文（可能被截断）：',
    '<<<',
    clip(opts.text, opts.maxChars || 24000),
    '>>>',
    '规则层已命中的实体（**只作参考**，不要因为这里没有就漏掉正文里的实体）：',
    anchorsText(opts.anchors),
    '输出字段（tier ' + tier + '）：',
    JSON.stringify(schema, null, 2),
    '硬约束：',
    '- 所有 id 用稳定 slug（小写英文/数字/-），不要重复；',
    '- enemies.type 必须是 DND 怪物名；region 必须能在正文或锚点中找到；',
    '- 只抽本章出现的内容，不要编造；没有的字段给空数组；',
    '- 不要输出 schema 以外的字段。'
  ].join('\n');
}

/** 宽松解析：允许三反引号 json 包、前后废话；取第一个 { 到最后一个 } */
function parseJson(text) {
  let s = String(text == null ? '' : text).trim();
  s = s.replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/i, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('响应里没有 JSON 对象');
  return JSON.parse(s.slice(a, b + 1));
}

function asArray(v) { return Array.isArray(v) ? v : (v == null ? [] : [v]); }
function str(v, n) { return clip(v == null ? '' : String(v).trim(), n || 400); }
function slug(v, fallback) {
  const s = String(v == null ? '' : v).trim().toLowerCase()
    .replace(/[^\w\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '');
  return s || fallback;
}

/** 白名单清洗：未知字段丢弃，类型不对的尽力修正；id 去重；不抛错 */
function sanitize(raw, tier) {
  const f = fieldsFor(tier);
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  Object.keys(f).forEach(k => {
    if (k === 'beats') {
      out[k] = asArray(src[k]).map(x => str(x, 200)).filter(Boolean).slice(0, 30);
      return;
    }
    const seen = new Set();
    out[k] = asArray(src[k]).map((x, i) => {
      if (!x || typeof x !== 'object') return null;
      const o = {};
      f[k].forEach(field => {
        if (field === 'enemies') {
          o.enemies = asArray(x.enemies).map(e => ({
            type: str(e && e.type, 80),
            count: Math.max(1, Math.min(99, parseInt(e && e.count, 10) || 1))
          })).filter(e => e.type).slice(0, 20);
          return;
        }
        if (field === 'links' || field === 'npcs') {
          o[field] = asArray(x[field]).map(v => str(v, 100)).filter(Boolean).slice(0, 30);
          return;
        }
        if (field === 'attitude') {
          const at = parseInt(x.attitude, 10);
          o.attitude = isNaN(at) ? 50 : Math.max(0, Math.min(100, at));
          return;
        }
        if (field === 'level') {
          const lv = parseInt(x.level, 10);
          o.level = isNaN(lv) ? 1 : Math.max(0, Math.min(30, lv));
          return;
        }
        if (field === 'chapterNotes') { o.chapterNotes = x.chapterNotes && typeof x.chapterNotes === 'object' ? x.chapterNotes : undefined; return; }
        o[field] = str(x[field], field === 'id' ? 80 : 600);
      });
      if (!o.id) o.id = k.slice(0, 3) + '-' + (i + 1);
      o.id = slug(o.id, k.slice(0, 3) + '-' + (i + 1));
      if (seen.has(o.id)) o.id = o.id + '-' + (i + 1);
      seen.add(o.id);
      if (k === 'regions' && !o.name) o.name = o.id;
      if (k === 'npcs' && !o.name) o.name = o.id;
      if (k === 'encounters' && !o.label) o.label = o.id;
      return o;
    }).filter(Boolean).slice(0, 60);
  });
  return out;
}

function estimateTokens(text) {
  const s = String(text || '');
  // 中文近似 1 字 = 1 token；英文/空格近似 4 字符 = 1 token（保守取 0.8）
  return Math.ceil(s.length * 0.8);
}

/** 逐章预算：输入 + 固定输出（按字段数估算） */
function estimateRun(prompts, tier) {
  const input = prompts.reduce((n, p) => n + estimateTokens(p), 0);
  const outPer = String(tier || 'A').toUpperCase() === 'B' ? 700 : 1400;
  return { chapters: prompts.length, inputTokens: input, outputTokens: prompts.length * outPer, totalTokens: input + prompts.length * outPer };
}

/** 无 API 的确定性 mock：让断点/清洗/汇总链路可验收 */
function mockExtraction(chapter, anchors) {
  const m = (anchors && anchors.monsters || []).slice(0, 3);
  return sanitize({
    regions: [],
    npcs: [],
    encounters: m.length ? [{ id: 'enc-1', label: (chapter.title || '遭遇').slice(0, 30), level: 1, enemies: m.map(x => ({ type: x.name, count: Math.min(3, x.count) })) }] : [],
    clues: [],
    quests: [],
    beats: [chapter.title || '']
  }, 'A');
}

module.exports = { FIELDS, fieldsFor, buildPrompt, parseJson, sanitize, estimateTokens, estimateRun, mockExtraction, anchorsText };
