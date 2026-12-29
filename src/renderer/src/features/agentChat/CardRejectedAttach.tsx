// 兜底入口（spec 6.5 第二条）：AI 摆征询卡的工具调用被 CLI 侧拒掉、卡没出来时，在那条消息下补「接上 X / 先不用」。
// 候选来自被拒调用的入参（cardRejected.ts）；只列真的接得上的插件（attachEligibility：有工具 = 接进对话，只有面板 = 打开面板）。
// 点按钮 = 用户授权，接上走与征询卡同一套（AgentChatView 的 attachRejected → runCardAttach）；没接上要说一句人话、按钮留着可重试，不静默。
// 处理过（接上成功 / 先不用）的记在模块级 dismissed（按 execId，只在内存）：重新渲染、滚出再滚回都不再出现。
import { useReducer, useState } from 'react'
import { useT } from '../../i18n.ts'
import { attachableInfo, type AttachablePlugin } from './cardAttach.ts'

const dismissed = new Set<string>()

/** ok = 接上了 / 面板打开了；line = 没接上时给用户看的一句人话 */
export type RejectedAttachResult = { ok: boolean; line: string }

export function CardRejectedAttach({ ids, plugins, execId, onAttach }: {
  ids: readonly string[]
  plugins: readonly AttachablePlugin[]
  execId: string
  onAttach: (id: string) => Promise<RejectedAttachResult>
}): JSX.Element | null {
  const tr = useT()
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [failure, setFailure] = useState('')
  if (dismissed.has(execId)) return null
  const items = ids.flatMap((id) => { const info = attachableInfo(plugins, id); return info ? [{ id, ...info }] : [] })
  if (items.length === 0) return null
  const skip = (): void => { dismissed.add(execId); rerender() }
  const attach = async (id: string): Promise<void> => {
    if (busyId) return
    setBusyId(id)
    setFailure('')
    const r = await onAttach(id).catch((): RejectedAttachResult => ({ ok: false, line: '' }))
    if (r.ok) dismissed.add(execId); else setFailure(r.line)
    setBusyId(null)
  }
  return (
    <div className="ac-card-rejected">
      <span className="ac-card-rejected-title">{tr('chat.cc.rejectedTitle')}</span>
      {items.map((it) => (
        <button key={it.id} type="button" className={`ui-btn ui-btn--sm${busyId === it.id ? ' is-loading' : ''}`}
          disabled={busyId !== null} aria-busy={busyId === it.id || undefined} onClick={() => { void attach(it.id) }}>
          <span className="ac-card-rejected-label">{tr(it.kind === 'panel' ? 'chat.cc.rejectedOpen' : 'chat.cc.rejectedAttach', { name: it.name })}</span>
        </button>
      ))}
      <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={busyId !== null} onClick={skip}>{tr('chat.cc.rejectedSkip')}</button>
      {failure && <span className="ac-card-rejected-fail" role="status">{failure}</span>}
    </div>
  )
}
