// 对话征询卡协议（2026-10-14，一期：六个场景工具）。设计稿 docs/prototypes/chat-card-v2.html，调研 docs/reports/2026-10-14-chat-card-protocol-feasibility.html。
//
// 纯函数、shared 层、零 electron / 零 DOM，node --test 直接跑。管三件事：
//   ① 六个工具的入参校验与归一化（validateCardInput）——校验不过不静默丢弃，错误原文回给 AI，让它改了重调；
//   ② 用户回应的校验（validateAnswer）——卡片是宿主渲染的，回应形状由工具固定，不信渲染层传来的任何东西；
//   ③ 回应信封与「用户消息」格式（cardReplyText / parseCardReply / stripCardMarker）——人话在前、末尾一行机读标记。
//
// 契约（改任何一条都要同步：mcp/workbench-tools.json 的六条工具说明、docs/prototypes/chat-card-v2.html 的契约章、
//        main/chatCards.ts、renderer 的 CardView.tsx、docs/architecture/16-AI对话公共协议.md）：
//   · 工具名 `card_<kind>` 由宿主保留；kind ∈ info | list | choose | confirm | form | slider
//   · 征询类（choose / confirm / form / slider）非阻塞：工具立刻返回，用户的回应作为下一条用户消息回到对话
//   · 卡片是数据，不是 HTML：所有文本纯文本渲染，链接只认 https，字段长度与条数有硬上限，整卡 ≤ 8 KB
//   · 确认卡只是「核对 AI 复述的信息」，不是权限授权（审批仍走审批卡）
import { UNATTENDED_AGENT_IDS, type BuiltinAgentId } from './agentIds.ts'

export type CardKind = 'info' | 'list' | 'choose' | 'confirm' | 'form' | 'slider' | 'team'
/** **插件也能摆的**卡种（shared/pluginCards.ts 只认这张单子）。`team`（协作建议卡，2026-10-20 团队面板 P1b）**不在这里**：
 *  它会引出「开团队开关、派活」这类花钱的入口，插件的 publishCard 路径绕过了成员拦截，不能让插件摆。 */
export const CARD_KINDS: readonly CardKind[] = ['info', 'list', 'choose', 'confirm', 'form', 'slider']
/** 宿主自己能摆的全部卡种 = 插件卡种 + 协作建议卡 */
export const HOST_CARD_KINDS: readonly CardKind[] = [...CARD_KINDS, 'team']
export const CARD_TOOL_PREFIX = 'card_'
export const CARD_TOOL_NAMES: readonly string[] = HOST_CARD_KINDS.map((k) => CARD_TOOL_PREFIX + k)
/** 征询类：摆出来等用户回应 */
export const CARD_INTERACTIVE: Record<CardKind, boolean> = { info: false, list: false, choose: true, confirm: true, form: true, slider: true, team: true }

export const CARD_LIMITS = {
  title: 80, summary: 400, label: 40, desc: 120, value: 200, cell: 120, footer: 120,
  fields: 12, columns: 6, rows: 30, options: [2, 8] as const, facts: 10, formFields: 8, selectOptions: 12, quick: 6,
  button: 16, note: 200, unit: 8, other: 200, bytes: 8 * 1024, steps: 10000,
  /** 卡片上带的文件（`files`，2026-11-19）：最多几个、路径最长多少 */
  files: 6, filePath: 500,
  /** 表单文本字段的默认 / 最大字数（AI 不给 maxLength 时用它；界面输入框的 maxLength 同取这里，打不进超出的字） */
  text: 200
} as const

/** `mcp__eas-term__card_choose` / `card_choose` → 'choose'；不是卡片工具 → null */
export function cardKindOfTool(name: string | undefined): CardKind | null {
  if (!name) return null
  const m = /(?:^|__)card_(info|list|choose|confirm|form|slider|team)$/.exec(name)
  return m ? (m[1] as CardKind) : null
}
export const isCardTool = (name: string | undefined): boolean => cardKindOfTool(name) !== null
/** 宿主自己的卡片工具（Claude 的工具全名 `mcp__eas-term__card_*`）。**必须精确到宿主那个 server**——
 *  审批钩子对它免审，不能让别的 MCP 服务器起一个叫 card_choose 的工具就蹭到免审。 */
export const isOwnCardToolName = (name: unknown): boolean => typeof name === 'string' && /^mcp__eas-term__card_(info|list|choose|confirm|form|slider|team)$/.test(name)

// ── 卡片体 ───────────────────────────────────────────────────────────────────
export type CardTone = 'normal' | 'success' | 'warn' | 'danger'
export type FieldDisplayType = 'text' | 'link' | 'code' | 'badge' | 'date' | 'number'
export type Scalar = string | number | boolean

export interface InfoBody { fields: { label: string; value: Scalar; type?: FieldDisplayType }[]; footer?: { text: string; url?: string } }
export interface ListBody { columns: { key: string; label: string; type?: FieldDisplayType }[]; rows: Record<string, Scalar>[]; total?: number }
export interface ChooseBody { options: { id: string; label: string; desc?: string; recommended?: boolean; /** 选中即由宿主把该插件接进这条对话（用户点击触发，走统一接入判据）；每个选项最多一个、不同选项不同插件；单选 / 多选都行，多选时选中几个接几个、只重启一次 CLI（P2） */ attachPluginId?: string }[]; multi: boolean; min: number; max: number; allowOther: boolean }
/** 花钱的确认：amount 是花费（正数，展示用——真正的闸门在宿主：付费工具要用户在卡片上输口令开出的授权窗口才放行）；unit 单位（元 / 点数 / credits…）；item 花在什么上 */
export interface PayInfo { amount: number; unit: string; item: string }
export interface ConfirmBody { facts: { label: string; value: Scalar }[]; confirmLabel?: string; cancelLabel?: string; risk: 'normal' | 'danger'; pay?: PayInfo }
export type FormFieldType = 'text' | 'number' | 'range' | 'select' | 'bool' | 'date'
export interface FormField {
  key: string; label: string; type: FormFieldType; required: boolean
  default?: Scalar | [number, number]
  maxLength?: number; placeholder?: string; multiline?: boolean
  min?: number; max?: number; step?: number; unit?: string; control?: 'slider' | 'input'
  options?: { id: string; label: string }[]
}
export interface FormBody { fields: FormField[] }
export interface SliderBody { mode: 'value' | 'range'; min: number; max: number; step: number; default: number | [number, number]; unit?: string; quick: number[]; remainLabel?: string }

