/* ============================================================
   monsters.js · 5E 不全书怪物图鉴**索引 + 加载器**（2026-10-10 片 6 起拆分；勿手改，重跑 node js/tools/gen-monsters.js）
   数据源：dnd参考文件/5E 不全书_txt/怪物图鉴/（全分类 414 条）
   + 5eTools 官方覆盖（CSV：CR/HP/AC/六属性/速度/体型，MM 源优先；414 条覆盖）
   拆分（体积与池子规模解耦）：本文件 = **索引**（id/名/CR/类型/体型/来源）+ 加载器；
     正文（数值/动作/能力）按来源分块在 js/bestiary/<来源>.js —— 见 OD.loadBestiary / OD.bestiaryReady。
   ============================================================ */
(function () {
  /* 2026-10-10 片 6（大池子）：**索引**（一条怪一行轻记录）。
     ⚠ 索引项就是运行时那个怪物对象——正文块（js/bestiary/<来源>.js）加载时对它 Object.assign，
       所以 findMonster 返回的引用始终稳定、MOD 就地编辑（gr134 教训）也不受影响。
     ⚠ data.js 手写的那些（地精弓箭手/地精施法者/施法职业敌怪…）按 id 优先，索引里同 id 的不推、
       正文块也不会覆盖它们。**2026-10-12 片 A 起**：图鉴里有对应版本的内置怪（地精/狼/骷髅/巨鼠/兽人/半食人魔）
       已经删掉手写那份、改吃图鉴版 —— 这一条只为"图鉴里没有的自造内容"保留。 */
  const INDEX = [
  { id: 'acolyte', name: '侍僧', cr: '1/4', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'archmage', name: '大法师', cr: '12', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'assassin', name: '刺客', cr: '8', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'bandit', name: '强盗', cr: '1/8', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'bandit-captain', name: '强盗首领', cr: '2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'berserker', name: '狂战士', cr: '2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'commoner', name: '平民', cr: '0', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'cultist', name: '邪教徒', cr: '1/8', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'cult-fanatic', name: '邪教狂信者', cr: '2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'druid', name: '德鲁伊', cr: '2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'gladiator', name: '角斗士', cr: '5', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'guard', name: '警卫', cr: '1/8', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'knight', name: '骑士', cr: '3', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'mage', name: '魔法师', cr: '6', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'noble', name: '贵族', cr: '1/8', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'priest', name: '祭司', cr: '2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'scout', name: '斥候', cr: '1/2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'spy', name: '密探', cr: '1', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'thug', name: '暴徒', cr: '1/2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'tribal-warrior', name: '部族武者', cr: '1/8', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'veteran', name: '老兵', cr: '3', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'banshee', name: '女妖', cr: '4', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'crawling-claw', name: '蠕行之爪', cr: '0', tags: ['不死生物'], size: 'Tiny', source: 'MM' },
  { id: 'flameskull', name: '燃焰之颅', cr: '4', tags: ['不死生物'], size: 'Tiny', source: 'MM' },
  { id: 'ghost', name: '幽魂', cr: '4', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'ghoul', name: '食尸鬼', cr: '1', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'ghast', name: '妖鬼', cr: '2', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'shadow', name: '幽影', cr: '1/2', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'skeleton', name: '骷髅', cr: '1/4', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'minotaur-skeleton', name: '骷髅牛头人', cr: '2', tags: ['不死生物'], size: 'Large', source: 'MM' },
  { id: 'warhorse-skeleton', name: '骷髅战马', cr: '1/2', tags: ['不死生物'], size: 'Large', source: 'MM' },
  { id: 'specter', name: '幽灵', cr: '1', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'wight', name: '尸妖', cr: '3', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'will-o-wisp', name: '鬼火', cr: '2', tags: ['不死生物'], size: 'Tiny', source: 'MM' },
  { id: 'death-tyrant', name: '亡眼暴君', cr: '14', tags: ['不死生物'], size: 'Large', source: 'MM' },
  { id: 'death-knight', name: '死亡骑士', cr: '17', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'demilich', name: '半巫妖', cr: '18', tags: ['不死生物'], size: 'Tiny', source: 'MM' },
  { id: 'lich', name: '巫妖', cr: '21', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'revenant', name: '还魂尸', cr: '5', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'wraith', name: '缚灵', cr: '5', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'zombies', name: '僵尸', cr: '1/4', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'ogre-zombie', name: '食人魔僵尸', cr: '2', tags: ['不死生物'], size: 'Large', source: 'MM' },
  { id: 'beholder-zombie', name: '眼魔僵尸', cr: '5', tags: ['不死生物'], size: 'Large', source: 'MM' },
  { id: 'mummy', name: '木乃伊', cr: '3', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'mummy-lord', name: '木乃伊领主', cr: '15', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'azer', name: '火矮人', cr: '2', tags: ['元素'], size: 'Medium', source: 'MM' },
  { id: 'gargoyle', name: '石像鬼', cr: '2', tags: ['元素'], size: 'Medium', source: 'MM' },
  { id: 'magmin', name: '火童', cr: '1/2', tags: ['元素'], size: 'Small', source: 'MM' },
  { id: 'dustmephit', name: '尘魔蝠', cr: '1/2', tags: ['元素'], size: 'Small', source: 'MM' },
  { id: 'icemephit', name: '冰魔蝠', cr: '1/2', tags: ['元素'], size: 'Small', source: 'MM' },
  { id: 'magmamephit', name: '熔岩魔蝠', cr: '1/2', tags: ['元素'], size: 'Small', source: 'MM' },
  { id: 'mudmephit', name: '泥魔蝠', cr: '1/4', tags: ['元素'], size: 'Small', source: 'MM' },
  { id: 'smokemephit', name: '烟魔蝠', cr: '1/4', tags: ['元素'], size: 'Small', source: 'MM' },
  { id: 'steammephit', name: '蒸汽魔蝠', cr: '1/4', tags: ['元素'], size: 'Small', source: 'MM' },
  { id: 'water-weird', name: '水诡', cr: '3', tags: ['元素'], size: 'Large', source: 'MM' },
  { id: 'air-elemental', name: '气元素', cr: '5', tags: ['元素'], size: 'Large', source: 'MM' },
  { id: 'earth-elemental', name: '土元素', cr: '5', tags: ['元素'], size: 'Large', source: 'MM' },
  { id: 'fire-elemental', name: '火元素', cr: '5', tags: ['元素'], size: 'Large', source: 'MM' },
  { id: 'water-elemental', name: '水元素', cr: '5', tags: ['元素'], size: 'Large', source: 'MM' },
  { id: 'galeb-duhr', name: '格莱石人', cr: '6', tags: ['元素'], size: 'Medium', source: 'MM' },
  { id: 'dao', name: '土巨灵', cr: '11', tags: ['元素'], size: 'Large', source: 'MM' },
  { id: 'djinni', name: '气巨灵', cr: '11', tags: ['元素'], size: 'Large', source: 'MM' },
  { id: 'efreeti', name: '火巨灵', cr: '11', tags: ['元素'], size: 'Large', source: 'MM' },
  { id: 'marid', name: '水巨灵', cr: '11', tags: ['元素'], size: 'Large', source: 'MM' },
  { id: 'invisible-stalker', name: '隐形追猎者', cr: '6', tags: ['元素'], size: 'Medium', source: 'MM' },
  { id: 'xorn', name: '索尔石怪', cr: '5', tags: ['元素'], size: 'Medium', source: 'MM' },
  { id: 'fire-snake', name: '火蛇', cr: '1', tags: ['元素'], size: 'Medium', source: 'MM' },
  { id: 'salamander', name: '火蜥蜴', cr: '5', tags: ['元素'], size: 'Large', source: 'MM' },
  { id: 'deva', name: '梵天神侍', cr: '10', tags: ['天界'], size: 'Medium', source: 'MM' },
  { id: 'planetar', name: '异界神侍', cr: '16', tags: ['天界'], size: 'Large', source: 'MM' },
  { id: 'solar', name: '炽天神侍', cr: '21', tags: ['天界'], size: 'Large', source: 'MM' },
  { id: 'couatl', name: '羽蛇', cr: '4', tags: ['天界'], size: 'Medium', source: 'MM' },
  { id: 'empyrean', name: '至高天', cr: '23', tags: ['天界'], size: 'Huge', source: 'MM' },
  { id: 'pegasus', name: '飞马', cr: '2', tags: ['天界'], size: 'Large', source: 'MM' },
  { id: 'unicorn', name: '独角兽', cr: '5', tags: ['天界'], size: 'Large', source: 'MM' },
  { id: 'cyclops', name: '独眼巨人', cr: '6', tags: ['巨人'], size: 'Huge', source: 'MM' },
  { id: 'ettin', name: '双头巨人', cr: '4', tags: ['巨人'], size: 'Large', source: 'MM' },
  { id: 'fomorian', name: '废陋巨人', cr: '8', tags: ['巨人'], size: 'Huge', source: 'MM' },
  { id: 'cloud-giant', name: '云巨人', cr: '9', tags: ['巨人'], size: 'Huge', source: 'MM' },
  { id: 'fire-giant', name: '火巨人', cr: '9', tags: ['巨人'], size: 'Huge', source: 'MM' },
  { id: 'frost-giant', name: '霜巨人', cr: '8', tags: ['巨人'], size: 'Huge', source: 'MM' },
  { id: 'hill-giant', name: '山丘巨人', cr: '5', tags: ['巨人'], size: 'Huge', source: 'MM' },
  { id: 'stone-giant', name: '石巨人', cr: '7', tags: ['巨人'], size: 'Huge', source: 'MM' },
  { id: 'storm-giant', name: '风暴巨人', cr: '13', tags: ['巨人'], size: 'Huge', source: 'MM' },
  { id: 'ogre', name: '食人魔', cr: '2', tags: ['巨人'], size: 'Large', source: 'MM' },
  { id: 'half-ogre', name: '半食人魔', cr: '1', tags: ['巨人'], size: 'Large', source: 'MM' },
  { id: 'oni', name: '恶鬼', cr: '7', tags: ['巨人'], size: 'Large', source: 'MM' },
  { id: 'troll', name: '巨魔', cr: '5', tags: ['巨人'], size: 'Large', source: 'MM' },
  { id: 'aboleth', name: '底栖魔鱼', cr: '10', tags: ['异怪'], size: 'Large', source: 'MM' },
  { id: 'beholder', name: '眼魔', cr: '13', tags: ['异怪'], size: 'Large', source: 'MM' },
  { id: 'spectator', name: '观察者眼魔', cr: '3', tags: ['异怪'], size: 'Medium', source: 'MM' },
  { id: 'chuul', name: '甲伏怪', cr: '4', tags: ['异怪'], size: 'Large', source: 'MM' },
  { id: 'cloaker', name: '蛰伏伪怪', cr: '8', tags: ['异怪'], size: 'Large', source: 'MM' },
  { id: 'flumph', name: '呋噜', cr: '1/8', tags: ['异怪'], size: 'Small', source: 'MM' },
  { id: 'gibbering-mouther', name: '惧噬体', cr: '2', tags: ['异怪'], size: 'Medium', source: 'MM' },
  { id: 'grell', name: '触须怪', cr: '3', tags: ['异怪'], size: 'Medium', source: 'MM' },
  { id: 'intellect-devourer', name: '噬脑怪', cr: '2', tags: ['异怪'], size: 'Tiny', source: 'MM' },
  { id: 'mind-flayer', name: '夺心魔', cr: '7', tags: ['异怪'], size: 'Medium', source: 'MM' },
  { id: 'nothic', name: '诺斯异怪', cr: '2', tags: ['异怪'], size: 'Medium', source: 'MM' },
  { id: 'otyugh', name: '食腐兽', cr: '5', tags: ['异怪'], size: 'Large', source: 'MM' },
  { id: 'slaadtadpole', name: '史拉蟾蝌蚪', cr: '1/8', tags: ['异怪'], size: 'Tiny', source: 'MM' },
  { id: 'redslaad', name: '史拉红蟾', cr: '5', tags: ['异怪'], size: 'Large', source: 'MM' },
  { id: 'blueslaad', name: '史拉蓝蟾', cr: '7', tags: ['异怪'], size: 'Large', source: 'MM' },
  { id: 'greenslaad', name: '史拉绿蟾', cr: '8', tags: ['异怪'], size: 'Large', source: 'MM' },
  { id: 'grayslaad', name: '史拉灰蟾', cr: '9', tags: ['异怪'], size: 'Medium', source: 'MM' },
  { id: 'deathslaad', name: '史拉亡蟾', cr: '10', tags: ['异怪'], size: 'Medium', source: 'MM' },
  { id: 'ankheg', name: '掘地虫', cr: '2', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'basilisk', name: '石化蜥蜴', cr: '3', tags: ['怪兽'], size: 'Medium', source: 'MM' },
  { id: 'carrion-crawler', name: '食腐虫', cr: '2', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'centaur', name: '人马', cr: '2', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'cockatrice', name: '蛇鸡兽', cr: '1/2', tags: ['怪兽'], size: 'Small', source: 'MM' },
  { id: 'darkmantle', name: '暗幕魔兽', cr: '1/2', tags: ['怪兽'], size: 'Small', source: 'MM' },
  { id: 'death-dog', name: '亡命恶犬', cr: '1', tags: ['怪兽'], size: 'Medium', source: 'MM' },
  { id: 'displacer-beast', name: '移位兽', cr: '3', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'doppelganger', name: '变形怪', cr: '3', tags: ['怪兽'], size: 'Medium', source: 'MM' },
  { id: 'ettercap', name: '伊特怪', cr: '2', tags: ['怪兽'], size: 'Medium', source: 'MM' },
  { id: 'griffon', name: '狮鹫', cr: '2', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'harpy', name: '鸟妖', cr: '1', tags: ['怪兽'], size: 'Medium', source: 'MM' },
  { id: 'hippogriff', name: '鹫马', cr: '1', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'hook-horror', name: '恐爪怪', cr: '3', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'lamia', name: '拉米亚', cr: '4', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'manticore', name: '蝎尾狮', cr: '3', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'mimic', name: '拟身怪', cr: '2', tags: ['怪兽'], size: 'Medium', source: 'MM' },
  { id: 'minotaur', name: '牛头人', cr: '3', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'owlbear', name: '枭熊', cr: '3', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'peryton', name: '鹿鹰', cr: '2', tags: ['怪兽'], size: 'Medium', source: 'MM' },
  { id: 'phase-spider', name: '相位蜘蛛', cr: '3', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'piercer', name: '穿刺者', cr: '1/2', tags: ['怪兽'], size: 'Medium', source: 'MM' },
  { id: 'rust-monster', name: '锈蚀怪', cr: '1/2', tags: ['怪兽'], size: 'Medium', source: 'MM' },
  { id: 'winter-wolf', name: '冬狼', cr: '3', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'worg', name: '座狼', cr: '1/2', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'behir', name: '青足龙蛇', cr: '11', tags: ['怪兽'], size: 'Huge', source: 'MM' },
  { id: 'kraken', name: '克拉肯', cr: '23', tags: ['怪兽'], size: 'Huge', source: 'MM' },
  { id: 'purple-worm', name: '紫虫', cr: '15', tags: ['怪兽'], size: 'Huge', source: 'MM' },
  { id: 'roc', name: '鹏鸟', cr: '11', tags: ['怪兽'], size: 'Huge', source: 'MM' },
  { id: 'androsphinx', name: '男面斯芬克斯', cr: '17', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'gynosphinx', name: '女面斯芬克斯', cr: '11', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'tarrasque', name: '泰拉斯奎巨兽', cr: '30', tags: ['怪兽'], size: 'Huge', source: 'MM' },
  { id: 'bulette', name: '鲨蜥兽', cr: '5', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'chimera', name: '奇美拉', cr: '6', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'drider', name: '蛛化精灵', cr: '6', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'gorgon', name: '石化牛', cr: '5', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'hydra', name: '多头蛇蜥', cr: '8', tags: ['怪兽'], size: 'Huge', source: 'MM' },
  { id: 'medusa', name: '美杜莎', cr: '6', tags: ['怪兽'], size: 'Medium', source: 'MM' },
  { id: 'guardian-naga', name: '巡守纳迦', cr: '10', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'spirit-naga', name: '精魂纳迦', cr: '8', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'roper', name: '树绳妖', cr: '5', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'umber-hulk', name: '土巨怪', cr: '5', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'yuan-tiabomination', name: '憎恶蛇人', cr: '7', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'yuan-timalison', name: '恶咒蛇人', cr: '3', tags: ['怪兽'], size: 'Medium', source: 'MM' },
  { id: 'yuan-tipureblood', name: '纯血蛇人', cr: '1', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'youngremorhazes', name: '青年百足魔兽', cr: '5', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'remorhazes', name: '百足魔兽', cr: '11', tags: ['怪兽'], size: 'Huge', source: 'MM' },
  { id: 'grick', name: '穴居攫怪', cr: '2', tags: ['怪兽'], size: 'Medium', source: 'MM' },
  { id: 'grickalpha', name: '阿尔法穴居攫怪', cr: '7', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'yeti', name: '雪人', cr: '3', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'abominable-yeti', name: '巨恶雪人', cr: '9', tags: ['怪兽'], size: 'Huge', source: 'MM' },
  { id: 'animated-armor', name: '活化盔甲', cr: '1', tags: ['构装生物'], size: 'Medium', source: 'MM' },
  { id: 'flying-sword', name: '凌空剑', cr: '1/4', tags: ['构装生物'], size: 'Small', source: 'MM' },
  { id: 'rug-of-smothering', name: '闷人毯', cr: '2', tags: ['构装生物'], size: 'Large', source: 'MM' },
  { id: 'clay-golem', name: '粘土魔像', cr: '9', tags: ['构装生物'], size: 'Large', source: 'MM' },
  { id: 'flesh-golem', name: '肉身魔像', cr: '5', tags: ['构装生物'], size: 'Medium', source: 'MM' },
  { id: 'iron-golem', name: '钢铁魔像', cr: '16', tags: ['构装生物'], size: 'Large', source: 'MM' },
  { id: 'stone-golem', name: '石魔像', cr: '10', tags: ['构装生物'], size: 'Large', source: 'MM' },
  { id: 'helmed-horror', name: '恐怖铠甲', cr: '4', tags: ['构装生物'], size: 'Medium', source: 'MM' },
  { id: 'homunculus', name: '造妖', cr: '0', tags: ['构装生物'], size: 'Tiny', source: 'MM' },
  { id: 'monodrone', name: '单元冢', cr: '1/8', tags: ['构装生物'], size: 'Medium', source: 'MM' },
  { id: 'duodrone', name: '二元冢', cr: '1/4', tags: ['构装生物'], size: 'Medium', source: 'MM' },
  { id: 'tridrone', name: '三元冢', cr: '1/2', tags: ['构装生物'], size: 'Medium', source: 'MM' },
  { id: 'quadrone', name: '四元冢', cr: '1', tags: ['构装生物'], size: 'Medium', source: 'MM' },
  { id: 'pentadrone', name: '五元冢', cr: '2', tags: ['构装生物'], size: 'Large', source: 'MM' },
  { id: 'scarecrow', name: '稻草人', cr: '1', tags: ['构装生物'], size: 'Medium', source: 'MM' },
  { id: 'shield-guardian', name: '盾卫', cr: '7', tags: ['构装生物'], size: 'Large', source: 'MM' },
  { id: 'needle-blight', name: '枯针怪', cr: '1/4', tags: ['植物'], size: 'Medium', source: 'MM' },
  { id: 'twig-blight', name: '枯枝怪', cr: '1/8', tags: ['植物'], size: 'Small', source: 'MM' },
  { id: 'vine-blight', name: '枯藤怪', cr: '1/2', tags: ['植物'], size: 'Medium', source: 'MM' },
  { id: 'gas-spore', name: '毒气孢子', cr: '1/2', tags: ['植物'], size: 'Large', source: 'MM' },
  { id: 'shrieker', name: '尖叫蕈', cr: '0', tags: ['植物'], size: 'Medium', source: 'MM' },
  { id: 'violet-fungus', name: '紫蕈', cr: '1/4', tags: ['植物'], size: 'Medium', source: 'MM' },
  { id: 'myconidsprout', name: '蕈人幼体', cr: '0', tags: ['植物'], size: 'Small', source: 'MM' },
  { id: 'myconidadult', name: '蕈人成体', cr: '1/2', tags: ['植物'], size: 'Medium', source: 'MM' },
  { id: 'myconidsovereign', name: '蕈人王', cr: '2', tags: ['植物'], size: 'Large', source: 'MM' },
  { id: 'quaggothspore-servant', name: '泽地熊人孢子奴仆', cr: '1', tags: ['植物'], size: 'Medium', source: 'MM' },
  { id: 'shambling-mound', name: '蔓生怪', cr: '5', tags: ['植物'], size: 'Large', source: 'MM' },
  { id: 'treant', name: '树人', cr: '9', tags: ['植物'], size: 'Huge', source: 'MM' },
  { id: 'awakened-shrub', name: '启蒙灌木', cr: '0', tags: ['植物'], size: 'Small', source: 'MM' },
  { id: 'awakened-tree', name: '启蒙树木', cr: '2', tags: ['植物'], size: 'Huge', source: 'MM' },
  { id: 'wererat', name: '鼠人', cr: '2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'half-red-dragon-veteran', name: '半红龙老兵', cr: '5', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'vampire', name: '吸血鬼', cr: '13', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'vampire-spawn', name: '吸血鬼衍体', cr: '5', tags: ['不死生物'], size: 'Medium', source: 'MM' },
  { id: 'young-red-shadow-dragon', name: '青年幽影红龙', cr: '13', tags: ['龙类'], size: 'Large', source: 'MM' },
  { id: 'adult-bluedracolich', name: '成年蓝龙巫妖', cr: '17', tags: ['不死生物'], size: 'Huge', source: 'MM' },
  { id: 'black-pudding', name: '黑布丁', cr: '4', tags: ['泥怪'], size: 'Large', source: 'MM' },
  { id: 'gelatiouscube', name: '胶质方块', cr: '2', tags: ['泥怪'], size: 'Large', source: 'MM' },
  { id: 'gray-ooze', name: '灰泥怪', cr: '1/2', tags: ['泥怪'], size: 'Medium', source: 'MM' },
  { id: 'ochre-jelly', name: '赭冻怪', cr: '2', tags: ['泥怪'], size: 'Large', source: 'MM' },
  { id: 'aarakocra', name: '阿兰寇拉鹰人', cr: '1/4', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'bullywug', name: '狂蛙人', cr: '1/4', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'goblin', name: '地精', cr: '1/4', tags: ['类人生物'], size: 'Small', source: 'MM' },
  { id: 'goblin-boss', name: '地精头目', cr: '1', tags: ['类人生物'], size: 'Small', source: 'MM' },
  { id: 'grimlock', name: '石盲蛮族', cr: '1/4', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'jackalwere', name: '化豺', cr: '1/2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'kenku', name: '天狗', cr: '1/4', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'kobold', name: '狗头人', cr: '1/8', tags: ['类人生物'], size: 'Small', source: 'MM' },
  { id: 'winged-kobold', name: '带翼狗头人', cr: '1/4', tags: ['类人生物'], size: 'Small', source: 'MM' },
  { id: 'merfolk', name: '人鱼', cr: '1/8', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'troglodyte', name: '战蜥人', cr: '1/4', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'bugbear', name: '熊地精', cr: '1', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'bugbear-chief', name: '熊地精酋长', cr: '3', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'duergar', name: '灰矮人', cr: '1', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'merrow', name: '迈罗人鱼', cr: '2', tags: ['怪兽'], size: 'Large', source: 'MM' },
  { id: 'quaggoth', name: '泽地熊人', cr: '2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'thri-kreen', name: '斯里克林螳螂人', cr: '1', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'gnoll-fang-of-yeenoghu', name: '豺狼人·耶诺古毒牙', cr: '4', tags: ['邪魔'], size: 'Medium', source: 'MM' },
  { id: 'drow-mage', name: '卓尔魔法师', cr: '7', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'drow-priestess-of-lolth', name: '卓尔･罗丝女祭司', cr: '8', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'githyanki-knight', name: '吉斯洋基骑士', cr: '8', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'hobgoblin-warlord', name: '大地精军阀', cr: '6', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'sahuagin-baron', name: '沙华鱼人男爵', cr: '5', tags: ['类人生物'], size: 'Large', source: 'MM' },
  { id: 'orc', name: '兽人', cr: '1/2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'orc-war-chief', name: '兽人军官', cr: '4', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'orc-eye-ofgruumsh', name: '兽人·格乌什之眼', cr: '2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'orog', name: '魔兽人', cr: '2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'drow', name: '卓尔', cr: '1/4', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'drowelite-warrior', name: '卓尔精英武者', cr: '5', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'githyankiwarrior', name: '吉斯洋基武者', cr: '3', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'githzeraimonk', name: '吉斯泽莱武僧', cr: '2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'githzeraizerth', name: '吉斯泽莱泽锡修士', cr: '6', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'hobgoblin', name: '大地精', cr: '1/2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'hobgoblin-captain', name: '大地精长官', cr: '3', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'kuo-toa', name: '寇涛鱼人', cr: '1/4', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'kuo-toa-archpriest', name: '寇涛大祭司', cr: '6', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'kuo-toa-whip', name: '寇涛鞭策者', cr: '1', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'sahuagin', name: '沙华鱼人', cr: '1/2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'sahuaginpriestess', name: '沙华鱼人女祭司', cr: '2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'lizardfolk', name: '蜥蜴人', cr: '1/2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'lizardfolkshaman', name: '蜥蜴人萨满', cr: '2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'gnoll', name: '豺狼人', cr: '1/2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'gnollpack-lord', name: '豺狼人头领', cr: '2', tags: ['类人生物'], size: 'Medium', source: 'MM' },
  { id: 'dryad', name: '树精', cr: '1', tags: ['精类'], size: 'Medium', source: 'MM' },
  { id: 'green-hag', name: '绿鬼婆', cr: '3', tags: ['精类'], size: 'Medium', source: 'MM' },
  { id: 'night-hag', name: '夜鬼婆', cr: '5', tags: ['邪魔'], size: 'Medium', source: 'MM' },
  { id: 'sea-hag', name: '海鬼婆', cr: '2', tags: ['精类'], size: 'Medium', source: 'MM' },
  { id: 'pixie', name: '皮克精', cr: '1/4', tags: ['精类'], size: 'Tiny', source: 'MM' },
  { id: 'satyr', name: '半羊人', cr: '1/2', tags: ['精类'], size: 'Medium', source: 'MM' },
  { id: 'sprite', name: '小妖精', cr: '1/4', tags: ['精类'], size: 'Tiny', source: 'MM' },
  { id: 'hell-hound', name: '地狱犬', cr: '3', tags: ['邪魔'], size: 'Medium', source: 'MM' },
  { id: 'nightmare', name: '梦魇', cr: '3', tags: ['邪魔'], size: 'Large', source: 'MM' },
  { id: 'cambion', name: '魔裔', cr: '5', tags: ['邪魔'], size: 'Medium', source: 'MM' },
  { id: 'rakshasa', name: '罗刹', cr: '13', tags: ['邪魔'], size: 'Medium', source: 'MM' },
  { id: 'arcanaloth', name: '奥登罗斯魔', cr: '12', tags: ['邪魔'], size: 'Medium', source: 'MM' },
  { id: 'mezzoloth', name: '麦泽罗斯魔', cr: '5', tags: ['邪魔'], size: 'Medium', source: 'MM' },
  { id: 'nycaloth', name: '尼卡罗斯魔', cr: '9', tags: ['邪魔'], size: 'Large', source: 'MM' },
  { id: 'ultroloth', name: '乌特罗斯魔', cr: '13', tags: ['邪魔'], size: 'Medium', source: 'MM' },
  { id: 'balor', name: '巴洛炎魔', cr: '19', tags: ['邪魔'], size: 'Huge', source: 'MM' },
  { id: 'barlgura', name: '巴古拉魔', cr: '5', tags: ['邪魔'], size: 'Large', source: 'MM' },
  { id: 'chasme', name: '喀嘶魔', cr: '6', tags: ['邪魔'], size: 'Large', source: 'MM' },
  { id: 'dretch', name: '怯魔', cr: '1/4', tags: ['邪魔'], size: 'Small', source: 'MM' },
  { id: 'glabrezu', name: '迷诱魔', cr: '9', tags: ['邪魔'], size: 'Large', source: 'MM' },
  { id: 'goristro', name: '巨牛魔', cr: '17', tags: ['邪魔'], size: 'Huge', source: 'MM' },
  { id: 'hezrou', name: '狂战魔', cr: '8', tags: ['邪魔'], size: 'Large', source: 'MM' },
  { id: 'manes', name: '原魔', cr: '1/8', tags: ['邪魔'], size: 'Small', source: 'MM' },
  { id: 'marilith', name: '六臂蛇魔', cr: '16', tags: ['邪魔'], size: 'Large', source: 'MM' },
  { id: 'nalfeshnee', name: '判魂魔', cr: '13', tags: ['邪魔'], size: 'Large', source: 'MM' },
  { id: 'quasit', name: '夸塞魔', cr: '1', tags: ['邪魔'], size: 'Tiny', source: 'MM' },
  { id: 'shadow-demon', name: '幽影恶魔', cr: '4', tags: ['邪魔'], size: 'Medium', source: 'MM' },
  { id: 'vrock', name: '弗洛魔', cr: '6', tags: ['邪魔'], size: 'Large', source: 'MM' },
  { id: 'yochlol', name: '蜡融妖', cr: '10', tags: ['邪魔'], size: 'Medium', source: 'MM' },
  { id: 'erinyes', name: '欲魔', cr: '12', tags: ['邪魔'], size: 'Medium', source: 'MM' },
  { id: 'ice-devil', name: '冰魔', cr: '14', tags: ['邪魔'], size: 'Large', source: 'MM' },
  { id: 'imp', name: '小魔鬼', cr: '1', tags: ['邪魔'], size: 'Tiny', source: 'MM' },
  { id: 'lemure', name: '劣魔', cr: '0', tags: ['邪魔'], size: 'Medium', source: 'MM' },
  { id: 'pit-fiend', name: '深狱炼魔', cr: '20', tags: ['邪魔'], size: 'Large', source: 'MM' },
  { id: 'ape', name: '猿', cr: '1/2', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'black-bear', name: '黑熊', cr: '1/2', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'crocodile', name: '鳄鱼', cr: '1/2', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'giant-goat', name: '巨山羊', cr: '1/2', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'giant-sea-horse', name: '巨海马', cr: '1/2', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'giant-wasp', name: '巨黄蜂', cr: '1/2', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'reef-shark', name: '礁鲨', cr: '1/2', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'warhorse', name: '战马', cr: '1/2', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'stirge', name: '蚊蝠', cr: '1/8', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'axe-beak', name: '斧嘴鸟', cr: '1/4', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'baboon', name: '狒狒', cr: '0', tags: ['野兽'], size: 'Small', source: 'MM' },
  { id: 'badger', name: '獾', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'bat', name: '蝙蝠', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'blink-dog', name: '闪现犬', cr: '1/4', tags: ['精类'], size: 'Medium', source: 'MM' },
  { id: 'blood-hawk', name: '血鹰', cr: '1/8', tags: ['野兽'], size: 'Small', source: 'MM' },
  { id: 'boar', name: '野猪', cr: '1/4', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'camel', name: '骆驼', cr: '1/8', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'cat', name: '猫', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'constrictor-snake', name: '蟒蛇', cr: '1/4', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'crab', name: '蟹', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'deer', name: '鹿', cr: '0', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'elk', name: '麋鹿', cr: '1/4', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'flying-snake', name: '飞蛇', cr: '1/8', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'frog', name: '青蛙', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'giant-badger', name: '巨獾', cr: '1/4', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'giant-bat', name: '巨蝙蝠', cr: '1/4', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'giant-centipede', name: '巨蜈蚣', cr: '1/4', tags: ['野兽'], size: 'Small', source: 'MM' },
  { id: 'giant-crab', name: '巨蟹', cr: '1/8', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'giant-fire-beetle', name: '巨火甲虫', cr: '0', tags: ['野兽'], size: 'Small', source: 'MM' },
  { id: 'giant-frog', name: '巨蛙', cr: '1/4', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'giant-lizard', name: '巨蜥', cr: '1/4', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'giant-owl', name: '巨猫头鹰', cr: '1/4', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'giant-poisonous-snake', name: '巨毒蛇', cr: '1/4', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'giant-rat', name: '巨鼠', cr: '1/8', tags: ['野兽'], size: 'Small', source: 'MM' },
  { id: 'giant-weasel', name: '巨鼬', cr: '1/8', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'giant-wolf-spider', name: '巨狼蛛', cr: '1/4', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'goat', name: '山羊', cr: '0', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'hawk', name: '鹰', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'hyena', name: '鬣狗', cr: '0', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'jackal', name: '豺狗', cr: '0', tags: ['野兽'], size: 'Small', source: 'MM' },
  { id: 'lizard', name: '蜥蜴', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'mastiff', name: '獒犬', cr: '1/8', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'mule', name: '骡子', cr: '1/8', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'octopus', name: '章鱼', cr: '0', tags: ['野兽'], size: 'Small', source: 'MM' },
  { id: 'owl', name: '猫头鹰', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'panther', name: '黑豹', cr: '1/4', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'poisonous-snake', name: '毒蛇', cr: '1/8', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'pony', name: '矮种马', cr: '1/8', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'quipper', name: '食人鱼', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'rat', name: '老鼠', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'raven', name: '渡鸦', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'riding-horse', name: '乘用马', cr: '1/4', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'scorpion', name: '蝎子', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'sea-horse', name: '海马', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'spider', name: '蜘蛛', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'vulture', name: '秃鹫', cr: '0', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'weasel', name: '鼬鼠', cr: '0', tags: ['野兽'], size: 'Tiny', source: 'MM' },
  { id: 'wolf', name: '狼', cr: '1/4', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'brown-bear', name: '棕熊', cr: '1', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'dire-wolf', name: '恐狼', cr: '1', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'eagle', name: '雕', cr: '0', tags: ['野兽'], size: 'Small', source: 'MM' },
  { id: 'giant-eagle', name: '巨鹰', cr: '1', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'giant-hyena', name: '巨鬣狗', cr: '1', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'giant-octopus', name: '巨章鱼', cr: '1', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'giant-spider', name: '巨蜘蛛', cr: '1', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'giant-toad', name: '巨蟾', cr: '1', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'giant-vulture', name: '巨秃鹫', cr: '1', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'lion', name: '狮子', cr: '1', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'tiger', name: '老虎', cr: '1', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'giant-boar', name: '巨野猪', cr: '2', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'giant-constrictor-snake', name: '巨蟒', cr: '2', tags: ['野兽'], size: 'Huge', source: 'MM' },
  { id: 'giant-elk', name: '巨麋鹿', cr: '2', tags: ['野兽'], size: 'Huge', source: 'MM' },
  { id: 'hunter-shark', name: '寻猎鲨', cr: '2', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'polar-bear', name: '白熊', cr: '2', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'rhinoceros', name: '犀牛', cr: '2', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'saber-toothed-tiger', name: '剑齿虎', cr: '2', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'giant-scorpion', name: '巨蝎', cr: '3', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'killer-whale', name: '虎鲸', cr: '3', tags: ['野兽'], size: 'Huge', source: 'MM' },
  { id: 'elephant', name: '象', cr: '4', tags: ['野兽'], size: 'Huge', source: 'MM' },
  { id: 'giant-crocodile', name: '巨鳄', cr: '5', tags: ['野兽'], size: 'Huge', source: 'MM' },
  { id: 'giant-shark', name: '巨鲨', cr: '5', tags: ['野兽'], size: 'Huge', source: 'MM' },
  { id: 'giant-ape', name: '巨猿', cr: '7', tags: ['野兽'], size: 'Huge', source: 'MM' },
  { id: 'mammoth', name: '猛犸', cr: '6', tags: ['野兽'], size: 'Huge', source: 'MM' },
  { id: 'allosaurus', name: '异龙', cr: '2', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'ankylosaurus', name: '甲龙', cr: '3', tags: ['野兽'], size: 'Huge', source: 'MM' },
  { id: 'plesiosaurus', name: '蛇颈龙', cr: '2', tags: ['野兽'], size: 'Large', source: 'MM' },
  { id: 'pteranodon', name: '翼龙', cr: '1/4', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'triceratops', name: '三角龙', cr: '5', tags: ['野兽'], size: 'Huge', source: 'MM' },
  { id: 'tyrannosaurus-rex', name: '霸王龙', cr: '8', tags: ['野兽'], size: 'Huge', source: 'MM' },
  { id: 'swarm-of-bats', name: '蝙蝠群', cr: '1/4', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'swarm-of-insects', name: '虫群', cr: '1/2', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'swarm-of-poisonous-snakes', name: '毒蛇群', cr: '2', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'swarm-ofquippers', name: '食人鱼群', cr: '1', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'swarm-of-rats', name: '鼠群', cr: '1/4', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'swarm-of-ravens', name: '渡鸦群', cr: '1/4', tags: ['野兽'], size: 'Medium', source: 'MM' },
  { id: 'dragon-turtle', name: '龙龟', cr: '17', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'faerie-dragon', name: '妖精龙', cr: '1', tags: ['龙类'], size: 'Tiny', source: 'MM' },
  { id: 'pseudodragon', name: '伪龙', cr: '1/4', tags: ['龙类'], size: 'Tiny', source: 'MM' },
  { id: 'wyvern', name: '飞龙', cr: '6', tags: ['龙类'], size: 'Large', source: 'MM' },
  { id: 'white-dragon-wyrmling', name: '白龙雏龙', cr: '2', tags: ['龙类'], size: 'Medium', source: 'MM' },
  { id: 'young-white-dragon', name: '青年白龙', cr: '6', tags: ['龙类'], size: 'Large', source: 'MM' },
  { id: 'adult-white-dragon', name: '成年白龙', cr: '13', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'ancient-white-dragon', name: '远古白龙', cr: '20', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'red-dragon-wyrmling', name: '红龙雏龙', cr: '4', tags: ['龙类'], size: 'Medium', source: 'MM' },
  { id: 'young-red-dragon', name: '青年红龙', cr: '10', tags: ['龙类'], size: 'Large', source: 'MM' },
  { id: 'adult-red-dragon', name: '成年红龙', cr: '17', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'ancient-red-dragon', name: '远古红龙', cr: '24', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'green-dragon-wyrmling', name: '绿龙雏龙', cr: '2', tags: ['龙类'], size: 'Medium', source: 'MM' },
  { id: 'young-green-dragon', name: '青年绿龙', cr: '8', tags: ['龙类'], size: 'Large', source: 'MM' },
  { id: 'adult-green-dragon', name: '成年绿龙', cr: '15', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'ancient-green-dragon', name: '远古绿龙', cr: '22', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'blue-dragon-wyrmling', name: '蓝龙雏龙', cr: '3', tags: ['龙类'], size: 'Medium', source: 'MM' },
  { id: 'young-blue-dragon', name: '青年蓝龙', cr: '9', tags: ['龙类'], size: 'Large', source: 'MM' },
  { id: 'adult-blue-dragon', name: '成年蓝龙', cr: '16', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'ancient-blue-dragon', name: '远古蓝龙', cr: '23', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'copper-dragon-wyrmling', name: '赤铜龙雏龙', cr: '1', tags: ['龙类'], size: 'Medium', source: 'MM' },
  { id: 'young-copper-dragon', name: '青年赤铜龙', cr: '7', tags: ['龙类'], size: 'Large', source: 'MM' },
  { id: 'adult-copper-dragon', name: '成年赤铜龙', cr: '14', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'ancient-copper-dragon', name: '远古赤铜龙', cr: '21', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'gold-dragon-wyrmling', name: '金龙雏龙', cr: '3', tags: ['龙类'], size: 'Medium', source: 'MM' },
  { id: 'young-gold-dragon', name: '青年金龙', cr: '10', tags: ['龙类'], size: 'Large', source: 'MM' },
  { id: 'adult-gold-dragon', name: '成年金龙', cr: '17', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'ancient-gold-dragon', name: '远古金龙', cr: '24', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'silver-dragon-wyrmling', name: '银龙雏龙', cr: '2', tags: ['龙类'], size: 'Medium', source: 'MM' },
  { id: 'young-silver-dragon', name: '青年银龙', cr: '9', tags: ['龙类'], size: 'Large', source: 'MM' },
  { id: 'adult-silver-dragon', name: '成年银龙', cr: '16', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'ancient-silver-dragon', name: '远古银龙', cr: '23', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'bronze-dragon-wyrmling', name: '青铜龙雏龙', cr: '2', tags: ['龙类'], size: 'Medium', source: 'MM' },
  { id: 'young-bronze-dragon', name: '青年青铜龙', cr: '8', tags: ['龙类'], size: 'Large', source: 'MM' },
  { id: 'adult-bronze-dragon', name: '成年青铜龙', cr: '15', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'ancient-bronze-dragon', name: '远古青铜龙', cr: '22', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'brass-dragon-wyrmling', name: '黄铜龙雏龙', cr: '1', tags: ['龙类'], size: 'Medium', source: 'MM' },
  { id: 'young-brass-dragon', name: '青年黄铜龙', cr: '6', tags: ['龙类'], size: 'Large', source: 'MM' },
  { id: 'adult-brass-dragon', name: '成年黄铜龙', cr: '13', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'ancient-brass-dragon', name: '远古黄铜龙', cr: '20', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'black-dragon-wyrmling', name: '黑龙雏龙', cr: '2', tags: ['龙类'], size: 'Medium', source: 'MM' },
  { id: 'young-black-dragon', name: '青年黑龙', cr: '7', tags: ['龙类'], size: 'Large', source: 'MM' },
  { id: 'adult-black-dragon', name: '成年黑龙', cr: '14', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'ancient-black-dragon', name: '远古黑龙', cr: '21', tags: ['龙类'], size: 'Huge', source: 'MM' },
  { id: 'bone-naga', name: '骸骨纳迦', cr: '4', tags: ['不死生物'], size: 'Large', source: 'XMM' },
  ];
  OD.MONSTERS = OD.MONSTERS || [];
  OD.BESTIARY_PENDING = OD.BESTIARY_PENDING || {};    // { id: 1 } = 只有索引、正文还没到
  OD.BESTIARY_INDEXED = OD.BESTIARY_INDEXED || {};    // { id: 索引对象 } = 正文块允许合并的对象
  const ids = new Set(OD.MONSTERS.map(m => m.id));
  INDEX.forEach(m => {
    if (ids.has(m.id)) return;                        // 手写那份优先
    OD.MONSTERS.push(m);
    OD.BESTIARY_INDEXED[m.id] = m;
    OD.BESTIARY_PENDING[m.id] = 1;
  });
  // 召唤兽并入怪物库（遭遇可选）——图鉴优先（2026-08-25：合并从 data.js 移至此——
  // 原 data.js 内先合并抢 id，官方图鉴完整版被跳过，元素 CR 显示占位 1/4）
  /* ⚠ 2026-10-09 用户第 8 条（真机：「荒野形态点开就是所有可变的动物，里面包括了一些召唤物，巨多，
     明显不是荒野形态适用范围」）——**真凶就在下面这一行**：原实现写死「非亡灵即野兽」的标签，
     （"不是亡灵 = 野兽"）⇒ 隐形仆役（构装）/伪龙（龙）/骷髅（亡灵）/史拉蟾蝌蚪（异怪）/小仙灵（妖精）/
     泥魔蝠（元素）/菘蓝树人（植物）全都顶着 tags:['野兽'] 进了库，而荒野形态的筛选正是按 '野兽' 这个 tag 找的。
     现在按**真实类型**打标签：① 显式 d.type ② 从 desc 开头的「微型 野兽 · CR …」里取词 ③ 兜底 d.undead。
     另外把召唤表里已经写好的 fly/swim/burrow 一并带上（荒野形态的"不可飞/游"限制要用）。 */
  /* ⚠ 2026-10-09 踩坑记录：这个正则**故意不写任何反斜杠** ——
   模板串 → 生成物 这条链会把 \s / \u4e00 之类的转义吃掉一轮（实测生成物里变成了退格字符与字面「一」，
   于是类型判定永远落到「野兽」兜底）。改用 String.fromCharCode 拼出空白类与 CJK 区间：
   空白 = 空格/制表/换行/回车/全角空格(U+3000)；CJK = U+4E00–U+9FA5。 */
const SUMMON_TYPE_RE = new RegExp('^[ ' + String.fromCharCode(9, 10, 13, 0x3000) + ']*(?:微型|超微型|小型|中型|大型|超大型|巨型)?[ ' +
  String.fromCharCode(9, 10, 13, 0x3000) + ']*([一-龥]{2,5})[ ' + String.fromCharCode(9, 10, 13, 0x3000) + ']*[·・]');
  /* 类型词表（长的排前面，避免「超微型」被「微型」截断；「亡灵」与「不死生物」归一）。 */
  const TYPE_WORDS = ['不死生物', '亡灵', '构装', '异怪', '妖精', '元素', '植物', '天族', '邪魔', '巨人', '龙类', '龙', '怪兽', '史拉蟾', '泥怪', '精类', '野兽'];
  const normType = w => (w === '亡灵' ? '不死生物' : w === '龙' ? '龙类' : w);
  const summonTypeOf = (id, d) => {
    if (d && d.type) return String(d.type);
    /* 先在 desc 里找**已知类型词**（伪龙的「微型 龙」要落成「龙类」而不是野兽；
       亡灵骷髅要落成「不死生物」）——词表命中优先于"默认野兽"。 */
    const desc = String((d && d.desc) || '');
    for (const w of TYPE_WORDS) { if (desc.indexOf(w) >= 0) return normType(w); }
    /* ⚠ 正则必须**先从模板串外取出来**（SUMMON_TYPE_RE）：写在模板串里的话，反斜杠转义会被吃掉，
       生成出一堆坏字符类（本次实测踩到：空白类退化成字面 s、Unicode 区间下界退化成「一」）。 */
    const m = desc.match(SUMMON_TYPE_RE);
    if (m && m[1]) return normType(m[1]);
    if (d && d.undead) return '不死生物';
    if (/skeleton|zombie|undead/i.test(id)) return '不死生物';
    return '野兽';
  };
  const seen = new Set(OD.MONSTERS.map(m => m.id));
  Object.entries(OD.SUMMONS || {}).forEach(([id, d]) => {
    const tp = summonTypeOf(id, d);
    /* 2026-10-09：库里**已有同 id** 的那份（data.js 手写的基础怪：骷髅/丧尸/蜘蛛/渡鸦…）——
       原来直接 return，于是手写那份的 tags 保持原样；而手写数据里"非亡灵即野兽"的占位
       （蜘蛛=野兽 是对的，但隐形仆役被写成野兽、元素被写成野兽）不该进荒野形态列表。
       ⇒ 改成**只校正类型与速度**（别的字段一律不动，手写数值仍是权威）。 */
    if (seen.has(id)) {
      const hit = OD.MONSTERS.find(x => x.id === id);
      if (hit) {
        hit.tags = [tp];
        if (d.fly != null) hit.fly = d.fly;
        if (d.swim != null) hit.swim = d.swim;
        if (d.burrow != null) hit.burrow = d.burrow;
        if (d.undead) hit.undead = true;
      }
      return;
    }
    seen.add(id);   // 边遍历边记（原来 ids2 是**一次性快照**，同名第二份仍可能被塞进库）
    OD.MONSTERS.push({ id, name: d.name, cr: d.cr != null ? String(d.cr) : '1/4', tags: [tp],
      size: d.size || 'Medium', hp: d.hp, maxHp: d.maxHp || d.hp, ac: d.ac, attackBonus: d.attackBonus,
      damageDice: d.damageDice, damageBonus: d.damageBonus || 0, dex: d.dex, avatar: d.avatar,
      speed: d.speed || 30, fly: d.fly || null, swim: d.swim || null, burrow: d.burrow || null,
      undead: !!d.undead, proneImmune: !!d.proneImmune,
      attributes: { str: d.str || 10, dex: d.dex || 10, con: d.con || 10, int: d.int || 10, wis: d.wis || 10, cha: d.cha || 10 },
      desc: '（召唤兽并入怪物库，可作遭遇）' + (d.desc || '') });
  });
})();

/* ============================================================
   分块加载器（2026-10-10 片 6）
   ------------------------------------------------------------------
   正文按来源分块住在 js/bestiary/<来源>.js。加载方式**必须能在 file:// 下工作**：
   不用 fetch / import（file:// 会被 CORS 挡），改用 <script> 注入（与 index.html 同一条路）。
   默认策略是**急切**：index.html 把这些块按序列成 <script>（同步、与拆分前的时序完全一致）；
   要切"按需"只做两件事：删掉 index.html 里的分块标签 + 打开开关 od.bestiary.lazy。
   没加载就用到 ⇒ findMonster 会记一笔（OD.bestiaryMisses）并 console.warn，**不静默**。
   ============================================================ */
(function () {
  const CHUNKS = ['mm', 'xmm'];
  OD.BESTIARY_CHUNKS = CHUNKS;
  /* 2026-10-18：补充包注册（2014 怪物 / 模组包）。
     只 push 索引与 chunk 清单；正文仍由 js/bestiary/<source>.js 对同一对象 Object.assign。
     生成物勿手改——本段在 gen-monsters.js 里，重跑生成器会保留。 */
  OD.registerBestiary = function (records, chunkKeys) {
    const list = Array.isArray(records) ? records : [];
    OD.MONSTERS = OD.MONSTERS || [];
    OD.BESTIARY_PENDING = OD.BESTIARY_PENDING || {};
    OD.BESTIARY_INDEXED = OD.BESTIARY_INDEXED || {};
    const have = new Set(OD.MONSTERS.map(function (m) { return m && m.id; }));
    let n = 0;
    list.forEach(function (m) {
      if (!m || !m.id || have.has(m.id)) return;
      have.add(m.id);
      OD.MONSTERS.push(m);
      OD.BESTIARY_INDEXED[m.id] = m;
      OD.BESTIARY_PENDING[m.id] = 1;
      n++;
    });
    (Array.isArray(chunkKeys) ? chunkKeys : []).forEach(function (k) {
      if (k && CHUNKS.indexOf(k) < 0) CHUNKS.push(k);
    });
    return n;
  };
  OD.BESTIARY_LOADED = OD.BESTIARY_LOADED || {};
  OD.bestiaryMisses = OD.bestiaryMisses || [];
  const inflight = {};
  /** 版本串 = 页面里最后一个带 ?v= 的脚本（与 app.js 的 syncVerTag 同一口径） */
  function verQuery() {
    try {
      const tags = document.querySelectorAll('script[src*="?v="]');
      const last = tags[tags.length - 1];
      /* ⚠ 用**字符类**写问号：模板串 → 生成物 这条链会吃掉一层转义（? 会变成 ?、正则当场报错
         "Nothing to repeat"）——这正是本文件里反复记过的那类坑（见 SUMMON_TYPE_RE 的注释）。 */
      const m = last && String(last.getAttribute('src') || '').match(/[?]v=([0-9a-z]+)/);
      return m ? '?v=' + m[1] : '';
    } catch (e) { return ''; }
  }
  /** 命中"只有索引、正文还没到"的怪 ⇒ 记一笔（同一个 id 只提醒一次）。findMonster 会调它。 */
  OD.bestiaryNote = function (m) {
    if (!m || !m.id || !OD.BESTIARY_PENDING || !OD.BESTIARY_PENDING[m.id]) return false;
    /* 2026-11-21：全量库改成"轻索引 + 按需正文"后，findMonster 命中轻索引是**正常路径**，
       不再每条都 console.warn（3714 条会把控制台刷爆；读档/开书时尤其明显）。 */
    if (m.chunk) return false;
    if (OD.bestiaryMisses.indexOf(m.id) < 0) {
      OD.bestiaryMisses.push(m.id);
      try {
        console.warn('⚠ 怪物正文尚未加载：' + m.name + '（' + m.id + '，来源 ' + (m.source || '?') +
          '）—— 调 OD.loadBestiary(来源) 或 await OD.bestiaryReady()；该条目前只有索引字段');
      } catch (e) { /* 无 console 的环境忽略 */ }
    }
    return true;
  };
  OD.loadBestiary = function (src) {
    const key = String(src == null ? '' : src).toLowerCase();
    if (!key) return OD.bestiaryReady();
    if (OD.BESTIARY_LOADED[key]) return Promise.resolve(false);
    if (inflight[key]) return inflight[key];
    inflight[key] = new Promise(function (resolve) {
      if (typeof document === 'undefined' || !document.createElement) {   // Node：块已被 require 进来
        OD.BESTIARY_LOADED[key] = true; resolve(false); return;
      }
      const el = document.createElement('script');
      /* 2026-12-06 R1：内容包可以把自己的正文块放在任意目录。 */
      const base = (OD.BESTIARY_CHUNK_BASE && OD.BESTIARY_CHUNK_BASE[key]) || 'js/bestiary/';
      el.src = base + key + '.js' + verQuery();
      el.onload = function () { OD.BESTIARY_LOADED[key] = true; resolve(true); };
      el.onerror = function () {
        OD.BESTIARY_LOADED[key] = true;   // 记成"已处理"，免得每次调用都重试同一个坏块
        try { console.warn('⚠ 怪物正文块加载失败：' + key); } catch (e) {}
        resolve(false);
      };
      (document.head || document.body || document.documentElement).appendChild(el);
    });
    return inflight[key];
  };
  /** 全部正文就绪（供可异步的入口 await；同步入口靠"默认急切"保证） */
  OD.bestiaryReady = function () { return Promise.all(CHUNKS.map(function (c) { return OD.loadBestiary(c); })); };
  /** 2026-11-21 用户：按需只加载"这本书勾了/遭遇里用了"的怪物正文块。
      不遍历全库、不把所有 body 脚本塞 index；async，入口可以 await/预热。 */
  OD.prefetchMonsters = function (ids) {
    const keys = {};
    (ids || []).forEach(function (id) {
      /* 遭遇里的 type 可能是中文名/缩写（巨魔、蚊蝠），先走全书解析，再按 id 直查。 */
      const m = (OD.resolveMonsterRef ? OD.resolveMonsterRef(id) : null) ||
        (OD.BESTIARY_INDEXED || {})[id] || (OD.MONSTERS || []).find(function (x) { return x && (x.id === id || x.name === id); });
      if (m && m.chunk) keys[m.chunk] = 1;
    });
    const list = Object.keys(keys);
    return Promise.all(list.map(function (k) { return OD.loadBestiary(k); }));
  };
  OD.monsterChunkOf = function (id) {
    const m = (OD.resolveMonsterRef ? OD.resolveMonsterRef(id) : null) ||
      (OD.BESTIARY_INDEXED || {})[id] || (OD.MONSTERS || []).find(function (x) { return x && (x.id === id || x.name === id); });
    return (m && m.chunk) || '';
  };
})();

if (typeof require === 'function' && typeof module !== 'undefined') {
  try { require('./actions.js'); require('./abilities.js'); } catch (e) { /* 生成器跑的时候这两个文件可能还没写出来 */ }
  /* 片 6：正文分块在 Node 侧**自己 require**（浏览器由 index.html 的 <script> 负责）——
     这样 js/test/*、js/tools/* 那一堆 harness **一行都不用改**（它们只会 require monsters.js）。 */
  (OD.BESTIARY_CHUNKS || []).forEach(function (c) {
    try { require('./bestiary/' + c + '.js'); } catch (e) { console.warn('⚠ 正文块没加载：' + c, e && e.message); }
  });
}
