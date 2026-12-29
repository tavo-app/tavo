import { CLOUD_PROTOCOL, CloudError, type CloudNode } from '../../shared/cloudExecution.ts'
import {
  DEFAULT_ACCOUNT, IDLE_SETUP, defaultRunnerPath, defaultWorkRoot, isLoginUser, isMacPath, looksLikeMac, parseServerAddress, serverAddressText,
  type SetupAction, type SetupAdvice, type SetupDownReason, type SetupLoginError, type SetupMacFail, type SetupStep, type SetupView,
} from '../../shared/cloudMachineSetup.ts'
import type { CloudMachine, CloudMachineInput, CloudMachineProbe } from '../../shared/cloudMachines.ts'
import { helloReady, helloTaskFields } from './ensureProject.ts'
import { dropRootKeyScript, pasteLineFor, type BootstrapOutcome, type BootstrapRun, type LoginAuth } from './sshBootstrap.ts'
import { compareHostKeys, fingerprint, type HostKey } from './sshDirect.ts'
import type { ProvisionInput } from './provisionScript.ts'
import type { AdviceInput } from './setupAdvice.ts'

/** 「填 IP 就能用」的状态机（2026-12-21）。同一时间只装一台；界面只照着 SetupView 画，关掉弹层照样跑。
 *  依赖全部注入：Electron 接线在 setupIpc.ts，单测用假的。
 *  三条不许破的规矩：① 密码只在 secret 里，任何视图 / 日志 / AI 输入都没有它；② 没点「同意并安装」之前，对服务器只做「能不能登录」的检查，
 *  什么都不改；③ AI 给的命令存在这里，只有回传同一个 id 的批准才执行。 */
export interface SetupDeps {
  /** false = 这个系统上用不了（Windows：通道写死 /usr/bin/ssh） */
  supported: boolean
  reach(host: string, port: number): Promise<'open' | SetupDownReason>
  scan(host: string, port: number): Promise<HostKey[]>
  /** 对方 SSH 自报的那一行版本；拿不到就空串 */
  banner?(host: string, port: number): Promise<string>
  /** 这台电脑上的用户名：连自己的 Mac 时多半是同一个 */
  localUser?(): string
  /** 以前记过的：应用自己的 / 用户 ~/.ssh/known_hosts 里的 */
  known(host: string, port: number): Promise<{ own: HostKey[]; user: HostKey[] }>
  remember(host: string, port: number, keys: HostKey[]): void
  /** 可能还留着「贴一行」临时公钥的服务器，落盘：中途退出应用也不会忘了删 */
  rootKeys: { list(): Array<{ host: string; port: number }>; set(host: string, port: number, left: boolean): void }
  publicKey(): Promise<string>
  /** 用户 ssh 配置里 HostName 等于这个 IP 的别名 */
  alias(host: string): string | undefined
  run(input: BootstrapRun): Promise<{ outcome: BootstrapOutcome; log: string }>
  script(input: Omit<ProvisionInput, 'runnerSource' | 'runnerTasksSource'>): string
  rpc(node: CloudNode, body: Record<string, unknown>): Promise<unknown>
  store: { list(): Array<{ machine: CloudMachine | null }>; get(id: string): CloudMachine | undefined; save(input: unknown, id?: string): CloudMachine; setDisabled(id: string, on: boolean): unknown; setProbe(id: string, probe: CloudMachineProbe): unknown }
  advise(input: Omit<AdviceInput, 'lang'>, cli: unknown, signal: AbortSignal): Promise<SetupAdvice>
  defaultName(mac?: boolean): string
  changed(view: SetupView): void
  machinesChanged(): void
  /** 没人看着时才会真弹，由接线层判断 */
  notify(kind: 'done' | 'failed'): void
  now?(): number
  wait?(ms: number, signal: AbortSignal): Promise<void>
}
const CHECK_MS = 25_000
const INSTALL_MS = 15 * 60_000
/** Mac 上可能要先下载 Apple 命令行工具（近 1 GB） */
const INSTALL_MAC_MS = 45 * 60_000
const FIX_MS = 5 * 60_000
const PASTE_MS = 15 * 60_000
/** 贴一行等这么久还没登上，就说说可能的原因 */
const PASTE_SLOW_MS = 60_000
/** 失败停着时密码最多留这么久（为了「重试」不用再填） */
const KEEP_SECRET_MS = 15 * 60_000
const STEP_OF: Record<string, SetupStep> = { 'eas-step:login': 'system', 'eas-step:system': 'system', 'eas-step:account': 'account', 'eas-step:runtime': 'runtime' }

