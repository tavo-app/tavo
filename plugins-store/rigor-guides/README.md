# 工程纪律（rigor-guides）

Eas-Term 插件：把「agent 老犯同一个错」这件事编译进环境，而不是靠反复提醒。AI 发现一类错误第二次出现时，把它记进这个项目的规则表，按能生效的最高层级（架构 > 类型 > lint/CI > 测试 > 仅文档）升级；面板给用户看这个项目的护栏覆盖到哪了，**不会被 AI 自己弹出来**——只有用户主动打开才看得见。数据范围：project。

## 0.2.0 的核心约束：登记必须同时落一条真能跑的检查

0.1.0 的规则表是**AI 自述**的——AI 说"我已经升级到测试层了"，插件就记下来，没人验证那条测试是否存在、是否跑得通。
A/B 对照实验里这条弱点被实测到了：方法论组交付了一个 `npm test` 直接 `MODULE_NOT_FOUND` 的版本，而提示词里的红线没拦住。

0.2.0 把判据从"AI 说了什么"换成"插件跑了什么"：

- `rigor_log` 除 `docs-only` 外**必须带 `check` 参数**（一条命令）。插件收到后**当场用 `/bin/sh` 跑一遍**（120s 超时、`CI=1`、输出截断 4000 字、detached 进程组，退出时整组 kill）。
- **跑通了才登记**，证据（命令、退出码、耗时、时间戳、真实输出）由插件自己填——这几个字段 AI 写不了。
- **跑不通直接登记失败**，把真实退出码和输出带回去，规则表里一条记录都不留。所以 AI 在 `rigor_log` 返回成功之前不能说"已经登记"。
- 破坏性命令（`rm -rf`、`sudo`、管道进 shell、`npm install`、`git push`…）**连子进程都不起**，当场拒跑。
- 新增 `rigor_recheck`：把登记过的检查全部重跑，报告哪几道红了。接手别人的项目、或久违回到一个项目时先跑它。
- `docs-only` 仍允许无检查，但面板和回执都**如实标红**"没有可执行的检查，拦不住任何东西"。

## 方法论出处

