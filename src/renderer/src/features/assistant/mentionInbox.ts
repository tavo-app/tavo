// 「在助理里提到」的待插入通道：右键菜单把要点名的标签放进来，助理输入框（挂载时 / 收到通知时）取走。
// 助理面板关着时输入框没挂载，所以必须是「先放着、挂载后取」，不能直接调一个可能没登记的函数。
const pending: string[] = []
const listeners = new Set<() => void>()
export function pushMention(label: string): void {
  if (!pending.includes(label)) pending.push(label)
  for (const l of listeners) l()
}
export function drainMentions(): string[] { return pending.splice(0, pending.length) }
export function onMentionInbox(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn) } }
export function appendMentions(text: string, labels: readonly string[]): string {
  const lead = text && !/\s$/.test(text) ? ' ' : ''
  return text + lead + labels.map((l) => '@' + l).join(' ') + ' '
}
