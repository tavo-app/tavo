// 灵动岛窗口的 preload：刻意只有三个能力。
//
// 不复用主窗口那份 500 行的 api —— 那里有 pty spawn、文件读写、密钥柜。
// 灵动岛是个挂在屏幕顶上、永远开着的展示件，给它的权限越少越好：
// 它只需要「收状态、报尺寸、发动作」，多一个都是白送的攻击面。
import { contextBridge, ipcRenderer, IpcRendererEvent, webUtils } from 'electron'
import type { DropOp, DropTargets, DropView, DropVoice } from '../shared/islandDrop'
import type { IslandAction, IslandState } from '../shared/types'

/** 界面语言：首帧从启动参数同步拿（主进程 langArg），之后听切换事件 */
const langFromArgs = (): 'zh' | 'en' => {
  const a = process.argv.find((x) => x.startsWith('--eas-lang='))
  return a?.slice('--eas-lang='.length) === 'en' ? 'en' : 'zh'
}

const sub = <T,>(channel: string) => (cb: (v: T) => void): (() => void) => {
  const listener = (_e: IpcRendererEvent, v: T): void => cb(v)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const islandApi = {
  lang: langFromArgs(),
  onLangChange: (cb: (lang: 'zh' | 'en') => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, lang: 'zh' | 'en'): void => cb(lang)
    ipcRenderer.on('i18n:changed', listener)
    return () => ipcRenderer.removeListener('i18n:changed', listener)
  },
  /** 订阅主进程推来的状态快照；返回退订函数 */
  onState: (cb: (s: IslandState) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, s: IslandState): void => cb(s)
    ipcRenderer.on('island:state', listener)
    return () => ipcRenderer.removeListener('island:state', listener)
  },
  /** 组件挂载完、监听器挂好了 → 要一次当前状态。
   *  不能靠主进程在 did-finish-load 时推：那一刻 React 还没跑到 useEffect，
   *  推过来没人接，窗口就空着，直到下一次状态变化才有内容（可能是几分钟后）。 */
  ready: (): void => {
    ipcRenderer.send('island:ready')
  },
  /** 把量到的内容尺寸报给主进程，由它摆窗口 */
  /** 展开着在读 → 告诉主进程别收窗口（前台的露面窗口期会等你） */
  hold: (v: boolean, pointerOnIsland?: boolean): void => {
    ipcRenderer.send('island:hold', v, !!pointerOnIsland)
  },
  reportSize: (w: number, h: number): void => {
    ipcRenderer.send('island:resize', w, h)
  },
  /** 岛在窗口里占的那块：只有原生宿主（固定大窗口 + 按这块切点穿，见 bridge.js / Host.swift）用得上。
   *  Electron 岛的窗口就是岛本身、跟着 reportSize 摆，这里是空操作 —— 留着这个键是为了两边接口一致（13 号图纸同步清单） */
  reportHit: (_x: number, _y: number, _w: number, _h: number): void => {},
  /** 主进程要关窗了 → 播退场动画。窗口会在动画时长后被销毁，这里不用自己收尾 */
  /** 主进程说「用户点到别处去了」→ 收起展开态 */
  onCollapse: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on('island:collapse', listener)
    return () => ipcRenderer.removeListener('island:collapse', listener)
  },
  onLeave: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on('island:leave', listener)
    return () => ipcRenderer.removeListener('island:leave', listener)
  },
  /** 退场播到一半又要显示（切走马上切回）→ 撤销退场，原地淡回来 */
  onEnter: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on('island:enter', listener)
    return () => ipcRenderer.removeListener('island:enter', listener)
  },
  /** 拖文件进岛（2026-12-21，shared/islandDrop.ts）。drop = 主进程的阶段与文件；targets = 可选的对话；voice = 听写；
   *  drag = 原生宿主报的「拖到哪了」（Electron 岛自己听网页的拖放事件，收不到这一路） */
  onDrop: sub<DropView>('island:drop'),
  onTargets: sub<DropTargets>('island:targets'),
  onVoice: sub<DropVoice>('island:voice'),
  onDrag: sub<{ phase: 'enter' | 'over' | 'leave' | 'drop'; x?: number; y?: number }>('island:drag'),
  drop: (op: DropOp): void => {
    ipcRenderer.send('island:drop-op', op)
  },
  /** 接 / 还键盘（气泡开着、在岛里搜的时候） */
  wantKey: (value: boolean): void => {
    ipcRenderer.send('island:key', value)
  },
  /** Electron 岛自己收拖放（Windows、开发实例、原生宿主出错时的退回）。路径在这里就地换出来直接发给主进程，页面拿不到。
   *  原生宿主上这个键是 null —— 拖放由宿主收，页面据此不挂网页的拖放事件 */
  dropFiles: ((phase: 'over' | 'leave' | 'drop', files: File[]): void => {
    ipcRenderer.send('island:drop-files', { phase, paths: phase === 'leave' ? [] : files.map((f) => webUtils.getPathForFile(f)).filter(Boolean) })
  }) as ((phase: 'over' | 'leave' | 'drop', files: File[]) => void) | null,
  /** 用户点了什么 */
  action: (a: IslandAction): void => {
    ipcRenderer.send('island:action', a)
  }
}

export type IslandApi = typeof islandApi

contextBridge.exposeInMainWorld('island', islandApi)
