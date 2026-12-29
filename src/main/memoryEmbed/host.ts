/// <reference types="electron-vite/node" />
// 应用里唯一的向量 embedder 与它的起线程处（launchCoverage 盯 `?nodeWorker`）。
//
// `?nodeWorker` 是 electron-vite 的打包约定：把 worker.ts 打成独立 worker 文件，返回 (options) => Worker 工厂。
// embedder.ts 不 import 这个（node --test 解析不了 `?nodeWorker`），所以接线放在这里。
// 召回侧（Task 4 起）拿 `appEmbedder()`；没随包 / 没就绪时它的 embed 返回 null，照旧走关键词。
//
// **启动时不预热**（最终复审裁定 I4）：worker 约 150MB，从不用记忆的人不该付。第一次真用到才起——
// `assistant:warmMemory`（对话真要开始）/ 第一次开记忆库（scopes.ts 的 resyncVectors → sync → embed，没就绪的 embed 会顺手 warm）。
// 冷着的那一两秒里每轮召回只是少了向量路、照旧走关键词（turnMemory.ts：查询向量 null 就跳过）。
// 退出时 disposeAppEmbedder() 之后，晚到的 appEmbedder() 永久拿到 absent 的 embedder，不会在 will-quit 之后再起 worker。
import { app } from 'electron'
import createEmbedWorker from './worker?nodeWorker'
import { createEmbedder, createEmbedderSlot, type Embedder } from './embedder.ts'
import { modelDirFor } from './modelPath.ts'

const slot = createEmbedderSlot(() => {
  const modelDir = modelDirFor(app)
  if (!modelDir) console.warn('[memory-embed] absent: bundled model missing or incomplete, recall falls back to keywords')
  return createEmbedder({
    modelDir,
    spawnWorker: (o) => createEmbedWorker(o),
    // 主进程日志里留一行（不含任何文本）：打包核对与排障靠它看 worker 是否就绪、出站计数是不是 0
    onEvent: (e) => {
      if (e.type === 'ready') console.log(`[memory-embed] ready loadMs=${e.loadMs} netAttempts=${e.netAttempts}`)
      else console.warn(`[memory-embed] failed: ${e.error}`)
    }
  })
})

export function appEmbedder(): Embedder {
  return slot.get()
}

export function disposeAppEmbedder(): void {
  slot.dispose()
}
