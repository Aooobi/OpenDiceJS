<div align="center">
  <img src="assets/readme-hero.svg" alt="OpenDiceJS" width="900">
  <h1>OpenDiceJS</h1>
  <p><b>零依赖、零构建的 D&amp;D 5e（2014 口径）跑团工具</b><br>
  LLM 地下城主 · 完整战斗规则 · 冒险书与内容包 · 2D/3D 区域图 · AI 插图 · 多人联机</p>
  <p><b>状态：R2 公开构建 + R3 懒人包（Pre-release 已发布）</b> —— 源码 + SRD 5.1 + 3 篇演示可跑；Windows 便携 exe 已上传 GitHub Releases。</p>
  <p><b>语言：简体中文 only</b> —— <b>暂无英文 UI / 文档 / i18n</b>；英文玩家可先用浏览器翻译。 / Simplified Chinese only; no English localization yet.</p>
</div>

---

## 这是什么

OpenDiceJS 是一个**在浏览器里跑完整 D&amp;D 5e 跑团流程**的工具：

- 建角色、升级、兼职、法术书、专长、背景；
- 导入/编写冒险书，按章节、区域、NPC、遭遇推进；
- LLM 当 DM，玩家自由说话，系统把行动合并成一次请求；
- 网格战斗：先攻、动作/附赠/反应、法术、范围、墙、召唤、地形、AI；
- 图鉴：玩家手册、怪物、法术、物品、动作、能力，只读可查；
- 2D 区域图 + 3D 区域视图、行程消耗、营地补给、门禁；
- AI 插图（ComfyUI）、骰台、存档/备份、多人房间；
- 内容包：SRD 5.1、自写演示、玩家自备的 .odpack / 文件夹。

**零依赖、零构建**：没有 npm install、没有打包器、没有 ES module；所有模块是普通 script，挂在全局 window.OD 上。
Windows 上双击 OpenDice.vbs 启动本机服务；也可以直接打开 index.html（无服务时只读、不落盘）。

> ✅ **R2 公开构建已生成**：index.html + data.js 骨架 + SRD engine 可用。
> 默认只带 SRD + 3 篇演示；非 SRD 内容通过本机内容包安装，不进仓库。
> Windows 一键懒人包（exe/zip）已发布到 GitHub Releases（Pre-release），启动/公开树验收通过；**双机联机验收待做**。源码用户用 OpenDice.vbs 或 node server/server.js。

## 语言支持 / Language

**目前只有简体中文。没有英文本地化。**

- 界面文案、README、docs、演示、错误提示全部是中文；
- **没有 i18n 框架 / 语言切换**，不是“设置里能切英文”；
- 英文玩家可以先用浏览器翻译，但 D&amp;D 术语、专有名词可能不准；
- 欢迎社区以后做 i18n；当前版本不承诺英文支持。

**Language: Simplified Chinese only. There is no English localization yet.**
The UI, docs, demos, and error messages are Chinese-only; there is no language switcher or i18n framework. Browser translation may help, but D&amp;D terminology may be inaccurate.

## 现在有什么 / 还缺什么

| 部分 | 状态 | 说明 |
|---|---|---|
| 源码（js/css/server/prompts/workflows） | ✅ 本仓库 | 已剔除非 SRD 内容文件 |
| 语言 / Language | 简体中文 only | 无英文 UI/文档/i18n；见上方“语言支持” |
| SRD 5.1 原始数据（CC-BY-4.0） | ✅ 本仓库 | content-packs/srd-2014/（322 怪 / 302 法 / 479 物） |
| 自写演示冒险 3 篇 | ✅ 本仓库 | 1/3/5 级各一篇，共 10 章 |
| 内容包运行时 | ✅ R1 | data/packs 列表/注册/怪物正文懒加载；安装器/URL 下载 R1.1 |
| 公开数据装配（data.js 骨架 + SRD engine） | ✅ R2 | 9 种族 / 12 职业 / 12 子职业 / 1 背景 / 327 怪 / 402 物 |
| 公开 index.html / 一键运行 | ✅ R2 | file:// 可开；OpenDice.vbs / node server/server.js |
| 公开树测试 / 发布验收 | 🟡 R3 | 已验证主菜单/图鉴/设定；完整验收随 R3 |
| Windows 懒人包（exe/zip） | ✅ R3 Pre-release | 已发布 GitHub Releases；便携文件夹 + 启动器 + runtime/node.exe；房主/客机同一份；双机联机待真机验收 |
| 5eTools 全量怪物/法术/物品、PHB 全文、模组 | ❌ 不随仓库 | 由玩家本地内容包提供 |
| 图片/令牌/BGM/音效 | ❌ 不随仓库 | 版权/体积原因；抓取器与规范随代码 |
| 当前私有开发历史 | ❌ 不随仓库 | 含 260MB 参考正文；见下文“版本迭代” |

