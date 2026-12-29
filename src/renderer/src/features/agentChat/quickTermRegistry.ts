// 对话快捷终端的注册表（2026-12-21）：每个对话最多四个终端（2026-12-28 起，之前一个），键见 quickTermTabs.ts。纯逻辑——不 import xterm、不碰 DOM、不读 store；
// pty 通道与「屏幕」（真的那个是 quickTerm.ts 里的 xterm + 它的宿主节点）都从外面给，单测用假的。
//
// 为什么放在工作栏组件之外：工作栏子树会整个重挂（切看板 / 分屏再回来、对话移出画布视野被裁剪卸载），终端的进程和已有输出不能跟着没。
// 面板挂载时只把屏幕的宿主节点接进来、卸载时摘下去；这里的条目只在三种时候销毁：对话被关掉（sweep）或用户关掉那个页签（close）、「结束并重开」（restart，
// 换一个 pty、屏幕留着清空）、应用退出（主进程自己收 pty）。
//
// 「在跑 / 跑完」用现成的 pty.busyByIds（主进程一次 `ps -axo ppid=`，自带 1.5 秒缓存）判：只在有快捷终端、且它刚有过输入 / 输出或正在跑时才查，
// 静着的终端不查——没人往里敲字，就不会有新命令开始。面板看不见时照查（这里不知道也不关心面板在不在）。
import { TERM_MARK_IDLE, termMarkAfter, termMarkOf, type TermMark, type TermMarkState } from './quickTermMark.ts'
import { termConvOf, termsMark, termsOf } from './quickTermTabs.ts'

/** 两次查「在不在跑」之间隔多久 */
export const QUICK_TERM_POLL_MS = 1500
/** 最后一次输入 / 输出之后还接着查多久（命令敲下去到子进程起来、跑完到提示符回来，都落在这段里） */
export const QUICK_TERM_ACTIVE_MS = 4000
/** 用户一个键都没按过、却连着这么多次查到「在跑」：这个 shell 自己带着常驻子进程（提示符主题的后台助手之类），
 *  「有子进程 = 在跑」对它不成立，这个终端不再给记号（重开后重新判） */
export const QUICK_TERM_NOISY_POLLS = 6

export interface QuickTermPty {
  create(opts: { cwd: string; cols: number; rows: number }): Promise<{ id: string }>
  write(id: string, data: string): void
  resize(id: string, cols: number, rows: number): void
  kill(id: string): void
  onData(id: string, cb: (data: string) => void): () => void
  onExit(id: string, cb: (code: number) => void): () => void
  busyByIds(ids: string[]): Promise<string[]>
}
export interface QuickTermScreen {
  write(data: string): void
  /** 清屏（留着当前行） */
  clear(): void
  /** 整个复位：重开时用 */
  reset(): void
  size(): { cols: number; rows: number }
  dispose(): void
}
export interface QuickTermIo {
  /** 用户在屏幕里敲的 / 粘贴的 */
  input(data: string): void
  resized(cols: number, rows: number): void
}
/** starting = shell 正在起；live = 在用；exited = shell 自己退了（敲了 exit）；failed = 没起起来（目录不在了等） */
export type QuickTermStatus = 'starting' | 'live' | 'exited' | 'failed'
export interface QuickTermDeps<S extends QuickTermScreen> {
  pty: QuickTermPty
  screen(convId: string, io: QuickTermIo): S
  /** shell 自己退出后留在屏幕里的那行话 */
  exitNote(): string
  /** 没起起来时留在屏幕里的那行话 */
  failNote(reason: string): string
  now?: () => number
  /** 定时器（单测手动拨）；返回取消函数 */
  later?: (fn: () => void, ms: number) => () => void
}
interface Entry<S> {
  cwd: string
  screen: S
  ptyId: string | null
  status: QuickTermStatus
  /** 每起一次 shell 加一：迟到的 create 结果认不认，看它 */
  gen: number
  mark: TermMarkState
  viewing: boolean
  off: (() => void)[]
  activeUntil: number
  typed: boolean
  untypedBusy: number
  noisy: boolean
}

