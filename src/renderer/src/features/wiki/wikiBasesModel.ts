// 知识库列表的视图模型（纯函数，零 React / 零 window，node --test 裸跑）。
// 信息精简（用户长期规则 2026-10-13，同定时任务卡）：常驻只露 名称 + 一个状态点 + 一句话 + 一个主控件；
// 其余（路径、严格只读、强度、重建 / 暂停、错误详情）折进「详情」与 ··· 菜单。成功不说话，只有异常才染色并写字。
// 这里只产出「词典键 + 参数」，文案一律在 wikiBases.zh.ts / wikiBases.en.ts。
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import type {
  FillErrorCode, JobStatus, WikiAddBaseReason, WikiBaseView, WikiIndexEstimate, WikiIndexStart,
  WikiRebuildIndexResult, WikiRemoveBaseResult, WikiUpdateBaseReason, WikiOpenObsidianResult
} from '../../../../shared/wikiBases.ts'
import { bindRole, HARNESSES, type BindingLine, type Enforcement } from '../../../../shared/roleBinding.ts'
import type { HarnessId } from '../../../../shared/types.ts'

export interface Msg { key: I18nKey; params?: Record<string, string | number> }

/** 状态点的五种：空心 = 还没索引；绿 = 能用；呼吸蓝 = 补全在跑；琥珀 = 有话要说（部分 / 过期 / 暂停）；红 = 坏了 */
export type DotTone = 'hollow' | 'ok' | 'run' | 'caution' | 'danger'

type BaseLike = Pick<WikiBaseView, 'exists' | 'notes' | 'notesApprox' | 'hasIndex' | 'indexState' | 'indexStatus' | 'kind'>

/** 当前有效的任务状态：轮询拿到的比列表里那份新，优先用 */
export function liveStatus(b: Pick<WikiBaseView, 'indexStatus'>, live?: JobStatus | null): JobStatus {
  return live ?? b.indexStatus
}

export const isRunning = (s: JobStatus): boolean => s.state === 'running'

/** 篇数那一段：撞上限的是约数 */
export function notesMsg(b: Pick<WikiBaseView, 'notes' | 'notesApprox'>): Msg {
  return { key: b.notesApprox ? 'wikiBases.notesApprox' : 'wikiBases.notes', params: { n: b.notes } }
}

export interface RowState {
  tone: DotTone
  /** 一句话：按顺序用「 · 」连起来 */
  parts: Msg[]
  /** 这一句要不要染色（只有异常才染）；ok / hollow / run 不染 */
  alert: 'none' | 'warn' | 'bad'
}

/** 行的状态点与一句话。优先级：库不见了 > 补全在跑 > 补全失败 > 暂停 > 部分 > 还没索引 > 过期 > 中断 > 骨架 / 就绪（只剩篇数） */
export function rowState(b: BaseLike, live?: JobStatus | null): RowState {
  const s = liveStatus(b, live)
  if (!b.exists) return { tone: 'danger', parts: [{ key: 'wikiBases.sum.missing' }], alert: 'bad' }
  if (s.state === 'running') {
    // 排队等资源（本机内存紧张时准入最长等 10 分钟）：进度后补一句「等资源…」，不然像卡死；点照旧是「在跑」的蓝点
    const filling: Msg = { key: 'wikiBases.sum.filling', params: { done: s.done, total: s.total } }
    return { tone: 'run', parts: s.queued ? [filling, { key: 'wikiBases.sum.queued' }] : [filling], alert: 'none' }
  }
  if (s.state === 'failed') return { tone: 'danger', parts: [{ key: 'wikiBases.sum.failed' }], alert: 'bad' }
  if (s.state === 'paused') return { tone: 'caution', parts: [{ key: 'wikiBases.sum.paused', params: { done: s.done, total: s.total } }], alert: 'warn' }
  if (s.state === 'partial') return { tone: 'caution', parts: [notesMsg(b), { key: 'wikiBases.sum.partial', params: { n: s.pending } }], alert: 'warn' }
  if (!b.hasIndex || b.indexState === 'none') return { tone: 'hollow', parts: [notesMsg(b), { key: 'wikiBases.sum.noIndex' }], alert: 'none' }
  if (b.indexState === 'stale') return { tone: 'caution', parts: [notesMsg(b), { key: 'wikiBases.sum.stale' }], alert: 'warn' }
  // 连接表里写着「补全中」但任务并没在跑（应用中途退出过）：说清楚可以接着补
  if (b.indexState === 'filling') return { tone: 'caution', parts: [notesMsg(b), { key: 'wikiBases.sum.interrupted' }], alert: 'warn' }
  // 成功不说话：就绪与「只有骨架、还没 AI 补全」都只是绿点 + 篇数（要补全在 ··· 里，不在常驻处催）
  return { tone: 'ok', parts: [notesMsg(b)], alert: 'none' }
}

