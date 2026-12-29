// 能力登记表的解析与校验。纯函数；读文件的是 main 层（main/charter/shadow.ts）。
// 格式：resources/plugins/eas-capabilities/charter/registry.json。校验失败直接抛 —— 影子模式会把异常吞掉并记一行日志，
// 但测试会拿随包的那份登记表跑这个校验，坏了当场红。
import type { CharterModule, CharterRun, Registry, RegistryRow } from './types.ts'

/** 一行（when + do 合计）的字数上限。设计页写 70；旧规则里有压不到 70 的，放宽到 90 并在计划里记了原因。 */
export const ROW_MAX_CHARS = 90
const MODULES: CharterModule[] = ['workbench', 'bizone', 'always']
const RUNS: CharterRun[] = ['chat', 'terminal']
const CLIS = ['claude', 'codex', 'omp'] as const

function obj(v: unknown, where: string): Record<string, unknown> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${where} 必须是对象`)
  return v as Record<string, unknown>
}
function text(v: unknown, where: string, opts: { optional?: boolean } = {}): string {
  if (v === undefined && opts.optional) return ''
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${where} 必须是非空字符串`)
  return v.trim()
}
function strings(v: unknown, where: string): string[] {
  if (v === undefined) return []
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !x.trim())) throw new Error(`${where} 必须是字符串数组`)
  return (v as string[]).map((x) => x.trim())
}

/** `read` 只能是指引目录里的单个文件名。 */
function readName(v: unknown, where: string): string | undefined {
  if (v === undefined) return undefined
  if (typeof v !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/.test(v) || v.includes('..')) throw new Error(`${where}.read 必须是指引目录里的单个 .md 文件名`)
  return v
}

function parseRow(raw: unknown, i: number): RegistryRow {
  const where = `rows[${i}]`
  const r = obj(raw, where)
  const id = text(r.id, `${where}.id`)
  const module = r.module as CharterModule
  if (!MODULES.includes(module)) throw new Error(`${where}.module 必须是 ${MODULES.join(' / ')}`)
  const when = text(r.when, `${where}.when`)
  const doText = text(r.do, `${where}.do`)
  if ((when + doText).length > ROW_MAX_CHARS) throw new Error(`${where}（${id}）过长：${(when + doText).length} 字，上限 ${ROW_MAX_CHARS}`)
  if (r.origin !== 'legacy' && r.origin !== 'new') throw new Error(`${where}.origin 必须是 legacy / new`)
  const modes = r.modes === undefined ? [...RUNS] : (strings(r.modes, `${where}.modes`) as CharterRun[])
  if (!modes.length || modes.some((m) => !RUNS.includes(m))) throw new Error(`${where}.modes 只能含 ${RUNS.join(' / ')}`)
  let cli: RegistryRow['cli']
  if (r.cli !== undefined) {
    const c = obj(r.cli, `${where}.cli`)
    cli = {}
    for (const k of Object.keys(c)) {
      if (!(CLIS as readonly string[]).includes(k)) throw new Error(`${where}.cli.${k} 不是已知的 CLI`)
      cli[k as (typeof CLIS)[number]] = text(c[k], `${where}.cli.${k}`)
    }
  }
  return {
    id, module, when, do: doText, read: readName(r.read, where), modes, cli,
    claims: strings(r.claims, `${where}.claims`), covers: strings(r.covers, `${where}.covers`),
    origin: r.origin,
    off: r.off === undefined ? undefined : text(r.off, `${where}.off`),
    missing: r.missing === undefined ? undefined : text(r.missing, `${where}.missing`),
    onDemand: r.onDemand === undefined ? undefined : text(r.onDemand, `${where}.onDemand`),
    lite: r.lite === true
  }
}

export function parseRegistry(value: unknown): Registry {
  const v = obj(value, '登记表')
  if (v.schemaVersion !== 1) throw new Error('登记表 schemaVersion 必须是 1')
  const core = obj(v.core, 'core')
  if (!Array.isArray(v.rows)) throw new Error('rows 必须是数组')
  const rows = v.rows.map(parseRow)
  const seen = new Set<string>()
  for (const r of rows) {
    if (seen.has(r.id)) throw new Error(`行 id 重复：${r.id}`)
    seen.add(r.id)
  }
  const deferredRaw = v.deferred === undefined ? [] : v.deferred
  if (!Array.isArray(deferredRaw)) throw new Error('deferred 必须是数组')
  const deferred = deferredRaw.map((d, i) => {
    const o = obj(d, `deferred[${i}]`)
    return { claim: text(o.claim, `deferred[${i}].claim`), why: text(o.why, `deferred[${i}].why`) }
  })
  return {
    schemaVersion: 1,
    core: {
      lines: strings(core.lines, 'core.lines'),
      chatLines: strings(core.chatLines, 'core.chatLines'),
      lite: text(core.lite, 'core.lite'),
      capHeader: text(core.capHeader, 'core.capHeader'),
      capFooter: text(core.capFooter, 'core.capFooter'),
      covers: strings(core.covers, 'core.covers')
    },
    rows,
    deferred
  }
}

/** 一个工具是不是被登记表认领了：行的 claims、或 deferred。前缀以 `_` 结尾。 */
export function claimedBy(registry: Registry, tool: string): string | undefined {
  const hit = (c: string): boolean => (c.endsWith('_') ? tool.startsWith(c) : tool === c)
  for (const r of registry.rows) if (r.claims.some(hit)) return r.id
  for (const d of registry.deferred) if (hit(d.claim)) return `deferred:${d.claim}`
  return undefined
}
