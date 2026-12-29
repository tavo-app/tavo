// 四个 memory_* MCP 工具的执行体（设计 4.4）：**在主进程执行**，和 schedule_* / 知识库工具同一套路 ——
// 零 electron，会话归属、外部内容标记、存储全部注入，单测在临时目录里跑完整流程。
//
// 安全边界：
//   · 调用者身份只认租约里带下来的 `agentSessionId`（mcpBridge 解析好传进来），**参数里的身份一律不信**。
//   · 按会话主人路由到一份记忆（scopes.ts 的 scopeOfSession）：个人助理（非无痕）→ 助理的库；项目 Bot 的对话 → 这个 项目 × Bot 的库。
//     团队成员（teamRole 有值）、无痕助理、普通对话一律拒。环境变量 / 工具清单过滤只管「列不列」，这里才是闸。
//   · 出处 cites 在这里校验：格式不对的项丢掉、不报错，最多 5 个；Bot 的库没出处 → 待审（store.ts）。
//   · 模型的写通道只有 memory_note（→ 收件箱 / 待审）和 memory_forget（→ 待审的「忘记请求」）。
//     升成长期条目、归档、彻底忘记、编辑、置顶都只在记忆页（用户动作），这里一个都没有。
//   · 时间戳、来源、external 标记全由宿主盖；memory_read 不把 origin / reads 等内部字段吐给模型。

import { isValidSlug, MEMORY_TYPES } from '../../shared/assistantMemory.ts'
import type { MemoryStore, PendingReason } from './store.ts'
import type { MemoryScope } from './scopes.ts'

export const MEMORY_TOOLS: ReadonlySet<string> = new Set(['memory_recall', 'memory_read', 'memory_note', 'memory_forget'])

export interface MemoryToolCtx { agentSessionId?: string; teamRole?: string; project?: string }
export interface ToolResult { content: { type: 'text'; text: string }[]; isError?: true }
export interface MemoryToolDeps {
  /** 会话该读写哪份记忆（scopes.ts 的 scopeOfSession）：成员 / 普通对话 / 无痕助理 / 认不出 → null */
  scope(sessionId: string | undefined): MemoryScope | null
  /** 这份记忆的库；还没准备好（目录建不出来等）返回 null */
  store(scope: MemoryScope): MemoryStore | null
  /** 这个会话读过网页 / 插件返回的外部内容吗（宿主按它调用过哪些工具判定） */
  isExternalSession(sessionId: string | undefined): boolean
  /** 项目 Bot 这一轮是不是成员交付 / 宿主转来的团队消息触发的（turnOrigin 'team'）：这种轮次里记的进待审（原因 delivery，裁定 R12）。没接 = 否 */
  deliveryTurn?(sessionId: string | undefined): boolean
  /** 写进条目 source 的字符串，如 `claude:ac-3` */
  sessionSource(sessionId: string | undefined): string
}

const ok = (obj: unknown): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }] })
const fail = (msg: string): ToolResult => ({ isError: true, content: [{ type: 'text', text: msg }] })
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export const MAX_CITES = 5
/** 一条出处合不合格：项目内相对路径（不许绝对路径 / `..` / `~` / 盘符 / 网址 / 换行），或 `commit:<7–40 位十六进制>`、
 *  `delivery:<批次>/<序号>`、`user:<YYYY-MM-DD>`。带冒号又不是这三种前缀的一律不认（挡住 `C:\`、`http:` 之类） */
export function validCite(v: unknown): v is string {
  if (typeof v !== 'string') return false
  const s = v.trim()
  if (!s || s.length > 200 || /[\u0000-\u001f\u007f]/.test(s)) return false
  if (s.startsWith('commit:')) return /^commit:[0-9a-f]{7,40}$/i.test(s)
  if (s.startsWith('delivery:')) return /^delivery:[A-Za-z0-9._-]{1,64}\/\d{1,4}$/.test(s)
  if (s.startsWith('user:')) return /^user:\d{4}-\d{2}-\d{2}$/.test(s)
  if (s.includes(':') || s.includes('\\') || s.startsWith('/') || s.startsWith('~')) return false
  return !s.split('/').some((seg) => seg === '..')
}
/** 校验并去重，最多 MAX_CITES 个；不是数组 / 全不合格 → 空数组 */
export function cleanCites(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (const x of v) {
    if (!validCite(x)) continue
    const s = x.trim()
    if (!out.includes(s)) out.push(s)
    if (out.length >= MAX_CITES) break
  }
  return out
}

/** 进待审时告诉模型为什么、该怎么做（不同原因不同的话） */
const PENDING_MESSAGE: Record<PendingReason, string> = {
  external: '已交给用户看一眼：这段对话读过网页 / 插件等外部内容，用户看过才生效。不要再重复提交。', // i18n-allow: 回给 AI 的工具结果
  sensitive: '已交给用户看一眼：内容像健康 / 财务 / 证件这类敏感信息，用户看过才生效。不要再重复提交。', // i18n-allow: 回给 AI 的工具结果
  uncited: '没带出处，已交给用户看一眼，用户看过才生效。以后记项目的事请带上 cites（项目内相对路径 / commit:<sha> / delivery:<批次>/<序号> / user:<日期>）。这条不要再重复提交。', // i18n-allow: 回给 AI 的工具结果
  conflict: '和一条已有记忆或还在待审的候选（conflictsWith；c- 开头的是待审候选，读不到）说法不一样，已交给用户决定留哪个。不要再重复提交；是已有记忆的话可以先 memory_read 看看那条。', // i18n-allow: 回给 AI 的工具结果
  legacy: '这是从旧版 Bot 记忆迁来的，已交给用户确认，用户看过才生效。不要再重复提交。', // i18n-allow: 回给 AI 的工具结果
  delivery: '这一轮是成员交付触发的，记下的已交给用户确认（交付里可能夹着成员读到的外部内容），用户看过才生效。不要再重复提交。' // i18n-allow: 回给 AI 的工具结果
}

