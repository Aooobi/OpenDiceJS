# assets/ · 本机美术资源（不入公开仓）

> 2026-11-14 · M0 交付物之三（W1-01 的"规范"部分）。
> **这个目录里的图、音、特效一律 gitignore**；只有本 README 与 `manifest.example.json` 入库。
> 许可规则见 [docs/素材许可台账.md](../docs/素材许可台账.md)。

## 1. 目录约定

    assets/
      art/monsters/<SOURCE>/<slug>.token.webp     战斗令牌（方形，优先）
      art/monsters/<SOURCE>/<slug>.webp           立绘（图鉴/调查面板）
      art/covers/<bookId>.webp|svg                书封面
      art/ui/<theme>/<slot>.webp                  界面槽位图（背景/Logo）
      sfx/<category>/<id>.ogg                     音效（dice/hit/crit/door/coin）
      music/<bookId>/<track>.ogg                  书专属曲目（用户上传走 bgm/，别放这）
      fx/<spellId>/clip.webm | sheet.webp + meta.json   法术特效
      manifest.json                               **生成物**（gitingore）
      manifest.example.json                       格式示例（入库）

- `<SOURCE>` = 5eTools 来源代号（`MM` / `VGM` / `MTF` / `WDH` …），未知写 `LOCAL`。
- `<slug>` = **项目内怪物 id**（`adult-red-dragon`），不是英文名——理由见 §5。
- 文件名全小写；空格一律 `-`；中文 id 用 URL 编码。

## 2. manifest.json（生成物）

由 `node js/tools/fetch-art.js` 写；**不要手改**（改了会被下次抓取覆盖）。

```json
{
  "version": 1,
  "generatedAt": "2026-11-14T12:34:56.000Z",
  "base": "assets/",
  "items": {
    "monsterToken:goblin": {
      "src": "art/monsters/MM/goblin.token.webp",
      "w": 512, "h": 512, "bytes": 99378,
      "sha256": "…",
      "source": "5e.kiwee.top",
      "fetchedAt": "2026-11-14T12:34:56.000Z",
      "upstream": { "source": "MM", "name": "Goblin" },
      "license": "WotC-Fan-Content",
      "credit": "D&D 5e · Monster Manual"
    }
  }
}
```

字段口径：

| 字段 | 含义 |
|---|---|
| 键 `kind:id` | `kind` ∈ `monsterToken / monsterArt / bookCover / ui / sfx / fx`；`id` = 运行时 id |
| `src` | 相对 `assets/` 的路径（不含 `assets/` 前缀） |
| `w`/`h` | 像素；抓取时读 webp 头，读不出写 `null`（渲染层用 CSS 保底） |
| `sha256` | 文件哈希；`--verify` 用它查损坏/半份 |
| `upstream` | 上游定位（source + 英文名），换图/换源时用来重抓 |
| `license` | 台账 §2 的层标记；抓取物一律 `WotC-Fan-Content` |

## 3. 同步索引（生成物）

`file://` 直开时**不能 fetch JSON**（CORS/协议限制），而战斗渲染是同步的 ⇒
抓取器在写 manifest 的同时生成一个**同步可用的全局索引**：

```js
OD.ART_INDEX = {
  "monsterToken:goblin": { "p": "assets/art/monsters/MM/goblin.token.webp", "w": 512, "h": 512 }
};
```

落点只有一个：**`assets/art-index.js`**（生成物，已 gitignore）。
`js/art.js` 在第一次缺图时用 `script` 标签把它补载进来（`file://` 下也能载入）；
索引到达后战斗每帧重解析，签名一变就自动换图。公开仓没有 `assets/` ⇒ 这条补载失败，
只回退 emoji，不报错（控制台可能会有一条资源 404，属预期）。

- `p` 是**站点根相对路径**（以 `assets/` 开头），可直接塞进 `<img src>`。
- 体积预算：1 条 ≈ 90 字节，446 只怪 tokens + 立绘 ≈ 80KB，可接受。
- `js/art.js` 只读索引，**不读 manifest.json**（manifest 只给工具/人看）；索引晚到也没关系，
  战斗每帧都会重解析，签名变了自动换图。

