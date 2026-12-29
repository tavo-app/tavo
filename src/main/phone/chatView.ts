// 手机对话视图（2026-10-22，手机对话同源 P1a）：把主进程按会话的归约结果（agentChat/chatView.ts）和磁盘存档前缀拼起来，
// 整理成手机能直接画的样子。**两端不再各自判断**：工具调用怎么显示、哪些是插件执行、卡放在哪一轮、压缩 / 失败怎么说，都在这里算好。
// 纯函数，测试不碰会话表与磁盘。
//
// 主进程那份只留每个大字段的尾部（exec.detail / output 最后 16384 字符），所以 Edit / Write 这类大入参读到这里可能是被截断的、
// 不合法的 JSON（缺开头的 file_path）：改动行数与插件芯片都按「认不出就不给」处理，绝不让一条坏数据拖垮整页。
import { teamItemBody, teamItemHead, teamTone } from '../../shared/teamMessageWords.ts'
import type { TeamMessageView } from '../../shared/teamProtocol.ts'
import { memoryMarkOf } from '../../shared/memoryMarkOf.ts'
import { looksSensitive } from '../assistant/gate.ts'
import type { ExecItem, Turn } from '../../shared/chatReduce.ts'
import { execPluginId, type ToolOwner } from '../../shared/pluginTools.ts'
import { execArgs, layoutArgs, toolTitle } from '../../shared/pluginExecLayout.ts'
import { cardPlacement } from '../../shared/cardPlacement.ts'
import { fileChangesOf, totalsOf } from '../../shared/fileDiff.ts'
import { isCardTool, type ChatCard } from '../../shared/chatCard.ts'
import { splitUserText } from '../../shared/assistantMention.ts'
import { refKindOf, refPathOf, refPreview } from '../../shared/refBlock.ts'

/** 一轮最多下发几条引用（手机一个图标一条，再多没有意义，也防协议体膨胀） */
const REFS_MAX = 12
import { phoneCard, type PhoneCard } from './cards.ts'
import { chatImageName } from '../../shared/chatImages.ts'
import { fileImageIds, userImageId } from './userImages.ts'
import type { TurnOutput } from '../../shared/turnOutput.ts'
import { filesForRun, OUTPUT_CAP } from '../../shared/turnOutputOps.ts'
import { toolTally } from '../../shared/toolTally.ts'
import { execAction, execTool } from '../../shared/execAction.ts'
import { actWords, toolServer, wordsText } from '../../shared/execWords.ts'
import type { CardState } from '../agentChat/transcript.ts'

export const WINDOW_ASSISTANT = 40
export const WINDOW_USER = 60
const PLUGIN_CHIPS = 6
/** 一轮最多给几张图的缩略图（多的电脑上看） */
export const TURN_IMAGES = 8

export type ExecState = 'running' | 'ok' | 'failed'
export interface PhoneExec { id: string; kind: string; label: string; state: ExecState; add?: number; del?: number; detail: boolean }
export interface PhonePluginExec { id: string; pluginId: string; plugin: string; title: string; chips: string[]; state: ExecState }
export interface PhoneOutput { name: string; kind: string; nodeId?: string; frameId?: string; /** 原来就有、这次改过的（没有 = 新增的或放上画板的） */ changed?: true }
/** 摘要行（2026-10-26）：这一轮工具调用按种类计数（插件 / 卡片工具不算），失败另计；now = 此刻在跑那条的标签（按电脑界面语言写好）。
 *  两端只按自己的语言拼成一句，不各自数 */
export interface PhoneTally { cmd: number; read: number; edit: number; search: number; other: number; failed: number; now?: string }
/** 助理对话里一次记忆写入（memory_note / memory_forget）的标记：手机在这一轮末尾画「● 记住了 N 条」，点开能撤销。
 *  kind：saved（已生效，撤销 = asstForget{slug: ref}）/ pending 与 forget（等用户看一眼，撤销 = asstMemDecide drop {id: ref}）。像健康 / 财务的标题不下发（title 为空） */