export function callMemoryTool(name: string, args: unknown, ctx: MemoryToolCtx, deps: MemoryToolDeps): ToolResult {
  // 存储层的意外（磁盘满、git 出错）不能变成 JSON-RPC 错误把整个 MCP 连接带崩：如实告诉模型这次没记成
  try {
    return run(name, args, ctx, deps)
  } catch (e) {
    return fail(`记忆库这次没写成功（${e instanceof Error ? e.message : String(e)}）。请告诉用户，不要反复重试。`) // i18n-allow: 回给 AI 的错误
  }
}

function run(name: string, args: unknown, ctx: MemoryToolCtx, deps: MemoryToolDeps): ToolResult {
  if (!MEMORY_TOOLS.has(name)) return fail(`未知工具 ${name}`) // i18n-allow: 回给 AI 的错误
  // 成员先拒：记忆归项目 Bot 和个人助理，成员交付里的结论由 Bot 验收后再记（会话对得上 Bot 的范围也不行）
  if (ctx.teamRole) return fail('团队成员不能写记忆，也不读记忆：记忆归项目 Bot 和个人助理管。值得记的结论写进交付，由 Bot 验收后记。请不要再调用。') // i18n-allow: 回给 AI 的错误
  const scope = deps.scope(ctx.agentSessionId)
  if (!scope) return fail('记忆工具只在 TAVO 的「个人助理」（非无痕）和项目 Bot 对话里可用；当前对话不是，请不要再调用。') // i18n-allow: 回给 AI 的错误
  const store = deps.store(scope)
  if (!store) return fail('记忆库还没准备好（目录无法创建或读取），请稍后再试，并告诉用户去设置里看一下。') // i18n-allow: 回给 AI 的错误
  const a = isObj(args) ? args : {}

  if (name === 'memory_recall') {
    const query = typeof a.query === 'string' ? a.query : ''
    const limit = typeof a.limit === 'number' && Number.isFinite(a.limit) ? Math.max(1, Math.min(20, Math.floor(a.limit))) : 5
    return ok({ hits: store.recall(query, limit) })
  }

  if (name === 'memory_read') {
    if (typeof a.slug !== 'string' || !isValidSlug(a.slug)) return fail('slug 不对：用常驻索引里 → 后面的那一串，或 memory_recall 返回的 slug。') // i18n-allow: 回给 AI 的错误
    const e = store.readEntry(a.slug)
    if (!e) return fail(`没有这条记忆：${a.slug}。先用 memory_recall 找找。`) // i18n-allow: 回给 AI 的错误
    return ok({ slug: e.slug, type: e.type, title: e.title, body: e.body, created: e.created, modified: e.modified, status: e.status, pinned: e.pinned })
  }

  const ctxWrite = { source: deps.sessionSource(ctx.agentSessionId), external: deps.isExternalSession(ctx.agentSessionId), scope, cites: [] as string[],
    ...(scope.kind === 'bot' && deps.deliveryTurn?.(ctx.agentSessionId) ? { delivery: true } : {}) }

  if (name === 'memory_note') {
    if (typeof a.type !== 'string' || typeof a.title !== 'string' || typeof a.body !== 'string') {
      return fail(`需要三个字符串参数：type（${MEMORY_TYPES.join(' / ')}）、title、body。`) // i18n-allow: 回给 AI 的错误
    }
    // explicit 只认布尔 true：用户明确说了「记住」（放行敏感内容，放行不了外部来源，见 gate.ts）
    const r = store.addCandidate({ type: a.type as never, title: a.title, body: a.body }, { ...ctxWrite, cites: cleanCites(a.cites), explicit: a.explicit === true })
    if (!r.ok) return fail(r.message)
    // 返回字段（ok / route / slug / id / reason）渲染层 features/assistant/memoryMarkOf.ts 据此画「记住了」标记，改字段两边一起改
    return ok(r.route === 'saved'
      ? { ok: true, route: 'saved', slug: r.slug, message: '已记住，立即生效。对话里会自动显示一个小标记，用户点开能撤销；不要在回答里复述「我记住了 / 已保存到记忆」。' } // i18n-allow: 回给 AI 的工具结果
      : { ok: true, route: 'pending', id: r.id, reason: r.reason, ...(r.conflictsWith ? { conflictsWith: r.conflictsWith } : {}), message: PENDING_MESSAGE[r.reason] })
  }

  // memory_forget
  if (typeof a.slug !== 'string' || !isValidSlug(a.slug)) return fail('slug 不对：用常驻索引里 → 后面的那一串，或 memory_recall 返回的 slug。') // i18n-allow: 回给 AI 的错误
  if (typeof a.reason !== 'string' || !a.reason.trim()) return fail('reason 必填：一句话说清为什么要忘记这条（过时了 / 被新说法取代 / 记错了）。') // i18n-allow: 回给 AI 的错误
  const r = store.requestForget(a.slug, a.reason, ctxWrite)
  if (!r.ok) return fail(r.message)
  return ok({ ok: true, id: r.id, message: '已提交给用户确认：这条记忆暂时还在，用户点头后才会归档。' }) // i18n-allow: 回给 AI 的工具结果
}
