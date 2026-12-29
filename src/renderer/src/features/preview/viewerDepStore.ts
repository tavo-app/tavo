// 查看器包（3D / PDF）下载状态的渲染层一侧（文件预览适配器 Task 3；下载闸界面在 Task 7 的 ViewerGate）。
//
// 窗口内每个包一份共享状态：同一个窗口里几个 PDF 节点同时显示下载闸，点任意一个，所有闸一起走进度、一起变成已装好。
// 主进程只把进度推给发起下载的窗口（viewer:downloadProgress），别的窗口照旧显示「需要下载」，点了会加入主进程同一个请求、
// 或在已装好时立刻成功。
//
// depReducer 是纯函数（单测钉着状态机）；createViewerDepStore(api) 可注入 api（单测用假的），useViewerDep 用 window.api.viewer
// 的单例。主进程只回错误码，句子由 downloadErrorKey(code) 指到词典 viewer.preview.dl.<code>（中英同表）。
//
// **取消是全局的**：主进程里同一个包同时只有一个下载任务，几个窗口点下载都加入它；任何一个窗口点「取消」，所有加入者都拿到 cancelled
// （Task 3 评审 m1，主进程 viewerDepsCore.ts 头注释同一句）。取消之后再点下载不会加入那个还在收尾的旧任务，而是等它收完重新下（m2）。
// **IPC 本身失败**（主进程抛了、准入拒绝——首启 / 闲置恢复时不让下）记成渲染层自己的 'local'，不说成「连不上下载服务器」（m3）。
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import type { ViewerBundleId, ViewerDownloadError, ViewerDownloadResult, ViewerProgress } from '../../../../shared/viewerDeps.ts'

/** 主进程的下载错误码 + 渲染层自己的 'local'（下载请求根本没送到 / 被准入拒绝，不是网络的事）。 */
export type DepFailure = ViewerDownloadError | 'local'

export type DepState =
  | { k: 'checking' }
  | { k: 'missing' }
  | { k: 'downloading'; received: number; total: number }
  | { k: 'installed' }
  | { k: 'failed'; code: DepFailure; status?: number }

export type DepEvent =
  | { t: 'status'; installed: boolean }
  | { t: 'start' }
  | { t: 'progress'; received: number; total: number }
  | { t: 'result'; r: ViewerDownloadResult | { ok: false; code: 'local' } }
  /** 终审 B2：「已装好」不死记——重试 / 页面里没有 __fp 时回到 checking 再问一次主进程（主进程按 path/mtime/size 缓存） */
  | { t: 'recheck' }

const MISSING: DepState = Object.freeze({ k: 'missing' })
const INSTALLED: DepState = Object.freeze({ k: 'installed' })
const CHECKING: DepState = Object.freeze({ k: 'checking' })

/** 没变化回同一个对象（useSyncExternalStore 按引用判断要不要重渲染）。 */
export function depReducer(s: DepState, e: DepEvent): DepState {
  switch (e.t) {
    case 'status':
      if (e.installed) return s.k === 'installed' ? s : INSTALLED
      // 迟到的「没装」不打断正在下载，也不盖掉闸上的失败原因
      return s.k === 'checking' || s.k === 'installed' ? MISSING : s
    case 'start':
      return s.k === 'downloading' || s.k === 'installed' ? s : { k: 'downloading', received: 0, total: 0 }
    case 'progress':
      if (s.k !== 'downloading' || e.received < s.received) return s
      if (e.received === s.received && e.total === s.total) return s
      return { k: 'downloading', received: e.received, total: e.total }
    case 'result':
      if (e.r.ok) return s.k === 'installed' ? s : INSTALLED
      if (s.k === 'installed') return s
      return 'status' in e.r && e.r.status !== undefined ? { k: 'failed', code: e.r.code, status: e.r.status } : { k: 'failed', code: e.r.code }
    case 'recheck':
      // 只重查「已装好」：正在下载 / 失败 / 没装的本来就会再问或由用户点下载
      return s.k === 'installed' ? CHECKING : s
  }
}

/** 0–100 的整数；不在下载、或还不知道总数时回 0。 */
export function pctOf(s: DepState): number {
  if (s.k !== 'downloading' || !(s.total > 0)) return 0
  return Math.max(0, Math.min(100, Math.floor((s.received * 100) / s.total)))
}

