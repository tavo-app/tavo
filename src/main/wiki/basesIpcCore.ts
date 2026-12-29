// 知识库连接表给渲染层的 IPC 逻辑（Task 13）。零 electron：store / 路径闸 / 文件系统 / 任务管理器 / openExternal 全部注入，
// basesIpc.ts 只负责把它们接到 guardedHandle 上。
//
// 铁律：
//   · 渲染层传来的路径只认对话框返回过的（obsidian 必须是 pickObsidian 记住的，不能拿 wiki:pickPath 的结果顶）。
//   · WikiBaseView 带绝对 path（只给渲染层做「在访达中显示」/悬停提示用）；任何发给模型的东西（wiki_list 等）仍不含路径。
//   · removeBase 只删记录；addBase 不往库里写任何东西（.eas-index/ 只在用户确认后的 indexStart / rebuildIndex 里建）。
//   · rebuildIndex 的所有写入都过 policy.decide：只读 / Obsidian 库只能写 <库>/.eas-index/，越界直接抛。
import fs from 'node:fs'
import path from 'node:path'

import {
  BASE_NAME_MAX, isBadBaseName, normalizeBaseName, overviewLocation,
  OVERVIEW_ROWS_MAX, type WikiAddBaseResult, type WikiBase, type WikiBaseOverview, type WikiBaseOverviewRow, type WikiBaseKind, type WikiBasePerm, type WikiBaseView, type WikiFsProbe,
  type WikiIndexState, type WikiOpenObsidianResult, type WikiRebuildIndexResult, type WikiRemoveBaseResult,
  type WikiUpdateBaseResult, type JobStatus
} from '../../shared/wikiBases.ts'
import type { AddBaseResult, NewBaseInput } from './bases.ts'
import { buildSkeleton, INDEX_DIR, pendingFolders, pendingNotes, readManifest, type IndexIO } from './indexer.ts'
import type { RebuildResult } from './indexJob.ts'
import { guardIndexIo } from './indexIoGuard.ts'
import type { PolicyFs } from './policy.ts'
import { isMd } from './walk.ts'

const trimSep = (p: string): string => p.replace(/[\\/]+$/, '')
const within = (outer: string, inner: string, ci: boolean): boolean => {
  const o = ci ? trimSep(outer).toLowerCase() : trimSep(outer), i = ci ? trimSep(inner).toLowerCase() : trimSep(inner)
  return i === o || i.startsWith(o + '/') || i.startsWith(o + '\\')
}

/** real 必须是规范路径（native realpath，见 rootGate.canonicalPath）；caseInsensitive 由调用处按平台决定（darwin / win32 为 true）。
 *  这个根路径和任何已登记的库相等 / 包含 / 在里面吗（按 real 之后的路径比，同前缀兄弟不算）。exceptId = 正被替换的那个库（init / setPath 改默认库自己的路径）。 */
export function overlapsExistingBase(bases: readonly Pick<WikiBase, 'id' | 'path'>[], candidate: string, real: (p: string) => string, exceptId?: string, caseInsensitive = false): boolean {
  const c = real(candidate)
  return bases.some((b) => {
    if (b.id === exceptId) return false
    const r = real(b.path)
    return within(r, c, caseInsensitive) || within(c, r, caseInsensitive)
  })
}

/** overlap 检查要豁免的库 id：setPath 只改指向，豁免默认本地库；init 要往目录里写骨架，只豁免**可写的**默认本地库（只读库绝不能被 init 写入）。 */
export function overlapExemptId(def: Pick<WikiBase, 'id' | 'perm'> | null, forInit: boolean): string | undefined {
  if (!def) return undefined
  return !forInit || def.perm === 'write' ? def.id : undefined
}

/** obsidian://open?path=<整条路径 encodeURIComponent>。空格 / 中文 / & / 反斜杠都会被编码。 */
export const obsidianUrl = (absPath: string): string => `obsidian://open?path=${encodeURIComponent(absPath)}`

