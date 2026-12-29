// 通用 JSON 存储（自媒体助手 P2：选题 / 热点 / 洞察 / 配置各一个文件，放在宿主给的 EAS_PLUGIN_DATA 下）。
// 写法与 store.mjs 一致：进程内排队 + 跨进程锁文件 + 锁内重读 + 临时文件 fsync 后 rename；路径上任何一段是软链接都拒；
// 损坏的文件不覆盖。**不碰 publish-desk.json**：新能力另开文件，回退到旧版插件时旧版不认识它们、也不会误伤它们
// （旧版读 publish-desk.json 要求 schema === 1，同文件升版本等于不可降级）。
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { renameReplace } from './fsutil.mjs'
import { acquireLock, releaseLock } from './lockfile.mjs'

const DEFAULT_MAX = 8 * 1024 * 1024
const fail = (message, code = 'INVALID_INPUT') => { throw Object.assign(new Error(message), { code }) }

function noLink(target) {
  try { if (fs.lstatSync(target).isSymbolicLink()) fail('自媒体助手数据路径不能是符号链接', 'UNSAFE_PATH') }
  catch (e) { if (e.code !== 'ENOENT') throw e }
}
const acquire = (lock) => acquireLock(lock, () => fail('自媒体助手正被另一个进程写入，请稍后再试', 'BUSY'))

/** name：不带扩展名的文件名（如 'assistant-topics'）；empty()：首次的空数据；validate(db)：读出来后校验，不合格就抛（不会覆盖原文件） */
export function createJsonStore({ name, empty, validate, maxBytes = DEFAULT_MAX }) {
  let queue = Promise.resolve()
  const location = () => {
    const dir = process.env.EAS_PLUGIN_DATA
    if (!dir || !path.isAbsolute(dir)) fail('宿主没有提供插件数据目录（EAS_PLUGIN_DATA）', 'NO_DATA_DIR')
    noLink(dir)
    return { dir, file: path.join(dir, `${name}.json`), lock: path.join(dir, `${name}.lock`) }
  }
  function load(loc) {
    noLink(loc.file)
    let raw
    try {
      if (fs.statSync(loc.file).size > maxBytes) fail('自媒体助手数据超过容量上限', 'CORRUPT_DATA')
      raw = fs.readFileSync(loc.file, 'utf8')
    } catch (e) { if (e.code === 'ENOENT') return empty(); throw e }
    let db
    try { db = JSON.parse(raw) } catch { fail('自媒体助手数据损坏（未覆盖原文件）', 'CORRUPT_DATA') }
    if (!db || typeof db !== 'object' || Array.isArray(db) || !Number.isSafeInteger(db.version)) fail('自媒体助手数据损坏（未覆盖原文件）', 'CORRUPT_DATA')
    validate(db)
    return db
  }
  return {
    /** 只读：文件不存在就返回空数据，不建文件 */
    read() { return queue.catch(() => {}).then(() => load(location())) },
    /** 读 → 改 → 写，全程排队；fn 在锁内拿到最新数据，返回值原样返回；fn 抛错就不写 */
    mutate(fn) {
      const run = queue.catch(() => {}).then(() => {
        const loc = location()
        fs.mkdirSync(loc.dir, { recursive: true })
        noLink(loc.lock)
        const fd = acquire(loc.lock)
        let tmp
        try {
          const db = load(loc)
          const result = fn(db)
          db.version += 1
          const text = JSON.stringify(db, null, 2)
          if (Buffer.byteLength(text) > maxBytes) fail('自媒体助手容量超过上限，未写入；可先清理旧数据', 'CAPACITY_EXCEEDED')
          tmp = path.join(loc.dir, `.${name}-${randomUUID()}.tmp`)
          const t = fs.openSync(tmp, 'wx', 0o600)
          try { fs.writeFileSync(t, text); fs.fsyncSync(t) } finally { fs.closeSync(t) }
          renameReplace(tmp, loc.file); tmp = undefined
          return result
        } finally {
          if (tmp) try { fs.unlinkSync(tmp) } catch {}
          releaseLock(fd, loc.lock)
        }
      })
      queue = run
      return run
    }
  }
}
