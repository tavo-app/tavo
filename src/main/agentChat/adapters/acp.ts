// 已放出的 ACP agent 的 adapter，以及给设置页「更多 agent」的只读目录（ACP 通用化 P2b 任务 3a）。
//
// **这里不按 agent 名字分支**：一家 ACP agent 的一切差别都在它的数据声明（`shared/acpAgentDecl.ts`）里，adapter 只是把声明
// 摆成注册表认识的形状 —— 进程怎么起、协议怎么收发由 `acp/profiles.ts` 按同一份声明生成的两份声明负责，不走 `buildArgs()` / `feed()`。
//
//   · `acpAdapterFor(decl)`：按声明对象缓存（`WeakMap`），`listAdapters()` 与 `getAdapter()` 拿到同一份。能力位固定：
//     模型 / 强度清单空着（会话起来后由对方报），不声明云执行；`detect` 只跑 `which`（列表上显示「装没装」用）。
//     起进程时启动器再按 `whichSafe` 找一次、忽略项目目录里的 PATH 段 —— 两次可能不同，**以起进程那次为准**（P2a 交接 7）。
//   · `acpCliInfoOf(adapter, installed)`：`listClis()` 里那一项的 `acp` 字段。只有已放出的进列表，所以不带 release；
//     查用量的命令行不交给渲染层（评审 S12，只说有没有）；提问模式只给声明里的 id（显示名没有来源，评审 S4）；登录状态这里恒 unknown，
//     `cliList.ts` 的 `buildCliList` 按会话层传进来的 acp-state 记录换上（任务 4，`acp/acpState.ts`）。
//   · `acpCatalog()`：开关关 → 空表；开 → 来源里全部声明（含未验证的），装没装用 `detectByWhich`（测试注入假的）。
//
// 运行时只引 `detect.ts`（which）与 `acp/agentsFlag.ts`（零依赖）；不引 electron。
import type { AcpAgentDecl } from '../../../shared/acpAgentDecl.ts'
import type { AcpCatalogEntry, AcpCliInfo, CliAdapter } from '../../../shared/agentChat.ts'
import { isAcpReleased } from '../../../shared/agentIds.ts'
import { catalogAcpDecls } from '../acp/agentsFlag.ts'
import { detectByWhich } from './detect.ts'

const adapters = new WeakMap<AcpAgentDecl, CliAdapter>()
/** 反查：这个 adapter 是哪份声明摆出来的（内置三家查不到） */
const declOf = new WeakMap<CliAdapter, AcpAgentDecl>()

export function acpAdapterFor(decl: AcpAgentDecl): CliAdapter {
  const cached = adapters.get(decl)
  if (cached) return cached
  const adapter: CliAdapter = Object.freeze({
    id: decl.id,
    displayName: decl.displayName,
    transport: 'acp' as const,
    auth: 'acp' as const,
    paramChange: 'acp-config' as const,
    capabilities: { models: [], effortLevels: [], compact: false as const, contextUsage: true, approval: ['exec' as const, 'patch' as const, 'tool' as const] },
    detect: detectByWhich(decl.exec.bin),
    // ACP 的收发由 transport 负责、不经 feed()：翻译器只为满足接口
    createTranslator: () => ({ push: () => [] }),
    // 接口要求，不会被用到（进程由 acp/profiles.ts 生成的启动声明起）
    buildArgs: () => ({ bin: decl.exec.bin, args: [...decl.exec.args], stdin: 'pipe' as const })
  })
  adapters.set(decl, adapter)
  declOf.set(adapter, decl)
  return adapter
}

/** `listClis()` 里 ACP adapter 那一项的 `acp` 字段；不是 ACP 声明摆出来的 adapter（内置三家）回 undefined */
export function acpCliInfoOf(adapter: CliAdapter, installed: boolean): AcpCliInfo | undefined {
  const decl = declOf.get(adapter)
  if (!decl) return undefined
  const usageUrl = decl.usage?.url
  return {
    registryId: decl.registryId,
    docsUrl: decl.docsUrl,
    installed,
    authState: 'unknown',
    credentialStore: decl.credentialStore,
    hasUsageCommand: (decl.usage?.terminalArgs?.length ?? 0) > 0,
    ...(typeof usageUrl === 'string' && usageUrl ? { usageUrl } : {}),
    askingModes: [...(decl.askingModes ?? [])],
    isolatedConfig: decl.isolation.kind !== 'none',
    ...(decl.signInOptional ? { signInOptional: true as const } : {})
  }
}

/** 设置页「更多 agent」的只读目录。`decls` / `installed` 缺省 = 开关来源的全部声明 / `which`，只给测试注入 */
export async function acpCatalog(
  decls: readonly AcpAgentDecl[] = catalogAcpDecls(),
  installed: (bin: string) => Promise<boolean> = (bin) => detectByWhich(bin)()
): Promise<AcpCatalogEntry[]> {
  const listed = decls.filter((d): d is AcpAgentDecl => typeof d === 'object' && d !== null)
  return Promise.all(
    listed.map(async (d) => ({
      id: d.id,
      displayName: d.displayName,
      docsUrl: d.docsUrl,
      release: isAcpReleased(d) ? ('released' as const) : ('unverified' as const),
      // 单家探测失败不拖垮整张表（同 listClis）
      installed: typeof d.exec?.bin === 'string' ? await Promise.resolve(d.exec.bin).then(installed).then((v) => v === true, () => false) : false
    }))
  )
}
