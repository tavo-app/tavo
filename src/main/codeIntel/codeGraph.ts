// 代码可视化的 IPC 口。**分析逻辑在 `codeGraphAnalyze.ts`**（零 electron 依赖，可单测）——
// 这里只负责把渲染层的请求接过去，以及那道「传进来的路径可不可信」的门槛。

import { guardedHandle } from '../ipcGuard'
import {sharedServices} from '../runtime/sharedServices.ts'
import {projectAttribution} from '../runtime/projectAttribution.ts'
import {loadProjects} from '../projects/projects'
import {cancelSessionStartsForWindow} from '../runtime/sessionStartup.ts'
import {observeSharedWindow} from '../runtime/sharedWindowLifecycle.ts'
import fs from 'node:fs'
import { currentLangValue, tm } from '../../shared/i18n/current.ts'

import { analyzeModulesManaged, analyzeSymbolsManaged } from './managedSymbols.ts'
import { createTsNeighborhoodService, TS_EXTENSIONS } from './tsNeighborhoodService.ts'
import { createAnalysisCache, parseAnalyzeArg } from './codeGraphCache.ts'
import type { CodeGraphResult } from '../../shared/codeGraph.ts'
import type { SymbolGraphResult } from '../../shared/symbolGraph.ts'
import os from 'node:os'


/** 一个核跑满 + 分析器内存：估算，不是实测峰值。 */
const analysisCost = (): { cpu: number; memoryBytes: number } => ({
  cpu: Math.max(7, 100 / Math.max(1, os.availableParallelism())),
  memoryBytes: 768 * 1024 ** 2
})
/** 分析线程的堆上限。超了线程自己退出（ERR_WORKER_OUT_OF_MEMORY），应用本身不受影响 ——
 *  原来超的是主进程的堆。本仓库的邻域 Program 实测约 2.8GB，上限留在它之上。 */
const WORKER_LIMITS = { maxOldGenerationSizeMb: 3584 }
/** 邻域线程闲置多久收掉（连同它那几个 G 的 Program）。 */
const NEIGHBORHOOD_IDLE_MS = 10 * 60_000

/** 线程里出来的错翻成给用户看的话。 */
function analysisError(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code
  if (code === 'ERR_WORKER_OUT_OF_MEMORY') return tm('codegraph.err.tooBig')
  return e instanceof Error ? e.message : String(e)
}

/** 模块级扫描，在 Worker 里跑。`codeGraph:analyze` 与合并预检 / 波及分析（git/mergeTools.ts）共用。
 *  windowId 为 null = 不是某个窗口发起的（MCP 工具）。 */
export async function analyzeProjectOffMain(
  root: string,
  owner: { windowId: number | null; projectId: string | null }
): Promise<CodeGraphResult> {
  // 工厂由 ?nodeWorker 打包，动态 import 只为不在启动期加载它
  const { createAnalyzeWorker } = await import('./codeIntelHost.ts')
  try {
    return await analyzeModulesManaged({
      root, lang: currentLangValue(), windowId: owner.windowId, projectId: owner.projectId,
      cost: analysisCost(),
      createWorker: workerData => createAnalyzeWorker({ workerData, resourceLimits: WORKER_LIMITS })
    })
  } catch (e) {
    throw Error(analysisError(e))
  }
}

/** TS 邻域的常驻线程（管家在 tsNeighborhoodService.ts）：第一次查邻域才建。
 *  线程登记成共享服务：运行中心看得见、能停；发起查询的窗口关了、项目移除了跟着收。 */
let neighborhood: ReturnType<typeof createTsNeighborhoodService> | null = null
let neighborhoodServiceId: string | null = null
let neighborhoodSeq = 0
async function neighborhoodService(): Promise<ReturnType<typeof createTsNeighborhoodService>> {
  if (neighborhood) return neighborhood
  const { createNeighborhoodWorker } = await import('./codeIntelHost.ts')
  neighborhood ??= createTsNeighborhoodService({
    idleMs: NEIGHBORHOOD_IDLE_MS,
    createWorker: root => createNeighborhoodWorker({ workerData: { root }, resourceLimits: WORKER_LIMITS }),
    onStart: h => {
      const id = 'ts-neighborhood:' + String(++neighborhoodSeq)
      neighborhoodServiceId = id
      sharedServices.add({ id, name: tm('codegraph.nbService'), kind: 'language-server', completed: h.completed, stop: h.stop })
      void h.completed.then(() => { if (neighborhoodServiceId === id) neighborhoodServiceId = null })
    }
  })
  return neighborhood
}

