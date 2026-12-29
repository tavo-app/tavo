import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'

import type { AcpAuthMethodView, CliInfo } from '../../../../shared/agentChat'
import type { ChatView } from '../../../../shared/chatReduce.ts'
import { joinSentences } from '../../../../shared/i18n/joinSentences.ts'
import type { T } from '../../../../shared/i18n/index.ts'
import { useLang, useT } from '../../i18n.ts'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { CloseIcon } from '../../ui/Icons'
import { PopExit } from '../../ui/PopExit'
import { TagGlyphIcon } from '../../ui/Tag'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { SmoothWidth } from '../../ui/motion/SmoothWidth'
import { SwapIcon } from '../../ui/motion/SwapIcon'
import { SwapText } from '../../ui/motion/SwapText.tsx'
import type { TagGlyph, TagTone } from '../../ui/tagModel.ts'
import { useTruncated } from '../../ui/useTruncated.ts'
import { LoginTerminal } from './LoginTerminal'
import { acpNoteKeys, acpSetupButtons, loginable, primaryLoginMethod, type AcpSetupButton, type AcpSetupKind, type AcpSetupState } from './acpSetupFlow.ts'
import { createAcpSetupRunner } from './acpSetupRunner.ts'

/** 走到这里的 cli 一定带 `acp`（EngineSetupPanel 按它分流） */
export type AcpCli = CliInfo & { acp: NonNullable<CliInfo['acp']> }

const GLYPH: Readonly<Record<AcpSetupKind, { glyph: TagGlyph; tone: TagTone }>> = {
  opening: { glyph: 'loop', tone: 'run' },
  checking: { glyph: 'loop', tone: 'run' },
  notInstalled: { glyph: 'clockAlert', tone: 'warn' },
  choose: { glyph: 'clockAlert', tone: 'warn' },
  terminal: { glyph: 'clock', tone: 'run' },
  browser: { glyph: 'clock', tone: 'run' },
  failed: { glyph: 'x', tone: 'danger' },
  elsewhere: { glyph: 'hourglass', tone: 'muted' },
  ready: { glyph: 'check', tone: 'ok' }
}

/** 状态那一句。要登录和要配置各有一套说法 */
function sayOf(s: AcpSetupState, agent: string, t: T): string {
  const setup = s.need === 'setup'
  switch (s.k) {
    case 'notInstalled': return t('chat.acp.setup.notInstalled', { agent })
    case 'choose':
      if (s.adding && !s.need && s.methods.some(loginable)) return t('chat.acp.setup.optional', { agent })
      return t(setup ? 'chat.acp.setup.needSetup' : s.need ? 'chat.acp.setup.needLogin' : 'chat.acp.setup.stateUnknown', { agent })
    case 'terminal': return t(setup ? 'chat.acp.setup.inTerminalSetup' : 'chat.acp.setup.inTerminal', { agent })
    case 'browser': return t(setup ? 'chat.acp.setup.inBrowserSetup' : 'chat.acp.setup.inBrowser', { agent })
    case 'failed':
      if (s.what === 'connect') return t('chat.acp.setup.connectFailed', { agent })
      if (s.what === 'late') return t('chat.acp.setup.connectLate', { agent })
      return t(s.what !== 'login' ? 'chat.acp.setup.checkFailed' : setup ? 'chat.acp.setup.setupFailed' : 'chat.acp.setup.loginFailed')
    case 'elsewhere': return t('chat.acp.setup.elsewhere', { agent })
    case 'ready': return s.more ? t('chat.acp.setup.added', { n: s.more }) : s.more === 0 ? t('chat.acp.setup.addedNone') : t('chat.acp.setup.ready', { agent })
    default: return t('chat.acp.setup.checking', { agent })
  }
}
/** choose 的补充：对方（或主进程）原话；没有就说上次没完成 */
function wordsOf(s: AcpSetupState, t: T): string {
  if (s.words) return s.words
  if (!s.unfinished) return ''
  const { code } = s.unfinished
  const setup = s.need === 'setup'
  return code === null ? t(setup ? 'chat.acp.setupNotDone' : 'chat.acp.loginNotDone') : t(setup ? 'chat.acp.setupExited' : 'chat.acp.loginExited', { code })
}
function buttonLabel(b: AcpSetupButton, s: AcpSetupState, t: T): string {
  switch (b.id) {
    case 'docs': return t(s.k === 'notInstalled' ? 'chat.setupEntry.guide' : 'chat.acp.setup.docs')
    case 'method': return primaryLoginMethod(s.methods)?.name ?? ''
    case 'recheck': return t('chat.setupEntry.redetect')
    case 'done': return t(s.need === 'setup' ? 'chat.acp.setup.doneSetup' : 'chat.acp.setup.doneLogin')
    case 'cancel': return t('chat.acp.setup.cancel')
    case 'retry': return t('chat.acp.setup.retry')
    case 'other': return t('chat.acp.setup.other')
    case 'again': return t(s.more ? 'chat.acp.setup.addAnother' : 'chat.acp.setup.addAgain')
    case 'close': return t('chat.cliSetup.close')
    case 'finish': return t('chat.acp.setup.finish')
  }
}

