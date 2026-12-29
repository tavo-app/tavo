// 插件工具返回给 **AI** 的结果大小闸（2026-11-13）。**纯函数，不 import electron / fs / net。**
//
// 为什么要有：宿主原来在 `tools/call` 的返回路径上不截断、不分页、不提示，插件回多大就原样进上下文。
// 真实案例（travel-desk 的 `travel_trips action=read`）：一份行程 145KB，AI 读两次就吃掉十几万 token，
// 而且是**静默**烧 —— 用户不会收到任何提示。插件侧当然可以自保（加 `fields` 参数只回摘要），
// 但「想不到这件事的那个插件」会在用户那儿一直烧，所以闸门要在宿主这侧兜底。
//
// **只管 AI 那条路**（`mcpBridge` 的 `/plugin/rpc`，也就是转发 shim）。
// 面板那条路（`pluginHost.panelRpc`）**一个字都不能截** —— 面板取的是自己要渲染的数据，
// 比如 base64 图片块；截了面板直接坏掉。两边的消费者和失败模式不一样，别合并成同一个机制。
//
// 截断的做法：**不切 `structuredContent`**（切一半的 JSON 比没有更糟，AI 会拿它当完整数据解析），
// 整个丢掉，只留截断过的文本 + 一句给 AI 的说明，让它用更窄的参数重取。
// `isError` 与 `_meta` 原样保留 —— `_meta['ui/resourceUri']` 是宿主用来自动开面板的，丢了面板就不开了。

/** 超过这个大小就截断。32KB ≈ 8k token 量级：够放一份正常的列表 / 一段正文，又不至于一次吃掉上下文的一大块。 */
export const PLUGIN_TOOL_RESULT_MAX_BYTES = 32 * 1024
/** 截断后保留的正文字节数（给说明留出余量） */
const KEEP_BYTES = PLUGIN_TOOL_RESULT_MAX_BYTES - 1024

export interface PluginToolResult {
  content?: unknown
  structuredContent?: unknown
  isError?: unknown
  _meta?: unknown
  [k: string]: unknown
}

/** UTF-8 字节数（不建 Buffer，shared 层不依赖 node） */
function byteLength(s: string): number {
  let n = 0
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4
  }
  return n
}

/** 按字节数截断，**不切坏字符**（按码点走，所以不会切出半个 emoji / 汉字） */
function clipToBytes(s: string, max: number): string {
  if (byteLength(s) <= max) return s
  let n = 0, out = ''
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0
    const w = c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4
    if (n + w > max) break
    n += w
    out += ch
  }
  return out
}

/** 结果里**会进 AI 上下文**的那部分文字：content 的文本块 + structuredContent 的 JSON。 */
function payloadText(r: PluginToolResult): { text: string; hasStructured: boolean } {
  const parts: string[] = []
  if (Array.isArray(r.content)) {
    for (const c of r.content) {
      const t = (c as { text?: unknown } | null)?.text
      if (typeof t === 'string') parts.push(t)
      else if (c != null) parts.push(JSON.stringify(c)) // 图片块等：按序列化后的大小算，它也是要进上下文的
    }
  }
  let hasStructured = false
  if (r.structuredContent !== undefined) {
    hasStructured = true
    try { parts.push(JSON.stringify(r.structuredContent)) } catch { /* 循环引用：当它不占地方，下面照样会被丢掉 */ }
  }
  return { text: parts.join('\n'), hasStructured }
}

/** 给 AI 看的那句说明。**中文、不进词典**：这是发给模型的文字，不是界面文案。 */ // i18n-allow: 发给 AI 的提示
function note(original: number, kept: number, hadStructured: boolean): string {
  return `\n\n[宿主截断] 这个工具的返回有 ${Math.round(original / 1024)}KB，超过单次 ${PLUGIN_TOOL_RESULT_MAX_BYTES / 1024}KB 的上限，` +
    `上面只是前 ${Math.round(kept / 1024)}KB${hadStructured ? '，结构化结果已整个略去（截一半的 JSON 不能当数据用）' : ''}。` +
    `别把它当完整结果；需要剩下的内容请用更窄的参数重取（比如只要某几个字段、某一段、或分页）。`
}

/**
 * 超限就截断，否则**原样返回同一个对象**（不复制，常见路径零成本）。
 * 入参不是对象（插件回了字符串 / null 之类）时原样放过 —— 那种本来就不大，也不该由这里改形状。
 */
export function capPluginToolResult(result: unknown, max: number = PLUGIN_TOOL_RESULT_MAX_BYTES): unknown {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return result
  const r = result as PluginToolResult
  const { text, hasStructured } = payloadText(r)
  const size = byteLength(text)
  if (size <= max) return result
  const keep = Math.max(0, Math.min(KEEP_BYTES, max - 1024))
  const head = clipToBytes(text, keep)
  return {
    content: [{ type: 'text', text: head + note(size, byteLength(head), hasStructured) }],
    ...(r.isError !== undefined ? { isError: r.isError } : {}),
    // _meta 留着：`ui/resourceUri` 是宿主自动开面板的依据，丢了用户就看不到面板了
    ...(r._meta !== undefined ? { _meta: r._meta } : {})
  }
}
