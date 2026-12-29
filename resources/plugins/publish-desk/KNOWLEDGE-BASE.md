# 自媒体助手 · 知识库与数据说明 / Knowledge base and data guide

中文在前，English below.

## 中文

### 先说结论
- **知识库是可选的。**不连接任何文件夹，自媒体助手的全部功能（发布卡片、选题、热点、洞察、词库）照常使用。
- 连接知识库只是让 AI 能读到你**已有**的笔记（选题池、排期、画像等），并能一键导入候选选题。
- 插件对知识库**只读**，不会写入、不会上传里面的任何内容。

### 第一次使用，三条路
1. **自己新建**：「选题」页点「新建选题」。
2. **让 AI 提**：空状态里点「让 AI 提几个选题」，AI 提的选题都会先进「待你拍板」，采纳由你决定。
3. **连接知识库**：第一次打开「选题」页顶部会有一张引导卡，点「选一个知识库…」，在设置里直接选你**已在软件里注册过**的知识库（只读，选完会再让你确认一次）；连上后卡片会告诉你认出了哪些文件。点「先不用」可跳过，之后在「⋯ → 知识库」里随时再连或「重新看引导」。也可以在「插件」抽屉的设置里选一个别的笔记文件夹。

### 资料页
- 「资料 → 全部资料」把选题与洞察放在同一列表，按更新时间排序；搜索同时匹配标题和摘要。
- 点选题可展开详情；点洞察可打开完整正文。热点、报告模板和账号数据仍从对应分段进入，互不影响。

### 插件怎么认你的文件夹
不要求固定结构。插件会按常见名字自动认：

| 角色 | 认的名字（中英文，大小写不敏感） |
|---|---|
| 选题池 | `选题池.md`、`topic-pool.md`、`ideas.md`、`backlog.md`、`topics.md`……（根目录或下两级目录里） |
| 排期 | `本周排期.md`、`排期.md`、`schedule.md`、`calendar.md` |
| 画像 | `PROFILE.md`、`profile.md`、`画像.md`、`persona.md`；结构化的 `profile.json` |
| 候选 | 目录 `data/topics`、`topics`、`candidates`、`选题`、`候选`，或任何含 `*候选*.json` / `*candidates*.json` 的目录 |
| 指标 | 目录 `data/metrics`、`metrics`、`指标` 里的 `.json` |
| 内容工作区 | 目录 `运营/内容`、`content`、`contents`、`内容`、`works` 下的子文件夹 |

认不出的角色会显示「没找到」，AI 仍然可以用 `read` / `search` 读取和搜索整个文件夹（只认 `.md` / `.json` / `.txt`，单文件 ≤1MB，跳过隐藏文件和疑似凭证文件）。

### 想精确指定？放一个 `assistant.config.json`
放在知识库**根目录**，只写你想覆盖的，没写的仍自动识别：

```json
{
  "schema": 1,
  "pool": "notes/ideas.md",
  "schedule": "weekly/plan.md",
  "profile": "about/profile.md",
  "profileJson": "profile.json",
  "candidates": { "dir": "drafts", "match": "*.cand.json" },
  "metrics": { "dir": "stats" },
  "workspaces": { "dir": "projects" }
}
```
- 路径都是知识库内的相对路径，用 `/` 分隔；不能含 `..`，不能是绝对路径。
- `match` 是简单通配（`*` 任意字符，`?` 一个字符）。
- 写错了不会报错：插件退回自动识别，并在「⋯ → 知识库」页和 AI 的 `desk_kb map` 里说明原因。

### 候选选题文件格式（一键导入用）
放在候选目录里的 JSON，只需要有标题，其余都是可选的，字段名也比较宽松：

