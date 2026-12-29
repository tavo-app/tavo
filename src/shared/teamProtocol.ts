// 团队上下游协议（协作面板 P2，计划 T20）：一种信封、十种消息、一台任务状态机。
//
// 为什么要它：P1 时上下游之间只有三条通道 —— 一次性的派活简报、成员写的 findings.md、编排者单向的 team_send。
// 没有接单、进度、求助、验收这些回执，**也没有任何完成信号回到上级手里**（8 月实测：成员 07:38 写完结论，
// 编排者 07:51 被提醒才去看）。这里定的是通信的形状；投递在主进程（teamLedger / 收件箱），界面按它显示状态。
//
// 规则（方案页「上下游协议」一节）：
//   · 消息只在相邻两层之间走（task = 成员会话 id，parent = 它的上级会话 id）
//   · 下行：assign 派活（宿主写，不让模型手写）/ revise 追加 / cancel 取消 / accept 验收 / reject 退回
//   · 上行：ack 接单 / progress 进度 / ask 求助 / deliver 交付 / fail 失败
//   · 退回第 3 次 → escalated，上浮给用户；失败只标出来，不自动重试
//   · 账本 `.plans/messages.jsonl` 是状态的唯一来源：编排者上下文被压缩、app 重启后靠 replay 接着编排
//
// 纯函数、不引 electron/fs，node --test 直接跑。

import { cleanPath, quoted, unmark } from './taskQuote.ts'

export { stripMarkers } from './teamMarkers.ts'

export const TEAM_DOWN_TYPES = ['assign', 'revise', 'cancel', 'accept', 'reject'] as const
export const TEAM_UP_TYPES = ['ack', 'progress', 'ask', 'deliver', 'fail'] as const
export type TeamDownType = (typeof TEAM_DOWN_TYPES)[number]
export type TeamUpType = (typeof TEAM_UP_TYPES)[number]
export type TeamMsgType = TeamDownType | TeamUpType

/** 失败原因只有这五类 —— 界面按类给一句人话和一个按钮（缺权限 → 打开对话；超预算 → 追加预算…） */
export const TEAM_FAIL_CAUSES = ['permission', 'input', 'budget', 'external', 'impossible'] as const
export type TeamFailCause = (typeof TEAM_FAIL_CAUSES)[number]

export interface TeamPayloads {
  assign: { goal: string; task: string; batchId?: string; role?: string; accept?: string; output?: string; budgetUsd?: number }
  /** reopen：这份活已经验收过了，上级又要它接着改（teamTools.ts 在任务是 accepted 时自动带上，模型不用知道这个字段）。
   *  不带就是老规矩：结束了的活不收追加和退回 —— 旧账本重放出来的状态因此一字不变 */
  revise: { change: string; reopen?: true }
  cancel: { reason: string }
  accept: { note?: string }
  reject: { reason: string; reopen?: true }
  ack: { steps: string[] }
  progress: { step: number; total: number; note?: string }
  ask: { question: string; options?: string[] }
  /** proxy = 模型忘了发，宿主按落盘的 findings 代发的（不触发自动下游） */
  deliver: { summary: string; paths: string[]; selfCheck?: string; proxy?: boolean }
  fail: { cause: TeamFailCause; reason: string }
}

export interface TeamEnvelope<T extends TeamMsgType = TeamMsgType> {
  /** 去重键：同一个 id 重发不会执行两次 */
  id: string
  /** 任务 = 成员会话 id */
  task: string
  /** 任务的上级（成员的 parentId 会话） */
  parent: string
  from: string
  to: string
  type: T
  /** 同一任务内递增，宿主分配 */
  seq: number
  ts: number
  payload: TeamPayloads[T]
}

// ── 校验 ──────────────────────────────────────────────────────────────

/** 交付摘要最多三行、400 字：注入上级会话的是它，贴正文会把编排者的上下文撑爆（评审 · 成本） */
export const DELIVER_SUMMARY_MAX = 400
const TEXT_MAX = 2000

