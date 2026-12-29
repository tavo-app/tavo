import { isVideoPath } from '../canvas/mediaExts.ts'
import { previewOf, isHeavyPreview } from '../../../../shared/filePreview.ts'
import { t as tr } from '../../i18n.ts'
import type { CanvasFrame, CanvasNode } from '../../store/canvas/types'
import type { GanttTask, Project } from '../../../../shared/types'
import { resolveSpaceId, type Space } from '../../../../shared/spaces.ts'
import { statusOf, type TermState } from '../status/machine.ts'

/** 一台会话在手机上的样子。ptyId 对终端是 pty 号，对 AI 对话是 sessionId —— 
 *  跟甘特图 GanttTask.ptyId 是同一个历史包袱，同样靠 kind 区分。 */
export interface PhoneSession {
  /** 列表的稳定键。
   *  **已启动的用会话 id，没启动的用画布节点 id** —— 后者是稳定的，
   *  而 sessionId 每次启动都变。
   *
   *  **别拿它当 sessionId 用**（2026-08-30 踩过）：手机端第二步要给会话发消息，
   *  当时以为「有 id 就能发」，结果没启动的节点那个 id 是节点 id，
   *  而且从字段名看不出区别。真正的会话 id 在下面那个字段，没有就是没有。 */
  id: string
  /** **真正的会话 id，没启动就没有。** 手机端要发消息/读对话只认它。
   *
   *  单独一个字段而不是复用 `id`：一个字段承担两种含义，
   *  调用方迟早会猜错 —— 这次就是「界面上卡片永远点不进去」，
   *  而且不报错，因为 `undefined` 只是让判断静默失败。 */
  sessionId?: string
  /** AI 对话在电脑上落盘的那段记录的存档名（= AgentChatView 的 histKey：`chatId ?? 节点 id`）。
   *  手机拿它读以前聊过的 —— 没有它，重启过的电脑上所有对话在手机上都是空白（2026-10-02 真机回归）。
   *  终端没有 */
  historyKey?: string
  kind: 'terminal' | 'agent'
  title: string
  /** 已经起来了（有 pty / 有 session）。**false 不等于「不存在」** ——
   *  刚建出来还没聊过的 AI 对话就是这种：画布上看得见，进程还没起。 */
  started: boolean
  /** 在跑（spinner 转着） */
  running: boolean
  /** 等你处理（attention 标记） */
  waiting: boolean
  /** 这个会话放进 Frame、还没审阅的汇报文件数（2026-10-07 起，纯新增字段：旧 App 忽略；没有就不给） */
  unreadFiles?: number
  /** AI 回复还没看（提醒还在、回复未读，且挂着未读文件）。2026-10-12 起：手机行里「AI 回复」图标的依据；纯新增字段，旧 App 忽略 */
  replyUnread?: true
  /** 2026-10-21 起（纯新增）：电脑状态机的三态与正等你处理的事，同 PhoneLive 的 state / ask。没在跑也没等你就不给 */
  state?: TermState
  ask?: { kind: 'approval' | 'card'; title: string }
}

/** 项目所在的空间。由调用方（provider）按 shared/spaces.ts 的唯一归属规则算好传进来，
 *  这里不自己判断归属 —— 规则只有一份，写在 shared/spaces.ts。 */
export type SpaceOf = (projectId: string) => { id: string; name?: string } | undefined

export interface PhoneProject {
  id: string
  name: string
  /** 空间名；只有一个空间时不带（0.4.126 起，老字段，保持不变） */
  space?: string
  /** 所在空间的 id（2026-10-05 起）。新 App 据此分组；旧 App 解码时会忽略这个键。
   *  没传空间回调、或查不到这个项目时不给 —— 不凭空编一个 */
  spaceId?: string
  running: number
  waiting: number
  /** 这个项目下有几个会话（含空闲的） */
  sessions: number
}