## 功能总览

### 1. 角色与车卡

- 9 个种族 + 亚种、12 个职业、子职业、专长、背景；
- 属性购点、种族/背景加值、技能、装备、外貌；
- 升级、兼职、法术书、准备法术、戏法、契约魔法、超魔法、祈唤、战斗风格、战技、符文、奥术射击；
- 角色卡、头像上传、队伍卡、NPC 角色卡；
- 角色库：新建、编辑、改名、复制、删除；内置/预设只读。

### 2. 冒险书与内容

- 书 = 世界书 + 剧本 + 章节；章节可绑定区域、NPC、遭遇、线索、任务物品；
- 章节/季节/区域门控：DM 只看到当前章的内容；
- 冒险书管理：新建、复制、改名、删除、多选、导入 JSON；
- 源剧本文本：一章一个 .md/.txt，支持多文件/文件夹导入、.odpack 导入；
- LLM 草稿：按源文本生成冒险设定、区域、NPC、遭遇、任务；
- 冒险书页面：冒险设定、源文本、词条与配比、封面、统计；
- 编辑器：词条类型筛选、按区域分组、未归属置顶、批量删除、清空 AI 新增人物；
- 2D 区域图：可达性、行程消耗、营地补给、跨区道路渐进披露、大区域底盘；
- 3D 区域视图：区域/地点同一张全图，SITE 前往回 2D（外部渲染器）。

### 3. 跑团 / LLM DM

- 合并式请求：玩家自由行动 → 阶段队列 → 一次 LLM 请求 → DM 统一响应；
- 世界知识、世界历程、任务、区域、短休/长休、营地、交易、偷窃、背包；
- 地面掉落、尸体容器、搜刮、死者交谈、复生；
- 阵营卷入、态度/交情、AI 盟友、非致命打晕/处决；
- 冒险日志、战报、掷骰卡、插图卡、选项条；
- 提示词分档：主 DM / NPC 对话 / 场景 / 死者交谈，去 AI 味约束只作用于叙事。

### 4. 战斗

- 网格战场、先攻、移动力、动作/附赠/反应、结束回合；
- 攻击、豁免、自动命中、治疗、buff/debuff、持续伤害、专注；
- 法术：范围（圆/锥/线/墙）、多目标、升环、卷轴、药水、投掷物；
- 召唤物、魔宠、荒野形态、契约武器、法术狙击、超魔法；
- 战技、符文、奥术射击、传奇动作、传奇抗性；
- 地形：矩形/圆/L 形/斜墙，光栅化成格子；A* 寻路、视线、借机攻击；
- 敌方 AI：行为树 + 六策略池 + 候选表；LLM 只从合法候选里挑，超时/乱答有兜底；
- 反应窗口、AOE、墙、非致命、斥力、地形效果；
- 战斗存档/读档恢复、多人战斗同步、AI 接管掉线角色。

### 5. 图鉴 / 手册

- 玩家手册 112 篇（只读阅读面，羊皮纸）；
- 怪物（本地完整版约 3714；公开 SRD 322）；
- 法术（本地完整版 414 = 392 + 22 社区；公开 SRD 302）；
- 物品（本地完整版约 1935；公开 SRD 479）；
- 动作 / 能力两库（怪物动作/特性索引）；
- 搜索、CR/类型/职业/环级/学派筛选、SRD 徽章、只读区、深链；
- 怪物大图、法术特效预览、物品图标、来源/许可字段；
- 列表分页（加载更多）、默认选中、详情字段中文化。

### 6. 骰子

