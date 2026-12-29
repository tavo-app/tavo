import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'

import { CheckIcon, TerminalIcon } from '../../ui/Icons'
import { LoginTerminal } from './LoginTerminal'
import { installFeedback } from '../../../../shared/cliInstallFeedback'
import { installActivity } from '../../../../shared/cliInstallActivity'
import { installSettled } from '../../../../shared/cliSetupFlow'
import { useCliSetupFlow } from './useCliSetupFlow'
import { SetupSnake } from './SetupSnake'
import { CliLoginPanel } from './CliLoginPanel'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import type { CliAuthStatus } from '../../../../shared/types'
import { PopExit } from '../../ui/PopExit'

/** GUI 走不通时，在终端里登录用的命令。
 *
 *  **和主进程 cliAuth/index.ts 的 LOGIN_ARGS 是同一套命令**（那边跑的就是这两条）。
 *  两处各写一份必然分叉 —— 但这里没法 import 那个模块（它引 electron，
 *  渲染层加载不了），所以退而求其次：写死在这里，并在两边都留一句互指的注释。
 *
 *  为什么需要这条兜底：GUI 这条路会被我们控制不了的东西挡住 ——
 *  出口 IP 的地区限制、公司代理、浏览器打不开。那时候「全程 GUI」这条原则
 *  不该变成「那你就没法用了」。默认仍然是 GUI，这只是走不通时的出口。 */
const TERMINAL_LOGIN: Record<'claude' | 'codex', string> = {
  claude: 'claude auth login --claudeai',
  codex: 'codex login'
}

// 步骤与归约规则在 shared/cliSetupFlow.ts，订阅与动作在 ./useCliSetupFlow.ts（首启 C 期任务 4）：
// 首启 A 屏在面板里装 / 登录时用的是同一份，这里不再自己 setStep。

