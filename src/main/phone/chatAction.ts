// `chat` / `execDetail` 两个动作的纯函数部分（2026-10-22，同源 P1a）。server.ts 只负责取数和回包。
import type { ChatView, ExecItem, Turn } from '../../shared/chatReduce.ts'
import { cfgBody, type PhoneCfg } from '../../shared/phoneParams.ts'
import type { PluginInfo } from '../../shared/types'
import type { QueueViewWire } from '../../shared/agentChat.ts'
import { fileChangesOf, type FileChange } from '../../shared/fileDiff.ts'
import { execPluginId, type ToolOwner } from '../../shared/pluginTools.ts'
import { execArgs, maskedArgsJson } from '../../shared/pluginExecLayout.ts'
import { safeHistoryKey } from '../chatHistory/agentHistoryKey.ts'
import { parseBotTaskId } from '../../shared/botConversation.ts'
import { headCut, tailCut } from '../../shared/textCut.ts'
import { chatImageName, type ChatImage } from '../../shared/chatImages.ts'
import { orderHash, parseTail, type SyncOut, type TailRef } from './chatSync.ts'
import { toPhoneTurns, windowStart, type Merged, type PhoneTurn, type PhoneViewDeps, type PluginInfoLite } from './chatView.ts'

export const DETAIL_MAX = 8192
export interface ChatStatus {
  activity?: string
  retry?: { attempt: number; max: number }
  resuming?: true
  /** 对方在忙它自己起的那一段、这条在等（同电脑端胶囊的 busy） */
  agentBusy?: true
  queuedForResources?: { position: number | null; offline?: boolean }
  background?: { count: number; label: string }
  /** 正在流式吐字（最近一个相关事件是 text.delta，且这一轮还在忙；agentChat/streamingFlag.ts）。客户端靠它画光标、写「正在回答…」，
   *  **不再按最后一条有没有字去猜**——工具挂在已经说完的那段话上（chatReduce 的 ensureAssistantTurn），工具跑完、模型还在想时最后一条也有字，
   *  猜就会在旧字上闪光标（裁定 R28）。也不拿「半句非空」当判据：omp 中途开工具不发 text.done，半句会挂过整个工具运行期（R30） */
  streaming?: true
  /** 这一轮以致命错误收场、又没有失败卡（Claude / omp 非零退出、进程起不来、停不下来…，P1a 遗留 E1）：电脑只在工具栏飘一条红条，手机原来什么都看不见。
   *  server.ts 注入 session.ts 的 readChatNotice（之后开始了新的一轮就不再给）；这里只再加一道「不忙」 */
  notice?: { text: string; kind?: 'auth' | 'setup' }
}

/** 会话号的长度上限：它是同步状态 Map 的键，不能让手机塞任意长的串 */
export const SID_MAX = 200
export interface ChatTarget {
  /** 在跑的会话号；只有历史（没启动的旧对话）时为 '' */
  sid: string
  /** 落盘存档的键（已过 safeHistoryKey）；没有 / 不合法为 '' */
  hk: string
  /** 同步状态的键：`s:` + 会话号，没有会话号就是 `h:` + 历史键。**两边都带前缀**：不带的话会话号 "h:x" 会撞上历史键 "x" 的键 */
  key: string
}
/** 取这次请求要读哪段对话：会话号（≤ 200 字）与历史键（过 safeHistoryKey）至少要有一个合法的。
 *  **终端（kind === 'terminal'）不走这两个动作**——终端留在 `transcript`，单独一个错误，调用方回 400。类型不对的字段当没给 */
