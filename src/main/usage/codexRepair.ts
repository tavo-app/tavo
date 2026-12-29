import type { Meter, UsageRow } from '../../shared/usage.ts'
// 2026-12-21 以前，Codex 续接的对话把**整段线程的累计**当成一轮记进账本（病根在 mcp/codex-task-bridge.mjs，已改成只报本轮增量）。
// 这里把已经记下的旧行还原成单轮：同一对话里相邻两次累计相减。算不准的（一段的第一条、换了线程 / 累计回落的那条）改成「未知」，不编数。
// 新行带 perTurn，永远不再动；标记放在行上而不是文件头：旧版本读写账本会原样留住行，退回旧版再升级也只修旧版新记的那几行。

const below = (a: Meter, b: Meter): boolean => a.input < b.input || a.output < b.output || (a.cacheRead ?? 0) < (b.cacheRead ?? 0)
const minus = (a: Meter, b: Meter): Meter => ({
  input: a.input - b.input, output: a.output - b.output,
  ...(a.cacheRead !== undefined && b.cacheRead !== undefined ? { cacheRead: a.cacheRead - b.cacheRead } : {})
})

/** 对话号会换到另一条更大的线程上，累计「涨」了几亿却只跑了一分钟。真实账本 795 组相邻差里，正常的最快每分钟 127 万，
 *  再往上直接跳到 467 万、最高 13 亿（2026-12-21 实测），中间是空的：取 300 万，超过的当换了线程 */
const MAX_INPUT_PER_MINUTE = 3_000_000

/** 就地修；返回动过的行数（0 = 没有旧行，不用备份也不用写盘） */
export function repairCodexRows(rows: UsageRow[]): number {
  const sessions = new Map<string, UsageRow[]>()
  let touched = 0
  for (const r of rows) {
    if (r.cli !== 'codex' || r.perTurn) continue
    r.perTurn = true
    touched++
    const list = sessions.get(r.session) ?? []
    list.push(r)
    sessions.set(r.session, list)
  }
  for (const list of sessions.values()) {
    list.sort((a, b) => a.startedAt - b.startedAt)
    // high = 一直在用的累计；low = 回落后的那条，还不知道是换了线程，还是中间夹了一条异常的小数
    let high: Meter | undefined, low: Meter | undefined
    let ran = 0 // 上一条有数的行之后一共跑了多久（没有数的行花的 token 也落在下一次增量里）
    for (const r of list) {
      ran += Math.max(0, (r.endedAt ?? r.startedAt) - r.startedAt)
      if (!r.meter) continue
      const now = r.meter, limit = Math.max(ran / 60_000, 1) * MAX_INPUT_PER_MINUTE
      ran = 0
      if (high && !below(now, high)) {
        if (now.input - high.input > limit) delete r.meter
        else r.meter = minus(now, high)
        high = now; low = undefined
      }
      else if (low && !below(now, low)) { r.meter = minus(now, low); high = now; low = undefined }
      else { delete r.meter; if (high) low = now; else high = now }
    }
  }
  return touched
}
