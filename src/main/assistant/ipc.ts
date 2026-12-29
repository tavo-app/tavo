// 助理记忆页的 IPC（渲染层 → 主进程）。**升长期、归档、彻底忘记、编辑、置顶都只走这里 —— 用户动作**，模型工具面（tools.ts）没有这些。
// 参数一律在这里严格验形，路径 / slug / id 的安全由 store 再验一道；渲染层给的任何路径都不认（助理目录由主进程定）。
// 每次改动后广播 `assistant:changed`，记忆页据此刷新（模型经 memory_note 写的也会触发，见 service.ts）。

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, shell } from 'electron'
import { guardedHandle } from '../ipcGuard'
import { MEMORY_TYPES, isValidSlug, parseMemoryScope, type AssistantOverview, type MemoryEpisodeView, type MemoryScope, type MemoryType } from '../../shared/assistantMemory.ts'
import { setAssistantEndHook } from '../agentChat/session.ts'
import { assistantRoot, getMemoryStore, getSendService, legacyRecall, recentEpisodes, setBroadcastChanged, setBroadcastSendCards, warmMemoryScope } from './service.ts'
import { scopeExists, storeFor } from './scopes.ts'
import type { MemoryStore } from './store.ts'
import { buildOverview } from './overview.ts'
import { openableAssistantFile, resolveAssistantFile } from './files.ts'
import { failStalePendingBriefs, listScheduleReports, markReportsSeen, publishDigestIfDue, publishScheduleRun } from './scheduleReports.ts'
import { startBrief } from './briefService.ts'
import { dueBoundary, renderDigest } from './scheduleDigest.ts'
import { dayOf } from './scheduleBrief.ts'
import { tm } from '../../shared/i18n/current.ts'
import { setScheduleReportSink } from '../schedule/service.ts'
import type { ScheduleReportsView } from '../../shared/scheduleReports.ts'
import { SEND_RAW_MAX } from '../../shared/assistantMention.ts'

type Result = { ok: true } | { ok: false; code: string; message: string }
const NOT_READY: Result = { ok: false, code: 'not-ready', message: '助理记忆库还没准备好。' } // i18n-allow: 回给界面的错误，记忆页按 code 走词典

/** 最近一个到点时刻。验收实例（EAS_VERIFY=1 且未打包）可用 EAS_DIGEST_BOUNDARY_MS 指定一个绝对时刻：到了它就按它算（早于它仍按真实的 18:00） */
function digestDueAt(now: number): number {
  if (process.env.EAS_VERIFY === '1' && !app.isPackaged) {
    const o = Number(process.env.EAS_DIGEST_BOUNDARY_MS)
    if (Number.isFinite(o) && o > 0 && now >= o) return o
  }
  return dueBoundary(now)
}

export function broadcastAssistantChanged(): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('assistant:changed')
}

/** 定时任务汇报变了（新来一条 / 标已读）：只有助手面板的「汇报」页与团子角标听，不碰项目状态机 */
export function broadcastReportsChanged(): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('assistant:reports:changed')
}

export function broadcastSendCardsChanged(): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('assistant:sendCards:changed')
}

const INVALID: Result = { ok: false, code: 'invalid', message: '参数不对' } // i18n-allow: 回给界面的错误
const NO_SCOPE: Result = { ok: false, code: 'no-scope', message: '这个 Bot 不在了。' } // i18n-allow: 回给界面的错误，记忆页按 code 走词典

/** 记忆页的每个操作都带一个可选范围（统一记忆第一期 Task 7）：没给 = 助理（老调用不变）；Bot 的要真存在（分区解析得出来）才认，
 *  否则回错 —— 渲染层不能凭一个编出来的 projectId / botId 在别处建出记忆目录 */
function scoped(raw: unknown): { ok: true; scope: MemoryScope; store: MemoryStore } | { ok: false; r: Result } {
  const scope = parseMemoryScope(raw)
  if (!scope) return { ok: false, r: INVALID }
  if (!scopeExists(scope)) return { ok: false, r: NO_SCOPE }
  const store = storeFor(scope)
  return store ? { ok: true, scope, store } : { ok: false, r: NOT_READY }
}

const isType = (t: unknown): t is MemoryType => typeof t === 'string' && (MEMORY_TYPES as readonly string[]).includes(t)
const str = (v: unknown, max = 4000): string | null => (typeof v === 'string' && v.length <= max ? v : null)

function done<T extends { ok: boolean }>(r: T): T {
  if (r.ok) broadcastAssistantChanged()
  return r
}