export function chatTargetOf(args: Record<string, unknown>): ChatTarget | { error: 'terminal' | 'missing' } {
  if (args.kind === 'terminal') return { error: 'terminal' }
  const sid = typeof args.sessionId === 'string' ? args.sessionId : ''
  // Bot 对话的历史键是它的编号（bot-chat:…），存档在 Bot 自己的分区里，见 mergedTurns.ts
  const raw = typeof args.historyKey === 'string' ? args.historyKey : ''
  const hk = safeHistoryKey(raw) || (parseBotTaskId(raw) ? raw : '')
  // 会画团队消息的客户端多几条轮次，版本号和旧客户端分开记
  const tail = wantsTeam(args) ? '|team' : ''
  if (sid) return sid.length <= SID_MAX ? { sid, hk, key: 's:' + sid + tail } : { error: 'missing' }
  return hk ? { sid: '', hk, key: 'h:' + hk + tail } : { error: 'missing' }
}
/** 客户端说它会画团队消息（`caps: ['team']`，2026-12-23）。旧客户端不带，拿到的和以前一样 */
export const wantsTeam = (args: Record<string, unknown>): boolean => Array.isArray(args.caps) && args.caps.includes('team')

/** 状态行。streaming = 此刻正在吐字（server.ts 注入 session.ts 的 readStreaming，纯函数里不碰会话表）；
 *  只在这一轮还在忙时算数（双保险：那一位在 turn.done 时已经清了）。notice 同理由 server.ts 注入（readChatNotice），只在不忙时给 */
export function chatStatusOf(v: ChatView | null, activity: string, streaming = false, notice?: ChatStatus['notice']): ChatStatus {
  if (!v) return {}
  const s: ChatStatus = {}
  if (streaming && v.busy) s.streaming = true
  if (activity) s.activity = activity
  if (v.retry) s.retry = { attempt: v.retry.attempt, max: v.retry.max }
  if (v.resuming) s.resuming = true
  if (v.agentBusy) s.agentBusy = true
  if (v.dispatch?.queued) s.queuedForResources = { position: v.dispatch.position, ...(v.dispatch.network?.offline ? { offline: true } : {}) }
  if (!v.busy && v.background.length) s.background = { count: v.background.length, label: headCut(v.background[0].label.replace(/\s+/g, ' '), 60) }
  if (!v.busy && notice) s.notice = notice
  return s
}

export interface ChatReplyCtx {
  /** 同步状态的键（chatTargetOf 给的） */
  key: string
  /** 磁盘前缀 + 主进程这份整理好的全部轮次 */
  m: Merged
  live: ChatView | null
  deps: PhoneViewDeps
  sync: { sync(key: string, turns: readonly PhoneTurn[], since: number, tail?: TailRef): SyncOut }
  busy: boolean
  activity: string
  /** 此刻正在吐字（server.ts 给 session.ts 的 readStreaming(sid)，见 agentChat/streamingFlag.ts，裁定 R30）；进 status.streaming，见 chatStatusOf */
  streaming?: boolean
  /** 电脑和手机共用的消息队列（P1b，session.ts 的 readPhoneQueue）：只在有条目时进回包（暂停 / 被卡挡跟着条目一起带；空着暂停不带，裁定 R16） */
  queue?: QueueViewWire
  /** 团队成员 / 定时任务的会话：手机只能看（D5）。为真才进回包 */
  readOnly?: boolean
  /** 电脑上取消了手机排的那几条（session.ts 的 syncReturnedForPhone）：只在同步回包里调，翻页 / stale 不碰。
   *  ack = 请求里 ackReturned 取好的（parseAckReturned）：数组 = 先删掉手机确认过的、剩下的照给（不取走，P1b 尾巴 T1）；null = 旧客户端，取一次就没 */
  returned?: (ack: number[] | null) => readonly { id: number; text: string }[]
  /** 没有失败卡的致命错误（readChatNotice）：进 status.notice，见 chatStatusOf */
  notice?: ChatStatus['notice']
  /** 这段对话此刻的模型 / 强度 / 供应商 / 能不能改（session.ts 的 readPhoneCfg，2026-10-28 模型键）：手机画键上的 Logo 与读屏名。会话不在 / 只有历史 = 不带 */
  cfg?: PhoneCfg
  /** 这段对话此刻在等的审批（session.ts 的 phoneApprovalOf，G3）：手机据此画审批卡。详情已遮密钥、截过长度；没有 = 不带 */
  approval?: unknown
}

