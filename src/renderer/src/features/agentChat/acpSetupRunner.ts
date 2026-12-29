// 新 agent 登录面板的接线（ACP 通用化 P2c-2 任务 5）：`acpSetupFlow.ts` 说要做什么，这里去做——读状态、检测、登录、撤掉、重连、计时，
// 把回话再喂回状态机。不碰 React、不读 window（api 由面板交进来），Node 里裸跑（acpSetupFlow.test.ts）。
//
// 读 / 查一律走 `probeAcp`（任务 4 的 acpAuthProbe.ts）：它记着「检测说没装」，直接调 `acpPrecheck` 会把那句话绕没了。
// 面板自己不碰 AgentChatView 的状态：主进程推 acpAuthChanged 时，各个对话自己会再读一次（setupRecheck.ts）。
//
// 会话说了什么直接听它的事件流（`onEvent`，和对话自己订的是同一条，能有好几个订阅者），不从归约后的 `view` 里猜：view 合并过、丢了先后——
// 「又报一次要登录」「致命错误」挤在同一帧里只剩最后的样子；带失败卡的致命错误（对方起不来）根本不进 `view.notices`；
// 「真连上了」（`session.connected`）只给这里听，归约器里没有。
import type { AcpAuthenticateResult, AcpLinkState, AcpLoginFail, AcpOpenLoginResult, AgentChatModelCatalog, ChatEvent, CliInfo } from '../../../../shared/agentChat.ts'
import { noteAcpListed, probeAcp, type AcpProbeApi } from './acpAuthProbe.ts'
import { acpReadingOf, loginThrough, openAcpSetup, stepAcpSetup, type AcpNeed, type AcpReading, type AcpSetupAction, type AcpSetupEvent, type AcpSetupState } from './acpSetupFlow.ts'

export interface AcpSetupApi {
  agentChat: AcpProbeApi['agentChat'] & {
    listClis: (opts?: { fresh?: boolean }) => Promise<CliInfo[]>
    modelCatalog: (cli: string, force?: boolean) => Promise<AgentChatModelCatalog>
    onAcpAuthChanged: (cb: (p: { cli: string }) => void) => () => void
    onEvent: (sessionId: string, cb: (e: ChatEvent) => void) => () => void
    acpOpenLogin: (sessionId: string, methodId: string) => Promise<AcpOpenLoginResult>
    acpAuthenticate: (sessionId: string, methodId: string) => Promise<AcpAuthenticateResult>
    acpCancelLogin: (sessionId: string) => Promise<void>
    acpReconnect: (sessionId: string) => Promise<AcpAuthenticateResult>
    acpLink: (sessionId: string) => Promise<AcpLinkState>
    acpCliOpenLogin: (cliId: string, methodId: string) => Promise<AcpOpenLoginResult>
    acpCliAuthenticate: (cliId: string, methodId: string) => Promise<AcpAuthenticateResult>
    acpCliCancelLogin: (cliId: string) => Promise<void>
  }
  pty: { kill: (ptyId: string) => void }
}

/** 会话的事件里和登录面板有关的那几样（含义见 acpSetupFlow.ts 文件头）；别的 = undefined。
 *  **`session.ready` 不在里面**：那之后还要设模型、设强度、切「先问」，每步都可能再失败 */
export function acpSessionEvent(e: ChatEvent): AcpSetupEvent | undefined {
  switch (e.k) {
    case 'auth.required': return { e: 'waiting', need: { need: e.need, methods: e.methods, ...(e.message ? { message: e.message } : {}) } }
    case 'auth.cleared': return { e: 'waiting', need: null }
    case 'error': return { e: e.fatal ? 'fatal' : 'notice', text: e.message }
    case 'turn.start': case 'turn.done': return { e: 'turn' }
    case 'session.connected':
    case 'text.delta': case 'text.done': case 'thinking': case 'exec.start': case 'approval.request': return { e: 'connected' }
    default: return undefined
  }
}

export interface AcpSetupRunner {
  state(): AcpSetupState
  subscribe(fn: () => void): () => void
  /** 挂上推送、读第一眼 */
  start(): void
  send(ev: AcpSetupEvent): void
  /** 给内嵌终端当 `open`：走会话的还是按 agent 的由这里定 */
  openTerminal(): Promise<AcpOpenLoginResult>
  terminalExited(code: number | null): void
  /** 面板没了：撤掉在等的浏览器登录（终端由 LoginTerminal 卸载时关） */
  dispose(): void
}

/** slow = 第一眼多久没读回来就显示「正在检测」；settle = 登录收尾之后，会话一直没开始重新连时等多久；
 *  limit = 它正在连时最多等多久：比主进程自己的上限（起会话两步各 30 秒、之后三步各 10 秒，到点都会报出来）长一点，
 *  平时轮不到它说话——轮到的多半是在等待资源。两样到点都不说「可以用了」。acpSetupLive.test.ts 按主进程的常量核对 limit */
export const MS = { slow: 120, settle: 5_000, limit: 100_000 }

