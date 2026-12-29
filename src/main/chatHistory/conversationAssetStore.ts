// Fixed-file userData metadata. No source writes, recursive scan, URL loading or filesystem path from IPC.
import * as fs from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { safeHistoryKey } from './agentHistoryKey.ts'
import { assetCategory, type AssetFilter } from '../../shared/conversationShelf.ts'
import { scopedArchive } from './shelfCrewArchive.ts'
import type { ArchivedBatch, CrewArchive, CrewFileRef } from '../../shared/shelfCrew.ts'
import { projectRootOf, siblingTree } from './conversationCode.ts'
import { readDigest, type DigestWant, type ReadArchive } from './archiveDigest.ts'
import type { AssetUsage, CodeDiff, CodeLog } from '../../shared/assetTransfer.ts'
import { assetsForConversation } from '../../shared/conversationAssets.ts'
import { outputKindOf } from '../../shared/turnOutputOps.ts'
import {
  BOX_IDS,
  type AssetScope,
  type AssetRef,
  type AssetResult,
  type AssetPage,
  type AssetBoxes,
  type AssetItem,
  type BoxId,
  type PlacedFile,
  type AssetProblem
} from '../../shared/assetTransfer.ts'

type Deps = {
  data: string
  boxFile: () => string | null
  projects: () => { id: string; path: string }[]
  guard: (p: string) => { ok: boolean; path?: string }
  /** 归档摘要从哪来：应用里是线程（archiveDigest），不给就当场算 */
  read?: ReadArchive
}
/** 摘要缓存几段对话：电脑和手机可能各看各的几段 */
const CACHED = 6
const readHere: ReadArchive = async (file, _stamp, want) => {
  const r = await readDigest({ file, want })
  if ('error' in r) throw Object.assign(new Error(r.error), { code: r.code })
  return r.digest
}
type Stored = { version: 1; projects: { id: string; boxes: AssetBoxes }[] }
const empty = (): AssetBoxes => ({ review: [], reference: [] })
const fail = (reason: AssetProblem): { ok: false; reason: AssetProblem } => ({ ok: false, reason })
const yes = <T>(value: T): { ok: true; value: T } => ({ ok: true, value })
const hash = (...parts: string[]): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex')
const object = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x)
const id = (s: unknown): s is string => typeof s === 'string' && !!safeHistoryKey(s)
const digest = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const seq = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
const validScope = (a: unknown): a is AssetScope =>
  object(a) && id(a.projectId) && id(a.moduleId) && id(a.historyKey)
const validRef = (a: unknown): a is AssetRef =>
  validScope(a) &&
  'receipt' in a &&
  digest(a.receipt) &&
  'seq' in a &&
  seq(a.seq) &&
  (!('expectedFile' in a) || digest(a.expectedFile))
const stableRef = (r: AssetRef): AssetRef => ({
  projectId: r.projectId,
  moduleId: r.moduleId,
  historyKey: r.historyKey,
  receipt: r.receipt,
  seq: r.seq,
  ...(r.expectedFile ? { expectedFile: r.expectedFile } : {})
})
const inside = (base: string, file: string): boolean => {
  const rel = path.relative(base, file)
  return !!rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)
}
const equalPath = (a: string, b: string): boolean => path.relative(a, b) === ''
const withinWork = (base: string, file: string): boolean =>
  inside(base, file) && path.relative(base, file).split(path.sep)[0] !== '.worktrees'
