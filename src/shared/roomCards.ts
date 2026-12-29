// 团队空间卡片的共享层（主进程与渲染层共用，不依赖 electron / fs）。
// 卡片只存纯文字：入口一律清洗（控制 / 零宽 / 双向字符、换行规整），渲染时当文本。
// 房主是参与者的「对端」，参与者读到的卡片同样要再清洗一遍（sanitizeCard / parseCardsBody）。
import { cleanName } from './roomProtocol.ts'

export type CardKind = 'note' | 'project' | 'chat'
export const CARD_KINDS: readonly CardKind[] = ['note', 'project', 'chat']
export interface CardProject { name: string; remote?: string; branch?: string; commit?: string }
export interface Card {
  id: string; kind: CardKind
  /** 参与者 peerId；房主固定 'host' */
  authorId: string
  /** 已清洗（≤24 码点）；房主的卡片存房间名，界面按 authorId==='host' 另行显示 */
  authorName: string
  title: string; text: string; project?: CardProject
  createdAt: number; updatedAt: number
  /** 房间内单调递增的卡片版本号，每次变化 +1 */
  rev: number
}
export interface CardInput { kind: CardKind; title: string; text: string; project?: CardProject }
export interface CardPatch { title?: string; text?: string }
export type CardError = 'forbidden' | 'limit' | 'too-long' | 'bad-input' | 'not-found' | 'closed' | 'rate-limited' | 'offline' | 'store-error'
export type CardIpcResult = { ok: true; card?: Card } | { ok: false; error: CardError | 'bad-args' | 'no-room' }

export const HOST_AUTHOR_ID = 'host'
export const CARD_LIMITS = {
  title: 60, note: 2000, chat: 1500, intro: 300, projectName: 60, remote: 300, branch: 100,
  roomMax: 100, perAuthorMax: 30, perMinute: 30, bodyBytes: 400 * 1024, tombstones: 200, dedupeMs: 60_000,
  assistantList: 50, assistantPreview: 300, assistantFull: 2000
} as const

export const textLimit = (kind: CardKind): number => (kind === 'note' ? CARD_LIMITS.note : kind === 'chat' ? CARD_LIMITS.chat : CARD_LIMITS.intro)
export const cpLen = (s: string): number => Array.from(s).length
const clip = (s: string, max: number): string => { const a = Array.from(s); return a.length <= max ? s : a.slice(0, max).join('') }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** 其余不可见格式字符：软连字符 / 阿拉伯字母标记 / 蒙古文元音分隔符 / 行内注释符 / Unicode 标签字符（U+E0000..E007F，可用来给 AI 暗藏指令） */
export const isHidden = (c: number): boolean =>
  c === 0x00ad || c === 0x061c || c === 0x180e || (c >= 0xfff9 && c <= 0xfffb) || (c >= 0xe0000 && c <= 0xe007f)

// 控制符 + 零宽 / 双向 / 格式字符（按码点判断，源码里不放字面字符）。\n（0x0a）单独保留，制表符先折成空格
export const isBad = (c: number): boolean =>
  (c <= 0x1f && c !== 0x0a) || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 ||
  (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x206f) ||
  c === 0xfeff || isHidden(c)

/** 多行文本：规整换行、去不可见字符、连续空行折成一个、trim。非字符串 null；全空返回 '' */
export function cleanText(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const norm = v.replace(/\r\n?/g, '\n').replace(/[\t ]*\t[\t ]*/g, ' ')
  return Array.from(norm).filter((c) => !isBad(c.codePointAt(0) as number)).join('').replace(/\n{3,}/g, '\n\n').trim()
}
/** 单行文本：换行折成空格 */
export function cleanLine(v: unknown): string | null {
  const t = cleanText(v)
  return t === null ? null : t.replace(/\s*\n\s*/g, ' ').trim()
}