/** 结果缓存（指纹没变就不重扫，见 codeGraphCache.ts）。模块级 / 符号级各一份，按项目根存；
 *  TTL 30 分钟兜底（指纹看不到被跳过目录里的改动），LRU 8 个项目。 */
const moduleCache = createAnalysisCache<CodeGraphResult>({ max: 8, ttlMs: 30 * 60_000 })
const symbolCache = createAnalysisCache<SymbolGraphResult>({ max: 8, ttlMs: 30 * 60_000 })

/** 「这个路径能不能扫」。**两个 handler 共用一份** ——
 *  各写一遍的话，以后收紧了其中一处，另一处会一直松着。
 *  返回 null = 过了；返回对象 = 直接把它回给渲染层。 */
export function checkRoot(root: string): { ok: false; error: string } | null {
  if (!root) return { ok: false, error: tm('codegraph.err.noRoot') }
  let stat: fs.Stats
  try {
    stat = fs.statSync(root)
  } catch {
    return { ok: false, error: tm('codegraph.err.rootGone') }
  }
  if (!stat.isDirectory()) return { ok: false, error: tm('codegraph.err.notDir') }
  return null
}

export function registerCodeGraphHandlers(): void {
  guardedHandle('codeGraph:analyze', async (_e, raw: unknown) => {
    // 兼容老的直接传路径；新的传 { root, force }（force = 用户点了「重新扫描」，绕过缓存）
    const { root, force } = parseAnalyzeArg(raw)
    // **只扫真实存在的目录。** 路径来自渲染层，按 fsGuard 的同一条纪律：
    // 不信任传入路径，先落到「它必须是一个存在的目录」这道最低门槛上。
    //
    // ⚠️ 这里原来要求必须有 `package.json`。**那道门槛拦错了人** ——
    // 2026-09-03 实测用户 29 个项目里 20 个没有 package.json，其中不少是
    // 纯前端 / 一堆脚本的项目，代码地图本来完全画得出来。
    // 判据改成「是不是一个存在的目录」，有没有源码交给分析器去说
    //（它会给出一句人话，而不是在这儿一刀切）。
    const gate = checkRoot(root)
    if (gate) return gate
    try {
      const r = await moduleCache.run(root, root, () => analyzeProjectOffMain(root, {
        windowId: _e.sender.id, projectId: projectAttribution(root, loadProjects())
      }), { force })
      // fp 给渲染层比对：它手里已经有同一份指纹的图时，不必再换一次（换了会白白重算一遍领地聚合）
      return { ok: true as const, graph: r.value, fp: r.fp }
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) }
    }
  })

  // 符号级（第一期：文件内结构 ＋ 死代码清单）。
  // **和模块级共用同一道门槛**，不另写一遍「这个路径可不可信」。
  guardedHandle('codeGraph:symbols', async (_e, raw: unknown) => {
    const { root, force } = parseAnalyzeArg(raw)
    const gate = checkRoot(root)
    if (gate) return gate
    try {
      const r = await symbolCache.run(root, root, async () => {
        // 2026-09-13：提取搬进独立 Worker（tsSymbolsWorker.ts），按窗口归属经 runManagedTask 准入。
        // 原先在主进程同步 ts.createProgram，大项目整个界面冻几秒；现在主线程只等消息，
        // 取消 = terminate，预算随线程 exit 释放。工厂由 ?nodeWorker 打包，动态 import 只为不在启动期加载它。
        const { createSymbolsWorker } = await import('./tsSymbolsHost.ts')
        // **只有真的重新解析时才丢邻域那两份缓存**（命中缓存时图没变，邻域缓存仍然有效）。
        // 重新解析时把邻域那侧的 Program 也丢掉（它住在邻域线程里，丢 = 收掉那条线程）—— **两处各存一份 Program，
        // 只清一处的话「重新解析」之后邻域仍然是旧的**，而界面上看不出来
        neighborhood?.drop(root)
        // 语言服务器那侧也要清 —— **三处各存一份状态，只清一处的话**
        // 「重新解析」之后邻域仍然是旧的，而界面上看不出来
        const { dropLspClients } = await import('./lspProvider.ts')
        dropLspClients(root, _e.sender.id)
        return analyzeSymbolsManaged({
          root, windowId: _e.sender.id, projectId: projectAttribution(root, loadProjects()),
          // 一个核跑满 + TS Program 内存：估算，不是实测峰值。
          cost: analysisCost(),
          createWorker: workerData => createSymbolsWorker({ workerData, resourceLimits: WORKER_LIMITS })
        })
      }, { force })
      return { ok: true as const, graph: r.value, fp: r.fp }
    } catch (e) {
      return { ok: false as const, error: analysisError(e) }
    }
  })

  // 各语言服务器装没装、要不要项目配置。**界面上如实列出来** ——
  // 没装就说「装了 X 才能画 Y」，不静默降级。
  guardedHandle('codeGraph:providers', async (_e, raw: unknown) => {
    const root = typeof raw === 'string' ? raw : ''
    const gate = checkRoot(root)
    if (gate) return gate
    try {
      const { lspProviders } = await import('./lspProvider.ts')
      return {
        ok: true as const,
        providers: [
          { name: 'TypeScript（内置）', extensions: TS_EXTENSIONS, status: 'ready' as const },
          ...lspProviders(root)
        ]
      }
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) }
    }
  })

  // 邻域：谁调用了这个 / 这个调用了谁（第二期）。
  // **按 LSP 的形状收参**（0-based 行列）—— 见 `shared/symbolProvider.ts` 的文件头：
  // 以后接 clangd / sourcekit-lsp / pyright 时，这个 handler 只需要按扩展名
  // 换一个 provider，入参出参一个字不用改。
  guardedHandle('codeGraph:neighborhood', async (_e, raw: unknown) => {
    const p = (raw ?? {}) as { root?: unknown; ref?: unknown }
    const root = typeof p.root === 'string' ? p.root : ''
    const gate = checkRoot(root)
    if (gate) return gate
    const r = p.ref as { file?: unknown; line?: unknown; character?: unknown; name?: unknown } | undefined
    if (
      !r ||
      typeof r.file !== 'string' ||
      typeof r.line !== 'number' ||
      typeof r.character !== 'number' ||
      typeof r.name !== 'string'
    ) {
      // params 来自渲染层（unknown）。形状不对一律当没给 —— 不猜、不修补
      return { ok: false as const, error: tm('codegraph.err.symbolRefIncomplete') }
    }
    try {
      // ── 挑 provider：TS 走内置，其余走语言服务器 ────────────────────────
      // **这段就是第二期把抽象按 LSP 形状定死换来的** ——
      // 两条路的入参出参一模一样，这里只是按扩展名分流。
      const ext = r.file.slice(r.file.lastIndexOf('.')).toLowerCase()
      const ref = { file: r.file, line: r.line, character: r.character, name: r.name }
      if (TS_EXTENSIONS.includes(ext)) {
        // TS 不走 LSP：已经在依赖里的 typescript 包更快更准，且不用起进程 —— 但要在邻域线程里跑，不在主进程
        if (_e.sender.isDestroyed()) return { ok: false as const, error: tm('codegraph.err.windowClosed') }
        const svc = await neighborhoodService()
        const asked = svc.query(root, ref)
        // query 同步起好线程并登记了服务：把这个窗口 / 项目挂上去，关窗口、移除项目时跟着收
        observeSharedWindow(_e.sender, id => { cancelSessionStartsForWindow(id); sharedServices.releaseWindow(id) })
        if (neighborhoodServiceId) sharedServices.retain(neighborhoodServiceId, _e.sender.id, projectAttribution(root, loadProjects()))
        let n: Awaited<typeof asked>
        try {
          n = await asked
        } catch (e) {
          const code = (e as { code?: unknown } | null)?.code
          return { ok: false as const, error: code === 'ERR_WORKER_OUT_OF_MEMORY' ? tm('codegraph.err.tooBig') : tm('codegraph.err.nbStopped') }
        }
        if (!n) return { ok: false as const, error: tm('codegraph.err.symbolNotFound') }
        return { ok: true as const, neighborhood: n }
      }
      const { lspNeighborhood } = await import('./lspProvider.ts')
      if (_e.sender.isDestroyed()) return {ok:false as const,error:tm('codegraph.err.windowClosed')}
      observeSharedWindow(_e.sender,id=>{cancelSessionStartsForWindow(id);sharedServices.releaseWindow(id)})
      return await lspNeighborhood(root, ref, {windowId:_e.sender.id,projectId:projectAttribution(root,loadProjects())})
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) }
    }
  })
}
