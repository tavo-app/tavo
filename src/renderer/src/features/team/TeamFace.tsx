// 项目协作看板里的角色头像：成员卡、详情、专家库都用它（2026-11-27，原来这些位置画的是「哪家 AI」的品牌图标）。
// 它管两件各处都一样的事：按成员套的角色卡找脸（含插件岗位）、面板静止时不动。脸和颜色怎么定只在 ui/mascot/roleFaceOf.ts。
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { AgentRole } from '../../../../shared/types'
import { RoleFace, RoleFaceFrame } from '../../ui/mascot/RoleFace'
import { roleFaceOf } from '../../ui/mascot/roleFaceOf.ts'
import { useRoleCardOf } from './useRoleCardOf'

interface TeamFaces {
  cardOf: (roleId: string | undefined | null) => AgentRole | undefined
  /** 面板现在不该动（离屏 / 低性能档，同 .tm-host[data-still] 停转圈的那一条） */
  still: boolean
}

const TeamFaceContext = createContext<TeamFaces>({ cardOf: () => undefined, still: false })

/** 面板最外面包一次：备好按 id 找角色卡的函数，把「该不该动」一起带给里面每一个头像。
 *  `plugins` = 这个面板的成员里有没有套插件岗位的：有才去取插件列表（专家库自己另取一份，不走这里） */
export function TeamFaceProvider({ still, plugins, children }: { still: boolean; plugins: boolean; children: ReactNode }): JSX.Element {
  const cardOf = useRoleCardOf(plugins)
  const value = useMemo(() => ({ cardOf, still }), [cardOf, still])
  return <TeamFaceContext.Provider value={value}>{children}</TeamFaceContext.Provider>
}

/** 一个头像。成员给 roleId（按它找角色卡；没套卡、卡不在了 = 团子脸、团子灰），专家库手里就有角色卡、直接给 card。
 *  running = 这位在跑（灯闪、眼睛左右看）。面板静止时只画静止帧，不起定时器 */
export function TeamFace({ roleId, card, running = false }: { roleId?: string | null; card?: AgentRole; running?: boolean }): JSX.Element {
  const { cardOf, still } = useContext(TeamFaceContext)
  const role = card ?? cardOf(roleId)
  return still ? <RoleFaceFrame {...roleFaceOf(role)} /> : <RoleFace {...roleFaceOf(role)} state={running ? 'run' : 'idle'} />
}
