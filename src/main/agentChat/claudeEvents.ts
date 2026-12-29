import {cliNetworkSignal} from '../runtime/cliNetworkSignal.ts'
import { measure } from '../usage/core.ts'
// 把 Claude Code 的原生 stream-json 行翻译成与 CLI 无关的中间事件（ChatEvent）。
// 只做翻译，不做展示判断——label/detail 怎么拼是这里的事，怎么渲染是 UI 的事。
//
// 范围说明（读需求前必看）：
// - text.delta 本轮不实现：三份夹具都是在没带 --include-partial-messages 的情况下跑出来的，
//   没有 partial 事件可依据。assistant 的 text block 一律只产出 text.done。
// - approval.* 本翻译器完全不产出（2026-08-14 Ruling 4）：实测流里的 system:hook_started /
//   hook_response 只带 hook_id，而 hook 脚本那条独立的 HTTP 路径（POST 给 mcpBridge）payload
//   里是 tool_use_id——两路没有共同的关联键，缝不起来。审批因此完全由 hook 脚本那一路单独
//   驱动（approval.request 用 tool_use_id 当 approvalId，见 approvalRegistry.ts）。
//   流里的 hook_started / hook_response 不管 hook_event 是什么、也不管是不是真的 PreToolUse，
//   一律当噪音丢弃——和 SessionStart 那批噪音同等对待，不作任何特殊识别。

import { normalizeToolContent } from './toolResult.ts'
import { headCut } from '../../shared/textCut.ts'
import { classifyTurnFailure } from '../../shared/turnFailure.ts'
import { friendlyCliError } from './stderrReason.ts'
import path from 'node:path'
import type { BackgroundTask, ChatEvent, Usage } from '../../shared/agentChat.ts'

export interface ClaudeTranslatorOptions {
  /** system:thinking_tokens 的节流窗口（毫秒）。默认 200——这条事件流实测极密集。 */
  thinkingThrottleMs?: number
}

export interface ClaudeTranslator {
  /** 喂一行原始 stdout。返回 0~N 个中间事件；任何解析失败都返回空数组，绝不抛。 */
  push(line: string): ChatEvent[]
  /** 本轮已出现、还没 tool_result 的 tool_use（id → {工具原名, 流里的 input}，按出现顺序）。审批工具 permission_prompt 拿它核对请求、
   *  并用流里那份 input 画卡与回 updatedInput（permissionPrompt.ts） */
  openToolUses(): ReadonlyMap<string, { name: string; input: unknown }>
  /** 清空未结表。翻译器跟着 Live 走、不随进程重建：起新进程 / 一轮结束 / 会话结束时由 session.ts 调，旧进程留下的不能再被批 */
  resetOpenToolUses(): void
}

const DEFAULT_THINKING_THROTTLE_MS = 200

