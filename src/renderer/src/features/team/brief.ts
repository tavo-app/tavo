// 派活时送给每个 agent 的首条消息。
//
// **跨进程的团队没有入职这回事** —— 每个 agent 是一个全新的 CLI 进程，
// 它对「自己是谁、东西写哪、卡住了怎么办」一无所知，而我们只有这一次机会告诉它：
// 之后就没有 SendMessage 能补充了（那是 CCteam 那种同进程架构才有的通道）。
// 所以这条消息要一次把工作约定说完。
//
// 内容参考 CCteam-creator 的 onboarding 模板，但只搬得动的那部分：
// 它那套「收到任务先确认」「完成汇报发 SendMessage」「有疑问问 team-lead」
// 全部依赖双向消息通道，我们没有。对应改成落盘 —— 疑问写进 findings 的 BLOCKED 段，
// 结论写进 findings，主 agent 收活时一起读。
//
// 抽成纯函数是为了能测：这段文字里有几处**必须和代码保持一致**的约定
// （产出路径要用它自己的 role、「不能再派活」要和 mcpHandler 里那道硬拦对得上），
// 内联在字符串拼接里没人守得住。

import { DELIVER_SUMMARY_MAX, type UpstreamWork } from '../../../../shared/teamProtocol.ts'
import { cleanPath, quoted } from '../../../../shared/taskQuote.ts'

export interface BriefInput {
  role: string
  /** 这个 agent 跑在一棵独立工作树里（按角色卡建的，或派活参数要的小组工作树，判定见 shared/teamPlacement.ts）。
   *  **必须在简报里说**：它的 cwd 已经被指到那儿了，但它并不知道自己在隔离环境里，
   *  也就不知道「我的改动碰不到主工作区」「别去切分支」。
   *
   *  `mainRoot` 是主工作区的绝对路径 —— **结论最后落在那里**（由宿主代存，
   *  理由见下面产出那一段的注释）。 */
  worktree?: { relPath: string; branch: string; mainRoot: string }
  /** 这一批要达成什么 —— 让 agent 知道自己这块在整体里的位置 */
  goal: string
  /** 派给它的具体任务 */
  task: string
  /** 套的角色卡不许改文件（caps.write === false，如 scout / inspector）。它写不了 findings.md ——
   *  2026-10-20 真机验收撞到：照 team_spawn 说明给调研成员套 scout，两人都交不了活。
   *  这时简报改成「结论完整写在最后一条回复里，宿主替你存」（主进程 session.ts 在这一轮结束时代存） */
  readOnly?: boolean
  /** 验收标准（P2）：上级验收时对照的那几条，写进简报让成员交付时自检 */
  accept?: string
  /** 走上下游协议（P2，有发起会话的派活都走）：简报教它用 team_report 接单 / 交付 / 求助 / 报失败。
   *  终端里调的 team_spawn 没有上级，不走 */
  protocol?: boolean
  /** 它能往下派的岗位（角色卡 id，P2b）。只有第一层、角色卡写了 delegates 的成员才有；没有 = 不能再派活 */
  delegates?: string[]
  /** 它接的是谁的活（等别人验收后才开工的、按角色卡接力的）。上游多半改在自己那棵工作树里、还没合 ——
   *  不说清楚，复核的人会去项目目录看一份没改过的代码，然后说「没看到改动」 */
  upstream?: UpstreamWork[]
}

/** 「你接的是谁的活」这一段。`mainRoot` 有值 = 接手的人自己也在独立工作树里：相对路径从它那里打不开，给绝对路径。
 *  摘要和路径是上游那位成员写的，只能出现在「」和反引号里 —— 简报里别的字都算宿主说的 */
