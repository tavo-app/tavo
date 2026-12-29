// skill 调用统计的纯逻辑（2026-10-29，docs/superpowers/specs/2026-10-29-skill-usage-stats-design.md）：
// 识别「这条工具调用是不是在用某个 skill」、同会话去重、聚合进全局 / 项目两张表、读盘清洗。
// 不引 electron / fs：node --test 直接测。读写文件与推送在 usageStore.ts / usageRuntime.ts。

import type { UsageData, UsageTable } from '../../shared/skillUsage.ts'
// 数据形状在 shared/skillUsage.ts（界面也要用，shared 不能反过来引 main）；这里转出一份，usageStore / usageRuntime 的 import 不用改
export type { UsageData, UsageEntry, UsageTable } from '../../shared/skillUsage.ts'
export const USAGE_DEDUPE_MS = 300_000

const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/

/** skill 名 / 项目 id 当对象键用：非空、≤120、无控制字符、不是原型相关名字（写进普通对象会污染原型） */
export function validName(name: unknown): name is string {
  return typeof name === 'string' && name.trim().length > 0 && name.length <= 120 && !CONTROL.test(name) && !BAD_KEYS.has(name)
}

export const emptyUsage = (now: number): UsageData => ({ v: 1, since: now, global: {}, projects: {} })

const table = (): UsageTable => Object.create(null) as UsageTable

function cleanTable(raw: unknown): UsageTable {
  const out = table()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!validName(k) || !v || typeof v !== 'object') continue
    const e = v as { n?: unknown; approx?: unknown; last?: unknown }
    if (typeof e.n !== 'number' || !Number.isInteger(e.n) || e.n < 1) continue
    const approx = typeof e.approx === 'number' && Number.isInteger(e.approx) && e.approx >= 0 ? Math.min(e.approx, e.n) : 0
    const last = typeof e.last === 'number' && Number.isFinite(e.last) && e.last >= 0 ? e.last : 0
    out[k] = { n: e.n, approx, last }
  }
  return out
}

/** 读盘清洗：坏结构当空，坏条目单条丢（不作废整份）。返回的表是无原型对象，键怎么取都不会碰到 Object.prototype */
export function sanitizeUsage(raw: unknown, now: number): UsageData {
  if (!raw || typeof raw !== 'object' || (raw as { v?: unknown }).v !== 1) return emptyUsage(now)
  const r = raw as { since?: unknown; global?: unknown; projects?: unknown }
  const since = typeof r.since === 'number' && Number.isFinite(r.since) && r.since > 0 ? r.since : now
  const projects: Record<string, UsageTable> = Object.create(null)
  if (r.projects && typeof r.projects === 'object' && !Array.isArray(r.projects)) {
    for (const [pid, t] of Object.entries(r.projects as Record<string, unknown>)) {
      if (!validName(pid)) continue
      const clean = cleanTable(t)
      if (Object.keys(clean).length) projects[pid] = clean
    }
  }
  return { v: 1, since, global: cleanTable(r.global), projects }
}

function bump(t: UsageTable | undefined, name: string, approx: boolean, at: number): UsageTable {
  const next = Object.assign(table(), t)
  const e = next[name]
  next[name] = { n: (e?.n ?? 0) + 1, approx: (e?.approx ?? 0) + (approx ? 1 : 0), last: Math.max(e?.last ?? 0, at) }
  return next
}

/** 记一次使用：全局 +1，有项目再给项目 +1。不改入参 */
export function applyUse(d: UsageData, u: { projectId: string | null; name: string; approx: boolean; at: number }): UsageData {
  if (!validName(u.name)) return d
  const global = bump(d.global, u.name, u.approx, u.at)
  if (!u.projectId || !validName(u.projectId)) return { ...d, global }
  const projects = Object.assign(Object.create(null) as Record<string, UsageTable>, d.projects)
  projects[u.projectId] = bump(d.projects[u.projectId], u.name, u.approx, u.at)
  return { ...d, global, projects }
}

export interface SkillUseEvent { cli: string; label: string; detail: string; /** exec.start 的种类；'edit'（改文件）不算读 SKILL.md */ kind?: string }

/** 一条 exec.start 里用到了哪些 skill。
 *  Claude：只认 `Skill` 工具（label 就是工具名，detail 是 JSON 入参），精确；它的 Read 不算。
 *  Codex / omp：没有 Skill 工具，只能看有没有读 `<root>/<名字>/SKILL.md`（root 是已登记的 skill 目录），近似。
 *  读 references / 脚本、SKILL.md.bak、多一层目录、根之外都不算。一条命令里读了几个就各算各的，同名只算一次 */
export function detectSkillUses(ev: SkillUseEvent, roots: readonly string[], home: string): { name: string; approx: boolean }[] {
  if (ev.cli === 'claude') {
    if (ev.label !== 'Skill') return []
    try {
      const j = JSON.parse(ev.detail) as { skill?: unknown }
      const n = typeof j?.skill === 'string' ? j.skill.trim() : ''
      return validName(n) ? [{ name: n, approx: false }] : []
    } catch {
      return []
    }
  }
  if (ev.kind === 'edit') return [] // 编辑 SKILL.md 不是「用」这个 skill
  const text = ev.detail + '\n' + ev.label
  if (!text.includes('SKILL.md')) return []
  const names: string[] = []
  for (const root of roots) {
    const r = root.replace(/\/+$/, '')
    if (!r) continue
    const prefixes = [r]
    if (home && r.startsWith(home + '/')) prefixes.push('~' + r.slice(home.length))
    for (const prefix of prefixes) {
      let from = 0
      for (;;) {
        const i = text.indexOf(prefix + '/', from)
        if (i < 0) break
        const rest = text.slice(i + prefix.length + 1)
        const m = /^([^/\s"'`\\]+)\/SKILL\.md(?![\w.])/.exec(rest)
        if (m && validName(m[1]) && !names.includes(m[1])) names.push(m[1])
        from = i + prefix.length + 1
      }
    }
  }
  return names.map((name) => ({ name, approx: true }))
}

/** 近似那一支的去重：同一会话同一个 skill 在窗口内重复读只算一次（Codex / omp 读一个 skill 常 cat 好几次）。Claude 的 Skill 调用不用它 */
export function createSkillUseDedupe(windowMs = USAGE_DEDUPE_MS): { shouldCount(sessionId: string, name: string, at: number): boolean } {
  const seen = new Map<string, number>()
  return {
    shouldCount(sessionId, name, at) {
      const key = sessionId + '\u0000' + name
      const prev = seen.get(key)
      if (prev !== undefined && at - prev < windowMs) return false
      seen.set(key, at)
      if (seen.size > 500) for (const [k, t] of seen) if (at - t >= windowMs) seen.delete(k)
      return true
    }
  }
}
