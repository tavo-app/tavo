// 项目选择器的候选与预选第三档（纯函数；只依赖 shared/spaces.ts，它本身零 import）。
// 只列项目、排除团队空间里的项目（D-U1：任务交给「我自己电脑上」的普通项目里的 agent）；按空间列表顺序分组。
import { isTeamSpace, spaceOfProject, type Space } from '../../../../../shared/spaces.ts'
import type { HandoffProject } from './handoffCore.ts'

export interface HandoffWorld {
  spaces: readonly Space[]
  projects: ReadonlyArray<{ id: string; name: string; spaceId?: string }>
  frames: ReadonlyArray<{ id: string; projectId: string | null; parentId?: string | null }>
}

/** 候选：按空间列表顺序，每个普通空间下它的项目（项目列表顺序）；frameId = 该项目的顶层 Frame，没有就 null（新建时走分屏） */
export function handoffCandidates(w: HandoffWorld): HandoffProject[] {
  const out: HandoffProject[] = []
  for (const sp of w.spaces) {
    if (isTeamSpace(sp)) continue
    for (const p of w.projects) {
      if (spaceOfProject(p, w.spaces) !== sp.id) continue
      const f = w.frames.find((x) => x.projectId === p.id && !x.parentId)
      out.push({ spaceId: sp.id, spaceName: sp.name, projectId: p.id, name: p.name, frameId: f?.id ?? null })
    }
  }
  return out
}

/** 预选第三档（R16）：空间列表顺序里第一个有「当前项目」记录的普通空间的那个项目；团队空间的记录不算 */
export function lastPlainProjectOf(spaces: readonly Space[], lastProjectBySpace: Readonly<Record<string, string | null | undefined>>): string | null {
  for (const sp of spaces) {
    if (isTeamSpace(sp)) continue
    const p = lastProjectBySpace[sp.id]
    if (p) return p
  }
  return null
}
