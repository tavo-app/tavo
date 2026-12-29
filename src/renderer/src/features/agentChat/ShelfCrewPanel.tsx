import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { SessionBrief } from '../../../../shared/agentChat'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import {
  scopedCrew,
  crewAsking,
  crewFits,
  crewRoundGroups,
  crewStatus,
  heardBriefs,
  type ArchivedBatch,
  type CrewArchive,
  type CrewFileRef,
  type CrewFilter,
  type CrewRoundGroup,
  type ShelfBatch,
  type DispatchOrigin
} from '../../../../shared/shelfCrew'
import { belongsToProject } from '../../../../shared/teamWorktree'
import { useT } from '../../i18n'
import { roleText } from '../../roleText'
import { useStore } from '../../store'
import { BoardIcon, ChevronRightIcon, ClockIcon, UsersIcon } from '../../ui/Icons'
import { RoleFace } from '../../ui/mascot/RoleFace'
import { roleFaceOf } from '../../ui/mascot/roleFaceOf.ts'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure.tsx'
import { SmoothWidth } from '../../ui/motion/SmoothWidth.tsx'
import { SwapText } from '../../ui/motion/SwapText.tsx'
import { useFocusKept } from '../../ui/useFocusKept'
import { useRoleCardOf } from '../team/useRoleCardOf'
import { isPluginRoleId } from '../team/pluginRoles'
import { buildTeamTree, batchEveryone, memberTone } from '../team/teamTreeModel'
import { useTeamBriefs } from '../team/useTeamBriefs'
import { useRoster, useRosterStamp } from '../team/useRosterTasks'
import { openProjectBoard } from '../team/openProjectBoard'
import type { ShelfFeed, ShelfUiFeed } from './conversationShelfFeed'
import { CrewStatusMark } from './CrewStatusMark'
import { usePublishCrew } from './crewView.ts'
import { CrewBatchBar, CrewBatchTools } from './ShelfCrewBatch'
import { ShelfCrewMember } from './ShelfCrewMember'
const EMPTY: SessionBrief[] = []
const EMPTY_ARCHIVE: CrewArchive = { batches: [], receipts: [] }
type CrewRead = () => Promise<{ ok: true; value: CrewArchive } | { ok: false }>
export function useShelfCrew(feed: ShelfFeed, cwd: string, sid: string | undefined, shown: boolean): CrewModel {
  const projectPath = useStore((s) => s.projects.find((p) => p.id === feed.ctx.projectId)?.path) ?? cwd
  const read = useCallback<CrewRead>(() => window.api.assetShelf.crew(feed.ctx), [feed])
  const model = useCrewModel({
    feed,
    origin: feed.ctx,
    projectPath,
    sid,
    shown,
    known: feed.hasCrew || feed.dispatches.length > 0,
    dispatches: feed.dispatches,
    revision: feed.crewRevision,
    read
  })
  usePublishCrew(feed.ctx.leafId, model.batches)
  return model
}
/** 协作页签的数据：派过哪几批、每位成员此刻怎样。普通对话与项目 Bot（features/projectBot/BotCrew.tsx）只差三样 ——
 *  归属（`origin`）、派他的会话（`sid`）、归档从哪读（`read`，调用方固定住同一个函数）；其余同一套，别各写一份 */
