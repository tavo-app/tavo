import { invalidateSendGlobals } from '../roomSendGlobals.ts'
// omp 引导链路的主进程侧：查状态、存服务商与 key、列模型、冒烟。
//
// **这是 `omp/` 底下唯一另一个允许 import electron 的文件**（另一个是 `launch.ts`）。
// 判据全在 `setupModel.ts`（纯函数、有单测），这一层只做 IO 与 IPC。
//
// ── 它是第三条不走 fsGuard 的写通道 ──────────────────────────────────────────
// 13-所有权矩阵那张表原话是「就这两条，多出第三条即红旗」—— 这就是第三条，
// 已登记。它的守卫**比 fsGuard 更窄**：落点只能在 `<userData>/omp/agent` 之内，
// 而且服务商 id 只允许 `[a-z0-9-]+`（它会被拼进环境变量名与文件路径）。
// 不套 fsGuard 的理由与另外两条相同：那份白名单是「项目根 ＋ 知识库根」，
// 这个目录整个在它之外，放宽 fsGuard 会把**所有**写通道的边界一起放宽。
import { BrowserWindow } from 'electron'
import { guardedHandle } from '../../ipcGuard'
import { execFile } from 'node:child_process'

import { readOmpUsage, writeManagedConfig } from './launch.ts'
import { hostPaths } from './host.ts'
import { probeContract, readContractReport, shouldProbe, writeContractReport } from './contract.ts'
import { OMP_PINNED_VERSION } from './paths.ts'
import { ompBaseEnv, ompBinPathOrNull } from './paths.ts'
import { ompModelSelector, safeApprovalMode } from './config.ts'
import { cachedOmpModels, invalidateOmpModels, peekOmpModels } from './modelProbe.ts'
import { mergeProviderChoice, readOmpSetup, writeOmpSetup, type OmpSetup } from './store.ts'
import {
  nextStepOf,
  ompLoggedInFrom,
  ompModelUsable,
  ompStateFrom,
  type OmpStatus,
  type OmpStep
} from './setupModel.ts'
import { ompAdapter } from '../adapters/omp.ts'
import { refreshCliCache } from '../session.ts'
import { cancelOmpLogin, ompLoginInFlight, startOmpLogin, submitOmpLogin, type OmpLoginState } from './login.ts'
import { completeOmpLogin, defaultOmpLoginSuccessDeps } from './loginSuccess.ts'
import { onOmpApprovalWrite } from '../../prefs.ts'

/** 渲染层要的那份状态。**形状照 `CliAuthState` 的前两个字段**（installed / status），
 *  好让 `blockedByAuth`、`.ac-authgate`、`CliStateLabel` 三处不改就能复用；
 *  但**不带 `cli` 字段** —— `CliAuthState['cli']` 是 `'claude' | 'codex'` 的字面联合，
 *  放宽它会把 `cliAuth/*`（承诺零改动的那批）一起拖下水。 */
type Res = { ok: true } | { ok: false; error: string }

/** 服务商 id 的守卫。**它会被拼进环境变量名与文件路径**，
 *  一个 `../` 就能写到 `<userData>/omp` 之外。
 *
 *  **不再要求在我们那份清单里**：omp 认识 70 家，订阅登录那条路要能选到它们全部
 *  （我们那份四家的清单只是「带取 key 链接的推荐位」）。所以判据从「在白名单里」
 *  放宽成「形状安全」—— 真不认识的 id，omp 自己会拒，那句话比我们编的准。 */
function safeProvider(id: unknown): string | null {
  return typeof id === 'string' && /^[a-z0-9.-]+$/.test(id) && id.length <= 64 ? id : null
}

async function statusOf(): Promise<OmpStatus> {
  const host = hostPaths()
  const setup = readOmpSetup(host.userData)
  const bin = ompBinPathOrNull(host)

  const peek = peekOmpModels(host)
  // 首启确认之前只读缓存（修订 1，裁定 3）：背景刷新会起 `omp models ls`。确认后 1.5 秒的预热会刷一次并广播 omp:statusChanged
  if (!peek.fresh && chosenNow()) refreshModelsInBackground()
  const models = peek.models
  const loggedIn = ompLoggedInFrom({
    models,
    providerId: setup.provider?.id,
    // 探测失败时才退回它 —— 探不到 ≠ 没登录
    hint: !!setup.provider?.loggedInAt
  })

  // **存量自愈**：老配置里存的是裸模型名（真机现场 `"model": "MiniMax-M3"`），
  // 补上 provider 前缀再对外报。不补的话用户继续 401，而界面上模型明明选着。
  const stored = ompModelSelector(setup.provider?.id, setup.provider?.model)
  // 存的模型 omp 现在还认吗。不认就当没选，把人送回选模型那步。
  const model = ompModelUsable(models, stored) ? stored : undefined

  // **入参只在一处拼**（`ompStateFrom`）。两侧各拼各的时曾经分叉过：
  // 判据一致、入参不一致 —— 单测全绿而真机全错。
  const step = nextStepOf(
    ompStateFrom({ installed: !!bin, provider: setup.provider?.id, loggedIn, model })
  )
  return {
    installed: !!bin,
    step,
    provider: setup.provider?.id,
    loggedIn,
    model,
    lastSmoke: setup.lastSmoke,
    // 洗一遍再对外：这份 JSON 用户手改得到，脏值不该让开关显示成一个不存在的档位
    approvalMode: safeApprovalMode(setup.approvalMode)
  }
}

