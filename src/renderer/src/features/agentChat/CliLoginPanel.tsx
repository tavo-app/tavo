import { useEffect, useRef, useState } from 'react'
import { useT } from '../../i18n.ts'

import { CheckIcon, CopyIcon, GlobeIcon } from '../../ui/Icons'
import { Dango } from '../../ui/mascot/Dango'
import type { CliAuthStatus, LoginState } from '../../../../shared/types'
import { isCommitEnter } from '../../ui/imeEnter.ts'

type CliId = 'claude' | 'codex'

/** 面板自己的进度。**跟主进程推来的 LoginState 不是一回事** ——
 *  那边只知道「登录进程走到哪」，不知道「查完 status 了没」，
 *  而「登上了」这个结论只有查完才能下。 */
type Phase =
  | { k: 'starting' }
  /** 等用户去浏览器完成。prompt 里有网址 / 设备码 / 要不要粘码 */
  | { k: 'waiting'; url?: string; code?: string; needsCode?: boolean }
  /** 授权码已回写，等 CLI 反应（只有 claude 走这里） */
  | { k: 'submitting' }
  /** 登录进程结束了，正在查 status —— **这一步才决定成没成** */
  | { k: 'verifying' }
  | { k: 'done'; status: CliAuthStatus }
  | { k: 'failed'; error: string }

/** 登录页的两个行动点（2026-11-06）：主 = 用默认浏览器登录；次 = 复制网站链接，
 *  旁边一个问号把「要在这台电脑上打开」这类说明藏起来（hover 才出现），不再铺一行提示和网址框。 */
