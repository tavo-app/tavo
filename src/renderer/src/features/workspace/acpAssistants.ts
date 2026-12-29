// 设置 › AI 助手里新 agent 那几行的数据（ACP 通用化 P2c-2 任务 6）：读、查、听推送；怎么排在 `assistantRows.ts`，画在 `AcpAssistantRows.tsx`。
// 不碰 React、不读 window（api 由组件交进来），Node 里裸跑（acpAssistants.test.ts）。
//
// **进页、推送、关登录弹窗都只读**：`listClis` 与 `acpCatalog` 各问一次，装好的各 `peek` 一眼，绝不起第三方进程；这里只有「重新检测」才真的查（'force'），
// 没有「全部检测」。另一处会起的是登录面板：点开它而手里没有登录方式时（应用重启后就是这样），它自己查一次（`acpSetupFlow.ts` 的 choose）。
// 读 / 查一律走 `probeAcp`：它记着「检测说没装」，直接调 `acpPrecheck` 会把那句话绕没了，这一页就和下拉、顶部提醒说得不一样。
//
// **状态以 peek 为准，不是 `listClis` 里带的登录态**：那份列表主进程留一分钟，登好了再问一次还是旧的。收到推送先重取列表（装没装、有没有这一家），
// 再单独读那一家；同一家连着推好几次，读的时候只记一句「还要再读一次」。
// 读齐之前什么都不画，第一次画出来就定下每行的位置（`keepPlaces`）。
import type { AcpCatalogEntry, CliInfo } from '../../../../shared/agentChat.ts'
import { noteAcpListed, probeAcp, type AcpProbeApi } from '../agentChat/acpAuthProbe.ts'
import type { AuthProbe } from '../agentChat/ompAuthProbe.ts'
import { assistantRows, keepPlaces, placesOf, type AcpPlaces, type AcpRecent, type AcpRow, type AssistantRows } from './assistantRows.ts'

export interface AcpAssistantsApi {
  agentChat: AcpProbeApi['agentChat'] & {
    listClis: (opts?: { fresh?: boolean }) => Promise<CliInfo[]>
    acpCatalog: () => Promise<{ entries: AcpCatalogEntry[] }>
    onAcpAuthChanged: (cb: (p: { cli: string }) => void) => () => void
  }
}

export interface AcpAssistants {
  /** 此刻的行；没变就是同一个对象 */
  rows(): AssistantRows
  subscribe(fn: () => void): () => void
  /** 打开这一页：听推送、读一遍。返回关掉 */
  start(): () => void
  /** 点「重新检测」：现查列表，再真的检测一次 */
  recheck(id: string): Promise<void>
  /** 列表里还没有的那家：现查一次；还是没有 = undefined，那一行当没装 */
  find(id: string): Promise<CliInfo | undefined>
  /** 登录弹窗关了：再读一眼（不起进程） */
  reread(id: string): Promise<void>
}

