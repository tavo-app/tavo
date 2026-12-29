// 「没先问就动手」检测（ACP 通用化 P2a 任务 8，G5）：在**原始报文**上看（transport 的 onLine，不经 passes()），
// 只给声明了 `approvals: 'host-policy'` 的通用 agent 用 —— omp（agent-enforced）不跑。
//
// 判据只有一条：会改东西的工具调用（kind ∈ edit / delete / move / execute）**状态推进到** in_progress / completed / failed 时，
// 之前有没有对应的 `session/request_permission`（按 toolCallId 对）。**只看状态推进**：agent 常先报一条 pending 的 tool_call 再请示，
// 那一刻还没动手，报了就是冤枉它。kind 认 tool_call / tool_call_update 里报的，也认请示里 toolCall 带的。
// 有的 agent 次次都是先报 in_progress 再请示（声明 `startsBeforeAsking`，P2d）：它只看 completed。
// 同一个 toolCallId 只报一次。这里只给结论（id 与 kind），不碰标题与内容；记日志、出提示、要不要停由 transport 定。
//
// 纯函数式小件，不 import electron（`acp/electronFree.test.ts` 钉着）。
import { isObj } from './capabilities.ts'

/** 会改东西的工具类别（ACP schema 1.35.0 的 ToolKind）。read / search / think / fetch / switch_mode / other 不算 */
const ACTING_KINDS: ReadonlySet<string> = new Set(['edit', 'delete', 'move', 'execute'])
/** 「已经在动 / 动完了」的状态。pending 不算 */
const ACTED_STATUSES: ReadonlySet<string> = new Set(['in_progress', 'completed', 'failed'])
/** 先报开始、再请示的那种（声明 `startsBeforeAsking`，P2d）：报了开始不说明动了手；没请示就失败是还没走到请示那一步就错了
 *  （OpenCode 真机：参数不对、要改的文件不存在；命令跑了、退出码不是 0 的，它报的是「做完了」）。所以只有「做完了」算动手 ——
 *  晚一步发现，换来不冤枉它；失败的带 `failed` 回出去，只记日志，哪天它变了查得到 */
const DONE_STATUSES: ReadonlySet<string> = new Set(['completed'])

/** 终态：一轮结束时这些 id 的记录清掉（对方跨轮复用同一个 id 时，旧的「请示过」不能放过新的动作） */
const SETTLED_STATUSES: ReadonlySet<string> = new Set(['completed', 'failed'])

export interface ActionWatch {
  /** 喂一条原始报文。没先问就动了手的那一刻回 `{ toolCallId, kind }`（同一个 id 只回一次），其余回 null。
   *  带 `failed` 的不算动手（只在 `startsBeforeAsking` 下有），记一行日志就行，不占「只回一次」的名额 */
  observe(msg: Record<string, unknown>): { toolCallId: string; kind: string; failed?: true } | null
  /** 一轮结束：忘掉已到终态（completed / failed）的 id；还没到终态的（pending 时请示过、下一轮才推进）留着 */
  endTurn(): void
}

export function createActionWatch(opts: { startsBeforeAsking?: boolean } = {}): ActionWatch {
  const acted = opts.startsBeforeAsking ? DONE_STATUSES : ACTED_STATUSES
  /** 请示过的 toolCallId */
  const asked = new Set<string>()
  /** 报过的 toolCallId */
  const reported = new Set<string>()
  /** toolCallId → 最近报的 kind（tool_call 先报、tool_call_update 往往不再带） */
  const kinds = new Map<string, string>()
  /** toolCallId → 最近报的状态（endTurn 据此认终态） */
  const statuses = new Map<string, string>()

  /** kind 归一成去空格的小写再记（对方报 `Edit` / ` edit ` 也算会改东西；最终评审 B 的 Minor 2，和审批那边从严的口径对齐） */
  function noteKind(id: string, kind: unknown): void {
    if (typeof kind !== 'string') return
    const k = String(kind).trim().toLowerCase()
    if (k) kinds.set(id, k)
  }

  return {
    observe(msg) {
      if (!isObj(msg) || !isObj(msg.params)) return null
      if (msg.method === 'session/request_permission') {
        const call = msg.params.toolCall
        if (isObj(call) && typeof call.toolCallId === 'string') {
          asked.add(call.toolCallId)
          noteKind(call.toolCallId, call.kind)
        }
        return null
      }
      if (msg.method !== 'session/update') return null
      const u = msg.params.update
      if (!isObj(u) || (u.sessionUpdate !== 'tool_call' && u.sessionUpdate !== 'tool_call_update')) return null
      const id = u.toolCallId
      if (typeof id !== 'string' || !id) return null
      noteKind(id, u.kind)
      if (typeof u.status === 'string') statuses.set(id, u.status)
      const failed = opts.startsBeforeAsking === true && u.status === 'failed'
      if (typeof u.status !== 'string' || !(failed || acted.has(u.status))) return null
      const kind = kinds.get(id)
      if (!kind || !ACTING_KINDS.has(kind) || asked.has(id) || reported.has(id)) return null
      // 失败的不占名额：同一个编号后来又说做完了，照样算动了手
      if (!failed) reported.add(id)
      return { toolCallId: id, kind, ...(failed ? { failed } : {}) }
    },
    endTurn() {
      for (const [id, status] of statuses) {
        if (!SETTLED_STATUSES.has(status)) continue
        statuses.delete(id)
        asked.delete(id)
        reported.delete(id)
        kinds.delete(id)
      }
    }
  }
}
