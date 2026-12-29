// 新 agent（通用 ACP，`cli.acp`）登录面板的状态机（ACP 通用化 P2c-2 任务 5）：事件进 → 下一个状态 + 要做的事出。
// 纯逻辑：不读 window、不起计时器、不调接口——那些在 `acpSetupRunner.ts`；画在 `AcpSetupPanel.tsx`。内置三家不走这里。
//
// **时序都是主进程定的，面板只能照着等**（每一条在 acpSetupFlow.test.ts 里有对应的用例）：
//   · 浏览器登录被收下之后，主进程还留 2 秒给它写凭证、再检测一次；终端退出之后也会自己检测一次。所以登录收尾只「读」（`read`），
//     绝不自己「查」（`check`）：自己查到的是登录前的结论。落定靠主进程的推送（`push`）。
//   · 读到的 `busy`：'login' = 还在登录（自己那次没收完，或别处在登），'checking' = 正在检测、同一份里的状态是以前的——两种都不是结论，不动。
//   · **从会话里打开的，「可以用了」只认会话自己真连上**（`link: 'connected'`）：主进程在它的握手真正做完时推的 `session.connected`、
//     它真的出了内容、`acpLink` 说连着、会话那条浏览器登录回 ok（那就是开成了）。检测说「就绪」是在临时目录里试的，说的是这家、不是这个会话；
//     `acpReconnect` 回 ok 只是主进程收下了；`session.ready` 之后还要设模型、设强度、切「先问」，都可能再失败——三样一样都不算。
//     检测说就绪、会话却没连着（断了 / 还在等登录 / 登录走的是按 agent 的接口）→ 替它重新连（`rejoin`），再等它自己说话。
//   · 会话说的就这几句：连上了 → 可以用了；又报要登录 → 回去选；致命错误 → 没连上。等到时限还没说话，先问一句 `acpLink`：
//     还在连 → 照实说「还没等到它连上」（`what: 'late'`），没有东西在连 → 「没连上」。绝不当成可以用了；之后它说了哪句，画面照样跟上。
//   · 一轮开始 / 收尾、非致命错误都不说明连没连着（还在等登录时、连着时也会有），只拿来提醒自己去问一句 `acpLink`；
//     非致命错误只在它正在连时问（没等到资源 / 被取消时主进程只说这一句），问出来没在连，它就是「没连上」的原因。
//   · 因为会话没连上而失败的（'connect' / 'late'），之后推来的「就绪」不算数。「再试一次」= 真的检测一次、好了再把会话接回来。
//   · **加账号**（`adding`，选模型弹层里「登录 X，用自己的模型」那一行）：只给不登录也能用的那家。它打开前就是就绪、登完还是就绪，
//     所以就绪什么都不说明——登没登成看模型清单比登录前多没多。走按 agent 的接口，不碰会话；只有一种登法就直接去，别处在登、
//     或者已经自己开过一次终端之后，就停下来等人点，不再自己开；停着的时候来了推送，也不自己起它的进程。
//     登完之后的检测可能没成：`owed` 记着「还欠一句结果」，等到有一次查成了再说多了几个，不回到没登过的样子。
//   · 终端进行中，推送、`authNeed`、致命错误都不许换画面：那会把它自己的登录界面卸掉。浏览器登录只让「没连上」换：那时登录已经被收下了。
//
// `run` = 第几次登录，`reads` = 最近一次读 / 查的号，`asks` = 最近一次问 `acpLink` 的号：晚到的旧回包对不上号，丢掉。
import type { AcpAuthenticateResult, AcpAuthMethodView, AcpCliInfo, AcpLinkState, AcpLoginFail, AcpOpenLoginResult } from '../../../../shared/agentChat.ts'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import type { AuthProbe } from './ompAuthProbe.ts'

export type AcpSetupKind = 'opening' | 'checking' | 'notInstalled' | 'choose' | 'terminal' | 'browser' | 'failed' | 'elsewhere' | 'ready'
export type AcpLoginVia = 'session' | 'cli'
/** 会话自己报的「要登录」（= `ChatView['authNeed']`） */
export interface AcpNeed { need: 'login' | 'setup'; methods: AcpAuthMethodView[]; message?: string }

