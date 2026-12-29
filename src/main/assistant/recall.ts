import { neutralizeHostMarkers, sanitizeMentionText, type CatalogResult, type MentionChat } from '../../shared/assistantMention.ts'
import type { Turn } from '../../shared/chatReduce.ts'
import { buildBrief } from './chatBrief.ts'
import { redactSecrets } from './gate.ts'
import type { MemoryRecallRow, MemoryWriteInput } from '../mnemopi/runtime.ts'
import type { MemoryScope } from './scopes.ts'
import { EPISODE_KINDS, type EpisodeKind, type MemoryEpisodeView } from '../../shared/assistantMemory.ts'
import { episodeFactsOf, episodeSlug } from '../../shared/memoryUsed.ts'
import { extractWrittenPaths, MAX_EPISODE_PATHS } from './filePaths.ts'

/** crew_event / user_said：宿主替 Bot 记的经历（projectBot/botEpisodes.ts），只进 Bot 自己的召回库 */
export type RecallKind = 'project_task' | 'session_brief' | 'decision' | 'artifact' | 'crew_event' | 'user_said'
export interface RecallRoute { kind: 'project' | 'chat' | 'file'; id: string }
export interface RecallItem { id: string; kind: RecallKind; summary: string; score: number; at: string; route: RecallRoute }
export interface RecallDeps {
  memory: { recall(query: string, topK: number, options?: Record<string, unknown>): Promise<MemoryRecallRow[]> }
  current?: CatalogResult
  now(): number
}

const KINDS: readonly RecallKind[] = ['project_task', 'session_brief', 'decision', 'artifact', 'crew_event', 'user_said']
const DAY_MS = 86_400_000
const clean = (value: unknown, max = 450): string => neutralizeHostMarkers(sanitizeMentionText(redactSecrets(typeof value === 'string' ? value : ''), max))
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** 召回库原始行 → 记忆页「最近经历」的只读行（id = episodeSlug，与「用到 N 条记忆」里经历那条的 slug 一致）：认不出种类的丢掉，正文过同一道清洗（脱敏 / 去宿主标记）并截短，最多 limit 条 */
export function episodeViews(rows: readonly MemoryRecallRow[], limit: number): MemoryEpisodeView[] {
  const out: MemoryEpisodeView[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const meta = record(row.metadata)
    if (Object.keys(meta).length === 0 && typeof row.metadata_json === 'string') {
      try { Object.assign(meta, record(JSON.parse(row.metadata_json))) } catch { /* 坏 metadata 丢掉 */ }
    }
    const kind = meta.kind as EpisodeKind
    if (!EPISODE_KINDS.includes(kind)) continue
    const text = clean(row.content, 300)
    if (!text) continue
    const at = typeof meta.at === 'string' ? meta.at : typeof row.timestamp === 'string' ? row.timestamp : ''
    // id 与 turnMemory 写进 memoryUsed 的 slug 同一个 key；同一段对话每轮一行、memoryId 不变 → 同 slug 多行，只有最新那行（输入按时间倒序，先到的）可定位
    const id = episodeSlug(meta.memoryId, row.id)
    const ep = episodeFactsOf(meta)
    out.push({ id, key: String(row.id), kind, text, at, newest: !seen.has(id), ...(ep ? { ep } : {}) })
    seen.add(id)
    if (out.length >= limit) break
  }
  return out
}