/** 手机能看的三类：文本（md 等）、图片、本地 HTML 报告（2026-10-02 补：画布上 49 个报告节点手机一个都看不到） */
export type PhoneFileKind = 'doc' | 'image' | 'html'

export interface PhoneFile {
  /** 画布节点 id。**动作 4 只接受它，不接受路径** */
  id: string
  name: string
  kind: PhoneFileKind
  /** 它在哪个 Frame 下（顶层 Frame 名 or 子 Frame 名），手机上分组用 */
  group: string
  /** AI 放进来、用户还没审阅（2026-10-07 起，纯新增字段；旧 App 忽略） */
  unread?: true
  /** 这是个视频（画布上视频和图片同属 image 面板，kind 仍是 'image'，旧 App 不受影响；2026-10-17 纯新增字段）。
   *  新 App 看到它就别走 file（整份 base64 塞 JSON），改走 GET /media（HTTP Range 流式） */
  video?: true
  /** 这是份 PDF（2026-12-23 纯新增字段；kind 仍是 'doc'，旧 App 照旧说「不是文本」）。新 App 走 GET /media */
  pdf?: true
}

/** 顶层 Frame（项目 Frame）—— parentId 为空的那些 */
const isTop = (f: CanvasFrame): boolean => !f.parentId

/** 子 Frame 往下最多找几层（canvasSlice 往上找父 Frame 也是 8 层封顶，同一个口径；同时挡住 parentId 成环） */
const MAX_FRAME_DEPTH = 8

/** 这个 Frame 及其全部后代 Frame，深度优先、父在子前。同层兄弟保持 frames 数组里的顺序。
 *
 *  **以前只下探一层**（假设子 Frame 不再嵌套），真有多层时静默漏文件；canvasSlice 往上找父 Frame 明明
 *  允许 8 层，两边口径对不上（2026-10-06 发现）。现在递归，成环 / 超深都截断。
 *  手机上不显示层级（只有 画布空间 → Frame → 对话模块，文件只看 Frame 里的），所以这里只负责「收全」，
 *  不再给文件带名字链。安全侧不依赖这个遍历：读文件前还有 resolveFile 与主进程 fsGuard 两道。 */
function withChildren(frames: CanvasFrame[], top: CanvasFrame): CanvasFrame[] {
  const out: CanvasFrame[] = []
  const seen = new Set<string>()
  const walk = (f: CanvasFrame, depth: number): void => {
    if (seen.has(f.id) || depth > MAX_FRAME_DEPTH) return
    seen.add(f.id)
    out.push(f)
    for (const c of frames) if (c.parentId === f.id) walk(c, depth + 1)
  }
  walk(top, 0)
  return out
}

/** 一个 leaf 的关键信息。**画布节点有两种形态**（见 CanvasNode 的注释）：
 *  · 自带 pane —— 画布独有的预览节点，以及手机端新建的那种
 *  · 只有 leafId —— **引用分屏那边的共享 leaf**，桌面上正常开的终端和 AI 对话
 *    全是这一种
 *  第二种的 kind / 会话 id / 标题都在 leaf 上，节点自己什么都没有。 */
export interface LeafInfo {
  kind: 'terminal' | 'agent'
  /** 已启动的会话 id（终端是 ptyId，AI 对话是 sessionId）；没启动是 null */
  sessionId: string | null
  title?: string
}

function slotOf(n: CanvasNode, leaves: ReadonlyMap<string, LeafInfo>): LeafInfo | null {
  const p = n.pane
  if (p) {
    if (p.kind === 'terminal') return { kind: 'terminal', sessionId: p.ptyId || null }
    if (p.kind === 'agent') return { kind: 'agent', sessionId: p.sessionId || null }
    return null
  }
  return n.leafId ? (leaves.get(n.leafId) ?? null) : null
}

