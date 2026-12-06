# 公开构建 · R2 已生成 / R3 本地已打包

> R2 公开构建已经生成：index.html + data.js 骨架 + SRD engine + 3 篇演示。
> 本文保留生成步骤与验收口径；R3 是 Windows 懒人包。
> 不要把非 SRD 内容文件复制进来“先跑起来”——那会让公开仓重新变成侵权包。

## 目标

公开仓 clone 下来，无本机数据、无网络，也能：

1. 打开主菜单；
2. 建一个 SRD 角色（9 种族/12 职业/每职业 1 子职业/侍僧背景）；
3. 看图鉴 SRD 数据（322 怪 / 302 法 / 479 物）；
4. 打开 3 篇自写演示书之一；
5. 和 SRD 怪物打一场；
6. 不出现 404、未捕获异常、外部请求。

体积目标 < 15MB。

## R1（内容包）✅ 已做

公开构建依赖内容包运行时。R1 交付：

- pack.json 格式 + SHA-256 + 文件白名单；
- 服务端 /api/content 安装/删除/列表；
- js/pack-runtime.js 注册 core/rules/bestiary/spells/items/phb；
- 设置「内容包」组；
- verify-pack.js（条数对账 + 样例查询 + 标准仗）；
- 验收台账。

## R2（公开壳）✅ 已生成

1. 生成 SRD engine：

    node js/tools/gen-srd-engine.js --out=content-packs/srd-2014/engine

2. 生成 data.js 骨架：

    node js/tools/gen-public-data.js --out=<公开树>/js/data.js

3. 生成公开 index.html + 复制安全代码：

    node js/tools/sync-public.js --write

4. 验收：

    node js/tools/scan-secrets.js --root .public-export --strict
    node js/tools/verify-public.js
    node js/tools/check-dom.js
    node js/tools/verify-database-panel.js

5. 人工 60 秒：

    - 主菜单 → 图鉴 → 搜索“火球术”；
    - 建 SRD 角色 → 开演示书 → 打一场；
    - 刷新，SRD 数据仍在；
    - 断网，仍能玩。

## 公开 index 的脚本顺序（目标）

    js/data.js（骨架）
    content-packs/srd-2014/engine/core.js
    js/art.js
    js/actions.js
    js/abilities.js
    js/monsters.js
    content-packs/srd-2014/engine/monsters/index.js
    js/srd-index.js
    js/kv-store.js / store.js / ...
    js/books/demos.js
    ...（其余运行时模块）
    js/app.js

不要加载：monsters-5etools-2014.js、js/bestiary/*、items-official.js、spells.js、spells-bg3.js、phb.js、db-extra.js、data-waterdeep.js、scrolls.js。

## 公开树不要带

- dnd参考文件/、worlds/、data/、assets/art|sfx|music|fx、bgm/、logs/、scratch/、memory/、plans/、AGENTS.md；
- docs/市场调研/、内部施工日志；
- 玩家截图、测试账号、真实 API Key、内网 IP、绝对路径。

## R3 · 懒人包（Windows，本地已打包）

- 便携目录：OpenDiceJS.exe（启动器）+ runtime/node.exe + app/ + content-packs/ + data/；
- 本地已验收：启动器起服务 + ping 通过、verify-public 14/0；
- 启动器启动本机服务（含多人房间）并打开游戏页；
- 同一份包房主/客机通用；不需要单独服务器安装；
- 使用说明：房主/客机、局域网、Radmin LAN、防火墙、内容包一致；
- 构建验收：干净 Win10/11 两台机器，A 开房 B 加入，B 再开房 A 加入；
- 单文件 exe 不是首选（体积/工具链/临时解压），详见 docs/LAZY-PACK.md。

## 首次发布

- 孤儿分支，逐项 git add，不用 git add -A；
- 首个提交 + tag v0.1.0-open；
- 不推现有私有历史；
- 发布前跑 scan-secrets --strict 与 verify-public；
- 详见仓库拆分/发布准备（开发者内部文档）或 README 的发布章节。