/** 列这家服务商下能选哪些模型：`omp models ls --json`，**不为了列个模型去起一次真会话**
 *  （那要走完 initialize + session/new + close，在「还没配好」的机器上这一步本来就最容易失败）。
 *  探测与缓存只有一份，在 `modelProbe.ts`，启动页 / 工具栏的模型下拉（adapter 的 probeModels）也读它；
 *  这里登录成功、保存服务商时作废的是同一份缓存。 */
const invalidateModels = invalidateOmpModels
const cachedModels = (): ReturnType<typeof cachedOmpModels> => cachedOmpModels(hostPaths())

/** 启动后多久跑契约探针。放在启动路径之外：PTY、MCP 桥、首屏都在这之前。 */
const CONTRACT_PROBE_DELAY_MS = 8_000

/** 启动后多久预热模型探测。比契约探针早得多：它要把 `agent.db` / `models.db` 建出来
 *  （全新 / 刚升级的目录实测 **9.3 秒**，热了之后 0.3 秒），赶在用户真去点之前做完。
 *  又不放在 0ms：首屏那一两秒还在编译渲染层那块 6.7MB 的 bundle，别去抢。 */
const MODEL_WARM_DELAY_MS = 1_500

/** 这份清单刚换过没有 —— 只在真变了时才广播，免得每次背景刷新都让界面重渲染一遍 */
function modelsSignature(models: { id: string }[] | undefined): string {
  return models === undefined ? '∅' : models.map((m) => m.id).join('\u0000')
}
let lastBroadcast = '\u0001未取过'

/** 背景刷一次模型清单；变了就广播。**绝不让调用方等它。**
 *  同一份 userData 的并发在 `cachedOmpModels` 里已经去重，这里重复调用是安全的。 */
function refreshModelsInBackground(): void {
  void cachedModels()
    .then((models) => {
      const sig = modelsSignature(models)
      if (sig === lastBroadcast) return
      lastBroadcast = sig
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('omp:statusChanged')
      }
    })
    .catch(() => {})
}

/** 此刻做过首启选择没有（registerOmpSetupHandlers 注入；没注入 = 照旧，单测与老路径不变） */
let chosenNow: () => boolean = () => true

/** `whenFirstRunChosen`：首启选择确认之后（已确认过的当场）调一次；`firstRunChosen`：此刻确认过没有（index.ts 注入；首启 C 期任务 6，
 *  设计稿 4.1「omp models、契约探针挪到确认之后」；修订 1：omp:status 确认前只读缓存）。
 *  **注入而不 import prefs**：setup.ts 不该反过来依赖偏好模块 */