// 路径 / 尾段只许 [A-Za-z0-9._~/%+@:-]：不含 ; | & $ ` ( ) < > ' " \\ 空白（remote 会被拼进「git clone」让同伴粘进终端，不能带 shell 元字符）
const TAIL = '[A-Za-z0-9._~/%+@:-]'
const HTTPS = new RegExp(`^https://[A-Za-z0-9.-]+(:\\d{1,5})?(/${TAIL}*)?$`)
// ssh / scp 形态的 user 与 host 首字符必须是字母数字：以 '-' 开头的会被 git / ssh 当成命令行选项（`git clone -v@host:p`）
const SSH_URL = new RegExp(`^ssh://([A-Za-z0-9][A-Za-z0-9._-]*@)?[A-Za-z0-9][A-Za-z0-9.-]*(:\\d{1,5})?(/${TAIL}*)?$`)
const SCP = new RegExp(`^[A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*:${TAIL}+$`)
export const validRemote = (s: string): boolean => cpLen(s) <= CARD_LIMITS.remote && (HTTPS.test(s) || SSH_URL.test(s) || SCP.test(s))
// 首字符必须是字母数字或下划线：**以 '-' 开头的会被 git 当成命令行选项**（同上面 ssh / scp 那条的理由）。
// 分支名要当位置参数喂给 `git fetch origin <branch>`，`--prune` / `--all` / `--unshallow` 全在原来的字符集里。
// 2026-11-13 发 0.4.149 的分发前审查抓到（调用侧另外补了 `--` 分隔，两道都要）。
const BRANCH = /^[A-Za-z0-9_][A-Za-z0-9._/-]*$/
const COMMIT = /^[0-9a-f]{7,40}$/i
/** 项目卡的分支 / 提交是否合规（发布前先筛，免得一个怪分支名让整张卡 bad-input） */
export const validBranch = (s: string): boolean => cpLen(s) <= CARD_LIMITS.branch && BRANCH.test(s)
export const validCommit = (s: string): boolean => COMMIT.test(s)

type Bad = { ok: false; error: 'bad-input' | 'too-long' }
const BAD: Bad = { ok: false, error: 'bad-input' }
const LONG: Bad = { ok: false, error: 'too-long' }

function parseProject(v: unknown): { ok: true; project: CardProject } | Bad {
  if (!isObj(v)) return BAD
  const name = cleanLine(v.name)
  if (!name) return BAD
  if (cpLen(name) > CARD_LIMITS.projectName) return LONG
  const project: CardProject = { name }
  if (v.remote !== undefined && v.remote !== '') { const r = cleanLine(v.remote); if (!r || !validRemote(r)) return BAD; project.remote = r }
  if (v.branch !== undefined && v.branch !== '') { const b = cleanLine(v.branch); if (!b || !validBranch(b)) return BAD; project.branch = b }
  if (v.commit !== undefined && v.commit !== '') { const c = cleanLine(v.commit); if (!c || !validCommit(c)) return BAD; project.commit = c }
  return { ok: true, project }
}

/** 入口校验（房主与参与者发来的都走这里）：超长一律 too-long（客户端计数器本来就挡着），不静默截断用户的字 */
export function parseCardInput(v: unknown): { ok: true; input: CardInput } | Bad {
  if (!isObj(v) || !CARD_KINDS.includes(v.kind as CardKind)) return BAD
  const kind = v.kind as CardKind
  let title = v.title === undefined ? '' : cleanLine(v.title)
  const text = cleanText(v.text ?? '')
  if (title === null || text === null) return BAD
  if (cpLen(title) > CARD_LIMITS.title) return LONG
  if (cpLen(text) > textLimit(kind)) return LONG
  if (kind !== 'project' && text === '') return BAD
  let project: CardProject | undefined
  if (kind === 'project') {
    const p = parseProject(v.project)
    if (!p.ok) return p
    project = p.project
    if (title === '') title = project.name
  }
  if (kind === 'note' && title === '') title = clip(text.split('\n')[0], CARD_LIMITS.title)
  return { ok: true, input: { kind, title, text, ...(project ? { project } : {}) } }
}

