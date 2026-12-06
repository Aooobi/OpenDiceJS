/* ============================================================
   verify-warlock-official.js · 邪术师职业数据官方校验（2026-09-07 扫荡防回退）
   断言（对照 PHB'14 魔契师表）：
     1. warlock spellTable 三曲线（戏法/已知法术/祈唤）与官方一致
     2. 契约法术位 SPELL_SLOTS.pact L10-20 数值（L11 起 3 槽 / L17 起 4 槽）
     3. 法术全池覆盖 = **官方 PHB'14 池 + 逐条记录的有意增补**（见 POOL/OFFICIAL/EXT 三表）
     4. 池内条目：id 唯一 / desc 非空 / desc 以「环级 · 」开头 / 与 SKILLS 环级一致
     5. 恢复白名单 35 条逐 id 存在
   ⚠ 2026-09-21 更新（两项有意增补，非"数据被改坏"）：
     · **A-2 扩展书入库**（XGtE 珊娜萨的万事指南 / TCE 塔莎的万事坩埚）——按用户拍板「重复的不入库、缺的新做」
     · **放开法术位**（用户拍板「按官方对齐」）：生成器 MAX_LVL_OF 抬到 9 环，7-9 环含扩展书条目
   运行：node js/tools/verify-warlock-official.js（exit 非零 = 失败）
   ============================================================ */
const path = require('path');
const B = path.join(__dirname, '..');
global.window = global;
global.OD = {};
require(path.join(B, 'data.js'));
require(path.join(B, 'spells.js'));
const OD = global.OD;

let failed = 0;
function ok(cond, msg) {
  if (!cond) { failed++; console.error('  ✗ ' + msg); }
}
function eq(actual, expected, msg) {
  if (actual === expected) return;
  failed++; console.error('  ✗ ' + msg + '（期望 ' + expected + '，实际 ' + actual + '）');
}

console.log('==== 邪术师官方数据校验（verify-warlock-official） ====');

/* 1. 职业表列 */
const wc = OD.CLASSES.find(x => x.id === 'warlock');
const C = [2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4];
const K = [2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 15];
const I = [0, 2, 2, 2, 3, 3, 4, 4, 5, 5, 5, 6, 6, 6, 7, 7, 7, 8, 8, 8];
eq(JSON.stringify(wc.spellTable && wc.spellTable.cantrips), JSON.stringify(C), 'spellTable.cantrips = 官方戏法曲线');
eq(JSON.stringify(wc.spellTable && wc.spellTable.known), JSON.stringify(K), 'spellTable.known = 官方已知法术曲线');
eq(JSON.stringify(wc.spellTable && wc.spellTable.invocations), JSON.stringify(I), 'spellTable.invocations = 官方祈唤曲线');

/* 2. pact 槽 L10-20 */
const P = OD.SPELL_SLOTS.pact;
eq(JSON.stringify(P[10]), JSON.stringify({ 5: 2 }), 'pact L10 = 5×2');
eq(JSON.stringify(P[11]), JSON.stringify({ 5: 3 }), 'pact L11 = 5×3');
eq(JSON.stringify(P[17]), JSON.stringify({ 5: 4 }), 'pact L17 = 5×4');
eq(JSON.stringify(P[20]), JSON.stringify({ 5: 4 }), 'pact L20 = 5×4');
eq(OD.mixedSlots([{ cls: 'warlock', level: 11 }])[5], 3, 'mixedSlots L11 契约位 3');

