// 通用 ACP agent 的终端登录：主进程起登录终端、跑完之后接回会话（ACP 通用化 P2a 任务 11b；护栏 03b「ACP 通用会话」）。
//
// 终端里跑的命令只有一个来源：启动声明的 `login.command(plan, …)`（通用实现在任务 12，omp 不声明）。这里原样交给 spawner ——
// bin / args / env / cwd 一个字都不改、不往 env 里加任何东西（环境净化在 `login.command` 里做完；对方 initialize 报的
// `_meta.terminal-auth.command` 永远不读、不执行，`auth.ts` 的 `planAuthMethods` 早就把它丢了）。
// 真正起进程的是 `pty.ts` 的 `spawnDirectPty`（electron 层，不经登录 shell、不注入密钥柜）；本文件 electron-free，测试注入假 spawner。
//
// 跑完（`startAcpLogin`，会话里的登录）：
//   · 退出码 0 → `then === 'authenticate'` 就 `acp.authenticate(methodId)`，否则**立刻** `acp.reconnect()`，另做一次检测给别处看 ——
//     不等检测：它可能超时，不能因此说登好的人没登好；
//   · 非 0 / 被关 → TUI 的退出码不可靠（登好了按 Ctrl+C、直接关掉终端节点），先检测：登好了才 `reconnect()`，
//     否则 `promptLoginAgain(chat.acp.loginExited)`，会话留在待登录（P2c-2 任务 2）；没有退出码（被关掉）说 `loginNotDone`，不写问号（任务 5）。
//   `reconnect()` 之后、`authenticate` 落定（不论成败）之后各调一次 `release()`（会话层传 `scheduleRelease(live)`：
//   待登录期间电脑前打的消息留在共用队列里 —— M-A 选②）。握手真正做完时会话层的 `onReady` 也放行一次，两下不会重发：
//   放行时看的是那一刻的 phase，还没连上就不动。
//
// 一家一把锁（`createLoginLocks`，P2c-2 任务 2）：会话里的登录与没开对话的登录（`cliLogin.ts`）共用。有人在登，第二处回 in-progress；
// 正在收的等它收完再开新的。**锁一定放得掉**：终端从有人要关它起最多等 3 秒，到点硬结束，再过 1 秒不管退没退都放锁往下走。
import { tm } from '../../../shared/i18n/current.ts'
import type { AcpLoginFail, AcpLoginFailReason, AcpOpenLoginResult, AcpPrecheckResult, HostPaths } from '../../../shared/agentChat.ts'
import type { AcpAuthPlan } from './auth.ts'
import type { AcpPrecheckService, LoginKind } from './precheck.ts'
import type { AcpLive } from './transport.ts'
import type { AcpLaunchProfile } from './profile.ts'
import { ProjectPathRefusedError } from './projectRules.ts'
import { ManagedConfigError, managedConfigText } from './managedConfig.ts'

/** 起好的登录终端：终端号（界面拿它挂终端节点，`pty:data:<id>` / `pty:exit:<id>` 照常）与退出码（被信号杀掉 = null） */
export interface LoginPty {
  ptyId: string
  exit: Promise<number | null>
  /** 结束它连同里面跑的，`hard`（只认严格的 true）= SIGKILL。自己拿着句柄，不靠终端那张表（`pty:kill` 先把它从表里删了）；
   *  真退出之后再调什么都不做（进程号可能已经给了别人） */
  kill(hard?: boolean): void
  /** 有人要关它了（关终端节点 / 关窗口 / 资源面板停止 / 退出应用 / 上面的 kill）：只是开始，进程还没退。最多叫一次 */
  onClosing(cb: () => void): void
}
export type LoginPtySpawner = (spec: {
  bin: string
  args: string[]
  env: Record<string, string>
  cwd: string
  cols: number
  rows: number
  windowId: number
  /** 资源面板里这个终端的名字（`chat.acp.loginPtyName`） */
  name: string
}) => LoginPty

const COLS = 100
const ROWS = 30
/** 有人要关登录终端之后给它多久自己退，到点硬结束 */
const CLOSE_GRACE_MS = 3_000
/** 硬结束之后再等多久：到点不管退没退都放锁 */
const HARD_EXIT_WAIT_MS = 1_000

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))
export const loginFail = (error: string, reason?: AcpLoginFailReason): AcpLoginFail => ({ ok: false, error, ...(reason ? { reason } : {}) })

