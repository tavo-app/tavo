import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PRODUCT_NAME } from '../../shared/brand.ts'

export type CrashKind = 'main-exception' | 'main-rejection' | 'renderer-gone' | 'child-gone' | 'native-crash'

export interface CrashReport {
  id: string
  at: string
  kind: CrashKind
  version: string
  platform: string
  arch: string
  electron: string
  /** 进程类型 / 退出原因（render-process-gone 的 reason、child-process-gone 的 type+reason+exitCode） */
  reason?: string
  message?: string
  stack?: string[]
}

export interface ScrubContext {
  /** 用户主目录（可有多个：os.homedir 与隔离的 applicationHome） */
  homes: string[]
  /** 已登记的项目根目录 */
  projectRoots: string[]
  /** 系统用户名 */
  username?: string
}

const MAX_MESSAGE = 300
/** 脱敏前先截到这个长度：邮箱那条正则遇到超长且不含 @ 的输入是平方级（报告最终只留 300/200/120 字，远小于它，不影响结果）。 */
const PRE_SCRUB_CAP = 2000
const MAX_FRAME = 200
const MAX_FRAMES = 12
export const MAX_REPORT_BYTES = 16 * 1024
export const KEEP_REPORTS = 10

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 脱敏：路径里的主目录 / 项目根 / 用户名、各种令牌、URL 里的查询参数。纯函数。
 *  顺序有讲究：先替换最长的项目根（它通常在主目录里面），再替换主目录，最后兜底的令牌形态。 */
