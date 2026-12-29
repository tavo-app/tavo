// 团队面板：标题栏头像叠点开的弹出层（与 .sp-pop 同材质，宽 344）。房主 / 参与者两种视图。
// 判断全在 teamViewModel.ts / teamPopoverModel.ts（纯函数有单测）；这里只把状态画出来、把按钮接到 window.api.room。
// 规矩（spec 二.3 / 二.4）：
//  · 申请卡的「查看」只调 reviewJoinRequest 并收起面板 —— 批准弹窗由宿主（Task 8）按 teamReview 打开，面板自己绝不弹。
//  · 破坏性操作（移出 / 关闭 / 退出 / 移除空间）一律先过确认框；只有确认框里的确认钮是红的（.ui-btn--danger-solid）。
//  · 确认框开着时面板先藏起来：.sp-pop 的层级（--z-hint）高于弹窗遮罩，不藏会压在确认框上面。
import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { useMenuAnchor } from '../../ui/CanvasContextMenu'
import { Notice } from '../../ui/Notice'
import { focusablesIn } from '../../ui/focusNav.ts'
import { CheckIcon, ChevronDownIcon, MoreIcon, PlusIcon } from '../../ui/Icons'
import { useRoomStatusSnapshot } from './roomStatusStore.ts'
import { TEAM_MAX_PEERS, memberNameOf, teamViewOf, type MemberView, type TeamView } from './teamViewModel.ts'
import {
  COPIED_MS, FRESH_MS, ROLE_LABEL_KEY, canManage, clipFallbackUrl, confirmTextOf, copyStep, errorInfo, freeSlotCircles, headMenuItems, inviteMade,
  inviteUrlOf, isGone, newIdsOf, noteOf, noteToneOf, peerRoomKey, roleMenuItems, rovingIndex, showInviteRow, statusLineOf,
  type ConfirmKind, type CopyState
} from './teamPopoverModel.ts'
import { roomOpAllowsDelete } from './teamSpaceOps.ts'
import { HostNickField } from './HostNickField.tsx'
import { TeamContentSection } from './TeamContentSection.tsx'
import { TeamTasksSection } from './tasks/TeamTasksSection.tsx'
import { TaskExportRow } from './tasks/TaskExportRow.tsx'
import { TeamConfirm } from './TeamConfirm.tsx'
import { AskAvatar, Avatar, AvatarStack } from './TeamStack'
import { RoleChip, YouChip } from './RoleChip.tsx'
import './teamspace.css'
import { PopExit } from '../../ui/PopExit'

const POP_W = 344
/** 房间已关 / 已退，但本机空间没能更新（变回普通 / 删掉）：单独一句，不混进房间错误码 */
const LOCAL_AFTER = 'local-after'
type IpcResult = { ok: boolean; error?: string }

const LinkIcon = (): JSX.Element => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
    <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
  </svg>
)

export interface TeamPopoverProps {
  spaceId: string
  /** 头像叠按钮：面板贴在它下方居中；点它本身不算「点外面」 */
  anchorRef?: RefObject<HTMLElement>
  onClose: () => void
  /** 「去设置」：默认打开设置 › 手机（不自动开启隧道） */
  onOpenSettings?: () => void
  /** 「移除空间」确认后：默认调 deleteSpace（团队空间先关房 / 退出，成功才删） */
  onRemoveSpace?: (spaceId: string) => Promise<boolean>
}

/** opener = 打开它的按钮：关菜单 / 取消确认框后焦点还给它 */
type Menu = { kind: 'role'; peerId: string; rect: DOMRect; opener: HTMLElement } | { kind: 'head'; rect: DOMRect; opener: HTMLElement }
type Ask = { kind: ConfirmKind; peerId?: string; name?: string; opener?: HTMLElement | null }

async function defaultRemoveSpace(spaceId: string): Promise<boolean> {
  const s = useStore.getState()
  const target = s.spaces.find((x) => x.id !== spaceId)?.id ?? null
  return (await s.deleteSpace(spaceId, target)) === null
}

