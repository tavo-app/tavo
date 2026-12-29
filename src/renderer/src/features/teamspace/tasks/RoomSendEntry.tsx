import { useSyncExternalStore } from 'react'
import type { HostTaskSelection } from '../../../../../shared/roomSend.ts'
import { useT } from '../../../i18n.ts'
import { useStore } from '../../../store'
import { collectLeaves } from '../../../layout.ts'
import { handoffScopes } from './handoffScope.ts'
import { bindingsOfLeaf } from './handoffBindings.ts'
import { roomSendController } from './roomSendController.ts'

/** Separate human entry. Neither old handoff/import nor draft actions call this. */
export function RoomSendEntry({ leafId, spaceId, taskId, selection }: { leafId?: string; spaceId: string; taskId: string; selection: HostTaskSelection }): JSX.Element | null {
  const t = useT()
  const tabs = useStore(s => s.tabs)
  const frames = useStore(s => s.canvas.frames)
  useSyncExternalStore(handoffScopes.subscribe, handoffScopes.revision)
  const active = useSyncExternalStore(roomSendController.subscribe, roomSendController.snapshot)
  const targets = tabs.flatMap(tab => collectLeaves(tab.root)).filter(leaf => (!leafId || leaf.id === leafId) && leaf.pane.kind === 'agent' && !leaf.pane.owner).flatMap(leaf => {
    const binding = bindingsOfLeaf(leaf.id, frames).find(b => b.spaceId === spaceId && b.taskId === taskId && handoffScopes.selected(leaf.id) === `${b.kind}\n${b.spaceId}\n${b.taskId}`)
    return binding ? [{ agentLeafId: leaf.id, ...(binding.binding.nodeId ? { agentNodeId: binding.binding.nodeId } : {}) }] : []
  })
  if (!targets.length) return null
  return <div className="tk-send-entry">
    <span className="ts-dlg-msg">{t('teamTasks.send.prepare')}</span>
    {targets.map(pane => <button key={pane.agentLeafId} type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={!!active || selection.kind === 'comments' && (selection.commentIds?.length ?? 0) > 10} data-room-send-entry={selection.kind} title={t('teamTasks.send.prepare')}
      onClick={() => { void roomSendController.open(pane, selection) }}>{t('teamTasks.send.entry')} · {t(`teamTasks.send.source.${selection.kind}`)}{targets.length > 1 ? ` · ${pane.agentLeafId}` : ''}</button>)}
  </div>
}
