import { useEffect, useState } from 'react'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'

export function TitlebarAlert(): JSX.Element | null {
  const tr = useT()
  const [queued, setQueued] = useState(0)
  useEffect(() => {
    let alive = true
    void window.api.runtimeWaiting().then((r) => { if (alive) setQueued(r.queued) }).catch(() => { /* 读不到就当 0 */ })
    const off = window.api.onRuntimeWaiting(({ queued: n }) => setQueued(n))
    return () => { alive = false; off() }
  }, [])
  const mcpEnabled = useStore((s) => s.mcpEnabled)
  const mcpLog = useStore((s) => s.mcpLog)
  const [seenMcpId, setSeenMcpId] = useState(0)
  const rejected = mcpEnabled ? 0 : mcpLog.filter((e) => !e.ok && e.id > seenMcpId).length

  if (!queued && !rejected) return null
  return (
    <>
      {queued > 0 && (
        <button
          type="button"
          className="tb-item tb-alert"
          data-tip={tr('settings.alert.queuedTip')}
          onClick={() => window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: { tab: 'runtime' } }))}
        >
          {tr('settings.alert.queued', { n: queued })}
        </button>
      )}
      {rejected > 0 && (
        <button
          type="button"
          className="tb-item tb-alert"
          data-tip={tr('settings.alert.mcpTip')}
          onClick={() => {
            setSeenMcpId(mcpLog[0]?.id ?? 0)
            window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: { tab: 'mcp' } }))
          }}
        >
          {tr('settings.alert.mcpRejected', { n: rejected })}
        </button>
      )}
    </>
  )
}