/** 装的时候还没有机器档案：临时拼一个只用来发 hello / ensure_repo，从不落盘 */
const setupNode = (input: CloudMachineInput, repo: string): CloudNode => ({ id: 'setup--000000000000', revision: 1, project: input.workRoot, provider: 'self-hosted',
  transport: { ...input.transport, runnerPath: input.runnerPath, repo }, includeFiles: [], consent: true })
const sleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise(resolve => {
  const done = (): void => { clearTimeout(t); signal.removeEventListener('abort', done); resolve() }
  const t = setTimeout(done, ms); t.unref()
  signal.addEventListener('abort', done, { once: true })
})

export class MachineSetup {
  private readonly deps: SetupDeps
  private view: SetupView = { ...IDLE_SETUP }
  private auth: LoginAuth | undefined
  private sudoPassword: string | undefined
  private flight = new AbortController()
  private forget: NodeJS.Timeout | undefined
  /** 给用户看过「贴一行」：root 里可能有那行临时公钥，收尾时要删 */
  private lineShown = false
  private sweeping = false
  constructor(deps: SetupDeps) { this.deps = deps }

  get(): SetupView { return this.view }

  act(action: SetupAction): SetupView {
    switch (action.type) {
      case 'connect': if (this.view.stage !== 'installing') void this.connect(action.address, action.machineId, action.trust === true); break
      case 'login': void this.login(action.user, action.password); break
      case 'install': if (this.view.stage === 'login' && this.view.needs === 'none' && !this.view.busy) void this.install(); break
      case 'paste': if (this.view.stage === 'login') void this.paste(); break
      case 'use-password': if (this.view.stage === 'paste') { this.next(); this.set({ stage: 'login', needs: 'password', passwordAllowed: true, line: undefined }) } break
      case 'retry': this.retry(); break
      case 'ask': void this.ask(action.cli); break
      case 'approve': void this.approve(action.id); break
      case 'decline': if (this.view.stage === 'failed' && this.view.advice) { this.next(); this.set({ advice: { state: 'declined' } }) } break
      case 'reset': if (this.view.stage !== 'installing') this.reset(); break
      case 'attend': break // 接线层自己记着谁在看
    }
    return this.view
  }

  private set(patch: Partial<SetupView>): void { this.view = { ...this.view, ...patch }; this.deps.changed(this.view) }
  /** 换一步：上一步还在路上的东西全部作废。返回的信号被中止 = 这一步过时了。 */
  private next(): AbortSignal { this.flight.abort(); this.flight = new AbortController(); return this.flight.signal }
  private clearSecret(): void { this.auth = undefined; this.sudoPassword = undefined; clearTimeout(this.forget); this.forget = undefined }
  /** 失败停久了只忘密码：钥匙不是秘密，留着才能把 root 里的临时公钥删掉 */
  private forgetPasswords(): void { if (this.auth?.kind === 'password') this.auth = undefined; this.sudoPassword = undefined }
  private wait(ms: number, signal: AbortSignal): Promise<void> { return (this.deps.wait ?? sleep)(ms, signal) }

