// 重查看器宿主（HeavyViewer.tsx）的状态机与文案映射（文件预览适配器 Task 7）。纯函数、零 DOM，单测钉着每条转移。
//
//   probing ──probe 不过闸──▶ unavailable（missing / too-large / unsupported：不建 webview）
//      │ 过闸
//      ▼
//   gate（下载闸：checking / missing / downloading / failed，状态来自窗口内共享的 viewerDepStore）──装好了──▶ loading
//   loading（领票、建 webview、等查看器报 ready；120 秒只在宿主看得见它时计）──ready──▶ ready
//   loading / ready ──查看器报错 / 渲染进程没了 / 超时──▶ error ──用户点重试 / 重新打开──▶ probing（重新问闸、重新领票）
//
// 文件被改写（changed，任何时候）与还没就绪时的 missing（头一块 404：会话被 32 个的 LRU 挤掉、或开页那一刻文件正被写）先**静默重新领票重开
// 一次**（shouldReopen，评审裁定 T6-1 / T6-2），重开后又报同样的错才显示；重开成功就绪后这一次机会还回来。
// 句子都在词典 viewer.preview.*（中英同表）；这里只回键与变量。
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import { MB, PREVIEW_LIMITS, type PreviewErrorCode, type ViewerProbe, type ViewerTicket } from '../../../../shared/filePreview.ts'
import { VIEWER_BUNDLES } from '../../../../shared/viewerDeps.ts'
import { downloadErrorKey, pctOf, type DepState } from './viewerDepStore.ts'
import type { GuestEvent } from './viewerBridge.ts'

export type HeavyViewerKind = 'model' | 'pdf'

export type HeavyPhase =
  | { k: 'probing' }
  | { k: 'unavailable'; code: 'missing' | 'too-large' | 'unsupported'; size?: number; limit?: number }
  | { k: 'gate'; dep: DepState }
  | { k: 'loading' }
  | { k: 'ready' }
  | { k: 'error'; code: PreviewErrorCode }

export type HeavyEvent =
  | { t: 'probe'; probe: ViewerProbe }
  | { t: 'dep'; state: DepState }
  /** 领票的回答：过不了闸（领票与开页之间文件没了 / 长过上限）→ unavailable；领到了不改状态 */
  | { t: 'ticket'; ticket: ViewerTicket }
  | { t: 'guest'; ev: GuestEvent }
  | { t: 'crashed' }
  | { t: 'timeout' }
  /** 用户点「重试 / 重新打开」：从头问闸、重新领票 */
  | { t: 'retry' }
  /** 静默重开（shouldReopen）或文件刷新号变了：回到 loading，宿主换一张票重建 webview */
  | { t: 'reload' }

/** 查看器 120 秒既不报就绪也不报错 → unknown + 重试（计划层取法 21）。只在宿主自己判定「看得见」时计时（Task 5 / 6：隐藏的 webview 不跑 rAF，3D 就绪要 rAF）。 */
export const READY_TIMEOUT_MS = 120_000

const LOADING: HeavyPhase = Object.freeze({ k: 'loading' })
const READY: HeavyPhase = Object.freeze({ k: 'ready' })
const PROBING: HeavyPhase = Object.freeze({ k: 'probing' })

function unavailable(r: { reason: 'missing' | 'too-large' | 'unsupported'; size?: number; limit?: number }): HeavyPhase {
  const p: { k: 'unavailable'; code: 'missing' | 'too-large' | 'unsupported'; size?: number; limit?: number } = { k: 'unavailable', code: r.reason }
  if (r.size !== undefined) p.size = r.size
  if (r.limit !== undefined) p.limit = r.limit
  return p
}

/** 没变化回同一个对象（React 按引用判断要不要重渲染）。 */
export function heavyReducer(p: HeavyPhase, e: HeavyEvent): HeavyPhase {
  switch (e.t) {
    case 'probe':
      if (p.k !== 'probing') return p
      return e.probe.ok ? { k: 'gate', dep: { k: 'checking' } } : unavailable(e.probe)
    case 'dep':
      if (p.k !== 'gate') return p // 已经在开 / 开好了：别的窗口的「没装」之类不打断
      if (e.state.k === 'installed') return LOADING
      return p.dep === e.state ? p : { k: 'gate', dep: e.state }
    case 'ticket':
      return p.k === 'loading' && !e.ticket.ok ? unavailable(e.ticket) : p
    case 'guest': {
      const ev = e.ev
      if (p.k !== 'loading' && p.k !== 'ready') return p
      if (ev.t === 'state') return ev.state === 'ready' && p.k === 'loading' ? READY : p
      if (ev.t === 'error') return { k: 'error', code: ev.code }
      return p // page / zoom / textures 只给工具条，不改状态
    }
    case 'crashed':
      return p.k === 'loading' || p.k === 'ready' ? { k: 'error', code: 'crashed' } : p
    case 'timeout':
      // loading：120 秒既不就绪也不报错；probing：问闸那条 IPC 本身失败了
      return p.k === 'loading' || p.k === 'probing' ? { k: 'error', code: 'unknown' } : p
    case 'retry':
      // error：用户点重试。unavailable（文件不存在 / 太大 / 不支持）：界面上不给手动重试钮，只由 HeavyViewer 的刷新号 effect 派发
      // ——文件被改写后重新问闸（复审 I-1：节点外层不再按刷新号重挂，不接这里就只能关掉节点重开）
      return p.k === 'error' || p.k === 'unavailable' ? PROBING : p
    case 'reload':
      return p.k === 'ready' ? LOADING : p
  }
}