const withinTree = (root: string, tree: string, real: string): boolean => siblingTree(root, real)?.tree === tree
const workOf = (root: string, cwd: string): boolean => {
  const rel = path.relative(root, cwd).split(path.sep)
  return (
    equalPath(root, cwd) ||
    (rel.length === 2 && rel[0] === '.worktrees' && !!rel[1] && rel[1] !== '.' && rel[1] !== '..')
  )
}
const kinds = ['image', 'video', 'audio', 'model', 'html', 'md', 'file']
function validDb(raw: unknown): raw is Stored {
  if (!object(raw) || raw.version !== 1 || !Array.isArray(raw.projects)) return false
  const seen = new Set<string>()
  return raw.projects.every((p: unknown) => {
    if (!object(p) || !id(p.id) || seen.has(p.id) || !object(p.boxes)) return false
    seen.add(p.id)
    const boxes = p.boxes,
      pid = p.id
    return BOX_IDS.every(
      (k) =>
        Array.isArray(boxes[k]) &&
        boxes[k].every(
          (a: unknown) =>
            object(a) &&
            typeof a.title === 'string' &&
            kinds.includes(String(a.kind)) &&
            digest(a.id) &&
            validRef(a.ref) &&
            a.ref.projectId === pid &&
            a.ref.expectedFile === a.id &&
            a.seq === a.ref.seq &&
            (a.action === 'produced' || a.action === 'modified')
        )
    )
  })
}
const folderOf = (rel: string): string => {
  const d = path.dirname(rel)
  return d === '.' ? '' : d.split(path.sep).join('/')
}
type Row = { item: AssetItem; input: string; tree: string | null; seqs: Map<number, AssetItem['action']> }
const crewRef=(r:unknown):r is CrewFileRef=>object(r)&&id(r.batchId)&&typeof r.role==='string'&&seq(r.index)
/** 同一份文件，改它的那个人也交过没有：交过就是哪一条 */
async function ownEntry(projectPath:string,archive:CrewArchive,file:string):Promise<CrewFileRef|undefined>{
  for(const b of archive.batches)for(const a of b.agents){
    if(!a.worktree)continue
    const paths=archive.receipts.find(r=>r.batchId===b.id&&r.role===a.role)?.delivered?.paths??[]
    for(const [index,p] of paths.entries())
      if(await fs.realpath(path.resolve(projectPath,a.worktree,p)).catch(()=>'')===file)return {batchId:b.id,role:a.role,index}
  }
}
/** 成员交上来的产物 → 能打开的真实路径。只认账本里他交的那一条，落在他自己那棵工作树里（没有就是项目根）、过守卫、是普通文件。
 *  复核的人没有自己的工作树，交的常是他看过的、别人树里那份：改它的人也交过，就按那一条从头再问一遍 —— 能打开的还是原来那些文件，一个不多。
 *  普通对话与项目 Bot 的协作页签共用：归档由调用方按各自的归属先筛好，这里不再认身份。 */
