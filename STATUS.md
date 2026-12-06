# 状态 · R2 公开构建预览（2026-12-06）

> **R2 公开构建已生成**：index.html + data.js 骨架 + SRD engine 可跑（SRD + 3 篇演示）。
> 仍不是最终发行版：Windows 懒人包已打包，双机联机验收/Release 上传待做；非 SRD 内容由玩家本地内容包提供。

## 已在本文件夹

| 内容 | 说明 |
|---|---|
| 源码 | js/ css/ server/ prompts/ workflows/（已剔除非 SRD 内容文件） |
| 公开 index + data.js 骨架 | 已生成；只加载 SRD engine + 3 篇演示 |
| SRD 5.1 engine | 9 种族 / 12 职业 / 12 子职业 / 1 背景 / 327 怪 / 402 物 |
| 内容包运行时 | data/packs 列表/注册/怪物正文懒加载 + 设置入口 |
| SRD 5.1 原始数据 | content-packs/srd-2014/：322 怪 / 302 法 / 479 物，CC-BY-4.0 |
| 自写演示 | content-packs/demo-adventures.json + js/books/demos.js（3 篇 10 章） |
| 素材规范 | assets/README.md + manifest.example.json（不含图片） |
| 文档 | README / CHANGELOG / GOVERNANCE / docs/ARCHITECTURE / docs/CONTENT-PACKS |
| 社区文件 | CONTRIBUTING / SECURITY / CODE_OF_CONDUCT / Issue 模板 / CI |

## 不在本文件夹（以及为什么）

| 缺失 | 原因 |
|---|---|
| js/data.js 的内容表、js/bestiary/*、js/phb.js、js/monsters-5etools-2014.js、js/items-official.js、js/spells.js、js/db-extra.js、js/data-waterdeep.js、js/spells-bg3.js | 非 SRD 正文/数据，不能进公开仓 |
| worlds/、data/、assets/art、bgm/、logs/、memory/ | 玩家数据/抓取素材/内部记忆 |
| 本地完整版内容（3655 怪、112 篇手册、模组） | 由玩家本地内容包提供 |
| 当前私有 git 历史 | 含 260MB 参考正文；公开仓只能从干净首提交开始 |
| 图片/截图 | 现有截图含本机测试数据/模组名；R2 用空配置重新截 |

## 公开构建怎么装配（R2 已做）

index.html 已换成：

1. js/data.js 骨架（规则函数 + 演示，内容表清空）；
2. content-packs/srd-2014/engine/core.js（SRD 种族/职业/子职业/背景/法术/技能/物品）；
3. SRD monsters index + 8 个分块正文；
4. 3 篇演示书。

非 SRD 内容：玩家把内容包放到 data/packs/<id>/（含 pack.json），设置 → 内容包管理 → 刷新。
顺序/白名单见 BUILD.md，导出脚本是 js/tools/sync-public.js。

## 现在可以做的验证

    Start-Process index.html        # 主菜单、图鉴、演示书
    node server/server.js           # 本机/联机服务
    node js/tools/scan-secrets.js   # 0 高危
    node -e "const fs=require('fs'); for (const f of ['README.md','LICENSE','NOTICE','STATUS.md','GOVERNANCE.md']) if(!fs.existsSync(f)) process.exit(1)"

verify-public.js 已做：file:// 打开、SRD 条数、图鉴、演示书；双机联机验收仍待做。

## R3 · 懒人包（本地已打包，待上传）

- Windows 便携 exe：启动器 + runtime/node.exe + app + content-packs + data；
- 同一份包房主/客机通用；服务端包含在内；
- 使用说明含局域网 / Radmin LAN / 防火墙；
- 本地验收：启动器起服务 + ping 通过、公开树 verify-public 14/0；
- 双机联机（A 开房/B 加入、B 开房/A 加入）仍待真机验收；
- 详见 docs/LAZY-PACK.md。

## 结论

- 本文件夹 = **可审计的预发布源码快照**；
- 不是 release，不要打 tag、不要宣传“下载即玩”；
- 完成 R1/R2 后，再按公开发布清单做首次提交与 GitHub 发布。
