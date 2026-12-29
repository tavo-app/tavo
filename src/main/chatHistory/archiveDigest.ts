// 对话归档 → 摘要（2026-12-23）：资产、代码记录、协作批次、用量都只要归档里的回执与名字，不要正文。
// 归档最大的有几十 MB，在主进程解析一次要停顿近一秒；放进线程算，回来的只有摘要（整份回传照样要在主进程反序列化，等于没拆）。
// 零 electron；线程用不了时同一个函数在主进程算（offThread）。身份、目录、守卫一概不在这里判，由 conversationAssetStore 判。
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { archivedCrew, type ArchivedBatch } from '../../shared/shelfCrew.ts'
import type { AssetUsage, CodeDiff, CodeLog } from '../../shared/assetTransfer.ts'
import { execChanges } from '../../shared/execChanges.ts'
import { outputKindOf } from '../../shared/turnOutputOps.ts'
import type { TurnOutput } from '../../shared/turnOutput.ts'
import { codeDiffFor, codeLogFor } from './conversationCode.ts'
import { createOffThread, type OffThreadWorker } from './offThread.ts'

const object = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x)
const seq = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

/** 默认只给资产那份；代码记录与某个文件的改动文字要点名才算 */
export interface DigestWant { code?: boolean; diff?: string }
export interface DigestRequest { file: string; want: DigestWant }
export interface ArchiveDigest {
  cwd: string
  /** 归档里写的模块 id；老归档没有 */
  moduleId: unknown
  turns: DigestTurn[]
  /** 编辑工具写成过的文件，绝对路径 */
  written: string[]
  batches: ArchivedBatch[]
  usage: AssetUsage
  code?: CodeLog
  diff?: CodeDiff | null
}
export type DigestTurn = { role: 'assistant'; seq?: number; outputs: TurnOutput[]; modified: TurnOutput[]; created: TurnOutput[]; written: TurnOutput[] }
function receipts(value: unknown): TurnOutput[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((o) =>
    object(o) &&
    typeof o.path === 'string' &&
    path.isAbsolute(o.path) &&
    typeof o.at === 'number' &&
    Number.isFinite(o.at)
      ? [{ path: o.path, at: o.at, title: path.basename(o.path), kind: outputKindOf(o.path) }]
      : []
  )
}
/** 本对话用编辑工具写成过的文件（绝对路径）：别的工作树里只认这一份名单 */
function writtenByEdits(turns: readonly unknown[], cwd: string): string[] {
  const out = new Set<string>()
  for (const t of turns)
    if (object(t) && t.role === 'assistant' && Array.isArray(t.execs))
      for (const e of t.execs)
        if (object(e) && e.kind === 'edit')
          for (const c of execChanges(e)) if (c.op !== 'delete' && !c.path.split(/[\\/]/).includes('..')) out.add(path.resolve(cwd, c.path))
  return [...out]
}
/** 编辑工具成功新建的文件（2026-12-10）：直接从回执推，所以旧对话也补得齐。回执没有时间，用它在这一轮里的次序 */
function madeByEdits(execs: unknown, cwd: string): TurnOutput[] {
  if (!Array.isArray(execs)) return []
  return receipts(
    execs.flatMap((e, i) =>
      object(e) && e.kind === 'edit'
        ? execChanges(e).flatMap((c) => (c.op === 'add' ? [{ path: path.resolve(cwd, c.path), at: i }] : []))
        : []
    )
  )
}
// Extract names only, no tool inputs/text or paths ever cross the bridge.
function gatewayUsage(turns:unknown[]):AssetUsage {
  const ids=new Set<string>(),servers=new Set<string>()
  const remember=(set:Set<string>,s:unknown)=>{if(typeof s==='string' && /^[A-Za-z0-9_:@./-]{1,128}$/.test(s) && !s.includes('/') && set.size<128)set.add(s)}
  for(const t of turns)if(object(t)&&t.role==='assistant'){
    if(Array.isArray(t.usedPluginIds))for(const id of t.usedPluginIds)remember(ids,id)
    if(Array.isArray(t.execs))for(const e of t.execs){
      if(!object(e)||!object(e.tool)||typeof e.tool.name!=='string')continue
      const name=e.tool.name
      remember(servers,e.tool.server || (name.startsWith('mcp__')?name.slice(5).split('__')[0]:name.split(/__|\./)[0]))
    }
  }
  return {ids:[...ids],servers:[...servers]}
}

/** 形状不对（不是归档）→ null */
export function digestArchive(raw: unknown, want: DigestWant): ArchiveDigest | null {
  if (!object(raw) || typeof raw.cwd !== 'string' || !path.isAbsolute(raw.cwd) || !Array.isArray(raw.turns)) return null
  const { cwd, turns } = raw as { cwd: string; turns: unknown[] }
  return {
    cwd,
    moduleId: raw.moduleId ?? null,
    turns: turns.flatMap((t): DigestTurn[] =>
      object(t) && t.role === 'assistant'
        ? [{
            role: 'assistant',
            seq: seq(t.seq) ? t.seq : undefined,
            outputs: receipts(t.outputs),
            modified: receipts(t.modified),
            created: receipts(t.created),
            written: madeByEdits(t.execs, cwd)
          }]
        : []
    ),
    written: writtenByEdits(turns, cwd),
    batches: archivedCrew(turns),
    usage: gatewayUsage(turns),
    ...(want.code ? { code: codeLogFor(turns, cwd) } : {}),
    ...(want.diff !== undefined ? { diff: codeDiffFor(turns, cwd, want.diff) } : {})
  }
}

type DigestReply = { digest: ArchiveDigest | null } | { error: string; code?: string }
export type DigestWorker = OffThreadWorker<DigestRequest, DigestReply>
/** 读不了 / 不是 JSON 是文件的问题，换个地方算也一样：当成结果带回去，不算线程垮了 */
export async function readDigest(r: DigestRequest): Promise<DigestReply> {
  try {
    return { digest: digestArchive(JSON.parse(await readFile(r.file, 'utf8')), r.want) }
  } catch (e) {
    return { error: (e as Error).message, code: (e as NodeJS.ErrnoException).code }
  }
}

export type ReadArchive = (file: string, stamp: string, want: DigestWant) => Promise<ArchiveDigest | null>
/** 同一份、同一个要求正在算就等那一次；算完不留底，缓存归调用方 */
export function createArchiveDigester(deps: { createWorker(): DigestWorker; timeoutMs?: number }): ReadArchive {
  // 解析大归档会把线程的堆撑到几百 MB，闲两分钟就停掉还回去
  const run = createOffThread<DigestRequest, DigestReply>({ ...deps, name: '[archiveDigest] 归档摘要', here: readDigest, idleMs: 120_000 })
  const going = new Map<string, Promise<ArchiveDigest | null>>()
  return (file, stamp, want) => {
    const key = JSON.stringify([file, stamp, want.code ?? false, want.diff ?? null])
    const had = going.get(key)
    if (had) return had
    const p = run({ file, want })
      .then((r) => {
        if ('error' in r) throw Object.assign(new Error(r.error), { code: r.code })
        return r.digest
      })
      .finally(() => going.delete(key))
    going.set(key, p)
    return p
  }
}