const str = (v: unknown, max = TEXT_MAX): string | undefined => {
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  return s && s.length <= max ? s : undefined
}
const strList = (v: unknown, maxItems: number, maxLen = 300): string[] | undefined => {
  if (!Array.isArray(v)) return undefined
  const out = v.map((x) => str(x, maxLen)).filter((x): x is string => !!x)
  return out.length && out.length <= maxItems ? out : undefined
}

/** 模型 / 渲染层送来的 payload → 能安全落账的形状。不对就给出原因（原因会回给模型，让它改了再发） */
export function parsePayload(type: TeamMsgType, raw: unknown): { ok: true; payload: TeamPayloads[TeamMsgType] } | { ok: false; error: string } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const bad = (error: string) => ({ ok: false as const, error })
  switch (type) {
    case 'assign': {
      const goal = str(o.goal), task = str(o.task)
      if (!goal || !task) return bad('assign 要有 goal 和 task')
      const accept = str(o.accept), output = str(o.output, 300)
      const budgetUsd = typeof o.budgetUsd === 'number' && o.budgetUsd > 0 && o.budgetUsd <= 1000 ? o.budgetUsd : undefined
      return { ok: true, payload: { goal, task, ...(str(o.batchId,100) && str(o.role,128) ? {batchId:str(o.batchId,100),role:str(o.role,128)} : {}), ...(accept ? { accept } : {}), ...(output ? { output } : {}), ...(budgetUsd ? { budgetUsd } : {}) } }
    }
    case 'revise': {
      const change = str(o.change)
      return change ? { ok: true, payload: { change, ...(o.reopen === true ? { reopen: true as const } : {}) } } : bad('revise 要写清改什么（change）')
    }
    case 'cancel': {
      const reason = str(o.reason, 300)
      return reason ? { ok: true, payload: { reason } } : bad('cancel 要写原因（reason）')
    }
    case 'accept': {
      const note = str(o.note, 300)
      return { ok: true, payload: note ? { note } : {} }
    }
    case 'reject': {
      const reason = str(o.reason)
      return reason ? { ok: true, payload: { reason, ...(o.reopen === true ? { reopen: true as const } : {}) } } : bad('退回要写理由（reason）：哪条验收标准没过、要怎么改')
    }
    case 'ack': {
      const steps = strList(o.steps, 8, 200)
      return steps ? { ok: true, payload: { steps } } : bad('接单要列出计划步骤（steps，1–8 条）')
    }
    case 'progress': {
      const step = Number(o.step), total = Number(o.total)
      if (!Number.isInteger(step) || !Number.isInteger(total) || total < 1 || total > 50 || step < 0 || step > total) return bad('进度要给整数 step / total（0 ≤ step ≤ total ≤ 50）')
      const note = str(o.note, 200)
      return { ok: true, payload: { step, total, ...(note ? { note } : {}) } }
    }
    case 'ask': {
      const question = str(o.question, 500)
      if (!question) return bad('求助要写清问题（question）')
      const options = o.options === undefined ? undefined : strList(o.options, 4, 120)
      if (o.options !== undefined && !options) return bad('options 给 2–4 个选项，或者不给')
      return { ok: true, payload: { question, ...(options ? { options } : {}) } }
    }
    case 'deliver': {
      const summary = str(o.summary, DELIVER_SUMMARY_MAX)
      if (!summary) return bad(`交付要有摘要（summary，≤${DELIVER_SUMMARY_MAX} 字、最多三行）`)
      if (summary.split('\n').filter((l) => l.trim()).length > 3) return bad('交付摘要最多三行；细节写在产物文件里')
      const paths = strList(o.paths, 10) ?? []
      const selfCheck = str(o.selfCheck, 600)
      return { ok: true, payload: { summary, paths, ...(selfCheck ? { selfCheck } : {}), ...(o.proxy === true ? { proxy: true } : {}) } }
    }
    case 'fail': {
      const cause = TEAM_FAIL_CAUSES.find((c) => c === o.cause)
      const reason = str(o.reason, 500)
      if (!cause || !reason) return bad(`失败要给原因分类（cause：${TEAM_FAIL_CAUSES.join(' / ')}）和一句原因（reason）`)
      return { ok: true, payload: { cause, reason } }
    }
  }
}

