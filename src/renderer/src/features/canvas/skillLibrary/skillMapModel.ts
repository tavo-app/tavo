// 技能库「地图」的数据（2026-12-21，取代旧的可平移大图）：8 个能力域 → 点进去看 场景 → 能力 → skill。纯函数。
// 位置由 shared/skillPlacement.ts 给（用户改过的 > 种子数据 > 按描述猜），所以每个 skill 都在图上。
import { DOMAINS, SCENARIOS, SUBDOMAINS, type CapabilitySubdomain, type Scenario } from '../../../../../shared/scenarioTaxonomy.ts'
import { placeSkill } from '../../../../../shared/skillPlacement.ts'
import type { RemoteCatalogEntry } from '../../../../../shared/remoteSkillCatalog.ts'

export interface MapSkill { path: string; name: string; description: string }
/** 选中的东西：场景 / 子域 / 本机 skill（路径）/ 可以装的（仓库名） */
export type MapSel = { t: 'scene' | 'sub' | 'skill' | 'repo'; id: string }
export const sameSel = (a: MapSel | null, b: MapSel | null): boolean => !!a && !!b && a.t === b.t && a.id === b.id
/** 全景里的摆放顺序：有共用场景的两个域挨着，虚线才短 */
export const DOMAIN_ORDER = ['content', 'design', 'process', 'generate', 'infra', 'motion', 'memory', 'meta'] as const

export interface SubNode extends CapabilitySubdomain { skills: MapSkill[]; remotes: RemoteCatalogEntry[] }
export interface DomainNode { key: string; label: (typeof DOMAINS)[number]['label']; subs: SubNode[]; scenes: Scenario[]; skills: MapSkill[]; remotes: RemoteCatalogEntry[] }

const domainOfSub = new Map(SUBDOMAINS.map((s) => [s.id, s.domain]))
export const domainsOfScene = (s: Scenario): string[] => [...new Set(s.subdomainIds.map((id) => domainOfSub.get(id)!))]

export function buildSkillMap(skills: readonly MapSkill[], remotes: readonly RemoteCatalogEntry[], overrides: Readonly<Record<string, string>>): DomainNode[] {
  const at = new Map<string, MapSkill[]>()
  const names = new Set<string>()
  for (const s of skills) {
    if (names.has(s.name)) continue // 同一个 skill 装在几个目录里，图上只画一次
    names.add(s.name)
    for (const id of placeSkill(s, overrides)) at.set(id, [...(at.get(id) ?? []), s])
  }
  const uniq = <T>(l: T[]): T[] => [...new Set(l)]
  return DOMAIN_ORDER.map((key) => {
    const subs = SUBDOMAINS.filter((s) => s.domain === key).map((s): SubNode => ({ ...s, skills: at.get(s.id) ?? [], remotes: remotes.filter((r) => r.subdomainId === s.id) }))
    return {
      key, label: DOMAINS.find((d) => d.key === key)!.label, subs,
      scenes: SCENARIOS.filter((c) => domainsOfScene(c).includes(key)),
      skills: uniq(subs.flatMap((s) => s.skills)), remotes: uniq(subs.flatMap((s) => s.remotes))
    }
  })
}

/** 恰好横跨两个域的场景，连一条虚线 */
export const DOMAIN_LINKS: readonly (readonly [string, string])[] = [...new Set(SCENARIOS.map(domainsOfScene).filter((d) => d.length === 2).map((d) => [...d].sort().join('|')))].map((k) => k.split('|') as [string, string])

export interface Lit { subs: Set<string>; items: Set<string>; scenes: Set<string> }
/** 选中一个之后，和它相连的都有谁（其余变淡） */
export function litBy(d: DomainNode, sel: MapSel | null): Lit | null {
  if (!sel) return null
  const has = (s: SubNode): boolean => sel.t === 'skill' ? s.skills.some((k) => k.path === sel.id) : sel.t === 'repo' ? s.remotes.some((r) => r.repo === sel.id) : sel.t === 'sub' && s.id === sel.id
  const subs = new Set(sel.t === 'scene' ? d.scenes.find((c) => c.id === sel.id)?.subdomainIds ?? [] : d.subs.filter(has).map((s) => s.id))
  const whole = sel.t === 'scene' || sel.t === 'sub'
  return {
    subs,
    items: new Set(whole ? d.subs.filter((s) => subs.has(s.id)).flatMap((s) => [...s.skills.map((k) => k.path), ...s.remotes.map((r) => r.repo)]) : [sel.id]),
    scenes: new Set(sel.t === 'scene' ? [sel.id] : d.scenes.filter((c) => c.subdomainIds.some((id) => subs.has(id))).map((c) => c.id))
  }
}

export interface MapHit { sel: MapSel; domain: string; title: string }
/** 名字命中的在前，描述命中的在后 */
export function searchMap(map: readonly DomainNode[], query: string, sceneText: (c: Scenario) => string, max = 30): MapHit[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const seen = new Set<string>()
  const out: (MapHit & { name: boolean })[] = []
  const add = (sel: MapSel, domain: string, title: string, more = ''): void => {
    const name = title.toLowerCase().includes(q)
    const key = `${sel.t}:${sel.id}`
    if (seen.has(key) || (!name && !more.toLowerCase().includes(q))) return
    seen.add(key)
    out.push({ sel, domain, title, name })
  }
  for (const d of map) {
    for (const s of d.skills) add({ t: 'skill', id: s.path }, d.key, s.name, s.description)
    for (const r of d.remotes) add({ t: 'repo', id: r.repo }, d.key, r.title, r.repo)
    for (const c of d.scenes) add({ t: 'scene', id: c.id }, d.key, sceneText(c))
  }
  return out.sort((a, b) => Number(b.name) - Number(a.name)).slice(0, max).map(({ sel, domain, title }) => ({ sel, domain, title }))
}
