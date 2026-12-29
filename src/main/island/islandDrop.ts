// 把截图 / 文件拖进灵动岛、投给某段对话：主进程这一侧的流程（2026-12-21）。
//
// 一条线走到底：拖起来（侦测进程报）→ 岛探出来 aware → 到岛上方 over → 松手 held → 选对话 compose（气泡弹出、开始听写）
// → 点发送 sending → 回执 receipt → 退回 off。
//
// 几条定死的规矩（用户在 demo 里逐条看过）：
//   · **松手不等于发送**：松手只是把文件放进岛里，一定要用户点了发送才投出去；
//   · 密钥类文件不收：还在手上时就说不收（宿主据 refused 让文件飞回原处），松了手也不进对话；
//   · 文件一旦放进岛里就不会无声消失：主窗口拿到焦点时，没选对话的收走，**已经选好对话的（气泡开着）留到发出去或取消**；
//   · 主程序看得见时不开始（灵动岛的总规矩，islandVisibility.ts）。
//
// 文件怎么存、怎么投、谁来录音全部注入（接线在 islandDropWiring.ts），这里不引 electron，`node --test` 直接跑。
import {
  DROP_OFF, DROP_TEXT_MAX, isListening, resolveTarget, VOICE_IDLE,
  type DropFilesEvent, type DropFileView, type DropOp, type DropRefusal, type DropStage, type DropTargets, type DropView, type DropVoice
} from '../../shared/islandDrop.ts'

/** 松手和「侦测说松手了」来自两个进程，先后不定：等这么久还没收到文件，才算没拖进来 */
export const LIFT_GRACE_MS = 450
/** 回执停多久 */
export const RECEIPT_MS = 1900
/** 「不收」的说明停多久 */
export const REFUSED_MS = 2600

export type Inspection = { files: DropFileView[]; count: number; refused?: DropRefusal }
export type DeliverResult = { ok: true; receipt: 'sent' | 'queued' | 'started' } | { ok: false; error: string }

export interface DropDeps {
  /** 现在能不能开始（总开关开着、主窗口在、主程序不在眼前） */
  canStart(): boolean
  /** landed：已经松手落进来了。还在手上时只看路径和名字、不打开文件（打开桌面 / 下载里的文件，系统可能弹授权框） */
  inspect(paths: string[], landed: boolean): Promise<Inspection>
  /** 把文件收进暂存。返回的 id 用来发送 / 丢弃 */
  hold(paths: string[]): Promise<{ ok: true; id: string } | { ok: false; refused: DropRefusal }>
  discard(holdId: string): void
  targets(): Promise<DropTargets>
  deliver(target: string, text: string, holdId: string): Promise<DeliverResult>
  /** 进气泡就自动听写的前提：麦克风已授权、听写模型已就绪。不满足就等用户自己点麦克风 */
  canListen(): Promise<boolean>
  /** at：说的话落在哪。已经在录时再叫一次 = 只换落点 */
  voice(on: boolean, at: number): void
  /** 阶段 / 文件变了：重推给岛页面、重算岛该不该在 */
  changed(): void
  targetsChanged(): void
  /** 没发成时给人看的兜底话 */
  failText(): string
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(h: unknown): void
}

/** 岛那边交给接线的几样（island.ts 的 dropHooks） */
export type DropHooks = Pick<DropDeps, 'canStart' | 'changed' | 'targetsChanged' | 'voice'>

export interface IslandDrop {
  view(): DropView
  targets(): DropTargets
  voice(): DropVoice
  /** 岛是不是因为它才该在 */
  active(): boolean
  /** 侦测：用户拖起 / 放下了文件 */
  dragging(on: boolean): void
  files(e: DropFilesEvent): void
  op(o: DropOp): void
  voiceState(v: DropVoice): void
  /** 主窗口拿到焦点 */
  mainFocused(): void
  /** 总开关关了 / 退出 */
  reset(): void
}

const EMPTY_TARGETS: DropTargets = { projects: [], chats: [] }

