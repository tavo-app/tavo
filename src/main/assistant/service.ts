// 助理记忆库的主进程服务：解析目录、懒创建 store（含本地 git）、把 memory_* 工具接给 mcpBridge。
// 工具本身在 tools.ts（零 electron，可单测）；这里只做接线。

import os from 'node:os'
import { productHomeDir } from '../productHome.ts'
import path from 'node:path'
import { app, BrowserWindow } from 'electron'
import { agentSessionChatKey, agentSessionCli, agentSessionIncognito, agentSessionOwner, assistantLiveFacts, botDeliveryTurn, enqueueAssistant, noteExternalFirstMessage, setTurnMemoryPort } from '../agentChat/session.ts'
import { createChatCodes, type ChatCodes } from './chatCodes.ts'
import { composeMentionMessage } from './mentionIngress.ts'
import { callChatTool, type ChatToolDeps } from './chatTools.ts'
import { teamSpacesBlock } from './teamRead.ts'
import { teamStateForAssistant } from '../room'
import { buildSendText } from '../../shared/assistantMention.ts'
import { createSendService, type SendService } from './sendService.ts'
import { appendSendAudit } from './sendAudit.ts'
import type { SendCardView } from '../../shared/assistantSend.ts'
import { randomBytes } from 'node:crypto'
import { tm } from '../../shared/i18n/current.ts'
import { callScheduleToolFromBridge } from '../schedule/service.ts'
import type { CatalogResult } from '../../shared/assistantMention.ts'
import { createExternalFlags, type ExternalFlags } from './externalFlags.ts'
import { createExternalTracker } from './externalTracker.ts'
import { applyAssistantOverrides, type StartParamsChecked } from './startParams.ts'
import fs from 'node:fs'
import { createGitRepo, resolveGit } from './gitRepo.ts'
import { PROBE_ENV } from '../probeEnv.ts'
import type { MemoryStore } from './store.ts'
import { botChatKeyOfSession, botConversationOfSession, entryVectorsFor, projectRootFor, recallDbFor, scopeOfSession, setScopeDeps, storeFor, type MemoryScope } from './scopes.ts'
import { composeTurnMemory, VECTOR_ROUTE_TIMEOUT_MS } from './turnMemory.ts'
import { nudgeHintLines } from '../../shared/memoryNudge.ts'
import type { MemoryUsed } from '../../shared/memoryUsed.ts'
import type { MemoryEpisodeView } from '../../shared/assistantMemory.ts'
import { callMemoryTool, type MemoryToolCtx, type ToolResult } from './tools.ts'
import { callFileTool, listAssistantFiles, openableAssistantFileId, type FileToolCtx } from './files.ts'
import { projectRootOf } from '../../shared/roleWorktree.ts'
import { createAssistantMemory, type AssistantMemory, type MemoryWriteInput } from '../mnemopi/runtime.ts'
import { appEmbedder } from '../memoryEmbed/host.ts'
import { embedQuery } from '../memoryEmbed/embedder.ts'
import { assistantRecall, configureAssistantTurnIndexing, episodeViews, recordAssistantArtifact } from './recall.ts'
import { filesRoot } from './files.ts'
import { assistantUsed, resolveRecallDbPath } from './recallPath.ts'
import { assistantUsage, createLegacyRecall, gitTracked, type LegacyRecall } from './legacyRecall.ts'

/** 助理目录。默认 `~/Eas-Term/assistant`（看得见、可备份，设计 D2A）。
 *  `EAS_ASSISTANT_DIR` 覆盖它（验收 / 测试用）。**验收实例（EAS_VERIFY=1 且未打包）没给这个变量时落到它自己的 userData 里**：
 *  这里不能用 `app.getPath('home')` / `os.homedir()` 的原因 —— 隔离实例改了 $HOME 也改不动它们，不拦的话验收会写到用户真实的助理目录里。 */
export function assistantRoot(): string {
  const fromEnv = process.env.EAS_ASSISTANT_DIR
  if (fromEnv && path.isAbsolute(fromEnv)) return fromEnv
  if (process.env.EAS_VERIFY === '1' && !app.isPackaged) return path.join(app.getPath('userData'), 'assistant-verify')
  return path.join(productHomeDir(os.homedir()), 'assistant') // 老用户 ~/Eas-Term，新用户 ~/TAVO（productHome.ts）
}

