// 低倍缩放内容 LOD（2026-10-22，画布流畅度 P2）。
//
// 画布落定缩放（`canvasCommittedScale`，手势停 160ms 后才更新）< LOD_SCALE 时，终端 / AI 对话 / 代码与 Markdown 预览
// 的内容区换成一张快照：内容区 `content-visibility: hidden`（组件、会话、PTY、订阅全活着，只是不排版不绘制；
// 这个属性不继承，切换时不用整片子树重算样式——P1 量过 pointer-events 那种继承属性切一次 200ms 级），
// 上面盖快照 <img>。上限实验（内容完全不画）：GPU 进程 −40~70%。
//
// 快照从哪来：节点正以当前缩放画在屏上时，主进程截本窗口、按节点矩形裁切（canvas:lodCapture）——换上去的就是刚才的像素。
//   · 进入 LOD 的那一刻：屏上所有符合条件的节点保持活着（developing），截完再换，不闪占位；
//   · LOD 中平移进来的 / 内容变了（MutationObserver 标脏）的：停手（canvasMotion 解冻）后「显影」——
//     恢复绘制、等两帧、截、再盖上；同一节点 DEVELOP_EVERY_MS 内不重复显影。
//   · 只截完全在视口里、9 个采样点最上层都是它自己的节点（被浮层 / 别的节点盖住的不截，免得把别人拍进去）。
//   · **没有快照就保持活着**，不盖占位；「色块 + 名字」只给屏幕上小于 TINY_PX 的。
// 不降级：选中、最大化、含焦点（正在输入 / 终端聚焦）、看板 / 浮窗、屏幕上小于 TINY_PX 的只画占位（不截）。
// 快照只在内存（LRU），不落盘。应急关闭：localStorage['eas.contentLod']='0'（重载生效）。

import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { useStore } from '../../store'
import { canvasMoving, subscribeCanvasMotion } from './canvasMotion'

export const LOD_SCALE = 0.5
/** 屏幕上最短边小于这个像素：只画色块 + 名字（LibTV 同一阈值） */
export const TINY_PX = 56
const DEVELOP_EVERY_MS = 15_000
const CACHE_MAX = 200
const FLAG = 'eas.contentLod'

let disabled: boolean | null = null
export function contentLodEnabled(): boolean {
  if (disabled === null) {
    try {
      disabled = localStorage.getItem(FLAG) === '0'
    } catch {
      disabled = false
    }
  }
  return !disabled
}

/** 画布是否处于低倍缩放 LOD（落定缩放 < LOD_SCALE） */
export function useCanvasLodOn(): boolean {
  return useStore((s) => contentLodEnabled() && s.viewMode === 'canvas' && s.canvasCommittedScale < LOD_SCALE)
}

// ── 快照缓存 + 每个节点的「正在显影」标记 ─────────────────────────────
interface Snap {
  url: string
  at: number
}
const snaps = new Map<string, Snap>()
const developing = new Set<string>()
const dirty = new Set<string>()
const subs = new Map<string, Set<() => void>>()
const emit = (key: string): void => subs.get(key)?.forEach((cb) => cb())
/** 快照代数：整体作废（dropAll）时 +1；截图途中代数变了 = 拿回来的是旧外观，扔掉 */
let generation = 0

function putSnap(key: string, url: string): void {
  snaps.delete(key)
  snaps.set(key, { url, at: Date.now() })
  dirty.delete(key)
  while (snaps.size > CACHE_MAX) {
    const oldest = snaps.keys().next().value as string
    snaps.delete(oldest)
    emit(oldest)
  }
}

function dropSnap(key: string): void {
  if (snaps.delete(key)) emit(key)
}

/** 全部作废：外观变了（主题 / 对话字号 / 卡片尺寸 / 语言），或退出 LOD（下次进来内容早变了，旧图不能复活） */
function dropAll(): void {
  generation++
  const keys = [...snaps.keys()]
  snaps.clear()
  dirty.clear()
  keys.forEach(emit)
}

/**
 * 节点内容变了、但 DOM 里看不出来（终端是 canvas 绘制，PTY 输出不改 DOM）：由内容组件自己报。
 * 只是往集合里加一个键，输出再密也不贵。
 */
