// 待办小条的纯模型：把「挂起的对话」解析成一枚迷你团子要显示的一切（名字 / 画板 / 空间 / 状态）。
// 纯函数，不引 React / store；由 pinsModel.test.ts 钉住。状态来自状态机的行（没有行 = 空闲）。
import {botTaskId} from './botActivity.ts'
import { cleanTitle, type TermState } from './machine.ts'

export interface PinLeaf { tabId: string; tabTitle: string; projectId: string | null; leafId: string; kind: 'terminal' | 'agent'; taskId?: string }
export interface PinCtx {
  tabs: { id: string; title?: string; projectId?: string | null; root: unknown }[]
  frames: { id: string; name?: string; projectId?:string|null; nodes: { id: string; leafId?: string; name?: string }[] }[]
  projects: { id: string; name: string }[]
}
/** 待办记哪个 id：画布上的对话记**节点 id**（跟 canvas.json 一起跨重启保留，挪到别的 Frame 也不变）；
 *  不在画布上的（分屏里单开的）没有节点，退回 leaf id —— 它的标签页重启本来就不留。
 *  不许只记 leaf id：每次启动都会重新生成，重启后待办全部对不上（2026-12-22 真机重启查出来的）。 */
export const pinIdOf = (leafId: string, frames: readonly { nodes: { id: string; leafId?: string }[] }[]): string =>
  frames.flatMap((f) => f.nodes).find((n) => n.leafId === leafId)?.id ?? leafId

/** 摘掉已经没了的待办，能换成节点 id 的顺手换掉。
 *  节点还在就算在，不看它有没有 leaf：文件夹不见了的项目，终端要等文件夹回来才开。 */
export function settlePins(
  pins: readonly string[],
  frames: readonly { nodes: { id: string; leafId?: string }[] }[],
  leaves: ReadonlySet<string>
): string[] {
  const nodes = new Set(frames.flatMap((f) => f.nodes.map((n) => n.id)))
  return [...new Set(pins.filter((p) => nodes.has(p) || leaves.has(p)).map((p) => pinIdOf(p, frames)))]
}

export interface PinChip {
  /** 存着的那个 id（节点或 leaf）：取消待办用它 */
  pin: string
  bot?: {projectId:string;botId:string}
  leafId: string
  name: string
  frameName: string
  frameId?: string
  nodeId?: string
  projectId: string | null
  tabId: string
  /** 状态机里的任务 id（终端 ptyId / 对话会话 id）；空闲的对话可能没有 */
  taskId?: string
  state: TermState | 'idle'
  attention: boolean
}

type Leaf = { id: string; pane: { kind: string; ptyId?: string; sessionId?: string; projectId?:string;botId?:string;conversationId?:string } }

/** collectLeaves 由调用方传入（layout 模块），保持本文件纯 */
export function resolvePins(
  pins: readonly string[],
  ctx: PinCtx,
  leavesOf: (root: unknown) => Leaf[],
  stateOf: (taskId: string) => { state: TermState; attention: boolean } | null,
  fallbackName: (kind: 'terminal' | 'agent') => string
): PinChip[] {
  const out: PinChip[] = []
  for (const pin of pins) {
    const leafId = ctx.frames.flatMap((f) => f.nodes).find((n) => n.id === pin)?.leafId ?? pin
    for (const t of ctx.tabs) {
      const leaf = leavesOf(t.root).find((l) => l.id === leafId)
      if (!leaf)continue
      const p=leaf.pane, frame=ctx.frames.find(f=>f.nodes.some(n=>n.leafId===leafId))
      const bot=p.kind==='botConversation'&&p.projectId&&p.projectId===t.projectId&&p.botId&&p.conversationId
        &&(frame?.projectId===undefined||frame.projectId===p.projectId)?botTaskId({projectId:p.projectId,botId:p.botId,conversationId:p.conversationId}):undefined
      if(p.kind!=='terminal'&&p.kind!=='agent'&&!bot)continue
      const kind=p.kind==='terminal'?'terminal':'agent'
      const taskId=bot||(kind==='terminal'?p.ptyId:p.sessionId)||undefined
      const node = frame?.nodes.find((n) => n.leafId === leafId)
      const st = taskId ? stateOf(taskId) : null
      out.push({
        pin, leafId,
        ...(bot && {bot:{projectId:p.projectId!,botId:p.botId!}}),
        name: cleanTitle(node?.name || t.title || '') || fallbackName(kind),
        frameName: frame?.name ?? ctx.projects.find((p) => p.id === t.projectId)?.name ?? '',
        frameId: frame?.id, nodeId: node?.id,
        projectId: t.projectId ?? null, tabId: t.id, taskId,
        state: st?.state ?? 'idle', attention: st?.attention ?? false
      })
      break
    }
  }
  return out
}

/** 小条最多画几个，多的写 +N */
export const MAX_PIN_CHIPS = 6
export function splitChips<T>(chips: readonly T[]): { shown: T[]; more: number } {
  return { shown: chips.slice(0, MAX_PIN_CHIPS), more: Math.max(0, chips.length - MAX_PIN_CHIPS) }
}
