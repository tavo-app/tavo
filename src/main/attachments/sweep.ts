// src/main/attachments/sweep.ts
// 清扫暂存区。按索引异步做，**不在启动时同步扫**（旧的 pasteImages.ts 在 index.ts 里同步清扫会卡启动），
// 也不靠文件 mtime 判断在索引里的副本。几件事：
//  ① 过期：自最近使用起超过保留期（对话 30 天 / 终端 24 小时）且 key 没有在线会话；
//  ② 总量：超过上限按最久未用淘汰（同样跳过在线会话）；
//  ③ 异物：<key> 里不是「时间戳-序号」目录的东西（.claude 之类——被 --add-dir 放行的目录里的 skills 会被 Claude 加载）：**立刻删，不看年龄、在线的 key 也删**；
//  ④ 孤儿：<key> 里形状对、但索引里没有，且 24 小时没动过 → 删（在线 key 不删；索引上次没写成功时也不删——内存里的索引和磁盘对不上）；
//  ⑤ .incoming 里超过 1 小时的拷贝残渣；
//  ⑥ 没有在线会话、索引里也没有条目的空 <key> 目录（每个 Claude 会话起进程时都会建一个空的）。
import fs from 'node:fs'
import path from 'node:path'
import { isSafeAttachKey } from '../../shared/attachments.ts'
import { INCOMING_DIR, resolveInStaging } from './guard.ts'
import { openDir, removeStagedDir } from './remove.ts'
import { SUB_RE, type AttachmentIndex } from './store.ts'

export interface SweepOpts {
  root: string
  index: AttachmentIndex
  now: number
  ttlFor: (key: string) => number
  maxBytes: number
  /** 这个 key 现在有没有在线会话在用（在用的一律不动） */
  isKeyLive: (key: string) => boolean
}

const ORPHAN_AGE_MS = 24 * 3600 * 1000
const INCOMING_AGE_MS = 3600 * 1000

/** 递归放开真目录的写权限（不跟随符号链接）后整棵删掉 */
export async function forceRemoveTree(p: string): Promise<void> {
  const walk = async (q: string): Promise<void> => {
    let st: fs.Stats
    try {
      st = await fs.promises.lstat(q)
    } catch {
      return
    }
    if (!st.isDirectory() || st.isSymbolicLink()) return
    await openDir(q)
    for (const e of await fs.promises.readdir(q).catch(() => [] as string[])) await walk(path.join(q, e))
  }
  await walk(p)
  await fs.promises.rm(p, { recursive: true, force: true })
}

export async function sweepStaging(o: SweepOpts): Promise<{ removed: number }> {
  let removed = 0
  const items = o.index.list()
  const doomed = new Set<string>()
  for (const i of items) {
    if (!o.isKeyLive(i.key) && o.now - i.lastUsedAt > o.ttlFor(i.key)) doomed.add(i.id)
  }
  let total = items.reduce((n, i) => n + (doomed.has(i.id) ? 0 : i.size), 0)
  if (total > o.maxBytes) {
    const candidates = items.filter((i) => !doomed.has(i.id) && !o.isKeyLive(i.key)).sort((a, b) => a.lastUsedAt - b.lastUsedAt)
    for (const i of candidates) {
      if (total <= o.maxBytes) break
      doomed.add(i.id)
      total -= i.size
    }
  }
  for (const i of items) {
    if (!doomed.has(i.id)) continue
    if (await removeStagedDir(o.root, i.key, i.rel.split('/')[0])) removed++
  }
  if (doomed.size) await o.index.remove([...doomed])

  let names: string[] = []
  try {
    names = await fs.promises.readdir(o.root)
  } catch {
    return { removed }
  }
  // ⑤ .incoming 残渣
  if (names.includes(INCOMING_DIR)) {
    const dir = path.join(o.root, INCOMING_DIR)
    for (const e of await fs.promises.readdir(dir).catch(() => [] as string[])) {
      const p = path.join(dir, e)
      try {
        if (o.now - (await fs.promises.lstat(p)).mtimeMs < INCOMING_AGE_MS) continue
        await forceRemoveTree(p)
        removed++
      } catch {
        /* 删不掉下次再说 */
      }
    }
  }

  const known = new Set(o.index.list().map((i) => `${i.key}/${i.rel.split('/')[0]}`))
  for (const key of names) {
    if (!isSafeAttachKey(key)) continue
    const g = resolveInStaging(o.root, key)
    if (!g.ok) continue
    const live = o.isKeyLive(key)
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(g.path, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      const full = path.join(g.path, e.name)
      if (!SUB_RE.test(e.name) || !e.isDirectory()) {
        // ③ 异物
        try {
          await openDir(g.path)
          await forceRemoveTree(full)
          removed++
        } catch {
          /* 下次再说 */
        } finally {
          await fs.promises.chmod(g.path, 0o555).catch(() => undefined)
        }
        continue
      }
      // ④ 孤儿
      if (live || !o.index.saveOk || known.has(`${key}/${e.name}`)) continue
      try {
        if (o.now - (await fs.promises.lstat(full)).mtimeMs < ORPHAN_AGE_MS) continue
      } catch {
        continue
      }
      if (await removeStagedDir(o.root, key, e.name)) removed++
    }
    // ⑥ 空目录
    if (!live && o.index.forKey(key).length === 0) {
      try {
        if ((await fs.promises.readdir(g.path)).length === 0) await fs.promises.rmdir(g.path)
      } catch {
        /* 收不掉就留着，下次清扫再看 */
      }
    }
  }
  return { removed }
}
