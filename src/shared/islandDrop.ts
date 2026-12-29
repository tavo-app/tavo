// 把截图 / 文件拖进灵动岛、投给某段对话（2026-12-21）：主进程、岛页面、主窗口三处共用的形状和校验。
//
// 分工（谁说了算）：
//   · 主进程（main/island/islandDrop.ts）持有阶段、文件和目标 —— 岛页面随时可能被重建，丢了它们就等于丢了用户手里的文件；
//   · 岛页面只管「正在看哪一页 / 搜了什么 / 打了什么字」，动作一律发给主进程；
//   · **文件路径只在主进程里**：岛页面拿到的是名字和缩略图，路径不下发。
// 这里不引 electron、不引 react，三边都能直接用，`node --test` 直接跑。

import type { Tidied } from './voiceTidied.ts'

/** off 没事 · aware 有文件被拖起来了，岛探出来 · over 文件在岛上方 · held 松手了还没选对话 ·
 *  compose 选好了对话、气泡开着 · sending 正在投递 · receipt 发出去了的回执 / 不收的说明（自己会退） */
export type DropStage = 'off' | 'aware' | 'over' | 'held' | 'compose' | 'sending' | 'receipt'

/** 一段对话此刻的状态。排序也按这个来：等审批 → 正在跑 → 刚说完 → 空闲 → 更早 */
export type DropChatState = 'approval' | 'running' | 'done' | 'idle' | 'old'
const CHAT_STATES: readonly DropChatState[] = ['approval', 'running', 'done', 'idle', 'old']

export interface DropChat {
  /** 画布节点 id（投递按它找对话） */
  id: string
  project: string
  name: string
  /** 这段对话在忙什么，一句话 */
  goal: string
  st: DropChatState
  /** 跑在哪个 CLI 上（图标用） */
  cli?: string
  /** 最近一次有动静的时间（毫秒） */
  at?: number
}

export interface DropProject {
  id: string
  name: string
  space?: string
  /** 能不能在里面新开对话（项目在画布上有 Frame 才行） */
  canNew: boolean
}

export interface DropTargets {
  projects: DropProject[]
  chats: DropChat[]
}

export interface DropFileView {
  name: string
  kind: 'image' | 'file' | 'folder'
  /** 给模型的是原位置，不是副本（文件夹、代码、特别大的文件） */
  inPlace?: true
  /** data:image/png —— 只有前几个文件带 */
  thumb?: string
}

/** 不收的原因：key 密钥类文件 · wide 整个用户目录 / 磁盘 · place 系统、私人或只读的文件夹 · alias 找不到原件的替身 · name 名字里有特殊字符 ·
 *  big 附件放不下了 · many 太多 · gone 读不到 */
export type DropRefusal = 'key' | 'wide' | 'place' | 'alias' | 'name' | 'big' | 'many' | 'gone'

/** 发到哪：已有对话，或在某个项目里新开一段 */
export interface DropTarget {
  id: string
  name: string
  projectName: string
  /** queue = 它正忙，会排队 · resume = 接着聊 · new = 新开一段 */
  how: 'queue' | 'resume' | 'new'
}

export interface DropView {
  stage: DropStage
  files: DropFileView[]
  /** 总共几个文件（files 只带前几个的名字） */
  count: number
  /** 系统还在把文件写出来（截图浮窗这类「现做现给」的） */
  pending?: boolean
  refused?: DropRefusal
  target?: DropTarget
  /** 回执（stage = receipt）：发出去了是哪种结果；拒收时没有它、看 refused */
  receipt?: 'sent' | 'queued' | 'started'
  /** 没发成（stage 回到 compose）：给人看的一句话 */
  error?: string
}

export const DROP_OFF: DropView = { stage: 'off', files: [], count: 0 }

/** 一个落点上听到的字：光标每挪一次换一个落点（岛页面定号，spokenText.ts） */
export interface SpokenTake {
  id: number
  /** 已经定下来的字 */
  settled: string
  /** 还在变的字 */
  interim: string
  /** 整理过的句子（「恢复原话」用） */
  tidied?: Tidied[]
}

/** 语音那一侧（主窗口录音、岛页面显示） */
export interface DropVoice {
  phase: 'idle' | 'starting' | 'downloading' | 'recording' | 'finishing' | 'error'
  takes: SpokenTake[]
  level: number
  bands: number[]
  error?: string
}
export const VOICE_IDLE: DropVoice = { phase: 'idle', takes: [], level: 0, bands: [] }