- dnd5e 七种骰：d4/d6/d8/d10/d12/d20/d100；
- 软件 3D 渲染（Canvas 2D，无 three.js 依赖）、弹跳落定、结果面=算出的数；
- 掷骰表达式、优势/劣势、取高/取低、暴击/大失败；
- 骰台：自由掷、冒险检定、历史、设置（动画/速度/音效/减少动态）；
- 战斗内不弹骰子动画（用户拍板：战斗伤害直接算），战斗外用骰台。

### 7. AI 绘图（ComfyUI）

- ComfyUI 客户端：探活、提交、轮询、取图、中断；
- 工作流模板：txt2img / NPC 半身像 / 场景；
- 提示词构造器：场景/NPC/画风/分级/负向词/角色外貌；
- 触发：每轮合并、移动、剧情、战斗；可开关、限流、去重；
- 画廊：按局/角色筛选、删除、设为封面/背景；
- 聊天插图卡、灯箱、放大；
- 本机服务存图 /api/art，多人房主分发；
- 内容分级：SFW / 暗示 / mature，18 岁确认；破限提示词不做。

### 8. 内容包与内容边界

- **T0 内置**：SRD 5.1 数据包（CC-BY-4.0）+ 自写演示 3 篇；
- **T1 玩家自备**：.odpack / 文件夹 / .md / .json，导入到本机 worlds/；
- **T2/T3 社区内容**：由社区自己托管，本仓库不内置、不内置下载链接；
- 内容包设计：pack.json + SHA-256 + 文件白名单 + 原子安装 + 启用/停用 + 验收台账（R1 交付）；
- 公开仓永不包含：非 SRD 规则文本、模组正文、抓取图片、BGM 上传、玩家存档。

### 9. 存档 / 本机服务 / 多人

- 10 个存档槽 + 独立自动存档（建团/每 10 次合并/退出页面）；
- 存档、冒险档案、角色库、书、MOD 数据分层落盘；
- 备份/恢复/回收；日志保留 30 天/200 份；
- 本机服务：Node 零依赖，loopback，token 保护；OpenDice.vbs 隐藏启动；
- 多人：房主权威、房间槽位、存档 512KB 分块 + SHA + 续传、断线重连、AI 补位、BGM 分发；
- 联机方式：**局域网 / Radmin LAN**；每个玩家本地都带服务端，任何人都能当房主或客机。
- 无服务时 file:// 直开：只读、不落盘，页面会明确提示。

### 10. UI / 主题 / 可访问性

- 11 个主面板 + 多个浮层（世界知识/历程/任务/区域/遭遇/调查/交易/升级/休息/保存/服务）；
- v6 外壳 + 组件库 + 页面级 CSS；10 套主题（默认/暗金/古籍/森林/纹理/描金/发光/衬线/原木/圆石）；
- 1600 / 1280 / 1024 三档响应式；主题只换颜色/字体/纹理，不改布局；
- 图标按钮 aria-label、toast aria-live、键盘 focus-visible、减少动态设置；
- 控制台 console.html 与游戏共用 tokens。

### 11. 开发者工具 / 测试

- 106+ 测试文件，自带断言计数，Node 直跑；
- 守卫：check-dom / verify-actions / verify-chapters / audit-settings / audit-mod-ui / audit-mod-fields / verify-database-panel / verify-themes / verify-battle-restore / verify-reaction-panel；
- 生成器：spells / monsters / bestiary / items / scrolls / prompts / phb / db-extra / waterdeep / covers / bg3 / actions / abilities / workflows；
- 审计：怪物数值对账、怪物冒烟、内容包校验、UI 三档审计、密钥扫描；
- 规则层零 DOM：js/combat-core.js 可在 Node 直跑；视图层不复制规则。

## 目录结构

    .
    ├─ LICENSE / NOTICE
    ├─ README.md / CHANGELOG.md / STATUS.md / BUILD.md
    ├─ CONTRIBUTING.md / SECURITY.md / CODE_OF_CONDUCT.md
    ├─ GOVERNANCE.md / MAINTAINERS.md
    ├─ .github/                  Issue 模板 + CI
    ├─ assets/                   素材规范（不含图片）
    ├─ content-packs/
    │  ├─ srd-2014/              SRD 5.1 原始数据（CC-BY-4.0）
    │  └─ demo-adventures.json   自写演示冒险 3 篇
    ├─ css/                      v6 外壳、主题、逐页样式
    ├─ docs/                     架构、内容包、联机、懒人包、发布状态
    ├─ js/                       运行时源码（除内容数据文件）
    │  ├─ dice3d/                七种骰 + 软件 3D
    │  ├─ books/demos.js         自写演示书
    │  └─ tools/                 生成器 / 守卫 / 审计
    ├─ prompts/                  DM / NPC / 场景 / 死者交谈提示词
    ├─ server/                   本机服务 / 多人 / 数据 / 存图 / 日志
    └─ workflows/                ComfyUI 工作流模板

