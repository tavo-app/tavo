// 新 agent（通用 ACP，`CliInfo.auth === 'acp'`）的状态探测：主进程的 `acpPeek` / `acpPrecheck` → 登录态探测的统一形状 `AuthProbe`
// （ACP 通用化 P2c-2 任务 4）。下拉、顶部提醒、第一次选中自动弹都吃这个形状；分流在 `authProbe.ts`，**绝不走 `cliAuth.check`**（它只认 claude / codex，会抛）。
//
// **「怎么查」三种，`'check'` / `'force'` 会把那家第三方程序跑起来，只有用户自己的动作才给**：
//   · 'peek'  = 只读主进程已经知道的，绝不起进程：恢复出来的面板、默认选中、打开下拉、收到推送之后都用它；
//   · 'check' = 亲手选中那一次（agent 下拉、空 Frame 的按钮）；主进程有现成结论 / 正在跑的就并进去，不重复起；
//   · 'force' = 点「重新检测」、被拦下的发送重查那一次。
// AgentChatView 把这次怎么查记在 `AcpAsk` 里，登录预检的 effect 取一次就清，之后重跑一律 'peek'：主进程的推送可能比 `acpPrecheck` 的回包先到、
// 让 effect 重跑，不清的话检测失败（不缓存）的那家会被一遍遍重新起进程。「是不是亲手选的」是另一个标记（`handPickRef`），留到有结论才清，只管弹不弹。
//
// **「没装」不看主进程 `acpPeek` 怎么说**：检测出没装之后它不记这个结论，只读读到的是更早的状态（没检测过 / 以前记下的「就绪」）。
// 没装看 `cli.available`（`listClis`）或检测结果 `not-installed`。两边对不上时（列表说装着、检测说没装），检测这句话由本文件记着（`gone`），
// 只读不许盖掉它，直到有更新的消息：列表变了（`noteAcpListed`）、又检测了一次、或只读读到的和检测落定那一刻不一样了（别处正在检测 / 会话开成了）。
// 推送比回包先到时，只读那一下等回包，但只听它说没说「没装」：别的结论照主进程此刻说的（回包可能比途中会话报的登录态旧）。
//
// 不读 window（api 由调用方交进来），`node --test` 裸跑（acpAuthProbe.test.ts；真的 AgentChatView 那一段在 acpSelectFlow.test.ts）。
import type { AcpPeekResult, AcpPrecheckResult } from '../../../../shared/agentChat.ts'
import type { AuthProbe } from './ompAuthProbe.ts'
import { acpReadingOf } from './acpSetupFlow.ts'

export type AcpProbeHow = 'peek' | 'check' | 'force'
/** 下一次登录预检对哪一家真的查一次（不是只读）。id 对不上选中的那家就作废 */
export interface AcpAsk { id: string; how: 'check' | 'force' }

export interface AcpProbeApi {
  agentChat: {
    acpPeek: (cliId: string) => Promise<AcpPeekResult>
    acpPrecheck: (cliId: string, opts?: { force?: boolean }) => Promise<AcpPrecheckResult>
  }
}

/** 主进程的回答 → 统一形状。就绪 = 已登录（知道有哪些登录方式也带着：不登录也能用的那家，加自己的账号要用）；要登录 / 要配置 = 没登录 + `need`（+ 登录方式）；没装 = `installed:false`；
 *  检测失败 = `status:null` + `error`（它给的原因，没给就是空串——「失败」看有没有这个键，不看它空不空）；
 *  其余（没检测过 / 开关关着 / 没放出 / 用户取消了）= null，读不到：不拦、不提醒。但主进程正忙着它时不能回 null（有东西可等），带着 busy 回「还不知道」 */
function acpProbeOf(r: AcpPeekResult): AuthProbe | null {
  const busy = r.busy ? { busy: r.busy } : {}
  if (r.ok) {
    return r.authState === 'ready'
      ? { installed: true, status: { loggedIn: true }, ...(r.methods.length ? { methods: r.methods } : {}), ...busy }
      : { installed: true, status: { loggedIn: false }, need: r.authState, methods: r.methods, ...busy }
  }
  if (r.reason === 'not-installed') return { installed: false, status: null, ...busy }
  if (r.reason === 'failed') return { installed: true, status: null, error: r.message ?? '', ...busy }
  return r.busy ? { installed: true, status: null, busy: r.busy } : null
}

