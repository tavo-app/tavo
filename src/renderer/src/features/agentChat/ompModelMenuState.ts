import type { AgentChatModelCatalog, ChatModelOption } from '../../../../shared/agentChat.ts'
import { ompProviderFromSelector } from '../../../../shared/ompProvider.ts'

export interface OmpProviderGroup {
  id: string
  models: ChatModelOption[]
}

/** 登录回调之后「选择模型」那一步：清单里还没有这家 → 先写「正在加载模型」；有了才摆模型。 */
export function providerModelsReady(provider: string, models: readonly { id: string }[]): boolean {
  return models.some((m) => m.id.startsWith(`${provider}/`))
}

/** 刚登录成功、清单还没回来的那家该不该在厂商栏里显示「加载中」：
 *  清单里已经有它（真实模型或缓存）就不显示 —— 已经能选了，别拿加载态挡人。 */
export function pendingSlotOf(pending: string | null, groups: readonly { id: string }[]): string | null {
  return pending && !groups.some((g) => g.id === pending) ? pending : null
}

export function groupOmpModels(models: ChatModelOption[]): OmpProviderGroup[] {
  const byProvider = new Map<string, ChatModelOption[]>()
  for (const model of models) {
    const provider = ompProviderFromSelector(model.id)
    if (!provider) continue
    const group = byProvider.get(provider) ?? []
    group.push(model)
    byProvider.set(provider, group)
  }
  return [...byProvider].map(([id, models]) => ({ id, models }))
}

export function ompProviderConnected(catalog: AgentChatModelCatalog, providerId: string): boolean {
  if (catalog.modelCatalog.status === 'error') return false
  return groupOmpModels(catalog.models).some((group) => group.id === providerId)
}

export type OmpMenuState =
  | { k: 'models' }
  | { k: 'providers' }
  | { k: 'auth'; provider: string; firstConnection: boolean }
  | { k: 'providerModels'; provider: string; firstConnection: boolean }
  /** 本机部署（Ollama / LM Studio / llama.cpp）：不进 auth-broker，**选到这一家才进这条链路**
   *  —— 有模型就直接选，没有就只教怎么把它跑起来（2026-11-06）。 */
  | { k: 'local'; provider: string }

export type OmpMenuAction =
  | { k: 'add-provider' }
  | { k: 'connect'; provider: string; connected?: boolean }
  | { k: 'authorized' }
  | { k: 'cancel-auth' }
  | { k: 'select-model'; selector: string }
  | { k: 'back-models' }
  | { k: 'connect-local'; provider: string }

export function reduceOmpMenu(state: OmpMenuState, action: OmpMenuAction): OmpMenuState {
  switch (action.k) {
    case 'add-provider': return { k: 'providers' }
    case 'connect':
      return action.connected
        ? { k: 'providerModels', provider: action.provider, firstConnection: false }
        : { k: 'auth', provider: action.provider, firstConnection: true }
    case 'authorized':
      return state.k === 'auth'
        ? { k: 'providerModels', provider: state.provider, firstConnection: state.firstConnection }
        : state
    case 'cancel-auth': return { k: 'providers' }
    case 'select-model':
      return { k: 'models' }
    case 'connect-local': return { k: 'local', provider: action.provider }
    case 'back-models': return { k: 'models' }
  }
}

/** 一个已连接的厂商都没有（探测有确切答案）时，菜单第一次直接进「连接模型服务商」，不摆一个空的模型区。
 *  只在探测有确切答案时（definitive = 真实探测成功）才判「没连」：读取失败 / 加载中不替用户下结论；
 *  只自动一次（tried），用户自己回到别的页就不再弹。 */
export function emptyMenuEntersProviders(input: { view: OmpMenuState['k']; groupCount: number; definitive: boolean; idle: boolean; tried: boolean }): boolean {
  return input.view === 'models' && input.groupCount === 0 && input.definitive && input.idle && !input.tried
}