/** 协作建议卡（P1b）：AI 提议把一件事拆给几位专家并行做。**它只是提议** —— 用户点「开始协作」后 AI 才调 team_spawn，
 *  那里照旧有批次确认卡（03a 闸 3）；开关关着时「开启并开始协作」是用户亲手开开关（闸 1 不被绕过）。 */
export interface TeamBody {
  goal: string
  // card_team 的 cli 只认无人值守名单（= 内置三家，`UNATTENDED_AGENT_IDS`）：P2b 放宽 AgentId 时这里不跟着放宽。
  agents: { role: string; why?: string; cli?: BuiltinAgentId }[]
  /** AI 对整批用量的估计（token），卡上标「AI 估算，不封顶」 */
  estimateTokens?: number
}
export type TeamAction = 'start' | 'self'
export interface CardBodies { info: InfoBody; list: ListBody; choose: ChooseBody; confirm: ConfirmBody; form: FormBody; slider: SliderBody; team: TeamBody }

/** 卡片上带的一个文件（2026-11-19，看板待办：AI 返回的内容里有图片 / HTML 需要用户看时，卡片上给快速打开按钮，省得用户自己找文件）。
 *  `path` 校验之后是本机路径（相对路径由主进程按这条对话的工作目录解析成绝对路径、并核对文件真的在，见 main/cardFiles.ts）；
 *  `label` 是按钮上的字，不给就用文件名 */
export interface CardFile { path: string; label?: string }

/** 校验归一化之后的卡片（还没有 id / 状态；那是会话层给的） */
export type CardSpec = { [K in CardKind]: { kind: K; title: string; summary?: string; tone: CardTone; files?: CardFile[]; body: CardBodies[K] } }[CardKind]

export type CardStatus = 'shown' | 'pending' | 'answered' | 'cancelled' | 'expired'
export type CardAnswer =
  | { ids: string[]; other?: string }
  | { accepted: boolean; note?: string; grantMinutes?: number }
  | { values: Record<string, Scalar | [number, number]> }
  | { value: number }
  | { range: [number, number] }
  | { action: TeamAction }
/** 对话里的一张卡：spec + 会话层补的身份与状态。随历史落盘。 */
/** 品牌位由宿主按「是哪个插件调用的」填；卡片数据里没有这个字段，插件冒充不了别家。logo / 品牌色渲染时按 pluginId 现查，不落盘 */
export interface CardBrand { pluginId: string; name: string }
/** returned：回应交还给正等着它的那次调用（宿主自己的卡，如远程 AI 同意卡；ACP 对方的提问），不当成下一条消息发出。宿主摆卡时填，卡片数据里没有 */
export type ChatCard = CardSpec & { id: string; status: CardStatus; answer?: CardAnswer; at: number; brand?: CardBrand; returned?: true }
/** 回应过的卡下面那行小字：交还给调用的说「已回给 AI」，其余（AI 调 card_* 摆的卡，回应作为下一条消息）照旧 */
export const cardAnsweredSubKey = (card: Pick<ChatCard, 'returned'>): 'chat.cc.returnedSub' | 'chat.cc.answeredSub' => card.returned ? 'chat.cc.returnedSub' : 'chat.cc.answeredSub'

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string }
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

// ── 小工具 ───────────────────────────────────────────────────────────────────
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const str = (v: unknown, max: number, what: string, opts?: { required?: boolean; min?: number }): Checked<string | undefined> => {
  if (v === undefined || v === null || v === '') return opts?.required ? fail(`${what}必填`) : { ok: true, value: undefined }
  if (typeof v !== 'string') return fail(`${what}必须是字符串`)
  const t = v.trim()
  if (opts?.required && !t) return fail(`${what}不能为空`)
  if (t.length > max) return fail(`${what}超过 ${max} 字（现在 ${t.length}）`)
  return { ok: true, value: t || undefined }
}
const scalar = (v: unknown, max: number, what: string): Checked<Scalar> => {
  if (typeof v === 'string') return v.length > max ? fail(`${what}超过 ${max} 字`) : { ok: true, value: v }
  if (isNum(v) || typeof v === 'boolean') return { ok: true, value: v }
  return fail(`${what}必须是字符串、数字或布尔`)
}
const DISPLAY_TYPES: readonly string[] = ['text', 'link', 'code', 'badge', 'date', 'number']
const dispType = (v: unknown, what: string): Checked<FieldDisplayType | undefined> => {
  if (v === undefined) return { ok: true, value: undefined }
  return typeof v === 'string' && DISPLAY_TYPES.includes(v) ? { ok: true, value: v as FieldDisplayType } : fail(`${what}的 type 只能是 ${DISPLAY_TYPES.join(' / ')}`)
}
/** 链接只认 https：不渲染 javascript: / data: / http: */
export const isHttpsUrl = (u: string): boolean => { try { const p = new URL(u); return p.protocol === 'https:' && !p.username && !p.password } catch { return false } }
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/
export const PLUGIN_ID_RE = /^eas:[a-z0-9][a-z0-9-]{0,39}$/
const KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,31}$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const arr = (v: unknown, min: number, max: number, what: string): Checked<unknown[]> => {
  if (!Array.isArray(v)) return fail(`${what}必须是数组`)
  if (v.length < min || v.length > max) return fail(`${what}要 ${min}–${max} 项（现在 ${v.length}）`)
  return { ok: true, value: v }
}

