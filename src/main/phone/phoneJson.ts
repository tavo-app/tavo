// 发给手机的 JSON 回包，一律过这里序列化（终审 F4 / 裁定 R39）。纯函数，不依赖 electron，单测直接跑。
//
// 为什么要有整份回包的兜底：iOS 的 JSONDecoder 遇到一个落单的代理项（半个表情，JSON.stringify 写成 "\ud83c"）
// 就把**整份回包**判成坏的（NSCocoaErrorDomain 3840），逐轮宽松解码也救不回来——手机上这段对话从此悄悄不再更新。
// 截断点改用 shared/textCut.ts 只管得住「我们自己切」的那几处；管不住的有两类：
//   · CLI 自己给的字符串（工具标签、命令输出、报错）里本来就带着半个表情；
//   · 修之前已经落盘的存档——标签是写进磁盘的，经磁盘那条路回到每一份 chat 同步回包里。
// 所以出口再兜一层：回包里每个字符串值都先变成「格式正确」的（落单的代理项换成 U+FFFD），成对的表情一个字不动。
//
// 快路径：绝大多数回包没有落单的代理项。JSON.stringify 只把落单的代理项写成 \uXXXX 转义（成对的照原样写），
// 所以先正常序列化一遍，输出里没有 \ud800–\udfff 转义就直接用，**逐字节与以前相同**，也不付带替换函数的序列化开销；
// 有（含少见的"文字里正好写着反斜杠加 ud83c"的误报）才走替换函数重新序列化，结果仍然正确。
// 只处理字符串**值**：回包里的键都是代码里写死的字段名，不来自 CLI。

type WithToWellFormed = { toWellFormed?: () => string }

/** 单个代理项：高位后面不是低位，或低位前面不是高位（不带 u 标志，按码元匹配） */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g
/** 序列化文本里的落单代理项转义（JSON.stringify 写小写十六进制） */
const LONE_ESCAPE = /\\ud[89a-f][0-9a-f]{2}/i

/** 没有 String.prototype.toWellFormed 时的退路（Node 20+ / Electron 42 都有；TS 的 lib 目标 ES2022 不认识它，所以走类型转换而不是改 tsconfig） */
export function replaceLoneSurrogates(s: string): string {
  return s.replace(LONE_SURROGATE, '�')
}

/** 落单的代理项换成 U+FFFD；成对的、普通字符原样 */
export function wellFormed(s: string): string {
  const native = (s as unknown as WithToWellFormed).toWellFormed
  return typeof native === 'function' ? native.call(s) : replaceLoneSurrogates(s)
}

const wellFormedValues = (_key: string, v: unknown): unknown => (typeof v === 'string' ? wellFormed(v) : v)

/** 手机回包的唯一序列化口：JSON 文本里不会出现落单的代理项。局域网 / HTTPS / 隧道三个口共用 server.ts 的同一份 onRequest，都经过这里 */
export function phoneJson(body: unknown): string {
  const plain = JSON.stringify(body)
  return LONE_ESCAPE.test(plain) ? JSON.stringify(body, wellFormedValues) : plain
}
