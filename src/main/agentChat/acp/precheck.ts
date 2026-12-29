// 只握手的预检（ACP 通用化 P2b 任务 5，给 P2c-2 的「检测 / 重新检测」）。三样东西：
//
//   · `openBareAcp(profiles, deps, on)`：起一个只有自己看得见的 agent 进程，检测与没开对话的浏览器登录（`cliLogin.ts`）共用。经启动声明的 `launch()` 起 ——
//     `mcpEnv: {}`、`finalizeEnv` 恒等、`onStopped` 空，所以**不签任何令牌、不带任何 `EAS_*`、不带 MCP**；cwd 是 `makeTempDir()` 给的空临时目录。
//     协议层用同一个 transport（`createAcpLive`，由调用方注入）的 `handshakeOnly()`：initialize + session/new，**不发任何 prompt** ——
//     transport 的队列一直是空的，握手完 pump() 什么都不发，本文件也从不调 deliver。事件只进调用方给的私有接收器，不往任何会话或界面推。
//     `end()` = 关会话（对方声明了能关就发 session/close、等回包最多 2 秒；待登录 / 没建成的直接结束）、结束进程、等它退出（有上限）、删临时目录；
//     先软后硬：等不到它退出就 `kill(true)`（SIGKILL）。软的只发一次。
//     启动声明的预检不过（没实测过 / 拦不住生图）→ unverified；沿 PATH 没找到程序（启动声明回 `notInstalled`）→ not-installed —— 这两种不起进程。
//   · `precheckAcp(profiles, deps)`：用它握一次手就走。握手做完（onReady）→ ready；会话那一步报要登录 / 要配置（transport 进待登录）→ login / setup，
//     登录方式一并带回；致命错误（协议版本不对、对方报错、进程半路退出……）→ failed；`timeoutMs` 到点 → failed。
//     预检进程不经会话预算、不进资源面板（短命，不同家同时最多两个）；**没有 Seatbelt 沙箱、也不断网**（P2c-2 别写成「和 P1 探针同一套限制」）。
//     会话路径和这里不同：会话的待登录 / 待配置留着进程等登录或重连（transport 的 `phase: 'auth'`），预检自己用完就结束进程。
//     撤掉（`opts.signal`）→ 当场结束进程、删临时目录，回 cancelled。
//   · `createAcpPrecheck(o)`：IPC `agentChat:acpPrecheck` / `agentChat:acpPeek` 背后那层（会话层 `registerAgentChatHandlers` 接线）。每次先现读开关与已放出名单（`agentsFlag.ts`）：
//     开关关 → disabled；不在已放出名单（含内置三家、谁都不认识的 id）或拿不到通用声明 → unverified —— 这两种不跑、不记。
//     **检测**（`check`）：最近一次结论（ok 与 failed 连原因）都记着，但只有 ok 当缓存用、failed 同时作废旧的 ok；没装 / 闸没过 / 撤掉的不记。
//     同一家同时只跑一个。`force: true` = **从现在起重新跑一次**：已经开跑的那次先等它完、再跑一次（等的时候不占名额，期间来的多个 force
//     合并成一次），还没开跑的直接并进去。不带 force 的：有 force 在等 / 在排 / 在跑就并进那次（不给更早的缓存），否则有缓存给缓存、没有就并进在跑的。
//     不同家同时最多 `PRECHECK_MAX_PARALLEL` 个，其余排队，开跑时刻从真正开跑算。
//     **以会话为准**（任务 5 复核 ① ②，对称判据）：比的是会话最近一次报的
//     登录态与时刻（`acpState.sessionAuthOf`，只在内存里、每次报都更新时刻——落盘那份的 `at` 只在变了时才动，拿它比会漏掉「本来就是 ready」）。
//     缓存那次开跑之后会话报过、且和缓存的结论不同 → 缓存作废（终端登录后会话握手成功 → 不再报「要登录」；缓存是 ready、之后会话报要登录 → 也作废）；
//     ok 的结论写进 acp-state.json，但跑的期间会话报过（时刻不早于开跑）就不写。就绪的那次连它报的模型清单一起记（先记清单、再写登录态、再推）。
//     **只读状态**（`peek`，绝不起进程）：有结论且没作废 → 结论（带登录方式）；作废了 → 会话报的；没有结论 → 上次启动记下的；都没有 → unknown。
//     正在检测 / 排着 / 正在登录（`beginLogin` 登记的）带 `busy`。
//     **推送**（`onChange`）：`peek` 读到的东西变了就推，一样就不推 —— 一次落定顺带写了 acp-state 也只推一次；后面还排着 force 的那次落定不记、不推。
//     **给登录用的口子**（P2c-2 任务 2）：`loginPlan` 查最近一次结论里那种登录方式怎么做（带参数与环境，**只在主进程里用，不经 IPC**）；
//     `beginLogin(id, 'agent')` = 它自己开浏览器登录，这期间 `check` 不另起进程、回最近一次的状态（还没有就 cancelled），注销时说有没有人要过检测；
//     终端型登录期间照常检测。检测与登录起的进程都经 `track` 登记，`dispose(hard?)` 一处全收。
//
// electron-free、不 import mcpBridge（`acp/electronFree.test.ts` 钉着）；目录、transport、时钟都可注入，单测不起进程。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { AcpAuthMethodView, AcpPeekResult, AcpPrecheckResult, ChatEvent, HostPaths } from '../../../shared/agentChat.ts'
import { isBuiltinAgentId } from '../../../shared/agentIds.ts'
import { tm } from '../../../shared/i18n/current.ts'
import { acpAgentsEnabled, releasedAcpDecls } from './agentsFlag.ts'
import type { AcpAuthState, AcpStateEntry } from './acpState.ts'
import type { AcpAuthPlan } from './auth.ts'
import type { AcpProfiles } from './profile.ts'
import { acpProfilesFor } from './profiles.ts'
import { safeText } from './sanitize.ts'
import type { AcpLive, AcpProcess, createAcpLive } from './transport.ts'

