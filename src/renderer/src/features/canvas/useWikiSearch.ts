// 知识库抽屉的搜索：停下 200ms 才搜（每敲一个字就全库扫一遍没必要），先搜的后到不盖掉新的。
import { useState } from 'react'
import type { WikiHit } from '../../../../shared/types'
import { useRequest } from '../../ui/effects.ts'

const NONE: WikiHit[] = []

/** null = 还没搜完过，界面别说「没搜到」。改了字、新结果还没回来时，先留着上一次的，免得每敲一下闪一次 */
export function useWikiSearch(q: string): WikiHit[] | null {
  const key = q.trim() ? q : null
  const { data, error } = useRequest(key, async (signal) => {
    await new Promise((done) => window.setTimeout(done, 200))
    return signal.aborted ? [] : window.api.wiki.search(q)
  })
  const [last, setLast] = useState<WikiHit[] | null>(null)
  const next = key === null ? null : data ?? (error ? NONE : last)
  if (next !== last) setLast(next)
  return next
}
