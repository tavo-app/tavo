// 经历层：宿主替 Bot 自动记下「发生过什么」——派工 / 交付 / 验收 / 退回，和用户在 Bot 对话里的原话。
// 只进 Bot 自己的召回库（Mnemopi，全文检索，embedding:false），不进记忆 store：这是流水账，不是结论。
// 零 electron：会话 → 哪个 Bot、写库、时钟、分支名都由接线处（native.ts）注入。
import { redactSecrets } from '../assistant/gate.ts'
import { normalizePaths } from '../assistant/filePaths.ts'
import { USER_SAID_PREFIX } from '../assistant/turnMemory.ts'
import type { MemoryScope } from '../assistant/scopes.ts'
import type { MemoryWriteInput } from '../mnemopi/runtime.ts'
import { DELIVER_SUMMARY_MAX, type TeamEnvelope, type TeamTask } from '../../shared/teamProtocol.ts'
import type { BotConversationKey } from '../../shared/botConversation.ts'

export type BotEpisodeKind = 'crew_event' | 'user_said'

export interface BotEpisodeDeps {
  /** 成员的上级会话号 → 那是哪个 Bot 的哪段对话；不是 Bot（普通对话 / 助理 / 认不出）→ null，不写 */
  resolve(parentId: string): { projectId: string; botId: string; conversationId: string } | null
  retain(scope: MemoryScope, input: MemoryWriteInput): Promise<void>
  now(): number
  /** 这份活在哪个工作树分支上（没开工作树 = undefined）。只在交付时问 */
  branch?(project: string, task: TeamTask): string | undefined
}

/** 旧号 → 接手的会话号（heirOf）→ 那段 Bot 对话；会话已关还没人接手的，按留下来的那段对话认 */
export function botParentResolver(d: {
  heirOf(id: string): string
  conversation(id: string): BotConversationKey | undefined
  leftKey(id: string): BotConversationKey | undefined
}): BotEpisodeDeps['resolve'] {
  return (parentId) => {
    if (!parentId) return null
    const id = d.heirOf(parentId)
    const k = d.conversation(id) ?? d.leftKey(id) ?? (id !== parentId ? d.conversation(parentId) ?? d.leftKey(parentId) : undefined)
    return k ? { projectId: k.projectId, botId: k.botId, conversationId: k.conversationId } : null
  }
}

const IMPORTANCE = { assign: 0.4, deliver: 0.5, accept: 0.6, reject: 0.8, user_said: 0.7 } as const
const TEXT_MAX = 1200
/** metadata.excerpt 的长度（界面「最近经历」与「用到」里显示的那段，recall.ts 也截到 300） */
const EXCERPT_MAX = 300
const cut = (s: unknown, max: number): string => (typeof s === 'string' ? s.trim().slice(0, max) : '')

export function createBotEpisodes(deps: BotEpisodeDeps) {
  function write(k: { projectId: string; botId: string; conversationId: string }, kind: BotEpisodeKind, event: string, content: string, importance: number, source: string, extra: Record<string, unknown> = {}): void {
    const text = redactSecrets(content).trim()
    if (!text) return
    const at = new Date(deps.now()).toISOString()
    const scope: MemoryScope = { kind: 'bot', projectId: k.projectId, botId: k.botId }
    try {
      void deps.retain(scope, {
        content: text,
        source,
        importance,
        timestamp: at,
        // excerpt 同正文一样先去密钥（界面直接显示它）
        metadata: { kind, event, at, importance, project: k.projectId, conversationId: k.conversationId, route: { kind: 'chat', id: k.conversationId }, trust: 'host', ...extra,
          ...(typeof extra.excerpt === 'string' ? { excerpt: redactSecrets(extra.excerpt).trim() } : {}) }
      }).catch(() => { /* 经历写失败不影响协作 */ })
    } catch { /* 同上 */ }
  }

  function onTeamMessage(project: string, env: TeamEnvelope, task: TeamTask): void {
    try {
      if (env.type !== 'assign' && env.type !== 'deliver' && env.type !== 'accept' && env.type !== 'reject') return
      const k = deps.resolve(env.parent)
      if (!k) return
      const realRole = task.role ?? (env.type === 'assign' ? (env as TeamEnvelope<'assign'>).payload.role : undefined)
      const role = realRole ?? '成员' // i18n-allow: 发给 AI 的记忆正文
      // metadata 只放真名（没有就不放，界面用词典里的「成员」）；excerpt 是原话片段：界面按 event/role/excerpt 经 t() 画，不显示中文 content（裁定 R14）
      const extra = { task: env.task, ...(realRole ? { role: realRole } : {}), envelope: env.id }
      if (env.type === 'assign') {
        const p = (env as TeamEnvelope<'assign'>).payload
        write(k, 'crew_event', 'assign', `派工给「${role}」：${cut(p.goal, TEXT_MAX)}${p.task ? `\n任务：${cut(p.task, TEXT_MAX)}` : ''}`, IMPORTANCE.assign, env.id, { ...extra, excerpt: cut(p.goal, EXCERPT_MAX) }) // i18n-allow: 发给 AI 的记忆正文
      } else if (env.type === 'deliver') {
        const p = (env as TeamEnvelope<'deliver'>).payload
        const branch = deps.branch?.(project, task)
        // 成员交付里写明的产物文件 → metadata.paths（项目相对路径；工作树里的折成项目路径，项目外 / 家目录 / 敏感文件丢掉）
        const paths = normalizePaths(p.paths, project)
        write(k, 'crew_event', 'deliver', `「${role}」交付${branch ? `（工作树分支 ${branch}）` : ''}：${cut(p.summary, DELIVER_SUMMARY_MAX)}`, IMPORTANCE.deliver, env.id, { ...extra, excerpt: cut(p.summary, EXCERPT_MAX), ...(branch ? { branch } : {}), ...(paths.length ? { paths } : {}) }) // i18n-allow: 发给 AI 的记忆正文
      } else if (env.type === 'accept') {
        const p = (env as TeamEnvelope<'accept'>).payload
        write(k, 'crew_event', 'accept', `验收通过「${role}」的交付${p.note ? `：${cut(p.note, TEXT_MAX)}` : ''}`, IMPORTANCE.accept, env.id, { ...extra, ...(p.note ? { excerpt: cut(p.note, EXCERPT_MAX) } : {}) }) // i18n-allow: 发给 AI 的记忆正文
      } else {
        const p = (env as TeamEnvelope<'reject'>).payload
        write(k, 'crew_event', 'reject', `退回「${role}」的交付，理由：${cut(p.reason, TEXT_MAX)}`, IMPORTANCE.reject, env.id, { ...extra, excerpt: cut(p.reason, EXCERPT_MAX) }) // i18n-allow: 发给 AI 的记忆正文
      }
    } catch { /* 账本订阅者不许抛 */ }
  }

  function noteUser(k: BotConversationKey, text: string): void {
    const said = cut(text, TEXT_MAX * 2)
    if (!said) return
    write(k, 'user_said', 'user', `${USER_SAID_PREFIX}${said}`, IMPORTANCE.user_said, 'user', { excerpt: cut(said, EXCERPT_MAX) })
  }

  return { onTeamMessage, noteUser }
}
