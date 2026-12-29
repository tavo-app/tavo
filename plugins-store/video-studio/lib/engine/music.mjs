// 配乐分析：节拍、强拍、小节、段落、能量、响度、静音段。纯函数，面板与 node 共用，只分析不生成。
// 方法：频谱通量起音包络 → 自相关测速（以 120 BPM 为中心的对数高斯先验，Ellis 2007）→ 动态规划拍点跟踪
// → 线性回归成稳定网格（bpm、offset、残差 drift）→ 低频通量定强拍 → 按小节特征做段落切分 → ITU-R BS.1770-4 响度。

const LOG2 = Math.log(2)

// ── FFT（原地，radix-2）────────────────────────────────────────
function fftMag(frame, out, re, im, win) {
  const n = frame.length
  for (let i = 0; i < n; i++) { re[i] = frame[i] * win[i]; im[i] = 0 }
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t
      }
    }
  }
  for (let k = 0; k < out.length; k++) out[k] = Math.hypot(re[k], im[k])
}

function mixdown(channels) {
  const n = channels[0].length, out = new Float32Array(n)
  for (const ch of channels) for (let i = 0; i < n; i++) out[i] += ch[i] / channels.length
  return out
}
function decimate(x, f) {
  if (f <= 1) return x
  const n = Math.floor(x.length / f), out = new Float32Array(n)
  for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < f; k++) s += x[i * f + k]; out[i] = s / f }
  return out
}

// ── 起音包络与逐帧特征 ─────────────────────────────────────────
export function onsetFeatures(mono, sr, { n = 1024, hop = 256 } = {}) {
  const frames = Math.max(0, Math.floor((mono.length - n) / hop) + 1)
  const bins = n / 2 + 1, binHz = sr / n
  const win = new Float32Array(n); for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)
  const re = new Float64Array(n), im = new Float64Array(n), mag = new Float64Array(bins)
  // 对数间隔的频带（30 Hz – 奈奎斯特），每个频带权重相同：
  // 按频点求和时，噪声类的踩镲占满几百个高频频点会压过只占几个低频频点的底鼓，拍点就锁到反拍上去了
  const edges = [0]
  for (let f = 30; f < sr / 2; f *= 1.6) edges.push(Math.min(bins - 1, Math.max(edges[edges.length - 1] + 1, Math.round(f / binHz))))
  edges.push(bins - 1)
  const B = edges.length - 1, lowBands = edges.findIndex((e) => e * binHz >= 160)
  let prev = new Float64Array(B), cur = new Float64Array(B)
  const flux = new Float32Array(frames), low = new Float32Array(frames), rms = new Float32Array(frames), centroid = new Float32Array(frames)
  const bands = new Float32Array(frames * B)
  for (let f = 0; f < frames; f++) {
    const seg = mono.subarray(f * hop, f * hop + n)
    let e = 0; for (let i = 0; i < n; i++) e += seg[i] * seg[i]
    rms[f] = Math.sqrt(e / n)
    fftMag(seg, mag, re, im, win)
    let num = 0, den = 0
    for (let k = 1; k < bins; k++) { num += k * binHz * mag[k]; den += mag[k] }
    let fl = 0, lf = 0
    for (let b = 0; b < B; b++) {
      let be = 0; for (let k = edges[b] + 1; k <= edges[b + 1]; k++) be += mag[k] * mag[k]
      cur[b] = Math.log1p(1e4 * be / (edges[b + 1] - edges[b]))
      bands[f * B + b] = cur[b]
      const d = cur[b] - prev[b]
      if (d > 0) { fl += d; if (b < lowBands) lf += d }
    }
    flux[f] = fl; low[f] = lf; centroid[f] = den > 1e-9 ? num / den : 0
    const t = prev; prev = cur; cur = t
  }
  return { flux, low, rms, centroid, bands, B, lowBands, fps: sr / hop, hop, n }
}

