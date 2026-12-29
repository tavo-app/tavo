// 小E 引导语音播放器（首启引导 v2，任务 2）。规格见 docs/reports/2026-12-17-首启引导v2-可交互demo.html 的 speak / lipSync / flap。
// 嘴型按播放进度（audio.currentTime）取预先算好的口型表，不用定时器累加；没有声音（静音 / 没这句）时按字幕时长假装说话。
// 全部依赖可注入，node --test 直接跑。
import { guideUrl, guideVisemes } from './guideAssets.ts'

export type Mouth = '' | 'a' | 'h' | 'i' | 'o'
/** space-idle：没派任务的人第一次点开「上手」清单念的那句（2026-12-18） */
export type GuideKey = 'intro' | 'view' | 'perm' | 'connect' | 'task' | 'plan' | 'space' | 'space-idle' | 'pick'

export interface AudioLike {
  currentTime: number
  paused: boolean
  ended: boolean
  playbackRate: number
  preservesPitch: boolean
  onended: (() => void) | null
  play(): Promise<void>
  pause(): void
}

export interface GuideVoiceDeps {
  makeAudio(url: string): AudioLike
  /** 读 eas.sound.enabled（没写过视为开），由使用处注入 */
  soundEnabled(): boolean
  now(): number
  setMouth(m: Mouth): void
  /** 以下可选，默认用浏览器的；测试注入 */
  urlOf?(lang: string, key: string): string | undefined
  visemesOf?(lang: string, key: string): string
  raf?(cb: () => void): number
  caf?(id: number): void
  setTimer?(cb: () => void, ms: number): unknown
  clearTimer?(h: unknown): void
}

export interface SayOpts {
  onEnd?: () => void
  /** 字幕（无声时据此估说话时长）；不传按 0 字算 */
  text?: string
}

/** playing：已开始出声；blocked：浏览器拦了自动出声（等用户点一下再 say 一次）；silent：没声音，只假装说话 */
export type GuideSayResult = 'playing' | 'blocked' | 'silent'

export const VIS_STEP = 0.05
export const INTRO_RATE = 1.12
export const GUIDE_RATE = 1.3

export function mouthAt(vis: string, t: number): Mouth {
  if (!(t >= 0)) return ''
  const c = vis[Math.floor(t / VIS_STEP)]
  return c === 'a' || c === 'h' || c === 'i' || c === 'o' ? c : ''
}

export function rateFor(key: GuideKey): number {
  return key === 'intro' ? INTRO_RATE : GUIDE_RATE
}

/** 无声时假装说话的时长（毫秒） */
export function silentMs(chars: number): number {
  return Math.min(4200, 600 + chars * 90) / GUIDE_RATE
}

const FLAP = 'hahoa0hi'

export function createGuideVoice(deps: GuideVoiceDeps): {
  say(key: GuideKey, lang: string, opts?: SayOpts): Promise<GuideSayResult>
  stop(): void
} {
  const urlOf = deps.urlOf ?? guideUrl
  const visemesOf = deps.visemesOf ?? guideVisemes
  const raf = deps.raf ?? ((cb) => requestAnimationFrame(cb))
  const caf = deps.caf ?? ((id) => cancelAnimationFrame(id))
  const setTimer = deps.setTimer ?? ((cb, ms) => setTimeout(cb, ms))
  const clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))

  let audio: AudioLike | null = null
  let rafId = 0
  let flapT: unknown = null
  let endT: unknown = null
  let gen = 0

  const halt = (): void => {
    gen++
    if (audio) {
      audio.onended = null
      audio.pause()
      audio = null
    }
    if (rafId) caf(rafId)
    rafId = 0
    if (flapT != null) clearTimer(flapT)
    if (endT != null) clearTimer(endT)
    flapT = endT = null
    deps.setMouth('')
  }

  function lipSync(a: AudioLike, vis: string, my: number): void {
    const tick = (): void => {
      if (my !== gen) return
      if (a.paused || a.ended) {
        deps.setMouth('')
        return
      }
      deps.setMouth(mouthAt(vis, a.currentTime))
      rafId = raf(tick)
    }
    rafId = raf(tick)
  }

  function pretend(ms: number, onEnd: (() => void) | undefined, my: number): void {
    const end = deps.now() + ms
    const loop = (): void => {
      if (my !== gen) return
      if (deps.now() >= end) {
        deps.setMouth('')
        flapT = null
        return
      }
      const c = FLAP[Math.floor(Math.random() * FLAP.length)]
      deps.setMouth(c === '0' ? '' : (c as Mouth))
      flapT = setTimer(loop, 110)
    }
    loop()
    endT = setTimer(() => {
      if (my !== gen) return
      onEnd?.()
    }, ms)
  }

  return {
    say(key, lang, opts): Promise<GuideSayResult> {
      halt()
      const my = gen
      const url = key === 'pick' ? undefined : urlOf(lang, key)
      if (!url || !deps.soundEnabled()) {
        pretend(silentMs((opts?.text ?? '').length), opts?.onEnd, my)
        return Promise.resolve('silent')
      }
      const a = deps.makeAudio(url)
      audio = a
      a.preservesPitch = true
      a.playbackRate = rateFor(key)
      a.onended = () => {
        if (my !== gen) return
        deps.setMouth('')
        opts?.onEnd?.()
      }
      const vis = visemesOf(lang, key)
      let started: Promise<void>
      try {
        started = a.play()
      } catch {
        started = Promise.reject(new Error('play'))
      }
      // 拒绝是异步才知道的（浏览器的自动出声策略），所以 say 返回 Promise，等 play() 落定
      return started.then(
        (): GuideSayResult => {
          if (my === gen) lipSync(a, vis, my)
          return 'playing'
        },
        (): GuideSayResult => {
          if (my === gen) deps.setMouth('')
          return 'blocked'
        }
      )
    },
    stop: halt
  }
}