export function TeamPopover({ spaceId, anchorRef, onClose: onCloseProp, onOpenSettings, onRemoveSpace }: TeamPopoverProps): JSX.Element | null {
  const tr = useT()
  // 关闭面板时先把邀请链接（含密钥）清出状态，再交给宿主卸载
  const onCloseRef = useRef(onCloseProp); onCloseRef.current = onCloseProp
  const [onClose] = useState(() => (): void => { setCopy((c) => copyStep(c, { e: 'close' })); onCloseRef.current() })
  const space = useStore((s) => s.spaces.find((x) => x.id === spaceId))
  const st = useRoomStatusSnapshot()
  // 待批 120 秒过期、「刚加入」60 秒：面板开着时每 5 秒重算一次
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 5000)
    return () => window.clearInterval(id)
  }, [])
  const view: TeamView | null = space && st ? teamViewOf(space, st, now, { selfName: tr('teamspace.self') }) : null

  const [menu, setMenu] = useState<Menu | null>(null)
  const [ask, setAskState] = useState<Ask | null>(null)
  const [askErr, setAskErr] = useState<string | null>(null)
  /** 每次打开新的确认框都清掉上一次的错误 */
  const openAsk = (a: Ask): void => { setAskErr(null); setAskState(a) }
  /** 参与者在本机退出成功：之后找不到房间是确定的「没了」，提示行才给「移除空间」 */
  const [left, setLeft] = useState(false)
  /** 菜单 / 确认框关掉后要把焦点还给谁（菜单项卸载前先记下触发按钮） */
  const restoreTo = useRef<HTMLElement | null>(null)
  const restoreFocus = (el: HTMLElement | null | undefined): void => { restoreTo.current = el ?? null }
  const closeMenu = (restore: boolean): void => {
    if (restore && menu) restoreFocus(menu.opener)
    setMenu(null)
  }
  const closeAsk = (): void => { if (ask) restoreFocus(ask.opener); setAskState(null); setAskErr(null) }
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<{ code: string | undefined; retry?: () => void } | null>(null)
  const [copy, setCopy] = useState<CopyState>({ s: 'idle' })
  const copyTimer = useRef<number | null>(null)
  useEffect(() => () => { if (copyTimer.current) window.clearTimeout(copyTimer.current) }, [])

  // 邀请是单次的：名单 / 待批变了（有人用掉了链接、或房间关了）→ 旧链接不再展示
  const roster = view ? `${view.members.length}:${view.pending?.reqId ?? ''}:${view.statusKey}` : ''
  const lastRoster = useRef(roster)
  useEffect(() => {
    if (lastRoster.current !== roster) { lastRoster.current = roster; setCopy((c) => copyStep(c, { e: 'reset' })) }
  }, [roster])

  // 新出现的成员行（打开面板之后才加入的）滑入 + 头像弹出；首屏不动。
  // 渲染时就认出新 id（不闪一帧再动），再在 state 里保留 FRESH_MS，期间别的重渲染不会把动画截断
  const seenIds = useRef<Set<string> | null>(null)
  const [freshKept, setFreshKept] = useState<string[]>([])
  const freshTimers = useRef<number[]>([])
  const ids = view ? view.members.map((m) => m.id) : []
  if (view && !seenIds.current) seenIds.current = new Set(ids)
  const freshNow = seenIds.current ? newIdsOf(seenIds.current, ids) : []
  const freshIds = new Set([...freshKept, ...freshNow])
  const idsKey = ids.join('|')
  useEffect(() => {
    const seen = seenIds.current
    if (!seen) return
    const nu = newIdsOf(seen, idsKey ? idsKey.split('|') : [])
    if (!nu.length) return
    for (const id of nu) seen.add(id)
    setFreshKept((f) => [...f, ...nu])
    freshTimers.current.push(window.setTimeout(() => setFreshKept((f) => f.filter((id) => !nu.includes(id))), FRESH_MS))
  }, [idsKey])
  useEffect(() => () => { for (const t of freshTimers.current) window.clearTimeout(t) }, [])

  // ── 定位与关闭 ──
  const boxRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const r = anchorRef?.current?.getBoundingClientRect()
  const pos = useMenuAnchor(r ? r.left + r.width / 2 - POP_W / 2 : window.innerWidth / 2 - POP_W / 2, r ? r.bottom + 6 : 40, boxRef)
  const askRef = useRef(ask); askRef.current = ask
  const menuOpenRef = useRef(menu); menuOpenRef.current = menu
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (askRef.current) return // 确认框自己管遮罩点击
      const t = e.target as Node
      if (menuRef.current?.contains(t)) return
      if (menuOpenRef.current) { setMenu(null); if (boxRef.current?.contains(t)) return }
      if (anchorRef?.current?.contains(t) || boxRef.current?.contains(t)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || askRef.current) return
      e.stopPropagation()
      // 先关下拉（焦点回到它的触发按钮），再按一次才关面板（焦点回到头像叠，见下面卸载时的还焦点）
      const m = menuOpenRef.current
      if (m) { restoreTo.current = m.opener; setMenu(null); return }
      onClose()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [anchorRef, onClose])

  // 打开时焦点进面板（第一个可操作的元素）；面板卸载时，焦点若还在面板里 / 掉到 body，就还给头像叠按钮
  const placed = !!pos
  useEffect(() => {
    if (!placed) return
    const box = boxRef.current
    if (box && !box.contains(document.activeElement)) (focusablesIn(box)[0] ?? box).focus({ preventScroll: true })
  }, [placed])
  useEffect(() => () => {
    const a = document.activeElement
    if (!a || a === document.body || !a.isConnected || boxRef.current?.contains(a)) anchorRef?.current?.focus({ preventScroll: true })
  }, [anchorRef])
  // 下拉 / 确认框关掉之后（面板重新可见了）再还焦点：visibility:hidden 的元素聚焦不了
  useEffect(() => {
    if (menu || ask) return
    const el = restoreTo.current
    if (!el) return
    restoreTo.current = null
    if (el.isConnected) el.focus({ preventScroll: true })
    else { const box = boxRef.current; if (box) (focusablesIn(box)[0] ?? box).focus({ preventScroll: true }) }
  })

  if (!space) return null

  /** 跑一个 IPC：失败记错误码（渲染时转人话），retry 给「重试」按钮 */
  const run = async (f: () => Promise<IpcResult>, again?: () => void): Promise<boolean> => {
    setBusy(true)
    try {
      const res = await f()
      setErr(res.ok ? null : { code: res.error, retry: again })
      return res.ok
    } catch {
      setErr({ code: undefined, retry: again })
      return false
    } finally { setBusy(false) }
  }

  const copyInvite = (): void => {
    if (copy.s === 'busy') return
    const have = inviteUrlOf(copy)
    setCopy((c) => copyStep(c, { e: 'start' }))
    const write = (url: string): void => {
      void navigator.clipboard.writeText(url).then(() => true, () => false).then((ok) => {
        setCopy((c) => copyStep(c, { e: 'clip', url, ok }))
        if (ok) {
          if (copyTimer.current) window.clearTimeout(copyTimer.current)
          copyTimer.current = window.setTimeout(() => setCopy((c) => copyStep(c, { e: 'expire' })), COPIED_MS)
        }
      })
    }
    // 已生成过的链接（单次、24 小时）直接再复制同一条，不再生成新邀请
    if (have) { write(have); return }
    void window.api.room.invite(spaceId).then((res) => {
      if (res.ok && res.url) { setErr(null); write(res.url) } else { setCopy((c) => copyStep(c, { e: 'inviteFail', code: res.error })) }
    }, () => setCopy((c) => copyStep(c, { e: 'inviteFail', code: undefined })))
  }

  const setRole = (peerId: string, role: 'viewer' | 'collab'): void => {
    closeMenu(true)
    const again = (): void => setRole(peerId, role)
    void run(() => window.api.room.setRole(spaceId, peerId, role), again)
  }

  const openSettings = (): void => {
    onClose()
    if (onOpenSettings) onOpenSettings()
    else window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: { tab: 'phone' } }))
  }

  const review = (reqId: string): void => {
    // 只记下要审的申请（并切到该空间）；批准弹窗由宿主按 teamReview 打开。面板先收起，免得压在弹窗上
    useStore.getState().reviewJoinRequest(spaceId, reqId)
    onClose()
  }

  const confirmAsk = async (): Promise<void> => {
    if (!ask) return
    setBusy(true); setAskErr(null)
    try {
      let res: IpcResult
      if (ask.kind === 'revoke' && ask.peerId) res = await window.api.room.revoke(spaceId, ask.peerId)
      else if (ask.kind === 'close' || ask.kind === 'leave') {
        // 关闭团队 = 关房后空间变回普通空间（项目不动）；退出团队 = 退出后把这个参与者空间删掉（它没有本地内容）。
        // 与 deleteSpace 同口径：成功或 no-room（本来就没有开着的房间 / 没有可退的 key）都算房间这一步做完了；其余失败空间原样
        const isClose = ask.kind === 'close'
        const key = isClose ? null : peerRoomKey(space, st)
        res = isClose ? await window.api.room.close(spaceId) : key ? await window.api.room.leave(key) : { ok: false, error: 'no-room' }
        if (roomOpAllowsDelete(res)) {
          if (!isClose) setLeft(true)
          // 房间已处理；本机空间这一步再失败要单独说清楚，别报成笼统的「出了点问题」
          try {
            if (isClose) await useStore.getState().convertTeamToPlain(spaceId)
            else await useStore.getState().dropPeerSpace(spaceId)
          } catch {
            setAskErr(LOCAL_AFTER)
            return
          }
          setAskState(null); onClose(); return
        }
      } else if (ask.kind === 'remove') {
        const ok = await (onRemoveSpace ?? defaultRemoveSpace)(spaceId)
        if (ok) { setAskState(null); onClose(); return }
        res = { ok: false }
      } else res = { ok: false, error: 'bad-args' }
      // 成功：触发按钮可能已随那一行消失，还焦点时会退到面板第一个可操作元素
      if (res.ok) closeAsk()
      else setAskErr(res.error ?? 'unknown')
    } catch {
      setAskErr('unknown')
    } finally { setBusy(false) }
  }

  // 确认框开着时面板藏起来但不卸载（保住位置与状态）：.sp-pop 的层级高于弹窗遮罩
  let confirmEl: JSX.Element | null = null
  if (ask) {
    const c = confirmTextOf(ask.kind)
    const params = { name: ask.name ?? '', space: view?.spaceName ?? space.name }
    confirmEl = (
      <TeamConfirm
        title={tr(c.titleKey, params)}
        message={tr(c.msgKey)}
        okLabel={tr(c.okKey)}
        cancelLabel={tr('teamspace.confirm.cancel')}
        busy={busy}
        error={askErr ? tr(askErr === LOCAL_AFTER ? 'teamspace.err.localAfter' : errorInfo(askErr).key) : null}
        extra={ask.kind === 'close' ? <TaskExportRow spaceId={spaceId} isHost={view?.side === 'host'} /> : undefined}
        onOk={() => void confirmAsk()}
        onCancel={closeAsk}
      />
    )
  }

  const note = noteOf(view, { loaded: !!st, left })
  const line = statusLineOf(view)
  const host = view?.side === 'host'
  const errInfo = err ? errorInfo(err.code) : null
  const inviteErr = copy.s === 'error' ? errorInfo(copy.code) : null
  const head = view ? headMenuItems(view) : []

  const roleMenu = menu?.kind === 'role' && view ? view.members.find((m) => m.id === menu.peerId) : undefined

  return createPortal(
    <PopExit><>
      <div className="sp-pop ts-pop" ref={boxRef} tabIndex={-1} role="dialog" aria-label={space.name} data-team-popover={spaceId} style={pos && !ask ? { left: pos.x, top: pos.y } : { left: pos?.x, top: pos?.y, visibility: 'hidden' }} aria-hidden={ask ? true : undefined}>
        {/* 头部：头像叠 + 空间名 + 状态行 + 「⋯」 */}
        <div className="ts-hero">
          {view && <AvatarStack view={view} max={4} size="md" />}
          <div className="ts-hero-meta">
            <div className="ts-hero-t" title={view?.spaceName ?? space.name}>{view?.spaceName ?? space.name}</div>
            <div className="ts-hero-s">{st ? tr(line.key, line.params) : tr('teamspace.loading')}</div>
          </div>
          {head.length > 0 && (
            <button
              type="button"
              className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost"
              aria-label={tr('teamspace.menu.more')}
              aria-haspopup="menu"
              aria-expanded={menu?.kind === 'head'}
              data-team-action="more"
              onClick={(e) => { const opener = e.currentTarget; const rect = opener.getBoundingClientRect(); setMenu((m) => (m?.kind === 'head' ? null : { kind: 'head', rect, opener })) }}
            >
              <MoreIcon size={14} />
            </button>
          )}
        </div>

        {/* 提示行：隧道未开 / 被移出 / 关闭 / 找不到 / 房主离线 */}
        {note && (
          <Notice tone={noteToneOf(note.key)} role="status" className="ts-pop-note" data-team-note={note.key}
            actions={note.action === 'settings'
              ? <button type="button" className="ui-btn ui-btn--sm" onClick={openSettings}>{tr('teamspace.act.settings')}</button>
              : note.action === 'remove'
                ? <button type="button" className="ui-btn ui-btn--sm" data-team-action="remove-space" onClick={(e) => openAsk({ kind: 'remove', opener: e.currentTarget })}>{tr('teamspace.act.removeSpace')}</button>
                : undefined}>
            {tr(note.key)}
          </Notice>
        )}

        {errInfo && (
          <Notice tone="error" className="ts-pop-note" data-team-err={errInfo.key}
            actions={errInfo.action === 'retry' && err?.retry ? <button type="button" className="ui-btn ui-btn--sm" disabled={busy} onClick={err.retry}>{tr('teamspace.act.retry')}</button> : undefined}>
            {tr(errInfo.key)}
          </Notice>
        )}

        {host && view?.statusKey !== 'closed' && <HostNickField />}

        {/* 待批申请卡（仅房主）：不弹窗，点「查看」才开批准弹窗 */}
        {host && view?.pending && (
          <div className="ui-card ui-card--sub ts-req" data-team-request={view.pending.reqId}>
            <AskAvatar size="md" />
            <div className="ts-req-who">
              <span className="ts-req-line"><b className="ts-req-name">{view.pending.name}</b> {tr('teamspace.req.wants')}</span>
              <small className="ts-req-hint">{tr('teamspace.req.hint')}</small>
            </div>
            <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-team-action="review" onClick={() => review(view.pending!.reqId)}>{tr('teamspace.status.review')}</button>
          </div>
        )}

        {view && (
          <>
            <div className="ts-eyebrow"><span>{tr('teamspace.members')}</span><span>{view.members.length} / {TEAM_MAX_PEERS + 1}</span></div>
            {view.members.map((m) => (
              <MemberRow
                key={m.id}
                view={view}
                m={m}
                fresh={freshIds.has(m.id)}
                menuOpen={menu?.kind === 'role' && menu.peerId === m.id}
                onMenu={(opener) => setMenu((x) => (x?.kind === 'role' && x.peerId === m.id ? null : { kind: 'role', peerId: m.id, rect: opener.getBoundingClientRect(), opener }))}
              />
            ))}

            {/* 剩余名额：虚线圆，点一下 = 复制邀请链接 */}
            {freeSlotCircles(view).length > 0 && (
              <div className="ts-slots">
                {freeSlotCircles(view).map((i) => (
                  <button key={i} type="button" className="ts-avt ts-avt--md ts-avt--ghost ts-slot" aria-label={tr('teamspace.slots.aria')} onClick={copyInvite}>
                    <PlusIcon size={12} />
                  </button>
                ))}
                <span>{tr('teamspace.slots.left', { n: view.freeSlots })}</span>
              </div>
            )}

            <TeamContentSection spaceId={spaceId} onClose={onClose} />
            <TeamTasksSection spaceId={spaceId} onClose={onClose} />

            {/* 邀请链接行（仅房主） */}
            {showInviteRow(view) && (
              <div className="ts-link">
                <span className="ts-link-ic"><LinkIcon /></span>
                <div className="ts-link-who">
                  {tr('teamspace.link.title')}
                  <small className="ts-link-hint">{tr(inviteMade(copy) ? 'teamspace.link.hintMade' : 'teamspace.link.hintNew')}</small>
                </div>
                <button
                  type="button"
                  className={`ui-btn ui-btn--sm ts-copy${copy.s === 'copied' ? '' : ' ui-btn--primary'}`}
                  aria-busy={copy.s === 'busy' || undefined}
                  disabled={copy.s === 'busy'}
                  data-team-action="copy-invite"
                  onClick={copyInvite}
                >
                  {copy.s === 'copied' ? <><span className="ts-ok-ic"><CheckIcon size={14} /></span>{tr('teamspace.link.copied')}</> : tr('teamspace.link.copy')}
                </button>
              </div>
            )}
            {/* 登记过的例外（评审 I3）：剪贴板写不进时才把邀请链接（含密钥）放进只读框给人手动复制；
                只在 clipFail 状态渲染，关面板 / 有人加入 / 卸载即清出状态；不进 title / aria-label / data-* / console */}
            {clipFallbackUrl(copy) !== null && (
              <div className="ts-clipfail" role="status">
                <span className="ts-link-hint">{tr('teamspace.link.copyFail')}</span>
                <input className="ui-input ts-link-url" readOnly value={clipFallbackUrl(copy) ?? ''} aria-label={tr('teamspace.link.title')} onFocus={(e) => e.currentTarget.select()} spellCheck={false} />
              </div>
            )}
            {inviteErr && <Notice tone="error" className="ts-pop-note" data-team-invite-err={inviteErr.key}>{tr(inviteErr.key)}</Notice>}
          </>
        )}
      </div>

      {/* 下拉：成员权限 / 头部「⋯」 */}
      {menu?.kind === 'role' && view && roleMenu && (
        <DropMenu menuRef={menuRef} rect={menu.rect}>
          {roleMenuItems(view, roleMenu).map((it, i) => it.kind === 'sep' ? <div key={i} className="sp-pop-sep" role="separator" /> : it.kind === 'role' ? (
            <button key={i} type="button" role="menuitemradio" tabIndex={-1} aria-checked={it.checked} className="sp-act ts-menu-item" data-team-role={it.role} onClick={() => setRole(roleMenu.id, it.role)}>
              <span className="ts-menu-label">{tr(it.labelKey)}</span>
              {it.checked && <span className="ts-check"><CheckIcon size={12} /></span>}
            </button>
          ) : (
            // 菜单项卸载前先记下触发按钮（menu.opener），确认框取消后焦点回到它
            <button key={i} type="button" role="menuitem" tabIndex={-1} className="sp-act ts-menu-item" data-team-action="revoke" onClick={() => { const opener = menu.opener; setMenu(null); openAsk({ kind: 'revoke', peerId: roleMenu.id, name: roleMenu.name, opener }) }}>
              <span className="ts-menu-label">{tr(it.labelKey)}</span>
            </button>
          ))}
        </DropMenu>
      )}
      {menu?.kind === 'head' && (
        <DropMenu menuRef={menuRef} rect={menu.rect}>
          {head.map((it) => (
            <button key={it.kind} type="button" role="menuitem" tabIndex={-1} className="sp-act ts-menu-item" data-team-action={it.kind} onClick={() => { const opener = menu.opener; setMenu(null); openAsk({ kind: it.kind, opener }) }}>
              <span className="ts-menu-label">{tr(it.labelKey)}</span>
            </button>
          ))}
        </DropMenu>
      )}
      {confirmEl}
    </></PopExit>,
    document.body
  )
}

