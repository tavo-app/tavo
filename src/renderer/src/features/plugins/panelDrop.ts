// 插件面板「外部文件拖入」的渲染层判断（2026-10-12，清单 drop）。纯函数 + 一个可注入事件源的拖拽跟踪器，不 import React / store。
//
// 为什么要跟踪「窗口里有没有文件在拖」：投放区只在拖文件时盖在声明了 drop 的面板上（平时不存在，不挡面板任何交互）。
// 判据：
// · 只认 dataTransfer.types 含 'Files'（画布拖节点、侧栏拖项目都不是 HTML5 文件拖拽，不受影响）；
// · enter/leave 计数归零 = 拖出了窗口；drop / dragend = 结束；
// · 面板 iframe 里注入的 DROP_BRIDGE 报 canvas-file-drag（文件从窗口边缘直接拖进 iframe 时宿主文档收不到事件）→ ping；
// · 兜底：计数为 0 时 idleMs 内没有任何 dragover 就当结束（漏掉的 leave / 在 iframe 里取消了拖拽）。
// 监听全部 capture + 不 preventDefault —— 只观察，不改变任何现有拖放行为。

export function hasFiles(types: ArrayLike<string> | null | undefined): boolean {
  if (!types) return false
  for (let i = 0; i < types.length; i++) if (types[i] === 'Files') return true
  return false
}

type DragLike = { dataTransfer?: { types?: ArrayLike<string> } | null }
type Timers = { set: (fn: () => void, ms: number) => unknown; clear: (h: unknown) => void }

export type FileDragTracker = {
  active: () => boolean
  subscribe: (fn: () => void) => () => void
  /** 面板 iframe 的桥报「有文件拖进来」 */
  ping: () => void
}

export function createFileDragTracker(
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  timers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) },
  idleMs = 3000
): FileDragTracker {
  let depth = 0
  let on = false
  let timer: unknown = null
  const subs = new Set<() => void>()
  const set = (v: boolean): void => {
    if (on === v) return
    on = v
    for (const f of [...subs]) f()
  }
  const arm = (): void => {
    if (timer !== null) timers.clear(timer)
    timer = null
    if (on && depth <= 0) timer = timers.set(() => { timer = null; depth = 0; set(false) }, idleMs)
  }
  const end = (): void => { depth = 0; if (timer !== null) timers.clear(timer); timer = null; set(false) }
  const onEnter = (e: Event): void => {
    if (!hasFiles((e as unknown as DragLike).dataTransfer?.types)) return
    depth++
    set(true)
    arm()
  }
  const onLeave = (e: Event): void => {
    if (!on || !hasFiles((e as unknown as DragLike).dataTransfer?.types)) return
    depth = Math.max(0, depth - 1)
    if (depth === 0) end()
  }
  const onOver = (e: Event): void => {
    if (!on || !hasFiles((e as unknown as DragLike).dataTransfer?.types)) return
    arm()
  }
  // drop / dragend 要**延后**收起：窗口捕获阶段先于 React 的根监听，这里同步收起会让投放区在 React 派发 drop 之前就卸载，
  // onDrop 永远跑不到（真机 CDP 抓到：宿主收到 drop、什么都没发生）。
  const endSoon = (): void => { timers.set(end, 0) }
  // 拖拽进行中不会有鼠标移动 / 按下事件；看到它们说明拖拽早已结束而我们漏了收尾（例如在别的窗口取消），立刻收起，别让投放区挡住面板
  const onPointer = (): void => { if (on) end() }
  const listeners: [string, (e: Event) => void][] = [['dragenter', onEnter], ['dragleave', onLeave], ['dragover', onOver], ['drop', endSoon], ['dragend', endSoon], ['mousemove', onPointer], ['pointerdown', onPointer]]
  return {
    active: () => on,
    subscribe(fn) {
      if (!subs.size) for (const [n, f] of listeners) target.addEventListener(n, f, true)
      subs.add(fn)
      return () => {
        subs.delete(fn)
        if (!subs.size) {
          for (const [n, f] of listeners) target.removeEventListener(n, f, true)
          end()
        }
      }
    },
    ping() {
      if (!subs.size) return
      set(true)
      arm()
    }
  }
}

export type DropResultLike = { name: string; ok: true; path: string; bytes: number } | { name: string; ok: false; code: string }

/** 结果汇总给宿主提示条：成功几个、失败的名字和原因码（取消的不算失败） */
export function dropSummary(results: readonly DropResultLike[]): { ok: number; failed: { name: string; code: string }[]; cancelled: number } {
  let ok = 0, cancelled = 0
  const failed: { name: string; code: string }[] = []
  for (const r of results) {
    if (r.ok) ok++
    else if (r.code === 'cancelled') cancelled++
    else failed.push({ name: r.name, code: r.code })
  }
  return { ok, failed, cancelled }
}

/** 已知的结果码（词典里各有一条 pluginShell.drop.err.<code>）；不认识的按 copy-failed 显示 */
export const DROP_CODES = ['too-many', 'total-too-large', 'ext', 'too-large', 'not-file', 'not-allowed', 'unreadable', 'disk-full', 'dest-invalid', 'changed', 'copy-failed', 'cancelled'] as const
export type DropCodeKnown = (typeof DROP_CODES)[number]
export function knownDropCode(code: string): DropCodeKnown {
  return (DROP_CODES as readonly string[]).includes(code) ? (code as DropCodeKnown) : 'copy-failed'
}

export function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0, v = n
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return (i === 0 ? String(Math.round(v)) : v >= 100 ? v.toFixed(0) : v.toFixed(1)) + ' ' + u[i]
}

/** 投放区显示的「支持 mp4 / mov · 单个 ≤ 4 GB」：按规则合并扩展名，最多列 8 个 */
export function acceptsText(rules: readonly { ext: string[]; maxBytes: number }[]): { ext: string; max: string } {
  const ext = [...new Set(rules.flatMap((r) => r.ext))]
  const max = Math.max(0, ...rules.map((r) => r.maxBytes))
  return { ext: ext.slice(0, 8).join(' / ') + (ext.length > 8 ? ' …' : ''), max: fmtBytes(max) }
}
