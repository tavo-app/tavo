// IPC accepts only a compact PNG, never a local path or image URL. A future picker can
// downscale PNG/JPEG/WebP inputs before IPC. Native decode/re-encode still verifies the pixels.
export function validBotPng(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.byteLength < 33 || bytes.byteLength > 256 * 1024) return null
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (
    !b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
    b.readUInt32BE(8) !== 13 ||
    b.toString('latin1', 12, 16) !== 'IHDR'
  )
    return null
  const width = b.readUInt32BE(16),
    height = b.readUInt32BE(20)
  return width > 0 && width <= 512 && height > 0 && height <= 512 ? { width, height } : null
}