export type PrecheckResult = AcpPrecheckResult
type Refused = Extract<PrecheckResult, { ok: false }>

/** 握手的总上限（rulings-v2 R18：覆盖 npm 装的 node 型 agent 冷启动；太短会把慢机器误报成「检测失败」，P2d 真机时再调） */
export const PRECHECK_TIMEOUT_MS = 20_000
/** 不同家同时最多检测几个，其余排队（登录不占这个名额） */
export const PRECHECK_MAX_PARALLEL = 2
/** 关会话之后等 transport 真正发出 SIGTERM 的上限：它等对方回 session/close 最多 2 秒，再多给 1 秒；到点还没发就自己发 */
const TERM_WAIT_MS = 3_000
/** 发出 SIGTERM 之后给它多久自己退（可能正在写凭证），到点才 SIGKILL。**从真正发出的那一刻起算**，不从关会话那一刻算 */
const EXIT_GRACE_MS = 3_000
/** SIGKILL 之后再等这么久：只为删临时目录时它已经不在了 */
const HARD_EXIT_WAIT_MS = 1_000
/** 给人看的那句（可能带对方 stderr 的尾巴）收成一行、按码点截断 */
const MESSAGE_MAX = 500

export interface PrecheckDeps {
  host: HostPaths
  /** 新建一个空目录作这次的 cwd（产品里是系统临时目录下的，见 `precheckTempDirs`） */
  makeTempDir(): string
  /** 用完整个删掉 */
  removeDir(dir: string): void
  /** transport 的 `createAcpLive`（注入：单测换假的进程，不换协议层） */
  createLive: typeof createAcpLive
  /** 握手时报给对方的客户端版本（`app.getVersion()` 要 electron，由会话层给） */
  clientVersion: string
  timeoutMs: number
  log?(msg: string): void
  /** 登记起好的进程，退出应用时一起收（`AcpPrecheckService.track`）。回来的函数注销它 */
  track?(kill: KillOwned): () => void
  /** 结论是 ok 时交出登录方式怎么做（带参数与环境，只在主进程里用） */
  onPlans?(plans: readonly AcpAuthPlan[]): void
  /** 握手做完时交出它报的模型清单（最后一条 `capabilities`）；要登录 / 没报清单的不交 */
  onModels?(e: ChatEvent): void
}

/** 结束一个登记过的进程：`hard`（只认严格的 true）= SIGKILL */
export type KillOwned = (hard: boolean) => void

