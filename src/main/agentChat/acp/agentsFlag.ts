// 隐藏开关 `experimentalAcpAgents` 与 ACP agent 声明来源（ACP 通用化 P2b 任务 2）。照 `chatCardPolicy.ts` 的「prefs 注册唯一读源」写：
// 产品里只由 `prefs.ts` 的 `registerPrefsHandlers()` 注册一次「开关 + 首批清单 `ACP_AGENTS`」，测试注入测试声明；
// adapter 表、`acpProfilesFor` 的缺省声明、起会话闸、目录、预检都只经这里读。
//
// 没注册前恒为关（测试 / 早期，安全侧；产品里 prefs 启动时就注册，缺省是开）；`enabled()` 抛错或不是严格 true 也按关 ——「开关关 = 今天」：关着时两张表都是同一个冻结的空表。
// 每次现读、不缓存结论：开关一翻当场生效（偏好在主进程内存里，读一次不花什么）。
// 交出去的是冻结的副本，调用方改不到来源数组；声明对象本身原样交出（下游按声明对象缓存）。
//
// **零运行时 import**（只许 `import type`）：prefs.ts 往这里注册，读者（`acp/profiles.ts`、adapter 表）又从这里读，
// 这里一旦运行时引了别的模块，就可能把读者和 prefs / electron 连成环。`acp/electronFree.test.ts` 按传递闭包钉着。
import type { AcpAgentDecl } from '../../../shared/acpAgentDecl.ts'

export interface AcpAgentSource {
  /** 开关现在开没开（产品里 = 偏好文件里没写严格 false，缺省开） */
  enabled: () => boolean
  /** 全部声明（产品里 = `shared/acpAgents.ts` 的 `ACP_AGENTS`） */
  decls: readonly AcpAgentDecl[]
}

const EMPTY: readonly AcpAgentDecl[] = Object.freeze([])

let source: AcpAgentSource | null = null

/** 只由主进程 prefs 注册（源码钉子：产品代码里只有 prefs.ts 一处调用）；测试注入测试声明、用完注册一个关着的复位 */
export function setAcpAgentSource(src: AcpAgentSource): void {
  source = src
}

export function acpAgentsEnabled(): boolean {
  if (!source) return false
  try {
    return source.enabled() === true
  } catch {
    return false
  }
}

function sourceDecls(): readonly AcpAgentDecl[] | null {
  if (!acpAgentsEnabled()) return null
  const decls = source?.decls
  return Array.isArray(decls) ? decls : null
}

/** 能开会话的：开关关 → 空表；开 → 来源里 `release === 'released'`、且自带生图已确认拦得住（`imageGenBlocked === true`，D13）的。
 *  拦不住的在这里就不算放出：以前它会进下拉、过起会话闸、登记会话，到起进程前才拒（P2d，终审 A M2） */
export function releasedAcpDecls(): readonly AcpAgentDecl[] {
  const decls = sourceDecls()
  if (!decls) return EMPTY
  return Object.freeze(decls.filter((d) => typeof d === 'object' && d !== null && d.release === 'released' && d.imageGenBlocked === true))
}

/** 目录（P2c-2「更多 agent」只读列出）：开关关 → 空表；开 → 来源里全部 */
export function catalogAcpDecls(): readonly AcpAgentDecl[] {
  const decls = sourceDecls()
  if (!decls) return EMPTY
  return Object.freeze([...decls])
}