  private reset(): void {
    this.next()
    void this.dropRootKey()
    this.clearSecret()
    this.view = { ...IDLE_SETUP }
    this.deps.changed(this.view)
  }
  /** 把「贴一行」留在 root 里的临时公钥删掉。没贴过就不动。回 false = 该删没删掉。
   *  手上没有登录方式时就用那把公钥自己登一次：登不上 = 它现在不在 root 里（落盘的记录留着，下次 sweep 再看一眼，防他晚一步才贴）。 */
  private async dropRootKey(): Promise<boolean> {
    if (!this.lineShown) return true
    this.lineShown = false
    const { host, port } = this.view
    const known = this.auth
    const outcome = await this.runDrop(host, port, known ?? { kind: 'app', user: 'root' }, this.sudoPassword)
    if (outcome?.kind === 'exit' && outcome.code === 0) { this.deps.rootKeys.set(host, port, false); return true }
    return outcome?.kind === 'auth' && (known ?? { kind: 'app' }).kind === 'app'
  }
  private async runDrop(host: string, port: number, auth: LoginAuth, sudoPassword?: string): Promise<BootstrapOutcome | undefined> {
    try { return (await this.deps.run({ host, port, auth, sudoPassword, script: dropRootKeyScript(await this.deps.publicKey()), timeoutMs: CHECK_MS })).outcome } catch { return undefined }
  }
  /** 上次没删成的（中途退出、当时断网）再删一次。应用启动后跑一遍；只登录贴过那一行的服务器，只删自己那一行。 */
  async sweep(): Promise<void> {
    if (this.sweeping || !this.deps.supported) return
    this.sweeping = true
    try {
      for (const { host, port } of this.deps.rootKeys.list()) {
        if (this.view.stage !== 'idle' && this.view.host === host && this.view.port === port) continue // 正在用
        const o = await this.runDrop(host, port, { kind: 'app', user: 'root' })
        // 登不上 = 已经不在了；主机公钥换了 = 那台服务器重装过或换了人
        if ((o?.kind === 'exit' && o.code === 0) || o?.kind === 'auth' || o?.kind === 'hostkey') this.deps.rootKeys.set(host, port, false)
      }
    } finally { this.sweeping = false }
  }

  private async connect(address: string, machineId: string | undefined, trust: boolean): Promise<void> {
    const at = parseServerAddress(String(address))
    // 「信任」只认他刚才在界面上看到的那个指纹：重新扫到的又变了就再问一次，不把密码交给没见过的那台
    const seen = trust && at && this.view.stage === 'changed' && this.view.host === at.host && this.view.port === at.port ? this.view.fingerprint : undefined
    this.reset()
    if (!at) return
    const signal = this.next()
    const base: SetupView = { ...IDLE_SETUP, host: at.host, port: at.port, address: serverAddressText(at), user: at.user ?? 'root', ...(typeof machineId === 'string' ? { machineId } : {}) }
    this.lineShown = false
    this.view = base
    if (!this.deps.supported) { this.set({ stage: 'down', downReason: 'platform' }); return }
    this.set({ stage: 'connecting' })
    try {
      const reach = await this.deps.reach(at.host, at.port)
      if (signal.aborted) return
      if (reach !== 'open') { this.set({ stage: 'down', downReason: reach }); return }
      const keys = await this.deps.scan(at.host, at.port)
      if (signal.aborted) return
      if (!keys.length) { this.set({ stage: 'down', downReason: 'not-ssh' }); return }
      const known = await this.deps.known(at.host, at.port)
      if (signal.aborted) return
      const own = compareHostKeys(known.own, keys), theirs = compareHostKeys(known.user, keys)
      // 自己记过的说了算；没记过才看用户自己的 known_hosts
      const verdict = own === 'new' ? theirs : own
      if (verdict === 'changed' && !(seen && seen === fingerprint(keys))) { this.set({ stage: 'changed', fingerprint: fingerprint(keys) }); return }
      this.deps.remember(at.host, at.port, keys)
      const mac = looksLikeMac(await this.deps.banner?.(at.host, at.port).catch(() => '') ?? '', at.host)
      if (signal.aborted) return
      this.view = { ...this.view, fingerprint: fingerprint(keys), knownHost: verdict === 'same', mac }
      await this.tryKeys(at.host, at.port, at.user, signal)
    } catch { if (!signal.aborted) this.set({ stage: 'down', downReason: 'local' }) }
  }

