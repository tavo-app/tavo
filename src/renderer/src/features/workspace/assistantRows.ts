import type { AcpCatalogEntry, CliInfo } from '../../../../shared/agentChat.ts'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import { acpUnsettled } from '../agentChat/acpAuthProbe.ts'
import type { AuthProbe } from '../agentChat/ompAuthProbe.ts'
import { setupEntries, type SetupEntryState } from '../agentChat/setupEntries.ts'

/** `installed` = 装了、还不知道要不要登录（没检测过，或读不到） */
export type AcpRowState = 'ready' | 'login' | 'setup' | 'installed' | 'failed' | 'notInstalled' | 'unverified'
export interface AcpRow {
  id: string
  displayName: string
  docsUrl: string
  state: AcpRowState
  /** 已放出、列表里也有的才有；没有的点按钮时先现查一次列表 */
  cli?: CliInfo
  /** 主进程正在检测它，`state` 是检测之前的 */
  checking?: boolean
  /** 检测失败的原因，进「?」；它没给就是空串 */
  reason?: string
  /** 这一页自己在给它办事（重新检测 / 现查列表），按钮转圈（`acpAssistants.ts` 填） */
  busy?: boolean
}
export interface AssistantRows { featured: AcpRow[]; more: AcpRow[] }
/** last = 上次在对话里用的那家；chosen = 亲手选过的，按先后 */
export interface AcpRecent { last?: string; chosen: readonly string[] }

/** 右边那句状态。前几条和下拉、顶部提醒是同一条词（测试拿 `cliMenuRows` 的对着） */
export const ACP_ROW_STATE_TEXT: Record<AcpRowState, I18nKey> = {
  ready: 'settings.assistants.ready',
  login: 'chat.setup.needLogin',
  setup: 'chat.setup.needConfig',
  installed: 'settings.assistants.installed',
  failed: 'chat.setup.checkFailed',
  notInstalled: 'chat.setup.notInstalled',
  unverified: 'settings.assistants.unverified'
}

/** 那颗按钮写什么（每行只有一颗）。按下去做什么在 `AcpAssistantRows.tsx`。
 *  「重新检测」用这一页自己的那条：上面内置三家就是它，`chat.setupEntry.redetect` 的英文是另一种说法，同一列里不能两种都有 */
export const ACP_ROW_BUTTON: Record<AcpRowState, I18nKey> = {
  ready: 'settings.assistants.recheck',
  login: 'chat.setupEntry.login',
  setup: 'chat.setupEntry.start',
  installed: 'settings.assistants.recheck',
  failed: 'settings.assistants.recheck',
  notInstalled: 'chat.setupEntry.guide',
  unverified: 'chat.setupEntry.guide'
}

const STATE: Record<SetupEntryState, AcpRowState> = {
  ready: 'ready', needLogin: 'login', needConfig: 'setup', checkFailed: 'failed', notInstalled: 'notInstalled', runtimeMissing: 'notInstalled', unknown: 'installed', checking: 'installed'
}
/** 外面那两家按这个排，小的在前 */
const RANK: Record<AcpRowState, number> = { ready: 0, login: 1, setup: 1, installed: 2, failed: 2, notInstalled: 3, unverified: 4 }
const FEATURED = 2

/** 还没单独读过它时，用列表里带的那份登录态（上次会话 / 检测记下的）。没有记录 = null */
function listedProbe(cli: CliInfo): AuthProbe | null {
  const at = cli.acp?.authState ?? 'unknown'
  if (at === 'unknown') return null
  return at === 'ready' ? { installed: true, status: { loggedIn: true } } : { installed: true, status: { loggedIn: false }, need: at }
}

function stateOf(cli: CliInfo, read: AuthProbe | null | undefined): Pick<AcpRow, 'state' | 'checking' | 'reason'> {
  const probe = read === undefined ? listedProbe(cli) : read
  // 正在检测时按检测之前的状态算，另说一句「正在检测」：按钮不跟着换过去又换回来
  const [entry] = setupEntries([cli], { [cli.id]: probe && { ...probe, busy: undefined } }, undefined)
  const state = entry ? STATE[entry.state] : 'notInstalled'
  return {
    state,
    ...(cli.available && acpUnsettled(probe) ? { checking: true } : {}),
    ...(state === 'failed' ? { reason: probe?.error ?? '' } : {})
  }
}

/** probes = 这一页单独读到的（只读一眼，或点「重新检测」查回来的），比列表里带的新；没有那个键 = 还没读过 */
export function assistantRows(
  clis: readonly CliInfo[], catalog: readonly AcpCatalogEntry[], recent: AcpRecent, probes: Readonly<Record<string, AuthProbe | null | undefined>> = {}
): AssistantRows {
  const byId = new Map(clis.filter((c) => c.acp).map((c) => [c.id, c]))
  const released: AcpRow[] = []
  const unverified: AcpRow[] = []
  for (const { id, displayName, docsUrl, release, installed } of catalog) {
    const cli = byId.get(id)
    byId.delete(id)
    const row = { id, displayName, docsUrl }
    if (release !== 'released') unverified.push({ ...row, state: 'unverified' })
    else released.push(cli ? { ...row, cli, ...stateOf(cli, probes[id]) } : { ...row, state: installed ? 'installed' : 'notInstalled' })
  }
  // 目录没读成时，列表里放出的照样列
  for (const cli of byId.values()) released.push({ id: cli.id, displayName: cli.displayName, docsUrl: cli.acp?.docsUrl ?? '', cli, ...stateOf(cli, probes[cli.id]) })

  const used = (id: string): number => {
    const at = recent.chosen.indexOf(id)
    return id === recent.last ? -1 : at < 0 ? recent.chosen.length : at
  }
  // sort 是稳定的：剩下的按声明顺序
  released.sort((a, b) => RANK[a.state] - RANK[b.state] || used(a.id) - used(b.id))
  return { featured: released.slice(0, FEATURED), more: [...released.slice(FEATURED), ...unverified] }
}

/** 每家此刻在哪一块、第几行 */
export interface AcpPlaces { featured: readonly string[]; more: readonly string[] }
export const placesOf = (r: AssistantRows): AcpPlaces => ({ featured: r.featured.map((x) => x.id), more: r.more.map((x) => x.id) })

/** 页面开着时行不挪位置，只换上面写的：在「更多」里登好一家就蹿到外面去的话，正要点的按钮会从手底下跑掉，登录弹窗关上后焦点也没处回。
 *  下次打开这一页再按新状态排。开着时才冒出来的接在「更多」最后 */
export function keepPlaces(now: AssistantRows, held: AcpPlaces): AssistantRows {
  const left = new Map([...now.featured, ...now.more].map((r) => [r.id, r]))
  const take = (ids: readonly string[]): AcpRow[] => ids.flatMap((id) => {
    const row = left.get(id)
    left.delete(id)
    return row ? [row] : []
  })
  const featured = take(held.featured)
  return { featured, more: [...take(held.more), ...left.values()] }
}