/** 产品里的空临时目录：系统临时目录下新建、用完整个删掉 */
export const precheckTempDirs: Pick<PrecheckDeps, 'makeTempDir' | 'removeDir'> = {
  makeTempDir: () => fs.mkdtempSync(path.join(os.tmpdir(), 'acp-precheck-')),
  removeDir: (dir) => fs.rmSync(dir, { recursive: true, force: true })
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))
/** 对方给的话收成一行、去掉危险字符、截断（检测与登录给人看的原因共用） */
export const oneLine = (message: string): string => safeText(message.replace(/\s+/g, ' ').trim(), MESSAGE_MAX)
const failed = (message: string): Refused => ({ ok: false, reason: 'failed', message: oneLine(message) })
const cancelled = (): Refused => ({ ok: false, reason: 'cancelled' })
const views = (methods: readonly AcpAuthMethodView[]): AcpAuthMethodView[] => methods.map((m) => ({ ...m }))

export interface BareAcp {
  /** 过闸、建目录、起进程、开始握手。起不来回原因（这时还没有进程，照样要 `end()` 删目录） */
  start(): Refused | undefined
  /** transport；没起来是 undefined */
  live(): AcpLive | undefined
  /** 进程真退出；没起来 / 不报退出的是 undefined */
  exited(): Promise<void> | undefined
  /** 关会话、结束进程、等它退出、删临时目录。`signal` 撤掉的不等对方回 session/close，中途撤也算 */
  end(signal?: AbortSignal): Promise<void>
}

/** 起一个只有自己看得见的 agent 进程，见文件头 */
export function openBareAcp(profiles: AcpProfiles, deps: PrecheckDeps, on: { emit(e: ChatEvent): void; ready(): void }): BareAcp {
  const { launch, protocol } = profiles
  const log = (m: string): void => deps.log?.(`${protocol.logTag} 预检：${m}`)
  let dir: string | undefined
  let proc: AcpProcess | undefined
  let live: AcpLive | undefined
  let untrack: () => void = () => {}
  let termed = false
  let sayTermed: () => void = () => {}
  const sigterm = new Promise<void>((resolve) => (sayTermed = resolve))

  /** 包一层：知道软的结束真正发出去是哪一刻（硬结束的宽限从那时起算，见 `exited`；transport 要等对方回 session/close，会晚最多 2 秒），
   *  并且软的只发一次（`AcpProcess.kill()` 就是一个 SIGTERM）—— 退出应用时登记表与撤掉检测会各说一次 */
  const wrap = (raw: AcpProcess): AcpProcess => ({
    ...raw,
    get completed() {
      return raw.completed
    },
    kill(hard) {
      if (hard === true) return raw.kill(true)
      if (termed) return
      termed = true
      sayTermed()
      raw.kill()
    }
  })

  const start = (): Refused | undefined => {
    // 起进程前的闸同起会话（`makeAcpLive` 的 open()）：没实测过 / 拦不住生图的不起
    const gate = launch.preflight(deps.host)
    if (!gate.ok) return { ok: false, reason: 'unverified', message: gate.message }
    // 建它自己的隔离目录（通用声明只建目录、不写受管配置）：预检看到的登录状态和会话看到的是同一份
    try {
      launch.prepare(deps.host, { guidanceEnabled: false, cloudPreferred: false })
    } catch (e) {
      return failed(launch.prepareFailed(errText(e), e))
    }
    try {
      dir = deps.makeTempDir()
      // 不签令牌（finalizeEnv 恒等）、不带桥的端口 / 租约 / 项目（mcpEnv 空）、停了也没东西要收（onStopped 空）、不带系统提示
      const got = launch.launch({
        cwd: dir,
        host: deps.host,
        systemPrompt: undefined,
        roleBounds: undefined,
        approvalMode: undefined,
        cloudPreferred: false,
        model: undefined,
        removeTools: [],
        mcpEnv: {},
        finalizeEnv: (env) => env,
        onStopped: () => {},
        onLaunchArgs: () => {}
      })
      if (!got.ok) return got.notInstalled ? { ok: false, reason: 'not-installed', message: got.message } : failed(got.message)
      const started = wrap(got.proc)
      proc = started
      untrack = deps.track?.((hard) => started.kill(hard)) ?? untrack
      // 进程已经起好：transport 只在这次握手要一次（通用声明不做工具自愈重试），再要就说进程不在
      let handed = false
      live = deps.createLive(
        {
          open: () => {
            if (handed) return { ok: false, message: protocol.texts.notRunning(), setup: false }
            handed = true
            return { ok: true, proc: started }
          },
          emit: on.emit,
          log: (m) => deps.log?.(m),
          clientVersion: deps.clientVersion,
          // 不带 MCP：session/new 的 mcpServers 是空表
          mcpServers: () => [],
          now: () => Date.now(),
          onReady: on.ready
        },
        dir,
        { profile: protocol, idPrefix: 'precheck:' }
      )
      live.handshakeOnly()
      return undefined
    } catch (e) {
      return failed(errText(e))
    }
  }

  const end = async (signal?: AbortSignal): Promise<void> => {
    // 关会话、结束进程（握手失败那条 transport 已经结束过；超时 / 待登录 / ready 都在这里结束）；transport 没建成、或 close() 抛错就直接结束。
    // 每一步各自兜住（最终评审 B 的 M5）：哪一步抛错只记日志，照样往下等进程退出、删临时目录——「一定结束进程、一定删」不能被前一步打断
    let closed = false
    // 撤掉的不等对方回 session/close。收尾等退出的期间才撤：再关一次 = transport 把延后的那次结束提前到现在
    const closeLive = (): void => live?.close(signal?.aborted ? { immediate: true } : undefined)
    const hurry = (): void => {
      try {
        closeLive()
      } catch (e) {
        log(`撤掉时关会话出错：${errText(e)}`)
      }
    }
    if (live) {
      try {
        closeLive()
        closed = true
      } catch (e) {
        log(`关会话出错，直接结束进程：${errText(e)}`)
      }
    }
    if (!signal?.aborted) signal?.addEventListener('abort', hurry, { once: true })
    if (!closed && proc) {
      try {
        proc.kill()
      } catch (e) {
        log(`结束进程出错：${errText(e)}`)
      }
    }
    if (proc) {
      try {
        await exited(proc, sigterm, log)
      } catch (e) {
        log(`等进程退出出错：${errText(e)}`)
      }
    }
    signal?.removeEventListener('abort', hurry)
    // 硬结束之后还没退的留在登记表里：退出应用时再收一次
    if (proc?.completed) void proc.completed.then(untrack, untrack)
    else untrack()
    if (dir === undefined) return
    try {
      deps.removeDir(dir)
    } catch (e) {
      log(`删不掉临时目录：${errText(e)}`)
    }
  }

  return { start, live: () => live, exited: () => proc?.completed, end }
}

