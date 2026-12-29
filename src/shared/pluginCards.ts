// 插件接入对话征询卡（2026-10-14，二期）。协议与校验在 chatCard.ts；本文件管插件怎么「摆卡」：
//   ① 方式 A：插件工具结果里带 `structuredContent.card`（= 工具入参 + kind），宿主校验后摆卡；
//   ② 方式 B：清单 `cards` 声明「哪个工具的返回映射成哪种卡」，插件工具只返回业务数据，卡片形状由清单固定。
// 纯函数、零 electron / 零 DOM。品牌位不在这里：它由宿主按「是哪个插件调用的」填（ChatCard.brand），卡片数据里没有品牌字段，插件冒充不了别家。
import { validateCardInput, type CardSpec, type Checked, type CardTone, type FieldDisplayType, CARD_KINDS, type CardKind } from './chatCard.ts'

/** 清单里能映射的卡：展示类 + 确认卡（选择 / 表单 / 滑块的选项依赖运行时数据，走方式 A） */
export type PluginCardDef =
  | { tool: string; kind: 'info'; title: string; summary?: string; tone?: CardTone; fields: { label: string; path: string; type?: FieldDisplayType }[]; footer?: { text: string; url?: string } }
  | { tool: string; kind: 'list'; title: string; summary?: string; tone?: CardTone; rowsPath: string; columns: { key: string; label: string; type?: FieldDisplayType }[]; totalPath?: string }
  | { tool: string; kind: 'confirm'; title: string; summary?: string; tone?: CardTone; facts: { label: string; path: string }[]; confirmLabel?: string; cancelLabel?: string; risk?: 'normal' | 'danger' }

export const PLUGIN_CARDS_MAX = 8
const TOOL_RE = /^[a-z][a-z0-9_]{0,63}$/
const TONES: readonly string[] = ['normal', 'success', 'warn', 'danger']
const TYPES: readonly string[] = ['text', 'link', 'code', 'badge', 'date', 'number']

// ── 路径：`$` 起头，`.键` / `[序号]` / `.length`，没有函数、没有表达式 ─────────────────────
const PATH_RE = /^\$(?:\.[A-Za-z_][\w-]{0,40}|\[\d{1,4}\])*$/
export const isCardPath = (p: unknown): p is string => typeof p === 'string' && p.length <= 200 && PATH_RE.test(p)

/** 取值；取不到返回 undefined。`.length` 对数组 / 字符串给长度 */
export function resolvePath(data: unknown, p: string): unknown {
  if (!isCardPath(p)) return undefined
  let cur: unknown = data
  const re = /\.([A-Za-z_][\w-]*)|\[(\d+)\]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(p.slice(1)))) {
    if (cur === null || cur === undefined) return undefined
    if (m[1] !== undefined) {
      if (m[1] === 'length' && (Array.isArray(cur) || typeof cur === 'string')) cur = (cur as { length: number }).length
      else if (typeof cur === 'object' && !Array.isArray(cur) && Object.prototype.hasOwnProperty.call(cur, m[1])) cur = (cur as Record<string, unknown>)[m[1]]
      else return undefined
    } else {
      if (!Array.isArray(cur)) return undefined
      cur = cur[Number(m[2])]
    }
  }
  return cur
}

const scalarOf = (v: unknown): string | number | boolean => {
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v
  if (v === null || v === undefined) return '—'
  try { return JSON.stringify(v).slice(0, 200) } catch { return '—' }
}
/** 文本里的 `{$.a.b}` 换成取到的值 */
export function interpolate(text: string, data: unknown): string {
  return text.replace(/\{(\$[^{}]*)\}/g, (_m, p: string) => String(scalarOf(resolvePath(data, p))))
}

// ── 清单解析 ─────────────────────────────────────────────────────────────────
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
const s = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : undefined)