/** 读一眼 / 查一次的结论。`busy` 在 = 主进程还忙着，这份状态是以前的 */
export type AcpReading = {
  busy?: 'checking' | 'login'
  /** 新对话此刻选得到的模型（id）；只在加账号时读，没清单就没有这个键 */
  models?: readonly string[]
} & (
  | { r: 'ready'; methods?: AcpAuthMethodView[] }
  | { r: 'notInstalled' | 'unknown' }
  | { r: 'need'; need: 'login' | 'setup'; methods: AcpAuthMethodView[] }
  | { r: 'failed'; reason: string }
)

export interface AcpSetupState {
  /** 'opening' = 刚打开、第一眼还没读回来：先什么都不画，读得慢才显示「正在检测」 */
  k: AcpSetupKind
  /** 要登录还是要配置；undefined = 还不知道 */
  need?: 'login' | 'setup'
  methods: AcpAuthMethodView[]
  /** 对方（或主进程）原话，choose 用 */
  words?: string
  /** 上一次在终端里没登完：choose 里说一句；`code` = 退出码，没有就是 null */
  unfinished?: { code: number | null }
  /** failed 的原因，与「什么没成」；late = 等到时限会话还没说话（没有原因可给） */
  reason?: string
  what?: 'login' | 'check' | 'connect' | 'late'
  /** 正在用 / 上一次用的登录方式 */
  method?: AcpAuthMethodView
  /** 这次登录走的是会话的接口还是按 agent 的 */
  via: AcpLoginVia
  run: number
  /** 终端开起来了没有（「登录好了」在那之前点不了） */
  opened: boolean
  reads: number
  /** 自己发起的检测还没回来：期间的推送与只读都不理 */
  asking: boolean
  /** 这次打开已经查过一次：查完还是没有登录方式就停住，不再自己查 */
  autoChecked: boolean
  /** 这次检测是为了认回这个方式（主进程说它不在最近一次结论里），查到就接着登；`rechecked` = 已经这样查过一次 */
  resume?: AcpAuthMethodView
  rechecked: boolean
  /** checking 是登录收尾 / 重连之后，不是检测 */
  afterLogin: boolean
  /** 打开之后的第一次读还没回来 */
  fresh: boolean
  /** 会话连没连着（从最近一次登录 / 重连算起）；undefined = 不是从会话里打开的 */
  link?: AcpLinkState
  asks: number
  /** 在等会话自己表态（见文件头）；`waits` = 计时的号，`timing` = 正在计时，`due` = 到点了、在问它还在不在连，`late` = 问过了、在读最后一眼 */
  sessionWait: boolean
  waits: number
  timing: boolean
  due: boolean
  late: boolean
  /** 它正在连时报的那条非致命错误，在问是不是因此停了 */
  notice?: string
  /** 已经请会话重连、等回话；`rejoined` = 这一趟替它重连过了（到点只再接一次，不来回起它的进程） */
  reconnecting: boolean
  rejoined: boolean
  /** 给「不登录也能用」的那家加自己的账号（见文件头）：'go' = 一知道怎么登就直接去；'ask' = 停在「选登录方式」等人点。undefined = 平常的登录 */
  adding?: 'go' | 'ask'
  /** 最近一次读到的模型清单、这次登录开始时的那份、登完多出来几个（两份都有才算得出） */
  models?: readonly string[]
  had?: readonly string[]
  more?: number
  /** 登过了、结果还没说出来（随后那次检测没成时一直留着） */
  owed?: boolean
}

export type AcpSetupEvent =
  /** 第一次读得慢 */
  | { e: 'slow' }
  /** 主进程说这家有动静 */
  | { e: 'push' }
  | { e: 'read'; n: number; now: AcpReading }
  | { e: 'checked'; n: number; now: AcpReading }
  | { e: 'pick'; method: AcpAuthMethodView }
  | { e: 'via'; run: number; via: AcpLoginVia }
  | { e: 'replied'; run: number; reply: { ok: true } | AcpLoginFail }
  | { e: 'exited'; run: number; code: number | null }
  /** 「登录好了」 */
  | { e: 'terminalDone' }
  | { e: 'cancel' }
  | { e: 'retry' }
  /** 「换一种方式」 */
  | { e: 'other' }
  /** 加完一个，再登一个 */
  | { e: 'again' }
  | { e: 'recheck' }
  /** 会话又报了一次要登录 / 撤掉了（撤掉只在它开始重新连、或已经连上时才有） */
  | { e: 'waiting'; need: AcpNeed | null }
  /** 会话报了一条致命错误 */
  | { e: 'fatal'; text: string }
  /** 会话报了一条非致命错误 */
  | { e: 'notice'; text: string }
  /** 会话真连上了：握手做完，或真的出了内容 */
  | { e: 'connected' }
  /** 会话的一轮开始或收尾 */
  | { e: 'turn' }
  /** `acpLink` 的回话 */
  | { e: 'link'; n: number; now: AcpLinkState }
  | { e: 'waited'; n: number }
  | { e: 'finish' }
  | { e: 'reconnected'; reply: AcpAuthenticateResult }

