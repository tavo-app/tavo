// 没开对话也能登录新 agent（ACP 通用化 P2c-2 任务 2；护栏 03b「ACP 通用会话」「只握手的预检」）。会话里的登录也从这里过，两边共用一家一把的锁
// （`loginPty.ts` 的 `createLoginLocks`）。
//
//   · **终端型**（`openCli`）：命令只来自启动声明的 `login.command(plan, { host, cwd })`，plan 只来自最近一次检测的结论，cwd 是空临时目录、
//     终端退出后删。任何退出码（含被关掉）都从现在起重新检测 —— TUI 的退出码不可靠，登没登好只认检测。
//   · **浏览器型**（`authenticateCli`，它自己开浏览器）：起一个只有自己看得见的进程（`precheck.ts` 的 `openBareAcp`），走到要登录就发**一次**
//     `authenticate`，之后再来的 `auth.required` 一律不理（transport 失败时自己会再发一次，照收就循环弹浏览器）。
//       成功 → 接着握手（重新计 20 秒）→ 回调用方 → 留 2 秒给它写凭证 → 关进程 → 先清「登录中」、再检测，以这次检测为准；
//       对方拒绝 → 原因只回给发起的那个面板，**不写进最近一次结论**（否则所有地方从「待登录」变成「检测失败」），也不另起检测；
//       撤掉 → 单独的结论 `cancelled`，不算失败；
//       没走到登录就坏了（没装、握手出错、进程没了、超时）→ 原因回给面板，再检测一次看现在到底是什么样。
//     对方收下过登录之后才坏 / 才撤的，也再检测一次：凭证可能已经写好了。
//   · **会话里的**（`openSession` / `authenticateSession`）：进程、登录态都是会话自己的，这里只管锁、怎么收尾、怎么回话。
//
// 占着锁的这段里哪一步抛错，锁都要放掉、调用方都要有回音（`starting` / `broke` / `finally`）。
// electron-free、不 import mcpBridge；起进程 / 起终端 / 临时目录全部注入。
import { tm } from '../../../shared/i18n/current.ts'
import type { AcpAuthenticateResult, AcpLoginFail, AcpOpenLoginResult } from '../../../shared/agentChat.ts'
import { isAuthenticateRun } from './auth.ts'
import { createLoginLocks, loginFail, sessionLoginPlan, spawnLoginPty, startAcpLogin, type LoginHold, type LoginPtySpawner, type SessionLogin } from './loginPty.ts'
import { oneLine, openBareAcp, type AcpPrecheckService, type PrecheckDeps } from './precheck.ts'
import type { AcpProfiles } from './profile.ts'

/** 登好之后、关进程之前留给它写凭证的时间 */
const LOGIN_GRACE_MS = 2_000

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))
/** 登录方式不在最近一次结论里（没检测过、作废了、那家不在名单、开关关着）：面板据此先检测 */
const noMethod = (): AcpLoginFail => loginFail(tm('errCore.acp.badLoginMethod'), 'no-method')
const notWaiting = (): AcpLoginFail => loginFail(tm('errCore.acp.notAwaitingLogin'), 'not-waiting')
const cancelled = (): AcpLoginFail => loginFail(tm('errCore.acp.loginCancelled'), 'cancelled')

type BareDeps = Omit<PrecheckDeps, 'track' | 'onPlans'>

