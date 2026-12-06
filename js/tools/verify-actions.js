/* 怪物动作/多重攻击运行时验证(2026-08-25)
   ✅ 2026-09-16 已修复——原先"需人工重写 DOM stub"的判断**作废**：根因只是
      getElementById stub 少了 dataset 字段（同文件 createElement stub 本来就有），
      game.js:1966 bindStageHover 读 bar.dataset.hoverBound 即崩，补 dataset: {} 跑通。
      已知局限（不影响本脚本用途）：stub 对任何 id 都返回假对象，所以
      `if (!el) return` 这类守卫永不触发 → 覆盖面窄于浏览器真实路径；
      要彻底覆盖需按 index.html 的 id 白名单返回 null，属可选加固（暂不做）。
      （同类可用替代：verify-monsters.js / check-multi.js / audit-multiattack-official.js 均正常） */
global.window = global; global.OD = { router: { current: 'main', show() {} } };
global.localStorage = (() => { const m = {}; return {
  getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; }
}; })();
/* 2026-09-26（gr156）：stub 改成**按 id 缓存**。原来每次 `getElementById` 返回新对象 ⇒ 加载期绑在元素上的
   `onclick` 下一刻就丢，**无法验证「绑事件 → 触发」这类行为**（聊天框拦截就是这么发现的盲区）。
   缓存版让 `$('x') === $('x')`，与浏览器一致；同时补 value/innerHTML/children 的真实现（能读回结果）。 */
const els = {};
function mkEl(id) {
  return {
    id: id || '', value: '', innerHTML: '', textContent: '', className: '', disabled: false,
    scrollTop: 0, scrollHeight: 0, style: {}, dataset: {}, children: [],
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; },
    insertBefore(c) { this.children.unshift(c); return c; },
    remove() {}, focus() {}, select() {}, setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, removeEventListener() {},
    /* 2026-09-26（gr156）：`querySelector` 现在返回 dummy（见下），所以 dummy 的方法面必须够宽——
       真实代码会在它上面调 scrollIntoView / getBoundingClientRect / closest 之类（原来 `querySelector` 返回 null 时
       这些行被 `if (c)` 跳过，换 dummy 后就会走到）。缺一个就崩，这跟 stub 的本意相反。 */
    scrollIntoView() {}, scrollTo() {}, blur() {}, click() {},
    getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0 }; },
    closest() { return null; }, matches() { return false; }, contains() { return false; },
    cloneNode() { return mkEl(); }, insertAdjacentHTML() {}, insertAdjacentElement() { return null; },
    animate() { return { cancel() {}, finish() {}, addEventListener() {}, finished: Promise.resolve() }; },
    getContext() { return null; }, toDataURL() { return ''; },
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    parentNode: null, parentElement: null, nextSibling: null, previousSibling: null, childNodes: [],
    offsetWidth: 0, offsetHeight: 0, offsetTop: 0, offsetLeft: 0, clientWidth: 0, clientHeight: 0, scrollWidth: 0,
    /* querySelector 返回**惰性 dummy**（不是 null）：真 DOM 里 `[data-recall]` 这类子元素是存在的，
       返回 null 会让 appendMsg 之类的真实代码在 stub 里崩（原来从没走到这条路径，所以没暴露）。 */
    querySelector() { return this._q || (this._q = mkEl()); }, querySelectorAll() { return []; },
    get firstChild() { return this.children[0] || null; }
  };
}
global.document = {
  addEventListener() {},
  getElementById(id) { return els[id] || (els[id] = mkEl(id)); },
  createElement() { return mkEl(); },
  querySelector() { return null; }, querySelectorAll() { return []; },
  body: mkEl(), documentElement: mkEl()
};
global.requestAnimationFrame = cb => cb();
global.addEventListener = () => {};
const path = require('path');
const B = path.join(path.resolve(__dirname, '..', '..'), 'js') + path.sep;   // 2026-09-15：改相对定位（原硬编码绝对路径）
require(B + 'data.js');
require(B + 'monsters.js');
require(B + 'store.js');
require(B + 'ui.js');
require(B + 'audio.js');
require(B + 'llm.js');    // 2026-09-15：补缺失依赖——game.js:146 调 OD.llm.enabled()，不加载必崩
require(B + 'game.js');
require(B + 'combat-core.js');
require(B + 'battle.js');
const OD = global.OD;

// 统计怪物动作数据
let multi = 0, actMonsters = 0, totalActs = 0;
OD.MONSTERS.forEach(m => {
  if (m.multiAttack && m.multiAttack > 1) multi++;
  if (m.actions && m.actions.length) { actMonsters++; totalActs += m.actions.length; }
});
console.log('怪物库:', OD.MONSTERS.length, '| 多重攻击:', multi, '| 有动作:', actMonsters, '| 动作总数:', totalActs);