/** 一块会展开 / 收起的内容：收起的那一下还画着最后的内容（终端收起时是同一个实例，不重开） */
function Part({ open, id, children }: { open: boolean; id: string; children: ReactNode }): JSX.Element {
  const last = useRef<ReactNode>(null)
  useEffect(() => { if (open) last.current = children })
  // 上间距写在最里面一层：写在共享件的里层上，收起时那段内边距收不掉，卸载那一下会跳
  return <MotionDisclosure open={open} id={id} className="ac-setup-reveal"><div className="ac-acp-part">{open ? children : last.current}</div></MotionDisclosure>
}

/** 双击的第二下不算：换了状态之后，同一个位置已经是另一颗按钮了 */
const once = (fn: () => void) => (e: MouseEvent): void => { if (e.detail < 2) fn() }

/** 首选登录方式那颗主按钮：名字是对方给的，多长都有可能——放不下出省略号，悬停看全名（读屏本来就念全） */
function MethodButton({ name, onPress }: { name: string; onPress: () => void }): JSX.Element {
  const { ref, truncated } = useTruncated<HTMLElement>(name)
  const at = useCallback((el: HTMLButtonElement | null) => ref(el?.querySelector<HTMLElement>('.ui-smooth-w') ?? null), [ref])
  return <button ref={at} type="button" className="ui-btn ui-btn--primary" data-act="method" data-tip={truncated ? name : undefined} onClick={once(onPress)}>
    <SmoothWidth truncate><SwapText text={name} /></SmoothWidth>
  </button>
}

