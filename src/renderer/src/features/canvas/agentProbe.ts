// CLI 探测（模型别名 / 思考档位等）的取用与缓存，CanvasRoleEditor 等处取用（原来还有 CanvasAgentBar，2026-12-15 已删）。
// 2026-12-06 从 CanvasAgentBar.tsx 挪出来（降熵第一波第 5 步）：原来 CanvasRoleEditor 为拿 getProbe 去 import CanvasAgentBar，
// 而 CanvasAgentBar 又 import CanvasRoleEditor，成了运行时 import 环。逻辑与缓存口径一字未改。
import type { AgentProbe } from '../../../../shared/types'

// 探测结果模块级缓存（多个终端节点共享，避免各自重复跑 claude --help）。TTL 30s：
// 应用内首次开终端时拉一次，之后 30s 内复用，过期或胶囊再开时重拉——满足「开终端时拉一遍更新」。
let probeCache: { data: AgentProbe; at: number } | null = null
let probeInflight: Promise<AgentProbe> | null = null
/** 控制条首帧用的同步初值：缓存里有就给（不看 30 秒有效期，与挪出来之前读 probeCache?.data 的口径一致），没有给 null */
export function cachedProbe(): AgentProbe | null {
  return probeCache?.data ?? null
}
export async function getProbe(): Promise<AgentProbe> {
  if (probeCache && Date.now() - probeCache.at < 30000) return probeCache.data
  if (probeInflight) return probeInflight
  probeInflight = window.api.agent
    .probe()
    .then((d) => {
      // 首启确认前主进程回的是「还没查」替身（unchecked，firstRunAdmission）：不进 30 秒缓存，确认后下一次就真查
      if (!(d as AgentProbe & { unchecked?: boolean }).unchecked) probeCache = { data: d, at: Date.now() }
      probeInflight = null
      return d
    })
    .catch((e) => {
      probeInflight = null
      throw e
    })
  return probeInflight
}
