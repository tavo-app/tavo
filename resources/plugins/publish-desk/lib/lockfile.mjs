// 生成的文件，别直接改：正本是仓库里的 scripts/plugin-shared/lockfile.mjs，改完跑 node scripts/gen-plugin-lockfile.mjs。
// 随包插件写数据文件用的跨进程锁 —— 正本。
//
// 三个随包插件（执行清单、自媒体助手、时间线）的 lib/lockfile.mjs 都是这份的抄本，由
// scripts/gen-plugin-lockfile.mjs 生成（插件是各自独立的进程和目录，引不到宿主的代码）。
// 改这里之后跑一次 node scripts/gen-plugin-lockfile.mjs；scripts/lib/pluginLockfile.test.mjs 拦着不一致。
//
// 用法：锁内的活都是同步的、很短（读 → 改 → 写临时文件 → 改名）：
//   const fd = acquireLock(lock, () => { throw Error('正在写入…') })
//   try { … } finally { releaseLock(fd, lock) }
// 残留的锁（上次进程在锁内被杀）：文件修改时间超过 STALE_LOCK_MS 视为失效，清掉重拿一次。
// 没到时间的一律算「别人正在写」，按调用方给的 busy() 报，不等、不抢。
// 只用 node:fs，不依赖宿主。
import fs from 'node:fs'

export const STALE_LOCK_MS = 10_000

/** 拿锁，返回文件描述符。别人正拿着就调 busy()（它应该抛错；不抛的话这里抛一个通用的）。 */
export function acquireLock(lock, busy) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return fs.openSync(lock, 'wx', 0o600) } catch (e) {
      if (e.code !== 'EEXIST') throw e
      const age = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now())
      if (attempt === 0 && age > STALE_LOCK_MS) { try { fs.unlinkSync(lock) } catch {} continue }
      busy?.()
      throw Object.assign(new Error('lock is held: ' + lock), { code: 'BUSY' })
    }
  }
}

/** 放锁：关描述符、删锁文件。删不掉不抛（活已经做完了，留下的锁 10 秒后自己失效）。 */
export function releaseLock(fd, lock) {
  try { fs.closeSync(fd) } catch {}
  try { fs.unlinkSync(lock) } catch {}
}
