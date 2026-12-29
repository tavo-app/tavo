// 待处理提示音 + 小E 语音：播放入口。
//
// 提示音是 Web Audio 现场合成（没有音频文件）：套组数据在 soundSets.ts，合成链在 soundSynth.ts，
// 响度归一表在 soundNorm.ts（scripts/measure-status-sounds.mjs 生成）。语音是预渲染的 mp3 片段（voice.ts）。
// 偏好读写在 soundPrefs.ts（localStorage，纯函数）。这个文件只管：懒建 AudioContext、节流/插队/打断、
// 「提示音 + 语音」的先后次序、挂起省电。
//
// 木琴套组的参数与 2026-11-02 之前的旧实现逐字一致（soundSets.ts 的 wood），现在是可选的第四套。
//
// 次序：「提示音 + 语音」= 先响 cue，cue 本体结束后再等 VOICE_AFTER_CUE_MS（150ms）才开口，不叠。
// 打断：节流窗口（1200ms）内更高优先级的 cue 可插队，旧 cue 60ms 淡出；语音同样 60ms 淡出后换新。
// 试听：同一时刻只有一路（套组试听 / 小E 性格试听）；真实提醒、总开关、另一路试听都会打断它，
//       结束由 onPreviewChange / onVoicePreviewChange 通知界面（sound.wiring.test.mjs 钉着这些规矩）。

import {
  DEFAULT_VOLUME,
  LS_ENABLED,
  LS_SET,
  LS_VOICE_MODE,
  LS_VOICE_PERSONA,
  LS_VOLUME,
  getPersona,
  getSoundSet,
  getVoiceMode,
  getVolume as readVolume,
  isSoundEnabled as readEnabled,
  setPersona,
  setSoundEnabled as writeEnabled,
  setSoundSet,
  setVoiceMode,
  setVolume as writeVolume,
  type Persona
} from './soundPrefs.ts'
import { buildCue, fadeOutCue, masterChain, type BuiltCue } from './soundSynth.ts'
import { cueBodySec, type NoticeKind, type SoundSetId } from './soundSets.ts'
import { CueDeck, planPreview, suspendDelayMs, type DeckStart, type PreviewStep } from './soundPreview.ts'
import { THROTTLE_MS, VOICE_AFTER_CUE_MS, decideRing, planNotice, clipNameFor, type LastRing, type PlanInput } from './noticePolicy.ts'
import { VoicePlayer } from './voice.ts'
import { VoicePreview } from './voicePreview.ts'
import { clipUrl } from './voiceClips.ts'
import { getLang } from '../../i18n'

export type { NoticeKind } from './soundSets.ts'
export {
  getPersona, getSoundSet, getVoiceMode, setPersona, setSoundSet, setVoiceMode,
  LS_SET, LS_VOICE_MODE, LS_VOICE_PERSONA, LS_VOLUME, DEFAULT_VOLUME
}

let ctx: AudioContext | null = null
let master: GainNode | null = null
let last: LastRing | null = null
/** 播完之后把 AudioContext 挂起的定时器。见 scheduleSuspend */
let suspendTimer: ReturnType<typeof setTimeout> | null = null

/** 谁在响、谁被打断、试听开始和结束通知谁：全在 soundPreview.ts 的 CueDeck 里（那边测得了）。
 *  真实提醒、单声试听、连着试听都走它，「旧的 60ms 淡出、新的排在后面」只有那一处实现。 */
const deck = new CueDeck<BuiltCue>({
  now: () => (ctx ? ctx.currentTime : 0),
  build: (set, kind, at) => buildCue(ctx as AudioContext, master as GainNode, set, kind, at),
  fade: (c) => { if (ctx) fadeOutCue(ctx, c) },
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>)
})

export const isSoundEnabled = (): boolean => readEnabled()
/** 提示音总开关关了，或提醒方式选了「关」：这时 ringBatch 什么都不会响 */
export const isNoticeSilent = (): boolean => !readEnabled() || getVoiceMode() === 'off'
export const getVolume = (): number => readVolume()

