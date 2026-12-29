// 新 agent（通用 ACP agent）上次要不要登录 / 配置、报过的模型清单（ACP 通用化 P2b 任务 4）。落在 `userData/acp-state.json`，**这个文件只有这里一个主人**
//（登录态与模型清单同一处写、同一处读坏文件处理；不并进 `model-catalog.json`，那份是内置三家的模型目录缓存，见 rulings-v2）。
//
//   · 形状：`{ [agent id]: { authState: 'ready' | 'login' | 'setup'; at; models?: { id; label; effortLevels? }[] } }`。不存模式清单（评审 S4：
//     `capabilities` 事件不带模式，不为它改协议层）；不存分组名。
//   · 谁记什么（会话层 `makeAcpLive` 只对没有内置身份的会话调）：`auth.required` 的 need → 'login' / 'setup'；握手做完（transport 的 onReady）→ 'ready'；
//     `capabilities` 报的模型清单 → models（模型自己带了强度档用自己的，没带的用这条事件里整个会话的强度档 —— 读回来时没有会话级的那一份）。
//     只握手的检测做完时，它报的清单也从 `noteEvent` 进来（`acp/precheck.ts` 的 `noteModels`）。没有记录时来的 `capabilities` 按 'ready' 建一条（报得出配置项 = 会话已经建成）；已有记录时它只改清单、不改登录态。空清单 / 没带清单不清掉上次那份。
//   · 清单分新旧看**报它的那个进程几点起的**（`startedAt`，只在内存里），不看几点报的：登录前就开着的对话，进程里一直是登录前那份，
//     换个模型、推一次配置都会再报一遍 —— 后报的赢的话，登完记下的新清单当场又没了。比记着的那份更早起的进程报的不收。
//   · 读：没有记录 → `authStateOf` 回 'unknown'（`AcpCliInfo.authState` 从这里来）。第一次用到时读一次盘、之后用内存里的（本进程是唯一写的人）。
//   · 坏文件（解析不了、形状不对、条目不对、读不出来）：按空处理，复制一份 `.bad-<毫秒>` 留底（atomicFile 的 keepBadCopy）；**留不了底就不往盘上写**
//     —— 不拿空表把读不懂的那份静默盖掉（同 projectsStore）。内存里照记，这次运行里读得到。
//   · 写：登录态或清单真变了才写（每次握手都会报 ready），原子写（atomicFile 的 writeFileAtomic）；写失败只记日志，不影响会话。
//   · 内置三家（claude / codex / omp）与不合法的 id 一律不记：开关关 = 今天，这份文件对没开开关的人根本不会出现。
//
// 路径由会话层注入（`userData` 要 electron）；本文件不引 electron（`acp/electronFree.test.ts` 钉着）。
import fs from 'node:fs'
import path from 'node:path'

import type { ChatEvent } from '../../../shared/agentChat.ts'
import { isBuiltinAgentId } from '../../../shared/agentIds.ts'
import { keepBadCopy, readJsonFile, writeFileAtomic } from '../../atomicFile.ts'

export type AcpAuthState = 'ready' | 'login' | 'setup'
export interface AcpStateModel {
  id: string
  label: string
  effortLevels?: { id: string; label: string }[]
}
export interface AcpStateEntry {
  authState: AcpAuthState
  at: number
  models?: AcpStateModel[]
}
export type AcpStateFile = Record<string, AcpStateEntry>

/** 一条事件要记什么：登录态，或模型清单；不用记 → null */
export type AcpStateChange = { authState: AcpAuthState } | { models: AcpStateModel[] }

/** 同 `shared/acpAgentDecl.ts` 的 `ID_RE`（声明 id 的格式）：只有长这样的才进这份文件 —— 顺带挡掉 `__proto__` 这类原型链上的名字 */
const ID = /^[a-z][a-z0-9-]{1,31}$/
const AUTH_STATES: readonly string[] = ['ready', 'login', 'setup']

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const recordable = (id: string): boolean => typeof id === 'string' && ID.test(id) && !isBuiltinAgentId(id)

function levelsOf(v: unknown): { id: string; label: string }[] | null {
  if (!Array.isArray(v)) return null
  const out: { id: string; label: string }[] = []
  for (const l of v) {
    if (!isObj(l) || typeof l.id !== 'string' || !l.id || typeof l.label !== 'string') return null
    out.push({ id: l.id, label: l.label })
  }
  return out
}