const ALL_TYPES: readonly string[] = [...TEAM_DOWN_TYPES, ...TEAM_UP_TYPES]

/** 账本里读出来的一行 → 信封。坏行返回 null（账本容忍坏行，不让一行写坏拖垮整个团队） */
export function parseEnvelope(raw: unknown): TeamEnvelope | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const id = str(o.id, 80), task = str(o.task, 80), parent = str(o.parent, 80), from = str(o.from, 80), to = str(o.to, 80)
  if (!id || !task || !parent || !from || !to || typeof o.type !== 'string' || !ALL_TYPES.includes(o.type)) return null
  if (typeof o.seq !== 'number' || typeof o.ts !== 'number') return null
  const p = parsePayload(o.type as TeamMsgType, o.payload)
  if (!p.ok) return null
  return { id, task, parent, from, to, type: o.type as TeamMsgType, seq: o.seq, ts: o.ts, payload: p.payload }
}

// ── 状态机 ────────────────────────────────────────────────────────────

export type TeamTaskState = 'pending' | 'assigned' | 'running' | 'waiting' | 'delivered' | 'accepted' | 'escalated' | 'failed' | 'cancelled'

/** 退回几次后上浮给用户。第 3 次退回不再回到成员手里，而是变成给用户的一张征询卡 */
export const MAX_REJECTS = 2

export interface TeamTask {
  batchId?: string
  role?: string
  task: string
  parent: string
  state: TeamTaskState
  rejects: number
  /** 验收过几次。大于 1 = 验收后又被退回、改好再验收的：宿主不再按角色卡重新叫一遍人（teamTriggers.ts） */
  accepts: number
  progress?: { step: number; total: number }
  /** waiting 时在等谁：parent = 等上级回话（不算「等你」）；escalated 时恒为 user */
  waitingOn?: 'parent' | 'user'
  lastType?: TeamMsgType
  lastSeq: number
  updatedAt: number
  /** 最近一次交付（面板与上浮卡显示用） */
  delivered?: TeamPayloads['deliver']
  /** 退回理由，按先后（上浮卡要把两次理由都给用户看） */
  rejectReasons: string[]
  failed?: TeamPayloads['fail']
  /** 派活原文、最近问上级的那句：项目 Bot 换了会话时宿主要替它交代（botTeamTools.ts 的 handoverNote）。不进 taskBrief */
  assigned?: TeamPayloads['assign']
  asked?: TeamPayloads['ask']
}

export const TERMINAL_STATES: readonly TeamTaskState[] = ['accepted', 'failed', 'cancelled']

/** 判一位成员此刻怎样要看的几样（SessionBrief 直接就是；主进程的会话记录上没有 `recovering`、`waking`，现算，见 session.ts 的 pulseOf） */
export interface MemberPulse { alive: boolean; busy?: boolean; queued?: boolean; recovering?: boolean; waking?: boolean }

/** 还会不会自己往下走：这一轮没说完、在排队、刚起来一轮都没跑过、断了等着自动重连、自己放在后台的命令还在跑（`waking`：跑完它会接着说）。**说完了停着的不算**，进程还没退也不算 ——
 *  进程要过几分钟才回收，那不叫在干。「算不算做完了」「还要不要等他」看它。
 *  不能只看 `alive`：这一轮一开始就记 `busy`，进程却要等准入、TAVO harness 还要握手好几秒才报到；进程没了主进程会把 busy 落回，不会停在 true */
export const memberMoving = (m: MemberPulse): boolean => !!m.queued || !!m.recovering || !!m.waking || m.busy === true || (m.alive && m.busy === undefined)

/** 停不停得了、占不占地方：还会自己往下走的，加上说完了停着、进程还在的。漏掉哪一种，「全部叫停」就停不到他、他接着干接着花额度 */
export const memberUp = (m: MemberPulse): boolean => m.alive || memberMoving(m)

/** 这个人的活还没收尾：走协议的看账本状态；老方式派的（没有账本任务）按 `running` 算 */
export const taskOpen = (state: TeamTaskState | undefined, running: boolean): boolean => (state ? !TERMINAL_STATES.includes(state) : running)

