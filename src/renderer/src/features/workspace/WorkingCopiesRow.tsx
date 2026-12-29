import { useState } from 'react'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { collectLeaves } from '../../layout'
import { HelpTip } from '../../ui/HelpTip'
import { Switch } from '../../ui/Switch'
import { useRequest } from '../../ui/effects'
import type { KeepWhy, ReclaimRow } from '../../../../shared/worktreeReclaim'
import { SettingFold } from './SettingFold'
import { fmtAgo } from './runtimeView'

const QUIET: readonly (KeepWhy | null)[] = ['inUse', 'open', 'recent']
const WHY = {
  locked: 'settings.reclaim.why.locked', unmerged: 'settings.reclaim.why.unmerged', dirty: 'settings.reclaim.why.dirty',
  private: 'settings.reclaim.why.private', unknown: 'settings.reclaim.why.unknown'
} as const
const whyKey = (w: KeepWhy | null) => (w && w in WHY ? WHY[w as keyof typeof WHY] : 'settings.reclaim.why.ready')
const nameOf = (r: ReclaimRow): string => r.rel.slice(r.rel.lastIndexOf('/') + 1)

/** 画布上用着这份副本的那段对话 */
function chatOf(r: ReclaimRow): { frameId: string; nodeId: string } | null {
  const s = useStore.getState()
  const leaf = s.tabs.flatMap((t) => collectLeaves(t.root)).find((l) => l.pane.kind === 'agent' && l.pane.worktree?.relPath === r.rel && l.pane.worktree.branch === r.branch)
  const f = leaf && s.canvas.frames.find((x) => x.nodes.some((n) => n.leafId === leaf.id))
  const n = f?.nodes.find((x) => x.leafId === leaf!.id)
  return f && n ? { frameId: f.id, nodeId: n.id } : null
}
function openChat(at: { frameId: string; nodeId: string }): void {
  window.dispatchEvent(new CustomEvent('eas:close-settings'))
  const s = useStore.getState()
  if (s.viewMode !== 'canvas') s.setViewMode('canvas')
  s.ensureSpaceForFrame(at.frameId)
  useStore.getState().setCanvasSel(['n:' + at.frameId + ':' + at.nodeId])
  useStore.getState().focusCanvasNode(at.frameId, at.nodeId)
}