export interface MenuAvail {
  openObsidian: boolean
  rebuild: boolean
  fill: boolean
  pause: boolean
  cancel: boolean
  rename: boolean
  reveal: boolean
  remove: boolean
}

/** ··· 菜单里每一项可不可用。补全在跑时不许重建 / 再补全；暂停 = 停在断点（再开始 = 重新报价后从断点续） */
export function menuAvail(b: Pick<WikiBaseView, 'exists' | 'hasIndex' | 'indexStatus'>, live?: JobStatus | null): MenuAvail {
  const s = liveStatus(b, live)
  const running = s.state === 'running'
  return {
    openObsidian: b.exists,
    rebuild: b.exists && !running,
    fill: b.exists && b.hasIndex && !running,
    pause: running,
    cancel: running || s.state === 'paused',
    rename: true,
    reveal: b.exists,
    remove: true
  }
}

// ---------- 失败说人话：分类 + 一句原因 + 一个有用的按钮 ----------

const FILL_ERR: Record<FillErrorCode, I18nKey> = {
  notInstalled: 'wikiBases.err.notInstalled',
  notLoggedIn: 'wikiBases.err.notLoggedIn',
  modelUnavailable: 'wikiBases.err.modelUnavailable',
  resourceBusy: 'wikiBases.err.resourceBusy',
  badReply: 'wikiBases.err.badReply',
  other: 'wikiBases.err.other'
}
const FILL_HINT: Partial<Record<FillErrorCode, I18nKey>> = {
  notInstalled: 'wikiBases.hint.notInstalled',
  notLoggedIn: 'wikiBases.hint.notLoggedIn'
}
const FAIL_REASON: Record<NonNullable<JobStatus['reason']>, I18nKey> = {
  tooManyFailures: 'wikiBases.fail.tooManyFailures',
  indexGone: 'wikiBases.fail.indexGone',
  writeFailed: 'wikiBases.fail.writeFailed'
}

export function fillErrorKey(code: FillErrorCode): I18nKey {
  return FILL_ERR[code] ?? FILL_ERR.other
}
export function fillErrorHint(code: FillErrorCode): I18nKey | null {
  return FILL_HINT[code] ?? null
}

/** 补全停下来之后要显示的那一行（没有异常 = null，成功不说话）。按钮只给一个有用的：
 *  索引文件夹不见了 → 更新索引（免费重建骨架）；其余 → 重试（重新报价，不会自动开跑） */
export function stopNotice(s: JobStatus): { msg: Msg; hint: I18nKey | null; action: 'retry' | 'rebuild' } | null {
  if (s.state === 'running' || s.state === 'idle' || s.state === 'done') return null
  if (s.state === 'paused' && !s.lastError) return null
  if (s.state === 'failed' && s.reason === 'indexGone') return { msg: { key: FAIL_REASON.indexGone }, hint: null, action: 'rebuild' }
  if (s.lastError) return { msg: { key: fillErrorKey(s.lastError) }, hint: fillErrorHint(s.lastError), action: 'retry' }
  if (s.state === 'failed') return { msg: { key: s.reason ? FAIL_REASON[s.reason] : 'wikiBases.err.other' }, hint: null, action: 'retry' }
  return null // partial 且没有批次失败：一句话里已说「还有 n 项没补」，不再重复
}

// ---------- 标签页（WikiBaseTabs.tsx）：标签上的点、悬停一行、内容区顶上的提示卡 ----------

/** 标签上的状态点：常态（就绪）没有点，只有需要注意的才亮——空心 = 还没索引、呼吸蓝 = 补全中、琥珀、红 */
export function tabDot(b: BaseLike, live?: JobStatus | null): Exclude<DotTone, 'ok'> | null {
  const t = rowState(b, live).tone
  return t === 'ok' ? null : t
}

