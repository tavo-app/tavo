import type { CliInfo } from '../../../../shared/agentChat.ts'
import type { I18nKey, T } from '../../../../shared/i18n/index.ts'
import type { AuthProbe } from './ompAuthProbe.ts'
import { acpUnsettled, probeAcp, type AcpProbeApi } from './acpAuthProbe.ts'
import { authProbeFor } from './authProbe.ts'
import { authUnread, probeCliAuth, setupEntries, type CliAuthProbeApi, type SetupEntryState } from './setupEntries.ts'
import { CLI_SETUP_CHANGED } from './cliSetupSignal.ts'
import { clearAutoOpened } from './setupAutoOpen.ts'

export interface CliMenuRow {
  cli: CliInfo
  /** 右侧那句状态，已按界面语言取好；准备好的、读不到的、首启确认前的、还没读到的新 agent 没有 */
  hint?: string
  /** 是不是这个对话此刻选中的那家（调用方据此给 `checked` + 对勾） */
  current: boolean
}

/** 要写出来的几种状态 → 词条；`ready`（准备好了）与 `unknown`（读不到）不写 */
const STATE_HINT: Partial<Record<SetupEntryState, I18nKey>> = {
  checking: 'chat.setup.detecting',
  needLogin: 'chat.setup.needLogin',
  needConfig: 'chat.setup.needConfig',
  notInstalled: 'chat.setup.notInstalled',
  runtimeMissing: 'chat.setup.runtimeMissing',
  checkFailed: 'chat.setup.checkFailed'
}

/** 每家一行，顺序跟传进来的一致（只能在终端用的也列：那是「有哪些可选」的信息源）。
 *  先后：只能在终端用（没装也这么写，同顶部提醒：装了也不能在对话里用，不劝装）> 首启确认前（`unchecked`）不标
 *  > `setupEntries` 的状态（没装：随包 = 运行文件缺失、其余 = 未安装；没查到 = 正在检测；明确未登录 / 未配置；没读到而且知道原因 = 检测失败，同顶部提醒；就绪 / 读不到又没有原因不标）。
 *  probes[id]：undefined = 还没查到；null = 读不到。**新 agent 还没读到时不写「正在检测」**：打开下拉只是读一眼已知状态，没有在检测它；
 *  主进程真的在检测时（读到的 `busy: 'checking'`）才写。 */
export function cliMenuRows(clis: readonly CliInfo[], probes: Readonly<Record<string, AuthProbe | null | undefined>>, selectedId: string | undefined, t: T): CliMenuRow[] {
  const states = new Map(setupEntries(clis, probes, selectedId).map((e) => [e.cli.id, e.state]))
  return clis.map((cli): CliMenuRow => {
    const current = cli.id === selectedId
    if (!cli.chatSupported) return { cli, hint: t('chat.setup.terminalOnly'), current }
    if (cli.available && (probes[cli.id]?.unchecked || (cli.acp && probes[cli.id] === undefined))) return { cli, current }
    const state = authUnread(cli, probes[cli.id]) ? 'checkFailed' : states.get(cli.id)
    const key = state && STATE_HINT[state]
    return key ? { cli, hint: t(key), current } : { cli, current }
  })
}

/** 打开下拉期间状态还会变的那一行：装好、能对话（只有这几家会被读 / 探测）。没装 / 运行文件缺失 / 只能在终端用打开期间不变 */
export function menuStatusLive(cli: CliInfo): boolean {
  return cli.available && cli.chatSupported
}

const FOLD_OVER = 5
/** 总数超过 5 家时收进末尾「更多 agent（n）」的那几家：没装的新 agent；当前选中的那家永不收，内置三家永不收（没装也不收）。没有要收的 = 空 */
export function foldedAgents(clis: readonly CliInfo[], selectedId: string | undefined): ReadonlySet<string> {
  return new Set(clis.length > FOLD_OVER ? clis.filter((c) => c.acp && !c.available && c.id !== selectedId).map((c) => c.id) : [])
}

/** 个人助理「⋯ › 用哪个 AI」那一行右侧写什么：还没开聊 = 同普通下拉的状态；聊着时这段的 CLI 换不了，装好能对话的行写
 *  「这段在用 / 下一段」（不标登录状态），没装 / 运行文件缺失 / 仅终端可用照写（那几行聊着时点不了）。nextId = 记下的下一段用哪个 */
export function assistantMenuHint(row: CliMenuRow, o: { inSession: boolean; nextId: string | undefined }, t: T): string | undefined {
  if (!o.inSession || !row.cli.available || !row.cli.chatSupported) return row.hint
  return row.current ? t('assistant.menu.aiNow') : row.cli.id === o.nextId ? t('assistant.menu.aiNext') : undefined
}

