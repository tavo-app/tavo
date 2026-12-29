// 手机上的个人助理：列助理对话 / 切换或新开 / 发首条（2026-11-03，P-A；方案 docs/reports/2026-11-03-phone-assistant-proposal.html）。
// 不 import electron：电脑侧的事实与渲染层动作都由调用方注入（server.ts 接真的），node --test 直接跑。
//
// **助理是「同一时刻一个对话」**（电脑端 ensureAssistantChat：先关旧的再开新的，全应用只有一个助理面板）：
// 手机与电脑共用这一个「当前对话」——手机切换 / 新开 = 电脑上同一个操作（电脑面板随之换），所以：
//   · 当前这一轮在跑时手机**不许切**（409 busy），绝不打断；
//   · 「继续哪一段」只认历史里真有的存档名，resumeId / resumeCli 由电脑自己从历史里查，不信手机给的；
//   · 手机永远不开无痕（无痕只在电脑上）。
// 手机发话：当前对话已有会话 → 手机走现成的 `send`（主进程队列）；还没会话（刚新开的空对话）→ 本文件的 `asstStart{message}`，
// 由渲染层 assistantPhoneStart 起会话（克隆 startSession：选 CLI、守卫、attachKey = 助理叶子 id，并把 sessionId 写回助理叶子）。
import path from 'node:path'
import { isHostCommand } from '../../shared/hostCommands.ts'
import { listAssistantFiles, openableAssistantFileId } from '../assistant/files.ts'
import { readChunk } from './fileChunk.ts'
import { mentionLabelsOf, type MentionChat, type MentionRef } from '../../shared/assistantMention.ts'
import { vetMentions } from './asstMention.ts'
import type { SendCardView } from '../../shared/assistantSend.ts'

/** 历史里一条记录的元信息（agentHistory:list 的返回；这里只用到这几个字段） */
export interface AsstHistoryItem { leafId: string; savedAt: number; preview: string; resumeId: string | null; resumeCli: string | null; turns: number }
/** 电脑上助理面板此刻的样子（渲染层的助理叶子 + 它挂着的会话）；没有面板 = null */
export interface AsstCurrent { leafId: string; key?: string; incognito: boolean; sessionId: string | null }

export interface AsstDeps {
  /** 助理工作目录（~/Eas-Term/assistant）；记忆库起不来 = null */
  root(): string | null
  listHistory(cwd: string): AsstHistoryItem[] | Promise<AsstHistoryItem[]>
  current(): Promise<AsstCurrent | null>
  /** 这个会话这一轮在不在跑（session.ts 的 turnInFlight） */
  running(sessionId: string): boolean
  /** 渲染层切换助理对话：fresh = 新开；open = 继续历史里的一段（同电脑「历史对话 → 继续」） */
  switchChat(arg: { fresh: true } | { ensure: true } | { open: { key: string; resumeId?: string; resumeCli?: string } }): Promise<{ ok: boolean; error?: string }>
  /** 渲染层起助理会话（第一条消息） */
  startChat(message: string, params: unknown, mentions: MentionRef[]): Promise<{ ok: boolean; sessionId?: string; error?: string; reason?: string }>
  /** 电脑渲染层的点名候选目录（collectChatCatalog().chats：用户自己画布上的 AI 对话，不含助理 / 团队 / 定时任务）；没就绪抛错 */
  mentionables(): Promise<MentionChat[]>
  /** 代发确认卡（assistant_chat_send 摆的，状态在主进程 assistant/sendService）：列出 / 点发送或不发。手机不传原文（不许改） */
  sendCards(): Promise<SendCardView[]>
  sendDecide(id: string, action: 'send' | 'dismiss'): Promise<{ ok: boolean }>
  /** 凭证拦截（传文件真实路径，true = 拒）。server.ts 接 fileRefuse.phoneRefuse；不注入 = 不额外拦（测试） */
  refuse?(realPath: string): boolean
}

export interface AsstRes { code: number; body: unknown }

export const ASST_ACTIONS: readonly string[] = ['asstChats', 'asstStart', 'asstFile', 'asstMentionables', 'asstSendCards', 'asstSendDecide']
const KEY_RE = /^[A-Za-z0-9_-]{1,120}$/
const MSG_MAX = 20000
const LIST_MAX = 50
const TITLE_MAX = 80

