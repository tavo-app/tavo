// 首启 v2 落地前后的两个小件（任务 6）：
//   · 所选方式记一份（localStorage）：权限确认后、落地前退出再打开，续上时还知道他选的是分屏还是画布；
//     连 AI 步里 ConnectProgress 自带的「先进去看看」由 AgentOnboarding 发起、手上没有方式，也从这里取（Ruling 7）。落地后清掉。
//     读不到（没选过 / 存储不可用）= undefined，调用方按缺省处理（不切视图、任务卡按画布）。
//   · 「交给」那颗芯片要的 CliInfo：listClis 取回来的优先；取不到的那家（listClis 失败、刚登录好还没重读）按名字兜底一条，
//     芯片不至于变成空菜单、「开始」照样走得通（任务 5 复核 Minor 1，Ruling 8）。
import type { CliInfo } from '../../../../../shared/agentChat'
import { agentDisplayName } from '../../../../../shared/agentDisplayName.ts'
import type { V2View } from '../../../../../shared/firstRunV2'

const VIEW_KEY = 'eas.firstRunV2.view'

export function rememberV2View(v: V2View): void {
  try { localStorage.setItem(VIEW_KEY, v) } catch { /* 存不下就按缺省 */ }
}

export function recallV2View(): V2View | undefined {
  try {
    const v = localStorage.getItem(VIEW_KEY)
    return v === 'split' || v === 'canvas' ? v : undefined
  } catch { return undefined }
}

export function forgetV2View(): void {
  try { localStorage.removeItem(VIEW_KEY) } catch { /* 没了也无妨 */ }
}

/** 取芯片信息（listClis，含失败重试一次）整条的总时限（任务 8，Ruling 11 Minor 2）：永不返回时「继续」不能一直转圈，
 *  到点按 [] 兜底（v2ReadyInfos 按就绪名单补）。比一次 fresh 冷探测长，又不至于让人干等 */
export const LIST_CLIS_TIMEOUT_MS = 8000

/** p 在 ms 内回来就原样交回，否则拒（Error('timeout')）；超时之后晚到的结果不再算数 */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(Error('timeout')), ms)
    p.then((v) => { clearTimeout(t); resolve(v) }, (e) => { clearTimeout(t); reject(e) })
  })
}

export function v2ReadyInfos(ready: readonly string[], clis: readonly CliInfo[]): CliInfo[] {
  return ready.map((id) => clis.find((c) => c.id === id) ?? {
    id,
    displayName: agentDisplayName(id),
    available: true,
    chatSupported: true,
    capabilities: { contextUsage: false, approval: [] }
  })
}
