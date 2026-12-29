// 工作区软链扫描（ACP 通用化 P2b 任务 7，评审 S6；第 2 轮 NM2 / S2）：工作区里有 `keys -> ~/.ssh` 这类软链时，对根做 search
// 不该自动放行。会话层（`session.ts` 的 `makeAcpLive` 的 `open()`）只对宿主审批的声明（`approvals === 'host-policy'`，第三方）发起，
// omp 一次都不扫；扫描**异步**（`fs.promises`），不卡主进程，扫完之前那几个根按「没扫完」判（`acp/approvalPolicy.ts` 的 `linkScan`）。
//
// 口径：
//   · 从 realpath(根) 广度优先走，不跟着真目录名为 `.git` / `node_modules` 的进去（也不算没扫完：那是版本库 / 依赖自己的树，
//     对其中具体文件的读照旧按 realpath 判敏感；它们里面的软链这里看不见）
//   · 软链：realpath 落进敏感名单或装着名单里某一项（和宿主审批同一份，`approvalPolicy.ts` 的 `secretHolder`）→ 记下软链所在的路径；
//     指向根外的目录 → 跟进去接着扫（真路径去重防绕圈），在那里找到的同时记「经软链的写法」与「真路径」两种；悬空的不算；指回根里的不重复扫
//   · 上限：深度 ≤ 8、条目 ≤ 20000、耗时 ≤ 1000 ms。超出深度的目录、读不了的目录、超出条目 / 耗时时队列里还没走到的目录，都记成「没扫完的子树」
//   · 耗时管得住**每一次**文件系统调用（P2d）：挂住的网络盘上一次 readdir 可以永远不回来，光在两次调用之间看钟停不下来。到点就不等它、
//     照没扫完收尾；但那次调用还占着一个文件线程（总共才几个），结果里用 `settled` 说它什么时候真放开，`trackLinkScans` 据此在那之前不再扫这个根
//   · 每轮开始重扫一次（P2d，`session.ts` 的 runPrompt）：对话开着时新出现的软链，开会话那次看不见。重扫完之前旧结果不算数、按没扫完
// 各家搜索跟不跟软链没实测（P2d 交接 19），这里按「会跟」宁严。纯逻辑、只经注入的 fs 碰文件系统；electron-free（`acp/electronFree.test.ts` 钉着）。
import path from 'node:path'

import type { AcpLinkScan } from './approvalPolicy.ts'
import { secretHolder } from './approvalPolicy.ts'

/** 扫描上限（异步了，比 v2 的 3 / 2000 / 200ms 放宽） */
export interface LinkScanLimits { maxDepth: number; maxEntries: number; maxMs: number }
export const LINK_SCAN_LIMITS: Readonly<LinkScanLimits> = Object.freeze({ maxDepth: 8, maxEntries: 20000, maxMs: 1000 })

/** 不跟进去的真目录名 */
const SKIP_DIRS: ReadonlySet<string> = new Set(['.git', 'node_modules'])

/** 扫描只用这三个异步方法（产品传 `fs.promises`） */
export interface LinkScanFs {
  realpath(p: string): Promise<string>
  readdir(p: string, opts: { withFileTypes: true }): Promise<readonly { name: string; isDirectory(): boolean; isSymbolicLink(): boolean }[]>
  stat(p: string): Promise<{ isDirectory(): boolean }>
}

export interface LinkScanOptions {
  fs: LinkScanFs
  /** 所有可能的家目录（同宿主审批：`[homedir(), applicationHome()]`） */
  homes: readonly string[]
  platform: NodeJS.Platform
  limits?: Partial<LinkScanLimits>
  /** 测试拨钟用；缺省 Date.now */
  now?: () => number
}

/** 一个根的结果：路径都写在 realpath(根) 底下（经根外软链找到的另加真路径） */
export interface RootLinkScan {
  sensitive: string[]
  unscanned: string[]
  /** 到点时还有一次文件调用没回来：它真放开时兑现（不管成败）。没有这种调用就不带 */
  settled?: Promise<void>
}

/** 到点了，那次调用还没回来 */
const EXPIRED = Symbol('link-scan-expired')

