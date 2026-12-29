// 成片质检：在渲染出的帧上做，结果给帧号。两类输入：
//  ① 合成指令里的文字盒子（安全区、同屏文字色数）——确定、便宜；
//  ② 降采样像素（静止段、闪烁）——用 64×36 的灰度图。
import { SPEC } from '../catalog.mjs'
import { PROFILES } from '../profiles.mjs'
import { safeRect } from './layout.mjs'

export function createQC(project) {
  const fps = project.format.fps, safe = safeRect(project)
  const prof = project.look.profile ? PROFILES[project.look.profile] : null
  const maxColors = prof?.require?.maxTextColors ?? 0
  let prev = null, stillFrames = 0, stillStart = 0
  const flashes = [], issues = [], seen = new Set()
  // msg / source 中文（回给 AI），en 给英文界面
  const add = (id, level, frame, [msg, msgEn], [source, sourceEn]) => { const key = id + ':' + (id === 'Q-freeze' ? stillStart : Math.floor(frame / fps)); if (seen.has(key)) return; seen.add(key); issues.push({ id, level, frame, time: +(frame / fps).toFixed(2), msg, source, en: { msg: msgEn, source: sourceEn } }) }

  return {
    // texts：compose 返回的文字盒子；luma：Float32Array 64×36（0..1）
    frame(index, texts, luma) {
      for (const tx of texts) {
        if (!tx.settled || tx.alpha < 0.6) continue
        const b = tx.box, m = 2
        if (b.x < safe.x - m || b.y < safe.y - m || b.x + b.w > safe.x + safe.w + m || b.y + b.h > safe.y + safe.h + m) add('Q-safe', 'warn', index, [`文字超出安全区（场景 ${tx.scene + 1}）`, `Text leaves the safe area (scene ${tx.scene + 1})`], ['EBU R95 标题安全区', 'EBU R95 title-safe area'])
      }
      if (maxColors) {
        const colors = new Set(texts.filter((x) => x.alpha > 0.5).map((x) => x.color))
        if (colors.size > maxColors) add('Q-colors', 'warn', index, [`同屏文字 ${colors.size} 种颜色`, `${colors.size} text colors on screen`], [prof.sources.maxTextColors, prof.sourcesEn?.maxTextColors ?? prof.name.en])
      }
      if (luma && prev) {
        let diff = 0, mean = 0, pm = 0
        for (let i = 0; i < luma.length; i++) { diff += Math.abs(luma[i] - prev[i]); mean += luma[i]; pm += prev[i] }
        diff /= luma.length; mean /= luma.length; pm /= luma.length
        if (diff < 0.0006) { if (!stillFrames) stillStart = index; stillFrames++ }
        else { if (stillFrames / fps > SPEC.freezeSec) add('Q-freeze', prof?.require?.holdMotion ? 'error' : 'warn', stillStart, [`画面静止 ${(stillFrames / fps).toFixed(2)}s`, `Frame frozen for ${(stillFrames / fps).toFixed(2)}s`], [prof?.sources?.holds ?? '画面不应停住超过 0.4s', prof?.sourcesEn?.holds ?? 'The frame shouldn’t freeze for more than 0.4s']); stillFrames = 0 }
        if (Math.abs(mean - pm) > 0.1) { flashes.push(index); while (flashes.length && flashes[0] < index - fps) flashes.shift(); if (flashes.length > SPEC.flashPerSec) add('Q-flash', 'error', index, [`1 秒内大面积亮度跳变 ${flashes.length} 次`, `${flashes.length} large brightness flashes within 1s`], ['WCAG 2.3.1 闪烁 ≤3 次/秒', 'WCAG 2.3.1: ≤3 flashes per second']) }
      }
      if (luma) prev = luma
    },
    finish(lastIndex) {
      if (stillFrames / fps > SPEC.freezeSec + 0.6) add('Q-freeze', 'info', stillStart, [`结尾静止 ${(stillFrames / fps).toFixed(2)}s`, `Ends on a ${(stillFrames / fps).toFixed(2)}s hold`], ['片尾定格', 'End hold'])
      return { issues, frames: lastIndex + 1 }
    }
  }
}

// 降采样灰度：从 ImageData（任意尺寸）取 64×36 的平均亮度
export function lumaGrid(imageData, gw = 64, gh = 36) {
  const { width: w, height: h, data } = imageData, out = new Float32Array(gw * gh)
  const sx = w / gw, sy = h / gh
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const x = Math.floor((gx + 0.5) * sx), y = Math.floor((gy + 0.5) * sy), i = (y * w + x) * 4
    out[gy * gw + gx] = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255
  }
  return out
}
