// 统一记忆第二期 · 文件路径路：一轮对话写过 / 改过哪些项目文件（记进经历的 metadata.paths），问句里点了哪些文件（召回时按路径找经历）。
// 只认宿主事件里的结构化证据（shared/editReceipts.ts 的 editPaths / shellPaths：写类工具的入参与完成回执、终端命令的事后对比 exec.changes），
// 不猜命令行、不碰磁盘。读类工具不算。只存项目内相对路径（正斜杠）；项目外、家目录、往上跳出的、敏感文件一律不存。
//
// 写类工具（各家报成 kind:'edit' 的那几种，见各 adapter 的 execKindOf）：
//  · Claude：Write / Edit / MultiEdit / NotebookEdit（claudeEvents.ts）
//  · Codex：file_change（apply_patch 落地后的条目，codexEvents.ts）；路径认完成时的 changes
//  · ACP / omp：toolCall.kind = edit / delete / move（acp/translator.ts）；路径认完成时带的结构化 detail
//  · 各家终端命令：exec.changes 的 fileChanges[].path（session.ts 的事后对比）
import path from 'node:path'
import { sensitiveNameHint } from '../attachments/credentials.ts'
import { editPaths, shellPaths } from '../../shared/editReceipts.ts'

/** 敏感路径闸（召回库写入 runtime.ts prepareMemoryInput 与这里共用一份）：文件名像 .env / 私钥 / 凭证，或在 .ssh / .aws 等凭证目录里 */
export function isSensitivePath(p: string): boolean {
  return sensitiveNameHint(path.basename(p)) || /(^|[\\/])\.(?:ssh|aws|gnupg|kube|password-store)([\\/]|$)/i.test(p)
}

/** 一条经历最多记几个文件 */
export const MAX_EPISODE_PATHS = 20
const WORKTREE_PREFIX = /^\.worktrees\/[^/]+\//
const isAbs = (p: string): boolean => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\')

/** 任意写法的路径 → 项目内相对路径（正斜杠，去掉 `./`，工作树 `.worktrees/<名>/` 前缀折掉）；认不出、在项目外、家目录、敏感 → null。
 *  相对路径按 cwd（在项目内时）解析，否则按项目根。root 不是绝对路径时只收相对路径 */
export function projectRelative(raw: unknown, root: string, cwd?: string): string | null {
  if (typeof raw !== 'string') return null
  let p = raw.trim().replace(/\\/g, '/')
  if (!p || p.length > 1024 || p.startsWith('~') || p.includes('\0') || /^[a-z][a-z0-9+.-]*:\/\//i.test(p)) return null
  const rootAbs = isAbs(root)
  if (isAbs(p)) {
    if (!rootAbs) return null
    const rel = path.posix.relative(root.replace(/\\/g, '/'), p)
    if (!rel || rel.startsWith('..') || isAbs(rel)) return null
    p = rel
  } else if (rootAbs && cwd && isAbs(cwd)) {
    const base = cwd.replace(/\\/g, '/')
    const rel = path.posix.relative(root.replace(/\\/g, '/'), path.posix.resolve(base, p))
    if (rel && !rel.startsWith('..') && !isAbs(rel)) p = rel
  }
  p = path.posix.normalize(p).replace(/^(\.\/)+/, '')
  if (!p || p === '.' || p.startsWith('../') || p === '..' || p.startsWith('/')) return null
  p = p.replace(WORKTREE_PREFIX, '')
  if (!p || isSensitivePath(p)) return null
  return p
}

interface ExecEventLike { k?: unknown; execId?: unknown; kind?: unknown; detail?: unknown; output?: unknown; ok?: unknown; tool?: unknown; roomTaskPrivate?: unknown }

/** 一串对话事件（exec.start / exec.done / exec.changes，别的忽略）里这一轮**写成了**的项目文件。
 *  写类工具：kind 为 edit 且 exec.done ok；detail 用完成时的（有就覆盖开始那份）。失败的、私密房间任务、MCP 插件的调用不算 */
export function extractWrittenPaths(events: readonly unknown[], projectRoot: string, opts: { cwd?: string } = {}): string[] {
  const starts = new Map<string, ExecEventLike>()
  /** 私密房间任务的调用：它晚到的 exec.changes 也不算（同 chatReduce / conversationCode 的口径） */
  const privateIds = new Set<string>()
  const out = new Set<string>()
  const add = (raw: string): void => {
    if (out.size >= MAX_EPISODE_PATHS) return
    const rel = projectRelative(raw, projectRoot, opts.cwd)
    if (rel) out.add(rel)
  }
  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue
    const e = raw as ExecEventLike
    const id = typeof e.execId === 'string' ? e.execId : ''
    if (id && e.roomTaskPrivate === true && (e.k === 'exec.start' || e.k === 'exec.done')) privateIds.add(id)
    if (e.k === 'exec.start') { if (id) starts.set(id, e); continue }
    if (e.k === 'exec.changes') { if (!privateIds.has(id)) for (const p of shellPaths(e.detail)) add(p); continue }
    if (e.k !== 'exec.done') continue
    const start = id ? starts.get(id) : undefined
    if (id) starts.delete(id)
    const kind = e.kind ?? start?.kind
    if (kind !== 'edit' || e.ok !== true) continue
    for (const p of editPaths({
      kind: 'edit',
      state: 'ok',
      detail: typeof e.detail === 'string' ? e.detail : start?.detail,
      output: e.output,
      tool: e.tool ?? start?.tool,
      roomTaskPrivate: e.roomTaskPrivate ?? start?.roomTaskPrivate
    })) add(p)
  }
  return [...out]
}

