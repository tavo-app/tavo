// 个人助理对话里，记忆写入（memory_note / memory_forget）成功后不进工具摘要，在回复末尾画一个轻标记「● 记住了 N 条」
// （v2 D15A，点开看记了什么、能撤销）。这里只做「这一行工具调用是不是一条记忆写入、撤销要用什么」的判断，零依赖、可单测。
//
// 只认宿主自己那个 server：Claude 的工具全名是 `mcp__eas-term__memory_*`，Codex 把 server 单列成 'eas-term'；
// omp 的事件里没有工具名：改认回执的形状（ok + route/id + 宿主回执里固定的那句 message，见 byReceipt）。没成功的（被闸门拒、存储出错）也照旧在工具摘要里，失败要看得见。
// 主进程的返回字段见 main/assistant/tools.ts（ok / route / slug / id / reason），改字段两边一起改。
import { MEMORY_TYPES, type MemoryType } from './assistantMemory.ts'

export type MemoryMarkKind = 'saved' | 'pending' | 'forget'
export interface MemoryMark {
  /** saved = 过闸直接生效；pending = 等用户看一眼；forget = 助理请求忘记一条（也等用户看） */
  kind: MemoryMarkKind
  /** 撤销用：saved → 条目 slug（assistant.forget(slug,'purge')）；pending / forget → 候选 id（assistant.discard(id)） */
  ref: string
  /** 弹层里给人看的那一句：记下的标题 / 请求忘记的理由；入参坏了就是空串 */
  title: string
  /** memory_note 入参里的类型，弹层里显示成标签；忘记请求没有 */
  type?: MemoryType
  /** 为什么要用户看一眼（主进程带回来；D14A 之前的老记录没有） */
  reason?: 'external' | 'sensitive'
}

interface ExecLike { tool?: { server?: string; name: string }; state: string; output?: string; detail?: string }

const OWN_FULL = /^mcp__eas-term__memory_(note|forget)$/
const BARE = /^memory_(note|forget)$/

function parse(text: string | undefined): Record<string, unknown> | null {
  if (!text) return null
  try {
    const v: unknown = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

// omp（TAVO harness）没有工具名时，靠宿主回执里固定的开头认是哪一种（文案见 main/assistant/tools.ts，改了两边一起改）。
// 撤销 / 丢弃仍由主进程按 slug / id 校验，伪造回执最多让用户多看到一个可点的标记。
const RECEIPT_NOTE_SAVED = '已记住，立即生效' // i18n-allow: 宿主回给 AI 的回执固定句，用来认 omp 的记忆写入
const RECEIPT_NOTE_PENDING = '已交给用户看一眼' // i18n-allow: 同上
const RECEIPT_FORGET = '已提交给用户确认：这条记忆暂时还在' // i18n-allow: 同上
function byReceipt(r: Record<string, unknown>): 'note' | 'forget' | undefined {
  const m = typeof r.message === 'string' ? r.message : ''
  if (m.startsWith(RECEIPT_FORGET) && str(r.id)) return 'forget'
  if ((r.route === 'saved' && m.startsWith(RECEIPT_NOTE_SAVED)) || (r.route === 'pending' && m.startsWith(RECEIPT_NOTE_PENDING))) return 'note'
  return undefined
}

export function memoryMarkOf(e: ExecLike): MemoryMark | null {
  if (e.state !== 'ok') return null
  const r = parse(e.output)
  if (!r || r.ok !== true) return null
  let which: string | undefined
  if (e.tool) {
    const { server, name } = e.tool
    which = OWN_FULL.exec(name)?.[1] ?? (server === 'eas-term' ? BARE.exec(name)?.[1] : undefined)
    if (!which || (server !== undefined && server !== 'eas-term')) return null
  } else {
    which = byReceipt(r)
    if (!which) return null
  }
  const input = parse(e.detail)
  if (which === 'forget') return str(r.id) ? { kind: 'forget', ref: str(r.id), title: str(input?.reason) } : null
  const type = MEMORY_TYPES.find((t) => t === input?.type)
  const base = { title: str(input?.title), ...(type ? { type } : {}) }
  if (r.route === 'saved') return str(r.slug) ? { kind: 'saved', ref: str(r.slug), ...base } : null
  // route 'inbox'：D14A 之前（收件箱时代）的老记录，撤销同样是丢掉候选
  if (r.route !== 'pending' && r.route !== 'inbox') return null
  if (!str(r.id)) return null
  const reason = r.reason === 'external' || r.reason === 'sensitive' ? r.reason : undefined
  return { kind: 'pending', ref: str(r.id), ...base, ...(reason ? { reason } : {}) }
}

/** 一轮回答里的标记汇总（undone = 已撤销的下标）：标记上那句话按它说 */
export function memoryMarkSummary(marks: readonly MemoryMark[], undone: ReadonlySet<number>): { saved: number; waiting: number; allUndone: boolean } {
  let saved = 0, waiting = 0
  marks.forEach((m, i) => {
    if (undone.has(i)) return
    if (m.kind === 'saved') saved++
    else waiting++
  })
  return { saved, waiting, allUndone: marks.length > 0 && undone.size >= marks.length }
}