/** 总开关。关掉时把正在进行的试听也停下 —— 开关只在试听开头查一次，不停的话剩下那一声会照响 */
export function setSoundEnabled(on: boolean): void {
  writeEnabled(on)
  if (!on) stopPreview()
}

export function setVolume(v: number): void {
  writeVolume(v)
  applyVolume()
}

function applyVolume(): void {
  const v = readVolume()
  if (master) master.gain.value = v
  voicePlayer.setVolume(v)
}

/** 别的窗口改了偏好：音量立刻生效（其余偏好每次现读，不用管）。App 启动时挂一次 */
export function watchSoundPrefs(): () => void {
  const on = (e: StorageEvent): void => {
    if (e.key === LS_VOLUME || e.key === null) applyVolume()
    // 别的窗口关了总开关：这边正在试听的话停下
    if ((e.key === LS_ENABLED || e.key === null) && !readEnabled()) stopPreview()
  }
  window.addEventListener('storage', on)
  return () => window.removeEventListener('storage', on)
}

const voicePlayer = new VoicePlayer({
  resolve: (persona, name) => clipUrl(getLang(), persona, name),
  create: (url) => new Audio(url),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  log: (msg, err) => console.warn(msg, err ?? '')
})

/** 小E 性格试听：谁在试听、念完通知谁，在 voicePreview.ts（那边测得了）。只认自己发起的那一次，
 *  真实提醒念的片段不算试听。两路试听之间谁打断谁见下面 stopPreview / startSteps / previewPersona，sound.wiring.test.mjs 钉着。 */
const voicePreview = new VoicePreview({
  play: (persona, onEnd) => voicePlayer.play(persona, clipNameFor('done'), readVolume(), 0, onEnd),
  stop: () => voicePlayer.stop()
})

/** 懒初始化。AudioContext 是稀缺资源（每个页面有数量上限），不响的时候一个都不建。 */
function ensureCtx(): boolean {
  if (ctx) return true
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    ctx = new AC()
    master = masterChain(ctx, readVolume())
    return true
  } catch {
    // 没有音频设备 / 被策略挡住：静默降级，绝不因为提示音报错影响主流程
    ctx = null
    return false
  }
}

/** 排一声或一串（不管节流）。`previewUiSec` 给了就是一次试听。放不出声音返回 null */
function startSteps(set: SoundSetId, steps: readonly PreviewStep[], previewUiSec?: number): DeckStart | null {
  // 提示音一响（套组试听、单声试听、真实提醒都走这里），正在进行的语音试听让路：
  // 同一时刻只有一路试听，真实提醒也要打断它。没有语音试听时这句什么都不做（不会去碰真实语音）
  voicePreview.stop()
  if (!ensureCtx() || !ctx || !master) return null
  try {
    // 页面长时间没声音时 AudioContext 会被挂起，播之前先唤醒
    if (ctx.state === 'suspended') void ctx.resume()
    // 每次响之前对一遍音量：滑块 / 别的窗口 / 直接改存储都以 localStorage 为准
    master.gain.value = readVolume()
    // 还在响的旧 cue 60ms 淡出、新的排在后面：CueDeck.start 里做
    const r = deck.start(set, steps, previewUiSec === undefined ? {} : { previewUiSec })
    scheduleSuspend(r.endAt - ctx.currentTime)
    return r
  } catch (e) {
    console.warn('[sound] 提示音播放失败', e)
    return null
  }
}

/** 响一个 cue（不管节流）。成功返回 cue 本体时长（秒），失败 -1 */
function startCue(set: SoundSetId, kind: NoticeKind): number {
  return startSteps(set, [{ kind, at: 0 }]) ? cueBodySec(set, kind) : -1
}

/** 一批提醒的统一入口（useNoticeSound 调）。节流/插队按整批的 cue 种类决定；
 *  语音与提示音的次序见文件头。 */
