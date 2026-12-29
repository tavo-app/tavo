/** Frame → 它所属项目的 id。子 Frame（文件夹）自己可能没有 projectId，沿 parentId 往上找。
 *  循环引用（理论上不该有，但存档是文件、改坏过一次就够受）用 seen 兜住，不会转不出来。 */
export function projectIdOfFrame(
  frames: { id: string; projectId: string | null; parentId?: string | null }[],
  frameId: string
): string | null {
  const seen = new Set<string>()
  let cur = frames.find((f) => f.id === frameId)
  while (cur && !cur.projectId && cur.parentId && !seen.has(cur.id)) {
    seen.add(cur.id)
    cur = frames.find((f) => f.id === cur!.parentId)
  }
  return cur?.projectId ?? null
}
