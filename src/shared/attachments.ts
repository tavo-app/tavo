// src/shared/attachments.ts
// 对话附件的模型、限额、分类、文件名清洗与送达文字的拼接。纯函数、零 import，node --test 直接跑。
//
// 拼接以前散在 4 处（ChatToolbar / startupImages / TerminalInput / ComposerActions 预览），
// 现在只有 composeAttachmentPayload 一个出口：预览弹层读它，所见即所发。
// 斜杠命令的规则也只在这里：原生 skill 命令要求整条消息以 `/` 开头（skillInsert.ts），路径前缀会把它挤掉。

export type AttachmentKind = 'image' | 'pdf' | 'text' | 'office' | 'archive' | 'media' | 'other'
/** snapshot = 画布快照（项目目录里的现成文件，不进暂存）；其余三种是用户把文件带进来的方式，tree 留给 P1 的文件树拖入 */
export type AttachmentOrigin = 'drop' | 'paste' | 'picker' | 'tree' | 'snapshot' | 'phone'

export interface Attachment {
  readonly id: string
  /** 送给 AI 的路径：会话 cwd 内的文件是原路径；cwd 外是暂存副本的路径 */
  readonly path: string
  /** 清洗后的显示名（芯片上显示的，也是暂存副本的文件名） */
  readonly name: string
  readonly size: number
  readonly kind: AttachmentKind
  readonly origin: AttachmentOrigin
  /** 原路径；暂存副本过期后凭它一键重新附上。粘贴的位图没有 */
  readonly srcPath?: string
  /** 是暂存副本（芯片常驻「副本」标记） */
  readonly staged?: boolean
  /** 暂存副本所在的 key（对话输入框用节点 id）。**条目自己带着它**：release / touch 按条目的 key 走，
   *  草稿期间输入框的 key 变了（接上旧对话、节点摘挂）也不会让旧副本变成没人管的孤儿 */
  readonly key?: string
  /** 文件名像 .env / 私钥 / 凭证（但没到拒收的程度）：芯片变黄，写「发给 AI 前确认」。主进程判的 */
  readonly warn?: 'sensitive'
}

/** 一条已发出的消息带的**非图片**文件：只存元数据，不存内容。队列、对话流气泡、落盘历史（trimForSave 白名单）都用它。
 *  图片仍走原来的 `images: { path, url }`（缩略图），所以这里不含图片 */
export interface SentFile {
  name: string
  size: number
  kind: AttachmentKind
  path: string
  srcPath?: string
  staged?: boolean
}

export function toSentFile(a: Attachment): SentFile {
  return { name: a.name, size: a.size, kind: a.kind, path: a.path, ...(a.srcPath ? { srcPath: a.srcPath } : {}), ...(a.staged ? { staged: true } : {}) }
}

/** 限额（方案建议值；拷贝有成本，先定死再谈放宽） */
export const ATTACH_LIMITS = { maxFiles: 10, maxFileBytes: 100 * 1024 * 1024, maxTotalBytes: 200 * 1024 * 1024 } as const

/** Claude 原生内联的图片上限（P0 只内联图片）：超过就退回路径。保守值，真机量过 token 与延迟再调 */
export const INLINE_IMAGE_MAX_BYTES = 3 * 1024 * 1024
/** 内联的上限。前三项管**一条消息**：张数、总字节、单边像素（接口单边上限 8000）。
 *  后两项管**整段会话累计**（`sessionMax*`）：Claude 每一轮都会带着历史里的图片块重发，请求体按整段会话累计——
 *  一次请求里图片超过 20 张，接口要求每张都 ≤2000px，请求体超过 32MB 直接被拒，而且一旦超了之后每条消息都会失败。
 *  所以累计 ≤20 张、原始字节 ≤16MB（base64 后约 21MB，给文字与工具结果留余量）。超出的退回路径，由 Claude 自己的 Read 工具去读（它会缩放） */
export const INLINE_LIMITS = { maxImages: 5, maxTotalBytes: 8 * 1024 * 1024, maxDimension: 8000, sessionMaxImages: 20, sessionMaxBytes: 16 * 1024 * 1024 } as const
/** 剪贴板 / 网页里拖出来的位图（没有路径，字节交给主进程）：只收光栅图，≤24MB（同旧的 pasteImage:save） */
export const ATTACH_MAX_PASTE_BYTES = 24 * 1024 * 1024
/** 手机上传附件（2026-10-27，docs/superpowers/specs/2026-10-27-phone-attach-and-copy-design.md）：比电脑拖文件收紧——走隧道时每个字节都过中转服务器。
 *  每块 512KB（手机服务单个请求体上限 1MB，base64 后约 683KB）；10 分钟没续传的上传丢弃 */
