import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../../store'
import { useT, useLang } from '../../i18n.ts'
import { spaceName } from '../../store/spacesSlice'
import { GearIcon, PlusIcon, UsersIcon } from '../../ui/Icons'
import { hostTeamSpaceCount, isTeamSpace, spaceOfProject, TEAM_SPACE_HOST_LIMIT, type Space } from '../../../../shared/spaces.ts'
import type { RoomStatus } from '../../../../shared/roomStatus.ts'
import { currentShortcuts, IS_MAC } from '../../shortcutHit'
import { formatKeys } from '../../../../shared/shortcuts.ts'
import { usePopover } from './usePopover'
import { useSpaceTally } from './StatusCapsule'
import './spaces.css'
import { isCommitEnter, isImeComposing } from '../../ui/imeEnter.ts'
import { switchSpaceConfirmed } from '../plugins/panelBusyConfirm'
import { useRoomStatusSnapshot } from '../teamspace/roomStatusStore.ts'
import { teamViewOf, type TeamView } from '../teamspace/teamViewModel.ts'
import { placeholderTeamView } from '../teamspace/teamSpaceOps.ts'
import { errorInfo } from '../teamspace/teamPopoverModel.ts'
import { AvatarStack, TeamStack } from '../teamspace/TeamStack'
import { TeamPopover } from '../teamspace/TeamPopover'
import { JoinTeamDialog } from '../teamspace/JoinTeamDialog'
import '../teamspace/teamspace.css'
import { PopExit } from '../../ui/PopExit'
import { PRODUCT_NAME } from '../../../../shared/brand.ts'
import { TavoWordmark } from '../../ui/TavoWordmark'

/** 团队空间的视图：状态没到 / 暂时找不到房间时给只有自己的占位（头像叠仍可点开面板看提示） */
function viewFor(space: Space, st: RoomStatus | null, now: number, selfName: string): TeamView {
  return (st ? teamViewOf(space, st, now, { selfName }) : null) ?? placeholderTeamView(space, selfName)
}

/** 每 5 秒一拍：待批 120 秒过期后头像叠里的「？」要自己消失 */
function useTick(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), 5000)
    return () => window.clearInterval(id)
  }, [on])
  return now
}

export function SpaceTitle({ capsule }: { capsule?: JSX.Element | null }): JSX.Element {
  const tr = useT()
  const spaces = useStore((s) => s.spaces)
  const activeId = useStore((s) => s.canvas.activeSpaceId)
  const viewMode = useStore((s) => s.viewMode)
  const btnRef = useRef<HTMLButtonElement>(null)
  // 头像叠按钮：面板要贴着它定位，所以按钮真挂上之后才挂面板（新建 / 通知切过来的那一刻按钮还不在）
  const stackRef = useRef<HTMLButtonElement | null>(null)
  const [hasStack, setHasStack] = useState(false)
  const setStack = useCallback((el: HTMLButtonElement | null) => { stackRef.current = el; setHasStack(!!el) }, [])
  const [open, setOpen] = useState(false)
  const [joining, setJoining] = useState(false)
  const single = spaces.length < 2
  const tally = useSpaceTally()
  // 当前空间以外最急的非 running 状态：用户看不见的地方有事等他
  const otherWorst = [...tally].filter(([id, t]) => id !== activeId && t.waitingDot).map(([, t]) => t.waitingDot!)
    .sort((a, b) => (a === 'approval' ? -1 : b === 'approval' ? 1 : 0))[0]
  const active = spaces.find((x) => x.id === activeId) ?? spaces[0]
  const team = isTeamSpace(active)
  const st = useRoomStatusSnapshot()
  const now = useTick(team)
  const view = team ? viewFor(active, st, now, tr('teamspace.self')) : null
  const popFor = useStore((s) => s.teamPopoverFor)
  const popOpen = team && popFor === active.id
  // 面板开给的空间已经不是当前空间（切走了 / 变回普通空间）：把标记清掉，免得切回来时自己弹出
  useEffect(() => {
    if (popFor && !popOpen) useStore.getState().closeTeamPopover()
  }, [popFor, popOpen])

  return (
    <div className="sp-title">
      {viewMode !== 'split' && (
        <button
          ref={btnRef}
          className={`sp-btn${open ? ' on' : ''}${single ? ' quiet' : ''}`}
          // 弹层开着时不显示提示：它会盖在弹层顶上
          data-tip={open ? undefined : single ? tr('spaces.switchTip') : spaceName(active)}
          onClick={() => setOpen((v) => !v)}
        >
          {/* 只有一个空间时这里是产品名：画字标（2026-12-01 定稿），文字照样留着给读屏和验收脚本（它们读 .sp-brand 的 textContent） */}
          {single ? <span className="sp-brand"><TavoWordmark className="sp-brand-mark" /><span className="sp-brand-text">{PRODUCT_NAME}</span></span> : <span className="sp-name">{spaceName(active)}</span>}
          {!single && otherWorst && <i className={`sp-dot ${otherWorst}`} />}
          <svg className="sp-chev" viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M6 9l6 6 6-6" /></svg>
        </button>
      )}
      {team && view && (
        <TeamStack
          view={view}
          btnRef={setStack}
          open={popOpen}
          onClick={() => { const s = useStore.getState(); if (popOpen) s.closeTeamPopover(); else s.openTeamPopover(active.id) }}
        />
      )}
      {capsule}
      {open && createPortal(<PopExit><SpaceList anchor={btnRef} onClose={() => setOpen(false)} onJoin={() => setJoining(true)} /></PopExit>, document.body)}
      {/* anchorRef = 头像叠按钮：在它上面按下不算「点外面」，不会先关再开（闪一下） */}
      {popOpen && hasStack && <TeamPopover spaceId={active.id} anchorRef={stackRef} onClose={() => useStore.getState().closeTeamPopover()} />}
      {joining && <JoinTeamDialog onClose={() => setJoining(false)} />}
    </div>
  )
}