/** 一行成员：头像（带在线点）+ 名字（自己带「你」）+ 状态 + 右侧权限（房主可改别人，其余只读） */
function MemberRow({ view, m, fresh, menuOpen, onMenu }: { view: TeamView; m: MemberView; fresh: boolean; menuOpen: boolean; onMenu: (opener: HTMLElement) => void }): JSX.Element {
  const tr = useT()
  const live = m.online && !isGone(view)
  const roleLabel = tr(ROLE_LABEL_KEY[m.role])
  const name = memberNameOf(m, tr)
  return (
    <div className={`ts-mem${fresh ? ' is-fresh' : ''}`} data-team-member={m.id}>
      <Avatar m={m} size="md" fresh={fresh} />
      <div className="ts-mem-who">
        <div className="ts-mem-nm">
          <span className="ts-mem-name" title={name}>{name}</span>
          {m.you && <YouChip />}
        </div>
        <div className={`ts-mem-st${live && m.seen === 'teamspace.seen.here' ? ' is-live' : ''}`}>{tr(live ? m.seen : 'teamspace.seen.offline')}</div>
      </div>
      {canManage(view, m) ? (
        <button
          type="button"
          className="ui-btn ui-btn--sm ui-btn--ghost ts-role-trigger"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={tr('teamspace.menu.roleOf', { name })}
          data-team-role-btn={m.id}
          onClick={(e) => onMenu(e.currentTarget)}
        >
          {roleLabel}
          <ChevronDownIcon size={10} />
        </button>
      ) : (
        // 改不了的身份 = 芯片（RoleChip）；房主可改的那几行仍是下拉按钮（可点的东西不做成芯片）
        <RoleChip role={m.role} className="ts-role-static" />
      )}
    </div>
  )
}

