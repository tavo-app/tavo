// 对话存档线程（2026-12-21）：旧档的位置表、并集、写临时文件都在这里，主进程不再为存盘停顿。零 electron；常驻，一次一份。
// 这里**只写临时文件**：改名成正式存档、核对身份都在主进程（archiveWriter.ts）。
import { parentPort } from 'node:worker_threads'
import type { SeqTurn } from '../../shared/historyArchive.ts'
import { createChatImageStore } from '../chatImages/chatImageStore.ts'
import { prepareArchive } from './agentHistoryArchive.ts'
import type { ArchiveReply, ArchiveRequest } from './archiveWriter.ts'
import { persistHistoryImages } from './historyImages.ts'

// 这里没有写图片库的权限：有内联图片的整份交回主进程，走到 persist 的只剩已经在库里的引用
const images = createChatImageStore(() => ({ ok: false }))

parentPort?.on('message', (r: ArchiveRequest) => {
  let reply: ArchiveReply
  try {
    const windows = r.windows.map((w) => JSON.parse(w) as SeqTurn[])
    if (!windows.every(Array.isArray)) throw Error('turns is not an array')
    reply = { id: r.id, ...prepareArchive(r.file, r.temporary, r.meta, windows, (all, previous) => persistHistoryImages(all, images, true, previous) as SeqTurn[], r.issued) }
  } catch (e) {
    reply = { id: r.id, state: 'failed', error: e instanceof Error ? e.message : String(e) }
  }
  parentPort?.postMessage(reply)
})
