// 「TAVO 指针」开关：应用里的普通区域用 AV 字形指针代替系统箭头（AV-03 交接包，2026-12-15）。
// 纯函数、零 import —— 能进 node --test。落到页面的方式见 renderer/src/avCursorDom.ts 与 styles/av-cursor.css。
// 默认开：这是品牌指针本身；关掉即回到系统指针。只存 'on' / 'off' 两个值，其余一律按默认。

export type AvCursor = 'on' | 'off'
export const DEFAULT_AV_CURSOR: AvCursor = 'on'

/** 读到的存档值 → 实际生效的值；没存 / 乱值 = 默认开 */
export function resolveAvCursor(saved: unknown): AvCursor {
  return saved === 'on' || saved === 'off' ? saved : DEFAULT_AV_CURSOR
}