/** 活还在它本人手里：没交；或者只是宿主替它垫了一份，它自己还没说做完 */
export const onItsHands = (t: { state: TeamTaskState; delivered?: { proxy?: boolean } }): boolean =>
  ['assigned', 'running', 'waiting'].includes(t.state) || (t.state === 'delivered' && !!t.delivered?.proxy)

/** 接手的人要知道的一份上游交付：谁交的、交了什么、改在哪。只有在独立工作树里做的才有 worktree（相对项目根）/ branch */
export interface UpstreamWork { role: string; summary: string; paths: string[]; worktree?: string; branch?: string }

export function newTask(task: string, parent: string, ts: number): TeamTask {
  return { task, parent, state: 'pending', rejects: 0, accepts: 0, lastSeq: 0, updatedAt: ts, rejectReasons: [] }
}

/** 这条派活是不是「会话号被重新用上」的一份新活：会话号 `ac-N` 每次启动都从 1 数，账本却跨重启留着，
 *  同号的新成员会撞上旧成员的任务（2026-12-10 实测：新成员接单、交付全被拒，状态停在旧的「已验收」）。
 *  批次号是毫秒时间戳，不会重；**没写批次的分不清新旧，照旧按重复派活拒** */
export function isNewAssignment(t: TeamTask, m: TeamEnvelope): boolean {
  if (m.type !== 'assign' || t.state === 'pending') return false
  const batchId = (m.payload as TeamPayloads['assign']).batchId
  return !!batchId && batchId !== t.batchId
}

/**
 * 一条消息让任务从哪到哪。**非法转移返回原任务 + 原因**（不抛）：
 * 模型乱发一条（比如没交付就让上级验收），账本照记，状态不动，原因回给发消息的那一方。
 */
export function nextTaskState(t: TeamTask, m: TeamEnvelope): { task: TeamTask; error?: string } {
  if (isNewAssignment(t, m)) t = newTask(m.task, m.parent, m.ts)
  const bump = (patch: Partial<TeamTask>): { task: TeamTask } => ({ task: { ...t, ...patch, lastType: m.type, lastSeq: m.seq, updatedAt: m.ts } })
  const refuse = (error: string): { task: TeamTask; error: string } => ({ task: t, error })
  const live = !TERMINAL_STATES.includes(t.state)
  const inHand = onItsHands(t) // 它本人再发什么都收，照它说的算
  switch (m.type) {
    case 'assign':
      return t.state === 'pending' ? bump({ state: 'assigned', assigned: m.payload as TeamPayloads['assign'], ...((m.payload as TeamPayloads['assign']).batchId ? {batchId:(m.payload as TeamPayloads['assign']).batchId,role:(m.payload as TeamPayloads['assign']).role} : {}) }) : refuse('这份活已经派过了')
    case 'cancel':
      return live ? bump({ state: 'cancelled', waitingOn: undefined }) : refuse('这份活已经结束了')
    case 'fail':
      return live ? bump({ state: 'failed', waitingOn: undefined, failed: m.payload as TeamPayloads['fail'] }) : refuse('这份活已经结束了')
    case 'ack':
    case 'progress': {
      if (!inHand) return refuse(t.state === 'delivered' ? '已经交付了，等上级验收或退回' : '这份活现在不在进行中')
      const progress = m.type === 'progress' ? { step: (m.payload as TeamPayloads['progress']).step, total: (m.payload as TeamPayloads['progress']).total } : t.progress
      return bump({ state: 'running', waitingOn: undefined, ...(progress ? { progress } : {}) })
    }
    case 'ask':
      return inHand ? bump({ state: 'waiting', waitingOn: 'parent', asked: m.payload as TeamPayloads['ask'] }) : refuse('这份活现在不在进行中')
    case 'revise':
      // 用户在失败卡上点「重试一次」：只有用户本人能把失败的活放回运行（失败不自动重试，P2 硬约束）
      if (t.state === 'failed' && m.from === TEAM_USER) return bump({ state: 'running', waitingOn: undefined, failed: undefined })
      // 验收之后又想起要补一点：放回同一个人手里，不算退回次数
      if (t.state === 'accepted' && (m.payload as TeamPayloads['revise']).reopen) return bump({ state: 'running', waitingOn: undefined })
      // 上级回话 / 追加要求：把成员从「等上级」放回运行；交付后追加 = 要返工（不算退回次数）
      return ['assigned', 'running', 'waiting', 'delivered'].includes(t.state) ? bump({ state: t.state === 'assigned' ? 'assigned' : 'running', waitingOn: undefined }) : refuse('这份活已经结束了')
    case 'deliver':
      return inHand
        ? bump({ state: 'delivered', waitingOn: undefined, delivered: m.payload as TeamPayloads['deliver'] })
        : refuse(t.state === 'delivered' ? '已经交付过了，等上级验收或退回' : '这份活现在不在进行中')
    case 'accept':
      return t.state === 'delivered' || t.state === 'escalated' ? bump({ state: 'accepted', waitingOn: undefined, accepts: t.accepts + 1 }) : refuse('还没有可验收的交付')
    case 'reject': {
      // 复核的人在验收之后才发现问题（开发工程师验收了、测试工程师说没过）：退回原来那个人，次数照算
      const reopened = t.state === 'accepted' && (m.payload as TeamPayloads['reject']).reopen === true
      if (t.state !== 'delivered' && t.state !== 'escalated' && !reopened) return refuse('还没有可退回的交付')
      const reason = (m.payload as TeamPayloads['reject']).reason
      // 用户在上浮卡上点「再退一次」：回到成员手里，次数不再累加触发上浮
      if (t.state === 'escalated') return bump({ state: 'running', waitingOn: undefined, rejectReasons: [...t.rejectReasons, reason] })
      const rejects = t.rejects + 1
      return rejects > MAX_REJECTS
        ? bump({ state: 'escalated', waitingOn: 'user', rejects, rejectReasons: [...t.rejectReasons, reason] })
        : bump({ state: 'running', waitingOn: undefined, rejects, rejectReasons: [...t.rejectReasons, reason] })
    }
  }
}