export type AcpSetupAction =
  /** 只读：列表 + acpPeek，绝不起它的进程 */
  | { a: 'read'; n: number }
  /** 真的起它的进程检测一次；`force` = 不认现成的结论 */
  | { a: 'check'; n: number; force: boolean }
  | { a: 'authenticate'; run: number; method: AcpAuthMethodView }
  | { a: 'cancelLogin'; via: AcpLoginVia }
  | { a: 'closeTerminal' }
  /** 问会话连没连着（`acpLink`，只读一眼） */
  | { a: 'link'; n: number }
  /** 计时，到点回 `waited`；`long` = 它正在连，主进程保证有下文，等够一次最慢的握手 */
  | { a: 'wait'; n: number; long: boolean }
  | { a: 'reconnect' }
  | { a: 'close' }

interface Step { state: AcpSetupState; actions: AcpSetupAction[] }

// ── 纯件 ─────────────────────────────────────────────────────────────────

const RANK: Readonly<Record<AcpAuthMethodView['kind'], number>> = { terminal: 0, agent: 1, instructions: 2 }
/** 能在这里走的登录方式（说明型只是一段文字 + 官网） */
export const loginable = (m: AcpAuthMethodView): boolean => m.kind !== 'instructions'

/** 主按钮给哪一种：终端型 > 它自己开浏览器 > 说明型；同类按对方给的顺序 */
export function primaryLoginMethod(methods: readonly AcpAuthMethodView[]): AcpAuthMethodView | undefined {
  let best: AcpAuthMethodView | undefined
  for (const m of methods) if (!best || RANK[m.kind] < RANK[best.kind]) best = m
  return best
}

/** 登录存在哪（choose / terminal 下面那行）：和用户自己终端里用的是不是同一份；钥匙串只在确实知道时才提 */
export function acpNoteKeys(acp: Pick<AcpCliInfo, 'isolatedConfig' | 'credentialStore'>): I18nKey[] {
  return [acp.isolatedConfig ? 'chat.acp.setup.noteIsolated' : 'chat.acp.setup.noteShared', ...(acp.credentialStore === 'keychain' ? ['chat.acp.setup.noteKeychain' as const] : [])]
}

/** 列表里装没装 + `probeAcp` 的回答 → 一句结论。列表说没装就是没装（那时只读读到的可能是以前的状态，见 acpAuthProbe.ts） */
export function acpReadingOf(available: boolean | undefined, p: AuthProbe | null): AcpReading {
  if (available === false) return { r: 'notInstalled' }
  if (!p) return { r: 'unknown' }
  const busy = p.busy ? { busy: p.busy } : {}
  if (!p.installed) return { r: 'notInstalled', ...busy }
  if (p.status?.loggedIn) return { r: 'ready', ...(p.methods?.length ? { methods: p.methods } : {}), ...busy }
  if (p.status) return { r: 'need', need: p.need ?? 'login', methods: p.methods ?? [], ...busy }
  return p.error === undefined ? { r: 'unknown', ...busy } : { r: 'failed', reason: p.error, ...busy }
}