```json
{
  "week": "2026-W41",
  "candidates": [
    { "id": "T1", "title": "我给自己造了个工作台", "type": "思考", "hook": "画布全景一镜拉开", "angle": "为什么造它", "est_minutes": 45 },
    { "title": "只有标题也行" }
  ]
}
```
- 数组放在 `candidates`、`topics` 或 `items` 里，或者整个文件就是一个数组。
- 标题字段认 `title` / `name` / `topic` / `标题`；分类认 `type` / `line` / `track` / `category`；预估分钟认 `est_minutes` / `estMinutes` / `minutes`。
- 文件名里有 `2026-W41` 这样的周编号就按周分组：默认导入最新一周的全部文件，也可以指定某一周或某一个文件。同一周有多个文件（比如系列候选）会一起导入。
- 导入的候选全部进「待你拍板」，重复导入不会重复创建。

### 数据放在哪里、怎么备份
- 选题、热点、洞察、词库、发布批次默认存在应用的插件数据目录里（`publish-desk` 下的几个 JSON 文件），不在你的知识库里。
- 想备份或换电脑：在「插件」抽屉里给自媒体助手选一个**导出文件夹**（读写），然后「⋯ → 备份与导出」。会在里面新建 `自媒体助手-导出-<日期时间>` 子文件夹：`assistant-export.json`（可再导入）、`topics.md`、`hot.md`、`insights/*.md`。
- 导入只合并：不覆盖、不删除已有数据；每条数据都会重新走一遍和 AI 写入相同的检查。

### 把成果存成文件（只新建，不改你已有的文件）
同一个「导出文件夹」还能让你把单项成果存成普通的 Markdown 文件，写进它里面的 `自媒体助手` 子文件夹：

| 在哪里点 | 写出的文件 |
|---|---|
| 洞察阅读页「保存为文件」 | `自媒体助手/洞察/<日期>-<标题>.md` |
| 发布页已发卡片 ⋯ →「归档为文件」 | `自媒体助手/已发作品/<日期>-<平台>-<标题>.md`（有账号数据时附上） |
| 选题页「导出选题」 | `自媒体助手/选题/<时间>-选题.md`（当前全部选题，按状态分组） |
| 数据页「导出这一周」 | `自媒体助手/账号数据/<周编号>.md`（含北极星、漏斗、作品和 AI 的复盘） |

- **只新建文件**：重名自动加序号（`-2`、`-3`…），**绝不覆盖、不修改**你已有的文件；`自媒体助手` 或其中的类别文件夹如果是软链接就拒绝写入。
- **全部由你点击触发**，AI 的工具里没有写文件的动作；没设置导出文件夹时这些按钮不出现。
- **想让 AI 以后能搜到它们**：把导出文件夹选成知识库里的一个子文件夹（比如 `<知识库>/自媒体助手-产出`），写出的文件就在知识库里了，`desk_kb search` 能找到。
- 想让你的其他流程读取采纳的选题或周数据：让它们读 `自媒体助手/选题`、`自媒体助手/账号数据` 里的新文件，而不是让插件去改你的 `选题池.md` 或周指标 JSON。

### 杂乱资料怎么办：自由整理
把一堆杂乱的资料（笔记、评论摘录、访谈记录……）交给 AI，让它整理成一份笔记存起来：AI 用 `desk_insight` 存成 **`note`（自由整理）** 类型——只要标题和正文，**不要求任何章节**。脱敏照旧（不能有 `@昵称`、作者主页链接、头像或图片）。想要结构化时再用下面的内置类型或你自己的模板。

### 洞察报告的类型和章节名（中英文都认）
| 类型 | 必备章节 |
|---|---|
| 风向 `trend` | 扫描范围 / Scan scope · 风向簇 / Trend clusters · 来源覆盖 / Source coverage · 重点证据 / Key evidence · 证据边界与已排除内容 / Evidence boundaries and exclusions |
| 选题 `topic` | 样本概览 / Sample overview · 一页结论 / One-page conclusion · 评论区需求地图 / Comment demand map · 跨平台差异 / Cross-platform differences · 脱敏证据摘录 / Redacted evidence excerpts · 证据边界与已排除内容 / Evidence boundaries and exclusions |

用 `##` 二级标题。报告里不能有 `@昵称`、作者主页链接、头像或图片。AI 存之前可以用 `desk_insight` 的 `kinds` 动作看每种类型的必备章节。

