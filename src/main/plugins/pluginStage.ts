// 暂存复制与整树哈希（零 electron）——自建插件安装的第一道关。
//
// 为什么先复制再哈希：草稿住在项目目录里，AI 随时能改（Claude / Codex 自带的 Bash / Write 够得着）。如果「算哈希 → 弹框 → 再复制」，
// 弹框期间草稿被改就会装进没人看过的代码。所以：逐文件复制到宿主私有暂存目录，**复制时对同一个 fd 读字节并同时算哈希**
// （O_NOFOLLOW 拒掉竞态里被换成符号链接的文件），之后审计、展示、哈希、安装都只针对暂存副本，项目目录不再被读。
// 设计稿 docs/plans/2026-11-03-builtin-plugin-author-design.md 13.2-2；安全评审 S3。
//
// 复制前先过 pluginAudit.auditDraftFiles（ASCII 文件名 / 扩展名白名单 / 拒符号链接硬链接可执行位 / 体积），复制后对暂存副本**再审一遍**
// （竞态里新冒出来的违规项在这里现形）。任一步失败：清掉暂存、返回人话错误，不留半成品。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { auditDraftFiles, DRAFT_LIMITS } from './pluginAudit.ts'

export interface StagedFile { path: string; size: number; sha256: string; exec: boolean }
export type StageResult =
  | { ok: true; stageDir: string; stageRoot: string; files: StagedFile[]; treeHash: string }
  | { ok: false; errors: string[] }

export interface StageOpts {
  /** 草稿目录不许落在这些目录之下（如 ~/.eas：AI 绕过宿主直接写进插件目录的地方） */
  denyUnder: string[]
  /** 测试钩子：复制每个文件之前调一次（用来在审计之后、复制之前制造竞态） */
  beforeCopy?: (rel: string) => void
}

const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0

/** 整树哈希：按相对路径排序，逐行 `路径\0文件sha256\0是否可执行`；遇到符号链接 / 非常规文件 / 读不了 → null（调用方据此降级信任档，不抛）。 */
export function treeHashOf(dir: string): string | null {
  const lines: string[] = []
  let ok = true
  const walk = (d: string, rel: string): void => {
    let names: string[]
    try { names = fs.readdirSync(d) } catch { ok = false; return }
    for (const name of names.sort()) {
      if (!ok) return
      const full = path.join(d, name), r = rel ? `${rel}/${name}` : name
      let st: fs.Stats
      try { st = fs.lstatSync(full) } catch { ok = false; return }
      if (st.isSymbolicLink()) { ok = false; return }
      if (st.isDirectory()) { walk(full, r); continue }
      if (!st.isFile()) { ok = false; return }
      let fd: number | undefined
      try {
        fd = fs.openSync(full, fs.constants.O_RDONLY | O_NOFOLLOW)
        const fst = fs.fstatSync(fd)
        if (!fst.isFile()) { ok = false; return }
        const sha = crypto.createHash('sha256').update(fs.readFileSync(fd)).digest('hex')
        lines.push(`${r}\0${sha}\0${fst.mode & 0o111 ? 'x' : '-'}`)
      } catch { ok = false; return } finally { if (fd !== undefined) try { fs.closeSync(fd) } catch { /* 已关 */ } }
    }
  }
  try { if (!fs.lstatSync(dir).isDirectory()) return null } catch { return null }
  walk(dir, '')
  return ok ? crypto.createHash('sha256').update(lines.join('\n')).digest('hex') : null
}

const within = (p: string, root: string): boolean => p === root || p.startsWith(root + path.sep)

export function stageDraft(srcDir: string, stageParent: string, opts: StageOpts): StageResult {
  const fail = (errors: string[]): StageResult => ({ ok: false, errors })
  const src = path.resolve(srcDir)
  // 祖先目录里任何一层是符号链接都拒：realpath 必须等于给定路径本身
  let real: string
  try { real = fs.realpathSync(src) } catch { return fail([`草稿目录不存在：${src}`]) }
  if (real !== src) return fail([`草稿目录的路径里含符号链接（${src} → ${real}），不收`])
  for (const deny of opts.denyUnder) {
    let d = path.resolve(deny); try { d = fs.realpathSync(d) } catch { /* 目录还不存在也要挡 */ }
    if (within(real, d)) return fail([`草稿不能放在 ${deny} 下面：那里是宿主直接加载插件的地方，草稿应该放在项目里（<项目>/.eas/plugin-drafts/）`])
  }
  const name = path.basename(real)
  const pre = auditDraftFiles(real)
  if (pre.errors.length) return fail(pre.errors)

  fs.mkdirSync(stageParent, { recursive: true, mode: 0o700 })
  const stageRoot = fs.mkdtempSync(path.join(stageParent, 'stage-'))
  const stageDir = path.join(stageRoot, name)
  const cleanup = (): void => { try { fs.rmSync(stageRoot, { recursive: true, force: true }) } catch { /* 尽力 */ } }
  try {
    fs.mkdirSync(stageDir, { mode: 0o700 })
    const files: StagedFile[] = []
    let total = 0
    for (const f of pre.files) {
      opts.beforeCopy?.(f.path)
      const from = path.join(real, f.path), to = path.join(stageDir, f.path)
      let fd: number | undefined
      try {
        fd = fs.openSync(from, fs.constants.O_RDONLY | O_NOFOLLOW) // 竞态里被换成符号链接 → ELOOP
        const st = fs.fstatSync(fd)
        if (!st.isFile()) throw Error('不是普通文件')
        if (st.nlink > 1) throw Error('是硬链接')
        if (st.mode & 0o111) throw Error('带可执行位')
        if (st.size > DRAFT_LIMITS.file) throw Error('超过单文件上限')
        total += st.size; if (total > DRAFT_LIMITS.total) throw Error('合计超过体积上限')
        const bytes = fs.readFileSync(fd)
        fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 })
        fs.writeFileSync(to, bytes, { mode: 0o644, flag: 'wx' })
        files.push({ path: f.path, size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), exec: false })
      } catch (e) {
        cleanup()
        return fail([`${f.path} 复制失败：${(e as NodeJS.ErrnoException).code === 'ELOOP' ? '复制过程中被换成了符号链接' : (e as Error).message}`])
      } finally { if (fd !== undefined) try { fs.closeSync(fd) } catch { /* 已关 */ } }
    }
    // 对暂存副本再审一遍：复制期间项目里新冒出来的文件不会被带过来（我们只复制了审过的清单），
    // 但这一遍也确认暂存副本自己干净、清单与实际一致
    const post = auditDraftFiles(stageDir)
    if (post.errors.length) { cleanup(); return fail(post.errors) }
    if (post.files.length !== files.length) { cleanup(); return fail(['暂存副本的文件数与清单对不上，已放弃']) }
    const treeHash = treeHashOf(stageDir)
    if (!treeHash) { cleanup(); return fail(['暂存副本算不出整树哈希，已放弃']) }
    return { ok: true, stageDir, stageRoot, files, treeHash }
  } catch (e) {
    cleanup()
    return fail([`暂存失败：${(e as Error).message}`])
  }
}

/** 用完（装好 / 取消 / 失败）后删掉暂存根目录。 */
export function dropStage(stageRoot: string): void {
  try { fs.rmSync(stageRoot, { recursive: true, force: true }) } catch { /* 尽力；启动时另有过期清理 */ }
}