function upstreamLines(works: UpstreamWork[], mainRoot: string | undefined): string[] {
  if (!works.length) return []
  const at = (w: UpstreamWork): string => (mainRoot ? JSON.stringify(`${mainRoot}/${w.worktree}`) : w.worktree!)
  const trees = works.filter((w) => w.worktree)
  return [
    ``,
    `## 你接的是谁的活`,
    ``,
    ...works.flatMap((w) => [
      `- \`${w.role}\` 已经交付、上级验收过：${quoted(w.summary, DELIVER_SUMMARY_MAX) || '（没写摘要，读它的结论）'}`,
      ...(w.paths.length ? [`  产物：${w.paths.map((p) => `\`${cleanPath(p)}\``).join('、')}`] : []),
      ...(w.worktree
        ? [
            `  **改动还没合进主工作区**，在 \`${w.worktree}\`${w.branch ? `（分支 \`${w.branch}\`）` : ''}。没提交的看 \`git -C ${at(w)} diff\``,
            `  （新加的文件先用 \`git -C ${at(w)} status --short\` 找），提交过的看 \`git -C ${at(w)} log --oneline -5\`。`
          ]
        : [])
    ]),
    ...(trees.length ? [``, `要跑检查就进那棵树跑 —— 主工作区里没有这份改动，在那儿跑等于没测。**别改那棵树里的文件**：`, `发现问题写进你的结论，由上级退回给原来的人改。`] : [])
  ]
}

/**
 * 组一条派活简报。
 *
 * 排序是有讲究的：**任务放在最前面**，纪律在后。反过来写的话，一段长约定会把
 * 真正要做的事挤到注意力之外 —— 这跟 CCteam 那条「目标要出现在文档末尾才进得了
 * 注意力窗口」是同一个现象的两面：首条消息里，开头和结尾都是强位置，中间最弱。
 * 所以任务在开头，最硬的两条约束在结尾。
 */
