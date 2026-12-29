// 标签 Tag 的类型（设计系统 15a「标签 Tag」，2026-11-03 团队任务 UI b1，候选 A「状态点 + 文字」）。零 import。
// tier 决定重量（决策实心 > 关注 > 进行 > 终态退后；身份另起一类），tone 只决定 glyph 的颜色，glyph 形状是色盲第二通道。
export type TagTier = 'decision' | 'attention' | 'progress' | 'terminal' | 'identity'
export type TagTone = 'neutral' | 'run' | 'orange' | 'ok' | 'warn' | 'danger' | 'muted' | 'accent'
export type TagGlyph =
  | 'ring0' | 'ring50' | 'ring75' | 'check' | 'back' | 'slash' | 'x' | 'stop'
  | 'arrow' | 'reply' | 'loop' | 'clock' | 'hourglass' | 'clockAlert' | 'boxCheck' | 'crown' | 'send' | 'user'
export const TAG_GLYPHS: readonly TagGlyph[] = ['ring0', 'ring50', 'ring75', 'check', 'back', 'slash', 'x', 'stop', 'arrow', 'reply', 'loop', 'clock', 'hourglass', 'clockAlert', 'boxCheck', 'crown', 'send', 'user']
