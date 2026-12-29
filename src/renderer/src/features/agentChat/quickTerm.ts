// 对话快捷终端的真家伙（2026-12-21）：把 quickTermRegistry.ts 的注册表接上真的 pty 通道与 xterm。
//
// 每个终端 = 一个 xterm + 它自己的宿主节点（不归 React 管）+ 一个 pty，存在模块级的注册表里；一段对话最多四个（键见 quickTermTabs.ts）。
// 工作栏的终端页（ShelfTerminal.tsx）挂载时把宿主节点接进自己的容器、卸载时放回停放处，不销毁——工作栏子树重挂（切看板 / 分屏、
// 对话移出视野被裁剪卸载）时进程与输出都还在。宿主节点不用时停在 body 上一个藏起的容器里：一直留在文档里，xterm 不用重新 open。
//
// 这里不跑每帧的东西（03b「工作栏附属槽」④ 的精神）：重排行列只在宿主尺寸变了（ResizeObserver，去抖）时做一次，宿主藏着（0 尺寸）不排。
// 关对话的清理：订阅 store，叶子不在任何标签里了（或不再是对话）就 close——所有删除路径（关节点、关标签、移除项目、换内容）走的都是 tabs，
// 不用在每条路径上各接一次。
import { useSyncExternalStore } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { useStore } from '../../store'
import { collectLeaves } from '../../layout'
import { t } from '../../i18n'
import { resolveTheme, xtermTheme } from '../../themes'
import { isUnscaled, scaleOf, unscaleClient } from '../terminal/zoomCoords'
import { createQuickTermRegistry, type QuickTermIo, type QuickTermScreen } from './quickTermRegistry.ts'
import type { TermMark } from './quickTermMark.ts'
import { focusSoon } from './focusSoon.ts'
import { nextTermId, termConvOf } from './quickTermTabs.ts'

/** 临时终端，不是长跑的工作台：回看约二三十屏就够，每个对话的固定成本也小（画布终端是 5000） */
export const QUICK_TERM_SCROLLBACK = 2000
/** 宿主尺寸变了之后等多久再重排行列（拖面板大小时合成一次） */
const FIT_DEBOUNCE_MS = 100
/** 对话没了之后等多久再清（一次操作里叶子先摘后放的那种中间状态不算数） */
const SWEEP_DELAY_MS = 300
export interface ShelfTermScreen extends QuickTermScreen {
  /** 把宿主节点接进这个容器（已经在里面就什么都不做） */
  mount(container: HTMLElement): void
  /** 容器要没了：宿主节点还在它里面就放回停放处 */
  unmount(container: HTMLElement): void
  focus(): void
  retheme(): void
  /** 当前选中的文字（只读；验收脚本核对「缩放下拖选没选偏」用） */
  selection(): string
  /** 整个缓冲区的文字（含回看；折行接回一行。只读，验收脚本用） */
  text(): string
}

let park: HTMLDivElement | null = null
function parking(): HTMLDivElement {
  if (!park) {
    park = document.createElement('div')
    park.hidden = true
    park.inert = true
    park.setAttribute('data-shelf-term-park', '')
    document.body.appendChild(park)
  }
  return park
}
/** 能不拔就不拔（moveBefore 保住焦点与滚动位置）；没有这个接口就普通挪 */
function move(el: HTMLElement, to: HTMLElement): void {
  if (el.parentElement === to) return
  const host = to as HTMLElement & { moveBefore?: (el: Node, anchor: Node | null) => void }
  if (el.isConnected && host.isConnected && host.moveBefore) host.moveBefore(el, null)
  else host.appendChild(el)
}
const theme = () => xtermTheme(resolveTheme(useStore.getState().theme))