/** docs = 打开官网说明；method = 首选的登录方式 */
export interface AcpSetupButton { id: 'docs' | 'method' | 'recheck' | 'done' | 'cancel' | 'retry' | 'other' | 'again' | 'close' | 'finish'; primary?: boolean }
/** 这个状态的按钮，次要的在左、主按钮（至多一颗）在最右 */
export function acpSetupButtons(s: AcpSetupState): AcpSetupButton[] {
  switch (s.k) {
    case 'notInstalled': return [{ id: 'recheck' }, { id: 'docs', primary: true }]
    case 'choose': return [{ id: 'recheck' }, { id: s.methods.some(loginable) ? 'method' : 'docs', primary: true }]
    case 'terminal': return [{ id: 'done', primary: true }]
    case 'browser': return [{ id: 'cancel' }]
    case 'failed': return [{ id: s.what === 'login' && s.methods.some((m) => loginable(m) && m.id !== s.method?.id) ? 'other' : 'docs' }, { id: 'retry', primary: true }]
    case 'elsewhere': return [{ id: 'close' }]
    case 'ready': return [...(s.adding ? [{ id: 'again' as const }] : []), { id: 'finish', primary: true }]
    default: return []
  }
}

// ── 状态机 ───────────────────────────────────────────────────────────────

const stay = (state: AcpSetupState): Step => ({ state, actions: [] })
/** 收掉上一段留下的话与记号（换状态时） */
const CLEAR = { words: undefined, unfinished: undefined, reason: undefined, what: undefined, resume: undefined, afterLogin: false, sessionWait: false, timing: false, due: false, late: false, notice: undefined, asking: false, fresh: false, opened: false, reconnecting: false, more: undefined } as const

/** 会话这边有了新消息：记下连没连着，之前问出去的那句作废。不是从会话里打开的不记 */
const at = (s: AcpSetupState, link: AcpLinkState): AcpSetupState => (s.link === undefined ? s : { ...s, link, asks: s.asks + 1, due: false, notice: undefined })
/** 问一句它连没连着 */
const ask = (s: AcpSetupState): Step => {
  const n = s.asks + 1
  return { state: { ...s, asks: n }, actions: [{ a: 'link', n }] }
}

const read = (s: AcpSetupState, before: AcpSetupAction[] = []): Step => {
  const n = s.reads + 1
  return { state: { ...s, reads: n }, actions: [...before, { a: 'read', n }] }
}
const check = (s: AcpSetupState, force: boolean, keep: Pick<Partial<AcpSetupState>, 'resume' | 'rechecked'> = {}): Step => {
  const n = s.reads + 1
  return { state: { ...s, ...CLEAR, ...keep, k: 'checking', reads: n, asking: true, autoChecked: true, rejoined: false }, actions: [{ a: 'check', n, force }] }
}
type ChoosePatch = Pick<Partial<AcpSetupState>, 'need' | 'methods' | 'words' | 'unfinished'>
/** 去选登录方式；一种都不知道、这次打开又还没查过 → 先查一次 */
const choose = (s: AcpSetupState, patch: ChoosePatch = {}): Step => {
  const next: AcpSetupState = { ...s, ...CLEAR, ...patch, k: 'choose' }
  return next.methods.length || next.autoChecked ? stay(next) : check(next, false)
}
/** 加账号的：从这里起不再自己去开终端，等人点 */
const asking = (s: AcpSetupState): Pick<AcpSetupState, 'adding'> => (s.adding ? { adding: 'ask' } : {})
const fail = (s: AcpSetupState, what: AcpSetupState['what'], reason: string): Step => stay({ ...s, ...CLEAR, k: 'failed', what, reason })
/** 会话没连上 */
const broken = (s: AcpSetupState, reason: string): Step => fail(at(s, 'off'), 'connect', reason)
/** 等到时限会话还没说话：没有东西在连就是没连上，还在连的才说「还没等到」（连没连着照原样记着，之后说了什么照样跟上） */
const notYet = (s: AcpSetupState): Step => (s.link === 'off' ? broken(s, '') : fail(s, 'late', ''))
const elsewhere = (s: AcpSetupState): AcpSetupState => ({ ...s, ...CLEAR, k: 'elsewhere', ...asking(s) })
const ready = (s: AcpSetupState): Step => stay({ ...s, ...CLEAR, k: 'ready' })