export function markLodDirty(key: string): void {
  if (lodOn && snaps.has(key)) dirty.add(key)
}

interface NodeState {
  url: string | null
  developing: boolean
}
const stateCache = new Map<string, NodeState>()
function nodeState(key: string): NodeState {
  const url = snaps.get(key)?.url ?? null
  const dev = developing.has(key)
  const prev = stateCache.get(key)
  if (prev && prev.url === url && prev.developing === dev) return prev
  const next = { url, developing: dev }
  stateCache.set(key, next)
  return next
}

// ── 登记：每个能降级的节点 ─────────────────────────────────────────────
interface Entry {
  /** 内容区（量屏幕矩形、做遮挡采样、截图范围） */
  el: () => HTMLElement | null
  /** 此刻不许降级（选中 / 最大化 / 含焦点 / 看板 …） */
  pinned: () => boolean
}
const entries = new Map<string, Entry>()

/** 节点卸掉（关闭 / 移走）：下一个微任务还没重新登记就清掉它的快照与缓存，不留内存 */
function forgetLater(key: string): void {
  queueMicrotask(() => {
    if (entries.has(key)) return
    snaps.delete(key)
    dirty.delete(key)
    developing.delete(key)
    stateCache.delete(key)
    if (!subs.get(key)?.size) subs.delete(key)
  })
}

function screenRect(el: HTMLElement): DOMRect | null {
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0 ? r : null
}

/** 完全在画布视口里、9 个采样点最上层都在这个节点里 = 截得干净 */
function capturable(el: HTMLElement, vr: DOMRect): DOMRect | null {
  const r = screenRect(el)
  if (!r || Math.min(r.width, r.height) < TINY_PX) return null
  if (r.left < vr.left || r.top < vr.top || r.right > vr.right || r.bottom > vr.bottom) return null
  for (const fx of [0.08, 0.5, 0.92])
    for (const fy of [0.08, 0.5, 0.92]) {
      const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy)
      if (!hit || !el.contains(hit)) return null
    }
  return r
}

const twoFrames = (): Promise<void> => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res())))

let busy = false
/** 忙的时候进来的请求不丢：记下来，这一批做完再跑一次（force 取或） */
let pending: { force: boolean } | null = null
/** 一批最多截几个（主进程逐张裁切编码，太多会占住主进程） */
const BATCH_MAX = 16

/**
 * 显影一批节点：先标「显影中」（内容区恢复绘制），等两帧画好，截，换上快照。
 * 自动挑视口里的：force = 全部重拍；否则没有快照的、脏了且过了节流的。
 * 镜头在动就不做（停手时 canvasMotion 会再叫）；截图途中镜头动了 / 外观作废了，拿回来的全扔掉。
 */
async function develop(force = false): Promise<void> {
  if (!contentLodEnabled() || !lodOn) return
  if (busy || canvasMoving()) {
    pending = { force: force || !!pending?.force }
    return
  }
  const vpEl = document.querySelector<HTMLElement>('.canvas-viewport')
  if (!vpEl) return
  const vr = vpEl.getBoundingClientRect()
  const now = Date.now()
  const pick = [...entries.keys()]
    .filter((k) => {
      const e = entries.get(k)
      if (!e || e.pinned()) return false
      const el = e.el()
      if (!el) return false
      const r = screenRect(el)
      if (!r || r.right < vr.left || r.left > vr.right || r.bottom < vr.top || r.top > vr.bottom) return false
      if (Math.min(r.width, r.height) < TINY_PX) return false
      const s = snaps.get(k)
      return force || !s || (dirty.has(k) && now - s.at >= DEVELOP_EVERY_MS)
    })
    .slice(0, BATCH_MAX)
  if (!pick.length) return
  busy = true
  const gen = generation
  const vp0 = useStore.getState().canvas.viewport
  const stale = (): boolean => canvasMoving() || generation !== gen || !lodOn || useStore.getState().canvas.viewport !== vp0
  try {
    for (const k of pick) developing.add(k)
    pick.forEach(emit)
    await twoFrames()
    if (stale()) {
      pending = { force: force || !!pending?.force }
      return
    }
    const shots: { key: string; r: DOMRect }[] = []
    for (const k of pick) {
      const el = entries.get(k)?.el()
      const r = el && capturable(el, vr)
      if (r) shots.push({ key: k, r })
    }
    if (shots.length) {
      const urls = await window.api.perf.lodCapture(shots.map(({ r }) => ({ x: r.left, y: r.top, w: r.width, h: r.height }))).catch(() => null)
      // 截图途中镜头动了 / 外观作废 / 退出 LOD：裁出来的是别的画面，一张都不要
      if (urls && !stale()) shots.forEach(({ key }, i) => { const u = urls[i]; if (u && entries.has(key)) putSnap(key, u) })
      else pending = { force: force || !!pending?.force }
    }
  } finally {
    for (const k of pick) developing.delete(k)
    pick.forEach(emit)
    busy = false
    // 这一批截满了上限、还有没轮到的：接着来
    if (pick.length === BATCH_MAX && !pending) pending = { force: false }
    const next = pending
    pending = null
    if (next) requestAnimationFrame(() => void develop(next.force))
  }
}