export interface PhoneMark { kind: 'saved' | 'pending' | 'forget'; ref: string; title: string; type?: string; reason?: 'external' | 'sensitive' }
export interface PhoneRef { name: string; kind: 'path' | 'paste' | 'dict'; content: string; img?: number }
export interface PhoneTurn {
  id: string
  role: 'user' | 'assistant'
  text: string
  at: number
  images?: number
  /** 这几张各自的取图 id（userImages.ts，次序同 images；`GET /asset?session=&uimg=`）。只加字段，老客户端照旧只看张数 */
  uimgs?: string[]
  files?: string[]
  /** files 里是图的那几个的取图 id，次序同 files，不是图的给空串；一张图都没有就不给 */
  fimgs?: string[]
  /** 用户消息里被隐藏的「@ 引用展开段」逐条（只加字段，老客户端忽略）：内容已截成前 12 行；img = 它对应第几张图片附件（按路径对上，客户端据此去重、不再另画图标） */
  refs?: PhoneRef[]
  execs?: PhoneExec[]
  plugins?: PhonePluginExec[]
  cards?: PhoneCard[]
  outputs?: PhoneOutput[]
  /** 助理这一轮的记忆写入标记（记忆写入不进工具摘要；只加字段，老客户端忽略） */
  marks?: PhoneMark[]
  /** 助理这一轮建 / 改的提醒（定时任务 id；手机按它向 asstReminders 取名字与状态画提醒卡；只加字段，老客户端忽略） */
  reminders?: { id: string }[]
  tally?: PhoneTally
  /** AI 工具返回的图片（哈希名，chatImage 动作按它取；只给电脑存好的引用，不给内联像素与路径） */
  imgs?: string[]
  compact?: string
  failure?: { title: string; body: string }
  /** 团队消息卡（请求带 caps: ['team'] 才有） */
  team?: PhoneTeam
}
export interface PhoneTeam { up: boolean; tone: 'warn' | 'caution' | 'run'; items: { role: string; head: string; text: string; cause?: string; files?: string[] }[] }
export interface PluginInfoLite extends ToolOwner { displayName: string; toolTitles?: Record<string, string> }
export interface PhoneViewDeps {
  t: (key: string, params?: Record<string, string | number>) => string
  lang: 'zh' | 'en'
  plugins: readonly PluginInfoLite[]
  pendingCardId?: string
  /** 付费授权的到期时刻（spendAuth.status），没有有效授权就不给 */
  payGrantUntil?: number | null
  owner?: string
  cardStates?: ReadonlyMap<string, CardState>
  /** 会话目录：过程文件按相对它的位置认 */
  cwd?: string
  /** 最后一次回复还没结束：先只给放上画板的 */
  busy?: boolean
  /** 客户端说它会画团队消息 */
  team?: boolean
}
export interface Merged { turns: Turn[]; ids: string[] }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** 一条执行项补成能放心读的样子（读盘数据可能缺字段）：execId / label / detail 保证是字符串，state 只认三种、认不出当失败 */
function sanitizeExec(e: ExecItem, j: number): ExecItem {
  const { tool, ...rest } = e
  return {
    ...rest,
    ...(isObj(tool) && typeof tool.name === 'string' ? { tool } : {}),
    execId: typeof e.execId === 'string' ? e.execId : 'e' + j,
    label: typeof e.label === 'string' ? e.label : '',
    detail: typeof e.detail === 'string' ? e.detail : '',
    state: e.state === 'running' || e.state === 'ok' ? e.state : 'failed'
  }
}

/** 读盘数据（Task 7 把磁盘 JSON 直接当 Turn 喂进来）可能畸形：缺 execs 当 []、cards / outputs / images / files 不是数组当没有、
 *  数组里不是对象的条目与缺 path 的产出丢掉、text 不是字符串当 ''。本函数之后的代码可以放心读这些字段，不用各处再防。幂等。 */
function sanitizeTurn(t: Turn): Turn {
  const { cards, outputs, modified, created, images, files, ...rest } = t
  const paths = (v: unknown): { path: string }[] => (v as unknown[]).filter((o): o is { path: string } => isObj(o) && typeof o.path === 'string')
  return {
    ...rest,
    role: t.role === 'user' ? 'user' : 'assistant',
    text: typeof t.text === 'string' ? t.text : '',
    execs: Array.isArray(t.execs) ? t.execs.filter(isObj).map(sanitizeExec) : [],
    ...(Array.isArray(cards) ? { cards: cards.filter((c) => isObj(c) && typeof c.id === 'string' && typeof c.kind === 'string') } : {}),
    ...(Array.isArray(outputs) ? { outputs: paths(outputs) as TurnOutput[] } : {}),
    ...(Array.isArray(modified) ? { modified: paths(modified) as TurnOutput[] } : {}),
    ...(Array.isArray(created) ? { created: paths(created) as TurnOutput[] } : {}),
    ...(Array.isArray(images) ? { images: images.filter((x) => isObj(x)) } : {}),
    ...(Array.isArray(files) ? { files: files.filter((f) => isObj(f) && typeof f.name === 'string') } : {})
  }
}