/** 按启动声明的命令起一个登录终端。没有命令（不是终端型、程序不在了……）或起不来 → 给人看的原因 */
export function spawnLoginPty(o: {
  plan: AcpAuthPlan | undefined
  launch: AcpLaunchProfile
  host: HostPaths
  cwd: string
  windowId: number
  /** 显示名（`{agent}`） */
  agent: string
  spawn: LoginPtySpawner
  log(m: string): void
}): { ok: true; pty: LoginPty } | AcpLoginFail {
  let spec: ReturnType<NonNullable<AcpLaunchProfile['login']>['command']> = null
  try {
    spec = o.plan?.run.kind === 'terminal' ? (o.launch.login?.command(o.plan, { host: o.host, cwd: o.cwd }) ?? null) : null
  } catch (e) {
    // 项目里有它会擅自加载的东西（P2g）：message 已经是说给人听的那句
    if (e instanceof ProjectPathRefusedError) {
      o.log(`[acp] 登录终端没开：${e.message}`)
      return loginFail(e.message)
    }
    // 受管配置没放好（`acp/managedConfig.ts`，message 带 `managed-config:<原因码>`）：不开终端，把原因说出来
    const m = errText(e)
    o.log(`[acp] 登录前的受管配置没放好：${m}`)
    const file = e instanceof ManagedConfigError && e.file !== undefined ? e.file : (o.launch.managedFile ?? '')
    return loginFail(managedConfigText(o.agent, m, file, 'login') ?? tm('chat.acp.loginBroke', { agent: o.agent, reason: m }))
  }
  if (!spec) return loginFail(tm('errCore.acp.noLoginCommand', { agent: o.agent }), 'no-method')
  try {
    return { ok: true, pty: o.spawn({ bin: spec.bin, args: spec.args, env: spec.env, cwd: spec.cwd, cols: COLS, rows: ROWS, windowId: o.windowId, name: tm('chat.acp.loginPtyName', { agent: o.agent }) }) }
  } catch (e) {
    const reason = errText(e)
    o.log(`[acp] 登录终端没起来：${reason}`)
    return loginFail(tm('chat.acp.loginBroke', { agent: o.agent, reason }))
  }
}

export interface SessionLogin {
  acp: AcpLive
  launch: AcpLaunchProfile
  host: HostPaths
  cwd: string
  methodId: string
  windowId: number
  /** 显示名（`{agent}`） */
  agent: string
  release(): void
  /** 等检测回来的期间这次登录还算不算数：会话关了、或同一个会话又开始登录了就不再碰它。缺省一直算 */
  current?(): boolean
}

/** 现在能不能在终端里登录这个会话：不能的回原因（占锁之前先问一遍，免得「登录中」闪一下） */
export function sessionLoginPlan(o: Pick<SessionLogin, 'acp' | 'methodId' | 'agent'>): { ok: true; plan: AcpAuthPlan; then: 'reconnect' | 'authenticate' } | AcpLoginFail {
  if (o.acp.phase() !== 'auth') return loginFail(tm('errCore.acp.notAwaitingLogin'), 'not-waiting')
  const plan = o.acp.authPlans().find((p) => p.view.id === o.methodId)
  if (plan?.run.kind !== 'terminal') return loginFail(tm('errCore.acp.noLoginCommand', { agent: o.agent }), 'no-method')
  return { ok: true, plan, then: plan.run.then }
}

export function startAcpLogin(
  o: SessionLogin & {
    spawn: LoginPtySpawner
    /** 从现在起检测一次这家（P2c-2 任务 2，产品里 = `precheck.check(id, { force: true })`） */
    recheck(): Promise<AcpPrecheckResult>
    log(m: string): void
  }
): AcpOpenLoginResult {
  const found = sessionLoginPlan(o)
  if (!found.ok) return found
  const started = spawnLoginPty({ ...o, plan: found.plan })
  if (!started.ok) return started
  const current = (): boolean => o.current?.() ?? true
  const reconnect = (): void => {
    o.acp.reconnect()
    o.release()
  }
  void started.pty.exit
    .then(async (code) => {
      if (code === 0 && found.then === 'authenticate') {
        try { await o.acp.authenticate(o.methodId) } finally { o.release() }
        return
      }
      if (code === 0) {
        if (current()) reconnect()
        await o.recheck()
        return
      }
      const said = await o.recheck()
      if (!current()) return
      if (said.ok && said.authState === 'ready') return reconnect()
      // 缺的是配置的那一类（goose 的 provider）别说成登录没完成
      const setup = said.ok && said.authState === 'setup'
      if (code === null) o.acp.promptLoginAgain(tm(setup ? 'chat.acp.setupNotDone' : 'chat.acp.loginNotDone'))
      else o.acp.promptLoginAgain(tm(setup ? 'chat.acp.setupExited' : 'chat.acp.loginExited', { code: String(code) }))
    })
    .catch((e: unknown) => { o.log(`[acp] 登录终端收尾出错：${errText(e)}`) })
  return { ok: true, ptyId: started.pty.ptyId }
}

/** 一次登录占着的锁 */
export interface LoginHold {
  readonly windowId: number
  /** 哪个会话发起的；没开对话的登录是 undefined */
  readonly sessionId?: string
  readonly kind: LoginKind
  /** 在收了：之后来的不再回 in-progress，等它收完 */
  closing: boolean
  /** 叫它收（关窗口、撤掉）。占着的人自己换成真正的做法；缺省只标上 closing */
  stop(): void
  /** 先清「登录中」，锁还占着。回「这期间有没有人要过检测、被挡下了」 */
  clear(): boolean
  /** 收完了：清「登录中」、放锁；`recheck` 或有人要过检测 → 从现在起检测一次（最后一个窗口关了、应用在退的不检测） */
  finish(recheck?: boolean): void
  /** 这把锁跟着这个终端走：它退出（或关它关到点了）就放锁，**在回来的 Promise 落定之前放** —— 收尾里放行出去的那条消息再触发登录时能起新终端。
   *  回退出码；被关掉的一律 null，不管它以几退出 */
  follow(pty: LoginPty): Promise<number | null>
}