export function scrub(text: string, ctx: ScrubContext): string {
  let t = String(text ?? '')
  const roots = [...ctx.projectRoots].filter((r) => r && r.length > 3).sort((a, b) => b.length - a.length)
  for (const r of roots) t = t.replace(new RegExp(esc(r).replace(/\//g, '[/\\\\]'), 'gi'), '<project>')
  for (const h of ctx.homes.filter((x) => x && x.length > 2)) t = t.replace(new RegExp(esc(h).replace(/\//g, '[/\\\\]'), 'gi'), '~')
  // Windows 风格 C:\Users\<name>\ 与 macOS /Users/<name>/ 兜底（隔离实例、别的用户目录里的路径）
  t = t.replace(/([A-Za-z]:)?[\\/](Users|home)[\\/][^\\/\s:'")]+/g, '~')
  if (ctx.username && ctx.username.length > 2) t = t.replace(new RegExp(esc(ctx.username), 'gi'), '<user>')
  t = t.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer <token>')
  t = t.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, '<jwt>')
  t = t.replace(/\b(sk|pk|rk|ghp|gho|ghs|xox[abp]|github_pat|glpat|hf|npm)[-_][A-Za-z0-9_-]{12,}/g, '<token>')
  t = t.replace(/\bAKIA[0-9A-Z]{12,}\b/g, '<token>')
  t = t.replace(/\bAIza[0-9A-Za-z_-]{30,}/g, '<token>')
  t = t.replace(/\b[A-Fa-f0-9]{32,}\b/g, '<hex>')
  t = t.replace(/([?&](?:token|key|code|secret|password|auth|sig|signature)=)[^&\s'")]+/gi, '$1<redacted>')
  t = t.replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, '//<credentials>@')
  t = t.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>')
  return t
}

const trunc = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + '…' : s)

export interface BuildInput {
  kind: CrashKind
  reason?: string
  message?: string
  stack?: string
}
export interface AppInfo { version: string; platform: string; arch: string; electron: string }

/** 白名单构造报告：任何没列在这里的东西都不会进去。 */
export function buildReport(input: BuildInput, app: AppInfo, ctx: ScrubContext, now: Date = new Date()): CrashReport {
  const frames = String(input.stack ?? '')
    .split('\n').map((l) => l.trim()).filter((l) => /^at\s/.test(l))
    .slice(0, MAX_FRAMES).map((l) => trunc(scrub(trunc(l, PRE_SCRUB_CAP), ctx), MAX_FRAME))
  return {
    id: now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14) + '-' + crypto.randomBytes(3).toString('hex'),
    at: now.toISOString(), kind: input.kind,
    version: app.version, platform: app.platform, arch: app.arch, electron: app.electron,
    ...(input.reason ? { reason: trunc(scrub(trunc(input.reason, PRE_SCRUB_CAP), ctx), 120) } : {}),
    ...(input.message ? { message: trunc(scrub(trunc(input.message.split('\n')[0], PRE_SCRUB_CAP), ctx), MAX_MESSAGE) } : {}),
    ...(frames.length ? { stack: frames } : {})
  }
}

/** 去重签名：同一类型 + 同一处堆栈顶帧 */
export const signatureOf = (r: Pick<CrashReport, 'kind' | 'reason' | 'message' | 'stack'>): string =>
  [r.kind, r.reason ?? '', r.stack?.[0] ?? (r.message ?? '').slice(0, 80)].join('|')

/** 会话内限流：同签名 60 秒内只记一次，一个会话最多 20 份（异常风暴里别写满磁盘）。 */
export class CrashLimiter {
  private last = new Map<string, number>()
  private total = 0
  private readonly windowMs: number
  private readonly max: number
  // 不用构造参数属性：Node 的 type-stripping（node --test 直接跑 .ts）不支持那种写法
  constructor(windowMs = 60_000, max = 20) { this.windowMs = windowMs; this.max = max }
  allow(sig: string, nowMs = Date.now()): boolean {
    if (this.total >= this.max) return false
    const prev = this.last.get(sig)
    if (prev !== undefined && nowMs - prev < this.windowMs) return false
    this.last.set(sig, nowMs); this.total++
    return true
  }
}

export interface Store { dir: string }
const indexPath = (s: Store): string => path.join(s.dir, 'index.json')
interface Index { handled: string[] }
function readIndex(s: Store): Index {
  try { const j = JSON.parse(fs.readFileSync(indexPath(s), 'utf8')); return { handled: Array.isArray(j.handled) ? j.handled.filter((x: unknown) => typeof x === 'string') : [] } } catch { return { handled: [] } }
}
const writeIndex = (s: Store, i: Index): void => { fs.mkdirSync(s.dir, { recursive: true }); fs.writeFileSync(indexPath(s), JSON.stringify({ handled: i.handled.slice(-200) })) }

/** 落盘；超过 MAX_REPORT_BYTES 就把堆栈砍短；只留最新 KEEP_REPORTS 份。返回写入的报告（可能已被砍短）。 */
export function saveReport(s: Store, report: CrashReport): CrashReport {
  fs.mkdirSync(s.dir, { recursive: true })
  let r = report
  while (Buffer.byteLength(JSON.stringify(r)) > MAX_REPORT_BYTES && (r.stack?.length ?? 0) > 1) r = { ...r, stack: r.stack!.slice(0, Math.floor(r.stack!.length / 2)) }
  if (Buffer.byteLength(JSON.stringify(r)) > MAX_REPORT_BYTES) r = { ...r, message: r.message?.slice(0, 100), stack: undefined }
  fs.writeFileSync(path.join(s.dir, r.id + '.json'), JSON.stringify(r, null, 2))
  const files = fs.readdirSync(s.dir).filter((f) => /^\d{14}-[0-9a-f]{6}\.json$/.test(f)).sort()
  for (const f of files.slice(0, Math.max(0, files.length - KEEP_REPORTS))) fs.rmSync(path.join(s.dir, f), { force: true })
  return r
}

export function loadReport(s: Store, id: string): CrashReport | null {
  if (!/^\d{14}-[0-9a-f]{6}$/.test(id)) return null // id 来自渲染层：只认我们自己生成的格式，防路径穿越
  try { return JSON.parse(fs.readFileSync(path.join(s.dir, id + '.json'), 'utf8')) as CrashReport } catch { return null }
}

/** 还没处理（既没发过也没忽略）的报告，新的在前 */
export function pendingReports(s: Store): CrashReport[] {
  if (!fs.existsSync(s.dir)) return []
  const handled = new Set(readIndex(s).handled)
  return fs.readdirSync(s.dir).filter((f) => /^\d{14}-[0-9a-f]{6}\.json$/.test(f)).sort().reverse()
    .map((f) => loadReport(s, f.replace(/\.json$/, ''))).filter((r): r is CrashReport => !!r && !handled.has(r.id))
}

export function markHandled(s: Store, ids: string[]): void {
  const i = readIndex(s); for (const id of ids) if (!i.handled.includes(id)) i.handled.push(id); writeIndex(s, i)
}

export function clearReports(s: Store): number {
  if (!fs.existsSync(s.dir)) return 0
  const files = fs.readdirSync(s.dir)
  // native-seen（原生崩溃检测的水位）不能删：删了旧 dump 会被当成新崩溃重记；last-mailto 等非报告文件无所谓
  for (const f of files) if (f !== 'native-seen') fs.rmSync(path.join(s.dir, f), { force: true })
  return files.filter((f) => f.endsWith('.json') && f !== 'index.json').length
}

/** 给用户看 / 复制 / 发邮件的文本：就是报告本身，不多不少 */
export const reportText = (r: CrashReport): string => JSON.stringify(r, null, 2)

/** mailto 链接（收件人由调用方固定，渲染层碰不到）。mailto 长度有限，正文只放摘要，完整报告走「复制」。 */
export function mailtoFor(to: string, r: CrashReport): string {
  const subject = `[${PRODUCT_NAME} 崩溃报告] ${r.kind} v${r.version} ${r.platform}-${r.arch}`
  const lines = [`版本 ${r.version} · ${r.platform}-${r.arch} · Electron ${r.electron}`, `类型 ${r.kind}${r.reason ? ' · ' + r.reason : ''}`, ...(r.message ? [`信息 ${r.message}`] : []), ...(r.stack?.length ? ['堆栈（前 5 帧）', ...r.stack.slice(0, 5)] : []), '', '（完整报告已复制到剪贴板的话，请粘贴在下面；没有就留空）', '']
  const body = lines.join('\n')
  return `mailto:${encodeURIComponent(to).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.slice(0, 1500))}`
}