export function createAcpLogins(o: {
  precheck: Pick<AcpPrecheckService, 'check' | 'loginPlan' | 'beginLogin' | 'track' | 'disposed'>
  /** 起只握手的进程要的那些，每次现取（同检测；`timeoutMs` = 握手上限） */
  bare(): BareDeps
  spawn: LoginPtySpawner
  log(m: string): void
}) {
  const locks = createLoginLocks(o)

  /** 中途抛错：记一笔，回给人看的原因。这里分不清是登录还是配置，说法两样都不提 */
  const broke = (agent: string, e: unknown): AcpLoginFail => {
    o.log(`[acp] 登录出错：${errText(e)}`)
    return loginFail(tm('chat.acp.loginBroke', { agent, reason: oneLine(errText(e)) }))
  }

  /** 占着锁起终端：没起来（含抛错）就把锁放掉 */
  const starting = (hold: LoginHold, agent: string, start: () => AcpOpenLoginResult): AcpOpenLoginResult => {
    let r: AcpOpenLoginResult
    try {
      r = start()
    } catch (e) {
      r = broke(agent, e)
    }
    if (!r.ok) hold.finish()
    return r
  }

  const browserLogin = (profiles: AcpProfiles, methodId: string, hold: LoginHold, deps: BareDeps): Promise<AcpAuthenticateResult> =>
    new Promise((reply) => {
      const { protocol } = profiles
      const stop = new AbortController()
      let asked = false
      /** 对方收下了 authenticate：凭证可能已经写好，怎么收场都要重新检测 */
      let accepted = false
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const arm = (): void => {
        if (settled) return
        clearTimeout(timer)
        timer = setTimeout(
          () => settle(loginFail(tm('errCore.acp.loginTimeout', { agent: protocol.agentName(), seconds: Math.ceil(deps.timeoutMs / 1000) })), true),
          deps.timeoutMs
        )
      }
      /** 登录本身有结果了：先回调用方，收尾在后面做。`recheck` = 之后要重新检测 */
      const settle = (r: AcpAuthenticateResult, recheck: boolean): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (!r.ok) {
          // 没登成：当场不再显示「登录中」；再点一次等这个进程退完就能开始
          hold.closing = true
          hold.clear()
        }
        reply(r)
        void wrapUp(r.ok, recheck).catch((e: unknown) => o.log(`[acp] 登录收尾出错：${errText(e)}`))
      }
      const wrapUp = async (ok: boolean, recheck: boolean): Promise<void> => {
        try {
          if (ok) await grace(bare.exited())
          await bare.end(stop.signal)
        } finally {
          hold.finish(recheck || accepted)
        }
      }
      const bare = openBareAcp(profiles, { ...deps, track: o.precheck.track }, {
        emit: (e) => {
          if (e.k === 'error' && e.fatal) return settle(loginFail(oneLine(e.message)), true)
          // 一次登录只发一次 authenticate，见文件头
          if (e.k !== 'auth.required' || asked || settled) return
          asked = true
          const live = bare.live()
          if (!live?.authPlans().some((p) => p.view.id === methodId && p.run.kind === 'authenticate')) return settle(noMethod(), true)
          clearTimeout(timer) // 等用户在浏览器里登，不计在握手的 20 秒里（transport 自己有 10 分钟的上限）
          void live
            .authenticate(methodId, () => {
              accepted = true
              arm()
            })
            // 有原因 = 对方拒绝；没有 = 进程没了
            .then((r) => (r.ok ? settle({ ok: true }, true) : settle(loginFail(oneLine(r.error ?? protocol.texts.processGone())), !r.error)))
            // 时限在上面停了：这里不接住，就再没有别的东西来结束这次登录
            .catch((e: unknown) => settle(broke(protocol.agentName(), e), true))
        },
        // 登录后握手做完；或者它本来就登着（没报要登录）
        ready: () => settle({ ok: true }, true)
      })
      hold.stop = () => {
        // 已经有结果、在收尾：不打断那 2 秒，只让后来的等它收完
        hold.closing = true
        if (settled) return
        stop.abort()
        settle(cancelled(), false)
      }
      arm()
      try {
        const refused = bare.start()
        if (refused) settle(loginFail(refused.message ?? protocol.texts.notRunning()), true)
      } catch (e) {
        settle(broke(protocol.agentName(), e), true)
      }
    })

  return {
    /** IPC `agentChat:acpCliOpenLogin`：终端型 */
    async openCli(cli: unknown, methodId: unknown, windowId: number): Promise<AcpOpenLoginResult> {
      const found = o.precheck.loginPlan(cli, methodId)
      if (found?.plan.run.kind !== 'terminal') return noMethod()
      const { id, profiles, plan } = found
      const agent = profiles.protocol.agentName()
      const lock = await locks.claim(id, { windowId, kind: 'terminal', agent })
      if (!lock.ok) return lock
      const { hold } = lock
      /** 删登录用的临时目录；还没建就没什么可删 */
      let tidy = (): void => {}
      const r = starting(hold, agent, () => {
        const deps = o.bare()
        const dir = deps.makeTempDir()
        tidy = () => {
          try {
            deps.removeDir(dir)
          } catch (e) {
            o.log(`[acp] 删不掉登录用的临时目录：${errText(e)}`)
          }
        }
        const started = spawnLoginPty({ plan, launch: profiles.launch, host: deps.host, cwd: dir, windowId, agent, spawn: o.spawn, log: o.log })
        if (!started.ok) return started
        void hold.follow(started.pty).then(() => {
          tidy()
          return locks.recheck(id)
        })
        return { ok: true, ptyId: started.pty.ptyId }
      })
      if (!r.ok) tidy()
      return r
    },
    /** IPC `agentChat:acpCliAuthenticate`：它自己开浏览器的。登录本身有结果就回，不等之后那次检测 */
    async authenticateCli(cli: unknown, methodId: unknown, windowId: number): Promise<AcpAuthenticateResult> {
      const found = o.precheck.loginPlan(cli, methodId)
      if (found?.plan.run.kind !== 'authenticate') return noMethod()
      const { id, profiles, plan } = found
      const agent = profiles.protocol.agentName()
      const lock = await locks.claim(id, { windowId, kind: 'agent', agent })
      if (!lock.ok) return lock
      let deps: BareDeps
      try {
        deps = o.bare()
      } catch (e) {
        lock.hold.finish()
        return broke(agent, e)
      }
      return browserLogin(profiles, plan.view.id, lock.hold, deps)
    },
    /** IPC `agentChat:acpCliCancelLogin`：只撤这个窗口自己发起的、没开对话的浏览器登录（终端型关掉终端就是；会话里的走 `cancelSession`） */
    cancelCli(cli: unknown, windowId: number): void {
      const hold = typeof cli === 'string' ? locks.at(cli) : undefined
      if (hold?.kind === 'agent' && hold.sessionId === undefined && hold.windowId === windowId) hold.stop()
    },
    /** IPC `agentChat:acpOpenLogin`：会话里的终端登录。`id` = 这家 agent（锁按它算） */
    async openSession(id: string, s: SessionLogin & { sessionId: string }): Promise<AcpOpenLoginResult> {
      const ready = sessionLoginPlan(s)
      if (!ready.ok) return ready
      const lock = await locks.claim(id, { windowId: s.windowId, sessionId: s.sessionId, kind: 'terminal', agent: s.agent })
      if (!lock.ok) return lock
      const { hold } = lock
      /** 检测还没回来，同一个会话又开始登录了：由新的那次收尾 */
      const replaced = (): boolean => {
        const now = locks.at(id)
        return now !== undefined && now !== hold && now.sessionId === s.sessionId
      }
      return starting(hold, s.agent, () =>
        startAcpLogin({
          ...s,
          spawn: (spec) => {
            const pty = o.spawn(spec)
            return { ...pty, exit: hold.follow(pty) }
          },
          recheck: () => locks.recheck(id),
          current: () => (s.current?.() ?? true) && !replaced(),
          log: o.log
        })
      )
    },
    /** IPC `agentChat:acpAuthenticate`：会话里的浏览器登录。登没登好由会话自己报（acp-state），这里不另起检测。
     *  相位不对、方法不对在这里先判、换成给用户看的句子（transport 借用的「rpc 失败」「进程不在」是内部词） */
    async authenticateSession(
      id: string,
      s: Pick<SessionLogin, 'acp' | 'windowId' | 'release'> & { methodId: unknown; sessionId: string; protocol: AcpProfiles['protocol']; current(): boolean }
    ): Promise<AcpAuthenticateResult> {
      const { acp, protocol } = s
      if (acp.phase() !== 'auth') return notWaiting()
      const plan = acp.authPlans().find((p) => p.view.id === s.methodId)
      if (!plan || !isAuthenticateRun(plan.run)) return noMethod()
      const lock = await locks.claim(id, { windowId: s.windowId, sessionId: s.sessionId, kind: 'agent', agent: protocol.agentName() })
      if (!lock.ok) return lock
      try {
        // 等旧的收完那几秒里会话可能关了、连好了
        if (!s.current() || acp.phase() !== 'auth') return notWaiting()
        let said: { ok: boolean; error?: string }
        try {
          said = await acp.authenticate(plan.view.id)
        } finally {
          s.release() // 不论成败都放行一次共用队列
        }
        if (said.ok) return { ok: true }
        if (said.error !== undefined) return loginFail(said.error)
        // 没有原因：进程自己没了，或撤掉了（`cancelSession`、打断、关会话、重连）
        return s.current() && acp.phase() === 'dead' ? loginFail(protocol.texts.processGone()) : cancelled()
      } finally {
        lock.hold.finish()
      }
    },
    /** IPC `agentChat:acpCancelLogin`：撤掉会话里的浏览器登录，随后 `authenticateSession` 回 cancelled。还在排队等旧的收完的别再开始，
     *  在等对方回话的撤掉。**不用 `interrupt()`**：它会清掉用户排着的消息 */
    cancelSession(id: string, s: Pick<SessionLogin, 'acp'> & { sessionId: string }): void {
      const hold = locks.at(id)
      if (hold?.kind === 'agent' && hold.sessionId === s.sessionId) hold.stop()
      s.acp.cancelAuthenticate()
    },
    closeWindow: locks.closeWindow
  }
}

/** 给它一会儿写凭证；自己先退了就不等 */
async function grace(gone: Promise<void> | undefined): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const waited = new Promise<void>((resolve) => (timer = setTimeout(resolve, LOGIN_GRACE_MS)))
  await (gone ? Promise.race([gone, waited]) : waited)
  clearTimeout(timer)
}