export function createIslandDrop(d: DropDeps): IslandDrop {
  let view: DropView = DROP_OFF
  let targets = EMPTY_TARGETS
  let voice: DropVoice = VOICE_IDLE
  let holdId: string | null = null
  let holding: Promise<void> | null = null
  let lifted = false
  let overKey = ''
  let timer: unknown = null
  /** 每次回到 off 加一：上一趟迟到的异步结果一律作废 */
  let run = 0
  let listening = false
  /** 说的话现在落在哪（页面给光标位置编的号） */
  let spot = 0

  const later = (fn: () => void, ms: number): void => {
    if (timer !== null) d.clearTimer(timer)
    timer = d.setTimer(() => { timer = null; fn() }, ms)
  }
  const cancelTimer = (): void => { if (timer !== null) { d.clearTimer(timer); timer = null } }
  const set = (next: DropView): void => { view = next; d.changed() }

  const listen = (on: boolean): void => {
    if (listening === on) return
    listening = on
    if (on) voice = VOICE_IDLE
    d.voice(on, spot)
  }

  const off = (): void => {
    run++
    cancelTimer()
    listen(false)
    voice = VOICE_IDLE
    if (holdId) d.discard(holdId)
    holdId = null
    holding = null
    overKey = ''
    if (view.stage !== 'off') set(DROP_OFF)
  }

  const loadTargets = (): void => {
    const mine = run
    d.targets().then((t) => { if (mine === run && view.stage !== 'off') { targets = t; d.targetsChanged() } }, () => { /* 主窗口没答：岛上先空着，松手后还会再要一次 */ })
  }

  const refuse = (why: DropRefusal, files: DropFileView[] = view.files, count = view.count): void => {
    listen(false)
    set({ stage: 'receipt', files, count, refused: why })
    later(off, REFUSED_MS)
  }

  /** 看一眼这批文件：名字、缩略图、收不收。结果回来时还是同一批才用 */
  const look = (paths: string[], landed: boolean): void => {
    const mine = run
    d.inspect(paths, landed).then((r) => {
      if (mine !== run || view.stage === 'off' || view.stage === 'receipt') return
      if (view.stage !== 'over' && view.stage !== 'aware' && !landed && !r.refused) return
      if (r.refused && view.stage !== 'over' && view.stage !== 'aware') { refuse(r.refused, r.files, r.count); return }
      set({ ...view, files: r.files, count: r.count, refused: r.refused })
    }, () => {})
  }

  const store = (paths: string[]): void => {
    const mine = run
    holding = d.hold(paths).then((r) => {
      if (mine !== run) { if (r.ok) d.discard(r.id); return }
      if (r.ok) holdId = r.id
      else refuse(r.refused)
    }, () => { if (mine === run) refuse('gone') })
  }

  const send = async (typed: string): Promise<void> => {
    if (view.stage !== 'compose' || !view.target) return
    const target = view.target
    const mine = run
    set({ ...view, stage: 'sending', error: undefined })
    // 文字以页面交来的为准：说的和改的都在它手里，还在录时它会先停、等最后几个字定下来再发（useSpokenText.ts）。
    // 走到这里还在录，是它等不到了；主进程以为没在录、主窗口其实还在录（换对话时上一段的收尾迟到）也照样叫停
    if (listening) listen(false)
    else if (isListening(voice.phase)) d.voice(false, spot)
    await holding
    if (mine !== run || view.stage as DropStage !== 'sending') return
    if (!holdId) { set({ ...view, stage: 'compose', error: d.failText() }); return }
    const r = await d.deliver(target.id, typed.trim().slice(0, DROP_TEXT_MAX), holdId).catch((): DeliverResult => ({ ok: false, error: d.failText() }))
    if (mine !== run) return
    if (!r.ok) { set({ ...view, stage: 'compose', error: r.error }); return }
    set({ ...view, stage: 'receipt', receipt: r.receipt })
    later(off, RECEIPT_MS)
  }

  return {
    view: () => view,
    targets: () => targets,
    voice: () => voice,
    active: () => view.stage !== 'off',

    dragging(on) {
      lifted = on
      if (on) {
        if (view.stage === 'aware' || view.stage === 'over') { cancelTimer(); return }
        if (view.stage !== 'off' || !d.canStart()) return
        set({ stage: 'aware', files: [], count: 0 })
        loadTargets()
        return
      }
      if (view.stage === 'aware' || view.stage === 'over') later(off, LIFT_GRACE_MS)
    },

    files(e) {
      const stage = view.stage
      if (e.phase === 'over') {
        // 手里已经有一批在等着发，第二批不接（宿主那边也不会让它落下）
        if (stage !== 'off' && stage !== 'aware' && stage !== 'over') return
        const key = e.paths.join('\n')
        if (stage === 'off') loadTargets()
        if (stage !== 'over' || key !== overKey) {
          cancelTimer()
          set({ stage: 'over', files: key === overKey ? view.files : [], count: e.paths.length, refused: key === overKey ? view.refused : undefined })
          if (key && key !== overKey) look(e.paths, false)
          overKey = key
        }
        return
      }
      if (e.phase === 'leave') {
        if (stage !== 'over') return
        if (lifted) set({ ...view, stage: 'aware' })
        else off()
        return
      }
      if (e.phase === 'drop') {
        if (stage !== 'off' && stage !== 'aware' && stage !== 'over') return
        cancelTimer()
        if (view.refused) { refuse(view.refused); return }
        if (stage === 'off') loadTargets()
        set({ ...view, stage: 'held', count: e.paths.length || view.count, ...(e.pending ? { pending: true } : {}) })
        if (e.pending) return
        if (!e.paths.length) { refuse('gone'); return }
        look(e.paths, true)
        store(e.paths)
        return
      }
      // 承诺文件写完了 / 写失败了
      if (!view.pending) return
      if (e.phase === 'failed' || !e.paths.length) { refuse('gone'); return }
      set({ ...view, pending: undefined, count: e.paths.length })
      look(e.paths, true)
      store(e.paths)
    },

    op(o) {
      const stage = view.stage
      if ('at' in o && o.at !== undefined) spot = o.at
      if (o.op === 'cancel') { if (stage !== 'off' && stage !== 'sending') off(); return }
      if (o.op === 'choose') {
        if (stage !== 'held' && stage !== 'compose') return
        const target = resolveTarget(targets, o.target)
        if (!target) return
        set({ ...view, stage: 'compose', target, error: undefined })
        if (stage === 'compose' || listening) return
        const mine = run
        d.canListen().then((ok) => { if (ok && mine === run && view.stage === 'compose') listen(true) }, () => {})
        return
      }
      if (stage !== 'compose') return
      if (o.op === 'back') { listen(false); set({ ...view, stage: 'held', error: undefined }); loadTargets() }
      else if (o.op === 'mic') listen(o.on)
      else if (o.op === 'at') { if (listening && voice.phase !== 'finishing') d.voice(true, spot) }
      else void send(o.text)
    },

    voiceState(v) {
      if (view.stage !== 'compose' && view.stage !== 'sending' && view.stage !== 'held') return
      voice = v
      if (!isListening(v.phase)) listening = false
    },

    mainFocused() {
      if (view.stage === 'aware' || view.stage === 'over' || view.stage === 'held') off()
    },

    reset: off
  }
}