/** 悬停标签那一行：类型 · 权限 · 篇数 · 状态（常态就没有最后一段）。每段是一条词典消息，调用处自己翻译、用「 · 」连 */
export function tabTipParts(b: BaseLike & Pick<WikiBaseView, 'perm'>, live?: JobStatus | null): Msg[] {
  const rs = rowState(b, live)
  const parts: Msg[] = [
    { key: b.kind === 'obsidian' ? 'wikiBases.kind.obsidian' : 'wikiBases.kind.local' },
    { key: b.perm === 'read' ? 'wikiBases.perm.read' : 'wikiBases.perm.write' }
  ]
  // rowState.parts 第一段是篇数（或「补全中…」），常态只有篇数；异常再多一段文字
  return [...parts, ...rs.parts]
}

export type CardAction = 'rebuild' | 'quote' | 'dismiss'
export interface NoticeCardView {
  /** 发丝线与点的颜色；null = 不染（只有空心点） */
  tone: 'caution' | 'danger' | null
  /** 状态胶囊里的点是空心的（还没索引） */
  hollow: boolean
  pill: Msg
  text: Msg
  /** 只给一个有用的按钮；没有 = 这张卡只是告知 */
  action: { kind: CardAction; label: I18nKey; primary?: boolean } | null
}

/** 内容区顶上那张提示卡（和对话卡片同材质）：同一时刻最多一张，没有异常就没有卡（成功不说话）。
 *  优先级：库不见了 > 补全失败 / 出过错 > 暂停 > 部分 > 还没索引 > 过期 > 中断。补全在跑时不出卡——标签上的呼吸点和弹窗里的进度够了。
 *  按钮：重建骨架是免费的（rebuild）；补全要先报价（quote），永远不会自动开跑。 */
export function noticeCard(b: BaseLike, live?: JobStatus | null): NoticeCardView | null {
  const s = liveStatus(b, live)
  if (!b.exists) return { tone: 'danger', hollow: false, pill: { key: 'wikiBases.sum.missing' }, text: { key: 'wikiBases.card.missing' }, action: null }
  if (s.state === 'running') return null
  const stop = stopNotice(s)
  if (stop) {
    return {
      tone: s.state === 'failed' ? 'danger' : 'caution', hollow: false, pill: stop.msg,
      text: stop.hint ? { key: stop.hint } : { key: 'wikiBases.card.stopped' },
      action: stop.action === 'rebuild' ? { kind: 'rebuild', label: 'wikiBases.act.rebuild' } : { kind: 'quote', label: 'wikiBases.act.retry' }
    }
  }
  if (s.state === 'paused') {
    return { tone: 'caution', hollow: false, pill: { key: 'wikiBases.sum.paused', params: { done: s.done, total: s.total } }, text: { key: 'wikiBases.card.paused' }, action: { kind: 'quote', label: 'wikiBases.card.resume' } }
  }
  if (s.state === 'partial') {
    return { tone: 'caution', hollow: false, pill: { key: 'wikiBases.sum.partial', params: { n: s.pending } }, text: { key: 'wikiBases.card.partial' }, action: { kind: 'quote', label: 'wikiBases.act.fill' } }
  }
  if (!b.hasIndex || b.indexState === 'none') {
    return { tone: null, hollow: true, pill: { key: 'wikiBases.sum.noIndex' }, text: { key: 'wikiBases.card.noIndex' }, action: { kind: 'rebuild', label: 'wikiBases.card.build', primary: true } }
  }
  if (b.indexState === 'stale') {
    return { tone: 'caution', hollow: false, pill: { key: 'wikiBases.sum.stale' }, text: { key: 'wikiBases.card.stale' }, action: { kind: 'rebuild', label: 'wikiBases.act.update' } }
  }
  if (b.indexState === 'filling') {
    return { tone: 'caution', hollow: false, pill: { key: 'wikiBases.sum.interrupted' }, text: { key: 'wikiBases.card.interrupted' }, action: { kind: 'quote', label: 'wikiBases.act.retry' } }
  }
  return null
}

// ---------- 报价 ----------

/** 「约 12.3k」：token 数取一位小数的 k / M，小于一千原样 */
export function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n < 1000) return String(Math.max(0, Math.round(n || 0)))
  if (n < 1_000_000) return `${(Math.round(n / 100) / 10).toString()}k`
  return `${(Math.round(n / 100_000) / 10).toString()}M`
}

export interface QuoteView { msg: Msg; canStart: boolean; nothing: boolean }

const QUOTE_ERR: Record<'unknownBase' | 'noIndex', I18nKey> = {
  unknownBase: 'wikiBases.reason.unknownBase',
  noIndex: 'wikiBases.reason.noIndex'
}

