// 按标题反查设计参考的封面。会带上整份选型目录，所以**只许动态 import**（ReferencePreview 在 id 认不出时才加载）。
import systems from './design-systems.json' with { type: 'json' }
import { designCoverOf } from './designCover.ts'
import { localizeDesignTitle } from './designSystems.ts'

/** 标题 → slug；重名的记 null：分不清是哪一套，宁可没有图也不给错图 */
let byTitle: Map<string, string | null> | null = null

export function designCoverByTitle(title: string): string | undefined {
  if (!byTitle) {
    byTitle = new Map()
    for (const s of systems) for (const name of new Set([s.title, localizeDesignTitle(s.title, true)])) byTitle.set(name, byTitle.has(name) ? null : s.slug)
  }
  const slug = byTitle.get(title)
  return slug ? designCoverOf('design:' + slug) : undefined
}
