// 行内提示 Notice 的纯逻辑（设计系统 15a「提示 Notice」，2026-11-03 团队任务 UI b1）。零 import，node --test 直接跑。
// 语气只决定两件事：读屏角色（error 打断念、warn / info 礼貌念、muted 只是说明）与 icon 形状（形状 = 色盲第二通道）。颜色在 CSS 的 --_ic。
export type NoticeTone = 'error' | 'warn' | 'info' | 'muted'
export type NoticeRole = 'alert' | 'status' | 'note'
export type NoticeGlyph = 'circle-x' | 'triangle' | 'circle-i' | 'circle-dot'

export const NOTICE_GLYPH: Readonly<Record<NoticeTone, NoticeGlyph>> = { error: 'circle-x', warn: 'triangle', info: 'circle-i', muted: 'circle-dot' }
const ROLE: Readonly<Record<NoticeTone, NoticeRole>> = { error: 'alert', warn: 'status', info: 'status', muted: 'note' }

/** 读屏角色：默认按语气，调用方可显式覆盖（例如只读说明要 status 才会被念到） */
export const noticeRole = (tone: NoticeTone, override?: NoticeRole): NoticeRole => override ?? ROLE[tone]