/** 报价那一句。AI 补全**永远**要人点「开始补全」才跑；超上限时只说原因、按钮不可点 */
export function quoteView(est: WikiIndexEstimate): QuoteView {
  if (!est.ok) return { msg: { key: QUOTE_ERR[est.reason] ?? 'wikiBases.reason.other' }, canStart: false, nothing: false }
  if (est.overLimit) {
    return { msg: { key: est.reason === 'maxTokens' ? 'wikiBases.quote.overTokens' : 'wikiBases.quote.overNotes', params: { n: est.notesToFill, tokens: fmtTokens(est.estTokens) } }, canStart: false, nothing: false }
  }
  if (est.notesToFill + est.foldersToFill <= 0) return { msg: { key: 'wikiBases.quote.nothing' }, canStart: false, nothing: true }
  return {
    msg: { key: est.foldersToFill > 0 ? 'wikiBases.quote.lineFolders' : 'wikiBases.quote.line', params: { n: est.notesToFill, f: est.foldersToFill, tokens: fmtTokens(est.estTokens) } },
    canStart: true,
    nothing: false
  }
}

// ---------- 各种 reason 代码 → 词典 ----------

type AnyReason =
  | WikiAddBaseReason | WikiUpdateBaseReason
  | Extract<WikiRemoveBaseResult, { ok: false }>['reason']
  | Extract<WikiOpenObsidianResult, { ok: false }>['reason']
  | Extract<WikiRebuildIndexResult, { ok: false }>['reason']
  | Extract<WikiIndexStart, { ok: false }>['reason']
  | 'noIndex'

const REASON: Record<AnyReason, I18nKey> = {
  nameTooLong: 'wikiBases.reason.nameTooLong',
  badArgs: 'wikiBases.reason.badArgs',
  pathNotAllowed: 'wikiBases.reason.pathNotAllowed',
  dupName: 'wikiBases.reason.dupName',
  nested: 'wikiBases.reason.nested',
  notDir: 'wikiBases.reason.notDir',
  emptyName: 'wikiBases.reason.emptyName',
  badName: 'wikiBases.reason.badName',
  unknownBase: 'wikiBases.reason.unknownBase',
  rebuilding: 'wikiBases.reason.rebuilding',
  notInstalled: 'wikiBases.reason.obsidianMissing',
  notRegistered: 'wikiBases.reason.obsidianNotOpened',
  failed: 'wikiBases.reason.failed',
  fillRunning: 'wikiBases.reason.fillRunning',
  missing: 'wikiBases.reason.missing',
  notQuoted: 'wikiBases.reason.notQuoted',
  overLimit: 'wikiBases.reason.overLimit',
  running: 'wikiBases.reason.fillRunning',
  noIndex: 'wikiBases.reason.noIndex',
  cancelled: 'wikiBases.reason.cancelled'
}

/** 任意 IPC 的 reason 代码 → 一句人话；认不出的给通用的「没成功」 */
export function reasonKey(reason: string): I18nKey {
  return (REASON as Record<string, I18nKey>)[reason] ?? 'wikiBases.reason.other'
}

/** 「改名」本地预检：与主进程同一套（空 / 冒号与控制字符 / 太长）。真正的判定仍以主进程返回为准 */
export function localNameReason(name: string, max = 80): 'emptyName' | 'badName' | 'nameTooLong' | null {
  const n = name.replace(/\s+/g, ' ').trim()
  if (!n) return 'emptyName'
  if (/[:：\u0000-\u001f\u007f]/.test(n)) return 'badName'
  if (Array.from(n).length > max) return 'nameTooLong'
  return null
}

/** 路径的最后一段（添加流程里给名字预填） */
export function folderName(p: string): string {
  const parts = p.split(/[\\/]+/).filter(Boolean)
  return parts.length ? parts[parts.length - 1] : ''
}

// ---------- 只读强度：和主进程同一个 bindRole ----------

/** 发给 bindRole 的**占位**路径：强度只取决于「库在不在会话目录 / 临时目录里」这种相对关系，
 *  界面这里按最常见的会话推算（会话目录不在库里），**绝不把库的真实路径放进去**。 */
export const KB_PLACEHOLDER_ROOT = '/eas-kb-placeholder'
export const SESSION_PLACEHOLDER_CWD = '/eas-session-placeholder'

export interface StrengthLine {
  harness: HarnessId
  level: Enforcement
  /** 与主进程同一份 BindingLine（界面用 roleBinding 的 howText 显示，按当前语言取） */
  line: BindingLine
}

