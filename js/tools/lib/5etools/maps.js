/* ==== 5etools/maps.js · 5eTools 字段 → 项目字段的固定映射（2014 口径） · 2026-10-18 ==== */
'use strict';

const SKIP_2024 = { XMM: 1, XPHB: 1, XDMG: 1 };
function is2024Source(src) { return !!SKIP_2024[String(src || '').toUpperCase()]; }
/** 同名多来源优先级：越小越优先。MPMM 是 2022 修订，只兜底。 */
function sourcePriority(src) {
  const s = String(src || '').toUpperCase();
  if (s === 'MM') return 0;
  if (s === 'VGM' || s === 'MTF') return 1;
  if (['SCAG', 'XGE', 'TCE', 'FTD', 'ERLW', 'GGR', 'AI', 'BGDIA', 'MOT', 'EGW', 'IDROTF', 'COS', 'SKT', 'OOTA', 'TOA', 'TFTYP', 'WDMM', 'WDH'].indexOf(s) >= 0) return 2;
  if (s === 'MPMM') return 9;
  return 5;
}

const SIZE_MAP = { T: 'Tiny', S: 'Small', M: 'Medium', L: 'Large', H: 'Huge', G: 'Gargantuan' };
const TYPE_MAP = {
  aberration: '异怪', beast: '野兽', celestial: '天界', construct: '构装生物', dragon: '龙类',
  elemental: '元素', fey: '精类', fiend: '邪魔', giant: '巨人', humanoid: '类人生物',
  monstrosity: '怪兽', ooze: '泥怪', plant: '植物', undead: '不死生物',
  '不死生物': '不死生物', '元素': '元素', '天界': '天界', '巨人': '巨人', '异怪': '异怪', '怪兽': '怪兽',
  '构装生物': '构装生物', '植物': '植物', '泥怪': '泥怪', '类人生物': '类人生物', '精类': '精类',
  '邪魔': '邪魔', '龙类': '龙类', '野兽': '野兽'
};
const SKILL_MAP = {
  acrobatics: '体操', 'animal-handling': '驯兽', arcana: '奥秘', athletics: '运动', deception: '欺瞒',
  history: '历史', insight: '洞悉', intimidation: '威吓', investigation: '调查', medicine: '医药',
  nature: '自然', perception: '察觉', performance: '表演', persuasion: '游说', religion: '宗教',
  'sleight-of-hand': '巧手', stealth: '隐匿', survival: '求生',
  '体操': '体操', '驯兽': '驯兽', '奥秘': '奥秘', '运动': '运动', '欺瞒': '欺瞒', '历史': '历史',
  '洞悉': '洞悉', '威吓': '威吓', '调查': '调查', '医药': '医药', '自然': '自然', '察觉': '察觉',
  '表演': '表演', '游说': '游说', '宗教': '宗教', '巧手': '巧手', '隐匿': '隐匿', '求生': '求生'
};
const SAVE_MAP = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力',
  '力量': '力量', '敏捷': '敏捷', '体质': '体质', '智力': '智力', '感知': '感知', '魅力': '魅力' };
const ABILITY_MAP = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' };

const DAMAGE_MAP = {
  bludgeoning: '钝击', piercing: '穿刺', slashing: '挥砍', acid: '强酸', cold: '寒冷', fire: '火焰',
  force: '力场', lightning: '闪电', necrotic: '暗蚀', poison: '毒素', psychic: '心灵', radiant: '光耀',
  thunder: '雷鸣',
  '钝击': '钝击', '穿刺': '穿刺', '挥砍': '挥砍', '强酸': '强酸', '寒冷': '寒冷', '火焰': '火焰',
  '力场': '力场', '闪电': '闪电', '暗蚀': '暗蚀', '黯蚀': '暗蚀', '毒素': '毒素', '心灵': '心灵',
  '光耀': '光耀', '雷鸣': '雷鸣'
};

