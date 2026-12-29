// 项目协作预算的芯片（协作面板 P3 T34）：看板里每一批的抬头与对话右侧「协作」页都有（BatchTools）。
// 没设 = 不限，芯片不常驻（入口在旁边的「⋯」里，信息分级 L2）；设了显示「预算 $X · 已用 N%」，80% 起黄、到顶红。点开就地改，空 = 不限。
// 到 80% 与用完各提醒一次（TeamBudgetWatcher 里做），**不会自动停**任何东西 —— 提示里写明。

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { fmtCost } from '../../../../shared/teamCost'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { isCommitEnter, isImeComposing } from '../../ui/imeEnter'
import { parseBudgetInput, type BudgetLevel } from './teamBudget'
import { topFrameOf } from '../canvas/teamMode'

export function TeamBudgetChip({ frameId, cap, pct, level, editSignal, returnFocusTo, quiet }: {
  frameId: string
  cap?: number
  pct?: number
  level: BudgetLevel
  /** 「⋯」菜单里点了「设 / 改协作预算」：每次变化打开输入框 */
  editSignal?: number
  /** 没设预算时没有芯片：收起输入框以后焦点还给它（「⋯」） */
  returnFocusTo?: RefObject<HTMLElement>
  /** 没到 80% 就不露芯片（数字在「⋯」里） */
  quiet?: boolean
}): JSX.Element | null {
  const tr = useT()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(cap !== undefined ? String(cap) : '')
  useEffect(() => {
    if (!editSignal) return
    setDraft(cap !== undefined ? String(cap) : '')
    setEditing(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editSignal])
  // 收起输入框（保存 / 回车 / Esc）以后焦点落回芯片。掉到 body 上的话，工作栏以为焦点已经不在它里面，下一下 Esc 就被画布拿去退出最大化了。
  // 刚清空预算时芯片还画着，等记完账就没了，所以直接落到「⋯」上
  const chip = useRef<HTMLButtonElement>(null)
  const chipGoing = useRef(false)
  const wasEditing = useRef(false)
  useLayoutEffect(() => {
    if (wasEditing.current && !editing && document.activeElement === document.body) ((chipGoing.current ? null : chip.current) ?? returnFocusTo?.current)?.focus({ preventScroll: true })
    wasEditing.current = editing
  }, [editing, returnFocusTo])
  const fold = (cleared = false): void => {
    chipGoing.current = cleared
    setEditing(false)
  }
  // 设预算那一刻记下当时的累计花费作基数：预算从现在起算（P3 评审 · 不然之前花的也算进来）
  const save = (): void => {
    const usd = parseBudgetInput(draft)
    const frames = useStore.getState().canvas.frames
    const projectId = topFrameOf(frames, frameId)?.projectId
    const path = useStore.getState().projects.find((p) => p.id === projectId)?.path
    void (path && usd !== undefined ? window.api.agentChat.teamSpendTotal(path) : Promise.resolve(0))
      .catch(() => 0)
      .then((base) => useStore.getState().setTeamBudget(frameId, usd, base))
    // 「协作」页里没到 80% 就不露芯片：记完账它多半也没了，同样落到「⋯」上
    fold(usd === undefined || !!quiet)
  }
  if (editing) {
    return (
      <span className="tm-budget-edit" onClick={(e) => e.stopPropagation()}>
        <input
          className="ui-input"
          data-testid="tm-budget-input"
          inputMode="decimal"
          autoFocus
          data-esc-local
          value={draft}
          placeholder={tr('teamUi.budget.ph')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // 这一下回车要吃掉：收起时焦点当场移走，不吃掉的话它会接着点中刚接过焦点的芯片 / 「⋯」，输入框又开了、里面是旧值
            if (isCommitEnter(e)) {
              e.preventDefault()
              return save()
            }
            if (e.key !== 'Escape' || isImeComposing(e)) return
            // 只收起这个输入框：外面的弹窗 / 工作栏靠 data-esc-local 让出这一下
            e.preventDefault()
            e.stopPropagation()
            fold()
          }}
        />
        <button className="ui-btn ui-btn--sm ui-btn--primary" data-testid="tm-budget-save" onClick={save}>{tr('teamUi.budget.save')}</button>
      </span>
    )
  }
  if (cap === undefined || (quiet && level === 'ok')) return null
  const label = tr('teamUi.budget.chip', { cap: fmtCost(cap), pct: pct ?? 0 })
  const tone = level === 'over' ? ' ui-chip--danger' : level === 'warn' ? ' ui-chip--warn' : ''
  return (
    <button
      ref={chip}
      type="button"
      className={`ui-chip ui-chip--status${tone} tm-budget`}
      data-testid="tm-budget"
      data-level={level}
      data-tip={tr('teamUi.budget.hint')}
      onClick={(e) => { e.stopPropagation(); setDraft(cap !== undefined ? String(cap) : ''); setEditing(true) }}
    >
      {label}
    </button>
  )
}
