// 归档计划的提交与审批。agent 提交计划后挂在 store 里等用户点头（面板：features/wiki/ArchivePlanPanel.tsx）。
//
// 快照在「提交计划」这一步打，不放在面板的 effect 里：写操作要由动作触发，回执也只认自己那份计划 ——
// 原来第二份计划进来后，上一份晚到的回执会显示在新计划上，让人以为新计划已经有快照了。
// 等用户点完再打就晚了：agent 拿到批准会立刻开始动文件。
import type { ArchiveItem } from '../../../shared/types'

export interface ArchivePlanState {
  /** 待用户过目的归档计划。agent 提交后挂在这里，界面渲染成审批面板 */
  pendingArchive: { items: ArchiveItem[]; base?: string; resolve: (approved: ArchiveItem[] | null) => void } | null
  /** 这份计划的快照打成了没有；null = 还没回来 */
  archiveSnap: { ok: boolean; error?: string } | null
  /** MCP 侧调用：提交计划并**等**用户点头。返回 null = 用户取消。base = 解析后的库名（面板上写明归档到哪个库） */
  requestArchivePlan: (items: ArchiveItem[], base?: string) => Promise<ArchiveItem[] | null>
  resolveArchivePlan: (approved: ArchiveItem[] | null) => void
}

export function archivePlanActions(
  set: (patch: Partial<Pick<ArchivePlanState, 'pendingArchive' | 'archiveSnap'>>) => void,
  get: () => Pick<ArchivePlanState, 'pendingArchive'>,
  /** 给 base 那个库打快照（缺省 = 默认本地库） */
  snapshot: (base?: string) => Promise<{ ok: boolean; error?: string }>
): Pick<ArchivePlanState, 'requestArchivePlan' | 'resolveArchivePlan'> {
  return {
    requestArchivePlan: (items, base) =>
      new Promise((resolve) => {
        // 同一时刻只允许一份待审计划：第二份进来时先把上一份当作取消，
        // 免得两个面板叠在一起、用户点了哪个都说不清
        get().pendingArchive?.resolve(null)
        const plan = base ? { items, base, resolve } : { items, resolve }
        set({ pendingArchive: plan, archiveSnap: null })
        const put = (ok: boolean, error?: string): void => {
          if (get().pendingArchive === plan) set({ archiveSnap: { ok, error } })
        }
        void snapshot(base).then((r) => put(r.ok, r.error), () => put(false))
      }),
    resolveArchivePlan: (approved) => {
      get().pendingArchive?.resolve(approved)
      set({ pendingArchive: null, archiveSnap: null })
    }
  }
}
