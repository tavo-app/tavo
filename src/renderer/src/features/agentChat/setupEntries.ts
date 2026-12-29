// 未配置时的渐进式配置入口（2026-10-25）：选中的 CLI 明确未登录 / 未配置时，空态不再常驻整片配置区，
// 改成「每家一行：Logo / 名称 / 状态 / 一个按钮」，点哪行就进哪家**现有**的授权面板（OmpSetupPanel / CliSetupPanel）。
// 原型：docs/prototypes/2026-10-25-et-provider-topbar-demo.html；交接：docs/handoff/2026-10-25-et-provider-progressive-setup.md。
//
// 纯逻辑：不读 window（探测的 api 由调用方注入），`node --test` 裸跑；横幅「?」里的文案取自 i18n store 的 `t`（Node 里没有 window 时退回中文）。
// **不按 CLI 名字分支**（AgentChatView 文件头的规矩）：分流只看 auth 能力位，排除式写法同 AgentChatView 的预检。
import type { CliInfo } from '../../../../shared/agentChat.ts'
import type { ChatView } from '../../../../shared/chatReduce.ts'
import { joinSentences } from '../../../../shared/i18n/joinSentences.ts'
import { getLang, t } from '../../i18n.ts'
import { probeOmp, type AuthProbe, type OmpAuthProbeApi } from './ompAuthProbe.ts'
import { acpUnsettled, probeAcp, type AcpProbeApi } from './acpAuthProbe.ts'
import { acpReadingOf } from './acpSetupFlow.ts'
import { authProbeFor, runAuthProbe } from './authProbe.ts'

/** `checkFailed`（检测失败）：新 agent（`cli.acp`）的检测要真的把那家程序跑起来握手，跑不通就是它。内置三家在 `setupEntries` 里读出错照旧是 `unknown`
 *  （项目 Bot 那两处照它画），顶部提醒与下拉另用 `authUnread` 认出「没读到、而且知道原因」，也说成检测失败 */
export type SetupEntryState = 'checking' | 'ready' | 'needConfig' | 'needLogin' | 'notInstalled' | 'runtimeMissing' | 'unknown' | 'checkFailed'
/** setup = 打开这家现有的授权面板；install = 走原安装链路；use = 已就绪，切过去用；null = 没有可做的 */
export type SetupEntryAction = 'setup' | 'install' | 'use' | null
export interface SetupEntry { cli: CliInfo; state: SetupEntryState; action: SetupEntryAction; current: boolean }

/** 新 agent（`cli.acp`）此刻的状态（P2c-2 任务 4），下拉、顶部提醒、自动弹三处共用。probe：undefined = 还没读过；null = 读不到。
 *  没装看列表（`cli.available`）或检测结果，不看只读状态（见 acpAuthProbe.ts）；主进程正在检测、这次还不是结论的算「检测中」，
 *  不拿旧的「待登录」说话；要登录还是要配置看 `need`（主进程按它报的登录方式分好的），不看 provider-key */
function acpEntryState(cli: CliInfo, probe: AuthProbe | null | undefined): SetupEntryState {
  if (!cli.available || probe?.installed === false) return 'notInstalled'
  if (probe === undefined || acpUnsettled(probe)) return 'checking'
  // 一次探测说明什么只在 `acpReadingOf` 判一遍（登录面板、发送拦截也用它），这里只换成行上的说法
  const now = acpReadingOf(cli.available, probe)
  if (now.r === 'need') return now.need === 'setup' ? 'needConfig' : 'needLogin'
  return now.r === 'failed' ? 'checkFailed' : now.r
}
/** 新 agent 这几种有「打开面板」可做：没装（看安装说明）/ 待登录 / 待配置 */
const acpNeedsPanel = (state: SetupEntryState): boolean => state === 'notInstalled' || state === 'needLogin' || state === 'needConfig'

/** 内置三家这次没读到登录状态，而且知道原因（查询超时 12 秒、命令起不来；主进程 `cliAuth` 给的 `error`）。读到了、命令不在、首启确认前、
 *  别家的结果、认不出输出（没有原因）都不算。**只提醒，不拦发送**：读不到不等于没登录 */
export function authUnread(cli: CliInfo | null, auth: AuthProbe | null | undefined): boolean {
  return !!cli && !cli.acp && cli.available && cli.chatSupported && !!auth && !auth.unchecked && auth.cli === cli.id && auth.installed && auth.status === null && !!auth.error
}

/** 每家一行，顺序跟 listClis 一致；只能在终端用的不列（这里是「AI 对话用哪家」）。
 *  probes[id]：undefined = 还没查到；null = 读不到（不当成已登录，也不当成未登录）。
 *  新 agent（`cli.acp`）另走 `acpEntryState`；「重新检测」不在这里给（`SetupEntryAction` 没有它，顶部提醒由 `bannerEntryOf` 给） */
