// 给手机回包里的会话行补「最新对话摘要」`summary`（看板待办 2026-11-19）。纯函数，取数从外面注入，测试不碰磁盘。
//
// 补在两处，都是**纯新增字段，旧 App 忽略**：
//   · `sessions`（会话列表）每一行——列表行与对话页头显示它；
//   · `status`（动态）的 waiting / running / finished 行——动态页的每一行标题下面也画它（2026-11-19 追加），
//     从动态点进对话时页头用的也是同一句，同一段对话从两个入口进来页头一样。
// 摘要取自对话存档（historySummaryReader.ts），所以只有带存档名 historyKey 的行才有；终端、还没聊过的对话没有就不给，不编。
//
// 三步拆开写（找存档名 → 取数 → 贴上去）是因为动态回包有三个列表：存档名合在一起只取一次，冷读的时间预算才是「一次回包」的预算。

/** 一批存档名 → 它们的摘要（读不到的不在结果里）。agentHistory.ts 的 readSummariesForPhone 就是它 */
export type SummariesOf = (keys: string[]) => ReadonlyMap<string, string>

const keyOf = (r: unknown): string => {
  const k = r && typeof r === 'object' ? (r as { historyKey?: unknown }).historyKey : undefined
  return typeof k === 'string' ? k : ''
}

/** 这几个列表里出现过的存档名（去重；不是数组的列表当没有） */
export function historyKeysOf(...lists: unknown[]): string[] {
  const keys = new Set<string>()
  for (const rows of lists) if (Array.isArray(rows)) for (const r of rows) { const k = keyOf(r); if (k) keys.add(k) }
  return [...keys]
}

/** 取数。没有存档名不调；取数炸了不能拖垮列表——这一次没有摘要而已 */
export function lookupSummaries(keys: string[], summariesOf: SummariesOf): ReadonlyMap<string, string> {
  if (!keys.length) return new Map()
  try { return summariesOf(keys) } catch { return new Map() }
}

/** 给每个带存档名、且取到了摘要的行加 `summary`。rows 不是数组原样还；一个都没取到也原样还（同一个引用） */
export function attachSummaries<T>(rows: T, got: ReadonlyMap<string, string>): T {
  if (!Array.isArray(rows) || !got.size) return rows
  return rows.map((r) => {
    const s = got.get(keyOf(r))
    return s ? { ...(r as object), summary: s } : r
  }) as unknown as T
}
