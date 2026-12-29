// 界面偏好：一组 id（收起的列、收起的项目……），记在 localStorage，不进存档。读写失败都当没有。
import { useCallback, useState } from 'react'

export function parseKept(raw: string | null): string[] {
  try {
    const v: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch { return [] }
}
const read = (key: string): string | null => { try { return localStorage.getItem(key) } catch { return null } }

export function useKeptSet(key: string): [ReadonlySet<string>, (id: string, on?: boolean) => void] {
  const [set, setSet] = useState<ReadonlySet<string>>(() => new Set(parseKept(read(key))))
  const toggle = useCallback((id: string, on?: boolean) => setSet((old) => {
    const next = new Set(old)
    if (on ?? !old.has(id)) next.add(id)
    else next.delete(id)
    try { localStorage.setItem(key, JSON.stringify([...next])) } catch { /* 存不下就只管这一次 */ }
    return next
  }), [key])
  return [set, toggle]
}
