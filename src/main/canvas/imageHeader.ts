// 只读文件头拿图片像素宽（PNG IHDR / JPEG SOFn）——imageThumbs.ts 用来判断「这一档比原图还大」就不做缩略图。纯函数，单测裸跑。

export function widthFromHeader(b: Buffer): number | null {
  // PNG：签名 8 字节 + IHDR 长度 4 + 'IHDR' 4，宽在偏移 16
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString('latin1', 12, 16) === 'IHDR') return b.readUInt32BE(16)
  // JPEG：逐段找 SOF0..SOF15（除 C4 / C8 / CC），宽在段内偏移 7
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null
      const m = b[i + 1]
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue }
      const len = b.readUInt16BE(i + 2)
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return b.readUInt16BE(i + 7)
      i += 2 + len
    }
  }
  return null
}
