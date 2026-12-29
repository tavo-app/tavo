// 当前一轮验收人手动请求 agent 辅助：只走既有交接入口预填，不替用户验收。
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useT } from '../../../i18n.ts'
import { handoffToAgent } from './handoff.ts'
import { getHandoffRunning, handoffKey, subscribeHandoffRunning } from './handoffLock.ts'
import { HandoffNote, type HandoffFail } from './TaskHandoff.tsx'

export function ReviewHandoffButton({ spaceId, taskId }: { spaceId: string; taskId: string }): JSX.Element {
  const t = useT()
  const running = useSyncExternalStore(subscribeHandoffRunning, getHandoffRunning)
  const [fail, setFail] = useState<HandoffFail | null>(null)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const busy = running?.key === handoffKey(spaceId, taskId) && running.mode === 'review'
  const run = async (): Promise<void> => {
    if (getHandoffRunning()) return
    setFail(null)
    const result = await handoffToAgent(spaceId, taskId, { mode: 'review' })
    if (!mounted.current || result.ok || result.reason === 'cancelled' || result.reason === 'busy') return
    setFail({ ...result, mode: 'review' })
  }
  return (
    <div className="tk-rv-agent">
      {/* 自己打开选择器时保留原生焦点资格，供useFocusTrap记录opener；重入仍由run的全局锁挡住。 */}
      <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-tk-rv-agent disabled={running !== null && !busy} aria-disabled={busy || undefined} aria-busy={busy || undefined}
        onClick={() => { void run() }}>{t('teamTasks.rv.agent')}</button>
      <HandoffNote fail={fail} onDismiss={() => setFail(null)} hook={{ 'data-tk-rv-agent-fail': fail?.reason ?? '' }} />
    </div>
  )
}
