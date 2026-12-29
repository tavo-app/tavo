import type { AcpAuthMethodView, AcpPeekResult, AgentChatModelCatalog } from '../../../../shared/agentChat.ts'
import { ompLoggedInFrom, ompModelUsable } from '../../../../shared/ompSetup.ts'
import type { OmpStatus } from '../../../../shared/ompSetup.ts'
import type { CliAuthState } from '../../../../shared/types.ts'

/** 登录 / 配置状态的一次回答，内置三家与新 agent 共用一个形状（对话视图、下拉、横幅、自动弹都用它）。
 *  比 `CliAuthState` 宽在 `cli`：那边是 `'claude' | 'codex'` 的字面量联合、cliAuth 那面的身份类型（`STATUS_ARGS` / `LOGIN_ARGS` 以它为键），
 *  所以在用的这一侧放宽，源头不动。`installed` / `status` 的语义逐字相同，尤其 **`status: null` 是「读不到」不是「没登录」**——
 *  闸门只在明确的 `loggedIn === false` 上落下，读不到一律放行。后三个键只有新 agent（`cli.acp`，`acpAuthProbe.ts` 的 `acpProbeOf`）才带：
 *  `need` = 没好的时候要登录还是要配置；`methods` = 它自己报的登录方式（给登录面板）；`busy` = 主进程此刻正在检测 / 正在登录它，
 *  同一份里的状态是之前的，别当成新结论；
 *  `checked` = 这条结论是这个对话等到的一次真检测（不是读一眼以前的状态），只有 AgentChatView 记上：按住待发的那条据此不再重查 */
export type AuthProbe = Omit<CliAuthState, 'cli'> & {
  cli?: string
  need?: 'login' | 'setup'
  methods?: AcpAuthMethodView[]
  busy?: AcpPeekResult['busy']
  checked?: boolean
}

type OmpStatusPick = Pick<OmpStatus, 'installed' | 'step' | 'provider' | 'loggedIn' | 'model'>

export interface OmpAuthProbeApi {
  omp: {
    status: () => Promise<OmpStatusPick | null>
  }
  agentChat: {
    modelCatalog: (cli: string) => Promise<AgentChatModelCatalog>
  }
}

/** 预检当前会话真正要用的 provider；目录读不到是未知，不能误判未登录。
 *  不给 provider（没选模型的对话、agent 下拉）按整体查：照主进程 status 的 step 说话，只有 step 是 login 时再对一次模型目录（见 defaultProviderConfirmed）。 */
export async function probeOmp(provider: string | undefined, api: OmpAuthProbeApi = window.api): Promise<AuthProbe | null> {
  const st = await api.omp.status()
  if (!st) return null
  if (!provider) return { installed: !!st.installed, status: { loggedIn: st.step?.k === 'ready' || await defaultProviderConfirmed(st, api) } }
  const catalog = await api.agentChat.modelCatalog('omp')
  if (catalog.modelCatalog.status === 'error') return { installed: !!st.installed, status: null }
  // 首启确认之前主进程回的模型目录替身（main/firstRunAdmission.ts，修订 1）：空清单不等于没登录 —— 当「还没查」，确认后重查
  if (catalog.modelCatalog.note === 'first-run-pending') return { installed: !!st.installed, status: null, unchecked: true }
  return {
    installed: !!st.installed,
    status: {
      loggedIn: ompLoggedInFrom({
        models: catalog.models,
        providerId: provider,
        hint: provider === st.provider && st.loggedIn
      })
    }
  }
}

/** 按整体查时 status 说「选了服务商、还没登录」（step login）：按默认那家再对一次模型目录（P2c-1 真机矩阵修正，2026-12-09）。
 *
 *  `omp:status` 不等探测（2026-11-14）：`omp:saveProvider` 刚作废了模型缓存，这一下主进程手里没有清单，只能按我们自己记的 `loggedInAt` 兜底——
 *  挑的是早就连上、没经我们这边登录的那家时就说 login。背景探测落地后清单若和上次推过的一样，主进程也不推 `omp:statusChanged`。
 *  于是一个对话里配好了，另一个没选模型的空 ET 对话「配置变了」那次重查读到的还是「没配好」，横幅一直「待配置」（主进程这时其实已经 ready）。
 *
 *  `agentChat.modelCatalog` 会等进行中的那次探测（自动触发最多等 2.5 秒）：只有它回的是新探到的清单（status 'ready'）、
 *  列得出默认那家、存下的模型还认，才改判就绪——判据同主进程 statusOf（`ompLoggedInFrom` + `ompModelUsable`）。
 *  **只往就绪改，不往回改**：目录没探完（loading，含首启确认前的替身）/ 出错 / 抛错 / 对不上，一律照 status 原话。
 *  别的 step（ready / provider / model / blocked）不读目录，结果与以前相同。 */
async function defaultProviderConfirmed(st: OmpStatusPick, api: OmpAuthProbeApi): Promise<boolean> {
  if (st.step?.k !== 'login' || !st.installed || !st.provider) return false
  try {
    const catalog = await api.agentChat.modelCatalog('omp')
    if (catalog.modelCatalog.status !== 'ready') return false
    return ompLoggedInFrom({ models: catalog.models, providerId: st.provider, hint: false }) && ompModelUsable(catalog.models, st.model)
  } catch {
    return false
  }
}
