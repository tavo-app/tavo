import { ipcRenderer } from 'electron'
import type { ReclaimState } from '../shared/worktreeReclaim.ts'

/** 用完的工作副本自动清理（main/git/worktreeReclaimIpc.ts）。只能被 preload/index.ts 引 */
export const reclaim = {
  state: (): Promise<ReclaimState> => ipcRenderer.invoke('reclaim:state'),
  setEnabled: (on: boolean): Promise<ReclaimState> => ipcRenderer.invoke('reclaim:setEnabled', on),
  /** 这个项目里 AI 自己建的副本也收，马上跑一轮 */
  approve: (projectId: string): Promise<ReclaimState> => ipcRenderer.invoke('reclaim:approve', projectId),
  /** 亲手删之前：会丢哪些文件（null = 查不出来，不给删） */
  loss: (path: string): Promise<{ files: string[]; token: string } | null> => ipcRenderer.invoke('reclaim:loss', path),
  discard: (path: string, token: string): Promise<'ok' | 'changed' | 'inUse' | 'failed'> => ipcRenderer.invoke('reclaim:discard', path, token)
}