  /** 电脑上已有的钥匙能不能直接登录。自己最多猜两次：不轮着猜用户名（不存在的用户会被 fail2ban 记成攻击）。
   *  服务器点了名（「请用 ubuntu 登录」）的再试那一个：能收到这句话，说明钥匙本来就是对的。 */
  private async tryKeys(host: string, port: number, user: string | undefined, signal: AbortSignal): Promise<void> {
    const alias = this.deps.alias(host)
    // Mac 默认不许 root 登录：不去试它，先当两台电脑上是同一个用户名
    const local = this.view.mac ? this.deps.localUser?.() : undefined, first = this.view.mac ? (isLoginUser(local) ? local : '') : 'root'
    const tries: LoginAuth[] = user ? [{ kind: 'own', user, ...(alias ? { alias } : {}) }]
      : [...(alias ? [{ kind: 'own' as const, alias }] : []), ...(first && !(alias && this.view.mac) ? [{ kind: 'own' as const, user: first }] : [])]
    let suggested = user ?? first, passwordAllowed = true
    let loginError: SetupLoginError | undefined, named = false
    for (const auth of tries) { // 循环里会往后加一个（服务器点名的），for…of 会走到
      let who: string | undefined, os = ''
      const { outcome } = await this.deps.run({ host, port, auth, timeoutMs: CHECK_MS, signal, onLine: l => { const m = /^eas-user:(.+)$/.exec(l); if (m && isLoginUser(m[1])) who = m[1]; if (l.startsWith('eas-os:')) os = l.slice(7).trim() } })
      if (signal.aborted) return
      if (os) this.view = { ...this.view, mac: os === 'Darwin' }
      if ((outcome.kind === 'exit' && outcome.code === 0) || outcome.kind === 'sudo') {
        this.auth = auth
        this.set({ stage: 'login', needs: outcome.kind === 'sudo' ? 'sudo' : 'none', user: who ?? auth.user ?? suggested })
        return
      }
      if (outcome.kind === 'down') { this.set({ stage: 'down', downReason: outcome.reason }); return }
      if (outcome.kind === 'hostkey') { this.set({ stage: 'changed' }); return }
      if (outcome.kind === 'wrong-user') {
        suggested = outcome.user
        if (!named && !tries.some(x => x.kind === 'own' && x.user === suggested)) { named = true; tries.push({ kind: 'own', user: suggested, ...(alias ? { alias } : {}) }) }
      }
      if (outcome.kind === 'auth') passwordAllowed = outcome.passwordAllowed
      if (outcome.kind === 'blocked') { loginError = 'blocked'; break }
    }
    this.set({ stage: 'login', needs: 'password', user: suggested, passwordAllowed, loginError })
  }

  private async login(user: string, password: string): Promise<void> {
    const v = this.view
    if (v.stage !== 'login' || v.needs === 'none') return
    if (typeof user !== 'string' || typeof password !== 'string' || !password || password.length > 512 || /[\r\n\0]/.test(password) || (v.needs === 'password' && !isLoginUser(user.trim()))) {
      this.set({ loginError: 'input' }); return
    }
    if (v.needs === 'sudo') this.sudoPassword = password
    else { this.auth = { kind: 'password', user: user.trim(), password }; this.sudoPassword = undefined; this.view = { ...v, user: user.trim(), address: serverAddressText({ ...v, user: user.trim() === 'root' ? undefined : user.trim() }) } }
    await this.install()
  }

  private async paste(): Promise<void> {
    const signal = this.next()
    const { host, port } = this.view
    try {
      const line = pasteLineFor(await this.deps.publicKey())
      if (signal.aborted) return
      this.deps.rootKeys.set(host, port, true) // 先记下再给他看
      this.lineShown = true
      this.set({ stage: 'paste', line, loginError: undefined, pasteSlow: undefined })
      const now = this.deps.now ?? Date.now, from = now()
      const auth: LoginAuth = { kind: 'app', user: 'root' }
      const stop = (patch: Partial<SetupView>): void => this.set({ line: undefined, pasteSlow: undefined, ...patch })
      let blocked = 0, down = 0
      while (!signal.aborted && now() - from < PASTE_MS) {
        // 头两分钟勤一点，之后放慢：一直连会被当成扫描
        await this.wait(now() - from < 120_000 ? 5000 : 12_000, signal)
        if (signal.aborted) return
        const { outcome } = await this.deps.run({ host, port, auth, timeoutMs: CHECK_MS, signal })
        if (signal.aborted) return
        if (outcome.kind === 'exit' && outcome.code === 0) {
          this.auth = auth
          stop({ stage: 'login', needs: 'none', user: 'root', keyPasted: true })
          return
        }
        // 「登不上」就是还没贴，接着等；别的说明等下去也没用。断网、被拒偶尔会闪一下，连着几次才算
        if (outcome.kind === 'hostkey') { stop({ stage: 'changed' }); return }
        if (outcome.kind === 'expired') { stop({ stage: 'login', needs: 'password', loginError: 'expired' }); return }
        blocked = outcome.kind === 'blocked' ? blocked + 1 : 0
        if (blocked === 2) { stop({ stage: 'login', needs: 'password', loginError: 'blocked' }); return }
        down = outcome.kind === 'down' ? down + 1 : 0
        if (outcome.kind === 'down' && down === 3) { stop({ stage: 'down', downReason: outcome.reason }); return }
        if (!this.view.pasteSlow && now() - from >= PASTE_SLOW_MS) this.set({ pasteSlow: true })
      }
      if (!signal.aborted) stop({ stage: 'login', needs: 'password' })
    } catch { if (!signal.aborted) this.set({ stage: 'down', downReason: 'local' }) }
  }

