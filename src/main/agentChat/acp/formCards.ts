// 对方问用户的话 → 征询卡（ACP 通用化 P2f 任务 4）。纯函数，零 electron，裸 Node 可测。管两种来路：
//   · `elicitation/create` 的表单（数据声明写了 `elicitation: 'form'` 才会来，Kimi 的 AskUserQuestion 就走这条）：
//     一个 JSON Schema 对象，每个属性摆成卡片表单的一格；用户提交回 `{ action: 'accept', content }`，取消回 `{ action: 'cancel' }`
//   · Qwen 的 `ask_user_question`：借审批通道来（`toolCall._meta.qwenInteractionKind === 'user_question'`，题目在 `_meta.qwenQuestions`），
//     回包按题序给答案文字（选中的几项用 ', ' 连起来，后面接用户自己填的）。形状参考 Orca 的 qwen-code-questions.ts（MIT），只借形状
//
// 卡片走现成的 card_form / card_choose 那套（`shared/chatCard.ts` 的 `validateCardInput` 校验、`main/chatCards.ts` 的 `publishCard` 摆出）。
// 对方给的文字一律去掉看不见的字符、截到卡片的上限；卡片摆不出来的（字段类型没有对应的格子、超过格数、选项不够）返回 null ——
// 调用方回「取消」并在对话里写一句，绝不拿一个空表单替用户答了。
import { validateCardInput, CARD_LIMITS, type CardAnswer, type CardSpec } from '../../../shared/chatCard.ts'
import { tm } from '../../../shared/i18n/current.ts'
import { clip, stripInvisible } from './sanitize.ts'

