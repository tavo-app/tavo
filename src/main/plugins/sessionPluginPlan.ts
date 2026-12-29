// 多插件装配的纯编排（P2，spec 7.2 / 7.8）：按接入顺序逐个试——缺失、停用、配置无效、与已接受的 server 撞名的插件**逐个跳过并记原因**，
// 其余照接。以前一个插件出问题就整体抛「所选业务插件不可用」→ 对话每条消息都起不来，且没有移除入口。
// 撞名的最终断言仍在 assembleCapabilityServers（selectedCapabilityServers.test.ts 钉着它必须抛、不改名不丢弃）；这里只是在它上游先挑出会撞的那个插件。
// 零 electron：findPlugin / 取 server / 撞名检查都由调用方注入，测得了。
import type { SkippedPlugin } from '../../shared/chatPlugin.ts'

export interface PlanPlugin { id: string; cli: string; enabled?: boolean }

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export function planSessionPlugins<P extends PlanPlugin, S extends { name: string }>(ids: readonly string[], deps: {
  /** 按 id 找已安装的插件；找不到 = 缺失 */
  find: (id: string) => P | undefined
  /** 这个插件要贡献的 server 们；抛错 = 配置无效（invalid） */
  serversOf: (p: P) => S[]
  /** 撞名检查；抛错 = 与已接受的 server 撞名（conflict）。传的是「已接受的 + 这个插件的」累积列表 */
  check: (servers: S[]) => void
  /** 跳过时记一行日志（插件 id + 原始报错）。默认写主进程控制台：跳过结果只剩 invalid / conflict 两个字，
   *  环境故障（读盘失败、快照目录写不进）也会被记成 invalid，没有这行就查不出真因（Task 4 审查）。测试注入收集器 */
  log?: (line: string) => void
}): { accepted: { plugin: P; servers: S[] }[]; skipped: SkippedPlugin[] } {
  const log = deps.log ?? ((line: string) => console.warn(line))
  const accepted: { plugin: P; servers: S[] }[] = []
  const skipped: SkippedPlugin[] = []
  const all: S[] = []
  for (const id of ids) {
    const plugin = deps.find(id)
    if (!plugin) { skipped.push({ id, reason: 'missing' }); continue }
    if (plugin.enabled === false) { skipped.push({ id, reason: 'disabled' }); continue }
    let servers: S[]
    try { servers = deps.serversOf(plugin) } catch (e) {
      log(`[plugin-plan] ${id} 的 MCP 配置无效，本对话跳过：${errText(e)}`) // i18n-allow: 日志
      skipped.push({ id, reason: 'invalid' }); continue
    }
    if (servers.length) {
      try { deps.check([...all, ...servers]) } catch (e) {
        log(`[plugin-plan] ${id} 与已接插件撞名，本对话跳过：${errText(e)}`) // i18n-allow: 日志
        skipped.push({ id, reason: 'conflict' }); continue
      }
      all.push(...servers)
    }
    accepted.push({ plugin, servers })
  }
  return { accepted, skipped }
}

/** 两次装配的跳过结果是否相同（按顺序比 id + 原因；没有 = 空列表）。session 据此决定装配后要不要重发整份状态（终审 I2）：
 *  消息入口发的那份状态在装配之前，撞名 / 配置无效要到装配才算得出，不重发的话徽标要晚一条消息才标红。 */
export function sameSkipped(a: readonly SkippedPlugin[] | undefined, b: readonly SkippedPlugin[] | undefined): boolean {
  const x = a ?? [], y = b ?? []
  return x.length === y.length && x.every((s, i) => s.id === y[i].id && s.reason === y[i].reason)
}
