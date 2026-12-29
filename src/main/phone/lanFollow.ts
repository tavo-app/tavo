import { inNets, type Net } from './netHint.ts'

/** 谁要用：已配对的手机经隧道来了 / 用户打开了手机面板 / 服务启动时该开、但那一刻没开成 */
export type LanIntent = 'phone' | 'panel' | 'start'

export interface FollowInput {
  /** 局域网口现在开在哪个地址上；null = 关着 */
  bound: string | null
  /** 上一次开着的地址（关掉之后还记着，「同一个地址回来了」靠它认）；从没开过为 null */
  lastBound: string | null
  /** 这一轮看到的能监听的地址，最可能的排第一 */
  candidates: readonly string[]
  /** 这份候选已经连续看到几轮（observe 给的）。关、以及没人要用时的自己开，都要 ≥ 2：网络抖一下不动 */
  stableTicks: number
  /** 此刻有没有人要用（调用方负责让它过期）；没有为 null */
  intent: LanIntent | null
  /**
   * 「有人要用」只许开在这几个地址上（candidates 的子集）：手机报了自己连着哪些网络时，是落在那些网络里的地址。
   * 不给 = 不限（面板、启动、旧版 App）。给了空表 = 这个人不在电脑现在连着的任何网络上，当没人要用。
   * **只管「因为有人要用而开」这一条**：要不要关、同一个地址回来了要不要自己开，都不看它
   */
  intentCandidates?: readonly string[]
}

export type FollowAction =
  | { do: 'none' }
  | { do: 'close' }
  | { do: 'open'; host: string; why: 'returned' | LanIntent }

/** 关口、和没人催时自己开口，都要连续看到同一份候选这么多轮 */
const STABLE = 2

/**
 * 这一轮该做什么。只回答一步：该关的时候只说关，关完由调用方带着新状态再问一次（那时才轮到「要不要在新地址上开」）。
 */
export function decideFollow(i: FollowInput): FollowAction {
  if (i.bound) {
    if (i.candidates.includes(i.bound)) return { do: 'none' }
    return i.stableTicks >= STABLE ? { do: 'close' } : { do: 'none' }
  }
  if (i.candidates.length === 0) return { do: 'none' }
  const known = i.lastBound && i.candidates.includes(i.lastBound) ? i.lastBound : null
  // 有人要用：马上开，不等去抖（手机 / 人正等着）。上次那个地址还在就优先它——手机手里记着的多半就是它
  if (i.intent) {
    // 许可的地址只认这一轮候选里有的：开的地址一定出自电脑此刻的网卡表，不管调用方给了什么
    const pool = i.intentCandidates ? i.intentCandidates.filter((h) => i.candidates.includes(h)) : i.candidates
    if (pool.length) return { do: 'open', host: known && pool.includes(known) ? known : pool[0], why: i.intent }
    // 要用的那台手机不在电脑现在连着的任何网络上：不替它开，往下按「没人要用」走
  }
  // 没人要用：只有「上次那个地址回来了」才自己开；别的地址（一个新网络）不开
  if (known && i.stableTicks >= STABLE) return { do: 'open', host: known, why: 'returned' }
  return { do: 'none' }
}

/**
 * 连着 `fails` 次没开成之后，隔多久再试。开不成多半是换网络那一刻新地址还没就绪，等一下就好；
 * 但也可能一直开不成，而催它开的信号很密（手机走隧道时每个请求都算一次「有人要用」）——
 * 不隔开的话就是每秒撞一次、每次往日志里写一笔。5 秒起、每次翻倍、封顶 5 分钟；候选变了或开成了由调用方清零。
 */
export function retryWaitMs(fails: number): number {
  if (!(fails > 0)) return 0
  return Math.min(5_000 * 2 ** Math.min(fails - 1, 10), 300_000)
}

