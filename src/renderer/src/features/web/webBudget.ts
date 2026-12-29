// 网页节点预算：软上限 + 只休眠「60 秒以上没被看到」的 + 内存严重紧张时硬收 + 等名额（2026-10-19，档位 P2）。
// 方案：docs/superpowers/plans/2026-10-19-按机器分档的资源预算.md T6（评审团改过：低档不能来回重载）。
//
// 每个网页节点（WebView.tsx）登记一条；它要建 webview 前先问 `wantCreate`：
//   · 活着的 < 上限 → 建
//   · 否则先让「活着、看不见、60 秒以上没被看到、建了超过 60 秒、不受保护」里最久没看的休眠，腾出名额再建
//   · 腾不出来：平时照建（软上限，暂时超出，不拦用户）；内存严重紧张时不建 → 「等名额」，名额空出或紧张解除后主动叫它建
// 受保护（不休眠）由 WebView 判：看得见、选中、最大化、10 分钟内聚焦过、正在出声、发布台分屏格。
// 内存严重紧张时（hard）硬收到上限以内：只收看不见且不受保护的，不看 60 秒规则。
//
// 纯逻辑：零 React、零 window，时钟由调用方给，`node --test` 裸跑。
export const UNSEEN_MS = 60_000
export const MIN_AGE_MS = 60_000

export interface BudgetEntry {
  key: string
  live: boolean
  visible: boolean
  /** 最近一次被看到（进视口 / 还在视口里离开的那一刻） */
  lastShownAt: number
  createdAt: number
  isProtected(): boolean
  /** 让它休眠：拆 webview（WebView 自己留截图） */
  sleep(): void
  /** 叫它建 webview（等名额结束时用） */
  create(): void
  setWaiting(waiting: boolean): void
}

/** 挑要休眠的：need 个，按最久没看的排；hard 时不看「60 秒没看到」 */
export function pickVictims(entries: readonly BudgetEntry[], need: number, now: number, hard: boolean): BudgetEntry[] {
  if (need <= 0) return []
  return entries
    .filter((e) => e.live && !e.visible && now - e.createdAt >= MIN_AGE_MS && (hard || now - e.lastShownAt >= UNSEEN_MS) && !e.isProtected())
    .sort((a, b) => a.lastShownAt - b.lastShownAt)
    .slice(0, need)
}

export interface WebBudget {
  register(e: BudgetEntry): () => void
  /** 要建 webview 前问一声。true = 现在建；false = 等名额（只在 hard 时发生，force 时永不等） */
  wantCreate(key: string, force?: boolean): boolean
  /** 有 webview 被拆掉 / 节点关掉：名额空出，叫等着的、看得见的建 */
  released(): void
  /** 上限或 hard 变了：hard / 上限变小就硬收；不再 hard 就放等着的 */
  reconcile(): void
  liveCount(): number
}

export function createWebBudget(deps: { now(): number; cap(): number; hard(): boolean }): WebBudget {
  const entries = new Map<string, BudgetEntry>()
  const waiting = new Set<string>()
  const live = (): number => { let n = 0; for (const e of entries.values()) if (e.live) n++; return n }

  const wakeWaiting = (): void => {
    for (const key of [...waiting]) {
      const e = entries.get(key)
      if (!e) { waiting.delete(key); continue }
      if (!e.visible) continue // 看不见的继续等，进视口时它自己会再问
      if (live() >= deps.cap() && deps.hard()) break
      waiting.delete(key)
      e.setWaiting(false)
      e.create()
    }
  }

  return {
    register(e) {
      entries.set(e.key, e)
      return () => {
        entries.delete(e.key)
        waiting.delete(e.key)
        wakeWaiting()
      }
    },
    wantCreate(key, force = false) {
      const e = entries.get(key)
      const cap = deps.cap()
      const others = [...entries.values()].filter((x) => x.key !== key)
      const need = live() + 1 - cap
      for (const v of pickVictims(others, need, deps.now(), deps.hard())) v.sleep()
      if (live() < cap || force || !deps.hard()) {
        if (e) { waiting.delete(key); e.setWaiting(false) }
        return true
      }
      if (e) { waiting.add(key); e.setWaiting(true) }
      return false
    },
    released() { wakeWaiting() },
    reconcile() {
      const hard = deps.hard()
      const all = [...entries.values()]
      const over = live() - deps.cap()
      if (over > 0) for (const v of pickVictims(all, over, deps.now(), true)) v.sleep()
      if (!hard) wakeWaiting()
    },
    liveCount: live
  }
}
