// src/renderer/src/features/spaces/managerParts.tsx
// 管理页的三块内容：项目表（含未分配）、空间设置、整理视图。
import { useMemo, useState } from 'react'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { spaceName } from '../../store/spacesSlice'
import { snapshotPositions, frameIdsOfProjects } from '../../store/spaces/spaceOps.ts'
import {
  SPACE_COLORS, isDanglingSpaceId, isTeamSpace, orphanFrameIds, resolveSpaceId, spaceContents, spaceOfProject, suggestByFolder, type SpaceView
} from '../../../../shared/spaces.ts'
import { StatusIcon } from '../status/StatusIcon'
import { useSpaceTally, useStatusRows } from './StatusCapsule'
import { switchSpaceConfirmed } from '../plugins/panelBusyConfirm'
import { useRoomStatusSnapshot } from '../teamspace/roomStatusStore.ts'
import { teamViewOf } from '../teamspace/teamViewModel.ts'
import { placeholderTeamView } from '../teamspace/teamSpaceOps.ts'
import { errorInfo } from '../teamspace/teamPopoverModel.ts'
import { AvatarStack } from '../teamspace/TeamStack'
import { TaskExportRow } from '../teamspace/tasks/TaskExportRow.tsx'

const DRAG_MIME = 'application/x-eas-projects'