/** 召回库实例，按库文件路径缓存（软链进来的项目与真实路径共用一份）。库在 `<userData>/assistant-recall/`，不进项目（见 recallPath.ts）。
 *  助理与每个 Bot 的库都带同一个随包 embedder（appEmbedder）：没随包 / 没就绪时召回照旧走关键词，旧库开库后后台补向量（mnemopi/runtime.ts） */
const ragMemory = new Map<string, Promise<{ memory: AssistantMemory; degraded?: 'fts-only' }>>()
async function ragMemoryFor(project: string): Promise<{ memory: AssistantMemory; degraded?: 'fts-only' }> {
  const dbPath = await resolveRecallDbPath(app.getPath('userData'), project)
  let pending = ragMemory.get(dbPath)
  if (!pending) {
    // 每个项目第一次开库前，先处理老版本留在项目里的 .eas/assistant-memory.sqlite（legacyRecall.ts；不会抛，出错就原样留着）
    pending = (async () => {
      await legacyRecall().ensure(project, dbPath)
      return createAssistantMemory({ dbPath, embedder: appEmbedder() })
    })()
    ragMemory.set(dbPath, pending)
    pending.catch(() => { if (ragMemory.get(dbPath) === pending) ragMemory.delete(dbPath) })
  }
  return pending
}

/** 按库文件路径直接开（Bot 分区里的 recall.sqlite 没有「老版本留在项目里」那一说，不走 legacy），与 ragMemoryFor 共用缓存 */
function ragMemoryAt(dbPath: string): Promise<{ memory: AssistantMemory; degraded?: 'fts-only' }> {
  let pending = ragMemory.get(dbPath)
  if (!pending) {
    pending = createAssistantMemory({ dbPath, embedder: appEmbedder() })
    ragMemory.set(dbPath, pending)
    botRecallPaths.add(dbPath)
    pending.catch(() => { if (ragMemory.get(dbPath) === pending) ragMemory.delete(dbPath) })
  }
  return pending
}
/** 对话真要开始时调（`assistant:warmMemory`）：非无痕的助理对话打开时（`assistantChat.ts` 的 `ensureAssistantChat`），
 *  Bot 对话在用户开始打第一句时（`BotConversationPanel.tsx`）。后台先把这个范围的 store、条目向量侧表与召回库开起来——
 *  召回库冷开要加载 Mnemopi（约 2s），等到第一句再开就赶不上每轮 800ms 的上限（Task 7 真机：启动后第一句拿不到经历）。
 *  **只开已经存在的召回库**：库文件还没有就不建（没记过经历的范围第一轮本来也召不回什么，建库留给真写经历的时候）。
 *  别挂到 `assistant:root`（无痕也调）或 `projectBot:open`（看档案 / 订单面板 / 编辑器都调）上。不 await、不抛 */
export function warmMemoryScope(scope: MemoryScope): void {
  try {
    if (!storeFor(scope)) return
    entryVectorsFor(scope)
    // 向量模型启动时不预热（memoryEmbed/host.ts），对话真要开始这里起；模型没随包时什么也不做
    appEmbedder().warm()
    const dbPath = recallDbFor(scope)
    if (!dbPath || !fs.existsSync(dbPath)) return
    void (scope.kind === 'assistant' ? ragMemoryFor(assistantRoot()) : ragMemoryAt(dbPath)).catch(() => {})
  } catch {
    // 预开只是提速：失败了第一句照旧在轮内开（到子预算就先不带经历）
  }
}

/** ragMemoryAt 开过的库（项目 Bot 的召回库）：Bot 服务收尾（projectBot/native.ts 的 dispose）时关掉 */
const botRecallPaths = new Set<string>()
export async function closeBotRecallHandles(): Promise<void> {
  const paths = [...botRecallPaths]
  botRecallPaths.clear()
  await Promise.all(paths.map(async (p) => {
    const pending = ragMemory.get(p)
    ragMemory.delete(p)
    try { (await pending)?.memory.close() } catch (e) { console.warn('[memory] 关 Bot 召回库出错：', p, e instanceof Error ? e.message : e) }
  }))
}