const sanitizeAll = (turns: readonly Turn[] | null | undefined): Turn[] => (Array.isArray(turns) ? turns.filter((t): boolean => isObj(t)).map(sanitizeTurn) : [])

/** 读盘的轮次按电脑 history.ts 的 settleOnLoad 收尾：那段运行已经过去。畸形的条目先补成能读的样子（见 sanitizeTurn），不抛 */
export function settleDisk(turns: readonly Turn[]): Turn[] {
  return sanitizeAll(turns).map((t) => ({
    ...t,
    ...(t.cards?.length ? { cards: t.cards.map((c) => (c.status === 'pending' ? { ...c, status: 'expired' as const } : c)) } : {}),
    execs: t.execs.map((e) => (e.state === 'running' ? { ...e, state: 'failed' as const } : e))
  }))
}

/** 边界去重：磁盘最后一轮和主进程第一轮是不是同一轮。两个进程各用自己的序号给回答轮编号，所以判据要严——
 *  role 相同、文字前 200 字相同、第一条执行项 execId 相同（两边都没有执行项也算相同；同一个事件对象，execId 逐字节一样）、两边 seq 都有且相差不到 1 秒。
 *  只比文字会误吞真实的轮次：重启前没回答的「继续」+ 重启后又发的「继续」、两条都没文字的纯工具调用轮。 */
export const SAME_TURN_MS = 1000
function sameTurn(a: Turn, b: Turn): boolean {
  if (a.role !== b.role || a.text.slice(0, 200) !== b.text.slice(0, 200)) return false
  if (a.execs[0]?.execId !== b.execs[0]?.execId) return false
  return isNum(a.seq) && isNum(b.seq) && Math.abs(a.seq - b.seq) < SAME_TURN_MS
}

/** 磁盘存档在前（seq 早于主进程这份第一轮的）、主进程这份在后；边界上同一轮两边各一份时去掉磁盘那份。
 *  ids 保证唯一且确定：磁盘 'd<seq>'、主进程 'l<seq>'，撞号时按出现顺序给后来的加 '~2'、'~3'…（增量同步、iOS 列表都按 id 认轮次）
 *
 *  **切点是主进程这份第一条不是压缩分隔线的轮次**（2026-10-22 终审 F1）。压缩后主进程这份是 [分隔线, 留下的那一轮, …]，
 *  分隔线是压缩那一刻新编的号（≈ 此刻）；按它切，磁盘前缀会把这一段压缩前的轮次（含被留下的那一轮）整段带回来，同一轮出现两次。
 *  按留下的那一轮切：它之前的从存档来，分隔线只有主进程这一条、就在留下的那一轮前面（存档里渲染层存的那条分隔线编号更晚，切在外面；
 *  两边时钟差偶尔让它落进前缀时，边界去重去掉）。主进程这份只剩一条分隔线（压缩时它还是空的）就按分隔线切。
 *  与电脑界面仍有的差别（数据决定，见 03b「手机对话同源」）：电脑界面把压缩前的回答收起（存档里还在，手机照存档显示）；
 *  电脑的归约器里没有电脑打的提问，压缩时留的是上一条回答，于是电脑把上一问一答画在分隔线下面，手机画在主进程留下的那一轮前面 */