export function useCrewModel({
  feed,
  origin,
  projectPath,
  sid,
  shown,
  known,
  dispatches,
  revision,
  read
}: {
  feed: ShelfUiFeed
  origin: DispatchOrigin
  projectPath: string
  sid: string | undefined
  shown: boolean
  /** 已经知道它派过人；否则要等看到它名下有活着的成员才去读归档 */
  known: boolean
  dispatches: readonly ArchivedBatch[]
  revision: number
  read: CrewRead
}) {
  const briefs = useTeamBriefs() ?? EMPTY
  const members = useMemo(
    () => briefs.filter((b) => b.owner === 'team' && belongsToProject(b.cwd, projectPath)),
    [briefs, projectPath]
  )
  const eligible = shown && (known || members.some((m) => !!sid && m.parentId === sid))
  // `asked` = 读归档那一刻有哪几批人：之后才冒出来的，等下一次读完再画（heardBriefs）。读不到也算问过
  const [{ archive, asked }, set] = useState({ archive: EMPTY_ARCHIVE, asked: new Set<string>() })
  const stamp = members
    .map((b) => [b.id, b.batchId, b.teamTask?.state, b.teamTask?.delivered?.paths.join('|')].join(':'))
    .join(';')
  const rosterStamp = useRosterStamp()
  useEffect(() => {
    if (!eligible) return
    let live = true
    const present = new Set(members.map((b) => b.batchId ?? ''))
    const got = (value: CrewArchive): void => {
      if (live) set({ archive: value, asked: present })
    }
    void read().then(
      (r) => got(r.ok ? r.value : EMPTY_ARCHIVE),
      () => got(EMPTY_ARCHIVE)
    )
    return () => {
      live = false
    }
  }, [read, eligible, stamp, revision, rosterStamp])
  const batches = useMemo(() => {
    const saved = new Set(archive.batches.map((b) => b.id))
    const told = [...archive.batches, ...dispatches.filter((b) => !saved.has(b.id))]
    return scopedCrew(
      origin,
      told,
      null,
      heardBriefs(briefs, told, asked),
      projectPath,
      sid ?? null,
      archive.receipts,
      performance.timeOrigin,
      Date.now()
    )
  }, [origin, dispatches, archive, asked, briefs, projectPath, sid])
  const stateKey = JSON.stringify(
    batches.map((b) => [
      b.id,
      b.roles.map((r) => [
        r.role,
        r.receipt?.state,
        r.receipt?.progress?.step,
        r.receipt?.delivered?.paths,
        r.live?.busy,
        r.live?.ended,
        r.live?.attention
      ])
    ])
  )
  const prev = useRef<{ key: string; read: boolean } | null>(null)
  useEffect(() => {
    // First disk/IPC hydration is silent; subsequent real live member transitions may light a dot — so may the first
    // dispatch of a chat whose archive was already read and had none.
    if (!eligible) return
    const was = prev.current
    if (batches.length && was && was.key !== stateKey && (was.read || was.key !== '[]')) {
      let h = 0
      for (const c of stateKey) h = (Math.imul(31, h) + c.charCodeAt(0)) | 0
      feed.note('crew', 'state:' + h)
    }
    prev.current = { key: stateKey, read: archive !== EMPTY_ARCHIVE }
  }, [feed, eligible, stateKey, batches.length, archive])
  const batchKey = useMemo(
    () => [...new Set(members.map((b) => b.batchId).filter(Boolean))].sort().join(','),
    [members]
  )
  const { roster, asked: rosterAsked } = useRoster(eligible && batches.length ? projectPath : '', batchKey)
  const tree = useMemo(
    () =>
      batches.length
        ? buildTeamTree(heardBriefs(briefs, roster?.batches ?? [], rosterAsked), projectPath, roster)
        : null,
    [!!batches.length, briefs, projectPath, roster, rosterAsked]
  )
  const lead = tree?.batches[0],
    actors = lead ? batchEveryone(lead) : EMPTY
  return {
    projectPath,
    batches,
    /** 此刻还有会话的各批（整个项目的，同看板）与花名册：这段对话派的那几批拿它画进度、花费、叫停 */
    tree,
    roster,
    actors,
    /** 这一批还在等别人验收、没开工的几位：看板上的总数要算上他们，同下面「已交付 1/2」一个分母 */
    waiting: lead?.pending.length ?? 0,
    goal: roster?.batches.find((b) => b.id === lead?.id)?.goal ?? ''
  }
}
export type CrewModel = ReturnType<typeof useCrewModel>
/** 窄轨上「协作」钮里的缩略图 */
export function BoardSketch({ model }: { model: CrewModel }): JSX.Element {
  const team = model.actors.slice(0, 4),
    wide = 160,
    start = 30,
    cw = (wide - start - 6) / Math.max(1, team.length)
  return (
    <svg
      className="cs-board-sketch"
      viewBox="0 0 160 62"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      data-board-actors={model.actors.length}
    >
      <rect width="160" height="62" rx="4" className="cs-sk-bg" />
      <rect x="3" y="4" width="24" height="54" rx="2" className="cs-sk-node" />
      {[10, 16, 22, 28, 34, 40].map((y) => (
        <path key={y} d={'M7 ' + y + 'h14'} className="cs-sk-wire" />
      ))}
      {team.length > 0 ? (
        <>
          <rect x="78" y="8" width="30" height="9" rx="3" className="cs-sk-node" />
          <path d="M85 12h15" className="cs-sk-wire" />
          {team.map((m, i) => {
            const x = start + cw * i + 1,
              cx = x + (cw - 3) / 2,
              tone = memberTone(m, Date.now()).tone
            return (
              <g key={m.id} data-tone={tone}>
                <path d={'M93 17v7H' + cx + 'v8'} className="cs-sk-wire cs-sk-link" />
                <rect x={x} y="32" width={cw - 3} height="17" rx="3" className="cs-sk-node" />
                <circle cx={x + 5} cy="38" r="2" className="cs-sk-dot" />
                <path
                  d={
                    'M' +
                    (x + 10) +
                    ' 38h' +
                    Math.max(1, cw - 18) +
                    ' M' +
                    (x + 4) +
                    ' 44h' +
                    Math.max(1, cw - 13)
                  }
                  className="cs-sk-wire"
                />
              </g>
            )
          })}
        </>
      ) : (
        <path d="M70 26h48m-39 6h30" className="cs-sk-wire" />
      )}
    </svg>
  )
}
/** 正在等用户的几位，按页面上从上到下的次序。打开这一页就先展开第一位：人多半是被「有成员在等你」叫过来的 */
const askingIn = (rounds: CrewRoundGroup[]) =>
  rounds.flatMap((g, i) =>
    g.batches.flatMap((b) =>
      b.roles
        .filter((r) => crewStatus(r) === 'asking')
        .map((r) => ({ i, key: g.key, batchId: r.batchId ?? b.id, role: r.role }))
    )
  )