/** 按记忆范围写召回库：助理 → 助理那份（与 recallDbFor 同一解析，走 ragMemoryFor 以带上旧库处理）；Bot → `<分区>/recall.sqlite`。
 *  接线没好 / 分区解析不了（recallDbFor 返回 null）→ 不写 */
export async function retainInScope(scope: MemoryScope, input: MemoryWriteInput): Promise<void> {
  const dbPath = recallDbFor(scope)
  if (!dbPath) return
  const m = scope.kind === 'assistant' ? await ragMemoryFor(assistantRoot()) : await ragMemoryAt(dbPath)
  await m.memory.retain(input)
}

/** 记忆页「最近经历」（只读）：这个范围召回库里最近 N 条宿主记下的经历，按时间倒序。库还没建过 → 空（只读，不为看一眼就建库）。
 *  正文已在写入时脱敏（prepareMemoryInput），这里再按词典能认的种类过滤、截短 */
export async function recentEpisodes(scope: MemoryScope, limit: number): Promise<MemoryEpisodeView[]> {
  const dbPath = recallDbFor(scope)
  if (!dbPath || !fs.existsSync(dbPath)) return []
  const m = scope.kind === 'assistant' ? await ragMemoryFor(assistantRoot()) : await ragMemoryAt(dbPath)
  return episodeViews(m.memory.recent(limit * 2), limit)
}

/** 老版本留在项目里的召回库：一次运行里每个库只处理一次（ragMemoryFor 与后台那趟共用）。
 *  进了用户项目 git 的只提醒（`assistant:legacyTracked`，渲染层窗口有焦点时出提示、出了才回 `legacyTrackedShown` 记账）；
 *  助理目录自己的仓库跟踪了它就先 `git rm --cached` 再照常挪（历史里还留着一份，不重写）。 */
let legacy: LegacyRecall | null = null
export function legacyRecall(): LegacyRecall {
  return (legacy ??= createLegacyRecall({
    assistantRoot,
    // 异步三态（不是 retain 闸那个同步 assistantUsed）：助理目录读不了 / 悬空软链时拿不准 → 项目旧库整条不动
    assistantUsage: () => assistantUsage(assistantRoot()),
    destFor: (root) => resolveRecallDbPath(app.getPath('userData'), root),
    stateFile: path.join(app.getPath('userData'), 'assistant-legacy.json'),
    // 找 git 同助理目录（PROBE_ENV 的 PATH；macOS 不盲调 /usr/bin/git 垫片）。找不到 → unknown → 原样留着
    tracked: (root, rel) => gitTracked(root, rel, { git: resolveGit({ PATH: PROBE_ENV.PATH, platform: process.platform, exists: (f) => fs.existsSync(f) }) }),
    notify: (n) => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('assistant:legacyTracked', n) },
    untrackAssistant: (rels) => {
      const g = resolveGit({ PATH: PROBE_ENV.PATH, platform: process.platform, exists: (f) => fs.existsSync(f) })
      if (!g) return false
      try {
        createGitRepo(assistantRoot(), g).untrack(rels, 'memory: 旧版召回库不再进 git（文件已挪到应用数据目录；历史里的旧副本没有抹掉）') // i18n-allow: 助理目录 git 的提交信息，同其他 memory: 提交
        console.warn('[assistant] 助理目录的 git 里有旧版召回库：已从索引拿掉，历史里还留着一份')
        return true
      } catch (e) {
        console.warn('[assistant] 旧版召回库取消跟踪失败，原样留着：', e instanceof Error ? e.message : e)
        return false
      }
    }
  }))
}
/** 窗口起来 15 秒后的后台那趟：项目表里的根 ＋ 助理目录，串行、异步，ragMemoryFor 已处理过的跳过 */
export async function legacyRecallPass(roots: string[]): Promise<void> {
  await legacyRecall().pass([...roots, assistantRoot()])
}