/** 画面：不碰接口、不碰计时，按状态画（测试逐个状态渲染它） */
export function AcpSetupView({ cli, state: s, terminal, shellRef, onPress, onPick, onGuide, onClose }: {
  cli: AcpCli
  state: AcpSetupState
  /** 内嵌终端（只在 terminal 状态用） */
  terminal?: ReactNode
  shellRef?: Ref<HTMLDivElement>
  onPress?: (id: AcpSetupButton['id']) => void
  onPick?: (m: AcpAuthMethodView) => void
  onGuide?: (m: AcpAuthMethodView) => void
  onClose?: () => void
}): JSX.Element {
  const t = useT()
  const lang = useLang()
  const uid = useId()
  const agent = cli.displayName
  const choosing = s.k === 'choose'
  const main = primaryLoginMethod(s.methods)
  const direct = !!main && loginable(main)
  const others = direct ? s.methods.filter((m) => m !== main) : s.methods
  const words = wordsOf(s, t)
  const buttons = acpSetupButtons(s)
  // 还不知道要不要登录、来加账号的、登完一个没多：都不是「要你处理」，也不算办成了
  const { glyph, tone } = (s.k === 'choose' && !s.need) || (s.k === 'ready' && s.more === 0) ? { glyph: 'ring0', tone: 'muted' } as const : GLYPH[s.k]
  const title = t(s.k === 'notInstalled' ? 'chat.cliSetup.headInstall' : s.need === 'setup' ? 'chat.acp.setup.headSetup' : 'chat.acp.setup.headLogin', { name: agent })
  return (
    <div ref={shellRef} className="ac-setup ac-acp-setup" tabIndex={-1} role="dialog" aria-modal="true" aria-label={t('chat.cliSetup.dialogAria', { name: agent })}
      data-acp-setup={cli.id} data-setup-state={s.k} onMouseDown={(e) => e.stopPropagation()}>
      <div className="ac-login-head">
        <span className="ac-login-head-l">
          <CliBrandIcon cliId={cli.id} />
          <span className="ac-login-title"><SwapText text={title} /></span>
        </span>
        <button type="button" className="ui-btn ui-btn--icon ui-btn--ghost ui-btn--sm ac-login-x" onClick={onClose} aria-label={t('chat.cliSetup.close')}><CloseIcon size={12} aria-hidden="true" /></button>
      </div>
      <div className="ac-acp-body">
        <p className="ac-acp-say" role="status">
          <SwapIcon id={`${glyph}.${tone}`}><TagGlyphIcon glyph={glyph} tone={tone} /></SwapIcon>
          <span><SwapText text={sayOf(s, agent, t)} /></span>
        </p>
        <Part id={`${uid}how`} open={s.k === 'notInstalled'}><p className="ac-acp-detail">{t('chat.acp.setup.installHow')}</p></Part>
        <Part id={`${uid}there`} open={s.k === 'elsewhere'}><p className="ac-acp-detail">{t('chat.acp.setup.elsewhereHow')}</p></Part>
        <Part id={`${uid}why`} open={s.k === 'failed'}><p className="ac-acp-detail" role="alert">{s.what === 'late' ? t('chat.acp.setup.connectLateHow') : s.reason || t('chat.acp.setup.noReason', { agent })}</p></Part>
        <Part id={`${uid}more`} open={s.k === 'ready' && s.more !== undefined}><p className="ac-acp-detail">{t(s.more ? 'chat.acp.setup.addedWhere' : 'chat.acp.setup.addedNoneWhy')}</p></Part>
        <Part id={`${uid}words`} open={choosing && !!words}><p className="ac-acp-detail">{words}</p></Part>
        {/* 首选方式的说明带着它的名字，和下面那几行「其他方式」同一个样子：单独一句悬在这儿，看不出说的是右下角那颗主按钮 */}
        <Part id={`${uid}main`} open={choosing && direct && !!main.description}>
          <p className="ac-acp-way" data-main-way="">{main && <><b>{main.name}</b><span>{main.description}</span></>}</p>
        </Part>
        <Part id={`${uid}ways`} open={choosing && others.length > 0}>
          <div className="ac-acp-ways">
            {direct && <span className="ac-acp-ways-t">{t('chat.acp.setup.others')}</span>}
            <ul>{others.map((m) => {
              const label = t(loginable(m) ? 'chat.acp.setup.useThis' : 'chat.acp.setup.readGuide')
              return <li key={m.id}>
                <span className="ac-acp-way"><b>{m.name}</b>{m.description && <span>{m.description}</span>}</span>
                <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" aria-label={`${label} · ${m.name}`} onClick={once(() => (loginable(m) ? onPick : onGuide)?.(m))}>{label}</button>
              </li>
            })}</ul>
          </div>
        </Part>
        <Part id={`${uid}term`} open={s.k === 'terminal'}>{terminal}</Part>
        <Part id={`${uid}bar`} open={s.k === 'checking' || s.k === 'browser'}>
          <div className="ac-setup-bar" role="progressbar" aria-label={sayOf(s, agent, t)}><span className="ac-setup-bar-run" /></div>
        </Part>
        <Part id={`${uid}note`} open={s.k === 'terminal' || (choosing && direct)}><p className="ac-acp-note">{joinSentences([...(s.k === 'terminal' ? [t('chat.acp.setup.leaveTerminal')] : []), ...acpNoteKeys(cli.acp).map((k) => t(k))], lang)}</p></Part>
      </div>
      <Part id={`${uid}acts`} open={buttons.length > 0}>
        <div className="ac-acp-acts">
          {buttons.map((b) => {
            if (b.id === 'method') return <MethodButton key={b.id} name={buttonLabel(b, s, t)} onPress={() => onPress?.(b.id)} />
            return <button key={b.id} type="button" className={`ui-btn ${b.primary ? 'ui-btn--primary' : 'ui-btn--ghost'}`} data-act={b.id}
              disabled={b.id === 'done' && !s.opened} onClick={once(() => onPress?.(b.id))}>{buttonLabel(b, s, t)}</button>
          })}
        </div>
      </Part>
    </div>
  )
}