// ── LOD 开关与停手触发 ─────────────────────────────────────────────────
let lodOn = false
let wired = false
function wire(): void {
  if (wired || typeof window === 'undefined') return
  wired = true
  const sync = (): void => {
    const s = useStore.getState()
    const on = contentLodEnabled() && s.viewMode === 'canvas' && s.canvasCommittedScale < LOD_SCALE
    if (on === lodOn) return
    lodOn = on
    // 进 LOD：屏上的节点此刻正活着（没快照就活着），全部重拍；还在动就等停手（develop 里记 pending）。
    // 出 LOD：快照全部作废——下次进来内容早变了，旧图不能复活
    if (on) void develop(true)
    else {
      pending = null
      dropAll()
    }
  }
  useStore.subscribe(sync)
  // 停手：补拍（含进 LOD 时因为还在动而记下的那次）
  subscribeCanvasMotion(() => {
    if (lodOn && !canvasMoving()) {
      const next = pending
      pending = null
      void develop(!!next?.force)
    }
  })
  // 主题 / 字号 / 语言一换，快照全是旧外观：作废，停着就立刻重拍（body 的类不看——冻结每次手势都在切）
  new MutationObserver(() => {
    if (!snaps.size && !lodOn) return
    dropAll()
    if (lodOn) requestAnimationFrame(() => void develop(true))
  }).observe(document.documentElement, { attributes: true })
  // 内容一直在变（流式回复、终端输出）：停着也定期补拍脏的
  window.setInterval(() => {
    if (lodOn && dirty.size) void develop(false)
  }, DEVELOP_EVERY_MS)
  sync()
  // 验收钩子：只在验证实例（preload 读 EAS_VERIFY=1）里挂，正式包没有
  if ((window as unknown as { __easVerify?: boolean }).__easVerify) { (window as unknown as Record<string, unknown>).__contentLod = __lodDebug; (window as unknown as Record<string, unknown>).__contentLodCoverage = lodCoverage }
}

const NO_SUB = (): (() => void) => () => undefined

/**
 * 节点侧：登记自己，返回这次渲染该怎么画。
 * - 'live'：正常；'snap'：盖快照；'tiny'：盖色块 + 名字
 * `bodyRef` 是内容区（降级时给它 content-visibility:hidden，并盯它的变化标脏）。
 */
