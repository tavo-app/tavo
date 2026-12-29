import {registerChatImages,migrateHistoryImages} from '../chatImages/chatImages'
// AI 对话的聊天记录落盘：下次打开这个节点，直接看到上次聊到哪。
//
// **为什么不复用 CLI 自己的 transcript**：Claude Code 确实把完整记录写在
// ~/.claude/projects/<cwd>/<sessionId>.jsonl（session.ts 里有现成的解析器），
// 但那条路只覆盖 Claude —— Codex 的格式与落点都不同，而 agentChat 是 CLI 无关的。
// 这里存的是**归约之后的 ChatView.turns**，两个 CLI 走同一条路，
// 也不会被上游改内部格式弄坏。
//
// 按 **画布节点 id**（`cnode-…`）存，不是 sessionId 也不是 leafId：
// · sessionId 每次 start 都会变（`ac-${nextId++}`）
// · **leafId 也会变** —— `uid()` 带随机段，而 persist 落盘时 `delete copy.leafId`。
//   这里原本写着「leafId 随 canvas.json 落盘、跨重启稳定」，那句是错的，
//   后果是重启后每个节点都读不到自己的历史（2026-08-20 实测）。
// 画布节点 id 随 canvas.json 一起落盘，重启后原样回来，
// 正好对应用户心里的「这个对话框」。
//
// 裁剪在渲染层做（features/agentChat/history.ts），这里只负责存取与容量。

import type { PublicPersonalRoleHistory } from '../../shared/roleSessionSnapshot.ts'
import { personalRoleLoadMetadata, personalRoleReadFailure, archiveWriter, forgetPendingPersonalRoleSnapshot } from './agentHistoryRole.ts'
import { guardedHandle } from '../ipcGuard'
import { getAttachmentService } from '../attachments/runtime.ts'
import { app, BrowserWindow } from 'electron'
import fs from 'fs'
import path from 'path'
import { safeHistoryKey } from './agentHistoryKey'
import { writeHistorySnapshot } from './agentHistoryStorage'
import { ACCOUNT_ID_RE } from '../../shared/accounts.ts'
import { archiveWindow, readArchiveTail, setArchivePinned, setArchiveSummaryNodes } from './agentHistoryArchive'
import { HISTORY_WINDOW } from '../../shared/historyArchive.ts'
import type { SummaryNode } from '../../shared/summaryNodes.ts'
import type { AgentRuns } from '../../shared/agentRuns.ts'
import { createStatCache } from '../statCache'
import { applyRosterChange, onRosterChange, rosterFileOf } from '../teamRosterStore'
import { parseRosterOp } from '../../shared/teamRoster'
import { notePendingApproved } from '../teamTriggers.ts'
import { heirOf } from '../agentChat/botCrew.ts'
import { findingsBytes } from '../agentChat/readOnlyFindings.ts'
import { createHistoryListWorker } from './archiveWorkerHost.ts'
import { createHistoryLister, type ListWorker } from './historyLister.ts'
import { createSummaryReader } from './historySummaryReader.ts'
import { type HistorySummary } from '../../shared/historyCatalog'

// 历史由用户管理；不可按数量静默淘汰。
const dir = (): string => path.join(app.getPath('userData'), 'agent-history')
/** 列表 / 搜索在线程里查（historyLister.ts；模块级：IPC 与手机助理 `asstChats` 同一个线程、同一份缓存，不各读一遍盘） */
const listInWorker = createHistoryLister({ createWorker: () => createHistoryListWorker({}) as unknown as ListWorker })
/** 某个目录下的历史对话元信息（不带正文）。手机的助理对话列表用（phone/asstChat.ts 注入） */
export function listAgentHistory(cwd: string, query = ''): Promise<HistorySummary[]> {
  return cwd ? listInWorker(dir(), cwd, query) : Promise.resolve([])
}

function fileOf(leafId: string): string | null {
  const key = safeHistoryKey(leafId)
  return key ? path.join(dir(), `${key}.json`) : null
}

/** 一批 agent 的产出状态：每个 role 的 `.plans/<role>/findings.md` 在不在、多大。
 *
 *  放在这个文件里是因为它跟聊天记录一样，是「主进程代渲染层看一眼磁盘」——
 *  渲染层没有 fs，而 `fs:readTextFile` 会把整份文件读出来，这里只要 size。
 *
 *  **不做路径拼接以外的任何解释**：role 是 kebab-case（batchSpec 校验过），
 *  projectPath 来自 Frame 的项目配置，两者都不是用户现填的。 */
