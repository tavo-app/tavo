// 远程 AI 子任务的输出给人看：runner 记的是 CLI 的原始 stdout —— Codex 用 `codex exec --json`、Claude Code 用 stream-json，
// 每行一个 JSON 事件。子任务卡的「最后几行」和「完整日志」都经这里翻成 AI 说了什么、做了什么，不把一串 JSON 甩给用户。
// 不是 JSON 的行原样留着（CLI 起不来时的报错、shell 输出）；认不出的事件、被截断的 JSON 碎片丢掉。
// 只用符号标动作（$ 命令、✎ 改文件、› 工具、⌕ 搜索、✗ 出错），没有要翻译的字。

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
/** 多行文字拆成行，去掉空行和行首尾空白 */
const textLines = (v: unknown): string[] => (str(v) ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
const fail = (v: unknown): string[] => { const m = str(v)?.trim(); return m ? ['✗ ' + m] : [] }
const commandText = (v: unknown): string | null => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(' ') : str(v))

/** Codex 新格式：item.started / item.updated / item.completed 里的 item */
function codexItem(phase: string, item: Obj): string[] {
  const done = phase === 'item.completed', started = phase === 'item.started'
  switch (item.type) {
    case 'agent_message':
    case 'reasoning':
      return done ? textLines(item.text) : []
    case 'command_execution': {
      const cmd = str(item.command)
      if (!cmd) return []
      if (started) return ['$ ' + cmd]
      return done && typeof item.exit_code === 'number' && item.exit_code !== 0 ? [`✗ ${cmd} → exit ${item.exit_code}`] : []
    }
    case 'file_change':
      return done && Array.isArray(item.changes) ? item.changes.flatMap((c) => (isObj(c) && str(c.path) ? ['✎ ' + c.path] : [])) : []
    case 'mcp_tool_call':
      return started && str(item.tool) ? ['› ' + (str(item.server) ? `${item.server}.${item.tool}` : item.tool)] : []
    case 'web_search':
      return started && str(item.query) ? ['⌕ ' + item.query] : []
    case 'error':
      return fail(item.message)
    default:
      return []
  }
}

/** Codex 老格式：{ msg: { type, ... } } */
function codexMsg(msg: Obj): string[] {
  switch (msg.type) {
    case 'agent_message': return textLines(msg.message)
    case 'agent_reasoning': return textLines(msg.text)
    case 'exec_command_begin': { const cmd = commandText(msg.command); return cmd ? ['$ ' + cmd] : [] }
    case 'error': return fail(msg.message)
    default: return []
  }
}

/** Claude stream-json 的 assistant 消息：文字照出，工具调用写成「$ 命令」或「› 工具 文件」 */
function claudeAssistant(message: unknown): string[] {
  if (!isObj(message)) return []
  if (typeof message.content === 'string') return textLines(message.content)
  if (!Array.isArray(message.content)) return []
  return message.content.flatMap((block): string[] => {
    if (!isObj(block)) return []
    if (block.type === 'text') return textLines(block.text)
    if (block.type !== 'tool_use' || !str(block.name)) return []
    const input = isObj(block.input) ? block.input : {}
    if (str(input.command)) return ['$ ' + input.command]
    const target = str(input.file_path) ?? str(input.path) ?? str(input.pattern) ?? str(input.url)
    return ['› ' + block.name + (target ? ' ' + target : '')]
  })
}

function eventLines(event: unknown): string[] {
  if (!isObj(event)) return []
  const type = str(event.type)
  if (type && type.startsWith('item.')) return isObj(event.item) ? codexItem(type, event.item) : []
  if (type === 'turn.failed') return isObj(event.error) ? fail(event.error.message) : []
  if (type === 'error') return fail(event.message)
  if (type === 'assistant') return claudeAssistant(event.message)
  // Claude 成功的 result 就是卡上的总结，不重复；出错的要看得见
  if (type === 'result') return event.is_error === true ? fail(event.result) : []
  if (isObj(event.msg)) return codexMsg(event.msg)
  return []
}

/** CLI 原始输出的若干行 → 给人看的若干行 */
export function readableCliLines(lines: readonly string[]): string[] {
  return lines.flatMap((line) => {
    if (!line.trimStart().startsWith('{') && !line.trimStart().startsWith('[')) return line.trim() ? [line] : []
    let event: unknown
    try { event = JSON.parse(line) } catch { return [] }
    try { return eventLines(event) } catch { return [] }
  })
}