const pick = (s: AcpSetupState, method: AcpAuthMethodView, rechecked = false): Step => {
  const run = s.run + 1
  // 会话从这一刻起重新算：登录之前连没连着都不说明这次登好了没有
  const next: AcpSetupState = { ...at(s, 'off'), ...CLEAR, k: method.kind === 'terminal' ? 'terminal' : 'browser', method, run, rechecked, rejoined: false, via: s.link === undefined ? 'cli' : 'session', ...asking(s),
    // 登之前要的那次读作废：它晚回来，说的是登录前的清单
    ...(s.adding ? { had: s.models, models: undefined, owed: undefined, reads: s.reads + 1 } : {}) }
  // 终端型由画面里的内嵌终端去开（LoginTerminal 的 open → runner.openTerminal）：开起来立刻要接上它的输出
  return { state: next, actions: method.kind === 'terminal' ? [] : [{ a: 'authenticate', run, method }] }
}

/** 登录收尾：等主进程落定。走会话那条的由它替会话重连，面板等会话自己说话 */
const wrapUp = (s: AcpSetupState, unfinished: AcpSetupState['unfinished'], before: AcpSetupAction[] = []): Step => {
  const session = s.via === 'session'
  if (session && s.link === 'connected') return { state: ready(s).state, actions: before } // 「连上了」比终端退出先到
  return read({ ...s, ...CLEAR, k: 'checking', afterLogin: true, sessionWait: session, unfinished, ...(s.adding ? { owed: true } : {}) }, before)
}

/** 等会话自己表态：（重新）计时 */
const listen = (s: AcpSetupState): Step => {
  const n = s.waits + 1
  return { state: { ...s, waits: n, timing: true, late: false }, actions: [{ a: 'wait', n, long: s.link === 'connecting' }] }
}
const listenAfresh = (s: AcpSetupState): Step => listen({ ...s, ...CLEAR, k: 'checking', afterLogin: true, sessionWait: true })
/** 替会话重连一次，再等它自己表态 */
const rejoin = (s: AcpSetupState): Step => ({
  state: { ...at(s, 'connecting'), ...CLEAR, k: 'checking', afterLogin: true, sessionWait: true, reconnecting: true, rejoined: true }, actions: [{ a: 'reconnect' }]
})

type Ready = Extract<AcpReading, { r: 'ready' }>
/** 来加账号的：就绪是它本来的样子，不说明登没登。登完回来的收场、数多了几个；还没登的去登 */
function join(s: AcpSetupState, now: Ready): Step {
  if (s.owed) {
    const { models, had } = s
    return stay({ ...s, ...CLEAR, k: 'ready', owed: undefined, more: models && had ? models.filter((m) => !had.includes(m)).length : undefined })
  }
  const methods = now.methods?.length ? now.methods : s.methods
  const ways = methods.filter(loginable)
  const next: AcpSetupState = { ...s, methods, need: undefined }
  if (s.adding === 'go' && ways.length === 1) return pick(next, ways[0])
  const step = choose(next)
  return step.state.k === 'choose' ? { ...step, state: { ...step.state, ...asking(s) } } : step
}

/** 这家说就绪。不是从会话里打开的 = 可以用了；从会话里打开的，会话真连着才是，没连着就替它接回来，正在连就等它说完 */
function usable(s: AcpSetupState, now: Ready): Step {
  if (s.adding) return join(s, now)
  if (s.link === undefined || s.link === 'connected') return ready(s)
  if (s.link === 'connecting') return s.late ? notYet(s) : listenAfresh(s)
  return s.late && s.rejoined ? notYet(s) : rejoin(s)
}

/** opening / checking / elsewhere 拿到一份结论 */
function settle(s: AcpSetupState, now: AcpReading): Step {
  if (now.busy === 'login') return stay(s.afterLogin || s.k === 'elsewhere' ? s : elsewhere(s))
  // 另一处已经登完、在检测结果了（自己刚关的那次登录马上重开就是这样）：不再说「在另一处登录」
  if (now.busy) return stay(s.k === 'checking' ? s : { ...s, k: 'checking' })
  if (now.r === 'notInstalled') return stay({ ...s, ...CLEAR, k: 'notInstalled' })
  if (s.sessionWait && !s.late) return s.timing || s.due ? stay(s) : listen(s)
  if (now.r === 'ready') return usable(s, now)
  if (now.r === 'failed') return fail(s, 'check', now.reason)
  if (now.r === 'unknown' && s.late) return notYet(s)
  const unfinished = s.afterLogin ? s.unfinished : undefined
  return choose(s, now.r === 'need' ? { need: now.need, methods: now.methods.length ? now.methods : s.methods, unfinished } : { unfinished })
}