/** 团队花名册的落点。**在项目目录里，跟 .plans/<role>/ 的产出放一起** ——
 *  它属于这个项目的工作记录，跟着项目走（换机器、开另一个副本都还在），
 *  不该藏进 userData。 */
const rosterFile = rosterFileOf

/** 手机读这个节点落盘的对话（最近 n 轮 + 写盘时刻）。没有 / 读坏了 = null，**绝不抛**。
 *  手机在对话忙时每 900ms 拉一次，而这份文件可能好几 MB（每轮带工具详情）——
 *  按 mtime + size 缓存，文件没变就不重新解析。
 *  缓存规矩同下面的 turnsCache（P1a 终审遗留，2026-10-23）：最多 2 份、60 秒没用就放掉——原来是 Map，最多留 33 份、命中不续期、永不过期 */
const phoneCache = createStatCache<{ turns: unknown[]; savedAt: number }>({ max: 2, idleMs: 60_000 })
export function readHistoryForPhone(key: string, n = 40): { turns: unknown[]; savedAt: number } | null {
  const f = fileOf(key)
  if (!f) return null
  try {
    const st = fs.statSync(f)
    const hit = phoneCache.get(f, st)
    if (hit) return hit
    const got = readArchiveTail(f, n), raw = got.raw
    const win = archiveWindow(raw, n, got)
    const value = { turns: win.turns as unknown[], savedAt: typeof raw.savedAt === 'number' ? raw.savedAt : st.mtimeMs }
    phoneCache.set(f, st, value)
    return value
  } catch {
    return null
  }
}

/** 手机列表 / 动态上每段对话的「最新摘要」（看板待办 2026-11-19）：一批存档名 → 摘要（没有存档 / 没有可显示的不在结果里）。
 *  口径与成本控制见 historySummaryReader.ts：按文件 stat 缓存算好的那句话，冷读有时间预算，**不是**每次都解析整份存档 */
export const readSummariesForPhone = createSummaryReader({ fileOf })

/** 手机对话同源（2026-10-22）：存档里最近 n 轮的**完整**轮次（带 execs / cards / outputs），给 phone/chatView.ts 当冷前缀。没有 / 读坏了 = null。
 *  缓存照 agentHistoryArchive.ts 那份的规矩（终审 F3）：400 轮带全部 Edit / Write 详情，一份就能好几 MB——最多留 2 份、60 秒没用就放掉，
 *  弱机器上不能常驻（原来最多留 17 份、留到应用退出） */
const turnsCache = createStatCache<unknown[]>({ max: 2, idleMs: 60_000 })
export function readHistoryTurnsForPhone(key: string, n = 400): unknown[] | null {
  const f = fileOf(key)
  if (!f) return null
  try {
    const st = fs.statSync(f)
    const hit = turnsCache.get(f, st)
    if (hit) return hit
    const turns = archiveWindow(readArchiveTail(f, n).raw, n).turns as unknown[]
    turnsCache.set(f, st, turns)
    return turns
  } catch {
    return null
  }
}

export function registerTeamRoster(): void {
  guardedHandle('team:roster', (_e, projectPath: unknown): string | null => {
    if (typeof projectPath !== 'string' || !projectPath) return null
    try {
      return fs.readFileSync(rosterFile(projectPath), 'utf8')
    } catch {
      return null // 没派过活 / 读不到 —— 解析那侧会退化成空花名册
    }
  })

  // 渲染层只送「改什么」，读改写在主进程按项目串行做（teamRosterStore.ts 文件头）。
  // 原来的 team:rosterSave（整份写回）已去掉：派活与换手各自整份写回会互相覆盖
  guardedHandle('team:rosterApply', async (_e, projectPath: unknown, rawOp: unknown): Promise<void> => {
    if (typeof projectPath !== 'string' || !projectPath) return
    const op = parseRosterOp(rawOp)
    if (!op) return
    // 确认卡开着时项目 Bot 换了会话：报上来的上级还是旧号，这一批要记在接手的那个名下（agentChat/botCrew.ts）
    if (op.kind === 'addBatch' && op.batch.parentId) op.batch.parentId = heirOf(op.batch.parentId)
    // addBatch 只在 team_spawn 过了确认卡（或宿主闸门自动放行）、这一批真起来之后才送：此刻记下等待中成员的指纹，
    // after 触发时只认它，不认花名册文件里写的（文件谁都能改，见 teamTriggers.ts 文件头）。先记再落盘：记录与文件无关
    if (op.kind === 'addBatch') notePendingApproved(projectPath, op.batch)
    // 记不下来不该让派活失败 —— 这是记录不是前提（失败在 store 里吞掉并记日志）
    await applyRosterChange(projectPath, op)
  })

  onRosterChange(() => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('team:rosterChanged')
  })
}

