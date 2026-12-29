// 「项目属于哪个空间」的写入。单独成文件是为了能被 node --test 直接测（projects.ts 引着 electron）。
import type { Project } from '../../shared/types'

export function assignSpace(list: Project[], ids: string[], spaceId: string): Project[] {
  if (typeof spaceId !== 'string' || !spaceId.trim()) return list
  const want = new Set(ids.filter((x) => typeof x === 'string'))
  return list.map((p) => (want.has(p.id) ? { ...p, spaceId } : p))
}
