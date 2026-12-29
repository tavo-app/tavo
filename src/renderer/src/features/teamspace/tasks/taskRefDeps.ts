// openTaskRef 的真实依赖（渲染层专用：window.api / 画布定位 / 本机已看过）。纯逻辑与测试在 openTaskRef.ts。
import { focusTeamCard } from '../cards/cardFocus.ts'
import type { OpenRefDeps } from './openTaskRef.ts'
import { markTargetSeen } from './seenStore.ts'

export const realRefDeps: OpenRefDeps = {
  openLink: (spaceId, taskId, where) => window.api.room.taskOpenLink(spaceId, taskId, where),
  focusCard: (spaceId, cardId) => focusTeamCard(spaceId, cardId),
  markSeen: markTargetSeen
}