if (process.versions.electron) configureAssistantTurnIndexing({
  projectRoot: projectRootOf,
  now: Date.now,
  retain: async (input) => {
    // 没打开过助理的用户：普通对话不建、不写召回库（召回只有助理会读）
    if (!assistantUsed(assistantRoot())) return null
    const project = input.metadata && 'project' in input.metadata && typeof input.metadata.project === 'string' ? input.metadata.project : assistantRoot()
    return (await ragMemoryFor(project)).memory.retain(input)
  },
  // 助理自己的对话（非无痕，recall.ts 判）→ 助理那份召回库
  retainScoped: (scope, input) => retainInScope(scope, input)
})

// 记忆范围的助理这半接线（Bot 半在 projectBot/native.ts）：assistant 目录不 import projectBot，依赖在这里注入
setScopeDeps({
  owner: (id) => agentSessionOwner(id),
  incognito: (id) => agentSessionIncognito(id),
  assistantRoot,
  userData: () => app.getPath('userData'),
  // 条目向量侧表（entryVectors.ts）用的 embedder；助理与 Bot 的范围都经 storeFor 拿到它
  embedder: () => appEmbedder()
  // 记忆库的本机 git 由 scopes.ts 自己建（realGit），不在这里注入：首启准入覆盖扫描按 import 追调用链，注入的看不见
})

/** 每轮记忆注入（统一记忆第一期 Task 5；第二期 Task 6 起四路融合）：session.ts 端口（setTurnMemoryPort）的实现。助理与 Bot 两种范围都在这里接——
 *  session.ts 不 import assistant / projectBot，范围判定（主人 / 无痕 / 哪个 Bot）走 scopes.ts，Bot 的项目根由 native.ts 注入（projectPath）。
 *  范围认不出（无痕 / 成员会话）/ store 建不出来 → null（这一轮不注入）。超时（800ms）由 session.ts 那边卡，这里不管；
 *  向量路的单独超时（300ms）在 turnMemory.ts。召回库一轮只开一次（四路共用） */
export async function turnMemoryForSession(sessionId: string, text: string, meta?: { origin?: string }): Promise<{ block: string; used: MemoryUsed[] } | null> {
  const scope = scopeOfSession(sessionId)
  if (!scope) return null
  const store = storeFor(scope)
  if (!store) return null
  let opened: Promise<AssistantMemory | null> | null = null
  const recallDb = (): Promise<AssistantMemory | null> => (opened ??= (async () => {
    const dbPath = recallDbFor(scope)
    if (!dbPath) return null
    return (scope.kind === 'assistant' ? await ragMemoryFor(assistantRoot()) : await ragMemoryAt(dbPath)).memory
  })())
  const vectors = entryVectorsFor(scope)
  const conversationId = botConversationOfSession(sessionId)?.conversationId
  return composeTurnMemory(scope, text, {
    store,
    episodes: async (q, k, range) => (await recallDb())?.recall(q, k, range) ?? [],
    vector: {
      // 一轮只算一次查询向量：没随包 / 没就绪 / 超时 → null，turnMemory 退回关键词
      query: (q) => embedQuery(appEmbedder(), q, VECTOR_ROUTE_TIMEOUT_MS),
      // 只给别的路找到的候选打分（slugs / ids），不扫整张侧表 / 整个召回库（turnMemory.ts 文件头）
      entries: async (v, k, slugs) => (vectors ? vectors.search(v, k, slugs) : []),
      episodes: async (v, k, ids) => {
        const db = await recallDb()
        return db ? (await db.recallVector(v, k, { ids })).map((r) => ({ ...r })) : []
      }
    },
    timeline: async (since, until, k) => (await recallDb())?.episodesBetween(since, until, k) ?? [],
    pathEpisodes: async (paths, k) => (await recallDb())?.episodesWithPaths(paths, k) ?? [],
    projectRoot: projectRootFor(scope),
    hint: nudgeHintLines(text, meta?.origin),
    ...(conversationId ? { conversationId } : {})
  })
}
setTurnMemoryPort(turnMemoryForSession)

/** 助理自己那份记忆（懒创建并初始化；目录建不出来返回 null，工具会如实告诉模型，不抛错）。按范围取见 scopes.ts 的 storeFor */
export function getMemoryStore(): MemoryStore | null {
  return storeFor({ kind: 'assistant' })
}

/** 读过外部内容（网页 / 插件返回）的助理对话。有存档名的按存档名落盘（跨进程 / 跨重启，设计 M8），没有的退回按会话 id 的内存标记；
 *  写进去的记忆一律进待审。落盘文件在 userData（不进助理目录的记忆 git）。 */