export function mergeTurns(disk: readonly Turn[] | null, live: readonly Turn[] | null): Merged {
  const L = sanitizeAll(live)
  const K = L.find((t) => !t.compact) ?? L[0]
  const cut = K && isNum(K.seq) ? K.seq : Infinity
  const D = settleDisk((Array.isArray(disk) ? disk : []).filter((t) => isObj(t) && (isNum(t.seq) ? t.seq : 0) < cut))
  if (D.length && K && sameTurn(D[D.length - 1], K)) D.pop()
  // 主进程这份以分隔线开头：存档里渲染层那条分隔线落进前缀末尾（只差不到 1 秒）时是同一次压缩，只留主进程那条
  if (D.length && L[0]?.compact && K !== L[0] && D[D.length - 1].compact && sameTurn(D[D.length - 1], L[0])) D.pop()
  const seen = new Map<string, number>()
  const uniq = (id: string): string => {
    const n = (seen.get(id) ?? 0) + 1
    seen.set(id, n)
    return n === 1 ? id : `${id}~${n}`
  }
  return {
    turns: [...D, ...L],
    ids: [...D.map((t, i) => uniq('d' + (isNum(t.seq) ? t.seq : i))), ...L.map((t, i) => uniq('l' + (isNum(t.seq) ? t.seq : 'x' + i)))]
  }
}

/** 窗口起点：从 end 往前，回答轮最多 40、用户轮最多 60（同电脑 history.ts 的 MAX_TURNS / MAX_USER_TURNS）。end 超出长度夹到 turns.length */
export function windowStart(turns: readonly Turn[], end: number): number {
  let a = 0, u = 0
  let i = isNum(end) ? Math.min(Math.max(Math.floor(end), 0), turns.length) : turns.length
  while (i > 0) {
    const t = turns[i - 1]
    if (t?.role === 'user') { if (u >= WINDOW_USER) break; u++ } else { if (a >= WINDOW_ASSISTANT) break; a++ }
    i--
  }
  return i
}