function makeScreen(io: QuickTermIo): ShelfTermScreen {
  const host = document.createElement('div')
  host.className = 'cs-term-host'
  host.setAttribute('data-shelf-term-host', '')
  // 终端里的 Esc 是给 shell / vim 的：工作栏的「Esc 退一层」不接（ConversationShelf 认这个标记）
  host.setAttribute('data-esc-local', '')
  parking().appendChild(host)
  const term = new Terminal({
    theme: theme(),
    fontFamily: '"SF Mono", Menlo, Monaco, "Cascadia Code", "Cascadia Mono", Consolas, "Courier New", monospace',
    fontSize: 13, /* ac-fs-allow: 终端是等宽输出区，跟对话正文字号缩放会破坏列宽；画布缩放由所在的槽整体带着 */
    lineHeight: 1.25,
    minimumContrastRatio: 4.5,
    cursorBlink: true,
    macOptionIsMeta: true,
    scrollback: QUICK_TERM_SCROLLBACK,
    allowTransparency: true
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  let opened = false
  let disposed = false
  let fitTimer = 0

  // 复制 / 全选 / 粘贴：口径同画布终端（TerminalView）——Ctrl+C 没选区时照发中断；⌘V 自己走 paste 管线并拦掉原生那一次
  const isMac = window.api.platform === 'darwin'
  term.attachCustomKeyEventHandler((e): boolean => {
    if (e.type !== 'keydown') return true
    const mod = isMac ? e.metaKey : e.ctrlKey
    const k = e.key.toLowerCase()
    if (mod && k === 'c' && term.hasSelection()) {
      e.preventDefault()
      void window.api.clipboard.writeText(term.getSelection())
      term.clearSelection()
      return false
    }
    if (isMac && e.metaKey && k === 'a') {
      e.preventDefault()
      term.selectAll()
      return false
    }
    if (isMac && e.metaKey && k === 'v') {
      e.preventDefault()
      void window.api.clipboard.readText().then((text) => {
        if (text && !disposed) term.paste(text)
      })
      return false
    }
    return true
  })
  const inputDisp = term.onData((data) => io.input(data))
  const resizeDisp = term.onResize(({ cols, rows }) => io.resized(cols, rows))

  // 槽跟着画布缩放、面板自己还有最小显示比例（.cs-window 的 transform）：xterm 按没缩放的格子算行列，点哪都偏。
  // 事件进 xterm 之前把坐标换回没缩放的（做法与换算同 TerminalView，见 terminal/zoomCoords.ts）。只在按下 / 进入时量，不进 mousemove
  let scale = 1
  let edge: { left: number; top: number } | null = null
  const measure = (): void => {
    const screen = host.querySelector<HTMLElement>('.xterm-screen')
    if (!screen) {
      edge = null
      return
    }
    const rect = screen.getBoundingClientRect()
    scale = scaleOf(rect.width, screen.offsetWidth)
    edge = { left: rect.left, top: rect.top }
  }
  const fix = (e: Event): void => {
    const m = e as MouseEvent
    if (m.type === 'mousedown' || m.type === 'mouseenter' || m.type === 'contextmenu') measure()
    if (!edge || isUnscaled(scale)) return
    Object.defineProperty(m, 'clientX', { value: unscaleClient(m.clientX, edge.left, scale), configurable: true })
    Object.defineProperty(m, 'clientY', { value: unscaleClient(m.clientY, edge.top, scale), configurable: true })
  }
  const MOUSE = ['mouseenter', 'mousedown', 'mousemove', 'mouseup', 'click', 'dblclick', 'contextmenu']
  for (const type of MOUSE) host.addEventListener(type, fix, true)

  const fitNow = (): void => {
    fitTimer = 0
    // 藏着（停放处 / 面板切到别的页 / 工作栏收起：0 尺寸）不排——排了就是 0 列
    if (disposed || !host.isConnected || !host.offsetWidth || !host.offsetHeight) return
    if (!opened) {
      term.open(host)
      opened = true
    }
    try {
      fit.fit()
    } catch {
      // 尺寸还没定：下一次尺寸变化会再来
    }
    // 藏起再露出来，浏览器可能把滚动条位置丢回顶上（内容不受影响，xterm 按缓冲区画）：让它按缓冲区再对一次。私有接口，没有就算了
    try {
      ;(term as unknown as { _core?: { viewport?: { _innerRefresh?: () => void } } })._core?.viewport?._innerRefresh?.()
    } catch {
      // 同上
    }
    // 点开那一刻宿主还藏着（第一次点开 / 工作栏重挂后再点开），当时聚不上的焦点现在补上；
    // 这一小会儿里焦点已经去了别处（输入框、别的对话）就不抢
    if (wantFocus) {
      wantFocus = false
      tryFocus()
    }
  }
  let wantFocus = false
  const tryFocus = (): void => focusSoon(host, () => term.focus(), () => disposed || !opened)
  const ro = new ResizeObserver(() => {
    if (fitTimer) clearTimeout(fitTimer)
    fitTimer = window.setTimeout(fitNow, FIT_DEBOUNCE_MS)
  })
  ro.observe(host)

  return {
    write: (data) => term.write(data),
    clear: () => term.clear(),
    reset: () => term.reset(),
    size: () => ({ cols: term.cols, rows: term.rows }),
    dispose() {
      disposed = true
      ro.disconnect()
      if (fitTimer) clearTimeout(fitTimer)
      for (const type of MOUSE) host.removeEventListener(type, fix, true)
      inputDisp.dispose()
      resizeDisp.dispose()
      term.dispose()
      host.remove()
    },
    mount(container) {
      move(host, container)
      // 第一次接进来当场 open + 排一次：shell 起来时拿到的就是面板真实的行列
      fitNow()
    },
    unmount(container) {
      wantFocus = false
      if (!disposed && host.parentElement === container) move(host, parking())
    },
    focus() {
      if (disposed) return
      // 还没 open、或宿主这会儿是藏着的（0 尺寸，focus 落不上）：记下来，下一次排行列时补（见 fitNow）
      if (opened && host.offsetWidth && host.offsetHeight) {
        tryFocus()
      } else wantFocus = true
    },
    retheme() {
      if (!disposed) term.options.theme = theme()
    },
    selection: () => (disposed ? '' : term.getSelection()),
    text() {
      if (disposed) return ''
      const buf = term.buffer.active
      let out = ''
      for (let i = 0; i < buf.length; i++) {
        const line = buf.getLine(i)
        if (!line) continue
        out += (line.isWrapped || i === 0 ? '' : '\n') + line.translateToString(!buf.getLine(i + 1)?.isWrapped)
      }
      return out
    }
  }
}

export const quickTerm = createQuickTermRegistry<ShelfTermScreen>({
  pty: {
    create: (opts) => window.api.pty.create(opts),
    write: (id, data) => window.api.pty.write(id, data),
    resize: (id, cols, rows) => window.api.pty.resize(id, cols, rows),
    kill: (id) => window.api.pty.kill(id),
    onData: (id, cb) => window.api.pty.onData(id, cb),
    onExit: (id, cb) => window.api.pty.onExit(id, cb),
    busyByIds: (ids) => window.api.pty.busyByIds(ids)
  },
  screen: (_convId, io) => makeScreen(io),
  exitNote: () => t('chat.shelf.termExited'),
  failNote: (reason) => t('chat.shelf.termFailed', { reason })
})

/** 这个叶子还是不是一个开着的对话（个人对话或 Bot 对话） */
const alive = (leafId: string): boolean =>
  useStore.getState().tabs.some((tab) => collectLeaves(tab.root).some((l) => l.id === leafId && (l.pane.kind === 'agent' || l.pane.kind === 'botConversation')))

let watching = false
/** 第一个快捷终端出现时才订阅 store：对话关掉 → 清注册表并杀进程；换主题 → 已有的终端跟着换色 */
function watchStore(): void {
  if (watching) return
  watching = true
  installProbe()
  let sweepTimer = 0
  useStore.subscribe((s, prev) => {
    if (s.theme !== prev.theme) for (const id of quickTerm.ids()) quickTerm.screenOf(id)?.retheme()
    if (s.tabs === prev.tabs || !quickTerm.ids().length || sweepTimer) return
    sweepTimer = window.setTimeout(() => {
      sweepTimer = 0
      quickTerm.sweep((id) => alive(termConvOf(id)))
    }, SWEEP_DELAY_MS)
  })
}

/** 点开终端页：这段对话一个终端都没有才建一个（在 cwd 起 shell），有就还是原来那些 */
export function ensureQuickTerm(convId: string, cwd: string): void {
  if (!quickTerm.currentOf(convId)) addQuickTerm(convId, cwd)
}
/** 再开一个终端并换到它；开满了什么都不做 */
export function addQuickTerm(convId: string, cwd: string): void {
  const id = nextTermId(quickTerm.of(convId), convId)
  if (!id) return
  watchStore()
  quickTerm.ensure(id, cwd)
}

/** 只认「这段对话的终端」的地方（手机、验收探针）：给它对话的键，答正看着的那一个；跑没跑看全部 */
const seen = (convId: string): string => quickTerm.currentOf(convId) ?? convId
export const chatTerm = {
  ptyIdOf: (convId: string) => quickTerm.ptyIdOf(seen(convId)),
  statusOf: (convId: string) => quickTerm.statusOf(seen(convId)),
  markOf: (convId: string) => quickTerm.markOfAll(convId)
}

/** 窄轨上的小记号：没有终端 / 没什么可说 → null */
export function useQuickTermMark(convId: string | null): TermMark {
  return useSyncExternalStore(quickTerm.subscribe, () => (convId ? quickTerm.markOfAll(convId) : null))
}

// 验收脚本用的只读探针（核对「重挂后 ptyId 没变」）：条件同 main.tsx 的 __store——开发版与验证实例才有，用户版没有。
// 第一个快捷终端出现时才装（watchStore 里调）：这个模块被工作栏静态引进来，导入时不许有副作用——
// 放在模块顶层时，*.browser.test.mjs 的打包里 import.meta 是个空对象，读 env.DEV 当场抛错，整个页面起不来（17 条浏览器测试一起红过）
function installProbe(): void {
  const dev = (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
  if (dev || (window as unknown as { __easVerify?: boolean }).__easVerify) {
    ;(window as unknown as Record<string, unknown>).__quickTerm = {
      ptyIdOf: chatTerm.ptyIdOf,
      has: (convId: string) => quickTerm.has(seen(convId)),
      idsOf: (convId: string) => quickTerm.of(convId),
      selectionOf: (convId: string) => quickTerm.screenOf(seen(convId))?.selection() ?? '',
      textOf: (convId: string) => quickTerm.screenOf(seen(convId))?.text() ?? '',
      sizeOf: (convId: string) => quickTerm.screenOf(seen(convId))?.size() ?? null
    }
  }
}