/** 一份模型清单 → 落盘的样子；空的、有一条坏的 → null。`shared` 给了就是没带强度档的模型补上的那份 */
function modelsOf(v: unknown, shared?: { id: string; label: string }[]): AcpStateModel[] | null {
  if (!Array.isArray(v) || v.length === 0) return null
  const out: AcpStateModel[] = []
  for (const m of v) {
    if (!isObj(m) || typeof m.id !== 'string' || !m.id || typeof m.label !== 'string') return null
    const own = m.effortLevels === undefined ? undefined : levelsOf(m.effortLevels)
    if (own === null) return null
    const levels = own ?? (shared && shared.length ? shared : undefined)
    out.push(levels ? { id: m.id, label: m.label, effortLevels: levels.map((l) => ({ ...l })) } : { id: m.id, label: m.label })
  }
  return out
}

/** 磁盘上那份 → 内存里的；顶层不是对象、有一条不对（id 不合法 / 是内置三家、登录态不认识、时间不是数、清单坏）→ null，交给调用方按坏文件处理。
 *  条目里多出来的键不认（新版本加的字段，旧版本读到时忽略） */
export function parseAcpState(raw: unknown): AcpStateFile | null {
  if (!isObj(raw)) return null
  const out: AcpStateFile = {}
  for (const [id, v] of Object.entries(raw)) {
    if (!recordable(id) || !isObj(v)) return null
    if (typeof v.authState !== 'string' || !AUTH_STATES.includes(v.authState)) return null
    if (typeof v.at !== 'number' || !Number.isFinite(v.at)) return null
    const entry: AcpStateEntry = { authState: v.authState as AcpAuthState, at: v.at }
    if (v.models !== undefined) {
      const models = modelsOf(v.models)
      if (!models) return null
      entry.models = models
    }
    out[id] = entry
  }
  return out
}

/** 一条 transport 报的事件要记什么（纯函数）：`auth.required` 的 need 只认 'login' / 'setup'（别的取值不猜）；`capabilities` 只认非空且每条都对的清单 */
export function acpStateChange(e: ChatEvent): AcpStateChange | null {
  if (e.k === 'auth.required') return e.need === 'login' || e.need === 'setup' ? { authState: e.need } : null
  if (e.k === 'capabilities') {
    const shared = e.effortLevels === undefined ? undefined : levelsOf(e.effortLevels)
    const models = modelsOf(e.models, shared ?? undefined)
    return models ? { models } : null
  }
  return null
}

const sameModels = (a: AcpStateModel[] | undefined, b: AcpStateModel[]): boolean => JSON.stringify(a ?? null) === JSON.stringify(b)

export interface AcpStateStore {
  get(id: string): AcpStateEntry | undefined
  authStateOf(id: string): AcpAuthState | 'unknown'
  /** transport 报的一条事件（只对没有内置身份的会话调）；不相干的事件什么都不做。`startedAt` = 报它的那个进程几点起的（只有模型清单看它，
   *  见文件头）；不给 = 当成此刻刚起的，产品里两处都给（会话层 `makeAcpLive`、`acp/precheck.ts`） */
  noteEvent(id: string, e: ChatEvent, startedAt?: number): void
  /** 握手做完（transport 的 onReady，含登好之后原来的会话接着用） */
  noteReady(id: string): void
  /** 只握手的预检（P2b 任务 5，`acp/precheck.ts`）的结论：ready / login / setup 照记（没变不写；别的取值不认） */
  noteAuthState(id: string, authState: AcpAuthState): void
  /** 会话最近一次报的登录态与时刻：`noteReady` → ready，`auth.required` 的 login / setup → 那一个。**登录态没变也更新时刻**（落盘那份的 `at`
   *  只在变了时才动）；只在内存里、不落盘，预检写的（`noteAuthState`）与模型清单都不算。预检拿它判「跑的期间、缓存之后会话报过没有」——
   *  报过就以会话为准（任务 5 复核 ① ②）。没报过 / 内置三家 / 不合法的 id → undefined */
  sessionAuthOf(id: string): { authState: AcpAuthState; at: number } | undefined
}

