// Host event shapes only. Never parse commands, prose or arbitrary MCP payloads as write evidence.
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
function json(v: unknown): Record<string, unknown> | null {
  if (typeof v !== 'string' || v.length > 4_000_000 || !v.startsWith('{')) return null
  try {
    const parsed = JSON.parse(v)
    return obj(parsed) ? parsed : null
  } catch {
    return null
  }
}
export function shellPaths(changes: unknown): string[] {
  const a = json(changes)?.fileChanges
  return Array.isArray(a)
    ? a
        .slice(0, 20)
        .flatMap((f) => (obj(f) && typeof f.path === 'string' && f.path.length <= 1024 ? [f.path] : []))
    : []
}
export function editPaths(e: Record<string, unknown>): string[] {
  if (e.kind !== 'edit' || e.state !== 'ok' || e.roomTaskPrivate || (obj(e.tool) && e.tool.server))
    return []
  const d = json(e.detail)
  if (!d) return []
  if (d.type === 'file_change') {
    const result = json(e.output)
    const completed = result?.type === 'file_change' ? result : d
    return completed.status === 'completed' && Array.isArray(completed.changes)
      ? completed.changes.flatMap((c) => (obj(c) && typeof c.path === 'string' ? [c.path] : []))
      : []
  }
  // Claude's edit/write inputs, and structured post-completion edit events from ACP.
  if (Array.isArray(d.fileChanges)) return shellPaths(e.detail)
  const p = d.file_path ?? d.path ?? d.filePath ?? d.notebook_path
  const write =
    typeof d.content === 'string' ||
    typeof d.new_string === 'string' ||
    typeof d.newText === 'string' ||
    typeof d.new_source === 'string' ||
    Array.isArray(d.edits)
  return typeof p === 'string' && write ? [p] : []
}
