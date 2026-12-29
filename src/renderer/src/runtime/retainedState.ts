/** Optional in-memory owner lifetime. Never serialized; ordinary recovery hooks do not use it. */
export function createRetainedState() {
  let active = false; let disposed = false
  const versions = new Map<string, number>()
  const values = new Map<string, unknown>(); const cleanup = new Map<string, () => void>()
  return {
    activate(): void { if (!disposed) active = true },
    keep(): boolean { return active && !disposed },
    read<T>(key: string): T | undefined { return values.get(key) as T | undefined },
    revision(key: string): number { return versions.get(key) ?? 0 },
    write<T>(key: string, value: T): void { if (active && !disposed && !Object.is(values.get(key), value)) { values.set(key, value); versions.set(key, (versions.get(key) ?? 0) + 1) } },
    onDispose(key: string, fn: () => void): () => void {
      if (disposed) return () => {}
      cleanup.set(key, fn)
      return () => { if (cleanup.get(key) === fn) cleanup.delete(key) }
    },
    dispose(): void {
      if (disposed) return
      const release = active
      disposed = true; active = false
      for (const fn of release ? cleanup.values() : []) { try { fn() } catch { /* Other owned releases must still run. */ } }
      cleanup.clear(); values.clear(); versions.clear()
    }
  }
}
export type RetainedState = ReturnType<typeof createRetainedState>
