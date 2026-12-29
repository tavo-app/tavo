// 首启面板的骨架（首启 C 期任务 1；设计稿 docs/superpowers/specs/2026-11-25-首次启动引导-design.md 第 2 节、4.2 B2）。
//
// 权限屏 P、判定中、连 AI 屏 A 都装进同一副骨架：头（标题 ＋ 右端一颗小件）/ 中间可滚 / 页脚固定。
// 外壳只渲染一次（AgentOnboarding 里唯一的 portal，外面包 PopExit），**屏在里面换**：
//   · `screen` 变了 = 换屏：`.fr-main` 播一次 fr-swap（淡入 ＋ 上移 4px，`--dur-med`），面板本身不动；首次挂载不播。
//     data-swap 由这里直接摘了再挂（中间强制一次样式计算，动画才会从头播），不交给 React —— 交给它的话值不变就不会重播。
//     标题文字走 ui/motion/SwapText（换屏、切语言时旧句上移淡出、新句淡入），页脚里的内容和 .fr-main 同一套 fr-swap（C 期任务 2）。
//     同一屏里换子状态（`sub`，A 屏的正在装 / 去登录 / 没装上，C 期任务 5）也走这一套：不叠第二层弹窗，就在这块面板里换内容。
//   · 挂载时与每次换屏，焦点放到标题 h2（tabIndex=-1，读屏先念新标题）。
//   · 焦点陷阱自己写（判定在 shellFocus.ts）：Tab 在面板里循环，焦点跑到面板外（底下的提示条）也拉回来；
//     叠着 OmpSetupPanel 时 `trapPaused`：陷阱休眠、摘掉 aria-modal，关掉后焦点回 `returnFocusTo()`（缺省回 h2）。
//   · Esc 不做任何事（三屏都不当跳过）；不包 <form>（P 屏回车不确认）。
// 类名：`.onb-modal`（老钩子，验收脚本在认）＋ `.fr`（骨架），页脚 `.fr-foot` 同时带 `.onb-actions`。样式在 workspace.css「首启面板骨架」。
//
// 首启 v2（2026-12-17，任务 4；demo docs/reports/2026-12-17-首启引导v2-可交互demo.html 的 .ob）：传了 `say` 就是 v2 排法（B 排法：旁白在底栏），
// 面板带 `data-v2`，样式在 firstRun/introStage.css：
//   · 头：字标 ＋ 步骤条 ＋ 右端小件；标题块是 h1 ＋ 副标题（note）；
//   · 底栏由这里排：GuideSay · 占位 · 返回 · 次要 · 继续。「继续」**不用 disabled**：没选好时 aria-disabled、点了调 onNudge
//     （晃该选的那一块、小E 说「先选一个」；不替用户选，按钮一直可点）。
//   · Esc 打开「跳过确认」这件事在 FirstRunV2 里，不在骨架里（老屏仍是 Esc 不做事）。
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { TavoWordmark } from '../../../ui/TavoWordmark'
import { GuideSay, type GuideSayProps } from './GuideSay'
import { focusablesIn } from '../../../ui/focusNav.ts'
import { SwapText } from '../../../ui/motion/SwapText'
import { useLang, useT } from '../../../i18n.ts'
import { trapTarget } from './shellFocus.ts'
import { useFitPanel } from './useFitPanel.ts'
import { ErrorBoundary } from '../../../ui/ErrorBoundary'
import { FirstRunFallback } from './FirstRunFallback'
import { clearFirstRunCrash } from './firstRunCrash.ts'

export type FirstRunScreen = 'choices' | 'judging' | 'connect'

/** 放在首启边界里、和内容一起提交：内容渲染成功（这一棵提交了、effect 跑到了）就把连续出错计数清零（firstRunCrash.ts）。
 *  内容抛错时这一棵不提交，effect 不跑，计数留着给兜底判第几次 */
function FirstRunRendered(): null {
  useEffect(() => { try { clearFirstRunCrash(window.sessionStorage) } catch { /* 拿不到就算了 */ } }, [])
  return null
}

