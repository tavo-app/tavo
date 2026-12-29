// 红绿 diff：对话里的工具卡片与工作栏「代码变更」共用（2026-12-10 从 MessageList 抽出）。样式在 agentChat.css 的 .ac-diff*
import type { FileChange } from '../../../../shared/fileDiff'
import { useT } from '../../i18n'

/** `+N −M`；两边都是 0 就不画 */
export function DiffStat({ added, removed }: { added: number; removed: number }): JSX.Element | null {
  const tr = useT()
  if (!added && !removed) return null
  return (
    <span className="ac-diff-stat" aria-label={tr('chat.diff.stat', { added, removed })}>
      {added > 0 && <span className="ac-diff-add">+{added}</span>}
      {removed > 0 && <span className="ac-diff-del">−{removed}</span>}
    </span>
  )
}

/** 一个文件的红绿 diff：新增行绿底、删除行红底，行号只有拿得到时才画；超长截断并说明 */
export function DiffBlock({ change }: { change: FileChange }): JSX.Element {
  const tr = useT()
  const name = change.path.split(/[\\/]/).pop() || change.path
  return (
    <div className="ac-diff" data-op={change.op}>
      <div className="ac-diff-file" title={change.path}>
        <span className="ac-diff-name">{name}</span>
        <span className="ac-diff-op">{tr(change.op === 'add' ? 'chat.diff.add' : change.op === 'delete' ? 'chat.diff.delete' : 'chat.diff.update')}</span>
        <DiffStat added={change.added} removed={change.removed} />
      </div>
      {change.whole && <div className="ac-diff-more">{tr('chat.diff.whole')}</div>}
      {change.lines.length > 0 && <div className="ac-diff-lines">
        {change.lines.map((l, i) => (
          <div key={i} className={`ac-diff-line is-${l.t}`}>
            <span className="ac-diff-no" aria-hidden="true">{l.no ?? ''}</span>
            <span className="ac-diff-sign" aria-hidden="true">{l.t === 'add' ? '+' : l.t === 'del' ? '−' : ' '}</span>
            <span className="ac-diff-text">{l.text || ' '}</span>
          </div>
        ))}
      </div>}
      {change.hidden > 0 && <div className="ac-diff-more">{tr('chat.diff.hidden', { n: change.hidden })}</div>}
    </div>
  )
}