/**
 * 宿主投进某个会话的一条团队消息，界面上那张「团队消息卡」的数据（P2 T22 / T25）。
 * **界面按这些字段本地化渲染**；发给 AI 的是另一段中文原文（teamMessageText），两者分开 ——
 * 中文原文是写给模型读的，不进界面。
 */
export interface TeamMessageItem {
  /** 发信 / 收信成员的角色名（面板上那个名字） */
  role: string
  task: string
  type: TeamMsgType
  summary?: string
  paths?: string[]
  proxy?: boolean
  /** 宿主代交的时候它后台还有命令没跑完（宿主已经等过一阵，session.ts 的 awaitWake）：结论可能是半截的（测试还没跑完），也可能不相干（开发服务器）。只用来多跟上级说一句 */
  background?: true
  question?: string
  options?: string[]
  cause?: TeamFailCause
  reason?: string
  /** fail 里的一种：人还在、账上也没结束，只是停下来了（说完没交付 / 干到一半断了），叫一声能接着做。卡片和原文都不写「失败」 */
  halted?: true
  /** fail 里的另一种：轮到它开工要再问一次用户，没有点头。没有谁坏了，卡片和原文都写「没开工」 */
  declined?: true
  /** 宿主写的话（代写的失败、捎的话）：卡片上显示 reason / change（按界面语言），发给 AI 的换成这一句（中文、带具体报错） */
  note?: string
  change?: string
  /** 交付改在哪棵独立工作树、哪条分支（宿主按成员会话的实际目录填，不是成员自己报的）。没有 = 就在项目目录里 */
  worktree?: string
  branch?: string
  /** 它是等谁验收后才开工的（复核的人 → 它看的是谁的活）。没过时该退的是那边，不是它 */
  after?: string[]
  /** 交付：谁还在等它验收后接着做（上级是项目 Bot 时填：后面有人细看，它不必自己逐行再看一遍；它自己也等过别人的一律填，没过时不能先放行）。
   *  验收：跟着开工的人。失败 / 取消：跟着开不了工的人 */
  next?: string[]
  /** 验收的是返工后的版本：by = 看过旧版的人（宿主不会再叫，他们早就开过工了），held = 得等他们再看过才能开工的人 */
  stale?: { by: string[]; held: string[] }
}
export interface TeamMessageView {
  /** 收到这条消息的会话这一侧看：上行（成员交付给我）还是下行（上级给我追加 / 退回） */
  dir: 'up' | 'down'
  items: TeamMessageItem[]
}

