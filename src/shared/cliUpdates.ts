export type UpdatableCli = 'codex' | 'claude'
export interface CliUpdateRow {
  id: UpdatableCli
  enabled: boolean
  current?: string
  pending?: string
  previous?: string
  phase: 'idle' | 'checking' | 'downloading' | 'ready' | 'failed'
  error?: string
  /** 官方最新稳定版比当前新、还没下载（自动更新关着时只查版本号、不下载） */
  latest?: string
  /** 下载进度（字节）。total 取自响应头，服务器没给就缺 */
  progress?: { received: number; total?: number }
  /** 这一次是用户自己点的「立即更新 / 重试」：通知卡只跟这种 */
  manual?: boolean
  /** 用户点过「稍后」的版本：通知卡不再为它弹，收在标题栏状态列表里 */
  dismissed?: string
  /** 用户点过 ✕（或从状态列表里移走）的版本：哪儿都不再提它，设置页里照常能更新 */
  closed?: string
  /** 最近一次查到「已是最新」的时刻（毫秒） */
  checkedAt?: number
}
export type CliUpdateSnapshot = CliUpdateRow[]

export const validVersion = (v: unknown): v is string => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v)
export function newer(a: string, b?: string): boolean {
  if (!validVersion(a)) return false
  if (!validVersion(b)) return true
  const av = a.split('.').map(Number), bv = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (av[i] !== bv[i]) return av[i] > bv[i]
  return false
}

export type CliNoticeKind = 'available' | 'downloading' | 'ready' | 'failed'
/** 用户在这次运行里对通知卡做过什么。「稍后」与 ✕ 对 available / ready 是持久的，记在 row.dismissed / row.closed 上 */
export interface CliNoticeChoice {
  /** ✕ 掉的（`${id}:${kind}`） */
  hidden?: ReadonlySet<string>
  /** 收进状态列表的（下载中、失败这两种不记盘；下完了也不自己弹回来） */
  tucked?: ReadonlySet<UpdatableCli>
  /** 从状态列表点开的那家：不管收没收过，先出它 */
  open?: UpdatableCli | null
}
export interface CliNotice { row: CliUpdateRow; kind: CliNoticeKind }

/** 这一家此刻有什么可说的（不管用户收没收过）；没有 = null */
export function cliNoticeKind(row: CliUpdateRow): CliNoticeKind | null {
  const working = row.phase === 'checking' || row.phase === 'downloading'
  if (row.manual && working) return 'downloading'
  if (row.manual && row.phase === 'failed') return 'failed'
  // 回退也会写 pending（旧版本），那不是「新版本已就绪」
  if (row.pending && newer(row.pending, row.current)) return 'ready'
  if (!row.pending && !working && row.phase !== 'failed' && row.current && row.latest && newer(row.latest, row.current)) return 'available'
  return null
}

/** 这会儿该弹哪一张卡（一次只出一张）、哪几家收在标题栏状态列表里。 */
export function cliNotices(rows: CliUpdateSnapshot, { hidden, tucked, open }: CliNoticeChoice = {}): { card: CliNotice | null; tucked: CliNotice[] } {
  const cards: CliNotice[] = [], away: CliNotice[] = []
  for (const row of rows) {
    const kind = cliNoticeKind(row)
    if (!kind || hidden?.has(`${row.id}:${kind}`)) continue
    // 「稍后」「不要了」只对它说的那个版本算数，而且只管「有新版本 / 已就绪」这两种
    const version = kind === 'available' ? row.latest : kind === 'ready' ? row.pending : undefined
    if (version && row.closed === version) continue
    const put = row.id !== open && (!!tucked?.has(row.id) || (!!version && row.dismissed === version))
    ;(put ? away : cards).push({ row, kind })
  }
  return { card: cards.find((c) => c.row.id === open) ?? cards[0] ?? null, tucked: away }
}
/** 右下角通知卡此刻该为哪一家、出哪一种：没有就 null */
export const cliNoticeFor = (rows: CliUpdateSnapshot, hidden?: ReadonlySet<string>): CliNotice | null => cliNotices(rows, { hidden }).card

/** 设置页那一行右边该放哪个按钮（一行只有一个） */
export type CliRowAction = 'cancel' | 'restart' | 'retry' | 'update' | 'check' | null
export function cliRowAction(row: CliUpdateRow): CliRowAction {
  if (row.phase === 'checking' || row.phase === 'downloading') return row.phase === 'downloading' || row.manual ? 'cancel' : null
  if (row.pending) return 'restart'
  if (!row.current) return null // 没装：安装走启动页，这里不给更新按钮
  if (row.phase === 'failed') return 'retry'
  if (row.latest && newer(row.latest, row.current)) return 'update'
  return 'check'
}

/** 进度条要的三样：百分比（没有总量就缺）、已下载 / 总量（MB，一位小数以内的整数）、是否已下完在校验 */
export function cliProgressView(p: CliUpdateRow['progress']): { pct?: number; doneMb: number; totalMb?: number; verifying: boolean } {
  const mb = (n: number): number => Math.round(n / (1024 * 1024))
  if (!p) return { doneMb: 0, verifying: false }
  const total = p.total && p.total > 0 ? p.total : undefined
  const pct = total ? Math.max(0, Math.min(100, Math.floor((p.received / total) * 100))) : undefined
  return { pct, doneMb: mb(p.received), totalMb: total ? mb(total) : undefined, verifying: !!total && p.received >= total }
}
