// TS 邻域查询的 Worker 入口。**零 electron**，node 直接跑（codeIntelWorkers.test.ts）。
// 常驻：TS Program 缓存在这条线程里（tsProvider.ts 的 cache），主线程按 id 一问一答；
// 什么时候起、什么时候收由 tsNeighborhoodService.ts 管（换项目 / 闲置 / 重新解析 = terminate）。
// 原来这段在主进程里同步跑，本仓库冷启动 17 秒整个应用不响应（2026-12-20）。
import {parentPort, workerData} from 'node:worker_threads'
import {tsNeighborhood} from './tsProvider.ts'
import type {SymbolRef} from '../../shared/symbolProvider.ts'

const root = typeof workerData?.root === 'string' ? workerData.root : ''
parentPort?.on('message', (m: {id: number; ref: SymbolRef}) => {
  try {
    parentPort?.postMessage({id: m.id, ok: true, neighborhood: tsNeighborhood(root, m.ref)})
  } catch (e) {
    parentPort?.postMessage({id: m.id, ok: false, error: e instanceof Error ? e.message : String(e)})
  }
})