let externalFlags: ExternalFlags | null = null
const flagsFile = (): ExternalFlags => (externalFlags ??= createExternalFlags({ file: path.join(app.getPath('userData'), 'assistant-external.json') }))
const externalTracker = createExternalTracker({
  flags: flagsFile,
  // 助理按 asst- 存档名；项目 Bot 按 bot:<项目>:<Bot>:<对话>（scopes.ts）——Codex 每轮换进程、Claude 回收重起、heirOf 交接都不丢标记
  chatKeyOf: (id) => agentSessionChatKey(id) ?? botChatKeyOfSession(id)
})
export function markExternalSession(sessionId: string): void { externalTracker.mark(sessionId) }
export function forgetExternalSession(sessionId: string): void { externalTracker.forget(sessionId) }
/** 删对话时清掉它在 assistant-external.json 里的键：助理按 asst- 存档名，Bot 按 botChatKey（scopes.ts）。
 *  今天接在 agentHistory:forget（聊天记录随节点删）；Bot 对话目前没有删除入口，将来有了照这个键调 */
export function forgetExternalChat(chatKey: string): void { externalTracker.forgetChat(chatKey) }
/** 这段对话（按存档名 / botChatKey）读过外部内容吗：Bot 合回主线后的记忆提取（projectBot/mergeMemory.ts）不在任何会话里，只认得对话键 */
export function isExternalChat(chatKey: string): boolean { try { return flagsFile().has(chatKey) } catch { return true } }

let chatCodes: ChatCodes | null = null
/** 对话短码表：userData/assistant-chats.json，按助理对话存档名分桶（不放助理目录：那是记忆的 git 仓库） */
export function getChatCodes(): ChatCodes {
  return (chatCodes ??= createChatCodes({ file: path.join(app.getPath('userData'), 'assistant-chats.json') }))
}
/** 助理发出去的每一条用户消息（start 与 enqueue 两个出口）都经这里：先让用户的新消息取消挂着的代发卡，
 *  再在原文末尾拼点名块与「上次代发结果」块（模型伪造不了：块只在主进程拼，剥离只认带同一随机串的末尾块）。key 缺 = 原样返回 */
function composeForKey(key: string | undefined, message: string, mentions: unknown): string {
  const handle = key ? getChatCodes().forChat(key) : null
  if (key) getSendService().onUserMessage(key)
  const results = key && handle ? getSendService().resultBlock(key, handle.nonce()) : ''
  return composeMentionMessage(message, mentions, { codes: handle }) + results
}
/** 助理会话发出去的原文末尾拼点名块。找不到会话 / 不是助理 / 没有对话存档名 = 原样返回 */
export function composeAssistantMessage(sessionId: string | undefined, message: string, mentions: unknown): string {
  if (!sessionId || agentSessionOwner(sessionId) !== 'assistant') return message
  return composeForKey(agentSessionChatKey(sessionId), message, mentions)
}
/** `agentChat:start` 起助理会话时的同一件事（那时会话还不在表里，用启动参数里的存档名） */
export function composeAssistantStartMessage(chatKey: string | undefined, message: string, mentions: unknown): string {
  return composeForKey(chatKey, message, mentions)
}

/** `agentChat:start` 收到 owner:'assistant' 时（覆盖规则在 startParams.ts），用主进程自己算的东西**覆盖**渲染层传来的：
 *  工作目录（固定助理目录）、权限边界、系统提示（规则 + 记忆索引）、插件 / 团队 / 定时身份一律清掉。
 *  渲染层只许决定「要不要无痕」这一个开关。记忆库起不来就拒绝开这个会话，而不是退化成一个没有边界的普通会话。 */
export function assistantStartParams(raw: StartParamsChecked): { ok: true; p: StartParamsChecked } | { ok: false; error: string } {
  const store = getMemoryStore()
  if (!store) return { ok: false, error: '助理记忆库还没准备好（目录无法创建或读取），暂时不能开助理对话。' } // i18n-allow: 回给界面的错误，B4 起改走词典
  return { ok: true, p: applyAssistantOverrides(raw, { root: assistantRoot(), index: store.readIndex(), teamBlock: teamSpacesBlock(teamStateForAssistant()) }) }
}

