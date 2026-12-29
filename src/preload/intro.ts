// 启动开场那一层的 preload：只有「收就绪、收跳过、报画出来了、报播完了」，多一个都不给（同 preload/island.ts 的理由）。
import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron'
import type { IntroDone, IntroReady } from '../shared/startupIntro'

const introApi = {
  onReady: (cb: (r: IntroReady) => void): void => { ipcRenderer.on('intro:ready', (_e: IpcRendererEvent, r: IntroReady) => cb(r)) },
  onSkip: (cb: () => void): void => { ipcRenderer.on('intro:skip', () => cb()) },
  painted: (): void => ipcRenderer.send('intro:painted'),
  done: (r: IntroDone): void => ipcRenderer.send('intro:done', r)
}
export type IntroApi = typeof introApi
contextBridge.exposeInMainWorld('intro', introApi)
