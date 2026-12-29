// Jev 就地判断浮层的纯状态逻辑（不碰 React / DOM / i18n，便于 node --test）。
// 组件在 JevJudgePopover.tsx；共享规则（清洗、密钥、模板、校验、16KB 字节上限）在 shared/jevInplace.ts。
//
// 两条不能松的规矩（计划「全局约束」）：
// · 不静默截断：材料超 MATERIAL_LIMIT 字或整包超 JEV_APPROVAL_BYTE_LIMIT 字节时，只有用户显式选了
//   「只发开头 / 只发结尾」才裁；没选就禁用「判断」并显示超了多少。
// · 有未处理的疑似密钥不能发：命中一律挡住发送，用户可逐条「删掉这段」。
import {
  MATERIAL_LIMIT, JEV_APPROVAL_BYTE_LIMIT, JEV_DATA_SUFFIX, JEV_TEMPLATES, TEMPLATE_LABEL_KEYS, TEMPLATE_QUESTION_KEYS,
  approvalBytes, findSecrets, validateQuestions, withSourceHeader,
  type JevCapability, type JevJudgeFailCode, type JevQuestion, type JevSource, type JevTemplate, type SecretHit, type SourceHeaderOpts
} from '../../../../shared/jevInplace.ts'

export type QType = JevQuestion['type']
export interface OptionDraft { key: string; text: string }
export interface QuestionDraft {
  key: string
  type: QType
  /** 不含 JEV_DATA_SUFFIX（编辑时隐藏，发送时补回） */
  instructions: string
  /** choice：键 + 文字；score：有序文字（key 只作 React 键）；noul：仅保留 true/false 说明（界面不编辑） */
  options: OptionDraft[]
  /** 来自内置模板的预设题（2026-10-07）：界面显示本地化文字，**整道题没改过**时发送 `send`（英文原文）；
   *  改过任何一处（题目、题型、选项）就照界面上用户写的原样发送。sig 是生成时界面显示内容的指纹。 */
  preset?: { id: string; send: JevQuestion; sig: string }
}
export interface Draft {
  /** 内置模板 id，或用户模板 'user:<id>' */
  templateId: string
  capability: Exclude<JevCapability, 'route'>
  questions: QuestionDraft[]
}

// ───────── 模板 → 草稿 → questions ─────────

const stripSuffix = (s: string): string => (s.endsWith(JEV_DATA_SUFFIX) ? s.slice(0, -JEV_DATA_SUFFIX.length) : s)

export function draftFromQuestions(templateId: string, capability: Draft['capability'], q: Record<string, JevQuestion>): Draft {
  return {
    templateId,
    capability,
    questions: Object.entries(q).map(([key, item]) => ({
      key,
      type: item.type,
      instructions: stripSuffix(item.instructions),
      options:
        item.type === 'score'
          ? item.criteria.map((text, i) => ({ key: String(i), text }))
          : Object.entries(item.criteria ?? {}).map(([k, text]) => ({ key: k, text }))
    }))
  }
}

/** 预设题模板用的 labels：选项文字 + 题目文字（`q.*`，占位 {claim} / {criteria} 换成对应的占位文字）。
 *  lookup 传本地化的取词函数得到显示用 labels，传英文词典得到发送用 labels。 */
export function presetLabels(lookup: (key: string) => string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of Object.values(TEMPLATE_LABEL_KEYS).flat()) out[k] = lookup('jev.' + k)
  for (const k of Object.values(TEMPLATE_QUESTION_KEYS).flatMap((m) => Object.values(m))) {
    out[k] = lookup('jev.' + k).split('{claim}').join(out['evidence.claim'] ?? '').split('{criteria}').join(out['review.criteria'] ?? '')
  }
  return out
}

const sigOf = (q: Pick<QuestionDraft, 'type' | 'instructions' | 'options'>): string =>
  JSON.stringify([q.type, q.instructions, q.options.map((o) => [o.key, o.text])])

/** 模板里某道题的显示版（本地化题目与选项）与发送版（英文原文） */
function presetQuestion(tpl: JevTemplate, key: string, labels: Record<string, string>, sendLabels: Record<string, string>): { display: JevQuestion; send: JevQuestion } | null {
  const send = tpl.questions(sendLabels)[key]
  const shown = tpl.questions(labels)[key]
  const textKey = TEMPLATE_QUESTION_KEYS[tpl.id]?.[key]
  if (!send || !shown) return null
  return { send, display: { ...shown, instructions: (textKey && labels[textKey]) || shown.instructions } as JevQuestion }
}

