// 提示音的「谁在响」：连着试听两声、能停、被别的声音打断时通知界面，以及省电挂起该排在什么时候。
//
// 不碰 Web Audio、不碰界面：音频环境由 DeckEnv 传进来（sound.ts 给真的，测试给假的），所以 node --test 直接跑。
// sound.ts 里所有的响（真实提醒、单声试听、连着试听）都走同一个 CueDeck —— 「旧的还在响就 60ms 淡出、新的排在后面」
// 这条打断规矩（03b「提示音套组 + 小E 语音」）只有这一处实现。
import { CAP_SEC, cueBodySec, type NoticeKind, type SoundSetId } from './soundSets.ts'

/** 瓷片右下角的试听：先「任务完成」，再「等待审批」 */
export const PREVIEW_KINDS: readonly NoticeKind[] = ['done', 'approval']
/** 两声之间隔多久（秒，从前一声本体结束算起） */
export const PREVIEW_GAP_SEC = 0.3
/** 最后一声本体结束后，界面上的「正在试听」再留多久（秒）：让尾音落一落再变回三角 */
export const PREVIEW_TAIL_SEC = 0.25

/** 旧的还在响时，新的排在多久之后（秒）：给 60ms 淡出留出位置 */
const LEAD_BUSY_SEC = 0.07
/** 没有东西在响时的起步延迟（秒） */
const LEAD_IDLE_SEC = 0.01
/** 试听的定时器到点时，音频时钟离该熄的时刻还差多少算「没走完」（秒） */
const PREVIEW_CLOCK_SLACK_SEC = 0.02
/** 没走完时最多补等几次。音频上下文一直挂着的话时钟不走，不能让键永远停在进行中 */
const PREVIEW_MAX_REARMS = 3

export interface PreviewStep {
  kind: NoticeKind
  /** 相对这一组起点的秒数 */
  at: number
}

export interface PreviewPlan {
  steps: PreviewStep[]
  /** 界面上的总长：进度线走多久、多久后变回三角 */
  uiSec: number
  /** 声音真正结束：最后一声的起点 + 它的时长上限（混响尾巴到那里才被截掉） */
  audioEndSec: number
}

export function planPreview(set: SoundSetId, kinds: readonly NoticeKind[] = PREVIEW_KINDS): PreviewPlan {
  const steps: PreviewStep[] = []
  let at = 0
  let bodyEnd = 0
  kinds.forEach((kind, i) => {
    steps.push({ kind, at })
    bodyEnd = at + cueBodySec(set, kind)
    at = bodyEnd + (i < kinds.length - 1 ? PREVIEW_GAP_SEC : 0)
  })
  const last = steps[steps.length - 1]
  return { steps, uiSec: bodyEnd + PREVIEW_TAIL_SEC, audioEndSec: last ? last.at + CAP_SEC[last.kind] : 0 }
}

/** 响完之后多久把 AudioContext 挂起（毫秒）。单独一声：最后一个音符 + 混响尾巴（≤1s 上限）都落定，1.6 秒 */
export const SUSPEND_AFTER_MS = 1600
/** 声音结束后再留的余量（毫秒） */
const SUSPEND_GRACE_MS = 500

/** 从现在起多久后挂起。`untilEndSec` = 从现在到这一组声音真正结束的秒数。
 *  单独一声算出来不到 1.6 秒，仍按 1.6 秒（原有行为不变）；连着两声会更长，按整组结束 + 余量 ——
 *  否则气泡、像素两套的第二声会被挂起截掉尾巴，剩下的一截还会在下次响的时候冒出来。 */
export function suspendDelayMs(untilEndSec: number): number {
  return Math.max(SUSPEND_AFTER_MS, Math.ceil(untilEndSec * 1000) + SUSPEND_GRACE_MS)
}

export interface DeckEnv<C extends { end: number }> {
  /** 音频时钟的当前时刻（AudioContext.currentTime） */
  now(): number
  /** 在 at 时刻排一声，返回它的信号链（end = 它被截断的时刻） */
  build(set: SoundSetId, kind: NoticeKind, at: number): C
  /** 让一声在 60ms 内收声（还没开始的也算：到点不会再响） */
  fade(cue: C): void
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
}

export interface DeckStart {
  /** 第一声的起点（音频时钟） */
  startAt: number
  /** 整组声音真正结束的时刻（音频时钟） */
  endAt: number
  /** 从现在到第一声响起隔了多久（秒） */
  leadSec: number
}

