// 助理的产出文件（设计第 12 节 D17A）：`assistant_save_file` 在主进程执行，只写 <助理目录>/files/<年-月>/。
//
// 边界（改这里要同步 docs/architecture/03b「助理目录边界」）：
//   · 这是助理会话**唯一**的写文件途径（会话本身 write:false / shell:false，见 bounds.ts）。
//   · 只写 files/：名字只取最后一段并清洗，扩展名白名单，≤ 512KB，重名加序号、用 'wx' 独占创建，永不覆盖。
//   · files/ 或月份目录被换成指向别处的软链接 → 拒绝，也不在别处建目录。
//   · files/ 不是记忆，不进记忆的本地 git（store.init 保证 .gitignore 有 files/）。
//   · 读 / 在访达显示 / 用默认应用打开（ipc.ts）都先过 resolveAssistantFile：只认 files/ 与 定时任务/（汇报副本，scheduleReports.ts 写）里的真实文件。
//   · HTML 预览在独立分区（ASSISTANT_FILE_PARTITION）的 webview 里，挂载时 src 换成 `eas-page://a-files/…`（localPageSession.localPageAttach）：
//     这个会话自己的协议处理器只给 assistantPreviewFileOf 认的文件，网络层只放行 assistantPreviewRequestAllowed（file: 一律拒），
//     会话封死代理（WebRTC TCP / WebTransport 也出不去）。不联网、拿不到别处的文件。
// 零 electron：根目录、时间、会话身份全部注入，单测在临时目录里跑真文件。

import fs from 'node:fs'
import path from 'node:path'
import { ASSISTANT_FILE_HOST, LOCAL_PAGE_SCHEME } from '../../shared/localPageUrl.ts'
import { pagePathOf } from '../web/localPage.ts'

export const FILE_EXTS = ['md', 'html', 'txt', 'csv', 'json'] as const
export type FileKind = (typeof FILE_EXTS)[number]
export const FILE_MAX_BYTES = 512 * 1024
const NAME_MAX_CHARS = 80
const EXT_HINT = FILE_EXTS.map((e) => '.' + e).join(' / ')

export interface SavedFile { path: string; name: string; bytes: number; kind: FileKind }
export type SaveRefuseCode = 'name' | 'ext' | 'content' | 'too-large' | 'io'
export type SaveResult = { ok: true; file: SavedFile } | { ok: false; code: SaveRefuseCode; message: string }

export const filesRoot = (root: string): string => path.join(root, 'files')

export interface AssistantFileInfo { id: string; name: string; kind: FileKind; bytes: number; updatedAt: number }

/** 文件 ID 是 files/ 下的相对路径；最多返回最近 50 个，避免目录无限增长撑爆工具结果 */
export function listAssistantFiles(root: string): AssistantFileInfo[] {
  const out: AssistantFileInfo[] = []
  try {
    for (const month of fs.readdirSync(filesRoot(root), { withFileTypes: true })) {
      if (!month.isDirectory()) continue
      for (const entry of fs.readdirSync(path.join(filesRoot(root), month.name), { withFileTypes: true })) {
        if (!entry.isFile()) continue
        const kind = FILE_EXTS.find((ext) => path.extname(entry.name).slice(1).toLowerCase() === ext)
        if (!kind) continue
        const stat = fs.statSync(path.join(filesRoot(root), month.name, entry.name))
        out.push({ id: `${month.name}/${entry.name}`, name: entry.name, kind, bytes: stat.size, updatedAt: stat.mtimeMs })
      }
    }
  } catch { return [] }
  return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 50)
}

