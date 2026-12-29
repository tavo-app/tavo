// 用户在面板上的改动记录，整理给 AI 看（纯函数；原始记录 changes.jsonl 一条不动）。
// 一格一格点时长、连着推滑杆，每下都是一条记录：不合并的话，几十条微调会把更早的改动挤出「最近 N 条」，AI 就不知道用户还动过别的。
export const MERGE_MS = 2000, CHANGES_MAX = 20

const MERGEABLE = new Set(['clip', 'set', 'trim', 'volume', 'speed'])
/** 改的是不是「同一样东西的同几个字段」：只看单条 op 且指明了对象的，新建 / 删除 / 撤销一律不合并 */
function target(e) {
  const op = e.ops?.length === 1 ? e.ops[0] : null, on = op?.id ?? op?.path
  return op && on && MERGEABLE.has(op.op) ? [op.op, on, ...Object.keys(op).sort()].join('|') : null
}

/** 前后脚（MERGE_MS 内）对同一样东西的连续微调合成一条，留最后的值。版本号不连着说明中间有 AI 的改动，不合 */
export function mergeChanges(entries) {
  const out = []
  for (const e of entries) {
    const last = out[out.length - 1], k = target(e)
    if (last && k && k === target(last) && e.rev === last.rev + 1 && Date.parse(e.at) - Date.parse(last.at) <= MERGE_MS) out[out.length - 1] = { ...e, fromRev: last.fromRev ?? last.rev, merged: (last.merged ?? 1) + 1 }
    else out.push(e)
  }
  return out
}

/** 合并后取最近的 max 条；更早的不悄悄丢，写明还有几条 */
export function recentChanges(entries, max = CHANGES_MAX) {
  const all = mergeChanges(entries), cut = all.length - max
  return { panelChanges: all.slice(-max), ...(cut > 0 ? { earlier: { count: cut, note: `更早还有 ${cut} 条没列出；结果看 net（从 sinceRev 到现在一共变了什么），没有 net 就 video_get` } } : {}) }
}