## 4. 抓取器用法

```powershell
# 干跑：只打印计划，不发请求、不写盘
node js/tools/fetch-art.js --kinds=token --core --dry-run

# 单只怪（调试命名/回退链）
node js/tools/fetch-art.js --kinds=token,art --ids=goblin

# 当前怪物库全量令牌（446 只；默认并发 3 + 每路 0.45s 间隔 ⇒ 实测约 5 分钟）
node js/tools/fetch-art.js --kinds=token --core

# 调参：--concurrency=1..6（默认 3） / --tries=1..8（单只最多试几个候选，默认 5）
node js/tools/fetch-art.js --kinds=token --core --concurrency=2 --tries=4

# 立绘（图鉴用，体积更大）
node js/tools/fetch-art.js --kinds=art --core

# 校验已抓文件（sha 对不上 / 缺文件会列出来）
node js/tools/fetch-art.js --verify
```

约定：

- **断点续传**：manifest 里有、文件在、sha 对 ⇒ 跳过（`--force` 可强制重抓）。
- **礼貌抓取**：请求间隔默认 450ms，429/5xx 指数退避（1s → 2s → 4s，最多 3 次）。
- **失败不静默**：结束时打印失败清单（id / 试过的 URL 最后一条 / 状态码）。
- **多路径回退**：`<ours.source>/<英文名>` → `<上游 source>/<英文名>` → `MM/<英文名>` → `XMM/<英文名>` → 去标点/换序再试。
- **上游匹配**：精确 id → 归一化 id → 中文名（同 source）→ 前缀/编辑距离 ≤2 模糊匹配
  （`dustmephit`→Dust Mephit、`gelatiouscube`→Gelatinous Cube、`faerie-dragon`→Faerie Dragon (Blue)）。
- **少量别名**（我们与 5eTools 图名确实不同）：`bear`→Brown Bear、`venomous-snake`→Poisonous Snake；
  `familiar-*` 自动去掉前缀试基础生物（Cat/Owl/Rat…）。别名只放**实测存在**的，不要猜。
- 抓到的文件按 sha 去重：同一个 URL 不会重复下载。

## 5. 为什么 manifest 键用项目 id，而不是 `MM/Goblin`

路线图 §3.5 举的例子是 `monster:MM/Goblin`（上游定位）。实现时发现两个问题：

1. **项目 id ≠ 上游 kebab**：446 只怪里有 59 只（`dustmephit`/`zombies`/`half-ogre`…）
   是中文文档生成器另起的 id，和 5eTools 的 `dust-mephit` 对不上；
2. 渲染层拿到的只有项目 id（`OD.findMonster(id)`），没有 `source`。

⇒ 索引键统一用**项目 id**，上游定位放进 `upstream` 字段。这样 `OD.art.resolve('monsterToken', mon.id)`
一步到位，抓取器换源也不影响运行时。**这是对路线图 §3.5 的有意修正**，改动记在这里。

## 6. 回退链（渲染层）

    assets 本地文件  →  （内容包自带，M6）→  emoji 回退

- 默认**不做远程回退**（`opts.remote` 显式开启才试），避免战斗里打 446 个 404。
- 缺图**不报 error**：`OD.art` 只 `console.warn` 一次并计数（`OD.art.stats().missing`）。
- `<img>` 一律带 `width/height`（或 CSS `aspect-ratio`），避免布局跳动。

## 7. 入库红线

- ✅ 入库：`assets/README.md`、`assets/manifest.example.json`、`js/tools/fetch-art.js`、`js/art.js`
- ❌ 不入库：`assets/art/**`、`assets/sfx/**`、`assets/music/**`、`assets/fx/**`、`assets/manifest.json`
- 判断标准只有一条：**这个文件是不是别人的版权物 / 是不是本机生成物**。是 ⇒ 不进 git。
