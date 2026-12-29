// 记忆范围：个人助理一份；每个 项目 × Bot 各一份。写入者都是 store.ts 的同一个 createMemoryStore。
// 零 electron；assistant 不许 import projectBot —— 会话主人 / 无痕 / Bot key / Bot 分区目录由接线处注入（setScopeDeps）：
//   service.ts 接助理这半（owner / incognito / assistantRoot / userData），projectBot/native.ts 接 Bot 这半（botKey / partition）。
//   记忆库的本机 git 不注入、就在这里建（realGit）：首启准入覆盖扫描（firstRunAdmissionCoverage.test.ts）只按 import 追调用链，
//   按引用注入的 deps.git(...) 它看不见，会把 assistant:* 这些「会跑本机 git」的通道当成不起子进程。测试照样可以用 deps.git 换替身。
import fs from 'node:fs'
import path from 'node:path'
import { createMemoryStore, type MemoryStore } from './store.ts'
import { recallDbPath } from './recallPath.ts'
import { NO_GIT_REPO, createGitRepo, resolveGit } from './gitRepo.ts'
import { PROBE_ENV } from '../probeEnv.ts'
import { createEntryVectors, type EntryVectors } from './entryVectors.ts'
import type { Embedder } from '../memoryEmbed/embedder.ts'

type GitRepo = ReturnType<typeof createGitRepo>

import type { MemoryScope } from '../../shared/assistantMemory.ts'
export type { MemoryScope }

export interface ScopeDeps {
  owner(id: string): 'team' | 'schedule' | 'assistant' | 'bot' | undefined
  incognito(id: string): boolean
  /** 会话 → 哪个 Bot 的哪段对话（native.ts 接 botSessionConversation，带 conversationId） */
  botKey(id: string): { projectId: string; botId: string; conversationId?: string } | undefined
  /** Bot 的私有数据目录；认不出（项目不在 / Bot 不存在）时抛错或返回空串 */
  partition(k: { projectId: string; botId: string }): string
  assistantRoot(): string
  userData(): string
  /** 只给测试换替身；不给就用 realGit（真机就是这条） */
  git?(root: string): GitRepo
  /** 项目 id → 项目根目录（Bot 的条目出处是项目内相对路径，每轮注入前按它核对，turnMemory.ts）。认不出 → undefined */
  projectPath(projectId: string): string | undefined
  /** 测试注入时钟；默认 Date.now */
  now(): number
  /** 某个范围的库第一次建好（进缓存）后调一次。Bot 半用它把旧版经验（<分区>/memory.json）迁进来：
   *  不然只开右挂「记忆」页、还没聊过的 Bot，旧候选永远不会出现在待审里（那是它们唯一的审核入口）。出错只记日志 */
  opened?(scope: MemoryScope, store: MemoryStore): void
  /** 记忆向量的 embedder（service.ts 接 memoryEmbed/host.ts 的 appEmbedder）。不给 / 给 null → 条目没有向量侧表，召回只走关键词 */
  embedder?(): Embedder | null
}

let deps: Partial<ScopeDeps> = {}
const stores = new Map<string, MemoryStore>()
/** 每个范围条目的向量侧表（`<store 根>/.vectors.json`）；syncing = 有一趟对齐在跑 */
const vectors = new Map<string, { v: EntryVectors; syncing: boolean }>()
/** 初始化失败的范围 → 失败时刻。冷却期内不再探 git / init / 打日志；过了冷却再试一次（目录修好后能恢复） */
const failedAt = new Map<string, number>()
export const SCOPE_RETRY_MS = 30_000

/** 分两次接也行（助理半、Bot 半各接各的），后接的覆盖同名项 */
export function setScopeDeps(d: Partial<ScopeDeps>): void { deps = { ...deps, ...d } }
export function resetScopesForTest(): void { deps = {}; stores.clear(); vectors.clear(); failedAt.clear() }

export function scopeKey(scope: MemoryScope): string {
  return scope.kind === 'assistant' ? 'assistant' : `bot:${encodeURIComponent(scope.projectId)}:${encodeURIComponent(scope.botId)}`
}