export interface StrengthView {
  lines: StrengthLine[]
  /** 严格只读开着时，会被退成只看不改的那几家（判据同 kbGuard.ts 的 strictDemotion：paths 行不全是 hard 就退） */
  demoted: HarnessId[]
}

/** 只读库的强度表：每家 CLI 一行或几行（Claude 内置写工具与 shell 各一行）。只看名字与严格开关，路径不进来 */
export function strengthView(b: Pick<WikiBaseView, 'name' | 'strict'>): StrengthView {
  const bounds = { caps: { paths: [{ root: KB_PLACEHOLDER_ROOT, mode: 'ro' as const, name: b.name }] } }
  const ctx = { claudeWriteGuard: true, cwd: SESSION_PLACEHOLDER_CWD, codexSandbox: 'workspace-write' }
  const lines: StrengthLine[] = []
  const demoted: HarnessId[] = []
  for (const h of HARNESSES) {
    const rows = bindRole(bounds, h, ctx).report.filter((l) => l.cap === 'paths')
    for (const l of rows) lines.push({ harness: h, level: l.level, line: l })
    if (b.strict && (!rows.length || rows.some((l) => l.level !== 'hard'))) demoted.push(h)
  }
  return { lines, demoted }
}

// ---------- 轮询：只在补全跑着时轮询，空闲时一次都不发 ----------

export interface PollerDeps {
  fetch(): Promise<JobStatus>
  onStatus(s: JobStatus): void
  /** 跑完 / 停下（状态不再是 running）时调一次：让列表重读一遍连接表 */
  onSettled?(s: JobStatus): void
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(h: unknown): void
  intervalMs?: number
}

export interface Poller {
  /** 告诉它当前该不该轮询（任务在跑 && 面板开着）。重复调用幂等 */
  sync(want: boolean): void
  stop(): void
  readonly active: boolean
}

export function createPoller(d: PollerDeps): Poller {
  const ms = d.intervalMs ?? 1500
  let timer: unknown = null
  let want = false
  let inFlight = false
  let dead = false
  const schedule = (): void => {
    if (timer !== null || inFlight || dead || !want) return
    timer = d.setTimer(tick, ms)
  }
  const tick = (): void => {
    timer = null
    if (dead || !want) return
    inFlight = true
    d.fetch().then((s) => {
      inFlight = false
      if (dead) return
      d.onStatus(s)
      if (s.state === 'running') schedule()
      else { want = false; d.onSettled?.(s) }
    }, () => {
      inFlight = false
      schedule() // 一次取不到不算停：下一拍再试（只在仍然想轮询时）
    })
  }
  return {
    sync(w: boolean): void {
      if (dead) return
      want = w
      if (!w) { if (timer !== null) { d.clearTimer(timer); timer = null } return }
      schedule()
    },
    stop(): void {
      dead = true
      want = false
      if (timer !== null) { d.clearTimer(timer); timer = null }
    },
    get active(): boolean { return !dead && want && (timer !== null || inFlight) }
  }
}

// ---------- ··· 菜单（WikiBaseMenu.tsx 用；纯函数便于测） ----------

/** 滚动时要不要收起菜单：只有「锚点跟着动了」才收——整个文档滚了，或滚的那个元素包着锚点（列表 / 抽屉）。
 *  菜单自己里面的滚动、以及别处（画布上的终端 / 对话自己往下滚）一律不管，否则菜单会在人伸手去点时自己关掉。 */
export function shouldCloseOnScroll(t: { isDocument: boolean; containsAnchor: boolean; insideMenu: boolean }): boolean {
  if (t.insideMenu) return false
  return t.isDocument || t.containsAnchor
}

/** 菜单放哪：默认右边对齐按钮（align='end'）；设置弹窗贴着标签左边展开（align='start'）。下面放不下且上面放得下就往上翻；都夹在窗口内 8px */
export function placeMenu(
  a: { top: number; bottom: number; left?: number; right: number },
  w: number, h: number, vw: number, vh: number, align: 'start' | 'end' = 'end'
): { left: number; top: number; up: boolean } {
  const want = align === 'start' && a.left !== undefined ? a.left : a.right - w
  const left = Math.max(8, Math.min(want, vw - w - 8))
  const below = a.bottom + 4
  const up = below + h > vh - 8 && a.top - 4 - h >= 8
  return { left, top: up ? a.top - 4 - h : Math.max(8, Math.min(below, vh - h - 8)), up }
}
