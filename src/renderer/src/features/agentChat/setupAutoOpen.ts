import type { CliInfo } from '../../../../shared/agentChat.ts'
import type { AuthProbe } from './ompAuthProbe.ts'
import { authProbeFor } from './authProbe.ts'
import { setupEntries, type SetupEntry } from './setupEntries.ts'

const AUTO_OPENED_KEY = 'eas.agentChat.setupAutoOpened'

export type AutoOpenAction = 'setup' | 'install' | null

/** 「自动弹过」记录里这一条的键（P2c-1 任务 16 真机修正）。cli-auth 类（Claude / Codex）就是这家的 id，不看范围，行为同以前；
 *  provider-key 类（ET-harness）「就绪」是每个对话按自己选中的服务商算的（登录预检 `probeOmp(服务商)`），所以按服务商范围记：
 *  `id:服务商`；没选模型的对话按整体查，范围是整体 = id 本身——旧格式里的 `omp` 读出来就落在整体范围。
 *  只有同一范围的就绪才清：整体就绪的对话清不掉服务商没配那个对话的记录（真机四轮复现过：关一个 ET 对话的配置面板广播「配置变了」，
 *  画布上另一个没选模型的 ET 对话借机重查得就绪，原来按 CLI 记的 `omp` 被清掉，服务商没配的那个下次亲手选又弹） */
export function autoOpenKey(cli: Pick<CliInfo, 'id' | 'auth'>, scope?: string): string {
  return authProbeFor(cli) === 'provider-key' && scope ? `${cli.id}:${scope}` : cli.id
}

/** 新 agent「没装」自动弹安装说明的那一条（P2c-2 任务 4），和「没登录 / 没配好」（键就是 id）分开记：装好清这一条，就绪清那一条 */
const acpInstallKey = (id: string): string => `${id}:install`
/** 这一行该记 / 该看哪一条 */
function entryKey(e: SetupEntry, scope?: string): string {
  return e.cli.acp && e.state === 'notInstalled' ? acpInstallKey(e.cli.id) : autoOpenKey(e.cli, scope)
}

export interface AutoOpenInput {
  /** 这家此刻的一行（`setupEntryOf`）；只能在终端用的没有这一行 = null */
  entry: SetupEntry | null
  /** 是不是亲手选中的那一次 */
  handPicked: boolean
  /** 已经在会话里 */
  inSession: boolean
  /** 首启确认之前主进程回的「还没查」替身（`AuthProbe.unchecked`） */
  unchecked: boolean
  /** 探测回来时选中的还是这家 */
  stillSelected: boolean
  /** 已经自动弹过登录 / 配置的那几条（`readAutoOpened()`，键见 `autoOpenKey`） */
  opened: ReadonlySet<string>
  /** 服务商范围：provider-key 那支这次登录预检按哪个服务商查的（就是传给 `probeOmp` 的那个；不给 = 整体）。别的类型不看 */
  scope?: string
}

/** 要不要自动弹、弹哪种（自上而下，先中先出）：
 *  不是亲手选 / 在会话里 / 首启确认前 / 探测回来时已换了别家 / 没有这一行（只能在终端用）→ null；
 *  没装且能自动装（`!bundled && !!installCmd`）→ 'install'，每次都弹、不记录（U2）；
 *  待登录 / 待配置且这家（provider-key 类：这家的这个服务商范围）没自动弹过 → 'setup'（调用方随即 `markAutoOpened` 记下，U1）；
 *  新 agent（`cli.acp`）没装也是 'setup'、也只弹第一次：我们不替它装，弹的是安装说明（P2c-2 任务 4）；
 *  其余（运行文件缺失、没有自动安装方案、读不到、检测中、检测失败、已弹过、就绪）→ null。 */
export function shouldAutoOpenSetup(i: AutoOpenInput): AutoOpenAction {
  const e = i.entry
  if (!i.handPicked || i.inSession || i.unchecked || !i.stillSelected || !e || !e.cli.chatSupported) return null
  if (e.state === 'notInstalled' && !e.cli.acp) return !e.cli.bundled && !!e.cli.installCmd ? 'install' : null
  if (e.state === 'notInstalled' || e.state === 'needLogin' || e.state === 'needConfig') return i.opened.has(entryKey(e, i.scope)) ? null : 'setup'
  return null
}