const asObj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {})
const bad: AsstRes = { code: 400, body: { error: 'bad-args' } }
const err = (code: number, error: string, extra?: Record<string, unknown>): AsstRes => ({ code, body: { error, ...(extra ?? {}) } })

/** 手机能看到 / 继续的助理对话：只要正常对话（无痕与坏存档名不给） */
function visible(h: AsstHistoryItem): boolean {
  return KEY_RE.test(h.leafId) && h.leafId !== 'assistant-incognito'
}

export async function handleAsstChat(action: string, rawArgs: unknown, deps: AsstDeps): Promise<AsstRes> {
  const args = asObj(rawArgs)
  const root = deps.root()
  if (!ASST_ACTIONS.includes(action)) return bad
  if (!root) return err(503, 'no-root')

  // ── 代发确认卡：手机上能看、能点「发送 / 不发」；**不能改原文**。claim 先到先得在 sendService（电脑和手机同时点只有一边生效）──
  if (action === 'asstSendCards') {
    const views = await deps.sendCards().catch(() => [] as SendCardView[])
    const cards = views.map((v) => ({
      id: v.id, state: v.state, ...(v.reason ? { reason: v.reason } : {}), name: v.name,
      ...(v.where.project ? { project: v.where.project } : {}), ...(v.where.cli ? { cli: v.where.cli } : {}),
      now: v.now, ...(v.idleMinutes !== undefined ? { idleMinutes: v.idleMinutes } : {}),
      text: v.text, expiresAt: v.expiresAt, ...(v.settledAt !== undefined ? { settledAt: v.settledAt } : {})
    }))
    return { code: 200, body: { data: { cards } } }
  }
  if (action === 'asstSendDecide') {
    if (typeof args.id !== 'string' || !args.id || args.id.length > 64 || (args.action !== 'send' && args.action !== 'dismiss')) return bad
    const views = await deps.sendCards().catch(() => [] as SendCardView[])
    if (!views.some((v) => v.id === args.id)) return err(404, 'not-found')
    const r = await deps.sendDecide(args.id, args.action)
    return r.ok ? { code: 200, body: { data: { ok: true } } } : err(409, 'already-handled')
  }

  // ── asstMentionables：@ 候选。目录来自电脑画布（不依赖助理面板开没开），手机据此逐级下钻；标签（唯一）由电脑算 ──
  if (action === 'asstMentionables') {
    let chats: MentionChat[]
    try { chats = await deps.mentionables() } catch { return err(503, 'renderer-not-ready') }
    const labels = mentionLabelsOf(chats)
    const items = chats.map((c) => ({
      nodeId: c.nodeId, label: labels.get(c.nodeId) ?? c.name, name: c.name, status: c.status,
      ...(c.projectId ? { projectId: c.projectId } : {}), ...(c.projectName ? { projectName: c.projectName } : {}),
      ...(c.space ? { space: c.space } : {}), ...(c.spaceId ? { spaceId: c.spaceId } : {}),
      ...(c.cli ? { cli: c.cli } : {}), ...(c.ask ? { ask: c.ask } : {}), ...(c.lastAt !== undefined ? { lastAt: c.lastAt } : {})
    }))
    return { code: 200, body: { data: { chats: items } } }
  }

  // ── asstFile：助理 files/ 里的文件（助理用 assistant_save_file 存的产出）──────────
  // 不带 id = 列最近的文件；带 id = 读一个（分块，同手机读画布文件那套）。**只认 files/ 下的相对路径**：
  // 绝对路径、`..`、点开头、软链出库、白名单外扩展名、目录、助理其它目录（memory/ 等）、定时任务汇报副本一律统一回 404（不泄露存在与否）。
  // 边界复用 assistant/files.ts 的 openableAssistantFileId（电脑端预览 / 打开用的同一道），再过凭证拦截。
  if (action === 'asstFile') {
    if (args.id === undefined) {
      // 列出的每一个都要能被下面「读」放行（点开头的 / 软链出库的不列），列表与读取口径一致
      const files = listAssistantFiles(root).filter((f) => !f.name.startsWith('.') && openableAssistantFileId(root, f.id) !== null).map((f) => ({ id: f.id, name: f.name, kind: f.kind, bytes: f.bytes, updatedAt: f.updatedAt }))
      return { code: 200, body: { data: { files } } }
    }
    if (typeof args.id !== 'string' || !args.id || args.id.length > 300) return bad
    const real = openableAssistantFileId(root, args.id)
    if (!real || args.id.split(/[\\/]/).some((seg) => seg.startsWith('.')) || deps.refuse?.(real)) return err(404, 'not-found')
    const r = readChunk(real, args.offset, args.limit)
    if (!r.ok) return r.reason === 'range' ? err(416, 'bad-range') : r.reason === 'binary' ? err(415, 'not-text') : err(404, 'not-found')
    const kind = path.extname(real).slice(1).toLowerCase()
    return { code: 200, body: { data: { id: args.id, name: path.basename(real), kind, text: r.text, offset: r.offset, nextOffset: r.nextOffset, size: r.size, eof: r.eof } } }
  }

  if (action === 'asstChats') {
    const chats = (await deps.listHistory(root)).filter(visible).sort((a, b) => b.savedAt - a.savedAt).slice(0, LIST_MAX)
      .map((h) => ({ key: h.leafId, title: (h.preview || '').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX), at: h.savedAt, turns: h.turns }))
    const cur = await deps.current()
    const current = cur ? { key: cur.key ?? null, sessionId: cur.sessionId, incognito: cur.incognito, running: !!cur.sessionId && deps.running(cur.sessionId) } : null
    return { code: 200, body: { data: { current, chats } } }
  }

  // ── asstStart ─────────────────────────────────────────────
  const hasKey = args.key !== undefined
  const fresh = args.fresh === true
  // ensure：电脑上还没有助理面板（刚启动、没点开过）→ 让它接着「当前」那段打开，**不新开**（同电脑点团子）；已经有就什么都不做
  if (args.ensure !== undefined) {
    if (args.ensure !== true || hasKey || fresh || args.message !== undefined) return bad
    let cur0 = await deps.current()
    if (!cur0) {
      const r = await deps.switchChat({ ensure: true })
      if (!r.ok) return err(400, r.error || 'switch-failed')
      cur0 = await deps.current()
    }
    if (!cur0) return err(409, 'no-pane')
    return { code: 200, body: { data: { key: cur0.key ?? null, sessionId: cur0.sessionId } } }
  }
  const message = args.message
  if (hasKey && (typeof args.key !== 'string' || !KEY_RE.test(args.key))) return bad
  if (hasKey && fresh) return bad
  if (message !== undefined) {
    if (typeof message !== 'string' || !message.trim() || message.length > MSG_MAX || isHostCommand(message)) return bad
  }
  if (!hasKey && !fresh && message === undefined) return bad
  // mentions 只能跟消息一起发（点名是这条消息的一部分），且先核对：目录里没有的 id 整条拒，不起会话、不切换
  if (args.mentions !== undefined && message === undefined) return bad
  const vetted = args.mentions === undefined ? { ok: true as const, refs: [] as MentionRef[] } : vetMentions(args.mentions, await deps.mentionables().catch(() => [] as MentionChat[]))
  if (!vetted.ok) return vetted.error === 'mention-gone' ? err(409, 'mention-gone') : bad

  if (hasKey || fresh) {
    const cur = await deps.current()
    if (cur?.sessionId && deps.running(cur.sessionId)) return err(409, 'busy')
    const sameAsCurrent = hasKey && !!cur && cur.key === args.key && !cur.incognito
    if (!sameAsCurrent) {
      let arg: Parameters<AsstDeps['switchChat']>[0]
      if (fresh) arg = { fresh: true }
      else {
        const h = (await deps.listHistory(root)).filter(visible).find((x) => x.leafId === args.key)
        if (!h) return err(404, 'not-found')
        arg = { open: { key: h.leafId, ...(h.resumeId ? { resumeId: h.resumeId } : {}), ...(h.resumeCli ? { resumeCli: h.resumeCli } : {}) } }
      }
      const r = await deps.switchChat(arg)
      if (!r.ok) return err(400, r.error || 'switch-failed')
    }
  }

  const cur = await deps.current()
  if (!cur) return err(409, 'no-pane')
  if (message === undefined) return { code: 200, body: { data: { key: cur.key ?? null, sessionId: cur.sessionId } } }
  if (cur.sessionId) return err(409, 'has-session', { sessionId: cur.sessionId })
  const r = await deps.startChat(message as string, args.params, vetted.refs)
  if (!r.ok || !r.sessionId) return err(400, r.error || 'start-failed', r.reason ? { reason: r.reason } : undefined)
  return { code: 200, body: { data: { key: cur.key ?? null, sessionId: r.sessionId } } }
}
