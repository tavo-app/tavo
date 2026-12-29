// 派活请求的排队与限流。把 MCP 调用（mcpHandler 的 team_spawn）和确认弹窗接上。
//
// **形状照抄 features/workspace/secretRequest.ts**，那条路已经在密钥场景验证过。
// 但限流比它更严，理由很直接：密钥请求要的是你的注意力，派活请求要的是**你的钱**。
// 一个跑飞的 agent 连开三批 × 6 个 = 18 个 CLI 进程同时烧，等你发现已经晚了。
//
// 三条规则：
//   · 同时最多一个批次在等确认（AI 自己调的第二个直接回绝，有人排着队时也不插队；宿主接着派的排队，见 askInTurn）
//   · **同时最多一个批次在跑** —— 上一批没收尾，不许开下一批
//   · 同一个 Frame 里连续取消 2 次 → 这个 Frame 本轮不再接受派活（重启 app 才恢复）
//
// 没有「最小间隔」那条：派活本来就低频，而上面第二条已经挡住了连开。
//
// ── 「有没有一批在跑」为什么不由本模块维护 ────────────────────────────
// 第一版在这里存了一个 `running: Set<frameId>`，`askForBatch` 成功时 add、
// 由 `finishBatch()` 来 delete。结果是 **finishBatch 只在「起到一半失败」的
// catch 里被调过**，成功路径一次都没调 —— 派一批就永久锁死一个 Frame，
// 而错误信息里指的补救动作（去面板停会话）跟这个 Set 根本没接线，
// 停多少次都没用，唯一出路是重启 app。（2026-08-19 真实触发，
// 由一个 cross-checker agent 抓到。）
//
// 教训不是「记得调 finishBatch」，是**别自己维护一份会和现实脱节的状态**。
// 现在由调用方现算传进来：「这个 Frame 上还有没有 owner:'team' 且进程还活着
// 的会话」。那份判断读的是真实的会话表，不可能忘记清。
import type { BatchSpec } from './batchSpec'
import type { TeamCliPick } from './teamCli'
import type { PlacementMark } from '../../../../shared/teamPlacement'
import type { BotConversationKey } from '../../../../shared/botConversation'

const CANCEL_LIMIT = 2

export interface BatchRequest {
  spec: BatchSpec
  /** 派活落在哪个 Frame（也是限流的粒度） */
  frameId: string
  /** 这个项目的工作目录，显示给用户看「在哪跑」 */
  cwd: string
  /** 派活的那段主对话在状态栏里的编号（statusIdOf；成员往下派的算到最上面那段，成员自己不在状态栏里）。卡弹着时它显示「等你」（markAsking） */
  lead?: string
  /** 弹窗时已经占着名额的对话会话数（这个窗口的、进程活着、不含 Codex）。确认卡显示「上限 N，已占用 M」，
   *  超出的成员会排队（主进程 memberQueue），不为它们停用户的对话 */
  liveSessions?: number
  /** 每个成员实际会用哪家 CLI（与 spec.agents 一一对应，teamCli.ts 算的）。确认卡逐行显示，
   *  被跳过的候选写明原因；某行 cli 为 null = 本机没有一家能用 */
  picks?: TeamCliPick[]
  /** 每个成员会用的模型，顺序同 spec.agents；空 = 那家 CLI 自己的默认（teamCli.ts 的 memberModels） */
  models?: (string | undefined)[]
  /** 每个成员开工后在哪干活（与 spec.agents 一一对应，shared/teamPlacement.ts 的 placementMark 算的）：
   *  独立分支 / 在主工作区 / 卡上要独立分支但这里不是 git 仓库。确认卡逐行标出，点「开工」前就看得到 */
  places?: PlacementMark[]
  /** 宿主计价（P2b，delegation.ts）：这一批的预算上限与其中的下派额度。点头就等于批了这个数 */
  budget?: { total: number; allowance: number }
  /** 成员往下派、超出自动放行范围才来问你（D7）：谁、为什么。bot = 它在项目 Bot 的队伍里，每次都要问 */
  memberAsk?: { who: string; why: 'budget' | 'tree' | 'layer' | 'count' | 'price' | 'no-slice' | 'frame' | 'bot' }
  /** 项目 Bot 派的：是哪段对话（确认卡写明是谁要派，别让用户以为是普通对话） */
  bot?: BotConversationKey
  /** 项目 Bot 的队伍：它本人派、它的人再往下派、用户往这两处加人，三种都算。每次派人都会问，所以确认卡只写预估，不说「额度内不再问你」。
   *  由派工入口判好带过来，别在卡片上从 bot / memberAsk 反推 —— 用户亲手加的两样都没有 */
  botCrew?: true
  /** 那个 Bot 此刻用的是哪家、哪个模型（会话上报的；没报模型就只写哪家） */
  botEngine?: { cli: string; model?: string }
  /** 项目里有几处没提交的改动：成员的工作树从最近一次提交开出来，看不到它们。点头之前就要看得到 */
  uncommitted?: number
  /** 「连着取消两次就不再弹」记在谁头上：不写 = 这个 Frame；null = 不计（项目 Bot：每次都是用户在对话里叫它派的，它也不该被
   *  同一块画布区里别的对话攒下的拉黑挡住；用户在面板上亲手加人：他自己点了又取消，不是在拒绝哪个 agent） */
  declineKey?: string | null
}

