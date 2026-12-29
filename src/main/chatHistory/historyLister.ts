// 历史列表 / 搜索的主进程一侧（2026-12-22）：把活交给线程，线程用不了就在主进程查，不能让列表变空。零 electron，线程由调用方造。
//
// 为什么拆：正在聊的那份存档每 3 秒变一次，每次列历史都要把它整份重新解析；近一天 43 次、中位 355ms、最长 1.4 秒，全堵在主进程。
// 线程起了就留着：缓存在它手里，停掉的话下次要把几百 MB 存档重读一遍。缓存原来就常驻在主进程，内存没有变多。
import type { HistorySummary } from '../../shared/historyCatalog.ts'
import { createHistoryListCache } from './historyListCache.ts'
import { createOffThread, type OffThreadWorker } from './offThread.ts'

export interface ListRequest { id: number; dir: string; cwd: string; query: string }
export interface ListReply { id: number; list: HistorySummary[] }
export type ListWorker = OffThreadWorker<Omit<ListRequest, 'id'>, Omit<ListReply, 'id'>>

export function createHistoryLister(deps: { createWorker(): ListWorker; timeoutMs?: number }) {
  /** 老路用的缓存，用得上才建 */
  let here: ReturnType<typeof createHistoryListCache> | undefined
  const run = createOffThread<Omit<ListRequest, 'id'>, Omit<ListReply, 'id'>>({
    ...deps,
    name: '[agentHistory] 列表',
    here: (r) => ({ list: (here ??= createHistoryListCache()).list(r.dir, r.cwd, r.query) })
  })
  return async (dir: string, cwd: string, query: string): Promise<HistorySummary[]> => (await run({ dir, cwd, query })).list
}
