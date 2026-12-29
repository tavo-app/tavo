// 状态账恢复项在对话顶部的说明：只在「重启前这一轮没走完」（unfinished）时出现。
// done 类（完成待看）和重启前一模一样，不加说明。「知道了」= 清掉这条提醒；「接着聊」只把焦点放回输入框，不发任何东西。
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { restoredId } from '../status/restored'

export function RestoredBanner({ nodeRef, onResume }: { nodeRef: string; onResume: () => void }): JSX.Element | null {
  const tr = useT()
  const id = nodeRef ? restoredId(nodeRef) : ''
  const info = useStore((s) => (id ? s.restoredInfo[id] : undefined))
  if (!info || info.kind !== 'unfinished') return null
  return (
    <div className="ac-restored-bar" role="status">
      <span>
        <b>{tr('status.interrupted')}</b>
        {tr(`status.interrupted.was.${info.was}` as 'status.interrupted.was.running')}
        {tr('status.interrupted.tail')}
      </span>
      <span className="ac-restored-actions">
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={() => useStore.getState().dismissRestored(id)}>
          {tr('status.interrupted.dismiss')}
        </button>
        <button type="button" className="ui-btn ui-btn--sm" onClick={() => { useStore.getState().dismissRestored(id); onResume() }}>
          {tr('status.interrupted.resume')}
        </button>
      </span>
    </div>
  )
}