export function createQuickTermRegistry<S extends QuickTermScreen>(deps: QuickTermDeps<S>) {
  const now = deps.now ?? (() => Date.now())
  const later =
    deps.later ??
    ((fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms)
      return () => clearTimeout(t)
    })
  const entries = new Map<string, Entry<S>>()
  /** 每段对话此刻看的是哪一个 */
  const current = new Map<string, string>()
  const listeners = new Set<() => void>()
  let version = 0
  const notify = (): void => {
    version++
    for (const f of [...listeners]) f()
  }
  let cancelPoll: (() => void) | null = null
  const of = (conv: string): string[] => termsOf([...entries.keys()], conv)
  const currentOf = (conv: string): string | null => current.get(conv) ?? of(conv)[0] ?? null
  const markOf = (id: string): TermMark => {
    const e = entries.get(id)
    return e ? termMarkOf(e.mark) : null
  }

  const detach = (e: Entry<S>): void => {
    for (const f of e.off) f()
    e.off = []
  }
  const setMark = (e: Entry<S>, next: TermMarkState): boolean => {
    if (next === e.mark) return false
    e.mark = next
    return true
  }
  const wantsPoll = (e: Entry<S>): boolean =>
    e.status === 'live' && !!e.ptyId && !e.noisy && (e.mark.running || e.untypedBusy > 0 || now() < e.activeUntil)
  const arm = (): void => {
    if (cancelPoll || ![...entries.values()].some(wantsPoll)) return
    cancelPoll = later(() => {
      cancelPoll = null
      void poll()
    }, QUICK_TERM_POLL_MS)
  }
  const touch = (e: Entry<S>): void => {
    e.activeUntil = now() + QUICK_TERM_ACTIVE_MS
    arm()
  }
  /** 查一轮。查不到（通道报错）当成「不知道」，什么都不改 */
  async function poll(): Promise<void> {
    const asked = [...entries.values()].filter(wantsPoll)
    if (!asked.length) return
    const ids = asked.map((e) => e.ptyId as string)
    const busy = await deps.pty.busyByIds(ids).then(
      (l) => new Set(l),
      () => null
    )
    let changed = false
    if (busy)
      asked.forEach((e, i) => {
        // 等结果的时候它被重开 / 关掉了：这份结果是上一个 pty 的
        if (e.ptyId !== ids[i] || e.status !== 'live') return
        const isBusy = busy.has(ids[i])
        if (!e.typed) {
          e.untypedBusy = isBusy ? e.untypedBusy + 1 : 0
          if (e.untypedBusy >= QUICK_TERM_NOISY_POLLS) {
            e.noisy = true
            e.untypedBusy = 0
          }
          return
        }
        if (setMark(e, termMarkAfter(e.mark, { k: 'busy', busy: isBusy, viewing: e.viewing }))) changed = true
      })
    if (changed) notify()
    arm()
  }

  function start(id: string, e: Entry<S>): void {
    const gen = ++e.gen
    e.status = 'starting'
    e.ptyId = null
    e.typed = false
    e.untypedBusy = 0
    e.noisy = false
    setMark(e, TERM_MARK_IDLE)
    const { cols, rows } = e.screen.size()
    deps.pty.create({ cwd: e.cwd, cols, rows }).then(
      (r) => {
        // 等的时候对话关了，或又点了一次重开：这个 shell 没人要了
        if (entries.get(id) !== e || e.gen !== gen) {
          deps.pty.kill(r.id)
          return
        }
        e.ptyId = r.id
        e.status = 'live'
        e.off = [
          deps.pty.onData(r.id, (data) => {
            e.screen.write(data)
            touch(e)
          }),
          deps.pty.onExit(r.id, () => {
            if (e.ptyId !== r.id) return
            detach(e)
            e.ptyId = null
            e.status = 'exited'
            setMark(e, TERM_MARK_IDLE)
            e.screen.write('\r\n' + deps.exitNote() + '\r\n')
            notify()
          })
        ]
        // 起 shell 的那一会儿面板可能被拖过大小
        const size = e.screen.size()
        if (size.cols !== cols || size.rows !== rows) deps.pty.resize(r.id, size.cols, size.rows)
        touch(e)
        notify()
      },
      (err: unknown) => {
        if (entries.get(id) !== e || e.gen !== gen) return
        e.status = 'failed'
        e.screen.write(deps.failNote(err instanceof Error ? err.message : String(err)) + '\r\n')
        notify()
      }
    )
  }

  function restart(id: string): void {
    const e = entries.get(id)
    if (!e) return
    detach(e)
    if (e.ptyId) deps.pty.kill(e.ptyId)
    e.screen.reset()
    start(id, e)
    notify()
  }

  function close(id: string): void {
    const e = entries.get(id)
    if (!e) return
    const conv = termConvOf(id),
      at = of(conv).indexOf(id),
      was = currentOf(conv)
    entries.delete(id)
    // 关的是正看着的那个：换到它右边的，没有就左边的
    const rest = of(conv)
    if (!rest.length) current.delete(conv)
    else if (was === id) current.set(conv, rest[Math.min(at, rest.length - 1)])
    detach(e)
    e.gen++
    if (e.ptyId) deps.pty.kill(e.ptyId)
    e.ptyId = null
    e.screen.dispose()
    notify()
  }

  return {
    subscribe(fn: () => void): () => void {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    version: (): number => version,
    has: (id: string): boolean => entries.has(id),
    ids: (): string[] => [...entries.keys()],
    ptyIdOf: (id: string): string | null => entries.get(id)?.ptyId ?? null,
    statusOf: (id: string): QuickTermStatus | null => entries.get(id)?.status ?? null,
    screenOf: (id: string): S | null => entries.get(id)?.screen ?? null,
    markOf,
    /** 一段对话的几个终端（按开的先后）、正看着哪个、合起来的小记号 */
    of,
    currentOf,
    markOfAll: (conv: string): TermMark => termsMark(of(conv).map(markOf)),
    select(id: string): void {
      const conv = termConvOf(id)
      if (!entries.has(id) || currentOf(conv) === id) return
      current.set(conv, id)
      notify()
    },
    /** 这个终端：第一次才建屏幕、起 shell，并换到它；之后（面板重挂）拿到的是同一个 */
    ensure(id: string, cwd: string): S {
      const had = entries.get(id)
      if (had) return had.screen
      const io: QuickTermIo = {
        input: (data) => {
          const e = entries.get(id)
          if (!e) return
          if (e.status === 'live' && e.ptyId) {
            e.typed = true
            e.untypedBusy = 0
            deps.pty.write(e.ptyId, data)
            touch(e)
          } else if (e.status === 'exited' || e.status === 'failed') restart(id)
          // starting：shell 还没起来，这一下不要（起来之前敲的字没处去）
        },
        resized: (cols, rows) => {
          const e = entries.get(id)
          if (e?.ptyId) deps.pty.resize(e.ptyId, cols, rows)
        }
      }
      const e: Entry<S> = {
        cwd,
        screen: deps.screen(id, io),
        ptyId: null,
        status: 'starting',
        gen: 0,
        mark: TERM_MARK_IDLE,
        viewing: false,
        off: [],
        activeUntil: 0,
        typed: false,
        untypedBusy: 0,
        noisy: false
      }
      entries.set(id, e)
      current.set(termConvOf(id), id)
      start(id, e)
      notify()
      return e.screen
    },
    /** 人在不在看这个终端（面板开着、看得见、停在终端页、选中的是它）。回来的那一下蓝点消失 */
    setViewing(id: string, viewing: boolean): void {
      const e = entries.get(id)
      if (!e || e.viewing === viewing) return
      e.viewing = viewing
      if (viewing && setMark(e, termMarkAfter(e.mark, { k: 'view' }))) notify()
    },
    clear(id: string): void {
      entries.get(id)?.screen.clear()
    },
    /** 结束并重开：杀掉现在的 shell（连同它底下的进程），屏幕清空，原目录再起一个 */
    restart,
    /** 用户关掉这个页签，或对话被关掉：杀进程、丢屏幕 */
    close,
    /** 对话还在不在由调用方判（quickTerm.ts 读 store）；不在了的一律 close */
    sweep(alive: (id: string) => boolean): void {
      for (const id of [...entries.keys()]) if (!alive(id)) close(id)
    },
    /** 单测用：立刻查一轮 */
    poll
  }
}
export type QuickTermRegistry<S extends QuickTermScreen> = ReturnType<typeof createQuickTermRegistry<S>>
