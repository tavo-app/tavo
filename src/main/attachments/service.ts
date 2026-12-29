// src/main/attachments/service.ts
// 暂存区的业务层：校验渲染层来的请求 → stageOne → 记索引；释放、标记使用、清扫、总量闸。零 electron（根目录、home、
// userData、「哪些 key 有在线会话」都由 runtime.ts 注入），所以能用 node --test 直接测。IPC 层（ipc.ts）只是把它挂到 attachments:*。
//
// 渲染层的话一个字都不信：key 走白名单、cwd / path 必须是绝对路径字符串、条数与字节数有上限，
// 凭证拒收在 stageOne 里做（任何「渲染层传路径进来读内容」的通道都要过这一关，03b）。
import fs from 'node:fs'
import path from 'node:path'
import {
  ATTACH_LIMITS,
  ATTACH_MAX_PASTE_BYTES,
  ATTACH_MAX_TOTAL_BYTES,
  isSafeAttachKey,
  ttlFor,
  type Attachment
} from '../../shared/attachments.ts'
import type { AdoptRequest, StageRequest, StageResponse, StageResult } from '../../shared/attachmentsIpc.ts'
import type { Platform } from '../fileAccess/fsReadGuard.ts'
import { removeKeyDir, removeStagedDir } from './remove.ts'
import { resolveInStaging } from './guard.ts'
import { stageOne, type StageCtx, type StagedAttachment } from './stage.ts'
import { AttachmentIndex } from './store.ts'
import { sweepStaging } from './sweep.ts'

export interface ServiceDeps {
  root: string
  homes: readonly string[]
  platform: Platform
  /** 应用自己的数据目录（userData）等：整棵拒收 */
  denyRoots?: readonly string[]
  isKeyLive: (key: string) => boolean
  /** 暂存区总量上限；默认 ATTACH_MAX_TOTAL_BYTES（2GB）。测试里调小 */
  maxTotalBytes?: number
  now?: () => number
  newId?: () => string
  /** 索引读 / 写失败的记录口（runtime.ts 里接到日志） */
  onError?: (what: string, err: unknown) => void
}

export interface AttachmentService {
  stage(req: unknown): Promise<StageResponse>
  /** 粘贴带源数据（2026-11-24）：把别的对话里的附件带进 key。路径是索引里登记过的暂存副本 → 再拷一份（各对话各管各的副本，
   *  删芯片 / 到期互不影响）；副本已到期但有原路径 → 按原路径走 stage；其余路径照走 stage 的全部检查（**不放宽**） */
  adopt(req: unknown): Promise<StageResponse>
  /** 芯片被叉掉 / 发送失败后放弃：删这个 key 下这些 id 的暂存副本（原地引用的不在索引里，不动） */
  release(key: unknown, ids: unknown): Promise<void>
  /** 发送消息时标记「刚用过」，保留期重新算 */
  touch(key: unknown, ids: unknown): Promise<void>
  /** 会话（重新）启动时标记整个 key 刚用过 */
  touchKey(key: string): Promise<void>
  /** 对话被遗忘（agentHistory:forget）时连根删 */
  releaseKey(key: string): Promise<void>
  /** 这个 key 下暂存副本一共多少字节（手机上传的每对话上限用） */
  keyBytes(key: unknown): Promise<number>
  /** 按 key + id 查回暂存副本（手机发送带附件时用：手机只给 id，路径在这里查）。有一个查不到就整体 null，不悄悄少发 */
  lookup(key: unknown, ids: unknown): Promise<Array<{ id: string; path: string; name: string; size: number; kind: Attachment['kind'] }> | null>
  /** 主进程写一份对话记录（换 agent 的交接，spec 2026-12-21）：同一个 name 的旧副本先删。走同一套暂存子目录与索引——
   *  直接放进 key 目录会被 addDirsFor 当异物清掉。返回只读副本的路径，写不成 null */
  putRecord(key: string, name: string, text: string): Promise<string | null>
  /** 上次 putRecord 写的那份还在就回它的路径（不重写：重写会删掉旧的，而新 agent 手里正拿着旧路径） */
  findRecord(key: string, name: string): Promise<string | null>
  sweep(): Promise<number>
}

const isAbs = (p: unknown): p is string => typeof p === 'string' && p.length > 0 && p.length < 4096 && (path.isAbsolute(p) || path.win32.isAbsolute(p)) && !p.includes('\0')
/** phone：手机上传（phone/upload.ts 把收齐的临时文件按路径交进来，和拖文件同一套凭证 / 大小判定） */
const ORIGINS = new Set(['drop', 'paste', 'picker', 'tree', 'phone'])

