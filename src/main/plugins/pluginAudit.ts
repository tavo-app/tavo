// 插件草稿 / 指引审计（零 electron，`node --test` 裸跑）。
//
// 为什么在 src/main：用户机器上没有宿主仓库，正式包也不带 scripts/（package.json 的 files 只有 out/**），
// 所以 plugin_check（宿主工具）要用的审计必须住在 src 里；scripts/plugin-guides-audit.mjs 反过来引用这里，保持单一来源。
//
// 草稿 = AI 写在 <项目>/.eas/plugin-drafts/<名>/ 里、还没装的插件。自建插件只自用、不发公共市场，但本地代码以用户权限运行（没有 OS 沙箱），
// 所以草稿目录先过一道文件规则（来源：设计稿 docs/plans/2026-11-03-builtin-plugin-author-design.md 第 13 节 + 安全评审）：
//   · 只收 ASCII 文件名，拒中文 / 空格 / Windows 流名 / 保留名 / 尾随点；点文件与 node_modules 一律拒（收据、.git、.env 都不该出现在草稿里）
//   · 只收白名单扩展名，拒二进制 / 原生模块 / 脚本；拒符号链接（不跟随）、硬链接（nlink>1，防把项目外文件换个名字带进来）、可执行位
//   · 单文件 ≤512KB、整体 ≤4MB、文件数 ≤200；大小写不敏感的重名拒（APFS / NTFS 上会互相覆盖）
// 这是机器检查，不替代用户在确认框里的判断；它也不跟随任何链接去读项目外的东西。
import fs from 'node:fs'
import path from 'node:path'
import { auditPluginPayment, type AuditFile, type AuditResult } from '../../shared/pluginPaymentAudit.ts'
import { DECL_LIMITS, GUIDE_ID } from '../../shared/charter/pluginDecl.ts'

export const DRAFT_EXTS = ['.json', '.mjs', '.js', '.html', '.svg', '.md', '.txt', '.css']
export const DRAFT_LIMITS = { file: 512 * 1024, total: 4 * 1024 * 1024, files: 200 } as const
const SEGMENT = /^[A-Za-z0-9._-]+$/
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i
const kb = (n: number): string => `${Math.round(n / 1024)}KB`

/** 大小写不敏感的重名判定（纯函数，方便在大小写不敏感的文件系统上也能测）：登记 rel，若已有只差大小写的另一条就返回那一条。 */
export function caseCollision(seen: Map<string, string>, rel: string): string | null {
  const key = rel.toLowerCase()
  const prior = seen.get(key)
  if (prior !== undefined && prior !== rel) return prior
  seen.set(key, rel)
  return null
}

export interface DraftFile { path: string; size: number }
export interface DraftAudit { errors: string[]; warnings: string[]; files: DraftFile[] }

