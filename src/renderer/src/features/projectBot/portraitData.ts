/** Workbench img-src permits data: PNG, not blob:. Input comes from bounded native/local normalization. */
export function pngSource(bytes: Uint8Array): string | undefined {
  if (bytes.length > 256 * 1024 || ![137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)) return
  let raw = ''
  for (let n = 0; n < bytes.length; n += 8192) raw += String.fromCharCode(...bytes.subarray(n, n + 8192))
  return 'data:image/png;base64,' + btoa(raw)
}
