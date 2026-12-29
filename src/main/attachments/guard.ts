// src/main/attachments/guard.ts
// 暂存区的写入 / 删除边界：固定根 <userData>/attachments，其下只有 <key>/<时间戳-序号>/<文件名> 三级。
// 仿 fsGuard.guardChatImageFile 的做法（固定私有目录、白名单名字、拒绝符号链接祖先、realpath 前缀比对），
// **不改 fsGuard 现有的白名单**——放宽它会把 fs:* 的所有写操作一起放宽（01 号图纸红线）。
// 零 electron：根目录由调用方传入，单测直接 import。
import fs from 'node:fs'
import path from 'node:path'
import { isSafeAttachKey } from '../../shared/attachments.ts'

export type GuardFail = { ok: false; code: 'bad-key' | 'bad-segment' | 'root-invalid' | 'symlink' | 'escape' }
export type GuardOk = { ok: true; path: string; root: string }

/** 单级名字：不含分隔符 / 控制字符 / NUL，不是 . 或 ..，≤255 字符（文件名已经过 sanitizeFileName，这里是最后一道） */
const SEGMENT_RE = /^[^/\\\u0000-\u001f\u007f]{1,255}$/
const isSafeSegment = (s: string): boolean => s !== '.' && s !== '..' && SEGMENT_RE.test(s)

export function ensureRoot(root: string): void {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
}

/** 解析并校验 <root>/<key>[/<rel…>]。路径必须落在 root 的 realpath 里，已存在的每一级祖先都不能是符号链接。
 *  返回的 path 基于 root 的 realpath（macOS 的 /var → /private/var 这类别名已解开），调用方后续一律用它。 */
export function resolveInStaging(root: string, key: string, ...rel: string[]): GuardOk | GuardFail {
  if (!isSafeAttachKey(key)) return { ok: false, code: 'bad-key' }
  if (!rel.every(isSafeSegment)) return { ok: false, code: 'bad-segment' }
  let realRoot: string
  try {
    if (fs.lstatSync(root).isSymbolicLink()) return { ok: false, code: 'symlink' }
    realRoot = fs.realpathSync(root)
  } catch {
    return { ok: false, code: 'root-invalid' }
  }
  let cur = realRoot
  for (const seg of [key, ...rel]) {
    cur = path.join(cur, seg)
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) return { ok: false, code: 'symlink' }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') break // 还不存在的部分没有符号链接可言
      return { ok: false, code: 'escape' }
    }
  }
  const target = path.join(realRoot, key, ...rel)
  if (!target.startsWith(realRoot + path.sep)) return { ok: false, code: 'escape' }
  return { ok: true, path: target, root: realRoot }
}

/** 拷贝期间的落脚点：暂存根下的 .incoming/<id>/。**不在任何 <key> 里**，所以不会被 --add-dir 放行出去；
 *  拷完设好只读再整体移进 <key>（fsutil.moveIntoKeyDir）。<key> 是白名单字符（没有点），不会和 .incoming 撞名 */
export const INCOMING_DIR = '.incoming'
export function incomingPath(root: string, id: string, name?: string): string {
  return name === undefined ? path.join(root, INCOMING_DIR, id) : path.join(root, INCOMING_DIR, id, name)
}

/** file 是不是在 keyDir 之下（两边都用 native realpath 解开；校验的和之后读的是同一条真实路径） */
export function realInside(keyDir: string, file: string): string | null {
  try {
    const realKey = fs.realpathSync.native(keyDir)
    const real = fs.realpathSync.native(file)
    return real.startsWith(realKey + path.sep) ? real : null
  } catch {
    return null
  }
}
