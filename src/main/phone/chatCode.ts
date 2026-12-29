// 手机上看这段对话改了哪些代码（2026-12-23）：和电脑右侧「资产 · 代码」同一份记录（conversationAssetStore 的 code / codeDiff），只读。
// 只回对话存档里已有的改动文字，不读文件内容。手机拿到的编号是 sha256(归属 + 路径)：它给什么编号，电脑就在这段对话自己的记录里找，
// 找不到就是没有——路径不出电脑，别的对话的编号也打不开。零 electron。
import { createHash } from 'node:crypto'
import path from 'node:path'
import type { AssetResult, AssetScope, CodeDiff, CodeFileRecord, CodeLog } from '../../shared/assetTransfer.ts'
import type { FileChange, FileOp } from '../../shared/fileDiff.ts'
import { headCut } from '../../shared/textCut.ts'
import { maskSecrets } from '../../shared/turnFailure.ts'
import { DETAIL_MAX, diffOf, type DetailDeps } from './chatAction.ts'
import { chatScopeArgs, type ChatAssetsDeps } from './chatAssets.ts'

export interface PhoneCodeFile { f: string; name: string; where?: string; tree?: string; add: number; del: number; op?: FileOp; round: number; blocked?: true }
/** cut = 这一轮太长，后面的没给 */
export interface PhoneCodeRound { round: number; diff: string; cut?: true }
export interface ChatCodeDeps extends Pick<ChatAssetsDeps, 'scope' | 'refuse'> {
  store: {
    code(s: AssetScope): Promise<AssetResult<CodeLog>>
    codeFile(s: AssetScope, rel: string): Promise<AssetResult<{ path: string }>>
    codeDiff(s: AssetScope, rel: string): Promise<AssetResult<CodeDiff>>
  }
  /** 记录里的相对路径是不是凭证类（文件可能已经删了，只能按名字和字面路径看） */
  refuseRel(rel: string): boolean
  t: DetailDeps['t']
}
type Res = { code: number; body: unknown }

const FILES_MAX = 200
const idOf = (s: AssetScope, rel: string): string => createHash('sha256').update(JSON.stringify([s.projectId, s.historyKey, s.moduleId, rel])).digest('hex')
const shownPath = (f: CodeFileRecord): string => (f.shown ?? f.path).replaceAll('\\', '/')
const EMPTY: CodeLog = { latestRound: 0, files: [], outside: 0 }

async function logOf(args: Record<string, unknown>, d: ChatCodeDeps): Promise<{ scope: AssetScope; log: CodeLog } | Res> {
  const a = chatScopeArgs(args)
  if (!a) return { code: 400, body: { error: 'bad-args' } }
  const scope = await d.scope(a)
  if (!scope) return { code: 404, body: { error: 'not-in-frame' } }
  const r = await d.store.code(scope)
  if (!r.ok && r.reason === 'unavailable') return { code: 503, body: { error: 'unavailable' } }
  return { scope, log: r.ok ? r.value : EMPTY } // 没有归档 / 不走这份归档：还没有东西（同 chatAssets）
}

export async function listChatCode(args: Record<string, unknown>, d: ChatCodeDeps): Promise<Res> {
  const got = await logOf(args, d)
  if ('code' in got) return got
  const { scope, log } = got
  return { code: 200, body: { data: { files: log.files.slice(0, FILES_MAX).map((f) => row(scope, f, d)), outside: log.outside, more: Math.max(0, log.files.length - FILES_MAX) } } }
}

function row(scope: AssetScope, f: CodeFileRecord, d: ChatCodeDeps): PhoneCodeFile {
  const p = shownPath(f), dir = path.posix.dirname(p)
  // 轮次从新到旧。整段对话里先新建又接着改 = 新建；最后删掉了 = 删除（同 codeLogFor 一轮之内的口径）
  const op = f.rounds[0]?.op === 'delete' ? 'delete' : f.rounds.some((r) => r.op === 'add') ? 'add' : f.rounds[0]?.op
  const sum = (k: 'added' | 'removed'): number => f.rounds.reduce((n, r) => n + (r[k] ?? 0), 0)
  return {
    f: idOf(scope, f.path), name: path.posix.basename(p),
    ...(dir !== '.' && !dir.startsWith('..') && !path.posix.isAbsolute(dir) ? { where: dir } : {}), ...(f.tree ? { tree: f.tree } : {}),
    add: sum('added'), del: sum('removed'), ...(op ? { op } : {}), round: f.rounds[0]?.round ?? 0,
    ...(d.refuseRel(f.path) ? { blocked: true as const } : {})
  }
}

export async function chatCodeDiff(args: Record<string, unknown>, d: ChatCodeDeps): Promise<Res> {
  const got = await logOf(args, d)
  if ('code' in got) return got
  const { scope, log } = got
  const file = typeof args.f === 'string' && args.f ? log.files.find((x) => idOf(scope, x.path) === args.f) : undefined
  if (!file) return { code: 404, body: { error: 'not-found' } }
  const real = await d.store.codeFile(scope, file.path)
  if (d.refuseRel(file.path) || (real.ok && d.refuse(real.value.path))) return { code: 403, body: { error: 'sensitive-file' } }
  const r = await d.store.codeDiff(scope, file.path)
  if (!r.ok) return r.reason === 'unavailable' ? { code: 503, body: { error: 'unavailable' } } : { code: 404, body: { error: 'not-found' } }
  return { code: 200, body: { data: capped(r.value, shownPath(file), d.t) } }
}

/** 从最近一轮往前装，总共不超过一条详情的上限；第一轮自己就超了，只留开头 */
function capped(v: CodeDiff, name: string, t: DetailDeps['t']): { rounds: PhoneCodeRound[]; older: number } {
  const rounds: PhoneCodeRound[] = []
  let left = DETAIL_MAX
  for (const r of v.rounds) {
    const one = (c: FileChange): string => diffOf({ ...c, path: name }, t) + (c.whole ? `\n\\ ${t('chat.diff.whole')}` : '')
    const diff = maskSecrets(r.changes.map(one).join('\n'))
    if (diff.length > left && rounds.length) break
    rounds.push({ round: r.round, diff: headCut(diff, left), ...(diff.length > left || r.more ? { cut: true as const } : {}) })
    left -= Math.min(left, diff.length)
  }
  return { rounds, older: v.older + v.rounds.length - rounds.length }
}