export function briefFor({ role, goal, task, worktree, readOnly, accept, protocol, delegates, upstream }: BriefInput): string {
  // **产出永远落在主工作区，改动才留在工作树。**
  //
  // 隔离的 agent cwd 在工作树里，它写 `.plans/` 就写进了工作树 —— 而那棵树是会被删的
  // （改动本身在分支上还在，findings 就跟着没了），主 agent 去主工作区收活也找不到。
  // 2026-08-19 真机验证撞到：wt-probe 的 findings 落在 `.worktrees/…/.plans/` 里，
  // `teamFindings` 查主工作区，E-13 的产出检查对隔离角色整个失效。
  //
  // 所以隔离时给绝对路径。产出（给人和主 agent 读的结论）和改动（代码）分离，
  // 各自去它该去的地方。
  //
  // **隔离的成员不自己写那份结论，由宿主代存**（2026-11-25）。原来让它自己往主工作区的绝对路径写，
  // 真实 Codex 实测写不进去：沙箱只放行当前目录（它那棵树），`.plans/` 连目录都建不出来，树里也没落文件，
  // 结论只留在最后一条回复里。只读成员早就走「结论写在最后一条回复、宿主代存」这条路
  // （main/agentChat/readOnlyFindings.ts），这里把它扩到所有隔离的成员 —— 三家 CLI 一个规矩，
  // 隔离的成员从此不需要往自己目录外面写任何东西。
  const dir = worktree ? `${worktree.mainRoot}/.plans/${role}/` : `.plans/${role}/`
  /** 结论由宿主代存：只读成员（写不了文件）或隔离成员（主工作区写不进去）。这类成员的简报里一个要它落盘的文件都不提 */
  const hostSaves = !!readOnly || !!worktree
  const wt = worktree
    ? [
        '',
        '## 你在一棵独立的工作树里',
        '',
        `当前目录是 \`${worktree.relPath}\`，分支 \`${worktree.branch}\` —— 这棵树给你一个人用。`,
        '',
        '- **放心改。** 你的改动碰不到主工作区，也不会跟同批其他人打架 ——',
        '  几个人同时写一个仓库是**静默覆盖**：他读了、你也读了，他写回去、你也写回去，',
        '  他那份就没了，而且谁都收不到报错',
        '- **别切分支、别 rebase、别去动别人的工作树。** 你只管在这棵树上把活干完',
        '- **改完不用合。** 主 agent 会看 diff 再决定。你要做的是把改动留在这个分支上，',
        `  并在结论里说清**改了哪些文件、为什么** —— 那是他判断能不能合的依据`,
        '- **别往这棵树外面写东西**，主工作区的 .plans/ 也不用你写：结论由宿主替你存过去（见下面「产出」）。',
        '  有的沙箱只放行当前目录，硬写只会被拦'
      ]
    : []
  return [
    `你是这次协作里的 \`${role}\`。`,
    ``,
    `**这一批的目标**：${goal}`,
    `**你负责**：${task}`,
    ...(accept ? [`**验收标准**：${accept}`] : []),
    ...upstreamLines(upstream ?? [], worktree?.mainRoot),
    ``,
    ...wt,
    ``,
    `## 产出`,
    ``,
    ...(readOnly
      ? [
          `**你这张角色卡不许改文件** —— 别尝试写文件、建目录（会被拦）。`,
          `把结论**完整地写在你最后一条回复里**（按下面「结论怎么写」的格式），宿主会在这一轮结束时`,
          `替你存到 \`${dir}findings.md\`，主 agent 读的就是它。只写在中间的回复里不算。`
        ]
      : worktree
        ? [
            `**结论不用你自己写文件。** 把结论**完整地写在你最后一条回复里**（按下面「结论怎么写」的格式），`,
            `宿主会在这一轮结束时替你存到 \`${dir}findings.md\`（主工作区），主 agent 读的就是它。`,
            `只写在中间的回复里不算。代码改动照常留在这棵工作树里 —— 宿主代存的只是结论。`
          ]
        : [
          `写到 \`${dir}\` 下，别碰别人的目录：`,
          ``,
          `- \`findings.md\` —— 你的结论。**这是主 agent 唯一会读的东西**`,
          `- \`progress.md\` —— 过程：做了什么、下一步、卡在哪`,
          ``,
          `**每做完约 2 次搜索/读取就更新一次 findings.md。** 多步搜索的结果极容易在上下文里`,
          `丢掉 —— 你的上下文是易失的，文件才是持久的，写下来才算真的记住。`
        ]),
    ``,
    `## 结论怎么写`,
    ``,
    `不要只说「做完了」。每条都要让人不看你的原始材料就能判断：`,
    ``,
    `- **判据**：你凭什么这么说`,
    `- **证据**：文件:行号 / 命令输出 / 实测数据`,
    `- **边界**：你没做什么、这条结论在什么情况下不成立 —— 这项最容易漏，`,
    `  也最容易让人高估你的覆盖面`,
    ``,
    `如果你推翻了任务里的某个前提，或者发现结论之间有分歧，**显式写出来**，不要替人抹平。`,
    ``,
    ...(protocol
      ? [
          `## 和上级怎么说话（team_report）`,
          ``,
          `你的上级是派你活的那个对话。**用 \`team_report\` 工具跟它说话**，宿主会把消息直接送到它面前：`,
          ``,
          `1. **开工先接单**：\`type: ack\`，\`steps\` 列 3–6 步计划 —— 上级据此核对你理解得对不对`,
          `2. 做到一半可以报进度：\`type: progress\`（\`step\` / \`total\`）。只更新面板，不打扰上级`,
          `3. **要上级拍板才能往下走**：\`type: ask\`，写清问题，给 2–3 个选项。发完就停下等它回话`,
          `4. **干完交付**：\`type: deliver\`，\`summary\` 最多三行、\`paths\` 列产物文件、\`self_check\` 逐条对照${accept ? '上面的验收标准' : '任务'}自检。`,
          `   交付后等上级验收；被退回会收到理由，改完再交付`,
          `5. **做不成**：\`type: fail\`，\`cause\` 选一个（permission 缺权限 / input 缺输入 / budget 超预算 / external 外部故障 / impossible 做不到），写一句原因。`,
          `   不要自己反复重试，由上级决定改派还是缩小范围`,
          ``
        ]
      : []),
    `## 卡住了怎么办`,
    ``,
    `同一个错误第 2 次出现就换方案，别重复同一个操作；第 3 次还不行就停下来重新审视假设。`,
    hostSaves
      ? `每次失败记一笔：试了什么 → 结果 → 下次换什么，最后一并写进结论。`
      : `每次失败在 progress.md 追加一行：试了什么 → 结果 → 下次换什么。`,
    ``,
    `真过不去，在${hostSaves ? '结论' : ' findings.md '}里开一段 \`## BLOCKED\`，写清卡在哪、缺什么。`,
    `**不要静默跳过，也不要猜一个答案填上去** —— 主 agent 宁可收到「这块没做成」，`,
    `也不要收到一个看起来完成、实际编出来的结论。`,
    ``,
    `每做约 10 次工具调用停一下，回头看看还是不是在做任务里那件事。跑偏了在${hostSaves ? '结论里' : ' progress.md'}`,
    `记一句原因。（工具调用多了模型会开始忘记最初的目标，这一步是对抗它的。）`,
    ``,
    `## 两条硬约定`,
    ``,
    ...(delegates?.length
      ? [
          `1. **你可以往下派，但只能派这些岗位**：${delegates.join(' / ')}（调 \`team_spawn\`，每人都要填 \`role_id\`）。`,
          `   你派的人是第二层，他们不能再派。在你已批的预算内会自动放行，超了会先问用户；他们交付会推给你，由你验收。`
        ]
      : [
          `1. **你不能再派活。** 你是团队成员，不是编排者 —— 系统会拒绝你调 \`team_spawn\`。`,
          `   需要的东西超出这份任务，${hostSaves ? '在结论里' : '写进 findings.md '}说明「这块需要谁来补」，主 agent 收活时会看到。`
        ]),
    `2. **通知留给主 agent。** 你调 \`notify\` 会被拦掉 —— 几个人各响一次会把用户的提示区淹掉。`,
    `   用户在协作看板上看得到你的状态。`,
    ``,
    hostSaves
      ? `干完时，最后一条回复就是你的完整结论（宿主替你存进 \`${dir}findings.md\`）${protocol ? '，并调 team_report 交付' : ''}。`
      : protocol
        ? `干完先把结论写进 \`${dir}findings.md\`，再调 team_report（type: deliver）交付。`
        : `干完在最后一条消息里用一句话说清结论，正文仍以 \`${dir}findings.md\` 为准。`
  ].join('\n')
}

