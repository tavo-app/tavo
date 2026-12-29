// 「上手」清单（首启 v2 任务 7）要的几件事，从 store 的一份快照里读：起步项目、起步对话是哪个叶子、发没发、在不在跑、跑完没、有没有第二个对话。
// 纯函数（node --test 直接跑）；GettingStarted.tsx 在 useStore 的 selector 里调它。
//
// 口径：
//   · 起步对话 = 起步项目（builtin === 'starter'）里第一个 AI 对话叶子（分屏的侧栏行、画布的模块都是同一份标签 / 叶子，layout.ts 共享 leaf）。
//   · running / finished 与侧栏会话行的状态点同源：会话 id（pane.sessionId）在 runningPtys / ptyAsking 里 = 在跑；
//     不在跑、ptyTiming 记过一轮结束（lastDoneAt，setPtyRunning 落下时写）= 跑完。不用「完成待看」标记 —— 分屏里对话就在眼前，那个标记当场就被清。
//   · sent = 对话标题注册了（chatTitles：第一条用户消息出现时发布）或者跑过。
//   · more = 起步项目里 AI 对话 ≥ 2。
import { collectLeaves, type LayoutNode } from '../../../layout.ts'

export interface StarterFactsInput {
  projects: readonly { id: string; builtin?: string }[]
  tabs: readonly { id: string; projectId?: string | null; root: LayoutNode }[]
  runningPtys: readonly string[]
  ptyAsking?: Readonly<Record<string, unknown>>
  ptyTiming: Readonly<Record<string, { lastDoneAt?: number } | undefined>>
}

export interface StarterFacts {
  starterId?: string
  leafId?: string
  sent: boolean
  running: boolean
  finished: boolean
  more: boolean
}

export function starterFacts(s: StarterFactsInput, titles: ReadonlyMap<string, string>): StarterFacts {
  const starterId = s.projects.find((p) => p.builtin === 'starter')?.id
  const chats = starterId === undefined ? [] : s.tabs
    .filter((t) => t.projectId === starterId)
    .flatMap((t) => collectLeaves(t.root).filter((l) => l.pane.kind === 'agent'))
  const leaf = chats[0]
  const pane = leaf && leaf.pane.kind === 'agent' ? leaf.pane : undefined
  const sid = pane?.sessionId
  const running = !!sid && (s.runningPtys.includes(sid) || !!s.ptyAsking?.[sid])
  // 重启之后：会话号（ac-N）不落盘、ptyTiming 也清了，只剩落盘的 resumeId（CLI 自己的会话 id）——有它 = 上次已经聊过一轮，算发过、跑完
  const before = !sid && !!pane?.resumeId
  const finished = !running && ((!!sid && s.ptyTiming[sid]?.lastDoneAt !== undefined) || before)
  const sent = !!leaf && (titles.has(leaf.id) || running || finished)
  return { starterId, leafId: leaf?.id, sent, running, finished, more: chats.length >= 2 }
}

export function spaceLineKey(sent: boolean, firstSendPending: boolean): 'space' | 'space-idle' {
  return sent || firstSendPending ? 'space' : 'space-idle'
}

/** 清单顶上那行提示跟念的那句同一个判据（2026-12-18）：派过「刚派的事在…里跑」，没派「想做什么，随时在…里交给我」；位置照原句（分屏 = 右边的对话，画布 = 画布的模块） */
export function checklistHintKey(view: 'split' | 'canvas', line: 'space' | 'space-idle'):
  'settings.guide.todo.hint.split' | 'settings.guide.todo.hint.canvas' | 'settings.guide.todo.hint.split-idle' | 'settings.guide.todo.hint.canvas-idle' {
  return line === 'space' ? `settings.guide.todo.hint.${view}` : `settings.guide.todo.hint.${view}-idle`
}

/** useStore 的 selector 用的那一份键（任务 8，Ruling 12 Minor 2）：不活跃（没走 v2 的老用户 / 清单已关且退场已播完）直接回常量 ——
 *  绝大多数人每次 store 变化都不该跑 starterFacts + JSON.stringify。活跃时就是 starterFacts 的序列化（值相等即不重渲染） */
export const IDLE_FACTS_KEY = ''

export function starterFactsKey(active: boolean, s: StarterFactsInput, titles: ReadonlyMap<string, string>): string {
  return active ? JSON.stringify(starterFacts(s, titles)) : IDLE_FACTS_KEY
}

/** 发过 / 跑完 / more 一旦为真就留着：第二轮跑起来时「等它交回」不倒退；画布视口裁掉对话（卸挂载会清掉标题注册）时「派出第一件事」不倒退 */
export function stickFacts(prev: StarterFacts | undefined, next: StarterFacts): StarterFacts {
  if (!prev) return next
  return { ...next, sent: prev.sent || next.sent, finished: prev.finished || next.finished, more: prev.more || next.more }
}