export function createClaudeTranslator(opts?: ClaudeTranslatorOptions): ClaudeTranslator {
  const throttleMs = opts?.thinkingThrottleMs ?? DEFAULT_THINKING_THROTTLE_MS

  // 节流状态：上一次真正放行 thinking 事件的时间戳
  let lastThinkingEmitAt = 0

  // exec 去重：同一个 execId 只留一条 exec.done。
  // 存在的理由：被拒的工具调用会同时收到 system:permission_denied 和
  // user/tool_result{is_error:true} 两路信号（同一件事），只能留一条失败痕迹，
  // 否则 exec.start/exec.done 配对会被打乱成 1:2。
  const resolvedExecIds = new Set<string>()
  // 本轮未结的 tool_use（首启 B 期任务 5）：assistant 的 tool_use 块加、tool_result / permission_denied（resolveExec）删、
  // 外层 result（一轮结束）清。子代理（isSidechain）的 tool_use 也算——它的权限请求同样走审批工具。
  // 2.1.332 真实夹具：tool_use 先于审批调用出现在 stdout，tool_result 在审批返回之后
  const openUses = new Map<string, { name: string; input: unknown }>()
  // 子代理开工的 tool_use：它被拒的那一行（permission_denied）没有 parent_tool_use_id，2.1.337 还带 agent_id，更早的什么都不带，只能靠开工时记下的认
  const innerUses = new Set<string>()

  function push(line: string): ChatEvent[] {
    if (!line || !line.trim()) return []
    let j: unknown
    try {
      j = JSON.parse(line)
    } catch {
      return []
    }
    try {
      return translate(j as Record<string, unknown>)
    } catch {
      return []
    }
  }

  function translate(j: Record<string, unknown>): ChatEvent[] {
    switch (j.type) {
      case 'system':
        return translateSystem(j)
      case 'assistant':
        return translateAssistant(j)
      case 'user':
        return translateUser(j)
      case 'result':
        // Task/Agent 子代理（技能内部派发的嵌套对话）跑完也会吐一条 type:result，isSidechain:true。
        // 照旧翻成 turn.done 会把 turnActive 关掉、把本轮正在跑的 exec 标成失败、清空 streamingTurn——
        // 都是为「这一整轮真的结束了」准备的收尾动作，子代理说的不算。结果是外层那张摘要胶囊被
        // 晾在原地，后续事件另起一张新卡（表现为「正在思考…」和「Agent…」裂成两张）。
        // tool_use / tool_result 不受影响，照常翻译——子代理调了什么工具，摘要胶囊仍要看得见。
        if (j.isSidechain === true) return []
        openUses.clear() // 一轮结束：没等到结果的 tool_use 不再能被批
        return translateResult(j)
      case 'stream_event':
        return translateStreamEvent(j)
      case 'rate_limit_event':
        return translateRateLimit(j)
      default:
        return []
    }
  }

  // ---- rate_limit_event：订阅额度窗口 ----
  //
  // 实测 payload（2026-08-17）：
  //   五小时（无用量）：{ status:'allowed', resetsAt:1786996800,
  //                        rateLimitType:'five_hour', overageStatus:'rejected', … }
  //   七天（有用量）：  { status:'allowed_warning', resetsAt:1786852800,
  //                        rateLimitType:'seven_day', utilization:0.79,
  //                        surpassedThreshold:0.75 }
  // **字段按需出现，不能假设都在。**
  //
  // **原样透传 window / status，不做枚举映射**：这是要显示给用户看的信息，
  // 枚举漏了一种新窗口类型就会被静默丢掉，而那正是用户最想知道的那次。
  function translateRateLimit(j: Record<string, unknown>): ChatEvent[] {
    const info = j.rate_limit_info
    if (!info || typeof info !== 'object') return []
    const r = info as Record<string, unknown>
    const window = typeof r.rateLimitType === 'string' ? r.rateLimitType : ''
    const status = typeof r.status === 'string' ? r.status : ''
    if (!window && !status) return [] // 两个都没有的话这条事件没有任何可显示的内容
    return [
      {
        k: 'quota',
        window,
        status,
        resetsAt: typeof r.resetsAt === 'number' ? r.resetsAt : undefined,
        // 0~1 的已用比例。夹到合法区间：坏值让进度条冲出容器比不显示更糟
        utilization:
          typeof r.utilization === 'number' && Number.isFinite(r.utilization)
            ? Math.min(1, Math.max(0, r.utilization))
            : undefined
      }
    ]
  }

  // ---- stream_event（--include-partial-messages 才有）----
  //
  // 增量文字。**只认 content_block_delta 里的 text_delta**，别的一律不产出：
  // message_start / content_block_start / content_block_stop / message_delta 这些
  // 是分块的骨架，没有可显示的内容；thinking_delta 是思考过程，不属于回答正文。
  //
  // 实测形状（2026-08-15 Task 9 探针，真跑出来的）：
  //   {"type":"stream_event","event":{"type":"content_block_delta","index":0,
  //     "delta":{"type":"text_delta","text":"你"}},"session_id":"…","uuid":"…"}
  //
  // **同一段文字最后还会以 assistant 事件再来一次完整版**（text.done）。两者都产出，
  // 由归约器负责「delta 攒出来的那段被随后的 done 覆盖而不是追加」——翻译器不做这个
  // 判断，它只做翻译（见文件头）。
  function translateStreamEvent(j: Record<string, unknown>): ChatEvent[] {
    const ev = j.event
    if (!ev || typeof ev !== 'object') return []
    const e = ev as Record<string, unknown>
    if (e.type !== 'content_block_delta') return []
    const d = e.delta
    if (!d || typeof d !== 'object') return []
    const delta = d as Record<string, unknown>
    if (delta.type !== 'text_delta') return []
    if (typeof delta.text !== 'string' || delta.text.length === 0) return []
    return [{ k: 'text.delta', text: delta.text }]
  }

  // ---- system:* ----

  function translateSystem(j: Record<string, unknown>): ChatEvent[] {
    switch (j.subtype) {
      case 'init':
        return translateInit(j)
      case 'thinking_tokens':
        return emitThinking(j.estimated_tokens)
      case 'hook_started':
      case 'hook_response':
        // 流里的 hook 事件一律不产出中间事件（见文件头 Ruling 4 说明）——不管 hook_event
        // 是不是 PreToolUse，这里都不做区分，直接当噪音丢弃。
        return []
      case 'permission_denied':
        return resolveExec(j.tool_use_id, false, j.message, j)
      case 'compact_boundary':
        return translateCompact(j)
      case 'background_tasks_changed':
        return translateBackgroundTasks(j.tasks)
      case 'task_notification':
        // 子代理自己的命令跑完，通知是给子代理的，主对话不会因此开口（2026-12-11 实测 2.1.337）。当它开口的话，主对话一直算在忙，用户排的话要等子代理收工才送得出去
        return j.owned_by_subagent === true ? [] : [{ k: 'background.wake' }]
      case 'status':
        // 权限模式变了（首启 B 期任务 7）：只认带 permissionMode 的那种；只报 compacting 之类的状态照旧丢弃。
        // 没有真实样本，形状照 Agent SDK 的 SDKStatusMessage（测试用合成夹具，文件名标「synthetic」）
        return typeof j.permissionMode === 'string' && j.permissionMode ? [{ k: 'permission.mode', mode: j.permissionMode }] : []
      default:
        return []
    }
  }

  /** 实测形状（2026-09-28，Claude Code 2.1.283）：
   *    {"type":"system","subtype":"background_tasks_changed",
   *     "tasks":[{"task_id":"b9o183asg","task_type":"local_bash","description":"sleep 25; echo BGDONE"}]}
   *  每次都是**整份列表**，跑完就是 `tasks: []` —— 照抄即可，不自己记增减。 */
  function translateBackgroundTasks(raw: unknown): ChatEvent[] {
    if (!Array.isArray(raw)) return []
    const tasks: BackgroundTask[] = []
    for (const t of raw) {
      if (!t || typeof t !== 'object') continue
      const r = t as Record<string, unknown>
      if (typeof r.task_id !== 'string' || !r.task_id) continue
      const label = typeof r.description === 'string' && r.description.trim() ? r.description.trim() : r.task_id
      tasks.push({ id: r.task_id, label, kind: typeof r.task_type === 'string' ? r.task_type : '' })
    }
    return [{ k: 'background.tasks', tasks }]
  }

  /**
   * 上下文被压缩了。**这个事件之前落在 default 里被静默丢掉**，
   * 于是界面上的历史和模型的记忆一路分家（详见 shared/agentChat.ts 的 compacted）。
   *
   * 实测样本（本机 transcript，2026-08-28）：
   *   { type:'system', subtype:'compact_boundary', content:'Conversation compacted',
   *     compactMetadata: { trigger:'auto', preTokens:1003232, postTokens:37406,
   *                        cumulativeDroppedTokens:965826, durationMs:185507 } }
   *
   * **拿不到 compactMetadata 也照样产出事件**：那两个 token 数只用来把提示写准
   * （「从 100 万压到 3.7 万」），而「该不该丢历史」不取决于它们。
   * 字段缺了就当 0，界面少显示一句话；漏掉整个事件的代价大得多。
   */
  function translateCompact(j: Record<string, unknown>): ChatEvent[] {
    const m = (j.compactMetadata ?? {}) as Record<string, unknown>
    const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
    return [
      {
        k: 'compacted',
        // **拿不到就是 null，不猜。** 2026-08-29 真机实测：app 的 stream-json 里
        // 这个事件**不带 compactMetadata**（transcript 里那份带），
        // 于是原来「缺失一律当 auto」会把手动 /compact 说成「上下文满了自动压缩」——
        // 那是在编一件没发生的事。界面拿到 null 会说中性的话。
        trigger: m.trigger === 'manual' ? 'manual' : m.trigger === 'auto' ? 'auto' : null,
        preTokens: num(m.preTokens),
        postTokens: num(m.postTokens)
      }
    ]
  }

  function translateInit(j: Record<string, unknown>): ChatEvent[] {
    const sessionId = j.session_id
    const model = j.model
    const cwd = j.cwd
    if (typeof sessionId !== 'string' || typeof model !== 'string' || typeof cwd !== 'string') {
      return []
    }
    // permissionMode 原样带上（首启 B 期任务 7；2.1.332 实测 -p 下是 "default"）；不带就不出这个键
    const mode = typeof j.permissionMode === 'string' && j.permissionMode ? { permissionMode: j.permissionMode } : {}
    return [{ k: 'session.ready', sessionId, model, cwd, ...mode }]
  }

  function emitThinking(estimatedTokens: unknown): ChatEvent[] {
    if (typeof estimatedTokens !== 'number') return []
    const now = Date.now()
    if (now - lastThinkingEmitAt < throttleMs) return []
    lastThinkingEmitAt = now
    return [{ k: 'thinking', tokens: estimatedTokens }]
  }

  // ---- assistant ----

  function translateAssistant(j: Record<string, unknown>): ChatEvent[] {
    const content = getMessageContent(j)
    if (!content) return []
    const out: ChatEvent[] = []
    for (const block of content) {
      if (!block || typeof block !== 'object') continue
      const b = block as Record<string, unknown>
      // 空串不产出 text.done——空气泡是噪音，不是信息。这里与 codexEvents.ts 的
      // translateItemCompleted 对齐（它本来就要求 item.text.length > 0）——修复前两个
      // 翻译器对空文本的处理不一致：Codex 要求非空才产出，Claude 只要求是字符串
      // （2026-08-14 全分支评审「6 条小的」第 5 条）。
      if (b.type === 'text' && typeof b.text === 'string' && b.text.length > 0) {
        out.push({ k: 'text.done', text: b.text })
      } else if (b.type === 'image') {
        const result = normalizeToolContent([b], '')
        if (result.images?.length) out.push({ k: 'images', images: result.images })
        if (result.output) out.push({ k: 'text.done', text: result.output })
      } else if (b.type === 'tool_use' && typeof b.id === 'string') {
        if (typeof b.name === 'string' && !resolvedExecIds.has(b.id)) openUses.set(b.id, { name: b.name, input: b.input })
        if (typeof j.parent_tool_use_id === 'string') innerUses.add(b.id)
        out.push({
          k: 'exec.start',
          execId: b.id,
          label: toLabel(b.name, b.input),
          detail: safeStringify(b.input),
          kind: execKindOf(b.name),
          ...(typeof j.parent_tool_use_id === 'string' ? { inner: true as const } : {}),
          ...(typeof b.name === 'string' && b.name.startsWith('mcp__') ? { tool: { name: b.name } } : {})
        })
      }
      // thinking block：忽略。thinking 的量走 system:thinking_tokens，不走这里，
      // 否则同一份「思考」会被算两次。
    }
    return out
  }

  // ---- user ----

  function translateUser(j: Record<string, unknown>): ChatEvent[] {
    const content = getMessageContent(j)
    if (!content) return []
    const out: ChatEvent[] = []
    for (const block of content) {
      if (!block || typeof block !== 'object') continue
      const b = block as Record<string, unknown>
      if (b.type === 'tool_result') {
        out.push(...resolveExec(b.tool_use_id, !b.is_error, b.content, j))
      }
    }
    return out
  }

  // ---- result ----

  function translateResult(j: Record<string, unknown>): ChatEvent[] {
    const u = (j.usage ?? {}) as Record<string, unknown>
    const usage: Usage = {
      inputTokens: numberOr(u.input_tokens, 0),
      outputTokens: numberOr(u.output_tokens, 0),
      cachedInputTokens: typeof u.cache_read_input_tokens === 'number' ? u.cache_read_input_tokens : undefined,
      contextRatio: contextRatioOf(j, u)
    }
    const costUsd = typeof j.total_cost_usd === 'number' ? j.total_cost_usd : undefined
    const errors:ChatEvent[]=[]
    if(j.is_error===true && Array.isArray(j.errors))for(const error of j.errors){
      const signal=cliNetworkSignal(error)
      if(signal){errors.push({k:'error',fatal:false,message:signal==='rate-limit'?'rate_limit_error':'network error'});break}
    }
    // 接口报错收尾（真实样本 __fixtures__/claude-unauthed.jsonl：is_error + terminal_reason:'api_error'，原因在 result 里）：
    // 归类出失败卡（shared/turnFailure.ts，同 Codex）。不致命 —— 进程还在，这一轮仍由下面的 turn.done 收。
    // 只认 api_error：用户按停等别的中断不是失败；上面已报过网络 / 限流信号的不重复；登录失效归类函数自己跳过（另有登录入口）
    if (j.is_error === true && j.terminal_reason === 'api_error' && !errors.length && typeof j.result === 'string' && j.result.trim()) {
      const failure = classifyTurnFailure({ native: j.result })
      if (failure) errors.push({ k: 'error', fatal: false, message: friendlyCliError(j.result), failure })
    }
    // 后台任务通知引起的那一轮（恢复会话补报被中断的任务、或后台跑完 CLI 自己接着说）。
    const origin = j.origin as { kind?: unknown } | undefined
    const selfInitiated = origin?.kind === 'task-notification' ? { selfInitiated: true as const, ...(j.num_turns === 0 ? { hollow: true as const } : {}) } : {}
    return [...errors, { k: 'turn.done', usage, costUsd, meter: measure('claude', u), interrupted: j.is_error === true, ...selfInitiated }]
  }

  /** 上下文占用比例。
   *
   *  spec §九 第 4 条当初写着「result 事件里有 usage，但**没有上下文窗口上限**，
   *  而占用比例需要分母……在拿到确定算法之前，UI 上不能显示一个编造的百分比」。
   *  **那条判断不成立**（2026-08-17 实测，也可能是字段后来才加的）：分母就在同一个
   *  result 事件里 —— `modelUsage[<model>].contextWindow`。实测样本：
   *    "modelUsage": { "claude-opus-5": { "contextWindow": 1000000,
   *                    "cacheReadInputTokens": 16011, "cacheCreationInputTokens": 30812, … } }
   *
   *  分子取「这一轮送进模型的全部输入」= input + cache_read + cache_creation。
   *  三者都实实在在占着上下文窗口，缓存只是让它们便宜，不是让它们不占地方。
   *
   *  **拿不到分母就返回 undefined，绝不用一个猜的窗口大小顶上** —— 那正是原来那条
   *  约束要防的事：一个看起来精确、实则编造的百分比比不显示更糟。 */
  function contextRatioOf(
    j: Record<string, unknown>,
    u: Record<string, unknown>
  ): number | undefined {
    const mu = j.modelUsage
    if (!mu || typeof mu !== 'object') return undefined
    // 一轮里理论上只有一个模型，但按最大的窗口取——多模型混用时用小的会算出虚高的占用
    let win = 0
    for (const v of Object.values(mu as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue
      const w = (v as Record<string, unknown>).contextWindow
      if (typeof w === 'number' && w > win) win = w
    }
    if (win <= 0) return undefined
    const used =
      numberOr(u.input_tokens, 0) +
      numberOr(u.cache_read_input_tokens, 0) +
      numberOr(u.cache_creation_input_tokens, 0)
    if (used <= 0) return undefined
    // 夹到 [0,1]：模型换过、窗口变小的边缘情况下别让进度条冲出容器
    return Math.min(1, used / win)
  }

  // ---- 共享小工具（闭包内，因为要访问 resolvedExecIds） ----

  /** system:permission_denied 与 user/tool_result 都走这里，靠 execId 去重只留一条 exec.done */
  function resolveExec(execId: unknown, ok: boolean, output: unknown, line: Record<string, unknown>): ChatEvent[] {
    if (typeof execId !== 'string' || !execId) return []
    openUses.delete(execId)
    if (resolvedExecIds.has(execId)) return []
    resolvedExecIds.add(execId)
    const inner = innerUses.delete(execId) || typeof line.parent_tool_use_id === 'string' || typeof line.agent_id === 'string'
    return [{ k: 'exec.done', execId, ok, ...normalizeToolContent(output, toOutputText(output)), ...(inner ? { inner: true as const } : {}) }]
  }

  return { push, openToolUses: () => openUses, resetOpenToolUses: () => openUses.clear() }
}

// ---- 无状态的纯函数（不需要闭包） ----

function getMessageContent(j: Record<string, unknown>): unknown[] | undefined {
  const message = j.message
  if (!message || typeof message !== 'object') return undefined
  const content = (message as Record<string, unknown>).content
  return Array.isArray(content) ? content : undefined
}

function numberOr(v: unknown, fallback: number): number {
  return typeof v === 'number' ? v : fallback
}

function toOutputText(content: unknown): string {
  if (typeof content === 'string') return content
  if (content == null) return ''
  return safeStringify(content)
}

function safeStringify(v: unknown): string {
  try {
    return JSON.stringify(v ?? {})
  } catch {
    return String(v)
  }
}

/** label 是给三行小字用的一句人话；detail（调用方）另外放完整 JSON。见 task-1 brief 的拼法约定。 */
function toLabel(name: unknown, input: unknown): string {
  const toolName = typeof name === 'string' ? name : ''
  const i = (input ?? {}) as Record<string, unknown>
  switch (toolName) {
    case 'Write':
      return `编辑 ${baseNameOf(i.file_path)}`
    case 'Bash':
      return `运行 ${commandPreview(i.command)}`
    case 'Read':
      return `读取 ${baseNameOf(i.file_path)}`
    default:
      return toolName
  }
}

function baseNameOf(filePath: unknown): string {
  return typeof filePath === 'string' && filePath.length > 0 ? path.basename(filePath) : ''
}

function commandPreview(command: unknown): string {
  // headCut：切点落在一对表情中间就少取一个码元（半个表情会让 iOS 把整份同步回包判坏，终审 F4 / R39）
  return typeof command === 'string' ? headCut(command, 40) : ''
}

function execKindOf(name: unknown): import('../../shared/agentChat.ts').ExecKind {
  if (typeof name !== 'string') return 'generic'
  if (name.startsWith('mcp__')) return 'integration'
  if (name === 'Bash') return 'terminal'
  if (name === 'Read') return 'read'
  if (name === 'Write' || name === 'Edit' || name === 'MultiEdit' || name === 'NotebookEdit') return 'edit'
  if (name === 'Glob' || name === 'Grep' || name === 'WebSearch' || name === 'WebFetch') return 'search'
  return 'generic'
}
