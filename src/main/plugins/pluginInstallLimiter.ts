// 「装给自己」确认框的限频与互斥（零 electron，安全评审 I3）。
// 为什么要有：AI 能调 plugin_install_local，子 agent（team_spawn）还能并发调；没有限制它就能在用户打字时反复弹框，Enter / 空格误触就装上了。
//   · 全局互斥：同一时刻只有一个框（busy）
//   · 同一会话两次弹框至少隔 10 秒（tooSoon），每小时最多 3 次（rate）
//   · 用户点过取消的同一份内容（整树哈希）24 小时内不再弹（declined）——AI 不该一遍遍追着问；内容变了是另一份
//   · 没人回应（超时）、装失败不算拒绝，不进 declined
export type InstallOutcome = 'installed' | 'cancelled' | 'failed' | 'timeout'
export type LimitReason = 'busy' | 'tooSoon' | 'rate' | 'declined'
export type Begin = { ok: true; done: (outcome: InstallOutcome) => void } | { ok: false; reason: LimitReason; retryAfterSec?: number }

const MIN_GAP_MS = 10_000
const HOUR_MS = 3_600_000
const MAX_PER_HOUR = 3
const DECLINE_MS = 86_400_000

export function createInstallLimiter(opts: { now?: () => number } = {}) {
  const now = opts.now ?? Date.now
  let active: symbol | null = null
  const shown = new Map<string, number[]>() // 会话 → 弹框时间戳
  const declined = new Map<string, number>() // 整树哈希 → 取消时间

  return {
    begin(session: string, treeHash: string): Begin {
      const t = now()
      for (const [h, at] of declined) if (t - at >= DECLINE_MS) declined.delete(h)
      if (active) return { ok: false, reason: 'busy' }
      if (declined.has(treeHash)) return { ok: false, reason: 'declined' }
      const mine = (shown.get(session) ?? []).filter((x) => t - x < HOUR_MS)
      const last = mine[mine.length - 1]
      if (last !== undefined && t - last < MIN_GAP_MS) return { ok: false, reason: 'tooSoon', retryAfterSec: Math.ceil((MIN_GAP_MS - (t - last)) / 1000) }
      if (mine.length >= MAX_PER_HOUR) return { ok: false, reason: 'rate', retryAfterSec: Math.ceil((HOUR_MS - (t - mine[0])) / 1000) }
      mine.push(t); shown.set(session, mine)
      const me = Symbol('install'); active = me
      let finished = false
      return {
        ok: true,
        done: (outcome) => {
          if (finished) return
          finished = true
          if (active === me) active = null
          if (outcome === 'cancelled') declined.set(treeHash, now())
        }
      }
    }
  }
}
