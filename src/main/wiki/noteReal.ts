// 「这个真实路径算不算库里的一篇笔记」——读工具（wiki_open / wiki_read）、索引遍历（indexer.listNotes）、
// AI 补全读正文（indexJob）共用的同一条判据（终审 M1：以前只有读工具查，索引与补全会把
// `x.md -> .obsidian/plugins/*/data.json` 这种软链的内容读进 manifest / 发给模型）。
// 判据都按 realpath 之后的真实路径：在库根内、扩展名是 .md/.markdown、相对库根的任何一段都不以 . 开头。
// 零 electron、零 IO。
import path from 'node:path'

export const MD_EXT = /\.(md|markdown)$/i

export const insideReal = (rootReal: string, real: string): boolean =>
  real === rootReal || real.startsWith(rootReal.endsWith(path.sep) ? rootReal : rootReal + path.sep)

/** realpath 相对库根后，任何一段以 . 开头（.git、.obsidian、.eas-index…）都不算笔记：软链绕进隐藏目录也拦 */
export const realHasDotSegment = (rootReal: string, real: string): boolean =>
  path.relative(rootReal, real).split(/[\\/]+/).some((x) => x.startsWith('.') && x !== '.')

/** 真实路径是库内、非隐藏、md 后缀的文件路径 */
export const isNoteReal = (rootReal: string, real: string): boolean =>
  insideReal(rootReal, real) && MD_EXT.test(real) && !realHasDotSegment(rootReal, real)

/** 真实路径是库内、非隐藏的目录（软链目录要过它才往下走） */
export const isNoteDirReal = (rootReal: string, real: string): boolean =>
  insideReal(rootReal, real) && !realHasDotSegment(rootReal, real)