/** 清单里读 cards。每条各自清洗，坏的丢掉、不抛、不让清单整份失败（和 focus 同一个姿势）。最多 8 条，同一个工具只认第一条。 */
export function parsePluginCards(raw: unknown): PluginCardDef[] {
  if (!Array.isArray(raw)) return []
  const out: PluginCardDef[] = []
  const seen = new Set<string>()
  for (const item of raw.slice(0, PLUGIN_CARDS_MAX)) {
    const r = rec(item)
    if (!r) continue
    const tool = s(r.tool, 64), title = s(r.title, 80)
    if (!tool || !TOOL_RE.test(tool) || !title || seen.has(tool)) continue
    const head = {
      tool, title,
      ...(s(r.summary, 400) ? { summary: s(r.summary, 400) } : {}),
      ...(typeof r.tone === 'string' && TONES.includes(r.tone) ? { tone: r.tone as CardTone } : {})
    }
    const type = (v: unknown): FieldDisplayType | undefined => (typeof v === 'string' && TYPES.includes(v) ? (v as FieldDisplayType) : undefined)
    let def: PluginCardDef | null = null
    if (r.kind === 'info' && Array.isArray(r.fields)) {
      const fields = r.fields.slice(0, 12).flatMap((f) => { const x = rec(f); const label = s(x?.label, 40); return x && label && isCardPath(x.path) ? [{ label, path: x.path as string, ...(type(x.type) ? { type: type(x.type) } : {}) }] : [] })
      const ft = rec(r.footer), ftext = s(ft?.text, 120)
      if (fields.length) def = { ...head, kind: 'info', fields, ...(ftext ? { footer: { text: ftext, ...(typeof ft?.url === 'string' ? { url: ft.url } : {}) } } : {}) }
    } else if (r.kind === 'list' && Array.isArray(r.columns) && isCardPath(r.rowsPath)) {
      const columns = r.columns.slice(0, 6).flatMap((c) => { const x = rec(c); const label = s(x?.label, 40); return x && label && typeof x.key === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(x.key) ? [{ key: x.key, label, ...(type(x.type) ? { type: type(x.type) } : {}) }] : [] })
      if (columns.length) def = { ...head, kind: 'list', rowsPath: r.rowsPath as string, columns, ...(isCardPath(r.totalPath) ? { totalPath: r.totalPath as string } : {}) }
    } else if (r.kind === 'confirm' && Array.isArray(r.facts)) {
      const facts = r.facts.slice(0, 10).flatMap((f) => { const x = rec(f); const label = s(x?.label, 40); return x && label && isCardPath(x.path) ? [{ label, path: x.path as string }] : [] })
      if (facts.length) def = { ...head, kind: 'confirm', facts, ...(s(r.confirmLabel, 16) ? { confirmLabel: s(r.confirmLabel, 16) } : {}), ...(s(r.cancelLabel, 16) ? { cancelLabel: s(r.cancelLabel, 16) } : {}), ...(r.risk === 'danger' ? { risk: 'danger' as const } : {}) }
    }
    if (def) { out.push(def); seen.add(tool) }
  }
  return out
}

/** 按清单声明把工具返回的业务数据映射成卡（走和宿主工具同一套 validateCardInput） */
export function applyCardMapping(def: PluginCardDef, data: unknown): Checked<CardSpec> {
  const head = { title: interpolate(def.title, data), ...(def.summary ? { summary: interpolate(def.summary, data) } : {}), ...(def.tone ? { tone: def.tone } : {}) }
  switch (def.kind) {
    case 'info':
      return validateCardInput('card_info', { ...head, fields: def.fields.map((f) => ({ label: f.label, value: scalarOf(resolvePath(data, f.path)), ...(f.type ? { type: f.type } : {}) })), ...(def.footer ? { footer: def.footer } : {}) })
    case 'list': {
      const rows = resolvePath(data, def.rowsPath)
      const list = Array.isArray(rows) ? rows.slice(0, 30) : []
      const total = def.totalPath ? resolvePath(data, def.totalPath) : undefined
      return validateCardInput('card_list', {
        ...head, columns: def.columns,
        rows: list.map((row) => Object.fromEntries(def.columns.map((c) => [c.key, scalarOf(rec(row)?.[c.key])]))),
        ...(typeof total === 'number' && Number.isInteger(total) && total >= list.length ? { total } : {})
      })
    }
    case 'confirm':
      return validateCardInput('card_confirm', { ...head, facts: def.facts.map((f) => ({ label: f.label, value: scalarOf(resolvePath(data, f.path)) })), ...(def.confirmLabel ? { confirmLabel: def.confirmLabel } : {}), ...(def.cancelLabel ? { cancelLabel: def.cancelLabel } : {}), ...(def.risk ? { risk: def.risk } : {}) })
  }
}

/** 方式 A：`structuredContent.card` = `{ kind, ...该工具的入参 }`（也认 `tool: 'card_xxx'` 写法）。校验同宿主工具；不合法返回错误，调用方忽略这张卡但不影响工具结果。 */
export function cardFromEnvelope(raw: unknown): Checked<CardSpec> {
  const r = rec(raw)
  if (!r) return { ok: false, error: 'card 必须是对象' }
  const kind = typeof r.kind === 'string' ? r.kind : typeof r.tool === 'string' ? r.tool.replace(/^card_/, '') : ''
  if (!(CARD_KINDS as readonly string[]).includes(kind)) return { ok: false, error: 'card.kind 必须是 ' + CARD_KINDS.join(' / ') }
  const { kind: _k, tool: _t, v: _v, ...args } = r
  return validateCardInput('card_' + (kind as CardKind), args)
}

/** 从工具返回里取「业务数据」：优先 structuredContent，其次第一段能解析成对象 / 数组的 text */
export function dataOfResult(result: unknown): unknown {
  const r = rec(result)
  if (!r) return undefined
  if (r.structuredContent !== undefined) return r.structuredContent
  if (Array.isArray(r.content)) {
    for (const c of r.content) {
      const x = rec(c)
      if (x?.type === 'text' && typeof x.text === 'string') { try { const j = JSON.parse(x.text); if (j && typeof j === 'object') return j } catch { /* 不是 JSON：看下一段 */ } }
    }
  }
  return undefined
}

/** 一次工具返回要不要摆卡、摆什么：方式 A 优先于方式 B；都没有返回 null。 */
export function cardForToolResult(defs: readonly PluginCardDef[] | undefined, toolName: string, result: unknown): Checked<CardSpec> | null {
  const r = rec(result)
  if (!r || r.isError === true) return null
  const sc = rec(r.structuredContent)
  if (sc && sc.card !== undefined) return cardFromEnvelope(sc.card)
  const def = defs?.find((d) => d.tool === toolName)
  if (!def) return null
  return applyCardMapping(def, dataOfResult(result))
}
