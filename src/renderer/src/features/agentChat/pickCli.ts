// 「这个会话默认用哪个 CLI」。**单独摘成纯函数，因为它有一条容易写反的规矩。**
//
// 原来这段逻辑写在 `AgentChatView` 的 effect 里，读得懂但测不到 ——
// 而它决定的是用户打开软件看到的第一个 agent，写反了每个人都撞得上。
import type { CliInfo } from '../../../../shared/agentChat'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import { isBuiltinAgentId, isKnownAgentId } from '../../../../shared/agentIds.ts'
import { excludeUnchosenAcp } from './chosenAcp.ts'

export function pickDefaultCli(usable: CliInfo[], pinned?: CliInfo, lastUsed?: string, chosenAcp: readonly string[] = [], needsPlugins = false): CliInfo | null {
  // pane 指定的压过一切：插件属于哪个 CLI 是**确定的**（GitHub 是 Codex 的、
  // claude-mem 是 Claude 的），挑错家伙 = 那个插件的工具在会话里根本不存在。
  // 这不是偏好问题，是能不能用的问题。
  if (pinned) return pinned
  // 新 ACP agent 没在电脑前亲手选过就不参与下面三条推测（pinned 是他明确钉的，照旧优先）
  usable = guessable(usable, chosenAcp, needsPlugins)
  const remembered = lastUsed ? usable.find((c) => c.id === lastUsed) : undefined
  if (remembered) return remembered
  return usable.find((c) => !c.bundled) ?? usable[0] ?? null
}

/** 哪几家能参与推测：没亲手选过的新 agent 不参与；带着插件开的对话再去掉接不上插件的（名单与 @ 插件行、主进程闸门同一份） */
function guessable(list: CliInfo[], chosenAcp: readonly string[], needsPlugins: boolean): CliInfo[] {
  const pool = excludeUnchosenAcp(list, chosenAcp)
  // 只认内置三家（它们什么插件都接得上）：新 agent 只接名单内的，这里不知道是哪个插件；ATTACH_VERIFIED_CLIS 管的是「中途换 MCP」，不是这个
  return needsPlugins ? pool.filter((c) => isBuiltinAgentId(c.id)) : pool
}

/** 新面板的显式选择可以是未安装的 CLI：它仍要进入对应安装流程。
 *  `pickDefaultCli` 只负责无指定时从可用 CLI 里推测，不能拿它过滤用户刚点的按钮。 */
export function pickNewPaneCli(list: CliInfo[], pinnedId?: string, lastUsed?: string, chosenAcp: readonly string[] = [], needsPlugins = false): CliInfo | null {
  const supported = list.filter((c) => c.chatSupported)
  const pinned = pinnedId ? supported.find((c) => c.id === pinnedId) : undefined
  if (pinned) return pinned
  const usable = supported.filter((c) => c.available)
  return pickDefaultCli(usable, undefined, lastUsed, chosenAcp, needsPlugins) ?? guessable(supported, chosenAcp, needsPlugins)[0] ?? null
}

/** 「上次用的是哪个」存在哪。**localStorage，不是 prefs** ——
 *  `prefs:set` 是一张 key 白名单且只收布尔（`!!value`），加一个字符串字段要同时改四处
 *  （Prefs 接口、getPrefs 兜底、prefs:set 白名单、preload 手抄的 PrefsSnapshot），
 *  漏任何一处的症状都是「界面显示已保存、重启归零」而且不报错。
 *  这条偏好又是**每台机器各自一份**（这台装了 Claude、那台没装），
 *  跟着机器走正好，走 localStorage 与 `uiSlice` 里那批 UI 偏好同一条路。 */
const LAST_CLI_KEY = 'eas.agentChat.lastCli'

export function readLastCli(): string | undefined {
  try {
    return localStorage.getItem(LAST_CLI_KEY) ?? undefined
  } catch {
    // 隐私模式 / 存储被禁：记不住只是回到「按推测挑」，不该让面板起不来
    return undefined
  }
}

export function writeLastCli(id: string): void {
  try {
    localStorage.setItem(LAST_CLI_KEY, id)
  } catch {
    // 同上，记不住不是错误
  }
}

// ── 已有对话归谁：**从签发者推，不猜** ─────────────────────────────────────
//
// 2026-09-04 事故：一段 Claude Code 的对话（40 轮）重挂载时被 `pickDefaultCli`
// 的推测链（`lastUsed` = 用户刚在别处用过的 omp）挑成了 omp，Claude 的 resumeId
// 被递给 omp → "ACP session not found" → 那条对话永久报废。更糟的是 `setAgentCli`
// 把这个**猜出来的** omp 钉进了 `pane.cli`，错误从此固定。
//
// 根子：`lastUsed` 是给**新建对话**的偏好，拿它决定一段**已经存在**的对话归谁，
// 就是「软件在跟用户较劲」。而一个 resumeId 只属于签发它的那个 harness ——
// 所以已有对话的归属必须从 `resumeCli`（谁报回的 id 就记谁）推出来，
// 推测链只有在**没有 resumeId** 时才轮得到。