export function WorkingCopiesRow(): JSX.Element {
  const tr = useT()
  const requestConfirm = useStore((s) => s.requestConfirm)
  // 「多久前检查过」按读到的那一刻算，渲染时不看表
  const read = useRequest('reclaim', async () => { const s = await window.api.reclaim.state(); return { ...s, ago: s.lastRunAt === null ? null : Math.max(0, Date.now() - s.lastRunAt) } })
  const st = read.data
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const act = (p: Promise<unknown>): Promise<void> => p.then(() => read.reload(), () => setNote(tr('settings.reclaim.failed')))

  const ask = new Map<string, ReclaimRow[]>()
  for (const r of st?.kept ?? []) if (r.why === 'ask') ask.set(r.projectId, [...(ask.get(r.projectId) ?? []), r])
  const rows = (st?.kept ?? []).filter((r) => r.why !== 'ask' && !QUIET.includes(r.why))
  const quiet = (st?.kept ?? []).filter((r) => QUIET.includes(r.why)).length
  const status = !st ? '' : st.running ? tr('settings.reclaim.running')
    : !st.enabled ? tr('settings.reclaim.off')
    : st.ago === null ? tr('settings.reclaim.never')
    : tr('settings.reclaim.status', { ago: fmtAgo(st.ago), n: st.removedTotal })

  const names = (list: string[]): string => list.slice(0, 6).join('\n') + (list.length > 6 ? '\n' + tr('settings.reclaim.andMore', { n: list.length - 6 }) : '')
  const approve = (id: string, list: ReclaimRow[]): void => requestConfirm({
    message: tr('settings.reclaim.askConfirm', { project: list[0].projectName, n: list.length, list: names(list.map(nameOf)) }),
    confirmLabel: tr('settings.reclaim.askOk'),
    danger: true,
    onConfirm: () => { setNote(''); setBusy(id); void act(window.api.reclaim.approve(id)).finally(() => setBusy('')) }
  })
  const discard = async (r: ReclaimRow): Promise<void> => {
    setNote('')
    const loss = await window.api.reclaim.loss(r.path).catch(() => null)
    if (!loss) return setNote(tr('settings.reclaim.cantRead', { name: nameOf(r) }))
    requestConfirm({
      message: loss.files.length ? tr('settings.reclaim.discardLoss', { name: nameOf(r), n: loss.files.length, list: names(loss.files) }) : tr('settings.reclaim.discardClean', { name: nameOf(r) }),
      confirmLabel: tr('settings.reclaim.discard'),
      danger: true,
      onConfirm: () => {
        setBusy(r.path)
        void window.api.reclaim.discard(r.path, loss.token).catch(() => 'failed' as const)
          .then((got) => { if (got !== 'ok') setNote(tr(`settings.reclaim.discard.${got}`, { name: nameOf(r) })); read.reload() })
          .finally(() => setBusy(''))
      }
    })
  }

  const total = rows.length + [...ask.values()].reduce((n, l) => n + l.length, 0)
  return (
    <>
      <div className="rs-modebar">
        <label><span>{tr('settings.reclaim.label')}<HelpTip text={tr('settings.reclaim.help')} label={tr('settings.reclaim.label')} /></span>
          <Switch size="sm" data-setting="working-copy-reclaim" aria-label={tr('settings.reclaim.label')} checked={st?.enabled ?? false} disabled={!st} onChange={(e) => { setNote(''); void act(window.api.reclaim.setEnabled(e.currentTarget.checked)) }} /></label>
        <span className="rs-dim">{status}</span>
      </div>
      {(note || read.error !== undefined) && <p className="rs-tier-note" role="status">{note || tr('settings.reclaim.failed')}</p>}
      {total > 0 && (
        <div className="rs-copies">
          <SettingFold label={tr('settings.reclaim.kept', { n: total })} summary={quiet ? tr('settings.reclaim.quiet', { n: quiet }) : undefined} bare>
            <div className="rs-list rs-copies-list">
              {[...ask].map(([id, list]) => (
                <div className="rs-row" key={id}>
                  <div className="rs-row-main">
                    <div className="rs-row-name"><span>{list[0].projectName}</span></div>
                    <div className="rs-row-meta">{tr('settings.reclaim.askRow', { n: list.length })}</div>
                  </div>
                  <button type="button" className="cset-btn ui-btn" disabled={busy !== ''} onClick={() => approve(id, list)}>{tr('settings.reclaim.askOk')}</button>
                </div>
              ))}
              {rows.map((r) => {
                const chat = chatOf(r)
                return (
                  <div className="rs-row" key={r.path}>
                    <div className="rs-row-main">
                      <div className="rs-row-name"><span title={r.branch}>{nameOf(r)}</span><span className="rs-pill">{r.projectName}</span></div>
                      <div className="rs-row-meta" title={r.files?.join('\n')}>{tr(whyKey(r.why))}</div>
                    </div>
                    {chat
                      ? <button type="button" className="cset-btn ui-btn" onClick={() => openChat(chat)}>{tr('settings.reclaim.openChat')}</button>
                      : <button type="button" className="cset-btn ui-btn" onClick={() => void window.api.fs.openPath(r.path)}>{tr('settings.reclaim.openFolder')}</button>}
                    {r.why !== 'locked' && <button type="button" className="cset-btn ui-btn" disabled={busy !== ''} onClick={() => void discard(r)}>{tr('settings.reclaim.discard')}</button>}
                  </div>
                )
              })}
            </div>
          </SettingFold>
        </div>
      )}
    </>
  )
}