export function useContentLod(
  key: string | null,
  bodyRef: { current: HTMLElement | null },
  pinned: boolean,
  screenMinPx: number
): { mode: 'live' | 'snap' | 'tiny'; url: string | null } {
  const on = useCanvasLodOn()
  useEffect(wire, [])
  const subscribe = useCallback(
    (cb: () => void) => {
      if (!key) return () => undefined
      let set = subs.get(key)
      if (!set) subs.set(key, (set = new Set()))
      set.add(cb)
      return () => set!.delete(cb)
    },
    [key]
  )
  const st = useSyncExternalStore(key ? subscribe : NO_SUB, () => (key ? nodeState(key) : IDLE_STATE))
  // 每次渲染刷新登记（pinned 跟着最新值）；卸载时没再登记就清快照
  useLayoutEffect(() => {
    if (!key) return
    entries.set(key, { el: () => bodyRef.current, pinned: () => pinned })
    return () => {
      entries.delete(key)
      forgetLater(key)
    }
  })
  // 内容变化 → 标脏（降级中也会变：组件活着，只是不绘制）；终端那种不改 DOM 的由组件调 markLodDirty
  useEffect(() => {
    const body = bodyRef.current
    if (!key || !body || !on) return
    const mo = new MutationObserver(() => {
      if (!dirty.has(key)) dirty.add(key)
    })
    mo.observe(body, { childList: true, subtree: true, characterData: true })
    // 内容区尺寸变了（改节点大小）：旧快照会被拉伸，丢掉、先回活内容，停手再拍
    let first = true
    const ro = new ResizeObserver(() => {
      if (first) return void (first = false)
      dropSnap(key)
    })
    ro.observe(body)
    return () => {
      mo.disconnect()
      ro.disconnect()
    }
  }, [key, on, bodyRef])
  if (!key || !on || pinned || st.developing) return LIVE
  if (screenMinPx < TINY_PX) return { mode: 'tiny', url: null }
  // **没有快照就保持活着**（不盖占位）：半出视口 / 被遮住 / 刚平移进来还没拍的节点，看得见就得是真内容；
  // 停手后完整进了视口会被补拍。占位只给小到看不清的（上一行）。第一版没快照就盖占位，0.39 倍时 12 个里 8 个成了色块
  return st.url ? { mode: 'snap', url: st.url } : LIVE
}

const IDLE_STATE: NodeState = { url: null, developing: false }
const LIVE = { mode: 'live' as const, url: null }

/** 焦点是否在这个元素里（正在输入 / 终端聚焦的节点不降级） */
export function useFocusWithin(ref: { current: HTMLElement | null }): boolean {
  const [inside, setInside] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const sync = (): void => setInside(el.contains(document.activeElement))
    // focusout 时 activeElement 还没换到新目标，下一帧再看
    const later = (): void => void requestAnimationFrame(sync)
    sync()
    el.addEventListener('focusin', sync)
    el.addEventListener('focusout', later)
    return () => {
      el.removeEventListener('focusin', sync)
      el.removeEventListener('focusout', later)
    }
  }, [ref])
  return inside
}

/**
 * 仅验收用（__contentLodCoverage）：此刻每个登记节点属于哪一类——
 * pinned 不降级 · offscreen 不在视口 · tiny 屏上太小 · clipped 被视口边缘切掉一部分 · occluded 完整在视口里但被浮层 / 别的节点盖住 · ok 能截；
 * 外加是否已有快照 / 正在盖遮罩。用来量「低倍缩放时有多少节点拿到快照」，别用在产品逻辑里。
 */
export function lodCoverage(): { total: number; classes: Record<string, number>; withSnap: number; byClass: Record<string, { n: number; snap: number }> } {
  const vpEl = document.querySelector<HTMLElement>('.canvas-viewport')
  const vr = vpEl?.getBoundingClientRect()
  const classes: Record<string, number> = {}
  const byClass: Record<string, { n: number; snap: number }> = {}
  let withSnap = 0
  for (const [k, e] of entries) {
    const el = e.el()
    let cls = 'gone'
    if (el && vr) {
      const r = screenRect(el)
      if (e.pinned()) cls = 'pinned'
      else if (!r || r.right < vr.left || r.left > vr.right || r.bottom < vr.top || r.top > vr.bottom) cls = 'offscreen'
      else if (Math.min(r.width, r.height) < TINY_PX) cls = 'tiny'
      else if (r.left < vr.left || r.top < vr.top || r.right > vr.right || r.bottom > vr.bottom) cls = 'clipped'
      else cls = capturable(el, vr) ? 'ok' : 'occluded'
    }
    classes[cls] = (classes[cls] ?? 0) + 1
    const has = snaps.has(k)
    if (has) withSnap++
    const b = (byClass[cls] ??= { n: 0, snap: 0 })
    b.n++
    if (has) b.snap++
  }
  return { total: entries.size, classes, withSnap, byClass }
}

/** 仅测试 / 验收用 */
export function __lodDebug(): { snaps: number; developing: number; dirty: number; entries: number; on: boolean } {
  return { snaps: snaps.size, developing: developing.size, dirty: dirty.size, entries: entries.size, on: lodOn }
}
