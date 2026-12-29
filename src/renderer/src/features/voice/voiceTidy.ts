// 语音落字前的整理（2026-12-28）：认词（voiceWords.ts）+ 去口语（voiceClean.ts）。麦克风按钮和灵动岛共用这一份。
//
// 只在说完一句时算一次；词表开麦后第一句才建，收麦就丢，不常驻。出任何错都原样落字 —— 丢了用户说的话比没整理严重得多。
import { swapBack, type Tidied } from '../../../../shared/voiceTidied.ts'
import { cleanSpeech } from './voiceClean.ts'
import { looksUnfinished } from './voiceAutoSend.ts'
import { buildWords, fixWords, type Words } from './voiceWords.ts'

const ON_KEY = 'voice-tidy', WORDS_KEY = 'voice-own-words'
export const getTidyOn = (): boolean => localStorage.getItem(ON_KEY) !== '0'
export const setTidyOn = (on: boolean): void => localStorage.setItem(ON_KEY, on ? '1' : '0')
export const getOwnWords = (): string => localStorage.getItem(WORDS_KEY) ?? ''
export const setOwnWords = (raw: string): void => localStorage.setItem(WORDS_KEY, raw)

/** 去哪儿找这次会说到的词 */
export interface VoiceContext { cwd?: string; chat?: () => string }

const SCAN_MAX = 20_000
/** 一直开着麦（说完自动发送）时对话在往前走：隔这么久重取一次 */
const FRESH_MS = 60_000

export class VoiceTidy {
  private from: VoiceContext = {}
  private files: readonly string[] = []
  private words: Words | null = null
  private own = ''
  private at = 0
  private round = 0
  /** 上一句的原话，只在「去掉的正好是没说完的迹象」时有：自动发送据此多等一会儿 */
  tail = ''

  begin(from: VoiceContext): void {
    this.end()
    this.from = from
    const round = this.round
    if (from.cwd && getTidyOn()) void window.api.fs.recentFiles(from.cwd, SCAN_MAX, false)
      .then((list) => { if (round === this.round) { this.files = list.map((f) => f.name); this.words = null } }, () => {})
  }
  end(): void { this.round++; this.words = null; this.files = []; this.from = {}; this.tail = '' }

  say(said: string): string {
    this.tail = ''
    if (!getTidyOn()) return said
    try {
      const own = getOwnWords(), now = Date.now()
      if (!this.words || own !== this.own || now - this.at > FRESH_MS) {
        this.words = buildWords({ own, files: this.files, chat: this.from.chat?.() ?? '' }); this.own = own; this.at = now
      }
      const wrote = cleanSpeech(fixWords(said, this.words))
      if (looksUnfinished(said) && !looksUnfinished(wrote)) this.tail = said
      return wrote
    } catch (e) { console.warn('[voice:tidy]', e); return said }
  }
}

type Box = HTMLElement & { value?: string; maxLength?: number; setSelectionRange?: (a: number, b: number) => void }
/** 把这次录音里整理过的句子换回原话。put 把字写到选区里（各输入框自己的那条路）。返回还有没有换成 */
export function restoreInto(find: (target: string) => Box | null, put: (el: Box, text: string) => boolean, list: readonly (Tidied & { target: string })[]): boolean {
  let any = false
  for (const t of [...list].reverse()) {
    const el = find(t.target), value = el?.value
    if (!el || value === undefined || !el.setSelectionRange) continue
    const hit = swapBack(value, t)
    if (!hit || (el.maxLength && el.maxLength > 0 && value.length - (hit.to - hit.from) + hit.text.length > el.maxLength)) continue
    el.setSelectionRange(hit.from, hit.to)
    if (put(el, hit.text)) any = true
  }
  return any
}
