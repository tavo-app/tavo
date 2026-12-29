// 「这段助理对话读过外部内容吗」的判据（设计 4.3 第 ② 关，防投毒）：读过网页 / 插件返回 / 别家 MCP 的内容之后，
// 这段对话里记的候选一律进待审，由用户确认。**宁可多拦**：拿不准的算外部。
//
// 只看会话事件的形状，零依赖，单测在 external.test.ts。
//   · 插件调用（plugin.call 开始）→ 外部
//   · WebFetch / WebSearch 之类联网工具 → 外部
//   · MCP 工具：Eas-Term 自己的（mcp__eas-term__* / server=eas-term）算本地，除了会读网页的 canvas_open_url；
//     别的 MCP server（用户自己装的、插件、笔纵）→ 外部
//   · 定时任务的结果（助理目录 `定时任务/` 下的副本，2026-11-03）：无人值守的 AI 写的，任务如果联网读过网页，里面就可能夹带网页里的指令；
//     助理一读到就等于读了外部内容。认法同远程地址：工具调用的标签 / 参数里出现 `定时任务/` 路径段就算（宁可多拦）。
// 本地文件读写、终端、Eas-Term 自己的知识库 / 记忆 / 卡片工具不算外部（上面那条除外）。
//   · 远程地址：标签里、或参数里地址类字段（path / url / …）出现远程地址 → 外部（2026-10-26 复审 I-1、终审 I-A / M-2）。
//     TAVO harness（omp 18.1.2）的 read 会直接读这些：http(s):// 与 www.（fetch.enabled 缺省开）、issue:// 与 pr://
//     （gh issue view / gh pr view，带评论，系统提示里明着告诉模型能这么读）、ssh://（远程主机上的文件）。
//     ACP 事件没有工具名，只有标题（intentTracing 缺省开，通常是模型写的 intent；没有时是裸地址）和参数——只能这样认。
//     标题和参数**共用一个判据** REMOTE_ADDR：只认上面这几种远程协议，omp 的本机协议（skill:// file:// memory:// artifact://
//     local:// rule:// agent:// history:// vault:// security:// omp:// conflict:// xd://，以及 mcp://——在 ACP 下只连 Eas-Term
//     自己的服务）一律不算。参数只看地址类字段、不看正文：用户让记一个网址时 memory_note 正文里的链接不是「读过网页」。
//     **有意的宁可多拦**：标题里写了远程地址就算（omp 事件认不出是谁的工具，「Saving https://… to memory」也会被标），
//     代价是这段对话之后记的都先等用户看一眼。
//   · omp 的联网搜索：ACP kind:'fetch'（omp 只给 web_search）→ acp/translator.ts 带上 `web: true` → 外部（终审 M-1）。
//     还认不出的：omp 从别的工具目录加载的扩展 / 自定义工具，事件里既没工具名也没远程地址时——隐私页照实写着。

import type { ChatEvent } from '../../shared/agentChat.ts'

const WEB_TOOL = /^(webfetch|websearch|web_search|web_fetch|web\.run|fetch|browse)$/i
/** 没有工具信息时（Claude 的非 MCP 内置工具、Codex 的 web_search 条目）只能看标签：联网类的标签里带这些词 */
const WEB_LABEL = /web[ _.-]?(search|fetch)|联网|网页搜索/i
const OWN_SERVER = 'eas-term'
const OWN_BUT_EXTERNAL = /^(canvas_open_url$|browser_)/
/** 远程地址（标题与参数共用），对齐 omp 自己的 `^https?:\/\/?|^www\.`（终审补 m-1）：
 *  · http(s)://（omp 也认单斜杠）、issue://、pr://、ssh://：前面不是字母数字（也不是 + . -）就算——`xhttps://`、`git+ssh://`、`a.https://` 不算，
 *    「读取https://…」、反引号、`url=`、中文引号里的都认；不分大小写；
 *  · www.：**只认开头（允许前导空白）**（omp 的 read 也只在路径以 www. 开头时才去抓）——Claude 的「读取 www.conf」、Codex 的「运行 ls www.site.com」不算。
 *  omp 的本机协议（skill:// file:// memory:// …）不在里面 */
const REMOTE_ADDR = /(?:^|[^a-z0-9+.-])(?:https?:\/\/?|(?:issue|pr|ssh):\/\/)|^\s*www\./i
const ADDRESS_KEYS = ['path', 'file_path', 'filePath', 'url', 'uri', 'href'] as const
/** 助理目录里定时任务结果副本的路径段：`…/assistant/定时任务/…`（绝对路径）、`定时任务/…`（相对路径）、Windows 反斜杠都认；
 *  前面必须不是字母 / 数字（挡住「某某定时任务/」这种别的词的尾巴），后面必须紧跟路径分隔符（挡住文件名「定时任务方案.md」）。
 *  在标签与原始参数文本（detail，Claude 是输入 JSON、Codex 是整条 item JSON、omp 是 rawInput JSON）里找，不解析字段——
 *  Glob 的 pattern、Grep 的 path、Codex 命令行里的路径都在里面 */
const TASK_RESULT_PATH = /(?:^|[^\p{L}\p{N}])定时任务[\\/]/u
function readsTaskResults(e: { label?: string; detail?: string }): boolean {
  return TASK_RESULT_PATH.test(e.label ?? '') || TASK_RESULT_PATH.test(e.detail ?? '')
}

/** 参数（detail 是 JSON 时）里地址类字段是远程地址吗 */
function argsOpenRemote(detail: string | undefined): boolean {
  const d = (detail ?? '').trim()
  if (!d.startsWith('{')) return false
  try {
    const v = JSON.parse(d) as Record<string, unknown> | null
    if (!v || typeof v !== 'object') return false
    return ADDRESS_KEYS.some((k) => typeof v[k] === 'string' && REMOTE_ADDR.test(v[k] as string))
  } catch { return false }
}

function opensWebAddress(e: { label?: string; detail?: string }): boolean {
  return REMOTE_ADDR.test(e.label ?? '') || argsOpenRemote(e.detail)
}

export function isExternalContentEvent(e: ChatEvent): boolean {
  if (e.k === 'plugin.call') return e.active === true
  if (e.k !== 'exec.start') return false
  if (e.web === true) return true
  const name = e.tool?.name ?? ''
  if (!name) {
    // Claude 的 WebFetch / WebSearch 不是 MCP 工具，事件里没有 tool 字段，标签就是工具名；
    // TAVO harness 的事件也没有工具名，读网页只能从标签 / 地址参数里认出来
    const label = (e.label ?? '').trim()
    return WEB_TOOL.test(label) || WEB_LABEL.test(label) || opensWebAddress(e) || readsTaskResults(e)
  }
  if (WEB_TOOL.test(name)) return true
  const m = /^mcp__([^_].*?)__(.+)$/.exec(name)
  const server = e.tool?.server ?? m?.[1]
  const tool = m ? m[2] : name
  if (!server && !m) return opensWebAddress(e) || readsTaskResults(e)
  // Eas-Term 自己的工具只按名单判（参数里有链接——比如让它记一个网址——不算读过网页）
  if (server === OWN_SERVER) return OWN_BUT_EXTERNAL.test(tool)
  return true
}