/** chat 回包里交回的那几句从哪儿来（复审 M2）：**只给能写的配对**。只读档的手机也能拉 chat（读操作），但它不能把话放回输入框发出去——
 *  给了它、它一确认（旧 App 一取走）电脑就删了，能写的那台手机再也拿不到。没有会话号（只有历史）也不碰 */
export function returnedFor(sid: string, readOnly: boolean, sync: (sid: string, ack: number[] | null) => readonly { id: number; text: string }[]): ChatReplyCtx['returned'] {
  return sid && !readOnly ? (ack) => sync(sid, ack) : undefined
}

/** 闲时一拍也带的唯一新字段（qcap = 这台电脑认得共用队列的那套动作，D10）。只加不改：旧 App 不认就当没有 */
export const QUEUE_CAP = 1

/** 一次最多确认几条交回的句子（电脑每会话只留最近 10 条，两倍的余量） */
export const ACK_RETURNED_MAX = 20
/** 请求里的 ackReturned（P1b 尾巴 T1，只加不改）：手机已经放回输入框、要电脑别再给的那几条的 id。
 *  **带了（数组，哪怕空的）= 这个客户端会确认**：电脑一直给到它确认或过期；没带 / 不是数组 = 旧 App（P1a / P1b），照旧取一次就没——null。
 *  数组里只认正的安全整数（电脑按进程发的交回 id，agentChat/returnedIds.ts——不是队列条目号），去重，最多 ACK_RETURNED_MAX 个；别的一律丢掉、不报错 */
export function parseAckReturned(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null
  const out: number[] = []
  for (const x of v) {
    if (out.length >= ACK_RETURNED_MAX) break
    if (typeof x === 'number' && Number.isSafeInteger(x) && x > 0 && !out.includes(x)) out.push(x)
  }
  return out
}
/** 有条目才算（裁定 R16）：手机按停时队列常常是空的，「空着但暂停」不带——客户端只为有条目的队列快速轮询、画队列条（同电脑只在有条目时画）；
 *  被卡挡（holdForCard）挡的是队首，有它就一定有条目 */
const hasQueue = (q: QueueViewWire | undefined): q is QueueViewWire => !!q && q.items.length > 0

/** `chat` 动作的回包。三种：
 *  ① 带 before、找得到 = 更早一页（只读，**不碰同步状态**）：`{ v: 2, page, more }`
 *  ② 带 before、找不到 = `{ v: 2, stale: true }`——主进程裁剪时最旧那条的 id 会从 l… 翻成 d…（磁盘前缀被去掉 / 撞号加 ~2），
 *     手机手里的 before 就对不上了；回 stale 让客户端丢掉缓存、整个重拉，不能把整窗口当「一页」误接到列表上（裁定 R16）
 *  ③ 不带 before = 最近一个窗口 + 增量同步：`{ v: 2, ver, order?, oh, turns, more, busy, status, qcap, queue?, readOnly?, returned? }`
 *     （P1b 只加：qcap 每拍都带；queue 只在有条目时带（空着暂停也不带，R16），readOnly 为真才带，returned 有才带——闲时一拍只多 `"qcap":1` 这 9 个字节）。
 *     请求可带 ackReturned（T1）：带了的客户端，returned 一直给到它确认（见 parseAckReturned）
 *  ver 是 ~1.7e12 的大数，since 也一样：原样透传，不取整。
 *  oh = 这张顺序表的指纹（chatSync.ts 的 orderHash，终审 F2，只加不改）：手机带上自己手里那张表的 oh、对得上 → **不发 order**（客户端照用手里那张）；
 *  没带 oh 的（旧 App）、乱填的、对不上的一律照发。客户端收到没有 order 的回包却对不上自己手里的表 → 丢掉缓存、整份重拉（不带 since、不带 oh） */
