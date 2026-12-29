/**
 * 往某个规则文件（AGENTS.md 等）里写/清我们那一段托管区。electron-free，可裸测。
 *
 * **只动标记之间的内容**，用户写在区外的一个字不碰（纪律 6）；
 * 真有改动且文件原本有内容时，写之前先备份成 `.eas-backup`（纪律 5）。
 * 清理（text === null）遇到文件不存在 → 不建目录、不建文件 —— 没装过的工具别替它建配置目录。
 * 内容没变 → 不写、不备份、不动 mtime。
 *
 * @returns 是否真的写了盘
 */
import fs from 'fs'
import path from 'path'

export function writeManagedRegion(
  f: string,
  text: string | null,
  marks: { begin: readonly string[]; end: string }
): boolean {
  const exists = fs.existsSync(f)
  if (!exists && text === null) return false
  const raw = exists ? fs.readFileSync(f, 'utf8') : ''
  let next = raw
  for (const b of marks.begin) {
    const i = next.indexOf(b)
    const j = next.indexOf(marks.end)
    if (i >= 0 && j > i) next = next.slice(0, i) + next.slice(j + marks.end.length)
  }
  next = next.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '')
  if (text) next = next.trim() ? next.replace(/\n*$/, '') + '\n\n' + text + '\n' : text + '\n'
  if (exists && next === raw) return false
  fs.mkdirSync(path.dirname(f), { recursive: true })
  if (raw) {
    try {
      fs.copyFileSync(f, f + '.eas-backup')
    } catch {
      /* 备份失败不阻断 */
    }
  }
  fs.writeFileSync(f, next)
  return true
}