export function setupEntries(clis: readonly CliInfo[], probes: Readonly<Record<string, AuthProbe | null | undefined>>, selectedId: string | undefined): SetupEntry[] {
  return clis.filter((c) => c.chatSupported).map((cli): SetupEntry => {
    const current = cli.id === selectedId
    if (cli.acp) {
      const state = acpEntryState(cli, probes[cli.id])
      return { cli, state, action: acpNeedsPanel(state) ? 'setup' : state === 'ready' && !current ? 'use' : null, current }
    }
    const installable = !cli.bundled && !!cli.installCmd
    if (!cli.available) return cli.bundled
      ? { cli, state: 'runtimeMissing', action: null, current }
      : { cli, state: 'notInstalled', action: installable ? 'install' : null, current }
    const probe = probes[cli.id]
    if (probe === undefined) return { cli, state: 'checking', action: null, current }
    if (probe === null || probe.status === null) return { cli, state: 'unknown', action: 'setup', current }
    if (probe.installed === false) return { cli, state: 'notInstalled', action: installable ? 'install' : null, current }
    if (probe.status.loggedIn === false) return { cli, state: cli.auth === 'provider-key' ? 'needConfig' : 'needLogin', action: 'setup', current }
    return { cli, state: 'ready', action: current ? null : 'use', current }
  })
}

export function showSetupEntries(o: { selected: CliInfo | null; blockedByAuth: boolean; inSession: boolean; assistant?: boolean }): boolean {
  return !!o.selected && o.selected.available && o.selected.chatSupported && o.blockedByAuth && !o.inSession
}

/** 顶部提醒（`ChatSetupBanner`）的状态：沿用 `SetupEntryState`，另加只有横幅才有的三种（off = 这个对话那家新 agent 现在没打开，`CliInfo.off`） */
export type BannerEntryState = SetupEntryState | 'terminalOnly' | 'listError' | 'off'
/** 横幅上那一颗按钮：setup = 打开这家现有的授权面板；install = 走原安装链路；redetect = 走现有的「重新检测」；
 *  reconnect = 会话在等登录、人已经在别处登好了，让这个会话重连（只有 `sessionAuthBanner` 给）；null = 没有按钮 */
export type BannerEntryAction = 'setup' | 'install' | 'redetect' | 'reconnect' | null
/** help = 「?」里那句，已按当前界面语言取好；没有就不出「?」 */
export interface BannerEntry { cli: CliInfo | null; state: BannerEntryState; action: BannerEntryAction; help?: string }

/** 顶部提醒说哪件事（P2c-1 任务 13）。原来只有黄色设置卡（`StartupSetupCard`）才管的几种情况——未安装（能 / 不能自动装）、
 *  随包运行文件缺失、只能在终端用、列表出错——也由它接住；「?」里的词条从黄卡搬来（descInstallable + draftKept / descNoAuto /
 *  descBundledMissing / scopeNote 或 descNoChat）；列表出错用 discoveryError 原文——它本来就是 AgentChatView 按界面语言取好的一句话，不是日志。
 *  先后：检测中 > 列表出错（可能没有选中项）> 没选中 > 没打开（试验开关关着，P2d 任务 4：对话留在原处，重新检测 = 打开之后接着聊）> 只能在终端用（没装也不劝装：装了也不能在对话里用）> 没装（随包的 = 运行文件缺失）
 *  > 没读到登录状态而且知道原因（`authUnread`，2026-12-10）> 明确未登录 / 未配置；其余（就绪、读不到又没有原因、还没查、首启确认前 `auth.unchecked`、别家的结果）都不出。
 *  **列表出错压过待登录 / 待配置是有意的**（任务 13 复核，主会话已认）：listClis 读取抛错时 AgentChatView 不清旧的 auth，
 *  今天横幅这时仍说「待登录 + 登录」、错误被藏着；列表都没读成，那份登录态可能是旧的，说「检测出错 + 重新检测」更对。
 *  按钮：没装又没有自动安装方案也给「重新检测」（descNoAuto 本来就说「装好后再点击重新检测」；一句原因 + 一个有用的按钮）；只有「只能在终端用」没有按钮。
 *  登录态那支与 AgentChatView 的 `blockedByAuth` 同一判据（结果得属于当前这家），所以内置三家「装好且能对话」、列表没出错、读到了登录状态时出不出、出什么
 *  和今天 `showSetupEntries` + `setupEntries` 取当前那家逐项相同（测试钉着）。
 *  新 agent（`cli.acp`，P2c-2 任务 4）：没装 / 待登录 / 待配置 → 打开它的面板（按钮字在 `ChatSetupBanner`：安装说明 / 登录 / 开始配置）；
 *  检测失败 → 重新检测，「?」里是它给的原因（没给就一句兜底）；就绪 / 读不到 / 还没落定不出。
 *  只算空态：会话中那支本来就不画横幅，这里不管会话。只看能力位（能自动装 = `!bundled && !!installCmd`），不按名字判。 */