/** 取消次数记在哪个名下；null = 不计 */
const declineKeyOf = (req: BatchRequest): string | null => (req.declineKey === undefined ? req.frameId : req.declineKey)

export type BatchDecision =
  | { go: true }
  /** reason 可选：用户点「算了」时通常什么都不说，硬要一个理由等于逼 UI 编一个。
   *  有理由就带上（比如「这个项目已经有一批在跑」），AI 能据此调整。 */
  | { go: false; reason?: string }

let pending: { req: BatchRequest; resolve: (d: BatchDecision) => void } | null = null
/** 记在谁头上（缺省是 frameId）→ 连续取消次数 */
const cancelStreak = new Map<string, number>()
/** 这一轮里被拉黑的 */
const banned = new Set<string>()
/** 排着队等弹的，先来先到（askInTurn） */
const line: BatchRequest[] = []
/** 上一张卡刚有结果、还没到能换下一张的时候 */
let gap: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

const emit = (): void => listeners.forEach((f) => f())

/** 浏览器里没有 unref，可选链跳过；node --test 下不 unref 的话定时器会让测试进程挂到到点才退出 */
const later = (fn: () => void, ms: number): ReturnType<typeof setTimeout> => {
  const t = setTimeout(fn, ms)
  ;(t as unknown as { unref?: () => void }).unref?.()
  return t
}

/** 两张卡长得一样、按钮在同一个位置：隔这么久再换下一张，连着点的第二下才不会落在没看过的那张上 */
const GAP_MS = 800
const startGap = (): void => { clearTimeout(gap); gap = later(() => { gap = undefined }, GAP_MS) }