核心机制改编自 Lauren Tan（@poteto）在 *All Code Is Slop (Except Mine)*（AI Engineer Code 2026）演讲里提出的「把纠错编译进环境」方法论，以及她的开源工程 skill 库 [pstack](https://github.com/cursor/plugins/tree/main/pstack)（MIT License）。`encode-the-fix`、`verify-scaffold` 两条指引分别改编自 pstack 的 `/correct`、`/create-verification-skill` + `/maintain-verification-skill`；`core-principles`、`verification-principles`、`idempotent-migration`、`delegation` 四条打包了 pstack 的 24 条工程原则；`architect-first`、`blast-radius` 改编自 pstack 同名 skill。只取了和这条方法论直接相关的部分，不是 pstack 全量移植——pstack 本身是 58+ skill 的完整个人工作流，其中 `/arena`/`/swarm` 多模型并发、`/ketchup` 追更、`poteto-mode` 任务路由等和这条方法论无关，没有搬。

## 为什么这个插件存在：Claude 原生就能装 pstack，Codex / OMP 不能

pstack 已经是 Claude Code 的原生插件（`/plugin marketplace add cursor/plugins`），装一次全局生效。但 Codex、OMP 没有等价的插件/skill 机制——这个插件把方法论里和「确定性约束」「行为验证」直接相关的那部分，通过 Eas-Term 自己的**插件指引**机制重新打包，让接了这个插件的对话，不管用户选的是 Claude、Codex 还是 OMP，都能读到同一份指引。

## 文件

| 文件 | 作用 |
|---|---|
| `plugin.json` | 清单：名字、给 AI 看的说明、8 条指引声明、面板、权限、宿主版本要求 |
| `server.mjs` | 插件进程（stdio JSON-RPC）：`rigor_log` / `rigor_recheck` / `rigor_list` 三个 AI 工具、面板 `panel/state` / `panel/grant`、面板 HTML。**故意没有打开面板的工具**——面板只给用户自己看 |
| `lib/runCheck.mjs` | 实跑检查命令：危险命令黑名单、超时、输出截断、进程组回收。整条约束的支点 |
| `lib/runCheck.test.mjs` | 单测：`node --test lib/runCheck.test.mjs` |
| `lib/rules.mjs` | 规则表读写（SCHEMA=2，数据文件 `rules-v2.json`；原子写、坏文件不覆盖、同类归一化合并、检查红了不收） |
| `lib/rules.test.mjs` | 单测：`node --test lib/rules.test.mjs` |
| `ui/panel.html` | 面板（单文件、内联、中英两套文案）：按强制等级筛选，每条显示它的检查命令 + 最近一次跑通/跑红，标红「仅文档」与已变红的条目 |
| `guides/` | 8 条指引（≤6000 字/条），索引行机制见仓库 `references/guides.md` |

数据文件从 `rules.json` 换成了 `rules-v2.json`（新 schema 开新文件，不就地升版本号）——0.1.0 的装机版本仍能读它自己的 `rules.json`，不会被 0.2.0 写坏。

## 验收记录（2026-11-18）

- `check-plugin.mjs`：0 ✗ / 0 !
- 单测：27/27 通过（12 条 runCheck + 15 条 rules）
- **闸门验收 `scripts/verify-rigor-guides-gate.mjs`：17/17 通过**，脚本自给自足、不依赖任何外部目录（`node scripts/verify-rigor-guides-gate.mjs` 就能跑）。样本现造，但**失败模式是 A/B 实验里实测到的那个**：坏样本把测试入口写成 `node --test test/`（目录形式），本机 Node 当模块路径解析，报 `Cannot find module …/test` / `MODULE_NOT_FOUND` —— 当时方法论组交付的就是这个版本，而写在提示词里的红线没拦住它。好样本只差 `package.json` 里 test 那一行。验的是：坏的登记被拒绝、带回真实失败原因、规则表一条不留；好的登记成功且证据是插件实跑的退出码；再把被保护的测试改坏，`rigor_recheck` 真的变红。末尾四条（⑦）钉的是**这道闸拦不住什么**：撞到 `CHECK_RED` 后换成 `echo ok` 能过闸、命令原文如实留在规则表里、把被保护的代码改坏它照样绿——现状如此，不是 bug；以后真要加空转识别就从那里开始改
- 隔离试装（中英各一次）+ 真机面板截图：面板握手渲染、工具调用后自动刷新、英文界面无残留中文、绿点/红字/「仅文档 N 类（拦不住）」渲染正确
- **效果测评（4 轮真实 opus 对话，2026-11-18）**：报告见 `docs/dogfood/rigor-guides-20261118/effect-report-020.html`。测的是闸门验收绕过的那一环——AI 在真实对话里到底调不调、挑的命令严不严、撞红会不会换条松的。结果：**调了但晚一轮**（第 2 轮查了 `rigor_list` 没登记，第 3 轮才登记，理由是「三处是同一次一起修掉的，不算复发」）；**命令是真护栏**（把三处修复退回 bug 状态 → 退出码 1，还原 → 0，零空命令），而且它自发升到 lint-ci 档、自己写了 `check-token-reads.mjs`、把 lint 串进 `npm test`、登记前还自己做了一次对抗验证；**撞红没有绕**（如实报出套件是红的、认出是外来文件、诊断出断言写错、拒绝偷改、把来源交回用户）。
  **仍未测到：`CHECK_RED` 在真实对话里一次都没被触发**（AI 交的检查第一次就跑通了），这条路径目前只有上面 ⑦ 的脚本验证
- 三端触发评测（9 场景 × index/noindex，花费 $0.297）：Claude 有索引 5/8 该读的读到、Codex 有索引 4/8（无索引 0/8，验证了索引行就是触发器）；**omp 这次没跑完**——凭证复制品被 omp 拒绝认（`No API key found`，疑似绑定了 macOS Keychain，没有深入排查，复制品已删除），omp 的触发率目前**没有验证**，有待层 4（真实对话）或别的方式补
- 后四条指引（`core-principles`/`verification-principles`/`idempotent-migration`/`delegation`）比前四条触发率明显低（n=1，只能看方向）：已知决定是**先按现在的写法定稿，不追加调参**

开发与验收步骤见 eas-plugin-dev skill。