// ── 跟随器 ────────────────────────────────────────────────────────
// 把上面的规矩和「意图多久算数、开不成隔多久再试、什么时候留痕」串成一个不碰 electron 的状态机，
// 真的网卡表 / 监听 / 留痕由 index.ts 注入。单独成型是为了能按行为测（假时钟、假网卡表）——这一段的错都错在顺序和时间上。

/** 去开一次的结果。`cancelled` = 还没出结果就被关掉 / 顶掉了，不算失败 */
export type OpenResult = 'open' | 'failed' | 'cancelled'
/** 局域网口没开的原因，界面照它写一句话 */
export type LanNote = 'opening' | 'idle' | 'public' | 'no-address'

export interface FollowerDeps {
  now(): number
  /** 这一刻的网卡表：能监听的地址（最可能的排第一）、候选一共几个（一个能监听的都没有时用它分清「没连网」和「公网地址」） */
  look(): { listen: string[]; all: number }
  /** 局域网口现在开在哪个地址上；关着、或还在开 = null */
  bound(): string | null
  /** 正在开，还没出结果 */
  opening(): boolean
  /** 去 host 上开。结果**一定回调一次** */
  open(host: string, done: (r: OpenResult) => void): void
  close(): void
  /** 留痕：`open|<原因>|<地址>` / `close|gone|<地址>` */
  audit(detail: string): void
  /** 界面该刷新了 */
  changed(): void
}

export interface LanFollower {
  /** 服务起来了。`lanUp` = 局域网口这一刻已经开着；没开着（正在开、或此刻没有地址）就记一个限时的「启动」理由 */
  begin(lanUp: boolean): void
  /** 服务关了：什么都不记得 */
  end(): void
  /** 定时的那一轮。**去抖的轮数只在这里加一**，别从别处多叫（见 index.ts 的 FOLLOW_MS） */
  tick(): void
  /**
   * 有人要用：已配对的手机经隧道来了 / 人在面板上要用。这一下去开了就返回结果，没去开返回 null。
   * `nets` 和 `device` 只对手机有意义：`nets` 是它报的「我现在连着哪些私有网络」（netHint.ts）——`null` / 不给 = 没报（旧版 App），不限；
   * 给了 = 只在落在这些网络里的地址上开；空表 = 手机不在任何私有网络上，这一下不算有人要用。`device` = 哪台手机（按它分开记）
   */
  want(kind: 'phone' | 'panel', nets?: readonly Net[] | null, device?: string): Promise<OpenResult> | null
  /** 局域网口开成了（不管是谁发起的）：记下地址 */
  opened(host: string): void
  /** 没开的原因；开着为 null */
  note(): LanNote | null
}

/** 「有人要用」多久之内算数：手机经隧道来过一次请求、或人在面板上要用过一次之后的这段时间里，口关着就去开 */
export const INTENT_TTL_MS = 60_000
/** 「启动时该开、那一刻没开成」多久之内还补。够开机时应用先于 Wi-Fi 起来的那点时间差就行——
 *  **别改成不过期**：应用在没网（或只有公网地址）时启动，几天后笔记本第一次连上咖啡馆的网络，就会在那里开口，
 *  那已经不是「启动」，是换到了一个没人要用的新网络（独立评审 2026-11-27） */
export const START_TTL_MS = 180_000
/** 自动来的信号最密多久看一次网卡表（手机走隧道时每个请求都算一次「有人要用」） */
const LOOK_GAP_MS = 1_000

