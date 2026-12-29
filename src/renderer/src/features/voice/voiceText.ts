// 听写的字怎么攒（灵动岛的语音气泡用，2026-12-21）。规矩和 VoiceButton 里那份一致：
//   · partial 是正在说的这一句，会一直变；
//   · 空 partial = 这一句说完了、离线模型正在重认，**预览字不能消失**，先排队等定稿；
//   · final 按序定稿，同一段（segment）只认一次。
import type { Tidied } from '../../../../shared/voiceTidied.ts'
import { joinSpeech, TAKES_MAX, type SpokenTake } from '../../../../shared/islandDrop.ts'

export class VoiceText {
  settled = ''
  /** 整理过的句子，留着原话 */
  readonly tidied: Tidied[] = []
  private live = ''
  private waiting: string[] = []
  private seen = new Set<string>()

  get interim(): string { return this.waiting.reduce(joinSpeech, '') + this.live }

  partial(text: string): void {
    if (text) this.live = text
    else if (this.live) { this.waiting.push(this.live); this.live = '' }
  }

  final(text: string, segment?: string, said = text): void {
    if (segment) {
      if (this.seen.has(segment)) return
      this.seen.add(segment)
    }
    if (this.waiting.length) this.waiting.shift()
    else this.live = ''
    if (text) this.settled = joinSpeech(this.settled, text)
    if (text && said !== text) this.tidied.push({ said, wrote: text })
  }

  /** 收尾：定稿都到了，剩下没定的预览字是重认后判为空的，不留 */
  end(): void { this.live = ''; this.waiting = [] }
  /** 换了落点时还没说满一句（太短、听写那边不会再定稿）：正在变的那几个字不留 */
  drop(): void { this.live = '' }
}

/** 一次录音里的几个落点，各攒各的字：用户边说边挪光标，每挪一次换一个 */
export class VoiceTakes {
  private takes = new Map<number, VoiceText>()
  private of(id: number): VoiceText {
    let t = this.takes.get(id)
    if (!t) {
      this.takes.set(id, (t = new VoiceText()))
      if (this.takes.size > TAKES_MAX) this.takes.delete(this.takes.keys().next().value!)
    }
    return t
  }
  partial(id: number, text: string): void {
    // 听写那边先给上一个落点收句（空 partial）再出新落点的字：轮到新落点时，旧的还挂着没收句的就是太短、不会再定稿的
    if (text) for (const [k, t] of this.takes) if (k !== id) t.drop()
    this.of(id).partial(text)
  }
  final(id: number, text: string, segment?: string, said = text): void { this.of(id).final(text, segment, said) }
  end(): void { for (const t of this.takes.values()) t.end() }
  list(): SpokenTake[] { return [...this.takes].map(([id, t]) => ({ id, settled: t.settled, interim: t.interim, ...(t.tidied.length ? { tidied: t.tidied } : {}) })) }
}