// 去趋势（减 1 秒滑动均值）+ 半波整流 + 标准化
function normalizeOdf(x, fps) {
  const w = Math.max(3, Math.round(fps)), out = new Float32Array(x.length)
  let s = 0
  const half = w >> 1
  for (let i = 0; i < Math.min(x.length, half); i++) s += x[i]
  for (let i = 0; i < x.length; i++) {
    const a = i + half, b = i - half - 1
    if (a < x.length) s += x[a]
    if (b >= 0) s -= x[b]
    const cnt = Math.min(x.length - 1, a) - Math.max(0, b + 1) + 1
    out[i] = Math.max(0, x[i] - s / cnt)
  }
  let m = 0, v = 0; for (const y of out) m += y; m /= out.length || 1
  for (const y of out) v += (y - m) ** 2; const sd = Math.sqrt(v / (out.length || 1)) || 1
  for (let i = 0; i < out.length; i++) out[i] /= sd
  return out
}

// ── 速度：自相关 + 先验 ────────────────────────────────────────
export function estimateTempo(odf, fps, { min = 60, max = 200, center = 120, sigma = 1 } = {}) {
  const lagMin = Math.floor(fps * 60 / max), lagMax = Math.ceil(fps * 60 / min)
  const r = new Float64Array(lagMax + 2)
  for (let lag = lagMin - 1; lag <= lagMax + 1; lag++) { let s = 0; for (let i = lag; i < odf.length; i++) s += odf[i] * odf[i - lag]; r[lag] = s / (odf.length - lag) }
  let best = -Infinity, bestLag = lagMin
  for (let lag = lagMin; lag <= lagMax; lag++) {
    const bpm = 60 * fps / lag, w = Math.exp(-0.5 * (Math.log(bpm / center) / LOG2 / sigma) ** 2)
    const sc = w * (r[lag] + 0.5 * (2 * lag <= lagMax + 1 ? r[2 * lag] ?? 0 : 0))
    if (sc > best) { best = sc; bestLag = lag }
  }
  const y0 = r[bestLag - 1], y1 = r[bestLag], y2 = r[bestLag + 1]
  const d = y0 - 2 * y1 + y2, shift = Math.abs(d) > 1e-12 ? Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / d)) : 0
  let bpm = 60 * fps / (bestLag + shift)
  while (bpm < 70) bpm *= 2
  while (bpm > 180) bpm /= 2
  return bpm
}

// ── 拍点：动态规划（Ellis 2007）─────────────────────────────────
export function trackBeats(odf, fps, bpm, tightness = 100) {
  const p = fps * 60 / bpm, n = odf.length
  const C = new Float64Array(n), back = new Int32Array(n).fill(-1)
  for (let t = 0; t < n; t++) {
    let best = 0, arg = -1
    const lo = Math.max(0, Math.floor(t - 2 * p)), hi = Math.floor(t - p / 2)
    for (let tau = lo; tau <= hi; tau++) {
      const sc = C[tau] - tightness * Math.log((t - tau) / p) ** 2
      if (arg < 0 || sc > best) { best = sc; arg = tau }
    }
    C[t] = odf[t] + (arg >= 0 ? Math.max(0, best) : 0)
    back[t] = arg >= 0 && best > 0 ? arg : -1
  }
  let bestEnd = n - 1
  for (let i = Math.max(0, Math.floor(n - p)); i < n; i++) if (C[i] > C[bestEnd]) bestEnd = i
  const beats = []
  for (let t = bestEnd; t >= 0; t = back[t]) { beats.push(t); if (back[t] < 0) break }
  return beats.reverse()
}

// 拍点 → 稳定网格（最小二乘），残差为 drift（秒）
export function fitGrid(beatTimes, guessBpm) {
  if (beatTimes.length < 4) return null
  const T0 = 60 / guessBpm
  const idx = beatTimes.map((b) => Math.round((b - beatTimes[0]) / T0))
  const n = idx.length
  let sx = 0, sy = 0, sxx = 0, sxy = 0
  for (let i = 0; i < n; i++) { sx += idx[i]; sy += beatTimes[i]; sxx += idx[i] * idx[i]; sxy += idx[i] * beatTimes[i] }
  const T = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - T * sx) / n
  let e = 0; for (let i = 0; i < n; i++) e += (beatTimes[i] - (a + T * idx[i])) ** 2
  const offset = ((a % T) + T) % T
  return { bpm: 60 / T, period: T, offset, drift: Math.sqrt(e / n) }
}