/** 一组外来的路径（Bot 交付的 paths 等）→ 去重后的项目相对路径 */
export function normalizePaths(list: unknown, projectRoot: string): string[] {
  if (!Array.isArray(list)) return []
  const out = new Set<string>()
  for (const p of list) {
    if (out.size >= MAX_EPISODE_PATHS) break
    const rel = projectRelative(p, projectRoot)
    if (rel) out.add(rel)
  }
  return [...out]
}

/** 记忆条目的 cites 里算「文件」的那些：只认普通相对路径（`commit:` / `delivery:` / `user:` 等带前缀的引用、绝对路径、敏感文件不算） */
export function citePaths(cites: unknown): string[] {
  if (!Array.isArray(cites)) return []
  const out = new Set<string>()
  for (const c of cites) {
    if (typeof c !== 'string' || /^[a-z][a-z0-9_-]*:/i.test(c.trim())) continue
    const rel = projectRelative(c, '')
    if (rel) out.add(rel)
  }
  return [...out]
}

/** 不带 `/` 的裸文件名，后缀得在这张表里才算（`example.com`、`e.g` 这类不是文件） */
const BARE_EXT = new Set(['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'json', 'jsonc', 'md', 'mdx', 'css', 'scss', 'less', 'html', 'htm', 'yml', 'yaml', 'toml', 'ini', 'py', 'rs', 'go', 'swift', 'kt', 'java', 'c', 'h', 'cc', 'cpp', 'hpp', 'm', 'mm', 'sh', 'zsh', 'bash', 'txt', 'sql', 'vue', 'svelte', 'astro', 'lock', 'plist', 'xml', 'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'csv', 'ipynb', 'rb', 'php', 'lua', 'dart', 'gradle', 'cs'])
const TOKEN = /[A-Za-z0-9_.\-/@~+]+/g
/** 开头不剥 `.`（`./docs/a.md`、`.github/x.yml`），结尾剥（句号） */
const TRIM_EDGE = /^[,;:!?'"()[\]{}]+|[.,;:!?'"()[\]{}]+$/g

/** 说的是库 / 框架不是文件：「用 Node.js」「Vue.js 项目」。只拦不带目录的裸写法 */
const JS_LIBS = new Set(['node', 'vue', 'next', 'nuxt', 'react', 'preact', 'express', 'three', 'd3', 'chart', 'moment', 'angular', 'ember', 'backbone', 'alpine', 'solid', 'nest', 'p5', 'deno', 'knockout', 'meteor', 'socket', 'anime', 'pixi', 'babylon', 'phaser', 'video', 'highlight', 'marked', 'day', 'immer', 'zod'])
/** 第一段像域名（`example.com/a.html`）：带点、最后一截不是文件后缀 */
const DOMAIN_HEAD = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.([A-Za-z]{2,12})$/

function looksLikePath(tok: string, relaxed: boolean): boolean {
  if (!tok || tok.includes('@') || tok.includes('//')) return false
  const segs = tok.split('/')
  const base = segs[segs.length - 1] ?? ''
  const m = /^(.+)\.([A-Za-z][A-Za-z0-9]{0,9})$/.exec(base)
  if (!m || /^\d+$/.test(m[1])) return false
  if (segs.length > 1) {
    const head = DOMAIN_HEAD.exec(segs[0])
    return !(head && !BARE_EXT.has(head[1].toLowerCase()))
  }
  if (m[2].toLowerCase() === 'js' && JS_LIBS.has(m[1].toLowerCase())) return false
  if (relaxed) return true
  return BARE_EXT.has(m[2].toLowerCase())
}

/** 问句里点名的文件：`src/main/foo.ts`（紧挨着中文也认）、反引号包着的、裸文件名 `foo.ts`。网址、邮箱、版本号（0.7.2）不认；
 *  绝对路径给了 projectRoot 且在项目里就换成相对路径，否则不认。敏感文件不认 */
export function pathsInQuery(text: string, projectRoot = ''): string[] {
  if (typeof text !== 'string' || !text) return []
  const out = new Set<string>()
  const take = (tok: string, relaxed: boolean): void => {
    const t = tok.replace(TRIM_EDGE, '')
    if (!looksLikePath(t, relaxed) || /^www\./i.test(t)) return
    const rel = projectRelative(t, projectRoot)
    if (rel && out.size < MAX_EPISODE_PATHS) out.add(rel)
  }
  const noUrl = text.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, ' ').replace(/\bwww\.\S+/gi, ' ')
  for (const m of noUrl.matchAll(/`([^`\n]{1,300})`/g)) take(m[1].trim(), true)
  for (const m of noUrl.replace(/`[^`\n]{1,300}`/g, ' ').matchAll(TOKEN)) take(m[0], false)
  return [...out]
}