/** 岛页面 → 主进程的动作 */
export type DropOp =
  /** at：说的话落在哪（岛页面给光标位置编的号，spokenText.ts） */
  | { op: 'choose'; target: string; at?: number }
  | { op: 'back' }
  | { op: 'cancel' }
  | { op: 'send'; text: string }
  | { op: 'mic'; on: boolean; at?: number }
  /** 录音途中光标换了位置：之后说的话归新的落点 */
  | { op: 'at'; at: number }

/** 拖着文件经过岛时，宿主告诉主进程的事。路径只在这条路上走 */
export type DropFilesEvent =
  | { phase: 'over'; paths: string[] }
  | { phase: 'leave' }
  /** pending：文件还没写出来（系统的「承诺文件」），写完再来一个 received */
  | { phase: 'drop'; paths: string[]; pending?: boolean }
  | { phase: 'received'; paths: string[] }
  | { phase: 'failed' }

export const DROP_TEXT_MAX = 4000
const PATH_MAX = 4096
const ID_MAX = 300
/** 目标清单下发前的体积上限：原生宿主一帧 256 KB，留出余量 */
export const DROP_TARGETS_BYTES = 200_000

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

const isSpot = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0
const spotOf = (v: unknown): { at?: number } => (isSpot(v) ? { at: v } : {})

export function parseDropOp(v: unknown): DropOp | null {
  if (!isRecord(v)) return null
  switch (v.op) {
    case 'choose':
      return typeof v.target === 'string' && v.target && v.target.length <= ID_MAX ? { op: 'choose', target: v.target, ...spotOf(v.at) } : null
    case 'back':
    case 'cancel':
      return { op: v.op }
    case 'send':
      return typeof v.text === 'string' && v.text.length <= DROP_TEXT_MAX ? { op: 'send', text: v.text } : null
    case 'mic':
      return typeof v.on === 'boolean' ? { op: 'mic', on: v.on, ...spotOf(v.at) } : null
    case 'at':
      return isSpot(v.at) ? { op: 'at', at: v.at } : null
    default:
      return null
  }
}

const VOICE_PHASES: readonly DropVoice['phase'][] = ['idle', 'starting', 'downloading', 'recording', 'finishing', 'error']
const unit = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0)
/** 一次录音里最多带着走的落点数（更早的，页面早就收到过了） */
export const TAKES_MAX = 40
/** 一个落点最多带这么多句原话 */
const TIDIED_MAX = 40
const tidiedOf = (v: unknown): { tidied?: Tidied[] } => {
  const list = (Array.isArray(v) ? v.slice(-TIDIED_MAX) : []).flatMap((t) => (isRecord(t) && typeof t.said === 'string' && typeof t.wrote === 'string' && t.wrote ? [{ said: str(t.said, DROP_TEXT_MAX), wrote: str(t.wrote, DROP_TEXT_MAX) }] : []))
  return list.length ? { tidied: list } : {}
}
const takesOf = (v: unknown): SpokenTake[] =>
  (Array.isArray(v) ? v.slice(-TAKES_MAX) : []).flatMap((t) => (isRecord(t) && isSpot(t.id) ? [{ id: t.id, settled: str(t.settled, DROP_TEXT_MAX), interim: str(t.interim, DROP_TEXT_MAX), ...tidiedOf(t.tidied) }] : []))
/** 主窗口报来的听写状态 */
export function parseDropVoice(v: unknown): DropVoice | null {
  if (!isRecord(v) || !VOICE_PHASES.includes(v.phase as DropVoice['phase'])) return null
  return {
    phase: v.phase as DropVoice['phase'], takes: takesOf(v.takes), level: unit(v.level),
    bands: Array.isArray(v.bands) ? v.bands.slice(0, 16).map(unit) : [], ...(typeof v.error === 'string' && v.error ? { error: v.error.slice(0, 300) } : {})
  }
}

const isPaths = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= 500 && v.every((p) => typeof p === 'string' && p.startsWith('/') && p.length <= PATH_MAX && !p.includes('\0'))