export type CliSetupProps = {
  cliId: 'claude' | 'codex'
  /** 登哪个账号（多账号）；不传 = 默认账号 */
  accountId?: string
  displayName: string
  /** 要执行的安装命令。**由调用方给** —— AI 对话那侧用 CliInfo.installCmd，
   *  首启引导那侧用用户在「官方脚本 / brew / npm」里选的那条。
   *  这一层不挑也不拼命令：拼命令的地方只有 agentInstall.ts 一处。
   *  没有就只能引导去官网。 */
  installCmd?: string
  /** 进来就开装，不停在「摆着命令等你点」那一屏。
   *  **只有在用户已经明确表达过「装」的入口上才给 true**（空造梦空间那三颗按钮）。 */
  autoStart?: boolean
  /** 从哪一步开始。'install' = 没装；'login' = 装了但没登录 */
  from: 'install' | 'login'
  onDone: (status: CliAuthStatus | null) => void
  onCancel: () => void
}
let currentSetup: CliSetupProps | null = null
const setupListeners = new Set<() => void>()
const subscribeSetup = (fn: () => void): (() => void) => { setupListeners.add(fn); return () => { setupListeners.delete(fn) } }
function publishSetup(): void { for (const fn of setupListeners) fn() }
// C 期任务 5：首启 A 屏的装 / 登录搬进面板里换内容（firstRun/ConnectProgress.tsx），不再叠这个弹窗，
// 任务 4 给首启面板报「缩没缩成胶囊」的那个窗口级钩子随之删掉；最小化只在这个弹窗自己的状态机里（复核 T4-m2）
export function CliSetupPanel(props: CliSetupProps): null {
  useEffect(() => {
    // Window-owned: unmounting the originating pane must not cancel or hide the task.
    if (!currentSetup) { currentSetup = props; publishSetup() }
    else { props.onCancel() } // Consume reused/rejected caller so its next click mounts a fresh request.
    window.dispatchEvent(new CustomEvent('eas:reopen-cli-setup', { detail: props.cliId }))
  }, [props.cliId])
  return null
}
export function CliSetupHost(): React.JSX.Element | null {
  const request = useSyncExternalStore(subscribeSetup, () => currentSetup, () => null)
  if (!request) return null
  const release = (): void => { currentSetup = null; publishSetup() }
  return <CliSetupDialog key={request.cliId} {...request}
    onCancel={() => { release(); request.onCancel() }}
    onDone={(status) => { release(); request.onDone(status) }} />
}
function CliSetupDialog(props: CliSetupProps): React.JSX.Element {
  const { cliId, displayName, installCmd, autoStart, from, onDone, onCancel } = props
  const t = useT()
  const [loginApproved, setLoginApproved] = useState(false)
  const [gameOpen, setGameOpen] = useState(false)
  const gameOpenRef = useRef(gameOpen); gameOpenRef.current = gameOpen
  const [now, setNow] = useState(Date.now())
  const [installChoice, setInstallChoice] = useState(installCmd ?? '')
  /** 这一次走过安装没有：从安装入口进来算；登录入口进来，只有在这个面板里看到安装在跑（快照恢复的「正在装」、装失败后再试）才算——
   *  快照恢复的是早先装完的那次（phase done）不算。登录那一步开头据此说「安装已完成」还是只说登录（P2c-1 任务 16 真机修正：
   *  第一次亲手选中没登录的 Claude 会自动弹这个面板，用户什么都没装，原来也写「安装已完成」） */
  const [wentThroughInstall, setWentThroughInstall] = useState(from === 'install')
  // 状态机（步骤 / 最小化 / 快照恢复 / 唯一槽位 / 按 taskId 取消 / autoStart）都在共享件里；这里只剩界面
  const flow = useCliSetupFlow({
    cli: cliId, from, installCmd, autoStart,
    // 装到头了（失败 / 取消 / 装好）收起小游戏；装好了「登录并继续」重新要他点一次；装着 / 装失败 = 这一次走过安装
    onInstallEvent: (s) => { if (installSettled(s)) setGameOpen(false); if (s.phase === 'done') setLoginApproved(false); else setWentThroughInstall(true) }
  })
  const { step, minimized, hydrated, options, actionError } = flow
  const begin = (): void => flow.begin(installChoice)
  const doneRef = useRef(onDone)
  doneRef.current = onDone
  // 给上面那个 Esc 监听读当前值用 —— 它只挂一次，闭包捕获的是首帧的值
  const stepRef = useRef(step)
  stepRef.current = step
  const onCancelRef = useRef(onCancel)
  onCancelRef.current = onCancel
  const prefillTerminal = useStore((s) => s.prefillTerminal)
  /** 问号展开了没。**默认收着** —— 它是兜底，不该在正常路径上占版面 */
  const [helpOpen, setHelpOpen] = useState(false)
  /** 在弹窗里开的临时终端（2026-11-06）：不跳画布，就地登录 */
  const [termOpen, setTermOpen] = useState(false)

  // Esc 关掉。**装的过程中不响应** —— 同点遮罩那条：
  // 一下误触取消掉跑了两分钟的安装，代价太大
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (gameOpenRef.current || minimized) return
      if (e.key === 'Tab') {
        const panel = document.querySelector<HTMLElement>('.ac-setup')
        const nodes = Array.from(panel?.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, summary, a[href]') ?? [])
        const first=nodes[0], last=nodes.at(-1)
        if (!panel?.contains(document.activeElement) || (!e.shiftKey && document.activeElement === last)) { e.preventDefault(); first?.focus() }
        else if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) { e.preventDefault(); last?.focus() }
        return
      }
      if (e.key !== 'Escape') return
      if (stepRef.current.k === 'installing') { e.preventDefault(); e.stopImmediatePropagation(); setGameOpen(false); flow.minimize(); return }
      e.stopPropagation()
      onCancelRef.current()
    }
    // 捕获阶段：画布那侧也听 Esc（退出最大化），不抢在前面的话两个会一起响应
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [minimized])

  useEffect(() => { if(!minimized) document.querySelector<HTMLElement>('.ac-setup')?.focus() }, [minimized])

  const close = (): void => {
    // 装到一半关掉 = 取消安装。留着它在后台跑完，用户既看不到进度也不知道成没成
    if (step.k === 'installing') { flow.minimize(); setGameOpen(false); return }
    onCancel()
  }

  useEffect(() => {
    const reopen = (event: Event): void => { flow.restore(); if ((event as CustomEvent).detail !== cliId) flow.showError(t('chat.cliSetup.otherTask', { name: displayName })) }
    window.addEventListener('eas:reopen-cli-setup', reopen)
    return () => window.removeEventListener('eas:reopen-cli-setup', reopen)
  }, [])
  useEffect(() => {
    if (step.k !== 'installing') return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [step.k])
  const cancelTask = (): void => {
    setGameOpen(false)
    flow.cancel()
  }
  if (minimized) return createPortal(<PopExit><div className="ac-install-mini" role="status">
    <strong>{displayName} · {step.k === 'installing' ? t('chat.cliSetup.miniInstalling') : t('chat.cliSetup.miniWaiting')}</strong>
    <p>{t('chat.cliSetup.miniNote')}</p>
    <button onClick={() => flow.restore()}>{t('chat.cliSetup.viewProgress')}</button>
  </div></PopExit>, document.body)

  const termCmd = TERMINAL_LOGIN[cliId]
  const activity = step.k === 'installing' ? installActivity(step.state, now) : null

  // **灯箱，不是内嵌。** 原来它长在对话框空态里 —— 画布上的节点常常只有三四百像素高，
  // 面板一展开就把输入框和历史全挤没了，网址那一长串还要在里面横向滚。
  // 登录是一件「做完就走」的事，配得上一个自己的层。
  const body = (
    <div
      className="ac-setup-mask"
      /* **点遮罩一律不关**（2026-11-06）：安装不该被手滑取消，登录/授权链路一旦丢了要重走一遍。
         放弃只有右上角 × 这一个明确动作。 */
    >
      <div className="ac-setup" tabIndex={-1} role="dialog" aria-modal={!gameOpen} aria-label={t('chat.cliSetup.dialogAria', { name: displayName })} ref={node => { if(node) node.inert = gameOpen }} onMouseDown={(e) => e.stopPropagation()}>
      <div className="ac-login-head">
        <span className="ac-login-title">
          {step.k === 'login' ? t('chat.cliSetup.headLogin', { name: displayName }) : t('chat.cliSetup.headInstall', { name: displayName })}
        </span>
        <span className="ac-setup-head-r">
          {/* **GUI 走不通时的出口。** hover 说清楚怎么办，点开给命令和一键填进终端。
              默认仍然是 GUI —— 这颗问号平时只是个 12px 的小图标，不抢戏。 */}
          <button
            type="button"
            className="ac-setup-help"
            aria-label={t('chat.cliSetup.helpAria')}
            aria-expanded={helpOpen}
            onClick={() => setHelpOpen((v) => !v)}
            data-tip={t('chat.cliSetup.helpTip', { cmd: termCmd })}
          >
            ?
          </button>
          {/* 关闭钮必须带共享类：样式只写了 `.ui-btn.ac-login-x`（agentChat.css），光写 ac-login-x 一条规则都匹配不上，
              会露出浏览器原生按钮的白底（0.4.148–0.5.0 就是这样，check-ui-cascade 的 orphan 现在拦） */}
          <button type="button" className="ui-btn ui-btn--icon ui-btn--ghost ui-btn--sm ac-login-x" onClick={close} aria-label={step.k === 'installing' ? t('chat.cliSetup.minimize') : t('chat.cliSetup.close')}>
            {step.k === 'installing' ? '−' : '×'}
          </button>
        </span>
      </div>

      {actionError && <p role="alert" className="ac-login-err">{actionError}</p>}
      {/* 展开态：把 hover 里说的那些变成能点的。
          hover 只能看不能复制，而命令是要拿去用的 */}
      {helpOpen && (
        <div className="ac-setup-help-box">
          <div className="ac-setup-help-t">{t('chat.cliSetup.helpTitle')}</div>
          <div className="ac-setup-help-d">
            {t('chat.cliSetup.helpDesc')}
            <b>{t('chat.cliSetup.helpDescBold')}</b>{t('chat.cliSetup.helpDescEnd')}
          </div>
          <div className="ac-setup-cmd">{termCmd}</div>
          <div className="ac-setup-row">
            <button
              type="button"
              className="ui-btn"
              onClick={() => setTermOpen((v) => !v)}
            >
              <TerminalIcon size={12} /> {t('chat.cliSetup.openInDialog')}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--ghost"
              onClick={() => void window.api.clipboard.writeText(termCmd)}
            >
              {t('chat.cliSetup.copyCmd')}
            </button>
          </div>
          {termOpen && <LoginTerminal command={termCmd} />}
        </div>
      )}

      {/* ── 第一步：让他看清要执行什么 ───────────────────────────────
          **命令原文必须摆出来。** 后台代跑的前提是用户看得见自己同意了什么 ——
          这是它跟「静默装全局 CLI」的唯一区别，不能省。 */}
      {step.k === 'confirm' && (
        <>
          <div className="ac-setup-say">
            {t('chat.cliSetup.sayA')}<b>{displayName}</b>{t('chat.cliSetup.sayB')}
          </div>
          {installCmd ? (
            <>
              <div className="ac-setup-cmd-l">{t('chat.cliSetup.willRun')}</div>
              <div className="ac-setup-cmd">{installCmd}</div>
              <div className="ac-setup-row">
                <button type="button" className="ui-btn ui-btn--primary ui-btn--md" onClick={begin} disabled={!hydrated}>
                  {t('chat.cliSetup.startInstall')}
                </button>
                {/* 退路：不想让我们代跑的人，可以拿去自己在终端里执行 */}
                <button
                  type="button"
                  className="ac-login-retry"
                  onClick={() => {
                    void prefillTerminal(installCmd as string)
                    onCancel()
                  }}
                >
                  {t('chat.cliSetup.installMyself')}
                </button>
              </div>
            </>
          ) : (
            <div className="ac-login-step">{t('chat.cliSetup.officialSite')}</div>
          )}
        </>
      )}

      {/* ── 第二步：进度 ─────────────────────────────────────────── */}
      {step.k === 'installing' && (
        <>
          <div className="ac-setup-bar" role="progressbar" aria-label={t('chat.cliSetup.installingAria')}>
            <span className="ac-setup-bar-run" />
          </div>
          <div className="ac-setup-stage"><span className="ac-setup-stage-dot" />{activity?.stage}</div>
          <div className="ac-setup-activity" aria-label={t('chat.cliSetup.recentAria')} aria-live="polite">
            {activity?.recent.length ? activity.recent.map((line, index) => <div key={`${index}-${line}`} className="ac-setup-activity-line">{line}</div>) : <div className="ac-setup-activity-empty">{step.state.phase === 'verifying' ? t('chat.cliSetup.checkingStart') : t('chat.cliSetup.waitingFirst')}</div>}
          </div>
          <div className="ac-login-hint">{t('chat.cliSetup.waited', { n: Math.max(0, Math.floor((now - (step.state.startedAt ?? now)) / 1000)) })}</div>
          {activity?.stalled && <p className="ac-login-hint">{t('chat.cliSetup.stalled', { n: activity.secondsSinceOutput })}</p>}
          {!!step.state.output?.length && <details className="ac-setup-log"><summary>{t('chat.cliSetup.detailOutput', { n: step.state.output.length })}</summary><pre className="ac-setup-out">{step.state.output.join('\n')}</pre></details>}
          <div className="ac-setup-row">
            <button className="ac-login-retry" onClick={() => flow.minimize()}>{t('chat.cliSetup.minimizeNotify')}</button>
            <button className="ac-login-retry" onClick={() => setGameOpen(true)} disabled={step.state.phase === 'stopping'}>{t('chat.cliSetup.snake')}</button>
            <button className="ac-login-retry" onClick={cancelTask}>{step.state.phase === 'stopping' ? t('chat.cliSetup.stopAgain') : t('chat.cliSetup.cancelInstall')}</button>
          </div>
        </>
      )}

      {/* ── 失败：把输出给他看 ───────────────────────────────────── */}
      {step.k === 'failed' && (
        <>
          <div className="ac-login-err ac-setup-err" role="alert">{step.stopped ? t('chat.cliSetup.installCancelled') : installFeedback(step.error, step.output).title}</div>
          <p className="ac-login-hint">{installFeedback(step.error, step.output).advice}</p>
          <details><summary>{t('chat.cliSetup.diagnostics')}</summary><pre className="ac-setup-out">{step.error}</pre></details>
          {options.length > 1 && <label className="ac-login-hint">{t('chat.cliSetup.retryVia')}<select value={installChoice} onChange={e => setInstallChoice(e.target.value)}>{options.map(o => <option key={o.cmd} value={o.cmd}>{o.via}</option>)}</select></label>}
          {step.output.length > 0 && (
            <>
              <div className="ac-setup-cmd-l">{t('chat.cliSetup.installerSaid')}</div>
              <pre className="ac-setup-out">{step.output.join('\n')}</pre>
            </>
          )}
          <div className="ac-setup-row">
            {/* **没有命令就不给这颗按钮** —— begin() 会直接 return，
                留一个点了没反应的按钮比没有按钮更糟 */}
            {installCmd && (
              <button type="button" className="ac-login-retry" onClick={begin}>
                {t('chat.cliSetup.retryOnce')}
              </button>
            )}
            {/* **保住终端那条退路。** 代理 / 权限这类问题，在终端里自己动手才解得开 */}
            {installCmd && (
              <button
                type="button"
                className="ac-login-retry"
                onClick={() => {
                  void prefillTerminal(installCmd as string)
                  onCancel()
                }}
              >
                {t('chat.cliSetup.fillTerminal')}
              </button>
            )}
          </div>
        </>
      )}

      {/* ── 第三步：登录。复用同一个面板，不另做一套 ───────────────── */}
      {step.k === 'login' && !loginApproved && <><p className="ac-setup-say">{t(wentThroughInstall ? 'chat.cliSetup.installDone' : 'chat.cliSetup.loginNext', { name: displayName })}</p><button type="button" className="ui-btn ui-btn--primary ui-btn--md" onClick={() => setLoginApproved(true)}>{t('chat.cliSetup.loginContinue')}</button><p className="ac-login-hint">{t('chat.cliSetup.noAutoSend')}</p></>}
      {step.k === 'login' && hydrated && loginApproved && (
        <CliLoginPanel
          cli={cliId}
          accountId={props.accountId}
          displayName={displayName}
          bare
          onCancel={onCancel}
          onDone={(status) => {
            flow.loginDone(status)
            doneRef.current(status)
          }}
        />
      )}

      {step.k === 'ready' && (
        <div className="ac-login-ok">
          <CheckIcon size={14} />
          {t('chat.cliSetup.ready', { name: displayName })}{step.status?.account ? t('chat.cliSetup.readyAcct', { account: step.status.account }) : ''}
        </div>
      )}
      </div>
    </div>
  )
  // portal 到 body：它原来长在画布节点里，被节点的 overflow 和层级裁着。
  // 灯箱要盖住整个窗口，就不能待在那棵子树里
  return <>{createPortal(<PopExit>{body}</PopExit>, document.body)}{gameOpen && step.k === 'installing' && <SetupSnake onClose={() => setGameOpen(false)} />}</>
}

/** 首启引导里那一行「某个 CLI 的状态」。抽出来是因为引导页和空态都要用同一套措辞 */
export function CliStateLabel(props: { installed: boolean; loggedIn: boolean | null }): React.JSX.Element {
  const { installed, loggedIn } = props
  const t = useT()
  if (!installed) return <span className="ac-ob-tag">{t('chat.cliSetup.tagNotInstalled')}</span>
  // **null 是「读不到」，不是「没登录」** —— 说成没登录会把人推去做无用的重新登录
  if (loggedIn === null) return <span className="ac-ob-tag">{t('chat.cliSetup.tagUnreadable')}</span>
  if (!loggedIn) return <span className="ac-ob-tag warn">{t('chat.cliSetup.tagNotLoggedIn')}</span>
  return (
    <span className="ac-ob-tag ok">
      <CheckIcon size={10} /> {t('chat.cliSetup.tagReady')}
    </span>
  )
}