// ── 入参校验与归一化 ─────────────────────────────────────────────────────────
export function validateCardInput(tool: string, args: unknown): Checked<CardSpec> {
  const kind = cardKindOfTool(tool)
  if (!kind) return fail(`未知的卡片工具：${tool}`)
  if (!isObj(args)) return fail('参数必须是对象')
  let size = 0
  try { size = JSON.stringify(args).length } catch { return fail('参数无法序列化') }
  if (size > CARD_LIMITS.bytes) return fail(`整张卡超过 ${CARD_LIMITS.bytes / 1024} KB（现在约 ${(size / 1024).toFixed(1)} KB），请精简字段`)
  const title = str(args.title, CARD_LIMITS.title, 'title', { required: true }); if (!title.ok) return title
  const summary = str(args.summary, CARD_LIMITS.summary, 'summary'); if (!summary.ok) return summary
  let tone: CardTone = 'normal'
  if (args.tone !== undefined) {
    if (typeof args.tone !== 'string' || !['normal', 'success', 'warn', 'danger'].includes(args.tone)) return fail('tone 只能是 normal / success / warn / danger')
    tone = args.tone as CardTone
  }
  const files = cardFiles(args.files); if (!files.ok) return files
  const head = { title: title.value as string, ...(summary.value ? { summary: summary.value } : {}), tone, ...(files.value ? { files: files.value } : {}) }
  switch (kind) {
    case 'info': { const b = infoBody(args); return b.ok ? { ok: true, value: { kind, ...head, body: b.value } } : b }
    case 'list': { const b = listBody(args); return b.ok ? { ok: true, value: { kind, ...head, body: b.value } } : b }
    case 'choose': { const b = chooseBody(args); return b.ok ? { ok: true, value: { kind, ...head, body: b.value } } : b }
    case 'confirm': { const b = confirmBody(args); return b.ok ? { ok: true, value: { kind, ...head, body: b.value } } : b }
    case 'form': { const b = formBody(args); return b.ok ? { ok: true, value: { kind, ...head, body: b.value } } : b }
    case 'slider': { const b = sliderBody(args); return b.ok ? { ok: true, value: { kind, ...head, body: b.value } } : b }
    case 'team': { const b = teamBody(args); return b.ok ? { ok: true, value: { kind, ...head, body: b.value } } : b }
  }
}

/** `files`：要用户先看了才好回答的本机文件（图片 / HTML 报告 / 文档）。只管形状——是不是真有这个文件、在不在敏感位置，主进程摆卡前再核（main/cardFiles.ts）。
 *  空数组当没给；同一个路径只留一个；链接（http / file 等）不收：这里只放本机文件。
 *  **AI 侧的工具 schema 只写路径字符串**（mcp/workbench-tools.json，六个工具都带这一段，每个工具的说明都要占 AI 的上下文，所以压到最短，没有 label）；
 *  协议仍收 `{ path, label? }`（label = 按钮上的字，不给用文件名），给以后要自定义按钮文字的程序化调用方留着 */
function cardFiles(v: unknown): Checked<CardFile[] | undefined> {
  if (v === undefined || v === null) return { ok: true, value: undefined }
  if (!Array.isArray(v)) return fail('files 必须是数组 [{path, label?}]')
  if (v.length === 0) return { ok: true, value: undefined }
  if (v.length > CARD_LIMITS.files) return fail(`files 最多 ${CARD_LIMITS.files} 个（现在 ${v.length}）`)
  const out: CardFile[] = []
  const seen = new Set<string>()
  for (const [i, x] of v.entries()) {
    const o = typeof x === 'string' ? { path: x } : x
    if (!isObj(o)) return fail(`files[${i}] 必须是对象 {path, label?}`)
    const p = str(o.path, CARD_LIMITS.filePath, `files[${i}].path`, { required: true }); if (!p.ok) return p
    const path = p.value as string
    if (/[\u0000-\u001f\u007f]/.test(path)) return fail(`files[${i}].path 含控制字符`)
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return fail(`files[${i}].path 只收本机文件路径，不收链接`)
    const label = str(o.label, CARD_LIMITS.label, `files[${i}].label`); if (!label.ok) return label
    if (seen.has(path)) continue
    seen.add(path)
    out.push({ path, ...(label.value ? { label: label.value } : {}) })
  }
  return { ok: true, value: out }
}