export function createLanFollower(d: FollowerDeps): LanFollower {
  let seen: Seen | null = null
  /** 局域网口上一次开在哪个地址上（「同一个地址回来了」靠它认）。只在内存里 */
  let lastBound: string | null = null
  /** 「启动时该开、那一下没开成」是什么时候的事；补上了、或者没有这回事为 null */
  let startAt: number | null = null
  /** 最近一次「人在面板上要用」。和「启动」、和下面手机那条都分开记：一样还算数时来的信号也要记下，它过期之后别的照样算数 */
  let panel: { at: number; n: number } | null = null
  /** 最近经隧道来过的手机，**按设备分开记**（来的时刻、次序、它报的网络；没报 = null，不限）。只记一条的话，
   *  两台手机一起用时后来的那台会把前一台冲掉——在别的网络上的那台把就在这个网络上的那台的「有人要用」盖掉（独立评审 2026-11-27） */
  let phones = new Map<string, { at: number; n: number; nets: readonly Net[] | null }>()
  /** 面板和手机谁后来：按来的次序编号，不按时间比（同一毫秒里先后来的两下，时间分不出先后） */
  let seq = 0
  let lookAt = 0
  let counts = { listen: 0, all: 0 }
  /** 连着没开成几次、最近一次什么时候、当时是哪份网卡表。网卡表变了、开成了、或人来点了，就从头算 */
  let fail = { n: 0, at: 0, sig: '' }
  const reset = (): void => {
    seen = null
    lastBound = null
    startAt = null
    panel = null
    phones = new Map()
    seq = 0
    lookAt = 0
    counts = { listen: 0, all: 0 }
    fail = { n: 0, at: 0, sig: '' }
  }

  const note = (): LanNote | null => {
    if (d.bound()) return null
    if (d.opening()) return 'opening'
    return counts.listen ? 'idle' : counts.all ? 'public' : 'no-address'
  }
  /**
   * 此刻算数的理由，连同「只许开在哪些地址上」（不限就没有 only）。
   * 「启动」还算数时记成启动：它是先发生的那个，留痕照实写。面板和手机都算数时取后来的那一次——
   * 除非手机那边一个地址都对不上：那就按面板那一次办（人在电脑前要用，不看手机报了什么）。
   * 几台手机都还算数时：有一台没报网络（旧版 App / 网页版）就不限；都报了，落在任何一台报的网络里的地址都行。
   * 手机对不上、面板也没人要用：返回 only 为空表的 'phone'，decideFollow 会按没人要用处理
   */
  const liveIntent = (now: number, listen: readonly string[]): { why: LanIntent; only?: string[] } | null => {
    if (startAt !== null && now - startAt <= START_TTL_MS) return { why: 'start' }
    const pa = panel && now - panel.at <= INTENT_TTL_MS ? panel : null
    const live = [...phones.values()].filter((p) => now - p.at <= INTENT_TTL_MS)
    if (!live.length) return pa ? { why: 'panel' } : null
    const only = live.some((p) => p.nets === null) ? undefined : listen.filter((a) => live.some((p) => inNets(a, p.nets ?? [])))
    if (pa && (pa.n > Math.max(...live.map((p) => p.n)) || (only && only.length === 0))) return { why: 'panel' }
    return only ? { why: 'phone', only } : { why: 'phone' }
  }
  const opened = (host: string): void => {
    lastBound = host
    // 启动时该开的那一次开成了（不管是 start 自己开的，还是后来补上的）：这个理由用掉了
    startAt = null
  }

  /** 看一眼网卡表，照 decideFollow 的结论关 / 开。这一下去开了就返回结果 */
  function run(tick: boolean): Promise<OpenResult> | null {
    const before = note()
    const look = d.look()
    counts = { listen: look.listen.length, all: look.all }
    seen = observe(seen, look.listen, tick)
    // 「为什么没开」跟着网卡表变（连上 Wi-Fi、换到公网地址的网络……）：变了就通知一次，不等别的事顺带
    if (note() !== before) d.changed()
    if (d.opening()) return null // 上一次开还没出结果
    const now = d.now()
    const want = liveIntent(now, look.listen)
    const bound = d.bound()
    const rest = { lastBound, candidates: look.listen, stableTicks: seen.ticks, intent: want?.why ?? null, ...(want?.only ? { intentCandidates: want.only } : {}) }
    let act = decideFollow({ bound, ...rest })
    if (act.do === 'close') {
      d.close()
      d.audit(`close|gone|${bound ?? ''}`)
      d.changed()
      // 关完带着新状态再问一次：有人要用，就接着在新地址上开
      act = decideFollow({ bound: null, ...rest })
    }
    if (act.do !== 'open') return null
    // 同一份网卡表上刚失败过：隔一会儿再试（越失败隔得越久）。定时那一轮和手机的催促都守这个间隔
    const sig = seen.sig
    if (fail.n && fail.sig === sig && now - fail.at < retryWaitMs(fail.n)) return null
    const { host, why } = act
    return new Promise((resolve) => {
      let finished = false
      const done = (r: OpenResult): void => {
        if (finished) return
        finished = true
        // 没开成（多半是换网络那一刻新地址还没就绪）：不留痕，只记一次失败。被关掉 / 顶掉的不算失败
        if (r === 'failed') fail = { n: fail.sig === sig ? fail.n + 1 : 1, at: d.now(), sig }
        else if (r === 'open') {
          fail = { n: 0, at: 0, sig: '' }
          opened(host)
          d.audit(`open|${why}|${host}`)
          d.changed()
        }
        resolve(r)
      }
      // 去开的那一下自己抛了：当成没开成。不接住的话，定时那一轮里它是个没人接的错误，等结果的人（界面上的按钮）会一直等
      try { d.open(host, done) } catch { done('failed') }
    })
  }

  return {
    begin(lanUp) {
      reset()
      lastBound = d.bound()
      // 启动本来就会在当前网络上开。这一下还没开成（listen 是异步的；也可能此刻根本没有能监听的地址）就记一个限时的「启动」：
      // 没地址的等有了地址补上，没开成的过一会儿重来
      if (!lanUp) startAt = d.now()
      void run(false) // 先看一眼：界面要知道现在有没有能监听的地址
    },
    end: reset,
    tick() {
      void run(true)
    },
    want(kind, nets = null, device = '') {
      const now = d.now()
      if (kind === 'panel') panel = { at: now, n: ++seq }
      else {
        for (const [k, p] of phones) if (now - p.at > INTENT_TTL_MS) phones.delete(k)
        // 手机报了自己连着哪些网络、而一个私有网络都没有（只有蜂窝）：它不可能在电脑的任何一个网络上，这一下不算有人要用；
        // 它自己先前那条也作废（它已经离开那个网络了）。别的手机记着的不动
        if (nets && nets.length === 0) { phones.delete(device); return null }
        phones.set(device, { at: now, n: ++seq, nets })
      }
      if (d.bound()) return null // 开着：只记下有人要用（接下来电脑换了网络，关完会接着在新地址上开）
      // 人点的不受「刚失败过」和「一秒一次」的限制——那两样防的是密集的自动信号。否则失败的间隔涨上去之后，
      // 按钮点了没有任何反应，最长五分钟（独立评审 2026-11-27）
      if (kind === 'panel') fail = { n: 0, at: 0, sig: '' }
      else if (now - lookAt < LOOK_GAP_MS) return null
      lookAt = now
      return run(false)
    },
    opened,
    note
  }
}

/** 去抖用的「上一轮看到了什么」 */
export interface Seen { sig: string; ticks: number }

/**
 * 记一轮观察：和上一轮是同一组地址就加一，变了从一重新数。只看是哪几个地址，不看系统给的顺序。
 * `tick = false` = 不是定时那一次（有人要用，临时看一眼）：候选没变就**不加数**——否则一秒内多看几眼就凑够「连续两轮」了；
 * 变了照样从一重新数——上一份候选攒下的轮数不能算到新的这一份头上。
 */
export function observe(prev: Seen | null, candidates: readonly string[], tick = true): Seen {
  const sig = [...candidates].sort().join(',')
  if (!prev || prev.sig !== sig) return { sig, ticks: 1 }
  return tick ? { sig, ticks: prev.ticks + 1 } : prev
}