/** 检测说没装的那几家。`seen` = 落定那一刻只读读到的样子：以后读到的还是它 = 没有新消息 */
const gone = new Map<string, { seen: string }>()
/** 这边发起、回包还没到的检测（同一家只留最后一次：后到的 force 排在前一次后面，它回来时前一次早回来了） */
const asked = new Map<string, Promise<AuthProbe | null>>()
/** 列表上次说每家装着没有 */
const listed = new Map<string, boolean>()
const stateKey = ({ busy: _busy, ...state }: AcpPeekResult): string => JSON.stringify(state)

/** 列表此刻说这家装着没有（登录预检每次开始时、起始页每次读到清单时（`canvas/startCliList.ts`）告诉这里）：变了就以列表为准，检测那句「没装」作废 */
export function noteAcpListed(cliId: string, available: boolean): void {
  if (listed.has(cliId) && listed.get(cliId) !== available) gone.delete(cliId)
  listed.set(cliId, available)
}

/** 查一家（三种查法见文件头） */
export function probeAcp(cliId: string, how: AcpProbeHow, api: AcpProbeApi): Promise<AuthProbe | null> {
  if (how === 'peek') return readAcp(cliId, api)
  const mine = checkAcp(cliId, how === 'force', api)
  asked.set(cliId, mine)
  const done = (): void => { if (asked.get(cliId) === mine) asked.delete(cliId) }
  void mine.then(done, done)
  return mine
}

/** 回包不说「别处正在登录它」，所以回来后再只读一眼补上 `busy`（读失败就当没在忙） */
async function checkAcp(cliId: string, force: boolean, api: AcpProbeApi): Promise<AuthProbe | null> {
  const r = await api.agentChat.acpPrecheck(cliId, force ? { force: true } : undefined)
  const after = await api.agentChat.acpPeek(cliId).catch(() => null)
  if (r.ok || r.reason === 'failed') gone.delete(cliId)
  else if (r.reason === 'not-installed') gone.set(cliId, { seen: stateKey(after ?? { ok: false, reason: 'unknown' }) })
  return acpProbeOf(after?.busy ? { ...r, busy: after.busy } : r)
}

async function readAcp(cliId: string, api: AcpProbeApi): Promise<AuthProbe | null> {
  const reply = asked.get(cliId)
  const before = gone.get(cliId)
  const r = await api.agentChat.acpPeek(cliId)
  // 这边发起的检测还没回来、主进程却已经不忙了 = 它落定了、回包在路上。只有「没装」要听回包（别处说不出来）；
  // 其余以这次读到的为准：检测途中有会话报过新的登录态时，主进程说的是新的那句，回包带的还是旧的
  if (reply && !r.busy) {
    const said = await reply.catch(() => null)
    if (said?.installed === false) return said
  }
  const verdict = gone.get(cliId)
  if (!verdict) return acpProbeOf(r)
  // 有更新的消息才作废。这次只读出发时还没有这个结论（`before` 不是它）= 读到的比它旧，不算
  if (verdict === before && (r.busy === 'checking' || stateKey(r) !== verdict.seen)) {
    gone.delete(cliId)
    return acpProbeOf(r)
  }
  return acpProbeOf({ ok: false, reason: 'not-installed', ...(r.busy ? { busy: r.busy } : {}) })
}

/** 主进程正在检测它、这次读到的还不是结论：界面保持「检测中」，等落定的推送再读（不按旧的「待登录」说话、更不按它自动弹）。
 *  之前已经就绪的不算——别处重新检测时这个对话照样能用；正在登录（'login'）也不算检测，状态照显示，只是先不弹 */
export function acpUnsettled(p: AuthProbe | null | undefined): boolean {
  return p?.busy === 'checking' && p.status?.loggedIn !== true
}

/** 用户按发送时，新 agent 这一条放不放行。没装 / 要登录 / 要配置 = 拦：还能重查（`canRecheck`，每次按下只重查一次；按下时等着的那次
 *  本来就是真检测的，等到结论就算查过）→ 'recheck'（他可能刚在自己的终端里登好），重查过还是这样 → 'ask'（提醒去顶部那条）。
 *  就绪、读不到、检测失败、还没查、别家的结果 → 'go'：失败只提醒不拦，真起不来时开会话那一步会说原因 */
export function acpSendGate(auth: AuthProbe | null, cliId: string, canRecheck: boolean): 'go' | 'recheck' | 'ask' {
  const now = auth && !auth.unchecked && auth.cli === cliId ? acpReadingOf(true, auth).r : 'unknown'
  return now !== 'need' && now !== 'notInstalled' ? 'go' : canRecheck ? 'recheck' : 'ask'
}
