// 「状态团子」的纯模型：一个对话 / 终端此刻的状态 → 团子该画什么脸、什么颜色、右下角挂什么角标。
//
// **纯函数，不引 React / store / i18n。** 状态栏的行、之后的待办小条与灵动岛都吃这一份，
// 「正运行」和「已完成」怎么一眼分清只在这里定一次（和 StatusIcon「三个状态 icon 的唯一实现」同一个道理）。
//
// 设计稿：docs/2026-11-23-状态队列与灵动岛-方案demo.html。团子缩小到 28px 时表情会糊成两个点，
// 所以区分 running / done 不能只靠脸，叠四重信号：
//   ① 颜色  蓝灰 = 在跑 · 绿 = 完成 · 橙 = 等你
//   ② 表情  在跑 = 块眼 + 光标耳闪烁扫视 · 完成 = 笑眼 · 等你 = 竖长眼
//   ③ 角标  在跑 = 跳动的省略号 · 完成 = 对勾 · 等你 = 感叹号 ·「还在跑但叫了你」= 绿色的省略号（团子仍是在跑的样子，绿色就是旧状态行里那个绿点的意思）
//   ④ 动    在跑会动：团子换帧（Dango 的低频定时器）+ 角标里的三个点轮番上跳（transform 动画，只在面板开着时存在）
import type { DangoState } from '../../ui/mascot/dangoGrid.ts'
import type { TermState } from './machine.ts'

export type DangoTone = 'run' | 'ok' | 'orange' | 'idle'

/** 团子能画的状态：状态机三态 + 空闲（没有任务在跑的对话，只有待办小条里会出现：灰色闭眼、没有角标） */
export type DangoStatus = TermState | 'idle'

/** 角标里的字形：对勾 = 完成、感叹号 = 等你、省略号 = 在跑（会跳） */
export type DangoGlyph = 'check' | 'alert' | 'dots'

export interface StatusDangoLook {
  /** 传给 Dango 的表情 */
  dango: DangoState
  /** 主色（对应 --sem-run / --sem-ok / --sem-orange） */
  tone: DangoTone
  /** 右下角标；方块太小画不下字形时（见 statusDangoMetrics.glyph）只画一个小圆点；null = 没有角标（留给没有状态的待办） */
  badge: null | { glyph: DangoGlyph; tone: DangoTone }
}

/** attention：在跑但已经叫了你（响铃 / MCP notify）。只对 running 有意义，另外两态本来就是「等你」。 */
export function statusDangoLook(state: DangoStatus, attention = false): StatusDangoLook {
  // 写成穷尽的 switch：以后 TermState 多一种状态，这里不加分支 tsc 就报「缺少结尾 return」，不会悄悄当成在跑
  switch (state) {
    case 'idle': return { dango: 'idle', tone: 'idle', badge: null }
    case 'done': return { dango: 'done', tone: 'ok', badge: { glyph: 'check', tone: 'ok' } }
    case 'approval': return { dango: 'wait', tone: 'orange', badge: { glyph: 'alert', tone: 'orange' } }
    case 'running': return { dango: 'run', tone: 'run', badge: { glyph: 'dots', tone: attention ? 'ok' : 'run' } }
  }
}

/** 无障碍名字用的词典键（和 StatusIcon 同一组，所以读屏念出来的词也一样） */
export const STATUS_DANGO_LABEL = {
  running: 'status.icon.running',
  approval: 'status.icon.approval',
  done: 'status.icon.done',
  idle: 'status.icon.idle'
} as const satisfies Record<DangoStatus, string>

export interface StatusDangoMetrics {
  /** 团子本体宽（Dango 的 size）：取 24 的整数倍，每格正好是整数像素，crispEdges 才不会一格宽一格窄 */
  art: number
  /** 角标直径 */
  badge: number
  /** 角标够大才画字形（对勾 / 感叹号 / 省略号），小了只画圆点 */
  glyph: boolean
  /** 省略号里每个点的直径（点间距由 CSS 取它的一半） */
  dot: number
}

/** 省略号要并排放三个点，比对勾 / 感叹号的圆多让出这么多直径，不然点贴着圆边 */
export const DOTS_BADGE_EXTRA = 2

/** tile = 状态方块的边长（状态栏行里是 28）。角标尺寸阶梯照设计稿：≥40 → 14，≥28 → 11，≥20 → 8，更小 → 6；glyph 传 'dots' 时（在跑）再多让出 DOTS_BADGE_EXTRA。 */
export function statusDangoMetrics(tile: number, glyph?: DangoGlyph): StatusDangoMetrics {
  const art = Math.max(24, Math.floor((tile - 4) / 24) * 24)
  const base = tile >= 40 ? 14 : tile >= 28 ? 11 : tile >= 20 ? 8 : 6
  const canGlyph = tile >= 28
  return { art, badge: base + (glyph === 'dots' && canGlyph ? DOTS_BADGE_EXTRA : 0), glyph: canGlyph, dot: tile >= 40 ? 3 : 2 }
}
