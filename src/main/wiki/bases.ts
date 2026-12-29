// 知识库连接表 v2 的主进程存取。不 import electron：配置文件路径由调用方注入，
// 这样 node --test 能直接加载；paths.ts 用 electron 的 cfgFile 实例化一份并转出口。
//
// 铁律：读永远不写盘（旧配置只在内存里迁成 v2，第一次写才落盘）；
// 写回时 extra（added 等统计字段、不认识的字段）原样带着。
import fs from 'fs'
import path from 'path'

import { canonicalPath } from './rootGate.ts'
import { migrateConfig, normalizeBaseName, validateNewBase, type ValidateResult, type WikiBase, type WikiBaseKind, type WikiConfigV2, type WikiFsProbe } from '../../shared/wikiBases.ts'
import { rootsChanged } from '../projects/rootsChanged.ts'

export interface NewBaseInput {
  name: string
  path: string
  kind: WikiBaseKind
  perm?: WikiBase['perm']
  strict?: boolean
  description?: string
}

export type AddBaseResult = { ok: true; base: WikiBase } | { ok: false; reason: Extract<ValidateResult, { ok: false }>['reason'] }

/** 真实文件系统探针。real 不许抛：库被移走/卸载后记录要留着（spec §5），回退到存的路径。 */
export const realFsProbe: WikiFsProbe = {
  isDir: (p) => {
    try {
      return fs.statSync(p).isDirectory()
    } catch {
      return false
    }
  },
  // 规范路径：native realpath（JS 版会保留传入的大小写，macOS 默认大小写不敏感，比出来不等）+ 不存在的尾巴原样接上
  real: (p) => canonicalPath(p),
  caseInsensitive: process.platform === 'darwin' || process.platform === 'win32'
}

export function createBaseStore(cfgFile: () => string, probe: WikiFsProbe = realFsProbe) {
  const load = (): WikiConfigV2 => {
    try {
      return migrateConfig(JSON.parse(fs.readFileSync(cfgFile(), 'utf8')))
    } catch {
      return { version: 2, bases: [], extra: {} }
    }
  }
  // 写盘：v2 形态 { ...extra, version, bases }，并保留顶层 path = 默认本地库路径（旧版本回退还能读到；无本地库则不写）。
  // 先写同目录临时文件再 rename，写坏了不会毁掉原文件。
  const save = (c: WikiConfigV2): void => {
    const file = cfgFile()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const { path: _stale, ...extra } = c.extra // extra 里的旧 path 不许和 bases 打架
    const def = c.bases.find((b) => b.kind === 'local')
    const out = { ...extra, version: 2, bases: c.bases, ...(def ? { path: def.path } : {}) }
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    try {
      fs.writeFileSync(tmp, JSON.stringify(out, null, 2))
      fs.renameSync(tmp, file)
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }) } catch { /* 清不掉也不盖过原错误 */ }
      throw e
    }
    rootsChanged() // 知识库增删改 → 本机网页的根缓存重算（localPageSession.ts）
  }
  const newId = (): string => {
    let s = ''
    for (let i = 0; i < 8; i++) s += Math.floor(Math.random() * 16).toString(16)
    return s
  }

  return {
    readBases: (): WikiBase[] => load().bases,
    /** 校验 + 追加。校验不过返回原因，不抛。 */
    tryAddBase(c: NewBaseInput): AddBaseResult {
      const cfg = load()
      const v = validateNewBase(cfg.bases, { name: c.name, path: c.path, kind: c.kind }, probe)
      if (!v.ok) return v
      const base: WikiBase = {
        id: newId(), name: normalizeBaseName(c.name), kind: c.kind, path: c.path,
        perm: c.perm ?? (c.kind === 'obsidian' ? 'read' : 'write'), strict: c.strict ?? false,
        description: c.description ?? '', addedAt: Date.now(), indexState: 'none'
      }
      save({ ...cfg, bases: [...cfg.bases, base] })
      return { ok: true, base }
    },
    addBase(c: NewBaseInput): WikiBase {
      const r = this.tryAddBase(c)
      if (!r.ok) throw new Error(`addBase: ${r.reason}`)
      return r.base
    },
    updateBase(id: string, patch: Partial<Omit<WikiBase, 'id'>>): WikiBase | null {
      const cfg = load()
      const i = cfg.bases.findIndex((b) => b.id === id)
      if (i < 0) return null
      const next = { ...cfg.bases[i], ...patch, id }
      const bases = cfg.bases.slice()
      bases[i] = next
      save({ ...cfg, bases })
      return next
    },
    /** 只删记录，不动盘上文件。 */
    removeBase(id: string): boolean {
      const cfg = load()
      const bases = cfg.bases.filter((b) => b.id !== id)
      if (bases.length === cfg.bases.length) return false
      save({ ...cfg, bases })
      return true
    },
    /** 按名字（或 id）找；缺省 = 第一个 local 库，只有 Obsidian 库时为 null（老调用不得指向 Obsidian）。 */
    resolveBase(name?: string): WikiBase | null {
      const bases = load().bases
      if (name === undefined) return bases.find((b) => b.kind === 'local') ?? null
      return bases.find((b) => b.name === name || b.id === name) ?? null
    },
    allBaseRoots: (): string[] => load().bases.map((b) => b.path),
    /** 只有「可改」的库根 —— fsGuard 的写边界只认这些（只读库连 `.eas-index/` 都不经 fsGuard，走 decide）。
     *  每次现读连接表、不缓存：界面把某库改成只读，下一次写就被拒。 */
    writableBaseRoots: (): string[] => load().bases.filter((b) => b.perm === 'write').map((b) => b.path),
    /** 兼容旧 setWikiPath：改默认本地库路径（没有则新建一个），保留其余字段。p 为 null = 清掉默认本地库记录。 */
    setDefaultLocalPath(p: string | null): void {
      const cfg = load()
      const i = cfg.bases.findIndex((b) => b.kind === 'local')
      let bases = cfg.bases.slice()
      if (p === null) {
        if (i >= 0) bases.splice(i, 1)
      } else if (i >= 0) {
        bases[i] = { ...bases[i], path: p }
      } else {
        bases = [...bases, {
          id: newId(), name: path.basename(p) || p, kind: 'local', path: p, perm: 'write', strict: false,
          description: '', addedAt: Date.now(), indexState: 'none'
        }]
      }
      save({ ...cfg, bases })
    }
  }
}