/** 面板里的小下拉（与 .sp-pop 同材质）：右边缘对齐触发按钮、贴在它下方，越界夹回可视区。
 *  键盘：打开即聚焦第一项；上 / 下 / Home / End 在菜单项间移动（roving，项本身 tabIndex=-1）；回车 / 空格是原生按钮激活；
 *  Esc 由面板的窗口级监听处理（关菜单并把焦点还给触发按钮）。 */
function DropMenu({ menuRef, rect, children }: { menuRef: RefObject<HTMLDivElement>; rect: DOMRect; children: React.ReactNode }): JSX.Element {
  const w = menuRef.current?.offsetWidth ?? 168
  const pos = useMenuAnchor(rect.right - w, rect.bottom + 4, menuRef)
  const items = (): HTMLElement[] => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])
  const placed = !!pos
  useEffect(() => {
    if (placed) items()[0]?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placed])
  const onKeyDown = (e: React.KeyboardEvent): void => {
    const list = items()
    const i = rovingIndex(list.indexOf(document.activeElement as HTMLElement), list.length, e.key, 'vertical')
    if (i === null) { if (e.key === 'Tab') e.preventDefault(); return } // Tab 不跑出菜单
    e.preventDefault()
    list[i]?.focus({ preventScroll: true })
  }
  return (
    <PopExit><div className="sp-pop ts-menu" role="menu" ref={menuRef} onKeyDown={onKeyDown} style={pos ? { left: pos.x, top: pos.y } : { visibility: 'hidden' }}>
      {children}
    </div></PopExit>
  )
}

/** 团队的确认框：沿用全局 ConfirmDialog 的外观（.confirm-overlay / .confirm-dialog / .confirm-actions）与行为（Esc / 点遮罩 = 取消，处理中两者都不响应），多一行标题。
 *  tone（2026-11-03 团队任务 UI b1）：danger（默认）= 破坏性，确认钮实心红、默认聚焦「取消」；primary = 低风险可撤回（如「全部确认」），确认钮主色、默认聚焦「确认」。
 *  防按住回车连按对两种 tone 都生效：确认钮 onClick 走 okIntent（打开后 CONFIRM_ARM_MS 内的键盘激活不算），
 *  window capture keydown 里 isKeyRepeatActivation（repeat 的 Enter / Space）直接 preventDefault——系统重复起始延迟可能超过 CONFIRM_ARM_MS。
 *  全局 ConfirmDialog 只有一行消息、确认钮是 primary-btn（confirmStyle.test.mjs 钉着），装不下标题与语气，所以这里单写。
 *  extra：消息下面、按钮上面的一块（关闭团队时放「导出工作记录」，账本随房间删除，导出必须在点关闭之前，D82） */
export { TeamConfirm } from './TeamConfirm.tsx'
