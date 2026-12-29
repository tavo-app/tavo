// 手机列表上的「最新对话摘要」：按存档名从磁盘存档里读出来（看板待办 2026-11-19）。零 electron，测试直接跑。
//
// 为什么读盘而不是问渲染层：手机的会话列表要列**画布上所有**对话（含别的空间、还没挂载的），而桌面上摘要只存在于已挂载的
// AgentChatView 的局部状态里，够不着；存档里本来就有节点表和用户消息，按桌面同一套口径算（shared/archiveSummary.ts）即可。
//
// ── 成本控制（手机的列表每隔几秒就拉一次，存档可能几十 MB）──
// ① 按「文件 + mtime + size」缓存**算好的那句话**（不是解析后的整档：那个在内存里比文件还大）。没变的文件只花一次 stat。
// ② 一批里**冷读**（要重新解析）的总耗时有预算：花够了就把剩下的留给下一次拉（这次它们不带摘要，列表照常出来），
//    免得第一次打开有几十段对话时主线程被 JSON.parse 卡住。预算用完之前至少解析一份，所以再大的批次也一定会越拉越全。
// ③ 缓存最多 200 句、10 分钟没人用就放掉（createStatCache 的老规矩）。
import fs from 'node:fs'
import { archiveSummary, type SummarySource } from '../../shared/archiveSummary.ts'
import { HISTORY_WINDOW } from '../../shared/historyArchive.ts'
import { createStatCache } from '../statCache.ts'
import { readArchiveTail } from './agentHistoryArchive.ts'

/** 一批里冷读最多花多少毫秒（第一份不受限）。32 个中等存档大约一二十毫秒，用不满；真遇到几个几十 MB 的才会分批 */
export const COLD_READ_BUDGET_MS = 60

/** 同一份存档两次解析之间至少隔多久：正在流式输出的对话存档每 1～3 秒就重写一次，mtime 缓存次次不中，手机每 5 秒拉一次就会次次同步 JSON.parse 一份大档（评审）。这段时间内沿用上一次算好的那句话 */
export const REPARSE_MIN_MS = 8000

export interface SummaryReaderDeps {
  /** 存档名 → 文件路径；名字不合法返回 null（agentHistory.ts 的 fileOf，里面有 safeHistoryKey 校验，这里不再重复判） */
  fileOf: (key: string) => string | null
  /** 读一份存档；默认只留最后一窗（摘要只看这一窗）。测试注入 */
  parse?: (file: string) => SummarySource
  /** 毫秒时钟；测试注入 */
  now?: () => number
  budgetMs?: number
}

export function createSummaryReader(deps: SummaryReaderDeps): (keys: readonly string[]) => Map<string, string> {
  const parse = deps.parse ?? ((file: string): SummarySource => readArchiveTail(file, HISTORY_WINDOW).raw)
  const now = deps.now ?? Date.now
  const budgetMs = deps.budgetMs ?? COLD_READ_BUDGET_MS
  // null = 读过了、没有可显示的（空对话 / 整条只有附件）：也要记住，不然这种档每次都重新解析
  const cache = createStatCache<string | null>({ max: 200, idleMs: 10 * 60_000 })
  const lastParsed = new Map<string, { at: number; value: string | null }>()

  return (keys) => {
    const out = new Map<string, string>()
    const t0 = now()
    let parsed = 0
    for (const key of keys) {
      if (out.has(key)) continue
      const file = deps.fileOf(key)
      if (!file) continue
      let st: fs.Stats
      try { st = fs.statSync(file) } catch { continue } // 没有存档（刚建、还没聊过）
      const hit = cache.get(file, st)
      if (hit !== undefined) { if (hit) out.set(key, hit); continue }
      const prior = lastParsed.get(file)
      if (prior && now() - prior.at < REPARSE_MIN_MS) { if (prior.value) out.set(key, prior.value); continue } // 刚解析过、文件又在变：先用上次那句
      if (parsed > 0 && now() - t0 > budgetMs) continue // 这一批花够了：剩下的下一次再读
      parsed++
      try {
        const s = archiveSummary(parse(file))
        cache.set(file, st, s)
        lastParsed.set(file, { at: now(), value: s })
        if (lastParsed.size > 400) lastParsed.delete(lastParsed.keys().next().value as string)
        if (s) out.set(key, s)
      } catch { /* 读不出来 / 解析不了的坏档：这次不带，也不缓存（下次拉再试，文件被修好了就能出） */ }
    }
    return out
  }
}
