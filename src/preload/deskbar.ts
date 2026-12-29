// 操作电脑小条的 preload：只有「收状态、报尺寸、停止、点头、回主窗口」，多一个都不给（同 preload/island.ts 的理由）。
import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron'
import type { DesktopState } from '../shared/desktop'

const langFromArgs = (): 'zh' | 'en' => process.argv.find((x) => x.startsWith('--eas-lang='))?.slice('--eas-lang='.length) === 'en' ? 'en' : 'zh'

const deskbarApi = {
  lang: langFromArgs(),
  onLangChange: (cb: (lang: 'zh' | 'en') => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, lang: 'zh' | 'en'): void => cb(lang)
    ipcRenderer.on('i18n:changed', listener)
    return () => ipcRenderer.removeListener('i18n:changed', listener)
  },
  onState: (cb: (s: { state: DesktopState; notchW: number }) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, s: { state: DesktopState; notchW: number }): void => cb(s)
    ipcRenderer.on('deskbar:state', listener)
    return () => ipcRenderer.removeListener('deskbar:state', listener)
  },
  onLevel: (cb: (s: { level: number; bands: number[] }) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, s: { level: number; bands: number[] }): void => cb(s)
    ipcRenderer.on('deskbar:level', listener)
    return () => ipcRenderer.removeListener('deskbar:level', listener)
  },
  ready: (): void => ipcRenderer.send('deskbar:ready'),
  /** 整块多大；上面那条岛多宽多高（它两边是空的，点击要穿过去） */
  size: (w: number, h: number, topW: number, topH: number): void => ipcRenderer.send('deskbar:size', w, h, topW, topH),
  stop: (): void => ipcRenderer.send('deskbar:stop'),
  back: (): void => ipcRenderer.send('deskbar:back'),
  answer: (id: string, yes: boolean): void => ipcRenderer.send('deskbar:answer', id, yes)
}
export type DeskbarApi = typeof deskbarApi
contextBridge.exposeInMainWorld('deskbar', deskbarApi)