/** 逐层 lstat 走一遍草稿目录：不跟随任何链接，违规项逐条报；返回通过检查的文件清单（相对路径、大小）。不抛。 */
export function auditDraftFiles(root: string): DraftAudit {
  const errors: string[] = [], warnings: string[] = [], files: DraftFile[] = []
  let top: fs.Stats
  try { top = fs.lstatSync(root) } catch { return { errors: [`草稿目录不存在：${root}`], warnings, files } }
  if (top.isSymbolicLink()) return { errors: ['草稿目录本身是符号链接，不收'], warnings, files }
  if (!top.isDirectory()) return { errors: ['草稿路径不是目录'], warnings, files }

  const seen = new Map<string, string>()
  let total = 0
  const walk = (dir: string, rel: string): void => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch (e) { errors.push(`${rel || '.'}：读不了（${e instanceof Error ? e.message : String(e)}）`); return }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.name === '.DS_Store') { warnings.push(`${r}：macOS 的 .DS_Store，已忽略（装的时候也不会带上）`); continue }
      if (e.name === 'node_modules') { errors.push(`${r}：草稿里不能有 node_modules，依赖请打成单文件`); continue }
      if (e.name.startsWith('.')) { errors.push(`${r}：点文件不收（收据、.git、.env 都不该出现在草稿里）`); continue }
      if (!SEGMENT.test(e.name) || e.name.endsWith('.') || RESERVED.test(e.name)) { errors.push(`${r}：文件名只能用英文字母、数字、点、下划线、连字符，且不能以点结尾或用系统保留名`); continue }
      const prior = caseCollision(seen, r)
      if (prior !== null) { errors.push(`${r}：和 ${prior} 只差大小写，在 macOS / Windows 上会互相覆盖（重名）`); continue }
      const full = path.join(dir, e.name)
      let st: fs.Stats
      try { st = fs.lstatSync(full) } catch { continue }
      if (st.isSymbolicLink()) { errors.push(`${r}：符号链接，不跟随也不收`); continue }
      if (st.isDirectory()) { walk(full, r); continue }
      if (!st.isFile()) { errors.push(`${r}：不是普通文件`); continue }
      const ext = path.extname(e.name).toLowerCase()
      if (!DRAFT_EXTS.includes(ext)) { errors.push(`${r}：扩展名 ${ext || '（无）'} 不在白名单（${DRAFT_EXTS.join(' ')}）`); continue }
      if (st.nlink > 1) { errors.push(`${r}：硬链接（nlink=${st.nlink}），可能把项目外的文件换个名字带进来`); continue }
      if (st.mode & 0o111) { errors.push(`${r}：带可执行位`); continue }
      if (st.size > DRAFT_LIMITS.file) { errors.push(`${r}：${kb(st.size)} 超过单文件 ${kb(DRAFT_LIMITS.file)} 上限`); continue }
      total += st.size
      files.push({ path: r, size: st.size })
    }
  }
  walk(root, '')
  if (!files.some((f) => f.path === 'plugin.json')) errors.push('根部没有 plugin.json（文件名要一模一样，小写）')
  if (files.length > DRAFT_LIMITS.files) errors.push(`文件数 ${files.length} 超过上限 ${DRAFT_LIMITS.files}`)
  if (total > DRAFT_LIMITS.total) errors.push(`整体 ${kb(total)} 合计超过 ${kb(DRAFT_LIMITS.total)} 上限`)
  return { errors, warnings, files }
}

/** 读草稿里的白名单文本文件（给支付审计用）。不跟随链接、不读点文件 / node_modules / 超大文件；不抛。 */
export function readDraftTexts(root: string): AuditFile[] {
  const out: AuditFile[] = []
  const walk = (dir: string, rel: string): void => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.isSymbolicLink()) continue
      const r = rel ? `${rel}/${e.name}` : e.name
      const full = path.join(dir, e.name)
      if (e.isDirectory()) { walk(full, r); continue }
      if (!e.isFile() || !DRAFT_EXTS.includes(path.extname(e.name).toLowerCase())) continue
      try { if (fs.lstatSync(full).size <= DRAFT_LIMITS.file) out.push({ path: r, text: fs.readFileSync(full, 'utf8') }) } catch { /* 读不了就跳过 */ }
    }
  }
  walk(root, '')
  return out
}

/** 支付硬检查（R1 必须显式写 spends / R2 写法合法 / R3 声明不花钱却出现支付信号）。自建插件不认任何豁免。 */
export function auditDraftPayment(root: string, manifest: unknown): AuditResult {
  return auditPluginPayment({ manifest, files: readDraftTexts(root), waivers: [] })
}

// ───────────────────────── 指引（manifest guides + 包里 guides/）─────────────────────────
// 从 scripts/plugin-guides-audit.mjs 搬来，规则不变：声明写坏的、声明了包里没有的、包里有但没声明的、非 .md、符号链接、超大，都是错误。
// 宿主运行时对写坏的声明是**悄悄丢掉那一条**（shared/charter/pluginDecl.ts 的 guidesFromManifest），所以在这里拦住。
// 规则与读取模块 src/main/plugins/pluginGuides.ts 对齐：id / ref 只认小写字母数字连字符；单次读取 6000 字。
export const GUIDE_FILE_MAX = 24 * 1024
export const GUIDE_TOTAL_MAX = 200 * 1024
const READ_CHARS = 6000

const lstat = (p: string): fs.Stats | null => { try { return fs.lstatSync(p) } catch { return null } }