// 在网格上把拍点相位对准包络峰（±1/4 拍内细调），抵消 DP 的帧量化
function refinePhase(odf, fps, period, offset) {
  let best = -1, bestOff = offset
  for (let d = -period / 4; d <= period / 4; d += 1 / fps / 2) {
    let s = 0, o = offset + d
    for (let t = o; t * fps < odf.length - 1; t += period) { if (t < 0) continue; const x = t * fps, i = Math.floor(x), f = x - i; s += odf[i] * (1 - f) + odf[i + 1] * f }
    if (s > best) { best = s; bestOff = o }
  }
  return ((bestOff % period) + period) % period
}

// ── 段落：按小节特征，前后窗口差异的峰 → 边界 ──────────────────────
export function segmentBars(barFeats, { minBars = 2, win = 4 } = {}) {
  const n = barFeats.length
  if (n < minBars * 2) return [0, n]
  const dims = barFeats[0].length
  const mean = new Array(dims).fill(0), sd = new Array(dims).fill(0)
  for (const f of barFeats) f.forEach((v, d) => { mean[d] += v / n })
  for (const f of barFeats) f.forEach((v, d) => { sd[d] += (v - mean[d]) ** 2 / n })
  const z = barFeats.map((f) => f.map((v, d) => (v - mean[d]) / (Math.sqrt(sd[d]) || 1)))
  const nov = new Array(n + 1).fill(0)
  for (let b = 1; b < n; b++) {
    const w = Math.min(win, b, n - b)
    const a = new Array(dims).fill(0), c = new Array(dims).fill(0)
    for (let k = 1; k <= w; k++) z[b - k].forEach((v, d) => { a[d] += v / w })
    for (let k = 0; k < w; k++) z[b + k].forEach((v, d) => { c[d] += v / w })
    nov[b] = Math.sqrt(a.reduce((s, v, d) => s + (v - c[d]) ** 2, 0)) * Math.min(1, w / 2)
  }
  const vals = nov.slice(1, n), m = vals.reduce((s, v) => s + v, 0) / vals.length
  const sdv = Math.sqrt(vals.reduce((s, v) => s + (v - m) ** 2, 0) / vals.length)
  const cands = []
  for (let b = 1; b < n; b++) if (nov[b] > m + 0.3 * sdv && nov[b] >= nov[b - 1] && nov[b] >= nov[b + 1]) cands.push(b)
  cands.sort((x, y) => nov[y] - nov[x])
  // 平滑窗口会让峰偏一两个小节：在 ±1 小节内按「相邻两小节差异最大」精确定位
  const step = (b) => (b <= 0 || b >= n ? 0 : Math.sqrt(z[b].reduce((sm, v, d) => sm + (v - z[b - 1][d]) ** 2, 0)))
  const refined = cands.map((b) => [b - 1, b, b + 1].filter((x) => x > 0 && x < n).sort((x, y) => step(y) - step(x))[0])
  const chosen = [0, n]
  for (const b of refined) if (chosen.every((c) => Math.abs(c - b) >= minBars)) chosen.push(b)
  return chosen.sort((x, y) => x - y)
}

function labelSections(secs) {
  if (!secs.length) return secs
  const es = secs.map((s) => s.energy).sort((a, b) => a - b), median = es[es.length >> 1], maxE = es[es.length - 1]
  secs.forEach((s, i) => {
    if (s.energy === maxE && secs.length > 1) s.label = 'peak'
    else if (i === 0 && s.energy <= median) s.label = 'intro'
    else if (i === secs.length - 1 && s.energy <= median) s.label = 'outro'
    else if (s.energy < median * 0.8) s.label = 'break'
    else if (i + 1 < secs.length && secs[i + 1].energy > s.energy + 0.12) s.label = 'build'
    else s.label = 'main'
  })
  return secs
}

