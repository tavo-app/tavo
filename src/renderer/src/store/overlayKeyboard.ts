// 「键盘归谁」的判据（首启 A 期 F6，2026-11-26）。
//
// 画布 / 看板有几条 window 级 keydown（Esc、Delete / ⌘D、撤销、空格平移）。两种盖在它们上面的层都要它们让路：
// ① 全屏模块（设计模块、空间管理页、对话图片…）占着 `fullscreenOverlay`；
// ② 首启层（选择页 / 装 AI 页）开着，`firstRunOpen` 不是 null。
// 首启层**不去占 fullscreenOverlay**：那个字段由各个全屏层「进来记下前一个、出去还回去」，首启层插进去会被它们改写。
// 零依赖纯函数，有单测（overlayKeyboard.test.ts）。

export function overlayOwnsKeyboard(s: { fullscreenOverlay: string | null; firstRunOpen: null | 'choices' | 'cli' }): boolean {
  return s.fullscreenOverlay !== null || s.firstRunOpen !== null
}