  /** 正在改的那台：指定的，或库里已经有这个 IP 的（再装一遍就是更新它，不添第二台） */
  private target(): CloudMachine | undefined {
    const { machineId, host, port } = this.view
    const chosen = machineId ? this.deps.store.get(machineId) : undefined
    if (chosen?.transport.direct) return chosen // 走别名的机器是另一份安装，不拿来改
    return this.deps.store.list().flatMap(v => v.machine ? [v.machine] : []).find(m => m.transport.direct && m.transport.alias === host && m.transport.direct.port === port)
  }
  private input(m: CloudMachine | undefined): CloudMachineInput {
    const account = m?.transport.direct?.user ?? DEFAULT_ACCOUNT
    const mac = !!this.view.mac, same = m && isMacPath(m.runnerPath) === mac // 换成了另一种系统：旧路径在那边不存在
    return {
      name: m?.name ?? this.deps.defaultName(mac),
      transport: { kind: 'ssh', alias: this.view.host, direct: { user: account, port: this.view.port } },
      runnerPath: same ? m.runnerPath : defaultRunnerPath(account, mac), workRoot: same ? m.workRoot : defaultWorkRoot(account, mac), includeFiles: m?.includeFiles ?? [],
      consent: { isolatedCommands: true, aiSubtasks: m?.consent.aiSubtasks ?? false }, aiPermission: m?.aiPermission ?? 'worktree', aiTaskMinutes: m?.aiTaskMinutes ?? 60,
    }
  }

  private async install(before = ''): Promise<void> {
    const auth = this.auth
    if (!auth) { this.set({ stage: 'login', needs: 'password', busy: false }); return }
    const signal = this.next()
    clearTimeout(this.forget)
    const { host, port } = this.view
    this.set({ stage: 'installing', step: 'login', loginError: undefined, failReason: undefined, log: undefined, advice: undefined, fixing: undefined, busy: false })
    let log = before
    try {
      const machine = this.target(), input = this.input(machine)
      const account = input.transport.direct!.user
      const mac = !!this.view.mac
      const repos = machine && isMacPath(machine.runnerPath) === mac ? [...new Set(Object.values(machine.projects).map(p => p.path))].filter(r => r.slice(0, r.lastIndexOf('/')) !== input.workRoot).sort() : []
      let badOs: string | undefined, noTools: SetupMacFail | undefined, sleeps = false
      const { outcome, log: out } = await this.deps.run({
        host, port, auth, sudoPassword: this.sudoPassword, timeoutMs: mac ? INSTALL_MAC_MS : INSTALL_MS, signal,
        script: this.deps.script({ account, runnerPath: input.runnerPath, workRoot: input.workRoot, repos, publicKey: await this.deps.publicKey(), progress: true, ...(mac ? { os: 'mac' as const } : {}) }),
        onLine: l => {
          if (signal.aborted) return
          if (l.startsWith('eas-fail:system:')) badOs = l.slice('eas-fail:system:'.length).trim().slice(0, 120)
          if (l === 'eas-note:sleep') sleeps = true
          if (l === 'eas-fail:tools:install') noTools = 'tools'
          if (l === 'eas-fail:tools:license') noTools = 'license'
          const step = STEP_OF[l]
          if (step && step !== this.view.step) this.set({ step })
        },
      })
      if (signal.aborted) return
      log = [before, out].filter(Boolean).join('\n')
      if (badOs === (mac ? 'Linux' : 'Darwin')) { this.otherSystem(!mac); return }
      if (badOs !== undefined) { void this.dropRootKey(); this.clearSecret(); this.set({ stage: 'unsupported', os: badOs }); this.deps.notify('failed'); return }
      if (noTools) { this.fail(noTools, log); return }
      if (outcome.kind !== 'exit' || outcome.code !== 0) { this.installFailed(outcome, log); return }

      this.set({ step: 'test' })
      const { probe, reason, why } = await this.test(input, signal)
      if (signal.aborted) return
      if (!probe) { this.fail(reason, [log, why].filter(Boolean).join('\n')); return }
      const filled = await this.fillRepos(input, machine)
      if (signal.aborted) return
      let id: string
      try {
        // 装了几分钟，这期间他可能在设置里改过这台（改名、关掉远程 AI…）：以现在的为准，只换连接这几样
        const now = machine && this.deps.store.get(machine.id)
        id = this.deps.store.save({ ...this.input(now), transport: input.transport, runnerPath: input.runnerPath, workRoot: input.workRoot }, now?.id).id
        if (now?.disabled) this.deps.store.setDisabled(id, false) // 用户刚又装了一遍：停用过的重新启用
        this.deps.store.setProbe(id, probe)
      } catch { this.fail('save', log); return }
      const clean = await this.dropRootKey()
      this.clearSecret()
      this.set({ stage: 'done', machineId: id, name: this.deps.store.get(id)?.name ?? input.name, keyLeft: clean ? undefined : true, sleeps: sleeps || undefined, reposLeft: filled ? undefined : true })
      this.deps.machinesChanged()
      this.deps.notify('done')
    } catch { if (!signal.aborted) this.fail('script', log) }
  }

