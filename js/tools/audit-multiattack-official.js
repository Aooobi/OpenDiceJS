/* 2026-09-06 全量对照官方怪物图鉴 txt：官方带「多重攻击Multiattack」的怪物 → monsters.js 补/改 multiAttack: N
   用法：node js/tools/audit-multiattack-official.js [--apply]
   不带 --apply = 只报告缺口与差异；带 = 回写 monsters.js（每条目 brace 级定位，插入到 , actions 前或条目末尾）
   官方 txt 路径 = 项目内 dnd参考文件（2026-09-15 起唯一数据源） */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const MON = path.join(ROOT, 'js', 'monsters.js');
const TXT = path.join(ROOT, 'dnd参考文件', '5E 不全书_txt', '怪物图鉴');   // 2026-09-15：改相对定位（原硬编码 UI原型 侧绝对路径）
const APPLY = process.argv.includes('--apply');
const CN = { '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '一': 1 };

function walk(d, out = []) {
  fs.readdirSync(d, { withFileTypes: true }).forEach(en => {
    if (en.name.endsWith('.meta') || en.name === '怪物清单.txt' || en.name === 'NPC.txt') return;
    const p = path.join(d, en.name);
    if (en.isDirectory()) walk(p, out);
    else if (en.name.endsWith('.txt')) out.push(p);
  });
  return out;
}
/* 解析每份 txt 的怪物小节：先找所有「名称行 + 紧邻体型/种族/阵营行」的属性块头，再相邻块头两两配对取正文。
   手册格式坑：同名前常有简介段落头（'骷髅Skeletons' + 散文），其下一行非属性行 → 天然被排除；
   正文里只有自己的 动作/特性，'多重攻击Multiattack。…发动 X 次攻击' 一定在块内 */
function officialMap() {
  const map = {};
  const sizeRe = /^(微型|超小型|小型|中型|大型|巨型|超巨型)/;
  const statLine = l => sizeRe.test(l) && (l.includes('，') || l.includes(',') || l.includes('阵营')) && !l.includes('：');
  for (const f of walk(TXT)) {
    const lines = fs.readFileSync(f, 'utf8').replace(/\r/g, '').split('\n').map(x => x.trim());
    const heads = [];
    for (let i = 0; i < lines.length - 1; i++) {
      const h = lines[i];
      if (!h || h.length > 50 || h.includes('。') || h.includes('：') || h.includes('　')) continue;
      if (/^[0-9A-Za-z]+$/.test(h)) continue;   // 纯数字/英文行（如 XP 提示）非名字
      if (statLine(lines[i + 1])) heads.push(i);
    }
    for (let k = 0; k < heads.length; k++) {
      const i = heads[k];
      const body = lines.slice(i + 2, k + 1 < heads.length ? heads[k + 1] : lines.length).join('\n');
      const name = lines[i].replace(/\s*[A-Za-z][A-Za-z0-9 ']*$/, '').trim();   // 去掉英文名尾巴（如 'Air Elemental'）
      if (!name || !body.includes('多重攻击Multiattack')) continue;   // 官方无多重攻击动作的怪物不记
      // 明确次数优先（'发动/进行 N 次攻击'）；写清为"一次攻击 + 其他效果"类（如木乃伊领主恐怖注视）计 1；
      // 只出现动作名（'多重攻击Multiattack。' 后跟具体攻击列表）无次数短语 → 默认 2
      const mm = /发动(两|三|四|五|六|一)次攻击|进行(两|三|四|五|六|一)次攻击/.exec(body);
      const cnt = mm ? (CN[mm[1]] || 2) : 2;
      if (!map[name]) map[name] = { n: 0, explicit: false };
      if (cnt > map[name].n || !map[name].explicit) {
        map[name] = { n: Math.max(map[name].n, cnt), explicit: !!mm };
      }
    }
  }
  return map;
}
/* monsters.js 条目 brace 级解析（条目含 name 与可选 multiAttack；支持单行/多行混合） */
function entries(text) {
  const out = [];
  const re = /\n\s*\{ id: /g;
  let m;
  while ((m = re.exec(text))) {
    const start = m.index + 1;
    let depth = 0, k = start;
    for (; k < text.length; k++) {
      const c = text[k];
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) break; }
      else if (c === "'" || c === '"') { const q = c; k++; while (k < text.length && text[k] !== q) { if (text[k] === '\\') k++; k++; } }
    }
    const block = text.slice(start, k + 1);
    const nm = /name:\s*'([^']+)'/.exec(block);
    if (nm) {
      const ma = /multiAttack:\s*(\d+)/.exec(block);
      out.push({ start, end: k + 1, name: nm[1], multi: ma ? +ma[1] : 0, block });
    }
    re.lastIndex = k + 1;
  }
  return out;
}
const src = fs.readFileSync(MON, 'utf8');
const off = officialMap();
const list = entries(src);
const changes = [];   // { name, official:N, now:M, explicit }
const missing = [];
for (const e of list) {
  const n = off[e.name];
  if (!n) continue;
  if (e.multi !== n.n) changes.push({ name: e.name, official: n.n, explicit: n.explicit, now: e.multi });
}
/* 官方有但库里查不到名的（可能 txt 名字与库名不一致，如括号变体） */
const nameSet = new Set(list.map(e => e.name));
const unknown = Object.keys(off).filter(k => !nameSet.has(k));
const expl = changes.filter(c => c.explicit);
const unex = changes.filter(c => !c.explicit);
console.log('官方带多重攻击怪物数（txt 可解析）：', Object.keys(off).length, '（其中明确写明攻击次数：',
  Object.values(off).filter(o => o.explicit).length, '）');