/** 压缩分隔线那句（同电脑 MessageList 的 CompactDivider：中文按万、英文按 K；拿不到 token 数就不写） */
export function compactText(c: NonNullable<Turn['compact']>, deps: Pick<PhoneViewDeps, 't' | 'lang'>): string {
  const k = (n: number): string => deps.lang === 'zh'
    ? (n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万' : String(n)) // i18n-allow: 中文万进位（同 MessageList CompactDivider）
    : n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'K' : String(n)
  const head = c.trigger === 'auto' ? deps.t('chat.ml.compactAuto') : c.trigger === 'manual' ? deps.t('chat.ml.compactManual') : deps.t('chat.ml.compactUnknown')
  const dropped = c.droppedTurns > 0 ? deps.t('chat.ml.compactDropped', { n: c.droppedTurns }) : ''
  const nums = c.preTokens > 0 && c.postTokens > 0 ? ` · ${k(c.preTokens)} → ${k(c.postTokens)} token` : ''
  return `${head}${dropped}${nums} ${deps.t('chat.ml.compactForgot')}`.trim()
}

const FAIL_KEYS: Record<string, [string, string]> = {
  'model-unsupported': ['chat.fail.modelTitle', 'chat.fail.modelBody'],
  'route-timeout': ['chat.fail.routeTitle', 'chat.fail.routeBody'],
  network: ['chat.fail.networkTitle', 'chat.fail.networkBody'],
  quota: ['chat.fail.quotaTitleNoName', 'chat.fail.quotaBody'],
  other: ['chat.fail.otherTitle', 'chat.fail.otherBody']
}

const basename = (p: string): string => p.split(/[\\/]/).pop() ?? p

/** 这条执行项改了多少行（编辑类看入参，终端命令看事后对比）。detail 被截断成不合法 JSON、或任何解析异常 → 不给行数，不抛 */
function diffTotals(e: ExecItem): { added: number; removed: number } | null {
  try {
    const changes = e.kind === 'edit' ? fileChangesOf(e.detail ?? '') : e.changes ? fileChangesOf(e.changes) : []
    return changes.length ? totalsOf(changes) : null
  } catch {
    return null
  }
}

/** 插件调用的参数芯片（最多 6 个）。密钥类字段只给「名字 ••••」，值一个字不带；参数认不出（含被截断的 JSON）→ 没有芯片，不抛 */
function pluginChips(e: ExecItem): string[] {
  try {
    return layoutArgs(execArgs(e.detail)).chips.slice(0, PLUGIN_CHIPS).map((c) => (c.secret ? (c.key ? c.key + ' ••••' : '••••') : c.key ? `${c.key} ${c.value}` : c.value))
  } catch {
    return []
  }
}

/** 这一轮 AI 返回的图（工具结果里的 + 这一轮单独返回的），只认电脑存好的哈希引用（chatImageName），去重，最多 TURN_IMAGES 张。
 *  内联像素（还没落盘的）不给——手机取图只能按哈希名向电脑要（chatAction.ts 的 findChatImage） */
export function turnImageNames(t: Turn): string[] {
  const out: string[] = []
  const add = (list: unknown): void => {
    if (!Array.isArray(list)) return
    for (const im of list) { const n = chatImageName(im); if (n && !out.includes(n) && out.length < TURN_IMAGES) out.push(n) }
  }
  for (const e of t.execs) add(e.images)
  add(t.returnedImages)
  return out
}

/** 只给文件名：产物的路径不下发 */
function phoneTeam(v: TeamMessageView, t: PhoneViewDeps['t']): PhoneTeam {
  const up = v.dir === 'up', items = Array.isArray(v.items) ? v.items : []
  return { up, tone: teamTone(items), items: items.map((it) => {
    const key = teamItemHead(it, up), files = (it.paths ?? []).map((p) => p.split(/[\\/]/).pop() ?? '').filter(Boolean)
    return { role: up ? it.role : '', head: key ? t(key) : '', text: teamItemBody(it, up), ...(it.type === 'fail' && it.cause ? { cause: t(`teamUi.msg.cause.${it.cause}`) } : {}), ...(files.length ? { files } : {}) }
  }) }
}

export function toPhoneTurns(m: Merged, from: number, to: number, deps: PhoneViewDeps): PhoneTurn[] {
  // 先整体补成能读的样子（Merged 不一定出自 mergeTurns；磁盘数据可能畸形），之后各处不用再逐字段防
  const turns = m.turns.map((t) => sanitizeTurn(isObj(t) ? t : { role: 'assistant', text: '', execs: [] }))
  const placed = cardPlacement<ChatCard, Turn>(turns)
  const out: PhoneTurn[] = []
  for (let i = Math.max(0, from); i < Math.min(to, turns.length); i++) {
    const t = turns[i]
    const base = { id: m.ids[i] ?? 'x' + i, role: t.role, at: isNum(t.seq) ? t.seq : 0 }
    if (t.role === 'user') {
      const { visible, refs } = splitUserText(t.text)
      const phoneRefs = (refs ?? []).slice(0, REFS_MAX).map((r): PhoneRef => {
        const p = refPathOf(r)
        const img = p ? (t.images ?? []).findIndex((im) => im?.path === p) : -1
        return { name: r.name, kind: refKindOf(r), content: refPreview(r.content), ...(img >= 0 ? { img } : {}) }
      })
      out.push({
        ...base, text: visible.trim(),
        ...(phoneRefs.length ? { refs: phoneRefs } : {}),
        ...(t.images?.length ? { images: t.images.length, uimgs: t.images.map((im) => (typeof im.path === 'string' && im.path ? userImageId(im.path) : '')) } : {}),
        ...(t.files?.length ? { files: t.files.map((f) => f.name) } : {}),
        ...(t.files && fileImageIds(t.files).some(Boolean) ? { fimgs: fileImageIds(t.files) } : {})
      })
      continue
    }
    // 团队消息（成员交付 / 求助、上级追加 / 退回）：认得的客户端才给，旧 App 与网页拿到只会是一条空白
    if (t.team) {
      if (deps.team) out.push({ ...base, text: '', team: phoneTeam(t.team, deps.t) })
      continue
    }
    const p: PhoneTurn = { ...base, text: t.text }
    if (t.compact) p.compact = compactText(t.compact, deps)
    if (t.failure) {
      const [tk, bk] = FAIL_KEYS[t.failure.cause] ?? FAIL_KEYS.other
      p.failure = { title: t.failure.cause === 'model-unsupported' && t.failure.model ? deps.t('chat.fail.modelTitle', { model: t.failure.model }) : t.failure.cause === 'model-unsupported' ? deps.t('chat.fail.modelTitleNoName') : deps.t(tk), body: deps.t(bk) }
    }
    const execs: PhoneExec[] = []
    const counted: typeof t.execs = []
    const plugins: PhonePluginExec[] = []
    const marks: PhoneMark[] = []
    const reminders: { id: string }[] = []
    for (const e of t.execs) {
      if (isCardTool(e.tool?.name)) continue
      // 助理建 / 改的提醒：变成提醒卡（同电脑 ScheduleCard 取 id 的办法）；只在助理会话里，且调用成功、取得到 id
      if (deps.owner === 'assistant' && e.state !== 'failed' && /(^|__)schedule_(create|update)$/.test(e.tool?.name ?? '')) {
        const m = /"id"\s*:\s*"([a-z0-9]{4,16})"/.exec(e.output ?? '')
        if (m) { if (reminders.length < 8 && !reminders.some((r) => r.id === m[1])) reminders.push({ id: m[1] }); continue }
      }
      // 助理的记忆写入：不进工具摘要，变成这一轮末尾的标记（同电脑的 memoryMarkOf）
      const mk = memoryMarkOf({ tool: e.tool, state: e.state, output: e.output, detail: e.detail })
      if (mk) {
        if (marks.length < 8) marks.push({ kind: mk.kind, ref: mk.ref, title: looksSensitive(mk.title) ? '' : mk.title.slice(0, 80), ...(mk.type ? { type: mk.type } : {}), ...(mk.reason ? { reason: mk.reason } : {}) })
        continue
      }
      const pid = execPluginId(e, deps.plugins)
      if (pid) {
        const info = deps.plugins.find((x) => x.id === pid)
        plugins.push({
          id: e.execId, pluginId: pid, plugin: info?.displayName ?? pid,
          title: toolTitle(e.tool?.name ?? e.label, info?.toolTitles),
          chips: pluginChips(e),
          state: e.state
        })
        continue
      }
      const tot = diffTotals(e)
      counted.push(e)
      execs.push({
        id: e.execId, kind: e.kind ?? 'generic',
        label: wordsText(actWords(execAction(e), deps.t, toolServer(execTool(e)))),
        state: e.state,
        ...(tot && tot.added ? { add: tot.added } : {}),
        ...(tot && tot.removed ? { del: tot.removed } : {}),
        detail: !!(e.detail || e.output)
      })
    }
    if (execs.length) {
      p.execs = execs
      // 计数与电脑对话的摘要行同一个函数（shared/toolTally.ts）
      // 手机端只分五类：测试、提交并进命令
      const { running, test, commit, ...counts } = toolTally(counted)
      const tally: PhoneTally = { ...counts, cmd: counts.cmd + test + commit }
      if (running >= 0) tally.now = execs[running].label
      p.tally = tally
    }
    if (plugins.length) p.plugins = plugins
    if (marks.length) p.marks = marks
    if (reminders.length) p.reminders = reminders
    const imgs = turnImageNames(t)
    if (imgs.length) p.imgs = imgs
    const cards = placed[i]
    if (cards?.length) {
      // 一张畸形的卡（读盘数据缺 body 之类）只丢它自己，不拖垮这一轮
      const shown = cards.flatMap((c) => {
        try {
          const s = deps.cardStates?.get(c.id)
          return [phoneCard(s ? { ...c, status: s.status, ...(s.answer ? { answer: s.answer } : {}) } : c, { pendingId: deps.pendingCardId, owner: deps.owner, payGrantUntil: deps.payGrantUntil })]
        } catch {
          return []
        }
      })
      if (shown.length) p.cards = shown
    }
// 这次回复新增 / 修改的文件，口径同电脑（filesForRun）：放上画板的留在它自己那一轮，其余挂在这次回复的最后一轮；代码与过程文件不下发
    const row = (o: TurnOutput): PhoneOutput => ({ name: (typeof o.title === 'string' && o.title) || basename(o.path), kind: typeof o.kind === 'string' ? o.kind : 'file', ...(o.nodeId ? { nodeId: o.nodeId } : {}), ...(o.frameId ? { frameId: o.frameId } : {}) })
    const run = filesForRun(turns, i, deps.cwd ?? '', !(deps.busy && i === turns.length - 1))
    const listed = [...(t.outputs ?? []).map(row), ...(run?.made ?? []).filter((o) => !turns.some((x) => x.outputs?.includes(o))).slice(0, OUTPUT_CAP).map(row), ...(run?.modified ?? []).slice(0, OUTPUT_CAP).map((o) => ({ ...row(o), changed: true as const }))]
    if (listed.length) p.outputs = listed
    if (!p.text && !p.marks && !p.reminders && !p.execs && !p.plugins && !p.cards && !p.outputs && !p.imgs && !p.compact && !p.failure) continue
    out.push(p)
  }
  return out
}
