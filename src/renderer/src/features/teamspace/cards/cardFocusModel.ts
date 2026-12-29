// focusCard 的可测部分（零 DOM / 零 store）：右侧留白取值、等卡片就绪。
export const CARD_WAIT_MS = 2000
export const CARD_WAIT_STEP_MS = 50

/** 右侧面板留白：优先读根上的 --task-sheet-w（面板一开就写成目标宽度，不等 .open 过渡类），其次 .open 的实测宽，都没有为 0 */
export function resolveSheetInset(rootVar: string | undefined | null, openWidth: number | null): number {
  const v = parseFloat(rootVar ?? '')
  if (Number.isFinite(v) && v > 0) return v
  return openWidth != null && Number.isFinite(openWidth) && openWidth > 0 ? openWidth : 0
}

export type CardCheck = 'found' | 'absent' | 'pending'
export interface WaitDeps { timeoutMs?: number; stepMs?: number; now: () => number; sleep: (ms: number) => Promise<void> }
/** 轮询到卡片出现：found → ok；absent（空间已就绪确定没有）→ 立刻 no-card；pending（空间还没就绪 / 刚切过来还没渲染）→ 继续等，超时 no-card */
export async function waitForCard(check: () => CardCheck, d: WaitDeps): Promise<'ok' | 'no-card'> {
  const end = d.now() + (d.timeoutMs ?? CARD_WAIT_MS)
  for (;;) {
    const c = check()
    if (c === 'found') return 'ok'
    if (c === 'absent' || d.now() >= end) return 'no-card'
    await d.sleep(d.stepMs ?? CARD_WAIT_STEP_MS)
  }
}
