import { classifyTurnFailure, type TurnFailure } from '../../shared/turnFailure.ts'
import { tm } from '../../shared/i18n/current.ts'
// 非零退出原因优先使用结构化服务端错误；MCP 的收尾警告不覆盖真正失败原因。
// `[eas-codex-task] failure=<类别>` 是托管启动器写给日志的内部类别，不是给人看的原因（真原因随 turn.failed 走 stdout）
const NOISE = [/^Reading additional input from stdin/i, /^\s*$/, /failed to initialize MCP client during shutdown/i, /^\[eas-codex-task\] failure=/]
const MCP_FAILURE = /MCP startup failed|handshaking with MCP server failed|MCP client for .+ failed to start/i

export function friendlyCliError(message: string): string {
  const model = message.match(/The '([^']+)' model requires a newer version of Codex/i)?.[1]
  return model ? tm('errCore.chat.codexTooOld', { model }) : message
}

function candidate(line: string): { score: number; text: string } | undefined {
  if (NOISE.some(re => re.test(line))) return undefined
  const text = line.trim().replace(/^(?:\d{4}-\d{2}-\d{2}T[\d:.]+Z?\s+)?(?:ERROR|WARN|INFO)\s+[\w:]+:\s*/i, '')
  // Codex prewarm 把服务端错误 JSON 嵌在日志前缀后；message 才是操作原因。
  const start = text.indexOf('{')
  if (start >= 0) {
    try {
      const data = JSON.parse(text.slice(start))
      const message = data?.error?.message
      if (typeof message === 'string' && message) return { score: 4, text: friendlyCliError(message) }
    } catch { /* 普通文本仍按日志级别处理 */ }
  }
  return { score: /\bERROR\b/.test(line) ? 3 : /\b(?:WARN|INFO)\b/.test(line) ? 1 : 2, text: friendlyCliError(text) }
}

/** 流式诊断有界缓存；保存最佳原因，避免后续长日志把它挤出 stderr 尾巴。 */
export function createStderrDiagnostics(): { push: (chunk: string) => boolean; reason: () => string } {
  let pending = ''
  let best: { score: number; text: string } | undefined
  let mcpNoticed = false
  const accept = (line: string): void => {
    const next = candidate(line)
    if (next && (!best || next.score >= best.score)) best = { ...next, text: next.text.slice(0, 2000) }
  }
  return {
    push(chunk) {
      const combined = pending + chunk
      const warn = !mcpNoticed && MCP_FAILURE.test(combined)
      if (warn) mcpNoticed = true
      const lines = combined.split(/\r?\n/)
      pending = (lines.pop() ?? '').slice(-16384)
      for (const line of lines) accept(line)
      return warn
    },
    reason() { accept(pending); return best?.text ?? '' }
  }
}

export function stderrReason(tail: string, max = 160): string {
  const diagnostics = createStderrDiagnostics()
  diagnostics.push(tail)
  const why = diagnostics.reason()
  return why.length > max ? why.slice(0, max - 1) + '…' : why
}

/** 非零退出那条提示。我们自己说的那半句走词典（它是没有失败卡的 fatal，进电脑工具栏红条与手机 status.notice，裁定 R14）；
 *  why 是 CLI 自己 stderr 里的原句，照原样拼在后面不翻 */
export function exitMessage(code: number, tail: string): string {
  const why = stderrReason(tail)
  return why ? tm('errCore.chat.cliExitWhy', { code, why }) : tm('errCore.chat.cliExit', { code })
}

/** 非零退出、stdout 一句失败都没报时推给界面的那条致命 error。
 *  Codex 额外带失败分类（原因只在 stderr：托管启动器合并配置失败、原生进程起不来…），界面据此留失败卡片；
 *  其他 CLI 维持原样（只有退出码 + stderr 最后一句）。 */
export function exitFailureEvent(cli: string, code: number, reason: string): { k: 'error'; message: string; fatal: true; failure?: TurnFailure } {
  // 2026-12-15 起不只 Codex：几家 CLI 非零退出都走同一套归类（登录失效仍不出卡，见 shared/turnFailure.ts）。`cli` 留着只为调用处不变
  void cli
  const failure = classifyTurnFailure({ native: reason || undefined, message: exitMessage(code, '') })
  return { k: 'error', message: exitMessage(code, reason), fatal: true, ...(failure ? { failure } : {}) }
}