/** 协作建议卡：目标一句、1–6 位专家（角色名同 team_spawn 的 kebab-case）、可选每人一句为什么和想用的 CLI */
function teamBody(a: Record<string, unknown>): Checked<TeamBody> {
  const goal = str(a.goal, 200, 'goal', { required: true }); if (!goal.ok) return goal
  const list = arr(a.agents, 1, 6, 'agents'); if (!list.ok) return list
  const agents: TeamBody['agents'] = []
  const seen = new Set<string>()
  for (const [i, x] of list.value.entries()) {
    if (!isObj(x)) return fail(`agents[${i}] 必须是对象`)
    const role = str(x.role, 24, `agents[${i}].role`, { required: true }); if (!role.ok) return role
    if (!/^[a-z][a-z0-9-]*$/.test(role.value as string)) return fail(`agents[${i}].role 只能用小写字母、数字、连字符，字母开头`)
    if (seen.has(role.value as string)) return fail(`agents[${i}].role 重复了`)
    seen.add(role.value as string)
    const why = str(x.why, 60, `agents[${i}].why`); if (!why.ok) return why
    // 只认无人值守名单（P2b 任务 9，同 team_spawn）；mcp/workbench-tools.json 里 card_team 的 cli 枚举也由它生成
    if (x.cli !== undefined && !(UNATTENDED_AGENT_IDS as readonly unknown[]).includes(x.cli)) return fail(`agents[${i}].cli 只能是 ${UNATTENDED_AGENT_IDS.join(' / ')}`)
    agents.push({ role: role.value as string, ...(why.value ? { why: why.value as string } : {}), ...(x.cli ? { cli: x.cli as BuiltinAgentId } : {}) })
  }
  if (a.estimateTokens !== undefined && !(isNum(a.estimateTokens) && a.estimateTokens > 0)) return fail('estimateTokens 必须是正数')
  return { ok: true, value: { goal: goal.value as string, agents, ...(isNum(a.estimateTokens) && a.estimateTokens > 0 ? { estimateTokens: a.estimateTokens } : {}) } }
}

function infoBody(a: Record<string, unknown>): Checked<InfoBody> {
  const list = arr(a.fields, 1, CARD_LIMITS.fields, 'fields'); if (!list.ok) return list
  const fields: InfoBody['fields'] = []
  for (const [i, f] of list.value.entries()) {
    if (!isObj(f)) return fail(`fields[${i}] 必须是对象`)
    const label = str(f.label, CARD_LIMITS.label, `fields[${i}].label`, { required: true }); if (!label.ok) return label
    const value = scalar(f.value, CARD_LIMITS.value, `fields[${i}].value`); if (!value.ok) return value
    const type = dispType(f.type, `fields[${i}]`); if (!type.ok) return type
    if (type.value === 'link' && !(typeof value.value === 'string' && isHttpsUrl(value.value))) return fail(`fields[${i}] 是 link 类型，value 必须是 https 链接`)
    fields.push({ label: label.value as string, value: value.value, ...(type.value ? { type: type.value } : {}) })
  }
  let footer: InfoBody['footer']
  if (a.footer !== undefined) {
    if (!isObj(a.footer)) return fail('footer 必须是对象 {text, url?}')
    const text = str(a.footer.text, CARD_LIMITS.footer, 'footer.text', { required: true }); if (!text.ok) return text
    const url = a.footer.url
    if (url !== undefined && !(typeof url === 'string' && isHttpsUrl(url))) return fail('footer.url 必须是 https 链接')
    footer = { text: text.value as string, ...(typeof url === 'string' ? { url } : {}) }
  }
  return { ok: true, value: { fields, ...(footer ? { footer } : {}) } }
}

function listBody(a: Record<string, unknown>): Checked<ListBody> {
  const cols = arr(a.columns, 1, CARD_LIMITS.columns, 'columns'); if (!cols.ok) return cols
  const columns: ListBody['columns'] = []
  const keys = new Set<string>()
  for (const [i, c] of cols.value.entries()) {
    if (!isObj(c)) return fail(`columns[${i}] 必须是对象`)
    if (typeof c.key !== 'string' || !KEY_RE.test(c.key)) return fail(`columns[${i}].key 要以字母开头、只含字母数字下划线、≤32 位`)
    if (keys.has(c.key)) return fail(`columns[${i}].key「${c.key}」重复`)
    keys.add(c.key)
    const label = str(c.label, CARD_LIMITS.label, `columns[${i}].label`, { required: true }); if (!label.ok) return label
    const type = dispType(c.type, `columns[${i}]`); if (!type.ok) return type
    columns.push({ key: c.key, label: label.value as string, ...(type.value ? { type: type.value } : {}) })
  }
  const rs = arr(a.rows, 0, CARD_LIMITS.rows, 'rows'); if (!rs.ok) return rs
  const rows: ListBody['rows'] = []
  for (const [i, r] of rs.value.entries()) {
    if (!isObj(r)) return fail(`rows[${i}] 必须是对象（键是 columns 的 key）`)
    const row: Record<string, Scalar> = {}
    for (const c of columns) {
      if (r[c.key] === undefined || r[c.key] === null) { row[c.key] = ''; continue }
      const v = scalar(r[c.key], CARD_LIMITS.cell, `rows[${i}].${c.key}`); if (!v.ok) return v
      if (c.type === 'link' && !(typeof v.value === 'string' && isHttpsUrl(v.value))) return fail(`rows[${i}].${c.key} 是 link 列，值必须是 https 链接`)
      row[c.key] = v.value
    }
    rows.push(row)
  }
  if (a.total !== undefined && !(isNum(a.total) && a.total >= rows.length && Number.isInteger(a.total))) return fail('total 必须是不小于 rows 条数的整数')
  return { ok: true, value: { columns, rows, ...(isNum(a.total) ? { total: a.total } : {}) } }
}

