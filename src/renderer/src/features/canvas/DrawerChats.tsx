import { memo, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import type { AgentRole } from '../../../../shared/types'
import type { SessionBrief } from '../../../../shared/agentChat'
import type { HistorySummary } from '../../../../shared/historyCatalog'
import type { T } from '../../../../shared/i18n/index.ts'
import { useT } from '../../i18n.ts'
import { ConversationRow } from '../../ui/ConversationRow'
import { ChevronRightIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { chatRowMetaOf, type ChatRowMeta } from '../agentChat/chatRowMeta.ts'
import type { ChatLive } from '../agentChat/chatLive.ts'
import { chatTitleFrom } from '../agentChat/chatTitle.ts'
import { isBotTaskId } from '../status/botActivity.ts'
import { rowStatusOf, termStatusLook, type HistoryItem, type HistoryRow } from '../workspace/sessionRows.ts'
import { drawerHistory, type DrawerChatEntry, type DrawerProjectChats } from './drawerChatsModel.ts'
import { useRequest } from '../../ui/effects.ts'
import './drawerChats.css'

/** 项目行最前的展开箭头。没有 Frame 的项目画 DrawerChatsToggleSlot（CanvasDrawer 判） */
export function DrawerChatsToggle({ projectName, open, controls, onToggle }: {
  projectName: string
  open: boolean
  /** 对话层那个 DrawerReveal 的 id */
  controls: string
  onToggle: () => void
}): JSX.Element {
  const tr = useT()
  const label = tr('chat.row.drawerChats', { name: projectName })
  const stop = (e: SyntheticEvent): void => e.stopPropagation()
  return (
    <button type="button" className="ui-btn ui-btn--icon cd-tw" aria-expanded={open} aria-controls={controls} aria-label={label} data-tip={label}
      onMouseDown={stop} onDoubleClick={stop} onClick={(e) => { e.stopPropagation(); onToggle() }}>
      <span className={`cd-chev${open ? ' open' : ''}`} aria-hidden="true"><ChevronRightIcon size={12} /></span>
    </button>
  )
}

/** 没有 Frame 的项目：箭头那一格留空（同一条 CSS 规则给同样的盒子），圆点和有箭头的行对齐。不是控件：不可聚焦、读屏跳过 */
export function DrawerChatsToggleSlot(): JSX.Element {
  return <span className="cd-tw-slot" aria-hidden="true" />
}

/** 抽屉里的展开收起（项目下面那一层、历史块、「展开显示」）：MotionDisclosure 加 .cd-reveal——外盒自己裁切、里层不跟轨道缩，
 *  露出来的内容与下面让出来的位置同步（缘由见文件头末条）。开合、卸载、inert / aria-hidden 照旧归 MotionDisclosure */
export function DrawerReveal({ open, id, children }: { open: boolean; id: string; children: ReactNode }): JSX.Element | null {
  return <MotionDisclosure open={open} id={id} className="cd-reveal">{children}</MotionDisclosure>
}

/** 列表层交下来的、整张抽屉共用的几样（订阅在 CanvasDrawer 一次） */
interface RowSources {
  live: ReadonlyMap<string, ChatLive>
  briefs: readonly SessionBrief[] | null
  /** 按角色 id 找角色卡（useRoleCardOf，列表层一次） */
  cardOf: (roleId: string | undefined) => AgentRole | undefined
  /** 低性能档：头像停在静止帧 */
  still: boolean
  /** 画布选中（canvasSel）：`n:<frameId>:<nodeId>` 在里面的那一行标成选中 */
  selected: readonly string[]
  /** 项目 Bot 对话行的头像（CanvasDrawer 给的是画 BotIdentityMark 的模块级函数，同分屏侧栏） */
  botLead: (projectId: string, botId: string) => ReactNode
}

export interface DrawerChatListProps extends RowSources {
  projectId: string
  data: DrawerProjectChats
  history: readonly HistoryItem[]
  /** 点过「展开显示」 */
  more: boolean
  onMore: () => void
  onOpenChat: (c: DrawerChatEntry) => void
  onOpenHistory: (h: HistoryRow) => void
  /** 「展开显示」后新露出的那几行的容器挂上来时调（键盘点的把焦点交给第一行：按钮随即收起，不交焦点就掉到 body） */
  restRef?: (el: HTMLDivElement | null) => void
}

function OpenChatRow({ projectId, c, live, briefs, cardOf, still, selected, botLead, onOpen }: RowSources & {
  projectId: string
  c: DrawerChatEntry
  onOpen: (c: DrawerChatEntry) => void
}): JSX.Element {
  const tr = useT()
  const bot = isBotTaskId(c.sessionId ?? '')
  const look = termStatusLook(c.state ? { top: c.state, attn: c.attn, count: 1 } : null)
  const meta: ChatRowMeta = bot ? {} : chatRowMetaOf({ leafId: c.leafId, sessionId: c.sessionId, paneCli: c.paneCli, resumeCli: c.resumeCli, live, briefs })
  return (
    <ConversationRow
      as="button"
      density="drawer"
      className={`cd-chat${selected.includes(`n:${c.frameId}:${c.nodeId}`) ? ' on' : ''}`}
      rootProps={{ 'data-chat-leaf': c.leafId, 'data-tip': c.title, onClick: () => onOpen(c) }}
      status={rowStatusOf(look.status, tr)}
      cliId={meta.cli}
      card={bot ? undefined : cardOf(c.roleId)}
      faceState={look.faceState}
      still={still}
      lead={!bot ? undefined : c.botId ? botLead(projectId, c.botId) : <span className="cd-chat-blank" aria-hidden="true" />}
      title={c.title}
      model={meta.model}
    />
  )
}

/** 一个项目的对话层：开着的（已完成 → 运行中 → 其他）在前，历史在后、淡一档 */
export function DrawerChatList(p: DrawerChatListProps): JSX.Element {
  const tr = useT()
  const hist = drawerHistory(p.history, new Set(p.data.openKeys), p.more, chatTitleFrom, tr('settings.sidebar.untitledChat'))
  const [first, ...rest] = hist.rows
  const histTip = tr('settings.sidebar.historyTip')
  const histRow = (h: HistoryRow): JSX.Element => (
    <ConversationRow
      key={h.leafId}
      as="button"
      density="drawer"
      className="cd-chat is-history"
      rootProps={{ 'data-history-key': h.leafId, 'data-tip': `${h.title}\n${histTip}`, onClick: () => p.onOpenHistory(h) }}
      status={null}
      cliId={h.resumeCli ?? undefined}
      still={p.still}
      title={h.title}
      muted
    />
  )
  return (
    <div className="cd-chats">
      {p.data.chats.map((c) => (
        <OpenChatRow key={c.leafId} projectId={p.projectId} c={c} live={p.live} briefs={p.briefs} cardOf={p.cardOf} still={p.still}
          selected={p.selected} botLead={p.botLead} onOpen={p.onOpenChat} />
      ))}
      {/* 历史读回来时整块展开出来；「展开显示」点了按钮收起、其余几行同时展开（三块都是 DrawerReveal，高度不硬切、内容跟着让出的位置露） */}
      <DrawerReveal open={!!first} id={`cd-chats-${p.projectId}-hist`}>
        <div className="cd-chats-hist">
          {first && histRow(first)}
          <DrawerReveal open={p.more && rest.length > 0} id={`cd-chats-${p.projectId}-more`}>
            <div className="cd-chats-hist" ref={p.restRef}>{rest.map(histRow)}</div>
          </DrawerReveal>
          <DrawerReveal open={hist.hasMore} id={`cd-chats-${p.projectId}-showmore`}>
            <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm cd-chat-more" onClick={p.onMore}>
              {tr('settings.sidebar.historyShowMore')}
            </button>
          </DrawerReveal>
        </div>
      </DrawerReveal>
    </div>
  )
}

export interface DrawerChatsProps extends RowSources {
  projectId: string
  /** 项目路径：读历史用 */
  cwd: string
  /** 项目在当前空间：不在的，点行先 confirmCanvasLeave 切空间 */
  here: boolean
  /** 列表层算好的这一份；对话层关着时 CanvasDrawer 交 undefined（用户收起、Frame 刚删都算——Frame 删了项目仍在展开列表里，
   *  列表层算出来的是空的一份，不按 chatsOpen 挡掉就会在收起第一帧把行清空），收起动画期间这里接着画上一份 */
  data: DrawerProjectChats | undefined
  onOpenChat: (c: DrawerChatEntry, projectId: string, here: boolean) => void
  /** tr：失败提示按原因挑字（已经开着 / 角色设置核不上） */
  onOpenHistory: (projectId: string, row: HistoryRow, here: boolean, tr: T) => void
}

const EMPTY: DrawerProjectChats = { chats: [], openKeys: [] }
const NO_HISTORY: HistorySummary[] = []

export const DrawerChats = memo(function DrawerChats(p: DrawerChatsProps): JSX.Element {
  const tr = useT()
  // 关着时列表层交 undefined，收起动画那 --dur-med 里接着画最后一份，不让内容先空掉再收（也不因 chats.length 变了在收起中途重读历史）
  const [last, setLast] = useState(p.data)
  if (p.data && p.data !== last) setLast(p.data)
  const data = p.data ?? last ?? EMPTY
  const [more, setMore] = useState(false)
  const focusRest = useRef(false)
  // 展开这个项目才读（本组件只在对话层展开时挂着）；开着的对话数变了（新建、关闭、从历史开出来）重读一次。读盘走主进程的 mtime 缓存
  const read = useRequest(p.cwd || null, () => window.api.agentChat.listHistory(p.cwd, ''))
  const history = (!read.error && read.data) || NO_HISTORY
  const [count, setCount] = useState(data.chats.length)
  if (count !== data.chats.length) { setCount(data.chats.length); read.reload() }
  return (
    <DrawerChatList
      projectId={p.projectId}
      data={data}
      history={history}
      more={more}
      onMore={() => { focusRest.current = document.activeElement?.classList.contains('cd-chat-more') ?? false; setMore(true) }}
      restRef={(el) => {
        if (!el || !focusRest.current) return
        focusRest.current = false
        // 「展开显示」点完就收起了（收起中的那块是 inert）：焦点原本在它上面，就交给新露出的第一行（MotionDisclosure 下一拍才挂内容，所以等这个容器挂上来）。
        // 鼠标点的不显示焦点环（:focus-visible 跟着上一次操作是不是键盘）
        el.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
      }}
      live={p.live}
      briefs={p.briefs}
      cardOf={p.cardOf}
      still={p.still}
      selected={p.selected}
      botLead={p.botLead}
      onOpenChat={(c) => p.onOpenChat(c, p.projectId, p.here)}
      onOpenHistory={(h) => p.onOpenHistory(p.projectId, h, p.here, tr)}
    />
  )
})
