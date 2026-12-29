#!/usr/bin/env node
/**
 * 图纸按需注入 —— Claude Code PreToolUse 钩子脚本
 *
 * 职责：agent 要 Edit/Write/MultiEdit/NotebookEdit 一个文件时，按真实路径查
 *       scripts/build-arch-index.mjs 生成的缓存索引 docs/architecture/arch-index.generated.json，
 *       命中就把对应的图纸小节（10d-专题记录.md / 03b-补充护栏详情.md 里的原文）通过
 *       additionalContext 自动递进模型上下文——不需要 agent 自己记得去翻索引、也不需要索引
 *       文字和图纸内容手工保持同步。背景见 docs/plans/2026-11-19-arch-index-ondemand-design.md。
 *
 * 和 arch-guard.mjs 的关系：arch-guard.mjs 管「提交时该不该拦」（matcher: Bash），
 * 这个脚本管「编辑/新建文件时该递什么」（matcher: Edit|Write|MultiEdit|NotebookEdit），
 * 两者独立、互不影响，只共享同一套 `{hookSpecificOutput:{hookEventName,additionalContext}}` 输出格式。
 *
 * **仓库根按「被编辑的那个文件」算，不按这个脚本自己在哪算**（2026-11-19 整分支终审 Critical）：
 * `.claude/settings.json` 里 hook 的 command 写死的是主仓库里这份脚本的绝对路径，而这个仓库
 * 绝大多数真实工作在 `.worktrees/<name>/`、`/private/tmp/<name>/` 这类独立工作树里做。旧写法
 * `resolve(dirname(import.meta.url), '..')` 在工作树会话里永远算出主仓库根，于是工作树里的文件
 * 全部算成「在仓库外」→ 一条都不命中。现在从 file_path 的目录（新建文件时父目录可能还不存在，
 * 就往上找第一个存在的祖先）问 `git rev-parse --show-toplevel`，再读**那个仓库根自己签出的**
 * 缓存文件——不同工作树可能签出不同提交，缓存也该各用各的。
 *
 * Hook 本身**不扫描 markdown、不做任何模糊匹配**——那是生成阶段
 * （scripts/build-arch-index.mjs + scripts/lib/archIndex.mjs）的一次性成本，
 * 这里只问一次 git、再对缓存 JSON 精确查一次表。
 *
 * 输出顺序与体积（终审 Important #4）：03b（安全护栏）的命中排在 10d 前面，万一上游对
 * additionalContext 有截断，护栏优先保住；单个小节正文超过 MAX_EXCERPT 字就截断，末尾写明
 * 完整内容在哪份文档的哪一节。
 *
 * 任何异常（stdin 不是合法 JSON、路径不在任何 git 仓库里、git 不可用、缓存文件不存在或不是
 * 合法 JSON、没命中……）都静默放行、exit 0——和 arch-guard.mjs 同一个原则："守门/递送坏了
 * 不该把人锁在门外"。
 *
 * **退出用 `process.exitCode`，不能用 `process.exit()`**（2026-11-19 审查 Critical）：
 * `process.exit()` 会在 stdout 这条管道还没真正 flush 完之前就把进程杀掉——Node 文档
 * 明确警告过这条，同目录 `eas-write-guard.mjs`/`eas-pretooluse.mjs` 已经为同一个坑写过
 * 注释。命中条目多的文件（`src/main/phone/server.ts` 十几个小节）产出的 `additionalContext`
 * 远大于 POSIX 管道常见的 64KB 缓冲区——实测用 `process.exit()` 会把 stdout 悄悄截断成一份
 * 不合法的半截 JSON。改成只设 `process.exitCode`，让 Node 在这次写入真正 flush 完之后自然退出。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const CACHE_REL = 'docs/architecture/arch-index.generated.json'
/** 单个小节正文的注入上限（字符）。实测 278 个小节 p95 ≈ 7.7k、最大 ≈ 31k，8000 只截最长的十几个。 */
export const MAX_EXCERPT = 8000

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

/** 这次工具调用要改的文件路径；不是编辑类工具或没给路径就是 null。 */
export function targetPathOf(payload) {
  if (!EDIT_TOOLS.has(payload?.tool_name)) return null
  const input = payload?.tool_input
  const p = payload.tool_name === 'NotebookEdit' ? (input?.notebook_path ?? input?.file_path) : input?.file_path
  return typeof p === 'string' && p ? p : null
}

/**
 * 把「相对某个仓库根」的路径换成缓存里 pathToSectionIds 键的格式（相对仓库根、正斜杠分隔）。
 * 纯字符串运算，不碰文件系统。落在仓库根之外（以 `..` 开头）或者等于仓库根本身都返回 null——宁可不查，不要猜。
 */
function toRepoRelativePath(filePath, repoRoot) {
  if (typeof filePath !== 'string' || !filePath) return null
  const abs = isAbsolute(filePath) ? filePath : resolve(repoRoot, filePath)
  const rel = relative(repoRoot, abs)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
  return rel.split(sep).join('/')
}