/** 会话在手机上叫什么。节点自定义名优先 —— 那是用户自己起的，比 tab 标题稳定。 */
function titleOf(n: CanvasNode, fallbackTitle: string | undefined, ordinal: number): string {
  const own = n.name?.trim()
  if (own) return own
  const t = fallbackTitle?.trim()
  if (t) return t
  return tr('misc.phone.sessionN', { n: ordinal })
}

/** 动作 1：画布上已打开的项目。**没在画布上摆出来的项目不出现**——跟你眼睛看到的一致。 */
export function collectProjects(
  frames: CanvasFrame[],
  projects: Project[],
  leaves: ReadonlyMap<string, LeafInfo>,
  running: readonly string[],
  waiting: readonly string[],
  spaceOf?: SpaceOf,
  /** 项目顺序（项目 id 列表）。**电脑端项目菜单排好的那一份**：在跑置顶，其余按默认 / 最近使用。
   *  不传就是 Frame 在画布数组里的顺序（老行为）。不在列表里的项目排最后、保持原顺序 */
  order?: readonly string[]
): PhoneProject[] {
  const runSet = new Set(running)
  const waitSet = new Set(waiting)
  const out: PhoneProject[] = []
  for (const top of frames.filter(isTop)) {
    if (!top.projectId) continue // 不属于任何项目的 Frame 不进手机端
    // 项目已从登记表移除、Frame 还是空壳：手机端不列（原先拿 Frame 名回落，会列出点进去什么也没有的项目）
    const name = projects.find((p) => p.id === top.projectId)?.name
    if (name === undefined) continue
    let run = 0
    let wait = 0
    let n = 0
    for (const f of withChildren(frames, top)) {
      for (const node of f.nodes) {
        const slot = slotOf(node, leaves)
        if (!slot) continue
        // **没启动的也算一个会话** —— 否则手机上刚新建的对话看不见，
        // 用户会以为没建成，然后再点一次
        n++
        const id = slot.sessionId
        if (!id) continue
        if (runSet.has(id)) run++
        if (waitSet.has(id)) wait++
      }
    }
    const sp = spaceOf?.(top.projectId)
    out.push({ id: top.projectId, name, space: sp?.name, ...(sp ? { spaceId: sp.id } : {}), running: run, waiting: wait, sessions: n })
  }
  if (!order) return out
  // 稳定排序：按电脑端排好的顺序；不在列表里的排最后，彼此保持原顺序
  const at = new Map(order.map((id, i) => [id, i]))
  return out.map((p, i) => ({ p, i })).sort((a, b) => (at.get(a.p.id) ?? Infinity) - (at.get(b.p.id) ?? Infinity) || a.i - b.i).map((x) => x.p)
}

/** 动作 1 的下一层：某个项目里的会话。空闲的也列 —— 手机上它是灰的、点不进去，
 *  但「这个项目有 5 个会话，2 个在跑」这句话需要分母。 */
export function collectSessions(
  frames: CanvasFrame[],
  projectId: string,
  leaves: ReadonlyMap<string, LeafInfo>,
  running: readonly string[],
  waiting: readonly string[],
  unreadCounts?: Readonly<Record<string, number>>,
  /** 2026-10-21 起：给了就补 state / ask（同 collectStatus 的第 10 参） */
  signals?: StatusSignals
): PhoneSession[] {
  const runSet = new Set(running)
  const waitSet = new Set(waiting)
  const top = frames.find((f) => isTop(f) && f.projectId === projectId)
  if (!top) return []
  const out: PhoneSession[] = []
  for (const f of withChildren(frames, top)) {
    for (const node of f.nodes) {
      const slot = slotOf(node, leaves)
      if (!slot) continue
      const sid = slot.sessionId
      const extra = sid && signals ? liveExtras(sid, runSet, signals, undefined) : {}
      out.push({
        ...(extra.state ? { state: extra.state } : {}),
        ...(extra.ask ? { ask: extra.ask } : {}),
        // 没启动的用节点 id 回指 —— 它稳定，而 sessionId 每次启动都变
        id: sid ?? node.id,
        // **只有真起来了才给**。没有就是没有，让调用方一眼看出「发不了」
        ...(sid ? { sessionId: sid } : {}),
        kind: slot.kind,
        ...(slot.kind === 'agent' ? { historyKey: node.chatId ?? node.id } : {}),
        title: titleOf(node, slot.title, out.length + 1),
        started: !!sid,
        running: !!sid && runSet.has(sid),
        waiting: !!sid && waitSet.has(sid),
        ...(sid && unreadCounts?.[sid] ? { unreadFiles: unreadCounts[sid] } : {}),
        // 有未读文件且提醒还在：回复也还没看（口径 2026-10-15 统一：看过 = 整条一起清，不再有「回复已读、文件未读」的中间态）
        ...(sid && unreadCounts?.[sid] && waitSet.has(sid) ? { replyUnread: true as const } : {})
      })
    }
  }
  return out
}

