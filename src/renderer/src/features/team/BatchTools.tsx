// 一批人的随手工具：花了多少、协作预算、「⋯」（设预算 / 全部叫停，看板里多出模板两项）。
// 看板每一批的抬头与对话右侧「协作」页共用这一份：叫停停到谁、确认怎么说、估算怎么标，两处必须一样。
// 「全部叫停」不能省：关掉成员的对话不会停它的进程，得有地方一次停下来（03 号红线）。
import { useState } from 'react'
import { fmtCost, fmtTokens } from '../../../../shared/teamCost'
import { priceTableStale } from '../../../../shared/modelPrice'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import type { CanvasMenuItem, MenuPoint } from '../../ui/CanvasContextMenu'
import { MoreIcon } from '../../ui/Icons'
import { Menu, useMenuTrigger } from '../../ui/Menu'
import { RollingNumber } from '../../ui/motion/RollingNumber'
import type { BudgetLevel } from './teamBudget'
import { TeamBudgetChip } from './TeamBudgetChip'
import { stopBatch, stoppable } from './teamStop'
import { batchStats, type TeamBatch } from './teamTreeModel'

/** 项目协作预算（P3）。`cap` 没有 = 没设，不限 */
export interface TeamBudgetView { frameId: string; cap?: number; pct?: number; level: BudgetLevel }

const MENU_W = 220

export function BatchTools({ batch, cwd, now, budget, extra = [], overDialog, compact }: {
  batch: TeamBatch
  /** 项目路径：叫停时把还没开工的也作废 */
  cwd: string
  now: number
  /** 给了才能看、能设预算（只给最新一批） */
  budget?: TeamBudgetView
  /** 「⋯」里排在「设预算」后面的几项 */
  extra?: CanvasMenuItem[]
  /** 开在看板弹窗里：菜单要压在弹窗上面 */
  overDialog?: boolean
  /** 「协作」页里地方小：花费与没超的预算收进「⋯」，外面只剩一颗钮 */
  compact?: boolean
}): JSX.Element {
  const tr = useT()
  const s = batchStats(batch, now)
  const toStop = stoppable(batch)
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  const more = useMenuTrigger(menu !== null)
  const [budgetEdit, setBudgetEdit] = useState(0)
  const cost = s.costUsd === undefined ? null : s.estimated ? tr('teamUi.cost.estimated', { cost: fmtCost(s.costUsd) }) : fmtCost(s.costUsd)
  const items: CanvasMenuItem[] = [
    ...(compact && cost ? [{ label: tr('teamUi.cost.spent', { cost, tokens: fmtTokens(s.tokens) }), group: true, testId: 'tm-menu-cost', onClick: () => {} }] : []),
    ...(budget ? [{ label: tr(budget.cap === undefined ? 'teamUi.budget.set' : 'teamUi.budget.edit'), desc: compact && budget.cap !== undefined ? tr('teamUi.budget.chip', { cap: fmtCost(budget.cap), pct: budget.pct ?? 0 }) : tr('teamUi.budget.menuDesc'), testId: 'tm-menu-budget', onClick: () => setBudgetEdit((n) => n + 1) }] : []),
    ...extra
  ]
  // 破坏性操作放最下面、红字，点了还要再确认。只停这一批的成员，不碰用户自己的对话
  if (toStop > 0) {
    if (items.length) items.push({ label: '', sep: true, onClick: () => {} })
    items.push({
      label: tr('teamUi.panel.stopAll', { n: toStop }),
      danger: true,
      testId: 'tm-menu-stopall',
      onClick: () => useStore.getState().requestConfirm({
        message: tr('teamUi.panel.stopAllConfirm', { n: toStop }),
        confirmLabel: tr('teamUi.panel.stopAllConfirmLabel'),
        onConfirm: () => void stopBatch(batch, cwd)
      })
    })
  }
  const costTip = [`${fmtTokens(s.tokens)} tok`, s.estimated && priceTableStale(now) ? tr('teamUi.cost.stale') : ''].filter(Boolean).join(' · ')
  return (
    <>
      {!compact && cost && (
        <b className="tm-cost" data-testid="tm-cost" data-tip={costTip} tabIndex={0}>
          <RollingNumber text={cost} />
        </b>
      )}
      {budget && <TeamBudgetChip {...budget} quiet={compact} editSignal={budgetEdit} returnFocusTo={more.ref} />}
      {items.length > 0 && (
        <button
          ref={more.ref}
          {...more.props}
          type="button"
          className="tm-more ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost"
          data-testid="tm-more"
          aria-label={tr('teamUi.tree.more')}
          data-tip={menu ? undefined : tr('teamUi.tree.more')}
          onClick={(e) => setMenu(more.intent(e) === 'close' ? null : { ...more.pointOf(e.currentTarget), x: e.currentTarget.getBoundingClientRect().right - MENU_W })}
        >
          <MoreIcon size={14} />
        </button>
      )}
      {menu && <Menu {...menu} items={items} ariaLabel={tr('teamUi.tree.more')} returnFocusTo={more.ref} portalAttrs={overDialog ? { 'data-over-dialog': '' } : undefined} onClose={() => setMenu(null)} />}
    </>
  )
}