> 公开构建**刻意**不带 data.js 里的非 SRD 内容、bestiary 全量正文、phb.js；这些由 SRD engine 或玩家本地内容包提供。
> 目录里保留完整源码是为了让贡献者审阅实现；能跑的是 SRD + 演示范围。

## 快速开始

### 现在（R2 公开构建）

    git clone <this-repo>
    Start-Process index.html  # 直接开：只读、不落盘
    OpenDice.vbs              # 推荐：启动本机服务 + 游戏页
    node server/server.js     # 手动起服务（默认 7788）
    node js/tools/scan-secrets.js   # 卫生检查

> 源码运行需要系统 Node；R3 懒人包会自带 runtime/node.exe，不需要安装。

### 内容包

    # 把内容包文件夹放到 data/packs/<id>/（含 pack.json）
    # 启动后：设置 → 数据 → 打开内容包管理 → 刷新 / 加载全部

公开版默认只带 SRD + 3 篇演示。要玩更多内容，把本地内容包放到 data/packs/<id>/，在设置里刷新/加载。

> 内容包是本机数据，不进仓库；仓库不内置第三方下载链接。安装器/URL 下载在 R1.1。

## 懒人包下载与说明（R3）

懒人包放在 **GitHub Releases**：

    OpenDiceJS-lazy-20261206gr513.zip

下载页：https://github.com/Aooobi/OpenDiceJS/releases/tag/v0.1.0-open

直接下载：https://github.com/Aooobi/OpenDiceJS/releases/download/v0.1.0-open/OpenDiceJS-lazy-20261206gr513.zip

拿到 zip 后先看根目录：

- **使用说明.txt** —— 房主/客机、Radmin LAN、防火墙最短路径；
- **README.md** —— 完整介绍与本页；
- **docs/LAZY-PACK.md** —— 懒人包结构与验收；
- **docs/MULTIPLAYER.md** —— 联机故障排查。

> 如果只拿到一个 OpenDiceJS.exe：那是误传。exe 需要同目录的 runtime/、app/、server/、content-packs/；请回到 zip 或发布页。
> 分享者请把本 README / 使用说明.txt 的链接放在下载说明第一行，避免玩家只拿到 exe。

## 联机（局域网 / Radmin LAN）

OpenDiceJS **没有中央服务器**：每个玩家本地都跑同一个本机服务（数据/存档/房间转发）。
所以同一份懒人包，谁都可以开房，谁都可以加入。

### 房主

1. 双击 OpenDiceJS.exe（启动本机服务 + 游戏页）。
2. 主菜单 → 开始跑团 → 创建房间。
3. 记下界面显示的 **本机 IP（Radmin LAN 的虚拟 IP）+ 端口**（默认 7788，被占用会自动顺延，以界面为准）。
4. 把 IP:端口 发给队友；Windows 防火墙弹窗时允许“专用网络”。

### 客机

1. 双击**同一个** OpenDiceJS.exe。
2. 主菜单 → 开始跑团 → 填“房主 IP:端口” → 加入。
3. 如果连不上：先确认双方在同一个 Radmin LAN 网络、房主服务在运行、防火墙放行。

### Radmin LAN

- 双方安装 Radmin LAN，加入**同一个网络**；
- 用 Radmin LAN 给房主分配的虚拟 IP，不用公网 IP，也不用路由器端口映射；
- 客机填 房主虚拟IP:7788（端口以房主界面为准）；
- 不要把 7788 暴露到公网；这个服务没有为公网做安全加固。

### 重要

- **双方版本要一致**；内容包也尽量一致（房主用到的怪/法术/物品/书，客机没有就会缺数据）。
- 房主退出/关闭服务 = 房间结束；其他人随时可以自己开房。
- 存档默认在房主侧；客机加入时走分块传输/接管流程。

