
export const NOTICE_KINDS = ['done', 'approval', 'background', 'fail', 'start'] as const
export type NoticeKind = (typeof NOTICE_KINDS)[number]

/** 产品里目前真会响的三态。fail / start 有音符但**没有接线**（没有可靠的触发信号，见 useNoticeSound.ts 注释） */
export const WIRED_KINDS: readonly NoticeKind[] = ['done', 'approval', 'background']

export const SOUND_SET_IDS = ['click', 'wood', 'bubble', 'pixel'] as const
export type SoundSetId = (typeof SOUND_SET_IDS)[number]

/** 新默认。**迁移说明**：旧版本没有 `eas.sound.set` 这个键，所以所有老用户读到的都是缺省 → click；
 *  想继续听木琴的在设置里选「木琴」。`eas.sound.enabled` / `eas.sound.volume` 语义不变、原样保留。 */
export const DEFAULT_SOUND_SET: SoundSetId = 'click'

/** 优先级：等你处理 4 > 失败 3 > 完成 2 > 后台运行中 1 > 开始 0。高优先级在节流窗口内也能插队 */
export const PRIORITY: Record<NoticeKind, number> = { approval: 4, fail: 3, done: 2, background: 1, start: 0 }

/** 每态时长硬上限（秒）：到点前 80ms 线性淡出归零，混响尾巴也被它截掉 */
export const CAP_SEC: Record<NoticeKind, number> = { done: 0.8, approval: 1.0, background: 0.8, fail: 0.8, start: 0.4 }

export interface Note {
  /** 基频 Hz */
  f: number
  /** 起点（相对 cue 开始，秒） */
  at: number
  dur: number
  vel: number
}

export type VoiceKind = 'wood' | 'click' | 'bubble' | 'pulse'

export interface ReverbSpec {
  wet: number
  dry: number
  sec: number
  pow: number
}

/** 点击音的可调项（不属于原型；用来把响度补回目标，见 soundNorm / measure 脚本） */
export interface ClickShape {
  /** 点击里「噪声」的幅度倍数 */
  noise: number
  /** 正弦体部的时值倍数 */
  body: number
  /** 软饱和驱动量（tanh）；0 = 不饱和。饱和降低波峰因数，同样的真峰值下听感更响 */
  drive: number
}

export interface SoundSetDef {
  id: SoundSetId
  voice: VoiceKind
  /** fail 态换一种声音形态（气泡的下滑「噗」） */
  failVoice?: VoiceKind
  rev: ReverbSpec
  cues: Record<NoticeKind, Note[]>
  click?: ClickShape
}

const hz = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12)
const N = (midi: number, at: number, dur: number, vel: number): Note => ({ f: hz(midi), at, dur, vel })
/** 直接给 Hz（木琴用，保持与旧 sound.ts 逐字一致） */
const H = (f: number, at: number, dur: number, vel: number): Note => ({ f, at, dur, vel })

export const SOUND_SETS: Record<SoundSetId, SoundSetDef> = {
  wood: {
    id: 'wood',
    voice: 'wood',
    rev: { wet: 0.3, dry: 0.82, sec: 0.9, pow: 3.2 },
    cues: {
      // 以下三条 = 旧 sound.ts playNotice 里的 tone(...) 调用，一个数都没动
      done: [H(1046.5, 0, 0.22, 0.55), H(1568, 0.055, 0.22, 0.45)],
      approval: [H(784, 0, 0.18, 0.5), H(784, 0.06, 0.18, 0.45), H(1046.5, 0.12, 0.2, 0.45)],
      background: [H(659.25, 0, 0.16, 0.34), H(622.25, 0.07, 0.16, 0.28)],
      fail: [N(67, 0, 0.22, 0.5), N(63, 0.12, 0.26, 0.42)],
      start: [N(88, 0, 0.1, 0.3)]
    }
  },
  click: {
    id: 'click',
    voice: 'click',
    rev: { wet: 0.1, dry: 0.9, sec: 0.3, pow: 3.5 },
    click: { noise: 0.6, body: 2, drive: 1.5 },
    cues: {
      done: [N(79, 0, 0.06, 0.5), N(86, 0.09, 0.09, 0.5)],
      approval: [N(79, 0, 0.05, 0.5), N(79, 0.11, 0.05, 0.45), N(84, 0.26, 0.12, 0.5)],
      background: [N(76, 0, 0.06, 0.3)],
      fail: [N(67, 0, 0.07, 0.5), N(62, 0.1, 0.12, 0.45)],
      start: [N(91, 0, 0.04, 0.3)]
    }
  },
  bubble: {
    id: 'bubble',
    voice: 'bubble',
    failVoice: 'bubble', // 方向由 kind 决定（fail 下滑），见 soundSynth
    rev: { wet: 0.1, dry: 0.9, sec: 0.35, pow: 3 },
    cues: {
      done: [N(72, 0, 0.12, 0.5), N(79, 0.07, 0.12, 0.5), N(84, 0.14, 0.16, 0.5)],
      approval: [N(79, 0, 0.11, 0.5), N(79, 0.13, 0.11, 0.45), N(88, 0.28, 0.2, 0.5)],
      background: [N(69, 0, 0.1, 0.3)],
      fail: [N(67, 0, 0.14, 0.5), N(62, 0.1, 0.18, 0.45)],
      start: [N(84, 0, 0.08, 0.3)]
    }
  },
  pixel: {
    id: 'pixel',
    voice: 'pulse',
    rev: { wet: 0.08, dry: 0.92, sec: 0.3, pow: 3 },
    cues: {
      done: [N(84, 0, 0.07, 0.4), N(88, 0.06, 0.07, 0.4), N(91, 0.12, 0.07, 0.4), N(96, 0.18, 0.2, 0.4)],
      approval: [N(79, 0, 0.08, 0.4), N(79, 0.11, 0.08, 0.4), N(86, 0.22, 0.28, 0.4)],
      background: [N(76, 0, 0.08, 0.3), N(72, 0.1, 0.14, 0.25)],
      fail: [N(72, 0, 0.1, 0.4), N(67, 0.11, 0.1, 0.4), N(60, 0.22, 0.3, 0.4)],
      start: [N(91, 0, 0.06, 0.3)]
    }
  }
}

/** 一个 cue 里最后一个音结束的时刻（秒，不含混响尾巴）。「提示音 + 语音」模式据此排语音起点 */
export function cueBodySec(set: SoundSetId, kind: NoticeKind): number {
  return Math.max(...SOUND_SETS[set].cues[kind].map((n) => n.at + n.dur))
}

/** 设置面板里的显示顺序：默认在最前 */
export const SET_ORDER: readonly SoundSetId[] = ['click', 'bubble', 'pixel', 'wood']