export function ShelfCrewPanel({
  model,
  frameId,
  openFile,
  returnTo,
  actions,
  graph,
  filter,
  onFilter,
  moreBelow = false
}: {
  model: CrewModel
  /** 凸起里选中的那一类（状态在 ConversationShelf） */
  filter: CrewFilter
  onFilter: (f: CrewFilter) => void
  /** 下面还接着别的派工、里面有这一类的（Bot 的文字派工）：这里一个没有也不写「没有」 */
  moreBelow?: boolean
  /** 这段对话在哪个 Frame 里：协作预算记在它上面。没有就不显示预算 */
  frameId?: string
  openFile: (ref: CrewFileRef, name: string) => void
  returnTo: CrewFileRef | null
  /** 放进面板标题行右边：等你的几位、关系图（只有 Bot 给）、项目看板 */
  actions?: (content: ReactNode) => ReactNode
  graph?: ReactNode
}): JSX.Element {
  const tr = useT(),
    // 成员行的头像按 id 找角色卡；只有哪位成员真套了插件岗位才去取插件列表
    cardOf = useRoleCardOf(model.batches.some((b) => b.roles.some((r) => isPluginRoleId(r.roleId))))
  const uid = useId()
  const rounds = useMemo(() => crewRoundGroups(model.batches), [model.batches])
  const [first] = useState(() => askingIn(rounds)[0])
  const [openKey, pickRound] = useState<string | null>(() => first?.key ?? rounds[0]?.key ?? null)
  const [selected, pickRole] = useState<{ batchId: string; role: string } | null>(first ?? null)
  const [limit, setLimit] = useState(() => (first?.i ?? 0) + 1)
  // 选了一类：只留有这一类成员的几轮，全列出来（不收进「更早」）；每轮标题上的 1/3 仍是整轮的数
  const listed =
    filter === 'all' ? rounds.slice(0, limit) : rounds.filter((g) => g.batches.some((b) => b.roles.some((r) => crewFits(filter, crewStatus(r)))))
  const [shownFor, setShownFor] = useState(filter)
  if (shownFor !== filter) {
    // 换了一类：原来展开的那一轮不在里面（或都收着），就展开第一轮，不让人对着一排收起的标题
    setShownFor(filter)
    if (!listed.some((g) => g.key === openKey)) pickRound(listed[0]?.key ?? null)
  }
  const activeKey = openKey && !listed.some((g) => g.key === openKey) ? listed[0]?.key : openKey
  const region = useRef<HTMLDivElement>(null),
    board = useRef<HTMLButtonElement>(null),
    handled = useRef<CrewFileRef | null>(null)
  const pendingFocus = useRef<{ batchId: string; role: string } | null>(null)
  // `onFilter` is a state setter wherever this panel is used, so the effect below runs once per receipt, not per render
  const show = useCallback((p: { i: number; key: string; batchId: string; role: string }): void => {
    const who = { batchId: p.batchId, role: p.role }
    pendingFocus.current = who
    // 要看的这一位得在页面上：不管现在筛的是哪一类
    onFilter('all')
    setLimit((n) => Math.max(n, p.i + 1))
    pickRound(p.key)
    pickRole(who)
  }, [onFilter])
  const asking = crewAsking(model.batches),
    lastAsking = useRef(0)
  // 都处理完了：芯片淡出去的那一下照旧写着原来的数，不先跳成 0
  if (asking) lastAsking.current = asking
  /** 一次一位往下走；已经展开着一位，就到他后面那位 */
  const showAsking = (): void => {
    const all = askingIn(rounds),
      at = all.findIndex((p) => p.batchId === selected?.batchId && p.role === selected.role)
    if (all.length) show(all[(at + 1) % all.length])
  }
  // 有会话的批次才有进度与叫停；协作预算是整个项目的，只挂在最新的那一批上
  const live = new Map(model.tree?.batches.map((b) => [b.id, b]))
  const newest = model.batches.find((b) => live.has(b.id))?.id
  // The file tab can outlive a different choice in the crew panel. Reopen the
  // exact dispatch + role, not the last displayed name (names can repeat).
  useLayoutEffect(() => {
    if (!returnTo || handled.current === returnTo) return
    handled.current = returnTo
    const at = rounds.findIndex((g) =>
      g.batches.some((b) =>
        b.roles.some((r) => (r.batchId ?? b.id) === returnTo.batchId && r.role === returnTo.role)
      )
    )
    if (at < 0) {
      board.current?.focus()
      return
    }
    show({ i: at, key: rounds[at].key, batchId: returnTo.batchId, role: returnTo.role })
  }, [rounds, returnTo, show])
  useLayoutEffect(() => {
    const requested = pendingFocus.current
    if (!requested) return
    const row = [
      ...(region.current?.querySelectorAll<HTMLButtonElement>('[data-crew-role][aria-expanded="true"]') ?? [])
    ].find((el) => el.dataset.crewRoleBatch === requested.batchId && el.dataset.crewRole === requested.role)
    if (row && !row.closest('[hidden],[inert]')) {
      pendingFocus.current = null
      row.focus({ preventScroll: true })
      row.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [returnTo, selected, activeKey, limit, filter])
  // 答完的卡、叫停以后的「⋯」自己没了：焦点落回那位成员的行、这一批的标题，都不在了就到看板入口
  useFocusKept(region, (gone) => [
    gone.closest('.cs-person')?.querySelector<HTMLElement>('[data-crew-role]'),
    gone.closest('.cs-round')?.querySelector<HTMLElement>('[data-crew-round]'),
    board.current
  ])
  const boardTip = [
    tr('chat.workbar.boardTitle'),
    model.actors.length &&
      tr('chat.workbar.boardCount', {
        n: model.actors.filter((m) => m.teamTask?.state === 'accepted').length,
        total: model.actors.length + model.waiting
      })
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className="cs-library cs-crew" data-crew-panel="" ref={region}>
      {actions?.(
        <>
          {/* 一直占着这一格（没人等时看不见、点不到），有人停下来等用户时淡进来，旁边的图标不跟着挪 */}
          <button type="button" className="ui-chip ui-chip--status ui-chip--warn" data-crew-asking={asking} onClick={showAsking}>
            <SmoothWidth>
              <SwapText text={tr('teamUi.tree.waitingN', { n: lastAsking.current })} />
            </SmoothWidth>
          </button>
          {graph}
          <button
            ref={board}
            type="button"
            data-shelf-board=""
            aria-haspopup="dialog"
            aria-label={boardTip}
            data-tip={boardTip}
            onClick={() => openProjectBoard({ cwd: model.projectPath, frameId })}
          >
            <BoardIcon size={16} />
          </button>
        </>
      )}
      {!listed.length && !moreBelow && (
        <div className="cs-empty" role="status" data-crew-none="">
          <UsersIcon size={20} />
          <p>{tr('chat.shelf.crewNone')}</p>
        </div>
      )}
      <div className="cs-rounds">
        {listed.map((g) => {
          const open = g.key === activeKey,
            first = g.batches[0]
          const roundTitle = g.round ? tr('chat.workbar.round', { n: g.round }) : tr('chat.workbar.noRound')
          const title = g.batches.length === 1 ? first.goal || tr('chat.workbar.dispatch') : roundTitle
          // 第几轮、派了几批只在悬停里：标题就是这一轮要办的事
          const tip = [
            g.round ? roundTitle : new Date(first.at).toLocaleDateString(),
            g.batches.length > 1 && tr('chat.workbar.batchCount', { n: g.batches.length })
          ]
            .filter(Boolean)
            .join(' · ')
          const tools = (b: ShelfBatch): JSX.Element | null =>
            open && live.has(b.id) ? (
              <CrewBatchTools batch={live.get(b.id)!} cwd={model.projectPath} frameId={b.id === newest ? frameId : undefined} />
            ) : null
          const bar = (b: ShelfBatch): JSX.Element | null =>
            live.has(b.id) ? <CrewBatchBar batch={live.get(b.id)!} roster={model.roster} /> : null
          return (
            <section key={g.key} className="cs-round" data-crew-section={g.key}>
              <div className="cs-round-top">
                <button
                  type="button"
                  className="cs-round-head"
                  data-crew-round={g.key}
                  aria-expanded={open}
                  data-tip={tip}
                  onClick={() => {
                    pickRound(open ? null : g.key)
                    pickRole(null)
                  }}
                >
                  {rounds.length > 1 && <ChevronRightIcon size={12} className="cs-turn-chevron" />}
                  <b className="cs-round-title" dir="auto">
                    {title}
                  </b>
                  <span className="cs-round-count" role="img" aria-label={tr('chat.workbar.handOffCount', { n: g.handedOff, total: g.total })}>
                    {g.handedOff}/{g.total}
                  </span>
                </button>
                {g.batches.length === 1 && tools(first)}
              </div>
              {open &&
                g.batches.filter((b) => filter === 'all' || b.roles.some((r) => crewFits(filter, crewStatus(r)))).map((b) => (
                  <div className="cs-dispatch" key={b.id} data-crew-batch={b.id}>
                    {g.batches.length > 1 && (
                      <div className="cs-round-top">
                        <h4 className="cs-dispatch-title">{b.goal || tr('chat.workbar.dispatch')}</h4>
                        {tools(b)}
                      </div>
                    )}
                    {bar(b)}
                    {b.roles.map((role, i) => {
                      if (!crewFits(filter, crewStatus(role))) return null
                      // 角色卡含插件岗位（cardOf）；没套卡、卡不在了时名字用派活时写的那个，头像是团子脸
                      const card = cardOf(role.roleId)
                      const name = card ? roleText(card, 'name') || role.role : role.role
                      // 并进来的人（到点开工、在面板上加的）真正在另一批里：选中、打开文件都按那一批认，两批会有重名的人
                      const batchId = role.batchId ?? b.id
                      const tone = crewStatus(role),
                        detail = selected?.batchId === batchId && selected.role === role.role
                      const engine = role.live ?? role,
                        bodyId = uid + '-' + b.id + '-' + i
                      return (
                        // 成员自己往下派的人列在它下面，往里缩一级；筛着的时候上级多半不在页面上，不缩
                        <div
                          className={'cs-person' + (role.under && filter === 'all' ? ' is-under' : '')}
                          key={batchId + ':' + role.role}
                          data-crew-under={role.under}
                        >
                          <button
                            type="button"
                            className="cs-person-row"
                            data-crew-role={role.role}
                            data-crew-role-batch={batchId}
                            aria-expanded={detail}
                            aria-controls={detail ? bodyId : undefined}
                            onClick={() => pickRole(detail ? null : { batchId, role: role.role })}
                          >
                            {/* 行首是这位套的角色的头像（原来是按岗位挑的线条图标）；在跑时灯闪、眼睛左右看 */}
                            <RoleFace {...roleFaceOf(card)} state={tone === 'running' ? 'run' : 'idle'} />
                            <span className="cs-person-copy">
                              <span
                                className="cs-person-name"
                                data-tip={
                                  engine.cli &&
                                  [agentDisplayName(engine.cli), engine.model].filter(Boolean).join(' · ')
                                }
                              >
                                <b>{name}</b>
                              </span>
                              {role.task && <small>{role.task}</small>}
                            </span>
                            <CrewStatusMark status={tone} progress={role.receipt?.progress} />
                          </button>
                          <MotionDisclosure open={detail} id={bodyId}>
                            {() => (
                              <ShelfCrewMember
                                role={role}
                                name={name}
                                openFile={(index, file) => openFile({ batchId, role: role.role, index }, file)}
                              />
                            )}
                          </MotionDisclosure>
                        </div>
                      )
                    })}
                  </div>
                ))}
            </section>
          )
        })}
      </div>
      {rounds.length > 1 && filter === 'all' && (
        <button
          type="button"
          className="cs-link"
          data-crew-older=""
          onClick={() => {
            if (limit >= rounds.length) {
              if (rounds.findIndex((g) => g.key === activeKey) >= 1) {
                pickRound(rounds[0].key)
                pickRole(null)
              }
              setLimit(1)
            } else setLimit((n) => n + 8)
          }}
        >
          <ClockIcon size={12} />
          {limit >= rounds.length
            ? tr('chat.workbar.lessGroups')
            : tr('chat.workbar.olderGroups', { n: rounds.length - limit })}
        </button>
      )}
    </div>
  )
}