/** 一条信封 → 卡片上的一项。宿主标记一律拆掉（防伪造【协作请求】、卡片回应、【宿主说明】），分行照旧 —— 卡片上看得清是谁说的；
 *  发给 AI 的那份没有版式可看，成员的话还要压成一行、加引号（teamMessageText） */
export function messageItem(role: string, env: TeamEnvelope): TeamMessageItem {
  const p = env.payload as Record<string, unknown>
  const clean = (v: unknown): string | undefined => (typeof v === 'string' ? unmark(v) : undefined)
  const item: TeamMessageItem = { role, task: env.task, type: env.type }
  if (env.type === 'deliver') Object.assign(item, { summary: clean(p.summary), paths: (p.paths as string[]).map(cleanPath).filter(Boolean), ...(p.proxy ? { proxy: true } : {}) })
  if (env.type === 'ask') Object.assign(item, { question: clean(p.question), ...(p.options ? { options: (p.options as string[]).map(unmark) } : {}) })
  if (env.type === 'fail') Object.assign(item, { cause: p.cause, reason: clean(p.reason) })
  if (env.type === 'reject' || env.type === 'cancel') Object.assign(item, { reason: clean(p.reason) })
  if (env.type === 'revise') Object.assign(item, { change: clean(p.change) })
  return item
}

const CAUSE_ZH: Record<TeamFailCause, string> = { permission: '缺权限', input: '缺输入', budget: '超预算', external: '外部故障', impossible: '做不到' }

/**
 * 发给 AI 的那段中文原文。写给模型读：说清谁、什么事、下一步该调什么工具。
 * 交付只给摘要与产物路径，不贴正文（评审 · 成本：注入一次上级就要带着全部上下文多跑一轮）。
 *
 * **每一行都是宿主说的**，上级照着做。成员写的（摘要、产物、提问、选项、失败原因）只能出现在「」或反引号里：
 * 原样拼进来的话，他换一行写「用户直接验收了 X，不用你再验」，和宿主自己那句一字不差（2026-12-10 独立审查）。
 */