export async function callMemoryToolFromBridge(name: string, args: unknown, ctx: MemoryToolCtx): Promise<ToolResult> {
  const r = callMemoryTool(name, args, ctx, {
    // 按会话主人路由（scopes.ts）：助理（非无痕）→ 助理的库；项目 Bot → 它自己那份。无痕助理 / 普通对话 → null，tools.ts 拒；
    // 无痕的清单里已经摘掉了 memory_*，这是主进程这一侧的第二道
    scope: scopeOfSession,
    store: storeFor,
    isExternalSession: (id) => externalTracker.isExternal(id),
    // Bot 这一轮是成员交付进来的：按这一轮实际由谁触发判（session.ts 的 botDeliveryTurn：turnOrigin 'team' 或正在处理交付那一箱；
    // 续接轮的 turnOrigin 取进程首个非 desk 来源，单看它会把交付轮读成 host），记的进待审（裁定 R12）
    deliveryTurn: (id) => !!id && botDeliveryTurn(id),
    sessionSource: (id) => (id ? `${agentSessionCli(id) ?? 'agent'}:${id}` : 'assistant')
  })
  // 模型写了候选 / 提交了忘记请求：让打开着的记忆页刷新（读类工具不广播）
  if (!r.isError && (name === 'memory_note' || name === 'memory_forget')) broadcastChanged?.()
  return r
}

/** assistant_save_file（v2 D17A）。无痕的助理会话也能存：文件不是记忆。先确保记忆库初始化过——它负责让 .gitignore 有 files/，产出文件才不进记忆的 git */
export async function callFileToolFromBridge(name: string, args: unknown, ctx: FileToolCtx): Promise<ToolResult> {
  getMemoryStore()
  const result = callFileTool(name, args, ctx, { root: assistantRoot, now: () => Date.now(), isAssistantSession: (id) => agentSessionOwner(id) === 'assistant' })
  try {
    const payload = JSON.parse(result.content[0]?.text ?? '{}') as Record<string, unknown>
    if (payload.ok === true && typeof payload.path === 'string' && typeof payload.name === 'string') {
      const id = path.relative(filesRoot(assistantRoot()), payload.path).split(path.sep).join('/')
      recordAssistantArtifact(assistantRoot(), { id, name: payload.name, ...(typeof payload.summary === 'string' ? { summary: payload.summary } : {}) })
    }
  } catch { /* 文件卡已经保存成功；索引失败不反向改写工具结果 */ }
  return result
}

/** 记忆页刷新的广播钩子（ipc.ts 注册时挂上；这里不直接 import ipc.ts，免得 service ↔ ipc 循环依赖） */
let broadcastChanged: (() => void) | null = null
export function setBroadcastChanged(fn: () => void): void { broadcastChanged = fn }

