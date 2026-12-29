// omp 的模型清单：跑一次短命的 `omp models ls --json`（上游 `cli-commands.ts:135-139` 注册的子命令，
// `models-cli.ts:199-206` 在 json 模式直接吐 `{models:[…]}`）。**设置面板（setup.ts）和启动页 / 工具栏的模型下拉
// （adapter 的 probeModels → session.ts resolveAdapterModels）共用这一份**，缓存也只有一份。
//
// 2026-10-17 之前只有设置面板在问：omp adapter 没声明 probeModels，`modelCatalog.ts` 注释写着「omp 问 omp models --json」
// 却从没接上 —— 启动页的「启动模型」下拉对 omp 永远是空的（真实应用的 model-catalog.json 里只有 codex），
// 只能等会话起来、`session/new` 回 configOptions 之后工具栏才有清单；默认模型用不了的人在开第一句之前根本换不了模型。
//
// electron-free（同 transport.ts / launch.ts）：host 由调用方给，进程启动可注入，`node --test` 裸跑。
import { execFile } from 'node:child_process'

import type { ChatModelOption, HostPaths } from '../../../shared/agentChat.ts'
import { ompBaseEnv, ompBinPathOrNull } from './paths.ts'
import { ompModelsFromJson } from './config.ts'

export type OmpRunner = (
  bin: string,
  args: string[],
  opts: { env: Record<string, string>; timeout: number; maxBuffer: number },
  cb: (err: Error | null, stdout: string) => void
) => void

interface ProbeDeps {
  run?: OmpRunner
  binPath?: (host: HostPaths) => string | null
  timeoutMs?: number
}

const defaultRun: OmpRunner = (bin, args, opts, cb) => {
  execFile(bin, args, opts, (err, stdout) => cb(err, String(stdout ?? '')))
}

/** **`undefined` = 没探到**（二进制不在 / 起不来 / 超时），跟「探到了，一个都没有」是两件事：
 *  前者不该拿来否定用户，后者恰恰是「没凭证」的铁证。
 *  **值是 selector（`<provider>/<model>`），不是裸 id** —— 裸 id 交给 omp 它不知道走哪个 provider，
 *  拿空 Authorization 去请求（2026-09-02 那个 1004）。
 *  环境必须是 `ompBaseEnv`（关进我们自己的配置目录）：少一个变量读到的就是用户真实的 `~/.omp`。 */
export function probeOmpModels(host: HostPaths, deps: ProbeDeps = {}): Promise<ChatModelOption[] | undefined> {
  const bin = (deps.binPath ?? ompBinPathOrNull)(host)
  if (!bin) return Promise.resolve(undefined)
  const run = deps.run ?? defaultRun
  return new Promise((resolve) => {
    try {
      run(bin, ['models', 'ls', '--json'], { env: ompBaseEnv(host), timeout: deps.timeoutMs ?? 12_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
        resolve(err ? undefined : ompModelsFromJson(stdout))
      })
    } catch {
      resolve(undefined)
    }
  })
}

/** 探测结果的缓存。**设置面板每次拿焦点都会问一次**，每次探测约 0.55s —— 不缓存切个窗口就卡一下。
 *  TTL 短是有意的：它代表「omp 此刻认不认」，会因登录、换服务商、凭证过期而变；
 *  登录成功与保存服务商两处当场 `invalidateOmpModels()`，不等 TTL。
 *  按 userData 分开存：隔离实例 / 单测各问各的。 */
const TTL_MS = 20_000
const cache = new Map<string, { at: number; models: ChatModelOption[] | undefined }>()
/** 正在跑的那次探测（2026-10-19）：启动时每个 omp 对话节点各问一次 `omp:status` / 模型清单，
 *  缓存还空着时它们会同时各起一个 `omp models ls`（能效核下 `omp:status` 最长 11.8s）。同一份 userData 同时只跑一次。 */
const inflight = new Map<string, Promise<ChatModelOption[] | undefined>>()
/** 作废时 +1：作废之前起跑的那次回来不许回填（它可能早于登录 / 换服务商） */
let generation = 0

export async function cachedOmpModels(
  host: HostPaths,
  opts: ProbeDeps & { force?: boolean; now?: () => number } = {}
): Promise<ChatModelOption[] | undefined> {
  const now = opts.now ?? Date.now
  const key = host.userData
  const hit = cache.get(key)
  if (!opts.force && hit && now() - hit.at < TTL_MS) return hit.models
  const pending = inflight.get(key)
  if (!opts.force && pending) return pending
  const gen = generation
  const job = probeOmpModels(host, opts)
    .then((models) => {
      if (gen === generation) cache.set(key, { at: now(), models })
      return models
    })
    .finally(() => {
      if (inflight.get(key) === job) inflight.delete(key)
    })
  inflight.set(key, job)
  return job
}

/**
 * **不等探测的读法**（2026-11-14）。只读缓存、**自己绝不发起探测**，所以调用方能立刻回答。
 *
 * 上面那条 in-flight 去重（2026-10-19）治的是「同时起 N 次探测」；**没治「N 个调用方一起等那一次」**。
 * 这条才是首启卡死的真因，两个数字量出来的：
 *   · 全新 / 刚升级的 agent 目录，第一次 `omp models ls --json` 要 **9.3 秒**（在建 agent.db / models.db），热了之后 0.3 秒；
 *   · 真实日志里 **17 个 handler 在同一毫秒结束**（13 个 `omp:status` + 4 个 `modelCatalog`）—— 全排在同一次冷探测后面。
 * 于是十几个界面一起空转十秒。
 *
 * `fresh` 为假时**值照样给**：下游把 `undefined` 当「探测失败」，而 `ompLoggedInFrom` / `ompModelUsable`
 * 对它的处理本就是乐观回退（信我们自己记的 `loggedInAt` 与存下的模型）—— 所以给旧值、给 `undefined`
 * 都不会让界面闪成「还没配好」。调用方按 `fresh` 决定要不要在背景里刷一次。
 */
export function peekOmpModels(
  host: HostPaths,
  opts: { now?: () => number } = {}
): { models?: ChatModelOption[]; fresh: boolean } {
  const now = opts.now ?? Date.now
  const hit = cache.get(host.userData)
  if (!hit) return { models: undefined, fresh: false }
  return { models: hit.models, fresh: now() - hit.at < TTL_MS }
}

export function invalidateOmpModels(): void {
  generation++
  cache.clear()
  inflight.clear()
}