const TTL_MS = 10_000
/** value：这条最近一次查回来的结果（重查进行中时先留着上一次的，给 peek 用）；还没回来过就没有这个值 */
/** gen：这条是在哪一代起跑的（`CLI_SETUP_CHANGED` 一次加一代）——只复用、只回填当代的结果，信号之前起跑的请求回来也不写进缓存（同主进程 statusCache 的代数） */
interface MenuProbeEntry { at: number; gen: number; probe: Promise<AuthProbe | null>; done: boolean; value?: AuthProbe | null }
const cache = new Map<string, MenuProbeEntry>()
let generation = 0
const keyOf = (cli: CliInfo, acctId: string | undefined): string => `${cli.id}|${acctId || 'default'}`
/** 10 秒内能不能复用：同主进程 cliAuth 状态缓存的 keep（`installed && status !== null && !error`），再加上首启确认前的替身不算 */
const reusable = (p: AuthProbe | null | undefined): boolean => !!p && p.installed && p.status !== null && !p.error && !p.unchecked
/** 就绪 = 读到了且已登录 / 已配好（下拉里这一行不标） */
const isReady = (p: AuthProbe | null | undefined): boolean => reusable(p) && p?.status?.loggedIn === true

/** 新 agent 上次读到的状态，只给下次打开的第一帧当初值（不空一下再冒出来）；不当缓存用，打开时照样重读。
 *  「正在检测」不记（再打开时多半早查完了）；菜单关着时状态变了也不许留着旧的，见 `dropStaleOnPush` */
const acpSeen = new Map<string, AuthProbe | null>()

export interface AcpMenuApi {
  agentChat: AcpProbeApi['agentChat'] & { onAcpAuthChanged: (cb: (p: { cli: string }) => void) => () => void }
}

const pushHooked = new WeakSet<object>()
/** 主进程推了某家的状态变化：那家的旧初值扔掉，只作废、不读。同 `forgetUnreadyMenuProbes` 的办法，那边的信号是「配置变了」；新 agent 的状态还会被
 *  别的对话的检测、登录终端、会话改掉，那些不发「配置变了」。不用像内置三家那样留着就绪的：新 agent 那行没读到时本来就什么都不写，和就绪画出来一样。
 *  第一次真的读过新 agent 时才挂（之前没有东西可旧；一家都没有的人不多一个订阅），挂上就不摘——菜单关着的那段正是要听的 */
function dropStaleOnPush(chat: AcpMenuApi['agentChat']): void {
  if (pushHooked.has(chat)) return
  pushHooked.add(chat)
  chat.onAcpAuthChanged(({ cli }) => { acpSeen.delete(cli) })
}
/** 下拉开着期间看着这几家新 agent：装好的各读一次（'peek'，绝不起它的进程），收到它的推送只重读那一家；同一家后发的读先到时，先发的晚到作废。
 *  读到就绪且已落定：清掉这家「自动弹过登录」的记录（同 `probeMenuClis` 对 Claude / Codex；新 agent 的状态不分对话，口径一致）。
 *  put 给调用方合进这一屏的状态（只带这一家，别盖掉内置三家的）。一家新 agent 都没有：什么都不读、不订阅。返回退订 */
export function watchMenuAcp(clis: readonly CliInfo[], api: AcpMenuApi, put: (p: Record<string, AuthProbe | null>) => void): () => void {
  const asked = new Set(clis.filter((c) => c.acp && menuStatusLive(c)).map((c) => c.id))
  if (!asked.size) return () => {}
  dropStaleOnPush(api.agentChat)
  let live = true
  const turn = new Map<string, number>()
  const read = async (id: string): Promise<void> => {
    const mine = (turn.get(id) ?? 0) + 1
    turn.set(id, mine)
    const p = await probeAcp(id, 'peek', api).catch(() => null)
    if (!live || turn.get(id) !== mine) return
    if (acpUnsettled(p)) acpSeen.delete(id)
    else acpSeen.set(id, p)
    if (isReady(p) && !p?.busy) clearAutoOpened(id)
    put({ [id]: p })
  }
  for (const id of asked) void read(id)
  const off = api.agentChat.onAcpAuthChanged(({ cli }) => { if (asked.has(cli)) void read(cli) })
  return () => {
    live = false
    off()
  }
}

/** 查这几家的登录 / 配置状态（下拉打开时调一次）。只查 `menuStatusLive` 的内置几家，新 agent 归 `watchMenuAcp`；结果只含查了的那几家。
 *  acctId 原样交给 `probeCliAuth` 第四参（→ `cliAuth.check` 第三参；fresh 不带、走主进程缓存；provider-key 那支不看账号）。
 *  真查回来、还是当代的结果是「就绪」：顺手清掉这家「自动弹过配置」的记录（`setupAutoOpen.ts` 的 U1，同对话视图登录预检那一处；
 *  P2c-1 最终修正波补接）。10 秒内复用的缓存不再清（清只跟着真查回来的那一次），信号之前起跑的旧一代结果不清（同不回填缓存）。
 *  **只清 `cli-auth` 那几家**（终审 B-I1）：provider-key（ET-harness）在这里按「整体配好没有」查（`probeOmp(undefined)`），对话视图的预检和
 *  自动弹的判定却按这个对话选中的服务商查——整体配好、这个对话的服务商没配时，下拉说就绪、对话说待配置，在这里清就会每开一次下拉、再选又弹。
 *  它的清零只留在对话视图那一处（`autoOpenAfterProbe`，和判定同一个口径） */
