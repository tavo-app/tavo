// decide 用的真实文件系统适配（唯一碰 fs 的一处，policy.ts 本身保持纯函数）。
// real：已存在路径的 realpath，不存在会抛 ENOENT（policy.resolveForPolicy 依赖这点）；isSymlink：lstat 是否符号链接。
import * as nodeFs from 'node:fs'
import type { PolicyFs } from './policy.ts'

export function nodePolicyFs(): PolicyFs {
  return {
    real: (p) => nodeFs.realpathSync.native(p), // 必须用 native：JS 版会先词法折叠 `..`，与系统先解链接再回退的语义不同
    isSymlink: (p) => {
      try { return nodeFs.lstatSync(p).isSymbolicLink() } catch { return false }
    },
  }
}
