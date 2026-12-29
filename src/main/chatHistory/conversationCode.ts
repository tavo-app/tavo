import path from 'node:path'
import { editPaths, shellPaths } from '../../shared/editReceipts.ts'
import { execChanges } from '../../shared/execChanges.ts'
import type { FileChange } from '../../shared/fileDiff.ts'
import type { CodeDiff, CodeEvidence, CodeLog, CodeRound } from '../../shared/assetTransfer.ts'
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
const sourceName =
  /(?:\.(?:[cm]?[jt]sx?|vue|svelte|pyi?|rb|rs|go|java|kt|kts|swift|[ch](?:pp|xx)?|cs|sql|sh|bash|zsh|ps1|php|lua|dart|r|scala|exs?|elm|clj|m[m]?|html?|css|scss|sass|less|jsonc?|ya?ml|toml|xml|proto|graphql|zig|gradle|ini)|(?:^|\/)(?:Makefile|Dockerfile|CMakeLists\.txt|Justfile|Gemfile))$/i
const apiOf = (cwd: string): typeof path.posix => (/^[A-Za-z]:[\\/]|^\\\\/.test(cwd) ? path.win32 : path.posix)
/** 项目根：对话目录要么就是它，要么是它的 `.worktrees/<名字>`（conversationAssetStore 的 workOf 已校验过这个形状） */
export function projectRootOf(cwd: string, api: typeof path.posix = path): string {
  const up = api.dirname(cwd)
  return api.basename(up) === '.worktrees' ? api.dirname(up) : cwd
}
/** 同项目 `.worktrees/<名字>/` 里的文件 → 树名与树内路径；不是就 null。只看字面，真实路径由打开时复验 */
export function siblingTree(root: string, abs: string, api: typeof path.posix = path): { tree: string; rest: string } | null {
  const [dir, tree, ...rest] = api.relative(root, abs).split(api.sep)
  return dir === '.worktrees' && tree && tree !== '..' && rest.length && !rest.some((s) => ['.git', '.worktrees', 'node_modules'].includes(s))
    ? { tree, rest: rest.join('/') }
    : null
}
type Touch = { path: string; round: number; evidence: CodeEvidence; change?: FileChange }
/** 本对话记录里每一次「动了一个代码文件」，按发生顺序。文件名与改动都只取回执 */
function touches(turns: readonly unknown[], cwd: string): { list: Touch[]; latestRound: number; outside: number } {
  const api = apiOf(cwd)
  const list: Touch[] = [],
    outside = new Set<string>()
  let round = 0
  const root = projectRootOf(cwd, api)
  const relOf = (p: unknown, written: boolean): string | null => {
    if (typeof p !== 'string' || !p || p.length > 1024 || /[\x00-\x1f]/.test(p)) return null
    const abs = api.resolve(cwd, p),
      rel = api.relative(cwd, abs).split(api.sep).join('/'),
      parts = rel.split('/')
    if (
      !rel ||
      !sourceName.test(rel) ||
      parts.some((s) => ['.git', 'node_modules', '.ssh', '.aws', '.gnupg'].includes(s))
    )
      return null
    const dotted = p.split(/[\\/]/).includes('..')
    if (written && !dotted && (parts[0] === '..' || parts[0] === '.worktrees') && siblingTree(root, abs, api)) return rel
    // 其余的不列、打不开，但要让用户知道少了几个
    if (api.isAbsolute(rel) || parts[0] === '..' || parts.includes('.worktrees') || dotted) {
      outside.add(abs)
      return null
    }
    return rel
  }
  for (const t of turns) {
    if (!record(t)) continue
    if (t.role === 'user') {
      round++
      continue
    }
    if (t.role !== 'assistant' || !Array.isArray(t.execs)) continue
    for (const e of t.execs) {
      if (!record(e) || e.roomTaskPrivate === true || e.state !== 'ok' || (record(e.tool) && e.tool.server))
        continue
      if (e.kind !== 'edit' && e.kind !== 'terminal') continue
      const evidence: CodeEvidence = e.kind === 'edit' ? 'confirmed' : 'observed'
      const paths =
        e.kind === 'edit'
          ? Array.isArray(e.writePaths)
            ? e.writePaths.slice(0, 128)
            : editPaths(e)
          : Array.isArray(e.observedPaths)
            ? e.observedPaths.slice(0, 20)
            : shellPaths(e.changes)
      const rels = new Set(paths.map((p) => relOf(p, e.kind === 'edit')).filter((r): r is string => !!r))
      if (!rels.size) continue
      const changes = execChanges(e)
      for (const rel of rels) {
        const own = changes.filter((c) => relOf(c.path, e.kind === 'edit') === rel)
        if (!own.length) list.push({ path: rel, round, evidence })
        for (const change of own) list.push({ path: rel, round, evidence, change: { ...change, path: rel } })
      }
    }
  }
  return { list, latestRound: round, outside: outside.size }
}
export function codeLogFor(turns: readonly unknown[], cwd: string): CodeLog {
  const { list, latestRound, outside } = touches(turns, cwd)
  const files = new Map<string, Map<number, CodeRound>>()
  for (const { path, round, evidence, change } of list) {
    const group = files.get(path) ?? new Map<number, CodeRound>()
    files.set(path, group)
    const r = group.get(round) ?? { round, evidence }
    group.set(round, r)
    if (evidence === 'confirmed') r.evidence = evidence
    if (!change) continue
    // 同一轮里先新建又接着改 = 新建；最后删掉了 = 删除
    r.op = change.op === 'delete' ? 'delete' : r.op === 'add' ? 'add' : change.op
    r.added = (r.added ?? 0) + change.added
    r.removed = (r.removed ?? 0) + change.removed
  }
  return {
    latestRound,
    outside,
    files: [...files]
      .map(([rel, entries]) => {
        const s = /^\.\.?(?:worktrees)?\//.test(rel) ? siblingTree(projectRootOf(cwd, apiOf(cwd)), apiOf(cwd).resolve(cwd, rel), apiOf(cwd)) : null
        return { path: rel, ...(s ? { tree: s.tree, shown: s.rest } : {}), rounds: [...entries.values()].reverse() }
      })
      .sort((a, b) => b.rounds[0].round - a.rounds[0].round || a.path.localeCompare(b.path))
  }
}
/** 一次最多带回多少轮的改动 */
const DIFF_ROUNDS = 20
/** 一轮里最多带回多少处（同一个文件一轮里改几十次时） */
const ROUND_CHANGES = 30
export function codeDiffFor(turns: readonly unknown[], cwd: string, rel: string): CodeDiff {
  const rounds = new Map<number, FileChange[]>()
  for (const t of touches(turns, cwd).list)
    if (t.path === rel) rounds.set(t.round, [...(rounds.get(t.round) ?? []), ...(t.change ? [t.change] : [])])
  const all = [...rounds].reverse().map(([round, changes]) => ({ round, changes: changes.slice(-ROUND_CHANGES), more: Math.max(0, changes.length - ROUND_CHANGES) }))
  return { rounds: all.slice(0, DIFF_ROUNDS), older: Math.max(0, all.length - DIFF_ROUNDS) }
}
