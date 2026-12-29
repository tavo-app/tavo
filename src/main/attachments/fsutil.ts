// src/main/attachments/fsutil.ts
// 暂存目录的权限舞蹈与并发控制。
//
// <key> 目录平时 0555（只读——挡住有人往被 --add-dir 放行的目录里新建 .claude/skills；探针 12 证实放行的目录是可写的）。
// **加子目录的唯一办法是 moveIntoKeyDir**：副本先在暂存根下的 .incoming/ 里拷好（不在任何被放行的目录里），
// 然后同步地「放开 <key> → rename 进去 → 收回」，三步之间没有 await——<key> 可写的窗口是微秒级，不是拷贝那么久。
// （实测 macOS：把 0555 的目录 rename 进另一个父目录会 EACCES，所以搬的时候子目录还是 0755，搬完立刻在新位置收成 0555。）
// 删除（withWritableKeyDir）同理只在短操作里放开。
// 同一个 key 的操作串行；所有 key 合起来最多 2 个拷贝同时跑（方案：同时最多 2 个大文件在拷）。
import fs from 'node:fs'

const locks = new Map<string, Promise<unknown>>()

/** 同一个 key 串行执行 fn */
export function withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  const tail = next.then(() => undefined, () => undefined)
  locks.set(key, tail)
  void tail.then(() => {
    if (locks.get(key) === tail) locks.delete(key)
  })
  return next
}

let running = 0
const waiting: Array<() => void> = []
const MAX_COPIES = 2
/** 全局最多 MAX_COPIES 个拷贝同时跑 */
export async function withCopySlot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_COPIES) await new Promise<void>((r) => waiting.push(r))
  running++
  try {
    return await fn()
  } finally {
    running--
    waiting.shift()?.()
  }
}

/** keyDir 必须仍是真目录、不是符号链接：拷贝可能花了很久，这段时间里它被换成指向别处的链接的话，chmod 会跟着链接把别处的权限改掉 */
function assertRealDir(p: string): void {
  const st = fs.lstatSync(p)
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('暂存 key 目录不是真目录')
}

/** 把拷好的 `from`（暂存根下 .incoming/ 里的目录）整体移成 `to`（<key>/<时间戳-序号>）。**全程同步，中间没有 await** */
export function moveIntoKeyDir(keyDir: string, from: string, to: string): void {
  fs.mkdirSync(keyDir, { recursive: true, mode: 0o755 })
  assertRealDir(keyDir)
  fs.chmodSync(keyDir, 0o755)
  try {
    fs.renameSync(from, to)
    fs.chmodSync(to, 0o555)
  } finally {
    try {
      fs.chmodSync(keyDir, 0o555)
    } catch {
      /* 收不回就留给下一次操作 / 清扫 */
    }
  }
}

/** 临时放开 keyDir 的写权限做 fn（删除用），无论成败都收回成 0555。keyDir 不存在时不建 */
export async function withWritableKeyDir<T>(keyDir: string, fn: () => Promise<T>): Promise<T> {
  const st = await fs.promises.lstat(keyDir)
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('暂存 key 目录不是真目录')
  await fs.promises.chmod(keyDir, 0o755)
  try {
    return await fn()
  } finally {
    await fs.promises.chmod(keyDir, 0o555).catch(() => undefined)
  }
}