/** 返回 { errors, warnings }（字符串数组）；不抛。 */
export function auditGuides(pdir: string, manifest: unknown): { errors: string[]; warnings: string[] } {
  const errors: string[] = [], warnings: string[] = []
  const root = path.join(pdir, 'guides')
  const rootStat = lstat(root)
  const raw = (manifest && typeof manifest === 'object' ? (manifest as { guides?: unknown }).guides : undefined)

  if (raw === undefined) {
    if (rootStat) warnings.push('包里有 guides/ 目录但清单没有声明 guides：宿主不会让 AI 读到它们（死重量）')
    return { errors, warnings }
  }
  if (!Array.isArray(raw)) { errors.push('guides 必须是数组 [{ id, when }]'); return { errors, warnings } }
  if (raw.length > DECL_LIMITS.guides) errors.push(`guides 最多 ${DECL_LIMITS.guides} 条，现在 ${raw.length} 条`)

  const seen = new Set<string>()
  raw.forEach((g: unknown, i: number) => {
    const o = g && typeof g === 'object' && !Array.isArray(g) ? (g as Record<string, unknown>) : null
    const label = o && typeof o.id === 'string' ? o.id : `第 ${i + 1} 条`
    if (!o) { errors.push(`guides ${label}：不是 { id, when } 对象`); return }
    if (typeof o.id !== 'string' || !GUIDE_ID.test(o.id)) { errors.push(`guides ${label}：id 只能是小写字母、数字、连字符（≤40 字，字母数字开头）`); return }
    if (seen.has(o.id)) { errors.push(`guides ${label}：id 重复`); return }
    seen.add(o.id)
    if (typeof o.when !== 'string' || !o.when.trim()) errors.push(`guides ${label}：缺 when（什么时候读）`)
  })

  if (!rootStat) { for (const id of seen) errors.push(`guides/${id}/SKILL.md 不存在（包里没有 guides/ 目录）`); return { errors, warnings } }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) { errors.push('guides 必须是普通目录（不能是符号链接或文件）'); return { errors, warnings } }

  let total = 0
  const count = (p: string, r: string, st: fs.Stats): void => {
    total += st.size
    if (st.size > GUIDE_FILE_MAX) errors.push(`${r}：${Math.round(st.size / 1024)}KB 超过单文件 ${GUIDE_FILE_MAX / 1024}KB 上限`)
    if ([...fs.readFileSync(p, 'utf8')].length > READ_CHARS) warnings.push(`${r}：超过 ${READ_CHARS} 字，读取时会被截断（建议拆成 references）`)
  }
  const walkRefs = (dir: string, rel: string): void => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name), st = lstat(p), r = `${rel}/${name}`
      if (!st) continue
      if (st.isSymbolicLink()) { errors.push(`${r}：符号链接`); continue }
      if (!st.isFile() || !name.endsWith('.md') || !GUIDE_ID.test(name.slice(0, -3))) { errors.push(`${r}：references 里只能是 <小写字母数字连字符>.md`); continue }
      count(p, r, st)
    }
  }
  const walk = (dir: string, rel: string): void => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name), st = lstat(p), r = `${rel}/${name}`
      if (!st) continue
      if (st.isSymbolicLink()) { errors.push(`${r}：符号链接`); continue }
      if (st.isDirectory()) { if (name !== 'references') errors.push(`${r}：指引目录里只能有 SKILL.md 和 references/`); else walkRefs(p, r); continue }
      if (name !== 'SKILL.md') errors.push(`${r}：指引目录里只能有 SKILL.md 和 references/（非 .md 或别的文件）`)
      else count(p, r, st)
    }
  }
  for (const name of fs.readdirSync(root)) {
    const dir = path.join(root, name), st = lstat(dir)
    if (!st) continue
    if (st.isSymbolicLink()) { errors.push(`guides/${name}：符号链接`); continue }
    if (!st.isDirectory()) { errors.push(`guides/${name}：guides/ 下只能放指引目录`); continue }
    if (!seen.has(name)) errors.push(`guides/${name}：清单没有声明（AI 读不到，请声明或删掉）`)
    walk(dir, `guides/${name}`)
  }
  for (const id of seen) {
    const skill = path.join(root, id, 'SKILL.md'), st = lstat(skill)
    if (!st || !st.isFile()) { errors.push(`guides/${id}/SKILL.md 不存在`); continue }
    const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(skill, 'utf8'))
    const meta: Record<string, string> = {}
    if (m) for (const line of m[1].split(/\r?\n/)) { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim() }
    if (!meta.description) errors.push(`guides/${id}/SKILL.md：头部缺 description（--- 之间写 name / description）`)
    if (meta.name !== undefined && meta.name !== id) errors.push(`guides/${id}/SKILL.md：name 必须等于目录名 ${id}`)
  }
  if (total > GUIDE_TOTAL_MAX) errors.push(`guides/ 合计 ${Math.round(total / 1024)}KB，超过 ${GUIDE_TOTAL_MAX / 1024}KB 上限`)
  return { errors, warnings }
}