### 账号数据与复盘
插件**不联网、不碰你的登录态**。账号数据的来源是你在各平台创作者中心**官方导出**的文件（xlsx / csv / 截图里抄下的数字都行）：把文件放进知识库，或直接发给 AI，让 AI 整理成「周快照」，再用 `desk_metrics` 导入。面板入口：「⋯ → 账号数据」（第一次导入后，「资料」里出现「数据」这一段）。

一份周快照长这样（只有 `week` 必填，其余都是可选的）：

```json
{
  "week": "2026-W31",
  "headline": { "label": "净涨粉", "value": 218, "prev": 164 },
  "stages": [
    { "key": "S1", "label": "分发", "value": 8400, "target": 6000 },
    { "key": "S2", "label": "进入", "value": 6.1, "target": 8, "unit": "%" },
    { "key": "S5", "label": "到访", "value": null, "target": 3 }
  ],
  "guardrails": [{ "key": "save_rate", "label": "收藏率", "value": 9.2, "unit": "%" }],
  "posts": [
    { "title": "草图3步变电商主图", "url": "https://…/帖子链接", "metrics": { "views": 5200, "saves": 480, "follows": 132 }, "verdict": "爆款" }
  ],
  "diagnosis": "S2 点击率未达基线，问题在封面。",
  "nextActions": ["只改封面，标题不动"]
}
```
- **缺失写 `null`，不要写 0**：面板显示「—」，趋势线在缺的周断开。
- **质量门禁**：周格式 `2026-W31`；所有数字必须有限且非负；漏斗 / 护栏的 `key` 不能重复；漏斗最多 8 段、护栏最多 8 个、作品最多 50 条；文字不含 `@昵称`、作品链接不能是作者主页；整份 ≤1MB。**任何一条不过，整份拒绝**，原来的数据原样保留，AI 会被告知哪里错。
- **同一周再导入 = 整份替换**；你在面板里确认过的「帖子 ↔ 选题」关联会按链接或标题带回来。默认保留最近 26 周。
- **回填**：作品的 `url` 与某张**已发卡片**记的帖子链接完全一致（忽略 `#片段` 和末尾斜杠）时自动关联到那张卡片，并在发布页卡片展开后显示一行「数据」；该卡片所在批次只挂着一个选题时，也自动关联到那个选题。其余由你在面板里点「关联到选题…」确认——AI 不能替你关联，也不能删除数据。
- **复盘**：`desk_review`（只读）按周返回北极星变化、漏斗各段对目标的状态（达标 / 未达标 / 无数据 / 无目标）、近几周趋势和作品比率；按选题返回各选题带来的播放 / 收藏 / 关注。插件只摆数，不下结论；诊断文字由 AI 写好后用 `desk_metrics` 的 `note` 存回那一周，面板的「AI 复盘」读到它。
- **漏斗各段叫什么由你定**：下面是一种常见的六段（分发 → 进入 → 留存 → 互动 → 到访 → 转粉），你的账号用别的划分，就在 `label` 里写你自己的。

| key | 建议标签 | 问的问题 |
|---|---|---|
| S1 | 分发 | 系统给不给量（播放 / 曝光） |
| S2 | 进入 | 看到的人愿不愿意点、留（点击率 / 前 5 秒留存） |
| S3 | 留存 | 进来的人看不看完（完播 / 阅读时长） |
| S4 | 互动 | 看完的人有没有反应（赞 / 藏 / 评 / 转） |
| S5 | 到访 | 有反应的人点不点头像（主页访问率） |
| S6 | 转粉 | 进主页的人关不关注（关注转化） |

给 AI 的指令（面板引导页里有一键放进对话输入框的版本）：*请读取我知识库里最新的账号数据导出文件，按 desk_metrics 的格式整理成一份周快照并导入；缺的数字用 null，不要补 0；漏斗各段请带上标签；整理好后用 desk_review 看一遍，再把你的复盘文字用 desk_metrics note 存回去。*

