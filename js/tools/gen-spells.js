/* ============================================================
   gen-spells.js · 车卡法术库 2-9 环生成器（一次性工具，可重跑）
   数据源（5E 不全书，2026-09-15 起唯一位置 = 项目内 dnd参考文件/）：
     dnd参考文件/5E 不全书_txt/玩家手册/魔法/法术详述/{戏法,1环..6环}.txt  —— 官方全文（2024 版命名）
     dnd参考文件/5E 不全书_txt/玩家手册/魔法/法术列表/{8 职业}.txt        —— 职业清单（2014 版命名）
   扩展书源（2026-09-19 A-2 新增，见文末「扩展书法术源」段）：
     珊娜萨的万事指南（XGtE）/ 塔莎的万事坩埚（TCE）的法术列表 + 法术详述
   覆盖层（2026-08-27 用户爬 5eTools 全量法术 CSV，拍板升级 2024 数值）：
     5eTools所有法术信息拉取.csv —— 按英文名匹配，覆盖 desc 头字段（施法时间/距离/成分/持续）+ 仪式标记；
     保持项目格式风格（"1 动作"空格、V/S/M 缩写、距离形状括号保留、材料描述清理冗余价值标注）
   输出：js/spells.js（OD.SPELLS 每职业 level2..level9 追加；0+1 环在 data.js 不动）
   名称匹配：中文名精确优先；失败则英文名归一化（去版本前缀 + 标点）兜底；
   仍不匹配输出报告，人工在 ALIASES 补别名后重跑。
   运行：node js/tools/gen-spells.js
   ============================================================ */
const fs = require('fs');
const path = require('path');

// 2026-09-15 路径修复：数据源唯一位置 = 项目内 dnd参考文件/
// （原为 '..','..','..' 三层上跳，少算一层，实际一直读的是项目外 UI原型/dnd参考文件）
const PROJECT = path.resolve(__dirname, '..', '..');
const DATA = path.join(PROJECT, 'dnd参考文件');
const MAGIC_DIR = path.join(DATA, '5E 不全书_txt', '玩家手册', '魔法');
const DETAIL_DIR = path.join(MAGIC_DIR, '法术详述');
const LIST_DIR = path.join(MAGIC_DIR, '法术列表');
const OUT = path.join(__dirname, '..', 'spells.js');

const LEVELS = ['戏法', '一环', '二环', '三环', '四环', '五环', '六环', '七环', '八环', '九环'];   // 0..9
const DETAIL_FILES = [['戏法', 0], ['1环', 1], ['2环', 2], ['3环', 3], ['4环', 4], ['5环', 5], ['6环', 6],
  ['7环', 7], ['8环', 8], ['9环', 9]];
const CLASSES = [
  ['法师', 'wizard'], ['牧师', 'cleric'], ['游侠', 'ranger'], ['吟游诗人', 'bard'],
  ['术士', 'sorcerer'], ['邪术师', 'warlock'], ['德鲁依', 'druid'], ['圣武士', 'paladin']
];
const LVL_ZH = { 0: '戏法', 1: '一环', 2: '二环', 3: '三环', 4: '四环', 5: '五环', 6: '六环', 7: '七环', 8: '八环', 9: '九环' };
/* 生成环级上限（2026-09-21 用户拍板「放开法术位，按照官方对齐」）：
   全职施法者 = 9 环（官方 L17 起有 9 环位）；半施法者（游侠/圣武士）= 5 环（官方 L17 起有 5 环位）。
   邪术师 7-9 环是玄奥秘法选择池（本表也到 9）。 */
const HALF_CASTERS = ['ranger', 'paladin'];
const MAX_LVL_OF = clsId => HALF_CASTERS.includes(clsId) ? 5 : 9;
/* A-2 分批闸门（2026-09-19）：扩展书只生成 [EXT_LVL_FROM, EXT_LVL_TO] 环级。
   0/1 环**不经生成器**（车卡 0/1 环表手写在 data.js，架构如此）——见 EXT_LVL_FROM = 2。 */
const EXT_LVL_FROM = 2;
const EXT_LVL_TO = 9;   // 2026-09-21 放开法术位：扩展书 7-9 环（A-2 批④ 的 13 条）随之入库

/* 中文名 → 详述条目（按环级分桶，正文里的 ｜ 效应行不在此列） */
const byName = {};      // `${lvl}:${zh}` → entry
const byEnNorm = {};    // `${lvl}:${enNorm}` → entry
const allEntries = [];

