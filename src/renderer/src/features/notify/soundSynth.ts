// 提示音合成：给定套组 + 状态，在任意 BaseAudioContext（实时或 Offline）上搭一条**独立信号链**。
// 实时播放（sound.ts）和响度测量（scripts/measure-status-sounds.mjs 的 OfflineAudioContext）用同一份代码，
// 测的就是响的。
//
// 每个 cue = 独立链：voices → (dry + 卷积混响) → 软饱和(可选) → 归一增益 → 淡出节点 → 输出。
// 淡出节点两个用途：①到时长上限前 80ms 线性归零（硬上限）；②被更高优先级的 cue 打断时 60ms 淡出。

import { CAP_SEC, SOUND_SETS, type NoticeKind, type Note, type SoundSetId, type VoiceKind } from './soundSets.ts'
import { normFor } from './soundNorm.ts'

const MASTER_LP_HZ = 7200

/** 种子随机：噪声与混响脉冲响应可复现，测量脚本两次跑出同一组数字 */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function env(g: GainNode, t: number, atk: number, peak: number, dur: number): void {
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + atk)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
}

type VoiceFn = (ac: BaseAudioContext, dst: AudioNode, n: Note, t: number, ctxOpts: VoiceOpts) => void
interface VoiceOpts {
  kind: NoticeKind
  clickNoise: number
  clickBody: number
}

/** 木琴：基频 + 4 倍泛音（0.15），4 倍泛音衰减时长 ×0.62。与旧 sound.ts 的 tone() 逐项一致 */
const vWood: VoiceFn = (ac, dst, n, t) => {
  for (const [mult, amp, df] of [[1, 1, 1], [4, 0.15, 0.62]] as const) {
    const osc = ac.createOscillator()
    const g = ac.createGain()
    osc.type = 'sine'
    osc.frequency.value = n.f * mult
    const d = n.dur * df
    env(g, t, 0.004, n.vel * amp, d)
    osc.connect(g)
    g.connect(dst)
    osc.start(t)
    osc.stop(t + d + 0.05)
  }
}

/** 点击：短正弦 + 一粒带通噪声。body/noise 两个倍数用来把响度补到目标 */
const vClick: VoiceFn = (ac, dst, n, t, o) => {
  const sr = ac.sampleRate
  const osc = ac.createOscillator()
  const og = ac.createGain()
  osc.type = 'sine'
  osc.frequency.value = n.f
  env(og, t, 0.001, n.vel * 0.9, Math.max(0.03, n.dur * 0.6 * o.clickBody))
  osc.connect(og)
  og.connect(dst)
  osc.start(t)
  osc.stop(t + n.dur * o.clickBody + 0.05)
  const nb = ac.createBuffer(1, Math.floor(sr * 0.06), sr)
  const nd = nb.getChannelData(0)
  const r = prng(77 + Math.round(n.f))
  for (let i = 0; i < nd.length; i++) nd[i] = r() * 2 - 1
  const ns = ac.createBufferSource()
  const bp = ac.createBiquadFilter()
  const ng = ac.createGain()
  ns.buffer = nb
  bp.type = 'bandpass'
  bp.frequency.value = n.f * 1.7
  bp.Q.value = 2.5
  env(ng, t, 0.0008, n.vel * 0.8 * o.clickNoise, 0.022)
  ns.connect(bp)
  bp.connect(ng)
  ng.connect(dst)
  ns.start(t)
}

/** 气泡：正弦滑音（done 等上滑；fail 下滑），带 2 倍泛音 0.18 */
const vBubble: VoiceFn = (ac, dst, n, t, o) => {
  const up = o.kind !== 'fail'
  for (const [mult, a] of [[1, 1], [2, 0.18]] as const) {
    const osc = ac.createOscillator()
    const g = ac.createGain()
    osc.type = 'sine'
    const f0 = up ? n.f * 0.62 : n.f * 1.35
    const f1 = up ? n.f * 1.45 : n.f * 0.62
    osc.frequency.setValueAtTime(f0 * mult, t)
    osc.frequency.exponentialRampToValueAtTime(f1 * mult, t + n.dur * 0.75)
    env(g, t, 0.006, n.vel * a, n.dur)
    osc.connect(g)
    g.connect(dst)
    osc.start(t)
    osc.stop(t + n.dur + 0.03)
  }
}

const pulseCache = new WeakMap<BaseAudioContext, PeriodicWave>()
function pulseWave(ac: BaseAudioContext): PeriodicWave {
  const hit = pulseCache.get(ac)
  if (hit) return hit
  const duty = 0.25
  const M = 40
  const re = new Float32Array(M + 1)
  const im = new Float32Array(M + 1)
  for (let k = 1; k <= M; k++) {
    re[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty)
    im[k] = (2 / (k * Math.PI)) * (1 - Math.cos(k * Math.PI * duty))
  }
  const w = ac.createPeriodicWave(re, im)
  pulseCache.set(ac, w)
  return w
}

