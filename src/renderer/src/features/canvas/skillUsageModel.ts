// skill 用量页的视图模型（2026-10-29）：把主进程的用量表和面板扫到的 skill 列表合成一行行要画的东西。纯逻辑，node --test 直接测。
import type { UsageData, UsageEntry, UsageTable } from '../../../../shared/types'

export type UsageScope = 'global' | 'project'
export interface SkillLite { path: string; name: string; dir: string; disabled: boolean }
export interface UsageRow {
  name: string
  n: number
  approx: number
  last: number
  /** 这一行的操作作用于哪一份 skill；null = 没有对应文件（插件 skill），操作置灰 */
  path: string | null
  /** 同名的所有份（悬停里写明路径用）；第一份就是 path */
  dupPaths: string[]
  disabled: boolean
  exposed: boolean
}

export function pickTable(data: UsageData, scope: UsageScope, projectId: string | null): UsageTable {
  if (scope === 'global') return data.global
  return (projectId && data.projects[projectId]) || {}
}

/** 用量只记名字，操作要路径：按名字去 skills 里找。同名多处取列表里排最前的一份（不批量作用于所有同名）。
 *  **已不存在的普通名字不显示**（装回来又出现，计数仍留在文件里）；带冒号的（`插件:名字`）没有文件，显示但路径为 null */
export function buildUsageRows(
  table: UsageTable,
  skills: readonly SkillLite[],
  exposedOf: (path: string) => boolean,
  /** 项目范围时传：所选项目的 skill 目录（优先）和其它项目的 skill 目录（绝不作用）。全局范围不传 */
  scope?: { projectDir: string | null; otherProjectDirs: readonly string[] }
): { rows: UsageRow[]; total: number; kinds: number; never: string[] } {
  const byName = new Map<string, SkillLite[]>()
  for (const s of skills) byName.set(s.name, [...(byName.get(s.name) ?? []), s])
  const rows: UsageRow[] = []
  for (const [name, e] of Object.entries(table) as [string, UsageEntry][]) {
    const all = byName.get(name)
    if (!all && !name.includes(':')) continue
    let found = all
    if (all && scope) {
      const norm = (d: string): string => d.replace(/\/+$/, '')
      const mine = scope.projectDir ? norm(scope.projectDir) : null
      const others = new Set(scope.otherProjectDirs.map(norm))
      const ok = all.filter((s) => !others.has(norm(s.dir)))
      found = [...ok.filter((s) => norm(s.dir) === mine), ...ok.filter((s) => norm(s.dir) !== mine)]
    }
    const first = found?.[0]
    rows.push({
      name, n: e.n, approx: e.approx, last: e.last,
      path: first?.path ?? null,
      dupPaths: (found ?? []).map((s) => s.path),
      disabled: first?.disabled ?? false,
      exposed: first ? exposedOf(first.path) : true
    })
  }
  rows.sort((a, b) => b.n - a.n || b.last - a.last || a.name.localeCompare(b.name))
  const used = new Set(Object.keys(table))
  const never = [...new Set(skills.map((s) => s.name))].filter((n) => !used.has(n)).sort((a, b) => a.localeCompare(b))
  return { rows, total: rows.reduce((s, r) => s + r.n, 0), kinds: rows.length, never }
}

export function defaultUsageProject(projects: readonly { id: string }[], selectedProjectId: string | null, data: UsageData): string | null {
  if (selectedProjectId && projects.some((p) => p.id === selectedProjectId)) return selectedProjectId
  return projects.find((p) => data.projects[p.id])?.id ?? projects[0]?.id ?? null
}

export function relativeTime(last: number, now: number): { unit: 'now' | 'min' | 'hour' | 'day'; n: number } {
  const d = Math.max(0, now - last)
  if (d < 60e3) return { unit: 'now', n: 0 }
  if (d < 3600e3) return { unit: 'min', n: Math.floor(d / 60e3) }
  if (d < 24 * 3600e3) return { unit: 'hour', n: Math.floor(d / 3600e3) }
  return { unit: 'day', n: Math.floor(d / (24 * 3600e3)) }
}

/** 次数条相对本范围里的最大值；最少 4% 让短条看得见 */
export function barPercent(n: number, max: number): number {
  if (!max || max <= 0) return 4
  return Math.max(4, Math.round((n / max) * 100))
}