export async function deliveredFile(projectPath:string,archive:CrewArchive,ref:CrewFileRef,guard:Deps['guard'],again=false):Promise<AssetResult<{path:string}>>{
  if(!crewRef(ref))return fail('scope')
  const reported=archive.receipts.find(r=>r.batchId===ref.batchId&&r.role===ref.role)?.delivered?.paths[ref.index]
  if(!reported)return fail('missing')
  try{
    const folder=archive.batches.find(b=>b.id===ref.batchId)?.agents.find(a=>a.role===ref.role)?.worktree
    const root=await fs.realpath(projectPath),work=folder?await fs.realpath(path.join(projectPath,folder)):root
    if(folder && !inside(root,work))return fail('scope')
    const real=await fs.realpath(path.resolve(work,reported))
    const own=again||folder||withinWork(work,real)?undefined:await ownEntry(projectPath,archive,real)
    if(own)return deliveredFile(projectPath,archive,own,guard,true)
    const g=guard(real)
    if(!withinWork(work,real)||!g.ok||real!==await fs.realpath(g.path??real)||!(await fs.stat(real)).isFile())return fail('scope')
    return yes({path:real})
  }catch{return fail('missing')}
}
/** 只看在不在，不读内容。软链算在：指向哪里由打开时的复验判 */
async function present<T>(list: readonly T[], of: (x: T) => string): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < list.length; i += 64) {
    const part = list.slice(i, i + 64),
      ok = await Promise.all(part.map((x) => fs.lstat(of(x)).then((st) => !st.isDirectory(), () => false)))
    out.push(...part.filter((_, j) => ok[j]))
  }
  return out
}
type Projection = { batches:ArchivedBatch[]; code?:CodeLog; usage:AssetUsage; rows: Row[]; outside: string[]; root: string; cwd: string; projectPath: string }
export function createAssetStore(deps: Deps) {
  const boxFile = (): string => {
    const file = deps.boxFile()
    if (!file) throw new Error('storage')
    return file
  }
  const project = (pid: string) => (id(pid) ? deps.projects().find((p) => p.id === pid) : undefined)
  const cache = new Map<string, { stamp: string; value: Projection }>()
  async function projection(s: AssetScope, fresh = false, needCode = false, diffOf?: string): Promise<AssetResult<Projection & { diff?: CodeDiff | null }>> {
    if (!validScope(s)) return fail('scope')
    const p = project(s.projectId)
    if (!p) return fail('scope')
    const f = path.join(deps.data, 'agent-history', s.historyKey + '.json'),
      key = JSON.stringify([s.projectId, s.historyKey, s.moduleId])
    try {
      const root = await fs.realpath(p.path),
        st = await fs.lstat(f)
      if (!st.isFile()) return fail('scope')
      const stamp = JSON.stringify([p.path, root, st.ino, st.size, st.mtimeMs, st.ctimeMs])
      const cached = cache.get(key)
      if (!fresh && diffOf === undefined && cached?.stamp === stamp && (!needCode || cached.value.code)) return yes(cached.value)
      const want: DigestWant = { ...(needCode ? { code: true } : {}), ...(diffOf !== undefined ? { diff: diffOf } : {}) }
      const raw = await (deps.read ?? readHere)(f, stamp, want)
      if (!raw || (raw.moduleId != null ? raw.moduleId !== s.moduleId : s.historyKey !== s.moduleId)) return fail('scope')
      const cwd = await fs.realpath(raw.cwd)
      if (!workOf(root, cwd)) return fail('scope')
      const rootKey = hash(root, cwd),
        rows: Row[] = [],
        outside: string[] = [],
        written = new Set(raw.written),
        spelledRoot = projectRootOf(raw.cwd)
      for (const a of assetsForConversation(
        { projectId: s.projectId, historyKey: s.historyKey, rootKey },
        raw.turns
      )) {
        // Receipts may spell the same real project root using a platform alias (/var vs /private/var on macOS).
        const input = path.normalize(a.output.path),
          inWork = withinWork(raw.cwd, input)
            ? path.relative(raw.cwd, input)
            : withinWork(cwd, input)
              ? path.relative(cwd, input)
              : null,
          sibling = !inWork && written.has(input) ? siblingTree(spelledRoot, input) : null,
          file = inWork ? path.join(cwd, inWork) : sibling ? path.join(root, '.worktrees', sibling.tree, sibling.rest) : null,
          rel = file && path.relative(cwd, file)
        if (!file || !rel) {
          outside.push(input)
          continue
        }
        const receipt = hash(rootKey, rel),
          latest = a.latestStableSource,
          selected = latest ?? a.sources[a.sources.length - 1]
        const ref =
          latest && latest.seq !== null
            ? {
                projectId: s.projectId,
                historyKey: s.historyKey,
                moduleId: s.moduleId,
                seq: latest.seq,
                receipt
              }
            : null
        rows.push({
          input: file,
          tree: sibling?.tree ?? null,
          seqs: new Map(a.sources.flatMap((e) => (e.seq === null ? [] : [[e.seq, e.action] as const]))),
          item: {
            id: receipt,
            title: a.output.title,
            where: folderOf(sibling?.rest ?? rel),
            ...(sibling ? { tree: sibling.tree } : {}),
            kind: a.output.kind,
            seq: selected.seq,
            action: selected.action,
            ...(a.confirmed ? {} : { maybe: true as const }),
            ref
          }
        })
      }
      const value = { batches:raw.batches, ...(raw.code ? {code:raw.code} : {}), rows, outside, root, cwd, projectPath: p.path, usage:raw.usage }
      cache.delete(key)
      cache.set(key, { stamp, value })
      if (cache.size > CACHED) cache.delete(cache.keys().next().value!)
      return yes(diffOf === undefined ? value : { ...value, diff: raw.diff })
    } catch (e) {
      return fail((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unavailable')
    }
  }
  // One path for placing and for the shelf's full-screen open (2026-12-01, file preview adapter): no file kind is refused here
  // any more — whether / how it previews is shared/filePreview.ts previewOf's call on the renderer side. Only containment checks
  async function checked(
    pid: string,
    ref: AssetRef,
    forThumbnail = false
  ): Promise<AssetResult<{ file: PlacedFile; item: AssetItem; projectPath: string }>> {
    if (!validRef(ref) || pid !== ref.projectId) return fail('scope')
    const pr = await projection(ref, !forThumbnail)
    if (!pr.ok) return pr
    const { rows, root, cwd, projectPath } = pr.value,
      r = rows.find((r) => r.item.id === ref.receipt && r.seqs.has(ref.seq))
    if (!r) return fail('unavailable')
    try {
      const g = deps.guard(r.input)
      if (!g.ok || !g.path) return fail('scope')
      const real = await fs.realpath(g.path)
      if (!(r.tree ? withinTree(root, r.tree, real) : withinWork(cwd, real)) || !workOf(root, cwd)) return fail('scope')
      if (!(await fs.stat(real)).isFile()) return fail('missing')
      await fs.access(real, constants.R_OK)
      const restored = project(pid)
      if (!restored || restored.path !== projectPath || !equalPath(await fs.realpath(restored.path), root))
        return fail('scope')
      const nested = deps.projects().filter((p) => p.id !== pid)
      for (const p of nested) {
        const other = await fs.realpath(p.path).catch(() => null)
        if (other && inside(root, other) && (inside(other, real) || equalPath(other, real)))
          return fail('scope')
      }
      const kind = outputKindOf(real)
      const canonical = hash(root, cwd, path.relative(cwd, real))
      if (ref.expectedFile && ref.expectedFile !== canonical) return fail('scope')
      return yes({
        file: { path: real, kind, canonical },
        projectPath,
        item: {
          ...r.item,
          kind,
          action: r.seqs.get(ref.seq)!,
          seq: ref.seq,
          id: canonical,
          ref: { ...stableRef(ref), expectedFile: canonical }
        }
      })
    } catch {
      return fail('missing')
    }
  }
  async function read(): Promise<Stored> {
    const file = boxFile()
    let data: string
    try {
      if (!(await fs.lstat(file)).isFile()) throw new Error('storage')
      data = await fs.readFile(file, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, projects: [] }
      throw e
    }
    const v: unknown = JSON.parse(data)
    if (!validDb(v)) throw new Error('schema')
    return v
  }
  let tail = Promise.resolve()
  async function add(
    pid: string,
    box: BoxId,
    ref: AssetRef
  ): Promise<AssetResult<{ duplicate: boolean; id: string }>> {
    if (!BOX_IDS.includes(box) || !validRef(ref) || pid !== ref.projectId) return fail('scope')
    const put = async (): Promise<AssetResult<{ duplicate: boolean; id: string }>> => {
      const result = await checked(pid, ref)
      if (!result.ok) return result
      const { item, projectPath } = result.value
      try {
        const db = await read()
        let row = db.projects.find((p) => p.id === pid)
        if (!row) {
          row = { id: pid, boxes: empty() }
          db.projects.push(row)
        }
        if (row.boxes[box].some((a) => a.id === item.id)) return yes({ duplicate: true, id: item.id })
        row.boxes[box].push(item)
        const file = boxFile(),
          tmp = file + '.' + randomUUID() + '.tmp'
        try {
          await fs.writeFile(tmp, JSON.stringify(db), { flag: 'wx', mode: 0o600 })
          if (project(pid)?.path !== projectPath) return fail('scope')
          if (boxFile() !== file) return fail('storage')
          await fs.rename(tmp, file)
        } finally {
          await fs.unlink(tmp).catch(() => {})
        }
        return yes({ duplicate: false, id: item.id })
      } catch {
        return fail('storage')
      }
    }
    const run = tail.then(put)
    tail = run.then(
      () => {},
      () => {}
    )
    return run
  }
  async function crew(s:AssetScope):Promise<AssetResult<CrewArchive>> {
    const p=await projection(s)
    if(!p.ok)return p
    try {return yes(await scopedArchive(p.value.root,s,p.value.batches))} catch{return fail('unavailable')}
  }
  return {
    crew,
    async crewFile(s:AssetScope, ref:CrewFileRef):Promise<AssetResult<{path:string}>>{
      if(!crewRef(ref))return fail('scope')
      const a=await crew(s),p=project(s.projectId)
      return a.ok&&p?deliveredFile(p.path,a.value,ref,deps.guard):fail('scope')
    },
    async code(s: AssetScope): Promise<AssetResult<CodeLog>> {
      const pr = await projection(s, false, true)
      return pr.ok ? yes(pr.value.code!) : pr
    },
    // The code log's「全屏打开」(Task 6B, Controller Ruling 1). The log carries relative display paths only; this opens one of
    // them and nothing else: `rel` must be listed verbatim in this chat's own log (same scope as `code`), resolved against the
    // archived work root the log was made from, realpath'd, through the guard, inside that real root and a regular file.
    async codeFile(s: AssetScope, rel: string): Promise<AssetResult<{ path: string }>> {
      if (typeof rel !== 'string' || !rel || rel.length > 1024) return fail('scope')
      const pr = await projection(s, false, true)
      if (!pr.ok) return pr
      const { code, cwd, root } = pr.value
      const listed = code?.files.find((f) => f.path === rel)
      if (!listed) return fail('scope')
      try {
        const real = await fs.realpath(path.resolve(cwd, rel))
        const g = deps.guard(real)
        if (!g.ok || !g.path || real !== (await fs.realpath(g.path)) || !workOf(root, cwd) || !(listed.tree ? withinTree(root, listed.tree, real) : withinWork(cwd, real)))
          return fail('scope')
        if (!(await fs.stat(real)).isFile()) return fail('scope')
        return yes({ path: real })
      } catch {
        return fail('missing')
      }
    },
    /** 代码变更页的 DIFF：只回归档里已有的改动文字，不读文件。`rel` 必须原样列在本对话的代码记录里（同 codeFile） */
    async codeDiff(s: AssetScope, rel: string): Promise<AssetResult<CodeDiff>> {
      if (typeof rel !== 'string' || !rel || rel.length > 1024) return fail('scope')
      const pr = await projection(s, false, true, rel)
      if (!pr.ok) return pr
      return pr.value.diff && pr.value.code?.files.some((f) => f.path === rel) ? yes(pr.value.diff) : fail('scope')
    },
    async usage(s:AssetScope):Promise<AssetResult<AssetUsage>> {
      const pr=await projection(s)
      return pr.ok ? yes(pr.value.usage) : pr
    },
    async catalog(s: AssetScope, offset = 0, filter:AssetFilter='all'): Promise<AssetResult<AssetPage>> {
      if (!Number.isSafeInteger(offset) || offset < 0) return fail('scope')
      const pr = await projection(s)
      if (!pr.ok) return pr
      if (!['all','docs','web','media'].includes(filter)) return fail('scope')
      const listed = filter==='all'?pr.value.rows:pr.value.rows.filter(r=>assetCategory(r.item.kind)===filter)
      const outside = filter==='all'?pr.value.outside:pr.value.outside.filter(p=>assetCategory(outputKindOf(p))===filter)
      // 面板只是指向真实文件：已经不在的不列（2026-12-10）
      // 确定的在前、可能相关的在后（各自仍按最近排），界面按这条分界把后一段收起（2026-12-15 资产归属 C 方案）
      const shown = await present(listed, (r) => r.input),
        rows = [...shown.filter((r) => !r.item.maybe), ...shown.filter((r) => r.item.maybe)]
      return yes({
        items: rows.slice(offset, offset + 32).map((r) => r.item),
        total: rows.length,
        maybe: rows.length - shown.filter((r) => !r.item.maybe).length,
        gone: listed.length - rows.length,
        outside: (await present(outside, (p) => p)).length
      })
    },
    async resolve(pid: string, r: AssetRef, thumbnail = false): Promise<AssetResult<PlacedFile>> {
      const result = await checked(pid, r, thumbnail)
      return result.ok ? yes(result.value.file) : result
    },
    async boxes(pid: string): Promise<AssetResult<AssetBoxes>> {
      if (!project(pid)) return fail('scope')
      try {
        await tail
        return yes((await read()).projects.find((p) => p.id === pid)?.boxes ?? empty())
      } catch {
        return fail('storage')
      }
    },
    add
  }
}