// 战斗冒烟:大地精长官 vs 玩家——AI 行动(动作技能/多重攻击)
const chars = [
  { id: 'tank', name: '战士', cls: '战士', race: '人类', avatar: '🧙', hp: 20, maxHp: 20, ac: 16, attackBonus: 5, damageDice: '1d8', damageBonus: 3, attributes: { str: 16, dex: 12, con: 14 }, spells: null }
];
OD.session.begin({ mode: 'llm', script: '旅队遇袭', worldbook: '遗忘大陆', enemies: [] }, chars);
const s = OD.session.get();
OD.battle.start({ party: s.party, enemies: [{ type: '大地精长官', count: 1 }], scene: { gridWidth: 10, gridHeight: 7, obstacles: [], spawns: [] }, mode: 'llm' });
const core = OD.battle.getCore();
const capt = core.combatants.find(c => !c.isPlayer);
console.log('大地精长官 hits:', capt.hits);
// 2026-09-16 修：技能对象没有 dice 键（键为 damageDiceSides/damageCount/damageBonus），
// 原打印 `x.dice` 恒 undefined，看着像数据缺失，实为脚本字段名过期。
console.log('动作技能:', (capt.skills || []).filter(x => x.id && x.id.indexOf('mon-') === 0).map(x => x.id + ' ' + (x.damageCount || 1) + 'd' + x.damageDiceSides + '+' + x.damageBonus + ' hits=' + x.hits).join(' | '));
console.log('AI 可行动作技能数:', (capt.skills || []).filter(x => x.consume === 'action' && x.target === 'unit').length);

/* ---------------- 2026-09-26（gr156）聊天框「误发控制台指令」拦截（用户真机踩坑 `enc 侧2` 的回归锁） ----------------
   真机事故：控制台指令只能在 `~` 里敲，用户发进了聊天框 ⇒ DM 把「侧2」当剧情、凭空造了个遭遇并开战。
   行为契约：① 整句形如**控制台接受的任何指令** ⇒ 拦下（提示去控制台）+ **保留输入框内容**；
   ② 普通句子（含 `encounter` 这种「长得像但不是指令」的）照常走 DM（输入框被清空）。 */
const CHAT = global.document.getElementById('chatLog'), TXT = global.document.getElementById('chatText');
const chatText = () => CHAT.children.map(d => d.innerHTML || d.textContent || '').join('\n');
const sendText = t => { TXT.value = t; TXT.disabled = false; global.document.getElementById('btnChatSend').onclick(); };
let chatFail = 0;
const must = (cond, msg) => { if (cond) { console.log('  ✓ ' + msg); } else { chatFail++; console.error('  ✗ ' + msg); } };
[ 'enc 3', 'enc', 'cheat 1', 'CHEAT 1', 'fight 5 2', 'fight_3', 'end', 'quit', 'god', 'gold', 'additem 治疗药水 2',
  'lvup 战士 5', 'chapter up', 'chaptertext 1', 'long_rest', 'newworld region 试炼场', '/enc 侧2', '~cheat 1',
  /* 2026-10-10 片 5：新指令也要被认出来（**认不出就会被当聊天内容发给 DM**——用户踩过 enc 侧2 那次）。 */
  'spawn 青年红龙', 'spawn 巫妖 2', 'spawn lich', 'ability add 战士 传奇抗性 3', 'ability list', 'ability del 战士 魔法抗性'
].forEach(t => {
  CHAT.children.length = 0;
  sendText(t);
  must(chatText().indexOf('控制台指令') !== -1, '拦下并提示去控制台：' + t);
  must(TXT.value === t, '被拦时输入框内容保留（可切到控制台粘贴）：' + t);
});
CHAT.children.length = 0;
sendText('encounter');                 // 长得像指令但不是
must(chatText().indexOf('控制台指令') === -1, '非指令（encounter）不拦');
must(TXT.value === '', '非指令照常发出（输入框被清空）');
CHAT.children.length = 0;
sendText('我要 end 这次行动');          // 含指令名但不是整句指令
must(chatText().indexOf('控制台指令') === -1, '普通中文句子不拦（含 end 字样）');
CHAT.children.length = 0;
/* 2026-10-10 片 5：参数上限从 3 提到 4（给 ability add 用）之后，**只有 ability 认第 4 个参数**
   —— 其余指令多出第 4 个词就不算指令（收口写在 consoleCmdOf 里，这里钉住它）。
   ⚠ 三词/四词的句子（"gold and silver coins"）在我这轮之前就已经会被拦（参数上限本来就是 3），
     属于既有的小瑕疵、不在本轮修（要修得给"哪些指令该吃几个参数"列白名单，风险更大）。 */
sendText('gold and silver coins please');
must(chatText().indexOf('控制台指令') === -1, '★ 五词英文句子不拦（第 4 个参数只对 ability 开口）');
CHAT.children.length = 0;
sendText('ability add 战士 传奇抗性 3');
must(chatText().indexOf('控制台指令') !== -1, '★ 而 ability 的四参写法**要**拦（它确实是指令）');
console.log(chatFail ? ('❌ 聊天框拦截断言失败 ' + chatFail + ' 条') : '✅ 聊天框拦截断言全过');
if (chatFail) process.exit(1);
