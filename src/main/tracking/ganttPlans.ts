// 甘特图日程的 IPC。由 gantt.ts 的 registerGanttHandlers 一并注册（同一个域，index.ts 不用动）。
// 落盘规矩在 ganttPlanStore.ts。日程什么都不触发：不提醒、不自动开工、AI 也没有写它的工具。
import { app } from 'electron'
import path from 'path'
import { guardedHandle, guardedOn } from '../ipcGuard'
import { createGanttPlanStore } from './ganttPlanStore.ts'

const store = createGanttPlanStore(() => path.join(app.getPath('userData'), 'ganttPlans.json'))

export function registerGanttPlanHandlers(): void {
  // 读失败会抛给渲染层（不回空表——理由见 ganttPlanStore.ts 第三条）
  guardedHandle('gantt:planList', () => store.list())
  guardedHandle('gantt:planSave', (_e, plan: unknown, restore?: unknown) => store.save(plan, Date.now(), { restore: restore === true }))
  // 退出 / 刷新前（beforeunload）还开着编辑浮层：同步存，存完才放行（同 canvas:save-sync）
  guardedOn('gantt:plan-save-sync', (e, plan: unknown) => { e.returnValue = store.save(plan, Date.now()).ok })
  guardedHandle('gantt:planRemove', (_e, id: unknown) => (typeof id === 'string' ? store.remove(id) : { ok: false as const, reason: 'invalid' as const }))
}
