// src/main/agentChat/phoneParams.ts
// 手机视角的「模型 / 强度」纯逻辑（2026-10-28）：chat 回包的 cfg、chatParams 的回包、setParams 的闸门与校验。
// session.ts 只取事实（PhoneParamsFacts）与清单，判断全在这里（有单测）；校验规则在 shared/phoneParams.ts（渲染层 startSession 共用）。
import type { ChatModelOption, ModelCatalogState } from '../../shared/agentChat.ts'
import {
  brandIdOf, effortLevelsOf, labelOfEffort, labelOfModel, validateParams,
  type EffortLevel, type PhoneCan, type PhoneCfg
} from '../../shared/phoneParams.ts'

export interface PhoneParamsFacts {
  cli: string
  model?: string
  effort?: string
  /** 团队成员 / 定时任务的会话（session.ts 的 phoneReadOnly，同发消息那道闸） */
  readonly: boolean
  /** 这一轮还在跑（session.ts 的 turnInFlight） */
  turnInFlight: boolean
}

/** 这段会话此刻「算数」的模型 / 强度：待生效（pending）盖过当前值，同 sessionState.ts 的 effectiveOpts（下一条消息起真正用的就是它）。
 *  **手机的键、菜单、setParams 的校验与回包都读它**：走 pending 路（所有 Codex 会话、被空闲回收了进程的 Claude 会话）改完后 rec.model / effort 不动，
 *  只读 rec 的话手机上一直显示旧值，强度还会按旧模型的档位校验（终审 I1）。`''`（回默认档）也是生效值 */
export function effectiveParams(rec: { model?: string; effort?: string; pending?: { model?: string; effort?: string } }): { model: string | undefined; effort: string | undefined } {
  return { model: rec.pending?.model ?? rec.model, effort: rec.pending?.effort ?? rec.effort }
}

export function canOf(f: Pick<PhoneParamsFacts, 'readonly' | 'turnInFlight'>): PhoneCan {
  return f.readonly ? 'readonly' : f.turnInFlight ? 'busy' : 'yes'
}

/** 强度档的名字按电脑界面语言换（session.ts 接 chat.effort.level.* 词条）：适配器里的档位名是写死的中文，英文界面的手机上会冒汉字。没传 = 原样 */
export type EffortName = (id: string, fallback: string) => string

export function buildCfg(f: PhoneParamsFacts, models: readonly ChatModelOption[], cliLevels: readonly EffortLevel[] | undefined, effortName?: EffortName): PhoneCfg {
  const model = f.model ?? ''
  const effort = f.effort ?? ''
  const { levels } = effortLevelsOf(models, cliLevels, model || undefined)
  return {
    cli: f.cli,
    brand: brandIdOf(f.cli, model || undefined),
    model,
    modelLabel: model ? labelOfModel(models, model) : '',
    effort,
    effortLabel: effort && effortName ? effortName(effort, labelOfEffort(levels, effort)) : labelOfEffort(levels, effort),
    can: canOf(f)
  }
}

export interface ParamsView {
  started: boolean
  cli: string
  brand: string
  model: string
  effort: string
  can: PhoneCan
  models: { id: string; label: string; brand?: string; effortLevels?: EffortLevel[]; defaultEffort?: string }[]
  effortLevels: EffortLevel[]
  defaultEffort?: string
  catalog: { status: ModelCatalogState['status']; source: ModelCatalogState['source']; note?: string }
}

export function buildParamsView(
  started: boolean,
  f: PhoneParamsFacts,
  models: readonly ChatModelOption[],
  cliLevels: readonly EffortLevel[] | undefined,
  catalog: Pick<ModelCatalogState, 'status' | 'source' | 'note'>,
  effortName?: EffortName
): ParamsView {
  const nm = (l: EffortLevel): EffortLevel => ({ id: l.id, label: effortName ? effortName(l.id, l.label) : l.label })
  const model = f.model ?? ''
  const { levels, defaultEffort } = effortLevelsOf(models, cliLevels, model || undefined)
  return {
    started,
    cli: f.cli,
    brand: brandIdOf(f.cli, model || undefined),
    model,
    effort: f.effort ?? '',
    can: canOf(f),
    models: models.map((m) => ({
      id: m.id,
      label: m.label,
      // 只有 omp 的模型各有各的供应商（id 是「供应商/模型」）；Claude / Codex 整份同一个品牌，手机用 cfg.brand
      ...(f.cli === 'omp' ? { brand: brandIdOf('omp', m.id) } : {}),
      ...(m.effortLevels?.length ? { effortLevels: m.effortLevels.map(nm) } : {}),
      ...(m.defaultEffort ? { defaultEffort: m.defaultEffort } : {})
    })),
    effortLevels: levels.map(nm),
    ...(defaultEffort ? { defaultEffort } : {}),
    catalog: { status: catalog.status, source: catalog.source, ...(catalog.note ? { note: catalog.note } : {}) }
  }
}

export type SetParamsError = 'gone' | 'read-only' | 'busy' | 'bad-model' | 'bad-effort'

/** 手机 setParams 的闸门：会话在不在 → 只读 → 这一轮在不在跑 → 校验（只认清单里的值）。通过时只给干净的 { model?, effort? } */
export function decideSetParams(
  f: PhoneParamsFacts | undefined,
  input: unknown,
  models: readonly ChatModelOption[],
  cliLevels: readonly EffortLevel[] | undefined
): { ok: true; clean: { model?: string; effort?: string } } | { ok: false; error: SetParamsError } {
  if (!f) return { ok: false, error: 'gone' }
  if (f.readonly) return { ok: false, error: 'read-only' }
  if (f.turnInFlight) return { ok: false, error: 'busy' }
  const v = validateParams(input, models, cliLevels, f.model || undefined)
  if (!v.ok) return v
  return { ok: true, clean: { ...(v.model !== undefined ? { model: v.model } : {}), ...(v.effort !== undefined ? { effort: v.effort } : {}) } }
}
