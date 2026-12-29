// 团队成员的上下级身份清洗：batchId / parentId / depth。
//
// 渲染层在 agentChat:start 里自报 batchId 与 parentId，**主进程不信它**——
// 这两个字段决定面板的任务树怎么画、「全部叫停」叫停谁，猜错的代价是把
// 用户自己开的对话挂到某个成员底下（或反过来），所以一律重新核对：
//
//   · 只有 owner:'team' 才收。用户自己开的对话、定时任务一律没有这三项
//   · batchId 只收 team_spawn 生成的形状 `b-<毫秒时间戳>`，别的当没给
//   · parentId 必须是**同一窗口里还在的会话**。P2b 起父也可以是成员（三层：编排者 → 专员 → 子专员），
//     但深度有上限 MAX_TEAM_DEPTH = 2（编排者不算层）——**超了直接拒绝启动**（refused），
//     不再「当没给」：那样它会变成没有上级的成员挂在树根上，烧钱又看不出是谁派的（P2 评审 · 正确性）。
//     能不能下派、能派谁由渲染层闸⓪按角色卡 delegates 判；这里是兜底
//   · depth 不收渲染层的，按父级现算：父是主对话 → 1；父是成员 → 父的 depth + 1；没有父（终端里调的）也是 1
//   · 父是项目 Bot 的主对话：同主对话算第 1 层，但要宿主核过它还在（botUsable），核不过就拒绝启动
//
// 不引 electron，node --test 直接跑。

import { heirOf, leftCrew } from './botCrew.ts'

export interface TeamIdentity {
  batchId?: string
  parentId?: string
  depth?: number
  /** 超过深度上限：这个会话不该起来（session.ts 据此拒绝 agentChat:start） */
  refused?: string
}

/** 成员最深几层（编排者不计）：1 = 编排者直接派的专员，2 = 专员派的子专员。第 2 层不能再派 */
export const MAX_TEAM_DEPTH = 2

/** 父会话里清洗要用到的那几项。由 session.ts 从会话表里查出来 */
export interface ParentFacts {
  wcId: number
  owner?: 'team' | 'schedule' | 'assistant' | 'bot'
  depth?: number
  /** 只对 owner:'bot' 有意义：这段 Bot 对话此刻能不能收成员（session.ts 按活见证现查，渲染层报不了） */
  botUsable?: boolean
}

const BATCH_ID = /^b-\d{1,16}$/
const SESSION_ID = /^[A-Za-z0-9_-]{1,80}$/

export function sanitizeTeamIdentity(
  p: { owner?: unknown; batchId?: unknown; parentId?: unknown },
  wcId: number,
  lookup: (id: string) => ParentFacts | undefined
): TeamIdentity {
  if (p.owner !== 'team') return {}
  const batchId = typeof p.batchId === 'string' && BATCH_ID.test(p.batchId) ? p.batchId : undefined
  let parentId: string | undefined
  let depth = 1
  if (typeof p.parentId === 'string' && SESSION_ID.test(p.parentId)) {
    // 确认卡能开好几分钟：这期间 Bot 换了会话，人起来时报的还是旧号 —— 有人接手就找接手的那个
    const asked = heirOf(p.parentId)
    const parent = lookup(asked)
    // Bot 当上级（2026-12-10 起，走批次确认卡派真成员）：**要宿主核过它此刻还在，而且是同一个窗口**。对不上时是拒绝，不是「当没给」——
    // 当没给会让成员挂到树根上：花着钱，却没有谁收它的活。例外：它的会话刚关、队伍留着等下一次会话接手（botCrew.ts），先记在那支队伍名下
    if (parent?.owner === 'bot' && (parent.wcId !== wcId || parent.botUsable !== true) && leftCrew(asked)?.wcId !== wcId) return { refused: 'Bot 的对话已经不在了（切走、关掉，或换了账号 / 权限），这位成员没有启动' } // i18n-allow: 回给 AI 的协议拒绝
    if (parent && parent.wcId === wcId) {
      depth = parent.owner === 'team' ? (parent.depth ?? 1) + 1 : 1
      if (depth > MAX_TEAM_DEPTH) return { refused: `团队最多三层（编排者 + ${MAX_TEAM_DEPTH} 层成员），第 ${MAX_TEAM_DEPTH} 层的成员不能再派活` } // i18n-allow: 回给 AI / 日志的原文
      parentId = asked
    }
  }
  return { ...(batchId ? { batchId } : {}), ...(parentId ? { parentId } : {}), depth }
}