export async function probeMenuClis(clis: readonly CliInfo[], acctId: string | undefined, api: CliAuthProbeApi, now: number): Promise<Record<string, AuthProbe | null>> {
  const asked = clis.filter((c) => menuStatusLive(c) && !c.acp)
  const got = await Promise.all(asked.map((cli) => {
    const key = keyOf(cli, acctId)
    const hit = cache.get(key)
    if (hit && hit.gen === generation && now - hit.at < TTL_MS && (!hit.done || reusable(hit.value))) return hit.probe
    const entry: MenuProbeEntry = { at: now, gen: generation, probe: probeCliAuth(cli, api, false, acctId), done: false, value: hit?.value }
    cache.set(key, entry)
    void entry.probe.then((p) => {
      if (entry.gen !== generation) return
      entry.value = p
      entry.done = true
      if (isReady(p) && authProbeFor(cli) === 'cli-auth') clearAutoOpened(cli.id)
    })
    return entry.probe
  }))
  return Object.fromEntries(asked.map((cli, i) => [cli.id, got[i]]))
}

/** 已经回来过的结果，同步取（不管过没过期、读没读到；ACV 开下拉那一帧拿它当初值，接着照常 `probeMenuForChat` 重查）：
 *  热缓存时第一帧就是结果，不闪「正在检测」；还没回来过的不给（那几行写「正在检测」，查回来再过渡成结果） */
export function peekMenuProbes(clis: readonly CliInfo[], acctId: string | undefined): Record<string, AuthProbe | null> {
  const out: Record<string, AuthProbe | null> = {}
  for (const cli of clis) {
    if (!menuStatusLive(cli)) continue
    const v = cli.acp ? acpSeen.get(cli.id) : cache.get(keyOf(cli, acctId))?.value
    if (v !== undefined) out[cli.id] = v
  }
  return out
}

/** 同 `probeMenuForChat` 的账号口径取 `peekMenuProbes` */
export function peekMenuProbesForChat(clis: readonly CliInfo[], selectedId: string | undefined, acctId: string | undefined): Record<string, AuthProbe | null> {
  return { ...peekMenuProbes(clis.filter((c) => c.id !== selectedId), undefined), ...peekMenuProbes(clis.filter((c) => c.id === selectedId), acctId) }
}

/** AgentChatView 打开下拉时调这个：选中的那家按这个对话的账号查；别家按默认账号查——账号是按 CLI 分的
 *  （`shared/accounts.ts`），这个对话绑的账号不属于别家，带过去主进程会回「账号不存在」、那家就成了读不到。 */
export async function probeMenuForChat(clis: readonly CliInfo[], selectedId: string | undefined, acctId: string | undefined, api: CliAuthProbeApi, now: number): Promise<Record<string, AuthProbe | null>> {
  const [mine, rest] = await Promise.all([
    probeMenuClis(clis.filter((c) => c.id === selectedId), acctId, api, now),
    probeMenuClis(clis.filter((c) => c.id !== selectedId), undefined, api, now)
  ])
  return { ...rest, ...mine }
}

/** 整份缓存清掉（测试与「从头来」用；配置变了的信号只作废没就绪的几条，见 `forgetUnreadyMenuProbes`） */
export function clearMenuProbeCache(): void {
  cache.clear()
  acpSeen.clear()
}

/** 登录 / 配置 / 安装刚完成（`CLI_SETUP_CHANGED`）：换一代——所有条目下次打开都重查，信号之前起跑、之后才回来的结果不回填；
 *  没就绪的几条（待登录 / 待配置 / 读不到 / 首启确认前 / 还在查的）连值一起扔掉：不再多写 10 秒「待登录」，那一行先写「正在检测」；
 *  已经就绪的留着值给 peek 当初值（那几行打开时不从「正在检测」重来），重查回来要是变了再过渡过去（ET 改服务商可能从就绪变待配置） */
export function forgetUnreadyMenuProbes(): void {
  generation++
  for (const [key, e] of cache) if (!isReady(e.value)) cache.delete(key)
  for (const [id, p] of acpSeen) if (!isReady(p)) acpSeen.delete(id)
}

const resetHooked = new WeakSet<object>()
/** 挂一次「配置变了就作废没就绪的下拉缓存」的监听。不在模块加载时挂（Node 里没有 window）；每个对话面板都会调，同一个目标只挂一次 */
export function initMenuProbeCacheReset(target: Pick<EventTarget, 'addEventListener'> | undefined = typeof window === 'undefined' ? undefined : window): void {
  if (!target || resetHooked.has(target)) return
  resetHooked.add(target)
  target.addEventListener(CLI_SETUP_CHANGED, forgetUnreadyMenuProbes)
}
