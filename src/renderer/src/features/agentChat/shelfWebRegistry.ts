
export const SHELF_WEB_KEY = 'eas.shelfWeb.v1'
/** 一段对话最多留几个网页：满了关掉最早的、不是正开着的那个 */
export const SHELF_WEB_MAX = 8
/** 最多记几段对话的 */
const KEYS_MAX = 64

export interface ShelfWebPage {
  id: string
  /** 空 = 刚点「+」开的新页签，还没去哪儿（页面画的是起始页）；只在内存里，不写盘，一段对话最多一个 */
  url: string
  title: string
}
export interface ShelfWebState {
  pages: readonly ShelfWebPage[]
  current: string | null
  /** AI 新开了、人还没看过 */
  unread: boolean
  /** 用户自己点开的：工作栏露面时要把面板展开（展开过就清） */
  reveal: boolean
}
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const NONE: ShelfWebState = Object.freeze({ pages: Object.freeze([]) as readonly ShelfWebPage[], current: null, unread: false, reveal: false })

const pageOf = (v: unknown): ShelfWebPage | null => {
  const p = v as Partial<ShelfWebPage> | null
  return p && typeof p.id === 'string' && p.id && typeof p.url === 'string' && p.url ? { id: p.id, url: p.url, title: typeof p.title === 'string' ? p.title : '' } : null
}
function load(storage: Store | undefined): Map<string, ShelfWebState> {
  const out = new Map<string, ShelfWebState>()
  try {
    const raw = JSON.parse(storage?.getItem(SHELF_WEB_KEY) ?? '[]') as unknown
    for (const row of Array.isArray(raw) ? raw.slice(-KEYS_MAX) : []) {
      if (!Array.isArray(row) || typeof row[0] !== 'string' || !Array.isArray(row[1])) continue
      const pages = (row[1] as unknown[]).map(pageOf).filter((p): p is ShelfWebPage => !!p).slice(-SHELF_WEB_MAX)
      if (pages.length) out.set(row[0], { ...NONE, pages, current: pages.some((p) => p.id === row[2]) ? (row[2] as string) : pages[pages.length - 1].id })
    }
  } catch {
    // 坏 JSON / 没有存储：当空的
  }
  return out
}

export type ShelfWebRegistry = ReturnType<typeof createShelfWebRegistry>
export function createShelfWebRegistry(storage: () => Store | undefined, newId: () => string) {
  let all: Map<string, ShelfWebState> | null = null
  const listeners = new Set<() => void>()
  const map = (): Map<string, ShelfWebState> => (all ??= load(storage()))
  const commit = (): void => {
    const m = map()
    while (m.size > KEYS_MAX) m.delete(m.keys().next().value!)
    const rows = [...m].map(([k, s]) => [k, s.pages.filter((p) => p.url), s.pages.find((p) => p.id === s.current)?.url ? s.current : null] as const).filter((row) => row[1].length)
    try {
      if (rows.length) storage()?.setItem(SHELF_WEB_KEY, JSON.stringify(rows))
      else storage()?.removeItem(SHELF_WEB_KEY)
    } catch {
      // 存不下只是重启后不在
    }
    for (const fn of listeners) fn()
  }
  const put = (key: string, next: ShelfWebState): void => {
    const m = map()
    m.delete(key) // 最近用过的排到最后
    if (next.pages.length) m.set(key, next)
    commit()
  }
  const of = (key: string): ShelfWebState => map().get(key) ?? NONE
  return {
    subscribe(fn: () => void): () => void {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    /** 同 subscribe，接上时先报一次：工作栏还没挂上时就点开的，挂上后要补上 */
    follow(fn: () => void): () => void {
      listeners.add(fn)
      fn()
      return () => void listeners.delete(fn)
    },
    of,
    /** 打开一个网址；同一个网址已经开着就切过去、不再开一个。byUser = 用户自己点的：要展开面板；AI 开的只亮点 */
    open(key: string, url: string, byUser: boolean): { id: string; reused: boolean } {
      const s = of(key)
      const had = s.pages.find((p) => p.url === url)
      const id = had?.id ?? newId()
      let pages = had ? s.pages : [...s.pages, { id, url, title: '' }]
      if (pages.length > SHELF_WEB_MAX) {
        const drop = pages.find((p) => !p.url) ?? pages.find((p) => p.id !== s.current && p.id !== id)
        pages = pages.filter((p) => p !== drop)
      }
      put(key, { pages, current: id, unread: !byUser, reveal: byUser })
      return { id, reused: !!had }
    },
    /** 「+」：开一个空页签并切过去；已经有空的就回到它。满了返回 null，一个都不关 */
    blank(key: string): string | null {
      const s = of(key)
      const had = s.pages.find((p) => !p.url)
      if (!had && s.pages.length >= SHELF_WEB_MAX) return null
      const id = had?.id ?? newId()
      put(key, { ...s, pages: had ? s.pages : [...s.pages, { id, url: '', title: '' }], current: id })
      return id
    },
    /** 空页签里选好了去哪儿：就地变成那个网页；那个网页已经开着就切过去、空的收掉。返回最后看着的那个 */
    fill(key: string, id: string, url: string): string {
      const s = of(key)
      const had = s.pages.find((p) => p.url === url)
      const pages = had ? s.pages.filter((p) => p.id !== id) : s.pages.map((p) => (p.id === id ? { ...p, url } : p))
      const current = had?.id ?? id
      put(key, { ...s, pages, current })
      return current
    },
    select(key: string, id: string): void {
      const s = of(key)
      if (s.current !== id && s.pages.some((p) => p.id === id)) put(key, { ...s, current: id })
    },
    /** 网页自己跳转 / 换标题：跟着记（重启、重挂后从这里续上） */
    update(key: string, id: string, patch: { url?: string; title?: string }): void {
      const s = of(key)
      const at = s.pages.find((p) => p.id === id)
      if (!at) return
      const next = { ...at, ...patch }
      if (next.url === at.url && next.title === at.title) return
      put(key, { ...s, pages: s.pages.map((p) => (p === at ? next : p)) })
    },
    close(key: string, id: string): void {
      const s = of(key)
      const at = s.pages.findIndex((p) => p.id === id)
      if (at < 0) return
      const pages = s.pages.filter((p) => p.id !== id)
      put(key, { ...s, pages, current: s.current === id ? (pages[Math.min(at, pages.length - 1)]?.id ?? null) : s.current })
    },
    /** 人看到了：灭点、不再要求展开 */
    seen(key: string): void {
      const s = of(key)
      if (s.unread || s.reveal) put(key, { ...s, unread: false, reveal: false })
    },
    /** 对话窗口没了的一起清掉 */
    sweep(alive: (key: string) => boolean): void {
      const gone = [...map().keys()].filter((k) => !alive(k))
      if (!gone.length) return
      for (const k of gone) map().delete(k)
      commit()
    }
  }
}
