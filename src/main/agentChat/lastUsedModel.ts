import type { ChatEvent } from '../../shared/agentChat.ts'
import { reusableModelId, type LastModelChoice } from '../../shared/lastModelChoice.ts'

export interface UsedModelLive {
  rec: { cli: string; model?: string; effort?: string }
  /** CLI 在 session.ready 里报的实际模型（Claude 是完整 id；Codex 报空） */
  lastReportedModel?: string
}

export function noteLastUsedModel(live: UsedModelLive, e: ChatEvent, deps: {
  remember: () => boolean
  models: () => readonly { id: string }[]
  current: () => LastModelChoice | undefined
  save: (choice: LastModelChoice) => void
  /** CLI 不报模型时的兜底（session.ts 的 pricingModel：Codex 读 config.toml 顶层默认） */
  fallback: () => string | undefined
}): void {
  if (e.k === 'session.ready') { if (e.model) live.lastReportedModel = e.model; return }
  if (e.k !== 'turn.done' || e.interrupted || e.hollow || !deps.remember()) return
  const { cli } = live.rec
  const model = reusableModelId({
    picked: live.rec.model,
    reported: live.lastReportedModel,
    fallback: deps.fallback(),
    models: deps.models()
  })
  if (!model) return
  const effort = live.rec.effort ?? ''
  const prev = deps.current()?.[cli]
  if (prev?.model === model && prev.effort === effort) return
  deps.save({ [cli]: { model, effort } })
}