/** `opts.signal` 撤掉这次检测：还没开始 → 什么都不起；握手中 → 回 cancelled；已经有结论、在收尾 → 结论照回，只是不再等对方回包。
 *  三种都照样结束进程、删临时目录 */
export async function precheckAcp(profiles: AcpProfiles, deps: PrecheckDeps, opts: { signal?: AbortSignal } = {}): Promise<PrecheckResult> {
  const { protocol } = profiles
  const { signal } = opts
  if (signal?.aborted) return cancelled()
  let settle: (r: PrecheckResult) => void = () => {}
  // 先到的算数，之后的一律不认
  const conclusion = new Promise<PrecheckResult>((resolve) => (settle = resolve))
  // 私有接收器：事件一条都不往外推。要登录 / 要配置与致命错误在这里变成结论
  const bare = openBareAcp(profiles, deps, {
    emit: (e) => {
      if (e.k === 'auth.required') settle({ ok: true, authState: e.need, methods: views(e.methods) })
      else if (e.k === 'error' && e.fatal) settle(failed(e.message))
      else if (e.k === 'capabilities') listed = e
    },
    ready: () => settle({ ok: true, authState: 'ready', methods: (bare.live()?.authPlans() ?? []).map((p) => ({ ...p.view })) })
  })
  let listed: ChatEvent | undefined
  const onAbort = (): void => settle(cancelled())
  const timer = setTimeout(() => settle(failed(tm('errCore.acp.precheckTimeout', { agent: protocol.agentName(), seconds: Math.ceil(deps.timeoutMs / 1000) }))), deps.timeoutMs)
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const result = bare.start() ?? (await conclusion)
    if (result.ok) deps.onPlans?.(bare.live()?.authPlans() ?? [])
    if (result.ok && result.authState === 'ready' && listed) deps.onModels?.(listed)
    return result
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
    await bare.end(signal)
  }
}

/** 等进程真退出（有上限）。`sigterm` = 软的结束真正发出去了：transport 先等对方回 session/close，所以先等到它，再给 `EXIT_GRACE_MS`；
 *  到点还在 = 它不理 SIGTERM，硬的再来一次（P2b 下游 22），再等一小会儿就不管了 —— 预检不能被一个不退的进程拖住 */