export function bannerEntryOf(o: { selected: CliInfo | null; auth: AuthProbe | null; detecting: boolean; discoveryError: string | null }): BannerEntry | null {
  const { selected: cli, auth } = o
  if (o.detecting) return null
  if (o.discoveryError) return { cli, state: 'listError', action: 'redetect', help: o.discoveryError }
  if (!cli) return null
  if (cli.off) return { cli, state: 'off', action: 'redetect', help: t('chat.setup.offHelp', { agent: cli.displayName }) }
  if (!cli.chatSupported) return { cli, state: 'terminalOnly', action: null, help: cli.scopeNote || t('chat.setup.descNoChat') }
  if (cli.acp) {
    const mine = auth && !auth.unchecked && auth.cli === cli.id ? auth : null
    const state = acpEntryState(cli, mine)
    if (state === 'checkFailed') return { cli, state, action: 'redetect', help: mine?.error || t('chat.view.detectIncomplete') }
    return acpNeedsPanel(state) ? { cli, state, action: 'setup' } : null
  }
  if (!cli.available) {
    if (cli.bundled) return { cli, state: 'runtimeMissing', action: 'redetect', help: t('chat.setup.descBundledMissing') }
    const installable = !cli.bundled && !!cli.installCmd
    return installable
      ? { cli, state: 'notInstalled', action: 'install', help: joinSentences([t('chat.setup.descInstallable'), t('chat.setup.draftKept')], getLang()) }
      : { cli, state: 'notInstalled', action: 'redetect', help: t('chat.setup.descNoAuto') }
  }
  if (authUnread(cli, auth)) return { cli, state: 'checkFailed', action: 'redetect', help: t('chat.setup.authUnread', { error: auth?.error ?? '' }) }
  const blocked = !!auth && !auth.unchecked && auth.cli === cli.id && auth.installed && auth.status?.loggedIn === false
  return blocked ? { cli, state: cli.auth === 'provider-key' ? 'needConfig' : 'needLogin', action: 'setup' } : null
}

/** 会话**里**那条顶部提醒（P2c-2 任务 5）：会话报了「要登录 / 要配置」（`view.authNeed`，只有新 agent 会推）才出，别的一律 null。
 *  「?」里是它自己的原话；readyElsewhere = 主进程说这家已经登好了、这个会话却还停着（在别的对话或它自己的终端里登的）→ 按钮换成「重新连接」。
 *  只提醒，不自己弹面板：会话跑到一半跳出个弹窗会打断正在看的东西 */
export function sessionAuthBanner(o: { cli: CliInfo | null; authNeed: ChatView['authNeed']; readyElsewhere: boolean }): BannerEntry | null {
  const { cli, authNeed } = o
  if (!cli?.acp || !authNeed) return null
  const state = authNeed.need === 'setup' ? 'needConfig' : 'needLogin'
  if (o.readyElsewhere) return { cli, state, action: 'reconnect', help: t('chat.acp.setup.reconnectHelp', { agent: cli.displayName }) }
  return { cli, state, action: 'setup', ...(authNeed.message ? { help: authNeed.message } : {}) }
}

/** 项目 Bot 的两处（新建 Bot 对话框、Bot 对话面板）拿 `setupEntries()` 给的那条接顶部横幅（Bot 协作流程那次合并，经 `useCliSetupEntries`）；
 *  横幅自 P2c-1 任务 14 起只收 `BannerEntry`、给它的每一条都照画。这里照原来横幅的口径换一下：没有可做的（action 为空）
 *  或已就绪切过去用（use）不出（原来横幅见 action 为空就不画，Bot 那两处也都排除了 use）；setup / install 原样带过去，状态同名，不带「?」。 */
export function bannerOfSetupEntry(e: SetupEntry | null | undefined): BannerEntry | null {
  if (!e || !e.action || e.action === 'use') return null
  return { cli: e.cli, state: e.state, action: e.action }
}

export interface CliAuthProbeApi extends OmpAuthProbeApi {
  cliAuth: { check: (cli: never, fresh?: boolean, accountId?: string) => Promise<AuthProbe | null> }
  agentChat: OmpAuthProbeApi['agentChat'] & AcpProbeApi['agentChat']
}

/** 查一家的登录 / 配置状态，分流照 `authProbe.ts`（与 AgentChatView 的预检共用）：provider-key 走 omp 状态（不带 provider = 看整体是否配好），
 *  通用 ACP agent 只读主进程已知的（'peek'，不起它的进程；**绝不调 cliAuth.check**，它对不认识的 id 会抛），其余走 cliAuth.check
 *  （主进程 10 秒缓存 + 并发合并，多个节点同时查不会多起进程）。查询崩了按读不到（null）处理。
 *  fresh：登录结果回来后的显式重查绕过主进程那份「未登录」旧缓存（`useCliSetupEntries`，Bot 那次合并）；默认 false 走缓存。
 *  acctId（多账号，P2c-1 任务 15）：传给 cliAuth.check 第三参，按这个账号查；不给 = 默认账号。provider-key 那支没有账号。 */
export async function probeCliAuth(cli: CliInfo, api: CliAuthProbeApi, fresh = false, acctId?: string): Promise<AuthProbe | null> {
  try {
    return await runAuthProbe(authProbeFor(cli), { providerKey: () => probeOmp(undefined, api), cliAuth: () => api.cliAuth.check(cli.id as never, fresh, acctId), acp: () => probeAcp(cli.id, 'peek', api) })
  } catch {
    return null
  }
}