/** Obsidian 装没装：优先问系统谁注册了 obsidian:// 协议（macOS / Windows）；API 不可用时 macOS 退回查 .app 路径；其余平台不探测（null）。 */
export function detectObsidian(d: {
  platform: string
  protocolHandler?: () => string
  exists: (p: string) => boolean
  home: string
}): boolean | null {
  if (d.platform !== 'darwin' && d.platform !== 'win32') return null
  if (d.protocolHandler) {
    try {
      return d.protocolHandler().trim() !== ''
    } catch { /* API 不可用，退回路径 */ }
  }
  if (d.platform !== 'darwin') return null
  return ['/Applications/Obsidian.app', path.join(d.home, 'Applications', 'Obsidian.app')].some((x) => {
    try { return d.exists(x) } catch { return false }
  })
}

export const DEFAULT_COUNT_CAP = 5000
const DIR_VISIT_CAP = 2000
const DESC_MAX = 2000

export interface BasesCoreDeps {
  store: {
    readBases(): WikiBase[]
    tryAddBase(c: NewBaseInput): AddBaseResult
    updateBase(id: string, patch: Partial<Omit<WikiBase, 'id'>>): WikiBase | null
    removeBase(id: string): boolean
  }
  /** 本地库路径闸（wiki:pickPath / suggestPath 记住的，或 guardDir 允许的） */
  rootGate: { allowed(p: string): boolean }
  /** 只记 pickObsidian 返回过的路径的闸（guardDir 恒拒） */
  obsidianGate: { allowed(p: string): boolean }
  probe: WikiFsProbe
  jobs: {
    status(id: string): JobStatus
    cancel(id: string): boolean
    isRebuilding(id: string): boolean
    withRebuild<T>(id: string, fn: () => Promise<T>): Promise<RebuildResult<T>>
  }
  io: IndexIO
  policyFs: PolicyFs
  openExternal(url: string): Promise<void>
  /** Obsidian 自己的库登记（obsidian.json）读得怎么样：absent = 文件不存在（Obsidian 没启动过 / 位置未知）；unreadable = 在但读不懂。不传 = 不检查，照旧直接打开。 */
  obsidianConfig?(): ObsidianConfigRead
  /** true 装了 / false 没装 / null 不知道（Windows / Linux 不探测） */
  obsidianInstalled(): boolean | null
  hasIndexDir(root: string): boolean
  caseInsensitive?: boolean
  /** 无 manifest 时数笔记的上限（测试可调小） */
  countCap?: number
}

type Patch = { name?: string; description?: string; perm?: WikiBasePerm; strict?: boolean }
const PATCH_KEYS = new Set(['name', 'description', 'perm', 'strict'])

export type ObsidianConfigRead = { status: 'absent' | 'unreadable' } | { status: 'ok'; config: unknown }

/** 读 Obsidian 的 obsidian.json：永不抛。路径 null（未知）= absent。 */
export function readObsidianConfig(file: string | null, readFile: (p: string) => string = (p) => fs.readFileSync(p, 'utf8')): ObsidianConfigRead {
  if (!file) return { status: 'absent' }
  let text: string
  try { text = readFile(file) } catch (e) { return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? { status: 'absent' } : { status: 'unreadable' } }
  try {
    const config = JSON.parse(text)
    // 没有 vaults 对象（缺失 / null / 数组 / 字符串，比如 Obsidian 将来换了格式）= 看不懂，不下「没登记」的结论
    const vaults = config && typeof config === 'object' ? (config as { vaults?: unknown }).vaults : undefined
    if (!vaults || typeof vaults !== 'object' || Array.isArray(vaults)) return { status: 'unreadable' }
    return { status: 'ok', config }
  } catch { return { status: 'unreadable' } }
}

