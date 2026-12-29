// 提示音 / 小E 语音的偏好：全部存渲染层 localStorage（主进程 prefs 里没有这几项，所以只有这一个真源）。
// 纯函数 + 可注入的 Storage，node --test 直接跑。多窗口一致靠 storage 事件（见 sound.ts / 设置面板）：
// 每次都现读 localStorage，不缓存，另一个窗口改了下一声就生效。
//
// 键：eas.sound.enabled / eas.sound.volume（旧，语义不变）+ eas.sound.set / eas.voice.mode / eas.voice.persona（新）。
// 迁移：旧版本从没写过 eas.sound.set，缺省 → click（新默认），不回写；想继续木琴的用户在设置里选一次。
//       明确存过值的（现在只有 enabled / volume）原样保留。未知值一律回落默认，不抛。
import { DEFAULT_SOUND_SET, SOUND_SET_IDS, type SoundSetId } from './soundSets.ts'

export const LS_ENABLED = 'eas.sound.enabled'
export const LS_VOLUME = 'eas.sound.volume'
export const LS_SET = 'eas.sound.set'
export const LS_VOICE_MODE = 'eas.voice.mode'
export const LS_VOICE_PERSONA = 'eas.voice.persona'

/** 默认音量。比系统提示音略轻——它一天要响很多次 */
export const DEFAULT_VOLUME = 0.28

export const VOICE_MODES = ['off', 'sound', 'both', 'voice'] as const
export type VoiceMode = (typeof VOICE_MODES)[number]
/** 默认只出提示音：语音默认关，别吓用户一跳 */
export const DEFAULT_VOICE_MODE: VoiceMode = 'sound'

export const PERSONAS = ['calm', 'lively', 'concise'] as const
export type Persona = (typeof PERSONAS)[number]
export const DEFAULT_PERSONA: Persona = 'calm'

export type KV = Pick<Storage, 'getItem' | 'setItem'>

/** 浏览器外（测试）没有 localStorage 时返回 null，读取一律回默认 */
function store(kv?: KV): KV | null {
  if (kv) return kv
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function parseVolume(raw: string | null): number {
  // **必须先判 null。** `Number(null)` 是 0 而不是 NaN，直接 Number() 再校验范围的话
  // 「没存过」会被当成「存了 0」通过校验，默认音量就成了静音——
  // 用户开着提示音却一个声音都听不到，还以为功能坏了。
  if (raw === null) return DEFAULT_VOLUME
  if (raw.trim() === '') return DEFAULT_VOLUME
  const v = Number(raw)
  return Number.isFinite(v) && v >= 0 && v <= 1 ? v : DEFAULT_VOLUME
}

export function parseSet(raw: string | null): SoundSetId {
  return (SOUND_SET_IDS as readonly string[]).includes(raw ?? '') ? (raw as SoundSetId) : DEFAULT_SOUND_SET
}

export function parseVoiceMode(raw: string | null): VoiceMode {
  return (VOICE_MODES as readonly string[]).includes(raw ?? '') ? (raw as VoiceMode) : DEFAULT_VOICE_MODE
}

export function parsePersona(raw: string | null): Persona {
  return (PERSONAS as readonly string[]).includes(raw ?? '') ? (raw as Persona) : DEFAULT_PERSONA
}

function get(key: string, kv?: KV): string | null {
  try {
    return store(kv)?.getItem(key) ?? null
  } catch {
    return null
  }
}
function put(key: string, value: string, kv?: KV): void {
  try {
    store(kv)?.setItem(key, value)
  } catch {
    /* 存不了（隐私模式 / 配额）就当没存，不影响主流程 */
  }
}

export const isSoundEnabled = (kv?: KV): boolean => get(LS_ENABLED, kv) !== '0'
export const setSoundEnabled = (v: boolean, kv?: KV): void => put(LS_ENABLED, v ? '1' : '0', kv)
export const getVolume = (kv?: KV): number => parseVolume(get(LS_VOLUME, kv))
export const setVolume = (v: number, kv?: KV): void => put(LS_VOLUME, String(Math.min(1, Math.max(0, v))), kv)
export const getSoundSet = (kv?: KV): SoundSetId => parseSet(get(LS_SET, kv))
export const setSoundSet = (v: SoundSetId, kv?: KV): void => put(LS_SET, parseSet(v), kv)
export const getVoiceMode = (kv?: KV): VoiceMode => parseVoiceMode(get(LS_VOICE_MODE, kv))
export const setVoiceMode = (v: VoiceMode, kv?: KV): void => put(LS_VOICE_MODE, parseVoiceMode(v), kv)
export const getPersona = (kv?: KV): Persona => parsePersona(get(LS_VOICE_PERSONA, kv))
export const setPersona = (v: Persona, kv?: KV): void => put(LS_VOICE_PERSONA, parsePersona(v), kv)