const DL_ERROR_KEY: Record<DepFailure, I18nKey> = {
  http: 'viewer.preview.dl.http',
  network: 'viewer.preview.dl.network',
  timeout: 'viewer.preview.dl.timeout',
  checksum: 'viewer.preview.dl.checksum',
  cancelled: 'viewer.preview.dl.cancelled',
  disk: 'viewer.preview.dl.disk',
  local: 'viewer.preview.dl.local'
}
/** 错误码 → 词典键；http 那句带 {status}。 */
export const downloadErrorKey = (code: DepFailure): I18nKey => DL_ERROR_KEY[code]

/** = preload 的 window.api.viewer。 */
export interface ViewerDepApi {
  status(id: ViewerBundleId): Promise<{ installed: boolean }>
  download(id: ViewerBundleId): Promise<ViewerDownloadResult>
  cancel(id: ViewerBundleId): Promise<void>
  onProgress(cb: (p: ViewerProgress) => void): () => void
}

export interface ViewerDepStore {
  get(id: ViewerBundleId): DepState
  subscribe(id: ViewerBundleId, cb: () => void): () => void
  /** 还在 checking / missing 且没有在问的，问一次主进程（几个闸同时挂上只问一次）。 */
  ensureChecked(id: ViewerBundleId): void
  /** 已装好的退回 checking 再问一次（终审 B2）；别的状态不动。 */
  recheck(id: ViewerBundleId): void
  download(id: ViewerBundleId): void
  cancel(id: ViewerBundleId): void
}

type Entry = { state: DepState; subs: Set<() => void>; asking: boolean }

export function createViewerDepStore(api: ViewerDepApi): ViewerDepStore {
  const entries = new Map<ViewerBundleId, Entry>()
  let listening = false
  const entry = (id: ViewerBundleId): Entry => {
    let e = entries.get(id)
    if (!e) {
      e = { state: { k: 'checking' }, subs: new Set(), asking: false }
      entries.set(id, e)
    }
    return e
  }
  const dispatch = (id: ViewerBundleId, ev: DepEvent): void => {
    const e = entry(id)
    const next = depReducer(e.state, ev)
    if (next === e.state) return
    e.state = next
    for (const cb of [...e.subs]) cb()
  }
  const listen = (): void => {
    if (listening) return
    listening = true
    // 整个窗口一个监听，按 id 分发；error 那条不用（结果从 download 的返回值来，带错误码）
    api.onProgress((p) => {
      if (p.phase !== 'error') dispatch(p.id, { t: 'progress', received: p.received, total: p.total })
    })
  }
  return {
    get: (id) => entry(id).state,
    subscribe(id, cb) {
      const e = entry(id)
      e.subs.add(cb)
      return () => { e.subs.delete(cb) }
    },
    ensureChecked(id) {
      const e = entry(id)
      if (e.asking || (e.state.k !== 'checking' && e.state.k !== 'missing')) return
      e.asking = true
      api.status(id).then(
        (r) => dispatch(id, { t: 'status', installed: r.installed === true }),
        () => dispatch(id, { t: 'status', installed: false }) // 查不到就当没装：点下载时主进程会先看装没装
      ).finally(() => { e.asking = false })
    },
    recheck(id) {
      dispatch(id, { t: 'recheck' })
      this.ensureChecked(id)
    },
    download(id) {
      const s = entry(id).state
      if (s.k === 'downloading' || s.k === 'installed') return
      listen()
      dispatch(id, { t: 'start' })
      api.download(id).then(
        (r) => dispatch(id, { t: 'result', r }),
        // IPC 本身失败（主进程那边抛了 / 准入拒绝）：是本机的事，不说成「连不上下载服务器」
        () => dispatch(id, { t: 'result', r: { ok: false, code: 'local' } })
      )
    },
    cancel(id) {
      api.cancel(id).catch(() => {})
    }
  }
}

let shared: ViewerDepStore | null = null
const sharedStore = (): ViewerDepStore => (shared ??= createViewerDepStore(window.api.viewer))

/** 下载闸用：拿到这个包在本窗口的共享状态；挂上时问一次装没装。 */
export function useViewerDep(id: ViewerBundleId): { state: DepState; download(): void; cancel(): void; recheck(): void } {
  const store = sharedStore()
  const subscribe = useCallback((cb: () => void) => store.subscribe(id, cb), [store, id])
  const state = useSyncExternalStore(subscribe, () => store.get(id))
  useEffect(() => { store.ensureChecked(id) }, [store, id])
  return useMemo(() => ({ state, download: () => store.download(id), cancel: () => store.cancel(id), recheck: () => store.recheck(id) }), [state, store, id])
}
