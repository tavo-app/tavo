// 小E 语音播放器：一次只念一条；新的打断旧的（短淡出）；任何失败静默 + 记日志，绝不抛。
// 只播预渲染片段——**没有系统朗读（TTS）回退**，也从不念项目名 / 对话名 / 消息内容。
// 依赖全部注入（音频元素工厂、定时器、日志），node --test 直接测。
import type { Persona } from './soundPrefs.ts'
import { INTERRUPT_FADE_MS } from './noticePolicy.ts'

export interface AudioLike {
  volume: number
  currentTime: number
  /** 这一条自己播完时浏览器会调它（HTMLAudioElement 原生就有）。可以没有：没有就只是拿不到「念完」 */
  onended?: ((ev: Event) => void) | null
  play(): Promise<void> | void
  pause(): void
}

export interface VoiceDeps {
  resolve: (persona: Persona, name: string) => string | undefined
  create: (url: string) => AudioLike
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (h: unknown) => void
  log: (msg: string, err?: unknown) => void
}

export class VoicePlayer {
  private cur: AudioLike | null = null
  private startTimer: unknown = null
  private fadeTimer: unknown = null
  private fading: AudioLike | null = null
  /** 当前这一次播放的结束通知。每次 play() 一个，通知过就清掉 —— 一次 play 最多通知一次 */
  private endCb: (() => void) | null = null

  private readonly d: VoiceDeps
  constructor(d: VoiceDeps) {
    this.d = d
  }

  get playing(): boolean {
    return this.cur !== null || this.startTimer !== null
  }

  /** delayMs 之后开口（0 = 立刻）。volume 0..1，等于主音量。
   *  onEnd：这一次「结束了」时通知一次 —— 念完、被打断（stop() 或被新的 play() 顶掉，当场通知，不等淡出走完）、
   *  还没开口就被取消、播放被拒、构造抛错，都算。找不到片段（返回 false）时不通知：调用方看返回值就知道没起来。 */
  play(persona: Persona, name: string, volume: number, delayMs = 0, onEnd?: () => void): boolean {
    const url = this.d.resolve(persona, name)
    if (!url) {
      this.d.log(`[voice] 找不到片段 ${persona}/${name}`)
      return false
    }
    this.stop() // 被顶掉的上一条在这里发它自己的结束通知
    this.endCb = onEnd ?? null
    const start = (): void => {
      this.startTimer = null
      try {
        const a = this.d.create(url)
        a.volume = Math.min(1, Math.max(0, volume))
        // 只认「现在这一条」：旧片段淡出期间自己走完，不能算到新的头上
        a.onended = () => {
          if (this.cur !== a) return
          this.cur = null
          this.notifyEnd()
        }
        this.cur = a
        const r = a.play()
        if (r && typeof (r as Promise<void>).catch === 'function') {
          ;(r as Promise<void>).catch((e) => {
            this.d.log(`[voice] 播放被拒 ${persona}/${name}`, e)
            if (this.cur === a) {
              this.cur = null
              this.notifyEnd()
            }
          })
        }
      } catch (e) {
        this.cur = null
        this.d.log(`[voice] 播放失败 ${persona}/${name}`, e)
        this.notifyEnd()
      }
    }
    if (delayMs > 0) this.startTimer = this.d.setTimer(start, delayMs)
    else start()
    return true
  }

  /** 把这一次的结束通知发出去（只发一次）。界面那头抛错不能连累播放器 */
  private notifyEnd(): void {
    const cb = this.endCb
    this.endCb = null
    if (!cb) return
    try { cb() } catch (e) { this.d.log('[voice] 结束通知出错', e) }
  }

  /** 打断：把正在念的在 INTERRUPT_FADE_MS 内淡到 0 再停；还没开口的排程直接取消。结束通知当场发，不等淡出走完 */
  stop(): void {
    if (this.startTimer !== null) {
      this.d.clearTimer(this.startTimer)
      this.startTimer = null
      this.notifyEnd()
    }
    const a = this.cur
    // 没有正在念的：上一次 stop() 排的淡出让它自己走完（ringBatch 先 stop() 再 play()，play() 里的第二次 stop() 不能把淡出掐掉，
    // 否则旧语音既不淡出也不暂停，和新语音叠着播完——发版前审查 M1）
    if (!a) return
    if (this.fadeTimer !== null) {
      this.d.clearTimer(this.fadeTimer)
      this.fadeTimer = null
      // 上一条的淡出还没走完又来了新的打断：旧的直接停掉，别让它悬着
      try { this.fading?.pause() } catch { /* 已经停了 */ }
    }
    this.cur = null
    this.notifyEnd()
    this.fading = a
    const steps = 6
    const v0 = a.volume
    let i = 0
    const tick = (): void => {
      i++
      try {
        if (i >= steps) {
          a.pause()
          this.fadeTimer = null
          if (this.fading === a) this.fading = null
          return
        }
        a.volume = v0 * (1 - i / steps)
        this.fadeTimer = this.d.setTimer(tick, INTERRUPT_FADE_MS / steps)
      } catch (e) {
        this.d.log('[voice] 淡出失败', e)
      }
    }
    this.fadeTimer = this.d.setTimer(tick, INTERRUPT_FADE_MS / steps)
  }

  /** 主音量变了（storage 事件 / 滑块）：正在念的跟着变 */
  setVolume(v: number): void {
    if (this.cur) this.cur.volume = Math.min(1, Math.max(0, v))
  }
}
