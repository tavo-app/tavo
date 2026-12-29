// 匿名统计的闸（2026-11-26，首启 A 期 F10）：**首启确认之前一条都不发**。
//
// 以前新装的 prefs 一写下 `telemetry: true`（FRESH_DEFAULTS）就开始发：用户还停在选择页上、甚至直接关掉，
// start 和心跳已经出去了，页上「统计」那一项其实问的是一件已经发生了的事。
// 现在三个出口（start / 心跳 / 退出那一段）都先问 `telemetryAllowed`：统计开 **且** 点过首启确认（有版本号）。
// 版本号旧一点也算点过 —— 选项集合升级重弹时，他之前对统计的同意仍然有效，不因为重弹就断。
//
// 本文件零 import，有单测（telemetryGate.test.ts）。

export function telemetryAllowed(p: { telemetry?: unknown; firstRunChoiceVersion?: unknown }): boolean {
  const v = p.firstRunChoiceVersion
  return p.telemetry === true && typeof v === 'number' && Number.isInteger(v) && v >= 0
}

/** 一段心跳的账：功能计数、从哪一刻起算的时长、在用毫秒数（2026-11-27 从 telemetry.ts 拆出来单测）。
 *  · `take(false)` = 这一格不许发（统计关 / 还没首启确认）：**一并作废再返回**。以前是直接 return 不清，
 *    关着期间攒的计数和时长原样留着，一打开，第一条心跳就把它们带出去了 —— 那是用户没同意上报时的数据。
 *  · `take(true)` 没时长也没动作 → 不发也不清（刚启动就退出）；发了就清零，时长从这一刻重新算。
 *  · `reset()` 给开关切换（telemetry:refresh，开 / 关都清）与首启确认用：不等下一格心跳就把之前那段作废。 */
export function createLedger(now: () => number): {
  bump(key: string, n: number): void
  addActive(ms: number): void
  reset(): void
  take(allowed: boolean): { sec: number; activeMs: number; f: string } | null
} {
  const counts = new Map<string, number>()
  let since = now()
  let activeMs = 0
  const reset = (): void => {
    counts.clear()
    since = now()
    activeMs = 0
  }
  return {
    bump(key, n) {
      counts.set(key, (counts.get(key) ?? 0) + n)
    },
    addActive(ms) {
      activeMs += ms
    },
    reset,
    take(allowed) {
      if (!allowed) {
        reset()
        return null
      }
      const t = now()
      const sec = Math.round((t - since) / 1000)
      // 计数编成 `term:3,voice:1`，空的就是 ''
      const f = [...counts].filter(([, v]) => v > 0).map(([k, v]) => `${k}:${v}`).join(',')
      if (sec <= 0 && !f) return null
      const out = { sec, activeMs, f }
      reset()
      since = t
      return out
    }
  }
}

/** 启动事件全程只发一次。`due` = 延迟到点（只调一次），`confirmed` = 首启确认（之后不再到点了，就在确认时补发）。
 *  · 到点时已允许 → 当场发
 *  · 到点时还没确认 → 不发；之后确认且允许 → 补发一次（这样「启动次数」不漏新装的第一次启动）
 *  · 确认在到点之前 → 确认时不发，等到点那次（别和启动抢资源，同老规矩）
 *  · 确认时统计关 → 一条不发 */
export function createStartOnce(send: () => void): { due(allowed: boolean): void; confirmed(allowed: boolean): void; sent(): boolean } {
  let isDue = false
  let done = false
  const fire = (): void => {
    done = true
    send()
  }
  return {
    due(allowed) {
      isDue = true
      if (!done && allowed) fire()
    },
    confirmed(allowed) {
      if (!done && isDue && allowed) fire()
    },
    sent: () => done
  }
}