export function registerOmpSetupHandlers(o: { whenFirstRunChosen: (fn: () => void) => void; firstRunChosen: () => boolean }): void {
  chosenNow = o.firstRunChosen
  guardedHandle('omp:status', (): Promise<OmpStatus> => statusOf())

  // 设置里「权限与安全」的档位、旧的权限档切换，审批档是 prefs.ts 写的（omp-setup.json）：
  // 写完同样当场重写受管配置，与下面 omp:setApprovalMode 一致（2026-11-18）
  onOmpApprovalWrite(() => {
    try { writeManagedConfig(hostPaths()) } catch { /* omp 没装 / 校验不过：起会话那条必经路径还会再写 */ }
  })

  // **预热**（2026-11-14）：把 agent.db / models.db 的初始化挪到启动路径之外、也挪到用户动手之前。
  // 不加这一步的话，那 9.3 秒必然由第一个问 `omp:status` 的界面付 —— 而首启时同时有十几个在问。
  // 无条件跑（不像契约探针那样看报告是否过期）：这条要的不是报告，是那两个 DB 已经建好。
  // 新装要等首启确认之后才排（会起 omp models ls；确认前进程表里不许有它），从确认那一刻起算 1.5 秒
  o.whenFirstRunChosen(() => { setTimeout(() => refreshModelsInBackground(), MODEL_WARM_DELAY_MS).unref?.() })

  /** 改审批档位。**改完当场重写受管配置** —— 不然要等下一次
   *  saveProvider 或起会话才生效，用户会以为开关没用。
   *  （起会话那条路径也照读一遍，两处都写是有意的冗余：
   *  设置面板改完立刻生效，而起会话是那条谁也绕不开的必经之路。） */
  guardedHandle('omp:setApprovalMode', (_e, raw: unknown): Res => {
    const mode = safeApprovalMode((raw as { mode?: unknown } | null)?.mode)
    const host = hostPaths()
    try {
      invalidateSendGlobals()
      writeOmpSetup(host.userData, { ...readOmpSetup(host.userData), approvalMode: mode })
      writeManagedConfig(host)
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
    return { ok: true }
  })

  // 面板主动拉清单时**绕开缓存**：它多半正是刚登录完过来的，
  // 这时候给他一份 20 秒前的旧答案，就是让他盯着一个空列表发呆。
  guardedHandle('omp:listModels', async (): Promise<{ id: string; label: string }[]> => {
    invalidateModels()
    return (await cachedModels()) ?? []
  })

  /** 选定服务商与模型。**key 本身不经这里** —— 它由渲染层直接走
   *  `secrets:save` 存进密钥柜（与用户手填密钥同一条路），这一层只记「选了谁」。
   *  这么分是有意的：密钥的明文一次都不该多经过一个 IPC 通道。 */
  guardedHandle('omp:saveProvider', (_e, raw: unknown): Res => {
    const inp = (raw ?? {}) as { provider?: unknown; model?: unknown; thinking?: unknown }
    const id = safeProvider(inp.provider)
    if (!id) return { ok: false, error: '不认识这个模型服务商' }
    const host = hostPaths()
    const prev = readOmpSetup(host.userData)
    const next: OmpSetup = {
      ...prev,
      // **别在这里手拼这个对象。** 原来就是手拼的，`loggedInAt` 被静默丢掉 ——
      // 于是「登录成功 → 重选一次同一家 → 登录记录没了 → 再登」形成闭环。
      // 合并规则连同单测在 `store.ts`。
      provider: mergeProviderChoice(prev.provider, {
        id,
        model: typeof inp.model === 'string' ? inp.model : undefined,
        thinking: typeof inp.thinking === 'string' ? inp.thinking : undefined
      }),
      // 换了服务商 / 换了模型，上一次冒烟的结果就不再代表任何东西
      lastSmoke: undefined
    }
    try {
      invalidateSendGlobals()
      writeOmpSetup(host.userData, next)
      // 受管配置跟着重写一遍。**`providers` 恒为空**：
      // 上游 `model-registry.ts:1377-1379` 明写 `apiKey` 会
      // 「wins over OAuth tokens from the broker」—— 我们写任何一条进去，
      // 都等于用自己那套去顶掉 omp 刚存好的凭证（2026-09-02 那个 1004）。
      writeManagedConfig(host)
      // 换了服务商，「omp 认不认这家」这个答案当场就变了 —— 别让缓存把旧答案再端 20 秒
      invalidateModels()
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
    // 清 CLI 探测缓存：omp 的 available 不随这次变化，但 UI 那侧会重新拉一次状态，
    // 让「已配置」的标签立刻更新而不是等 60 秒 TTL。
    refreshCliCache()
    return { ok: true }
  })

  /** 这家服务商的 key 该存在哪个变量名下。渲染层拿它去调 `secrets:save`。 */
  // **`omp:keyVar` 删了。** 它回的是「这家的 key 存在密钥柜哪个变量名下」，
  // 而密钥柜那条路整个不存在了 —— 凭证由 omp 的 `auth-broker` 自己管。


  // ── 订阅登录 ────────────────────────────────────────────────────────────
  //
  // **和「填 API key」是并列的两种选择。** omp 认识 70 家，头几个正是最要紧的订阅
  // （Claude Pro/Max、ChatGPT Plus/Pro、智谱 GLM Coding Plan、Kimi、Copilot…）——
  // 订阅用户没有 API key，也不该被逼着去申请一把。

  /** omp 支持登录的服务商全名单（`auth-broker list --json`）。
   *  **从它那儿取而不是我们写死** —— 写死的清单会随上游更新而过期，
   *  而且「哪家能订阅登录」本来就该由 omp 说了算。 */
  guardedHandle('omp:listAuthProviders', (): Promise<{ id: string; name: string }[]> => {
    // **拿不到名单一律 reject，不再静默回 `[]`。**
    // 原来缺运行文件 / 命令报错 / 输出读不懂 / 名单为空，全都 resolve([])，
    // 渲染层分不清「真的一家都没有」和「没问成」，于是界面显示「没有匹配的服务商」，
    // 用户以为是自己搜错了；reject 才能让面板把「没加载出来」连同重试按钮摆出来。
    const host = hostPaths()
    const bin = ompBinPathOrNull(host)
    if (!bin) return Promise.reject(new Error('omp binary missing'))
    return new Promise((resolve, reject) => {
      execFile(bin, ['auth-broker', 'list', '--json'], { env: ompBaseEnv(host), timeout: 12_000 }, (err, stdout) => {
        if (err) return reject(err)
        try {
          const j = JSON.parse(stdout) as { id?: unknown; name?: unknown }[]
          const list = (Array.isArray(j) ? j : [])
            .map((x) => ({ id: String(x?.id ?? ''), name: String(x?.name ?? x?.id ?? '') }))
            .filter((x) => /^[a-z0-9.-]+$/.test(x.id))
          if (!list.length) return reject(new Error('omp returned no providers'))
          resolve(list)
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)))
        }
      })
    })
  })

  guardedHandle('omp:startLogin', (e, raw: unknown): { ok: boolean; error?: string } => {
    const provider = typeof raw === 'string' && /^[a-z0-9.-]+$/.test(raw) ? raw : null
    if (!provider) return { ok: false, error: '不认识这个服务商' }
    const wc = e.sender
    const onDestroyed = (): void => { cancelOmpLogin(wc.id) }
    wc.once('destroyed', onDestroyed)
    const result = startOmpLogin(hostPaths(), provider, (st: OmpLoginState) => {
      if (['done', 'failed', 'cancelled'].includes(st.phase)) wc.removeListener('destroyed', onDestroyed)
      // **成功的那一刻就落盘。** 由这边记而不是让渲染层回头调一次 IPC：
      // 观察到这件事的是主进程，让它自己记，中间少一个可能丢的往返。
      if (st.phase === 'done') completeOmpLogin(hostPaths().userData, provider, defaultOmpLoginSuccessDeps)
      // 只推给发起的那个窗口 —— 与 agentChat 的事件同一条纪律，不全窗口广播
      if (!wc.isDestroyed()) wc.send('omp:login', st)
    }, wc.id)
    if (!result.ok) wc.removeListener('destroyed', onDestroyed)
    return result
  })

  guardedHandle('omp:submitLogin', (e, raw: unknown): { ok: boolean; error?: string } =>
    typeof raw === 'string' ? submitOmpLogin(raw, e.sender.id) : { ok: false, error: '要提交的内容不能为空' }
  )

  guardedHandle('omp:cancelLogin', (e): { ok: boolean } => cancelOmpLogin(e.sender.id))

  guardedHandle('omp:loginInFlight', (e): OmpLoginState | null => ompLoginInFlight(e.sender.id))

  /** 订阅额度的原始数据（数据层用）。**不做任何裁剪之外的加工** ——
   *  额度条那条路走 `quotaStore`，这里是给「看一眼原始输出」用的。 */
  guardedHandle('omp:usage', async (): Promise<unknown> => {
    const ok = await ompAdapter.detect(hostPaths())
    return ok ? readOmpUsage(hostPaths()) : null
  })

  // 启动后再跑一次契约探针：后台、不阻塞、不上报。只在没有报告或报告过期（24h）时跑。
  // 它是「用户说 TAVO harness 坏了」时我们手里**唯一一份真实记录**（版本 / 模型数 / 厂商数），
  // 也是版本闸的输入（`versionGate.ts`）。探针失败不影响任何功能 —— 连日志都只留一行。
  // 同上：新装等首启确认之后才排（会起 omp --version / --help）
  o.whenFirstRunChosen(() => { setTimeout(() => {
    void (async () => {
      const host = hostPaths()
      if (!shouldProbe(readContractReport(host.userData), Date.now())) return
      const report = await probeContract(host)
      writeContractReport(host.userData, report)
      if (report.version && report.version !== OMP_PINNED_VERSION) {
        console.warn(`[omp] 契约报告：手里的二进制 ${report.version} ≠ 钉死 ${OMP_PINNED_VERSION}`)
      }
    })().catch(() => {})
  }, CONTRACT_PROBE_DELAY_MS).unref?.() })
}