  /** 登录前猜错了系统。脚本在第一步就停了，什么都没改；要做的事不一样，所以拿新的清单再问一次，密码不用重填。 */
  private otherSystem(mac: boolean): void {
    this.forget = setTimeout(() => this.forgetPasswords(), KEEP_SECRET_MS)
    this.forget.unref()
    this.set({ stage: 'login', needs: 'none', mac, recheck: true, step: 'login', busy: false })
    this.deps.notify('failed')
  }

  /** 用装好的专用账号、日常那条通道真跑一次（hello 会在沙箱里试跑）。刚建的账号偶尔要等一下，最多三次。 */
  private async test(input: CloudMachineInput, signal: AbortSignal): Promise<{ probe?: CloudMachineProbe; reason: 'test' | 'account'; why?: string }> {
    const node = setupNode(input, input.workRoot)
    // 这两句进报错输出、也给 AI 看：没有它们，日志里只剩一段「装成功了」
    let why = ''
    for (let i = 0; i < 3 && !signal.aborted; i++) {
      if (i) await this.wait(2000, signal)
      try {
        const r = await this.deps.rpc(node, { protocol: CLOUD_PROTOCOL, action: 'hello', repo: null })
        if (helloReady(r)) {
          const os = (r as { os?: unknown }).os
          return { reason: 'test', probe: { at: (this.deps.now ?? Date.now)(), ok: true, ...(typeof os === 'string' && os ? { os: os.slice(0, 200) } : {}), ...helloTaskFields(r) } }
        }
        why = (r as { reason?: unknown } | null)?.reason === 'isolation' ? `test run: the sandbox (${this.view.mac ? 'sandbox-exec' : 'bubblewrap'}) could not start` : 'test run: unexpected answer from the runner'
      } catch (e) { why = e instanceof CloudError && e.code === 'transport' ? 'transport' : 'test run: unexpected answer from the runner' }
    }
    if (why !== 'transport' || signal.aborted) return { reason: 'test', why }
    // 连接没走通：是不让这个账号登录，还是登录之后出的问题
    const account = input.transport.direct!.user
    const { outcome } = await this.deps.run({ host: this.view.host, port: this.view.port, auth: { kind: 'app', user: account }, timeoutMs: CHECK_MS, signal })
    return outcome.kind === 'auth' || outcome.kind === 'wrong-user' || outcome.kind === 'expired'
      ? { reason: 'account', why: `test run: the server refused SSH login for ${account} (check AllowUsers / AllowGroups in sshd_config)` }
      : { reason: 'test', why: `test run: could not run python3 as ${account} over SSH (${outcome.kind})` }
  }
  /** 重装过系统、换到新服务器：这台机器用过的项目在那边已经没有仓库了，补建空的，下次用时会照常把代码推上去。
   *  已经在的，runner 回 created:false，不碰。工作根以外的旧路径 runner 不许建，不在这里管。回 false = 有没补上的。 */
  private async fillRepos(input: CloudMachineInput, machine: CloudMachine | undefined): Promise<boolean> {
    let all = true
    for (const repo of new Set(Object.values(machine?.projects ?? {}).map(p => p.path).filter(p => p.slice(0, p.lastIndexOf('/')) === input.workRoot))) {
      try { if ((await this.deps.rpc(setupNode(input, repo), { protocol: CLOUD_PROTOCOL, action: 'ensure_repo', repo }) as { ok?: unknown } | null)?.ok !== true) all = false } catch { all = false }
    }
    return all
  }