export function FirstRunShell({ screen: shown, sub, title, headEnd, children, foot, trapPaused = false, returnFocusTo, say, note, noteAlert = false, steps, stepAt = 0, next, nextDisabled = false, onNudge, onBack, alt, extra, pair, fit = false, panelRef }: {
  /** 变了 = 换屏。'judging'（确认后判定中，C 期任务 10）里装的仍是 P 的内容（确认键转圈）：不算换屏 —— 不播淡入、焦点不从确认键挪走；
   *  只在 data-screen 上报出来。判完换到 'connect' 才是一次换屏 */
  screen: FirstRunScreen
  /** 同一屏里的子状态（A 屏：cards / installing / login / failed，C 期任务 5）。变了和换屏同一套：内容淡入、回到顶、焦点到新标题 */
  sub?: string
  title: string
  /** 标题行右端（P 屏放语言按钮） */
  headEnd?: ReactNode
  /** 中间可滚的那一块（.fr-main） */
  children: ReactNode
  /** 页脚（.fr-foot.onb-actions）。v2 由下面几项排，不传 */
  foot?: ReactNode
  /** 叠着 OmpSetupPanel 时为真：陷阱休眠、摘 aria-modal */
  trapPaused?: boolean
  /** trapPaused 由真变假时焦点回哪（缺省回 h2） */
  returnFocusTo?: () => HTMLElement | null
  /** ── 以下是 v2（传了 say 才生效）── 底栏的小E */
  say?: GuideSayProps
  /** 标题下面一行副标题 */
  note?: string
  /** 副标题这会儿是一句提醒（没存上盘 / 这次不会存盘）：读屏当场念（role="alert"），样子用提醒色 */
  noteAlert?: boolean
  /** 步骤条：每步的名字；stepAt = 现在第几步 */
  steps?: string[]
  stepAt?: number
  /** 「继续」（主按钮） */
  next?: { label: string; onClick: () => void; busy?: boolean }
  /** 还不能继续：aria-disabled，点了调 onNudge（不是 disabled） */
  nextDisabled?: boolean
  onNudge?: () => void
  /** 「返回」：不传就没有这颗（第一步） */
  onBack?: () => void
  /** 次要按钮（「先进去看看」这类），不传就没有。disabled：正在落地，不许点了没反应 */
  alt?: { label: string; onClick: () => void; disabled?: boolean }
  /** 占位之后、「返回」之前的一小件（连 AI 步装 / 登录途中的「取消安装」「换一家」，firstRun/ConnectProgress 的 v2 页脚） */
  extra?: ReactNode
  /** 二选一作答（改进计划那一步）：替掉「次要 / 继续」。两颗等宽并排，拒绝不缩小、不变灰 */
  pair?: { no: string; yes: string; onPick: (yes: boolean) => void; disabled?: boolean }
  /** 高度跟着内容走（内容撑不满固定高的步骤）；不传 = 固定高，内容自己撑满 */
  fit?: boolean
  /** 面板本体挂上时交出去（开场展开动画要量它） */
  panelRef?: (el: HTMLDivElement | null) => void
}): JSX.Element {
  const screen = shown === 'judging' ? 'choices' : shown
  const titleId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const h2Ref = useRef<HTMLHeadingElement>(null)
  const mainRef = useRef<HTMLDivElement>(null)
  const footRef = useRef<HTMLDivElement>(null)
  const firstRef = useRef(true)
  const pausedRef = useRef(trapPaused)
  const wasPausedRef = useRef(trapPaused)

  // 换屏动效：首次挂载不播；之后每换一次屏重播一次。换语言（P 屏的语言按钮）也播一次 —— 整屏的字一帧全换是硬切（修订 1，用户规矩）；
  // 只有换屏才回到顶，换语言不动滚动位置
  const lang = useLang()
  const tr = useT()
  const backLabel = tr('settings.guide.ob.back')
  useFitPanel(rootRef, `${fit}/${screen}/${sub ?? ''}/${lang}`)
  const screenRef = useRef(`${screen}/${sub ?? ''}`)
  useLayoutEffect(() => {
    if (firstRef.current) {
      firstRef.current = false
      return
    }
    const main = mainRef.current
    if (!main) return
    const at = `${screen}/${sub ?? ''}`
    if (screenRef.current !== at) main.scrollTop = 0
    screenRef.current = at
    // 页脚和中间那块同一套淡入（C 期任务 2：页脚不能硬切）；CSS 只动页脚里的内容，发丝线不动
    const swapping = [main, footRef.current]
    for (const el of swapping) el?.removeAttribute('data-swap')
    void main.offsetWidth
    for (const el of swapping) el?.setAttribute('data-swap', '')
  }, [screen, sub, lang])

  // 首次挂载时还没有任何「上一次交互」，Chromium 会把脚本放过去的焦点按键盘焦点画环 —— 开窗第一眼标题上套一圈框，像出了错。
  // 挂载那一次明说不画（focusVisible: false）；之后换屏照浏览器自己判断：键盘确认的画环、鼠标点的不画（C 期任务 2，复核 T1-m1）
  const focusedOnceRef = useRef(false)
  useEffect(() => {
    const quiet = !focusedOnceRef.current
    focusedOnceRef.current = true
    h2Ref.current?.focus(quiet ? ({ preventScroll: true, focusVisible: false } as FocusOptions) : { preventScroll: true })
  }, [screen, sub])

  // 叠层关掉（真 → 假）：焦点回点开它的那颗按钮，找不到就回标题
  useEffect(() => {
    pausedRef.current = trapPaused
    const was = wasPausedRef.current
    wasPausedRef.current = trapPaused
    if (was && !trapPaused) (returnFocusTo?.() ?? h2Ref.current)?.focus({ preventScroll: true })
    // returnFocusTo 每次渲染都是新函数，只看暂停状态的变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trapPaused])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab' || e.defaultPrevented) return
      if (pausedRef.current) return
      const root = rootRef.current
      if (!root) return
      const cur = document.activeElement
      // 从面板里点出来、挂在 body 上的菜单 / 模型设置弹层（首启 v2 任务步的 agent 芯片、StartupModelPicker）：Tab 归它们自己，
      // 这里一拉回面板，弹层还开着、焦点已经不在里面
      if (cur?.closest?.('.canvas-ctxmenu, .ac-composer-popover')) return
      const active = cur && cur !== document.body && root.contains(cur) ? cur : null
      const target = trapTarget(focusablesIn(root), active, e.shiftKey)
      if (!target) return
      e.preventDefault()
      target.focus()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // 面板挂上时交出去（v2 开场的展开动画要在第一帧之前量它）
  useLayoutEffect(() => {
    panelRef?.(rootRef.current)
    return () => panelRef?.(null)
    // 只在挂载 / 卸载时交一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const v2Foot = say && next ? (
    <>
      <GuideSay say={say} />
      <span className="onb-spacer" />
      {extra}
      {onBack && <button type="button" className="ui-btn ui-btn--ghost ui-btn--lg" data-v2="back" onClick={onBack}>{backLabel}</button>}
      {pair && (
        <span className="fr2-pair" data-nudge="options">
          <button type="button" className="ui-btn ui-btn--lg" data-v2="no" disabled={pair.disabled} onClick={() => pair.onPick(false)}>{pair.no}</button>
          <button type="button" className="ui-btn ui-btn--primary ui-btn--lg" data-v2="yes" disabled={pair.disabled} onClick={() => pair.onPick(true)}>{pair.yes}</button>
        </span>
      )}
      {!pair && alt && <button type="button" className="ui-btn ui-btn--ghost ui-btn--lg" data-v2="alt" disabled={alt.disabled} onClick={alt.onClick}>{alt.label}</button>}
      {!pair && <button
        type="button"
        className="ui-btn ui-btn--primary ui-btn--lg fr2-next"
        data-v2="next"
        aria-disabled={nextDisabled}
        aria-busy={next.busy || undefined}
        onClick={() => (nextDisabled ? onNudge?.() : next.onClick())}
      >
        {next.label}
      </button>}
    </>
  ) : null

  return (
    <div
      className="onb-modal fr"
      ref={rootRef}
      role="dialog"
      aria-modal={trapPaused ? undefined : true}
      aria-labelledby={titleId}
      data-screen={shown}
      data-sub={sub}
      data-v2={say ? '' : undefined}
      data-fit={fit ? '' : undefined}
    >
      {say ? (
        <>
          <header className="fr-head fr2-head">
            <span className="fr2-mark"><TavoWordmark height={12} /></span>
            {steps && (
              <ol className="fr2-steps">
                {steps.map((s, i) => (
                  <li key={s} className="fr2-step" data-at={i === stepAt ? 'on' : i < stepAt ? 'past' : undefined} aria-current={i === stepAt ? 'step' : undefined}>
                    <i aria-hidden="true" />
                    <span>{s}</span>
                  </li>
                ))}
              </ol>
            )}
            {headEnd}
          </header>
          <div className="fr2-title">
            <h1 id={titleId} className="fr-title fr2-h" tabIndex={-1} ref={h2Ref}><SwapText text={title} /></h1>
            {note && <p className="fr2-note" role={noteAlert ? 'alert' : undefined} data-alert={noteAlert ? '' : undefined}>{note}</p>}
          </div>
        </>
      ) : (
        <header className="fr-head">
          <h2 id={titleId} className="fr-title onb-head" tabIndex={-1} ref={h2Ref}><SwapText text={title} /></h2>
          {headEnd}
        </header>
      )}
      {/* 内容区出错只换中间与页脚（FirstRunFallback：一句说明 ＋「重新加载」），标题行与这个 portal 不动；
          兜底不调 firstRunDone、不放开 #root 的 inert —— 出错时宁可挡着，也不能变成「没确认就进去了」 */}
      <ErrorBoundary label="first-run" fallback={(error) => <FirstRunFallback error={error} />}>
        <div className="fr-main" ref={mainRef}>{children}</div>
        <div className="fr-foot onb-actions" ref={footRef}>{v2Foot ?? foot}</div>
        <FirstRunRendered />
      </ErrorBoundary>
    </div>
  )
}
