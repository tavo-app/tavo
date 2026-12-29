// 选择器先显示 CLI 清单，真实探测只在本次打开的 3 秒窗口内更新；取消后不触碰已卸载组件。
import type { AgentOption } from '../../team/teamCliProbe.ts'
import { agentOptions, PROBE_TIMEOUT_MS } from './handoffAgents.ts'

export function loadHandoffAgents(
  list: () => Promise<AgentOption[]>, probe: () => Promise<AgentOption[]>,
  onUpdate: (opts: AgentOption[]) => void, timeoutMs = PROBE_TIMEOUT_MS
): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  void (async () => {
    let initial: AgentOption[]
    try { initial = agentOptions(await list()) } catch { initial = [] }
    if (stopped) return
    onUpdate(initial)
    if (!initial.length) return
    try {
      const next = await Promise.race([
        Promise.resolve().then(probe).catch(() => null),
        new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs) })
      ])
      if (!stopped && next) onUpdate(agentOptions(next))
    } finally { if (timer !== undefined) clearTimeout(timer); timer = undefined }
  })()
  return () => { stopped = true; if (timer !== undefined) clearTimeout(timer); timer = undefined }
}