function chooseBody(a: Record<string, unknown>): Checked<ChooseBody> {
  const os = arr(a.options, CARD_LIMITS.options[0], CARD_LIMITS.options[1], 'options'); if (!os.ok) return os
  const options: ChooseBody['options'] = []
  const ids = new Set<string>()
  for (const [i, o] of os.value.entries()) {
    if (!isObj(o)) return fail(`options[${i}] 必须是对象`)
    if (typeof o.id !== 'string' || !ID_RE.test(o.id)) return fail(`options[${i}].id 只能是字母数字下划线连字符、≤40 位`)
    if (ids.has(o.id)) return fail(`options[${i}].id「${o.id}」重复`)
    ids.add(o.id)
    const label = str(o.label, CARD_LIMITS.label, `options[${i}].label`, { required: true }); if (!label.ok) return label
    const desc = str(o.desc, CARD_LIMITS.desc, `options[${i}].desc`); if (!desc.ok) return desc
    if (o.attachPluginId !== undefined && (typeof o.attachPluginId !== 'string' || !PLUGIN_ID_RE.test(o.attachPluginId))) return fail(`options[${i}].attachPluginId 必须形如 eas:插件名`)
    options.push({ id: o.id, label: label.value as string, ...(desc.value ? { desc: desc.value } : {}), ...(o.recommended === true ? { recommended: true } : {}), ...(typeof o.attachPluginId === 'string' ? { attachPluginId: o.attachPluginId } : {}) })
  }
  const multi = a.multi === true
  const attachIds = options.map((o) => o.attachPluginId).filter((x): x is string => !!x)
  if (new Set(attachIds).size !== attachIds.length) return fail('同一个插件不能出现在两个选项里') // i18n-allow: 工具返回给 AI 的话
  let min = multi ? 1 : 1, max = multi ? options.length : 1
  if (multi) {
    if (a.min !== undefined) { if (!Number.isInteger(a.min) || (a.min as number) < 0 || (a.min as number) > options.length) return fail('min 必须是 0 到选项数之间的整数'); min = a.min as number }
    if (a.max !== undefined) { if (!Number.isInteger(a.max) || (a.max as number) < 1 || (a.max as number) > options.length) return fail('max 必须是 1 到选项数之间的整数'); max = a.max as number }
    if (min > max) return fail('min 不能大于 max')
  } else if (a.min !== undefined || a.max !== undefined) return fail('min / max 只在 multi:true 时有意义')
  return { ok: true, value: { options, multi, min, max, allowOther: a.allowOther === true } }
}

function confirmBody(a: Record<string, unknown>): Checked<ConfirmBody> {
  const fs = arr(a.facts, 1, CARD_LIMITS.facts, 'facts'); if (!fs.ok) return fs
  const facts: ConfirmBody['facts'] = []
  for (const [i, f] of fs.value.entries()) {
    if (!isObj(f)) return fail(`facts[${i}] 必须是对象 {label, value}`)
    const label = str(f.label, CARD_LIMITS.label, `facts[${i}].label`, { required: true }); if (!label.ok) return label
    const value = scalar(f.value, CARD_LIMITS.value, `facts[${i}].value`); if (!value.ok) return value
    facts.push({ label: label.value as string, value: value.value })
  }
  const cl = str(a.confirmLabel, CARD_LIMITS.button, 'confirmLabel'); if (!cl.ok) return cl
  const xl = str(a.cancelLabel, CARD_LIMITS.button, 'cancelLabel'); if (!xl.ok) return xl
  if (a.risk !== undefined && a.risk !== 'normal' && a.risk !== 'danger') return fail('risk 只能是 normal / danger')
  let pay: PayInfo | undefined
  if (a.pay !== undefined) {
    if (!isObj(a.pay)) return fail('pay 必须是对象 {amount, unit, item}')
    const amount = a.pay.amount
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 1e9) return fail('pay.amount 必须是正数')
    const unit = str(a.pay.unit, 8, 'pay.unit', { required: true }); if (!unit.ok) return unit
    const item = str(a.pay.item, 80, 'pay.item', { required: true }); if (!item.ok) return item
    pay = { amount, unit: unit.value as string, item: item.value as string }
  }
  return { ok: true, value: { facts, ...(cl.value ? { confirmLabel: cl.value } : {}), ...(xl.value ? { cancelLabel: xl.value } : {}), risk: a.risk === 'danger' ? 'danger' : 'normal', ...(pay ? { pay } : {}) } }
}