export function chatReply(args: Record<string, unknown>, ctx: ChatReplyCtx): { code: 200; body: unknown } {
  const { m } = ctx
  const asked = typeof args.before === 'string'
  const before = asked ? m.ids.indexOf(args.before as string) : -1
  if (asked && before < 0) return { code: 200, body: { v: 2, stale: true } }
  const end = asked ? before : m.turns.length
  const from = windowStart(m.turns, end)
  const turns = toPhoneTurns(m, from, end, { ...ctx.deps, busy: ctx.busy })
  if (asked) return { code: 200, body: { v: 2, page: turns, more: from > 0 } }
  const since = typeof args.since === 'number' && Number.isFinite(args.since) ? args.since : 0
  const s = ctx.sync.sync(ctx.key, turns, since, parseTail(args.tail))
  const oh = orderHash(s.order)
  const sameOrder = typeof args.oh === 'string' && args.oh === oh
  const returned = ctx.returned?.(parseAckReturned(args.ackReturned)) ?? []
  return {
    code: 200,
    body: {
      // img: 1 = 这台电脑认 chatImage 动作与 file 的 thumb（2026-10-26）；旧电脑没有这个键，手机就不去要缩略图
      v: 2, ver: s.ver, ...(sameOrder ? {} : { order: s.order }), oh, turns: s.turns, more: from > 0, busy: ctx.busy, img: 1,
      status: chatStatusOf(ctx.live, ctx.activity, !!ctx.streaming, ctx.notice),
      qcap: QUEUE_CAP,
      ...(ctx.cfg ? cfgBody(ctx.cfg, args.ch) : {}),
      ...(hasQueue(ctx.queue) ? { queue: ctx.queue } : {}),
      ...(ctx.readOnly ? { readOnly: true } : {}),
      ...(ctx.approval ? { approval: ctx.approval } : {}),
      ...(returned.length ? { returned } : {})
    }
  }
}

/** 手机按哈希名要一张图（chatImage，2026-10-26）：**只认这段对话里引用过的**（exec.images / returnedImages 里有这张）。
 *  名字必须是电脑存图的那种（64 位十六进制 + 扩展名，chatImageName 判），带路径 / 前缀 / 没引用过的一律不认——
 *  手机拿不到这段对话之外的任何一张图，也碰不到图片目录里别的文件 */
export function findChatImage(turns: readonly Turn[], name: string): ChatImage | undefined {
  if (typeof name !== 'string' || !/^[a-f0-9]{64}\.(png|jpg|gif|webp)$/.test(name)) return undefined
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]
    const lists: unknown[] = [t.returnedImages, ...(Array.isArray(t.execs) ? t.execs.map((e) => e?.images) : [])]
    for (const list of lists) {
      if (!Array.isArray(list)) continue
      for (const im of list) if (chatImageName(im) === name) return { url: (im as ChatImage).url, mimeType: (im as ChatImage).mimeType }
    }
  }
  return undefined
}

export function findExec(turns: readonly Turn[], execId: string): ExecItem | undefined {
  for (let i = turns.length - 1; i >= 0; i--) { const e = turns[i].execs.find((x) => x.execId === execId); if (e) return e }
  return undefined
}

/** 每段最后 8 KB。不从一对代理项中间切开（shared/textCut.ts，终审 F4：半个表情进了回包，iOS 整份都解不开） */
const tail = (s: string): string => tailCut(s, DETAIL_MAX)
/** 读盘数据可能不是字符串（output 没人替它整理过）：当 '' */
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** omp 的编辑入参是它自己的哈希行 DSL（`{"input":"[a.txt#C47D]\nPUT 2.=2:\n+x"}`，见 acp/translator.ts 的 editDetailOf）：
 *  只有 completed 时 editDetailOf 才把它改写成 {path, edits}，进行中和失败的 detail 还是这个形状。每个文件一行 `[路径#哈希]` 作头，
 *  内容行都以 `+` 等操作符开头，所以顶格的 `[…#…]` 一定是文件头。路径里可以有 `#`，哈希是最后那个 `#…]`。（没有现成的解析器，这里只抠头） */
