// omp 会话里笔纵工具「用到才载入」（2026-10-07）。
//
// 为什么只管 omp：Claude Code 与 Codex（0.160.1）自己就把 MCP 工具延迟加载，挂着几乎不占
// token；omp 18.1.2 没有这个机制，笔纵 53 个工具每次请求多背约 1.15 万 token（实测）。
//
// 做法：笔纵那条连接照常建立，但清单里先只放一个 `bizone_attach`。载入有两条路：
//   · host —— 用户这条消息看得出要生成图片 / 视频（`wantsBizone`），发出前就载入；
//   · model —— 关键词没抓到，模型自己调用 `bizone_attach`。
// 两条路都只是把会话标成已载入，真正换清单靠 omp transport 在下一轮发出前原地
// `session/resume`（`refreshMcpBeforeNextPrompt`）。**omp 的工具集在一轮开始时就定了**
// （2026-10-07 用随包 omp + 本地假模型实测：同一轮里即使已重新拉过清单，下一次请求仍是旧的），
// 所以 model 那条路由调用方在这一轮结束后自动续一句，让模型在下一轮用上工具。一旦载入，整场不再撤回。
//
// 它不是提权口：只有设置里已开启的笔纵模块才走到这里（网关在此之前已校验租约与开关），
// 能放出来的也只有笔纵自己的工具。

import { createHash } from 'node:crypto'
import { allowsBizone, type RoleBounds } from '../../shared/roleBinding.ts'

export const BIZONE_ATTACH_TOOL = 'bizone_attach'

export const bizoneAttachTool = {
  name: BIZONE_ATTACH_TOOL,
  description: '载入笔纵（生图 / 生视频画板）的完整工具。本会话为节省上下文暂未载入；用户要生成或编辑图片、视频时先调用一次，之后笔纵工具会出现在工具清单里。不需要生成时不要调用。', // i18n-allow: 发给 AI 的工具说明
  inputSchema: { type: 'object', properties: {}, additionalProperties: false }
} as const

export type BizoneAttachSource = 'host' | 'model'
interface Entry { attached: boolean; onAttach?: (source: BizoneAttachSource) => void }

/** 键是会话键（`capabilitySessionEnv` 的 sessionKey），不是租约 —— 租约每次起进程都换新，
 *  而「已载入」是会话的属性：omp 空闲回收后续接，不能又把笔纵藏回去。 */
export function createBizoneOnDemand() {
  const sessions = new Map<string, Entry>()
  return {
    /** 起进程时登记。`attached: true` 表示这场已经载入过（或不需要按需），清单照常给全量。 */
    register(sessionKey: string, opts: { attached: boolean; onAttach?: (source: BizoneAttachSource) => void }): void {
      sessions.set(sessionKey, { attached: opts.attached, onAttach: opts.onAttach })
    },
    forget(sessionKey: string): void { sessions.delete(sessionKey) },
    /** 没登记的会话（Claude / Codex / 终端）一律视为不按需，行为与改动前一致。 */
    deferred(sessionKey: string | undefined): boolean {
      const e = sessionKey ? sessions.get(sessionKey) : undefined
      return !!e && !e.attached
    },
    /** 返回 true = 这一次真的从「待用」切到「已载入」。 */
    attach(sessionKey: string | undefined, source: BizoneAttachSource): boolean {
      const e = sessionKey ? sessions.get(sessionKey) : undefined
      if (!e || e.attached) return false
      e.attached = true
      try { e.onAttach?.(source) } catch { /* 界面通知失败不影响载入本身 */ }
      return true
    },
    /** 这场的笔纵载入状态，拼进清单标记（见 `withMcpCatalogTag`）；没登记的会话返回 undefined */
    catalogState(sessionKey: string | undefined): 'attach' | 'full' | undefined {
      const e = sessionKey ? sessions.get(sessionKey) : undefined
      return e ? (e.attached ? 'full' : 'attach') : undefined
    }
  }
}