async function exited(proc: AcpProcess, sigterm: Promise<void>, log: (m: string) => void): Promise<void> {
  const { completed } = proc
  if (!completed) return
  const gone = completed.then(() => 'gone' as const)
  const firstWithin = async <T>(ms: number, ...what: Promise<T>[]): Promise<T | 'late'> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const first = await Promise.race<T | 'late'>([
      ...what,
      new Promise<'late'>((resolve) => {
        timer = setTimeout(() => resolve('late'), ms)
      })
    ])
    clearTimeout(timer)
    return first
  }
  const step = await firstWithin<'gone' | 'sent'>(TERM_WAIT_MS, gone, sigterm.then(() => 'sent' as const))
  if (step === 'gone') return
  if (step === 'late') {
    log(`关会话 ${TERM_WAIT_MS / 1000} 秒了还没结束进程，直接结束它`)
    proc.kill()
  }
  if ((await firstWithin(EXIT_GRACE_MS, gone)) === 'gone') return
  log(`发出 SIGTERM ${EXIT_GRACE_MS / 1000} 秒了还没退出，强制结束`)
  proc.kill(true)
  await firstWithin(HARD_EXIT_WAIT_MS, gone)
}

/** 登录怎么进行：'agent' = 它自己开浏览器（它的进程一直开着，别再另起一个）；'terminal' = 在登录终端里 */
export type LoginKind = 'terminal' | 'agent'

export interface AcpPrecheckService {
  /** IPC `agentChat:acpPrecheck(cliId, opts?)`：`opts.force === true`（只认严格的 true）= 从现在起重新跑一次 */
  check(cli: unknown, opts?: unknown): Promise<PrecheckResult>
  /** IPC `agentChat:acpPeek(cliId)`：只读状态，绝不起进程 */
  peek(cli: unknown): AcpPeekResult
  /** acp-state 那边有动静（落盘的登录态变了 / 会话又报了一次）：`peek` 读到的变了才推 */
  noteAuth(id: string): void
  /** 这种登录方式怎么做：过两道闸、最近一次结论（没作废的）里有它才给。带参数与环境，只在主进程里用 */
  loginPlan(cli: unknown, methodId: unknown): { id: string; profiles: AcpProfiles; plan: AcpAuthPlan } | undefined
  /** 登记「这家正在登录」（`busy: 'login'`），回来的函数注销它（多调几次只算一次），并说这期间有没有人要过检测、被挡下了
   *  （只有 'agent' 型挡，见文件头；调用方收完尾替他们补一次）。一家同时只许登一处，那把锁在 `loginPty.ts` 的 `createLoginLocks` */
  beginLogin(id: string, kind?: LoginKind): () => boolean
  /** 登记一个检测 / 登录起的进程，`dispose` 时一起收。已经 dispose 过的当场结束 */
  track(kill: KillOwned): () => void
  /** `dispose` 过了：什么都别再起 */
  disposed(): boolean
  /** 退出应用：不再起任何检测与登录；在跑的撤掉，排着的、等着的立刻回 cancelled，之后的 `check` 也是；登记过的进程全部结束。
   *  第一拍软的，第二拍 `hard`（只认严格的 true）= SIGKILL 还没退的 */
  dispose(hard?: boolean): void
}

/** 一次检测。`started` 从真正交给 `run` 那一刻算（排队、等前一次的时候都是 false） */
interface Job {
  id: string
  profiles: AcpProfiles
  /** 有带 force 的调用方在等它（自己就是 force 起的，或没开跑时并进来一个）：之后不带 force 的也并进来 */
  force: boolean
  started: boolean
  startedAt: number
  plans: readonly AcpAuthPlan[]
  models?: ChatEvent
  ctrl: AbortController
  promise: Promise<PrecheckResult>
  resolve(r: PrecheckResult): void
}
interface Concluded {
  result: PrecheckResult
  startedAt: number
  plans: readonly AcpAuthPlan[]
}

