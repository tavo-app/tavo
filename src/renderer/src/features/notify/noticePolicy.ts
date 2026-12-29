// 响铃策略（纯函数）：节流 / 优先级插队、一批提醒 → 响哪个 cue + 念哪条语音片段。
// 规则写错了不报错，只是听错——所以全部抽成纯函数由 noticePolicy.test.ts 钉住。
import { pickNoticeSound } from './backgroundNotice.ts'
import { PRIORITY, type NoticeKind } from './soundSets.ts'
import type { VoiceMode } from './soundPrefs.ts'

/** 同级重复触发的最小间隔：三个任务几乎同时完成不该响三声 */
export const THROTTLE_MS = 1200
/** 打断时旧 cue 淡出 */
export const INTERRUPT_FADE_MS = 60
/** 「提示音 + 语音」：语音在 cue 本体结束后再等这么久才开口，避免叠在一起 */
export const VOICE_AFTER_CUE_MS = 150

export interface LastRing {
  at: number
  kind: NoticeKind
}

/** play 正常播；cut 在节流窗口内但优先级更高 → 打断旧的后播；drop 吞掉 */
export type RingDecision = 'play' | 'cut' | 'drop'

export function decideRing(now: number, last: LastRing | null, kind: NoticeKind, throttleMs = THROTTLE_MS): RingDecision {
  if (!last || now - last.at >= throttleMs) return 'play'
  return PRIORITY[kind] > PRIORITY[last.kind] ? 'cut' : 'drop'
}

/** 语音片段名（不含目录和扩展名）。≥2 个完成合并成 batch-N；≥6 用 batch-many */
export function clipNameFor(kind: NoticeKind, doneCount = 1): string {
  if (kind !== 'done') return kind
  if (doneCount <= 1) return 'done'
  if (doneCount >= 6) return 'batch-many'
  return `batch-${doneCount}`
}

export interface PlanInput {
  /** 这一批新提醒的任务 id */
  fresh: readonly string[]
  approval: Readonly<Record<string, unknown>>
  background: Readonly<Record<string, unknown>>
  /** 用户此刻正盯着的那个对话/终端 */
  isFocused: (id: string) => boolean
  enabled: boolean
  mode: VoiceMode
  /** 用户正在语音输入（占着麦克风）——这时不开口 */
  dictating: boolean
  /** 专注模式开着（2026-11-24）：整批静音，不响提示音也不念语音。待审批的 5 分钟再提醒走另一条（传 false） */
  quiet?: boolean
}

export interface NoticePlan {
  /** 整批的 cue 种类（节流 / 优先级用它；即使只念语音也算）。没有提醒或总开关关了 → null */
  kind: NoticeKind | null
  /** 要不要响提示音（与对话是否聚焦无关：「聚焦也响」的老规矩不变） */
  cue: boolean
  /** 要念的片段名；null = 不念。更严：聚焦的对话不念、录音时不念 */
  clip: string | null
  clipKind: NoticeKind | null
}

export function planNotice(i: PlanInput): NoticePlan {
  const none: NoticePlan = { kind: null, cue: false, clip: null, clipKind: null }
  if (!i.enabled || !i.fresh.length || i.quiet) return none
  const mode = i.mode
  if (mode === 'off') return none
  const kind = pickNoticeSound(i.fresh, i.approval, i.background)
  const cue = mode === 'sound' || mode === 'both'
  let clip: string | null = null
  let clipKind: NoticeKind | null = null
  if ((mode === 'both' || mode === 'voice') && !i.dictating) {
    const audible = i.fresh.filter((id) => !i.isFocused(id))
    if (audible.length) {
      clipKind = pickNoticeSound(audible, i.approval, i.background)
      clip = clipNameFor(clipKind, audible.length)
    }
  }
  return { kind, cue, clip, clipKind }
}