/** 只更新「有哪些方式」，没变就连引用都不换 */
const learn = (s: AcpSetupState, now: { need: 'login' | 'setup'; methods: AcpAuthMethodView[] }): AcpSetupState =>
  now.methods.length && (now.need !== s.need || JSON.stringify(now.methods) !== JSON.stringify(s.methods)) ? { ...s, need: now.need, methods: now.methods } : s

/** 失败说的是这个会话没连上（不是登录、不是检测） */
const aboutChat = (s: AcpSetupState): boolean => s.k === 'failed' && (s.what === 'connect' || s.what === 'late')

/** 停着等人点的几个状态（choose / failed / notInstalled）读到新东西：登好了 / 卸了当场跟上，别的不打扰 */
function refresh(was: AcpSetupState, now: AcpReading): Step {
  const s: AcpSetupState = was.fresh ? { ...was, fresh: false } : was
  // 只有刚打开时才当「别处在登录」：之后多半是自己刚撤掉的那次还没收完，真是别处的，点下去会说
  if (was.fresh && now.busy === 'login') return stay(elsewhere(s))
  if (now.busy) return stay(s)
  if (s.k === 'failed' && now.r !== 'notInstalled') {
    // 会话没连上：读到的是这家的状态，不是这个会话的，原因留着，等用户点「再试一次」
    if (aboutChat(s)) return stay(now.r === 'need' ? learn(s, now) : s)
    // 浏览器那边登过了、它自己却起不来：再登一次也没用，改说「没检测成功」，再试就是再检测
    if (s.what === 'login' && now.r === 'failed') return fail(s, 'check', now.reason)
  }
  if (now.r === 'ready') {
    // 加账号的：它一直是就绪的，说明不了刚才那次登录；停着的时候也不自己去开终端
    if (s.adding && s.k === 'failed' && s.what === 'login') return stay(s)
    return usable(was.fresh || !s.adding ? s : { ...s, ...asking(s), autoChecked: true }, now)
  }
  if (s.k === 'notInstalled') {
    if (now.r === 'need') return choose(s, { need: now.need, methods: now.methods })
    // 打开时手里的「没装」是旧的、列表说装着：用户刚点开，当成打开时手里没有登录方式那样查一次。之后的推送不许自己起它的进程
    return was.fresh && now.r !== 'notInstalled' ? choose(s) : stay(s)
  }
  if (now.r === 'notInstalled') return stay({ ...s, ...CLEAR, k: 'notInstalled' })
  return stay(now.r === 'need' ? learn(s, now) : s)
}

/** 打开面板。从会话里打开的先问一句它连没连着（打开那一刻可能正在握手），答了再读第一眼。`adding` = 来加账号的，不和 `session` 一起给 */
export function openAcpSetup(o: { available: boolean; session: boolean; adding?: boolean; waiting?: AcpNeed }): Step {
  const s: AcpSetupState = {
    k: 'opening', methods: [], via: o.session ? 'session' : 'cli', run: 0, opened: false, reads: 0, asking: false, autoChecked: false, rechecked: false, afterLogin: false, fresh: true,
    ...(o.session ? { link: 'off' as const } : {}), ...(o.adding ? { adding: 'go' as const } : {}), asks: 0, sessionWait: false, waits: 0, timing: false, due: false, late: false, reconnecting: false, rejoined: false
  }
  // 会话已经在等登录 = 它起得来，这时手里那份「没装」不作数
  const step: Step = o.waiting ? choose(s, { need: o.waiting.need, methods: o.waiting.methods, words: o.waiting.message }) : stay(o.available ? s : { ...s, k: 'notInstalled' })
  const state: AcpSetupState = step.state.k === 'choose' ? { ...step.state, fresh: true } : step.state // 别处可能已经登好了：再读一眼
  return o.session ? { state: { ...state, asks: 1 }, actions: [...step.actions, { a: 'link', n: 1 }] } : firstRead(state, step.actions)
}
/** 还一眼都没读过就读第一眼 */
const firstRead = (s: AcpSetupState, before: AcpSetupAction[] = []): Step => (s.reads ? { state: s, actions: before } : read(s, before))

