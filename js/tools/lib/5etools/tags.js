/* ==== 5etools/tags.js · 5eTools 行内标记 + entries 扁平化 + 动作文本解析 · 2026-10-18 ==== */
'use strict';

const DISPLAY_LAST = { quickref: 1, variantrule: 1, book: 1, link: 1, adventure: 1 };
const ATK_CN = { mw: '近战武器攻击', rw: '远程武器攻击', ms: '近战法术攻击', rs: '远程法术攻击' };

function inline(text, warn) {
  const src = String(text == null ? '' : text);
  return src.replace(/\{@(\w+)(?:\s+([^}]*))?\}/g, (all, tag, body) => {
    const parts = String(body == null ? '' : body).split('|').map(x => x.trim());
    const t = String(tag || '').toLowerCase();
    if (t === 'h' || t === 'atkr') return '';
    if (t === 'damage' || t === 'dice' || t === 'hit' || t === 'dc' || t === 'recharge' || t === 'chance') return parts[0] || '';
    if (t === 'atk') {
      const keys = String(parts[0] || '').split(',').map(x => x.trim());
      return keys.map(k => ATK_CN[k] || '').filter(Boolean).join('或') || '攻击';
    }
    if (t === 'note') return '(' + (parts[0] || '') + ')';
    if (t === 'b' || t === 'i' || t === 's' || t === 'sup' || t === 'sub' || t === 'u') return parts[0] || '';
    if (DISPLAY_LAST[t]) {
      const shown = parts.filter(Boolean).pop();
      return shown || parts[0] || '';
    }
    if (t === 'skill' || t === 'condition' || t === 'status' || t === 'action' || t === 'sense' || t === 'item' || t === 'spell' || t === 'creature') {
      return parts[0] || '';
    }
    if (warn) warn('unknown-tag:' + t, all);
    return parts.filter(Boolean).pop() || '';
  });
}

function splitEntries(obj) {
  const out = [];
  function walk(x) {
    if (x == null) return;
    if (typeof x === 'string') { out.push(inline(x)); return; }
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (typeof x !== 'object') return;
    if (x.type === 'list') {
      (x.items || []).forEach(it => {
        if (typeof it === 'string') { out.push('· ' + inline(it)); return; }
        const nm = it && it.name ? inline(it.name) + '：' : '';
        out.push('· ' + nm + splitEntries(it && (it.entries || it.entry || '')).join(' '));
      });
      return;
    }
    if (x.type === 'table') {
      const cols = (x.colLabels || []).map(inline).join(' | ');
      if (cols) out.push(cols);
      (x.rows || []).forEach(r => out.push((Array.isArray(r) ? r : []).map(c => inline(String(c))).join(' | ')));
      return;
    }
    if (x.entries) { if (x.name) out.push(inline(x.name)); walk(x.entries); return; }
    if (x.entry) { if (x.name) out.push(inline(x.name)); walk(x.entry); return; }
    if (x.items) { walk(x.items); return; }
  }
  walk(obj);
  return out.filter(Boolean);
}

function flattenEntries(obj) {
  return splitEntries(obj).join('\n');
}

/** 原样拼接（不解析 {@...}）——动作机制解析必须在**未 inline** 的文本上做。 */
function rawEntries(obj) {
  const out = [];
  function walk(x) {
    if (x == null) return;
    if (typeof x === 'string') { out.push(x); return; }
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (typeof x !== 'object') return;
    if (x.type === 'list') {
      (x.items || []).forEach(it => {
        if (typeof it === 'string') { out.push(it); return; }
        if (it && it.name) out.push(String(it.name));
        walk(it && (it.entry || it.entries || ''));
      });
      return;
    }
    if (x.type === 'table') {
      if (x.colLabels) out.push(x.colLabels.join(' | '));
      (x.rows || []).forEach(r => out.push(Array.isArray(r) ? r.join(' | ') : String(r)));
      return;
    }
    if (x.entries) { if (x.name) out.push(String(x.name)); walk(x.entries); return; }
    if (x.entry) { if (x.name) out.push(String(x.name)); walk(x.entry); return; }
    if (x.items) { walk(x.items); return; }
  }
  walk(obj);
  return out.filter(Boolean).join('\n');
}

