// 粘贴带源数据（2026-11-24）：一份 ChipPayload 落进**这个**输入框会变成什么 —— 纯函数，node --test 直接跑。
// 文字先落（图片序号先占好），附件随后由主进程搬过来（attachments:adopt）；搬不过来的那张，正文里的引用退成普通字并明说。
import { findRefTokens, imageRefNames, replaceRefTokens } from '../../../../shared/refTokens.ts'
import { rawsOf, type ChipPayload, type MediaSource } from './chipClipboard.ts'
import type { DictChip } from './chips.ts'
import type { ComposerReference } from './composerReferences.ts'
import { isPathKind } from './mentionRowModel.ts'
import { absRefPath } from './sentRefs.ts'

export interface PasteTarget {
  /** 会话目录：文件引用的相对路径只在同一个目录下成立 */
  cwd: string
  /** 输入框里现有的附件与它们的序号 */
  items: readonly { id: string; path: string }[]
  map: Readonly<Record<string, number>>
  chips: readonly DictChip[]
  /** 还能加几个附件 */
  room: number
  /** 占 n 个图片序号（避开已绑定的与正文里写着的） */
  reserve: (n: number) => number[]
  /** 当前界面语言的图片引用名 */
  nameOf: (n: number) => string
  /** 造 id 用的随机串 */
  newId: () => string
}
export interface AdoptPlan { path: string; srcPath?: string; name: string; /** 图片的序号；文件没有 */ n?: number }
export interface PastePlan {
  text: string
  adopt: AdoptPlan[]
  /** 已经在输入框里、但没有序号的图：补上的号 */
  bind: { id: string; n: number }[]
  chips: DictChip[]
  picked: ComposerReference[]
  /** 放不下（超过附件上限）的个数 */
  overflow: number
}

/** 换到另一个目录：用绝对路径写。路径里有空白要加引号（同 composerSources 的写法） */
function absRaw(path: string, folder: boolean): string {
  const p = folder ? path.replace(/[/\\]+$/, '') + '/' : path
  return '@' + (/\s/.test(p) ? JSON.stringify(p) : p)
}