/** Mnemopi 负责 FTS + vector 混合；这里只做范围过滤、时间 / 重要性 / 可信度合成与稳定 ID 去重 */
export async function assistantRecall(raw: unknown, deps: RecallDeps): Promise<RecallItem[]> {
  const a = record(raw)
  const query = typeof a.query === 'string' ? a.query.trim() : ''
  const days = a.days === undefined ? 90 : a.days
  const limit = a.limit === undefined ? 6 : a.limit
  const kind = a.kind === undefined ? undefined : a.kind
  if (!query || (days !== 1 && days !== 7 && days !== 30 && days !== 90) || !Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > 6 || (kind !== undefined && !KINDS.includes(kind as RecallKind))) throw new Error('召回参数无效')
  const project = typeof a.project === 'string' && a.project ? a.project : undefined
  const now = deps.now()
  const cutoff = now - (days as number) * DAY_MS
  const candidates: (RecallItem & { current?: boolean })[] = []

  if (!kind || kind === 'session_brief') for (const chat of deps.current?.chats ?? []) {
    const chatProject = chat.projectPath ?? chat.projectId
    if (project && chatProject !== project) continue
    const summary = clean(`${chat.name}${chat.ask ? ` · ${chat.ask}` : ''}`)
    if (!summary.toLowerCase().includes(query.toLowerCase())) continue
    const atMs = chat.lastAt ?? now
    if (atMs < cutoff) continue
    candidates.push({ id: `${chatProject ?? 'global'}:${chat.nodeId}`, kind: 'session_brief', summary, score: 1, at: new Date(atMs).toISOString(), route: { kind: 'chat', id: chat.nodeId }, current: true })
  }

  const rows = await deps.memory.recall(query, 24)
  for (const row of rows) {
    const meta = record(row.metadata)
    if (Object.keys(meta).length === 0 && typeof row.metadata_json === 'string') {
      try { Object.assign(meta, record(JSON.parse(row.metadata_json))) } catch { /* 坏 metadata 按无路由候选丢弃 */ }
    }
    const rowProject = typeof meta.project === 'string' ? meta.project : undefined
    const rowKind = typeof meta.kind === 'string' ? meta.kind as RecallKind : 'session_brief'
    const at = typeof meta.at === 'string' ? meta.at : typeof row.timestamp === 'string' ? row.timestamp : new Date(0).toISOString()
    const atMs = Date.parse(at)
    if ((project && rowProject !== project) || (kind && rowKind !== kind) || !KINDS.includes(rowKind) || !Number.isFinite(atMs) || atMs < cutoff) continue
    const routeRaw = record(meta.route)
    const routeKind = routeRaw.kind
    const routeId = routeRaw.id
    if ((routeKind !== 'project' && routeKind !== 'chat' && routeKind !== 'file') || typeof routeId !== 'string' || !routeId) continue
    const age = Math.max(0, now - atMs)
    const recency = Math.max(0, 1 - age / ((days as number) * DAY_MS))
    const base = Math.max(0, Math.min(1, row.score ?? row.fts_score ?? row.vec_score ?? 0))
    const importance = typeof meta.importance === 'number' ? Math.max(0, Math.min(1, meta.importance)) : 0.5
    const trust = meta.trust === 'verified' ? 1 : 0.8
    const score = Math.min(0.99, base * 0.7 + recency * 0.15 + importance * 0.1 + trust * 0.05)
    candidates.push({
      id: typeof meta.memoryId === 'string' ? meta.memoryId : row.id,
      kind: rowKind,
      summary: clean(row.content),
      score,
      at,
      route: { kind: routeKind, id: routeId }
    })
  }

  const unique = new Map<string, RecallItem & { current?: boolean }>()
  for (const item of candidates) {
    const old = unique.get(item.id)
    if (!old || item.current || (!old.current && (item.score > old.score || (item.score === old.score && item.at > old.at)))) unique.set(item.id, item)
  }
  return [...unique.values()].sort((a, b) => Number(!!b.current) - Number(!!a.current) || b.score - a.score || b.at.localeCompare(a.at)).slice(0, limit as number).map(({ current: _current, ...item }) => item)
}

interface TurnIdentity { id: string; cwd: string; agentNodeId?: string; agentLeafId?: string; owner?: string; assistantIncognito?: boolean }
interface TurnEvent { k: string; text?: string; label?: string; detail?: string; execId?: string; kind?: string; ok?: boolean; output?: unknown; tool?: unknown; roomTaskPrivate?: boolean }
interface IndexDeps {
  projectRoot(cwd: string): string
  retain(input: MemoryWriteInput): Promise<unknown>
  /** 按记忆范围写召回库（助理自己的对话 → recallDbFor({kind:'assistant'})）。没接 = 这类不写 */
  retainScoped?(scope: MemoryScope, input: MemoryWriteInput): Promise<unknown>
  now(): number
}
let indexDeps: IndexDeps | undefined
/** starts：这一轮还没完成的写类调用（kind:'edit' 的 exec.start，等它的 exec.done 配对认路径）；paths：这一轮写成了的项目相对路径（filePaths.ts） */
interface TurnBuffer { question: string; text: string; startedAt: number; starts: Map<string, TurnEvent>; paths: Set<string>; privateIds: Set<string> }
const buffers = new Map<string, TurnBuffer>()
const newBuffer = (now: number): TurnBuffer => ({ question: '', text: '', startedAt: now, starts: new Map(), paths: new Set(), privateIds: new Set() })

