// 按文件 mtime + size 认的小缓存（2026-10-22 终审 F3）：手机对话每 0.9 秒拉一次，冷前缀要读整份存档（可能几十 MB）再解析，
// 文件没变就别重新解析；但**解析后的大档在内存里比文件还大，弱机器上不能常驻**——同 agentHistoryArchive.ts 那份缓存的规矩：
// 最多留 max 份（最近使用挤掉最久没用的），idleMs 没用就放掉（读的时候过期不算命中；计时器到点清，unref 不拖住进程退出）。
// 零 electron，测试直接跑。

export interface FileStamp { mtimeMs: number; size: number }
export interface StatCache<V> {
  /** 命中 = 同一个文件、mtime 与 size 都对得上、没过期；命中续期并算「最近用过」。对不上的那条顺手丢掉 */
  get(file: string, st: FileStamp): V | undefined
  set(file: string, st: FileStamp, value: V): void
  size(): number
  clear(): void
}

export function createStatCache<V>({ max, idleMs }: { max: number; idleMs: number }): StatCache<V> {
  const map = new Map<string, FileStamp & { value: V; usedAt: number }>()
  let timer: ReturnType<typeof setTimeout> | null = null
  const sweep = (): void => {
    const now = Date.now()
    for (const [file, hit] of map) if (now - hit.usedAt >= idleMs) map.delete(file)
    if (timer) { clearTimeout(timer); timer = null }
    if (!map.size) return
    // 下一次到点 = 最早那条刚好过期的时刻（不是固定再等 idleMs：不然一直有新的进来，旧的永远等不到清）
    let oldest = Infinity
    for (const hit of map.values()) oldest = Math.min(oldest, hit.usedAt)
    timer = setTimeout(sweep, Math.max(0, oldest + idleMs - now))
    ;(timer as { unref?: () => void }).unref?.()
  }
  return {
    get(file, st) {
      const hit = map.get(file)
      if (!hit) return undefined
      if (hit.mtimeMs !== st.mtimeMs || hit.size !== st.size || Date.now() - hit.usedAt >= idleMs) { map.delete(file); return undefined }
      hit.usedAt = Date.now()
      map.delete(file)
      map.set(file, hit)
      return hit.value
    },
    set(file, st, value) {
      map.delete(file)
      map.set(file, { mtimeMs: st.mtimeMs, size: st.size, value, usedAt: Date.now() })
      while (map.size > max) map.delete(map.keys().next().value as string)
      sweep()
    },
    size: () => map.size,
    clear() {
      map.clear()
      if (timer) { clearTimeout(timer); timer = null }
    }
  }
}