type Kind = 'plain' | 'team'
const KINDS: readonly Kind[] = ['plain', 'team']

/** 团队空间还在内测：选项文字旁、空间列表行名字旁都挂这一个小标签 */
function BetaBadge(): JSX.Element {
  const tr = useT()
  return <span className="ui-chip ui-chip--accent sp-beta">{tr('teamspace.beta')}</span>
}

/** 空间下拉列表。**导出给侧栏复用**（2026-11-18 分屏把空间切换挪到侧栏「项目」标题行）——
 *  两处共用同一份列表：空间条目怎么排、团队空间怎么标、「加入团队…」在哪，只能有一个答案。 */
export function SpaceList({ anchor, onClose, onJoin }: { anchor: React.RefObject<HTMLElement>; onClose: () => void; onJoin: () => void }): JSX.Element {
  const tr = useT()
  const spaces = useStore((s) => s.spaces)
  const projects = useStore((s) => s.projects)
  const activeId = useStore((s) => s.canvas.activeSpaceId)
  const setActiveSpace = useStore((s) => s.setActiveSpace)
  const tally = useSpaceTally()
  const createSpace = useStore((s) => s.createSpace)
  const openManager = useStore((s) => s.setSpacesManagerOpen)
  const [naming, setNaming] = useState<string | null>(null)
  const [kind, setKind] = useState<Kind>('plain')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const atTeamLimit = hostTeamSpaceCount(spaces) >= TEAM_SPACE_HOST_LIMIT
  const st = useRoomStatusSnapshot()
  const selfName = tr('teamspace.self')
  const now = Date.now()
  const { ref: boxRef, style: popStyle } = usePopover(anchor, onClose)
  const lang = useLang()
  // 键位提示走格式化器：Windows 显示 Ctrl+Alt+N，用户改过键也跟着变
  const keyHint = (n: number): string => {
    const def = currentShortcuts().find((d) => d.id === `space.${n}`)
    return def ? formatKeys(def.keys, IS_MAC, lang) : ''
  }
  const countOf = (id: string): number => projects.filter((p) => spaceOfProject(p, spaces) === id).length
  const listRef = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  const syncMore = (): void => {
    const el = listRef.current
    if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 2)
  }
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('.sp-row.cur')?.scrollIntoView({ block: 'nearest' })
    syncMore()
  }, [spaces.length])

  const submit = async (): Promise<void> => {
    if (busy || naming === null) return
    const name = naming
    const nameErr = (): string => (name.trim() ? tr('spaces.err.duplicate') : tr('spaces.err.empty'))
    setBusy(true)
    try {
      if (kind === 'plain') {
        const id = await createSpace(name)
        if (!id) { setErr(nameErr()); return }
        // 新空间已经建好；切过去之前同样先查当前空间有没有报忙的面板（取消 = 留在原空间，新空间照样在）
        switchSpaceConfirmed(id, () => setActiveSpace(id))
        onClose()
        return
      }
      // 团队空间：建空间 + 建房间一步完成；房间建不成（tunnel-off 除外）已在 store 里回滚，错误显示在输入框下
      const r = await useStore.getState().createTeamSpace(name)
      if (!r.ok) { setErr(r.reason === 'name' ? nameErr() : r.reason === 'limit' ? tr('teamspace.new.limitHint') : tr(errorInfo(r.code).key)); return }
      // 建好就打开团队面板（隧道没开时面板顶部会提示「去设置」）
      switchSpaceConfirmed(r.id, () => { setActiveSpace(r.id); useStore.getState().openTeamPopover(r.id) })
      onClose()
    } catch (error) {
      console.warn('createSpace failed', error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="sp-pop" ref={boxRef} style={popStyle} role="menu">
      <div className="sp-pop-h">{tr('spaces.list.title')}</div>
      <div className="sp-list" ref={listRef} onScroll={syncMore} data-more={more ? '' : undefined}>
      {spaces.map((s, i) => {
        const t = tally.get(s.id)
        const dot = s.id !== activeId ? t?.waitingDot ?? null : null
        const counts = [
          t?.approval ? tr('spaces.count.approval', { n: t.approval }) : '',
          t?.done ? tr('spaces.count.done', { n: t.done }) : '',
          t?.running ? tr('spaces.count.running', { n: t.running }) : ''
        ].filter(Boolean)
        // 团队空间：小头像叠 + 人数（参与者空间本期没有本地项目，人数代替项目数）
        const tv = isTeamSpace(s) ? viewFor(s, st, now, selfName) : null
        const sub = tv ? tr('teamspace.list.people', { n: tv.members.length }) : tr('spaces.projectsN', { n: countOf(s.id) })
        return (
        <button
          key={s.id}
          role="menuitemradio"
          aria-checked={s.id === activeId}
          className={`sp-row${s.id === activeId ? ' cur' : ''}`}
          // 切空间会卸掉当前空间画布上的插件面板：有报忙的先确认（panelBusyConfirm），不忙照旧直接切
          onClick={() => { switchSpaceConfirmed(s.id, () => setActiveSpace(s.id)); onClose() }}
        >
          <span className="sp-row-mark">{s.id === activeId ? '✓' : dot ? <i className={`sp-dot ${dot}`} /> : <i className="sp-swatch" style={{ background: s.color ?? 'var(--t-3)' }} />}</span>
          <span className="sp-row-main">
            <span className="sp-row-name-line">
              <span className="sp-row-name">{spaceName(s)}</span>
              {isTeamSpace(s) && <BetaBadge />}
            </span>
            <span className="sp-row-sub">{[sub, ...counts].join(' · ')}</span>
          </span>
          {tv && <AvatarStack view={tv} max={3} size="sm" />}
          {i < 9 && <span className="sp-row-kbd">{keyHint(i + 1)}</span>}
        </button>
        )
      })}
      </div>
      <div className="sp-pop-sep" />
      {/* 新建 / 加入团队 / 管理：同一排三个图标（名字在悬停提示与读屏名里），点「新建」在这排下面展开命名表单 */}
      <div className="sp-acts">
        <button type="button" className="sp-act sp-act--icon" data-space-action="new" aria-label={tr('spaces.list.new')} data-tip={tr('spaces.list.new')} aria-expanded={naming !== null} onClick={() => { setNaming(''); setKind('plain') }}><PlusIcon /></button>
        <button type="button" className="sp-act sp-act--icon" data-space-action="join-team" aria-label={tr('teamspace.list.join')} data-tip={tr('teamspace.list.join')} onClick={() => { onJoin(); onClose() }}><UsersIcon /></button>
        <button type="button" className="sp-act sp-act--icon" data-space-action="manage" aria-label={tr('spaces.list.manage')} data-tip={tr('spaces.list.manage')} onClick={() => { openManager(true); onClose() }}><GearIcon /></button>
      </div>
      {naming !== null && (
        <div className="sp-new">
          <input
            ref={inputRef}
            autoFocus
            className="sp-new-input"
            placeholder={tr('spaces.list.namePlaceholder')}
            value={naming}
            onChange={(e) => { setNaming(e.target.value); setErr(null) }}
            onKeyDown={(e) => {
              // 中文输入法选候选词时的回车 / Esc 不算提交（isComposing 只在原生事件上）
              if (isImeComposing(e)) return
              if (e.key === 'Escape') { setNaming(null); return }
              if (!isCommitEnter(e)) return
              void submit()
            }}
          />
          {/* 普通 / 团队二选一（默认普通）：单选组，方向键切换 */}
          <div className="ts-seg ts-new-seg" role="radiogroup" aria-label={tr('teamspace.new.kindAria')}>
            {KINDS.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                tabIndex={kind === k ? 0 : -1}
                className={`ts-seg-opt${kind === k ? ' is-selected' : ''}`}
                data-space-kind={k}
                onClick={() => { setKind(k); setErr(null); inputRef.current?.focus() }}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                  e.preventDefault()
                  const next: Kind = k === 'plain' ? 'team' : 'plain'
                  setKind(next)
                  e.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-space-kind="${next}"]`)?.focus()
                }}
              >
                {tr(k === 'plain' ? 'teamspace.new.plain' : 'teamspace.new.team')}
                {k === 'team' && <BetaBadge />}
              </button>
            ))}
          </div>
          {kind === 'team' && <div className="sp-row-sub ts-new-hint">{tr(atTeamLimit ? 'teamspace.new.limitHint' : 'teamspace.new.teamHint')}</div>}
          {err && <div className="sp-new-err" role="alert">{err}</div>}
          <div className="ts-new-acts">
            <button type="button" className="ui-btn ui-btn--sm" disabled={busy} onClick={() => setNaming(null)}>{tr('teamspace.new.cancel')}</button>
            <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" disabled={busy || (kind === 'team' && atTeamLimit)} aria-busy={busy || undefined} data-space-action="create" onClick={() => void submit()}>{tr('teamspace.new.create')}</button>
          </div>
        </div>
      )}
    </div>
  )
}