function uniqueLabel(label: string, taken: ReadonlySet<string>): string {
  const base = label.replace(/ #\d+$/, '')
  let name = label
  for (let i = 2; taken.has(name); i++) name = `${base} #${i}`
  return name
}

export function planPaste(p: ChipPayload, t: PasteTarget): PastePlan {
  /** 每条来源在这个输入框里写成什么；null = 原样 */
  const to: (string | null)[] = []
  const adopt: AdoptPlan[] = []
  const bind: { id: string; n: number }[] = []
  const chips: DictChip[] = []
  const picked: ComposerReference[] = []
  let room = t.room
  let overflow = 0
  const labels = new Set(t.chips.map((c) => c.label))
  const ids = new Set(t.chips.map((c) => c.id))

  const media = (s: MediaSource): string | null => {
    const live = t.items.find((i) => i.path === s.path)
    if (s.t !== 'image') {
      if (live || adopt.some((a) => a.path === s.path)) return null
      if (room <= 0) { overflow++; return null }
      room--
      adopt.push({ path: s.path, name: s.name, ...(s.srcPath ? { srcPath: s.srcPath } : {}) })
      return null
    }
    let n = live ? t.map[live.id] ?? bind.find((b) => b.id === live.id)?.n : adopt.find((a) => a.path === s.path)?.n
    if (n === undefined && live) { n = t.reserve(1)[0]; bind.push({ id: live.id, n }) } // 图在、但没有号（未投递恢复不还原序号）：补一个
    if (n === undefined) {
      if (room <= 0) { overflow++; return s.raw ? s.raw.slice(1) : null }
      room--
      n = t.reserve(1)[0]
      adopt.push({ path: s.path, name: s.name, ...(s.srcPath ? { srcPath: s.srcPath } : {}), n })
    }
    return '@' + t.nameOf(n)
  }
  const dict = (chip: DictChip): string => {
    const same = [...t.chips, ...chips].find((c) => c.text.trim() === chip.text.trim() && c.label === chip.label)
    if (same) return '@' + same.label
    const label = uniqueLabel(chip.label, labels)
    const id = ids.has(chip.id) || chip.id.startsWith('paste:') ? `${chip.id.split(':')[0]}:${t.newId()}` : chip.id
    labels.add(label); ids.add(id)
    chips.push({ id, label, text: chip.text })
    return '@' + label
  }
  const reference = (r: ComposerReference): string | null => {
    // 机器 / 角色芯片以正文里的 `@名字` 为载体（和对话芯片一样现算）：这个窗口有同名机器就自己画成芯片，没有就留着纯文字，不进选过的引用
    if (r.kind === 'machine' || r.kind === 'role') return null
    // 按「在这里，相对路径还指不指同一个文件」判，不比目录字符串（worktree 会话的目录和项目根不同，文件却可能是绝对路径）
    if (isPathKind(r.kind) && r.path && absRefPath(t.cwd, r.label) !== r.path) {
      const raw = absRaw(r.path, r.kind === 'folder')
      picked.push({ ...r, id: r.kind + ':' + r.path, label: r.path, raw, payload: raw })
      return raw
    }
    picked.push(r)
    return null
  }
  for (const s of p.sources) to.push(s.t === 'chip' ? dict(s.chip) : s.t === 'ref' ? reference(s.ref) : media(s))

  const text = replaceRefTokens(p.text, rawsOf(p.sources), (ref, i) => {
    const at = p.order ? p.order[i] : p.sources.findIndex((s) => s.raw === ref.raw)
    // 认不准是哪一条（两条来源同名、次数又对不上）：去掉 @，不猜
    if (at === undefined || at < 0) return ref.raw.startsWith('@') ? ref.raw.slice(1) : null
    return to[at] ?? null
  })
  return { text, adopt, bind, chips, picked, overflow }
}

/** 源数据已经不在：里面的图片引用若照旧写成 `@图片1`，会被当成这个对话里的图片1——去掉 @ */
export function neutralizeImageRefs(text: string): string {
  const nums = [...new Set([...text.matchAll(/@(?:图片|Image )(\d{1,4})(?!\d)/g)].map((m) => Number(m[1])))] // i18n-allow: 识别两种界面语言的图片引用名
  return replaceRefTokens(text, nums.flatMap((n) => imageRefNames(n)).map((name) => ({ raw: '@' + name })), (r) => r.raw.slice(1))
}

/** 没搬过来的那几张：正文里它们的引用去掉 @（不留一个指不到东西的引用） */
export function dropFailedRefs(text: string, ns: readonly number[]): string {
  return ns.length ? replaceRefTokens(text, ns.flatMap((n) => imageRefNames(n)).map((name) => ({ raw: '@' + name })), (r) => r.raw.slice(1)) : text
}

/** 落到选区处：前后补空格，别让引用和紧挨着的英文 / 数字粘成另一个词 */
export function insertPlanned(value: string, start: number, end: number, planned: string): { text: string; caret: number } {
  const s = Math.max(0, Math.min(start, value.length)), e = Math.max(s, Math.min(end, value.length))
  const lead = planned[0] === '@' && /[A-Za-z0-9_]/.test(value[s - 1] ?? '') ? ' ' : ''
  const tail = /[A-Za-z0-9_]$/.test(planned) && /^[A-Za-z0-9_]/.test(value.slice(e)) && findRefTokens(planned, imageTailRefs(planned)).length ? ' ' : ''
  const ins = lead + planned + tail
  return { text: value.slice(0, s) + ins + value.slice(e), caret: s + ins.length }
}
function imageTailRefs(planned: string): { raw: string }[] {
  const m = /@(?:图片|Image )(\d{1,4})$/.exec(planned) // i18n-allow: 识别两种界面语言的图片引用名
  return m ? imageRefNames(Number(m[1])).map((name) => ({ raw: '@' + name })) : []
}