export function subscribeBatchRequest(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function currentBatchRequest(): BatchRequest | null {
  return pending?.req ?? null
}

/** 弹窗那边调，把用户的决定送回等在 askForBatch 上的 MCP 调用 */
export function resolveBatchRequest(d: BatchDecision): void {
  const p = pending
  if (!p) return
  pending = null
  startGap()
  const key = declineKeyOf(p.req)
  if (key !== null && d.go) {
    cancelStreak.delete(key)
  } else if (key !== null) {
    const n = (cancelStreak.get(key) ?? 0) + 1
    cancelStreak.set(key, n)
    // 连着被拒两次说明它没搞懂你要什么，别再拿清单烦你
    if (n >= CANCEL_LIMIT) banned.add(key)
  }
  emit()
  p.resolve(d)
}

/** 「正等你处理」那张表（store 的 ptyAsking）里这里用得上的 */
interface AskingStore {
  getState(): { ptyAsking: Record<string, { title: string }>; setPtyAsking(id: string, info: { kind: 'approval'; title: string } | null): void }
  subscribe(fn: () => void): () => void
}

/** 卡弹着的时候给派活的那段对话挂上「等你」：应用不在眼前，状态栏、侧栏、手机也看得出它停在哪。返回收起时怎么摘。
 *  它自己正摆着别的（审批、征询卡）就不盖；它的状态一变会顺手清掉这一格，清掉就补上；收起时只摘自己写的 */
export function markAsking(store: AskingStore, lead: string, title: string): () => void {
  const put = (): void => { if (!store.getState().ptyAsking[lead]) store.getState().setPtyAsking(lead, { kind: 'approval', title }) }
  put()
  const off = store.subscribe(put)
  return () => {
    off()
    if (store.getState().ptyAsking[lead]?.title === title) store.getState().setPtyAsking(lead, null)
  }
}

/**
 * 弹一张批次清单给用户，等他决定。
 *
 * **抛异常 = 根本没弹**，这时要让 AI 收到明确的错误而不是干等 ——
 * 每条错误都写清「为什么不行、现在该做什么」，否则它会重试到你厌烦。
 */
/** 自己也要超时，且**必须比主进程那侧短**。
 *
 *  两侧各等各的：主进程 invokeRenderer 超时后只清它自己那份 pending，
 *  渲染层这边的弹窗还挂着。用户过一会儿点了「开工」→ running.add 执行 →
 *  这个 Frame 被标记成「有批次在跑」，可实际一个 agent 都没起，
 *  之后再派活永远被「已经有一批在跑」挡住，除非重启 app。
 *  （2026-08-19 端到端第一次验证时踩到，那次主进程侧只给了 15 秒。）
 *
 *  比主进程短，保证「先由这边判超时」——那样至少 running 不会被脏标记。 */
const WAIT_MS = 9 * 60 * 1000
/** 排队最多等多久：前面那张等满，再加换卡的间隔。只写 WAIT_MS 的话，几乎同时来的两张里，后一张还没换上来就先到点了 */
const LINE_MS = WAIT_MS + GAP_MS + 2000

/** 连着拒绝过两次的不再弹 */
function refuseBanned(req: BatchRequest): void {
  const key = declineKeyOf(req)
  if (key !== null && banned.has(key)) {
    throw new Error(
      `这个项目的派活请求已被用户连续拒绝 ${CANCEL_LIMIT} 次，本轮不再弹。` +
        '按单会话继续做这件事，不要再试组队。'
    )
  }
}

/**
 * @param alreadyRunning 这个 Frame 上是不是已经有一批在跑。**由调用方现算传入** ——
 *   见下面 askForBatch 文档里那段说明。
 */
export function askForBatch(req: BatchRequest, alreadyRunning: boolean): Promise<BatchDecision> {
  refuseBanned(req)
  if (alreadyRunning) {
    throw new Error(
      '这个项目已经有一批 agent 在跑了。等它收尾，或者让用户在「项目协作看板」里停掉（在项目上右键就有） —— ' +
        '同一个项目不允许两批并行（那样谁也说不清一共烧了多少）。'
    )
  }
  // 排着队的是宿主接着派的：它们没有「再来一次」，AI 有，让它们先
  if (pending || line.length) throw new Error('已经有一张批次清单在等用户确认了，等那个有结果再说')
  return gap ? askInTurn(req) : show(req) // 上一张刚收起：一样要隔一会儿再换上来
}

/** 真弹出来。前面没有别的卡、换卡的间隔也过了才许调 */
function show(req: BatchRequest): Promise<BatchDecision> {
  return new Promise<BatchDecision>((resolve) => {
    // 守卫必须比**一个稳定的身份**，不能比 resolve。
    //
    // 第一版写的是 `if (pending?.resolve !== resolve) return` —— 那是死代码：
    // pending.resolve 存的是下面那个**包装闭包**，而 resolve 是 Promise 的原始
    // resolve，两者永远不是同一个引用，于是超时回调每次都直接 return，
    // 不清 pending、不 emit、不 resolve。整条 9 分钟超时一次都不会生效。
    // （2026-08-19 由一个 cross-checker agent 用 mock.timers 推过 9 分钟实测抓到，
    //   而当时 7 条单测全在状态机层、没有一条碰超时，所以它带着「全过」进了仓库。）
    let timer: ReturnType<typeof setTimeout>
    const mine: NonNullable<typeof pending> = {
      req,
      resolve: (d) => {
        clearTimeout(timer)
        resolve(d)
      }
    }
    timer = setTimeout(() => {
      if (pending !== mine) return // 已经被用户处理掉了，或者换了一张新清单
      pending = null
      startGap()
      emit()
      // 当成没同意，但**不计入「连续取消」** —— 他只是没在电脑前，不是拒绝了你
      resolve({ go: false, reason: '清单一直没人处理（等了 9 分钟）' })
    }, WAIT_MS)
    // 浏览器里没有 unref，可选链跳过；node --test 下不 unref 的话这条 9 分钟的
    // 定时器会让测试进程挂到超时才退出（同 main/agentChat/session.ts 的写法）
    ;(timer as unknown as { unref?: () => void }).unref?.()
    pending = mine
    emit()
  })
}

/**
 * 宿主接着派的（等着开工的人到点了、按角色卡接力、用户在面板上加人）：前面还有一张卡时排队，轮到了再弹。
 * AI 自己调的照旧当场回绝 —— 它等那张有结果了可以再来；宿主这边没有「再来」，回绝了那个人就再也没人叫。
 *
 * 排队最多等 LINE_MS（前面那张自己也会在 WAIT_MS 内有结果），轮到之后自己那张另算 WAIT_MS：
 * 所以主进程给宿主派的那条路留的时间要比 LINE_MS + WAIT_MS 长（mcpBridge.ts 的 HOST_SPAWN_WAIT_MS）。
 */
export async function askInTurn(req: BatchRequest): Promise<BatchDecision> {
  let over = false
  const limit = later(() => { over = true }, LINE_MS)
  const blocked = (): boolean => !!pending || !!gap || line[0] !== req
  line.push(req)
  while (blocked() && !over) await new Promise<void>((r) => { later(r, 200) })
  clearTimeout(limit)
  const missed = blocked()
  line.splice(line.indexOf(req), 1)
  if (missed) return { go: false, reason: '前面一直有别的派活清单没人处理，等了 9 分钟没轮到' } // i18n-allow: 回给 AI 的工具结果
  refuseBanned(req)
  return show(req)
}

/** 仅供测试重置模块级状态 */
export function __resetBatchState(): void {
  pending = null
  line.length = 0
  clearTimeout(gap)
  gap = undefined
  cancelStreak.clear()
  banned.clear()
}