/** 这家此刻的一行，取值同顶部提醒与下拉（`setupEntries`）。probe 不给 = 还没查：没装的当场就知道（不用等探测），装好的是「检测中」；
 *  只能在终端用的不在「AI 对话用哪家」里 → null */
export function setupEntryOf(cli: CliInfo, probe?: AuthProbe | null): SetupEntry | null {
  return setupEntries([cli], probe === undefined ? {} : { [cli.id]: probe }, cli.id)[0] ?? null
}

/** 已经自动弹过登录 / 配置的那几条（键见 `autoOpenKey`；旧格式只有 id，原样读出 = 那家 / 那家的整体范围）。
 *  存储坏了 / 被禁 / 形状不对：当作一家都没弹过 */
export function readAutoOpened(): ReadonlySet<string> {
  try {
    const raw = localStorage.getItem(AUTO_OPENED_KEY)
    const v: unknown = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

/** 记下「这一条自动弹过了」（键见 `autoOpenKey`）。**同步读-判-写**：已在集合里回 false——两个空对话同时第一次选中同一家，只有先到的弹。
 *  记不住（存储被禁 / 写满）也回 false：宁可只靠顶部提醒，也不每次选中都弹 */
export function markAutoOpened(key: string): boolean {
  try {
    const cur = readAutoOpened()
    if (cur.has(key)) return false
    localStorage.setItem(AUTO_OPENED_KEY, JSON.stringify([...cur, key]))
    return true
  } catch {
    return false
  }
}

/** 这一条配好了：清掉，以后又没配好、再亲手选中时再弹一次（U1）。两处探测得到「就绪」都调：对话视图的登录预检（下面的 `autoOpenAfterProbe`，
 *  键按 `autoOpenKey`：provider-key 类只清这个对话那个服务商范围的一条）、agent 下拉打开时真查回来的当代结果（`cliMenuStatus.ts` 的
 *  `probeMenuClis`，P2c-1 最终修正波补接，传的是 id）。**provider-key（ET-harness）只认对话视图那一处**（终审 B-I1）：下拉按「整体配好没有」查，
 *  判定按这个对话的服务商查，口径不同不能拿来清 */
export function clearAutoOpened(key: string): void {
  try {
    const cur = readAutoOpened()
    if (!cur.has(key)) return
    localStorage.setItem(AUTO_OPENED_KEY, JSON.stringify([...cur].filter((x) => x !== key)))
  } catch {
    // 清不掉只是以后又没配好时不再自动弹（顶部提醒照常），不是错误
  }
}

/** 登录探测回来那一下（AgentChatView 登录预检的 `.then`）：就绪 → 清掉这一条记录（provider-key 类只清同一个服务商范围的，`i.scope`）；
 *  再按 `shouldAutoOpenSetup` 判，'setup' 时同步记下（`markAutoOpened` 回 false = 别的对话已先弹，这里不弹）。回 true = 打开这家现有的配置面板。
 *  内置三家没装的不走这里（不用等探测，调用方当场按 `shouldAutoOpenSetup` 的 'install' 进安装）；
 *  新 agent 没装的走这里（列表就说没装的当场调，检测才发现没装的等探测回来），装着就清掉「没装弹过」那一条，以后卸了再弹一次 */
export function autoOpenAfterProbe(i: Omit<AutoOpenInput, 'opened'>): boolean {
  const e = i.entry
  if (!e) return false
  const key = entryKey(e, i.scope)
  if (e.state === 'ready') clearAutoOpened(key)
  if (e.cli.acp && e.state !== 'notInstalled') clearAutoOpened(acpInstallKey(e.cli.id))
  return shouldAutoOpenSetup({ ...i, opened: readAutoOpened() }) === 'setup' && markAutoOpened(key)
}