/** 查看器报的错先问这里：要不要静默重新领票、重开一次（不显示错误）。used = 这一轮已经重开过（就绪后清零）。 */
export function shouldReopen(p: HeavyPhase, code: PreviewErrorCode, used: boolean): boolean {
  if (used) return false
  if (code === 'changed') return p.k === 'loading' || p.k === 'ready'
  if (code === 'missing') return p.k === 'loading'
  return false
}

const ERR_KEY: Record<PreviewErrorCode, I18nKey> = {
  missing: 'viewer.preview.err.missing',
  'too-large': 'viewer.preview.err.tooLarge',
  unsupported: 'viewer.preview.err.unsupported',
  parse: 'viewer.preview.err.parse',
  'unsupported-version': 'viewer.preview.err.unsupportedVersion',
  webgl: 'viewer.preview.err.webgl',
  encrypted: 'viewer.preview.err.encrypted',
  changed: 'viewer.preview.err.changed',
  'companion-missing': 'viewer.preview.err.companionMissing',
  'context-lost': 'viewer.preview.err.contextLost',
  crashed: 'viewer.preview.err.crashed',
  unknown: 'viewer.preview.err.unknown'
}

export type PhaseMessage = { key: I18nKey; vars?: Record<string, string | number> }

/** 大小按 MB 向上取整（不会出现「200 MB，上限 200 MB」），上限按 MB 整数。 */
function tooLarge(viewer: HeavyViewerKind, size?: number, limit?: number): PhaseMessage {
  const lim = Math.round((limit ?? PREVIEW_LIMITS[viewer]) / MB)
  // 查看器自己报的 too-large（领票之后文件长过了上限）没有大小：只说上限，别留一个没填的 {size}
  if (size === undefined) return { key: 'viewer.preview.err.tooLargeNoSize', vars: { limit: lim } }
  return { key: 'viewer.preview.err.tooLarge', vars: { size: Math.ceil(size / MB), limit: lim } }
}

/** 这个状态下块里那句话；就绪时没有（null）。 */
export function messageOf(p: HeavyPhase, viewer: HeavyViewerKind): PhaseMessage | null {
  switch (p.k) {
    case 'probing':
      return { key: 'viewer.preview.checking' }
    case 'unavailable':
      return p.code === 'too-large' ? tooLarge(viewer, p.size, p.limit) : { key: ERR_KEY[p.code] }
    case 'gate': {
      const d = p.dep
      if (d.k === 'checking') return { key: 'viewer.preview.checking' }
      if (d.k === 'missing') return { key: viewer === 'model' ? 'viewer.preview.need.model' : 'viewer.preview.need.pdf', vars: { size: (VIEWER_BUNDLES[viewer].size / MB).toFixed(1) } }
      if (d.k === 'downloading') return { key: 'viewer.preview.downloading', vars: { pct: pctOf(d) } }
      if (d.k === 'failed') return d.status === undefined ? { key: downloadErrorKey(d.code) } : { key: downloadErrorKey(d.code), vars: { status: d.status } }
      return { key: 'viewer.preview.opening' }
    }
    case 'loading':
      return { key: 'viewer.preview.opening' }
    case 'ready':
      return null
    case 'error':
      return p.code === 'too-large' ? tooLarge(viewer) : { key: ERR_KEY[p.code] }
  }
}

/** 块里给不给一颗「再来一次」：下载失败 → 重新下载；崩了 / 超时 / 缺附带文件（用户可能补上了）/ 3D 画面中断（上下文没恢复，终审 B3）
 *  → 重新加载；文件被改写 → 重新打开。读坏了、加密、版本不支持、文件没了、画不了 3D 再试也一样，不给。 */
export function retryableOf(p: HeavyPhase): 'download' | 'load' | 'reopen' | null {
  if (p.k === 'gate') return p.dep.k === 'failed' ? 'download' : null
  if (p.k !== 'error') return null
  if (p.code === 'changed') return 'reopen'
  return p.code === 'crashed' || p.code === 'unknown' || p.code === 'companion-missing' || p.code === 'context-lost' ? 'load' : null
}