export const PHONE_UPLOAD = { maxFileBytes: 24 * 1024 * 1024, maxFiles: 5, chunkBytes: 512 * 1024, idleMs: 10 * 60 * 1000, maxKeyBytes: 200 * 1024 * 1024 } as const

export type LimitReason = 'tooMany' | 'fileTooBig' | 'totalTooBig'

export function limitReason(existing: readonly { size: number }[], size: number): LimitReason | null {
  if (existing.length >= ATTACH_LIMITS.maxFiles) return 'tooMany'
  if (size > ATTACH_LIMITS.maxFileBytes) return 'fileTooBig'
  const total = existing.reduce((n, a) => n + a.size, 0)
  if (total + size > ATTACH_LIMITS.maxTotalBytes) return 'totalTooBig'
  return null
}

// ── 分类 ────────────────────────────────────────────────────────────────
const EXT_IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'avif', 'svg', 'ico'])
const EXT_OFFICE = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'pages', 'numbers', 'key'])
const EXT_ARCHIVE = new Set(['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'dmg', 'iso'])
const EXT_MEDIA = new Set(['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'mp4', 'mov', 'mkv', 'avi', 'webm'])
const EXT_TEXT = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'ini', 'log', 'xml', 'html', 'htm', 'css', 'scss',
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'hpp', 'cc', 'cs', 'php',
  'sh', 'bash', 'zsh', 'sql', 'vue', 'svelte', 'tex', 'rst', 'env'
])

/** 扩展名（小写，不含点）；点开头且没有第二个点的名字（.env）当「没有扩展名」 */
function extOf(name: string): string {
  const i = name.lastIndexOf('.')
  if (i <= 0) return ''
  return name.slice(i + 1).toLowerCase()
}

const startsWith = (head: Uint8Array, sig: readonly number[], at = 0): boolean => sig.every((b, i) => head[at + i] === b)

function magicKind(head: Uint8Array): 'image' | 'pdf' | 'zip' | null {
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47])) return 'image'
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image'
  if (startsWith(head, [0x47, 0x49, 0x46, 0x38])) return 'image'
  if (startsWith(head, [0x52, 0x49, 0x46, 0x46]) && startsWith(head, [0x57, 0x45, 0x42, 0x50], 8)) return 'image'
  if (startsWith(head, [0x25, 0x50, 0x44, 0x46])) return 'pdf'
  if (startsWith(head, [0x50, 0x4b, 0x03, 0x04])) return 'zip'
  return null
}

export function classifyKind(name: string, head?: Uint8Array | null): AttachmentKind {
  const ext = extOf(name)
  const m = head && head.length >= 4 ? magicKind(head) : null
  if (m === 'image') return 'image'
  if (m === 'pdf') return 'pdf'
  if (m === 'zip') return EXT_OFFICE.has(ext) ? 'office' : 'archive'
  if (EXT_IMAGE.has(ext)) return 'image'
  if (ext === 'pdf') return 'pdf'
  if (EXT_OFFICE.has(ext)) return 'office'
  if (EXT_ARCHIVE.has(ext)) return 'archive'
  if (EXT_MEDIA.has(ext)) return 'media'
  if (EXT_TEXT.has(ext)) return 'text'
  if (name.startsWith('.') && ext === '') return head && !head.includes(0) ? 'text' : 'other'
  if (head && head.length > 0 && !head.includes(0)) return 'text'
  return 'other'
}

/** 气泡下附件图标的种类（只管显示，不改协议）：手机发来的图片在 files 里只有名字（upload.ts），按扩展名认；有显式 kind 就信它（image → 图片，别的 → 文件） */
export function displayKindOf(name: string, kind?: string): 'image' | 'file' {
  if (kind) return kind === 'image' ? 'image' : 'file'
  return EXT_IMAGE.has(extOf(name)) ? 'image' : 'file'
}