export function parseCardPatch(v: unknown): { ok: true; patch: CardPatch } | Bad {
  if (!isObj(v)) return BAD
  const patch: CardPatch = {}
  if (v.title !== undefined) {
    const t = cleanLine(v.title)
    if (t === null) return BAD
    if (cpLen(t) > CARD_LIMITS.title) return LONG
    patch.title = t
  }
  if (v.text !== undefined) {
    const t = cleanText(v.text)
    if (t === null) return BAD
    if (cpLen(t) > CARD_LIMITS.note) return LONG // 最宽的上限；按种类的精确上限在 cardsCore 里再查
    patch.text = t
  }
  return patch.title === undefined && patch.text === undefined ? BAD : { ok: true, patch }
}

const strMax = (v: unknown, max: number): v is string => typeof v === 'string' && v.length >= 1 && v.length <= max
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const SEQ_MAX = 2 ** 31

/** 宽松清洗：读盘 / 读房主响应用。字段类型不对返回 null；超长截断；非法 remote / branch / commit 丢弃 */
export const validCardId = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(s) && !/^(__proto__|constructor|prototype)$/.test(s)

export function sanitizeCard(v: unknown): Card | null {
  if (!isObj(v) || !validCardId(v.id) || !strMax(v.authorId, 64) || !CARD_KINDS.includes(v.kind as CardKind)) return null
  if (!finite(v.createdAt) || !finite(v.updatedAt) || !finite(v.rev) || !Number.isInteger(v.rev) || v.rev < 0 || v.rev > SEQ_MAX) return null
  const kind = v.kind as CardKind
  const text = cleanText(v.text ?? '')
  const title = cleanLine(v.title ?? '')
  if (text === null || title === null || typeof v.authorName !== 'string' || v.authorName.length > 256) return null
  let project: CardProject | undefined
  if (kind === 'project') {
    if (!isObj(v.project)) return null
    const name = cleanLine(v.project.name)
    if (!name) return null
    project = { name: clip(name, CARD_LIMITS.projectName) }
    const r = cleanLine(v.project.remote); if (r && validRemote(r)) project.remote = r
    const b = cleanLine(v.project.branch); if (b && validBranch(b)) project.branch = b
    const c = cleanLine(v.project.commit); if (c && validCommit(c)) project.commit = c
  }
  return {
    id: v.id, kind, authorId: v.authorId, authorName: cleanName(v.authorName) ?? '?',
    title: clip(title, CARD_LIMITS.title), text: clip(text, textLimit(kind)), ...(project ? { project } : {}),
    createdAt: v.createdAt, updatedAt: v.updatedAt, rev: v.rev
  }
}

/** 严格解析 GET /room/cards 响应体。房主是对端，不可信：任何一处类型 / 数量不对整体 null（算一次失败的轮询） */
export function parseCardsBody(text: string): { rev: number; reset: boolean; truncated: boolean; cards: Card[]; removed: string[] } | null {
  let x: unknown
  try { x = JSON.parse(text) } catch { return null }
  if (!isObj(x)) return null
  const { rev, reset, cards, removed } = x
  if (typeof rev !== 'number' || !Number.isInteger(rev) || rev < 0 || rev > SEQ_MAX) return null
  if (typeof reset !== 'boolean' || !Array.isArray(cards) || !Array.isArray(removed)) return null
  if (cards.length > CARD_LIMITS.roomMax || removed.length > CARD_LIMITS.tombstones * 2) return null
  const out: Card[] = []
  const seen = new Set<string>()
  for (const c of cards) { const s = sanitizeCard(c); if (!s || seen.has(s.id)) return null; seen.add(s.id); out.push(s) }
  const rm: string[] = []
  for (const r of removed) { if (!strMax(r, 64)) return null; rm.push(r) }
  return { rev, reset, truncated: x.truncated === true, cards: out, removed: rm }
}