interface Item {
  /** 读这个目录用的真路径 */
  real: string
  /** 在工作区里看到的写法（realpath(根) + 一路的名字） */
  shown: string
  depth: number
}

export async function scanSensitiveLinks(root: string, opts: LinkScanOptions): Promise<RootLinkScan> {
  const maxMs = opts.limits?.maxMs ?? LINK_SCAN_LIMITS.maxMs
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<typeof EXPIRED>((resolve) => { timer = setTimeout(() => resolve(EXPIRED), maxMs) })
  let hung: Promise<unknown> | undefined
  // 到点就回 EXPIRED，不再等这次调用（它晚到的成败由 race 接着，不会变成没人管的拒绝）
  const within = async <T>(call: Promise<T>): Promise<T | typeof EXPIRED> => {
    const r = await Promise.race([call, deadline])
    if (r === EXPIRED) hung = call
    return r
  }
  try {
    const found = await walk(root, opts, within)
    return hung ? { ...found, settled: hung.then(() => undefined, () => undefined) } : found
  } finally {
    clearTimeout(timer)
  }
}

async function walk(root: string, opts: LinkScanOptions, within: <T>(call: Promise<T>) => Promise<T | typeof EXPIRED>): Promise<{ sensitive: string[]; unscanned: string[] }> {
  const lim = { ...LINK_SCAN_LIMITS, ...opts.limits }
  const now = opts.now ?? Date.now
  const started = now()
  const sensitive: string[] = []
  const unscanned: string[] = []
  const mark = (list: string[], it: { real: string; shown: string }): void => {
    list.push(it.shown)
    if (it.real !== it.shown) list.push(it.real)
  }
  let realRoot: string
  try {
    const r = await within(opts.fs.realpath(root))
    if (r === EXPIRED) return { sensitive, unscanned: [root] }
    realRoot = r
  } catch {
    return { sensitive, unscanned: [root] }
  }
  const homes: string[] = []
  for (const h of opts.homes) {
    if (typeof h !== 'string' || !path.isAbsolute(h)) continue
    homes.push(h)
    try {
      const r = await within(opts.fs.realpath(h))
      // 家目录都问不出来：名单拼不全，这一趟不算数
      if (r === EXPIRED) return { sensitive, unscanned: [root] }
      homes.push(r)
    } catch {
      /* 家目录解不开就只按原样比 */
    }
  }
  const holdsSecret = secretHolder(homes, opts.platform)
  const inRoot = (p: string): boolean => p === realRoot || p.startsWith(realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep)
  const visited = new Set<string>([realRoot])
  const queue: Item[] = [{ real: realRoot, shown: realRoot, depth: 0 }]
  let entries = 0
  const overBudget = (): boolean => entries >= lim.maxEntries || now() - started >= lim.maxMs
  while (queue.length) {
    if (overBudget()) {
      for (const it of queue) mark(unscanned, it)
      break
    }
    const item = queue.shift() as Item
    /** 到点：手上这个目录和队列里剩下的都算没扫完 */
    const giveUp = (): { sensitive: string[]; unscanned: string[] } => {
      for (const it of [item, ...queue]) mark(unscanned, it)
      return { sensitive, unscanned }
    }
    let kids: Awaited<ReturnType<LinkScanFs['readdir']>>
    try {
      const r = await within(opts.fs.readdir(item.real, { withFileTypes: true }))
      if (r === EXPIRED) return giveUp()
      kids = r
    } catch {
      mark(unscanned, item)
      continue
    }
    for (const k of kids) {
      entries++
      // 一个目录读到一半超了：这个目录整个算没扫完（已记下的软链照算）
      if (entries > lim.maxEntries || now() - started >= lim.maxMs) {
        mark(unscanned, item)
        break
      }
      const child = { real: path.join(item.real, k.name), shown: path.join(item.shown, k.name), depth: item.depth + 1 }
      if (k.isSymbolicLink()) {
        let target: string
        try {
          const r = await within(opts.fs.realpath(child.real))
          if (r === EXPIRED) return giveUp()
          target = r
        } catch {
          continue // 悬空：跟不进去
        }
        if (holdsSecret(target)) {
          mark(sensitive, child)
          continue
        }
        if (inRoot(target) || visited.has(target)) continue
        let isDir = false
        try {
          const r = await within(opts.fs.stat(child.real))
          if (r === EXPIRED) return giveUp()
          isDir = r.isDirectory()
        } catch {
          continue
        }
        if (!isDir) continue
        visited.add(target)
        const followed = { real: target, shown: child.shown, depth: child.depth }
        if (followed.depth > lim.maxDepth) mark(unscanned, followed)
        else queue.push(followed)
        continue
      }
      if (!k.isDirectory() || SKIP_DIRS.has(k.name)) continue
      if (child.depth > lim.maxDepth) mark(unscanned, child)
      else queue.push(child)
    }
  }
  return { sensitive, unscanned }
}

