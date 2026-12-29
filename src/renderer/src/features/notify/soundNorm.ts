// 响度归一表。**生成文件**：node scripts/measure-status-sounds.mjs --write（改了 soundSets.ts / soundSynth.ts 的音色后要重跑）
// 目标：每个状态对齐木琴同状态的 400ms 最大 K 计权响度（木琴是基线，增益恒为 1），真峰值 ≤ -3 dBTP。
import type { NoticeKind, SoundSetId } from './soundSets.ts'

export const NORM: Record<string, number> = {
  'click/done': 1.09406,
  'click/approval': 0.921562,
  'click/background': 1.34822,
  'click/fail': 0.930443,
  'click/start': 1.25423,
  'wood/done': 1,
  'wood/approval': 1,
  'wood/background': 1,
  'wood/fail': 1,
  'wood/start': 1,
  'bubble/done': 1.13337,
  'bubble/approval': 1.06125,
  'bubble/background': 1.70883,
  'bubble/fail': 1.08002,
  'bubble/start': 1.77378,
  'pixel/done': 1.48147,
  'pixel/approval': 1.25009,
  'pixel/background': 1.33895,
  'pixel/fail': 1.17686,
  'pixel/start': 2.27286
}

export function normFor(set: SoundSetId, kind: NoticeKind): number {
  return NORM[`${set}/${kind}`] ?? 1
}
