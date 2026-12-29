// 「谁用过这个 skill」的扫描线程入口（2026-12-21）。零 electron；一次性：回一条消息就退出。
// workerData.scan 为空 = 不扫记录，只查对话标题（打开用量页时用）。
import { parentPort, workerData } from 'node:worker_threads'
import { lookupChats, scanWho, type WhoScanInput } from './whoScan.ts'

const w = workerData as { scan: WhoScanInput | null; historyDir: string; sids: string[] }
try {
  const scan = w.scan ? scanWho(w.scan) : null
  const chats = lookupChats(w.historyDir, new Set([...w.sids, ...(scan?.hits ?? []).map((h) => h.sid)]))
  parentPort?.postMessage({ ok: true, out: { scan, chats } })
} catch (e) {
  parentPort?.postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) })
}