export function registerTeamFindings(): void {
  guardedHandle(
    'team:findings',
    (_e, projectPath: unknown, roles: unknown): Record<string, number | null> => {
      const out: Record<string, number | null> = {}
      if (typeof projectPath !== 'string' || !Array.isArray(roles)) return out
      for (const r of roles) {
        if (typeof r !== 'string' || !/^[a-z0-9-]+$/.test(r)) continue
        // 文件不存在返回 null —— 跟 0 字节是两回事，见 teamFindings.ts。宿主代存时加的文件头不计入大小
        out[r] = findingsBytes(path.join(projectPath, '.plans', r, 'findings.md'))
      }
      return out
    }
  )
}

export function registerAgentHistory(): void {
  registerChatImages()
  guardedHandle(
    'agentHistory:load',
    async (_e, leafId: unknown, resumeHint?: unknown): Promise<PublicPersonalRoleHistory & { turns: unknown[]; resumeId: string | null; resumeCli: string | null; accountId?: string | null; model?: string | null; total?: number; startedAt?: number | null; summaryNodes?: SummaryNode[]; agentRuns?: AgentRuns }> => {
      const empty = { turns: [], resumeId: null, resumeCli: null }
      const f = typeof leafId === 'string' ? fileOf(leafId) : null
      if (!f) return empty
      await archiveWriter.settled(f) // 刚发出的保存先写完，读到的才是最新的
      const hint = typeof resumeHint === 'string' && resumeHint.length<=2048 ? resumeHint : undefined
      try {
        // 2026-09-14 完整归档：磁盘全量、界面只回最近一窗（HISTORY_WINDOW）；旧档补序号。
        // resumeId：写这份记录时 CLI 那边的会话 id。**读回来必须跟当前 pane.resumeId 比一次** ——
        // 对不上就说明模型接不回这段上下文了，界面得说清楚，见 AgentChatView。
        // Atomic migration: preserve the old archive if any write fails.
        // 平时只走一遍、只留最后一窗（2026-12-22：整份解析 80MB 的档，主进程要涨几百 MB）；有内联图片的老档才整份读进来迁移。
        // 迁移写成了就用迁移后的那份出窗口，没写成就用原样 —— 与原来「写完再从盘上读」的结果一致。
        const got=readArchiveTail(f,HISTORY_WINDOW)
        const raw=got.inline?JSON.parse(fs.readFileSync(f,'utf8')):got.raw
        if (!raw || !Array.isArray(raw.turns)) return { ...empty, hasPersonalRoleSnapshot:true, personalRoleRestoreBlocked:true }
        let current=raw
        if(got.inline){
          const migrated=migrateHistoryImages(raw.turns,true)
          if(JSON.stringify(migrated)!==JSON.stringify(raw.turns)){
            try{if(writeHistorySnapshot(f,{...raw,turns:migrated}))current={...raw,turns:migrated}}catch{/* old bytes remain */}
          }
        }
        const win = archiveWindow(current,HISTORY_WINDOW,got)
        win.turns=migrateHistoryImages(win.turns) as typeof win.turns
        return { ...await personalRoleLoadMetadata(current,leafId as string,hint), turns: win.turns, resumeId: win.resumeId, resumeCli: win.resumeCli, accountId: win.accountId, model: win.model, total: win.total, startedAt: win.startedAt, summaryNodes: win.summaryNodes, ...(win.agentRuns ? { agentRuns: win.agentRuns } : {}), ...(win.crew ? { crew: true as const } : {}) }
      } catch (err) {
        // ENOENT 是新对话；旧档损坏不能静默降级成不受原设置约束的新会话。
        return { ...empty, ...personalRoleReadFailure(leafId as string,err,hint) }
      }
    }
  )

  // 2026-09-14：完整归档后文件会变大，列表/搜索走 mtime 缓存（historyListCache.ts），没变的文件不重读；2026-12-22 起在线程里做。
  guardedHandle('agentHistory:list', (_e, cwd: unknown, query: unknown): Promise<HistorySummary[]> => {
    if (typeof cwd !== 'string' || !cwd) return Promise.resolve([])
    return listAgentHistory(cwd, typeof query === 'string' ? query.slice(0, 500) : '')
  })

  // 返回**真的写成了没有**。调用方里至少有一条路（adoptOrphan）要靠它决定
  // 敢不敢删掉旧的那一份 —— 先删后存、而存又失败了的话，那段对话就永久没了。
  guardedHandle('agentHistory:save', (_e, leafId: unknown, turns: unknown, resumeId: unknown, cwd: unknown, resumeCli: unknown, moduleId: unknown, accountId?: unknown, model?: unknown): Promise<boolean> | boolean => {
    // turns 是 JSON 原文（preload 转的）：主进程不展开，直接交给存档线程
    if (typeof leafId !== 'string' || typeof turns !== 'string') return false
    try {
      // 2026-09-14 完整归档：渲染层送来的是窗口，主进程按 seq 并回全量（agentHistoryArchive.ts）。
      // 签发者和 id 一起存：历史文件是老对话「接上上次」的入口，缺了签发者又得回去猜。
      // 项目路径：`agentHistory:list` 靠它把记录归到项目下。
      return archiveWriter.save(leafId, {
        moduleId: typeof moduleId === 'string' && safeHistoryKey(moduleId) ? moduleId : null,
        resumeId: typeof resumeId === 'string' && resumeId ? resumeId : null,
        resumeCli: typeof resumeCli === 'string' && resumeCli ? resumeCli : null,
        accountId: typeof accountId === 'string' && ACCOUNT_ID_RE.test(accountId) ? accountId : null,
        // 这段对话上轮用的模型（重开时默认用它）；只收短字符串
        model: typeof model === 'string' && model ? model.slice(0, 200) : null,
        cwd: typeof cwd === 'string' ? cwd : null
      }, turns)
    } catch (e) {
      console.error('[agentHistory] 写入失败', e)
      return false
    }
  })

  // App-private metadata: validated key, no caller-provided filesystem paths.
  guardedHandle('agentHistory:pin', async (_e, key: unknown, cwd: unknown, pinned: unknown): Promise<boolean> => {
    const f = typeof key === 'string' ? fileOf(key) : null
    if (!f || typeof cwd !== 'string' || typeof pinned !== 'boolean') return false
    await archiveWriter.settled(f)
    try {
      return setArchivePinned(f, cwd, pinned)
    } catch { return false }
  })

  // 对话摘要节点（2026-11-19）：气泡上点「提炼」后整份写回。键同 save / load（校验过的存档名），内容由 setArchiveSummaryNodes 逐条校验；
  // 存档还不存在（对话还没第一次存盘）返回 false，渲染层稍后重试，不凭空造档
  guardedHandle('agentHistory:setSummaryNodes', async (_e, key: unknown, nodes: unknown): Promise<boolean> => {
    const f = typeof key === 'string' ? fileOf(key) : null
    if (!f || !Array.isArray(nodes)) return false
    await archiveWriter.settled(f)
    return setArchiveSummaryNodes(f, nodes)
  })

  /** 节点被永久关闭时清掉它的记录。**跟着节点走** ——
   *  节点都没了还留着聊天记录，既占地方又没有任何入口能看到。 */
  guardedHandle('agentHistory:forget', async (_e, leafId: unknown): Promise<void> => {
    const f = typeof leafId === 'string' ? fileOf(leafId) : null
    if (f) await archiveWriter.settled(f) // 晚到的保存会把删掉的又写回来
    if (f) {forgetPendingPersonalRoleSnapshot(leafId as string);fs.rmSync(f, { force: true })}
    // 尽力而为：这里的参数其实是聊天记录的存档名（histKey = chatId ?? 节点 id），暂存 key 是节点 id——
    // 没点过「新对话」的节点两者相同，能对上；点过的对不上，留给 30 天未使用清理。今天渲染层没人调它
    // （历史没有删除入口，见设计 3.3）；将来有了「永久关闭节点」的入口，应当直接传节点 id
    if (typeof leafId === 'string') void getAttachmentService().releaseKey(leafId).catch(() => undefined)
    // 助理对话的存档名（asst-…）：「读过外部内容」的落盘标记（assistant-external.json）跟着对话一起清
    if (f && typeof leafId === 'string' && leafId.startsWith('asst-')) void import('../assistant/service').then((m) => m.forgetExternalChat(leafId)).catch(() => undefined)
  })
}
