// 打开任务里的一个引用（链接 → 系统浏览器；团队卡片 → 画布上居中定位并高亮）。「去验收」菜单与引用 chip 共用。
// 依赖全部注入（真实实现在 taskRefDeps.ts），所以这里零 electron / 零 DOM，node --test 直接测。
// 链接只传「哪条任务的第几个」给主进程，由主进程从任务数据里取 URL 并再校验（D89）；成功打开交付里的项才记「已看过」。
import type { TaskRef } from '../../../../../shared/roomTasks.ts'
import { whyKey } from './goReviewModel.ts'

export interface OpenRefDeps {
  openLink: (spaceId: string, taskId: string, where: { from: 'delivery' | 'brief'; index: number }) => Promise<{ ok: true } | { ok: false; error: string }>
  focusCard: (spaceId: string, cardId: string) => Promise<'ok' | 'no-card'>
  markSeen: (spaceId: string, taskId: string, key: string) => void
}
export type OpenRefResult = { ok: true } | { ok: false; why: ReturnType<typeof whyKey> }

export async function openTaskRef(
  i: { spaceId: string; taskId: string; from: 'delivery' | 'brief'; index: number; ref: TaskRef; /** 交付里的项：reviewTargets 给的 key（含轮次）；成功后以它记已看过 */ seenKey?: string }, d: OpenRefDeps
): Promise<OpenRefResult> {
  let ok = false
  let why: ReturnType<typeof whyKey> = 'other'
  if (i.ref.kind === 'link') {
    try {
      const r = await d.openLink(i.spaceId, i.taskId, { from: i.from, index: i.index })
      ok = r.ok
      if (!r.ok) why = whyKey(r.error)
    } catch { why = 'open-failed' }
  } else if (i.ref.kind === 'card') {
    try {
      ok = (await d.focusCard(i.spaceId, i.ref.cardId)) === 'ok'
      if (!ok) why = 'no-card'
    } catch { why = 'open-failed' }
  } // 未知 kind：保持 ok=false / why='other'
  if (!ok) return { ok: false, why }
  if (i.from === 'delivery' && i.seenKey) d.markSeen(i.spaceId, i.taskId, i.seenKey)
  return { ok: true }
}
