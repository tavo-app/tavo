// 对话归档摘要线程（2026-12-23）：几十 MB 的归档在这里读、在这里解析，主进程只收摘要。零 electron，只读不写。
import { parentPort } from 'node:worker_threads'
import { readDigest, type DigestRequest } from './archiveDigest.ts'

parentPort?.on('message', async ({ id, ...r }: DigestRequest & { id: number }) => {
  parentPort?.postMessage({ id, ...(await readDigest(r)) })
})
