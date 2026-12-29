// 索引写入的唯一闸（终审 I3）：凡是主进程往 `<库>/.eas-index/` 写东西的地方——「更新索引」（basesIpcCore.rebuildIndex）、
// AI 补全任务（indexJob 的 manifest / folders / 总览）、wiki_write 写后标 stale（tools.markIndexStale）——都必须过这里。
// 以前只有 rebuildIndex 过 decide，另外两条直接用 nodeIndexIO：只读库里的 `.eas-index` 若是指向笔记目录的软链，
// 补全的 rename 写就落进用户笔记里了。
//
// 规矩：每次写都**现读连接表**判 `decide(...,'index')`（perm 中途改了立即生效），**只对 decide 给的 resolved 动手**；
// 拒绝 / 无法验证一律抛 IndexWriteBlocked（失败关闭），调用方据此给出可读的失败原因。
// 唯一的例外是 rebuildIndex 生成「可写本地库根 index.md」（allowRootIndex），那一条另判 decide('write')。
// 零 electron，node --test 直接加载。
import path from 'node:path'

import type { WikiBase } from '../../shared/wikiBases.ts'
import type { IndexIO } from './indexer.ts'
import { decide, type PolicyFs } from './policy.ts'

/** 索引写被闸拒绝（只读库 `.eas-index` 是软链、越界、无法验证、库已被移除…）。消息固定、不含路径。 */
export class IndexWriteBlocked extends Error {
  constructor() {
    super('writeBlocked')
    this.name = 'IndexWriteBlocked'
  }
}

export interface IndexIoGuardOpts {
  readBases(): WikiBase[]
  policyFs: PolicyFs
  caseInsensitive?: boolean
  /** 只为某一个库写（rebuildIndex）：库已不在连接表里 → 拒 */
  baseId?: string
  /** 允许写「可写本地库的根 index.md」（只有 rebuildIndex 用） */
  allowRootIndex?: boolean
}

/** 给 IndexIO 套上写闸：读原样透传，writeFileAtomic / mkdir / rm 先过 decide，再对 resolved 动手。 */
export function guardIndexIo(io: IndexIO, g: IndexIoGuardOpts): IndexIO {
  const ok = (p: string, allowRootIndex: boolean): string => {
    const bases = g.readBases()
    const cur = g.baseId === undefined ? undefined : bases.find((x) => x.id === g.baseId)
    if (g.baseId !== undefined && !cur) throw new IndexWriteBlocked()
    const opts = { caseInsensitive: g.caseInsensitive ?? false }
    const di = decide(bases, p, 'index', g.policyFs, opts)
    if (di.allow) return di.resolved
    if (allowRootIndex && g.allowRootIndex && cur && cur.kind === 'local' && cur.perm === 'write' && p === path.join(cur.path, 'index.md')) {
      const dw = decide(bases, p, 'write', g.policyFs, opts)
      if (dw.allow) return dw.resolved
    }
    throw new IndexWriteBlocked()
  }
  return {
    ...io,
    // async：拒绝一律表现为 rejected promise（调用方都 await，不会出现同步抛出绕过 .catch 的情况）
    writeFileAtomic: async (p, d) => io.writeFileAtomic(ok(p, true), d),
    mkdir: async (p) => io.mkdir(ok(p, false)),
    rm: async (p) => io.rm(ok(p, false))
  }
}