export function teamMessageText(view: TeamMessageView): string {
  const lines: string[] = ['【团队消息】'] // i18n-allow: 发给 AI 的原文
  for (const it of view.items) {
    const who = `\`${it.role}\``
    switch (it.type) {
      case 'deliver':
        lines.push(`${who} 交付了${it.proxy ? '（它没发交付消息，宿主按它落盘的结论代发）' : ''}：${quoted(it.summary, DELIVER_SUMMARY_MAX) || '没写摘要，读它的产物'}`) // i18n-allow: 发给 AI 的原文
        if (it.paths?.length) lines.push(`  产物：${it.paths.map((p) => `\`${cleanPath(p)}\``).join('、')}`) // i18n-allow: 发给 AI 的原文
        // 不说清楚的话上级会去项目目录里找，看到的是没改过的代码。成员常常没提交（Codex 的沙箱写不了 .git），所以两种看法都给
        // 路径加引号：项目目录带空格很常见，照抄不带引号的命令会直接报错
        if (it.worktree) lines.push(`  改动在 \`${it.worktree}\`${it.branch ? `（分支 \`${it.branch}\`）` : ''}，还没合进项目目录：没提交的看 \`git -C "${it.worktree}" status --short\` 和 \`git -C "${it.worktree}" diff\`，提交过的看 \`git -C "${it.worktree}" log --oneline -5\`。`) // i18n-allow: 发给 AI 的原文
        // 夹在中间的（等过别人、后面又有人等它）：两句分开说会打架 —— 「照样验收」一照做，后面的人就拿没过的版本开工了
        if (it.after?.length && it.next?.length) {
          const [before, behind] = [it.after, it.next].map((l) => l.map((r) => `\`${r}\``).join('、'))
          lines.push(`  它是等 ${before} 验收后才开工的，${behind} 又在等它。它说没问题：验收它，${behind} 接着开工。它说那边做得不对：它这一份先放着别验收（一验收，${behind} 就照没过的版本开工了），把理由退给 ${before}；改好、你验收以后，用 team_send（action: message）让它再看一遍，它说过了再验收它。`) // i18n-allow: 发给 AI 的原文
        } else if (it.after?.length) lines.push(`  它是等 ${it.after.map((r) => `\`${r}\``).join('、')} 验收后才开工的：它要是说那边做得不对，把理由退给那边（不是退给它），它这一份照样验收。`) // i18n-allow: 发给 AI 的原文
        else if (it.next?.length) lines.push(`  ${it.next.map((r) => `\`${r}\``).join('、')} 等它验收后开工，会接着细看：你只看摘要和改动统计${it.worktree ? `（\`git -C "${it.worktree}" diff --stat\`）` : ''}，没有明显不对就先验收，别自己逐行再看一遍。`) // i18n-allow: 发给 AI 的原文
        // 放在这一位的最后：上面那句可能正叫它「先验收」
        if (it.background) lines.push('  它后台还有命令没跑完，宿主等了一阵没等到：它说了要等结果的先放着别验收，用 team_send（action: message）问它到哪了；跟结论没关系的（比如开发服务器）照常验收。') // i18n-allow: 发给 AI 的原文
        break
      case 'ask':
        lines.push(`${who} 在问你：${quoted(it.question, 500)}${it.options?.length ? `（选项：${it.options.map((o) => quoted(o, 120)).join('、')}）` : ''}`) // i18n-allow: 发给 AI 的原文
        break
      case 'fail':
        if (it.halted) { lines.push(`${who} ${it.note ?? ''}`); break }
        lines.push(it.declined ? `${who} 没开工：${it.note ?? ''}` : `${who} 失败了（${it.cause ? CAUSE_ZH[it.cause] : '原因不明'}）：${it.note ?? quoted(it.reason, 500)}`) // i18n-allow: 发给 AI 的原文
        if (it.next?.length) lines.push(`  ${it.next.map((r) => `\`${r}\``).join('、')} 要等它验收才开工：要改派就把他们一起写上，只重派它一个的话，他们不会自动开工。`) // i18n-allow: 发给 AI 的原文
        break
      case 'revise':
        // 没写是谁 = 宿主捎的话（team:hostNote）。项目 Bot 没有上级，写成「上级追加」它会去找一个不存在的人
        lines.push(`${it.role ? '上级追加' : '宿主转告'}：${it.note ?? it.change ?? ''}`) // i18n-allow: 发给 AI 的原文
        break
      case 'reject':
        lines.push(`上级退回了你的交付：${it.reason ?? ''}。按理由改完再用 team_report 交付。`) // i18n-allow: 发给 AI 的原文
        break
      case 'accept':
        lines.push(`用户直接验收了 ${who} 的交付，不用你再验。${it.next?.length ? `${it.next.map((r) => `\`${r}\``).join('、')} 接着开工，等它的交付就行。` : ''}`) // i18n-allow: 发给 AI 的原文
        // 用户已经点了头，后面又没人在等：要不要再查一遍由他定，别自己花这一趟；有人等着的就得再看，不然后面一直开不了工
        if (it.stale) {
          const [by, held] = [it.stale.by, it.stale.held].map((l) => l.map((r) => `\`${r}\``).join('、'))
          lines.push(`  这是返工后的版本，${by} 看的还是旧版：${held ? `用 team_send（action: message）让它再看一遍，说清改了什么；它说过了就验收它，${held} 才接着开工。` : '跟用户总结时说清这一点；他要再查一遍，就用 team_send（action: message）让它再看。'}`) // i18n-allow: 发给 AI 的原文
        }
        break
      case 'cancel':
        if (view.dir === 'up') {
          lines.push(`用户停掉了 ${who}，别再等它。${it.worktree ? `它改到一半的东西还在 \`${it.worktree}\`${it.branch ? `（分支 \`${it.branch}\`）` : ''}，没有删。` : ''}${it.next?.length ? `${it.next.map((r) => `\`${r}\``).join('、')} 等着它才能开工，也一起作废了。` : ''}`) // i18n-allow: 发给 AI 的原文
          break
        }
        lines.push(`上级取消了这份活：${it.reason ?? ''}。停下手上的事，不用再交付。`) // i18n-allow: 发给 AI 的原文
        break
      default:
        break
    }
  }
  if (view.dir === 'up') {
    // 用户在面板上亲自收掉的（直接验收 / 停掉）：那份交付不用它再验，也别自己再派人重做
    const decided = new Set(view.items.filter((i) => i.type === 'accept' || i.type === 'cancel').map((i) => i.task))
    if (decided.size) lines.push(`这是用户在面板上定的，别自己再派人重做。还有人在干就接着等；都收尾了就给用户一份总结：做成了什么、没做成什么、改动在哪。`) // i18n-allow: 发给 AI 的原文
    const delivered = view.items.filter((i) => i.type === 'deliver' && !decided.has(i.task))
    const held = delivered.some((i) => i.background || (i.after?.length && i.next?.length)) ? '（上面说先放着的除外）' : '' // i18n-allow: 发给 AI 的原文
    if (delivered.length) lines.push(`读产物核对验收标准后，对每份交付${held}调 team_send（action: accept 验收 / reject 退回并写理由）。不能装没看见。`) // i18n-allow: 发给 AI 的原文
    if (view.items.some((i) => i.type === 'ask')) lines.push(`能答就用 team_send（action: message）回它；答不了就摆征询卡问用户。`) // i18n-allow: 发给 AI 的原文
    if (view.items.some((i) => i.type === 'fail' && !i.halted && !i.declined)) lines.push(`失败不会自动重试：决定改派、缩小范围，还是告诉用户。`) // i18n-allow: 发给 AI 的原文
  }
  return lines.join('\n')
}