/** 加账号的：记下这次读到的模型清单。还忙着、没查成的那几次读到的是以前的，不记——拿它当登完的结果就会说「没多」 */
const listed = (s: AcpSetupState, now: AcpReading): AcpSetupState => (s.adding && now.models && now.r === 'ready' && !now.busy ? { ...s, models: now.models } : s)

export function stepAcpSetup(was: AcpSetupState, ev: AcpSetupEvent): Step {
  const s = (ev.e === 'read' || ev.e === 'checked') && ev.n === was.reads ? listed(was, ev.now) : was
  switch (ev.e) {
    case 'slow': return stay(s.k === 'opening' ? { ...s, k: 'checking' } : s)
    case 'push': return s.k === 'terminal' || s.k === 'browser' || s.k === 'ready' || s.asking || s.reconnecting ? stay(s) : read(s)
    case 'read':
      if (ev.n !== s.reads || s.asking || s.reconnecting) return stay(s)
      if (s.k === 'opening' || s.k === 'checking' || s.k === 'elsewhere') return settle(s, ev.now)
      return s.k === 'choose' || s.k === 'failed' || s.k === 'notInstalled' ? refresh(s, ev.now) : stay(s)
    case 'checked': {
      if (ev.n !== s.reads || !s.asking) return stay(s)
      const back = s.resume
      const { now } = ev
      const ways = (now.r === 'need' || (s.adding && now.r === 'ready')) && !now.busy ? now.methods ?? [] : []
      const found = back && ways.find((m) => m.id === back.id && m.kind === back.kind)
      if (found) return pick(now.r === 'need' ? learn(s, now) : { ...s, methods: ways }, found, true)
      return settle({ ...s, asking: false, resume: undefined }, ev.now)
    }
    case 'pick': return (s.k === 'choose' || s.k === 'failed') && loginable(ev.method) ? pick(s, ev.method) : stay(s)
    case 'via': return stay(ev.run === s.run ? { ...s, via: ev.via } : s)
    case 'replied': {
      if (ev.run !== s.run || (s.k !== 'terminal' && s.k !== 'browser')) return stay(s)
      const { reply } = ev
      if (reply.ok) {
        if (s.k === 'terminal') return stay({ ...s, opened: true })
        return s.via === 'session' ? ready(at(s, 'connected')) : wrapUp(s, undefined) // 会话那条回 ok = 会话真的开成了
      }
      if (reply.reason === 'cancelled') return choose(s)
      if (reply.reason === 'in-progress') return read(elsewhere(s))
      if (reply.reason === 'no-method' && !s.rechecked) return check(s, true, { resume: s.method, rechecked: true })
      return fail(s, 'login', reply.error)
    }
    case 'exited': return ev.run === s.run && s.k === 'terminal' ? wrapUp(s, { code: ev.code || null }) : stay(s) // 退出码 0 不说明什么：被关掉时有的也以 0 退
    case 'terminalDone': return s.k === 'terminal' && s.opened ? wrapUp(s, { code: null }, [{ a: 'closeTerminal' }]) : stay(s)
    case 'cancel': {
      if (s.k !== 'browser') return stay(s)
      const step = choose({ ...s, run: s.run + 1 })
      return { state: step.state, actions: [{ a: 'cancelLogin', via: s.via }, ...step.actions] }
    }
    case 'retry': return s.k !== 'failed' ? stay(s) : s.what === 'login' && s.method ? pick(s, s.method) : check(s, true)
    case 'other': return s.k === 'failed' ? choose(s) : stay(s)
    case 'again':
      if (s.k !== 'ready' || !s.adding) return stay(s)
      return s.method && s.methods.filter(loginable).length === 1 ? pick(s, s.method) : choose(s)
    // 停在「选登录方式」时点的是检测、不是登录：查出来别处已经登好，也停着等他点
    case 'recheck': return s.k === 'choose' || s.k === 'failed' || s.k === 'notInstalled' ? check(s.k === 'choose' ? { ...s, ...asking(s) } : s, true) : stay(s)
    case 'waiting': {
      if (!ev.need) return linked(s, 'connecting')
      const now = at(s, 'off')
      const patch: ChoosePatch = { need: ev.need.need, methods: ev.need.methods.length ? ev.need.methods : s.methods, words: ev.need.message }
      // 正在自己那次登录、检测里时只记下登录方式
      return s.k === 'choose' || s.k === 'ready' || (s.k === 'checking' && s.sessionWait) || aboutChat(s) ? choose(now, patch) : stay(learn(now, ev.need))
    }
    case 'fatal': {
      // 走会话那条的浏览器登录：致命错误只会在登录被收下、接着握手时来，所以「没登录成功」也改说「没连上」（回包与错误谁先到都一样）
      const accepted = s.via === 'session' && (s.k === 'browser' || (s.k === 'failed' && s.what === 'login'))
      return accepted || (s.k === 'checking' && !s.asking) || s.k === 'choose' || s.k === 'ready' || aboutChat(s) ? broken(s, ev.text) : stay(at(s, 'off'))
    }
    case 'connected': return s.link === 'connected' ? stay(s) : linked(s, 'connected') // 一轮里成百上千条，别每条都让面板重画
    case 'notice': return s.link === 'connecting' ? ask({ ...s, notice: ev.text }) : stay(s) // 连着时这种错误很常见，不说明断了
    case 'turn': return s.link === undefined || s.link === 'connected' ? stay(s) : ask(s)
    case 'link':
      if (ev.n !== s.asks) return firstRead(s)
      // 到点问的，答的还是原来那样：再读最后一眼就下结论
      return s.due && ev.now === s.link ? read({ ...at(s, ev.now), timing: false, late: true }) : linked(s, ev.now)
    case 'waited':
      if (ev.n !== s.waits || !s.timing || s.k !== 'checking' || !s.sessionWait) return stay(s)
      return ask({ ...s, timing: false, due: true, reconnecting: false })
    case 'finish': return s.k === 'ready' ? { state: s, actions: [{ a: 'close' }] } : stay(s)
    case 'reconnected': {
      if (!s.reconnecting) return stay(s)
      const next: AcpSetupState = { ...s, reconnecting: false }
      if (ev.reply.ok) return s.timing ? stay(next) : listen(next) // ok 只说明主进程收下了
      if (ev.reply.reason !== 'not-waiting') return broken(s, ev.reply.error)
      return ask(next) // 说不用重连 = 它已经在连、或连着了：问清楚是哪样
    }
  }
}

