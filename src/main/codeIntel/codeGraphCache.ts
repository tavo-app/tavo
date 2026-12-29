
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

/** 计入指纹的源码扩展名：JS/TS（dep-cruiser）+ 另三种栈（Python / C·C++ / Swift，multiLang.ts）+ 入口来源 html */
const FP_EXT = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.c', '.cc', '.cpp', '.cxx', '.h', '.hpp', '.hh', '.hxx', '.m', '.mm', '.swift',
  '.html'
])
/** 影响入口发现 / 解析口径的几个文件（任意深度，按文件名认） */
const FP_NAMES = new Set(['package.json', 'tsconfig.json', 'jsconfig.json', '.gitignore'])
/** 一定不是源码的目录（不进去）；点开头的目录一律跳过（.git / .worktrees / .cache …） */
const FP_SKIP = new Set([
  'node_modules', 'dist', 'build', 'out', 'target', 'coverage', 'vendor', '__pycache__', 'Pods', 'DerivedData'
])
/** 超过这么多个文件就不出指纹：走一遍目录本身就不便宜了，缓存没意义 */
export const MAX_FILES = 40_000

/** 项目指纹；目录读不了或文件太多返回 null（调用方当「不可缓存」处理）。
 *  **异步读目录**：每次打开 / 回切都会算一遍，同步读在 4 万个文件的仓库里会把主进程卡住一秒左右——比要省掉的扫描还糟。 */
export async function fingerprintProject(root: string): Promise<string | null> {
  const h = createHash('sha1')
  let count = 0
  const stack: string[] = [root]
  while (stack.length) {
    const dir = stack.pop() as string
    let ents: fs.Dirent[]
    try {
      ents = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch {
      if (dir === root) return null
      continue
    }
    // 排序：readdir 顺序不保证稳定，指纹必须与遍历顺序无关
    ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    const files: string[] = []
    for (const e of ents) {
      const abs = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (e.name.startsWith('.') || FP_SKIP.has(e.name)) continue
        stack.push(abs)
      } else if (e.isFile() && (FP_EXT.has(path.extname(e.name)) || FP_NAMES.has(e.name))) {
        files.push(abs)
      }
    }
    // 同一目录里的 stat 并发发出，按排好的顺序喂给哈希
    const stats = await Promise.all(files.map((f) => fs.promises.stat(f).catch(() => null)))
    for (let i = 0; i < files.length; i++) {
      const st = stats[i]
      if (!st) continue
      if (++count > MAX_FILES) return null
      h.update(`${path.relative(root, files[i])}\0${st.size}\0${Math.trunc(st.mtimeMs)}\n`)
    }
  }
  h.update(`#${count}`)
  return h.digest('hex')
}

interface Entry<V> {
  fp: string
  value: V
  at: number
}

export interface AnalysisCache<V> {
  /** 取结果。`fp` 是这次用的指纹（null = 不可缓存）；`cached` = 命中、没有重扫。 */
  run(
    key: string,
    root: string,
    compute: () => Promise<V>,
    opts?: { force?: boolean }
  ): Promise<{ value: V; fp: string | null; cached: boolean }>
  clear(key?: string): void
}

export function createAnalysisCache<V>(opts: {
  max: number
  ttlMs: number
  now?: () => number
  /** 注入指纹函数，单测用；默认真去读目录 */
  fingerprint?: (root: string) => string | null | Promise<string | null>
}): AnalysisCache<V> {
  const now = opts.now ?? Date.now
  const fingerprint = opts.fingerprint ?? fingerprintProject
  const entries = new Map<string, Entry<V>>() // Map 插入顺序当 LRU
  const inflight = new Map<string, { fp: string; p: Promise<V> }>()
  const touch = (key: string, e: Entry<V>): void => {
    entries.delete(key)
    entries.set(key, e)
    while (entries.size > opts.max) entries.delete(entries.keys().next().value as string)
  }
  return {
    async run(key, root, compute, o) {
      const fp = await fingerprint(root)
      if (fp === null) {
        // 不可缓存：也别留旧值（下次万一又能出指纹，不能拿陈年旧图当命中）
        entries.delete(key)
        return { value: await compute(), fp: null, cached: false }
      }
      if (!o?.force) {
        const hit = entries.get(key)
        if (hit && hit.fp === fp && now() - hit.at <= opts.ttlMs) {
          touch(key, hit)
          return { value: hit.value, fp, cached: true }
        }
        // 同 key 同指纹已经在扫：合并成一次（打开、回切、预热撞在一起也只扫一次）
        const running = inflight.get(key)
        if (running && running.fp === fp) return { value: await running.p, fp, cached: false }
      }
      const p = compute()
      const mine = { fp, p }
      inflight.set(key, mine)
      try {
        const value = await p
        touch(key, { fp, value, at: now() })
        return { value, fp, cached: false }
      } finally {
        if (inflight.get(key) === mine) inflight.delete(key)
      }
    },
    clear(key) {
      if (key === undefined) {
        entries.clear()
        return
      }
      entries.delete(key)
    }
  }
}

/** 渲染层传来的参数：兼容老的「直接传路径字符串」。 */
export function parseAnalyzeArg(raw: unknown): { root: string; force: boolean } {
  if (typeof raw === 'string') return { root: raw, force: false }
  const o = (raw ?? {}) as { root?: unknown; force?: unknown }
  return { root: typeof o.root === 'string' ? o.root : '', force: o.force === true }
}