export function configureAssistantTurnIndexing(deps: IndexDeps): void { indexDeps = deps }

/** 读过团队任务的对话（会话 id / 画布节点 / 窗格任一相同都算）本次运行内不再进索引。只在内存里，不落盘 */
const forbidden = new Set<string>()
const identityKeys = (rec: { id: string; agentNodeId?: string; agentLeafId?: string }): string[] =>
  [`s:${rec.id}`, ...(rec.agentNodeId ? [`n:${rec.agentNodeId}`] : []), ...(rec.agentLeafId ? [`l:${rec.agentLeafId}`] : [])]
const isForbidden = (rec: { id: string; agentNodeId?: string; agentLeafId?: string }): boolean => identityKeys(rec).some((k) => forbidden.has(k))

/** 本次运行内这段对话不进索引；已经攒了一半的那轮直接丢掉（里面可能已经有团队任务正文） */
export function forbidAssistantIndexing(rec: { id: string; agentNodeId?: string; agentLeafId?: string }): void {
  for (const k of identityKeys(rec)) forbidden.add(k)
  buffers.delete(rec.id)
}

/** 简报经历在界面上显示的回复结尾长度（与 episodeFactsOf 的 excerpt 上限一致） */
const BRIEF_EXCERPT_MAX = 300

/** 电脑上发的话不走 user.message 事件（渲染层自己画、主进程经 chatViews.noteUser 记），由它顺手告诉这里这一轮问的是什么。
 *  只填已经开着的那一轮：缓冲是 observeAssistantTurn 建的，不索引的对话（Bot / 团队 / 无痕 / 读过团队任务的）没有缓冲，这里就什么都不做 */
export function noteAssistantQuestion(sessionId: string, text: string): void {
  const b = buffers.get(sessionId)
  if (b && text.trim()) b.question = text.trim().slice(0, 4000)
}

function retainIndexed(kind: RecallKind, id: string, project: string, summary: string, route: RecallRoute, source: string, at: string, importance = 0.7, scope?: MemoryScope, extra: Record<string, unknown> = {}): void {
  if (!indexDeps || !summary) return
  const input: MemoryWriteInput = {
    content: summary,
    source,
    importance,
    metadata: { memoryId: id, project, kind, at, route, importance, trust: 'tool', ...extra }
  }
  const pending = scope ? indexDeps.retainScoped?.(scope, input) : indexDeps.retain(input)
  void pending?.catch(() => { /* 索引失败不回写对话状态 */ })
}

/** 只收摘要与稳定路由；turn.done 后异步写，不阻塞首段回复，也不把当前运行状态交给向量库。
 *  普通对话 → retain（按项目分库）；助理自己的对话（非无痕）→ retainScoped 写进助理那份召回库；
 *  无痕助理、团队成员、定时任务、Bot 会话 → 一条都不写 */