/** 知道了会话连没连着（它自己说的，或问来的） */
function linked(was: AcpSetupState, now: AcpLinkState): Step {
  if (was.link === undefined) return stay(was)
  const { due, notice } = was
  const s = at(was, now)
  const listening = s.k === 'checking' && s.sessionWait
  const late = s.k === 'failed' && s.what === 'late'
  if (listening || s.k === 'choose' || s.k === 'failed') {
    if (now === 'connected') return ready(s)
    // 停着等人点的时候会话自己动了：去等它说完（只是报了条提醒、还在连的不算动）
    if (now === 'connecting' && !listening) return notice === undefined ? listenAfresh(s) : stay(s)
    if (now === 'connecting') return s.timing && was.link === now ? stay(s) : listen(s)
    // 刚才还在连、现在没在连了：不用等到时限。说过原因、或已经等到头了，就是没连上；一句话没说的（被停掉了）先读一眼
    if (was.link === 'connecting' && (listening || late)) return due || late || notice !== undefined ? broken(s, notice ?? '') : read({ ...s, timing: false, late: true })
  }
  return firstRead(s)
}

// ── 走哪套接口 ────────────────────────────────────────────────────────────

/** 登录：有会话先走会话自己的；它说「不用等登录 / 没有这个对话 / 不认这个方式」就改走按 agent 的。`alive` = 这次还算不算数（面板关了、撤掉了就别再开第二条） */
export async function loginThrough<T extends AcpOpenLoginResult | AcpAuthenticateResult>(o: {
  session?: () => Promise<T>; cli: () => Promise<T>; alive: () => boolean; onVia: (via: AcpLoginVia) => void
}): Promise<T | AcpLoginFail> {
  try {
    if (o.session) {
      const r = await o.session()
      if (r.ok || !(r.reason === 'not-waiting' || r.reason === 'no-session' || r.reason === 'no-method')) return r
      if (!o.alive()) return { ok: false, error: r.error, reason: 'cancelled' }
      o.onVia('cli')
    }
    return await o.cli()
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
