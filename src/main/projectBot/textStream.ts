import { claudeReceipt, modelId } from './conversationUsage.ts'
import { ompBriefArgs } from '../assistant/briefCli.ts'
import type { BotConversationParams } from '../../shared/botConversation.ts'
import { claudeFillArgs, parseClaudeJson } from '../wiki/indexJob.ts'
/** Reuse the host's proven text-only flags. The brief's hardcoded model belongs to summarisation,
 * not to interactive conversations; leave the CLI's normal default in charge. */
export function safeClaudeChatArgs(params: BotConversationParams = {}) {
  const args = claudeFillArgs(),
    model = args.indexOf('--model')
  if (model < 0 || args[args.indexOf('--tools') + 1] !== '' || !args.includes('--strict-mcp-config'))
    throw Error('unsupported binding')
  args.splice(model, 2)
  args[args.indexOf('--output-format') + 1] = 'stream-json'
  return [
    ...args,
    '--verbose',
    '--include-partial-messages',
    ...(params.model ? ['--model', params.model] : []),
    ...(params.effort ? ['--effort', params.effort] : [])
  ]
}
export function safeOmpChatArgs(cwd: string, system: string, model: string, effort?: string) {
  return ['--mode', 'json', ...ompBriefArgs({ cwd, system, model }), ...(effort ? ['--thinking', effort] : [])]
}
export function createTextStream(publish: (s: string) => void) {
  let rest = '',
    body = '',
    invalid = false,
    retryEvents = 0
  const models = new Set<string>()
  let result: unknown
  function push(chunk: string) {
    if (invalid) return 'unexpected stream'
    rest += chunk
    for (let i = rest.indexOf('\n'); i >= 0; i = rest.indexOf('\n')) {
      const line = rest.slice(0, i).trim()
      rest = rest.slice(i + 1)
      if (!line) continue
      let v
      try {
        v = JSON.parse(line)
      } catch {
        invalid = true
        break
      }
      const e = v?.event
      const tool = (b: { type?: unknown } | null) => typeof b?.type === 'string' && b.type.includes('tool')
      if (tool(e?.content_block) || (Array.isArray(v?.message?.content) && v.message.content.some(tool))) {
        invalid = true
        break
      }
      // Never mine assistant prose, init/config hints, or message-level token deltas.
      if (v?.type === 'assistant' && v.message?.role === 'assistant' && modelId(v.message.model) && models.size < 9)
        models.add(v.message.model)
      if (v?.type === 'system' && v.subtype === 'api_retry') retryEvents++
      if (v?.type === 'result') result = v
      if (
        v?.type === 'stream_event' &&
        e?.type === 'content_block_delta' &&
        e?.delta?.type === 'text_delta' &&
        typeof e.delta.text === 'string'
      ) {
        if (body.length + e.delta.text.length > 131072) {
          invalid = true
          break
        }
        body += e.delta.text
        publish(body)
      }
    }
    return invalid ? 'unexpected stream' : null
  }
  function final(raw: string) {
    if (invalid) throw Error('unexpected stream')
    const lines = raw.trim().split('\n')
    const last = lines.at(-1) ?? '',
      value = JSON.parse(last)
    if (value?.type === 'result') result = value
    if (value?.type !== 'result' || value?.subtype !== 'success' || value?.is_error !== false)
      throw Error('incomplete result')
    return parseClaudeJson(last)
  }
  function receipt() {
    if (invalid) return undefined
    // Nonzero exit bypasses final(), and stdout need not end with a newline.
    let terminal = result
    if (rest.trim()) {
      try {
        const tail = JSON.parse(rest)
        if (tail?.type === 'result') terminal = tail
      } catch { /* interrupted transport: incomplete bytes are not a receipt */ }
    }
    return claudeReceipt(terminal, [...models], retryEvents)
  }
  return { push, final, receipt }
}
