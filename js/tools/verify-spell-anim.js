/* 审查：已有战斗法术的动画 vs 官方 CSV 描述（2026-09-02） */
global.window = global;
global.localStorage = { _m: {}, getItem: k => null, setItem: () => {}, removeItem: () => {} };
global.OD = { router: { current: 'main', show() {} } };
const path = require('path');
const PROJECT = path.resolve(__dirname, '..', '..');
require(path.join(PROJECT, 'js', 'data.js'));
const OD = global.OD;
const fs = require('fs');
// 2026-09-15：改相对定位（原硬编码绝对路径）
const csv = fs.readFileSync(path.join(PROJECT, 'dnd参考文件', '5eTools所有法术信息拉取.csv'), 'utf8');
// 解析 CSV（描述列在最后，含逗号——按 17 列引号感知解析）
function parseCsv(text) {
  const rows = [];
  let row = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') { if (inQ && text[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ; }
    else if (ch === ',' && !inQ) { row.push(cur); cur = ''; }
    else if ((ch === '\n' || ch === '\r') && !inQ) { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(x => x.trim())) rows.push(row); row = []; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); if (row.some(x => x.trim())) rows.push(row); }
  return rows;
}
const rows = parseCsv(csv);
const byName = new Map();
rows.slice(1).forEach(r => { if (r[1]) byName.set(r[1], r); });
// 战斗法术清单
const spells = Object.values(OD.SKILLS).filter(s => s && (s.category === 'spell' || s.category === 'cantrip'));
const out = [];
spells.forEach(s => {
  const csvRow = byName.get(s.name);
  const desc = csvRow ? csvRow[16] || '' : '(CSV 未找到)';
  // 现有动画类型
  const anim = [];
  if (s.beam) anim.push('beam光束');
  if (s.touchFx) anim.push('touchFx直接');
  if (s.autoHit) anim.push('autoHit自动命中');
  if (s.save) anim.push('save豁免');
  if (s.summon) anim.push('summon召唤');
  if (s.teleport) anim.push('teleport瞬移');
  if (s.wall) anim.push('wall墙');
  if (s.heal || s.tempHp || s.tempHpDice) anim.push('heal治疗');
  const proj = !s.beam && !s.touchFx && !s.autoHit && !s.save && !s.summon && !s.wall && !s.heal && s.target === 'unit' && (s.range || 5) > 5;
  if (proj) anim.push('proj飞弹');
  if (!anim.length) anim.push('无(近战/贴脸闪光)');
  // 官方关键特征
  const feat = [];
  if (/远程法术攻击|投掷|掷出|发射|射向|飞向|射出一道|射出一道道/.test(desc)) feat.push('官:弹道');
  if (/豁免/.test(desc)) feat.push('官:豁免');
  if (/伸出手|接触|触碰|抚摸/.test(desc)) feat.push('官:接触');
  if (/光芒|发光|闪现|光晕|灵光/.test(desc)) feat.push('官:发光');
  if (/自动命中|无法被躲避|必中/.test(desc)) feat.push('官:自动命中');
  if (desc === '(CSV 未找到)') feat.push('!!CSV无');
  out.push({ name: s.name, id: s.id, lv: s.level || 0, anim: anim.join('+'), feat: feat.join('+'), desc: desc.slice(0, 60) });
});
// 输出可疑项：动画与官方特征冲突
console.log('=== 全部战斗法术（' + spells.length + '）动画 vs 官方 ===');
out.forEach(o => console.log([o.name, 'Lv' + o.lv, o.anim, o.feat || '官:无特征', o.desc].join(' | ')));
