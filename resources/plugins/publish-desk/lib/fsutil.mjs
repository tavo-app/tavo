// 文件系统小工具（Windows 加固）。
import nodeFs from 'node:fs'

const sleep = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } catch { /* 不能阻塞就直接重试 */ } }

/** rename 覆盖已有文件。Windows 上杀毒 / 索引 / 另一个进程刚好占着目标时会短暂报 EPERM / EBUSY / EACCES，重试几次就好；
 *  其它平台上这几个错误码是真实的权限问题，立刻抛。重试用完仍失败就抛最后那个错误。 */
export function renameReplace(from, to, { fs = nodeFs, platform = process.platform, wait = sleep, retries = 6 } = {}) {
  for (let i = 0; ; i++) {
    try { fs.renameSync(from, to); return } catch (e) {
      if (platform !== 'win32' || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || i >= retries) throw e
      wait(10 * (i + 1))
    }
  }
}