function normStr(s) {
  return String(s || '').toLowerCase().replace(/[’‘']/g, "'").replace(/\s+/g, ' ').trim();
}
/** 英文名归一化：去掉 5e 2014 版姓名前缀（2024 版多为无前缀），用于跨版本匹配；
    兼容 's 与英文名粘连（源文件 "Leomund’sTiny Hut" 无空格） */
function normEn(en) {
  let n = normStr(en);
  n = n.replace(/^([a-z]+)'s(?=[a-z\s]|$)/, (m, name) => {
    const PREFIXED = ['melf', 'mordenkainen', 'otiluke', 'otto', 'tasha', 'nystul', 'drawmij',
      'leomund', 'tenser', 'bigby', 'evard', 'maximilian', 'snilloc', 'aghanazzar', 'arnaud',
      'jelenneth', 'jubilee', 'earthen', 'faithful'];
    return PREFIXED.includes(name) ? '' : m;   // 非已知前缀保留原样
  }).trim();
  return n;
}
/** 英文名 → kebab id（与现有 id 体系一致：magic-missile / hail-of-thorns） */
function kebabId(en) {
  return normStr(en).replace(/[']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
/** 正文/字段换行清洗：中文无空格直接拼接（官方文本硬换行在句中） */
function wrapJoin(lines) {
  return lines.map(l => l.trim()).filter(Boolean).join('');
}

/* ---------- 格式助手（玩家手册源 + 扩展书源共用；2026-09-19 提到此处避免 TDZ） ---------- */
const fmtTime = v => v.replace(/^(\d+)\s*(动作|附赠动作|反应|分钟|小时)$/, '$1 $2');
const fmtRange = v => v.replace(/^(\d+)\s*尺$/, '$1 尺');
const fmtDur = v => v.replace(/(至多|最长)\s*(\d)/g, '$1 $2').replace(/(\d)(分钟|小时|秒|天|日)/g, '$1 $2');

/* 源文件个别条目格式异常（无｜分隔符 / 字段缺冒号）的原文预处理 */
const RAW_FIX = {
  '3环': [
    ['死者交谈Speak with\nDead', '死者交谈｜Speak with Dead'],
    ['施法距离150尺', '施法距离：150 尺']
  ]
};

/* ---------- 1. 解析法术详述（条目间无空行，按"中文名｜纯ASCII英文"行识别新条目；
   正文里的效应行如"沉睡｜Asleep。目标…"因 ｜ 后含中文不误判） ---------- */
for (const [file, lvl] of DETAIL_FILES) {
  let txt = fs.readFileSync(path.join(DETAIL_DIR, file + '.txt'), 'utf8');
  for (const [from, to] of RAW_FIX[file] || []) txt = txt.replace(from, to);
  let cur = null;
  for (const raw of txt.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const nm = line.match(/^([^｜]+?)｜([\x00-\x7F’‘'\s]*)$/);   // 英文可含弯引号 ’
    if (nm) {
      cur = { zh: nm[1].trim(), enParts: nm[2] ? [nm[2].trim()] : [], lines: [], startedFields: false };
      allEntries.push(cur);
      continue;
    }
    if (!cur) continue;                       // 文件标题行（如"六环"）
    if (!cur.startedFields && /^[\x00-\x7F’‘'"\-/()\s]+$/.test(line)) { cur.enParts.push(line); continue; }  // 英文名续行
    cur.startedFields = true;
    cur.lines.push(line);
  }
  for (const entry of allEntries.filter(e => e.lvl == null)) {
    entry.lvl = lvl;
    entry.en = entry.enParts.join(' ').trim();
    const fields = {};
    let bodyStart = -1;
    for (let j = 0; j < entry.lines.length; j++) {
      const f = entry.lines[j].match(/^(施法时间|施法距离|法术成分|持续时间)：(.*)$/);
      if (f) {
        fields[f[1]] = f[2].trim();
        if (f[1] === '持续时间') bodyStart = j;
      }
    }
    entry.fields = fields;
    entry.body = bodyStart >= 0 ? wrapJoin(entry.lines.slice(bodyStart + 1)) : '';
    // 仪式法术标记（2026-08-26）：环级行（lines[0]）含「（仪式）」→ ritual: true（如"一环 预言（仪式）"）
    entry.ritual = /（仪式）/.test(entry.lines[0] || '');
    const key = lvl + ':' + entry.zh;
    byName[key] = byName[key] || entry;
    if (entry.en) {
      const enk = lvl + ':' + normEn(entry.en);
      if (!byEnNorm[enk]) byEnNorm[enk] = entry;
    }
  }
}

/* ---------- 2. 解析职业清单（0-6 环） ---------- */
const classLists = {};   // clsId → { 环级: [{zh, en}, ...] }（zh/en 均取 2014 列表原文）
for (const [zhCls, clsId] of CLASSES) {
  const txt = fs.readFileSync(path.join(LIST_DIR, zhCls + '.txt'), 'utf8');
  const lists = {};
  let cur = null;
  let last = null;       // 上一条法术（英文名可能跨行）
  for (let line of txt.split('\n')) {
    line = line.trim();
    if (!line) continue;
    const h = line.match(/^(?:0环戏法|([0-9一二三四五六七八九])环)$/);
    if (h) {
      const d = h[1];
      cur = d === undefined ? 0 : /[0-9]/.test(d) ? parseInt(d, 10) : '一二三四五六七八九'.indexOf(d) + 1;
      lists[cur] = []; last = null; continue;
    }
    if (cur === null) continue;                          // 标题行（职业名/职业法术 Title）
    if (/^[\x00-\x7F\s]+$/.test(line)) {                 // 英文名续行（"Hideous Laughter"）
      if (last) last.en += ' ' + line;
      continue;
    }
    if (/^[0-9]/.test(line)) continue;                   // 兜底：数字开头非法术名
    // 中文名 = 首个 ASCII 字母之前（中文名可含 "/" 如 目盲/耳聋术）；英文 = 其后（含跨行续接）
    const at = line.search(/[A-Za-z]/);
    const zh = at > 0 ? line.slice(0, at).trim() : line;
    last = { zh, en: at > 0 ? line.slice(at).trim() : '' };
    lists[cur].push(last);
  }
  classLists[clsId] = lists;
}

/* ============================================================
   扩展书法术源（2026-09-19 A-2：XGtE 珊娜萨的万事指南 / TCE 塔莎的万事坩埚）
   列表 = <书名>/法术/法术列表.txt（职业归属）；详述 = <书名>/法术/法术详述/{戏法,1环..9环}.txt
   ⚠ 与玩家手册源的格式差异（实测，勿照抄上面的 PHB 解析器）：
     · 两书详述都在字段前多插「学派」「环级」行（**顺序不定**，TCE 还会合并成一行「戏法 塑能」/「咒法 戏法」）
     · XGtE 字段名有时写「距离：」而非「施法距离：」；成分写全称「言语，姿势，材料（…）」（TCE 写缩写）
     · 字段值会跨行断开：「距离：60」+「尺」、「持续时间：专注，至多 1」+「分钟」
     · 英文名跨行（「控火术｜Control」+「Flames」）；TCE 个别粘连无空格（SummonShadowspawn）
     · 列表与详述中文译名不一致（列表 霜噬术/舞风术/塑土 → 详述 霜噬/舞风/塑土术）→ EXT_ALIAS
     · 详述里夹带**非法术条目**（典礼术的三式礼仪、自然守卫的原始猛兽/战争巨树、灵魂牢笼的四个动作…）
       → 一律不生成：只认职业列表引用到的名字，这些自然被过滤掉
     · 编码：**UTF-8**（旧 TODO 记的「GBK」是错的——实测首字节 E6 B3 95 就是「法」）
   id 用**原始英文名**（不做 2014 姓名前缀剥离）：这些法术多数 2024 版不存在，
     前缀就是正式名；且原始名能与 5eTools CSV 的英文名对上（norm 后比对）→ 覆盖层可用
   ============================================================ */
const EXT_BOOKS = [['珊娜萨的万事指南', 'XGtE'], ['塔莎的万事坩埚', 'TCE']];
const EXT_ROOT = path.join(DATA, '5E 不全书_txt');   // 扩展书与玩家手册同在 5E 不全书_txt/ 下
const EXT_DETAIL_FILES = [['戏法', 0], ['1环', 1], ['2环', 2], ['3环', 3], ['4环', 4], ['5环', 5], ['6环', 6],
  ['7环', 7], ['8环', 8], ['9环', 9]];
const EXT_SCHOOLS = ['变化', '塑能', '咒法', '防护', '死灵', '附魔', '幻术', '预言'];
const EXT_FLD_RE = /^(施法时间|施法距离|距离|法术成分|成分|持续时间)：/;
const EXT_CLS_MAP = {
  '诗人': 'bard', '吟游诗人': 'bard', '牧师': 'cleric', '德鲁伊': 'druid', '德鲁依': 'druid',
  '圣武士': 'paladin', '游侠': 'ranger', '术士': 'sorcerer', '邪术师': 'warlock', '法师': 'wizard'
  /* 奇械师 Artificer 不属本原型 8 施法职业 → 不映射（TCE 无奇械师独占法术，实测无遗漏） */
};
/* 列表中文名 → 详述中文名（两处译名不一致；报告「清单→详述 匹配失败」会提示补表） */
const EXT_ALIAS = { '霜噬术': '霜噬', '舞风术': '舞风', '塑土': '塑土术' };
/* 详述英文名跨行断开后粘连（TCE「暗影衍体召唤术｜SummonShadowspawn」无空格）→ 生成 id 修正 */
const EXT_FIX_ID = { 'SummonShadowspawn': 'summon-shadowspawn' };

/* 成分：全称→项目缩写；括号内逗号是材料描述，不能当分隔符 */
function extComp(s) {
  let out = '', depth = 0;
  for (const ch of String(s || '')) {
    if (ch === '（' || ch === '(') { depth++; out += '（'; continue; }
    if (ch === '）' || ch === ')') { depth--; out += '）'; continue; }
    if (depth === 0 && (ch === '，' || ch === ',')) { out += '、'; continue; }
    out += ch;
  }
  return out.replace(/言语/g, 'V').replace(/姿势/g, 'S').replace(/材料/g, 'M')
    .replace(/、\s+/g, '、').replace(/[、，,]+$/, '');
}
/* 施法时间值常带触发条件（「1反应，于你受到…时进行」）——首段格式化，其余原样 */
function extTime(s) {
  const parts = String(s || '').split('，');
  return [fmtTime(parts[0]), ...parts.slice(1)].join('，');
}

/* ---------- 2b-1. 解析扩展书详述 ---------- */
function parseExtDetail(bookDir) {
  const out = [];
  const dir = path.join(EXT_ROOT, bookDir, '法术', '法术详述');
  for (const [file, lvl] of EXT_DETAIL_FILES) {
    const p = path.join(dir, file + '.txt');
    if (!fs.existsSync(p)) continue;                    // TCE 无 8 环文件（该书中也无 8 环法术）
    let cur = null;
    for (const raw of fs.readFileSync(p, 'utf8').split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const nm = line.match(/^([^｜]+?)｜([\x00-\x7F’‘'\s]*)$/);   // 同 PHB：｜ 后仅 ASCII（防误吞正文小标题）
      if (nm) { cur = { lvl, zh: nm[1].trim(), enParts: nm[2] ? [nm[2].trim()] : [], lines: [], head: true }; out.push(cur); continue; }
      if (!cur) continue;
      if (cur.head) {
        if (/^[\x00-\x7F’‘'\s]+$/.test(line)) { cur.enParts.push(line); continue; }   // 英文名续行
        const toks = line.replace(/（仪式）/g, '').split(/\s+/).filter(Boolean);
        if (toks.length && toks.every(t => EXT_SCHOOLS.includes(t) || LVL_ZH[t] !== undefined || /^\d+环$/.test(t))) {
          if (/仪式/.test(line)) cur.ritual = true;                                     // 「防护（仪式）」
          continue;
        }
        cur.head = false;
      }
      cur.lines.push(line);
    }
  }
  for (const e of out) {
    e.en = e.enParts.join(' ').trim();
    const L = e.lines;
    const idx = [];
    L.forEach((l, i) => { if (EXT_FLD_RE.test(l)) idx.push(i); });
    /* 前三个字段：值是「本字段行 → 下一字段行」的全部内容（天然吃掉跨行断句） */
    const fields = {};
    idx.forEach((i, k) => {
      const key = L[i].match(EXT_FLD_RE)[1];
      const to = k + 1 < idx.length ? idx[k + 1] : L.length;
      const val = L.slice(i, to).map(s => s.replace(EXT_FLD_RE, '')).join('');
      fields[key === '距离' ? '施法距离' : key === '成分' ? '法术成分' : key] = val;
    });
    /* 持续时间是最后一个字段：值若继续吃会把正文吞掉 → 只在「值仍以数字结尾」时续吃
       （覆盖「持续时间：专注，至多 1」+「分钟」、「立即或 1」+「个小时（见下文）」） */
    let bodyFrom = idx.length ? idx[idx.length - 1] + 1 : 0;
    if (idx.length) {
      const i = idx[idx.length - 1];
      let val = L[i].replace(EXT_FLD_RE, ''), j = i + 1;
      while (j < L.length && /\d$/.test(val) && !EXT_FLD_RE.test(L[j])) { val += L[j]; j++; }
      fields['持续时间'] = val;
      bodyFrom = j;
    }
    Object.keys(fields).forEach(k => { fields[k] = String(fields[k]).trim(); });   // 源文件字段值常带首尾空格（"·  10 分钟"）
    e.fields = fields;
    e.body = L.slice(bodyFrom).join('').replace(/\{[a-z]+\}/g, '');   // 源文件残留的 {concept} 之类标记
  }
  /* 去重：XGtE 3 环「迷你仆役」在源文件里出现两次 */
  const seen = new Set();
  return out.filter(e => { const k = e.lvl + ':' + e.zh; if (seen.has(k)) return false; seen.add(k); return true; });
}

/* ---------- 2b-2. 解析扩展书职业清单 ---------- */
function parseExtList(bookDir, tag) {
  const lines = fs.readFileSync(path.join(EXT_ROOT, bookDir, '法术', '法术列表.txt'), 'utf8')
    .split('\n').map(l => l.trim()).filter(Boolean);
  const out = [];   // {lvl, zh(列表原名), classes[]}
  const lvlOf = s => Object.values(LVL_ZH).indexOf(s);
  const add = (lvl, zh, cls, en) => {
    let hit = out.find(o => o.lvl === lvl && o.zh === zh);
    if (!hit) { hit = { lvl, zh, en: en || '', classes: [] }; out.push(hit); }
    if (cls && !hit.classes.includes(cls)) hit.classes.push(cls);
  };
  if (tag === 'TCE') {
    /* 扁平表格：表头最后一行是「职业」，其后每 7 行一组（环阶/中文/原文/学派/专注/仪式/职业） */
    const rows = lines.slice(lines.findIndex(l => l === '职业') + 1);
    for (let i = 0; i + 6 < rows.length; i += 7) {
      const lv = lvlOf(rows[i]);
      if (lv < 0) continue;
      rows[i + 6].split(/[，,]/).map(s => s.trim()).forEach(c => { const id = EXT_CLS_MAP[c]; if (id) add(lv, rows[i + 1], id, rows[i + 2]); });
    }
  } else {
    /* 按职业分节（「诗人法术」…）+「环级：名，名」（清单可跨行续：二环：烟火，↵写入空中，守护之风） */
    let cls = null, lvl = null, acc = null;
    const flush = () => {
      if (acc && cls && lvl != null) acc.split(/[，,]/).map(s => s.trim()).filter(Boolean).forEach(zh => add(lvl, zh, cls));
      acc = null;
    };
    for (const line of lines) {
      const cm = line.match(/^(.+?)法术$/);
      if (cm && EXT_CLS_MAP[cm[1]]) { flush(); cls = EXT_CLS_MAP[cm[1]]; lvl = null; continue; }
      const lm = line.match(/^(戏法|[一二三四五六七八九]环)：(.*)$/);
      if (lm) { flush(); lvl = lvlOf(lm[1]); acc = lm[2]; continue; }
      if (acc !== null) acc += '，' + line;
    }
    flush();
  }
  return out;
}

/* ---------- 2b-3. 清单 × 详述 交叉 → extByClass[clsId][lvl] = [item] ---------- */
const extByClass = {};
const extUnresolved = [];   // 清单有、详述匹配不上（应保持为空；非空则往 EXT_ALIAS 补）
const extReport = {};       // tag → { det, lst, unused }
for (const [bookDir, tag] of EXT_BOOKS) {
  const det = parseExtDetail(bookDir);
  const lst = parseExtList(bookDir, tag);
  const referenced = e => lst.some(l => l.lvl === e.lvl && (EXT_ALIAS[l.zh] || l.zh) === e.zh);
  /* 详述里夹带的**子选项条目**不是独立法术，但正文不能丢——否则父法术 desc 会以
     「…选择下述效果之一。」结尾却一个选项都没有（转化岩石 / 德鲁伊林地 / 自然之怒 / 自然守卫 / 灵魂牢笼）。
     源文件里子选项**总是紧跟父法术**，故归并到「上一条被清单引用的条目」正文末尾。 */
  let lastRef = null;
  for (const e of det) {
    if (referenced(e)) { lastRef = e; continue; }
    if (lastRef && lastRef.lvl === e.lvl) lastRef.body += '【' + e.zh + '】' + e.body;
  }
  extReport[tag] = { det: det.length, lst: lst.length, unused: det.filter(e => !referenced(e)) };
  /* 清单 → 详述：中文名（走 EXT_ALIAS 归一）优先，英文名兜底（TCE 清单带英文列，XGtE 不带） */
  const byZh = new Map(), byEn = new Map();
  det.forEach(e => {
    if (!byZh.has(e.lvl + ':' + e.zh)) byZh.set(e.lvl + ':' + e.zh, e);
    if (e.en) { const k = e.lvl + ':' + normEn(e.en); if (!byEn.has(k)) byEn.set(k, e); }
  });
  for (const l of lst) {
    if (l.lvl < EXT_LVL_FROM || l.lvl > EXT_LVL_TO) continue;
    const e = byZh.get(l.lvl + ':' + (EXT_ALIAS[l.zh] || l.zh)) || (l.en ? byEn.get(l.lvl + ':' + normEn(l.en)) : null);
    if (!e) { extUnresolved.push(tag + ' ' + (LVL_ZH[l.lvl] || l.lvl) + '：' + l.zh); continue; }
    for (const clsId of l.classes) {
      const cur = (extByClass[clsId] = extByClass[clsId] || {});
      const arr = (cur[l.lvl] = cur[l.lvl] || []);
      if (arr.some(x => x.name === e.zh)) continue;                       // 同职业同环级同名去重
      arr.push({
        id: kebabId(EXT_FIX_ID[e.en] || e.en) || 'spell-ext-' + l.lvl + '-' + arr.length,
        name: e.zh,
        desc: LVL_ZH[e.lvl] + ' · ' + extTime(e.fields['施法时间'] || '—') + ' · ' + fmtRange(e.fields['施法距离'] || '—') +
          ' · ' + extComp(e.fields['法术成分'] || '—') + ' · ' + fmtDur(e.fields['持续时间'] || '—') + '。' + e.body,
        ...(e.ritual ? { ritual: true } : {})
      });
    }
  }
}

/* ---------- 3. 匹配 + 生成 ---------- */
/* 手动别名表：中文名不精确匹配时的兜底（{环级: 列表名: 详述名}）——报告输出后人工补 */
const ALIASES = {
  // 详述源文件错字：灵体卫士S｜piritGuardians（应作 Spirit Guardians）
  3: { '灵体卫士': '灵体卫士S' }
};
/* 详述源文件错字的中文名修正（生成时展示名用修正值；id 兜底用列表英文名） */
const FIX_ZH = { '灵体卫士S': '灵体卫士' };
/* 详述源文件损坏英文名的 id 修正（key = 详述原始英文） */
const FIX_ID = { 'piritGuardians': 'spirit-guardians' };
/* 用户减法清单（2026-08-22 第一轮 42 个 + 2026-08-23 第二轮 71 个 = 113 个低价值法术）：
   按详述中文名排除（e.zh；含 FIX_ZH 前的原始名），删除即不可学。
   第一轮：仪式/长时间持续/纯叙事无互动价值；第二轮（战斗化盘点拍板）：实际战斗无法做效果的纯叙事/探索/仪式类。
   第二轮保留 RP 叙事（不在清单）：侦测思想/卜筮术/预言术/通神术/问道自然/死者交谈；墙类留 火/冰/力场/棘 */
const EXCLUDE = {
  1: ['警报术', '通晓语言', '迷幻手稿', '无声幻影', '谭森浮碟术', '隐形仆役'],
  2: ['遗体防腐', '物件定位术', '魔嘴术', '涅斯图魔法灵光', '魅影之力', '魔绳术', '暗示术',
    '动物信使', '安定心神', '不灭明焰', '黑暗视觉', '强化属性', '注目术', '召唤坐骑',
    '寻找陷阱', '动植物定位术', '行动无踪', '防护毒素', '识破隐形', '蛛行术', '诚实之域',
    '变身术', '疯狂冠冕'],
  3: ['鹰眼术', '假死术', '守卫刻文', '李欧蒙小屋', '防护法阵', '气化形体', '短讯术', '魅影驹', '回避侦测', '巧言术',
    '希望信标', '闪现术', '造粮术', '昼明术', '解除魔法', '高等幻影', '融身入石', '移除诅咒', '植物交谈',
    '水下呼吸', '水上行走', '风墙术'],
  4: ['鬼斧神工', '幻景', '李欧蒙秘藏箱', '生物定位术', '摩登肯私人密室', '摩登肯忠犬', '变形术',
    '秘法眼', '生命灵光', '净化灵光', '强迫术', '操控水体', '塑石术'],
  5: ['活化物件', '毕格比之手', '异界探知', '造物术', '托梦术', '指使术', '通晓传奇', '假象术', '篡改记忆', '异界誓缚', '伪装术',
    '防活物护罩', '启蒙术', '原力法阵', '反制善恶', '高等复原术', '圣居', '穿墙术', '转生术', '心灵遥控',
    '传送法阵', '树跃术', '石墙术'],
  6: ['秘法门', '触发术', '卓姆吉瞬间召唤', '摄心目光', '寻路术', '禁制术', '法术无效结界', '铜墙铁壁', '英雄宴',
    '魔魂壶', '群体暗示术', '地动术', '异界誓盟', '预置幻影', '木遁术', '真知术', '御风而行', '回返真言', '剑刃护壁']
};

/* 2026-09-10 连接类法术手动注入（用户清单）：XGE/EGtW 法术不在 2014 PHB 职业清单（生成器可及范围外），
   与灼热射线同理放生成逻辑内保证重跑不丢。desc 按官方文本精简（头五字段 + 正文） */
const MANUAL_POOL = {
  'sorcerer:2': [{ id: 'mind-spike', name: '心灵尖刺', desc: '二环 · 1 动作 · 60 尺 · S · 专注，至多 1 小时。你触及施法距离内一个你能看见的生物的心灵，它必须进行一次感知豁免检定。若豁免失败，该生物受到 3d8 点心灵伤害，且直到法术结束前你始终知道它的位置（它无法对你隐藏，隐形也不受益）。升环施法效应：使用三环或更高法术位时，每高一环伤害增加 1d8。' }],
  'wizard:2': [{ id: 'mind-spike', name: '心灵尖刺', desc: '二环 · 1 动作 · 60 尺 · S · 专注，至多 1 小时。你触及施法距离内一个你能看见的生物的心灵，它必须进行一次感知豁免检定。若豁免失败，该生物受到 3d8 点心灵伤害，且直到法术结束前你始终知道它的位置（它无法对你隐藏，隐形也不受益）。升环施法效应：使用三环或更高法术位时，每高一环伤害增加 1d8。' }],
  'warlock:2': [{ id: 'mind-spike', name: '心灵尖刺', desc: '二环 · 1 动作 · 60 尺 · S · 专注，至多 1 小时。你触及施法距离内一个你能看见的生物的心灵，它必须进行一次感知豁免检定。若豁免失败，该生物受到 3d8 点心灵伤害，且直到法术结束前你始终知道它的位置（它无法对你隐藏，隐形也不受益）。升环施法效应：使用三环或更高法术位时，每高一环伤害增加 1d8。' }],
  'sorcerer:5': [{ id: 'enervation', name: '汲能术', desc: '五环 · 1 动作 · 60 尺 · V、S · 专注，至多 1 分钟。一道漆黑的触须从你伸向施法距离内的一个生物，使其进行一次敏捷豁免检定。豁免失败时目标受到 4d8 点暗蚀伤害（成功则减半）。直到法术结束前，你可以在你的每个回合以附赠动作对目标造成 4d8 点暗蚀伤害，并回复等于该伤害一半的生命值。升环施法效应：每高一环伤害增加 1d8。' }],
  'wizard:5': [{ id: 'enervation', name: '汲能术', desc: '五环 · 1 动作 · 60 尺 · V、S · 专注，至多 1 分钟。一道漆黑的触须从你伸向施法距离内的一个生物，使其进行一次敏捷豁免检定。豁免失败时目标受到 4d8 点暗蚀伤害（成功则减半）。直到法术结束前，你可以在你的每个回合以附赠动作对目标造成 4d8 点暗蚀伤害，并回复等于该伤害一半的生命值。升环施法效应：每高一环伤害增加 1d8。' }],
  'warlock:5': [{ id: 'enervation', name: '汲能术', desc: '五环 · 1 动作 · 60 尺 · V、S · 专注，至多 1 分钟。一道漆黑的触须从你伸向施法距离内的一个生物，使其进行一次敏捷豁免检定。豁免失败时目标受到 4d8 点暗蚀伤害（成功则减半）。直到法术结束前，你可以在你的每个回合以附赠动作对目标造成 4d8 点暗蚀伤害，并回复等于该伤害一半的生命值。升环施法效应：每高一环伤害增加 1d8。' }],
  /* 系结本源（Tether Essence，EGtW 七环——不在本项目的不全书源里，故手动注入）。
     2026-09-21 从「循环外整段覆盖 level7」改为走 MANUAL_POOL：
       ⚠ 原写法 `lines.push('OD.SPELLS.wizard.level7 = [...系结本源...]')` 是**整段赋值**——
         MAX_LVL_OF 抬到 9 后主循环已经产出 wizard/cleric 的 level7，那个块会把官方 7 环**全部覆盖掉**。
         走 MANUAL_POOL 才是「追加」，且与灼热射线/心灵尖刺同一套重跑不丢机制。 */
  'wizard:7': [{ id: 'tether-essence', name: '系结本源', desc: '七环 · 1 动作 · 30 尺 · V、S、M · 专注，至多 1 小时。你选择施法距离内两个你能看见的生物（可以是自己），将二者的生命本源系结：两者分别进行体质豁免，均失败时法术生效——任一生物受到伤害时另一者连带承受等额伤害，获得治疗时另一者回复等额生命；任一者生命值归零则法术结束。' }],
  'cleric:7': [{ id: 'tether-essence', name: '系结本源', desc: '七环 · 1 动作 · 30 尺 · V、S、M · 专注，至多 1 小时。你选择施法距离内两个你能看见的生物（可以是自己），将二者的生命本源系结：两者分别进行体质豁免，均失败时法术生效——任一生物受到伤害时另一者连带承受等额伤害，获得治疗时另一者回复等额生命；任一者生命值归零则法术结束。' }]
};

const unresolved = [];   // 列表有、详述匹配不上
const perClass = {};     // clsId → { 环级: 条数 }
const out = ['/* ============================================================', '',
  '  spells.js · 车卡法术库 2-9 环（由 js/tools/gen-spells.js 生成，勿手改）', '',
  '  数据源：dnd参考文件/5E 不全书_txt/玩家手册/魔法/法术详述（官方全文）+ 法术列表（职业清单）', '',
  '  命名：中文名/英文 id 均按 法术详述（2024 玩家手册）；职业归属与环级按 法术列表（2014）', '',
  '  desc = "环级 · 施法时间 · 距离 · 成分 · 持续。官方正文"', '',
  '  OD.SPELLS 0+1 环定义在 data.js（手写简洁 desc）；本文件追加 level2..level9', '',
  '  ============================================================ */', '',
  'var OD = window.OD || {};', ''].join('\n');
/* ============================================================
   5eTools 法术 CSV 覆盖层（2026-08-27 用户拍板升级 2024 数值）
   匹配：生成法术 id（kebab）norm 后按 CSV 英文名索引；项目 id 拼写不规范者走 CSV_ALIAS
   （ray-frost→Ray of Frost 缺 of、heal-word→Healing Word 拼错——仅覆盖层别名，不动 id）
   覆盖：desc 头五字段（环级不动）+ ritual；保持项目格式（"1 动作"/"30 尺"/"V、S、M"）
   ============================================================ */
const SPELL_CSV = path.join(DATA, '5eTools所有法术信息拉取.csv');
function parseCSV(text) {
  const rows = []; let row = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += ch; }
    else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (row.length) rows.push(row);
  return rows;
}
const csvRows = parseCSV(fs.readFileSync(SPELL_CSV, 'utf8').replace(/^\uFEFF/, ''));
const csvHead = csvRows[0].map(h => h.trim());
const csvIdx = Object.fromEntries(csvHead.map((h, i) => [h, i]));
const csvByEn = {};
csvRows.slice(1).forEach(r => {
  const en = normStr(r[csvIdx['英文名']]).replace(/[^a-z0-9]/g, '');
  if (en && !csvByEn[en]) csvByEn[en] = r;
});
const CSV_ALIAS = {
  'ray-frost': 'rayoffrost', 'ray-sickness': 'rayofsickness', 'heal-word': 'healingword',
  'protection-from-evil': 'protectionfromevilandgood', 'hunter-mark': 'huntersmark',
  'toll-dead': 'tollthedead', 'tashas-hideous-laughter': 'tashashideouslaughter',
  'spirit-guardians': 'spiritguardians', 'create-or-destroy-water': 'createordestroywater',
  'detect-evil-and-good': 'detectevilandgood', 'detect-poison-and-disease': 'detectpoisonanddisease',
  'purify-food-and-drink': 'purifyfoodanddrink', 'shield-of-faith': 'shieldoffaith',
  'animal-friendship': 'animalfriendship', 'ensnaring-strike': 'ensnaringstrike',
  'hail-of-thorns': 'hailofthorns', 'speak-with-animals': 'speakwithanimals'
};
const csvOf = id => csvByEn[normStr(id).replace(/[^a-z0-9]/g, '')] || (CSV_ALIAS[id] ? csvByEn[CSV_ALIAS[id]] : null);

/* 格式转换（项目风格）——**定义在上文「格式助手」段**（扩展书解析器也要用，先于 CSV 层执行） */
/* 成分：CSV 全称（"语言，姿势，材料（X）"）→ 项目缩写（"V、S、M（X）"）；
   整体正则处理（材料描述内含逗号，不可 split）；材料清理冗余价值标注 */
function fmtComp(csv) {
  let s = String(csv || '').trim()
    .replace(/语言/g, 'V').replace(/姿势/g, 'S')
    .replace(/材料[（(]/g, 'M（')
    .replace(/[）)]$/, '）');
  s = s.replace(/，?作为法术耗材[^）)]*/g, '')          // 删"作为法术耗材，价值N金币"
    .replace(/，?价值\d+(\.\d+)?金币[^）)]*/g, '')        // 删"价值N金币"（如 conjure-barrage 0.01金币）
    .replace(/价值\s*(\d+)\s*\+?([A-Za-z]{2})\+?/g, '价值 $1 $2')   // "价值 300+GP"/"500GP+"→"价值 300 GP"
    .replace(/\b(GP|CP|SP|PP|EP)\b/g, x => x.toLowerCase());
  return s;
}
/* 比较归一化：去空格 + 术语等价映射（语言=V 等） */
const cmpN = s => String(s || '').replace(/\s/g, '').replace(/语言/g, 'V').replace(/姿势/g, 'S').replace(/材料/g, 'M');
/* 距离等价：项目"自身（60尺锥状）" vs CSV"60尺"（形状并入距离）→ 视为相同 */
const sameRange = (a, b) => {
  const strip = s => String(s).replace(/自身[（(]|锥状|线状|直线|立方|[）)]/g, '').replace(/\s/g, '');
  return strip(a) === strip(b);
};
/* 施法时间等价表述（不覆盖）：counterspell 项目含详细触发条件；plant-growth "或" vs "，" */
const timeSame = (proj, csv) => {
  const n = cmpN(csv);
  if (n === '1反应' && proj.includes('1反应')) return true;
  return false;
};

/* 覆盖统计（报告用） */
const overridden = [];   // { id, name, changes: [] }
function applyOfficial(item) {
  const row = csvOf(item.id);
  if (!row) return;
  const m = item.desc.match(/^((?:零|一|二|三|四|五|六|七|八|九)环) · (.+?) · (.+?) · (.+?) · (.+?)。/);
  if (!m) return;
  const [, lvlZh] = m;
  let [, , oTime, oRange, oComp, oDur] = m;
  const headLen = m[0].length;
  const body = item.desc.slice(headLen);
  const csvT = String(row[csvIdx['施法时间']] || '').trim();
  const csvR = String(row[csvIdx['距离']] || '').trim();
  const csvC = String(row[csvIdx['成分']] || '').trim();
  const csvD = String(row[csvIdx['持续时间']] || '').trim();
  const ch = [];
  if (csvT && cmpN(csvT) !== cmpN(oTime) && !timeSame(oTime, csvT)) { oTime = fmtTime(csvT); ch.push('时间:' + csvT); }
  if (csvR && cmpN(csvR) !== cmpN(oRange) && !sameRange(csvR, oRange)) {
    if (!/[（(]/.test(oRange)) { oRange = fmtRange(csvR); ch.push('距离:' + csvR); }   // 项目含形状括号 → 保留（CSV 列无形状信息）
  }
  if (csvC && cmpN(csvC) !== cmpN(oComp)) { oComp = fmtComp(csvC); ch.push('成分'); }
  if (csvD && cmpN(csvD) !== cmpN(oDur)) { oDur = fmtDur(csvD); ch.push('持续:' + csvD); }
  const rit = String(row[csvIdx['仪式']] || '').trim();
  if (rit && !item.ritual) { item.ritual = true; ch.push('仪式'); }
  if (ch.length) {
    item.desc = lvlZh + ' · ' + oTime + ' · ' + oRange + ' · ' + oComp + ' · ' + oDur + '。' + body;
    overridden.push({ id: item.id, name: item.name, changes: ch });
  }
}

function descOf(e) {
  const f = e.fields;
  const sum = LVL_ZH[e.lvl] + ' · ' + (f['施法时间'] || '—') + ' · ' + (f['施法距离'] || '—') + ' · ' +
    (f['法术成分'] || '—') + ' · ' + (f['持续时间'] || '—') + '。';
  return sum + e.body;
}

const lines = [out];

for (const [zhCls, clsId] of CLASSES) {
  for (let lvl = 2; lvl <= MAX_LVL_OF(clsId); lvl++) {
    const names = classLists[clsId][lvl] || [];
    const items = [];
    for (const sp14 of names) {
      let e = byName[lvl + ':' + sp14.zh];                                              // ①中文名精确
      if (!e && ALIASES[lvl] && ALIASES[lvl][sp14.zh]) e = byName[lvl + ':' + ALIASES[lvl][sp14.zh]];   // ②手动别名
      if (!e && sp14.en) e = byEnNorm[lvl + ':' + normEn(sp14.en)];                      // ③英文归一化
      if (!e) { unresolved.push(zhCls + ' ' + LVL_ZH[lvl] + '：' + sp14.zh + (sp14.en ? '（' + sp14.en + '）' : '')); continue; }
      // 用户减法清单（删除低价值法术）：2026-09-07 起邪术师豁免——职业数据扫荡恢复官方全池
      //   （玄奥秘法 6-9 环需完整官方清单；2-6 环补回 EXCLUDE 里原属邪术师表的部分）
      if (clsId !== 'warlock' && (EXCLUDE[lvl] || []).includes(e.zh)) continue;
      items.push({
        id: kebabId(FIX_ID[e.en] || e.en) || kebabId(sp14.en) || 'spell-' + lvl + '-' + items.length,   // 详述英文缺失/损坏时兜底列表英文
        name: FIX_ZH[e.zh] || e.zh,
        desc: descOf(e),
        ...(e.ritual ? { ritual: true } : {})   // 2026-08-26 仪式法术（官方「（仪式）」标注）
      });
    }
    // 手改追加区（2026-08-25 用户：邪术师可学灼热射线——BG3 参考，官方 PHB 为术士/法师表，不全书邪术师清单无此法术。
    // 放生成逻辑内保证重跑不丢）
    if (clsId === 'warlock' && lvl === 2) {
      items.push({ id: 'scorching-ray', name: '灼热射线',
        desc: '二环 · 1 动作 · 120 尺 · V、S · 立即。你创造三道火焰射线，并将它们射向你位于施法距离内的目标。每道射线都是一个独立的远程法术攻击，对每道射线进行一次攻击检定。若命中，则每道射线对目标造成 2d6 点火焰伤害。升环施法效应：使用三环或更高法术位施展该法术时，使用的法术位每比二环高一环，你就额外创造一道射线。' });
    }
    // 2026-09-10 连接类法术手动注入（XGE/EGtW——见 MANUAL_POOL）
    (MANUAL_POOL[clsId + ':' + lvl] || []).forEach(it => items.push(Object.assign({}, it)));
    // 2026-09-19 A-2 扩展书源追加（XGtE / TCE；环级闸门见 EXT_LVL_FROM/TO）；
    //   同名去重：PHB 已有的法术（如 1 环 冰刃、2 环 心灵尖刺）不再重复入库
    (extByClass[clsId] && extByClass[clsId][lvl] || []).forEach(it => {
      if (items.some(x => x.name === it.name)) return;
      items.push(Object.assign({}, it));
    });
    if (!items.length) continue;
    items.forEach(applyOfficial);   // 5eTools CSV 2024 覆盖层（含手改追加区）
    perClass[clsId] = perClass[clsId] || {};
    perClass[clsId][lvl] = items.length;
    lines.push('OD.SPELLS.' + clsId + '.level' + lvl + ' = [');
    for (const it of items) {
      lines.push('  { id: ' + JSON.stringify(it.id) + ', name: ' + JSON.stringify(it.name) + ', desc: ' + JSON.stringify(it.desc) +
        (it.ritual ? ', ritual: true' : '') + ' },');
    }
    lines.push('];', '');
  }
}

/* 2026-09-21：原「7 环系结本源」的**整段赋值块已移除**（会把官方 7 环覆盖掉）——
   改为 MANUAL_POOL 的 'wizard:7' / 'cleric:7' 注入，见上方注释。 */

/* 每级可习得新法术数（升级系统定稿 2026-08-22：法师 +2（PHB 抄书），其余施法职业 +1） */
lines.push('/* 升级习得法术数：法师每级 +2，其余施法职业每级 +1（半施法者 Lv2 起生效） */');
for (const [, clsId] of CLASSES) lines.push('OD.SPELLS.' + clsId + '.gainPerLevel = ' + (clsId === 'wizard' ? 2 : 1) + ';');


fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');

/* ---------- 4. 报告 ---------- */
console.log('==== 生成统计（每职业每环级条数） ====');
for (const [, clsId] of CLASSES) {
  const p = perClass[clsId] || {};
  console.log(clsId + ': ' + [2, 3, 4, 5, 6, 7, 8, 9].map(l => (l + ' 环 ' + (p[l] || 0))).join(' · '));
}
console.log('\n==== 未匹配（列表有、详述无） ====');
if (unresolved.length) unresolved.forEach(u => console.log('  ✗ ' + u));
else console.log('  无');
const refZh = new Set();
for (const [, clsId] of CLASSES) for (const lvl of [2, 3, 4, 5, 6, 7, 8, 9]) (classLists[clsId][lvl] || []).forEach(sp => refZh.add(lvl + ':' + sp.zh));
const unused = allEntries.filter(e => !refZh.has(e.lvl + ':' + e.zh) && e.lvl >= 2);
console.log('\n==== 详述中未被职业清单引用的 2-9 环条目（含 摄心目光 子效应等，可忽略） ====');
unused.forEach(e => console.log('  · ' + LVL_ZH[e.lvl] + ' ' + e.zh + '｜' + (e.en || '')));
console.log('\n==== 5eTools CSV 覆盖层（2024 数值升级） ====');
console.log('覆盖法术数：' + overridden.length);
overridden.forEach(o => console.log('  ' + o.id + '(' + o.name + '): ' + o.changes.join(' / ')));

/* ---------- 扩展书报告（2026-09-19 A-2） ---------- */
console.log('\n==== 扩展书源（XGtE / TCE，生成环级 ' + EXT_LVL_FROM + '-' + EXT_LVL_TO + '） ====');
for (const [tag, r] of Object.entries(extReport)) {
  console.log(tag + '：详述 ' + r.det + ' 条 / 清单 ' + r.lst + ' 条 / 未被清单引用 ' + r.unused.length +
    '（含典礼术诸式、自然守卫原始猛兽等非法术条目，正常）');
}
console.log('清单→详述 匹配失败：' + (extUnresolved.length ? '\n  ✗ ' + extUnresolved.join('\n  ✗ ') : '无'));
const extTot = {};
for (const clsId of Object.keys(extByClass)) for (const l of Object.keys(extByClass[clsId])) extTot[l] = (extTot[l] || 0) + extByClass[clsId][l].length;
console.log('扩展书入库条数（按职业计，含跨职业重复）：' +
  Object.keys(extTot).map(Number).sort((a, b) => a - b).map(l => LVL_ZH[l] + ' ' + extTot[l]).join(' · '));
/* id 唯一性只在「同职业同环级」内有意义——跨职业同名同 id 是既有设计（fireball 法/术共享） */
const extDup = [];
let extCellCount = 0;
for (const [clsId, byL] of Object.entries(extByClass)) {
  for (const [l, arr] of Object.entries(byL)) {
    extCellCount += arr.length;
    const ids = arr.map(x => x.id);
    ids.filter((x, i) => ids.indexOf(x) !== i).forEach(x => extDup.push(clsId + ':' + l + ':' + x));
  }
}
console.log('扩展书 id 撞号（同职业同环级）：' + (extDup.length ? '⚠ ' + extDup.join('、') : '无（' + extCellCount + ' 条）'));
console.log('\n输出：' + OUT + '（' + Math.round(fs.statSync(OUT).size / 1024) + ' KB）');
