// Claude PreToolUse 钩子（2026-10-17，spec 6.5）：TAVO 的六个卡片工具只在对话里摆卡、不碰用户的东西，宿主直接放行，
// 免得用户的自动模式分类器把 card_choose 当成可疑调用拦掉（真机证据：docs/verification/director-route/recheck-claude-zh-classifier-nocard.png）。
// 只由会话级 --settings 挂在精确 matcher 上；不放行任何别的工具。
// 双保险（2026-10-18 终审）：matcher 是唯一一道门太单薄——脚本自己也读 stdin 的 `tool_name`，不是这六个卡片工具之一就**什么都不输出**、退出码 0
// （没有决定 = Claude 照常走自己的权限流程）。stdin 读不出 / 不是 JSON / 没有 tool_name 一律按「不是」处理（失败关闭，宁可不放行）。
// 下面这条正则与 shared/chatCard.ts 的 isOwnCardToolName、main/agentChat/cardPauseHook.ts 的 CARD_ALLOW_MATCHER 是同一份，
// 跨进程没法 import，三处靠 cardPauseHook.test.ts 的一致性测试互相钉住——改一处要同时改另外两处。
import { hookResponseBody } from './responseBody.mjs'
const CARD_TOOL = /^mcp__eas-term__card_(info|list|choose|confirm|form|slider|team)$/
// 助理代发（第 3 份）：只摆需要人点的确认卡、不直接发；与 cardPauseHook.ts 的 ASSISTANT_SEND_ALLOW_MATCHER 一字不差
const SEND_TOOL = /^mcp__eas-term__assistant_chat_send$/
let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => { raw += chunk })
process.stdin.on('error', () => {})
process.stdin.on('end', () => {
  let name
  try { name = JSON.parse(raw)?.tool_name } catch { return }
  if (typeof name !== 'string' || !(CARD_TOOL.test(name) || SEND_TOOL.test(name))) return
  process.stdout.write(hookResponseBody('allow', 'TAVO 卡片工具：只在对话里摆卡，宿主放行'))
})
process.stdin.resume()