### 预设热点关注方向
热点要进「今日必看」，必须命中你关注的方向。内置了五个通用方向；想用自己的，可以在面板里改（「⋯ → 热点关注域」），也可以**预设在知识库里**（跟着你的资料走，换电脑不用重设）：

```json
{
  "schema": 1,
  "hotDomains": [
    { "name": "AI 技术资讯", "nameEn": "AI tech news", "keywords": ["AI", "大模型", "LLM", "Claude"] },
    { "name": "设计审美", "nameEn": "Design & aesthetics", "keywords": ["设计", "审美", "design"] }
  ]
}
```
- 1–8 个方向；名字 ≤24 个字符；每个方向最多 12 个关键词、每个 ≤30 个字符；`nameEn` 可选（英文界面显示）。
- **优先级：你在面板里保存过的 > 知识库里的预设 > 内置默认**。面板里点「恢复默认」会回到知识库里的预设。
- 关键词匹配标题和摘要，不区分大小写：中文关键词按子串匹配；纯英文关键词要求出现在词首（`ai` 命中 `AI`、`AIGC`，不会命中 `maintain`）。

### 自定义报告模板
在知识库根目录的 `assistant.config.json` 里加 `insightTemplates`，就多出你自己的报告类型：

```json
{
  "schema": 1,
  "insightTemplates": [
    {
      "id": "competitor",
      "label": "竞品分析",
      "labelEn": "Competitor review",
      "sections": ["对象", { "name": "优势", "nameEn": "Strengths" }, "短板"],
      "key": "优势"
    }
  ]
}
```
- `id`：小写字母开头的 2–24 位字母 / 数字 / 连字符，不能叫 `trend`、`topic`、`note`。
- `sections`：1–10 节，每节写成文字，或 `{ "name": 中文名, "nameEn": 英文名 }`（中英文名都认）。
- `key`：面板里默认展开的那一节，不写就是第一节。
- 最多 8 个模板；写错的条目会被忽略，原因显示在「⋯ → 知识库」页和 `desk_kb map` 里，不影响其他模板。
- 模板被删掉后，已存的报告仍然能看，只是不能再存这个类型的新报告。

---

## English

### In short
- **A knowledge base is optional.** Without connecting any folder, every feature (publishing cards, topics, hot topics, insights, banned-word list) works.
- Connecting one only lets the AI read the notes you **already have** (topic pool, schedule, profile…) and import candidate topics in one click.
- The plugin treats it as **read-only**: it never writes to it and never uploads anything from it.

### First use: three ways in
1. **Create one yourself**: on the Topics tab, click “New topic”.
2. **Ask the AI**: in the empty state, click “Ask the AI for a few topics”. Everything the AI proposes goes into “Awaiting your call”; adopting is your decision.
3. **Connect a knowledge base**: the first time you open the Topics page a guide card appears at the top. Click “Choose a knowledge base…” and pick one you have **already registered in the app** (read-only; you confirm once more after choosing). Once connected, the card shows which files were recognised. “Not now” skips it; connect later or “Show the guide again” from “⋯ → Knowledge base”. You can also pick any other notes folder from the plugin settings in the Plugins drawer.

### Materials
- **Materials → All materials** combines topics and insights in one list, sorted by update time. Search matches both titles and summaries.
- Select a topic to expand its details, or an insight to read the full body. Hot topics, report templates, and account metrics remain available in their own sections.

### How the plugin finds things
No fixed structure is required. Common names are recognised automatically (Chinese or English, case-insensitive):

| Role | Names it looks for |
|---|---|
| Topic pool | `topic-pool.md`, `ideas.md`, `backlog.md`, `topics.md`, `选题池.md`… (in the root or up to two levels down) |
| Schedule | `schedule.md`, `calendar.md`, `本周排期.md`, `排期.md` |
| Profile | `profile.md`, `PROFILE.md`, `persona.md`, `画像.md`; structured `profile.json` |
| Candidates | folders `data/topics`, `topics`, `candidates`, or any folder holding `*candidates*.json` / `*候选*.json` |
| Metrics | `.json` files in `data/metrics`, `metrics`, `指标` |
| Content workspaces | subfolders of `content`, `contents`, `works`, `运营/内容`, `内容` |