  private installFailed(o: BootstrapOutcome, log: string): void {
    const relogin = (loginError: SetupLoginError, patch: Partial<SetupView> = {}): void => {
      this.clearSecret()
      this.set({ stage: 'login', needs: 'password', loginError, ...patch })
      this.deps.notify('failed')
    }
    switch (o.kind) {
      case 'sudo': {
        // 用钥匙登录的只要重填 sudo 密码；用密码登录的，多半是这个用户没有管理员权限
        const key = this.auth && this.auth.kind !== 'password' ? this.auth : undefined
        relogin('sudo', { needs: key ? 'sudo' : 'password' })
        this.auth = key
        return
      }
      case 'auth': return relogin('password', { passwordAllowed: o.passwordAllowed })
      case 'wrong-user': return relogin('password', { user: o.user })
      case 'expired': return relogin('expired')
      case 'blocked': return relogin('blocked')
      case 'hostkey': this.clearSecret(); this.set({ stage: 'changed' }); this.deps.notify('failed'); return
      case 'down': this.clearSecret(); this.set({ stage: 'down', downReason: o.reason }); this.deps.notify('failed'); return
      case 'timeout': return this.fail('timeout', log)
      case 'aborted':
      case 'lost': return this.fail('lost', log)
      default: return this.fail('script', log)
    }
  }
  private fail(reason: NonNullable<SetupView['failReason']>, log: string): void {
    this.forget = setTimeout(() => this.forgetPasswords(), KEEP_SECRET_MS)
    this.forget.unref()
    this.set({ stage: 'failed', failReason: reason, log: log.split('\n').slice(-60).join('\n'), fixing: undefined, busy: false })
    this.deps.notify('failed')
  }

  private retry(): void {
    if (this.view.stage === 'failed') { void this.install(); return }
    if (this.view.stage === 'down') void this.connect(this.view.address, this.view.machineId, false)
  }

  private async ask(cli: unknown): Promise<void> {
    if (this.view.stage !== 'failed' || this.view.advice?.state === 'running') return
    const signal = this.next()
    this.set({ advice: { state: 'running' } })
    let advice: SetupAdvice
    try { advice = await this.deps.advise({ log: this.view.log ?? '', step: this.view.step, os: this.view.os, mac: this.view.mac, host: this.view.host }, cli, signal) } catch { advice = { state: 'error', code: 'other' } }
    if (!signal.aborted) this.set({ advice })
  }

  private async approve(id: string): Promise<void> {
    const v = this.view
    if (v.stage !== 'failed' || v.advice?.state !== 'ready' || v.advice.id !== id) return
    const command = v.advice.command
    if (!command) { void this.install(); return }
    if (!this.auth) { this.set({ stage: 'login', needs: 'password', advice: undefined }); return }
    const signal = this.next()
    clearTimeout(this.forget)
    this.set({ stage: 'installing', fixing: true, advice: undefined })
    let log = ''
    try {
      const r = await this.deps.run({ host: v.host, port: v.port, auth: this.auth, sudoPassword: this.sudoPassword, script: command, timeoutMs: FIX_MS, signal })
      if (signal.aborted) return
      log = `$ ${command}\n${r.log}`.trim()
      if (r.outcome.kind !== 'exit') { this.installFailed(r.outcome, log); return }
      if (r.outcome.code !== 0) { this.fail('script', `${log}\n(exit ${r.outcome.code})`); return }
      await this.install(log)
    } catch { if (!signal.aborted) this.fail('script', log) }
  }
}
