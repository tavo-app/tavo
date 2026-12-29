// 执行状态 → Tag 的样子。纯函数、零 React，项目行与对话行共用一份
//（分屏侧栏两级都要显示状态，映射写两遍就会出现「项目行说在跑、对话行说完成」这种自相矛盾）。
//
// **为什么用 Tag 而不是加个点**：15a「圆点 Dot」写死了 `.ui-dot` 是「有新信息」的唯一形态、
// **不是状态**，状态点是 Tag 的 glyph，而且色只给 glyph。侧栏只有 242px 宽，所以调用方一律 `iconOnly`，
// 文字进 aria-label + 悬停提示。
//
// **attn 优先于 top，不是 top 的简写**（machine.ts 的 ProjectRow 注释里记着那次事故）：
// agent 调 MCP notify 或响铃时它还在跑，top 是 running，但它确实在等你——
// 这种时候要显示「轮到你」，不能显示「在跑」。
import type { TagGlyph, TagTier, TagTone } from '../../ui/tagModel'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import type { TermState } from './machine'

export interface StatusTagSpec {
  tier: TagTier
  tone: TagTone
  glyph: TagGlyph
  /** 读屏名与悬停提示的词典键（一个的时候） */
  labelKey: I18nKey
  /** 同一档有多个时用这条，带 {n}。侧栏放不下数字，个数只说给悬停提示和读屏听 */
  labelKeyN: I18nKey
}

const WAITING: StatusTagSpec = { tier: 'decision', tone: 'orange', glyph: 'boxCheck', labelKey: 'status.sidebar.waiting', labelKeyN: 'status.sidebar.waitingN' }

/** 有人在等你：叫了你（attn）或卡在审批。侧栏磁贴「轮到你」数的也是这一条，别另写一份判据 */
export const isWaiting = (top: TermState, attn: number): boolean => attn > 0 || top === 'approval'

export function statusTagOf(top: TermState, attn: number): StatusTagSpec {
  // 有人在等你 → decision（15a 里全场唯一的实心档，给「轮到你」）。
  // 这一条排在 top 之前：还在跑但叫了你，要显示「轮到你」而不是「在跑」。
  if (isWaiting(top, attn)) return WAITING
  // 在跑 → progress + run 色（15a：进行类 --t-2 + medium，与关注类拉开两条通道）
  if (top === 'running') return { tier: 'progress', tone: 'run', glyph: 'loop', labelKey: 'status.sidebar.running', labelKeyN: 'status.sidebar.runningN' }
  // 完成 → terminal（去底去边、--t-3），最弱的一档，不跟还在进行的抢注意力
  return { tier: 'terminal', tone: 'muted', glyph: 'check', labelKey: 'status.sidebar.done', labelKeyN: 'status.sidebar.doneN' }
}

/** 这一行该显示的个数：有人等你时数的是 attn（和 WAITING 一致），否则数 top 那一档的 count */
export function statusCountOf(top: TermState, attn: number, count: number): number {
  return isWaiting(top, attn) ? Math.max(attn, top === 'approval' ? count : 0) : count
}
