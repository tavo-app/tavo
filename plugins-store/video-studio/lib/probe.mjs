// MP4 / MOV 元数据探测：只读文件头部的盒子，不解码、不起子进程。
// 输入是用户机器上的任意文件，所以全程有上限、全程边界检查、**永不抛**——畸形文件返回 { ok:false, reason }。
// 上限：moov ≤16MB（整盒读进内存）；盒子嵌套深度 ≤8；顶层最多走 4096 个盒子。
import fs from 'node:fs'

export const MOOV_MAX = 16 * 1024 * 1024
const MAX_DEPTH = 8
const MAX_TOP_BOXES = 4096
const CODECS = { avc1: 'h264', avc3: 'h264', hvc1: 'h265', hev1: 'h265', vp09: 'vp9', av01: 'av1', mp4v: 'mpeg4', apch: 'prores', apcn: 'prores', apcs: 'prores', apco: 'prores', ap4h: 'prores', jpeg: 'mjpeg' }

const ALPHA_FORMATS = new Set(['ap4h', 'ap4x', 'rle ', 'png ', 'hvc1', 'hev1'])   // 这些编码 depth=32 时才可能真带透明
class Bad extends Error {}
const need = (cond, why) => { if (!cond) throw new Bad(why) }

/** 在 buf[start,end) 里逐个读盒子，回调 (type, bodyStart, bodyEnd)；越界 / size<8 直接判坏 */
function eachBox(buf, start, end, fn) {
  let p = start
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p)
    const type = buf.toString('latin1', p + 4, p + 8)
    let head = 8
    if (size === 1) { need(p + 16 <= end, '64 位盒子头被截断'); const big = buf.readBigUInt64BE(p + 8); need(big <= BigInt(end - p), '盒子超出父盒'); size = Number(big); head = 16 }
    else if (size === 0) size = end - p
    need(size >= head, `盒子 ${JSON.stringify(type)} 大小非法（${size}）`)
    need(p + size <= end, `盒子 ${JSON.stringify(type)} 超出父盒`)
    fn(type, p + head, p + size)
    p += size
  }
}

function children(buf, s, e, depth = 0) {
  need(depth <= MAX_DEPTH, '盒子嵌套过深')
  const out = []
  eachBox(buf, s, e, (type, a, b) => out.push({ type, a, b }))
  return out
}
const find = (list, type) => list.find((x) => x.type === type)

function readTrak(buf, trak) {
  const kids = children(buf, trak.a, trak.b, 1)
  const tkhd = find(kids, 'tkhd'), mdia = find(kids, 'mdia')
  need(mdia, 'trak 里没有 mdia')
  const mk = children(buf, mdia.a, mdia.b, 2)
  const mdhd = find(mk, 'mdhd'), hdlr = find(mk, 'hdlr'), minf = find(mk, 'minf')
  need(mdhd && hdlr, 'mdia 缺 mdhd / hdlr')
  need(hdlr.b - hdlr.a >= 12, 'hdlr 被截断')
  const kind = buf.toString('latin1', hdlr.a + 8, hdlr.a + 12)
  const ver = buf[mdhd.a]
  const o = ver === 1 ? 20 : 12
  need(mdhd.b - mdhd.a >= o + 8, 'mdhd 被截断')
  const ts = buf.readUInt32BE(mdhd.a + o)
  const dur = ver === 1 ? Number(buf.readBigUInt64BE(mdhd.a + o + 4)) : buf.readUInt32BE(mdhd.a + o + 4)
  const info = { kind, ts, dur }
  if (kind === 'vide') {
    if (tkhd) { const t = tkhd.a + (buf[tkhd.a] === 1 ? 88 : 76); if (t + 8 <= tkhd.b) { info.width = buf.readUInt32BE(t) >>> 16; info.height = buf.readUInt32BE(t + 4) >>> 16 } }
    if (minf) {
      const stbl = find(children(buf, minf.a, minf.b, 3), 'stbl')
      if (stbl) {
        const sk = children(buf, stbl.a, stbl.b, 4)
        const stsd = find(sk, 'stsd'), stts = find(sk, 'stts')
        if (stsd && stsd.b - stsd.a >= 16) info.format = buf.toString('latin1', stsd.a + 12, stsd.a + 16)
        // 视觉样本项的 depth（条目头 8 + 偏移 74）：32 = 带透明通道（ProRes 4444 / qtrle / png 编码的 mov）
        if (stsd && stsd.b - stsd.a >= 8 + 84) info.depth = buf.readUInt16BE(stsd.a + 8 + 82)
        if (stts && stts.b - stts.a >= 8) {
          const n = buf.readUInt32BE(stts.a + 4); let frames = 0, ticks = 0
          for (let i = 0; i < n && i < 100000 && stts.a + 8 + (i + 1) * 8 <= stts.b; i++) { const c = buf.readUInt32BE(stts.a + 8 + i * 8), d = buf.readUInt32BE(stts.a + 12 + i * 8); frames += c; ticks += c * d }
          info.frames = frames; info.ticks = ticks
        }
      }
    }
  }
  return info
}