function presetDraft(id: string, key: string, display: JevQuestion, send: JevQuestion): QuestionDraft {
  const q = draftFromQuestions('', 'custom', { [key]: display }).questions[0]
  return { ...q, preset: { id, send, sig: sigOf(q) } }
}

/** labels：界面语言的显示文字；sendLabels：英文原文（默认同 labels，供只关心显示的调用方） */
export function draftFromTemplate(tpl: JevTemplate, labels: Record<string, string>, sendLabels: Record<string, string> = labels): Draft {
  const keys = Object.keys(tpl.questions(sendLabels))
  return {
    templateId: tpl.id,
    capability: tpl.capability,
    questions: keys.map((key) => {
      const p = presetQuestion(tpl, key, labels, sendLabels)!
      return presetDraft(`${tpl.id}/${key}`, key, p.display, p.send)
    })
  }
}

/** 这道预设题从生成后有没有被改过（改了再改回原样也算没改） */
export function presetUnchanged(q: QuestionDraft): boolean {
  return !!q.preset && sigOf(q) === q.preset.sig
}

/** 界面上显示的题目与发出去的不同（中文界面的未改预设题）：给一句「发送时用英文原文」的提示 */
export function sendsOriginal(q: QuestionDraft): boolean {
  return presetUnchanged(q) && stripSuffix(q.preset!.send.instructions) !== q.instructions
}

/** 发给 Jev 的题目：没改过的预设题用英文原文，其余照界面上写的 */
export function toQuestions(d: Draft): Record<string, JevQuestion> {
  const shown = toDisplayQuestions(d)
  return Object.fromEntries(d.questions.map((q) => [q.key, presetUnchanged(q) ? q.preset!.send : shown[q.key]]))
}

/** 界面上显示的题目（本地化 / 用户写的）：结果区按它显示题目与选项文字 */
export function toDisplayQuestions(d: Draft): Record<string, JevQuestion> {
  const out: Record<string, JevQuestion> = {}
  for (const q of d.questions) {
    const instructions = q.instructions.trim() ? q.instructions.trim() + JEV_DATA_SUFFIX : ''
    if (q.type === 'choice') {
      out[q.key] = { type: 'choice', instructions, criteria: Object.fromEntries(q.options.map((o) => [o.key.trim(), o.text.trim()])) }
    } else if (q.type === 'score') {
      out[q.key] = { type: 'score', instructions, criteria: q.options.map((o) => o.text.trim()) }
    } else {
      const c = q.options.filter((o) => (o.key === 'true' || o.key === 'false') && o.text.trim())
      out[q.key] = c.length
        ? { type: 'noul', instructions, criteria: Object.fromEntries(c.map((o) => [o.key, o.text.trim()])) }
        : { type: 'noul', instructions }
    }
  }
  return out
}

/** 草稿能不能组成合法题目：validateQuestions + 选择题的键不能空/重复 + 问题键不能重复 */
export function draftValid(d: Draft): boolean {
  const keys = d.questions.map((q) => q.key.trim())
  if (keys.some((k) => !k) || new Set(keys).size !== keys.length) return false
  for (const q of d.questions) {
    if (q.type === 'choice') {
      const ok = q.options.map((o) => o.key.trim())
      if (ok.some((k) => !k) || new Set(ok).size !== ok.length) return false
    }
  }
  return validateQuestions(toDisplayQuestions(d)) && validateQuestions(toQuestions(d))
}

// ───────── 编辑操作（全部返回新对象） ─────────

const mapQ = (d: Draft, i: number, fn: (q: QuestionDraft) => QuestionDraft): Draft => ({
  ...d,
  questions: d.questions.map((q, j) => (j === i ? fn(q) : q))
})

const nextKey = (used: string[], base: string): string => {
  for (let n = 1; ; n++) {
    const k = `${base}${n}`
    if (!used.includes(k)) return k
  }
}

