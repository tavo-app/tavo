// 标题栏空间按钮右边的状态胶囊 + 点开的状态面板（一个平铺的瓷片列表，每行一只状态团子，最多露 5 行、多的滚动）。
// 取代三个旧入口：标题栏铃铛 TerminalAttention（非画布）、画布抽屉待处理气泡 PendingList、画布左上角 RunMonitor。
// 跳转一律走 focusTerminal（它会先切空间，见 useStatus.ts）。
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { placePopover } from '../../ui/popoverModel.ts'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { focusTerminal, focusLeaf } from '../status/useStatus.ts'
import { StatusIcon } from '../status/StatusIcon'
import { StatusDangoView } from '../status/StatusDangoView'
import { rowWrapOf, rowFxPoint, rowFxPulse } from './rowFx'
import { restoredId } from '../status/restored'
import { StatusDango } from '../status/StatusDango'
import { Dango } from '../../ui/mascot/Dango'
import { useExitGhost } from '../../ui/exitGhost.ts'
import { PopExit } from '../../ui/PopExit'
import { BellIcon, ClockIcon, FileIcon, ListIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { SwapIcon } from '../../ui/motion/SwapIcon'
import { NoticeList } from './NoticeList'
import { RecentChats } from './RecentChats'
import { trayTone, useTrayNotices, type TrayNotice } from '../notify/noticeTray'
import { Switch } from '../../ui/Switch'
import { setFocusMode, useFocusMode } from '../status/focusMode'
import { heldCounts, partitionFocus } from '../status/focusModel'
import { flyIntoStack, flyTileTo } from '../status/stackFlight'
import { getPins, usePins, setPinned, replacePins } from '../status/pinsStore'
import { pinIdOf, resolvePins, settlePins, splitChips } from '../status/pinsModel'
import { collectLeaves } from '../../layout'
import { capsuleBot } from './spaceTally'
import { BotIdentityMark } from '../projectBot/BotPortrait'
import { locate } from '../status/machine'
import { STATUS_DANGO_LABEL } from '../status/statusDangoModel'
import { usePopover } from './usePopover'
import { useInterval } from '../../ui/effects.ts'
import { spaceName } from '../../store/spacesSlice'
import { spaceOfFrame, spaceOfProject } from '../../../../shared/spaces.ts'
import { statusRows, spaceTally, capsuleCounts, mergeTeamRows, teamStatusRows, teamTaskRows, rowAction, type StatusRow } from './spaceTally.ts'
import { taskNeedsNow, useTaskNeeds } from '../teamspace/tasks/taskStatusRows.ts'
import { openTaskWindow } from '../teamspace/tasks/taskPanelActions.ts'
import { switchSpaceConfirmed } from '../plugins/panelBusyConfirm'
import { getRoomStatusSnapshot, useRoomStatusSnapshot } from '../teamspace/roomStatusStore.ts'
import { useChatLive } from '../agentChat/chatLive.ts'
import { getTeamBriefs, useTeamBriefs } from '../team/useTeamBriefs'
import { useRoleCardOf } from '../team/useRoleCardOf'
import { isPluginRoleId } from '../team/pluginRoles'
import { usePerfTier } from '../../perfTierLive'
import { rowAgentOf, StatusRowFace, StatusRowModel } from './statusRowMeta.tsx'
import { CrewRows } from './CrewRows'
import { crewIndexOf, foldCrew } from './crewFold.ts'
import { useCrewIndex } from './useCrewIndex.ts'

export function spaceIdOf(s: ReturnType<typeof useStore.getState>, pid: string | null, frameId?: string): string {
  const p = pid ? s.projects.find((x) => x.id === pid) : undefined
  if (p) return spaceOfProject(p, s.spaces)
  // 没有项目的终端：跟着它所在 Frame 的空间走（孤儿 Frame 自己带 spaceId）
  return frameId ? spaceOfFrame(frameId, s.canvas.frames, s.projects, s.spaces) : s.spaces[0].id
}

/** 订阅成字符串指纹再展开 —— 拖拽时 tabs/frames 引用一直在变，不能每帧重算重渲染（同 useProjectRows 的做法） */
export function useStatusRows(): StatusRow[] {
  const key = useStore((s) => {
    const rows = statusRows(
      { runningPtys: s.runningPtys, attentionPtys: s.attentionPtys, ptyApproval: s.ptyApproval, ptyAsking: s.ptyAsking, ptyTiming: s.ptyTiming, ptyArtifacts: s.ptyArtifacts },
      { tabs: s.tabs, frames: s.canvas.frames, projects: s.projects },
      (pid, fid) => spaceIdOf(s, pid, fid)
    )
    return JSON.stringify(rows)
  })
  // Bot 派出去的成员在等用户：收到 Bot 那一行下面，不另占一行（crewFold.ts）
  const crew = useCrewIndex()
  const ptyRows = useMemo(() => foldCrew(JSON.parse(key) as StatusRow[], crew), [key, crew])
  // 团队空间的加入申请：来自共享的房间状态快照，120 秒后自动过期 → 有申请时每 5 秒重算一次（没有就不起定时器）
  const roomSt = useRoomStatusSnapshot()
  const [tick, setTick] = useState(0)
  const teamKey = useMemo(() => JSON.stringify(teamStatusRows(roomSt, Date.now())), [roomSt, tick])
  const hasTeam = teamKey !== '[]'
  useInterval(() => setTick((n) => n + 1), hasTeam ? 5000 : null)
  // 指纹进 useMemo 依赖：同一批团队行不重建数组
  // 先赋给常量再返回：check-hooks 按位置比较，`return useMemo(…)` 里 return 在 hook 之前会被当成「hook 在 return 之后」
  // 团队任务：每个团队空间里轮到我的任务数 → 一行（静默入账：只露出在状态面板，点「查看」才打开）
  const taskNeeds = useTaskNeeds()
  const rows = useMemo(() => mergeTeamRows(ptyRows, [...(JSON.parse(teamKey) as StatusRow[]), ...teamTaskRows(taskNeeds, 0)]), [ptyRows, teamKey, taskNeeds])
  return rows
}

/** 非 hook 版：菜单这类「打开那一刻算一次」的地方用（双击画布的项目菜单分类栏上的提醒点） */
export function spaceTallyNow(): ReturnType<typeof spaceTally> {
  const s = useStore.getState()
  return spaceTally(
    mergeTeamRows(
      foldCrew(statusRows(
        { runningPtys: s.runningPtys, attentionPtys: s.attentionPtys, ptyApproval: s.ptyApproval, ptyAsking: s.ptyAsking, ptyTiming: s.ptyTiming, ptyArtifacts: s.ptyArtifacts },
        { tabs: s.tabs, frames: s.canvas.frames, projects: s.projects },
        (pid, fid) => spaceIdOf(s, pid, fid)
      ), crewIndexOf(getTeamBriefs())),
      [...teamStatusRows(getRoomStatusSnapshot(), Date.now()), ...teamTaskRows(taskNeedsNow(), 0)]
    )
  )
}

export function useSpaceTally(): ReturnType<typeof spaceTally> {
  const rows = useStatusRows()
  const tally = useMemo(() => spaceTally(rows), [rows])
  return tally
}

export function StatusCapsule(): JSX.Element | null {
  const rows = useStatusRows()
  const focusOn = useFocusMode()
  const hasPins = usePins().length > 0
  const tray = useTrayNotices()
  // 没有任何行时胶囊本来整个不画；但专注开着 / 挂着待办 / 收着通知时要留一个入口，不然关不掉专注、也点不开待办小条（2026-11-24 评审）。
  // 有项目也留着（2026-12-22）：「最近结束」正是在全都看过、一行不剩的时候要用
  const hasProjects = useStore((s) => s.projects.length > 0)
  const visible = rows.length > 0 || focusOn || hasPins || tray.length > 0 || hasProjects
  // 「面板开着没」放在 CapsuleBody 里：胶囊塌掉（关掉专注 / 摘掉最后一个待办）它就卸载，状态跟着没，
  // 之后任何一行出现，面板不会不请自来地摊开
  return visible ? <CapsuleBody rows={rows} tray={tray} /> : null
}

function CapsuleBody({ rows, tray }: { rows: StatusRow[]; tray: TrayNotice[] }): JSX.Element {
  const tr = useT()
  const btnRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const c = capsuleCounts(rows), solo=capsuleBot(rows)
  // 三个数字各带一个应用统一的状态图标（StatusIcon）：黄 = 在跑，绿 = 完成，橙 = 待审批；0 的不画。
  // 文字退到 aria-label / title，悬停仍能读到完整一句。
  const chip = (state: 'approval' | 'running' | 'done', n: number, key: 'spaces.cap.approval' | 'spaces.cap.running' | 'spaces.cap.done'): JSX.Element | null =>
    n > 0 ? (
      <span key={state} className={`sp-cap-n ${state}`} title={tr(key, { n })} aria-label={tr(key, { n })}>
        <StatusIcon state={state} size={14} />
        {n}
      </span>
    ) : null
  return (
    <>
      <button ref={btnRef} className={`sp-cap${open ? ' on' : ''}`} data-tip={open ? undefined : tr('spaces.capsule.tip')} onClick={() => setOpen((v) => !v)}>
        {solo?<BotIdentityMark {...solo} showBadge={false}/>:c.running > 0 && <Dango state="run" size={18} className="sp-cap-dango" />}
        {!rows.length && <StatusDangoView state="idle" size={18} badge={false} label={tr('status.icon.idle')} />}
        {chip('approval', c.approval, 'spaces.cap.approval')}
        {chip('running', c.running, 'spaces.cap.running')}
        {chip('done', c.done, 'spaces.cap.done')}
        {/* 收起的通知：通知卡飞进来就落在这颗铃铛上（notify/trayFlight.ts 按 .sp-cap-tray 与 data-n 找它） */}
        {tray.length > 0 && (
          <span className="sp-cap-tray" data-n={tray.length} data-kind={trayTone(tray)} title={tr('status.tray.chip', { n: tray.length })} aria-label={tr('status.tray.chip', { n: tray.length })}>
            <BellIcon size={14} aria-hidden="true" />
            {tray.length > 1 && tray.length}
          </span>
        )}
      </button>
      {open && createPortal(<StatusPanel anchor={btnRef} rows={rows} tray={tray} onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}

/** 待办悬停卡不是菜单，不接管焦点和指针。移出玻璃面板，按译文排版后的真实宽高在绘制前放置。 */
function PinHint({ anchor, id, children }: { anchor: HTMLButtonElement; id: string; children: ReactNode }): JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const panel = anchor.closest('.sp-status')
    const place = (): void => {
      const { left, top } = placePopover(anchor.getBoundingClientRect(), { w: el.offsetWidth, h: el.offsetHeight },
        { w: document.documentElement.clientWidth, h: document.documentElement.clientHeight }, { side: 'top' })
      el.style.left = `${left}px`
      el.style.top = `${top}px`
    }
    place()
    const ro = new ResizeObserver(place)
    ro.observe(el)
    ro.observe(anchor)
    if (panel) ro.observe(panel)
    panel?.addEventListener('animationend', place)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      ro.disconnect()
      panel?.removeEventListener('animationend', place)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchor])
  return createPortal(<span ref={ref} id={id} className="sp-pin-tip" role="tooltip">{children}</span>, document.body)
}


function StatusPanel({ anchor, rows, tray, onClose }: { anchor: React.RefObject<HTMLElement>; rows: StatusRow[]; tray: TrayNotice[]; onClose: () => void }): JSX.Element {
  const tr = useT()
  const spaces = useStore((s) => s.spaces)
  const activeId = useStore((s) => s.canvas.activeSpaceId)
  const { ref: boxRef, style: popStyle } = usePopover(anchor, onClose, 340) // 宽度与 .sp-status 的固定宽一致，才能正好居中在胶囊下面
  // 关闭时在原位放大渐隐（退场幽灵，15a「弹层动效契约」）：本组件卸载那一刻才轮得到它的 layout 清理，此时节点还在文档里
  useExitGhost(() => [boxRef.current])
  // 对话行的 agent 头像与模型（P2c-1 任务 9）：订阅都放在面板这一层、各一次（面板只在打开时挂载；胶囊常驻，不订阅），不进每一行。
  // 行上是哪家 agent / 什么模型只经 rowAgentOf → chatRowMetaOf；角色卡一张列表查一次（有插件岗位才去取插件列表）；
  // 低性能档或面板离屏时头像用静止帧
  const live = useChatLive()
  const briefs = useTeamBriefs()
  const crewIds = new Set(rows.flatMap((r) => r.crew?.waiting ?? []))
  const cardOf = useRoleCardOf(rows.some((r) => isPluginRoleId(r.roleId)) || !!briefs?.some((b) => crewIds.has(b.id) && isPluginRoleId(b.roleId)))
  const tier = usePerfTier()?.tier
  const [offscreen, setOffscreen] = useState(false)
  useEffect(() => {
    const el = boxRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([e]) => setOffscreen(!e.isIntersecting))
    io.observe(el)
    return () => io.disconnect()
  }, [boxRef])
  const still = offscreen || tier === 'low'
  /** 哪几个对话的文件列表是展开的（点「汇报文件」图标才展开，默认收着） */
  const [openFiles, setOpenFiles] = useState<Record<string, boolean>>({})
  const restoredInfo = useStore((s) => s.restoredInfo)
  const botActivities = useStore((s) => s.botActivities), ptyAsking = useStore((s) => s.ptyAsking)
  /** Bot 那一行在说什么：它自己摆着卡 / 等批准就写那件事，再是几位成员在等你、几位在干活；都没有才写项目名 */
  const botLine = (r: StatusRow): string => {
    const own = botActivities[r.ptyId]?.kind === 'crewWait' ? '' : ptyAsking[r.ptyId]?.title
    const n = r.crew?.waiting.length ?? 0, busy = r.crew?.moving ?? 0
    return own || (n ? tr(n === 1 ? 'spaces.status.crew.waitOne' : 'spaces.status.crew.wait', { n }) : busy ? tr(busy === 1 ? 'spaces.status.crew.workOne' : 'spaces.status.crew.work', { n: busy }) : '')
  }
  // 一个平铺的列表，不再按空间分组：行已经按「待审批 → 已完成 → 在跑」排好（machine.urgencyCmp 的唯一口径），
  // 在别的空间的行在第二行写「点击切到「X」」，所以不需要分组标题
  const spaceById = useMemo(() => new Map(spaces.map((s) => [s.id, s])), [spaces])
  // 待办（用户自己挂起的对话）：移出主列表，只在底栏上方的小条里（P2b）
  const pins = usePins()
  const tabs = useStore((s) => s.tabs)
  const frames = useStore((s) => s.canvas.frames)
  const projects = useStore((s) => s.projects)
  const chips = resolvePins(pins, { tabs, frames, projects }, (root) => collectLeaves(root as never) as never, (id) => { const r = rows.find((x) => x.ptyId === id); return r ? { state: r.state, attention: r.attention } : null }, (k) => tr(k === 'agent' ? 'status.machine.aiChat' : 'status.machine.terminal'))
  // 恢复项行的 id 是 restored:<frame>|<node>，和对话自己的 ptyId / sessionId 对不上：同一个节点挂了待办，恢复项行也要一起移出列表，不然小条和列表里各有一份
  const pinnedTasks = new Set([...chips.map((c) => c.taskId), ...chips.map((c) => (c.frameId && c.nodeId ? restoredId(`${c.frameId}|${c.nodeId}`) : undefined))].filter(Boolean) as string[])
  useEffect(() => { const s = useStore.getState(); if (s.undoReady && s.canvasDiskState !== 'corrupt') replacePins(settlePins(getPins(), frames, new Set(tabs.flatMap((t) => collectLeaves(t.root as never).map((l) => l.id))))) }, []) // eslint-disable-line react-hooks/exhaustive-deps -- 只在面板打开时清一次已经没了的；画布还没载入完 / 存档坏了时节点都「不在」，不清
  const pendingFly = useRef<{ to: 'chip' | 'row'; key: string; from: DOMRect; clone: HTMLElement } | null>(null)
  const startFly = (tile: Element | null | undefined, to: 'chip' | 'row', key: string): void => {
    if (!tile) { pendingFly.current = null; return }
    pendingFly.current = { to, key, from: tile.getBoundingClientRect(), clone: tile.cloneNode(true) as HTMLElement }
  }
  const chipKey = chips.map((c) => c.leafId).join('|')
  useLayoutEffect(() => {
    const f = pendingFly.current
    pendingFly.current = null
    if (!f || !panelRef.current) return
    const esc = (v: string): string => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(v) : v)
    const target = f.to === 'chip' ? panelRef.current.querySelector<HTMLElement>(`[data-pin="${esc(f.key)}"]`) : panelRef.current.querySelector<HTMLElement>(`[data-row="${esc(f.key)}"]`)
    return target ? flyTileTo(f.from, f.clone, target) : undefined
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chipKey])
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; leafId: string; taskId: string } | null>(null)
  // 行菜单的关闭：点菜单外面、按 Esc（只关菜单，不连带把整个面板关掉）；原来只有 mouseleave，鼠标没进过菜单它就一直挂着
  useEffect(() => {
    if (!rowMenu) return
    const down = (e: PointerEvent): void => { if (!(e.target as Element | null)?.closest?.('.sp-rowmenu')) setRowMenu(null) }
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setRowMenu(null) } }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true) }
  }, [rowMenu])
  const shown = rows.filter((r) => spaceById.has(r.spaceId) && !pinnedTasks.has(r.ptyId))
  // 专注模式：待处理（已完成 + 待审批）收进底栏那一摞，在跑的留在列表里；行仍然都渲染，收起的只是折成 0 高
  const focus = useFocusMode()
  const { held } = partitionFocus(shown, focus)
  const heldIds = new Set(held.map((r) => r.ptyId))
  const counts = heldCounts(held)
  const panelRef = boxRef
  const heldKey = held.map((r) => r.ptyId).join('|')
  const prevHeld = useRef<Set<string> | null>(null)
  useLayoutEffect(() => {
    const prev = prevHeld.current
    prevHeld.current = new Set(heldIds)
    if (!prev || !panelRef.current) return // 面板刚打开时就已经收着的：直接是收起的样子，不飞
    const entering = held.filter((r) => !prev.has(r.ptyId)).map((r) => r.ptyId).reverse() // 自下而上
    return entering.length ? flyIntoStack(panelRef.current, entering) : undefined
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heldKey])
  // 最多露 --st-rows 行，多的在列表里滚；底下还有没露出的行时（data-more）末尾渐隐，提示还能往下滚（同空间下拉的做法）
  const listRef = useRef<HTMLDivElement | null>(null)
  const [more, setMore] = useState(false)
  const syncMore = (): void => {
    const el = listRef.current
    if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 2)
  }
  useLayoutEffect(syncMore, [shown.length, openFiles])
  /** 按行的类型分流：真终端才 focusTerminal，团队申请走 reviewJoinRequest */
  const openRow = (r: StatusRow): void => {
    const a = rowAction(r)
    if (a.type === 'terminal') focusTerminal(a.ptyId)
    else if (a.type === 'team-task') {
      // 先切空间、再开面板（面板在 activeSpace 不等于它的 spaceId 时会自动关）；切空间前先问报忙的插件面板
      switchSpaceConfirmed(a.spaceId, () => { useStore.getState().setActiveSpace(a.spaceId); openTaskWindow(a.spaceId, a.memberId, { scrollTo: a.scrollTo }) })
    } else useStore.getState().reviewJoinRequest(a.spaceId, a.reqId)
  }
  const rowEl = (r: StatusRow, i: number): JSX.Element => {
    const go = (): void => { openRow(r); onClose() }
    const team = r.kind === 'team-task' || r.kind === 'team-approval'
    // 团队任务：每个空间一行；团队加入申请：只在这里露出。点行或「查看」→ 切到团队空间（不弹窗，批准弹窗由用户在团队空间里打开）
    const title = r.kind === 'team-task' ? tr('teamTasks.status.row', { n: String(r.teamTaskN ?? 0) }) : r.kind === 'team-approval' ? tr('teamspace.status.joinRow', { name: r.term }) : r.term
    const l2 = [r.bot ? tr('teamUi.bot.picture.badge') : '', restoredInfo[r.ptyId]?.kind === 'unfinished' ? tr('status.interrupted') : '', (r.bot && botLine(r)) || (r.project.trim() === r.term.trim() ? '' : r.project), r.spaceId !== activeId ? tr('spaces.status.goTo', { space: spaceName(spaceById.get(r.spaceId)!) }) : ''].filter(Boolean).join(' · ')
    // 只有 agent 对话行有头像与模型；Bot 行与团队两种行拿到 null，长相不变
    const ag = r.bot || team ? null : rowAgentOf(r, live, briefs, cardOf)
    return (
      <div key={r.ptyId} className="sp-sgroup" data-row={r.ptyId} data-shut={heldIds.has(r.ptyId) ? '' : undefined} {...(heldIds.has(r.ptyId) ? ({ inert: '' } as object) : {})}>
      <div className="sp-sgroup-in">
        <div className="sp-srow-wrap" data-s={r.state} data-pop-item style={{ '--i': i } as CSSProperties} onContextMenu={team ? undefined : (e) => { const leaf = locate(r.ptyId, { tabs, frames, projects })?.leafId; if (!leaf) return; e.preventDefault(); const b = (boxRef.current as HTMLElement).getBoundingClientRect(); setRowMenu({ x: e.clientX - b.left, y: e.clientY - b.top, leafId: leaf, taskId: r.ptyId }) }}>
          <i className="sp-fx" aria-hidden="true" />
          <button className="sp-srow" onClick={go}>
            {r.bot?<span className="sp-status-bot"><BotIdentityMark {...r.bot} showName showBadge={false} framePortrait={face=><StatusDango state={r.state} attention={r.attention && r.state==='running'} portrait={face}/>}/></span>:<StatusDango state={r.state} attention={r.attention && r.state === 'running'} />}
            <span className="sp-srow-tx">
              <span className="sp-srow-l1">
                {ag && <StatusRowFace cli={ag.cli} card={ag.card} model={ag.model} still={still} />}
                <span className="sp-srow-term">{title}</span>
                {ag && r.leafId && <StatusRowModel leafId={r.leafId} model={ag.model} />}
              </span>
              {l2 && <span className="sp-srow-l2">{l2}</span>}
            </span>
          </button>
          {team ? (
            <span className="sp-ibs"><button className="ui-btn ui-btn--sm" onClick={go}>{tr('teamspace.status.review')}</button></span>
          ) : r.artifacts.length > 0 && (
            // 子项只留一个 icon，挂在对话行右端：汇报文件（带数量），点它展开列表和「全部标为已读」。
            // 口径（2026-10-15 统一）：对这条任务真实点击选中 / 键盘输入过 = 整条一起已读，没有「回复已读、文件未读」的中间态，
            // 所以不再有单独的「AI 回复」图标（见 status/artifacts.ts 头注释）。
            <span className="sp-ibs">
              <button className={`sp-ib${openFiles[r.ptyId] ? ' on' : ''}`} title={tr('spaces.status.sub.files', { n: r.artifacts.length })} aria-label={tr('spaces.status.sub.files', { n: r.artifacts.length })} aria-expanded={!!openFiles[r.ptyId]} onClick={() => setOpenFiles((o) => ({ ...o, [r.ptyId]: !o[r.ptyId] }))}>
                <FileIcon size={16} /><b className="sp-ib-n">{r.artifacts.length}</b><i className="sp-ib-dot" />
              </button>
            </span>
          )}
        </div>
        {r.crew && <CrewRows waiting={r.crew.waiting} briefs={briefs} cardOf={cardOf} still={still} onClose={onClose} />}
        {!team && r.artifacts.length > 0 && openFiles[r.ptyId] && (
          <div className="sp-ssub">
            <div className="sp-ssub-h">
              <span>{tr('spaces.status.sub.files', { n: r.artifacts.length })}</span>
              <button className="sp-ssub-all" onClick={() => useStore.getState().readAllPty(r.ptyId)}>{tr('spaces.status.sub.readAll')}</button>
            </div>
            {r.artifacts.map((a) => (
              <button key={a.nodeId} className="sp-ssub-row" title={tr('spaces.status.sub.openFile', { title: a.title })} onClick={() => {
                const st = useStore.getState()
                st.dismissPtyArtifact(r.ptyId, a.nodeId)
                if (st.viewMode !== 'canvas') st.setViewMode('canvas')
                st.focusCanvasNode(a.frameId, a.nodeId, { fit: true })
                onClose()
              }}>
                <i className="sp-dot done" />
                <span className="sp-srow-term">{a.title}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      </div>
    )
  }
  // 面板三页：状态 · 最近结束（底栏左边那颗）· 收起的通知（底栏右边的铃铛）。没有任何状态行时打开就是最近结束，不给一块空面板
  const home = rows.length === 0 ? 'recent' : 'now'
  const [page, setPage] = useState<'now' | 'recent' | 'notes'>(home)
  const view = page === 'notes' && tray.length === 0 ? home : page // 通知都移走了：铃铛没了，跟着翻回去
  const recent = view === 'recent'
  // 拨专注开关是冲着状态行去的：翻回状态，看得见行收进底栏那一摞
  const [focusWas, setFocusWas] = useState(focus)
  if (focusWas !== focus) { setFocusWas(focus); if (rows.length) setPage('now') }
  const swapLabel = tr(recent ? 'status.recent.back' : 'status.recent.open')
  const hintId = useId()
  const bellRef = useRef<HTMLButtonElement>(null), pageRef = useRef<HTMLButtonElement>(null)
  const [hintAnchor, setHintAnchor] = useState<HTMLButtonElement | null>(null)
  const clearHint = (button: HTMLButtonElement): void => setHintAnchor((old) => old === button ? null : old)
  const MAX_MINIS = tray.length > 0 ? 4 : 6 // 右边多了铃铛，那一摞少放两只，不然英文下会挤出底栏
  // 聚光网格（spaces.css .sp-fx）：光斑跟着指针走，按下处荡开一圈亮线。只写 CSS 变量，不触发 React 重渲
  const rowFxMove = (e: React.PointerEvent): void => { const w = rowWrapOf(e.target); if (w) rowFxPoint(w, e.clientX, e.clientY, '--mx', '--my') }
  const rowFxPress = (e: React.PointerEvent): void => { const w = rowWrapOf(e.target); if (w) rowFxPulse(w, e.clientX, e.clientY) }
  return (
    <div className="sp-pop sp-status" ref={boxRef} style={popStyle} onPointerMove={rowFxMove} onPointerDown={rowFxPress} data-pop>
      <div className="sp-pop-h">{view === 'notes' ? tr('status.tray.chip', { n: tray.length }) : recent ? tr('status.recent.title') : focus && counts.total > 0 ? tr('status.focus.held', { n: counts.total }) : tr('spaces.status.title')}</div>
      <MotionDisclosure open={view === 'now'} id={`${hintId}-now`} className="sp-view">
        {rows.length === 0 && chips.length === 0 && <div className="sp-recent-none">{tr('status.recent.idle')}</div>}
        <div className="sp-status-list" ref={(el) => { listRef.current = el; if (el) syncMore() }} onScroll={syncMore} onTransitionEnd={syncMore} data-more={more ? '' : undefined}>
          {shown.map(rowEl)}
        </div>
      </MotionDisclosure>
      <MotionDisclosure open={recent} id={`${hintId}-recent`} className="sp-view">
        <RecentChats live={live} briefs={briefs} cardOf={cardOf} still={still} onClose={onClose} />
      </MotionDisclosure>
      <MotionDisclosure open={view === 'notes'} id={`${hintId}-notes`} className="sp-view">
        <NoticeList items={tray} onClose={onClose} onRemove={() => (tray.length > 1 ? bellRef : pageRef).current?.focus({ preventScroll: true })} />
      </MotionDisclosure>
      {chips.length > 0 && (() => {
        const { shown: cs, more } = splitChips(chips)
        return (
          <div className="sp-pins" role="group" aria-label={tr('status.pin.strip')}>
            {cs.map((c) => {
              const sp = spaces.find((x) => x.id === spaceIdOf(useStore.getState(), c.projectId, c.frameId))
              const tip = hintAnchor?.dataset.pin === c.leafId ? hintAnchor : null
              return (
                <button key={c.leafId} className="sp-pin" data-pin={c.leafId} aria-label={`${c.name} · ${tr(STATUS_DANGO_LABEL[c.state])}`}
                  aria-describedby={tip ? hintId : undefined}
                  onPointerEnter={(e) => { if (e.pointerType !== 'touch') setHintAnchor(e.currentTarget) }}
                  onPointerLeave={(e) => { if (!e.currentTarget.matches(':focus-visible')) clearHint(e.currentTarget) }}
                  onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) setHintAnchor(e.currentTarget) }}
                  onBlur={(e) => clearHint(e.currentTarget)}
                  onClick={() => { focusLeaf(c); onClose() }} onContextMenu={(e) => { e.preventDefault(); startFly(e.currentTarget.querySelector('.st-dg'), c.taskId ? 'row' : 'chip', c.taskId ?? ''); setPinned(c.pin, false) }}>
                  {c.bot?<BotIdentityMark {...c.bot} showBadge={false} framePortrait={face=><StatusDango state={c.state} attention={c.attention && c.state==='running'} pinned portrait={face}/>}/>:<StatusDango state={c.state} attention={c.attention && c.state === 'running'} size={28} pinned />}
                  {tip && <PinHint id={hintId} anchor={tip}>
                    <b>{c.name}</b>
                    {c.frameName && <span>{tr('status.pin.frame', { name: c.frameName })}</span>}
                    {sp && <span>{tr('status.pin.space', { name: spaceName(sp) })}</span>}
                    <span className="sp-pin-st" data-st={c.state}>{tr(STATUS_DANGO_LABEL[c.state])}</span>
                    <i>{tr('status.pin.cancelHint')}</i>
                  </PinHint>}
                </button>
              )
            })}
            {more > 0 && <b className="sp-stack-more">+{more}</b>}
          </div>
        )
      })()}
      {rowMenu && (
        <PopExit><div className="sp-rowmenu" data-esc-claim role="menu" style={{ left: rowMenu.x, top: rowMenu.y }} onMouseLeave={() => setRowMenu(null)}>
          <button role="menuitem" onClick={() => { startFly(boxRef.current?.querySelector(`[data-row="${rowMenu.taskId}"] .st-dg`), 'chip', rowMenu.leafId); setPinned(pinIdOf(rowMenu.leafId, frames), true); setRowMenu(null) }}>{tr('status.pin.add')}</button>
        </div></PopExit>
      )}
      <div className="sp-focus">
        <button ref={pageRef} className="ui-btn ui-btn--icon ui-btn--sm" data-testid="sp-recent-toggle" data-tip={swapLabel} aria-label={swapLabel} onClick={() => setPage(recent ? 'now' : 'recent')}>
          <SwapIcon id={recent ? 'now' : 'recent'}>{recent ? <ListIcon size={14} /> : <ClockIcon size={14} />}</SwapIcon>
        </button>
        <span className="sp-focus-lab">{tr('status.focus.label')}</span>
        {counts.total > 0 && (
          <span className="sp-stack" title={tr('status.focus.stackTip', { done: counts.done, approval: counts.approval })}>
            {held.slice(0, MAX_MINIS).map((r) => (
              <span key={r.ptyId} className="sp-stack-mini" data-mini={r.ptyId}>{r.bot?<BotIdentityMark {...r.bot} showBadge={false}/>:<StatusDango state={r.state} size={24} badge={false} />}</span>
            ))}
            {held.length > MAX_MINIS && <b className="sp-stack-more">+{held.length - MAX_MINIS}</b>}
          </span>
        )}
        <Switch size="sm" className="sp-focus-sw" checked={focus} onChange={(e) => setFocusMode(e.target.checked)} aria-label={tr('status.focus.aria')} />
        {tray.length > 0 && (
          <button ref={bellRef} className="ui-btn ui-btn--sm sp-focus-bell" data-testid="sp-notes-toggle" data-kind={trayTone(tray)} aria-pressed={view === 'notes'}
            data-tip={view === 'notes' ? undefined : tr('status.tray.chip', { n: tray.length })} aria-label={tr('status.tray.chip', { n: tray.length })} onClick={() => setPage(view === 'notes' ? home : 'notes')}>
            <BellIcon size={14} aria-hidden="true" />{tray.length}
          </button>
        )}
      </div>
    </div>
  )
}
