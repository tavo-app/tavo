import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { localizeExecLabel } from './execLabel.ts'
import type { ApprovalPending } from './reduce.ts'
import type { ApprovalScope } from '../../../../shared/agentChat.ts'
import { useT } from '../../i18n.ts'
import { CheckIcon, ChevronDownIcon, CloseIcon, FileIcon, PencilIcon, PlugIcon, TerminalIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { RollingNumber } from '../../ui/motion/RollingNumber'
import { PlainInlineText } from '../../ui/motion/SmoothWidth'
import { SwapText } from '../../ui/motion/SwapText'
import { approvalArmed, useApprovalArm } from './approvalArm.ts'
import { approvalModeLine } from './approvalModeLine.ts'
import type { ChatView } from './reduce.ts'

export type ApprovalDecision = 'allow' | 'deny'

/** detail / exec 的 output 都是 `JSON.stringify(input ?? {})` 拼出来的（见
 *  approvalRegistry.ts / claudeEvents.ts 的 safeStringify）——原样甩给用户是一坨
 *  没有换行的对象字面量。能 parse 就转成缩进 2 格的可读文本；parse 不了（比如
 *  exec 的 output 可能是命令行的纯文本 stdout，不是 JSON）就原样返回，不报错、
 *  不改内容——这是「格式化后再显示」的字面意思，不是「假设一切都是 JSON」。 */
export function prettyJson(raw: string): string {
  if (!raw) return raw
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

function KindIcon({ kind }: { kind: ApprovalPending['kind'] }): JSX.Element {
  if (kind === 'exec') return <TerminalIcon size={14} />
  if (kind === 'patch') return <PencilIcon size={14} />
  return <PlugIcon size={14} />
}

const KIND_LABEL_KEY = {
  exec: 'chat.approval.exec',
  patch: 'chat.approval.patch',
  tool: 'chat.approval.tool'
} as const

export function ApprovalCard({
  pending,
  position,
  permissionMode,
  onDecide
}: {
  pending: ApprovalPending
  /** 这一批里的第几张 / 共几张（view.pendingPos）；total 为 1 时不显示计数 */
  position: { index: number; total: number }
  /** Claude 自己报的权限模式（view.permissionMode）；没报过 = undefined，不说 */
  permissionMode?: ChatView['permissionMode']
  onDecide: (decision: ApprovalDecision, scope: ApprovalScope) => void
}): JSX.Element | null {
  const t = useT()
  const id = pending.approvalId
  const modeId = useId()
  const line = approvalModeLine(permissionMode)
  const lineText = !line ? '' : line.key === 'chat.approval.modeNote' ? t(line.key, { mode: line.mode }) : t(line.key)
  // 收起动画那几帧里 line 已经是 null：仍显示收起前那一句，不让小字先变空再收
  const lastLine = useRef(lineText)
  if (lineText) lastLine.current = lineText
  const modeText = lineText || lastLine.current
  // 「已点过」「详情展开」都记成**对哪张卡**的，渲染时和当前 approvalId 比——新的一条审批请求到达（approvalId 变了），
  // 不管上一条是怎么结束的，这一帧就重新可见、详情收起，不等 effect 清状态。原来用 effect 清：
  // 排队答到最后一张时那一帧还带着上一张的「已点过」，卡片 return null 一帧、计数和标题被卸载重挂（数字不滚、整卡闪没）。
  const [decidedFor, setDecidedFor] = useState<string | null>(null)
  const [detailOpenFor, setDetailOpenFor] = useState<string | null>(null)
  const decided = decidedFor === id
  const detailOpen = detailOpenFor === id
  const detailId = useId()
  const noteId = useId()
  // 点击保护：计时器记着卡片 id，换卡的第一帧就判没到时间（不等 effect）；没焦点时出现的卡等可见再起算
  const arm = useApprovalArm(id)
  const armed = arm.armed(id)

  // 乐观隐藏：点了就立刻消失，不等 approval.resolved 事件回来才有反应。
  // 真正的状态仍然以事件为准——resolveApproval 无论命中与否，主进程
  // （approvalRoute.ts 的 onApprovalSettled）都保证最终会广播一次 approval.resolved：
  // 命中就是这次点击的决定；没命中（这个 approvalId 已经超时兜底 deny）也已经在
  // 超时那一刻广播过了。两条路径都会让这一张出队，不存在「点了但卡死在
  // 隐藏状态、事件永远不来」的情况，所以这里不需要为失败做回滚。
  // **排队时不隐藏**：后面还有卡，整张卡收起再弹出会闪一下、标题也没法 SwapText 过去——
  // 改成按钮全部淡显（aria-disabled）等这一张出队，下一张接着在原位换上来。
  const queuedBehind = position.total > position.index
  if (decided && !queuedBehind) return null
  const locked = !armed || decided

  function handleClick(decision: ApprovalDecision, scope: ApprovalScope): void {
    if (!approvalArmed(arm.shownAt(id), Date.now())) return
    if (decided) return
    setDecidedFor(id)
    onDecide(decision, scope)
  }
  // 键盘那一路也过同一道：回车 / 空格在保护期内连按钮的默认激活一起吞掉（不靠 onClick 那一道兜底）
  function handleKeyDown(e: KeyboardEvent<HTMLButtonElement>): void {
    if ((e.key === 'Enter' || e.key === ' ') && !approvalArmed(arm.shownAt(id), Date.now())) e.preventDefault() // ime-allow: 按钮的键盘激活，不是文本输入
  }

  const kindLabel = t(KIND_LABEL_KEY[pending.kind])
  const toggleLabel = detailOpen ? t('chat.approval.hideDetail') : t('chat.approval.showDetail')
  const detailText = pending.fullText || pending.detail
  const showCount = position.total > 1
  return (
    <section className="ac-approval chat-card" data-tone="warn" data-armed={armed ? 'true' : 'false'} aria-label={t('chat.approval.needConfirm', { kind: kindLabel })}>
      <div className="chat-card-head">
        <div className="chat-card-top">
          <span className="ac-approval-kind chat-card-eyebrow">
            <KindIcon kind={pending.kind} />
            <span className="chat-card-eyebrow-text">{kindLabel}</span>
          </span>
          <span className="ac-approval-top-end">
            {showCount && (
              <span className="ac-approval-queue" role="status" aria-label={t('chat.approval.queueAria', { i: position.index, n: position.total })}>
                <RollingNumber text={`${position.index}/${position.total}`} />
              </span>
            )}
            <span className="chat-card-status" data-status="warn"><i aria-hidden="true" />{t('chat.card.awaiting')}</span>
          </span>
        </div>
        {/* 标题是命令 / 路径：里面的数字不滚。滚的话带数字的一整段不许断行，长路径冲出卡片，看不全要批的是什么 */}
        <div className="ac-approval-title chat-card-title is-mono"><PlainInlineText.Provider value><SwapText text={localizeExecLabel(pending.title)} /></PlainInlineText.Provider></div>
      </div>
      {pending.cwd && (
        <dl className="chat-card-kv">
          <div>
            <dt>{t('chat.card.dir')}</dt>
            <dd className="ac-approval-cwd is-mono">{pending.cwd}</dd>
          </div>
        </dl>
      )}
      <MotionDisclosure open={!!line} id={modeId}>
        <p className="ac-approval-mode"><SwapText text={modeText} /></p>
      </MotionDisclosure>
      {detailText && (
        <MotionDisclosure open={detailOpen} id={detailId}>
          <pre className="ac-approval-detail chat-card-pre">{prettyJson(detailText)}</pre>
        </MotionDisclosure>
      )}
      <div className="ac-approval-actions chat-card-actions">
        {detailText && (
          <button
            type="button"
            className="ac-approval-detail-toggle chat-card-btn is-ghost"
            data-shrink=""
            aria-expanded={detailOpen}
            aria-controls={detailId}
            aria-label={toggleLabel}
            onClick={() => setDetailOpenFor(detailOpen ? null : id)}
          >
            <FileIcon size={14} />
            <span className="chat-card-btn-label">{toggleLabel}</span>
            <ChevronDownIcon size={12} className="chat-card-chevron" />
          </button>
        )}
        <span className="chat-card-grow" />
        <button type="button" className="ui-btn ac-approval-btn deny" aria-disabled={locked} onKeyDown={handleKeyDown} onClick={() => handleClick('deny', 'once')}>
          <CloseIcon size={14} />
          {t('chat.approval.deny')}
        </button>
        <button type="button" className="ui-btn ui-btn--primary ac-approval-btn allow" aria-disabled={locked} onKeyDown={handleKeyDown} onClick={() => handleClick('allow', 'once')}>
          <CheckIcon size={14} />
          {t('chat.approval.allowOnce')}
        </button>
      </div>
      {pending.canPersist && (
        <div className="ac-approval-persist">
          <button type="button" className="ui-btn ac-approval-btn persist" aria-disabled={locked} aria-describedby={noteId} onKeyDown={handleKeyDown} onClick={() => handleClick('allow', 'session-edits')}>
            <PencilIcon size={14} />
            <span className="ac-approval-persist-label">{t('chat.approval.allowEditsSession')}</span>
          </button>
          <p id={noteId} className="ac-approval-persist-note">{t('chat.approval.allowEditsSessionNote')}</p>
        </div>
      )}
    </section>
  )
}
