// 助理入口：右下角的矢量团子。点它开 / 关助理对话框（对话框在团子上方，见 AssistantPanel）。
// 开合走右侧面板仲裁点（store/rightPanel.ts）：和快捷键 / 右键「在助理里提到」/ 代发确认卡是同一个动作，团子只读 `rightPanel`，状态永远与 store 一致。
// 竞态清单与处理：docs/superpowers/specs/2026-10-28-assistant-dango-design.md（R1–R15）。
//   R1  带 data-rp-region：否则点它会被「点外面收起」的捕获监听先关掉，紧接着 click 再 toggle 又打开。
//   R2  连点：开合状态在 store 里（同步），动画是一次性类、用定时器兜底清掉，不会卡在中间态。
//   R7  最大化沉浸时退场（同缩放条，读同一个 liveMaximizedNode），不从全屏 pane 底下透出来。
// 形象：与状态团子共用的圆润涟漪矢量。表情随状态切：静置 idle · hover happy · 已打开 joy · 眨眼 / 置灰 sleep（后台熄灯）。
// 动效（15 号）：只动 transform / opacity；静置零成本（无 infinite、无 will-change）；眨眼是低频定时器触发的一次性类（闭眼那张图停 170ms），窗口不可见 / 无焦点 / 减弱动效时不跑。
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { liveMaximizedNode } from '../../store/canvas/selectors'
import { CanvasContextMenu } from '../../ui/CanvasContextMenu'
import { DangoFrameArt } from '../../ui/mascot/Dango'
import { dangoAction, flyVector, nextBlinkDelayMs } from './dangoState.ts'
import { setDangoHidden, startDangoHintIfFirst, takeDangoReveal, useDangoHidden } from './dangoVisibility.ts'
import { setAssistantTab } from './assistantUi.ts'
import { useScheduleReports } from './assistantReports.ts'
import { badgeOf, badgeText } from './reportsFacts.ts'
import './assistant.css'

const JUMP_MS = 520
const BLINK_MS = 170
/** 出场（从头像飞出来 + 弹一下 + 两圈涟漪）与退场（飞回头像）的时长，对应 assistant.css 里 .appear / .leave 的 animation 时长 */
const APPEAR_MS = 1300
const LEAVE_MS = 500