export function AcpSetupPanel({ cli, adding, sessionId, authNeed, onDone, onCancel }: {
  cli: AcpCli
  /** 给不登录也能用的那家加自己的账号（选模型弹层里那一行）。这时不看 `sessionId`：登的是这家，不是这个对话 */
  adding?: boolean
  /** 从某个会话里打开的：先走会话自己的登录接口，登好替它重连 */
  sessionId?: string
  /** 打开那一刻会话在等的登录 */
  authNeed?: ChatView['authNeed']
  /** 登好了、点了「完成」 */
  onDone: () => void
  onCancel: () => void
}): JSX.Element | null {
  const doneRef = useRef(onDone)
  const cancelRef = useRef(onCancel)
  useEffect(() => { doneRef.current = onDone; cancelRef.current = onCancel })
  const [runner] = useState(() => createAcpSetupRunner({
    cli, api: window.api, onClose: () => doneRef.current(),
    ...(adding ? { adding } : { ...(sessionId === undefined ? {} : { sessionId }), ...(authNeed ? { authNeed } : {}) })
  }))
  const state = useSyncExternalStore(runner.subscribe, runner.state, runner.state)
  // 画出来之前就接上推送和会话的事件：晚到下一拍，中间来的那句「不用登了 / 又要登录」就漏了
  useLayoutEffect(() => { runner.start(); return runner.dispose }, [runner])

  const shell = useRef<HTMLDivElement>(null)
  const shown = state.k !== 'opening'
  const taken = useRef(false)
  useLayoutEffect(() => {
    if (!shown) return
    const at = document.activeElement
    if (!taken.current || !at || at === document.body || at.closest('[inert]')) shell.current?.focus({ preventScroll: true })
    taken.current = true
  }, [shown, state.k])

  useEffect(() => {
    if (!shown) return
    const onKey = (e: KeyboardEvent): void => {
      const box = shell.current
      if (!box || (e.key !== 'Escape' && e.key !== 'Tab')) return
      const terminal = runner.state().k === 'terminal'
      if (terminal && e.target instanceof Element && e.target.closest('[data-login-terminal]')) {
        // 归终端，它自己的界面要用 Tab 和 Esc。只留一个出口：Shift+Esc 到下面那排按钮（在终端里它和 Esc 没有区别，没有界面单独用它），说明写在下面那行里
        if (e.key !== 'Escape' || !e.shiftKey) return
        e.preventDefault()
        e.stopPropagation()
        box.querySelector<HTMLElement>('.ac-acp-acts button:not(:disabled)')?.focus()
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (!terminal) cancelRef.current()
        return
      }
      const nodes = [...box.querySelectorAll<HTMLElement>('button:not(:disabled), textarea, a[href]')].filter((n) => !n.closest('[inert]'))
      const first = nodes[0], last = nodes.at(-1), at = document.activeElement
      if (!box.contains(at) || (!e.shiftKey && at === last)) { e.preventDefault(); first?.focus() }
      else if (e.shiftKey && (at === first || at === box)) { e.preventDefault(); last?.focus() }
    }
    // 捕获阶段：同 CliSetupPanel，画布那侧也听 Esc
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [shown, runner])

  if (!shown) return null
  const guide = (url: string): void => { void window.api.shell.openExternal(url).catch(() => {}) }
  const press = (id: AcpSetupButton['id']): void => {
    switch (id) {
      case 'docs': return guide(cli.acp.docsUrl)
      case 'method': { const m = primaryLoginMethod(runner.state().methods); if (m) runner.send({ e: 'pick', method: m }); return }
      case 'done': return runner.send({ e: 'terminalDone' })
      case 'close': return onCancel()
      case 'recheck': case 'cancel': case 'retry': case 'other': case 'again': case 'finish': return runner.send({ e: id })
    }
  }
  return createPortal(
    <PopExit>
      <div className="ac-setup-mask" data-esc-claim="" data-rp-portal="">
        <AcpSetupView cli={cli} state={state} shellRef={shell} onPress={press} onPick={(m) => runner.send({ e: 'pick', method: m })} onGuide={(m) => guide(m.docsUrl ?? cli.acp.docsUrl)} onClose={onCancel}
          terminal={<LoginTerminal key={state.run} open={runner.openTerminal} onExit={runner.terminalExited} />} />
      </div>
    </PopExit>, document.body)
}
