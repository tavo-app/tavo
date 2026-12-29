
export interface GraphMemo<G> {
  graph: G
  /** 主进程给的项目指纹；null = 主进程判定不可缓存（文件太多等） */
  fp: string | null
}

export interface GraphMemoStore<G> {
  peek(root: string): GraphMemo<G> | undefined
  put(root: string, graph: G, fp: string | null): void
  clear(root?: string): void
}

/** LRU：Map 插入顺序当最近使用序，读到 / 写入都挪到最后。 */
export function createGraphMemo<G>(max: number): GraphMemoStore<G> {
  const m = new Map<string, GraphMemo<G>>()
  const touch = (root: string, v: GraphMemo<G>): void => {
    m.delete(root)
    m.set(root, v)
    while (m.size > max) m.delete(m.keys().next().value as string)
  }
  return {
    peek(root) {
      const v = m.get(root)
      if (v) touch(root, v)
      return v
    },
    put(root, graph, fp) {
      touch(root, { graph, fp })
    },
    clear(root) {
      if (root === undefined) m.clear()
      else m.delete(root)
    }
  }
}

/** 后台刷新回来的结果要不要换掉正在显示的图。
 *  已经显示着图、且新旧指纹相同（都非 null）→ 不换；其余（没图 / 指纹不同 / 任一方不可缓存 / 强制重扫）→ 换。 */
export function shouldSwap(shown: boolean, shownFp: string | null, nextFp: string | null, force: boolean): boolean {
  if (force || !shown) return true
  return !(nextFp !== null && nextFp === shownFp)
}