export function createAcpSetupRunner(o: {
  cli: Pick<CliInfo, 'id' | 'available'>
  sessionId?: string
  /** 打开那一刻会话已经在等登录；之后的变化听它的事件 */
  authNeed?: AcpNeed
  /** 给不登录也能用的那家加自己的账号；不和 `sessionId` 一起给 */
  adding?: boolean
  api: AcpSetupApi
  onClose: () => void
  ms?: typeof MS
}): AcpSetupRunner {
  const { api, sessionId } = o
  const id = o.cli.id
  const ms = o.ms ?? MS
  const chat = api.agentChat
  const listeners = new Set<() => void>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const first = openAcpSetup({ available: o.cli.available, session: sessionId !== undefined, ...(o.adding ? { adding: true } : {}), ...(o.authNeed ? { waiting: o.authNeed } : {}) })
  let state = first.state
  let gone = false
  let offs: (() => void)[] | undefined
  let ptyId: string | undefined

  const later = (fn: () => void, after: number): void => {
    const t = setTimeout(() => { timers.delete(t); fn() }, after)
    timers.add(t)
  }
  const send = (ev: AcpSetupEvent): void => {
    if (gone) return
    const r = stepAcpSetup(state, ev)
    const changed = r.state !== state
    state = r.state
    if (changed) for (const fn of listeners) fn()
    for (const a of r.actions) act(a)
  }

  const listed = async (fresh: boolean): Promise<boolean | undefined> => {
    const list = await (fresh ? chat.listClis({ fresh: true }) : chat.listClis()).catch(() => null)
    const available = list?.find((c) => c.id === id)?.available
    if (available !== undefined) noteAcpListed(id, available)
    return available
  }
  /** 加账号的连模型清单一起读。在状态之后读：主进程先记清单、再说「好了」 */
  const withModels = async (now: AcpReading): Promise<AcpReading> => {
    if (!o.adding) return now
    const models = (await chat.modelCatalog(id, true).catch(() => null))?.models.map((m) => m.id) ?? []
    return models.length ? { ...now, models } : now
  }
  const peek = async (available: boolean | undefined): Promise<AcpReading> => withModels(acpReadingOf(available, await probeAcp(id, 'peek', api).catch(() => null)))
  /** 列表说没装就不起进程。查完再读一眼：途中会话可能又报了新的登录态，以新的为准 */
  const lookUp = async (force: boolean): Promise<AcpReading> => {
    const available = await listed(force)
    if (available === false) return { r: 'notInstalled' }
    let said: AcpReading
    try {
      said = acpReadingOf(available, await probeAcp(id, force ? 'force' : 'check', api))
    } catch (e) {
      return { r: 'failed', reason: e instanceof Error ? e.message : String(e) }
    }
    if (said.r === 'notInstalled') return said
    const now = await peek(available)
    return now.r === 'unknown' && !now.busy ? withModels(said) : now
  }
  const alive = (run: number): boolean => !gone && state.run === run && (state.k === 'terminal' || state.k === 'browser')
  const reconnect = async (sid: string): Promise<AcpAuthenticateResult> => {
    try {
      return await chat.acpReconnect(sid)
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }
  /** 撤登录、关终端是顺手的事：对方已经没了也不用报 */
  const quiet = (p: Promise<void>): void => { void p.catch(() => {}) }

  const act = (a: AcpSetupAction): void => {
    switch (a.a) {
      case 'read': void listed(false).then(peek).then((now) => send({ e: 'read', n: a.n, now })); return
      case 'check': void lookUp(a.force).then((now) => send({ e: 'checked', n: a.n, now })); return
      case 'authenticate': {
        const { run, method } = a
        void loginThrough<AcpAuthenticateResult>({
          ...(sessionId === undefined ? {} : { session: () => chat.acpAuthenticate(sessionId, method.id) }),
          cli: () => chat.acpCliAuthenticate(id, method.id),
          alive: () => alive(run), onVia: (via) => send({ e: 'via', run, via })
        }).then((reply) => send({ e: 'replied', run, reply }))
        return
      }
      case 'cancelLogin': quiet(a.via === 'session' && sessionId !== undefined ? chat.acpCancelLogin(sessionId) : chat.acpCliCancelLogin(id)); return
      case 'closeTerminal': if (ptyId) api.pty.kill(ptyId); return
      // 问不着就当没连着：下一步是替它重新连，连不上会照实说
      case 'link': if (sessionId !== undefined) void chat.acpLink(sessionId).catch(() => 'off' as const).then((now) => send({ e: 'link', n: a.n, now })); return
      case 'wait': later(() => send({ e: 'waited', n: a.n }), a.long ? ms.limit : ms.settle); return
      case 'reconnect': if (sessionId !== undefined) void reconnect(sessionId).then((reply) => send({ e: 'reconnected', reply })); return
      case 'close': o.onClose()
    }
  }

  return {
    state: () => state,
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn) } },
    start: () => {
      if (offs || gone) return
      offs = [chat.onAcpAuthChanged(({ cli }) => { if (cli === id) send({ e: 'push' }) })]
      if (sessionId !== undefined) offs.push(chat.onEvent(sessionId, (e) => { const ev = acpSessionEvent(e); if (ev) send(ev) }))
      for (const a of first.actions) act(a)
      if (state.k === 'opening') later(() => send({ e: 'slow' }), ms.slow)
    },
    send,
    openTerminal: async () => {
      const { run, method } = state
      ptyId = undefined
      const fail = (error: string): AcpLoginFail => ({ ok: false, error, reason: 'cancelled' })
      if (!method || !alive(run)) return fail('')
      const reply = await loginThrough<AcpOpenLoginResult>({
        ...(sessionId === undefined ? {} : { session: () => chat.acpOpenLogin(sessionId, method.id) }),
        cli: () => chat.acpCliOpenLogin(id, method.id),
        alive: () => alive(run), onVia: (via) => send({ e: 'via', run, via })
      })
      if (reply.ok && alive(run)) ptyId = reply.ptyId
      send({ e: 'replied', run, reply })
      return reply
    },
    terminalExited: (code) => send({ e: 'exited', run: state.run, code }),
    dispose: () => {
      if (gone) return
      const { k, via } = state
      gone = true
      for (const off of offs ?? []) off()
      for (const t of timers) clearTimeout(t)
      timers.clear()
      listeners.clear()
      if (k === 'browser') act({ a: 'cancelLogin', via })
    }
  }
}