/** 摆成卡的提问：`spec` 交给会话层摆出；`answer` 把（已按卡片契约校验过的）回应换成对方要的那一份 */
export interface FormAsk {
  spec: CardSpec
  answer(a: CardAnswer): unknown
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
/** 截到上限：卡片校验按 UTF-16 长度数，`clip` 按码点截 —— 截完再按 UTF-16 收一次，不切开代理对 */
function fit(s: string, max: number): string {
  let out = clip(s, max)
  while (out.length > max) out = Array.from(out).slice(0, -1).join('')
  return out
}
/** 对方给的一段字：不是字符串当没有；去不可见字符（含换行）、去首尾空白、截到上限 */
const txt = (v: unknown, max: number): string => (typeof v === 'string' ? fit(stripInvisible(v).trim(), max) : '')
/** 同上，但留着换行（说明文字分行显示） */
const lines = (v: unknown, max: number): string => (typeof v === 'string' ? fit(v.split('\n').map((l) => stripInvisible(l).trimEnd()).join('\n').trim(), max) : '')

function checked(args: Record<string, unknown>, tool: 'card_form' | 'card_choose'): CardSpec | null {
  const r = validateCardInput(tool, args)
  return r.ok ? r.value : null
}

/** 题目头：首行做标题，全文做说明（卡片的上限内） */
function head(message: string, fallback: string): { title: string; summary?: string } {
  const title = txt(message.split('\n', 1)[0], CARD_LIMITS.title) || fallback
  const summary = lines(message, CARD_LIMITS.summary)
  return { title, ...(summary && summary !== title ? { summary } : {}) }
}

// ── elicitation/create 的表单 ────────────────────────────────────────────────

/** 一个属性怎么摆、回来的值怎么换回去 */
type Slot = { key: string; field: Record<string, unknown>; back(v: unknown): unknown }

function choicesOf(p: Record<string, unknown>): { value: string; label: string }[] | null {
  if (Array.isArray(p.oneOf)) {
    const out: { value: string; label: string }[] = []
    for (const c of p.oneOf) {
      if (!isObj(c) || typeof c.const !== 'string') return null
      out.push({ value: c.const, label: txt(c.title, CARD_LIMITS.label) || txt(c.const, CARD_LIMITS.label) })
    }
    return out
  }
  if (Array.isArray(p.enum)) return p.enum.every((x) => typeof x === 'string') ? (p.enum as string[]).map((v) => ({ value: v, label: txt(v, CARD_LIMITS.label) })) : null
  return null
}

function slotOf(name: string, p: unknown, index: number, required: boolean): Slot | null {
  if (!isObj(p)) return null
  const key = `f${index + 1}`
  const label = txt(p.title, CARD_LIMITS.label) || txt(name, CARD_LIMITS.label) || key
  const base = { key, label, required }
  const choices = p.type === 'string' ? choicesOf(p) : null
  if (p.type === 'string' && (p.enum !== undefined || p.oneOf !== undefined)) {
    if (!choices || choices.length < 2 || choices.length > CARD_LIMITS.selectOptions || choices.some((c) => !c.label)) return null
    const options = choices.map((c, j) => ({ id: `o${j + 1}`, label: c.label }))
    const def = typeof p.default === 'string' ? options[choices.findIndex((c) => c.value === p.default)]?.id : undefined
    return { key, field: { ...base, type: 'select', options, ...(def ? { default: def } : {}) }, back: (v) => choices[options.findIndex((o) => o.id === v)]?.value }
  }
  if (p.type === 'string') {
    if (p.format === 'date') return { key, field: { ...base, type: 'date' }, back: (v) => v }
    const max = typeof p.maxLength === 'number' && Number.isInteger(p.maxLength) && p.maxLength >= 1 ? Math.min(p.maxLength, CARD_LIMITS.text) : CARD_LIMITS.text
    const placeholder = txt(p.description, CARD_LIMITS.label)
    const def = typeof p.default === 'string' && p.default.length <= max ? p.default : undefined
    return { key, field: { ...base, type: 'text', maxLength: max, ...(placeholder ? { placeholder } : {}), ...(def ? { default: def } : {}) }, back: (v) => v }
  }
  if (p.type === 'number' || p.type === 'integer') {
    const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
    const int = p.type === 'integer'
    return {
      key,
      field: { ...base, type: 'number', ...(num(p.minimum) ? { min: p.minimum } : {}), ...(num(p.maximum) ? { max: p.maximum } : {}), ...(int ? { step: 1 } : {}), ...(num(p.default) ? { default: p.default } : {}) },
      back: (v) => (typeof v === 'number' && int ? Math.round(v) : v)
    }
  }
  if (p.type === 'boolean') return { key, field: { ...base, type: 'bool', ...(typeof p.default === 'boolean' ? { default: p.default } : {}) }, back: (v) => v }
  // 数组（多选）、对象、没写类型的：卡片没有对应的格子
  return null
}

/** `elicitation/create` 的 params → 一张表单卡。`mode` 不是 form（url 型）、没有属性、属性超过表单格数、有摆不出来的字段 → null */
export function formElicitationCard(params: unknown, agent: string): FormAsk | null {
  if (!isObj(params) || (params.mode !== undefined && params.mode !== 'form')) return null
  const schema = params.requestedSchema
  if (!isObj(schema) || !isObj(schema.properties)) return null
  const names = Object.keys(schema.properties)
  if (!names.length || names.length > CARD_LIMITS.formFields) return null
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((x): x is string => typeof x === 'string') : [])
  const slots: (Slot & { name: string })[] = []
  for (const [i, name] of names.entries()) {
    const s = slotOf(name, schema.properties[name], i, required.has(name))
    if (!s) return null
    slots.push({ ...s, name })
  }
  const spec = checked({ ...head(typeof params.message === 'string' ? params.message : '', tm('chat.acp.formTitle', { agent })), fields: slots.map((s) => s.field) }, 'card_form')
  if (!spec) return null
  return {
    spec,
    answer(a) {
      const values = 'values' in a && isObj(a.values) ? a.values : {}
      const content: Record<string, unknown> = {}
      for (const s of slots) {
        if (!Object.hasOwn(values, s.key)) continue
        const v = s.back(values[s.key])
        if (v !== undefined && v !== '') content[s.name] = v
      }
      return content
    }
  }
}

