// 录音胶囊与底部光用到的纯函数（2026-12-15 参考 Libraries.dev Voice 改版），单独放一个文件好测。

/** 录音时底部光铺在哪张卡片上（按钮往上找最近的一个）；终端输入框不在里面 */
export const VOICE_GLOW_HOSTS = '.ac-composer-box, .ac-input-wrap, .ctodo-lightbox-field'
/** 00:07 / 1:02:03 */
export const fmtElapsed = (s: number): string => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  const pad = (n: number): string => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`
}
/** 识别中的字：和上一版的公共前缀照常显示，新长出来的尾巴单独一段做模糊淡入 */
export const splitInterim = (prev: string, next: string): [string, string] => {
  let i = 0
  while (i < prev.length && i < next.length && prev[i] === next[i]) i++
  return [next.slice(0, i), next.slice(i)]
}

/** 晕光分几段、每段对应的频带中心（Hz）。低频放中间、往两边越来越高，人声一说话中间先鼓起来、两侧跟着辅音起伏，左右大体对称 */
export const VOICE_BAND_HZ = [180, 320, 560, 950, 1600, 2700, 4500] as const
/** 晕光从左到右第几段用哪个频带（下标进 VOICE_BAND_HZ） */
export const VOICE_BAND_LAYOUT = [5, 3, 1, 0, 2, 4, 6] as const

/** 把一块音频拆成几个频带的能量，给底部晕光「哪里高哪里矮」用。
 *  每带一个 RBJ 带通双二阶滤波，状态跨块保留（块边界不咔哒）；输出是相对形状 0–1（最响那带 = 1），
 *  整体高低仍由响度决定。每块 2048 样本 × 7 带，128ms 一次，开销可以忽略。 */
export class VoiceBands {
  private readonly coef: number[][]
  private readonly state: Float64Array
  private readonly hz: readonly number[]
  constructor(sampleRate = 16000, hz: readonly number[] = VOICE_BAND_HZ, q = 1.4) {
    this.hz = hz
    this.coef = hz.map(f => {
      const w = (2 * Math.PI * f) / sampleRate, alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha
      return [alpha / a0, 0, -alpha / a0, (-2 * Math.cos(w)) / a0, (1 - alpha) / a0]
    })
    this.state = new Float64Array(hz.length * 4)
  }
  process(x: ArrayLike<number>): number[] {
    const out: number[] = []
    for (let b = 0; b < this.coef.length; b++) {
      const [b0, b1, b2, a1, a2] = this.coef[b], o = b * 4
      let x1 = this.state[o], x2 = this.state[o + 1], y1 = this.state[o + 2], y2 = this.state[o + 3], e = 0
      for (let i = 0; i < x.length; i++) {
        const y = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2 = x1; x1 = x[i]; y2 = y1; y1 = y; e += y * y
      }
      this.state[o] = x1; this.state[o + 1] = x2; this.state[o + 2] = y1; this.state[o + 3] = y2
      // 人声能量随频率往下掉，按频率开方补一点，免得高频那几段永远趴着
      out.push(Math.sqrt(e / (x.length || 1)) * Math.sqrt(this.hz[b] / this.hz[0]))
    }
    const max = Math.max(...out)
    return out.map(v => (max > 1e-6 ? Math.sqrt(v / max) : 0))
  }
}