const FORM_TYPES: readonly string[] = ['text', 'number', 'range', 'select', 'bool', 'date']
function formBody(a: Record<string, unknown>): Checked<FormBody> {
  const fs = arr(a.fields, 1, CARD_LIMITS.formFields, 'fields'); if (!fs.ok) return fs
  const fields: FormField[] = []
  const keys = new Set<string>()
  for (const [i, f] of fs.value.entries()) {
    const w = `fields[${i}]`
    if (!isObj(f)) return fail(`${w} 必须是对象`)
    if (typeof f.key !== 'string' || !KEY_RE.test(f.key)) return fail(`${w}.key 要以字母开头、只含字母数字下划线、≤32 位`)
    if (keys.has(f.key)) return fail(`${w}.key「${f.key}」重复`)
    keys.add(f.key)
    const label = str(f.label, CARD_LIMITS.label, `${w}.label`, { required: true }); if (!label.ok) return label
    if (typeof f.type !== 'string' || !FORM_TYPES.includes(f.type)) return fail(`${w}.type 只能是 ${FORM_TYPES.join(' / ')}`)
    const field: FormField = { key: f.key, label: label.value as string, type: f.type as FormFieldType, required: f.required === true }
    if (f.type === 'text') {
      const ml = f.maxLength === undefined ? CARD_LIMITS.text : f.maxLength
      if (!Number.isInteger(ml) || (ml as number) < 1 || (ml as number) > CARD_LIMITS.text) return fail(`${w}.maxLength 要 1–${CARD_LIMITS.text} 的整数`)
      field.maxLength = ml as number
      const ph = str(f.placeholder, CARD_LIMITS.label, `${w}.placeholder`); if (!ph.ok) return ph
      if (ph.value) field.placeholder = ph.value
      if (f.multiline === true) field.multiline = true
      if (f.default !== undefined) { const d = str(f.default, field.maxLength, `${w}.default`); if (!d.ok) return d; if (d.value) field.default = d.value }
    } else if (f.type === 'number' || f.type === 'range') {
      const b = bounds(f, w, f.type === 'range'); if (!b.ok) return b
      Object.assign(field, b.value)
      if (f.control !== undefined) {
        if (f.control !== 'slider' && f.control !== 'input') return fail(`${w}.control 只能是 slider / input`)
        if (f.type === 'range' && f.control === 'input') return fail(`${w} 是 range，只能用滑块`)
        if (f.control === 'slider' && f.type === 'number' && (!isNum(f.min) || !isNum(f.max))) return fail(`${w} 要用滑块必须同时给 min 和 max`)
        field.control = f.control
      }
    } else if (f.type === 'select') {
      const os = arr(f.options, 2, CARD_LIMITS.selectOptions, `${w}.options`); if (!os.ok) return os
      const options: { id: string; label: string }[] = []
      const ids = new Set<string>()
      for (const [j, o] of os.value.entries()) {
        if (!isObj(o) || typeof o.id !== 'string' || !ID_RE.test(o.id)) return fail(`${w}.options[${j}].id 只能是字母数字下划线连字符、≤40 位`)
        if (ids.has(o.id)) return fail(`${w}.options[${j}].id「${o.id}」重复`)
        ids.add(o.id)
        const ol = str(o.label, CARD_LIMITS.label, `${w}.options[${j}].label`, { required: true }); if (!ol.ok) return ol
        options.push({ id: o.id, label: ol.value as string })
      }
      field.options = options
      if (f.default !== undefined) { if (typeof f.default !== 'string' || !ids.has(f.default)) return fail(`${w}.default 必须是某个选项的 id`); field.default = f.default }
    } else if (f.type === 'bool') {
      if (f.default !== undefined) { if (typeof f.default !== 'boolean') return fail(`${w}.default 必须是布尔`); field.default = f.default }
    } else if (f.type === 'date') {
      for (const k of ['min', 'max'] as const) if (f[k] !== undefined) { if (typeof f[k] !== 'string' || !DATE_RE.test(f[k] as string)) return fail(`${w}.${k} 必须是 YYYY-MM-DD`) }
      if (f.default !== undefined) { if (typeof f.default !== 'string' || !DATE_RE.test(f.default)) return fail(`${w}.default 必须是 YYYY-MM-DD`); field.default = f.default }
    }
    fields.push(field)
  }
  return { ok: true, value: { fields } }
}

/** number / range 的范围参数。range 必须 min / max / step 都给；number 可只给一部分（缺 min 或 max 就是普通数字输入） */
function bounds(f: Record<string, unknown>, w: string, strict: boolean): Checked<Pick<FormField, 'min' | 'max' | 'step' | 'unit' | 'default'>> {
  const out: Pick<FormField, 'min' | 'max' | 'step' | 'unit' | 'default'> = {}
  for (const k of ['min', 'max', 'step'] as const) {
    if (f[k] === undefined) { if (strict) return fail(`${w}（range）必须给 ${k}`); continue }
    if (!isNum(f[k])) return fail(`${w}.${k} 必须是数字`)
    out[k] = f[k] as number
  }
  if (out.step !== undefined && out.step <= 0) return fail(`${w}.step 必须大于 0`)
  if (out.min !== undefined && out.max !== undefined) {
    if (out.min >= out.max) return fail(`${w}.min 必须小于 max`)
    if (out.step !== undefined && (out.max - out.min) / out.step > CARD_LIMITS.steps) return fail(`${w} 档位太多（超过 ${CARD_LIMITS.steps}），请调大 step`)
  }
  const unit = str(f.unit, CARD_LIMITS.unit, `${w}.unit`); if (!unit.ok) return unit
  if (unit.value) out.unit = unit.value
  if (f.default !== undefined) {
    if (strict) {
      const d = f.default
      if (!(Array.isArray(d) && d.length === 2 && isNum(d[0]) && isNum(d[1]) && d[0] <= d[1])) return fail(`${w}.default（range）必须是 [下限, 上限]`)
      if (out.min !== undefined && out.max !== undefined && (d[0] < out.min || d[1] > out.max)) return fail(`${w}.default 超出 min–max`)
      out.default = [d[0], d[1]]
    } else {
      if (!isNum(f.default)) return fail(`${w}.default 必须是数字`)
      if (out.min !== undefined && f.default < out.min) return fail(`${w}.default 小于 min`)
      if (out.max !== undefined && f.default > out.max) return fail(`${w}.default 大于 max`)
      out.default = f.default
    }
  }
  return { ok: true, value: out }
}