export interface ConversationPick {
  /** 应该用哪个；一个都不能用时 null */
  cli: CliInfo | null
  /** 手里的 resumeId **不属于**选出来的这个 cli —— 调用方必须把它丢掉并告知用户，
   *  绝不能递给一个认不得它的 harness（那正是事故的样子）。 */
  dropResume: boolean
  /** 为什么选了它（给日志/排障看，不给用户看） */
  why: 'resumeCli' | 'off' | 'pinned' | 'guess' | 'none'
}

/** 这家新 agent 现在没打开（试验开关关着 / 还没放出）：声明过、列表里却没有它 → 一条占位，别的情况 null。
 *  **不是卸载**：agent 还在，打开就能接着聊，所以旧对话不换别家、续接 id 不丢（P2d 任务 4 ★9）。列表里有它、只是没装的照旧按「没装」处理。
 *  能力照主进程给这类 agent 的那份写（`adapters/acp.ts`，测试钉着一致）：会话还在跑的面板换上它，工具栏不变 */
export function switchedOffAgent(list: readonly CliInfo[], id: string | undefined): CliInfo | null {
  if (!isKnownAgentId(id) || isBuiltinAgentId(id) || list.some((c) => c.id === id)) return null
  return {
    id, displayName: agentDisplayName(id), available: false, chatSupported: true, auth: 'acp', transport: 'acp', off: true,
    capabilities: { models: [], effortLevels: [], compact: false, contextUsage: true, approval: ['exec', 'patch', 'tool'] }
  }
}

/**
 * 决定一段对话用哪个 CLI。
 *
 * 优先级（越前越硬）：
 *  1. `resumeCli`（resumeId 的签发者）在 usable 里 → 用它。**压过 pinned** ——
 *     pinned 可能是 bug 版本用猜的写进去的（事故里那两条就是），而签发者是事实。
 *  2. 签发者（不知道签发者就看钉着的那家）是现在没打开的新 agent → 还是它，**不 dropResume**（`switchedOffAgent`）。
 *  3. `resumeCli` 不在 usable 里（卸载了）→ 退回 pinned / 推测，**但要 dropResume**：
 *     换了 harness 就接不回上下文，id 不能跟过去。
 *  4. 没有 resumeId 的对话（全新）→ pinned，再 `pickDefaultCli` 的推测链。
 *
 * @param resumeCli  resumeId 的签发者；`undefined` = 没有 resumeId 或不知道签发者
 * @param hasResume  手里到底有没有 resumeId（签发者未知但 id 在，也算有）
 * @param needsPlugins  这条对话带着插件：只影响第 4 条的推测（见 pickDefaultCli），签发者与钉的那家不受它影响
 * @param listed  `listClis()` 的整张表（usable 是它里面现在能用的）：只拿来认「没打开」
 */
export function resolveConversationCli(
  usable: CliInfo[],
  o: { pinned?: string; resumeCli?: string; hasResume: boolean; lastUsed?: string; chosenAcp?: readonly string[]; needsPlugins?: boolean; listed?: readonly CliInfo[] }
): ConversationPick {
  const find = (id?: string): CliInfo | undefined => (id ? usable.find((c) => c.id === id) : undefined)

  const owner = find(o.resumeCli)
  if (owner) return { cli: owner, dropResume: false, why: 'resumeCli' }
  const off = switchedOffAgent(o.listed ?? usable, o.resumeCli ?? o.pinned)
  if (off) return { cli: off, dropResume: false, why: 'off' }

  const pinned = find(o.pinned)
  const guessed = pinned ?? pickDefaultCli(usable, undefined, o.lastUsed, o.chosenAcp, o.needsPlugins)
  if (!guessed) return { cli: null, dropResume: false, why: 'none' }

  // 有 resumeId 但选出来的不是签发者：
  //  · 签发者已知且不可用 → 一定要丢
  //  · 签发者未知（老数据、磁盘也查不到）→ 也丢：拿一个来路不明的 id 去 resume，
  //    赌对了是运气，赌错了就是事故。丢掉最多损失一次上下文，用户会被告知。
  const dropResume = o.hasResume && guessed.id !== o.resumeCli
  return { cli: guessed, dropResume, why: pinned ? 'pinned' : 'guess' }
}
