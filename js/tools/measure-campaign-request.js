/* ============================================================
   measure-campaign-request.js · 冒险档案 LLM 请求体测量（诊断"卡转圈"）
   运行：node js/tools/measure-campaign-request.js [剧本名] [规模档位]
   完全复刻 llm.js llmGenerateCampaign 的 Step A/B 构造逻辑，输出请求体
   字符数 / 估算 token / DeepSeek 64K context 余量，不发真实请求
   ============================================================ */
global.window = global;
global.OD = {};
global.localStorage = (() => { const m = {}; return {
  getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; }
}; })();
require('../combat-core.js');
require('../data.js');
require('../items-official.js');
require('../scrolls.js');
require('../spells.js');
require('../monsters.js');
require('../store.js');
require('../content-search.js');
require('../llm.js');
const OD = global.OD;

const scriptName = process.argv[2] || '深水城';
const tier = process.argv[3] || 'long';   // long 长篇（默认）| epic 史诗

const script = OD.store.getAllScripts().find(s => s.name.indexOf(scriptName) !== -1) || OD.SCRIPTS[0];
const wb = OD.DEMO_WORLDBOOKS.find(w => w.id === script.worldbook) ||
  (OD.store.getAllWorldbooks().find(w => w.id === script.worldbook)) || OD.WORLDBOOKS[0];

const region = OD.regionLevel(script);
const sc = OD.scopeOf(tier);
const entries = (wb.entries || []).map(e => e.id + '|' + e.name + '|' + e.priority + '|' + e.content.slice(0, 80));
const monsterNames = new Set(OD.queryMonsters({ level: region, limit: 99 }).map(l => l.split('|')[0]));
(OD.MONSTERS || []).forEach(m => { monsterNames.add(m.name); if (m.en) monsterNames.add(m.en); });
const scriptNpcs = OD.extractScriptNpcs(script, wb);
const baseSys = [
  '你是 TRPG 冒险设计者，为剧本生成冒险档案（JSON）。',
  '【世界书词条（id|名称|优先级|内容摘要）】' + entries.join('；'),
  '【剧本】' + script.name + '：' + (script.description || '') + '；目标：' + ((script.llm && script.llm.goal) || ''),
  '【规模档位】' + sc.label + '：NPC ≤ ' + sc.npcCount + ' 个（深度 rich/epic 不超过 ' + sc.deepNpc + ' 个）、预设遭遇 ≤ ' + sc.encounters + ' 场、区域 ≤ ' + sc.regions + ' 个',
  '【区域等级】Lv' + region + '（遭遇敌人 CR 必须在 ' + OD.LEVEL_BANDS.crMin(region) + '~' + OD.LEVEL_BANDS.crMax(region) + '）'
].join('\n');
/* 2026-10-18：去掉 40 条硬上限——走 contentSearch（CR 带 + 确定性排序），再按字符预算收口。 */
const fillRows = OD.contentSearch.monsters({ level: region, limit: 0 }).map(r => r.name + '|CR' + r.cr + '|' + (r.tags || []).join('/'));
const fillLines = OD.contentSearch.takeByChars(fillRows, 500, s => s);
const monsterPool = '【可用怪物（名称|CR，只能从中选敌人）】' + fillLines.join('；');
const scriptNpcList = scriptNpcs.length
  ? '【剧本已有 NPC（已占用 id/name，绝对不要重复生成）】' + scriptNpcs.map(n => n.id + '|' + n.name + '|' + n.role + '|' + (n.region || '未定区域')).join('；') + '\n'
  : '';
const npcBudget = Math.max(0, sc.npcCount - scriptNpcs.length);

const stepAUser = scriptNpcList + '生成补充 NPC 名单 JSON：{ npcs: [...] }';
const stepBUser = '基于以上 NPC 与剧本生成 JSON：{ encounters: [...] }';

// 与 llm.js chat() 相同的请求体结构
const bodyA = { model: 'deepseek-chat', messages: [
  { role: 'system', content: baseSys },
  { role: 'user', content: stepAUser }
], temperature: 0.7, max_tokens: 8192, stream: false, response_format: { type: 'json_object' } };
const bodyB = { model: 'deepseek-chat', messages: [
  { role: 'system', content: baseSys + '\n' + monsterPool },
  { role: 'user', content: stepBUser }
], temperature: 0.7, max_tokens: 8192, stream: false, response_format: { type: 'json_object' } };

// token 估算：中文/全角 ≈ 1 token/字，ASCII ≈ 0.25 token/字符（DeepSeek 词表近似）
const est = s => {
  let cn = 0, ascii = 0;
  for (const ch of s) { (ch.charCodeAt(0) > 127) ? cn++ : ascii++; }
  return Math.ceil(cn + ascii * 0.25);
};
const fmt = n => n.toLocaleString('en-US');

console.log('════════ 冒险档案 LLM 请求体测量 ════════');
console.log('剧本：' + script.name + ' | 世界书：' + wb.name + '（' + (wb.entries || []).length + ' 词条）');
console.log('规模档位：' + sc.label + ' | 区域等级：Lv' + region + '（CR ' + OD.LEVEL_BANDS.crMin(region) + '~' + OD.LEVEL_BANDS.crMax(region) + '）');
console.log('剧本提取 NPC：' + scriptNpcs.length + ' 个 → npcBudget（LLM 需生成）' + npcBudget + ' 个');
console.log('monsterPool（Step B 注入）：' + fillLines.length + ' 条；monsterNames 校验集：' + monsterNames.size + ' 条');
console.log('──────────────────────────────────────');
for (const [name, body, expectOut] of [['Step A · NPC 生成', bodyA, npcBudget], ['Step B · 遭遇/物品/任务/区域', bodyB, null]]) {
  const json = JSON.stringify(body);
  const len = Buffer.byteLength(json, 'utf8');
  const inTok = est(baseSys) + est(name === 'Step A · NPC 生成' ? stepAUser : stepBUser);
  console.log(name + '：');
  console.log('  JSON 字节：' + fmt(len) + ' B | 估算输入 token：~' + fmt(inTok) + '（输出 8192 上限）');
  const sys = body.messages[0].content, usr = body.messages[1].content;
  console.log('    system：' + fmt(Buffer.byteLength(sys, 'utf8')) + ' B / ~' + fmt(est(sys)) + ' tok | user：' + fmt(Buffer.byteLength(usr, 'utf8')) + ' B / ~' + fmt(est(usr)) + ' tok');
  // DeepSeek 64K context：输入 + 输出 ≤ 65536
  const ctx = inTok + 8192;
  console.log('  DeepSeek 64K context 占用：~' + fmt(ctx) + ' / 65536（' + Math.round(ctx / 655.36) + '%）' + (ctx > 65536 ? ' ⚠ 超限会被拒' : ''));
}
console.log('════════ 备注：请求体本身远小于 64K，若卡转圈需看响应生成耗时/代理链路 ════════');