/** 名字清洗：只取最后一段（挡 ../ 与绝对路径）、去控制字符与文件系统不认的字符、去开头的点（不建隐藏文件）、压空格、超长截断；扩展名必须在白名单里 */
export function cleanFileName(raw: unknown): { ok: true; base: string; ext: FileKind } | { ok: false; code: 'name' | 'ext'; message: string } {
  if (typeof raw !== 'string') return { ok: false, code: 'name', message: `name 要是带扩展名的文件名，例如「周会纪要.md」（只收 ${EXT_HINT}）。` } // i18n-allow: 回给 AI 的错误
  const last = raw.replace(/\\/g, '/').split('/').pop() ?? ''
  const cleaned = last.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/\s+/g, ' ').trim().replace(/^\.+/, '')
  const dot = cleaned.lastIndexOf('.')
  const ext = dot > 0 ? cleaned.slice(dot + 1).toLowerCase() : ''
  if (!(FILE_EXTS as readonly string[]).includes(ext)) return { ok: false, code: 'ext', message: `文件名要带扩展名，只收 ${EXT_HINT} 这几种。` } // i18n-allow: 回给 AI 的错误
  const base = Array.from(cleaned.slice(0, dot).trim()).slice(0, NAME_MAX_CHARS).join('').trim()
  if (!base) return { ok: false, code: 'name', message: `文件名不能只有扩展名，例如「周会纪要.md」。` } // i18n-allow: 回给 AI 的错误
  return { ok: true, base, ext: ext as FileKind }
}

/** 真实路径要等于「助理目录的真实路径 + 相对段」：挡 files/ 或月份目录被换成指向别处的软链接 */
function sameReal(p: string, expected: string): boolean {
  try { return fs.realpathSync(p) === expected } catch { return false }
}

export function saveAssistantFile(root: string, input: { name: unknown; content: unknown }, now: number): SaveResult {
  const n = cleanFileName(input.name)
  if (!n.ok) return n
  if (typeof input.content !== 'string' || !input.content.trim()) return { ok: false, code: 'content', message: 'content 要是要存的完整内容，不能为空。' } // i18n-allow: 回给 AI 的错误
  const bytes = Buffer.byteLength(input.content, 'utf8')
  if (bytes > FILE_MAX_BYTES) return { ok: false, code: 'too-large', message: `单个文件最大 ${FILE_MAX_BYTES / 1024}KB，这份约 ${Math.ceil(bytes / 1024)}KB：拆成几份或精简。` } // i18n-allow: 回给 AI 的错误
  const month = new Date(now).toISOString().slice(0, 7)
  try {
    fs.mkdirSync(root, { recursive: true })
    const realRoot = fs.realpathSync(root)
    const top = filesRoot(root)
    fs.mkdirSync(top, { recursive: true })
    if (!sameReal(top, path.join(realRoot, 'files'))) return { ok: false, code: 'io', message: '助理的文件夹不对劲（files/ 指向了别处），没有保存。请告诉用户。' } // i18n-allow: 回给 AI 的错误
    const dir = path.join(realRoot, 'files', month)
    fs.mkdirSync(dir, { recursive: true })
    if (!sameReal(dir, dir)) return { ok: false, code: 'io', message: '助理的文件夹不对劲（月份目录指向了别处），没有保存。请告诉用户。' } // i18n-allow: 回给 AI 的错误
    for (let i = 1; i < 1000; i++) {
      const name = i === 1 ? `${n.base}.${n.ext}` : `${n.base}-${i}.${n.ext}`
      const file = path.join(dir, name)
      try {
        fs.writeFileSync(file, input.content, { flag: 'wx' })
        return { ok: true, file: { path: file, name, bytes, kind: n.ext } }
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue
        throw e
      }
    }
    return { ok: false, code: 'io', message: '同名文件太多了，换个名字再存。' } // i18n-allow: 回给 AI 的错误
  } catch (e) {
    return { ok: false, code: 'io', message: `没有保存成功（${e instanceof Error ? e.message : String(e)}）。请告诉用户，不要反复重试。` } // i18n-allow: 回给 AI 的错误
  }
}

/** 渲染层要读 / 显示 / 打开的文件：必须是 files/ 或 定时任务/（汇报副本，见 scheduleReports.ts）里的真实普通文件
 *  （软链接出去、穿越、目录、不存在一律 null）。定时任务/ 里 `.index.json`、`.trash/`、任何点开头的段都不认。 */
export function resolveAssistantFile(root: string, p: unknown): string | null {
  if (typeof p !== 'string' || !path.isAbsolute(p)) return null
  try {
    const realRoot = fs.realpathSync(root)
    const real = fs.realpathSync(p)
    for (const top of ['files', '定时任务']) {
      const expected = path.join(realRoot, top)
      let realTop: string
      try { realTop = fs.realpathSync(path.join(root, top)) } catch { continue }
      if (realTop !== expected || !real.startsWith(realTop + path.sep)) continue
      if (top === '定时任务' && real.slice(realTop.length + 1).split(path.sep).some((seg) => seg.startsWith('.'))) return null
      return fs.statSync(real).isFile() ? real : null
    }
    return null
  } catch {
    return null
  }
}