/** 动作里的 list：若每个 item 都有 name + 自己的 DC/攻击 且父级没有，说明是多个子动作（Gazer 眼波射线）。 */
function listItems(obj) {
  const arr = Array.isArray(obj) ? obj : [obj];
  const out = [];
  arr.forEach(x => {
    if (!x || typeof x !== 'object') return;
    if (x.type === 'list' && Array.isArray(x.items)) out.push(...x.items);
    (x.entries || []).forEach && (x.entries || []).forEach(e => { if (e && e.type === 'list' && Array.isArray(e.items)) out.push(...e.items); });
  });
  return out;
}

function cleanName(name) {
  return inline(String(name == null ? '' : name)
    .replace(/\{@recharge\s*\d+\}/gi, '')
    .replace(/[（(]\s*(?:充能|Recharge)[^）)]*[）)]/gi, '')
    .trim()).replace(/^\s*\d+\s*[.、)）]\s*/, '').trim();
}
function parseAttack(text) {
  const m = /\{@atk\s+([^}]+)\}/.exec(String(text || ''));
  const s = m ? m[1] : String(text || '');
  const hasM = /(^|,|\s)mw(,|$|\s)/.test(s) || s === 'mw';
  const hasR = /(^|,|\s)rw(,|$|\s)/.test(s) || s === 'rw';
  const hasMS = /(^|,|\s)ms(,|$|\s)/.test(s);
  const hasRS = /(^|,|\s)rs(,|$|\s)/.test(s);
  if ((hasM || hasMS) && (hasR || hasRS)) return 'both';
  if (hasMS) return 'spell-melee';
  if (hasRS) return 'spell-ranged';
  if (hasM) return 'melee';
  if (hasR) return 'ranged';
  if (/近战武器攻击/.test(text)) return 'melee';
  if (/远程武器攻击/.test(text)) return 'ranged';
  return '';
}
function parseHit(text) {
  let m = /\{@hit\s*(-?\d+)\}/.exec(String(text || ''));
  if (!m) m = /命中\s*([+-]\s*\d+)/.exec(String(text || ''));
  if (!m) return null;
  const n = parseInt(String(m[1]).replace(/\s/g, ''), 10);
  return isFinite(n) ? n : null;
}
function parseDc(text) {
  let m = /\{@dc\s*(\d+)\}/.exec(String(text || ''));
  if (!m) m = /\bDC\s*(\d+)/i.exec(String(text || ''));
  return m ? Number(m[1]) : null;
}
function parseSave(text) {
  const m = /(力量|敏捷|体质|智力|感知|魅力)\s*豁免/.exec(String(text || ''));
  if (!m) return '';
  return ({ '力量': 'str', '敏捷': 'dex', '体质': 'con', '智力': 'int', '感知': 'wis', '魅力': 'cha' })[m[1]] || '';
}
function parseRecharge(text) {
  let m = /\{@recharge\s*(\d+)\}/.exec(String(text || ''));
  if (!m) m = /(?:充能|Recharge)\s*(\d+)/i.exec(String(text || ''));
  return m ? Number(m[1]) : null;
}
function parseUses(text) {
  let m = /(\d+)\s*\/\s*日/.exec(String(text || ''));
  if (!m) m = /(\d+)\s*次\s*\/\s*日/.exec(String(text || ''));
  return m ? Number(m[1]) : null;
}
function normalizeDice(s) {
  return String(s || '').replace(/\s+/g, '').replace(/^([0-9]+)d([0-9]+)/i, '$1d$2');
}
function damageTypeNear(text, idx) {
  const tail = String(text || '').slice(idx, idx + 40);
  let m = /点?([\u4e00-\u9fa5]{1,4})伤害/.exec(tail);
  if (m) return String(m[1]).replace(/^点/, '');
  m = /(火焰|寒冷|闪电|强酸|毒素|雷鸣|光耀|暗蚀|黯蚀|力场|心灵|穿刺|挥砍|钝击)/.exec(tail);
  return m ? m[1] : '';
}
function parseDamage(text) {
  const s = String(text || '');
  const out = [];
  const re = /\{@damage\s+([^}]+)\}/g;
  let m;
  while ((m = re.exec(s))) {
    const raw = String(m[1] || '');
    const dm = /([0-9]+d[0-9]+)(?:\s*([+-]\s*[0-9]+))?/i.exec(raw);
    if (!dm) continue;
    out.push({ dice: dm[1].toLowerCase(), bonus: dm[2] ? parseInt(dm[2].replace(/\s/g, ''), 10) : 0, type: damageTypeNear(s, re.lastIndex) });
  }
  if (!out.length) {
    const fm = /伤害[：:]\s*([0-9]+)?\s*[（(]?([0-9]+d[0-9]+(?:\s*[+-]\s*[0-9]+)?)/i.exec(s);
    if (fm) out.push({ dice: normalizeDice(fm[2]).replace(/[+-].*$/, ''), bonus: (function () { const b = /[+-]\s*(\d+)/.exec(fm[2]); return b ? parseInt(b[1], 10) : 0; })(), type: damageTypeNear(s, fm.index) });
  }
  if (!out.length) return null;
  return { dice: out[0].dice, bonus: out[0].bonus, type: out[0].type, parts: out.slice(1) };
}
function parseFlatDamage(text) {
  const s = String(text || '');
  const m = /(\d+)\s*点\s*([\u4e00-\u9fa5]{1,4})\s*伤害/.exec(s);
  if (!m) return null;
  return { flatDamage: Number(m[1]), type: m[2].replace(/^点/, '') };
}
function parseArea(text) {
  const s = String(text || '');
  const out = {};
  let m = /半径\s*(\d+)\s*尺|(\d+)\s*尺(?:半径|球状|球形)/.exec(s);
  if (m) out.radius = Math.max(1, Math.round(Number(m[1] || m[2]) / 5));
  m = /(\d+)\s*尺(?:的)?(?:锥形|锥状)/.exec(s);
  if (m) { const n = Math.max(1, Math.round(Number(m[1]) / 5)); out.shape = 'cone'; out.cone = { length: n, width: n }; out.area = true; }
  m = /(\d+)\s*尺(?:的)?(?:直线|线状)/.exec(s);
  if (m) { out.area = true; out.shape = 'line'; out.line = Math.max(1, Math.round(Number(m[1]) / 5)); }
  m = /(\d+)\s*尺(?:的)?(?:立方|方形)/.exec(s);
  if (m) { out.area = true; out.radius = Math.max(1, Math.round(Number(m[1]) / 5)); }
  if (out.radius) out.area = true;
  return out;
}
function parseReachRange(text) {
  const s = String(text || '');
  const out = {};
  let m = /触及(?:范围)?\s*(\d+)\s*尺/.exec(s);
  if (m) out.reach = Number(m[1]);
  m = /射程\s*(\d+)(?:\s*\/\s*(\d+))?\s*[英]?尺/.exec(s);
  if (m) out.range = Number(m[1]);
  if (out.reach == null) {
    m = /范围\s*(\d+)(\s*\/\s*(\d+))?\s*[英]?尺/.exec(s);
    if (m) { if (m[2]) out.range = Number(m[1]); else out.reach = Number(m[1]); }
  }
  return out;
}
function parseMultiattack(text) {
  const s = String(text || '');
  const cn = { '一': 1, '两': 2, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6 };
  let m = /([一二两三四五六])\s*次/.exec(s);
  if (m) return cn[m[1]] || 2;
  m = /\b(two|three|four|five|six)\b/i.exec(s);
  if (m) return ({ two: 2, three: 3, four: 4, five: 5, six: 6 })[m[1].toLowerCase()] || 2;
  m = /(\d+)\s*次/.exec(s);
  if (m) return Math.max(1, Math.min(8, Number(m[1])));
  return 2;
}
function parseLegendaryCost(text) {
  const s = String(text || '');
  let m = /[(（]\s*(\d+)\s*(?:Actions?|动作)\s*[)）]/i.exec(s);
  if (!m) m = /(\d+)\s*动作/.exec(s);
  return m ? Number(m[1]) : 1;
}
function hasRawTag(obj) {
  const seen = new Set();
  function walk(x) {
    if (x == null) return false;
    if (typeof x === 'string') return x.indexOf('{@') >= 0;
    if (typeof x !== 'object' || seen.has(x)) return false;
    seen.add(x);
    if (Array.isArray(x)) return x.some(walk);
    return Object.keys(x).some(k => walk(x[k]));
  }
  return walk(obj);
}
module.exports = { inline, splitEntries, flattenEntries, rawEntries, listItems, cleanName, parseAttack, parseHit, parseDc,
  parseSave, parseRecharge, parseUses, normalizeDice, parseDamage, parseFlatDamage, parseArea, parseReachRange, parseMultiattack,
  parseLegendaryCost, hasRawTag };