/** 手机说的「这段对话」→ 电脑上的归属三元组（对话资产按它取归档）。按会话 id 或节点 id 认，必须真在这个项目的 Frame 里；
 *  手机从不提供 moduleId / historyKey，给了也不看 */
export function chatScopeOf(frames: CanvasFrame[], leaves: ReadonlyMap<string, LeafInfo>, projectId: string, ask: { nodeId?: unknown; sessionId?: unknown }): { projectId: string; moduleId: string; historyKey: string } | null {
  const n = chatNodeOf(frames, leaves, projectId, ask)
  return n && { projectId, moduleId: n.id, historyKey: n.chatId ?? n.id }
}
/** 手机说的「这段对话」是画布上哪个节点：必须真在这个项目的 Frame 里、是 AI 对话 */
export function chatNodeOf(frames: CanvasFrame[], leaves: ReadonlyMap<string, LeafInfo>, projectId: string, ask: { nodeId?: unknown; sessionId?: unknown }): CanvasNode | null {
  const hit = sessionNodeOf(frames, leaves, projectId, ask)
  return hit?.kind === 'agent' ? hit.node : null
}
/** 手机点名的那一段（AI 对话或终端）在画布上是哪个节点。只在这个项目的 Frame 里找：手机是不可信客户端 */
export function sessionNodeOf(frames: CanvasFrame[], leaves: ReadonlyMap<string, LeafInfo>, projectId: string, ask: { nodeId?: unknown; sessionId?: unknown }): { frameId: string; node: CanvasNode; kind: 'terminal' | 'agent'; title: string } | null {
  const top = frames.find((f) => isTop(f) && f.projectId === projectId)
  if (!top) return null
  let ordinal = 0
  for (const f of withChildren(frames, top))
    for (const n of f.nodes) {
      const slot = slotOf(n, leaves)
      if (!slot) continue
      ordinal++ // 同 collectSessions：没名字的按第几个叫「会话 N」
      if (ask.sessionId ? slot.sessionId === ask.sessionId : n.id === ask.nodeId) return { frameId: f.id, node: n, kind: slot.kind, title: titleOf(n, slot.title, ordinal) }
    }
  return null
}

/** `file://` 地址 → 本地路径，只认 .html / .htm。去掉 #锚点 与 ?参数，解码中文；
 *  Windows 的 `file:///C:/…` 剥掉开头那条斜杠。不是本地 HTML 一律 null（网页、localhost、收藏页都不算文件）。 */
