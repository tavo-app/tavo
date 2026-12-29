# skillLibrary —— 改这里之前先看这张表

Skill 管理面板的主进程侧。设计文档：`docs/superpowers/specs/2026-08-14-skill管理面板-design.md`。

## 文件怎么分

| 文件 | 管什么 |
|---|---|
| `index.ts` | 全部 `skillLibrary:*` IPC：列目录、复制、禁用、改 SKILL.md、手动分类、地图位置；`planSkillFile` + `replaceFile` 是写 SKILL.md 的唯一一条路 |
| `category.ts` | 分类的读取清洗、分组、改名规则 |
| `conflictIpc.ts` | `skillConflicts:*`：读状态、让 AI 写分工、应用、撤销、让 AI 真选一次 |
| `conflictAi.ts` | 提示词与回复校验（模型只能「往描述末尾加一句」，不合格就不收） |
| `conflicts.ts` | 冲突记录的清洗、写描述（先全部算好再写，失败回退）、撤销 |
| `pluginSkills.ts` | 只读扫 Claude Code 插件自带的 skill，参与冲突比较；**绝不写插件目录** |
| `shared/skillConflict.ts` | 冲突估算与「试一句话」（纯函数，渲染层也用） |
| `shared/skillPlacement.ts` | skill 在地图上的位置（自动归类 + 用户改过的） |

2026-12-21 起**没有给 agent 的分类工具了**（`skill_list` / `skill_categorize` 与 `skill-organizer` 已删）：
分类只影响用户自己怎么看，不影响 AI 用哪个 skill，由用户手动管。旧配置里的 `categoryLocks` 不再读写。

## 数据落在哪

`<userData>/skills.json`：

| 字段 | 是什么 | 谁写 |
|---|---|---|
| `customDirs` | 用户自己加的 skill 目录 | 面板的「添加自定义目录…」 |
| `categories` | `Record<skill 绝对路径, 分类名>`，**扁平一层、单分类** | 面板（拖拽 / 菜单 / 多选） |
| `categoryNames` | 用户自建的分类名（含空分类）。没有它，新建的分类建完就消失 | 面板「新建分类」 |
| `disabled` | 被临时禁用的 skill 绝对路径数组 | 面板右键「禁用」 |
| `exposeByDefault` | 「AI 自动发现」全局开关，缺省 true（2026-09-30） | 面板顶部开关 |
| `exposure` | `Record<skill 绝对路径, 'on'\|'off'>`，单个 skill 的例外；与全局相同的值不存 | 面板右键「关掉/打开 AI 自动发现」 |
| `domains` | `Record<skill 绝对路径, 子域 id>`，用户在地图上改过位置的 | 地图页右键「换个位置」 |

> **「AI 自动发现」不动文件、不改 CLI 配置**：起会话时 `agentChat/session.ts` 调 `exposure.ts` 的
> `hiddenSkillsFor` 算隐藏名单，Claude 拼进 `--settings` 的 `skillOverrides`（按名字，`user-invocable-only`），
> Codex 拼进 `-c skills.config`（按 SKILL.md 路径，`enabled=false`）。判定只有一份：`shared/skillExposure.ts`
> （面板标签、`/` 菜单标记、起会话名单三处共用）。豁免 `eas-term` / `eas-wiki`。设计与探针：
> `docs/superpowers/specs/2026-09-30-skill-exposure-toggle-design.md`，验收：`scripts/verify-skill-exposure.mjs`。

`saveConfig` 是 **patch 语义**（只覆盖传入的字段）。这些字段共用一份文件，
改其中一个绝不能把别的冲掉。

`<userData>/skillConflicts.json`：冲突处理记录 `{records}`。一条记录 = 一次操作（只留这个 / 不用管 / 采用 AI 的分工），
撤销靠它；`ai` 记录里存着改之前和之后的 frontmatter 原文，所以能逐字还原。

**skill 的唯一 id 就是它的目录绝对路径**，没有别的 id 字段。

## 碰用户硬盘的边界

细节和论证在 `index.ts` 与 `write.ts` 的文件头，这里只给结论：

- **读**（列目录 / 读 SKILL.md）：不过 fsGuard，理由在 `index.ts` 文件头。
- **写用户的 skill 目录**（`copySkill` / `writeFile` / `updateMeta`）：走本模块自己的、**比 fsGuard 更窄**的
  边界——只能写「已登记的 skill 目录」和「已注册项目的 `<项目>/.claude/skills`」，
  且落点必须在那些根之内的 skill 子目录里。**不改 fsGuard，也不绕过它。**
- **只写 app 自己配置**（目录列表 / 分类 / 禁用）：全部落在 `<userData>/skills.json`，
  一个字节都不碰用户的 skill 文件。禁用与分类刻意走这条路
  （design 文档 §六 第 1 条 / §四）。

## 设计决定

1. 禁用只写清单，不动文件。代价（CLI 仍会加载它）已知并接受，但**面板上要写出来**。
2. 复制遇到重名 → **拒绝**并说明，不覆盖、不自动改名。
3. 分类扁平一层，不可嵌套。
4. 冲突处理：AI 只写草稿，用户点「采用」才写进 SKILL.md；每一步都能撤销。