export function ringBatch(input: Omit<PlanInput, 'enabled' | 'mode'>): void {
  const plan = planNotice({ ...input, enabled: readEnabled(), mode: getVoiceMode() })
  if (!plan.kind) return
  const now = Date.now()
  const decision = decideRing(now, last, plan.kind, THROTTLE_MS)
  if (decision === 'drop') return
  last = { at: now, kind: plan.kind }
  if (decision === 'cut') voicePlayer.stop()
  let bodySec = 0
  if (plan.cue) bodySec = Math.max(0, startCue(getSoundSet(), plan.kind))
  if (plan.clip) {
    const delay = plan.cue && bodySec > 0 ? Math.round(bodySec * 1000) + VOICE_AFTER_CUE_MS : 0
    voicePlayer.play(getPersona(), plan.clip, readVolume(), delay)
  }
}

/** 设置面板里的「试听」：绕过节流和总开关以外的一切；指定套组可以试没选中的那一套 */
export function previewCue(kind: NoticeKind, set?: SoundSetId): void {
  if (!readEnabled()) return
  last = null
  startCue(set ?? getSoundSet(), kind)
}

/** 兼容旧调用：试听当前套组 */
export function previewNotice(kind: NoticeKind): void {
  previewCue(kind)
}

/** 瓷片右下角的试听：先「任务完成」再「等待审批」，一次排好。绕过节流；总开关关着不响。
 *  返回界面上该显示多久（秒，进度线用）；放不出声音返回 -1。
 *  什么时候结束（自己响完、再按一次、被真实提醒或别的试听打断、总开关被关）由 onPreviewChange 通知，调用方不用自己计时。 */
export function previewSet(set: SoundSetId): number {
  if (!readEnabled()) return -1
  last = null
  const plan = planPreview(set)
  const r = startSteps(set, plan.steps, plan.uiSec)
  return r ? r.leadSec + plan.uiSec : -1
}

/** 停掉正在进行的试听，提示音和小E 语音两路都停（没在试听就什么都不做） */
export function stopPreview(): void {
  deck.stopPreview()
  voicePreview.stop()
}

/** 订阅试听状态：开始时给套组，结束或被打断时给 null。返回退订函数 */
export function onPreviewChange(fn: (set: SoundSetId | null) => void): () => void {
  return deck.onPreview(fn)
}

/** 性格瓷片右下角的试听：念这个性格的「任务完成」。总开关关着不念。返回有没有起来。
 *  同一时刻只有一路试听：先把正在进行的提示音试听停掉。
 *  什么时候结束（念完、再按一次、被真实提醒或别的试听打断、总开关被关）由 onVoicePreviewChange 通知，调用方不用自己计时。 */
export function previewPersona(persona: Persona): boolean {
  if (!readEnabled()) return false
  deck.stopPreview()
  return voicePreview.start(persona)
}

/** 只停语音试听。没在试听就什么都不做，尤其不会掐掉真实提醒正在念的那一条 */
export function stopVoicePreview(): void {
  voicePreview.stop()
}

/** 订阅语音试听状态：开始时给性格，结束或被打断时给 null。返回退订函数 */
export function onVoicePreviewChange(fn: (persona: Persona | null) => void): () => void {
  return voicePreview.onChange(fn)
}

/** 响完就把 AudioContext 挂起。
 *
 *  不挂起的话，输出设备的时钟线程（AudioOutputDevice）和混响的卷积线程会**从第一声起
 *  一直活到退出**——2026-09-14 在正式版的渲染进程里数到了它们。它们不烧 CPU（全在等消息），
 *  但占着音频设备、每个渲染周期都醒一次，是纯粹的待机成本。
 *  播放入口开头本来就有「挂起了就 resume」，所以挂起对下一声毫无影响。
 *  连着响时每次重排定时器，最后一声之后 1.6 秒才真的挂。
 *
 *  `untilEndSec` = 从现在到这一组声音真正结束还有多久。单独一声算下来仍是 1.6 秒；
 *  连着试听两声会更久（suspendDelayMs）—— 固定 1.6 秒的话，气泡、像素两套的第二声会被截掉尾巴。 */
function scheduleSuspend(untilEndSec: number): void {
  if (suspendTimer) clearTimeout(suspendTimer)
  suspendTimer = setTimeout(() => {
    suspendTimer = null
    if (ctx && ctx.state === 'running') void ctx.suspend().catch(() => { /* 挂不起来就留着，下次照常播 */ })
  }, suspendDelayMs(untilEndSec))
}