const OMP_FILE_HEAD = /^\[(.+)#[0-9A-Za-z]+\]\s*$/

/** 一条调用指向哪些文件：参数里的 file_path / path / filePath / notebook_path、Codex 的 changes[].path、omp DSL 的文件头、
 *  终端命令事后对比（exec.changes）里的 fileChanges[].path。**命令行里的路径认不出**（`cat .env` 拦不住，已知限制） */
function execPaths(e: ExecItem, args: Record<string, unknown> | null): string[] {
  const out = new Set<string>()
  const add = (v: unknown): void => { if (typeof v === 'string' && v) out.add(v) }
  const addAll = (v: unknown): void => { if (Array.isArray(v)) for (const c of v) if (c && typeof c === 'object') add((c as { path?: unknown }).path) }
  if (args) {
    add(args.file_path); add(args.path); add(args.filePath); add(args.notebook_path); addAll(args.changes); addAll(args.fileChanges)
    if (typeof args.input === 'string') for (const line of args.input.split('\n')) add(OMP_FILE_HEAD.exec(line)?.[1])
  }
  try { for (const c of fileChangesOf(str(e.changes))) add(c.path) } catch { /* 认不出就不看 */ }
  return [...out]
}

const hiddenOf = (c: FileChange): number => (typeof c.hidden === 'number' && c.hidden > 0 ? c.hidden : 0)
/** 一个文件的红绿行。**diff 文本的语法（两端客户端都按这个解析，裁定 R23）**，每行只有一种：
 *    `@@ <path>`  文件头；
 *    以 `+` / `-` / 空格开头  一行改动（加 / 删 / 上下文）；
 *    `\ <备注>`  淡色备注（沿用 git 的反斜杠约定，如 `\ No newline at end of file`），**不是**文件头也不是改动行。
 *  被藏起来的行数（FileChange.hidden）在该文件末尾补一条备注，同电脑 MessageList 的 `chat.diff.hidden`（中英各一句，如 `\ 还有 12 行未显示`）。 */
export const diffOf = (c: FileChange, t: DetailDeps['t']): string =>
  [`@@ ${c.path}`, ...c.lines.map((l) => (l.t === 'add' ? '+' : l.t === 'del' ? '-' : ' ') + l.text), ...(hiddenOf(c) ? [`\\ ${t('chat.diff.hidden', { n: hiddenOf(c) })}`] : [])].join('\n')

/** truncated（旧字段，含义不变）= 有东西没给全。客户端说哪句话看两个只加的字段（终审 F6）：
 *  · tailOnly：detail / output / diff 里至少一段超了 8 KB、只给了最后 8 KB（电脑那边输出只留开头 2 万字，所以别说「完整内容到电脑上看」）；
 *  · withheld：调用参数认不出（主进程只留最后 16 KB，被截断，R18 / R20）、整段没给。
 *  只是红绿行里藏了几行（FileChange.hidden）时两个都不带——diff 末尾自己有一行「还有 N 行未显示」 */
export interface DetailBody { detail: string; output: string; diff: string; truncated: boolean; tailOnly?: true; withheld?: true; refused?: string }
export interface DetailDeps {
  /** 翻译（server.ts 接 tm；纯函数里不碰全局语言，测试注入假的） */
  t: PhoneViewDeps['t']
  plugins?: readonly ToolOwner[]
  refuse?: (path: string) => string | null
}

/** `execDetail` 的内容。
 *  · plugins = 已装的非系统插件（识别「这条调用属于哪个插件」，与 toPhoneTurns 同一判据）。属于插件的调用，参数照电脑插件执行卡的
 *    「原始参数」遮住密钥类字段（PluginExecCard.tsx：`args ? maskedArgsJson(args) : 原文`），免得卡片 chips 遮了、点开详情又露出来。
 *  · **认不出参数就不给**（裁定 R18）：主进程只留 detail 最后 16384 字，电脑渲染层归约的是完整事件，所以超大参数电脑能解析打码、
 *    手机拿到的是截断的 JSON 尾巴。插件调用、或编辑类调用（路径在被截掉的开头，内容却在尾巴里）参数认不出时 detail 给 ''、标 truncated，
 *    不做文本打码。
 *  · refuse = 注入的敏感文件判定（server.ts 接的是手机读文件那套 phoneRefuse，裁定 R17）：调用指向的任一路径命中，
 *    detail / output / diff 全部不给，只带 refused 原因。
 *  · t = 注入的翻译：红绿行被藏起来的行数那句是界面文字（chat.diff.hidden），要跟电脑界面语言走。 */
export function detailBody(e: ExecItem, { t, plugins = [], refuse }: DetailDeps): DetailBody {
  const rawDetail = str(e.detail)
  const output = str(e.output)
  const args = execArgs(rawDetail)
  if (refuse) {
    for (const p of execPaths(e, args)) {
      const why = refuse(p)
      if (why) return { detail: '', output: '', diff: '', truncated: false, refused: why }
    }
  }
  const plugin = !!execPluginId(e, plugins)
  const unreadable = rawDetail !== '' && !args && (plugin || e.kind === 'edit')
  let changes: FileChange[] = []
  let diff = ''
  try {
    changes = e.kind === 'edit' ? fileChangesOf(rawDetail) : e.changes ? fileChangesOf(str(e.changes)) : []
    diff = changes.map((c) => diffOf(c, t)).join('\n')
  } catch {
    changes = []
    diff = ''
  }
  const detail = unreadable ? '' : plugin && args ? maskedArgsJson(args) : changes.length && e.kind === 'edit' ? '' : rawDetail
  // 只看真正返回的字段：编辑返回的 detail 是 ''，它原来多长都不算
  const tailOnly = detail.length > DETAIL_MAX || output.length > DETAIL_MAX || diff.length > DETAIL_MAX
  return {
    detail: tail(detail),
    output: tail(output),
    diff: tail(diff),
    // 被藏起来的行（FileChange.hidden）也算
    truncated: unreadable || tailOnly || changes.some((c) => hiddenOf(c) > 0),
    ...(tailOnly ? { tailOnly: true as const } : {}),
    ...(unreadable ? { withheld: true as const } : {})
  }
}

/** 插件清单缓存：扫盘不便宜（图标、清单都要读），手机忙时每 0.9 秒拉一次，所以缓存；
 *  装 / 卸 / 启停（pluginChangeHub）和界面语言变了立刻作废，60 秒只是兜底。出错退回上一份好的（没有就 []），**绝不让对话动作因此失败** */
export const PLUGINS_TTL_MS = 60_000
/** 扫盘出错后隔多久再试（别每次轮询都重扫一遍坏掉的东西） */
const PLUGINS_RETRY_MS = 5_000

export interface PluginsLiteDeps {
  list: () => readonly PluginInfo[]
  localize: (p: PluginInfo, lang: 'zh' | 'en') => PluginInfo
  lang: () => 'zh' | 'en'
  /** 登记「插件有变更」的回调（server.ts 接 pluginChangeHub 的 onPluginChanged） */
  onChanged: (cb: () => void) => void
  now?: () => number
  warn?: (e: unknown) => void
}

/** 插件清单（插件执行卡识别用，给 toPhoneTurns 的 deps.plugins）。本地化与筛选都照电脑：`plugins:list`（plugins.ts）用 localizePlugin 换名；
 *  插件执行卡的认人清单 owners 只排除系统插件、**不看 enabled**（MessageList.tsx 的 `plugins.filter(p => !p.system)`）——
 *  停用了的插件过去的调用在电脑上照样画成插件卡。 */
export function createPluginsLite(d: PluginsLiteDeps): () => PluginInfoLite[] {
  const now = d.now ?? Date.now
  let cache: { until: number; lang: 'zh' | 'en'; list: PluginInfoLite[] } | null = null
  let lastGood: PluginInfoLite[] = []
  d.onChanged(() => { cache = null })
  return () => {
    const lang = d.lang()
    if (cache && cache.lang === lang && now() < cache.until) return cache.list
    try {
      const list = d.list().filter((p) => !p.system).map((p) => {
        const l = d.localize(p, lang)
        return { id: l.id, name: l.name, mcpServers: l.mcpServers, displayName: l.displayName, toolTitles: l.toolTitles }
      })
      lastGood = list
      cache = { until: now() + PLUGINS_TTL_MS, lang, list }
      return list
    } catch (e) {
      d.warn?.(e)
      cache = { until: now() + PLUGINS_RETRY_MS, lang, list: lastGood }
      return lastGood
    }
  }
}
