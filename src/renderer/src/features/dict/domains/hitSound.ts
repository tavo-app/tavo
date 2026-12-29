// 「打击音效分层」的试听：低频给重量、中频给接触、高频给清脆，三层同时响。全部现场合成，不带音频文件。
let ctx: AudioContext | null = null

export function playHit(): void {
  ctx ??= new AudioContext()
  const ac = ctx
  void ac.resume()
  const t = ac.currentTime + 0.03
  const out = (peak: number, len: number): GainNode => {
    const g = ac.createGain()
    g.gain.setValueAtTime(peak, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + len)
    g.connect(ac.destination)
    return g
  }
  const low = ac.createOscillator()
  low.frequency.setValueAtTime(150, t)
  low.frequency.exponentialRampToValueAtTime(42, t + 0.25)
  low.connect(out(0.7, 0.5))
  low.start(t)
  low.stop(t + 0.5)
  const noise = (type: BiquadFilterType, freq: number, peak: number, len: number, wait: number): void => {
    const buf = ac.createBuffer(1, Math.ceil(ac.sampleRate * len), ac.sampleRate)
    const data = buf.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    const src = ac.createBufferSource()
    src.buffer = buf
    const f = ac.createBiquadFilter()
    f.type = type
    f.frequency.value = freq
    src.connect(f)
    f.connect(out(peak, len))
    src.start(t + wait)
  }
  noise('bandpass', 1100, 0.45, 0.18, 0)
  noise('highpass', 5200, 0.14, 0.4, 0.02)
}