// ── MCP 清单标记（omp 19 起）────────────────────────────────────────────────
//
// 引擎把 MCP 清单落盘缓存（`<omp 配置目录>/run/daemon/modules/mcp/cache.db`，上游 `mcp/host/store.ts`），键是服务器身份 =
// sha256(命令, 参数, cwd, 配置里的 env, 继承环境里名字像凭证的变量)（`mcp/host/contract.ts` `mcpIdentity`）。
// 我们的 shim 走老握手，清单一律按 30 天新鲜存（`mcp/host/peers.ts` 的 `MCP_LEGACY_TTL_MS`），新鲜就直接回缓存、不问 shim
// （`mcp/host/endpoint.ts` `#answer`）。租约在 omp 进程环境里由 shim 继承，名字不像凭证、不进键。2026-12-17 实测（随包 19.7.1、同一配置根同一 cwd）：
//   · 两场会话配置一样 → 后连那场头一轮拿到的是先连那场的清单（网关按租约给的清单各不相同：专线、成员、Bot、助理）；
//   · 同一进程里原地 `session/resume` → 拿回旧清单（笔纵载入后仍只有 bizone_attach）。
// 工具**调用**不串：老握手的服务进程每个会话各起一个、挂在各自的 `omp acp` 下面，带的是各自的租约（ACP 会话 `enableMCP:false`，
// `mcp.shared` 不起作用，永远是进程内宿主）。所以只需要让身份按「这一次连接」变：标记 = sha256(本次租约) 前 16 位，
// 笔纵那条再拼上载入状态。租约每次起进程换新（`capabilitySessionEnv`），载入一变笔纵那条的身份也变，
// resume 时缓存不命中、当场问网关。产品里 omp 进程环境另有 `EAS_SECRET_TOKEN`（名字像凭证、进键、每次起进程换新），
// 碰巧也让身份按进程分开；这个标记不依赖它。缓存行数与今天相同（本来就是每次起进程一份），30 天没读过的由引擎打开库时删。

/** 交给引擎的每条 MCP 配置 `env` 里多出的标记。shim 和插件都不读它，它只为了让引擎按「这一次连接」分开缓存清单 */
export const MCP_CATALOG_ENV = 'EAS_MCP_CATALOG'

/** 本次连接的标记：租约的 sha256 前 16 位（不把租约明文写进快照文件） */
export function mcpCatalogConnection(lease: unknown): string {
  return createHash('sha256').update(JSON.stringify(lease)).digest('hex').slice(0, 16)
}

/** 给每条配置并上清单标记，bizone-canvas 再拼上载入状态；`connection` 为空（没有能力租约：预览、Claude 起进程之前）原样返回 */
export function withMcpCatalogTag<T extends { name: string; env?: Record<string, string> }>(servers: readonly T[], connection: string | undefined, bizone?: 'attach' | 'full'): T[] {
  if (!connection) return [...servers]
  return servers.map((s) => ({ ...s, env: { ...s.env, [MCP_CATALOG_ENV]: s.name === 'bizone-canvas' && bizone ? `${connection}:${bizone}` : connection } }))
}

/** 用户这条消息看得出要生成或编辑图片 / 视频。**只用来提前载入**，漏判由模型调用 bizone_attach 兜底，
 *  误判的代价只是这场多背一份笔纵工具说明。注意避开 Eas-Term 自己的常用词：「画布」「画板」
 *  （所以「画」必须带量词）、React 的 render、界面 icon、放大缩小。 */
const MEDIA_INTENT = [
  /生图|出图|画(一|个|张|幅|只|些|出|成)|绘制|插画|海报|封面|配图|头像|壁纸|表情包|logo|渲染图|效果图|抠图|扩图|图片放大|修图|改图|换背景|重绘|视频|动画|短片|分镜|笔纵/i, // i18n-allow: 匹配用户输入的关键词
  /\b(image|picture|photo|poster|illustration|drawing|draw|paint|logo|wallpaper|avatar|thumbnail|upscale|outpaint|inpaint|matting|video|animation|storyboard|bizone)s?\b/i
]
/** `bounds`：角色边界。勾了「不许生图」的没接笔纵（`allowsBizone`，装配处同一个判据），说什么都不算要用 */
export function wantsBizone(message: string, bounds?: RoleBounds): boolean {
  return allowsBizone(bounds) && MEDIA_INTENT.some((re) => re.test(message))
}