export function CliLoginBrowserActions({ copied, onOpen, onCopy }: { copied: boolean; onOpen(): void; onCopy(): void }): React.JSX.Element {
  const t = useT()
  return (
    <div className="ac-login-browser-actions">
      <button type="button" className="ui-btn ui-btn--primary ui-btn--lg" onClick={onOpen}>
        <GlobeIcon size={16} />
        {t('chat.login.openBrowser')}
      </button>
      <span className="ac-login-copy-wrap">
        <button type="button" className="ui-btn ui-btn--ghost" onClick={onCopy}>
          {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
          {copied ? t('chat.login.copied') : t('chat.login.copyLink')}
        </button>
        <button type="button" className="ac-login-help" aria-label={t('chat.login.copyHelp')} data-tip={t('chat.login.copyHelp')}>?</button>
      </span>
    </div>
  )
}

export function CliLoginPanel(props: {
  cli: CliId
  /** 登哪个账号（多账号）；不传 = 默认账号 */
  accountId?: string
  displayName: string
  /** 登录确认成功（已经查过 status）。调用方据此关掉面板、继续原来的动作 */
  onDone: (status: CliAuthStatus) => void
  onCancel: () => void
  /** 嵌在 CliSetupPanel（装→登录那条链路）里时为真：**不画自己的外框和标题栏** ——
   *  外面那层已经有了，再画一层会变成框里套框，标题还重复一遍 */
  bare?: boolean
  /** 网址一到就直接用默认浏览器打开、进等待屏，不再摆「用默认浏览器登录」等他点第二下（首启 C 期任务 5 修订 1）。
   *  **只给「挂载本身就是他点了『打开浏览器登录』」的入口**（首启面板 ConnectProgress）—— 那一下就是他要开浏览器；
   *  登录进程仍然只在挂载时起（03b：点了才起）。别的入口（设置页、账号页、AI 对话里的弹窗）不传，照旧要他自己点、可以右键复制链接。
   *  等待屏照常留「复制链接」那条退路（见下面 opened 分支） */
  autoOpen?: boolean
}): React.JSX.Element {
  const { cli, displayName, onDone, onCancel, bare } = props
  const autoOpenRef = useRef(!!props.autoOpen)
  autoOpenRef.current = !!props.autoOpen
  const accountId = props.accountId && props.accountId !== 'default' ? props.accountId : undefined
  const t = useT()
  const [phase, setPhase] = useState<Phase>({ k: 'starting' })
  /** 用户已经做了「打开 / 复制」这个动作 —— 从这一刻起只显示等待，不再给第二个行动点（2026-11-06） */
  const [opened, setOpened] = useState(false)
  /** 同一个值给只挂一次的登录监听读（闭包里的 opened 是首帧的） */
  const openedRef = useRef(false)
  const [code, setCode] = useState('')
  const [copied, setCopied] = useState(false)
  // 重试计数。**「重试」不能只把 phase 拨回 starting** —— 那样登录进程根本没重起，
  // 面板会永远停在「正在准备登录…」。让它进 effect 的依赖，改一次就真重跑一次
  const [attempt, setAttempt] = useState(0)
  // 卸载后不再 setState。登录流程横跨好几秒，中途面板完全可能被切走
  const aliveRef = useRef(true)
  // onDone 会随父组件重渲染换引用，用 ref 存着，免得下面那个 effect 反复重挂
  //（重挂 = 重新 startLogin = 又起一个登录进程，主进程那边会以「已经有一个在跑」拒绝，
  //  于是面板卡在 starting 再也出不来）
  const doneRef = useRef(onDone)
  doneRef.current = onDone

  useEffect(() => {
    aliveRef.current = true
    const off = window.api.cliAuth.onLogin((s: LoginState) => {
      if (!aliveRef.current || s.cli !== cli || (s.accountId ?? undefined) !== accountId) return
      if (s.phase === 'waiting') {
        setPhase({ k: 'waiting', url: s.prompt?.url, code: s.prompt?.code, needsCode: s.prompt?.needsCode })
        if (autoOpenRef.current && s.prompt?.url && !openedRef.current) openUrl(s.prompt.url)
        return
      }
      if (s.phase === 'submitting') {
        setPhase({ k: 'submitting' })
        return
      }
      if (s.phase === 'failed') {
        setPhase({ k: 'failed', error: s.error || t('chat.login.failedDefault') })
        return
      }
      if (s.phase === 'canceled') return // 是我们自己取消的，界面已经不在了
      if (s.phase === 'done') {
        // **进程结束 ≠ 登上了。** 去查一次真状态
        setPhase({ k: 'verifying' })
        void window.api.cliAuth.check(cli, false, accountId).then((st) => {
          if (!aliveRef.current) return
          if (st.status?.loggedIn) {
            setPhase({ k: 'done', status: st.status })
            doneRef.current(st.status)
          } else {
            setPhase({
              k: 'failed',
              // 分开说：读不到 ≠ 没登上。让人知道该重试还是该找我们
              error: st.status ? t('chat.login.endedNotLoggedIn') : t('chat.login.endedUnreadable')
            })
          }
        }).catch(() => { if(aliveRef.current) setPhase({k:'failed',error:t('chat.login.checkFail')}) })
      }
    })
    void window.api.cliAuth.startLogin(cli, accountId).then((r) => {
      if (!aliveRef.current || r.ok) return
      setPhase({ k: 'failed', error: r.error || t('chat.login.startFail') })
    }).catch(() => { if(aliveRef.current) setPhase({k:'failed',error:t('chat.login.startFail2')}) })
    return () => {
      aliveRef.current = false
      off()
      // 面板关了就把登录进程带走 —— 留着它会占住「同时只能有一个登录流程」的位置，
      // 下次点登录会被拒
      void window.api.cliAuth.cancelLogin().catch(() => {})
    }
  }, [cli, attempt, accountId])

  function openUrl(url: string): void {
    openedRef.current = true
    setOpened(true)
    void window.api.shell.openExternal(url)
  }
  const copyUrl = (url: string): void => {
    openedRef.current = true
    setOpened(true)
    void window.api.clipboard.writeText(url)
    setCopied(true)
    window.setTimeout(() => aliveRef.current && setCopied(false), 1600)
  }

  return (
    <div className={bare ? 'ac-login bare' : 'ac-login'}>
      {!bare && (
        <div className="ac-login-head">
          <span className="ac-login-title">{t('chat.login.title', { name: displayName })}</span>
          <button type="button" className="ui-btn ui-btn--icon ui-btn--ghost ui-btn--sm ac-login-x" onClick={onCancel} aria-label={t('chat.login.cancelAria')}>
            ×
          </button>
        </div>
      )}

      {phase.k === 'starting' && <div className="ac-login-step">{t('chat.login.preparing')}</div>}

      {phase.k === 'waiting' && (
        <>
          {phase.url ? (
            opened ? (
              /* 用户已经打开 / 复制过了：这一屏只剩等待，不再给按钮 */
              <div className="ac-login-wait">
                <h4><Dango state="wait" size={24} />{t('chat.login.waitingAuth')}</h4>
                <p>{t('chat.login.waitingAuthNote')}</p>
                {/* 浏览器是替他开的（autoOpen）：万一没弹出来 / 想换个浏览器，留「复制链接」这条退路 */}
                {props.autoOpen && (
                  <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" data-copy-link="" onClick={() => copyUrl(phase.url!)}>
                    {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                    {copied ? t('chat.login.copied') : t('chat.login.copyLink')}
                  </button>
                )}
              </div>
            ) : (
              <CliLoginBrowserActions copied={copied} onOpen={() => openUrl(phase.url!)} onCopy={() => copyUrl(phase.url!)} />
            )
          ) : (
            <div className="ac-login-step">{t('chat.login.askingUrl', { name: displayName })}</div>
          )}

          {/* codex 的设备码：用户要在网页上手输这一串，所以要大、要好认、要能复制 */}
          {phase.code && (
            <div className="ac-login-code">
              <span className="ac-login-code-l">{t('chat.login.codeLabel')}</span>
              <button
                type="button"
                className="ac-login-code-v"
                onClick={() => void window.api.clipboard.writeText(phase.code!)}
                title={t('chat.login.clickCopy')}
              >
                {phase.code}
              </button>
            </div>
          )}

          {/* claude 那条路的**兜底**输入框。
              ── 它不是必做的一步（2026-08-30 实测澄清）──
              claude 登录时会在本地起一个随机端口的回调监听
              （`http://127.0.0.1:<port>/callback`，拿假 state 打过去它答
              「Invalid state parameter」，证明它就是 OAuth 回调）。
              浏览器在同一台机器上时，授权完会**自己回来**，进程退出，
              根本不需要粘码 —— CLI 自己那句话也是「Paste code here **if prompted**」。
              所以这里的措辞不能写成「把码粘进来」那种必做口气，
              否则用户会以为自己漏了一步，坐在那儿等一个不会出现的码。
              留着它是因为「网页真的给了码」那条路确实存在（浏览器不在本机、
              回调被拦），那时候这个框是唯一的出口 ——
              **这也正是不能让用户回终端的关键一步**：换成终端的话，
              他得自己找到那个进程再把码贴进去。 */}
          {phase.needsCode && (
            <div className="ac-login-paste">
              <span className="ac-login-code-l">
                {t('chat.login.pasteA')}<b>{t('chat.login.pasteB')}</b>{t('chat.login.pasteC')}
              </span>
              <div className="ac-login-paste-row">
                <input
                  className="ac-login-input"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  onKeyDown={(e) => {
                    if (isCommitEnter(e) && code.trim()) void window.api.cliAuth.submitCode(code)
                  }}
                  placeholder={t('chat.login.pastePh')}
                  autoFocus
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="ac-login-submit"
                  disabled={!code.trim()}
                  onClick={() => void window.api.cliAuth.submitCode(code)}
                >
                  {t('chat.login.submit')}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {phase.k === 'submitting' && <div className="ac-login-step">{t('chat.login.verifyingCode')}</div>}
      {phase.k === 'verifying' && <div className="ac-login-step">{t('chat.login.verifyingStatus')}</div>}

      {phase.k === 'done' && (
        <div className="ac-login-ok">
          <CheckIcon size={14} />
          {t('chat.login.loggedIn')}{phase.status.account ? t('chat.login.acct', { account: phase.status.account }) : ''}
          {phase.status.method ? t('chat.login.method', { method: phase.status.method }) : ''}
        </div>
      )}

      {phase.k === 'failed' && (
        <div className="ac-login-err">
          {phase.error}
          <button
            type="button"
            className="ac-login-retry"
            onClick={() => {
              setPhase({ k: 'starting' })
              // 重试是新的一次登录：拿到新网址后 autoOpen 要能再自动打开一次，非 autoOpen 也要重新给「用浏览器登录」
              openedRef.current = false
              setOpened(false)
              setAttempt((n) => n + 1)
            }}
          >
            {t('chat.login.retry')}
          </button>
        </div>
      )}
    </div>
  )
}