/** 会话该读写哪份记忆：助理（非无痕）→ 助理；Bot 对话 → 它自己的；成员 / 普通对话 / 无痕 / 认不出 → null */
export function scopeOfSession(id: string | undefined): MemoryScope | null {
  if (!id || !deps.owner) return null
  const owner = deps.owner(id)
  if (owner === 'assistant') return deps.incognito?.(id) ? null : { kind: 'assistant' }
  if (owner === 'bot') {
    const k = deps.botKey?.(id)
    return k ? { kind: 'bot', projectId: k.projectId, botId: k.botId } : null
  }
  return null
}

export function botConversationOfSession(id: string | undefined): { projectId: string; botId: string; conversationId: string } | undefined {
  if (!id || deps.owner?.(id) !== 'bot') return undefined
  const k = deps.botKey?.(id)
  return k && typeof k.conversationId === 'string' && k.conversationId ? { projectId: k.projectId, botId: k.botId, conversationId: k.conversationId } : undefined
}
/** Bot 对话的持久「存档名」：`bot:<项目>:<Bot>:<对话>`。「读过外部内容」标记按它落盘（externalFlags.ts，同助理的 asst- 存档名）——
 *  Bot 会话没有 assistantChatKey，按会话 id 记的话 Codex 每轮换进程、Claude 回收重起、heirOf 交接都会把标记丢掉 */
export function botChatKeyOfSession(id: string | undefined): string | undefined {
  const k = botConversationOfSession(id)
  return k ? botChatKey(k) : undefined
}
/** 同上，直接按 项目 / Bot / 对话 拼（删 Bot 对话时清外部内容标记用，service.ts 的 forgetExternalChat） */
export function botChatKey(k: { projectId: string; botId: string; conversationId: string }): string {
  return `bot:${encodeURIComponent(k.projectId)}:${encodeURIComponent(k.botId)}:${encodeURIComponent(k.conversationId)}`
}

/** 记忆库的本机 git：找可用的 git（PROBE_ENV 的 PATH；macOS 不盲调 /usr/bin/git 垫片，见 resolveGit），找不到退回 NO_GIT_REPO（照常工作、没有版本历史） */
function realGit(root: string): GitRepo {
  const g = resolveGit({ PATH: PROBE_ENV.PATH, platform: process.platform, exists: (f) => fs.existsSync(f) })
  if (!g) console.warn('[assistant] 没找到可用的 git：记忆库照常工作，只是没有版本历史')
  return g ? createGitRepo(root, g) : NO_GIT_REPO
}

/** 本机有 git、但 init / 提交抛错（目录权限、仓库损坏、锁一直占着…）：这个库退回不带 git（同 NO_GIT_REPO），记忆照常读写、只是没有版本历史。
 *  日志只打一次；之后不再碰那个坏掉的 git。「彻底忘记」（purge）照旧交给原来的 git、出错照样抛：抹不掉历史必须让用户知道，不能静默当成功 */
function degradeOnFailure(key: string, inner: GitRepo): GitRepo {
  let broken = !inner.available
  return {
    get available() { return !broken },
    commit(message) {
      if (broken) return
      try { inner.commit(message) } catch (e) {
        broken = true
        console.warn('[memory] 记忆库的本机 git 出错，这个库改为不带版本历史继续工作：', key, e instanceof Error ? e.message : e)
      }
    },
    purge: (rels) => inner.purge(rels),
    untrack: (rels, message) => { if (!broken) inner.untrack(rels, message) }
  }
}

function rootOf(scope: MemoryScope): string | null {
  if (scope.kind === 'assistant') return deps.assistantRoot?.() ?? null
  const part = deps.partition?.({ projectId: scope.projectId, botId: scope.botId })
  return part ? path.join(part, 'memory') : null
}

/** 按范围懒创建并缓存。接线没好（rootOf 解析不出目录）/ 目录解析不了 / 建不出来 → null（不抛）。
 *  真正尝试过且失败的，冷却 SCOPE_RETRY_MS 内直接 null（不重复探测、不重复打日志），之后允许再试 */
