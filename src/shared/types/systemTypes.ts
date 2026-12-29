/** 「足迹」：Eas-Term 在这台机器上写过的一处位置。
 *  分散的开关等于没有开关——所有触点必须能在一个面板里看全、逐个卸。
 *  这份清单同时是写隐私策略的依据。 */
export interface Footprint {
  id: 'mcp' | 'rules' | 'hook' | 'wiki'
  name: string
  desc: string
  installed: boolean
  /** 动过哪些文件（如实列出绝对路径） */
  files: string[]
  /** 需要额外说清楚的话（比如钩子每次 Bash 都触发） */
  note: string
  removable: boolean
}

/** 快照要截的屏幕区域（CSS 像素，相对窗口左上角） */
export interface SnapshotRect {
  x: number
  y: number
  width: number
  height: number
}

export interface SnapshotResult {
  ok: boolean
  error?: string
  /** 成功时的绝对路径 */
  path?: string
}

/** GPU 加速有没有生效。**排障用** —— Windows 上退回软件合成时，
 *  毛玻璃/圆角/阴影全由 CPU 画，界面会卡到「未响应」。 */
export interface GpuInfo {
  /** Chromium 报的各项状态，**原样透传**（`enabled` / `software only` / `disabled` …）。
   *  不翻译成「好/坏」—— 翻译会丢掉中间态，而排障时正是那些有用 */
  features: Record<string, string>
  /** 一句话结论。**判据是 gpu_compositing 那一项**，不是「有没有显卡」 */
  verdict: 'gpu' | 'software' | 'unknown'
  platform: string
  release: string
  arch: string
  detail?: string
}