export type InlineImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/** Claude 原生图片块认的四种格式；魔数优先，没有文件头时看扩展名。别的（svg / heic…）一律退回路径 */
export function inlineImageType(name: string, head?: Uint8Array | null): InlineImageType | null {
  if (head && head.length >= 4) {
    if (startsWith(head, [0x89, 0x50, 0x4e, 0x47])) return 'image/png'
    if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg'
    if (startsWith(head, [0x47, 0x49, 0x46, 0x38])) return 'image/gif'
    if (startsWith(head, [0x52, 0x49, 0x46, 0x46]) && startsWith(head, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp'
    return null
  }
  switch (extOf(name)) {
    case 'png': return 'image/png'
    case 'jpg':
    case 'jpeg': return 'image/jpeg'
    case 'gif': return 'image/gif'
    case 'webp': return 'image/webp'
    default: return null
  }
}

// ── 文件名清洗 ───────────────────────────────────────────────────────────
let segmenter: Intl.Segmenter | null = null
function graphemes(s: string): string[] {
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  return Array.from(segmenter.segment(s), (x) => x.segment)
}
const utf8Len = (s: string): number => new TextEncoder().encode(s).length
const RESERVED_WIN = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** 拆成 [主名, 扩展名（含点）]；点开头且没有第二个点的名字（.env）整个当主名 */
function splitExt(name: string): [string, string] {
  const i = name.lastIndexOf('.')
  if (i <= 0) return [name, '']
  return [name.slice(0, i), name.slice(i)]
}

/** 文件名里要换成 _ 的字符：引号 / 反引号、Windows 非法字符 `<>:|?*`、C0 / C1 控制字符、行段分隔符 U+2028/2029、
 *  零宽字符与 BOM、从右往左等 bidi 控制（`invoice\u202efdp.exe` 会在芯片上显示成 `invoiceexe.pdf`）。
 *  **保留零宽连接符 U+200D**（表情序列靠它）。这些字符进了给模型的正文能断行 / 注入，进了 NTFS 的 `:` 还会写成备用数据流 */
const BAD_NAME_CHARS = /["'`<>:|?*\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b\u200c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g

/** 送给 AI 之前的文件名清洗：只留最后一段；上面那些字符换成 _；结尾的点和空格去掉；
 *  Windows 保留名补 _；总长不超过 maxBytes 字节（截主名、保留扩展名、不切断字素）；空名兜底 attachment */
export function sanitizeFileName(name: string, maxBytes = 255): string {
  let last = name.split(/[/\\]/).pop() ?? ''
  // 渲染层传来的名字不限长度（字节来源的条目）：下面截断用的逐字素重拼和 /[ .]+$/ 都是平方级，几十万字的名字能把主进程卡住几分钟。
  // 先把过长的名字压到 1024 个码元（留头 992 + 尾 32，扩展名保得住），之后的清洗与截断就都在小输入上跑
  if (last.length > 1024) last = last.slice(0, 992) + last.slice(-32)
  let s = last.replace(BAD_NAME_CHARS, '_').replace(/[ .]+$/, '').trim()
  if (!s) return 'attachment'
  let [main, ext] = splitExt(s)
  if (RESERVED_WIN.test(main)) main += '_'
  s = main + ext
  if (utf8Len(s) <= maxBytes) return s
  const room = maxBytes - utf8Len(ext)
  const g = graphemes(main)
  while (g.length > 0 && utf8Len(g.join('')) > room) g.pop()
  return (g.join('') || 'attachment') + ext
}

/** 芯片上的显示名：主名超出 max 个字素就截断加 …，扩展名（.pdf / .env 决定它是什么文件）保留 */
export function chipLabel(name: string, max = 24): string {
  const [main, ext] = splitExt(name)
  const g = graphemes(main)
  if (g.length + graphemes(ext).length <= max) return name
  const room = Math.max(1, max - graphemes(ext).length - 1)
  return g.slice(0, room).join('') + '…' + ext
}

// ── 送达文字的拼接 ──────────────────────────────────────────────────────
/** 路径一律加双引号；引号 / 控制字符换成 _（这类路径本来就该走暂存，这里只是最后一道保险） */
export function quotePath(p: string): string {
  return `"${p.replace(/["\u0000-\u001f\u007f]/g, '_')}"`
}

/** 原生 skill 命令：整条消息以 `/名字` 开头，名字后面是空白或结尾（`/Users/x` 这种绝对路径不算） */
const COMMAND_RE = /^\/[\w.:-]+(?=\s|$)/

/** 正文开头的那条命令（含 `/`）；不是命令回 null。
 *  `known` = 这个会话里对方自己报的命令名（`capabilities.nativeSlash`）：新 agent 的名字可以带空格、带斜杠（`model list`、`git/commit`），
 *  光看正文认不出来，得拿名单对；同时对得上好几个取最长的。名单里没有的照老规则认 */
export function leadingCommand(text: string, known: readonly string[] = []): string | null {
  let best = COMMAND_RE.exec(text)?.[0] ?? ''
  for (const name of known) {
    const cmd = '/' + name
    if (name && cmd.length > best.length && text.startsWith(cmd) && /\s/.test(text[cmd.length] ?? ' ')) best = cmd
  }
  return best || null
}

/** `commands: false`：不认斜杠命令（终端输入框用——那里 `/tmp` 就是个路径，不是命令）；`known`：见 leadingCommand */
export function composeAttachmentPayload(text: string, atts: readonly { path: string }[], opts: { commands?: boolean; known?: readonly string[] } = {}): string {
  if (atts.length === 0) return text
  const paths = atts.map((a) => quotePath(a.path)).join(' ')
  const cmd = opts.commands === false ? null : leadingCommand(text, opts.known)
  if (cmd) {
    const rest = text.slice(cmd.length).trimStart()
    return rest ? `${cmd} ${paths} ${rest}` : `${cmd} ${paths}`
  }
  return text ? `${paths} ${text}` : paths
}

// ── 图片尺寸（内联前挡超大图）──────────────────────────────────────────────
/** 解析图片头拿宽高（PNG / JPEG / GIF / WebP）；认不出或头坏了返回 null（调用方当「不内联」处理） */
export function imageSize(b: Uint8Array): { w: number; h: number } | null {
  const u16be = (o: number): number => (b[o] << 8) | b[o + 1]
  const u32be = (o: number): number => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
  const u16le = (o: number): number => b[o] | (b[o + 1] << 8)
  const dim = (w: number, h: number): { w: number; h: number } | null => (w > 0 && h > 0 ? { w, h } : null)
  if (b.length >= 24 && startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return dim(u32be(16), u32be(20)) // PNG：IHDR 紧跟签名
  if (b.length >= 10 && startsWith(b, [0x47, 0x49, 0x46, 0x38])) return dim(u16le(6), u16le(8)) // GIF：逻辑屏幕宽高，小端
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // JPEG：顺着标记段找 SOFn（C0–CF，除了 C4 / C8 / CC）
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue }
      const m = b[i + 1]
      if (m === 0xff) { i++; continue } // 填充字节
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue } // 没有长度的标记
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return dim(u16be(i + 7), u16be(i + 5))
      const len = u16be(i + 2)
      if (len < 2) return null
      i += 2 + len
    }
    return null
  }
  if (b.length >= 25 && startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b, [0x57, 0x45, 0x42, 0x50], 8)) {
    const fourcc = String.fromCharCode(b[12], b[13], b[14], b[15])
    if (fourcc === 'VP8L') {
      if (b[20] !== 0x2f) return null
      const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0
      return dim((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
    }
    if (b.length < 30) return null
    if (fourcc === 'VP8 ') return b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a ? dim(u16le(26) & 0x3fff, u16le(28) & 0x3fff) : null
    if (fourcc === 'VP8X') return dim((b[24] | (b[25] << 8) | (b[26] << 16)) + 1, (b[27] | (b[28] << 8) | (b[29] << 16)) + 1)
  }
  return null
}

// ── 暂存 key 与保留期 ───────────────────────────────────────────────────
/** 暂存目录名：对话是**画布节点 id**（`nodeRef.split('|')[1] || leafId`，随 canvas.json 落盘、重启后不变）。
 *  不能用 leafId（每次重启都重新生成）也不能用 chatId（点「新对话」会变）；终端粘贴是 `term-<leafId>`。
 *  字符集同 main/agentHistoryKey 的 safeHistoryKey（字母数字 _ -，≤120）。
 *  **白名单，不做「过滤危险字符」式的清洗**——那种写法总有漏网。 */
export function isSafeAttachKey(key: unknown): key is string {
  return typeof key === 'string' && key.length >= 1 && key.length <= 120 && /^[A-Za-z0-9_-]+$/.test(key)
}

/** 暂存副本的保留期（自上次使用起）：对话 30 天；终端粘贴 24 小时（同旧的 pasteImages.ts）。暂存区总量 2GB，按最久未用淘汰 */
export const ATTACH_TTL_MS = { chat: 30 * 24 * 3600 * 1000, terminal: 24 * 3600 * 1000 } as const
export const ATTACH_MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024
export function ttlFor(key: string): number {
  return key.startsWith('term-') ? ATTACH_TTL_MS.terminal : ATTACH_TTL_MS.chat
}

// ── composeAttachmentPayload 的逆 ───────────────────────────────────────
/** 取出开头的 `/命令` 与一串带引号的绝对路径，`rest` 是剩下的正文。
 *  只认「开头连续的 "绝对路径"」——正文里后面出现的引号串不动，`"hello" world` 这种开头不是绝对路径的也不动。
 *  session.ts 的图片内联用它找暂存根里的图片（只有 Claude 走那条路，它的命令名都是老规则认得的，不用给名单）。`known`：见 leadingCommand */
export function splitAttachmentPayload(text: string, known: readonly string[] = []): { command: string | null; paths: string[]; rest: string } {
  const command = leadingCommand(text, known)
  let s = command ? text.slice(command.length).trimStart() : text
  const paths: string[] = []
  for (;;) {
    const m = /^"((?:\/|[A-Za-z]:[\\/])[^"\r\n]*)"(?:\s+|$)/.exec(s)
    if (!m) break
    paths.push(m[1])
    s = s.slice(m[0].length)
  }
  return { command, paths, rest: s }
}
