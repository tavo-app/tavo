// src/shared/phoneParams.ts
// 手机「模型键」的纯逻辑（2026-10-28，docs/superpowers/specs/2026-10-28-phone-model-key-design.md）：
// 品牌 id、强度档、参数校验、cfg 指纹。主进程（chat 回包的 cfg、setParams 校验）与渲染层（startSession 校验）共用——
// 同一件事只判一处，「到底谁说了算」不能有两个答案。手机端（网页 / iOS）只照回包画，不自己判。
import type { ChatModelOption } from './agentChat.ts'
import { ompProviderFromSelector } from './ompProvider.ts'

export type PhoneCan = 'yes' | 'busy' | 'readonly'
export interface EffortLevel { id: string; label: string }
export interface PhoneCfg {
  cli: string
  brand: string
  model: string
  modelLabel: string
  effort: string
  effortLabel: string
  can: PhoneCan
}

/** 字符串参数的长度上限（模型 id / 强度 id） */
export const PARAM_MAX = 200
/** 品牌 id 的形状（= ProviderBrandIcon 的 BRANDS 表的键：小写服务商 id）。brands 动作只认这个形状 */
export const BRAND_ID = /^[a-z0-9][a-z0-9-]{0,39}$/
const CONTROL = /[\u0000-\u001f\u007f]/

/** 品牌 id = `ProviderBrandIcon` 的 `BRANDS` 表的键（小写服务商 id），电脑与手机共用同一张表、不另抄一份。
 *  Claude → anthropic；Codex → openai；omp → 当前模型「供应商/模型」里的供应商（取不到 omp）；其余 CLI → CLI id */
export function brandIdOf(cli: string, model?: string): string {
  if (cli === 'claude') return 'anthropic'
  if (cli === 'codex') return 'openai'
  if (cli === 'omp') return ompProviderFromSelector(model) ?? 'omp'
  return cli
}

/** 一个模型能用的强度档：模型自带的优先，否则用 CLI 级的；两边都没有 = [] */
export function effortLevelsOf(
  models: readonly ChatModelOption[],
  cliLevels: readonly EffortLevel[] | undefined,
  modelId: string | undefined
): { levels: EffortLevel[]; defaultEffort: string } {
  const m = modelId ? models.find((x) => x.id === modelId) : undefined
  const levels = m?.effortLevels?.length ? m.effortLevels : cliLevels ?? []
  return { levels: levels.map((l) => ({ id: l.id, label: l.label })), defaultEffort: m?.defaultEffort ?? '' }
}

export const labelOfModel = (models: readonly ChatModelOption[], id: string): string => models.find((m) => m.id === id)?.label ?? id
export const labelOfEffort = (levels: readonly EffortLevel[], id: string): string => (id === '' ? '' : levels.find((l) => l.id === id)?.label ?? id)

export type ParamsCheck = { ok: true; model?: string; effort?: string } | { ok: false; error: 'bad-model' | 'bad-effort' }

const okStr = (v: unknown): v is string => typeof v === 'string' && v.length <= PARAM_MAX && !CONTROL.test(v)

/** 手机来的 { model?, effort? } 过不过：**只认清单里的值**（模型 id 会被写成 `/model <id>` 送进 CLI stdin，不能是任意字符串）。
 *  强度按「这次生效的模型」的档位判（带了 model 用新的，否则用 currentModel）；换了模型而没带强度 = 强度回默认 ''（同电脑：onSetParams({ model, effort: '' })）。
 *  空串强度合法（= 默认档）；什么都没带 / 不是对象 = bad-model */
export function validateParams(
  input: unknown,
  models: readonly ChatModelOption[],
  cliLevels: readonly EffortLevel[] | undefined,
  currentModel: string | undefined
): ParamsCheck {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'bad-model' }
  const p = input as { model?: unknown; effort?: unknown }
  if (p.model === undefined && p.effort === undefined) return { ok: false, error: 'bad-model' }
  let model: string | undefined
  if (p.model !== undefined) {
    if (!okStr(p.model) || p.model === '' || !models.some((m) => m.id === p.model)) return { ok: false, error: 'bad-model' }
    model = p.model
  }
  let effort: string | undefined
  if (p.effort !== undefined) {
    if (!okStr(p.effort)) return { ok: false, error: 'bad-effort' }
    const { levels } = effortLevelsOf(models, cliLevels, model ?? currentModel)
    if (p.effort !== '' && !levels.some((l) => l.id === p.effort)) return { ok: false, error: 'bad-effort' }
    effort = p.effort
  }
  if (model !== undefined && effort === undefined && model !== currentModel) effort = ''
  return { ok: true, ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) }
}

/** cfg 的指纹（chat 回包的 ch，思路同 oh）：FNV-1a，36 进制。手机带上手里那份的 ch，对得上就不再发 cfg */
export function cfgHash(c: PhoneCfg): string {
  const s = [c.cli, c.brand, c.model, c.modelLabel, c.effort, c.effortLabel, c.can].join('\u0001')
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(36)
}

/** chat 回包里 cfg 这一段：ch 总带；手机带的 ch 对得上就不发 cfg（省流量，闲时一拍只多十来个字节） */
export function cfgBody(c: PhoneCfg, asked: unknown): { ch: string; cfg?: PhoneCfg } {
  const ch = cfgHash(c)
  return typeof asked === 'string' && asked === ch ? { ch } : { ch, cfg: c }
}
