// 首启 v2 开场（任务 4；demo 的 #intro / intro() / expand()）：小E 半身像 ＋ 一句招呼 ＋「开始」，点了面板从她头部那块展开。
//
// 时序是他 12-17 定的（改之前问他）：
//   · 招呼 GREET_MS（550）出，同时开口说 intro；
//   · 「开始」GO_MS（1300）出，**不等语音播完**（开场太长没出开始会流失）—— 只看计时器，语音的 onEnd / 返回值都不碰它；
//   · 点「开始」：面板 clip-path 从她头部那块展开到整块，EXPAND_MS（600）；面板里的几块依次入场，第 i 块延迟 CHILD_BASE_MS + CHILD_STEP_MS × i；
//   · 进下一步后 SAY_AFTER_MS（420）她再开口（FirstRunV2 里用）。
// 自动出声被浏览器拦了（say 回 'blocked'）：她身上变成一颗按钮，提示「点我听」，点一下（有了用户手势）再说一次。
// 减弱动效：不弹、不展开，只淡入。样式在 introStage.css。
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import rig from '../../../assets/xiaoe/rig.json'
import { useT } from '../../../i18n.ts'
import { XiaoeAvatar, type Mouth } from '../../../ui/mascot/XiaoeAvatar'
import { DUR_MED_MS } from '../../../ui/motion/durations'
import type { GuideSayResult } from './guideVoice.ts'
import './introStage.css'

export const GREET_MS = 550
export const GO_MS = 1300
export const EXPAND_MS = 600
export const CHILD_BASE_MS = 380
export const CHILD_STEP_MS = 40
export const SAY_AFTER_MS = 420
/** 子项每块自己的入场时长（demo 340） */
const CHILD_DUR_MS = 340
/** 同 base.css 的 --ease-out（WAAPI 读不到 CSS 变量） */
const EASE_OUT = 'cubic-bezier(0.32, 0.72, 0, 1)'
/** 半身像里头部那一块（原图坐标，demo bodyRect：x 200–730、y 60–640）：面板从这里展开 */
const HEAD = { x: 200, y: 60, w: 530, h: 580 }

/** 她头部那一块此刻在屏幕上的位置（按半身像的取景换算） */
export function headRect(fig: HTMLElement | null): DOMRect | null {
  if (!fig) return null
  const r = fig.getBoundingClientRect()
  if (!r.width || !r.height) return null
  const [cx, cy, cw, ch] = rig.crops.bust as [number, number, number, number]
  const sx = r.width / cw
  const sy = r.height / ch
  return new DOMRect(r.left + (HEAD.x - cx) * sx, r.top + (HEAD.y - cy) * sy, HEAD.w * sx, HEAD.h * sy)
}

/** 面板从她头部那块展开（demo expand）。from 为空（量不到）或减弱动效：只淡入 */
export function expandPanel(panel: HTMLElement, from: DOMRect | null): void {
  if (!from || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    panel.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR_MED_MS, easing: EASE_OUT })
    return
  }
  const r = panel.getBoundingClientRect()
  const round = getComputedStyle(panel).borderTopLeftRadius || '0px'
  const start = `inset(${from.top - r.top}px ${r.right - from.right}px ${r.bottom - from.bottom}px ${from.left - r.left}px round ${Math.round(from.width / 2)}px)`
  panel.animate([{ clipPath: start }, { clipPath: `inset(0px 0px 0px 0px round ${round})` }], { duration: EXPAND_MS, easing: EASE_OUT })
  Array.from(panel.children).forEach((c, i) => {
    c.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: CHILD_DUR_MS, delay: CHILD_BASE_MS + CHILD_STEP_MS * i, easing: EASE_OUT, fill: 'backwards' })
  })
}

export function IntroStage({ mouth, leaving, onSay, onStart, figRef, covered = false }: {
  mouth: Mouth
  /** 跳过确认框（alertdialog）盖在上面：这一层摘掉 aria-modal 并 inert，同一时刻只有一层模态（2026-12-18 v2 终审 M2，照 Shell 的 trapPaused） */
  covered?: boolean
  /** 点了「开始」：整层淡出（面板同时展开） */
  leaving: boolean
  /** 开口说 intro（FirstRunV2 的 guideVoice） */
  onSay: () => Promise<GuideSayResult>
  onStart: () => void
  /** 半身像那一块（展开要量她头部的位置） */
  figRef: RefObject<HTMLSpanElement>
}): JSX.Element {
  const tr = useT()
  const [greet, setGreet] = useState(false)
  const [go, setGo] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const goRef = useRef<HTMLButtonElement>(null)
  const sayRef = useRef(onSay)
  sayRef.current = onSay

  useEffect(() => {
    const t1 = window.setTimeout(() => {
      setGreet(true)
      void sayRef.current().then((r) => { if (r === 'blocked') setBlocked(true) })
    }, GREET_MS)
    const t2 = window.setTimeout(() => setGo(true), GO_MS)
    return () => {
      window.clearTimeout(t1)
      window.clearTimeout(t2)
    }
  }, [])

  // 「开始」一出来焦点就放上去（回车即开始）；开窗第一下不画焦点环
  useEffect(() => {
    if (go) goRef.current?.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
  }, [go])

  const fig = (
    <span className="fr2-intro-fig" ref={figRef}>
      <XiaoeAvatar crop="bust" mouth={mouth} />
    </span>
  )
  // React 18 不认 inert 属性，直接设 DOM 的 .inert（同 FirstRunChoices 的 lockRef）；layout 阶段设，关框后焦点还回来之前已经摘掉
  const rootRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (rootRef.current) rootRef.current.inert = !!covered
  }, [covered])

  const tap = (): void => {
    setBlocked(false)
    void sayRef.current().then((r) => { if (r === 'blocked') setBlocked(true) })
  }

  return (
    <div ref={rootRef} className="fr2-intro" data-gone={leaving ? '' : undefined} role="dialog" aria-modal={covered ? undefined : 'true'} aria-label={tr('settings.guide.c.intro')}>
      <span className="fr2-intro-halo" aria-hidden="true" />
      {blocked ? (
        <button type="button" className="fr2-intro-av" data-tap="" title={tr('settings.guide.intro.tap')} aria-label={tr('settings.guide.intro.tap')} onClick={tap}>
          {fig}
        </button>
      ) : (
        <span className="fr2-intro-av">{fig}</span>
      )}
      <p className="fr2-intro-bub" data-on={greet ? '' : undefined} title={tr('settings.guide.v.intro')} aria-live="polite">
        {greet ? tr('settings.guide.c.intro') : ''}
      </p>
      <button type="button" ref={goRef} className="ui-btn ui-btn--primary ui-btn--lg fr2-intro-go" data-on={go ? '' : undefined} disabled={!go || leaving} onClick={onStart}>
        {tr('settings.guide.intro.go')}
      </button>
    </div>
  )
}