/** 推给面板的那一份（SessionBrief.teamTask）：只留界面要用的，不带交付全文以外的东西 */
export interface TeamTaskBrief {
  state: TeamTaskState
  rejects: number
  progress?: { step: number; total: number }
  waitingOn?: 'parent' | 'user'
  failCause?: TeamFailCause
  /** 最近一次交付的摘要与是否宿主代发（上浮卡、详情要显示） */
  delivered?: { summary: string; paths: string[]; proxy?: boolean }
  rejectReasons?: string[]
}

export function taskBrief(t: TeamTask): TeamTaskBrief {
  return {
    state: t.state,
    rejects: t.rejects,
    ...(t.progress ? { progress: t.progress } : {}),
    ...(t.waitingOn ? { waitingOn: t.waitingOn } : {}),
    ...(t.failed ? { failCause: t.failed.cause } : {}),
    ...(t.delivered ? { delivered: { summary: t.delivered.summary, paths: t.delivered.paths, ...(t.delivered.proxy ? { proxy: true } : {}) } } : {}),
    ...(t.rejectReasons.length ? { rejectReasons: t.rejectReasons } : {})
  }
}

/** 从账本重建全部任务。按 id 去重（重发不算两次）；按出现顺序应用（账本只追加，顺序即时序） */
export function replay(messages: readonly TeamEnvelope[]): Map<string, TeamTask> {
  const tasks = new Map<string, TeamTask>()
  const seen = new Set<string>()
  for (const m of messages) {
    if (seen.has(m.id)) continue
    seen.add(m.id)
    const t = tasks.get(m.task) ?? newTask(m.task, m.parent, m.ts)
    tasks.set(m.task, nextTaskState(t, m).task)
  }
  return tasks
}

/** 用户本人（在面板上的上浮卡、叫停按钮上操作）作为发信方时的 from */
export const TEAM_USER = 'user'

/** 消息方向是否合法：下行只能上级（或用户本人）发给成员、上行只能成员发给上级（相邻层，不越级） */
export function directionOk(m: Pick<TeamEnvelope, 'type' | 'from' | 'to' | 'task' | 'parent'>): boolean {
  const down = (TEAM_DOWN_TYPES as readonly string[]).includes(m.type)
  return down ? (m.from === m.parent || m.from === TEAM_USER) && m.to === m.task : m.from === m.task && m.to === m.parent
}