/** 哪些根上留着一次没回来的文件调用（全应用共用，不分对话）：几个对话开在同一块挂住的网络盘上，各扫各的照样把文件线程占满 */
const stuck = new Map<string, Promise<void>>()

export interface LinkScanView {
  (current: readonly string[]): AcpLinkScan
  /** 一轮要开始了（P2d）：这些根重扫一遍，旧结果当场作废、扫完之前按没扫完。同一个根同时只有一次在扫：上一次还没完（或留着一次
   *  没回来的文件调用）就记着，等它真完了补一次 —— 每轮都新开一次的话，挂住的网络盘会把文件线程占满，整个应用读写文件都停住。
   *  `keepOld`：新结果出来之前接着用旧的（它自己接着干的那一段） */
  refresh(roots: readonly string[], opts?: { keepOld?: boolean }): void
}

/** 给会话层攒几个根的扫描：立刻对每个根发起 `scan(root)`（不等），返回一个现查的视图。
 *  视图收「这一刻的工作区根」：还没出结果的根（在扫的、或 open() 之后才出现、从没扫过的）**只把它自己**原样记进 `unscanned`，
 *  扫完的根照它的结果；扫描抛错 / 拒绝 → 那个根整个算没扫完。视图从不回 `pending`（修正第 1 轮，复核 Important 1：翻全局 pending
 *  会让会话中途新出现的附件暂存目录连带整个工作区的 search 都失去自动放行）——`pending` 只留给会话层压根没有视图的兜底。
 *  原样记的根可能是软链写法，`approvalPolicy.ts` 对落在工作区根上的 `unscanned` 项再按 realpath 记一份 */
export function trackLinkScans(roots: readonly string[], scan: (root: string) => Promise<RootLinkScan>): LinkScanView {
  const done = new Map<string, RootLinkScan>()
  const busy = new Set<string>()
  const again = new Set<string>()
  const run = async (root: string): Promise<void> => {
    const held = stuck.get(root)
    if (held) {
      // 还没出结果 = 整个根按没扫完；放开之后从头来一次
      await held
      again.delete(root)
      busy.delete(root)
      start(root, true)
      return
    }
    let settled: Promise<void> | undefined
    try {
      const r = await scan(root)
      settled = r.settled
      // 扫的途中又来了新的一轮：这份是那一轮之前的，不算数
      if (!again.has(root)) done.set(root, { sensitive: [...r.sensitive], unscanned: [...r.unscanned] })
    } catch {
      if (!again.has(root)) done.set(root, { sensitive: [], unscanned: [root] })
    }
    if (settled) {
      stuck.set(root, settled)
      await settled
      if (stuck.get(root) === settled) stuck.delete(root)
    }
    busy.delete(root)
    if (again.delete(root)) start(root, true)
  }
  const start = (root: string, keepOld = false): void => {
    if (!keepOld) done.delete(root)
    if (busy.has(root)) {
      again.add(root)
      return
    }
    busy.add(root)
    void run(root)
  }
  const refresh = (list: readonly string[], opts?: { keepOld?: boolean }): void => {
    for (const root of new Set(list)) start(root, opts?.keepOld)
  }
  refresh(roots)
  const view = (current: readonly string[]): AcpLinkScan => {
    const sensitive: string[] = []
    const unscanned: string[] = []
    for (const root of current) {
      const r = done.get(root)
      if (!r) {
        unscanned.push(root)
        continue
      }
      sensitive.push(...r.sensitive)
      unscanned.push(...r.unscanned)
    }
    return { pending: false, sensitive, unscanned }
  }
  return Object.assign(view, { refresh })
}
