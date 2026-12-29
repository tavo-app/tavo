// 从别处（目前只有左侧项目文件树）把**已经在盘上的文件**拖进某个对话的附件区。
//
// 为什么不是 HTML5 拖放：文件树的行拖拽是 mousedown + document 监听那一套（FileTree.startMoveDrag，
// 树内移动文件用的也是它），没有 dataTransfer 可用；而且系统拖放那条路送来的是 File 对象、
// 要走 `attachments.pathFor`，我们这里一开始就握着绝对路径，不该绕回去。
//
// 落点按 DOM 找：对话视图根节点带 `data-leaf-id`，拖到视图任何位置都算（和系统拖放同一个口径——
// 不用瞄准输入框）。注册表按 leafId 存，一个对话一条；视图卸载时注销。
//
// **这里只负责「把路径交给哪个对话」**。能不能收（凭证、超大、超量、目录）全由主进程 `attachments.stage` 判，
// 和系统拖放共用同一套判据与错误码 —— 渲染层不自己加一套。

const targets = new Map<string, (paths: string[]) => void>()

export function registerPathDropTarget(leafId: string, fn: ((paths: string[]) => void) | null): void {
  if (fn) targets.set(leafId, fn)
  else targets.delete(leafId)
}

/** 这个元素（或它的祖先）属于哪个对话。不在任何对话里返回 null。纯 DOM 查询，没有副作用 */
export function leafIdUnder(el: Element | null): string | null {
  const view = el?.closest('.agent-chat-view') as HTMLElement | null
  const id = view?.dataset.leafId
  return id ? id : null
}

/** 把路径交给落点所在的对话。收下了返回 true（调用方据此决定要不要再做「树内移动」那套） */
export function dropPathsAt(el: Element | null, paths: readonly string[]): boolean {
  if (!paths.length) return false
  const leafId = leafIdUnder(el)
  const fn = leafId ? targets.get(leafId) : undefined
  if (!fn) return false
  fn([...paths])
  return true
}

/** 测试用：清空注册表 */
export function __resetPathDropTargets(): void {
  targets.clear()
}