// ── 响度：ITU-R BS.1770-4 ───────────────────────────────────────
function biquad(x, b0, b1, b2, a1, a2) {
  const y = new Float64Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v }
  return y
}
function kWeight(x, fs) {
  // 一级：高频搁架（头部声学效应）；二级：RLB 高通。系数按任意采样率由模拟原型双线性变换得到（与 48 kHz 规范表一致）
  let K = Math.tan(Math.PI * 1681.9744509555319 / fs), Q = 0.7071752369554193
  const Vh = Math.pow(10, 3.99984385397 / 20), Vb = Math.pow(Vh, 0.4996667741545416)
  let a0 = 1 + K / Q + K * K
  const s1 = biquad(x, (Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0)
  K = Math.tan(Math.PI * 38.13547087613982 / fs); Q = 0.5003270373253953; a0 = 1 + K / Q + K * K
  return biquad(s1, 1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0)
}
export function loudness(channels, fs) {
  const w = channels.map((c) => kWeight(c, fs))
  const block = Math.round(0.4 * fs), step = Math.round(0.1 * fs), n = channels[0].length
  const z = []
  for (let s = 0; s + block <= n; s += step) {
    let sum = 0
    for (const c of w) { let e = 0; for (let i = s; i < s + block; i++) e += c[i] * c[i]; sum += e / block }
    z.push(sum)
  }
  const L = (v) => -0.691 + 10 * Math.log10(v)
  const abs = z.filter((v) => v > 0 && L(v) > -70)
  let peak = 0; for (const c of channels) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > peak) peak = a }
  if (!abs.length) return { integrated: -Infinity, peak: peak > 0 ? 20 * Math.log10(peak) : -Infinity }
  const rel = L(abs.reduce((s, v) => s + v, 0) / abs.length) - 10
  const gated = abs.filter((v) => L(v) > rel)
  return { integrated: +L(gated.reduce((s, v) => s + v, 0) / gated.length).toFixed(2), peak: +(20 * Math.log10(peak || 1e-12)).toFixed(2) }
}

