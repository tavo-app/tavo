// 返回图片按「一段」归组（2026-11-26）。
//
// 原来每次带图的工具调用各画一张「返回图片」卡：AI 连着读三张截图 = 三张「1 张」的卡叠在一起，
// 一行只用掉四分之一，点开大图也翻不到下一张（本机历史实测：52% 的含图段落叠了 2 张以上，最多一段 34 张）。
// 现在同一段拿到的图并成一组，画成一张卡（ReturnedImages）。
//
// 「一段」怎么分只有一处定义（replySegments.ts），工具摘要那一行（toolSummary.capsulePlan）用的是同一份：
// 有正文的轮另起一段，没正文 / 只有标点的轮并进前一段，用户消息、压缩线、团队消息卡、失败卡把前后分开。
// 两边各写各的话，同一段里会出现「摘要说 3 次调用、图片却分成两组」—— imageGroups.test.ts 最后一条钉着两边的起点一致。
//
// 只是渲染时的归组：ExecItem.images / Turn.returnedImages 的存法、历史文件、手机端都不变。
import { safeChatImages, type ChatImage } from '../../../../shared/chatImages.ts'
import { replySegments } from './replySegments.ts'

/** 一组里先露几张；超过的收进最后一格的「+N」，点它整组展开（ReturnedImages） */
export const IMAGE_GROUP_PREVIEW = 8

/** 归组要读的那几样（Turn / ExecItem 的子集；图片字段按 unknown 收，在这里重验） */
export interface ImageGroupTurn {
  role: string
  text?: string
  execs: readonly { images?: unknown; roomTaskPrivate?: true }[]
  returnedImages?: unknown
  compact?: unknown
  team?: unknown
  failure?: unknown
}

/**
 * 每一轮要画的那一组图：只有每段的**第一轮**拿到，其余是 undefined。
 *
 * 挂在第一轮而不是最后一轮：流式时一段会往后长（deepseek 每次调用另起一个只有 "." 的轮），
 * 挂在最后一轮的话每长一轮图片卡就卸载重挂一次，缩略图全部重新解码。第一轮不会变，卡只往里加图。
 * （调用方传的是可见窗口里的轮次：一段长过窗口、窗口跟着最新往后滑时，「第一轮」会跟着换，那时卡仍会重挂。
 *   那种时候卡多半在视口外、用户也没在操作，没为它另做保持。）
 *
 * - 顺序：按轮次；一轮里先是回答正文带的图，再是各次工具调用的图（与合并前的上下顺序一致）。
 * - **单次结果 4 张的上限按来源各管各的**（safeChatImages 逐个来源过）：把拼好的整组再过一遍会截到 4 张，
 *   第 5 张起静默消失。
 * - 完全相同的图（同一个内容哈希）只留第一次出现的那一张，手机端也是这个口径（turnImageNames）。
 * - 团队房间的私密调用（roomTaskPrivate）不并进来：它的图要留在自己带遮蔽标记的子树里，
 *   截图 / 快照时才遮得住（03b「阶段2 C2 本机展示与隐私」）。MessageList 仍给它单独画一张卡。
 */
export function imageGroupPlan(turns: readonly ImageGroupTurn[]): (ChatImage[] | undefined)[] {
  const plan: (ChatImage[] | undefined)[] = turns.map(() => undefined)
  for (const { start, end } of replySegments(turns)) {
    const group: ChatImage[] = []
    const seen = new Set<string>()
    const add = (source: unknown): void => {
      for (const im of safeChatImages(source)) {
        if (seen.has(im.url)) continue
        seen.add(im.url)
        group.push(im)
      }
    }
    for (let i = start; i <= end; i++) {
      add(turns[i].returnedImages)
      for (const e of turns[i].execs) if (e.roomTaskPrivate !== true) add(e.images)
    }
    if (group.length) plan[start] = group
  }
  return plan
}