/** 能读给预览 / 能交给系统打开的：在 resolveAssistantFile 之外再要求扩展名在白名单里——files/ 里被人放了 .command / .app，也不替它启动 */
export function openableAssistantFile(root: string, p: unknown): string | null {
  const real = resolveAssistantFile(root, p)
  if (!real) return null
  return (FILE_EXTS as readonly string[]).includes(path.extname(real).slice(1).toLowerCase()) ? real : null
}

export function openableAssistantFileId(root: string, id: unknown): string | null {
  if (typeof id !== 'string' || !id || path.isAbsolute(id)) return null
  return openableAssistantFile(root, path.resolve(filesRoot(root), id))
}

/** 助理预览的 `eas-page://a-files/<绝对路径>` → 能给页面的真实路径（resolveAssistantFile 认的才给，别的 host / 别处 / 记忆 / 不存在一律 null）。
 *  协议处理器（localPageSession.handleAssistantRequest）和下面的网络闸用同一个判定 */
export function assistantPreviewFileOf(root: string, url: string): string | null {
  let host = ''
  try { host = new URL(url).host.toLowerCase() } catch { return null }
  if (host !== ASSISTANT_FILE_HOST) return null
  const p = pagePathOf(url, process.platform)
  return p ? resolveAssistantFile(root, p) : null
}

/** 助理文件预览分区（assistant-file）里网页能发的请求：data / blob / about，以及 `eas-page://a-files/` 下 files/ 里的文件（同 resolveAssistantFile 的收口）。
 *  `file:` 一律拒（任务 8：预览已经换成 eas-page:；worker 里的 `fetch('file://…')` 本来就不过 webRequest，只能靠换协议关）；
 *  http / https / ws / 别的 host 一律拒。WebRTC TCP 中继 / WebTransport 绕过这里，由这个会话的死代理关（localPageSession.installAssistantPreview） */
export function assistantPreviewRequestAllowed(root: string, url: string): boolean {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase() ?? ''
  if (scheme === 'data' || scheme === 'blob' || scheme === 'about') return true
  if (scheme !== LOCAL_PAGE_SCHEME) return false
  return assistantPreviewFileOf(root, url) !== null
}

// ── 工具 ──
export const ASSISTANT_FILE_TOOLS: ReadonlySet<string> = new Set(['assistant_save_file'])
export interface FileToolCtx { agentSessionId?: string; teamRole?: string }
export interface FileToolDeps { root(): string; now(): number; isAssistantSession(sessionId: string | undefined): boolean }
type ToolResult = { content: { type: 'text'; text: string }[]; isError?: true }
const fail = (msg: string): ToolResult => ({ isError: true, content: [{ type: 'text', text: msg }] })

/** 返回字段（name / path / kind / bytes / summary）渲染层 features/assistant 据此画文件卡，改字段两边一起改 */
export function callFileTool(name: string, args: unknown, ctx: FileToolCtx, deps: FileToolDeps): ToolResult {
  if (!ASSISTANT_FILE_TOOLS.has(name)) return fail(`未知工具 ${name}`) // i18n-allow: 回给 AI 的错误
  // 无痕也能存：文件不是记忆。团队成员与普通会话一律拒（身份只认租约，不认参数）
  if (ctx.teamRole || !deps.isAssistantSession(ctx.agentSessionId)) return fail('保存文件只在 TAVO 的「个人助理」对话里可用。') // i18n-allow: 回给 AI 的错误
  const a = args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {}
  const r = saveAssistantFile(deps.root(), { name: a.name, content: a.content }, deps.now())
  if (!r.ok) return fail(r.message)
  const summary = typeof a.summary === 'string' ? Array.from(a.summary.trim()).slice(0, 120).join('') : ''
  return {
    content: [{
      type: 'text',
      text: JSON.stringify({
        ok: true, name: r.file.name, path: r.file.path, kind: r.file.kind, bytes: r.file.bytes, ...(summary ? { summary } : {}),
        message: '已保存。对话里会出现一张文件卡，用户点开就能看；不要再在回答里贴全文。' // i18n-allow: 回给 AI 的工具结果
      }, null, 2)
    }]
  }
}
