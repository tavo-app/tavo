import { hookResponseBody } from './responseBody.mjs'
// 统一记忆第一期（用户选「免批准」）：Bot 记忆的 memory_note / memory_recall / memory_read 也放；memory_forget 不放
const CREW_TOOL = /^mcp__eas-term__(team_(send|status)|memory_(note|recall|read))$/
let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => { raw += chunk })
process.stdin.on('error', () => {})
process.stdin.on('end', () => {
  let name
  try { name = JSON.parse(raw)?.tool_name } catch { return }
  if (typeof name !== 'string' || !CREW_TOOL.test(name)) return
  process.stdout.write(hookResponseBody('allow', 'TAVO 项目 Bot 收活：看进度 / 验收，用户定的免批准'))
})
process.stdin.resume()