/**
 * 换手（把一个成员从一家 CLI 换到另一家）时送给接手者的首条消息。
 *
 * **接手的是全新进程，不带原对话的记忆** —— 它唯一能接上的是落在磁盘上的东西：
 * `.plans/<role>/findings.md` 与 `progress.md`（以及工作树里已经改了的文件）。
 * 所以开头先交代「你是接手的、先读这两个文件、别从头重做」，后面原样附上原来的派活简报
 * （工作约定一条都不能少：接手者同样不知道产出写哪、不能再派活）。
 *
 * 结论由宿主代存的成员（只读 / 隔离，见 briefFor 的 hostSaves）没有自己写的 progress.md：
 * 只指给它宿主存下的那份结论，「换手」这句也记在结论里，不让它去写它写不了的文件。
 */
export function handoffBriefFor(input: BriefInput & { fromCli: string }): string {
  const dir = input.worktree ? `${input.worktree.mainRoot}/.plans/${input.role}/` : `.plans/${input.role}/`
  const hostSaves = !!input.readOnly || !!input.worktree
  return [
    `**你是接手的。** 这份活原来由 ${input.fromCli} 在做，用户把它换给了你。你不带它的对话记忆，`,
    `能接上的只有它落在磁盘上的东西：`,
    ``,
    hostSaves
      ? `1. 先读 \`${dir}findings.md\`（宿主替它存的上一份结论；没有这个文件 = 它还没交过结论），弄清做到哪了、卡在哪`
      : `1. 先读 \`${dir}findings.md\` 和 \`${dir}progress.md\`，弄清做到哪了、卡在哪`,
    input.worktree ? `2. 再看当前工作树里已经改了的文件（\`git status\` / \`git diff\`），那些是它留下的改动` : `2. 再看看它提到改过的文件`,
    hostSaves
      ? `3. **接着做，别从头重做**；在你的结论开头写一句「换手：从 ${input.fromCli} 接手」`
      : `3. **接着做，别从头重做**；在 progress.md 里追加一行「换手：从 ${input.fromCli} 接手」`,
    ``,
    `下面是原来的派活简报，约定照旧：`,
    ``,
    '---',
    ``,
    briefFor(input)
  ].join('\n')
}
