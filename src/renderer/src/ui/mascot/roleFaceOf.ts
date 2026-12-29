// 「这个角色的头像长什么样」只在这里定：用哪张脸、什么颜色。所有显示角色头像的地方都走它，别各写各的判断。
//
//   · 内置角色 —— 脸跟着角色 id 走（十张，身份靠它认），存档里的 face 不看
//   · 自建角色 —— 用户在编辑器里选的预设；没选、或写的是内置角色的脸 / 认不出的 id → 团子脸。颜色用它自己的
//   · 插件岗位 —— 团子脸 + 插件的品牌色（插件现在不能声明头像）
//   · 没有角色（没选、查不到）—— 两项都不给：RoleFace 画成团子脸、团子灰
import type { AgentRole } from '../../../../shared/types'
import { ROLE_FACE_IDS, ROLE_FACE_PRESETS } from './roleFaceShapes.ts'

export type RoleFaceRef = Pick<AgentRole, 'id' | 'color'> & Partial<Pick<AgentRole, 'builtin' | 'face' | 'plugin'>>

/** 可以直接展开给 `<RoleFace {...roleFaceOf(role)} />` */
export function roleFaceOf(role: RoleFaceRef | null | undefined): { face?: string; color?: string } {
  if (!role) return {}
  const face = role.builtin
    ? (ROLE_FACE_IDS.includes(role.id) ? role.id : undefined)
    : (role.face && role.face !== 'dango' && ROLE_FACE_PRESETS.includes(role.face) ? role.face : undefined)
  return face ? { face, color: role.color } : { color: role.color }
}