/** `anyPath`：Windows 上路径不以 / 开头，Electron 岛那条路放宽这一条 */
export function parseDropFiles(v: unknown, anyPath = false): DropFilesEvent | null {
  if (!isRecord(v)) return null
  if (v.phase === 'leave' || v.phase === 'failed') return { phase: v.phase }
  const paths = v.paths
  const ok = anyPath
    ? Array.isArray(paths) && paths.length <= 500 && paths.every((p) => typeof p === 'string' && p.length > 0 && p.length <= PATH_MAX && !p.includes('\0'))
    : isPaths(paths)
  if (!ok) return null
  if (v.phase === 'over' || v.phase === 'received') return { phase: v.phase, paths: paths as string[] }
  if (v.phase === 'drop') return { phase: 'drop', paths: paths as string[], ...(v.pending === true ? { pending: true } : {}) }
  return null
}

const NEW_PREFIX = 'new:'
export const newTargetId = (projectId: string): string => NEW_PREFIX + projectId
/** 是「在某个项目里新开」就返回项目 id，否则 null */
export const newTargetProject = (id: string): string | null => (id.startsWith(NEW_PREFIX) ? id.slice(NEW_PREFIX.length) : null)

/** 主窗口交来的目标清单：逐条校验、截长、去重，再按体积从末尾砍（末尾是最老的对话） */
export function sanitizeTargets(v: unknown): DropTargets {
  const src = isRecord(v) ? v : {}
  const projects: DropProject[] = []
  const pids = new Set<string>()
  for (const p of Array.isArray(src.projects) ? src.projects : []) {
    if (!isRecord(p)) continue
    const id = str(p.id, ID_MAX)
    if (!id || pids.has(id)) continue
    pids.add(id)
    projects.push({ id, name: str(p.name, 80), ...(p.space ? { space: str(p.space, 60) } : {}), canNew: p.canNew === true })
  }
  const chats: DropChat[] = []
  const ids = new Set<string>()
  for (const c of Array.isArray(src.chats) ? src.chats : []) {
    if (!isRecord(c)) continue
    const id = str(c.id, ID_MAX)
    const project = str(c.project, ID_MAX)
    if (!id || ids.has(id) || !pids.has(project) || !CHAT_STATES.includes(c.st as DropChatState)) continue
    ids.add(id)
    chats.push({
      id, project, name: str(c.name, 80), goal: str(c.goal, 120), st: c.st as DropChatState,
      ...(c.cli ? { cli: str(c.cli, 40) } : {}),
      ...(typeof c.at === 'number' && Number.isFinite(c.at) ? { at: c.at } : {})
    })
  }
  chats.sort(byUrgency)
  const out = { projects: projects.slice(0, 200), chats: chats.slice(0, 600) }
  const bytes = (): number => new TextEncoder().encode(JSON.stringify(out)).length
  while (out.chats.length > 20 && bytes() > DROP_TARGETS_BYTES) out.chats.length = Math.floor(out.chats.length * 0.85)
  return out
}

/** 等审批 → 正在跑 → 刚说完 → 空闲 → 更早；同一档里新的在前 */
export function byUrgency(a: DropChat, b: DropChat): number {
  return CHAT_STATES.indexOf(a.st) - CHAT_STATES.indexOf(b.st) || (b.at ?? 0) - (a.at ?? 0)
}
/** 在状态队列里的：等审批、正在跑、刚说完 */
export const inQueue = (c: DropChat): boolean => c.st === 'approval' || c.st === 'running' || c.st === 'done'
/** 把说的话接在已有的字后面：两边都是西文字母 / 数字才补空格 */
export function joinSpeech(base: string, spoken: string): string {
  if (!base || !spoken) return base + spoken
  return /[\w.,!?;:)]$/.test(base) && /^[\w(]/.test(spoken) ? `${base} ${spoken}` : base + spoken
}
/** 正在听写（启动 / 下载 / 录音 / 收尾） */
export const isListening = (p: DropVoice['phase']): boolean => p !== 'idle' && p !== 'error'
/** 正忙：现在发过去会排队 */
export const isBusy = (c: DropChat): boolean => c.st === 'approval' || c.st === 'running'

export function resolveTarget(t: DropTargets, id: string): DropTarget | null {
  const pid = newTargetProject(id)
  if (pid !== null) {
    const p = t.projects.find((x) => x.id === pid)
    return p?.canNew ? { id, name: '', projectName: p.name, how: 'new' } : null
  }
  const c = t.chats.find((x) => x.id === id)
  if (!c) return null
  const projectName = t.projects.find((x) => x.id === c.project)?.name ?? ''
  return { id, name: c.name, projectName, how: isBusy(c) ? 'queue' : 'resume' }
}
