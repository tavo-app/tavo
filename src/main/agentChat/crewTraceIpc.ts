import path from 'node:path'
import { guardedHandle } from '../ipcGuard'
import { atomicWrite } from '../cloudExecution/service.ts'
import { createCrewTraceStore, parseTraceRefs } from './crewTrace.ts'
import { chatViews, setCrewTraces } from './sessionStores.ts'

/** 协作时间线的接线：`recOf` 查会话此刻是谁（只认协作成员） */
export function registerCrewTraceIpc(userData: () => string, recOf: (id: string) => { owner?: string; batchId?: string; role?: string } | undefined): void {
  const store = setCrewTraces(createCrewTraceStore({
    dir: () => path.join(userData(), 'crew-traces'),
    metaOf: (id) => {
      const r = recOf(id)
      return r?.owner === 'team' && r.batchId && r.role ? { batchId: r.batchId, role: r.role } : undefined
    },
    view: (id) => chatViews.view(id),
    write: atomicWrite
  }))
  guardedHandle('team:trace', (_e, refs: unknown) => store.get(parseTraceRefs(refs)))
}
