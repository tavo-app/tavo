// 绘制：把 compose 出的指令画到 Canvas2D（OffscreenCanvas 或 <canvas>）。只在面板里用。
// 不用 shadowBlur / 发光类效果（风格档案禁令）；模糊只用于虚焦入场与甩镜拖影。
import { rand } from './ease.mjs'

export function createDrawEnv(makeCanvas) {
  const noise = makeCanvas(256, 256), g = noise.getContext('2d'), img = g.createImageData(256, 256)
  for (let i = 0; i < img.data.length; i += 4) { const v = Math.floor(rand(1234, i) * 255); img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255 }
  g.putImageData(img, 0, 0)
  return { makeCanvas, noise, images: {}, scratch: null, dotCache: new Map() }
}

function dotPattern(ctx, env, size, color) {
  const key = `${Math.round(size)}|${color}`
  if (!env.dotCache.has(key)) {
    const s = Math.max(4, Math.round(size)), c = env.makeCanvas(s, s), g = c.getContext('2d')
    g.fillStyle = color; g.beginPath(); g.arc(s / 2, s / 2, s * 0.22, 0, Math.PI * 2); g.fill()
    env.dotCache.set(key, ctx.createPattern(c, 'repeat'))
  }
  return env.dotCache.get(key)
}

// scale：整体缩放（预览、半分辨率草稿）；指令里的坐标始终是成片逻辑像素
export function drawFrame(ctx, W, H, frame, env, scale = 1) {
  ctx.save()
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none'
  for (const o of frame.ops) {
    ctx.save()
    switch (o.k) {
      case 'fill': ctx.fillStyle = o.color; ctx.fillRect(0, 0, W, H); break
      case 'radial': { const gr = ctx.createRadialGradient(o.cx, o.cy, 0, o.cx, o.cy, o.r); gr.addColorStop(0, o.from); gr.addColorStop(1, o.to); ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H); break }
      case 'grid': {
        ctx.strokeStyle = o.color; ctx.lineWidth = 1; ctx.beginPath()
        for (let x = o.ox; x < W; x += o.spacing) { ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, H) }
        for (let y = o.oy; y < H; y += o.spacing) { ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(W, Math.round(y) + 0.5) }
        ctx.stroke(); break
      }
      case 'dots': {
        ctx.fillStyle = o.color
        for (let x = o.ox; x < W; x += o.spacing) for (let y = o.oy; y < H; y += o.spacing) ctx.fillRect(x - 1.2, y - 1.2, 2.4, 2.4)
        break
      }
      case 'rect': {
        ctx.globalAlpha = o.alpha ?? 1
        if (o.rot) { ctx.translate(o.x + o.w / 2, o.y + o.h / 2); ctx.rotate((o.rot * Math.PI) / 180); ctx.translate(-(o.x + o.w / 2), -(o.y + o.h / 2)) }
        ctx.fillStyle = o.color; ctx.fillRect(o.x, o.y, o.w, o.h)
        if (o.halftone) { ctx.globalAlpha = (o.alpha ?? 1) * 0.35; ctx.fillStyle = dotPattern(ctx, env, o.halftone, 'rgba(0,0,0,0.6)'); ctx.fillRect(o.x, o.y, o.w, o.h) }
        break
      }
      case 'ring': ctx.globalAlpha = o.alpha; ctx.strokeStyle = o.color; ctx.lineWidth = o.lw; ctx.beginPath(); ctx.arc(o.x, o.y, Math.max(0, o.r), 0, Math.PI * 2); ctx.stroke(); break
      case 'text': {
        if (o.alpha <= 0.001) break
        ctx.globalAlpha = Math.min(1, o.alpha)
        ctx.font = `${o.weight} ${o.size}px ${o.family}`
        ctx.textBaseline = 'alphabetic'
        if (o.blur > 0.3) ctx.filter = `blur(${o.blur.toFixed(1)}px)`
        const cx = o.x + o.w / 2, cy = o.y - o.size * 0.35
        if (o.scale !== 1 || o.scaleY !== 1) { ctx.translate(cx, cy); ctx.scale(o.scale, o.scale * o.scaleY); ctx.translate(-cx, -cy) }
        if (o.clip < 1) { ctx.beginPath(); const top = o.y - o.size * 0.95, h = o.size * 1.2; ctx.rect(o.x - o.size * 0.1, top + h * (1 - o.clip), o.w + o.size * 0.2 + 1, h * o.clip); ctx.clip() }
        ctx.fillStyle = o.color
        if (o.tracking && 'letterSpacing' in ctx) ctx.letterSpacing = `${(o.tracking * o.size).toFixed(2)}px`
        ctx.fillText(o.text, o.x, o.y)
        break
      }
      case 'image': { const im = env.images[o.key]; if (im) { ctx.globalAlpha = o.alpha; ctx.drawImage(im, o.x, o.y, o.w, o.h) } break }
      case 'motionblur': {
        const cw = ctx.canvas.width, ch = ctx.canvas.height
        if (!env.scratch || env.scratch.width !== cw || env.scratch.height !== ch) env.scratch = env.makeCanvas(cw, ch)
        const s = env.scratch.getContext('2d'); s.clearRect(0, 0, cw, ch); s.drawImage(ctx.canvas, 0, 0)
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.filter = `blur(${Math.min(14, o.amount * scale).toFixed(1)}px)`; ctx.drawImage(env.scratch, 0, 0); break
      }
      case 'corners': {
        ctx.globalAlpha = o.alpha; ctx.strokeStyle = o.color; ctx.lineWidth = o.lw; ctx.beginPath()
        const { x, y, w, h, len: L } = o
        ctx.moveTo(x, y + L); ctx.lineTo(x, y); ctx.lineTo(x + L, y)
        ctx.moveTo(x + w - L, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + L)
        ctx.moveTo(x + w, y + h - L); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - L, y + h)
        ctx.moveTo(x + L, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - L)
        ctx.stroke(); break
      }
      case 'tint': ctx.globalCompositeOperation = 'soft-light'; ctx.globalAlpha = o.alpha * 3; ctx.fillStyle = o.color; ctx.fillRect(0, 0, W, H); break
      case 'grain': {
        ctx.globalCompositeOperation = 'overlay'; ctx.globalAlpha = o.alpha; ctx.setTransform(1, 0, 0, 1, 0, 0)
        const ox = -Math.floor(rand(o.seed, o.frame * 2) * 256), oy = -Math.floor(rand(o.seed, o.frame * 2 + 1) * 256)
        ctx.fillStyle = ctx.createPattern(env.noise, 'repeat'); ctx.translate(ox, oy); ctx.fillRect(-ox, -oy, ctx.canvas.width, ctx.canvas.height); break
      }
      case 'vignette': { const gr = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, `rgba(0,0,0,${o.alpha})`); ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H); break }
      case 'halftone': ctx.globalAlpha = o.alpha; ctx.fillStyle = dotPattern(ctx, env, o.size, o.color); ctx.fillRect(0, 0, W, H); break
      case 'label': ctx.globalAlpha = 0.7; ctx.font = `600 ${o.size}px -apple-system,"PingFang SC",sans-serif`; ctx.textAlign = 'right'; ctx.fillStyle = o.color; ctx.fillText(o.text, o.x, o.y); break
    }
    ctx.restore()
  }
  ctx.restore()
}
