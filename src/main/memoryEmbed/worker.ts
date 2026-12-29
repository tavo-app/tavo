// 记忆向量 embedder 的 Worker 入口。**零 electron**，node 直接跑（embedder.test.ts）。
//
// ── 推理栈怎么搭的（每一条都是为了「不装原生插件 + 运行时零出站」）────────────────────
// · `@huggingface/transformers` 的 node 入口顶层就 require('onnxruntime-node')（300MB 原生插件）与 sharp。
//   我们不装它们（package.json 的 overrides 把两者顶替成纯 JS 的 onnxruntime-common，不含任何原生代码），
//   所以**只能走它的 web 入口**（dist/transformers.web.js：fs / sharp / onnx-node 全被打包时剔掉）。
//   web 入口不在 exports 里，按 node 入口的路径找同目录的文件、用 file URL 动态 import。
// · 推理内核是 onnxruntime-web 的 node 版（ort.node.min.mjs，WASM），**先**挂到 globalThis[Symbol.for('onnxruntime')]，
//   transformers 见到它就不再挑别的后端。WASM 与它的 .mjs 加载器从随包目录读（ort/），单线程、不走 proxy worker。
// · web 入口在 node 里不读文件系统（useFS=false），模型文件全经 env.fetch 取 —— 我们给的 env.fetch **只认随包目录里的文件**，
//   其余一律拒绝。再加一道闸：本线程的 globalThis.fetch 与 http(s).request 也换成计数 + 抛错，
//   ready / result 把计数报回去，测试断言它是 0。
// · e5 约定：查询加 `query: `、入库文本加 `passage: `；mean pooling + L2 归一化；384 维。
import { parentPort, workerData } from 'node:worker_threads'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { EmbedWorkerData, EmbedWorkerReply, EmbedWorkerRequest } from './embedder.ts'
import { readEmbedManifest } from './modelPath.ts'

const { modelDir } = workerData as EmbedWorkerData
const root = path.resolve(modelDir)
let netAttempts = 0

// ── 出站闸：本线程任何网络调用都计数并失败 ──
globalThis.fetch = (async () => {
  netAttempts++
  throw new Error('embed worker 不联网')
}) as typeof fetch
for (const mod of [http, https] as { request: unknown; get: unknown }[]) {
  mod.request = mod.get = () => {
    netAttempts++
    throw new Error('embed worker 不联网')
  }
}

/** 只认 root 里的文件；路径或 file:// URL 都行。不在里面 / 不存在 → 404（transformers 对可选文件靠 404 判缺）。 */
async function localFetch(input: unknown): Promise<Response> {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : String((input as { url?: string })?.url ?? input)
  let p: string
  if (raw.startsWith('file:')) p = fileURLToPath(raw)
  else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    netAttempts++
    return new Response(null, { status: 403, statusText: 'remote disabled' })
  } else p = path.resolve(raw)
  if (p !== root && !p.startsWith(root + path.sep)) return new Response(null, { status: 404 })
  try {
    const buf = await fs.promises.readFile(p)
    return new Response(buf, { status: 200, headers: { 'content-length': String(buf.length) } })
  } catch {
    return new Response(null, { status: 404 })
  }
}

/** 打包态 require.resolve 给的是 app.asar 里的路径；这几个包在 asarUnpack 里，ESM import 走解包后的真文件，不依赖 asar 补丁。 */
function unpacked(p: string): string {
  const u = p.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2')
  return u !== p && fs.existsSync(u) ? u : p
}

type Extractor = (texts: string[], opts: { pooling: 'mean'; normalize: boolean }) => Promise<{ data: Float32Array; dims: number[] }>

