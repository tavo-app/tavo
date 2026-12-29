
import type { ChatModelOption } from '../../shared/agentChat.ts'
import { tm } from '../../shared/i18n/current.ts'
export type ModelOption = ChatModelOption

export type ModelSource = 'probe' | 'cache' | 'fallback' | 'none'

export interface ResolvedModels {
  models: ModelOption[]
  source: ModelSource
  /** 界面/日志用得上：不是现探的就说清楚是哪来的 */
  note?: string
}

/** 落盘结构：按 cli id 存一份 */
export interface CatalogFile {
  [cliId: string]: { at: number; models: ModelOption[] }
}

export function isValidList(v: unknown): v is ModelOption[] {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.every((m) => !!m && typeof m === 'object' && typeof m.id === 'string' && m.id.length > 0 &&
      typeof m.label === 'string' &&
      (m.defaultEffort === undefined || typeof m.defaultEffort === 'string') &&
      (m.effortLevels === undefined || (Array.isArray(m.effortLevels) && m.effortLevels.every(
        (e: unknown) => !!e && typeof e === 'object' && 'id' in e && typeof e.id === 'string' &&
          'label' in e && typeof e.label === 'string'
      ))))
  )
}

/**
 * 三级取值。**探测结果为空数组也算失败** —— 空清单和「问不到」对用户是一回事
 * （下拉里什么都没有），退到降级比显示一个空下拉好。
 * 例外：adapter 声明 `emptyProbeIsAnswer`（omp）时 `emptyIsAnswer` 为真，空数组是确切的答案
 * （探到了、一个厂商都没连，不是没问到）—— 不降级到旧缓存，界面才分得清「没连任何厂商」和「读取失败」。
 */
export function resolveModels(input: {
  probed?: ModelOption[] | null
  cached?: ModelOption[] | null
  fallback?: ModelOption[] | null
  cachedAt?: number
  emptyIsAnswer?: boolean
}): ResolvedModels {
  const emptyAnswer = input.emptyIsAnswer === true && Array.isArray(input.probed) && input.probed.length === 0
  if (isValidList(input.probed)) return { models: input.probed, source: 'probe' }
  if (emptyAnswer) return { models: [], source: 'probe' }
  if (isValidList(input.cached)) {
    const when = input.cachedAt ? new Date(input.cachedAt).toISOString().slice(0, 10) : '之前'
    return { models: input.cached, source: 'cache', note: `没问到最新清单，用的是 ${when} 探测到的那份` }
  }
  if (isValidList(input.fallback))
    return { models: input.fallback, source: 'fallback', note: '内置清单（这个 CLI 没有提供列模型的接口），可能与你的账号不完全一致' }
  return { models: [], source: 'none' }
}

/**
 * 通用 ACP agent（`auth: 'acp'`，ACP 通用化 P2b 任务 4）的清单：它没有探测接口、也没有兜底清单 —— 会话开起来后由它自己报（`capabilities` 事件）。
 * 开会话之前给的是**它最近一次报过的那份**（会话里报的，或登录面板的检测问到的；`acp/acpState.ts` 记在 `acp-state.json`，传进来的 `cached` 就是那一条）→ 没有就空，两种都附一句说明。
 * 不拿内置三家的缓存或兜底充数；内置三家仍走上面的 `resolveModels`，一个字没变。说明给界面看（工具栏的提示），走词典。
 */
export function resolveAcpModels(cached: { at?: number; models?: readonly ModelOption[] } | undefined, agent: string): ResolvedModels {
  const models: unknown = cached?.models
  if (isValidList(models)) {
    const at = cached?.at
    const date = typeof at === 'number' && Number.isFinite(at) && at > 0 && at <= 8.64e15 ? new Date(at).toISOString().slice(0, 10) : '—'
    return { models, source: 'cache', note: tm('chat.acp.modelsCached', { agent, date }) }
  }
  return { models: [], source: 'none', note: tm('chat.acp.modelsUnknown', { agent }) }
}

/** 探测成功后要不要写盘：内容变了才写，避免每开一个会话都碰磁盘 */
export function shouldPersist(prev: ModelOption[] | undefined, next: ModelOption[]): boolean {
  if (!prev) return true
  if (prev.length !== next.length) return true
  return prev.some((m, i) => m.id !== next[i].id || m.label !== next[i].label || m.defaultEffort !== next[i].defaultEffort || JSON.stringify(m.effortLevels) !== JSON.stringify(next[i].effortLevels))
}

/** 解析磁盘上那份，坏了当没有 —— 绝不因为缓存文件损坏影响开会话 */
export function parseCatalog(raw: unknown): CatalogFile {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: CatalogFile = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const e = v as { at?: unknown; models?: unknown }
    if (isValidList(e?.models)) out[k] = { at: typeof e.at === 'number' && Number.isFinite(e.at) && Math.abs(e.at) <= 8.64e15 ? e.at : 0, models: e.models }
  }
  return out
}

/** 落盘清单的键：默认账号 = CLI 名（与旧文件逐字兼容）；其余账号 = `<cli>:<账号 id>`，各账号的可用模型不同，不能共用一份缓存。
 *  旧版本只读 `<cli>` 这个键，多出来的键它忽略（parseCatalog 不挑键名），所以新旧版本来回切都安全。 */
export function catalogKeyOf(cliId: string, accountId?: string): string {
  return !accountId || accountId === 'default' ? cliId : `${cliId}:${accountId}`
}

/** 账号被删后落盘文件里残留的键：`<cli>:<账号 id>` 里账号已不在登记表的，返回要删掉的键（默认账号的键永远不删） */
export function staleCatalogKeys(all: CatalogFile, liveAccountIds: ReadonlySet<string>): string[] {
  return Object.keys(all).filter((k) => {
    const i = k.indexOf(':')
    return i > 0 && !liveAccountIds.has(k.slice(i + 1))
  })
}