export function createAcpStateStore(
  file: () => string,
  o: {
    now?: () => number
    log?: (m: string) => void
    /** 只给测试注入：留底失败的情形 */
    keepBad?: (file: string) => string | null
    /** 登录态真变了（新建或改了）：会话层拿它作废 listClis 的缓存 */
    onAuthChange?: (id: string) => void
    /** 会话又报了一次登录态（变没变都调，落盘之后才调；预检写的、模型清单都不算）：检测失败之后会话握手成功，盘上一直是 ready、
     *  `onAuthChange` 不响，但只读状态（`acp/precheck.ts` 的 `peek`）变了 —— 会话层靠它去看要不要推 */
    onSessionAuth?: (id: string) => void
  } = {}
): AcpStateStore {
  const now = o.now ?? Date.now
  const log = o.log ?? ((m: string) => console.warn(`[acp-state] ${m}`))
  const keepBad = o.keepBad ?? keepBadCopy
  let state: AcpStateFile | null = null
  /** 盘上那份读不懂、又没留住底：这次运行里不往盘上写 */
  let blocked = false

  function load(): AcpStateFile {
    if (state) return state
    const where = file()
    const r = readJsonFile(where, isObj)
    if (r.state === 'ok') {
      const parsed = parseAcpState(r.value)
      if (parsed) return (state = parsed)
    }
    if (r.state !== 'absent') {
      // 解析不了 / 形状不对 / 条目不对 / 读不出来：按空处理；留了底才允许之后覆盖
      let copy: string | null = null
      if (r.state === 'ok' || r.text !== null) {
        try {
          copy = keepBad(where)
        } catch {
          copy = null
        }
      }
      blocked = copy === null
      log(copy ? `读不懂，已复制留底 ${copy}，先按空表` : '读不懂又没能留底，先按空表、这次运行里不往盘上写')
    }
    return (state = {})
  }

  function save(next: AcpStateFile): void {
    state = next
    if (blocked) {
      log('盘上那份读不懂又没留住底，这次的变化只记在内存里')
      return
    }
    try {
      const where = file()
      fs.mkdirSync(path.dirname(where), { recursive: true })
      writeFileAtomic(where, JSON.stringify(next, null, 2) + '\n')
    } catch (e) {
      log(`写不下去（不影响会话）：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  function apply(id: string, change: AcpStateChange): void {
    if (!recordable(id)) return
    const all = load()
    const prev = Object.hasOwn(all, id) ? all[id] : undefined
    let entry: AcpStateEntry
    let authChanged = false
    if ('authState' in change) {
      if (prev?.authState === change.authState) return
      entry = { ...prev, authState: change.authState, at: now() }
      authChanged = true
    } else {
      if (prev && sameModels(prev.models, change.models)) return
      entry = { authState: prev?.authState ?? 'ready', at: now(), models: change.models }
      authChanged = !prev
    }
    save({ ...all, [id]: entry })
    if (authChanged) o.onAuthChange?.(id)
  }

  function get(id: string): AcpStateEntry | undefined {
    if (!recordable(id)) return undefined
    const all = load()
    return Object.hasOwn(all, id) ? all[id] : undefined
  }

  /** 记着的那份模型清单是几点起的进程报的。不落盘：应用重开之后，再来报的一定是新起的进程 */
  const listedBy = new Map<string, number>()

  /** 会话报的登录态与时刻（只在内存里，见 `sessionAuthOf`）；预检的 `noteAuthState` 不写这里 */
  const sessionSeen = new Map<string, { authState: AcpAuthState; at: number }>()
  const seenBySession = (id: string, authState: AcpAuthState): void => {
    if (recordable(id)) sessionSeen.set(id, { authState, at: now() })
  }

  return {
    get,
    authStateOf: (id) => get(id)?.authState ?? 'unknown',
    noteEvent(id, e, startedAt = now()) {
      const change = acpStateChange(e)
      if (!change) return
      if ('models' in change) {
        if (startedAt < (listedBy.get(id) ?? -Infinity)) return
        listedBy.set(id, startedAt)
      }
      if ('authState' in change) seenBySession(id, change.authState)
      apply(id, change)
      if ('authState' in change && recordable(id)) o.onSessionAuth?.(id)
    },
    noteReady(id) {
      seenBySession(id, 'ready')
      apply(id, { authState: 'ready' })
      if (recordable(id)) o.onSessionAuth?.(id)
    },
    noteAuthState(id, authState) {
      if (AUTH_STATES.includes(authState)) apply(id, { authState })
    },
    sessionAuthOf(id) {
      const s = recordable(id) ? sessionSeen.get(id) : undefined
      return s ? { ...s } : undefined
    }
  }
}