export function createLoginLocks(o: { precheck: Pick<AcpPrecheckService, 'check' | 'beginLogin' | 'track' | 'disposed'>; log(m: string): void }) {
  const slots = new Map<string, LoginHold & { gone: Promise<void> }>()
  /** 最后一个窗口关了：收尾时不再检测。又有人来登录 = 又有窗口了 */
  let noWindow = false
  const recheck = (id: string): Promise<AcpPrecheckResult> => (noWindow ? Promise.resolve({ ok: false, reason: 'cancelled' }) : o.precheck.check(id, { force: true }))

  const makeHold = (id: string, who: { windowId: number; sessionId?: string; kind: LoginKind }): LoginHold & { gone: Promise<void> } => {
    const endLogin = o.precheck.beginLogin(id, who.kind)
    let opened: () => void = () => {}
    let wanted = false
    const hold: LoginHold & { gone: Promise<void> } = {
      ...who,
      closing: false,
      gone: new Promise<void>((resolve) => (opened = resolve)),
      stop: () => { hold.closing = true },
      // 出错只记一笔：它后面总跟着放锁、回调用方，不能被这一步挡住
      clear: () => {
        try { wanted = endLogin() || wanted } catch (e) { o.log(`[acp] 清「登录中」出错：${errText(e)}`) }
        return wanted
      },
      finish: (again = false) => {
        hold.closing = true
        const check = hold.clear() || again
        if (slots.get(id) === hold) slots.delete(id)
        opened()
        if (check) void recheck(id)
      },
      follow: (pty) => {
        const untrack = o.precheck.track((hard) => pty.kill(hard))
        void pty.exit.then(untrack, untrack)
        return new Promise((resolve) => {
          let over = false
          let timer: ReturnType<typeof setTimeout> | undefined
          const end = (code: number | null): void => {
            if (over) return
            over = true
            clearTimeout(timer)
            // 被关掉的没有退出码可信：关的时候有的 CLI 会收拾干净、以 0 退出，照收就成了「登好了」。要在 finish() 之前看（它会标上 closing）
            const said = hold.closing ? null : code
            hold.finish()
            resolve(said)
          }
          const closing = (): void => {
            if (over || hold.closing) return
            hold.closing = true
            timer = setTimeout(() => {
              o.log(`[acp] 登录终端 ${pty.ptyId} 关了 ${CLOSE_GRACE_MS / 1000} 秒还没退出，强制结束`)
              timer = setTimeout(() => end(null), HARD_EXIT_WAIT_MS)
              try { pty.kill(true) } catch (e) { o.log(`[acp] 强制结束登录终端出错：${errText(e)}`) }
            }, CLOSE_GRACE_MS)
          }
          void pty.exit.then(end, () => end(null))
          pty.onClosing(closing)
          hold.stop = () => {
            if (over || hold.closing) return
            closing()
            pty.kill()
          }
        })
      }
    }
    return hold
  }

  return {
    recheck,
    /** 占这家的锁。没人占着就在这一拍占上；有人在登 → in-progress；在收 → 排在它后面，等它收完（等的时候被撤掉、应用退出 → cancelled） */
    async claim(id: string, who: { windowId: number; sessionId?: string; kind: LoginKind; agent: string }): Promise<{ ok: true; hold: LoginHold } | AcpLoginFail> {
      const { agent, ...rest } = who
      const before = slots.get(id)
      if (before && !before.closing) {
        const same = who.sessionId !== undefined && who.sessionId === before.sessionId
        return loginFail(same ? tm('errCore.acp.loginInProgress') : tm('errCore.acp.loginElsewhere', { agent }), 'in-progress')
      }
      if (o.precheck.disposed()) return loginFail(tm('errCore.acp.loginCancelled'), 'cancelled')
      noWindow = false
      const hold = makeHold(id, rest)
      slots.set(id, hold)
      if (before) await before.gone
      if (hold.closing || o.precheck.disposed()) {
        hold.finish()
        return loginFail(tm('errCore.acp.loginCancelled'), 'cancelled')
      }
      return { ok: true, hold }
    },
    /** 这家此刻的锁 */
    at: (id: string): LoginHold | undefined => slots.get(id),
    /** 窗口关了 / 换页了：只收它发起的。`last` = 没有别的窗口了 */
    closeWindow(windowId: number, last: boolean): void {
      noWindow = last
      for (const hold of [...slots.values()]) if (hold.windowId === windowId) hold.stop()
    }
  }
}
export type LoginLocks = ReturnType<typeof createLoginLocks>