export function storeFor(scope: MemoryScope): MemoryStore | null {
  const key = scopeKey(scope)
  const hit = stores.get(key)
  if (hit) return hit
  const now = (deps.now ?? Date.now)()
  const last = failedAt.get(key)
  if (last !== undefined && now - last < SCOPE_RETRY_MS) return null
  try {
    // root = store 的根（store 自己在下面放 memory/ 与 journal/）：助理 = 助理目录；Bot = <分区>/memory（按任务书）
    const root = rootOf(scope)
    if (!root) return null
    const vec = { v: createEntryVectors({ root, embedder: deps.embedder?.() ?? null }), syncing: false }
    const s = createMemoryStore({
      root,
      now: () => Date.now(),
      newId: () => Math.random().toString(36).slice(2, 10).padEnd(8, '0'),
      git: degradeOnFailure(key, deps.git ? deps.git(root) : realGit(root)),
      onEntryChange: (c) => { void (c.kind === 'upsert' ? vec.v.upsert(c.entry) : vec.v.remove(c.slug)) }
    })
    s.init()
    stores.set(key, s)
    vectors.set(key, vec)
    resyncVectors(s, vec) // 旧条目（第一期写的、没向量）后台补算
    failedAt.delete(key)
    try { deps.opened?.(scope, s) } catch (e) { console.error('[memory] 打开后的处理出错：', key, e instanceof Error ? e.message : e) }
    return s
  } catch (e) {
    failedAt.set(key, now)
    console.error('[memory] 记忆库初始化失败：', key, e instanceof Error ? e.message : e)
    return null
  }
}

/** 后台把侧表对齐到当前全部条目（不 await、不抛）。embedder 没就绪 → 先停着，下次 entryVectorsFor 再续。
 *  侧表说不用对（needsSync：补齐过且之后没有算不成的 upsert，或模型没随包 / 已失败）就连条目都不扫——entryVectorsFor 每轮都调 */
function resyncVectors(s: MemoryStore, vec: { v: EntryVectors; syncing: boolean }): void {
  if (vec.syncing || !vec.v.needsSync()) return
  vec.syncing = true
  setTimeout(() => {
    let list: { slug: string; title: string; body: string }[]
    try { list = s.listEntries().map(({ entry }) => entry) } catch { vec.syncing = false; return }
    void vec.v.sync(list).catch(() => {}).finally(() => { vec.syncing = false })
  }, 0).unref?.()
}

/** 这个范围条目的向量侧表（召回融合的向量路用，统一记忆第二期）。store 建不出来 → null；没有 embedder → 空操作的侧表（search 恒空）。
 *  上次补算没补齐（embedder 那时没就绪）的，这里顺手再续一趟 */
export function entryVectorsFor(scope: MemoryScope): EntryVectors | null {
  const s = storeFor(scope)
  const vec = s ? vectors.get(scopeKey(scope)) : undefined
  if (!s || !vec) return null
  resyncVectors(s, vec)
  return vec.v
}

/** 界面经 IPC 指定的范围是不是真的：助理恒真；Bot 要分区解析得出来（projectPartition 对不存在的项目 / Bot 抛错）。接线没好 → false */
export function scopeExists(scope: MemoryScope): boolean {
  if (scope.kind === 'assistant') return true
  try { return !!deps.partition?.({ projectId: scope.projectId, botId: scope.botId }) } catch { return false }
}

/** 核对出处用的项目根：Bot → 它所在项目的目录；助理没有固定项目 → undefined（不核对路径） */
export function projectRootFor(scope: MemoryScope): string | undefined {
  if (scope.kind !== 'bot') return undefined
  try { return deps.projectPath?.(scope.projectId) || undefined } catch { return undefined }
}

/** 召回库（Mnemopi）文件：助理沿用 recallPath（与 service.ts 的 resolveRecallDbPath 同一份解析：realpath，失败按原路径）；
 *  Bot 在自己分区下。接线没好 / 分区解析不了 → null（与 storeFor 一致） */
export function recallDbFor(scope: MemoryScope): string | null {
  try {
    if (scope.kind === 'assistant') {
      if (!deps.userData || !deps.assistantRoot) return null
      const root = deps.assistantRoot()
      let real = root
      try { real = fs.realpathSync(root) } catch { /* 同 resolveRecallDbPath：失败按原路径 */ }
      return recallDbPath(deps.userData(), root, () => real)
    }
    const part = deps.partition?.({ projectId: scope.projectId, botId: scope.botId })
    return part ? path.join(part, 'recall.sqlite') : null
  } catch {
    return null
  }
}