/** 换题型：choice ↔ score 保留选项文字；换到 noul 清掉选项；从 noul 换出来至少给两行空选项 */
export function setType(d: Draft, i: number, type: QType): Draft {
  return mapQ(d, i, (q) => {
    if (q.type === type) return q
    if (type === 'noul') return { ...q, type, options: [] }
    const texts = q.type === 'noul' ? [] : q.options.map((o) => o.text)
    while (texts.length < 2) texts.push('')
    const options =
      type === 'score'
        ? texts.slice(0, 10).map((text, n) => ({ key: String(n), text }))
        : texts.map((text, n) => ({ key: String.fromCharCode(97 + (n % 26)) + (n >= 26 ? String(Math.floor(n / 26)) : ''), text }))
    return { ...q, type, options }
  })
}

export function setInstructions(d: Draft, i: number, text: string): Draft {
  return mapQ(d, i, (q) => ({ ...q, instructions: text }))
}

export function setOption(d: Draft, i: number, n: number, patch: Partial<OptionDraft>): Draft {
  return mapQ(d, i, (q) => ({ ...q, options: q.options.map((o, m) => (m === n ? { ...o, ...patch } : o)) }))
}

export function addOption(d: Draft, i: number): Draft {
  return mapQ(d, i, (q) => {
    if (q.type === 'noul') return q
    if (q.type === 'score') {
      if (q.options.length >= 10) return q
      return { ...q, options: [...q.options, { key: String(q.options.length), text: '' }] }
    }
    return { ...q, options: [...q.options, { key: nextKey(q.options.map((o) => o.key), 'option'), text: '' }] }
  })
}

export function removeOption(d: Draft, i: number, n: number): Draft {
  return mapQ(d, i, (q) => {
    const options = q.options.filter((_, m) => m !== n)
    return { ...q, options: q.type === 'score' ? options.map((o, m) => ({ ...o, key: String(m) })) : options }
  })
}

export function addQuestion(d: Draft): Draft {
  if (d.questions.length >= 32) return d
  const key = nextKey(d.questions.map((q) => q.key), 'q')
  return { ...d, questions: [...d.questions, { key, type: 'noul', instructions: '', options: [] }] }
}

export function removeQuestion(d: Draft, i: number): Draft {
  if (d.questions.length <= 1) return d
  return { ...d, questions: d.questions.filter((_, j) => j !== i) }
}

// ───────── 材料：来源头 + 显式裁剪 + 发送前检查 ─────────

export type FitMode = 'head' | 'tail' | null

/** 头部（来源行）+ 换行占用的字数 */
const headLen = (h: SourceHeaderOpts): number => withSourceHeader('', h).length

/** 给定裁剪模式拼出最终发送的 state。裁剪只发生在用户显式选了 head/tail 时；来源头始终保留。
 *  同时满足字数上限与 16KB 字节上限（二分找最长的正文）。 */
export function composeState(body: string, h: SourceHeaderOpts, fit: FitMode, capability: JevCapability, questions: Record<string, JevQuestion>): string {
  const full = withSourceHeader(body, h)
  if (!fit) return full
  const fits = (s: string): boolean => s.length <= MATERIAL_LIMIT && approvalBytes({ capability, state: s, questions }) <= JEV_APPROVAL_BYTE_LIMIT
  if (fits(full)) return full
  const cut = (n: number): string => withSourceHeader(fit === 'head' ? body.slice(0, n) : body.slice(body.length - n), h)
  let lo = 0
  let hi = Math.min(body.length, Math.max(0, MATERIAL_LIMIT - headLen(h)))
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (fits(cut(mid))) lo = mid
    else hi = mid - 1
  }
  return cut(lo)
}

export type Block = null | 'empty' | 'invalid' | 'placeholder' | 'secret' | 'too-long' | 'too-many-bytes' | 'busy'

export interface SendCheck {
  state: string
  /** 正文里的疑似密钥（下标基于正文，供高亮与「删掉这段」） */
  hits: SecretHit[]
  /** 不裁剪时超出的字数 / 字节（0 = 没超；用于提示「超了多少」） */
  overChars: number
  overBytes: number
  cutChars: number
  block: Block
}