type PreviewListener = (set: SoundSetId | null) => void

interface PreviewState {
  set: SoundSetId
  timer: unknown
  /** 界面该熄的时刻，按**音频时钟**算（墙钟的定时器只是来问一声「到了没」） */
  uiEndAt: number
  rearms: number
}

export class CueDeck<C extends { end: number }> {
  private readonly env: DeckEnv<C>
  private live: C[] = []
  private preview: PreviewState | null = null
  private readonly listeners = new Set<PreviewListener>()

  constructor(env: DeckEnv<C>) {
    this.env = env
  }

  /** 换上新的一组。还在响（或排着队还没响）的先淡出，新的排在它们后面。
   *  `opts.previewUiSec` 给了就是一次试听：通知订阅者「正在试听这一套」，到点自动通知「结束」。
   *  不给就是普通的一声；如果当时正在试听，试听就此结束并通知。 */
  start(set: SoundSetId, steps: readonly PreviewStep[], opts: { previewUiSec?: number } = {}): DeckStart {
    const now = this.env.now()
    const busy = this.live.filter((c) => now < c.end)
    for (const c of busy) this.env.fade(c)
    const leadSec = busy.length ? LEAD_BUSY_SEC : LEAD_IDLE_SEC
    const startAt = now + leadSec
    const before = this.preview?.set ?? null
    const built: C[] = []
    try {
      for (const s of steps) built.push(this.env.build(set, s.kind, startAt + s.at))
    } catch (e) {
      // 排到一半出错：已经排上的收声，别留一声没人记着、停不掉的。旧的那些上面已经淡出了，
      // 所以正在进行的试听（如果有）也到此为止 —— 状态清干净并通知界面，再把错交给调用方。
      for (const c of built) this.env.fade(c)
      this.live = []
      this.clearPreviewTimer()
      if (before !== null) this.emit(null)
      throw e
    }
    this.live = built
    const endAt = built.reduce((m, c) => Math.max(m, c.end), startAt)
    this.clearPreviewTimer()
    if (opts.previewUiSec !== undefined) {
      const mine: PreviewState = { set, timer: null, uiEndAt: startAt + opts.previewUiSec, rearms: 0 }
      mine.timer = this.env.setTimer(() => this.previewTick(mine), Math.round((leadSec + opts.previewUiSec) * 1000))
      this.preview = mine
      this.emit(set)
    } else if (before !== null) {
      this.emit(null)
    }
    return { startAt, endAt, leadSec }
  }

  /** 试听的定时器到点。熄不熄看音频时钟：上下文刚被唤醒时 resume 是异步的，声音会比墙钟晚几十到上百毫秒，
   *  只按墙钟熄的话音柱先停、尾音才落。没走完就补等差的那一截；补等有上限，时钟不走也不会永远亮着。 */
  private previewTick(mine: PreviewState): void {
    if (this.preview !== mine) return
    const leftSec = mine.uiEndAt - this.env.now()
    if (leftSec > PREVIEW_CLOCK_SLACK_SEC && mine.rearms < PREVIEW_MAX_REARMS) {
      mine.rearms++
      mine.timer = this.env.setTimer(() => this.previewTick(mine), Math.ceil(leftSec * 1000))
      return
    }
    this.preview = null
    this.emit(null)
  }

  /** 停掉正在进行的试听：响着的和排着队的都收声。没在试听就什么都不做，返回 false */
  stopPreview(): boolean {
    if (!this.preview) return false
    const now = this.env.now()
    for (const c of this.live) if (now < c.end) this.env.fade(c)
    this.live = []
    this.clearPreviewTimer()
    this.emit(null)
    return true
  }

  /** 正在试听哪一套；没有就是 null */
  previewing(): SoundSetId | null {
    return this.preview?.set ?? null
  }

  /** 订阅试听状态：开始（给套组）、结束或被打断（给 null）。返回退订函数 */
  onPreview(fn: PreviewListener): () => void {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }

  private clearPreviewTimer(): void {
    if (!this.preview) return
    this.env.clearTimer(this.preview.timer)
    this.preview = null
  }

  private emit(set: SoundSetId | null): void {
    for (const fn of [...this.listeners]) {
      // 界面那头出错不能连累声音，也不能连累别的订阅者
      try { fn(set) } catch (e) { console.warn('[sound] 试听状态订阅者出错', e) }
    }
  }
}
