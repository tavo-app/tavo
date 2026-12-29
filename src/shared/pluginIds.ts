// 多插件接入（P2，spec 7.1）：「这条对话接了哪些插件」的唯一读法。主进程会话记录、启动参数、渲染层 pane 都经它归一。
// 新格式 pluginIds（数组）为准；旧格式 pluginId（单个，2026-08-24 起「一次只带一个」）只在没有数组时兼容。纯函数、零依赖。
export const PLUGIN_IDS_MAX = 16
const ID_MAX = 200

/** 读「这条对话接了哪些插件」：pluginIds 是数组就以它为准（新格式）；否则回落旧字段 pluginId；都没有 → []。
 *  只留非空字符串（≤ 200 字）、按出现顺序去重、最多 PLUGIN_IDS_MAX 个——坏存档 / 手改 JSON 不会把怪东西送进主进程。 */
export function pluginIdsOf(x: { pluginIds?: unknown; pluginId?: unknown } | null | undefined): string[] {
  if (!x) return []
  const raw: unknown[] = Array.isArray(x.pluginIds) ? x.pluginIds : typeof x.pluginId === 'string' ? [x.pluginId] : []
  const out: string[] = []
  for (const v of raw) {
    if (typeof v !== 'string' || v === '' || v.length > ID_MAX || out.includes(v)) continue
    out.push(v)
    if (out.length >= PLUGIN_IDS_MAX) break
  }
  return out
}

/** 两个列表逐项相等（顺序也算）。 */
export function samePluginIds(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const x = a ?? [], y = b ?? []
  return x.length === y.length && x.every((v, i) => v === y[i])
}