export function checkSend(
  body: string,
  h: SourceHeaderOpts,
  fit: FitMode,
  d: Draft,
  busy = false,
  /** 模板里的占位文字（如「把要核对的结论写在这里」）：题目里还留着就不能发 */
  placeholders: string[] = []
): SendCheck {
  const questions = toQuestions(d)
  const full = withSourceHeader(body, h)
  const overChars = Math.max(0, full.length - MATERIAL_LIMIT)
  const overBytes = Math.max(0, approvalBytes({ capability: d.capability, state: full, questions }) - JEV_APPROVAL_BYTE_LIMIT)
  const state = composeState(body, h, fit, d.capability, questions)
  const hits = findSecrets(body)
  let block: Block = null
  if (busy) block = 'busy'
  else if (!body.trim()) block = 'empty'
  else if (!draftValid(d)) block = 'invalid'
  else if (placeholders.some((p) => p && d.questions.some((q) => q.instructions.includes(p)))) block = 'placeholder'
  else if (hits.length || findSecrets(state).length) block = 'secret'
  else if (state.length > MATERIAL_LIMIT) block = 'too-long'
  else if (approvalBytes({ capability: d.capability, state, questions }) > JEV_APPROVAL_BYTE_LIMIT) block = 'too-many-bytes'
  return { state, hits, overChars, overBytes, cutChars: Math.max(0, full.length - state.length), block }
}

/** 「删掉这段」：从正文里移除一处命中（只删命中区间本身） */
export function removeHit(body: string, hit: SecretHit): string {
  return body.slice(0, hit.start) + body.slice(hit.end)
}

/** 把正文按命中切成段，给预览高亮用 */
export function segments(body: string, hits: SecretHit[]): { text: string; hit: number | null }[] {
  const out: { text: string; hit: number | null }[] = []
  let at = 0
  hits.forEach((h, i) => {
    if (h.start > at) out.push({ text: body.slice(at, h.start), hit: null })
    out.push({ text: body.slice(h.start, h.end), hit: i })
    at = h.end
  })
  if (at < body.length) out.push({ text: body.slice(at), hit: null })
  return out
}

/** 命中列表里给用户看的摘要：只露头尾几位，不把整段密钥再展示一遍 */
export function maskHit(body: string, hit: SecretHit): string {
  const s = body.slice(hit.start, hit.end).replace(/\s+/g, ' ')
  return s.length <= 10 ? s.slice(0, 2) + '…' : s.slice(0, 6) + '…' + s.slice(-2)
}

// ───────── 用户模板（localStorage eas.jev.templates；只存名字与题目，不存材料） ─────────

export const USER_TEMPLATES_KEY = 'eas.jev.templates'
const USER_TEMPLATES_MAX = 50

export interface UserTemplate {
  id: string
  name: string
  capability: Draft['capability']
  /** 发送版题目：没改过的预设题存英文原文，改过 / 自建的存用户写的原文 */
  questions: Record<string, JevQuestion>
  /** 哪些题是没改过的预设题（题目键 → 预设 id「模板/题」）；载入时按界面语言显示，发送仍用英文原文 */
  presets?: Record<string, string>
}

export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }

const CAPS: Draft['capability'][] = ['custom', 'triage', 'docs', 'eval']

export function loadUserTemplates(store: KV | null | undefined): UserTemplate[] {
  try {
    const raw = store?.getItem(USER_TEMPLATES_KEY)
    const arr: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(arr)) return []
    return arr.filter(
      (t): t is UserTemplate =>
        !!t && typeof t === 'object' &&
        typeof t.id === 'string' && typeof t.name === 'string' && t.name.trim().length > 0 &&
        CAPS.includes(t.capability) && validateQuestions(t.questions) &&
        (t.presets === undefined || (!!t.presets && typeof t.presets === 'object' && !Array.isArray(t.presets) &&
          Object.entries(t.presets).every(([k, v]) => typeof v === 'string' && Object.hasOwn(t.questions, k))))
    )
  } catch {
    return []
  }
}

/** 同名覆盖；返回保存后的列表。题目不合法不存（返回 null） */
export function saveUserTemplate(store: KV | null | undefined, name: string, d: Draft, now = Date.now()): UserTemplate[] | null {
  const n = name.trim().slice(0, 60)
  if (!n || !draftValid(d) || !store) return null
  const list = loadUserTemplates(store)
  const existing = list.find((t) => t.name === n)
  const presets = Object.fromEntries(d.questions.filter(presetUnchanged).map((q) => [q.key, q.preset!.id]))
  const tpl: UserTemplate = {
    id: existing?.id ?? `t${now.toString(36)}`, name: n, capability: d.capability, questions: toQuestions(d),
    ...(Object.keys(presets).length ? { presets } : {})
  }
  const next = [tpl, ...list.filter((t) => t.name !== n)].slice(0, USER_TEMPLATES_MAX)
  try {
    store.setItem(USER_TEMPLATES_KEY, JSON.stringify(next))
  } catch {
    return null
  }
  return next
}

