// 同一段对话中途换 agent · 三块界面：底栏的 agent 标识（可点）、输入框上方「下一条由谁接手」、消息流里的分隔线。
import { useState } from 'react'
import type { CliInfo } from '../../../../shared/agentChat.ts'
import type { HandoffDivider } from '../../../../shared/agentRuns.ts'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import { useT } from '../../i18n.ts'
import { CanvasContextMenu, menuBelow, type CanvasMenuItem, type MenuPoint } from '../../ui/CanvasContextMenu'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { ChevronDownIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { OutputPreviewDialog } from './OutputPreviewDialog'
import type { SwitchEffect } from './agentSwitchModel.ts'

/** 底栏当前这家。items 空 = 这段对话不开放换，和以前一样只是一行字 */
export function AgentSwitchChip({ cli, items, onOpen, onClose, disabled }: {
  cli: Pick<CliInfo, 'id' | 'displayName' | 'bundled'>
  items: CanvasMenuItem[] | null
  onOpen?: () => void
  onClose?: () => void
  disabled?: boolean
}): JSX.Element {
  const tr = useT()
  const [at, setAt] = useState<MenuPoint | null>(null)
  const inner = <><CliBrandIcon cliId={cli.id} bundled={cli.bundled} /><span>{cli.displayName}</span></>
  if (!items) return <span className="ac-session-cli" aria-label={tr('chat.tb.curCliAria', { name: cli.displayName })} data-tip={tr('chat.tb.curCliTip', { name: cli.displayName })}>{inner}</span>
  return <>
    <button type="button" className="ac-session-cli is-button" data-testid="agent-switch" aria-haspopup="menu" aria-expanded={!!at} disabled={disabled}
      aria-label={tr('chat.switch.chipAria', { name: cli.displayName })} data-tip={at ? undefined : tr('chat.switch.chipTip', { name: cli.displayName })}
      onClick={(e) => { onOpen?.(); setAt(menuBelow(e.currentTarget)) }}>
      {inner}<ChevronDownIcon size={10} />
    </button>
    {at && <CanvasContextMenu {...at} role="menu" ariaLabel={tr('chat.switch.menuAria')} items={items} onClose={() => { setAt(null); onClose?.() }} />}
  </>
}

export interface SwitchNotice { cli: Pick<CliInfo, 'id' | 'displayName' | 'bundled'>; effect: SwitchEffect }
/** 选好了、还没发：说清谁接手、权限实际怎样、什么会发过去。收起时留着最后一份内容，高度滑回去 */
export function AgentSwitchBar({ id, next, busy, onCancel }: { id: string; next: SwitchNotice | null; busy: boolean; onCancel: () => void }): JSX.Element {
  const tr = useT()
  const [kept, setKept] = useState(next)
  if (next && (next.cli.id !== kept?.cli.id || next.effect !== kept.effect)) setKept(next)
  const n = next ?? kept
  return <MotionDisclosure open={!!next} id={id} className="ac-switch-reveal">
    {n && <div className="ac-continue-bar" role="status" data-testid="agent-switch-bar">
      <span className="ac-switch-text">
        <b><CliBrandIcon cliId={n.cli.id} bundled={n.cli.bundled} />{tr(busy ? 'chat.switch.going' : 'chat.switch.next', { name: n.cli.displayName })}</b>
        <span>{tr(`chat.switch.effect.${n.effect}`)}{n.effect === 'readonly' ? '' : ` ${tr('chat.switch.sent')}`}</span>
      </span>
      {!busy && <span className="ac-continue-actions">
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={onCancel}>{tr('chat.switch.cancel')}</button>
      </span>}
    </div>}
  </MotionDisclosure>
}

/** 「从这里起由 Codex 接手」。由存档的接手记录推出来；点开看交过去的对话记录 */
export function HandoffDividerLine({ d, leafId, record }: { d: HandoffDivider; leafId: string; record: () => Promise<string | null> }): JSX.Element {
  const tr = useT()
  const [open, setOpen] = useState<string | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle')
  const show = (): void => {
    if (state === 'loading') return
    setState('loading')
    void record().catch(() => null).then((p) => { setOpen(p); setState(p ? 'idle' : 'failed') })
  }
  return <div className="ac-compact" role="separator" data-testid="agent-handoff" data-to={d.to}>
    <span className="ac-compact-line" />
    <span className="ac-compact-txt">
      <span className="ac-handoff-title"><CliBrandIcon cliId={d.to} />{tr('chat.switch.divider', { from: agentDisplayName(d.from), to: agentDisplayName(d.to) })}</span>
      <button type="button" className="ac-handoff-open" aria-busy={state === 'loading'} onClick={show}>{tr(state === 'failed' ? 'chat.switch.recordFail' : 'chat.switch.record')}</button>
    </span>
    <span className="ac-compact-line" />
    {open && <OutputPreviewDialog output={{ path: open, title: tr('chat.switch.recordTitle'), kind: 'file', at: 0 }} leafId={leafId} onClose={() => setOpen(null)} />}
  </div>
}