export function createAttachmentService(deps: ServiceDeps): AttachmentService {
  const now = deps.now ?? Date.now
  const maxTotal = deps.maxTotalBytes ?? ATTACH_MAX_TOTAL_BYTES
  const index = new AttachmentIndex(path.join(deps.root, 'index.json'), deps.onError)
  let loaded: Promise<void> | null = null
  const ready = (): Promise<void> => (loaded ??= index.load(now()))
  const ctx: StageCtx = { root: deps.root, homes: deps.homes, platform: deps.platform, denyRoots: deps.denyRoots, now, newId: deps.newId }
  const bad = (name: string): StageResult => ({ ok: false, code: 'bad-request', name })
  const runSweep = async (): Promise<number> =>
    (await sweepStaging({ root: deps.root, index, now: now(), ttlFor, maxBytes: maxTotal, isKeyLive: deps.isKeyLive })).removed

  /** 对外的形状：没有 stagedAt / rel，**保留 key**——条目自己带着它，release / touch 按条目的 key 走 */
  const publicShape = (a: StagedAttachment): Attachment => {
    const { stagedAt: _at, rel: _rel, ...rest } = a
    return rest
  }

  /** 暂存副本记进索引，返回对外形状 */
  const record = async (a: StagedAttachment): Promise<StageResult> => {
    if (a.staged && a.rel) {
      await index.add({ id: a.id, key: a.key, rel: a.rel, size: a.size, kind: a.kind, stagedAt: a.stagedAt, lastUsedAt: a.stagedAt, srcPath: a.srcPath })
    }
    return { ok: true, attachment: publicShape(a) }
  }
  /** 这条真实路径是不是索引里登记过的暂存副本（路径由 key + rel 推出、过守卫，不按字符串前缀认） */
  const stagedEntry = (real: string): { path: string; srcPath?: string } | null => {
    const root = resolveInStaging(deps.root, 'x')
    if (!root.ok || !real.startsWith(root.root + path.sep)) return null
    const [key, ...rel] = real.slice(root.root.length + 1).split(path.sep)
    if (!isSafeAttachKey(key) || rel.length !== 2) return null
    const hit = index.forKey(key).find((i) => i.rel === rel.join('/'))
    const g = hit ? resolveInStaging(deps.root, key, ...hit.rel.split('/')) : null
    return hit && g?.ok && g.path === real ? { path: g.path, ...(hit.srcPath ? { srcPath: hit.srcPath } : {}) } : null
  }
  const realOf = async (p: string): Promise<string | null> => fs.promises.realpath(p).catch(() => null)

  return {
    async stage(req) {
      await ready()
      const r = req as Partial<StageRequest> | null
      if (!r || !isSafeAttachKey(r.key) || !isAbs(r.cwd) || !ORIGINS.has(r.origin as string) || !Array.isArray(r.items) || r.items.length === 0 || r.items.length > ATTACH_LIMITS.maxFiles) {
        return { results: [bad('')] }
      }
      // 总量闸：超了先按最久未用淘汰一轮（跳过在线会话的 key），还超就拒收——否则对一个在线会话反复 stage，磁盘只增不减
      if (index.totalBytes() > maxTotal) await runSweep()
      const noSpace = index.totalBytes() > maxTotal
      const results: StageResult[] = []
      for (const item of r.items) {
        const it = item as { path?: unknown; name?: unknown; bytes?: unknown } | null
        const nameOf = typeof it?.name === 'string' ? it.name : typeof it?.path === 'string' ? path.basename(it.path) : ''
        if (noSpace) {
          results.push({ ok: false, code: 'no-space', name: nameOf })
          continue
        }
        let out: Awaited<ReturnType<typeof stageOne>>
        if (it && isAbs(it.path)) {
          out = await stageOne(ctx, r.key, r.origin!, { kind: 'path', path: it.path, cwd: r.cwd })
        } else if (it && typeof it.name === 'string' && it.bytes instanceof Uint8Array) {
          // 字节来源在进 stageOne 之前先挡超大的：渲染层能递过来任意长的数组
          if (it.bytes.byteLength > ATTACH_MAX_PASTE_BYTES) {
            results.push({ ok: false, code: 'too-big', name: it.name })
            continue
          }
          out = await stageOne(ctx, r.key, r.origin!, { kind: 'bytes', name: it.name, bytes: it.bytes })
        } else {
          results.push(bad(nameOf))
          continue
        }
        if (!out.ok) {
          results.push(out)
          continue
        }
        results.push(await record(out.attachment))
      }
      return { results }
    },

    async adopt(req) {
      await ready()
      const r = req as Partial<AdoptRequest> | null
      if (!r || !isSafeAttachKey(r.key) || !isAbs(r.cwd) || !Array.isArray(r.items) || r.items.length === 0 || r.items.length > ATTACH_LIMITS.maxFiles) return { results: [bad('')] }
      if (index.totalBytes() > maxTotal) await runSweep()
      const noSpace = index.totalBytes() > maxTotal
      const results: StageResult[] = []
      for (const raw of r.items) {
        const it = raw as { path?: unknown; srcPath?: unknown } | null
        if (!it || !isAbs(it.path)) { results.push(bad('')); continue }
        const name = path.basename(it.path)
        if (noSpace) { results.push({ ok: false, code: 'no-space', name }); continue }
        const real = await realOf(it.path)
        const staged = real ? stagedEntry(real) : null
        let out: Awaited<ReturnType<typeof stageOne>>
        if (staged) out = await stageOne(ctx, r.key, 'paste', { kind: 'staged', ...staged })
        // 副本到期被清掉了：有原路径就从原路径重新附上（照走全部检查），没有就是「原文件已经不在」
        else out = await stageOne(ctx, r.key, 'paste', { kind: 'path', path: !real && isAbs(it.srcPath) ? it.srcPath : it.path, cwd: r.cwd })
        results.push(out.ok ? await record(out.attachment) : out)
      }
      return { results }
    },

    async release(key, ids) {
      await ready()
      if (!isSafeAttachKey(key) || !Array.isArray(ids)) return
      const want = new Set(ids.filter((x): x is string => typeof x === 'string'))
      const mine = index.forKey(key).filter((i) => want.has(i.id))
      for (const i of mine) await removeStagedDir(deps.root, key, i.rel.split('/')[0])
      await index.remove(mine.map((i) => i.id))
    },

    async touch(key, ids) {
      await ready()
      if (!isSafeAttachKey(key) || !Array.isArray(ids)) return
      const want = new Set(ids.filter((x): x is string => typeof x === 'string'))
      const mine = index.forKey(key).filter((i) => want.has(i.id)).map((i) => i.id)
      if (mine.length) await index.touch(mine, now())
    },

    async keyBytes(key) {
      await ready()
      if (!isSafeAttachKey(key)) return 0
      return index.forKey(key).reduce((s, i) => s + i.size, 0)
    },

    async lookup(key, ids) {
      await ready()
      if (!isSafeAttachKey(key) || !Array.isArray(ids) || ids.length === 0 || ids.length > ATTACH_LIMITS.maxFiles) return null
      const mine = new Map(index.forKey(key).map((i) => [i.id, i]))
      const out: Array<{ id: string; path: string; name: string; size: number; kind: Attachment['kind'] }> = []
      for (const id of ids) {
        const i = typeof id === 'string' ? mine.get(id) : undefined
        if (!i) return null
        // 路径由暂存根 + key + rel 推出、过同一道守卫（不跟符号链接、不出暂存区）
        const g = resolveInStaging(deps.root, key, ...i.rel.split('/'))
        if (!g.ok) return null
        out.push({ id: i.id, path: g.path, name: i.rel.split('/').pop() ?? '', size: i.size, kind: i.kind })
      }
      return out
    },

    async touchKey(key) {
      await ready()
      if (isSafeAttachKey(key)) await index.touchKey(key, now())
    },

    async releaseKey(key) {
      await ready()
      if (!isSafeAttachKey(key)) return
      await removeKeyDir(deps.root, key)
      await index.removeKey(key)
    },

    async putRecord(key, name, text) {
      await ready()
      if (!isSafeAttachKey(key)) return null
      const out = await stageOne(ctx, key, 'paste', { kind: 'bytes', name, bytes: new TextEncoder().encode(text), record: true })
      if (!out.ok || !out.attachment.rel) return null
      const old = index.forKey(key).filter((i) => i.rel.endsWith('/' + out.attachment.name))
      await record(out.attachment)
      for (const i of old) await removeStagedDir(deps.root, key, i.rel.split('/')[0])
      if (old.length) await index.remove(old.map((i) => i.id))
      return out.attachment.path
    },

    async findRecord(key, name) {
      await ready()
      if (!isSafeAttachKey(key)) return null
      const hit = index.forKey(key).filter((i) => i.rel.endsWith('/' + name)).at(-1)
      const g = hit ? resolveInStaging(deps.root, key, ...hit.rel.split('/')) : null
      return g?.ok && fs.existsSync(g.path) ? g.path : null
    },

    async sweep() {
      await ready()
      return runSweep()
    }
  }
}