详见 [docs/MULTIPLAYER.md](docs/MULTIPLAYER.md)。

## 懒人包（R3，Windows）

面向“不想了解项目、只想玩”的玩家，计划做一个**便携懒人包**：

    OpenDiceJS-<版本>-win64.zip
      OpenDiceJS.exe           ← 双击启动（房主/客机都用它）
      runtime/node.exe         ← 便携 Node，不需要安装
      app/                     ← 游戏代码 + 公开 index
      server/                  ← 本机服务（数据/存档/多人房间）
      content-packs/srd-2014/  ← 开箱 SRD
      content-packs/demo/      ← 3 篇演示
      使用说明.txt              ← 房主/客机/Radmin LAN/防火墙
      data/                    ← 首次启动生成

- **exe 不是单文件**：它需要同目录的 runtime/app/content-packs；分发的是整个 zip。
- 解压后**不要只把 exe 拖走**；整个文件夹一起用。
- 同一份包既能当房主也能当客机；服务端已经包含在包里。
- 单文件 exe（Electron/Tauri/WebView2）不是首选：体积大、要额外工具链，且仍然会把内容解压到临时目录。

详见 [docs/LAZY-PACK.md](docs/LAZY-PACK.md)；自行构建见 [packaging/README.md](packaging/README.md)。

## 内容与许可

| 对象 | 许可 |
|---|---|
| 代码（js/css/server/tools） | MIT（见 LICENSE） |
| 文档 | CC-BY-4.0（见 NOTICE） |
| SRD 5.1 数据包 | CC-BY-4.0（Wizards of the Coast；见 content-packs/srd-2014/LICENSE.txt） |
| 自写演示冒险 | CC-BY-4.0（本项目原创） |
| 第三方内容包 | 各自许可；仓库不托管、不内置链接 |
| 抓取/上传的美术、BGM、模组文本 | 不随仓库分发 |

仓库里**没有**《玩家手册》全文、非 SRD 怪物/法术/物品、WotC 模组正文或官方图片。
“本地完整版”的 3714 怪 / 414 法 / 1935 物 / 112 篇手册是开发者在本地用私有的内容源生成的，**不在本仓库**。

## 版本迭代记录

**公开仓不会带上当前私有开发历史**（里面有 260MB 参考正文、玩家剧本、内部记忆和抓取素材，直接 push 会变成侵权证据包）。

替代方案：

- 本仓库的 [CHANGELOG.md](CHANGELOG.md)：按日期/主题整理的**可公开迭代记录**（功能级，不含版权正文、玩家数据、内部路径）；
- 发布时打 v0.1.0-open 等 tag；每个 release 附变更摘要；
- 如果你确实想公开“逐提交历史”，建议单独建一个 **history-only 仓库**：只放 commit message/日期/变更摘要，不放代码快照与内容；
  不要直接把当前 git 历史 filter 后推公开仓——风险高、体积大，且很容易漏掉某个 blob。

## 维护与治理（重要）

**创始维护者由于现实世界原因，不再持续维护这个项目。** 开源出来是希望它作为 5e 跑团工具/研究材料继续被别人使用、修改和扩展。

### 别人能不能直接改官方仓库？

不能。GitHub 的权限模型是：

- 任何人可以 **fork** 仓库、改代码、开 **Pull Request**；
- 只有被加入仓库的 **Collaborator / Maintainer（write 权限）** 才能直接 push / merge；
- 官方仓库的更新仍然需要某位维护者点“Merge”。

也就是说：**“开源”不等于“任何人都能往你的官方仓库写”**。它保证的是：任何人都可以拿去改、拿去分发（MIT），但官方仓库的合并权在维护者手里。

### 三种可持续做法

1. **推荐：建一个 GitHub Organization（例如 OpenDiceJS），把仓库放进去，找 2–3 位维护者。**
   - 你保留 Owner/Admin；
   - 维护者有 write 权限，可以合并 PR、发 release；
   - 组织可以有多个管理员，降低“账号失联就没人能发版”的风险；
   - 配 GOVERNANCE.md + MAINTAINERS.md + CODEOWNERS + 分支保护（至少 1 个 review）。