console.log('monsters.js 条目数：', list.length);
console.log('multiAttack 与官方不一致/缺失：', changes.length, '（明确次数 ' + expl.length + ' / 未写次数按 2 ' + unex.length + '）');
console.log('\n── 官方明确次数（高可信，建议回写）──');
expl.forEach(c => console.log('  -', c.name, '官方', c.official, '段 → 当前', c.now, c.now === 0 ? '（无字段）' : ''));
console.log('\n── 仅官方有该动作未写次数（按 2 计，需甄别）──');
unex.forEach(c => console.log('  -', c.name, '→ 当前', c.now));
console.log('\n库里找不到的官方名（可能叫法差异，需人工）：', unknown.length);
console.log(unknown.slice(0, 60).join(' / '));
if (!APPLY) {
  console.log('\n（dry-run——加 --apply 只回写【官方明确次数】组；--apply --all 连未写次数组也按 2 回写）');
  process.exit(0);
}
/* 回写范围：--apply --add 名:N,名:N… 只回写白名单（人工核过官方数据），
   例：node js/tools/audit-multiattack-official.js --apply --add "木乃伊:2,吸血鬼:2,鼠人:2,判魂魔:2,惧噬体:2,蕈人王:2,四元冢:4" */
const addArg = APPLY ? process.argv.find(a => a.startsWith('--add=')) || process.argv[process.argv.indexOf('--add') + 1] : null;
const whitelist = addArg ? Object.fromEntries(addArg.split(',').map(s => s.trim().split(':')).map(([k, v]) => [k, +v])) : null;
if (!APPLY) { console.log('\n（dry-run——--apply --add 白名单回写）'); process.exit(0); }
if (!whitelist) { console.log('需 --add "名:N,..."'); process.exit(0); }
let text = src;
const applied = [];
Object.entries(whitelist).forEach(([nm, N]) => {
  const e = list.find(x => x.name === nm);
  if (!e) return;
  if (e.multi === N) { applied.push(nm + '（已是 ' + N + '）'); return; }
  const block = text.slice(e.start, e.end);
  let rep;
  if (/multiAttack:\s*\d+/.test(block)) rep = block.replace(/multiAttack:\s*\d+/, 'multiAttack: ' + N);
  else if (/, actions: \[/.test(block)) rep = block.replace(/, actions: \[/, ', multiAttack: ' + N + ', actions: [');
  else rep = block.replace(/}\s*$/, ', multiAttack: ' + N + ' }');
  if (rep !== block) { text = text.slice(0, e.start) + rep + text.slice(e.end); applied.push(nm + ' → ' + N); }
  else console.log('  跳过（未匹配块）：', nm);
});
fs.writeFileSync(MON, text, 'utf8');
console.log('已回写：\n  - ' + applied.join('\n  - '));