/** 这个文件夹在 Obsidian 的登记表（{vaults:{id:{path}}}）里吗：两边都过 real 再比（尾斜杠 / 软链 / 大小写不敏感平台），形状不对一律 false，永不抛。 */
export function isVaultRegistered(config: unknown, vaultPath: string, real: (p: string) => string, caseInsensitive: boolean): boolean {
  const canon = (p: string): string => {
    let r = p
    try { r = real(p) } catch { /* 退回原路径 */ }
    r = trimSep(r)
    return caseInsensitive ? r.toLowerCase() : r
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) return false
  const vaults = (config as { vaults?: unknown }).vaults
  if (!vaults || typeof vaults !== 'object' || Array.isArray(vaults)) return false
  const target = canon(vaultPath)
  for (const v of Object.values(vaults as Record<string, unknown>)) {
    const p = v && typeof v === 'object' ? (v as { path?: unknown }).path : undefined
    if (typeof p === 'string' && p && within(canon(p), target, false)) return true
  }
  return false
}

export function createBasesCore(deps: BasesCoreDeps) {
  const { store, jobs, io } = deps
  const cap = deps.countCap ?? DEFAULT_COUNT_CAP
  const find = (id: unknown): WikiBase | null => (typeof id === 'string' ? store.readBases().find((b) => b.id === id) ?? null : null)

  /** 有上限地数 .md：不跟符号链接、跳过点号开头的目录和文件；撞到上限给约数 */
  async function boundedCount(root: string): Promise<{ n: number; approx: boolean }> {
    let n = 0, visited = 0
    const queue = ['']
    while (queue.length) {
      const rel = queue.shift() as string
      if (++visited > DIR_VISIT_CAP) return { n, approx: true }
      let ents
      try { ents = await io.readdir(path.join(root, rel)) } catch { continue }
      for (const e of ents) {
        if (e.name.startsWith('.') || e.isSymbolicLink) continue
        if (e.isDirectory) queue.push(rel ? `${rel}/${e.name}` : e.name)
        else if (e.isFile && isMd(e.name)) {
          if (++n > cap) return { n: cap, approx: true } // 恰好 cap 篇不算约数，多于 cap 才算
        }
      }
    }
    return { n, approx: false }
  }

  /** 篇数缓存：按 manifest.json 的 mtime+size 失效，库没变时不用每次 parse 整个 manifest（大库几 MB） */
  const manifestCount = new Map<string, { sig: string; notes: number }>()
  async function countFromManifest(root: string): Promise<number | null> {
    let sig: string
    try {
      const st = await io.stat(path.join(root, INDEX_DIR, 'manifest.json'))
      sig = `${st.mtimeMs}:${st.size}`
    } catch {
      return null
    }
    const hit = manifestCount.get(root)
    if (hit && hit.sig === sig) return hit.notes
    const m = await readManifest(root, io)
    if (!m) return null
    const notes = Object.keys(m.notes).length
    manifestCount.set(root, { sig, notes })
    return notes
  }

  async function view(b: WikiBase): Promise<WikiBaseView> {
    const exists = deps.probe.isDir(b.path)
    let notes = 0
    let approx = false
    if (exists) {
      const mc = await countFromManifest(b.path)
      if (mc !== null) notes = mc
      else { const c = await boundedCount(b.path); notes = c.n; approx = c.approx }
    }
    const st = jobs.status(b.id)
    return {
      ...b, exists, notes, ...(approx ? { notesApprox: true as const } : {}),
      hasIndex: exists && deps.hasIndexDir(b.path),
      ...(st.state !== 'idle' && st.total > 0 ? { fill: { done: st.done, total: st.total } } : {}),
      indexStatus: st
    }
  }

  const nameProblem = (raw: unknown): 'emptyName' | 'badName' | 'nameTooLong' | null => {
    const n = normalizeBaseName(typeof raw === 'string' ? raw : '')
    if (!n) return 'emptyName'
    if (isBadBaseName(n)) return 'badName'
    return Array.from(n).length > BASE_NAME_MAX ? 'nameTooLong' : null
  }

  /** 把所有写入卡在 decide 的范围里：.eas-index/（任何 perm）；另外仅「当前可写的本地库」允许写**恰好 <库根>/index.md**（缺才生成）。
   *  每次写入都重新读连接表里这个库的现状（perm 中途被改成只读，后续写入立即被拒）。其余一律抛错。
   *  闸本身在 indexIoGuard.ts：补全任务与 wiki_write 标 stale 用的是同一份。 */
  function guardedIo(base: WikiBase): IndexIO {
    return guardIndexIo(io, { readBases: () => store.readBases(), policyFs: deps.policyFs, caseInsensitive: deps.caseInsensitive ?? false, baseId: base.id, allowRootIndex: true })
  }

  return {
    deps,

    async listBases(): Promise<WikiBaseView[]> {
      return Promise.all(store.readBases().map(view))
    },

    /** 给界面的索引概览：只读库内 manifest（不扫盘、不调模型），按文件夹聚合直接笔记数 + 简介；根夹叫 '.'。只收库 id。 */
    async overview(id: unknown): Promise<WikiBaseOverview> {
      const b = find(id)
      if (!b || !deps.probe.isDir(b.path)) return { ok: false }
      const m = await readManifest(b.path, io)
      if (!m) return { ok: false }
      const count = new Map<string, number>()
      for (const k of Object.keys(m.notes)) {
        const i = k.lastIndexOf('/')
        const dir = i < 0 ? '.' : k.slice(0, i)
        count.set(dir, (count.get(dir) ?? 0) + 1)
      }
      const rows: WikiBaseOverviewRow[] = [...count.entries()]
        .sort(([a], [c]) => (a < c ? -1 : a > c ? 1 : 0))
        .map(([folder, notes]) => ({ folder, notes, summary: (m.folders[folder]?.summary ?? '').slice(0, 200) }))
      return { ok: true, rows: rows.slice(0, OVERVIEW_ROWS_MAX), more: Math.max(0, rows.length - OVERVIEW_ROWS_MAX) }
    },

    async addBase(a: { kind: WikiBaseKind; name?: string; description?: string; perm?: WikiBasePerm; path: string }): Promise<WikiAddBaseResult> {
      if (!a || (a.kind !== 'local' && a.kind !== 'obsidian')) return { ok: false, reason: 'badArgs' }
      if (a.perm !== undefined && a.perm !== 'read' && a.perm !== 'write') return { ok: false, reason: 'badArgs' }
      if (a.description !== undefined && (typeof a.description !== 'string' || a.description.length > DESC_MAX)) return { ok: false, reason: 'badArgs' }
      if (a.name !== undefined && typeof a.name !== 'string') return { ok: false, reason: 'badArgs' }
      if (a.name !== undefined) { const bad = nameProblem(a.name); if (bad === 'nameTooLong') return { ok: false, reason: bad } }
      if (typeof a.path !== 'string' || !path.isAbsolute(a.path)) return { ok: false, reason: 'pathNotAllowed' }
      const gate = a.kind === 'obsidian' ? deps.obsidianGate : deps.rootGate
      if (!gate.allowed(a.path)) return { ok: false, reason: 'pathNotAllowed' }
      const name = a.name === undefined ? (path.basename(trimSep(a.path)) || a.path) : a.name
      // 存规范真实路径（native realpath），不存渲染层给的字符串：大小写别名 / 软链都落到同一个字符串上，重叠检查才靠得住
      const r = store.tryAddBase({
        kind: a.kind, name, path: deps.probe.real(a.path), perm: a.perm ?? (a.kind === 'obsidian' ? 'read' : 'write'), description: a.description ?? ''
      })
      if (!r.ok) return { ok: false, reason: r.reason }
      return { ok: true, base: r.base, hasIndex: deps.hasIndexDir(r.base.path) }
    },

    updateBase(id: unknown, patch: unknown): WikiUpdateBaseResult {
      const b = find(id)
      if (!b) return { ok: false, reason: 'unknownBase' }
      if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return { ok: false, reason: 'badArgs' }
      const p = patch as Record<string, unknown>
      if (Object.keys(p).some((k) => !PATCH_KEYS.has(k))) return { ok: false, reason: 'badArgs' } // path / kind / id / indexState 都不许改
      const out: Patch = {}
      if (p.name !== undefined) {
        if (typeof p.name !== 'string') return { ok: false, reason: 'badArgs' }
        const bad = nameProblem(p.name)
        if (bad) return { ok: false, reason: bad }
        const n = normalizeBaseName(p.name)
        if (store.readBases().some((x) => x.id !== b.id && x.name === n)) return { ok: false, reason: 'dupName' }
        out.name = n
      }
      if (p.description !== undefined) {
        if (typeof p.description !== 'string' || p.description.length > DESC_MAX) return { ok: false, reason: 'badArgs' }
        out.description = p.description
      }
      if (p.perm !== undefined) {
        if (p.perm !== 'read' && p.perm !== 'write') return { ok: false, reason: 'badArgs' }
        out.perm = p.perm
      }
      if (p.strict !== undefined) {
        if (typeof p.strict !== 'boolean') return { ok: false, reason: 'badArgs' }
        out.strict = p.strict
      }
      const next = store.updateBase(b.id, out)
      return next ? { ok: true, base: next } : { ok: false, reason: 'unknownBase' }
    },

    /** 只删记录，绝不碰盘上文件；这个库的补全还在跑就先取消 */
    removeBase(id: unknown): WikiRemoveBaseResult {
      const b = find(id)
      if (!b) return { ok: false, reason: 'unknownBase' }
      if (jobs.isRebuilding(b.id)) return { ok: false, reason: 'rebuilding' } // 重建骨架中：等它写完再删记录
      jobs.cancel(b.id)
      return store.removeBase(b.id) ? { ok: true } : { ok: false, reason: 'unknownBase' }
    },

    /** 只收库 id，路径从连接表里取，绝不接受渲染层传来的路径 */
    async openInObsidian(id: unknown): Promise<WikiOpenObsidianResult> {
      const b = find(id)
      if (!b) return { ok: false, reason: 'unknownBase' }
      const installed = deps.obsidianInstalled()
      if (installed === false) return { ok: false, reason: 'notInstalled' }
      // Obsidian 不认没登记过的文件夹：obsidian://open?path= 会让它停在欢迎页、不报错。先查它自己的登记表，没登记就明说。
      try {
        const reg = deps.obsidianConfig?.()
        if (reg?.status === 'ok' && !isVaultRegistered(reg.config, b.path, deps.probe.real, deps.caseInsensitive ?? false)) return { ok: false, reason: 'notRegistered' }
        if (reg?.status === 'absent' && installed === true) return { ok: false, reason: 'notRegistered' } // 装了但配置文件不存在 = 全新安装，没有任何登记的库
        await deps.openExternal(obsidianUrl(b.path))
        return { ok: true }
      } catch {
        return { ok: false, reason: 'failed' }
      }
    },

    /** 「更新索引」：重建骨架（经 withRebuild，与补全互斥）。这是界面侧唯一触发 buildSkeleton 的地方。 */
    async rebuildIndex(id: unknown): Promise<WikiRebuildIndexResult> {
      const b = find(id)
      if (!b) return { ok: false, reason: 'unknownBase' }
      if (!deps.probe.isDir(b.path)) return { ok: false, reason: 'missing' }
      let failed = false
      const r = await jobs.withRebuild(b.id, async () => {
        try {
          const stats = await buildSkeleton(b.path, { kind: b.kind, overview: overviewLocation(b) }, guardedIo(b))
          const m = await readManifest(b.path, io)
          const pending = m ? pendingNotes(m).length + pendingFolders(m).length : 0
          const indexState: WikiIndexState = pending > 0 ? 'skeleton' : 'ready'
          store.updateBase(b.id, { indexState })
          return { ...stats, indexState }
        } catch {
          failed = true
          return null
        }
      })
      if (!r.ok) return { ok: false, reason: r.reason }
      if (failed || !r.value) return { ok: false, reason: 'failed' }
      return { ok: true, notes: r.value.notes, folders: r.value.folders, skipped: r.value.skipped, indexState: r.value.indexState }
    }
  }
}
