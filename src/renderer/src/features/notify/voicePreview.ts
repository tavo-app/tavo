// 小E 性格试听的「谁在试听」状态机（选项瓷片第 1 期 b）。纯逻辑，依赖全部注入，node --test 直接测。
//
// 为什么单独一个：性格瓷片右下角的键要在「念完」时变回去，而语音播放器同一时刻只有一个声道 ——
// 真实提醒念的片段、别的试听都会顶掉它。所以「进行中」只认**自己发起的那一次**（凭据 token）：
// 播放器给这一次发的结束通知才算数；别的片段念完、迟到的旧通知，都不会把键弄乱。
// 套组试听的同类逻辑在 soundPreview.ts 的 CueDeck；两路之间谁打断谁，在 sound.ts 里接线（sound.wiring.test.mjs 钉着）。
import type { Persona } from './soundPrefs.ts'

export interface VoicePreviewDeps {
  /** 开始念这个性格的试听片段。念完、被打断、失败时调 onEnd（至多一次）。没起来返回 false（此时不会调 onEnd） */
  play(persona: Persona, onEnd: () => void): boolean
  /** 让播放器停。它会把正在念的那一条的结束通知当场发出来 */
  stop(): void
}

type Listener = (persona: Persona | null) => void

export class VoicePreview {
  private readonly d: VoicePreviewDeps
  private cur: Persona | null = null
  /** 上一次通知给订阅者的值。只在「最终状态」变了才通知：换一个性格时中间不闪一下「没有」，没起来的也不闪一下「正在试听」 */
  private emitted: Persona | null = null
  private token = 0
  /** 正在 play() 里面：同步触发的结束通知（顶掉旧的、构造抛错）先记状态，等 play() 回来再统一通知 */
  private starting = false
  private readonly listeners = new Set<Listener>()

  constructor(d: VoicePreviewDeps) {
    this.d = d
  }

  /** 正在试听哪个性格；没有就是 null */
  get active(): Persona | null {
    return this.cur
  }

  /** 开始（或重新开始）试听这个性格。没起来返回 false */
  start(persona: Persona): boolean {
    const my = ++this.token
    // 换一个性格：先让播放器停下现在这一条。VoicePlayer.play 在找不到新片段时直接返回 false、不会去停旧的，
    // 不先停的话界面说「没在试听」，旧的那条却还在背后念，之后也没人停得了它（独立评审发现）。
    // 新的起得来时这一步没有副作用：旧的本来就要被顶掉，它的结束通知凭据已经作废。
    if (this.cur !== null) {
      try { this.d.stop() } catch { /* 播放器不抛 */ }
    }
    this.cur = persona
    this.starting = true
    let ok = false
    try {
      ok = this.d.play(persona, () => this.end(my))
    } catch {
      ok = false // 播放器本来就不抛；真抛了就当没起来，别把「进行中」留着
    } finally {
      this.starting = false
    }
    if (!ok && this.token === my) this.cur = null
    this.sync()
    return ok
  }

  /** 停掉试听。没在试听就什么都不做 —— 尤其不去碰播放器：那时里面念的可能是真实提醒，不能被它掐掉 */
  stop(): void {
    if (this.cur === null) return
    this.token++ // 这一次的结束通知作废，下面自己清
    this.cur = null
    try { this.d.stop() } catch { /* 播放器不抛 */ }
    this.sync()
  }

  /** 订阅试听状态：开始（给性格）、结束或被打断（给 null）。返回退订函数 */
  onChange(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }

  private end(my: number): void {
    if (this.token !== my) return // 旧的一次迟到的通知
    this.cur = null
    if (!this.starting) this.sync()
  }

  private sync(): void {
    if (this.cur === this.emitted) return
    this.emitted = this.cur
    for (const fn of [...this.listeners]) {
      // 界面那头出错不能连累声音，也不能连累别的订阅者
      try { fn(this.cur) } catch (e) { console.warn('[sound] 语音试听状态订阅者出错', e) }
    }
  }
}
