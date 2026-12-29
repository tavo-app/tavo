// 没读到登录状态时过一会儿自己再查一次（2026-12-10，P2c-2 验收页「旧问题」）：内置三家查登录状态最多等 12 秒，机器正忙时会超时，
// 原来界面什么都不说、也不再查。现在顶部出「检测失败」（setupEntries.ts 的 authUnread / bannerEntryOf），这里管「悄悄再查一次」。
//
// **不走 AgentChatView 那套重查计数**：那会置「检测中」，把发送按住最多又一个 12 秒——读不到本来就不拦发送。
// 只查一次、读到了才交出去；还是没读到就不动，提醒和「重新检测」留着。纯逻辑，不读 window。
import type { AuthProbe } from './ompAuthProbe.ts'

export const RECHECK_MS = 15_000

/** 等 RECHECK_MS 查一次。返回取消：还没查的不查了，已经在查的回来也不交 */
export function recheckLater(read: () => Promise<AuthProbe | null>, apply: (probe: AuthProbe) => void): () => void {
  let live = true
  const timer = setTimeout(() => {
    void read().then((probe) => { if (live && probe?.status) apply(probe) }, () => {})
  }, RECHECK_MS)
  return () => { live = false; clearTimeout(timer) }
}
