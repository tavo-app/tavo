// 对话摘要的节点时间线（2026-11-19）：点顶部「对话摘要」弹出，从上到下列出这个窗口成立以来的每一句摘要。
//
// 第 0 个是窗口成立时按第一条消息自动取的那句（「开场」），后面每个是用户在某条气泡上点「提炼」换上去的。
// 点一个节点 = 滚回它对应的那条消息；那条消息不在已加载的对话里（很久以前的、或老存档没记序号）就只是一行字，不装成可点。
// 这里只管画：节点表、顶部显示哪句、时间线怎么排都在 shared/summaryNodes.ts（有单测），滚动由 MessageList 做。
import { useId, useLayoutEffect, useRef, type RefObject } from 'react'
import { Popover } from '../../ui/Popover'
import { useT } from '../../i18n.ts'
import { formatStart } from './chatTitle.ts'
import type { TimelineEntry } from '../../../../shared/summaryNodes.ts'
import './summaryNodes.css'

export function SummaryTimeline({ anchor, open, onClose, entries, canJump, onJump }: {
  anchor: RefObject<HTMLElement>
  open: boolean
  onClose: () => void
  entries: readonly TimelineEntry[]
  /** 这个节点对应的消息现在跳不跳得到 */
  canJump: (e: TimelineEntry) => boolean
  onJump: (e: TimelineEntry) => void
}): JSX.Element | null {
  const tr = useT()
  const titleId = useId()
  const listRef = useRef<HTMLOListElement>(null)
  // 节点多了列表会滚：打开时把「当前」那句露出来（它在最下面）。只动列表自己的滚动，不碰对话区
  useLayoutEffect(() => {
    if (!open) return
    const list = listRef.current
    const cur = list?.querySelector<HTMLElement>('[data-current]')
    if (list && cur) list.scrollTop = Math.max(0, cur.offsetTop + cur.offsetHeight - list.clientHeight)
  }, [open, entries.length])
  return (
    <Popover anchor={anchor} open={open} onClose={onClose} side="bottom" role="dialog" ariaLabelledBy={titleId}
      className="ac-sum-pop" portalAttrs={{ 'data-ac-sum-pop': '' }}>
      <div className="ac-sum-head">
        <span id={titleId} className="ac-sum-title">{tr('chat.sum.timelineTitle')}</span>
        <span className="ac-sum-count">{tr('chat.sum.count', { n: entries.length })}</span>
      </div>
      <ol ref={listRef} className="ac-sum-list">
        {entries.map((e, i) => {
          const jump = canJump(e)
          const body = <>
            <span className="ac-sum-dot" aria-hidden="true" />
            <span className="ac-sum-body">
              <span className="ac-sum-text">{e.text}</span>
              <span className="ac-sum-meta">
                <span>{e.kind === 'origin' ? tr('chat.sum.origin') : tr('chat.sum.nodeNo', { n: i })}</span>
                {e.at !== null && <time dateTime={new Date(e.at).toISOString()}>{formatStart(e.at)}</time>}
                {e.current && <span className="ui-chip">{tr('chat.sum.current')}</span>}
              </span>
            </span>
          </>
          return (
            <li key={e.key} className="ac-sum-li" data-kind={e.kind} data-current={e.current ? '' : undefined}>
              {/* 不挂悬停提示：弹层一打开焦点就落在第一行，提示会跟着冒出来盖住第二行（2026-11-19 真机截图看到）。「能点回去」写在底下那行说明里 */}
              {jump
                ? <button type="button" className="ac-sum-item" aria-current={e.current ? 'true' : undefined} onClick={() => onJump(e)}>{body}</button>
                : <div className="ac-sum-item" aria-current={e.current ? 'true' : undefined}>{body}</div>}
            </li>
          )
        })}
      </ol>
      {/* 底下一行说明，二选一：还一次都没提炼过 → 告诉人这东西怎么长出第二个节点（否则点开只有一行，不知道它是干什么的）；
          提炼过 → 告诉人节点能点回去（有一个点得回去才说） */}
      {!entries.some((e) => e.kind === 'manual')
        ? <p className="ac-sum-hint">{tr('chat.sum.emptyHint')}</p>
        : entries.some(canJump) && <p className="ac-sum-hint">{tr('chat.sum.jumpHint')}</p>}
    </Popover>
  )
}