/** 载入用户模板：标成预设的题若与当前内置模板的英文原文一致，按界面语言显示、发送仍用原文；
 *  否则（旧模板没有标记、内置模板已改）照存下的原文显示和发送 */
export function draftFromUser(t: UserTemplate, labels: Record<string, string> = {}, sendLabels: Record<string, string> = labels): Draft {
  const plain = draftFromQuestions('user:' + t.id, t.capability, t.questions)
  return {
    ...plain,
    questions: plain.questions.map((q) => {
      const pid = t.presets?.[q.key]
      const [tplId, key] = pid ? pid.split('/') : []
      const tpl = tplId ? JEV_TEMPLATES.find((x) => x.id === tplId) : undefined
      const p = tpl && key ? presetQuestion(tpl, key, labels, sendLabels) : null
      if (!p || JSON.stringify(p.send) !== JSON.stringify(t.questions[q.key])) return q
      return presetDraft(pid!, q.key, p.display, p.send)
    })
  }
}

/** 模板下拉的顺序：来源默认的在最前，其余适用于本来源的内置模板，然后用户模板 */
export function builtinTemplatesFor(source: JevSource): JevTemplate[] {
  const list = JEV_TEMPLATES.filter((t) => t.source === 'any' || t.source === source)
  const def = source === 'terminal' ? 'terminal-kind' : 'ai-turn'
  return [...list.filter((t) => t.id === def), ...list.filter((t) => t.id !== def)]
}

// ───────── 失败 → 人话 + 下一步 ─────────

export type FailAction = 'open-jev' | 'retry' | 'edit' | null
export function failAction(code: JevJudgeFailCode): FailAction {
  switch (code) {
    case 'paused':
    case 'disconnected':
    case 'capability-off':
    case 'unavailable':
      return 'open-jev'
    case 'secret':
    case 'too-long':
    case 'invalid':
      return 'edit'
    case 'cancelled':
    case 'failed':
      return 'retry'
    default:
      return null
  }
}

// ───────── 结果 → 展示行（只展示，不触发任何后续操作） ─────────

export interface ResultBar { key: string; label: string; p: number }
export type ResultRow =
  | { key: string; type: 'choice'; question: string; top: ResultBar; others: ResultBar[] }
  | { key: string; type: 'score'; question: string; score: number; level: string; bars: ResultBar[] }
  | { key: string; type: 'noul'; question: string; yes: number; label: string | null }

const prob = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0)

/** 解析插件 structuredContent（client.mjs validateResponse 的形状）。形状不对返回 null —— 由界面按「失败」显示 */
export function resultRows(data: unknown, questions: Record<string, JevQuestion>): ResultRow[] | null {
  const answers = (data as { answers?: unknown })?.answers
  if (!answers || typeof answers !== 'object') return null
  const rows: ResultRow[] = []
  for (const [key, q] of Object.entries(questions)) {
    const a = (answers as Record<string, Record<string, unknown>>)[key]
    if (!a || a.type !== q.type) return null
    const question = stripSuffix(q.instructions)
    if (q.type === 'noul') {
      rows.push({ key, type: 'noul', question, yes: prob(a.noul), label: q.criteria?.true ?? null })
      continue
    }
    const ps = (a.probabilities ?? {}) as Record<string, unknown>
    if (q.type === 'choice') {
      const bars = Object.entries(q.criteria).map(([k, label]) => ({ key: k, label, p: prob(ps[k]) }))
      const chosen = bars.find((b) => b.key === a.choice) ?? [...bars].sort((x, y) => y.p - x.p)[0]
      if (!chosen) return null
      rows.push({ key, type: 'choice', question, top: chosen, others: bars.filter((b) => b !== chosen).sort((x, y) => y.p - x.p) })
    } else {
      const bars = q.criteria.map((label, i) => ({ key: String(i), label, p: prob(ps[String(i)]) }))
      const score = typeof a.score === 'number' && Number.isFinite(a.score) ? a.score : 0
      const level = q.criteria[Math.max(0, Math.min(q.criteria.length - 1, Math.round(score)))] ?? ''
      rows.push({ key, type: 'score', question, score, level, bars })
    }
  }
  return rows
}

export const pct = (p: number): string => `${Math.round(p * 100)}%`