/* 3. 全池覆盖 = 官方 PHB'14 + 有意增补（逐条可核对；改这里必须写明理由与日期） */
/* 官方 PHB'14 魔契师各环池条数（2014 版职业表；7-9 环是玄奥秘法选择池） */
const OFFICIAL = { 1: 11, 2: 12, 3: 12, 4: 4, 5: 4, 6: 8, 7: 4, 8: 5, 9: 5 };
/* 有意增补（超出官方池的条数 + 来源） */
const EXT = {
  1: 1,   // +造成恐惧（XGtE 1 环）
  2: 4,   // +灼热射线（BG3/2026-08-25）· +心灵尖刺（XGE/2026-09-10）· +地缚 +幽影刃（XGtE）
  3: 8,   // +敌群环绕/雷霆步/召唤次级恶魔（XGtE）· +智能壁垒/魂灵环绕/精类召唤术/暗影衍体召唤术/亡灵召唤术（XGtE/TCE）
  4: 6,   // +魅惑怪物/元素灾厄/致病辐射/莫伊之影/召唤高等恶魔（XGtE）· +异怪召唤术（TCE）
  5: 7,   // +汲能术（XGE/2026-09-10）· +突触静止/渺远步/光墙术/骷髅之舞/地狱呼唤/负能量洪流（XGtE）
  6: 9,   // +四元素赋权/精神监狱/散射术/灵魂牢笼（XGtE）· +邪魔召唤术/塔莎超凡形态（TCE）
  7: 3,   // +众星冠冕/律令痛苦（XGtE）· +蓝纱一梦（TCE）
  8: 1,   // +疯狂之暗（XGtE）
  9: 2    // +心灵尖啸（XGtE）· +灾厄之刃（TCE）
};
const POOL = {};
for (const r of Object.keys(OFFICIAL)) POOL[r] = OFFICIAL[r] + (EXT[r] || 0);
const idsAll = [];
for (const ring of Object.keys(POOL)) {
  const arr = ring === '1' ? (OD.SPELLS.warlock['level1'] || []) : (OD.SPELLS.warlock['level' + ring] || []);
  eq(arr.length, POOL[ring], 'warlock level' + ring + ' 池条数 = 官方 ' + OFFICIAL[ring] + ' + 增补 ' + (EXT[ring] || 0));
  arr.forEach(it => idsAll.push(it.id));
}
eq(new Set(idsAll).size, idsAll.length, 'warlock 全池 id 唯一');
const RESTORED = ['comprehend-languages', 'illusory-script', 'unseen-servant',
  'crown-of-madness', 'enthrall', 'spider-climb', 'suggestion',
  'dispel-magic', 'gaseous-form', 'magic-circle', 'major-image', 'remove-curse', 'tongues',
  'hallucinatory-terrain', 'contact-other-plane', 'dream', 'scrying',
  'arcane-gate', 'eyebite', 'mass-suggestion', 'true-seeing',
  'etherealness', 'finger-of-death', 'forcecage', 'plane-shift',
  'demiplane', 'dominate-monster', 'feeblemind', 'glibness', 'power-word-stun',
  'astral-projection', 'foresight', 'imprisonment', 'power-word-kill', 'true-polymorph'];
RESTORED.forEach(id => ok(idsAll.includes(id), '恢复白名单 ' + id + ' 在池中'));

/* 4. 条目健康（环级头 / desc 非空 / ritual 与 SKILLS 环级一致） */
const RING_ZH = { 1: '一', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六', 7: '七', 8: '八', 9: '九' };
for (const ring of Object.keys(POOL)) {
  const arr = (OD.SPELLS.warlock['level' + ring] || []);
  arr.forEach(it => {
    ok(!!it.name && !!it.desc, 'level' + ring + ' ' + it.id + ' desc 非空');
    if (+ring >= 2) {   // 2-9 环为生成池（官方字段头）；0-1 环 data.js 手写短 desc 无环级头
      ok(new RegExp('^' + RING_ZH[ring] + '环 · ').test(it.desc), 'level' + ring + ' ' + it.id + ' desc 环级头（' + it.desc.slice(0, 14) + '…）');
    }
    if (OD.SKILLS[it.id]) {
      const skLv = OD.SKILLS[it.id].level || 0;
      ok(skLv === +ring, 'level' + ring + ' ' + it.id + ' 与 SKILLS 环级一致（SKILLS=' + skLv + '）');
    }
  });
}
/* 戏法池 = 官方 9 + 扩展书 11（鸣雷破/亡者丧钟/创造篝火/霜噬/虫群孳生/魔石术/
   轰雷剑/翠炎剑/闪电牵引/心灵之楔/剑刃爆发 —— XGtE/TCE，2026-09-21 A-2 批①） */
const cant = OD.SPELLS.warlock.cantrips || [];
eq(cant.length, 9 + 11, 'warlock 戏法池 = 官方 9 + 扩展书 11');
['blade-ward', 'chill-touch', 'eldritch-blast', 'friends', 'mage-hand', 'minor-illusion',
  'poison-spray', 'prestidigitation', 'true-strike'].forEach(id => ok(cant.some(x => x.id === id), '戏法 ' + id));

console.log('----');
if (failed) { console.error('❌ 校验失败 ' + failed + ' 项（邪术师数据被改坏——检查 gen-spells EXCLUDE 豁免/删除清单白名单）'); process.exit(1); }
console.log('✅ 邪术师官方数据校验全过');