/**
 * 问 git：这个文件真正属于哪个仓库根（主仓库还是某个工作树），以及它相对那个根的路径。
 * - 相对路径按 baseCwd（hook payload 的 cwd）解析；
 * - 文件本身 / 父目录可能还不存在（Write 新建到新目录），就往上找第一个存在的祖先目录去问 git，
 *   再把没走到的那几段原样接回去；
 * - 祖先目录和 git 给的根都过一遍 realpath（macOS 上 /tmp → /private/tmp 这类符号链接，
 *   不然 relative() 会算出 `../..`）。
 * 不在任何 git 仓库里、git 不可用、路径落在根之外——一律返回 null。
 */
export function resolveRepoContext(filePath, baseCwd) {
  if (typeof filePath !== 'string' || !filePath) return null
  const abs = isAbsolute(filePath) ? filePath : resolve(baseCwd || process.cwd(), filePath)
  let dir = dirname(abs)
  const rest = [basename(abs)]
  for (;;) {
    let isDir = false
    try {
      isDir = existsSync(dir) && statSync(dir).isDirectory()
    } catch {
      isDir = false
    }
    if (isDir) break
    const up = dirname(dir)
    if (up === dir) return null
    rest.unshift(basename(dir))
    dir = up
  }
  let realDir
  let top
  try {
    realDir = realpathSync(dir)
    top = execFileSync('git', ['-C', realDir, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000
    }).trim()
    if (!top) return null
    top = realpathSync(top)
  } catch {
    return null
  }
  const relPath = toRepoRelativePath(join(realDir, ...rest), top)
  return relPath === null ? null : { root: top, relPath }
}

function clampExcerpt(hit) {
  const text = hit.excerpt.trim()
  if (text.length <= MAX_EXCERPT) return text
  const cut = text.lastIndexOf('\n', MAX_EXCERPT)
  const head = text.slice(0, cut > MAX_EXCERPT / 2 ? cut : MAX_EXCERPT).trimEnd()
  return `${head}\n……（本节 ${text.length} 字，只递了前一部分；完整内容见 docs/architecture/${hit.doc} 的「${hit.heading}」）`
}

/** 03b（护栏）排在 10d（导航）前面；同一份文档内保持缓存里的原有顺序。 */
function docRank(doc) {
  return String(doc).startsWith('03') ? 0 : 1
}

/**
 * 纯函数：给定「相对仓库根的路径」和已经读进内存的缓存 JSON，算出 additionalContext 正文；
 * 不命中返回 null。不做任何文件系统 / stdin / stdout 操作。
 */
export function renderHit(relPath, cacheData) {
  if (typeof relPath !== 'string' || !relPath) return null
  const pathToSectionIds = cacheData?.pathToSectionIds
  const sections = cacheData?.sections
  if (!pathToSectionIds || typeof pathToSectionIds !== 'object' || Array.isArray(pathToSectionIds)) return null
  if (!Array.isArray(sections)) return null

  const ids = pathToSectionIds[relPath]
  if (!Array.isArray(ids) || ids.length === 0) return null

  const hits = ids
    .map((id) => sections[id])
    .filter((s) => s && typeof s === 'object' && typeof s.excerpt === 'string')
    .map((s, i) => ({ s, i }))
    .sort((a, b) => docRank(a.s.doc) - docRank(b.s.doc) || a.i - b.i)
    .map(({ s }) => s)
  if (hits.length === 0) return null

  const body = hits.map((h) => `· ${h.doc} —— ${h.heading}\n${clampExcerpt(h)}`).join('\n\n')
  return `这个文件在架构图纸里有相关记录（按路径自动命中，03b 护栏在前、10d 导航在后）：\n\n${body}`
}

/**
 * 纯函数（保留给测试与调用方）：payload + 缓存 + 已知仓库根 → additionalContext 正文或 null。
 * 真实 hook 不用它算仓库根（见 main()：仓库根来自 resolveRepoContext）。
 */
export function resolveHit(payload, cacheData, repoRoot) {
  const relPath = toRepoRelativePath(targetPathOf(payload), repoRoot)
  return relPath === null ? null : renderHit(relPath, cacheData)
}

function main() {
  let payload
  try {
    payload = JSON.parse(readFileSync(0, 'utf8') || '{}')
  } catch {
    return 0
  }

  const filePath = targetPathOf(payload)
  if (!filePath) return 0
  const ctx = resolveRepoContext(filePath, typeof payload?.cwd === 'string' ? payload.cwd : undefined)
  if (!ctx) return 0

  let cacheData
  try {
    cacheData = JSON.parse(readFileSync(join(ctx.root, CACHE_REL), 'utf8'))
  } catch {
    return 0
  }

  let context
  try {
    context = renderHit(ctx.relPath, cacheData)
  } catch {
    return 0
  }
  if (!context) return 0

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext: context
      }
    })
  )
  return 0
}

// 被 import 时（测试）只取上面的函数，不跑主流程
if (import.meta.main) {
  let code = 0
  try {
    code = main()
  } catch {
    code = 0 // 递送坏了不能把人锁在门外
  }
  // 只设 exitCode、不调 process.exit()——见文件头那条 2026-11-19 审查 Critical 的注释。
  process.exitCode = code
}
