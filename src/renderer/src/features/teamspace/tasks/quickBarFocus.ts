import type { QbAction } from './quickBarModel.ts'

type SuccessAction = Exclude<QbAction, 'review'>
interface FocusDeps {
  frame: (run: () => void) => void
  root: () => { focus: (options?: FocusOptions) => void } | null
  input: () => void
}

/** 终态回执可能先于镜像：不能先焦仍挂载、却即将卸载的按钮条。仅沿用一帧，不等镜像或重试。 */
export function focusAfterQuickBar(action: SuccessAction, deps: FocusDeps): void {
  deps.frame(() => {
    const bar = action === 'decline' || action === 'abandon' ? null : deps.root()
    if (bar) bar.focus({ preventScroll: true })
    else deps.input()
  })
}
