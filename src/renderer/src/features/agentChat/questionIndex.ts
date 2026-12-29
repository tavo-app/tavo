import { stripHostMarkers } from '../../../../shared/assistantMention.ts'
import { t } from '../../i18n.ts'
export function questionEntries(turns: readonly { role: string; text: string; compact?: unknown }[]): { turnIndex: number; title: string; preview: string }[] {
  return turns.flatMap((turn, turnIndex) => {
    if (turn.role !== 'user' || turn.compact) return []
    const answers: string[] = []
    for (let i = turnIndex + 1; i < turns.length && turns[i].role !== 'user'; i++) {
      if (!turns[i].compact && turns[i].text) answers.push(turns[i].text)
    }
    return [{ turnIndex, title: stripHostMarkers(turn.text).trim() || t('chat.nav.imageQuestion'), preview: answers.join('\n').slice(0, 320) }]
  })
}

// Leave the existing sticky question signpost above a navigated question.
export const QUESTION_SCROLL_INSET = 48

/** 画布缩放倍数（屏幕像素 / 元素自己的 CSS 像素）。用**宽度**比 offsetWidth——不能用 clientHeight：它不含边框 / 横向滚动条，
 * 分母偏小几个像素，分子是整盒高度，比值被抬高（实测 190px 高的对话得到 1.047，实际是 1），从很远处跳转时 4.7% 的误差就是几百像素；
 * 宽度同理分母用 offsetWidth（含竖向滚动条），整盒对整盒。offsetWidth 只有整数精度，所以取宽的那一边（误差最小）。 */
export function layoutScale(rectWidth: number, offsetWidth: number): number {
  return rectWidth / offsetWidth || 1
}

/** The portal rail occupies 26 viewport px plus a 12px reading gap. Message
 * padding is canvas-scaled CSS px, so use the actual rail/root positions (also
 * after viewport clipping) and convert back before reserving that space. */
export function insideRailInset(contentLeft: number, railLeft: number, scale: number): number {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1
  return Math.max(0, (railLeft + 26 + 12 - contentLeft) / safeScale)
}

/** Question anchors move together when the canvas only translates. Keep their
 * content-relative geometry until scroll, scale or content actually changes. */
export class QuestionTopMeasure {
  private dirty = true
  private scale = Number.NaN
  private scrollTop = Number.NaN

  invalidate(): void { this.dirty = true }

  needsRead(scale: number, scrollTop: number): boolean {
    const changed = this.dirty || this.scale !== scale || this.scrollTop !== scrollTop
    this.dirty = false
    this.scale = scale
    this.scrollTop = scrollTop
    return changed
  }
}

export function activeQuestion(tops: number[], scrollTop: number): number {
  let active = 0
  for (let i = 0; i < tops.length; i++) if (tops[i] <= scrollTop + QUESTION_SCROLL_INSET + 12) active = i
  return active
}

/** 画布模式下 `.pane-layer` 整体跟着拖拽平移，`left`（模块的 `getBoundingClientRect().left`）
 *  只反映"此刻离视口边多近"，不是版面本身放不放得下外侧走廊——拿它判断会让纯粹的拖拽平移
 *  触发 inside 模式：既让 railPlacement 的位置公式把导航条钉在屏幕边上（看起来像被拦住不让
 *  移出画布），也让 `.ac-messages[data-question-rail="inside"]` 的 padding-left 跟着平移
 *  忽大忽小地改变正文宽度。PlanCard 停靠条踩过同一个坑，见 `planDockPlacement.ts` 的注释：
 *  "Only explicit maximization moves the dock inside. Panning near screen edges [不应该]"。
 *  画布模式下只认是否被最大化（`isMaximized`，不受平移影响）；分屏 / 面板模式没有平移，
 *  `left` 本身就是稳定的版面值，沿用几何判据（窄分屏放不下走廊时仍要内嵌）。 */
export function allowOutsideRail(isMaximized: boolean, isCanvasLayer: boolean, left: number, layerLeft: number): boolean {
  if (isCanvasLayer) return !isMaximized
  return left - 38 >= layerLeft
}

/** 左侧资源抽屉**开着**时，导航条落到它上面就让位不画，免得刻度压在文件列表上。
 *  只看方框不行：收起的抽屉方框还留在原处（2026-12-03 起只藏内容、不再移出屏幕），会被当成一直开着，
 *  对话左缘一靠近窗口左边，导航条就整条消失（2026-12-22）。 */
export function drawerOwnsRail(rail: { left: number; top: number; height: number }, drawer: { left: number; right: number; top: number; bottom: number } | null, open: boolean): boolean {
  return open && !!drawer && drawer.right > rail.left && drawer.left < rail.left + 26 && drawer.bottom > rail.top && drawer.top < rail.top + rail.height
}

export function railPlacement(rect: { left: number; right: number; top: number; bottom: number }, width: number, height: number, allowOutside: boolean, isCanvasLayer = false) {
  const top = Math.max(12, rect.top + 20)
  const bottom = Math.min(height - 16, rect.bottom - 20)
  if (bottom - top < 100 || rect.right < 40 || rect.left > width - 40) return null
  const outside = allowOutside && (isCanvasLayer || rect.left >= 38)
  // No room for the full outside gutter (maximized panes, narrow splits): straddle the edge
  // instead of tucking inward — half the rail crosses past the pane border, half stays over it.
  return { left: outside ? rect.left - 38 : Math.max(12, rect.left - 13), top, height: bottom - top, outside }
}
