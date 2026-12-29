// src/main/attachments/remove.ts
// 删暂存副本。删除永远基于 guard 解析后的路径，且只在暂存根里；子目录是 0555，所以要先放开 <key> 与子目录的写权限。
// chmod 会跟随符号链接——<key> 里万一有指向别处（比如 ~/.ssh/id_rsa）的软链，chmod 它就改了人家的权限，所以每个条目先 lstat，只放开真目录。
import fs from 'node:fs'
import path from 'node:path'
import { withKeyLock, withWritableKeyDir } from './fsutil.ts'
import { resolveInStaging } from './guard.ts'

/** 只对真目录（不是符号链接）chmod 0755 */
export async function openDir(p: string): Promise<void> {
  try {
    const st = await fs.promises.lstat(p)
    if (st.isDirectory() && !st.isSymbolicLink()) await fs.promises.chmod(p, 0o755)
  } catch {
    /* 已经没了 */
  }
}

/** 删 <root>/<key>/<sub>（一个附件一个子目录）。已经不在了也算成功 */
export function removeStagedDir(root: string, key: string, sub: string): Promise<boolean> {
  const keyG = resolveInStaging(root, key)
  const subG = resolveInStaging(root, key, sub)
  if (!keyG.ok || !subG.ok) return Promise.resolve(false)
  return withKeyLock(key, async () => {
    try {
      await fs.promises.lstat(subG.path)
    } catch {
      return true
    }
    return withWritableKeyDir(keyG.path, async () => {
      await openDir(subG.path)
      await fs.promises.rm(subG.path, { recursive: true, force: true })
      return true
    })
  }).catch(() => false)
}

/** 删整个 <root>/<key>（对话被遗忘时）。先把里面的子目录都放开（只放开真目录）再删 */
export function removeKeyDir(root: string, key: string): Promise<boolean> {
  const keyG = resolveInStaging(root, key)
  if (!keyG.ok) return Promise.resolve(false)
  return withKeyLock(key, async () => {
    try {
      await fs.promises.lstat(keyG.path)
    } catch {
      return true
    }
    await openDir(keyG.path)
    for (const sub of await fs.promises.readdir(keyG.path).catch(() => [] as string[])) await openDir(path.join(keyG.path, sub))
    await fs.promises.rm(keyG.path, { recursive: true, force: true })
    return true
  }).catch(() => false)
}