async function load(): Promise<{ extractor: Extractor; dims: number }> {
  const m = readEmbedManifest(root)
  if (!m) throw new Error('manifest 缺失或不完整')
  const wasmDir = path.join(root, m.wasm.dir)
  const mjs = m.wasm.files.find((f) => f.name.endsWith('.mjs'))
  const wasm = m.wasm.files.find((f) => f.name.endsWith('.wasm'))
  if (!mjs || !wasm) throw new Error('manifest 里缺 WASM 文件')

  const req = createRequire(import.meta.url)
  const ort = (await import(pathToFileURL(unpacked(req.resolve('onnxruntime-web'))).href.replace(/ort\.node\.min\.js$/, 'ort.node.min.mjs'))) as {
    env: { wasm: Record<string, unknown>; logLevel?: string }
  }
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  ort.env.wasm.wasmPaths = { mjs: pathToFileURL(path.join(wasmDir, mjs.name)).href, wasm: pathToFileURL(path.join(wasmDir, wasm.name)).href }
  ort.env.wasm.wasmBinary = await fs.promises.readFile(path.join(wasmDir, wasm.name))
  ;(globalThis as Record<symbol, unknown>)[Symbol.for('onnxruntime')] = ort

  const nodeEntry = unpacked(req.resolve('@huggingface/transformers'))
  const webEntry = path.join(path.dirname(nodeEntry), 'transformers.web.js')
  // web 入口在模块求值时按 process.release.name === 'node' 定 IS_NODE_ENV；为真时它会走「node 下要文件路径给 onnxruntime-node」
  // 那条分支（getModelFile 的 return_path，只认 FileResponse），我们没有 onnxruntime-node，模型就加载不出来。
  // 所以**只在 import 这一下**把 release.name 换掉，让它按「非 node 的 JS 环境」初始化，import 完立刻还原。
  const release = Object.getOwnPropertyDescriptor(process, 'release')
  Object.defineProperty(process, 'release', { configurable: true, enumerable: true, value: { ...process.release, name: 'eas-embed-worker' } })
  let tf: { env: Record<string, unknown>; pipeline: (task: string, model: string, opts: Record<string, unknown>) => Promise<Extractor> }
  try {
    tf = await import(pathToFileURL(webEntry).href)
  } finally {
    if (release) Object.defineProperty(process, 'release', release)
  }
  Object.assign(tf.env, {
    allowRemoteModels: false,
    allowLocalModels: true,
    localModelPath: root + path.sep,
    useBrowserCache: false,
    useFSCache: false,
    useWasmCache: false,
    useCustomCache: false,
    fetch: localFetch
  })
  // 挂了 ORT_SYMBOL 后 transformers 的「支持的设备」表是空的，node 下默认又是 'cpu'（onnxruntime-node 才有），
  // 直接传任何设备名都会报 Unsupported device。按文件名给一个空设备 → 不指定执行后端，再显式要 wasm。
  const extractor = await tf.pipeline('feature-extraction', m.model.dir, {
    dtype: 'q8',
    device: { model: '' },
    session_options: { executionProviders: ['wasm'] }
  })
  return { extractor, dims: m.model.dims }
}

const prefix = (kind: EmbedWorkerRequest['kind']) => (kind === 'query' ? 'query: ' : 'passage: ')

const t0 = Date.now()
load().then(
  ({ extractor, dims }) => {
    parentPort!.postMessage({ type: 'ready', dims, loadMs: Date.now() - t0, netAttempts } satisfies EmbedWorkerReply)
    // 一次只跑一批：WASM 单线程，并发也是排队，不如在这里排得明白
    let chain = Promise.resolve()
    parentPort!.on('message', (msg: EmbedWorkerRequest) => {
      if (msg?.type !== 'embed') return
      chain = chain.then(async () => {
        const s = Date.now()
        try {
          const out = await extractor(msg.texts.map((t) => prefix(msg.kind) + t), { pooling: 'mean', normalize: true })
          const n = out.dims[0]
          const d = out.dims[out.dims.length - 1]
          if (d !== dims) throw new Error(`维度 ${d}，期望 ${dims}`)
          const vectors = Array.from({ length: n }, (_, i) => out.data.slice(i * d, (i + 1) * d))
          parentPort!.postMessage(
            { type: 'result', id: msg.id, vectors, ms: Date.now() - s, netAttempts } satisfies EmbedWorkerReply,
            vectors.map((v) => v.buffer)
          )
        } catch (e) {
          parentPort!.postMessage({ type: 'error', id: msg.id, error: String((e as Error)?.message ?? e) } satisfies EmbedWorkerReply)
        }
      })
    })
  },
  (e) => parentPort!.postMessage({ type: 'loadError', error: String((e as Error)?.message ?? e) } satisfies EmbedWorkerReply)
)