export function AssistantDango(): JSX.Element | null {
  const tr = useT()
  const view = useStore((s) => s.viewMode)
  const open = useStore((s) => s.rightPanel === 'assistant')
  const toggle = useStore((s) => s.toggleRightPanel)
  const showToast = useStore((s) => s.showSpaceToast)
  const maximized = useStore((s) => !!liveMaximizedNode(s))
  const closeRightPanel = useStore((s) => s.closeRightPanel)
  const hidden = useDangoHidden()
  // 定时任务汇报的未读：角标挂在按钮右上方；这是助手自己的未读，不进项目状态机（不碰 flagAttention / 铃铛 / 灵动岛）
  const badge = badgeOf(useScheduleReports())
  const btnRef = useRef<HTMLButtonElement>(null)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const [appear, setAppear] = useState(false)
  const [leave, setLeave] = useState(false)
  const flyTimer = useRef(0)
  const action = dangoAction(view)
  const disabled = action === 'unavailable'
  const [jump, setJump] = useState(false)
  const [blink, setBlink] = useState(false)
  const jumpTimer = useRef(0)

  const onClick = (): void => {
    if (disabled) { showToast({ text: tr('assistant.unavailable'), actions: [] }); return }
    // 有未读汇报时点团子：打开后直接落在「汇报」页（已经开着就是关面板，不跳页）
    if (!open && badge.count > 0) setAssistantTab('reports')
    toggle('assistant', 'user')
    setJump(true)
    window.clearTimeout(jumpTimer.current)
    jumpTimer.current = window.setTimeout(() => setJump(false), JUMP_MS)
  }
  useEffect(() => () => { window.clearTimeout(jumpTimer.current); window.clearTimeout(flyTimer.current) }, [])

  const reduceMotion = (): boolean => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  /** 团子与头像之间的位移写成 CSS 变量，动画从 / 往头像飞 */
  const setFlyVars = (el: HTMLElement): void => {
    const avatar = document.querySelector('[data-acct-trigger]')?.getBoundingClientRect()
    if (!avatar) return
    const v = flyVector(el.getBoundingClientRect(), avatar)
    el.style.setProperty('--fly-x', `${v.x}px`)
    el.style.setProperty('--fly-y', `${v.y}px`)
  }
  /** 右键 →「隐藏」：面板开着先收起；团子飞回头像再真正隐藏；第一次隐藏点亮头像上的高亮提示 */
  const hide = (): void => {
    if (open) closeRightPanel('assistant')
    const commit = (): void => { setLeave(false); setDangoHidden(true); startDangoHintIfFirst() }
    const el = btnRef.current
    if (!el || reduceMotion()) { commit(); return }
    setFlyVars(el)
    setLeave(true)
    window.clearTimeout(flyTimer.current)
    flyTimer.current = window.setTimeout(commit, LEAVE_MS)
  }
  // 从「隐藏」回来（头像菜单 →「开启助手」）：飞出 + 弹一下 + 涟漪。启动时记着的显示态不播（takeDangoReveal 只在用户点开启时置位）
  useLayoutEffect(() => {
    if (hidden || !takeDangoReveal()) return
    const el = btnRef.current
    if (!el || reduceMotion()) return
    setFlyVars(el)
    setAppear(true)
    window.clearTimeout(flyTimer.current)
    flyTimer.current = window.setTimeout(() => setAppear(false), APPEAR_MS)
  }, [hidden])

  // 眨眼：低频一次性。只在窗口可见且聚焦、用户没开减弱动效时才排下一次，回到前台再恢复
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    let timer = 0, off = 0
    const live = (): boolean => document.visibilityState === 'visible' && document.hasFocus() && !reduce?.matches
    const schedule = (): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (live()) { setBlink(true); off = window.setTimeout(() => setBlink(false), BLINK_MS) }
        schedule()
      }, nextBlinkDelayMs())
    }
    schedule()
    return () => { window.clearTimeout(timer); window.clearTimeout(off) }
  }, [])

  if (hidden && !leave) return null

  return (
    <>
    <button
      ref={btnRef}
      type="button"
      className={`asst-dango${open ? ' on' : ''}${disabled ? ' is-disabled' : ' can-act'}${maximized ? ' on-max' : ''}${jump ? ' jump' : ''}${blink ? ' blink' : ''}${appear ? ' appear' : ''}${leave ? ' leave' : ''}`}
      data-rp-region
      data-tip={disabled ? tr('assistant.unavailable') : tr('assistant.btnTip')}
      aria-label={badge.count > 0 ? `${tr('assistant.title')} · ${tr('assistant.reports.badgeAria', { count: badge.count })}` : tr('assistant.title')}
      aria-expanded={open}
      aria-disabled={disabled}
      tabIndex={maximized ? -1 : 0}
      onClick={onClick}
      onContextMenu={(e) => { e.preventDefault(); if (!leave) setMenuAt({ x: e.clientX, y: e.clientY }) }}
    >
      <span className="asst-dango-ripple" aria-hidden="true" />
      <span className="asst-dango-ripple r2" aria-hidden="true" />
      <span className="asst-dango-shadow" aria-hidden="true" />
      {badge.count > 0 && <span className={`asst-dango-badge${badge.failed ? ' is-warn' : ''}`} data-testid="asst-dango-badge" aria-hidden="true">{badgeText(badge.count)}</span>}
      {/* 四张静帧不带状态时钟；沿用原有 CSS 淡入、跳跃以及表情优先级。 */}
      <span className="asst-dango-body" aria-hidden="true">
        <DangoFrameArt className="asst-dango-face is-idle" state="idle" size={72} />
        <DangoFrameArt className="asst-dango-face is-happy" state="done" size={72} />
        <DangoFrameArt className="asst-dango-face is-joy" state="done" size={72} joy />
        <DangoFrameArt className="asst-dango-face is-sleep" state="bg" size={72} />
      </span>
    </button>
    {menuAt && <CanvasContextMenu x={menuAt.x} y={menuAt.y} upward onClose={() => setMenuAt(null)}
      items={[{ label: tr('assistant.dango.menuHide'), desc: tr('assistant.dango.menuHideDesc'), onClick: hide }]} />}
    </>
  )
}
