// 图片头部探测（v3 S1 叠加素材）：只读前 64KB，不解码、不起子进程、永不抛。
// PNG：IHDR 的宽高与色彩类型（4 / 6 = 带透明；有 tRNS 块也算）；JPEG：SOFn 的宽高（没有透明）；
// WebP：VP8X 的透明标志位与画布尺寸，VP8L 的 alpha 位，VP8（有损无扩展头）= 不透明。
import fs from 'node:fs'

export const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const HEAD = 64 * 1024

/** @returns {{ok:true, probe:{width:number,height:number,alpha:boolean,format:string}} | {ok:false, reason:string}} */
export function probeImage(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const buf = Buffer.alloc(HEAD), n = fs.readSync(fd, buf, 0, HEAD, 0), b = buf.subarray(0, n)
    if (n >= 33 && b.readUInt32BE(0) === 0x89504e47 && b.toString('latin1', 12, 16) === 'IHDR') {
      const w = b.readUInt32BE(16), h = b.readUInt32BE(20), ct = b[25]
      let trns = false
      for (let p = 8; p + 8 <= n;) { const len = b.readUInt32BE(p), type = b.toString('latin1', p + 4, p + 8); if (type === 'tRNS') { trns = true; break } if (type === 'IDAT' || type === 'IEND') break; p += 12 + len }
      return ok(w, h, ct === 4 || ct === 6 || trns, 'png')
    }
    if (n >= 4 && b[0] === 0xff && b[1] === 0xd8) {
      for (let p = 2; p + 9 < n;) {
        if (b[p] !== 0xff) { p++; continue }
        const m = b[p + 1], len = b.readUInt16BE(p + 2)
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return ok(b.readUInt16BE(p + 7), b.readUInt16BE(p + 5), false, 'jpeg')
        p += 2 + len
      }
      return { ok: false, reason: 'JPEG 头里没找到尺寸' }
    }
    if (n >= 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
      const chunk = b.toString('latin1', 12, 16)
      if (chunk === 'VP8X') return ok(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3), (b[20] & 0x10) !== 0, 'webp')
      if (chunk === 'VP8L') { const bits = b.readUInt32LE(21); return ok(1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff), ((bits >> 28) & 1) === 1, 'webp') }
      if (chunk === 'VP8 ') return ok(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff, false, 'webp')
    }
    return { ok: false, reason: '不是 PNG / JPEG / WebP' }
  } catch (e) {
    return { ok: false, reason: `读取失败：${e?.code ?? e?.message ?? e}` }
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd) } catch { /* 已关 */ }
  }
}
const ok = (width, height, alpha, format) => (width > 0 && height > 0 && width <= 32768 && height <= 32768 ? { ok: true, probe: { width, height, alpha, format } } : { ok: false, reason: '尺寸不合理' })
