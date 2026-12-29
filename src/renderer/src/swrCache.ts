// 「先给旧的、后台刷新」缓存（stale-while-revalidate，2026-11-24）。
//
// 批量候选（@ 里的项目文件、插入选择器的文档 / 多媒体）原来每次打开都重扫一遍磁盘，用户得干等扫完才有内容。
// 这里按 key 留下上一次的结果：再次打开立刻有首屏，同时后台刷新一份，回来时再换上。
// 同一个 key 同一时刻只会有一次扫描在跑（single-flight），预热、打开、重试撞在一起也只扫一次。
// 纯逻辑，时钟可注入，方便单测；不碰 DOM / IPC。

export interface SwrEntry<V> {
  value: V
  /** 写入缓存的时间（毫秒） */
  at: number
}

export interface SwrCache<V> {
  /** 取缓存里的值；超过 ttl 的当没有（并丢掉）。不触发任何加载。 */
  peek(key: string): SwrEntry<V> | undefined
  /** 立即加载并写入缓存；同 key 并发调用共用同一次加载。失败不动旧值，错误抛给调用方。 */
  fetch(key: string, load: () => Promise<V>): Promise<V>
  /** 预热：缓存比 maxAgeMs 新、或已经在加载，就什么都不做；否则后台加载一次，错误吞掉（只是预热）。 */
  prewarm(key: string, load: () => Promise<V>, maxAgeMs: number): void
  clear(key?: string): void
}

export function createSwrCache<V>(opts: { max: number; ttlMs: number; now?: () => number }): SwrCache<V> {
  const now = opts.now ?? Date.now
  // Map 的插入顺序当 LRU：读到 / 写入都挪到最后，超过 max 从最前面丢
  const entries = new Map<string, SwrEntry<V>>()
  const inflight = new Map<string, Promise<V>>()
  const touch = (key: string, e: SwrEntry<V>): void => {
    entries.delete(key)
    entries.set(key, e)
    while (entries.size > opts.max) entries.delete(entries.keys().next().value as string)
  }
  const peek = (key: string): SwrEntry<V> | undefined => {
    const e = entries.get(key)
    if (!e) return undefined
    if (now() - e.at > opts.ttlMs) { entries.delete(key); return undefined }
    touch(key, e)
    return e
  }
  const fetch = (key: string, load: () => Promise<V>): Promise<V> => {
    const running = inflight.get(key)
    if (running) return running
    const p = load().then(
      (value) => { touch(key, { value, at: now() }); return value },
      (err) => { throw err }
    ).finally(() => { if (inflight.get(key) === p) inflight.delete(key) })
    inflight.set(key, p)
    return p
  }
  return {
    peek,
    fetch,
    prewarm(key, load, maxAgeMs) {
      if (inflight.has(key)) return
      const e = entries.get(key)
      if (e && now() - e.at <= maxAgeMs && now() - e.at <= opts.ttlMs) return
      void fetch(key, load).catch(() => { /* 预热失败不打扰任何人，真打开时会再扫一次并按原来的方式报错 */ })
    },
    clear(key) {
      if (key === undefined) { entries.clear(); return }
      entries.delete(key)
    }
  }
}