// ── Qwen 的 ask_user_question ────────────────────────────────────────────────

type Question = { question: string; header: string; multi: boolean; labels: string[] }

function questionsOf(meta: unknown): Question[] | null {
  if (!isObj(meta) || meta.qwenInteractionKind !== 'user_question' || !Array.isArray(meta.qwenQuestions) || !meta.qwenQuestions.length) return null
  const out: Question[] = []
  for (const q of meta.qwenQuestions) {
    if (!isObj(q) || typeof q.question !== 'string' || !Array.isArray(q.options)) return null
    const labels: string[] = []
    for (const o of q.options) {
      if (!isObj(o) || typeof o.label !== 'string') return null
      labels.push(txt(o.label, CARD_LIMITS.label))
    }
    out.push({ question: lines(q.question, CARD_LIMITS.summary), header: txt(q.header, CARD_LIMITS.title), multi: q.multiSelect === true, labels })
  }
  return out
}

/** 答案文字：选中的几项 + 自己填的，用 ', ' 连起来（Qwen 按题序收字符串） */
const answerText = (labels: readonly string[], other: unknown): string => [...labels, ...(typeof other === 'string' && other.trim() ? [other.trim()] : [])].join(', ')

/** Qwen 请示里的 `_meta` → 一张卡。一道题摆成选择卡（可多选、可自己填）；几道题摆成一张表单，每题一个下拉 + 一格自己填。
 *  几道题里有多选的、题多到表单装不下、选项不够两个或超过上限 → null（调用方回「取消」并说明） */
export function qwenQuestionCard(meta: unknown, agent: string): FormAsk | null {
  const qs = questionsOf(meta)
  if (!qs || qs.some((q) => q.labels.some((l) => !l))) return null
  const fallback = tm('chat.acp.questionTitle', { agent })
  if (qs.length === 1) {
    const q = qs[0]
    const options = q.labels.map((label, j) => ({ id: `o${j + 1}`, label }))
    const spec = checked({ title: q.header || txt(q.question.split('\n', 1)[0], CARD_LIMITS.title) || fallback, summary: q.question, options, multi: q.multi, ...(q.multi ? { min: 0 } : {}), allowOther: true }, 'card_choose')
    if (!spec) return null
    return {
      spec,
      answer(a) {
        const ids = 'ids' in a && Array.isArray(a.ids) ? a.ids : []
        const picked = options.filter((o) => ids.includes(o.id)).map((o) => o.label)
        return { '0': answerText(picked, 'other' in a ? a.other : undefined) }
      }
    }
  }
  if (qs.some((q) => q.multi) || qs.length * 2 > CARD_LIMITS.formFields) return null
  const fields = qs.flatMap((q, i) => [
    { key: `q${i + 1}`, label: txt(q.header || q.question, CARD_LIMITS.label) || `${i + 1}`, type: 'select', required: false, options: q.labels.map((label, j) => ({ id: `o${j + 1}`, label })) },
    { key: `q${i + 1}other`, label: tm('chat.acp.questionOther'), type: 'text', required: false }
  ])
  const summary = lines(qs.map((q, i) => `${i + 1}. ${q.question}`).join('\n'), CARD_LIMITS.summary)
  const spec = checked({ title: fallback, ...(summary ? { summary } : {}), fields }, 'card_form')
  if (!spec) return null
  return {
    spec,
    answer(a) {
      const values = 'values' in a && isObj(a.values) ? a.values : {}
      return Object.fromEntries(qs.map((q, i) => {
        const id = values[`q${i + 1}`]
        const j = typeof id === 'string' ? Number(id.slice(1)) - 1 : -1
        return [String(i), answerText(j >= 0 && j < q.labels.length && id === `o${j + 1}` ? [q.labels[j]] : [], values[`q${i + 1}other`])]
      }))
    }
  }
}