Roles it cannot find show “Not found”, and the AI can still `read` / `search` the whole folder (only `.md` / `.json` / `.txt`, ≤1 MB per file, hidden and credential-looking files skipped).

### Want exact control? Add `assistant.config.json`
Put it in the **root** of the knowledge base. List only what you want to override; the rest is still auto-detected. See the JSON example above — paths are relative to the knowledge base, `/`-separated, no `..`, not absolute. `match` is a simple glob (`*`, `?`). If the file is wrong, nothing fails: the plugin falls back to auto-detection and explains why on the “⋯ → Knowledge base” page and in `desk_kb map`.

### Candidate topic files (for one-click import)
JSON in the candidates folder. Only a title is required; everything else is optional and field names are forgiving. See the example above.
- The array can be under `candidates`, `topics` or `items`, or the whole file can be an array.
- Title: `title` / `name` / `topic` / `标题`. Category: `type` / `line` / `track` / `category`. Minutes: `est_minutes` / `estMinutes` / `minutes`.
- A week number like `2026-W41` in the file name groups files by week: by default the latest week’s files are all imported, or you can pick a week or one file. Several files for the same week (for example series candidates) are imported together.
- Imported candidates all land in “Awaiting your call”; importing twice does not create duplicates.

### Where your data lives, and backups
- Topics, hot topics, insights, the banned-word list and publishing batches are stored in the plugin’s app data folder by default — not in your knowledge base.
- To back up or move computers: choose an **export folder** (read-write) for Social Media Assistant in the Plugins drawer, then use “⋯ → Backup & export”. It creates an `自媒体助手-导出-<date-time>` subfolder containing `assistant-export.json` (re-importable), `topics.md`, `hot.md` and `insights/*.md`.
- Importing only merges: nothing is overwritten or deleted, and every item goes through the same checks as AI writes.

### Save results as files (new files only, never touching yours)
The same export folder also lets you save individual results as plain Markdown files in a `自媒体助手` subfolder:

