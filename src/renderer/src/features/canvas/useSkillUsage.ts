// src/renderer/src/features/canvas/useSkillUsage.ts
// 订阅主进程的 skill 用量：先取一次快照，之后跟着 skillUsage:changed 推送（主进程已 500ms 节流）。
// 快照读取失败时给出 error + retry；晚到的快照不会覆盖更新的推送。
import { useCallback, useState } from 'react'
import type { UsageData } from '../../../../shared/types'
import { useRequest, useSubscription } from '../../ui/effects.ts'

export function useSkillUsage(): { data: UsageData | null; error: boolean; retry: () => void; clear: () => Promise<void> } {
  // 推送与清空的结果总比快照新：有了它就不看快照。先订阅再取，中间不漏
  const [latest, setLatest] = useState<UsageData | null>(null)
  useSubscription((emit: (d: UsageData) => void) => window.api.skillUsage.onChanged(emit), setLatest)
  const first = useRequest('usage', () => window.api.skillUsage.get())
  const data = latest ?? first.data ?? null
  const error = !latest && !!first.error && !first.loading
  const { reload } = first
  const retry = useCallback((): void => reload(), [reload])
  const clear = useCallback(async (): Promise<void> => setLatest(await window.api.skillUsage.clear()), [])
  return { data, error, retry, clear }
}
