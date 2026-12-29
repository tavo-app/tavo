// 一条消息里 @ 了哪几台机器：主进程（算本轮可用机器）与渲染层（画芯片 / 候选）共用的**唯一**判据。纯函数、零依赖，浏览器与 Node 都能直接 import。
const TRAILING = new Set([...' \t\r\n', ...'，。、,.;:!?）)；：！？'])
const LEADING = new Set([...'，。、,;:!?（(；：！？'])
/** 命中 `@名字`：前面是开头、空白或标点（「…测试，@名字」），后面是空白 / 结尾 / 常见标点；反引号内不算；区分大小写。 */
export function machineMentions(text: string, names: readonly string[]): string[] {
  const clean = text.replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ')
  const hits: Array<{ at: number; name: string }> = []
  for (const name of new Set(names)) {
    if (!name) continue
    const needle = '@' + name
    for (let i = clean.indexOf(needle); i >= 0; i = clean.indexOf(needle, i + 1)) {
      const before = i === 0 ? ' ' : clean[i - 1]
      const after = clean[i + needle.length]
      if ((/\s/.test(before) || LEADING.has(before)) && (after === undefined || TRAILING.has(after))) { hits.push({ at: i, name }); break }
    }
  }
  return hits.sort((a, b) => a.at - b.at).map(h => h.name)
}