function sliderBody(a: Record<string, unknown>): Checked<SliderBody> {
  const mode = a.mode === undefined ? 'value' : a.mode
  if (mode !== 'value' && mode !== 'range') return fail('mode 只能是 value / range')
  for (const k of ['min', 'max', 'step'] as const) if (!isNum(a[k])) return fail(`${k} 必须是数字（滑块必须给 min / max / step）`)
  const min = a.min as number, max = a.max as number, step = a.step as number
  if (min >= max) return fail('min 必须小于 max')
  if (step <= 0) return fail('step 必须大于 0')
  if ((max - min) / step > CARD_LIMITS.steps) return fail(`档位太多（超过 ${CARD_LIMITS.steps}），请调大 step`)
  let def: number | [number, number]
  if (mode === 'range') {
    const d = a.default === undefined ? [min, max] : a.default
    if (!(Array.isArray(d) && d.length === 2 && isNum(d[0]) && isNum(d[1]) && d[0] <= d[1])) return fail('default（range）必须是 [下限, 上限]')
    if (d[0] < min || d[1] > max) return fail('default 超出 min–max')
    def = [d[0], d[1]]
  } else {
    const d = a.default === undefined ? min : a.default
    if (!isNum(d)) return fail('default 必须是数字')
    if (d < min || d > max) return fail('default 超出 min–max')
    def = d
  }
  const unit = str(a.unit, CARD_LIMITS.unit, 'unit'); if (!unit.ok) return unit
  const remainLabel = str(a.remainLabel, CARD_LIMITS.button, 'remainLabel'); if (!remainLabel.ok) return remainLabel
  let quick: number[] = []
  if (a.quick !== undefined) {
    const q = arr(a.quick, 0, CARD_LIMITS.quick, 'quick'); if (!q.ok) return q
    if (!q.value.every((n) => isNum(n) && n >= min && n <= max)) return fail('quick 里每个值都必须在 min–max 之间')
    quick = q.value as number[]
  }
  return { ok: true, value: { mode, min, max, step, default: def, ...(unit.value ? { unit: unit.value } : {}), quick, ...(remainLabel.value ? { remainLabel: remainLabel.value } : {}) } }
}

// ── 回应校验 ─────────────────────────────────────────────────────────────────
/** 把值吸附到 step 档位（相对 min），夹在 [min, max] 内 */
export function snapToStep(v: number, min: number, max: number, step: number): number {
  const n = Math.round((v - min) / step) * step + min
  const decimals = (String(step).split('.')[1] ?? '').length
  return Math.max(min, Math.min(max, Number(n.toFixed(Math.min(decimals + 2, 8)))))
}
/** 滑块控件 or 数字输入：number 字段 min / max 都给且档位 ≤ 200 → 滑块（control 显式指定则听它的） */
export function numberUsesSlider(f: Pick<FormField, 'type' | 'min' | 'max' | 'step' | 'control'>): boolean {
  if (f.type === 'range') return true
  if (f.control) return f.control === 'slider'
  if (f.min === undefined || f.max === undefined) return false
  const step = f.step ?? 1
  return (f.max - f.min) / step <= 200
}

export function validateAnswer(card: Pick<CardSpec, 'kind' | 'body'>, answer: unknown): Checked<CardAnswer> {
  if (!isObj(answer)) return fail('回应必须是对象')
  switch (card.kind) {
    case 'choose': {
      const b = card.body as ChooseBody
      if (!Array.isArray(answer.ids) || !answer.ids.every((x) => typeof x === 'string')) return fail('ids 必须是字符串数组')
      const ids = [...new Set(answer.ids as string[])]
      const valid = new Set(b.options.map((o) => o.id))
      if (ids.some((x) => !valid.has(x))) return fail('ids 里有不存在的选项')
      let other: string | undefined
      if (answer.other !== undefined) {
        if (!b.allowOther) return fail('这张卡不允许「其他」')
        const o = str(answer.other, CARD_LIMITS.other, 'other'); if (!o.ok) return o
        other = o.value
      }
      const n = ids.length + (other ? 1 : 0)
      if (n < b.min || n > b.max) return fail(b.multi ? `要选 ${b.min}–${b.max} 项` : '要选 1 项')
      return { ok: true, value: { ids, ...(other ? { other } : {}) } }
    }
    case 'confirm': {
      if (typeof answer.accepted !== 'boolean') return fail('accepted 必须是布尔')
      const note = str(answer.note, CARD_LIMITS.note, 'note'); if (!note.ok) return note
      // 花钱卡：同意时必须带授权时长（5 / 30 / 120 分钟），这个值只由界面在口令校验通过后填
      const pay = (card.body as ConfirmBody).pay
      if (pay && answer.accepted && ![5, 30, 120].includes(answer.grantMinutes as number)) return fail('花钱确认缺少授权时长')
      return { ok: true, value: { accepted: answer.accepted, ...(note.value ? { note: note.value } : {}), ...(pay && answer.accepted ? { grantMinutes: answer.grantMinutes as number } : {}) } }
    }
    case 'slider': {
      const b = card.body as SliderBody
      if (b.mode === 'range') {
        const r = answer.range
        if (!(Array.isArray(r) && r.length === 2 && isNum(r[0]) && isNum(r[1]))) return fail('range 必须是 [下限, 上限]')
        const lo = snapToStep(Math.min(r[0], r[1]), b.min, b.max, b.step), hi = snapToStep(Math.max(r[0], r[1]), b.min, b.max, b.step)
        return { ok: true, value: { range: [lo, hi] } }
      }
      if (!isNum(answer.value)) return fail('value 必须是数字')
      return { ok: true, value: { value: snapToStep(answer.value, b.min, b.max, b.step) } }
    }
    case 'form': {
      const b = card.body as FormBody
      if (!isObj(answer.values)) return fail('values 必须是对象')
      const out: Record<string, Scalar | [number, number]> = {}
      for (const f of b.fields) {
        const v = (answer.values as Record<string, unknown>)[f.key]
        const empty = v === undefined || v === null || v === ''
        if (empty) { if (f.required && f.type !== 'bool') return fail(`「${f.label}」必填`); continue }
        switch (f.type) {
          case 'text': { const t = str(v, f.maxLength ?? CARD_LIMITS.text, f.label); if (!t.ok) return t; if (t.value) out[f.key] = t.value; else if (f.required) return fail(`「${f.label}」必填`); break }
          case 'number': {
            if (!isNum(v)) return fail(`「${f.label}」必须是数字`)
            out[f.key] = f.min !== undefined && f.max !== undefined ? snapToStep(v, f.min, f.max, f.step ?? 1) : v
            break
          }
          case 'range': {
            if (!(Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]))) return fail(`「${f.label}」必须是 [下限, 上限]`)
            const min = f.min as number, max = f.max as number, step = f.step as number
            out[f.key] = [snapToStep(Math.min(v[0], v[1]), min, max, step), snapToStep(Math.max(v[0], v[1]), min, max, step)]
            break
          }
          case 'select': if (typeof v !== 'string' || !(f.options ?? []).some((o) => o.id === v)) return fail(`「${f.label}」不是有效选项`); out[f.key] = v; break
          case 'bool': if (typeof v !== 'boolean') return fail(`「${f.label}」必须是布尔`); out[f.key] = v; break
          case 'date': if (typeof v !== 'string' || !DATE_RE.test(v)) return fail(`「${f.label}」必须是 YYYY-MM-DD`); out[f.key] = v; break
        }
      }
      return { ok: true, value: { values: out } }
    }
    case 'team': {
      if (answer.action !== 'start' && answer.action !== 'self') return fail('action 只能是 start / self')
      return { ok: true, value: { action: answer.action } }
    }
    default: return fail('这种卡不接受回应')
  }
}