export function observeAssistantTurn(rec: TurnIdentity, event: TurnEvent): void {
  const deps = indexDeps
  if (!deps) return
  const scope: MemoryScope | undefined = rec.owner === 'assistant' && rec.assistantIncognito !== true ? { kind: 'assistant' } : undefined
  if (rec.owner && !scope) return
  if (isForbidden(rec)) { buffers.delete(rec.id); return }
  if (event.k === 'turn.start') {
    // 手机发的、预览后发送的是先推 user.message 再开轮：还没收场的那份里的提问带过来（收过场的 turn.done 已经删了，串不到下一轮）
    const question = buffers.get(rec.id)?.question ?? ''
    buffers.set(rec.id, { ...newBuffer(deps.now()), question })
  }
  if (event.k === 'user.message' && typeof event.text === 'string' && event.text.trim()) {
    const b = buffers.get(rec.id) ?? newBuffer(deps.now())
    b.question = event.text.trim().slice(0, 4000)
    buffers.set(rec.id, b)
  }
  if (event.k === 'text.done' && event.text) {
    const b = buffers.get(rec.id)
    if (b) b.text = (b.text + '\n' + event.text).slice(-4000)
  }
  // 第二期文件路径路：写类调用（各家 kind:'edit'）成功落地的文件、终端命令事后对比出的改动 → 这一轮经历的 metadata.paths（只存项目相对路径）
  if (event.k === 'exec.start' || event.k === 'exec.done' || event.k === 'exec.changes') {
    const b = buffers.get(rec.id)
    if (b) {
      // 私密房间任务的调用记下 id：它晚到的 exec.changes 也不算
      if (event.execId && event.roomTaskPrivate === true && event.k !== 'exec.changes') b.privateIds.add(event.execId)
      if (event.k === 'exec.start') { if (event.kind === 'edit' && event.execId) b.starts.set(event.execId, event) }
      else if (event.k === 'exec.changes' && event.execId && b.privateIds.has(event.execId)) { /* 不算 */ }
      else {
        const start = event.k === 'exec.done' && event.execId ? b.starts.get(event.execId) : undefined
        if (start) b.starts.delete(event.execId as string)
        if (b.paths.size < MAX_EPISODE_PATHS) for (const p of extractWrittenPaths(start ? [start, event] : [event], deps.projectRoot(rec.cwd), { cwd: rec.cwd })) if (b.paths.size < MAX_EPISODE_PATHS) b.paths.add(p)
      }
    }
  }
  if (event.k === 'exec.done' && event.detail) {
    let detail: Record<string, unknown> = {}
    try { detail = record(JSON.parse(event.detail)) } catch { /* 非 JSON 的执行摘要没有文件路径 */ }
    const file = detail.file_path ?? detail.path ?? detail.notebook_path
    if (typeof file === 'string' && /\.md$/i.test(file)) {
      const project = deps.projectRoot(rec.cwd)
      const chatId = rec.agentNodeId ?? rec.agentLeafId ?? rec.id
      const doc = clean(`${file.split(/[\\/]/).pop()} · ${event.label ?? ''}`)
      // content 的「文档更新：」给 AI 看；界面按 event/excerpt 经 t() 画（裁定 R14）
      retainIndexed('decision', `${project}:decision:${chatId}`, project, clean(`文档更新：${doc}`), { kind: 'chat', id: chatId }, rec.id, new Date(deps.now()).toISOString(), 0.65, scope, { event: 'doc', excerpt: doc }) // i18n-allow: 发给 AI 的记忆正文
    }
  }
  if (event.k !== 'turn.done') return
  const b = buffers.get(rec.id)
  buffers.delete(rec.id)
  if (!b?.text.trim()) return
  const project = deps.projectRoot(rec.cwd)
  const chatId = rec.agentNodeId ?? rec.agentLeafId ?? rec.id
  const at = new Date(deps.now()).toISOString()
  // 没有提问的一轮（宿主自己起的、只发了图片的）：不写「任务」经历（retainIndexed 不收空内容），只写简报
  const question = clean(b.question)
  const turns: Turn[] = [
    { role: 'user', text: question, execs: [] },
    { role: 'assistant', text: b.text, execs: [] }
  ]
  const brief = buildBrief({ turns, cursor: 0, chat: { nodeId: chatId, name: question, status: 'justDone' } }).text
  // paths 是结构化字段（不拼进正文）：融合时按路径找经历；没写文件的轮不带，旧经历也没有这个字段
  const extra = b.paths.size ? { paths: [...b.paths] } : {}
  retainIndexed('project_task', `${project}:task:${chatId}`, project, question, { kind: 'chat', id: chatId }, rec.id, at, 0.75, scope, extra)
  // content 是给 AI 看的中文简报（「状态：刚完成 / 最后一条回复的结尾：…」）；界面按 event:'brief' + excerpt（回复结尾）经 t() 画，英文界面不出中文模板
  // 先取结尾再清洗：clean() 留的是开头 max 个字，先清洗会拿到中段。多取一倍给去密钥留余量（被截在边界上的半截密钥也先过 redactSecrets）
  const tail = Array.from(clean(Array.from(b.text.trim()).slice(-BRIEF_EXCERPT_MAX * 2).join(''), BRIEF_EXCERPT_MAX * 2)).slice(-BRIEF_EXCERPT_MAX).join('')
  retainIndexed('session_brief', `${project}:${chatId}`, project, clean(brief), { kind: 'chat', id: chatId }, rec.id, at, 0.8, scope, { ...extra, ...(tail ? { event: 'brief', excerpt: tail } : {}) })
}

export function recordAssistantArtifact(project: string, file: { id: string; name: string; summary?: string }): void {
  retainIndexed('artifact', `assistant:file:${file.id}`, project, clean(`${file.name}${file.summary ? ` · ${file.summary}` : ''}`), { kind: 'file', id: file.id }, 'assistant', new Date(indexDeps?.now() ?? Date.now()).toISOString(), 0.85)
}
