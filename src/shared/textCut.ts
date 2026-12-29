// 按 UTF-16 码元截字符串，但**绝不从一对代理项中间切开**（2026-10-22 终审 F4）。
// 表情、生僻字（U+10000 以上）在 JS 字符串里占两个码元；按码元 slice 正好切在中间，剩下半个（单个代理项）。
// JSON.stringify 会把它写成 "\ude00"——Node 照收，iOS 的 JSONDecoder 却把**整份回包**都判成坏的（NSCocoaErrorDomain 3840），
// 逐轮宽松解码也救不回来：手机上这段对话从此悄悄不再更新。所以凡是会发给手机的截断都用这里的两个，切点落在一对中间就少取一个码元。
// 长度上限照旧按码元算（与原来的 slice 同口径，最多少一个），纯函数，主进程与渲染层都能用。

const isHigh = (c: number): boolean => c >= 0xd800 && c <= 0xdbff
const isLow = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff

/** 下标 i 是不是正好落在一对代理项中间（s[i-1] 是高位、s[i] 是低位） */
export function splitsPair(s: string, i: number): boolean {
  return i > 0 && i < s.length && isHigh(s.charCodeAt(i - 1)) && isLow(s.charCodeAt(i))
}

/** 前 n 个码元（不超长原样返回）；切点落在一对中间就只取 n - 1 个 */
export function headCut(s: string, n: number): string {
  if (s.length <= n) return s
  if (n <= 0) return ''
  return s.slice(0, splitsPair(s, n) ? n - 1 : n)
}

/** 最后 n 个码元（不超长原样返回）；切点落在一对中间就只取 n - 1 个 */
export function tailCut(s: string, n: number): string {
  if (s.length <= n) return s
  if (n <= 0) return ''
  const i = s.length - n
  return s.slice(splitsPair(s, i) ? i + 1 : i)
}