/** `whenFirstRunChosen`：首启选择确认之后（已确认过的当场）调一次（index.ts 注入；首启 C 期任务 6 修订 1） */
export function registerAssistantHandlers(o: { whenFirstRunChosen: (fn: () => void) => void }): void {
  setBroadcastChanged(broadcastAssistantChanged)
  // 代发确认卡（第 3 份）：状态只在主进程，渲染层拉整份、点按钮走这里；参数一律先验形
  setBroadcastSendCards(broadcastSendCardsChanged)
  // 助理对话收尾（新对话 / 停止 / 窗口重载）→ 挂着的代发卡作废。**不能在 service.ts 模块顶层挂**：session.ts ↔ service.ts 循环依赖，那时 session.ts 的钩子变量还没初始化（真机启动抛 TDZ）
  setAssistantEndHook((chatKey) => getSendService().onChatEnd(chatKey))
  setInterval(() => getSendService().tick(), 30_000).unref?.() // 10 分钟没点的卡过期
  guardedHandle('assistant:sendCards', async () => getSendService().viewsAsync())
  guardedHandle('assistant:sendCardDecide', async (_e, id: unknown, action: unknown, text?: unknown): Promise<{ ok: boolean }> => {
    const s = str(id, 64)
    // 只挡离谱的大小（UTF-16 码元，2 × 4000）：合法原文全是表情也过得去，判不判得过由 sendService 里的 validateSendText 决定（复审 Minor 3）
    const t = text === undefined || text === null ? undefined : str(text, SEND_RAW_MAX)
    if (!s || (action !== 'send' && action !== 'dismiss') || t === null) return { ok: false }
    return getSendService().decide(s, action, t)
  })
  guardedHandle('assistant:sendCardOpen', async (_e, id: unknown): Promise<boolean> => {
    const s = str(id, 64)
    const nodeId = s ? getSendService().nodeOf(s) : undefined
    if (!nodeId) return false
    try { return (await (await import('../phone/server.ts')).queryRenderer('assistantOpenChat', { nodeId })) === true } catch { return false }
  })
  guardedHandle('assistant:root', (): string => {
    // 开助理对话要用的目录：确保记忆库已初始化（目录、索引、约定文件）；起不来返回空串，界面显示「重试」
    // 别在这里预开记忆：无痕对话也走这里（预开在 assistant:warmMemory，渲染层只在非无痕时调）
    if (!getMemoryStore()) return ''
    return assistantRoot()
  })
  // 对话真要开始：后台先开这个范围的 store / 条目侧表 / 已存在的召回库（service.ts 的 warmMemoryScope；库不存在不建）
  guardedHandle('assistant:warmMemory', (_e, scope?: unknown): boolean => {
    const sc = parseMemoryScope(scope)
    if (!sc || !scopeExists(sc)) return false
    warmMemoryScope(sc)
    return true
  })
  // 角标用的待审数量：**只读、不创建** —— 界面启动就问一次，没用过助理的人不该因此多出一个目录
  // 旧版召回库进了用户项目 git（legacyRecall.ts）：渲染层挂载时补拉个数；真把提示出了才回 shown(n) 记账（没出 = 下次还提醒）
  guardedHandle('assistant:legacyTrackedPending', (): Promise<number> => legacyRecall().pending())
  guardedHandle('assistant:legacyTrackedShown', async (_e, n: unknown): Promise<boolean> => {
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 10_000) return false
    await legacyRecall().shown(n)
    return true
  })
  guardedHandle('assistant:badge', (): number => {
    try { return fs.readdirSync(path.join(assistantRoot(), 'memory', 'pending')).filter((f) => f.endsWith('.json')).length } catch { return 0 }
  })
  // Bot 范围的 root 给空串：Bot 分区是主进程私有目录，路径不回给渲染层（「在文件夹里显示」只对助理开放）
  guardedHandle('assistant:overview', (_e, scope?: unknown): AssistantOverview | null => {
    const x = scoped(scope)
    return x.ok ? buildOverview(x.store, x.scope.kind === 'assistant' ? assistantRoot() : '') : null
  })
  guardedHandle('memory:episodes', async (_e, scope: unknown, limit: unknown): Promise<MemoryEpisodeView[]> => {
    const sc = parseMemoryScope(scope)
    const n = typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 && limit <= 50 ? limit : null
    if (!sc || n === null) throw new Error('参数不对') // i18n-allow: IPC 参数错误，界面只显示通用失败
    if (!scopeExists(sc)) throw new Error('这个 Bot 不在了') // i18n-allow: 同上
    return recentEpisodes(sc, n)
  })
  guardedHandle('assistant:approve', (_e, id: unknown, patch?: unknown, scope?: unknown): Result => {
    const x = scoped(scope)
    const s = str(id, 64)
    if (!x.ok) return x.r
    const store = x.store
    if (!s) return { ok: false, code: 'invalid', message: 'id 不对' } // i18n-allow: 回给界面的错误
    // 「改一下再保留」才带 patch；给了就必须是两段字符串（长度上限同 assistant:update，真正的闸门在 store.approve）
    let p: { title: string; body: string } | undefined
    if (patch !== undefined && patch !== null) {
      const q = patch as { title?: unknown; body?: unknown }
      const title = str(q.title, 400), body = str(q.body, 8000)
      if (title === null || body === null) return { ok: false, code: 'invalid', message: '参数不对' } // i18n-allow: 回给界面的错误
      p = { title, body }
    }
    const r = store.approve(s, p)
    return done(r.ok ? { ok: true } : r)
  })
  guardedHandle('assistant:discard', (_e, id: unknown, scope?: unknown): Result => {
    const x = scoped(scope)
    const s = str(id, 64)
    if (!x.ok) return x.r
    const store = x.store
    if (!s) return { ok: false, code: 'invalid', message: 'id 不对' } // i18n-allow: 回给界面的错误
    return done(store.discard(s))
  })
  guardedHandle('assistant:forget', (_e, slug: unknown, mode: unknown, scope?: unknown): Result => {
    const x = scoped(scope)
    if (!x.ok) return x.r
    const store = x.store
    if (!isValidSlug(slug) || (mode !== 'archive' && mode !== 'purge')) return { ok: false, code: 'invalid', message: '参数不对' } // i18n-allow: 回给界面的错误
    return done(store.forget(slug, mode))
  })
  guardedHandle('assistant:restore', (_e, slug: unknown, scope?: unknown): Result => {
    const x = scoped(scope)
    if (!x.ok) return x.r
    const store = x.store
    if (!isValidSlug(slug)) return { ok: false, code: 'invalid', message: '参数不对' } // i18n-allow: 回给界面的错误
    return done(store.restore(slug))
  })
  guardedHandle('assistant:pin', (_e, slug: unknown, pinned: unknown, scope?: unknown): Result => {
    const x = scoped(scope)
    if (!x.ok) return x.r
    const store = x.store
    if (!isValidSlug(slug) || typeof pinned !== 'boolean') return { ok: false, code: 'invalid', message: '参数不对' } // i18n-allow: 回给界面的错误
    return done(store.pin(slug, pinned))
  })
  guardedHandle('assistant:update', (_e, slug: unknown, patch: unknown, scope?: unknown): Result => {
    const x = scoped(scope)
    if (!x.ok) return x.r
    const store = x.store
    const p = patch as { title?: unknown; body?: unknown } | null
    const title = str(p?.title, 400), body = str(p?.body, 8000)
    if (!isValidSlug(slug) || title === null || body === null) return { ok: false, code: 'invalid', message: '参数不对' } // i18n-allow: 回给界面的错误
    const r = store.update(slug, { title, body })
    return done(r.ok ? { ok: true } : r)
  })
  guardedHandle('assistant:add', (_e, input: unknown, scope?: unknown): Result => {
    const x = scoped(scope)
    if (!x.ok) return x.r
    const store = x.store
    const p = input as { type?: unknown; title?: unknown; body?: unknown } | null
    const title = str(p?.title, 400), body = str(p?.body, 8000)
    if (!isType(p?.type) || title === null || body === null) return { ok: false, code: 'invalid', message: '参数不对' } // i18n-allow: 回给界面的错误
    const r = store.addUserEntry({ type: p.type, title, body })
    return done(r.ok ? { ok: true } : r)
  })
  // ── 定时任务汇报（第一期）：宿主在每次运行结束后复制结果到 <助理目录>/定时任务/（scheduleReports.ts），这里只挂出口与读 / 标已读 ──
  setScheduleReportSink((input) => {
    const r = publishScheduleRun(assistantRoot(), { ...input, digestDue: digestDueAt(Date.now()) }, Date.now())
    if (!r.ok) { console.warn('[assistant] 定时任务汇报没写成：', r.message); return }
    broadcastReportsChanged()
    if (r.report.briefState === 'pending') startBrief(r.report.id, broadcastReportsChanged) // 任务开了「助手简报」且这次有文字结果
  })
  // 每天汇总：提醒选了「每天汇总」的任务，单次运行只记账、不亮角标；到点（每天 18:00，本地时间）这里把一天的账归成一条汇总。
  // 每分钟看一眼（睡眠醒来后的第一个 tick 补上），同一个到点时刻只处理一次（scheduleReports.publishDigestIfDue）
  const digestTick = (): void => {
    const now = Date.now()
    try {
      const r = publishDigestIfDue(assistantRoot(), now, digestDueAt(now), (tally, day) => renderDigest(tally, day, (k, p) => tm(k, p)), dayOf)
      if (r.published) {
        broadcastReportsChanged()
        if (r.narrative) startBrief(r.report.id, broadcastReportsChanged) // 有任务开了「助手简报」：汇总末尾写一句叙述
      }
    } catch (e) { console.warn('[assistant] 每天汇总没写成：', e instanceof Error ? e.message : e) }
  }
  const tickMs = process.env.EAS_VERIFY === '1' && !app.isPackaged && Number(process.env.EAS_DIGEST_TICK_MS) > 0 ? Number(process.env.EAS_DIGEST_TICK_MS) : 60_000
  // 首启确认之前不排（修订 1）：到点有「助手简报」的任务会起一次 claude -p（startBrief → oneShotRunner，花钱）
  o.whenFirstRunChosen(() => {
    setInterval(digestTick, tickMs).unref?.()
    setTimeout(digestTick, Math.min(tickMs, 20_000)).unref?.()
  })
  // 上次退出时还在写的简报（进程没了）标成失败，别让界面永远显示「正在写简报…」
  try { if (failStalePendingBriefs(assistantRoot())) broadcastReportsChanged() } catch { /* 读不了就算了 */ }
  // 重试简报：用户点的（失败那行的按钮）。只认汇报 id 的形状，真正的闸门（条目在不在、有没有文字结果、今天的名额）在 beginBrief
  guardedHandle('assistant:reportBriefRetry', (_e, id: unknown): boolean => {
    if (typeof id !== 'string' || id.length > 160 || !/^[a-z0-9-]{1,64}\/\d{4}-\d{2}\/\d{2}-\d{4}(-\d{1,3})?$/.test(id)) return false
    startBrief(id, broadcastReportsChanged)
    return true
  })
  guardedHandle('assistant:reports', (): ScheduleReportsView => listScheduleReports(assistantRoot()))
  guardedHandle('assistant:reportsSeen', (_e, ids: unknown): number => {
    const list = ids === 'all' ? 'all' : Array.isArray(ids) && ids.length <= 500 && ids.every((x) => typeof x === 'string' && x.length <= 160) ? (ids as string[]) : null
    if (list === null) return listScheduleReports(assistantRoot()).unread
    const left = markReportsSeen(assistantRoot(), list)
    broadcastReportsChanged()
    return left
  })
  guardedHandle('assistant:reveal', (): boolean => {
    const store = getMemoryStore()
    if (!store) return false
    void shell.openPath(assistantRoot())
    return true
  })

  // ── 产出文件（v2 D17A）：渲染层给的路径一律先过 files.ts 的收口——只认 files/ 里、扩展名在白名单里的真实文件 ──
  // url：真实路径的 file:// 地址，HTML 预览拿它给 assistant-file 分区的 webview（挂载时换成 eas-page://a-files/…，只给 files/ 里的文件、不联网，见 localPageSession.ts）
  guardedHandle('assistant:fileRead', (_e, p: unknown): { ok: true; text: string; name: string; bytes: number; url: string } | { ok: false; code: 'not-found' | 'too-large' } => {
    const real = openableAssistantFile(assistantRoot(), p)
    if (!real) return { ok: false, code: 'not-found' }
    const bytes = fs.statSync(real).size
    if (bytes > FILE_READ_MAX) return { ok: false, code: 'too-large' }
    return { ok: true, text: fs.readFileSync(real, 'utf8'), name: path.basename(real), bytes, url: pathToFileURL(real).href }
  })
  guardedHandle('assistant:fileReveal', (_e, p: unknown): boolean => {
    const real = resolveAssistantFile(assistantRoot(), p)
    if (!real) return false
    shell.showItemInFolder(real)
    return true
  })
  guardedHandle('assistant:fileOpen', async (_e, p: unknown): Promise<boolean> => {
    const real = openableAssistantFile(assistantRoot(), p)
    if (!real) return false
    return (await shell.openPath(real)) === ''
  })
}

/** 预览弹窗一次最多读这么多（保存工具写的单个 ≤ 512KB；用户自己放进 files/ 的大文件就别在弹窗里读了，「用默认应用打开」） */
const FILE_READ_MAX = 2 * 1024 * 1024