export function ProjectTable({ scope }: { scope: { kind: 'space'; id: string } | { kind: 'unassigned' } }): JSX.Element {
  const tr = useT()
  const projects = useStore((s) => s.projects)
  const spaces = useStore((s) => s.spaces)
  const frames = useStore((s) => s.canvas.frames)
  const rows = useStatusRows()
  const tally = useSpaceTally()
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const list = scope.kind === 'space'
    ? projects.filter((p) => spaceOfProject(p, spaces) === scope.id)
    : projects.filter((p) => isDanglingSpaceId(p.spaceId, spaces))
  const orphans = scope.kind === 'unassigned' ? orphanFrameIds(frames, projects).map((id) => frames.find((f) => f.id === id)!) : []
  const targets = spaces.filter((s) => scope.kind !== 'space' || s.id !== scope.id)
  const t = scope.kind === 'space' ? tally.get(scope.id) : undefined
  const stateOf = (pid: string) => rows.find((r) => r.kind !== 'team-approval' && r.projectId === pid)?.state ?? null
  const move = (ids: string[], to: string): void => { if (to) { void useStore.getState().moveProjectsToSpace(ids, to); setChecked(new Set()) } }

  return (
    <div>
      {scope.kind === 'space' && (
        <div className="sp-stats">
          <div className="sp-stat"><b>{list.length}</b><span>{tr('spaces.mgr.statProjects')}</span></div>
          <div className="sp-stat"><b>{t?.running ?? 0}</b><span>{tr('spaces.mgr.statRunning')}</span></div>
          <div className="sp-stat"><b className="warn">{t?.approval ?? 0}</b><span>{tr('spaces.mgr.statWaiting')}</span></div>
          <div className="sp-stat"><b className="ok">{t?.done ?? 0}</b><span>{tr('spaces.mgr.statDone')}</span></div>
        </div>
      )}
      {scope.kind === 'unassigned' && <p className="sp-mgr-note">{tr('spaces.mgr.unassignedHint')}</p>}
      <div className="sp-bulk">
        {checked.size ? (
          <>
            {tr('spaces.mgr.bulkSelected', { n: checked.size })}
            <select value="" onChange={(e) => move([...checked], e.target.value)}>
              <option value="">{tr('spaces.mgr.pickSpace')}</option>
              {targets.map((s) => <option key={s.id} value={s.id}>{spaceName(s)}</option>)}
            </select>
          </>
        ) : <span className="sp-mgr-note">{tr('spaces.mgr.bulkHint')}</span>}
      </div>
      <table className="sp-table">
        <thead>
          <tr>
            <th><input type="checkbox" checked={!!list.length && list.every((p) => checked.has(p.id))}
              onChange={(e) => setChecked(e.target.checked ? new Set(list.map((p) => p.id)) : new Set())} /></th>
            <th>{tr('spaces.mgr.colName')}</th><th>{tr('spaces.mgr.colPath')}</th><th>{tr('spaces.mgr.colCanvas')}</th><th>{tr('spaces.mgr.colStatus')}</th><th />
          </tr>
        </thead>
        <tbody>
          {list.map((p) => {
            const st = stateOf(p.id)
            return (
              <tr key={p.id} className={checked.has(p.id) ? 'sel' : ''} draggable
                onDragStart={(e) => e.dataTransfer.setData(DRAG_MIME, JSON.stringify(checked.has(p.id) ? [...checked] : [p.id]))}>
                <td><input type="checkbox" checked={checked.has(p.id)} onChange={(e) => setChecked((c) => { const n = new Set(c); if (e.target.checked) n.add(p.id); else n.delete(p.id); return n })} /></td>
                <td className="sp-td-name">{p.name}</td>
                <td className="sp-td-dim">{p.path}</td>
                <td>{frames.some((f) => !f.parentId && f.projectId === p.id) ? tr('spaces.mgr.hasFrame') : <span className="sp-td-dim">{tr('spaces.mgr.noFrame')}</span>}</td>
                <td>{st ? <StatusIcon state={st} size={12} /> : <span className="sp-td-dim">—</span>}</td>
                <td>
                  <select value="" onChange={(e) => move([p.id], e.target.value)}>
                    <option value="">{tr('spaces.mgr.moveTo')}</option>
                    {targets.map((s) => <option key={s.id} value={s.id}>{spaceName(s)}</option>)}
                  </select>
                </td>
              </tr>
            )
          })}
          {orphans.map((f) => (
            <tr key={f.id}>
              <td />
              <td className="sp-td-name">{tr('spaces.mgr.frameRow', { name: f.name })}</td>
              <td className="sp-td-dim">—</td>
              <td>{tr('spaces.mgr.hasFrame')}</td>
              <td />
              <td>
                <select value="" onChange={(e) => { if (e.target.value) void useStore.getState().moveFrameToSpace(f.id, e.target.value) }}>
                  <option value="">{tr('spaces.mgr.moveTo')}</option>
                  {spaces.map((s) => <option key={s.id} value={s.id}>{spaceName(s)}</option>)}
                </select>
              </td>
            </tr>
          ))}
          {!list.length && !orphans.length && (
            <tr><td colSpan={6} className="sp-td-dim sp-td-empty">{tr('spaces.mgr.emptyProjects')}</td></tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

export function SpaceSettings({ id }: { id: string }): JSX.Element {
  const tr = useT()
  const space = useStore((s) => s.spaces.find((x) => x.id === id))!
  const spaces = useStore((s) => s.spaces)
  const projects = useStore((s) => s.projects)
  const [confirm, setConfirm] = useState<null | 'delete' | 'merge'>(null)
  const others = spaces.filter((s) => s.id !== id)
  const [picked, setTarget] = useState('')
  const target = others.some((s) => s.id === picked) ? picked : (others[0]?.id ?? '')
  const frames = useStore((s) => s.canvas.frames)
  const freeNodes = useStore((s) => s.canvas.freeNodes)
  const shapes = useStore((s) => s.canvas.shapes)
  const todos = useStore((s) => s.canvas.todos)
  // 与 deleteSpace 同口径（共用 spaceContents）：项目 / 孤儿 Frame / 自由物件，任一有就必须先选去处。
  // 没写 spaceId 的孤儿与自由物件算第一个空间的
  const c = spaceContents(id, { projects, frames, free: [...freeNodes, ...shapes, ...todos] }, spaces)
  const inside = c.projectIds.length + c.orphanIds.length + c.freeCount
  const update = useStore((s) => s.updateSpace)
  const views: SpaceView[] = ['canvas', 'split', 'board', 'gantt']

  // 团队空间：删除前先关房（房主）/ 退出（参与者），文案随之变；合并不提供（合并 = 删除，团队空间只走「关闭 / 退出并删除」）
  const teamRole = isTeamSpace(space) ? space.team.role : null
  const [busy, setBusy] = useState(false)

  const run = async (): Promise<void> => {
    const name = spaceName(space)
    let roomCode: string | undefined
    setBusy(true)
    let r: 'last' | 'target' | 'room' | null
    try {
      r = await useStore.getState().deleteSpace(id, confirm === 'merge' || inside ? target : null, { onRoomError: (c) => { roomCode = c } })
    } finally { setBusy(false) }
    if (r === 'last') { useStore.getState().showSpaceToast({ text: tr('spaces.err.last'), actions: [] }); return }
    if (r === 'target') { useStore.getState().showSpaceToast({ text: tr('spaces.mgr.moveFirst', { n: inside }), actions: [] }); return }
    // 房间没关掉 / 没退成：空间原样留着，告诉用户为什么
    if (r === 'room') { useStore.getState().showSpaceToast({ text: tr('teamspace.mgr.roomFailed', { reason: tr(errorInfo(roomCode).key) }), actions: [] }); return }
    if (r === null) useStore.getState().showSpaceToast({ text: tr(confirm === 'merge' ? 'spaces.mgr.merged' : 'spaces.mgr.deleted', { name }), actions: [] })
    setConfirm(null)
  }

  return (
    <div>
      <div className="sp-field">
        <div><div>{tr('spaces.mgr.color')}</div><div className="sp-field-d">{tr('spaces.mgr.colorHint')}</div></div>
        <div className="sp-swatches">
          {SPACE_COLORS.map((c) => (
            <button key={c} aria-label={c} className={`sp-swatch-btn${space.color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => void update(id, { color: c })} />
          ))}
        </div>
      </div>
      <div className="sp-field">
        <div><div>{tr('spaces.mgr.defaultView')}</div><div className="sp-field-d">{tr('spaces.mgr.defaultViewHint')}</div></div>
        <select value={space.defaultView ?? ''} onChange={(e) => void update(id, { defaultView: (e.target.value || null) as SpaceView | null })}>
          <option value="">{tr('spaces.mgr.keepView')}</option>
          {views.map((v) => <option key={v} value={v}>{tr(`spaces.mgr.view.${v}` as const)}</option>)}
        </select>
      </div>
      {teamRole && <TeamSummary spaceId={id} />}
      <div className="sp-field off">
        <div><div>{tr('spaces.mgr.hibernate')}</div><div className="sp-field-d">{tr('spaces.mgr.hibernateHint')}</div></div>
        <select disabled><option>{tr('spaces.mgr.off')}</option></select>
      </div>
      <div className="sp-field off">
        <div><div>{tr('spaces.mgr.lazyStart')}</div><div className="sp-field-d">{tr('spaces.mgr.lazyStartHint')}</div></div>
        <select disabled><option>{tr('spaces.mgr.off')}</option></select>
      </div>
      <div className="sp-danger">
        <div className="sp-danger-h">{tr('spaces.mgr.danger')}</div>
        <div className="sp-danger-acts">
          <button className="ui-btn" disabled={spaces.length <= 1} data-space-action="delete" onClick={() => setConfirm('delete')}>
            {teamRole === 'host' ? tr('teamspace.mgr.closeDelete') : teamRole === 'peer' ? tr('teamspace.mgr.leaveDelete') : tr('spaces.mgr.delete')}
          </button>
          {!teamRole && <button className="ui-btn" disabled={!others.length} onClick={() => setConfirm('merge')}>{tr('spaces.mgr.merge')}</button>}
        </div>
        <div className="sp-field-d">{spaces.length <= 1 ? tr('spaces.err.last') : tr('spaces.mgr.dangerHint')}</div>
        {confirm && (
          <div className="sp-confirm">
            <div className="sp-confirm-t">
              {confirm === 'merge'
                ? tr('spaces.mgr.mergeTitle', { name: spaceName(space) })
                : tr(teamRole === 'host' ? 'teamspace.mgr.closeDeleteTitle' : teamRole === 'peer' ? 'teamspace.mgr.leaveDeleteTitle' : 'spaces.mgr.deleteTitle', { name: spaceName(space) })}
            </div>
            {teamRole && confirm === 'delete' && <div className="sp-field-d">{tr(teamRole === 'host' ? 'teamspace.mgr.closeDeleteMsg' : 'teamspace.mgr.leaveDeleteMsg')}</div>}
            {confirm === 'delete' && <TaskExportRow spaceId={space.id} isHost={teamRole === 'host'} />}
            <div className="sp-field-d">{inside ? tr('spaces.mgr.moveFirst', { n: inside }) : tr('spaces.mgr.emptySpace')}</div>
            {(inside > 0 || confirm === 'merge') && (
              <select value={target} onChange={(e) => setTarget(e.target.value)}>
                {others.map((s) => <option key={s.id} value={s.id}>{spaceName(s)}</option>)}
              </select>
            )}
            <div className="sp-confirm-acts">
              <button className="ui-btn" disabled={busy} onClick={() => setConfirm(null)}>{tr('spaces.mgr.cancel')}</button>
              <button className="danger ui-btn ui-btn--danger" disabled={busy} aria-busy={busy || undefined} data-space-action="confirm-delete" onClick={() => void run()}>
                {confirm === 'merge'
                  ? tr('spaces.mgr.mergeBtn')
                  : tr(teamRole === 'host' ? 'teamspace.mgr.closeDeleteBtn' : teamRole === 'peer' ? 'teamspace.mgr.leaveDeleteBtn' : 'spaces.mgr.deleteBtn')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** 团队空间的摘要卡：头像叠 + 「你是房主 / 参与者 · N 位成员」+ 打开团队面板（切到该空间、关掉管理页、开面板） */
function TeamSummary({ spaceId }: { spaceId: string }): JSX.Element | null {
  const tr = useT()
  const space = useStore((s) => s.spaces.find((x) => x.id === spaceId))
  const st = useRoomStatusSnapshot()
  if (!space || !isTeamSpace(space)) return null
  const selfName = tr('teamspace.self')
  const view = (st ? teamViewOf(space, st, Date.now(), { selfName }) : null) ?? placeholderTeamView(space, selfName)
  const n = view.members.length
  const open = (): void => {
    switchSpaceConfirmed(spaceId, () => {
      const s = useStore.getState()
      s.setActiveSpace(spaceId)
      s.setSpacesManagerOpen(false)
      s.openTeamPopover(spaceId)
    })
  }
  return (
    <div className="ui-card ui-card--compact ts-sum" data-team-summary={spaceId}>
      <AvatarStack view={view} max={4} size="md" />
      <div className="ts-sum-meta">
        <div className="ts-sum-t">{tr('teamspace.mgr.title')}</div>
        <div className="ts-sum-d">{tr(space.team.role === 'host' ? 'teamspace.mgr.hostLine' : 'teamspace.mgr.peerLine', { n })}</div>
      </div>
      <button type="button" className="ui-btn ui-btn--sm" data-team-action="open-panel" onClick={open}>{tr('teamspace.mgr.open')}</button>
    </div>
  )
}

export function OrganizeView(): JSX.Element {
  const tr = useT()
  const projects = useStore((s) => s.projects)
  const spaces = useStore((s) => s.spaces)
  const [over, setOver] = useState<string | null>(null)
  const suggestion = useMemo(() => suggestByFolder(projects), [projects])
  const sep = tr('spaces.mgr.listSep')

  const apply = async (): Promise<void> => {
    const st = useStore.getState()
    const before = new Map(st.projects.map((p) => [p.id, resolveSpaceId(p.spaceId, st.spaces)]))
    // 撤销要把 Frame 坐标原样还回去：搬之前一次记全（建议涉及的所有项目）
    const originals = snapshotPositions(st.canvas.frames, frameIdsOfProjects(st.canvas.frames, suggestion.flatMap((g) => g.projectIds)))
    // 按建议的每一组：已有同名空间就并进去，否则新建；第一组放进第一个空间以免默认空间变空壳
    for (const [i, g] of suggestion.entries()) {
      const cur = useStore.getState()
      let id = cur.spaces.find((s) => s.name === g.name)?.id
      if (!id && i === 0) id = cur.spaces[0].id
      if (!id) id = (await cur.createSpace(g.name)) ?? undefined
      // 重名（如组名与默认空间的显示名相同）：并进显示名相同的现有空间，仍找不到就加后缀新建
      if (!id) id = useStore.getState().spaces.find((s) => spaceName(s) === g.name)?.id
      if (!id) id = (await useStore.getState().createSpace(`${g.name} 2`)) ?? undefined
      if (id) await useStore.getState().moveProjectsToSpace(g.projectIds, id, { toast: false })
    }
    useStore.getState().showSpaceToast({
      text: tr('spaces.mgr.suggested'),
      actions: [{
        label: tr('spaces.toast.undo'),
        run: () => {
          const groups = new Map<string, string[]>()
          for (const [pid, sid] of before) groups.set(sid, [...(groups.get(sid) ?? []), pid])
          for (const [sid, pids] of groups) void useStore.getState().moveProjectsToSpace(pids, sid, { toast: false, place: false, restore: originals })
        }
      }]
    })
  }

  return (
    <div>
      {suggestion.length > 0 && (
        <div className="sp-suggest">
          <span>{tr('spaces.mgr.suggest', { groups: suggestion.map((g) => tr('spaces.mgr.suggestGroup', { name: g.name, n: g.projectIds.length })).join(sep) })}</span>
          <button className="ui-btn" onClick={() => void apply()}>{tr('spaces.mgr.suggestApply')}</button>
        </div>
      )}
      <div className="sp-org">
        {spaces.map((s) => {
          const list = projects.filter((p) => spaceOfProject(p, spaces) === s.id)
          return (
            <div key={s.id} className={`sp-cell${over === s.id ? ' over' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setOver(s.id) }}
              onDragLeave={() => setOver((o) => (o === s.id ? null : o))}
              onDrop={(e) => { e.preventDefault(); setOver(null); const raw = e.dataTransfer.getData(DRAG_MIME); if (raw) void useStore.getState().moveProjectsToSpace(JSON.parse(raw) as string[], s.id) }}>
              <div className="sp-cell-h"><i className="sp-swatch" style={{ background: s.color ?? 'var(--t-3)' }} />{spaceName(s)}<span className="sp-mgr-n">{list.length}</span></div>
              {list.map((p) => (
                <div key={p.id} className="sp-card" draggable onDragStart={(e) => e.dataTransfer.setData(DRAG_MIME, JSON.stringify([p.id]))}>
                  {p.name}
                  <div className="sp-card-sub">{p.path}</div>
                </div>
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}
