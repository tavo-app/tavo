
export const AUTO_WAIT_MS = { fast: 1500, normal: 3000, slow: 5000 } as const
export type AutoWait = keyof typeof AUTO_WAIT_MS
/** 结尾像没说完：等满这么久 */
export const AUTO_UNFINISHED_MS = 8000
/** 最后这一段出倒计时 */
export const AUTO_COUNTDOWN_MS = 1500
/** 定稿回来得晚（机器忙时要一秒多），也至少留这么久：给人看一眼，也够他开口叫停（人声判定要近半秒）。最快档按一半算 */
export const AUTO_MIN_COUNTDOWN_MS = 1200
/** 这么久没听到说话就自动关麦 */
export const AUTO_IDLE_MS = 5 * 60_000
/** 主进程断句前已经静了多久（src/main/voice/stt.ts 的 SILENCE_MS） */
export const SILENCE_HEAD_MS = 650
/** 太短的声音主进程不断句（MIN_SPEECH_MS），这么久没再报「在说」就当它说完了，别把后面的永远卡住 */
export const LIVE_STALE_MS = 2000

const TRAIL = /[\s，。！？、；：…,.!?;:~\-—]+$/u
const FILLER = /^(?:[呃额嗯唔哦噢啊诶欸]|u+m+|u+h+|e+r+|h+m+|[\s，。！？、；：…,.!?;:~\-—])*$/iu // i18n-allow: 语音识别规则，不是界面文案
// 只收「停在这儿多半还有下文」的；「这个 / 那个 / 对 / 好」单独收尾很常见，不收
const TAIL_ZH = /(?:呃|额|嗯|唔|然后|还有|因为|所以|但是|不过|而且|并且|就是|就是说|以及|或者|比如|比如说|如果|另外|和|跟|把|被|的话)$/u // i18n-allow: 判断口语有没有说完的词表，不是界面文字
const TAIL_EN = /(?:^|[^a-z'])(?:um+|uh+|er+|and|but|or|so|because|if|then|with|to|the|a|an|of|for|also|plus)$/i

/** 结尾停在语气词 / 连接词上 */
export function looksUnfinished(text: string): boolean {
  const t = text.replace(TRAIL, '')
  return TAIL_ZH.test(t) || TAIL_EN.test(t)
}
/** 除了语气词和标点什么都没有：不值得发 */
export const onlyFiller = (text: string): boolean => FILLER.test(text)

/** 输入框此刻能不能发：busy = 等一会儿就能（附件在复制、会话在启动、Bot 在忙），blocked = 要用户自己处理 */
export type SendGate = 'ready' | 'busy' | 'blocked'
export type AutoState =
  | { k: 'idle' }
  /** 最后一段倒计时 */
  | { k: 'count'; ms: number }
  /** 该发了，但输入框还在忙，等它 */
  | { k: 'busy' }
  /** 这一条不自动发了，等用户自己点：edited = 手动改过字，blocked = 现在发不出去 */
  | { k: 'held'; why: 'edited' | 'blocked' }
/** 输入框忙时多久再看一眼 */
export const AUTO_BUSY_POLL_MS = 1000

export interface AutoSendPorts {
  now(): number
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
  wait(): AutoWait
  /** 输入框里现在的全文 */
  text(): string
  gate(): SendGate
  onState(state: AutoState): void
  send(): void
  onIdle(): void
}

export class VoiceAutoSend {
  private running = false
  private live = false
  /** 断了句、定稿还没回来的句数 */
  private waiting = 0
  private dirty = false
  private hold: 'edited' | 'blocked' | null = null
  private quietSince = 0
  private shown: AutoState['k'] = 'idle'
  private due: unknown = null
  private stale: unknown = null
  private idle: unknown = null
  private readonly p: AutoSendPorts
  constructor(ports: AutoSendPorts) { this.p = ports }

  start(): void {
    this.stop()
    this.running = true; this.quietSince = this.p.now()
    // 开麦前框里就有字：那是用户自己写的草稿，不替他发
    if (this.p.text().trim()) this.hold = 'edited'
    this.bumpIdle()
  }
  stop(): void {
    this.running = false
    this.live = false; this.waiting = 0; this.dirty = false; this.hold = null
    this.clear('stale'); this.clear('idle'); this.disarm()
  }
  /** 听到人声 */
  speech(): void {
    if (!this.running) return
    this.live = true
    this.disarm(); this.bumpIdle()
    const heard = this.p.now()
    this.clear('stale')
    this.stale = this.p.setTimer(() => { this.stale = null; this.live = false; this.quietSince = heard; this.arm() }, LIVE_STALE_MS)
  }
  /** 主进程断句了，定稿在路上 */
  boundary(): void {
    if (!this.running) return
    this.live = false; this.clear('stale')
    this.waiting++; this.quietSince = this.p.now() - SILENCE_HEAD_MS
  }
  /** 一句定稿回来了；没识别出字 landed=false */
  final(landed: boolean): void {
    if (!this.running) return
    this.waiting = Math.max(0, this.waiting - 1)
    if (landed) this.dirty = true
    this.arm()
  }
  /** 攒着的字现在才写进输入框（换了输入框 / 上一条刚交完）：从此刻重新数 */
  landed(): void {
    if (!this.running) return
    this.dirty = true; this.quietSince = this.p.now(); this.arm()
  }
  /** 动了一下键盘但没改字：重新等 */
  poke(): void {
    if (!this.running) return
    this.bumpIdle(); this.quietSince = this.p.now(); this.arm()
  }
  /** 不是语音写进去的改动：框空了 = 发出去了或清掉了，从头来；还有字 = 用户改过（或发送失败退回来的），这一条不再自动发 */
  edited(): void {
    if (!this.running) return
    this.bumpIdle()
    if (!this.p.text().trim()) { this.reset(); return }
    this.hold = 'edited'; this.arm()
  }

  private clear(k: 'stale' | 'idle' | 'due'): void { if (this[k] !== null) this.p.clearTimer(this[k]); this[k] = null }
  private disarm(): void {
    this.clear('due'); this.show({ k: 'idle' })
  }
  private reset(): void { this.dirty = false; this.hold = null; this.disarm() }
  private show(state: AutoState): void {
    if (state.k === 'idle' && this.shown === 'idle') return
    this.shown = state.k; this.p.onState(state)
  }
  private bumpIdle(): void {
    this.clear('idle')
    this.idle = this.p.setTimer(() => { this.idle = null; if (this.running) this.p.onIdle() }, AUTO_IDLE_MS)
  }
  private arm(): void {
    this.clear('due')
    if (!this.running || !this.dirty || this.live || this.waiting) { this.disarm(); return }
    if (this.hold) { this.show({ k: 'held', why: this.hold }); return }
    this.disarm()
    const text = this.p.text()
    if (onlyFiller(text)) return
    const base = AUTO_WAIT_MS[this.p.wait()]
    const wait = looksUnfinished(text) ? Math.max(base, AUTO_UNFINISHED_MS) : base
    const left = Math.max(Math.min(AUTO_MIN_COUNTDOWN_MS, base / 2), this.quietSince + wait - this.p.now())
    const shown = Math.min(left, AUTO_COUNTDOWN_MS)
    if (left > shown) this.after(left - shown, () => this.count(shown))
    else this.count(shown)
  }
  private after(ms: number, fn: () => void): void {
    this.clear('due')
    this.due = this.p.setTimer(() => { this.due = null; fn() }, ms)
  }
  private count(ms: number): void {
    const gate = this.p.gate()
    if (gate === 'blocked') { this.block(); return }
    if (gate === 'busy') { this.show({ k: 'busy' }); this.after(AUTO_BUSY_POLL_MS, () => this.count(AUTO_COUNTDOWN_MS)); return }
    this.show({ k: 'count', ms })
    this.after(ms, () => this.fire())
  }
  private block(): void { this.hold = 'blocked'; this.show({ k: 'held', why: 'blocked' }) }
  private fire(): void {
    // 倒计时这一秒半里情况可能变了，再看一次
    const gate = this.p.gate()
    if (gate !== 'ready') { this.count(AUTO_COUNTDOWN_MS); return }
    this.reset(); this.p.send()
  }
}

const ON_KEY = 'voice-auto-send', WAIT_KEY = 'voice-auto-wait'
export const getAutoSend = (): boolean => localStorage.getItem(ON_KEY) === '1'
export const setAutoSend = (on: boolean): void => localStorage.setItem(ON_KEY, on ? '1' : '0')
export function getAutoWait(): AutoWait {
  const v = localStorage.getItem(WAIT_KEY)
  return v === 'fast' || v === 'slow' ? v : 'normal'
}
export const setAutoWait = (v: AutoWait): void => localStorage.setItem(WAIT_KEY, v)