export function createAcpPrecheck(o: {
  /** 真去检测一次（产品里 = `precheckAcp(profiles, { …, ...hooks }, { signal })`）。抛错按 failed */
  run(profiles: AcpProfiles, signal: AbortSignal, hooks: Required<Pick<PrecheckDeps, 'track' | 'onPlans' | 'onModels'>>): Promise<PrecheckResult>
  /** 检测出「没装」（产品里 = 作废 listClis 的 60 秒缓存）。**在推送之前调** */
  onNotInstalled?(id: string): void
  /** 收尾某一步抛错时记一笔（产品里 = 会话层的日志） */
  log?(msg: string): void
  /** 会话最近一次报的登录态与时刻（产品里 = `acpState.sessionAuthOf`：只在内存里、每次报都更新时刻；预检自己写的不算） */
  sessionAuthOf(id: string): Pick<AcpStateEntry, 'authState' | 'at'> | undefined
  /** acp-state.json 里记着的登录态（产品里 = `acpState.authStateOf`）：这次启动还没检测过时给 `peek` 用 */
  savedAuthOf(id: string): AcpAuthState | 'unknown'
  /** 把 ok 的结论写进 acp-state.json（产品里 = `acpState.noteAuthState`） */
  record(id: string, authState: AcpAuthState): void
  /** 就绪的那次它报的模型清单，写进 acp-state.json（产品里 = `acpState.noteEvent`）。不记的话，登好之后没开过新会话，新对话的清单就还是登录前的
   *  （P2d 真机：OpenCode 登完 DeepSeek，要等下一个会话开成才多出它的模型）。**在写登录态与推送之前调**：收到推送的界面紧接着就来读。
   *  `startedAt` = 这次检测几点开跑：登录前就开着的对话再报它那份旧的，盖不掉这份；检测途中新开的对话报的，也不被这份盖掉 */
  noteModels?(id: string, e: ChatEvent, startedAt: number): void
  /** `peek` 读到的变了（产品里 = 推 `agentChat:acpAuthChanged` 给所有窗口）。抛错不影响检测 */
  onChange?(id: string): void
  /** 和 acp-state 用同一个钟（产品里两边都是 Date.now） */
  now?: () => number
  /** 只给测试：这家的两份声明。缺省 = `acpProfilesFor`（单参数，缺省声明经开关来源读） */
  profilesFor?: (id: string) => AcpProfiles | undefined
}): AcpPrecheckService {
  const now = o.now ?? Date.now
  const profilesFor = o.profilesFor ?? ((id: string): AcpProfiles | undefined => acpProfilesFor({ id, transport: 'acp' }))
  /** 最近一次结论：ok 与 failed。没装、闸没过、撤掉的不进来 */
  const last = new Map<string, Concluded>()
  /** 每家此刻的那次：在跑，或在 `line` 里等名额 */
  const current = new Map<string, Job>()
  /** 等 `current` 完了再跑的 force（每家最多一次，不在 `line` 里 = 不占名额） */
  const following = new Map<string, Job>()
  /** 等名额的，先来先跑 */
  const line: Job[] = []
  let active = 0
  /** 登记着的登录。按登记算、不按家算：旧的那次放手晚了，不能把后来那次放掉 */
  const logins = new Set<{ id: string; kind: LoginKind; wanted: boolean }>()
  const loginOf = (id: string, kind?: LoginKind) => [...logins].find((l) => l.id === id && (kind === undefined || l.kind === kind))
  /** 检测与登录起的、还没退的进程 */
  const owned = new Set<KillOwned>()
  /** 上一次推出去（或第一次被读走）时 `peek` 的样子 */
  const shown = new Map<string, string>()
  let disposed: 'no' | 'soft' | 'hard' = 'no'

  /** 两道闸，每次现读：只给已放出的 ACP agent（内置三家、不认识的、没放出的都按「不在名单」） */
  const gate = (cli: unknown): { id: string; profiles: AcpProfiles } | { refused: { ok: false; reason: 'disabled' | 'unverified' } } => {
    if (!acpAgentsEnabled()) return { refused: { ok: false, reason: 'disabled' } }
    const id = typeof cli === 'string' ? cli : ''
    const listed = id !== '' && !isBuiltinAgentId(id) && releasedAcpDecls().some((d) => d.id === id)
    const profiles = listed ? profilesFor(id) : undefined
    if (!profiles || profiles.launch.builtin) return { refused: { ok: false, reason: 'unverified' } }
    return { id, profiles }
  }
  /** 那次开跑之后会话报过登录态、且和结论不同 → 以会话为准、作废（对称：ready 的结论遇上会话报 login / setup 也作废） */
  const stale = (id: string, c: Concluded): boolean => {
    const s = o.sessionAuthOf(id)
    if (!s || s.at < c.startedAt) return false
    return !(c.result.ok && c.result.authState === s.authState)
  }
  /** 三级取值，不比时间：检测自己也往 acp-state 写、时刻更晚，比时间会把第一次查出来的登录方式丢掉 */
  const stateOf = (id: string): AcpPeekResult => {
    const c = last.get(id)
    if (c && !stale(id, c)) return c.result
    const authState = (c && o.sessionAuthOf(id)?.authState) ?? o.savedAuthOf(id)
    return authState === 'unknown' ? { ok: false, reason: 'unknown' } : { ok: true, authState, methods: [] }
  }
  /** 浏览器登录期间不另起进程，检测就回这个：眼下知道的；什么都不知道 = 让位给登录、撤掉了 */
  const insteadOfRun = (id: string): PrecheckResult => {
    const { busy: _busy, ...state } = stateOf(id)
    return !state.ok && state.reason === 'unknown' ? cancelled() : (state as PrecheckResult)
  }
  const viewOf = (id: string): AcpPeekResult => {
    const busy = loginOf(id) ? ('login' as const) : current.has(id) ? ('checking' as const) : undefined
    return { ...stateOf(id), ...(busy ? { busy } : {}) }
  }
  /** 变了才推：先把内部状态全改好再调它，一次落定里调几次都只推一次 */
  const touch = (id: string): void => {
    const g = gate(id)
    const refused = 'refused' in g ? g.refused : undefined
    // 开关中途关掉：读走过它状态的界面还在等落定，说一声（它读到的就是「没打开」）；没人读过的不推 —— 一直关着 = 今天
    if (refused && !shown.has(id)) return
    const seen = JSON.stringify(refused ?? viewOf(id))
    if (shown.get(id) === seen) return
    shown.set(id, seen)
    // 推不出去（窗口正在关）不影响检测本身
    guarded(id, '推送', () => o.onChange?.(id))
  }
  /** 收尾的每一步各自兜住：哪一步抛错都记日志，不许挡住后面的步骤、等结论的调用方、排着的别家 */
  const guarded = (id: string, what: string, step: () => void): void => {
    try {
      step()
    } catch (e) {
      o.log?.(`[acp] 检测 ${id}：${what}出错：${errText(e)}`)
    }
  }
  const track = (kill: KillOwned): (() => void) => {
    owned.add(kill)
    if (disposed !== 'no') guarded('', '结束进程', () => kill(disposed === 'hard'))
    return () => void owned.delete(kill)
  }

  const newJob = (id: string, profiles: AcpProfiles, force: boolean): Job => {
    let resolve: (r: PrecheckResult) => void = () => {}
    const promise = new Promise<PrecheckResult>((r) => (resolve = r))
    return { id, profiles, force, started: false, startedAt: 0, plans: [], ctrl: new AbortController(), promise, resolve }
  }
  const pump = (): void => {
    while (active < PRECHECK_MAX_PARALLEL) {
      const job = line.shift()
      if (!job) return
      active++
      void Promise.resolve()
        .then(() => {
          if (job.ctrl.signal.aborted) return cancelled()
          job.started = true
          job.startedAt = now()
          return o.run(job.profiles, job.ctrl.signal, { track, onPlans: (plans) => void (job.plans = plans), onModels: (e) => void (job.models = e) })
        })
        .catch((e: unknown) => failed(errText(e)))
        .then((r) => settle(job, r))
    }
  }
  const settle = (job: Job, r: PrecheckResult): void => {
    const { id, startedAt } = job
    const result = job.ctrl.signal.aborted ? cancelled() : r
    active--
    try {
      const follow = following.get(id)
      if (follow) {
        // 后面还排着 force：这次是它之前开跑的，不记、不写、不推（免得把界面带回登录前的旧结论），busy 接着是「检测中」
        following.delete(id)
        current.set(id, follow)
        line.push(follow)
        return
      }
      current.delete(id)
      if (result.ok || result.reason === 'failed') last.set(id, { result, startedAt, plans: job.plans })
      else if (result.reason !== 'cancelled') last.delete(id) // 没装 / 闸没过：不记，但之前的结论也不算数了
      // 没装：先作废 listClis 的 60 秒缓存、再推 —— 反过来的话界面收到推送紧接着读清单，读到的还是「装着」
      if (!result.ok && result.reason === 'not-installed') guarded(id, '作废清单缓存', () => o.onNotInstalled?.(id))
      const { models } = job
      if (result.ok && result.authState === 'ready' && models) guarded(id, '写模型清单', () => o.noteModels?.(id, models, job.startedAt))
      // 跑的期间会话报过登录态（时刻不早于开跑）：以会话为准，这次的结论不写（不同的话读的时候作废）
      guarded(id, '写登录态', () => {
        const s = o.sessionAuthOf(id)
        if (result.ok && !(s && s.at >= startedAt)) o.record(id, result.authState)
      })
      guarded(id, '看要不要推', () => touch(id))
    } finally {
      // 上面出什么错都走到这里：等结论的有回音、名额让给后面排着的
      job.resolve(result)
      pump()
    }
  }
  /** 浏览器登录开始了：还没开跑的检测不再起（已经开跑的让它跑完），等着的人先拿眼下知道的，登录收尾时统一补一次 */
  const standAside = (id: string): boolean => {
    const queued = following.get(id) ?? line.find((job) => job.id === id)
    if (!queued) return false
    following.delete(id)
    const at = line.indexOf(queued)
    if (at >= 0) {
      line.splice(at, 1)
      current.delete(id)
    }
    queued.resolve(insteadOfRun(id))
    return true
  }

  return {
    check(cli, opts) {
      const g = gate(cli)
      if ('refused' in g) return Promise.resolve(g.refused)
      if (disposed !== 'no') return Promise.resolve(cancelled())
      const { id, profiles } = g
      const force = typeof opts === 'object' && opts !== null && (opts as { force?: unknown }).force === true
      const hit = last.get(id)
      const cached = hit?.result.ok && !stale(id, hit) ? hit.result : undefined
      const browser = loginOf(id, 'agent')
      if (browser) {
        browser.wanted ||= force || !cached
        return Promise.resolve(insteadOfRun(id))
      }
      const cur = current.get(id)
      // 有 force 在等、在排、在跑：不带 force 的也并进那次 —— 不给更早的 ok 缓存，也不并进已经注定作废的那次
      // （登录刚收尾正在重新检测时，别处选中同一家不该拿到登录前的「要登录」）
      const forced = following.get(id) ?? (cur?.force ? cur : undefined)
      if (!force && forced) return forced.promise
      if (cached && !force) return Promise.resolve(cached)
      if (!cur) {
        const job = newJob(id, profiles, force)
        current.set(id, job)
        line.push(job)
        pump()
        touch(id)
        return job.promise
      }
      // 不带 force 的并进此刻这次；还没真开跑的，force 也并进去 —— 它就是「从现在起」的那次
      if (!cur.started) cur.force ||= force
      if (!force || !cur.started) return cur.promise
      const next = following.get(id) ?? newJob(id, profiles, true)
      following.set(id, next)
      return next.promise
    },
    peek(cli) {
      const g = gate(cli)
      if ('refused' in g) return g.refused
      const view = viewOf(g.id)
      if (!shown.has(g.id)) shown.set(g.id, JSON.stringify(view))
      return view
    },
    noteAuth: touch,
    loginPlan(cli, methodId) {
      const g = gate(cli)
      if ('refused' in g) return undefined
      const c = last.get(g.id)
      const plan = c?.result.ok && !stale(g.id, c) ? c.plans.find((p) => p.view.id === methodId) : undefined
      return plan ? { ...g, plan } : undefined
    },
    beginLogin(id, kind = 'terminal') {
      const entry = { id, kind, wanted: false }
      logins.add(entry)
      if (kind === 'agent') entry.wanted = standAside(id)
      touch(id)
      return () => {
        if (!logins.delete(entry)) return false
        touch(id)
        return entry.wanted
      }
    },
    track,
    disposed: () => disposed !== 'no',
    dispose(hard) {
      // 先置标记：下面结束进程会让登录收尾，收尾里不许再起检测
      if (hard === true || disposed === 'no') disposed = hard === true ? 'hard' : 'soft'
      const waiting = [...following.values(), ...line.splice(0)]
      following.clear()
      for (const job of waiting) if (current.get(job.id) === job) current.delete(job.id)
      for (const job of current.values()) job.ctrl.abort()
      for (const job of waiting) {
        job.resolve(cancelled())
        touch(job.id)
      }
      for (const kill of [...owned]) guarded('', '结束进程', () => kill(hard === true))
    }
  }
}