// ── 总入口 ─────────────────────────────────────────────────────
export function analyzeMusic(channels, sr) {
  const duration = channels[0].length / sr
  const mono = mixdown(channels)
  const factor = sr >= 32000 ? 2 : 1, ds = decimate(mono, factor), sr2 = sr / factor
  const feat = onsetFeatures(ds, sr2)
  const fps = feat.fps
  const odf = normalizeOdf(feat.flux, fps), lowOdf = normalizeOdf(feat.low, fps)
  const out = { duration: +duration.toFixed(3), sampleRate: sr, loudness: loudness(channels, sr), silences: [] }
  // 静音段：RMS < -50 dBFS 且 ≥ 0.5 s
  let s0 = -1
  for (let f = 0; f <= feat.rms.length; f++) {
    const quiet = f < feat.rms.length && 20 * Math.log10(feat.rms[f] + 1e-12) < -50
    if (quiet && s0 < 0) s0 = f
    if (!quiet && s0 >= 0) { if ((f - s0) / fps >= 0.5) out.silences.push([+(s0 / fps).toFixed(2), +(f / fps).toFixed(2)]); s0 = -1 }
  }
  // 包络第 f 帧对应时刻：帧起点 + 半个窗长
  const toT = (f) => (f * feat.hop + feat.n / 2) / sr2
  // 按真实时刻重排的两条包络：全频与低频（底鼓）
  const len = Math.ceil(duration * fps) + 2, allT = new Float32Array(len), lowT = new Float32Array(len)
  for (let f = 0; f < odf.length; f++) { const i = Math.round(toT(f) * fps); if (i < len) { allT[i] = Math.max(allT[i], odf[f]); lowT[i] = Math.max(lowT[i], lowOdf[f]) } }
  const at = (arr, t) => { const x = t * fps, i = Math.floor(x); if (i < 0 || i >= arr.length - 1) return 0; return Math.max(arr[i], arr[i + 1], i > 0 ? arr[i - 1] : 0) }
  const combLow = (period) => { // 每拍落在底鼓上的平均强度（取最佳相位）
    let best = 0
    for (let ph = 0; ph < period; ph += 1 / fps) { let sm = 0, c = 0; for (let t = ph; t < duration; t += period) { sm += at(lowT, t); c++ } best = Math.max(best, sm / (c || 1)) }
    return best
  }
  // 速度的倍频 / 半频：在快的那个网格上看奇偶拍的底鼓强度——两者接近说明每拍都有底鼓，取快的；
  // 偶数拍远强于奇数拍说明快网格多出来的是反拍（踩镲），取慢的
  const evenOdd = (bpm) => {
    const period = 60 / bpm; let best = null
    for (let ph = 0; ph < 2 * period; ph += 1 / fps) {
      let e = 0, o = 0, ce = 0, co = 0, k = 0
      for (let t = ph; t < duration; t += period, k++) { const v = at(lowT, t); if (k % 2) { o += v; co++ } else { e += v; ce++ } }
      const ev = e / (ce || 1), od = o / (co || 1)
      if (!best || ev + od > best.sum) best = { sum: ev + od, ratio: Math.min(ev, od) / (Math.max(ev, od) || 1) }
    }
    return best.ratio
  }
  let guess = estimateTempo(odf, fps)
  if (guess * 2 <= 200 && evenOdd(guess * 2) > 0.45) guess *= 2
  else if (guess / 2 >= 60 && evenOdd(guess) < 0.3) guess /= 2
  const grid = fitGrid(trackBeats(odf, fps, guess).map(toT), guess)
  if (!grid) return { ...out, bpm: null, confidence: 0 }
  const period = grid.period
  const phaseOdf = new Float32Array(len)
  for (let i = 0; i < len; i++) phaseOdf[i] = allT[i] + 2 * lowT[i]
  let offset = refinePhase(phaseOdf, fps, period, grid.offset)
  // 逐拍校正：每拍 ±1/8 拍内找包络峰，取偏差中位数修整体相位（只用有明显起音的拍）
  {
    const devs = []
    for (let t = offset; t < duration - period; t += period) {
      let best = 0, bt = 0
      for (let d = -period / 8; d <= period / 8; d += 1 / fps) { const v = at(phaseOdf, t + d); if (v > best) { best = v; bt = d } }
      if (best > 1) devs.push(bt)
    }
    if (devs.length > 8) { devs.sort((x, y) => x - y); offset = ((offset + devs[devs.length >> 1]) % period + period) % period }
  }
  const beatTimes = []; for (let t = offset; t < duration - 0.05; t += period) beatTimes.push(t)
  // 强拍：底鼓重音 + 和声变化（和声通常在强拍上换）。和声变化 = 相邻两拍中频段能量分布的差
  const bandVec = (t0, t1, from, to) => {
    const f0 = Math.max(0, Math.floor((t0 * sr2 - feat.n / 2) / feat.hop)), f1 = Math.min(feat.rms.length, Math.ceil((t1 * sr2 - feat.n / 2) / feat.hop))
    const v = new Array(to - from).fill(0); let c = 0
    for (let f = f0; f < f1; f++) { for (let b = from; b < to; b++) v[b - from] += feat.bands[f * feat.B + b]; c++ }
    return v.map((x) => x / (c || 1))
  }
  const mid0 = feat.lowBands, mid1 = Math.max(mid0 + 1, feat.B - 2)
  const vecs = beatTimes.map((t) => bandVec(t, t + period, mid0, mid1))
  const change = vecs.map((v, k) => (k ? Math.sqrt(v.reduce((sm, x, i) => sm + (x - vecs[k - 1][i]) ** 2, 0)) : 0))
  const mc = change.reduce((a, b2) => a + b2, 0) / (change.length || 1) || 1
  const phaseScore = [0, 0, 0, 0]
  beatTimes.forEach((t, k) => { phaseScore[k % 4] += at(lowT, t) / 2 + change[k] / mc })
  const downbeat = phaseScore.indexOf(Math.max(...phaseScore))
  // 小节 → 段落
  const barLen = 4 * period
  let first = offset + downbeat * period
  first -= Math.floor(first / barLen) * barLen               // 第一个强拍（≥0）
  const bars = []
  for (let t = first > 0.05 ? first - barLen : first; t < duration - barLen * 0.5; t += barLen) bars.push(t)
  const featAt = (t0, t1) => {
    const f0 = Math.max(0, Math.floor((t0 * sr2) / feat.hop)), f1 = Math.min(feat.rms.length, Math.ceil((t1 * sr2) / feat.hop))
    let r = 0, l = 0, c = 0, fl = 0, cnt = 0
    for (let f = f0; f < f1; f++) { r += feat.rms[f] ** 2; l += feat.low[f]; c += feat.centroid[f]; fl += feat.flux[f]; cnt++ }
    cnt = cnt || 1
    const bv = bandVec(t0, t1, 0, feat.B)
    return [10 * Math.log10(r / cnt + 1e-10), l / cnt, c / cnt / 1000, fl / cnt, ...bv.map((x) => x * 0.5)]
  }
  const barFeats = bars.map((t) => featAt(Math.max(0, t), Math.min(duration, t + barLen)))
  const bounds = segmentBars(barFeats)
  const raw = []
  for (let i = 0; i < bounds.length - 1; i++) {
    const a = bounds[i], b = bounds[i + 1]
    const db = barFeats.slice(a, b).reduce((s, f) => s + f[0], 0) / (b - a), dens = barFeats.slice(a, b).reduce((s, f) => s + f[3], 0) / (b - a)
    raw.push({ start: Math.max(0, bars[a]), end: i === bounds.length - 2 ? duration : bars[b], db, dens })
  }
  const dbs = raw.map((r) => r.db), dn = raw.map((r) => r.dens)
  const norm = (v, arr) => { const lo = Math.min(...arr), hi = Math.max(...arr); return hi - lo < 1e-9 ? 0.5 : (v - lo) / (hi - lo) }
  const sections = labelSections(raw.map((r) => ({ start: +r.start.toFixed(3), end: +r.end.toFixed(3), energy: +(0.6 * norm(r.db, dbs) + 0.4 * norm(r.dens, dn)).toFixed(3) })))
  const conf = Math.max(0, Math.min(1, 1 - grid.drift / 0.06))
  return { ...out, bpm: +grid.bpm.toFixed(2), offset: +offset.toFixed(4), beatsPerBar: 4, downbeat, sections, drift: +grid.drift.toFixed(4), confidence: +conf.toFixed(2) }
}

// ── 网格查询（时间线用）────────────────────────────────────────
export function beatGrid(music) {
  if (!music?.bpm) return null
  const period = 60 / music.bpm, start = music.start ?? 0, off = music.offset ?? 0, down = music.downbeat ?? 0
  const j0 = Math.ceil((start - off) / period - 1e-9)       // 视频第 0 拍对应配乐的第 j0 拍
  const firstBeat = off + j0 * period - start                // 视频时间里的第一个拍点
  const isDownbeat = (k) => (((j0 + k) % 4) + 4) % 4 === down
  return {
    period, firstBeat, isDownbeat,
    beatAt: (k) => firstBeat + k * period,
    nearest(t, { strong = false } = {}) {
      const k = Math.round((t - firstBeat) / period)
      if (!strong) return { t: firstBeat + k * period, k }
      for (let d = 0; d <= 2; d++) for (const kk of d ? [k - d, k + d] : [k]) if (isDownbeat(kk)) return { t: firstBeat + kk * period, k: kk, strong: true }
      return { t: firstBeat + k * period, k }
    },
    sectionAt(t) { const tt = t + start; return (music.sections ?? []).find((sec) => tt >= sec.start && tt < sec.end) ?? null }
  }
}