// ── 回应信封与用户消息 ───────────────────────────────────────────────────────
export interface CardEnvelope { v: 1; cardId: string; tool: string; status: 'answered' | 'cancelled'; answer?: CardAnswer; at: string }
const MARKER_RE = /(?:\r?\n)?【卡片回应 #([A-Za-z0-9_-]+) · (card_[a-z]+) · (answered|cancelled)】(.*)$/s

/** 发给 AI 的用户消息：人话在前，末尾一行机读标记。AI 读人话就够；插件与宿主读标记。 */
export function cardReplyText(card: Pick<ChatCard, 'id' | 'kind'>, status: 'answered' | 'cancelled', answer: CardAnswer | undefined, human: string): string {
  // 人话里若带着「【卡片回应」字样（用户在文本框 / 备注里输入的、或插件选项的 label），换成不会被机读的方括号，免得被当成标记
  const safe = human.replaceAll('【卡片回应', '〖卡片回应')
  return `${safe}\n【卡片回应 #${card.id} · ${CARD_TOOL_PREFIX}${card.kind} · ${status}】${JSON.stringify(status === 'answered' ? answer ?? {} : {})}`
}
/** 真标记永远是消息的最后一行：只认最后一处，用户在文本框 / 备注里输入的假标记（或选项 label 里的）不被当真，也不会把后面的真标记吃掉 */
function lastMarker(text: string): RegExpExecArray | null {
  const i = text.lastIndexOf('【卡片回应 #')
  if (i < 0) return null
  const start = i > 0 && text[i - 1] === '\n' ? (i > 1 && text[i - 2] === '\r' ? i - 2 : i - 1) : i
  const m = MARKER_RE.exec(text.slice(start))
  if (!m) return null
  const shifted = m as RegExpExecArray
  shifted.index += start
  return shifted
}
export function parseCardReply(text: string): { human: string; cardId: string; tool: string; status: 'answered' | 'cancelled'; answer: unknown } | null {
  const m = lastMarker(text)
  if (!m) return null
  let answer: unknown = {}
  try { answer = JSON.parse(m[4]) } catch { /* 标记损坏：当没有回应内容 */ }
  return { human: text.slice(0, m.index), cardId: m[1], tool: m[2], status: m[3] as 'answered' | 'cancelled', answer }
}
/** 界面上显示用户消息时去掉机读标记（标记是给 AI / 宿主的，不该露给人看） */
export function stripCardMarker(text: string): string {
  const m = lastMarker(text)
  return m ? text.slice(0, m.index) : text
}
/** 共用队列一行显示的文字（电脑工具栏 useMainQueue 与手机 chat 回包的 queue 共用一份，P1b）。回应那条带着上面的机读标记，按同一个解析剥掉；
 *  主进程只给前 120 字，人话长时标记会被截在半截、正则认不出——从最后一个换行起是标记开头的残片也切掉 */
const MARKER_HEAD = '【卡片回应 #' // i18n-allow: 机读标记（cardReplyText），不是界面文案
// 与 shared/assistantMention.ts 的 BLOCK_RE 同值（那边 import 了本文件，反过来会循环）；改一处要同步另一处，assistantMention.test.ts 钉着两处结果一致
const MENTION_BLOCK_RE = /\n*【宿主 · 用户点名的画布对话 · ([0-9a-f]{8})】[\s\S]*?【\/宿主 · \1】\s*$/ // i18n-allow: 机读标记的识别
export function queueRowText(row: { text: string; kind: string }): string {
  if (row.kind !== 'cardAnswer') return row.text.replace(MENTION_BLOCK_RE, '')
  const s = stripCardMarker(row.text)
  const nl = s.lastIndexOf('\n')
  const tail = nl < 0 ? '' : s.slice(nl + 1)
  return tail && (tail.startsWith(MARKER_HEAD) || MARKER_HEAD.startsWith(tail)) ? s.slice(0, nl) : s
}

/** 工具返回给 AI 的话 */
export function cardToolResult(card: Pick<ChatCard, 'id' | 'kind'>): Record<string, unknown> {
  return CARD_INTERACTIVE[card.kind]
    ? { cardId: card.id, shown: true, next: '卡片已摆在对话里等用户回应。宿主会在此结束本轮，等用户回应。不要再调用工具、不要替用户选；用户的回应会作为下一条消息到达（末尾带【卡片回应】标记）。' } // i18n-allow: 工具返回给 AI 的话
    : { cardId: card.id, shown: true }
}