/** 状态免疫：crawler 的 conditionImmune 是中文；引擎 tag 是英文。 */
const CONDITION_MAP = {
  '目盲': 'blinded', '魅惑': 'charmed', '耳聋': 'deafened', '力竭': 'exhaustion', '恐慌': 'frightened',
  '恐惧': 'frightened', '擒抱': 'grappled', '失能': 'incapacitated', '隐形': 'invisible', '麻痹': 'paralyzed',
  '石化': 'petrified', '中毒': 'poisoned', '倒地': 'prone', '束缚': 'restrained', '震慑': 'stunned',
  '昏迷': 'unconscious', '窒息': 'suffocating', '目眩': 'dazzled',
  blinded: 'blinded', charmed: 'charmed', deafened: 'deafened', exhaustion: 'exhaustion', frightened: 'frightened',
  grappled: 'grappled', incapacitated: 'incapacitated', invisible: 'invisible', paralyzed: 'paralyzed',
  petrified: 'petrified', poisoned: 'poisoned', prone: 'prone', restrained: 'restrained', stunned: 'stunned',
  unconscious: 'unconscious'
};

const AVATAR_BY_TYPE = {
  '不死生物': '💀', '野兽': '🐺', '构装生物': '🤖', '龙类': '🐉', '元素': '🌪', '精类': '🧚',
  '邪魔': '😈', '巨人': '🗿', '类人生物': '🧑', '怪兽': '🦂', '泥怪': '🟢', '植物': '🌿',
  '天界': '😇', '异怪': '👁'
};

function kebab(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'monster';
}
function typeOf(m) {
  const t = m && m.type;
  if (t && typeof t === 'object') {
    const raw = String(t.type || '');
    return TYPE_MAP[raw.toLowerCase()] || TYPE_MAP[raw] || '怪兽';
  }
  return TYPE_MAP[String(t || '').toLowerCase()] || TYPE_MAP[String(t || '')] || '怪兽';
}
function sizeOf(m) {
  const s = Array.isArray(m && m.size) ? m.size[0] : (m && m.size);
  return SIZE_MAP[String(s || 'M').toUpperCase()] || 'Medium';
}
function speedNum(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && v.number != null) return Number(v.number);
  const n = parseInt(String(v), 10);
  return isFinite(n) ? n : null;
}
function acNum(ac) {
  const list = Array.isArray(ac) ? ac : [ac];
  for (const x of list) {
    if (typeof x === 'number') return x;
    if (x && typeof x === 'object' && x.ac != null) return Number(x.ac);
  }
  return 10;
}
function apply(value) {
  const n = parseInt(String(value || '').replace(/[^0-9-]/g, ''), 10);
  return isFinite(n) ? n : 0;
}
function skillName(k) { return SKILL_MAP[String(k || '').toLowerCase()] || SKILL_MAP[String(k || '')] || null; }
function saveName(k) { return SAVE_MAP[String(k || '').toLowerCase()] || SAVE_MAP[String(k || '')] || null; }
function abilityName(k) { return ABILITY_MAP[String(k || '').toLowerCase()] || ABILITY_MAP[String(k || '')] || null; }
function damageType(k) { return DAMAGE_MAP[String(k || '')] || DAMAGE_MAP[String(k || '').toLowerCase()] || ''; }
function conditionTag(k) { return CONDITION_MAP[String(k || '')] || CONDITION_MAP[String(k || '').toLowerCase()] || ''; }
function avatarOf(type) { return AVATAR_BY_TYPE[type] || '👹'; }
function normalizeCr(cr) {
  const s = String(cr == null ? '' : cr).trim();
  return s || '0';
}
module.exports = { SKIP_2024, is2024Source, sourcePriority, SIZE_MAP, TYPE_MAP, SKILL_MAP, SAVE_MAP,
  DAMAGE_MAP, CONDITION_MAP, kebab, typeOf, sizeOf, speedNum, acNum, apply, skillName, saveName,
  abilityName, damageType, conditionTag, avatarOf, normalizeCr };
