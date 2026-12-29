// 专家卡拖到任务树上（协作面板 P3 T32）：拖拽数据的 MIME、落点信息、给卡片挂的 drop 属性。
// 用自定义 MIME：dragover 时只认它，文件拖放之类别的拖拽不当成派活（P3 评审）。
// 第二层成员（depth 2）不接 —— 团队最多三层；拖上去显示禁止光标。

import { createContext, type DragEvent } from 'react'

export const ROLE_MIME = 'application/x-eas-team-role'
export const MAX_DROP_DEPTH = 1

export interface DropTarget {
  sessionId: string
  label: string
  /** 0 = 发起对话（编排者），1 = 第一层成员。2 不接 */
  depth: number
  roleId?: string
  cli?: string
}

export interface TeamDnd { onDropRole: (target: DropTarget, roleId: string) => void }
export const TeamDndContext = createContext<TeamDnd | null>(null)

const hasRole = (e: DragEvent): boolean => Array.from(e.dataTransfer.types).includes(ROLE_MIME)

/** 给根卡 / 成员卡挂的 drop 属性。不能落（没有 context、太深）就只把光标设成禁止 */
export function dropProps(dnd: TeamDnd | null, target: DropTarget): Record<string, unknown> {
  const ok = !!dnd && target.depth <= MAX_DROP_DEPTH
  return {
    'data-drop': ok ? 'ok' : 'no',
    onDragOver: (e: DragEvent) => {
      if (!hasRole(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = ok ? 'copy' : 'none'
      ;(e.currentTarget as HTMLElement).dataset.dropOver = ok ? 'ok' : 'no'
    },
    onDragLeave: (e: DragEvent) => { delete (e.currentTarget as HTMLElement).dataset.dropOver },
    onDrop: (e: DragEvent) => {
      delete (e.currentTarget as HTMLElement).dataset.dropOver
      if (!hasRole(e) || !ok) return
      e.preventDefault()
      const roleId = e.dataTransfer.getData(ROLE_MIME)
      if (roleId) dnd!.onDropRole(target, roleId)
    }
  }
}

/** 新成员的角色名：岗位 id，撞名就加序号（项目里活着的成员角色名要唯一，产物目录才不打架） */
export function uniqueRoleName(roleId: string, taken: readonly string[]): string {
  // 插件岗位 plugin:<插件 id>:<岗位 id> 取最后一段（director），不然名字成了 plugin-eas-video-stu…
  const short = roleId.startsWith('plugin:') ? roleId.slice(roleId.lastIndexOf(':') + 1) : roleId
  const base = short.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^[^a-z]+/, '').slice(0, 20) || 'member'
  if (!taken.includes(base)) return base
  for (let i = 2; i < 100; i++) if (!taken.includes(`${base}-${i}`)) return `${base}-${i}`
  return `${base}-${Date.now() % 1000}`
}
