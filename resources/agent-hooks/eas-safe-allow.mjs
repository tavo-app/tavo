// Claude PreToolUse 钩子（首启 B 期任务 6）：三样不碰用户文件的调用精确放行，免得每次弹审批卡。
//   · mcp__eas-term__set_turn_goal 与 mcp__execution-plan__* → allow
//   · Read：只在 tool_input.file_path 的真实路径（realpath）落在随包指引目录内才 allow；
//     指引目录由命令行第一个参数给（开发版与打包版路径不同，不硬编码）。
// 其余一律「什么都不输出、退出码 0」= 交回 Claude 自己的权限流程（失败关闭）：
// 路径不存在 / realpath 失败 / `..` 或软链指出目录外 / 没给目录 / stdin 不是 JSON，都不放行。
// 只认 Read：Grep / Glob 读指引目录照样会问。
// 工具名正则与 main/agentChat/safeAllowHook.ts 的 SAFE_ALLOW_MATCHER 是同一份，靠 safeAllowHook.test.ts 钉住。
import fs from 'node:fs'
import path from 'node:path'
import { hookResponseBody } from './responseBody.mjs'
// 执行清单五个工具精确枚举（resources/plugins/execution-plan/server.mjs 的 TOOLS）：不用 `.+`，服务器名里可以带 `__`
const FREE_TOOL = /^(mcp__eas-term__set_turn_goal|mcp__execution-plan__(plan_create|plan_get|plan_list|plan_archive|step_update))$/
const guidanceArg = process.argv[2]

function insideGuidance(input) {
  if (typeof guidanceArg !== 'string' || !guidanceArg) return false
  const fp = input?.tool_input?.file_path
  if (typeof fp !== 'string' || !fp) return false
  let abs = fp
  if (!path.isAbsolute(abs)) {
    if (typeof input.cwd !== 'string' || !path.isAbsolute(input.cwd)) return false
    abs = path.resolve(input.cwd, abs)
  }
  try {
    const root = fs.realpathSync(guidanceArg)
    if (path.dirname(root) === root) return false // 指引目录解析成了文件系统根：什么都不放行（纵深防御）
    const real = fs.realpathSync(abs)
    if (!fs.statSync(real).isFile()) return false
    return real.startsWith(root.endsWith(path.sep) ? root : root + path.sep)
  } catch { return false }
}

let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => { raw += chunk })
process.stdin.on('error', () => {})
process.stdin.on('end', () => {
  let input
  try { input = JSON.parse(raw) } catch { return }
  const name = input?.tool_name
  if (typeof name !== 'string') return
  if (FREE_TOOL.test(name)) {
    process.stdout.write(hookResponseBody('allow', 'TAVO：设本轮目标 / 执行清单不碰用户文件，宿主放行'))
  } else if (name === 'Read' && insideGuidance(input)) {
    process.stdout.write(hookResponseBody('allow', 'TAVO：读随包指引，宿主放行'))
  }
})
process.stdin.resume()