/** 像素·团子：25% 占空比方波，过低通磨掉棱角 */
const vPulse: VoiceFn = (ac, dst, n, t) => {
  const osc = ac.createOscillator()
  const g = ac.createGain()
  const fl = ac.createBiquadFilter()
  osc.setPeriodicWave(pulseWave(ac))
  osc.frequency.value = n.f
  fl.type = 'lowpass'
  fl.frequency.value = 3600
  fl.Q.value = 0.4
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(n.vel * 0.5, t + 0.004)
  g.gain.setValueAtTime(n.vel * 0.5, t + n.dur * 0.55)
  g.gain.exponentialRampToValueAtTime(0.0001, t + n.dur)
  osc.connect(fl)
  fl.connect(g)
  g.connect(dst)
  osc.start(t)
  osc.stop(t + n.dur + 0.03)
}

const VOICES: Record<VoiceKind, VoiceFn> = { wood: vWood, click: vClick, bubble: vBubble, pulse: vPulse }

const irCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>()
function makeIR(ac: BaseAudioContext, sec: number, pow: number): AudioBuffer {
  let m = irCache.get(ac)
  if (!m) irCache.set(ac, (m = new Map()))
  const key = `${sec}|${pow}`
  const hit = m.get(key)
  if (hit) return hit
  const len = Math.floor(ac.sampleRate * sec)
  const buf = ac.createBuffer(2, len, ac.sampleRate)
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c)
    const r = prng(4242 + c * 101)
    for (let i = 0; i < len; i++) d[i] = (r() * 2 - 1) * Math.pow(1 - i / len, pow)
  }
  m.set(key, buf)
  return buf
}

/** 主链：音量 → 7.2kHz 低通（砍掉过尖的高频，与旧 sound.ts 相同）→ 输出 */
export function masterChain(ac: BaseAudioContext, vol: number): GainNode {
  const m = ac.createGain()
  m.gain.value = vol
  const lp = ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = MASTER_LP_HZ
  lp.Q.value = 0.7
  m.connect(lp)
  lp.connect(ac.destination)
  return m
}

function satCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 2048
  const c = new Float32Array(new ArrayBuffer(n * 4))
  const norm = Math.tanh(drive)
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    c[i] = Math.tanh(drive * x) / norm
  }
  return c
}

export interface BuiltCue {
  fade: GainNode
  /** 绝对结束时刻（AudioContext 时间） */
  end: number
}

/** `norm` 缺省取 soundNorm 的烘焙值；测量脚本传 1 测原始响度 */
export function buildCue(
  ac: BaseAudioContext,
  out: AudioNode,
  set: SoundSetId,
  kind: NoticeKind,
  t0: number,
  norm?: number
): BuiltCue {
  const S = SOUND_SETS[set]
  const cap = CAP_SEC[kind]
  const mix = ac.createGain()
  const sum = ac.createGain()
  const nrm = ac.createGain()
  const fade = ac.createGain()
  const dry = ac.createGain()
  const wet = ac.createGain()
  const cv = ac.createConvolver()
  dry.gain.value = S.rev.dry
  wet.gain.value = S.rev.wet
  cv.buffer = makeIR(ac, S.rev.sec, S.rev.pow)
  mix.connect(dry)
  dry.connect(sum)
  mix.connect(cv)
  cv.connect(wet)
  wet.connect(sum)
  let tail: AudioNode = sum
  if (S.click && S.click.drive > 0) {
    const ws = ac.createWaveShaper()
    ws.curve = satCurve(S.click.drive)
    ws.oversample = '4x'
    sum.connect(ws)
    tail = ws
  }
  nrm.gain.value = norm ?? normFor(set, kind)
  tail.connect(nrm)
  nrm.connect(fade)
  fade.connect(out)
  fade.gain.setValueAtTime(1, t0)
  fade.gain.setValueAtTime(1, t0 + cap - 0.08)
  fade.gain.linearRampToValueAtTime(0, t0 + cap)
  const vk: VoiceKind = kind === 'fail' && S.failVoice ? S.failVoice : S.voice
  const opts: VoiceOpts = { kind, clickNoise: S.click?.noise ?? 1, clickBody: S.click?.body ?? 1 }
  for (const n of S.cues[kind]) VOICES[vk](ac, mix, n, t0 + n.at, opts)
  return { fade, end: t0 + cap }
}

/** 被高优先级打断：60ms 淡出 */
export function fadeOutCue(ac: BaseAudioContext, cue: BuiltCue): void {
  const g = cue.fade.gain
  const now = ac.currentTime
  g.cancelScheduledValues(now)
  g.setValueAtTime(g.value, now)
  g.linearRampToValueAtTime(0, now + 0.06)
}
