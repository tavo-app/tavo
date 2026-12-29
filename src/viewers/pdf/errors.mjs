// pdf.js 与范围传输（transport.mjs）抛出来的东西 → PreviewErrorCode（src/shared/filePreview.ts）。句子在宿主渲染层词典里，这里只给码。
// 只按 name / status / missing 判（pdf.js 跨 worker 传回来的异常是按 name 重建的对象）：
//   PasswordException → encrypted（要密码；本期不做输入密码）· InvalidPDFException / FormatError → parse（读不下去）·
//   MissingPDFException、UnexpectedResponseException（pdf.js 5 以前的名字）与 pdf.js 6 合并后的 ResponseException（status / missing）：
//   404 / 410 / missing → missing、413 → too-large ·
//   FileChangedException（transport.mjs：文档开好之后取块 404 / Content-Range 总长变了，评审裁定 T6-1）→ changed ·
//   其余（含 RenderingCancelledException、worker 起不来）→ unknown。

const nameOf = (err) => (err && typeof err === 'object' && typeof err.name === 'string' ? err.name : '')

/** @returns {'encrypted' | 'parse' | 'missing' | 'too-large' | 'changed' | 'unknown'} */
export function classifyPdfError(err) {
  const name = nameOf(err)
  if (name === 'FileChangedException') return 'changed'
  if (name === 'PasswordException') return 'encrypted'
  if (name === 'InvalidPDFException' || name === 'FormatError') return 'parse'
  if (name === 'MissingPDFException') return 'missing'
  if (name === 'ResponseException' || name === 'UnexpectedResponseException') {
    const status = typeof err.status === 'number' ? err.status : 0
    if (err.missing === true || status === 404 || status === 410) return 'missing'
    if (status === 413) return 'too-large'
  }
  return 'unknown'
}
