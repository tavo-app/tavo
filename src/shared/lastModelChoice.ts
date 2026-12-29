// 新对话按 CLI 继承上一次明确选择的模型与档位。不把某个账号的目录降级写成全局选择。
export type LastModelChoice = Record<string, { model: string; effort: string }>

/** 渲染层送来的「上次选择」：逐条挑字符串并截断；cliId 只收小写标识符，别的一律丢弃。 */
export function sanitizeLastModelChoice(value: unknown): LastModelChoice {
  const out: LastModelChoice = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out
  for (const [cli, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(cli)) continue
    if (!raw || typeof raw !== 'object') continue
    const v = raw as { model?: unknown; effort?: unknown }
    out[cli] = {
      model: typeof v.model === 'string' ? v.model.slice(0, 200) : '',
      effort: typeof v.effort === 'string' ? v.effort.slice(0, 40) : ''
    }
  }
  return out
}

export function reusableModelId(i: { picked?: string | null; reported?: string | null; fallback?: string; models: readonly { id: string }[] }): string {
  if (i.picked) return i.picked
  const reported = i.reported || ''
  if (!reported) return i.fallback || ''
  if (i.models.some(m => m.id === reported)) return reported
  const family = /^claude-([a-z][a-z0-9]*)-\d+(?:-\d+)?$/i.exec(reported)?.[1]?.toLowerCase()
  return family && i.models.some(m => m.id === family) ? family : reported
}
