// 历史列表 / 搜索线程（2026-12-22）：读档、解析、按 mtime 缓存都在这里，主进程只收结果。零 electron，只读不写。
import { parentPort } from 'node:worker_threads'
import { createHistoryListCache } from './historyListCache.ts'
import type { ListReply, ListRequest } from './historyLister.ts'

const cache = createHistoryListCache()
parentPort?.on('message', ({ id, dir, cwd, query }: ListRequest) => {
  const reply: ListReply = { id, list: cache.list(dir, cwd, query) }
  parentPort?.postMessage(reply)
})