2. **个人仓库 + 2–3 位 Collaborator。**
   - 设置 → Collaborators 里加人；他们能 push/merge；
   - 适合暂时不想建组织的情况；但仍然依赖你的账号做最终 admin。
3. **不找维护者，只开源。**
   - 仓库保持可读；别人只能 fork/PR，没人 merge 就停在当前版本；
   - 可以在 README 标 “unmaintained / seeking maintainers”，或把仓库 Archive 成只读；
   - 这不影响别人继续 fork 发展，但官方仓库不会前进。

### 建议现在就做的事

- 把仓库放到一个 **Organization**，至少加 2 位管理员；
- 在 [MAINTAINERS.md](MAINTAINERS.md) 写清楚谁是维护者、各自负责什么；
- 在 [GOVERNANCE.md](GOVERNANCE.md) 写清楚：PR 合并规则、Release 权限、争议怎么处理、维护者不活跃怎么办；
- 开 Issues / Discussions，给新贡献者一个入口；
- 如果暂时找不到人：先发 “seeking maintainers”，保留 admin，不要急着 Archive；等有 1–2 个稳定贡献者再交权限。

## 贡献 / 安全

- 贡献指南：[CONTRIBUTING.md](CONTRIBUTING.md)
- 安全策略：[SECURITY.md](SECURITY.md)
- 行为准则：[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- 治理：[GOVERNANCE.md](GOVERNANCE.md) / [MAINTAINERS.md](MAINTAINERS.md)

## 测试与 CI

- 本地：node js/test/<file>.test.js；完整列表见 CONTRIBUTING.md。
- CI：.github/workflows/ci.yml 目前做仓库卫生 + 密钥扫描；R2 公开构建完成后接入公开树测试。
- 不跑 30–50 分钟的全量战斗回归；需要时由维护者手动派发。

## Roadmap

| 阶段 | 内容 |
|---|---|
| R1 | 内容包 v1：pack 格式、runtime、服务端安装/校验、设置 UI、验收台账、full 包跑通 3655 怪 |
| R2 | 公开壳：data.js 骨架、SRD engine、公开 index.html、sync-public、verify-public |
| R3 | 懒人包（Windows 便携 exe，房主/客机同一份）+ 公开树测试、发布演练、v0.1.0-open |
| 之后 | 社区维护；规则抽象/多规则集不在本仓库（见 OpenRPG 方向） |

详见 [STATUS.md](STATUS.md) / [BUILD.md](BUILD.md) / [docs/CONTENT-PACKS.md](docs/CONTENT-PACKS.md)。

## FAQ

**Q：为什么 clone 下来不能直接玩？**
A：这个仓库是预发布源码快照。R2 会补公开 index.html 与 SRD engine；在那之前缺数据装配。

**Q：有英文版吗？**
A：没有。当前只有简体中文；UI、文档、演示、错误提示都是中文，没有 i18n 框架。英文玩家可以先用浏览器翻译；欢迎以后社区贡献本地化。

**Q：为什么没有《玩家手册》/ 模组/ 怪物图？**
A：版权与体积。仓库只带 SRD 5.1（CC-BY）与自写演示；其余由玩家本地内容包提供。

**Q：我能把仓库打包卖钱吗？**
A：代码 MIT 允许；但 SRD 是 CC-BY（需署名），第三方内容包各自许可；不要售卖你没有权利的内容。

**Q：我改了代码，怎么让官方仓库更新？**
A：fork → 改 → 开 PR；有 write 权限的维护者合并后才会进官方仓库。没有维护者时，你的 fork 就是你的版本。

**Q：创始人不维护了，项目会死吗？**
A：不一定。MIT 允许 fork；建议组织化 + 多维护者。若长期无人维护，可 Archive 成只读，fork 仍可继续。

## 致谢

- D&amp;D 5e SRD 5.1：Wizards of the Coast，CC-BY-4.0；
- 5eTools / 不全书中文资料：仅作为本地开发参考，不随仓库分发；
- 所有测试、校对、跑团反馈与社区贡献者（见 CONTRIBUTORS，待补）。

---

<div align="center">
  <sub>OpenDiceJS · 预发布源码快照 · 2026-12-06 · 代码 MIT / 文档与 SRD CC-BY-4.0</sub>
</div>