/** @returns {{ok:true, probe:{duration:number,width:number|null,height:number|null,fps:number|null,codec:string|null,audio:boolean}} | {ok:false, reason:string}} */
export function probeMp4(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const size = fs.fstatSync(fd).size
    need(size >= 16, '文件太小，不是 MP4')
    // 在顶层找 moov：只读盒子头，不读 mdat
    let pos = 0, moov = null, ftyp = false
    for (let n = 0; n < MAX_TOP_BOXES && pos + 8 <= size; n++) {
      const h = Buffer.alloc(16); const got = fs.readSync(fd, h, 0, 16, pos)
      need(got >= 8, '盒子头被截断')
      let bsize = h.readUInt32BE(0), head = 8
      const type = h.toString('latin1', 4, 8)
      if (bsize === 1) { need(got >= 16, '64 位盒子头被截断'); const big = h.readBigUInt64BE(8); need(big <= BigInt(size - pos), '盒子超出文件'); bsize = Number(big); head = 16 }
      else if (bsize === 0) bsize = size - pos
      need(bsize >= head, `盒子 ${JSON.stringify(type)} 大小非法（${bsize}）`)
      need(pos + bsize <= size, `盒子 ${JSON.stringify(type)} 超出文件尾`)
      if (type === 'ftyp') ftyp = true
      if (type === 'moov') { need(bsize <= MOOV_MAX, `moov 超过 ${MOOV_MAX / 1024 / 1024}MB 上限`); moov = { at: pos + head, len: bsize - head }; break }
      pos += bsize
    }
    need(moov, ftyp ? '没找到 moov' : '不是 MP4（没有 ftyp / moov）')
    const buf = Buffer.alloc(moov.len)
    need(fs.readSync(fd, buf, 0, moov.len, moov.at) === moov.len, 'moov 被截断')
    const top = children(buf, 0, buf.length)
    const mvhd = find(top, 'mvhd')
    need(mvhd && mvhd.b - mvhd.a >= 20, '缺 mvhd')
    const v1 = buf[mvhd.a] === 1, o = v1 ? 20 : 12
    need(mvhd.b - mvhd.a >= o + 8, 'mvhd 被截断')
    const mts = buf.readUInt32BE(mvhd.a + o)
    const mdur = v1 ? Number(buf.readBigUInt64BE(mvhd.a + o + 4)) : buf.readUInt32BE(mvhd.a + o + 4)
    need(mts > 0, 'timescale 为 0')
    const traks = top.filter((x) => x.type === 'trak').map((t) => readTrak(buf, t))
    const v = traks.find((t) => t.kind === 'vide')
    let fps = null
    if (v && v.ts > 0 && v.frames && v.ticks) fps = Math.round((v.frames / (v.ticks / v.ts)) * 100) / 100
    return {
      ok: true,
      probe: {
        duration: Math.round((mdur / mts) * 100) / 100,
        width: v?.width || null, height: v?.height || null,
        fps, codec: v?.format ? (CODECS[v.format] ?? v.format) : null,
        audio: traks.some((t) => t.kind === 'soun'),
        ...(v?.depth === 32 && ALPHA_FORMATS.has(v.format) ? { alpha: true } : {})   // 只在确定带透明时写，老登记项与普通视频的 probe 逐字不变
      }
    }
  } catch (e) {
    return { ok: false, reason: e instanceof Bad ? e.message : `读取失败：${e?.code ?? e?.message ?? e}` }
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd) } catch { /* 已关 */ }
  }
}