export function createAcpAssistants(api: AcpAssistantsApi, recent: () => AcpRecent): AcpAssistants {
  const chat = api.agentChat
  const listeners = new Set<() => void>()
  let live = false
  let clis: readonly CliInfo[] = []
  let catalog: readonly AcpCatalogEntry[] = []
  let used: AcpRecent = { chosen: [] }
  const probes: Record<string, AuthProbe | null> = {}
  /** 这一页正在办的：check = 重新检测，find = 只是现查列表 */
  const working = new Map<string, 'check' | 'find'>()
  let places: AcpPlaces | undefined
  let rows: AssistantRows = { featured: [], more: [] }

  const marked = (r: AcpRow): AcpRow => {
    const doing = working.get(r.id)
    return doing ? { ...r, busy: true, ...(doing === 'check' ? { checking: true } : {}) } : r
  }
  const draw = (): void => {
    if (!places) return
    const now = keepPlaces(assistantRows(clis, catalog, used, probes), places)
    rows = { featured: now.featured.map(marked), more: now.more.map(marked) }
    for (const fn of listeners) fn()
  }

  let asked = 0
  let applied = 0
  /** 重取列表。现查的回来时，途中问到的缓存都比它旧，不许再盖回去 */
  const relist = async (fresh: boolean): Promise<readonly CliInfo[] | null> => {
    const mine = ++asked
    const list = await (fresh ? chat.listClis({ fresh: true }) : chat.listClis()).catch(() => null)
    if (!live || !list || (!fresh && mine <= applied)) return list
    applied = fresh ? asked : mine
    clis = list.filter((c) => c.acp)
    for (const c of clis) {
      noteAcpListed(c.id, c.available)
      if (!c.available) delete probes[c.id] // 再装上时从头读，不拿卸载之前的说话
    }
    draw()
    return list
  }

  const turn = new Map<string, number>()
  /** 只读一眼。said = 刚检测回来的那句：主进程没记下来时（检测本身没跑成）才用它 */
  const read = async (id: string, said?: AuthProbe | null): Promise<void> => {
    if (!live || !clis.find((c) => c.id === id)?.available) return
    const mine = (turn.get(id) ?? 0) + 1
    turn.set(id, mine)
    const now = await probeAcp(id, 'peek', api).catch(() => undefined)
    const probe = now ?? said ?? now
    if (!live || turn.get(id) !== mine || probe === undefined) return
    probes[id] = probe
    draw()
  }
  /** 正在重读的几家。`again` = 途中又来了消息：这次读到的可能已经旧了，读完再读一次（来多少次都只多这一次） */
  const rereading = new Map<string, { again: boolean; done: Promise<void> }>()
  const reread = (id: string): Promise<void> => {
    const now = rereading.get(id)
    if (now) {
      now.again = true
      return now.done
    }
    const job = { again: true, done: Promise.resolve() }
    rereading.set(id, job)
    const run = async (): Promise<void> => {
      try {
        while (job.again && live) {
          job.again = false
          await relist(false)
          await read(id)
        }
      } finally {
        rereading.delete(id)
      }
    }
    job.done = run()
    return job.done
  }

  const load = async (): Promise<void> => {
    const [, all] = await Promise.all([relist(false), chat.acpCatalog().catch(() => null)])
    catalog = all?.entries ?? []
    await Promise.all(clis.map((c) => read(c.id)))
    // 途中来过推送的那家，上面那次读可能被顶掉了（当场就返回）：等它重读完再定位置，不然登好了的一家整次打开都留在「更多」里
    await Promise.all([...rereading.values()].map((job) => job.done))
    if (!live) return
    used = recent()
    places = placesOf(assistantRows(clis, catalog, used, probes))
    draw()
  }

  const during = async <R>(id: string, what: 'check' | 'find', fn: () => Promise<R>): Promise<R | undefined> => {
    if (working.has(id)) return undefined
    working.set(id, what)
    draw()
    try {
      return await fn()
    } finally {
      working.delete(id)
      if (live) draw()
    }
  }
  /** 现查一次列表，拿这一家的；没有就当没装 */
  const lookUp = async (id: string): Promise<CliInfo | undefined> => {
    const cli = (await relist(true) ?? clis).find((c) => c.id === id)
    if (!cli) catalog = catalog.map((e) => (e.id === id ? { ...e, installed: false } : e))
    return cli
  }

  return {
    rows: () => rows,
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn) } },
    start: () => {
      live = true
      const off = chat.onAcpAuthChanged(({ cli }) => { void reread(cli) })
      void load()
      return () => { live = false; off() }
    },
    recheck: (id) => during(id, 'check', async () => {
      const cli = await lookUp(id)
      if (!live || !cli?.available) return // 现查说没装：不起它的进程，那一行已经写成「未安装」
      await read(id, await probeAcp(id, 'force', api).catch((): AuthProbe => ({ installed: true, status: null, error: '' })))
    }),
    find: (id) => during(id, 'find', () => lookUp(id)),
    reread
  }
}