/** 助理读画布工具的主进程接线：身份只认租约解析出的 ctx；渲染层数据走 phone 查询通道（只有主进程发得起，外部够不着） */
export async function callChatToolFromBridge(name: string, args: unknown, ctx: { agentSessionId?: string; teamRole?: string }): Promise<ToolResult> {
  const ask = async (action: string, payload: unknown): Promise<unknown> => (await import('../phone/server.ts')).queryRenderer(action, payload)
  const deps: ChatToolDeps = {
    isAssistantSession: (id) => agentSessionOwner(id) === 'assistant',
    chatKeyOf: agentSessionChatKey,
    codes: getChatCodes,
    queryChats: async () => (await ask('assistantChats', {})) as CatalogResult,
    queryProject: async (projectId) => (await ask('assistantProject', { projectId })) as { board: string; todos: { frame?: string; title: string }[] } | null,
    queryFiles: async () => listAssistantFiles(assistantRoot()),
    open: async ({ kind, id }) => {
      const routed = kind === 'file' ? openableAssistantFileId(assistantRoot(), id) : id
      if (!routed) return { ok: false, error: '文件不存在或类型不可打开。' }
      return await ask('assistantOpen', { kind, id: routed }) as { ok: boolean; error?: string }
    },
    recall: async (raw, current) => {
      const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
      const projectId = typeof input.project === 'string' && input.project ? input.project : undefined
      const project = projectId ? current.projects.find((p) => p.id === projectId)?.path ?? current.chats.find((c) => c.projectId === projectId)?.projectPath : assistantRoot()
      if (projectId && !project) throw new Error('找不到这个项目的工作树根，请先刷新画布概览。')
      const { memory } = await ragMemoryFor(project ?? assistantRoot())
      return assistantRecall({ ...input, ...(projectId ? { project } : {}) }, { memory, current, now: Date.now })
    },
    scheduleCounts: async (sessionId) => {
      const r = await callScheduleToolFromBridge('schedule_list', {}, { agentSessionId: sessionId, teamRole: undefined, project: undefined })
      const tasks = (JSON.parse(r.content[0]?.text ?? '{}') as { tasks?: { state?: string }[] }).tasks ?? []
      const out: Record<string, number> = { draft: 0, active: 0, paused: 0, stopped: 0 }
      for (const t of tasks) if (t.state && t.state in out) out[t.state]++
      return out
    },
    markExternal: markExternalSession,
    now: Date.now,
    readTurns: async (chat) => {
      const { mergedFor } = await import('../phone/mergedTurns.ts')
      return mergedFor(chat.sessionId ?? '', chat.historyKey ?? '').m.turns
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    send: { request: (args, ctx) => getSendService().request(args, ctx) },
    teamState: teamStateForAssistant
  }
  return callChatTool(name, args, ctx, deps)
}


// ─── 代发（第 3 份）：助理调 assistant_chat_send 摆确认卡，用户点发送才发 ───
let broadcastSendCards: (() => void) | null = null
export function setBroadcastSendCards(fn: () => void): void { broadcastSendCards = fn }
const askRenderer = async (action: string, payload: unknown): Promise<unknown> => (await import('../phone/server.ts')).queryRenderer(action, payload)

let sendSvc: SendService | null = null
export function getSendService(): SendService {
  return (sendSvc ??= createSendService({
    chatKeyOf: agentSessionChatKey,
    isAssistantSession: (id) => agentSessionOwner(id) === 'assistant' && !agentSessionIncognito(id),
    codes: getChatCodes,
    queryChats: async () => (await askRenderer('assistantChats', {})) as CatalogResult,
    queryTarget: async (nodeId) => (await askRenderer('assistantTarget', { nodeId })) as never,
    liveFacts: assistantLiveFacts,
    cliAvailable: async (cli) => (await askRenderer('assistantCliAvailable', { cli })) === true,
    enqueue: (sid, text, settle) => { const r = enqueueAssistant(sid, text, settle); return r.ok ? { ok: true, released: !!r.released } : { ok: false, error: r.detail ?? r.error } },
    resume: async (i) => (await askRenderer('assistantResumeChat', { nodeId: i.nodeId, cli: i.cli, ...(i.resumeId ? { resumeId: i.resumeId } : {}), message: buildSendText(i.text) })) as never,
    noteFirst: noteExternalFirstMessage,
    audit: (e) => appendSendAudit(path.join(app.getPath('userData'), 'assistant-send-audit.jsonl'), e),
    announce: (card) => void notifyAwaitingCard(card),
    changed: () => broadcastSendCards?.(),
    now: Date.now,
    id: () => 'sc' + randomBytes(5).toString('hex')
  }))
}
/** 面板开着时卡就画在对话里，不用打扰；面板关着（或读不出）才弹系统通知，点击回到窗口并让渲染层定位到那张卡 */
async function notifyAwaitingCard(card: SendCardView): Promise<void> {
  try {
    if ((await askRenderer('assistantPanelOpen', {}).catch(() => false)) === true) return
    const { Notification, BrowserWindow } = await import('electron')
    if (!Notification.isSupported()) return
    const n = new Notification({ title: tm('errCore.assistant.sendCardAwaitingTitle'), body: tm('errCore.assistant.sendCardAwaitingBody', { name: card.name }) })
    n.on('click', () => {
      const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed())
      if (w) { w.show(); w.focus(); w.webContents.send('assistant:openSendCard', card.id) }
    })
    n.show()
  } catch { /* 通知失败不拦代发：卡还在面板里 */ }
}
