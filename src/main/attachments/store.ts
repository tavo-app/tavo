// src/main/attachments/store.ts
// 暂存区索引 <root>/index.json：每个副本的 key / 相对路径 / 大小 / 暂存时间 / 最近使用时间 / 原路径。
// 清扫按它判断，**不靠文件 mtime**（索引内的副本）。写入串行 + 原子（先写临时文件再 rename）。
// **读失败不能当空**：索引读不出来（坏 JSON / 权限 / 句柄耗尽）就当空的话，下一次写入会覆盖所有旧条目，
// 24 小时后旧副本全被当孤儿删掉（评审实测）。所以：只有文件不存在才当空；其它失败把坏文件挪成 .bad-<时间>，
// 再按磁盘上的 <key>/<时间戳-序号>/<文件> 重建（lastUsedAt 记为现在——保留期重新算，宁可多留不错删）。
// 写失败会被记下（saveOk=false），清扫此时不删孤儿——内存里的索引和磁盘已经对不上了。
import fs from 'node:fs'
import path from 'node:path'
import { classifyKind, isSafeAttachKey, type AttachmentKind } from '../../shared/attachments.ts'

export interface IndexItem {
  id: string
  key: string
  /** `<时间戳-序号>/<文件名>` */
  rel: string
  size: number
  kind: AttachmentKind
  stagedAt: number
  lastUsedAt: number
  srcPath?: string
}

function isIndexItem(x: unknown): x is IndexItem {
  const o = x as Partial<IndexItem> | null
  return !!o && typeof o.id === 'string' && typeof o.key === 'string' && typeof o.rel === 'string' &&
    typeof o.size === 'number' && typeof o.stagedAt === 'number' && typeof o.lastUsedAt === 'number'
}

export const SUB_RE = /^\d{8}-\d{6}-\d+$/

export class AttachmentIndex {
  private items: IndexItem[] = []
  private chain: Promise<void> = Promise.resolve()
  private readonly file: string
  private readonly onError: (what: string, err: unknown) => void
  /** 最近一次写盘是否成功。false 时清扫不删孤儿 */
  saveOk = true
  /** 这次 load 是不是走了「重建」（诊断用） */
  recovered = false

  constructor(file: string, onError: (what: string, err: unknown) => void = () => undefined) {
    this.file = file
    this.onError = onError
  }

  async load(now: number = Date.now()): Promise<void> {
    try {
      const raw = JSON.parse(await fs.promises.readFile(this.file, 'utf8')) as { items?: unknown }
      if (!Array.isArray(raw.items)) throw new Error('index: items 不是数组')
      this.items = raw.items.filter(isIndexItem)
      return
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') {
        this.items = []
        return
      }
      this.onError('load', e)
    }
    // 读不出来：挪走坏文件、按磁盘重建
    this.recovered = true
    try {
      await fs.promises.rename(this.file, `${this.file}.bad-${now}`)
    } catch {
      /* 挪不走（权限）也没关系，下面的 save 会尝试覆盖；覆盖不了 saveOk 会置 false */
    }
    this.items = await this.scan(path.dirname(this.file), now)
    await this.save()
  }

  /** 按磁盘重建：<root>/<key>/<时间戳-序号>/<文件> */
  private async scan(root: string, now: number): Promise<IndexItem[]> {
    const found: IndexItem[] = []
    let keys: string[] = []
    try {
      keys = await fs.promises.readdir(root)
    } catch {
      return found
    }
    for (const key of keys) {
      if (!isSafeAttachKey(key)) continue
      let subs: string[] = []
      try {
        subs = await fs.promises.readdir(path.join(root, key))
      } catch {
        continue
      }
      for (const sub of subs) {
        if (!SUB_RE.test(sub)) continue
        try {
          const dir = path.join(root, key, sub)
          if (!(await fs.promises.lstat(dir)).isDirectory()) continue
          for (const f of await fs.promises.readdir(dir)) {
            const st = await fs.promises.lstat(path.join(dir, f))
            if (!st.isFile()) continue
            found.push({ id: `rebuilt-${key}-${sub}`, key, rel: `${sub}/${f}`, size: st.size, kind: classifyKind(f), stagedAt: st.mtimeMs, lastUsedAt: now })
          }
        } catch {
          /* 单个目录读不了就跳过，下次清扫当孤儿处理 */
        }
      }
    }
    return found
  }

  list(): IndexItem[] {
    return this.items.map((i) => ({ ...i }))
  }
  forKey(key: string): IndexItem[] {
    return this.list().filter((i) => i.key === key)
  }

  add(item: IndexItem): Promise<void> {
    this.items = [...this.items.filter((i) => i.id !== item.id), { ...item }]
    return this.save()
  }
  /** 标记「刚用过」：发送消息时、会话（重新）启动时调用 */
  touch(ids: readonly string[], now: number): Promise<void> {
    const set = new Set(ids)
    this.items = this.items.map((i) => (set.has(i.id) ? { ...i, lastUsedAt: now } : i))
    return this.save()
  }
  touchKey(key: string, now: number): Promise<void> {
    this.items = this.items.map((i) => (i.key === key ? { ...i, lastUsedAt: now } : i))
    return this.save()
  }
  remove(ids: readonly string[]): Promise<void> {
    const set = new Set(ids)
    this.items = this.items.filter((i) => !set.has(i.id))
    return this.save()
  }
  removeKey(key: string): Promise<IndexItem[]> {
    const gone = this.items.filter((i) => i.key === key)
    this.items = this.items.filter((i) => i.key !== key)
    return this.save().then(() => gone)
  }
  totalBytes(): number {
    return this.items.reduce((n, i) => n + i.size, 0)
  }

  private save(): Promise<void> {
    const snapshot = JSON.stringify({ v: 1, items: this.items })
    this.chain = this.chain
      .then(async () => {
        const tmp = `${this.file}.${process.pid}.tmp`
        await fs.promises.writeFile(tmp, snapshot, { mode: 0o600 })
        await fs.promises.rename(tmp, this.file)
        this.saveOk = true
      })
      .catch((e) => {
        this.saveOk = false
        this.onError('save', e)
      })
    return this.chain
  }
}