export function localHtmlPath(url: string | null | undefined): string | null {
  if (!url || !/^file:\/\//i.test(url)) return null
  let p: string
  try {
    p = decodeURIComponent(new URL(url).pathname)
  } catch {
    return null
  }
  if (!/\.html?$/i.test(p)) return null
  return /^\/[A-Za-z]:\//.test(p) ? p.slice(1) : p
}

/** 这个节点挂着手机能看的文件吗：code（文本）/ image / 指向本地 .html 的 web 节点。
 *  **列文件（collectFiles）和按 id 取文件（resolveFile）共用这一份判断** ——
 *  原先两边各写一遍，加一种类型只改一边，就是「列表里有、点开却打不开」。 */
function fileOf(n: CanvasNode): { kind: PhoneFileKind; path: string; video?: true; pdf?: true } | null {
  const p = n.pane
  if (!p) return null
  const pdf = p.kind !== 'web' && p.kind !== 'terminal' && 'filePath' in p && !!p.filePath && previewOf(p.filePath).viewer === 'pdf' ? { pdf: true as const } : {}
  if (p.kind === 'code' && p.filePath) return { kind: 'doc', path: p.filePath, ...pdf }
  // 图片 pane 里的 PDF / 3D（重查看器格式）报成 doc：服务端读成二进制回「不是文本」，和以前 PDF 代码节点一样；
  // 当图发出去手机上只会是一张坏图（.glb 以前就这样）。PDF 另带 pdf 记号，新 App 用它走 /media 看
  if (p.kind === 'image' && p.filePath && isHeavyPreview(previewOf(p.filePath))) return { kind: 'doc', path: p.filePath, ...pdf }
  if (p.kind === 'image' && p.filePath) return { kind: 'image', path: p.filePath, ...(isVideoPath(p.filePath) ? { video: true as const } : {}) }
  if (p.kind === 'web') {
    const path = localHtmlPath(p.url)
    return path ? { kind: 'html', path } : null
  }
  return null
}

/** 路径的最后一段当名字。跨平台都按 '/' 和 '\\' 切 —— 手机端可能在看一台 Windows 电脑。 */
function baseName(p: string): string {
  const parts = p.split(/[/\\]/)
  return parts[parts.length - 1] || p
}

/** 动作 3：Frame 里的文档和图片，**只给名字**。
 *  freeNodes 不在参数里 —— 从签名上就杜绝「顺手把它也收进来」。 */
export function collectFiles(frames: CanvasFrame[], projectId: string, unreadNodes?: ReadonlySet<string>): PhoneFile[] {
  const top = frames.find((f) => isTop(f) && f.projectId === projectId)
  if (!top) return []
  const out: PhoneFile[] = []
  for (const f of withChildren(frames, top)) {
    // 组名：顶层 Frame 用「主 Frame」这种泛称没有信息量，直接用它自己的名字；
    // 子 Frame 用文件夹名
    const group = f.name
    // 画布上从上到下、从左到右 —— 跟眼睛扫过去的顺序一致
    const nodes = [...f.nodes].sort((a, b) => a.y - b.y || a.x - b.x)
    for (const node of nodes) {
      const file = fileOf(node)
      if (!file) continue
      const title = node.pane?.kind === 'web' ? node.pane.title?.trim() : undefined
      out.push({ id: node.id, name: node.name?.trim() || title || baseName(file.path), kind: file.kind, ...(file.video ? { video: true as const } : {}), ...(file.pdf ? { pdf: true as const } : {}), group, ...(unreadNodes?.has(node.id) ? { unread: true as const } : {}) })
    }
  }
  return out
}

/**
 * 动作 4 的**第一道**校验：这个节点 id 在不在该项目的 Frame 里，在的话它指哪个文件。
 *
 * **这不是安全边界，只是第一道。** 第二道是主进程的 fsGuard（项目根 + 知识库根）。
 * 两道都过才读 —— 这里防的是「id 是编的」，fsGuard 防的是「id 真但路径越界」
 * （比如有人把一个指向 ~/.ssh 的 code 节点拖进了 Frame）。
 * 少任何一道都不够：只有这道，构造一个合法 id 就能读任意路径；
 * 只有 fsGuard，项目根里的任何文件都能被列举出来。
 */
export function resolveFile(
  frames: CanvasFrame[],
  projectId: string,
  nodeId: string
): { path: string; kind: PhoneFileKind; video?: true } | null {
  const top = frames.find((f) => isTop(f) && f.projectId === projectId)
  if (!top) return null
  for (const f of withChildren(frames, top)) {
    for (const node of f.nodes) {
      if (node.id !== nodeId) continue
      return fileOf(node)
    }
  }
  return null
}


// ── 动态：一屏回答「现在怎么样了」 ─────────────────────────────────
//
// 手机上最常问的一句话不是「有哪些项目」，是**「跑完了没」**。
// 所以这一屏跨项目汇总，而不是让人一个个项目点进去看。
//
// 三段的顺序是**按「要不要你现在动手」排的**，不是按时间：
//   等你处理 → 正在跑 → 刚完成
// 「等你」排最前是因为它是唯一会**卡住**的状态 —— agent 停在那儿等一句话，
// 你不给它就永远不动；而「在跑」和「完成」都不需要你做什么。

export interface PhoneLive {
  projectId: string
  projectName: string
  /** 项目所在空间（2026-10-05 起）；查不到不给 */
  spaceId?: string
  /** 会话 id（已启动）或节点 id */
  id: string
  kind: 'terminal' | 'agent'
  title: string
  // ── 以下 2026-10-21 起（手机端界面优化：动态行直接进对话 + 电脑同款三态与提示），**全是纯新增字段**，旧 App 忽略 ──
  /** 电脑状态机的三态（status/machine.ts 的 statusOf，唯一判据）。手机行图标 / 提示据此画，别在手机端自己再判 */
  state?: TermState
  /** 在 attentionPtys 里（完成 / 响铃 / MCP notify）。state=running 且有它 = 「还在跑但叫了你」 */
  attention?: true
  /** 正等你处理的是什么：待审批（对话的工具审批 / 终端认出来的问句）或待回应的征询卡；title 是电脑上那一行的原文 */
  ask?: { kind: 'approval' | 'card'; title: string }
  /** 这一轮开始的时刻（在跑的行显示已跑多久） */
  startedAt?: number
  /** 上一轮结束的时刻（完成待看的行显示多久前） */
  doneAt?: number
  /** AI 对话落盘存档名（同 PhoneSession.historyKey：`chatId ?? 节点 id`）。手机从动态直接进对话要它读以前聊过的 */
  historyKey?: string
  /** 这一轮说完了、后台任务（Claude run_in_background）还在跑 */
  background?: true
  /** 同 PhoneSession：放进 Frame 还没审阅的汇报文件数 / AI 回复还没看 */
  unreadFiles?: number
  replyUnread?: true
}

export interface PhoneFinished {
  /** 2026-10-05 起：之前只有项目名，手机没法知道它属于哪个空间。项目已被删时照实给原 id */
  projectId: string | null
  projectName: string
  spaceId?: string
  /** 当时问的那句话（截断） */
  prompt: string
  /** 什么时候完成的 */
  endAt: number
  /** 跑了多久 */
  durationMs: number
  // ── 以下 2026-10-21 起（纯新增）：「刚完成」也能点进那段对话。节点还在画布上才给 ──
  /** 画布节点 id（会话没起着时，手机发第一句靠它把对话拉起来） */
  nodeId?: string
  /** 这个节点**现在**挂着的会话 id —— 不是当时那一轮的（甘特记录里的会话可能早已重启换号）；没起着就不给 */
  sessionId?: string
  historyKey?: string
  kind?: 'terminal' | 'agent'
  /** 会话在手机上的名字（同动态 / 会话列表的 title） */
  title?: string
}

/** 状态机要的几路信号（同电脑状态栏：status/machine.ts 的 RawSignals）+ 两路展示用的。由 provider 从 store 取好传进来 */
export interface StatusSignals {
  attention: readonly string[]
  approval: Readonly<Record<string, { question?: string } | undefined>>
  asking: Readonly<Record<string, { kind: 'approval' | 'card'; title: string } | undefined>>
  timing: Readonly<Record<string, { lastDoneAt?: number; roundStart?: number } | undefined>>
  background?: Readonly<Record<string, unknown>>
  /** 会话 id → 未审阅汇报文件数 */
  unreadCounts?: Readonly<Record<string, number>>
}

export interface PhoneStatusView {
  waiting: PhoneLive[]
  running: PhoneLive[]
  finished: PhoneFinished[]
}

/**
 * 跨项目的「现在怎么样了」。
 *
 * **「刚完成」的数据来自甘特图**（gantt.json 里每一轮都有 startAt/endAt）——
 * 不另造一套记录：那份数据本来就在记「你发出去的话 → agent 干完」，
 * 正是这一屏要的东西，而且它已经有 7 天保留期和落盘。
 */
export function collectStatus(
  frames: CanvasFrame[],
  projects: Project[],
  leaves: ReadonlyMap<string, LeafInfo>,
  running: readonly string[],
  waiting: readonly string[],
  tasks: readonly GanttTask[],
  now: number,
  finishedLimit = 12,
  spaceOf?: SpaceOf,
  /** 2026-10-21 起：给了就按电脑状态机补 state / ask / 时刻等字段；不给（旧调用方 / 旧测试）就是老形状 */
  signals?: StatusSignals
): PhoneStatusView {
  const runSet = new Set(running)
  const waitSet = new Set(waiting)
  const nameOf = (pid: string | null): string =>
    (pid && projects.find((p) => p.id === pid)?.name) || tr('misc.phone.unnamedProject')
  // 节点 id → 它在手机上的样子（「刚完成」点进去要知道它现在挂着哪个会话、存档名、叫什么）
  const nodes = new Map<string, { sessionId: string | null; kind: 'terminal' | 'agent'; historyKey?: string; title: string }>()

  const live: { w: PhoneLive[]; r: PhoneLive[] } = { w: [], r: [] }
  for (const top of frames.filter(isTop)) {
    if (!top.projectId) continue
    const pname = nameOf(top.projectId)
    for (const f of withChildren(frames, top)) {
      for (const node of f.nodes) {
        const slot = slotOf(node, leaves)
        if (!slot) continue
        const title = titleOf(node, slot.title, 1)
        const historyKey = slot.kind === 'agent' ? node.chatId ?? node.id : undefined
        nodes.set(node.id, { sessionId: slot.sessionId, kind: slot.kind, ...(historyKey ? { historyKey } : {}), title })
        if (!slot.sessionId) continue
        const item: PhoneLive = {
          projectId: top.projectId,
          projectName: pname,
          ...spaceField(top.projectId, spaceOf),
          id: slot.sessionId,
          kind: slot.kind,
          title,
          ...(signals ? liveExtras(slot.sessionId, runSet, signals, historyKey) : {})
        }
        // **等你** 优先于 **在跑**：一个会话可能两者都成立
        //（agent 跑完停下来等你，但 spinner 还没落），那时该按「等你」算
        if (waitSet.has(slot.sessionId)) live.w.push(item)
        else if (runSet.has(slot.sessionId)) live.r.push(item)
      }
    }
  }

  const activeSessions = new Set([...live.w, ...live.r].map((x) => x.id))
  const seenConversations = new Set<string>()
  const finished = tasks
    .filter((t) => typeof t.endAt === 'number' && !t.aborted)
    .sort((a, b) => (b.endAt ?? 0) - (a.endAt ?? 0))
    .filter((t) => {
      const n = t.nodeId ? nodes.get(t.nodeId) : undefined
      // 上面两组本来就只由画布节点生成：活着的会话一定有节点，所以「它在不在上面」**只看节点现在挂着的会话**。
      // 不拿记录里的 ptyId 去比：它重启后会撞号（见 GanttTask.runId 的说明），节点关了的老记录会被误判成活的、从刚完成里消失
      if (n?.sessionId && activeSessions.has(n.sessionId)) return false
      const key = t.nodeId ? `n:${t.nodeId}` : `p:${t.runId ?? ''}:${t.ptyId}`
      if (seenConversations.has(key)) return false
      seenConversations.add(key)
      return true
    })
    .slice(0, finishedLimit)
    .map((t): PhoneFinished => {
      const n = t.nodeId ? nodes.get(t.nodeId) : undefined
      return {
        projectId: t.projectId ?? null,
        projectName: nameOf(t.projectId),
        ...spaceField(t.projectId, spaceOf),
        prompt: t.prompt.slice(0, 60),
        endAt: t.endAt as number,
        durationMs: Math.max(0, (t.endAt as number) - t.startAt),
        ...(n && t.nodeId ? { nodeId: t.nodeId, ...(n.sessionId ? { sessionId: n.sessionId } : {}), ...(n.historyKey ? { historyKey: n.historyKey } : {}), kind: n.kind, title: n.title } : {})
      }
    })

  return { waiting: live.w, running: live.r, finished }
}

/** 一条在跑 / 等你的会话按电脑状态机补的那些字段。**三态只认 machine.statusOf**（电脑状态栏、灵动岛同一个判据） */
function liveExtras(sid: string, runSet: ReadonlySet<string>, sig: StatusSignals, historyKey: string | undefined): Partial<PhoneLive> {
  const raw = { runningPtys: [...runSet], attentionPtys: [...sig.attention], ptyApproval: sig.approval, ptyTiming: sig.timing, ptyAsking: sig.asking }
  const state = statusOf(sid, raw)
  const asking = sig.asking[sid]
  const question = sig.approval[sid]?.question?.trim()
  const ask = asking ? { kind: asking.kind, title: asking.title } : state === 'approval' && question ? { kind: 'approval' as const, title: question } : undefined
  const t = sig.timing[sid]
  const files = sig.unreadCounts?.[sid] ?? 0
  const attention = sig.attention.includes(sid)
  return {
    ...(state ? { state } : {}),
    ...(attention ? { attention: true as const } : {}),
    ...(ask ? { ask } : {}),
    ...(t?.roundStart ? { startedAt: t.roundStart } : {}),
    ...(t?.lastDoneAt ? { doneAt: t.lastDoneAt } : {}),
    ...(historyKey ? { historyKey } : {}),
    ...(sig.background?.[sid] ? { background: true as const } : {}),
    ...(files ? { unreadFiles: files } : {}),
    // 同 collectSessions：有未读文件且提醒还在 = 回复也还没看
    ...(files && attention ? { replyUnread: true as const } : {})
  }
}

/** 有空间信息就带 spaceId，没有就整个键都不出现（不是 undefined 占位，JSON 里更干净） */
function spaceField(projectId: string | null | undefined, spaceOf?: SpaceOf): { spaceId?: string } {
  const sp = projectId ? spaceOf?.(projectId) : undefined
  return sp ? { spaceId: sp.id } : {}
}

// ── 动作：空间列表（2026-10-05，手机端按空间分组）────────────────────
export interface PhoneSpace {
  id: string
  name: string
  /** 电脑上给这个空间选的身份色；没选就不给，手机自己用中性色 */
  color?: string
}

export interface PhoneSpaces {
  spaces: PhoneSpace[]
  /** 电脑此刻所在的空间。只作提示（手机上标个小点），**手机的选择不受它影响** */
  activeSpaceId: string
}

/**
 * 只给 id / 名字 / 颜色三样，顺序照电脑上的。`defaultView` 之类界面偏好手机用不到，不外传。
 * 电脑当前空间失效（被删了）就落到第一个空间 —— 和电脑端 resolveSpaceId 同一条规则。
 */
export function collectSpaces(
  spaces: readonly Space[],
  activeSpaceId: string,
  nameOf: (s: Space) => string
): PhoneSpaces {
  return {
    spaces: spaces.map((s) => ({ id: s.id, name: nameOf(s), ...(s.color ? { color: s.color } : {}) })),
    activeSpaceId: resolveSpaceId(activeSpaceId, spaces)
  }
}