| Where you click | File written |
|---|---|
| Insight reader → “Save as file” | `自媒体助手/洞察/<date>-<title>.md` |
| Published card on the Publish page → ⋯ → “Archive as file” | `自媒体助手/已发作品/<date>-<platform>-<title>.md` (with account data if there is any) |
| Topics page → “Export topics” | `自媒体助手/选题/<time>-选题.md` (all current topics grouped by status) |
| Data page → “Export this week” | `自媒体助手/账号数据/<week>.md` (north star, funnel, posts and the AI's review) |

- **New files only**: name clashes get a number (`-2`, `-3`…); your existing files are **never overwritten or modified**; if `自媒体助手` or a category folder inside it is a symlink, writing is refused.
- **Everything is triggered by your click**; the AI's tools have no file-writing action; the buttons do not appear until an export folder is set.
- **To let the AI find them later**: pick a subfolder of your knowledge base as the export folder (for example `<knowledge base>/social-output`); the files then live in the knowledge base and `desk_kb search` finds them.
- To let your other workflows read adopted topics or weekly data, have them read the new files under `自媒体助手/选题` and `自媒体助手/账号数据`, rather than letting the plugin edit your `选题池.md` or weekly metrics JSON.

### Messy material? Use “Notes”
Hand a pile of messy material (notes, comment excerpts, interview transcripts…) to the AI and let it organise it into a note: it saves it with `desk_insight` as kind **`note`** — only a title and a body, **no required sections**. Redaction still applies (no `@handles`, author profile links, avatars or images). Use the built-in structured types or your own templates when you want structure.

### Insight report types and headings (Chinese or English)
See the table above. Use `##` level-2 headings. Reports must not contain `@handles`, author profile links, avatars or images. Before saving, the AI can call `desk_insight` with `action: "kinds"` to see each type's required sections.

### Account data and review
The plugin **makes no network requests and never touches your login**. Account data comes from the files you **export officially** from each platform's creator center (xlsx / csv / numbers copied from a screenshot all work): put the file in your knowledge base or hand it to the AI, let it organise it into a “weekly snapshot”, and import it with `desk_metrics`. In the panel: “⋯ → Account data” (after the first import a “Data” segment appears under Library).

A weekly snapshot (only `week` is required; everything else is optional) — see the JSON example above.
- **Write `null` for missing numbers, never 0**: the panel shows “—” and the trend line breaks at missing weeks.
- **Quality gate**: week format `2026-W31`; every number finite and non-negative; funnel / guardrail `key`s unique; at most 8 funnel stages, 8 guardrails, 50 posts; no `@handles` in text, post links must not be author profiles; ≤1 MB. **If any check fails the whole snapshot is rejected**, existing data stays untouched, and the AI is told what is wrong.
- **Importing the same week again replaces the whole snapshot**; post ↔ topic links you confirmed in the panel are carried over by link or title. The last 26 weeks are kept.
- **Backfill**: when a post's `url` exactly matches the link recorded on a **published card** (ignoring `#fragments` and a trailing slash), it links to that card automatically and an expanded published card shows a “Data” line; if the card's batch has exactly one topic attached, it links to that topic too. Anything else you confirm in the panel with “Link to a topic…” — the AI can neither link for you nor delete data.
- **Review**: `desk_review` (read-only) returns, by week, the north-star change, each funnel stage against its target (on target / below / no data / no target), the recent trend and post ratios; by topic, the views / saves / follows each topic brought. The plugin only lays out numbers and draws no conclusions; the AI writes the diagnosis and stores it with `desk_metrics` `note`, which the panel's “AI review” then shows.
- **You decide what the funnel stages are called**: the six-stage table above is a common split (distribution → entry → retention → engagement → visit → follow); use your own labels if your account splits it differently.

Instruction for the AI (the panel's guide page has a one-click version that puts it in the chat input): *Read the latest account-data export in my knowledge base, organise it into a weekly snapshot in the desk_metrics format and import it; use null for missing numbers, never 0; label each funnel stage; then look at it with desk_review and store your review text back with desk_metrics note.*

### Preset hot-topic focus areas
A hot topic can only reach “Must read today” by hitting your focus areas. Five general ones are built in; use your own by editing them in the panel (“⋯ → Hot-topic focus areas”), or **preset them in the knowledge base** so they travel with your material:

```json
{
  "schema": 1,
  "hotDomains": [
    { "name": "AI 技术资讯", "nameEn": "AI tech news", "keywords": ["AI", "大模型", "LLM", "Claude"] },
    { "name": "设计审美", "nameEn": "Design & aesthetics", "keywords": ["设计", "审美", "design"] }
  ]
}
```
- 1–8 areas; name ≤24 characters; at most 12 keywords each, ≤30 characters each; `nameEn` is optional (shown in the English UI).
- **Priority: what you saved in the panel > the knowledge-base preset > built-in defaults.** “Restore defaults” in the panel returns to the knowledge-base preset.
- Keywords match the title and summary, case-insensitively: Chinese keywords match as substrings; pure-ASCII keywords must start at a word boundary (`ai` matches `AI`, `AIGC`, but not `maintain`).

### Custom report templates
Add `insightTemplates` to `assistant.config.json` in the knowledge-base root to get your own report types — see the JSON example above.
- `id`: 2–24 characters, lowercase letter first, then letters / digits / hyphens; it cannot be `trend`, `topic` or `note`.
- `sections`: 1–10 sections, each a string or `{ "name": Chinese name, "nameEn": English name }` (either name is accepted).
- `key`: the section expanded by default in the panel; the first section if omitted.
- At most 8 templates; invalid entries are ignored and the reason is shown on the “⋯ → Knowledge base” page and in `desk_kb map`, without affecting other templates.
- If a template is removed, reports already saved stay readable; you just cannot save new ones of that type.
