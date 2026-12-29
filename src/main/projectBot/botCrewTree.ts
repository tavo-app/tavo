// Bot 成员的工作树从 Bot 的分支拉、交活合回 Bot 的分支（方案 docs/reports/2026-12-14-Bot工作树隔离与合并记忆-方案.html，P4）。
//
// 主线只认 Bot 这一条：Bot 对话有自己的树（botWorkspace.ts 的 tree）时，
//   ① 派写代码的成员：Bot 树里没提交的先提交成一个进度点（成员才看得到 Bot 已经做的），成员的树从 Bot 分支当前提交拉；
//      起点由主进程按 Bot 身份查，渲染层只递 Bot 的会话键，给不了任意提交。建出来的树记进 Bot 分区（crew-<对话>.json）
//   ② 成员验收通过（Bot 发的 team_send accept，或用户在面板上点的）：成员树里没提交的先提交，
//      再在 Bot 树里 merge --no-ff 成员分支。冲突 → merge --abort，两边都不动，告诉 Bot 让成员在自己树里把 Bot 分支合进去
//   ③ 成员的树留到 Bot 合回主线：排在后面复核的人要看它，验收后又退回返工的还在里面接着改。
//      Bot 合回主线后，分支已在主线里、树里没改动的，删树删分支；其余留着
// 成员往下再派的（2026-12-14 补缺口）：同一条规则往下套 —— 从**派它的人**的分支拉、验收后合回派它的人的分支；
// 派它的人自己不在登记过的成员树里（比如在主目录干活的复核者）就退回 Bot 的分支。
// Bot 没有自己的树（老对话、非 git、已合并）：照旧从项目主目录的 HEAD 拉，不合回。
// 不跳过钩子（同 botMerge.ts）；提交用用户自己的 git 身份。
//
// electron-free，node --test 直接跑。
import fs from 'node:fs'
import path from 'node:path'
import { gitExec } from '../git/gitExec.ts'
import { WORKTREE_DIR } from '../../shared/teamWorktree.ts'
import type { BotWorkspace } from './botWorkspace.ts'
import { optional, publishNew, readOwned, replaceOwned } from './ownedFiles.ts'

/** 一棵登记过的树：Bot 自己的（botWorkspace 的 tree 记录）或成员的。起点和合回都只认这两样 */
type Tree = Pick<Extract<BotWorkspace, { kind: 'tree' }>, 'rel' | 'branch'>
export interface CrewTree { rel: string; branch: string }

const SLOW = { timeoutMs: 120_000 }
/** 一段对话最多记这么多棵成员树：再多是失控了，最早的那些不再自动收拾（树和分支都还在，只是不归这里管） */
export const CREW_MAX = 40

const short = (id: string): string => id.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 8)
const fileOf = (conversationId: string): string => `crew-${short(conversationId)}.json`
const lines = (s: string): string[] => s.split('\n').map((l) => l.trim()).filter(Boolean)

const validRel = (rel: unknown): rel is string =>
  typeof rel === 'string' && rel.startsWith(`${WORKTREE_DIR}/`) && !rel.slice(WORKTREE_DIR.length + 1).includes('/') &&
  !rel.includes('..') && rel.length > WORKTREE_DIR.length + 1 && rel.length < 200
const validBranch = (b: unknown): b is string =>
  typeof b === 'string' && b.length > 0 && b.length < 200 && !b.startsWith('-') && !b.includes('..') && !/[\s~^:?*[\\]/.test(b)

export type CrewStart = { ok: true; base: string; note: (t: CrewTree) => void } | { ok: false; error: string } | null
/** via = 派活的是哪位成员（会话 id）；没有 = Bot 自己派的。只是线索，登记方要向上核对它真属于这个 Bot */
type BotKey = { projectId: string; botId: string; conversationId: string; via?: string }
let starter: ((k: BotKey, projectPath: string) => Promise<CrewStart>) | null = null
/** nativeToolConversation 注册（它知道 Bot 分区与落点）；teamWorktreeOps 建成员树时问它要起点 */
export function setCrewStarter(fn: typeof starter): void { starter = fn }
const keyOf = (v: unknown): BotKey | null => {
  const r = v as Record<string, unknown> | null
  return r && typeof r === 'object' && typeof r.projectId === 'string' && typeof r.botId === 'string' && typeof r.conversationId === 'string'
    ? { projectId: r.projectId, botId: r.botId, conversationId: r.conversationId, ...(typeof r.via === 'string' && r.via ? { via: r.via } : {}) } : null
}
/** 成员树的起点。null = 照旧（没带 Bot 身份、Bot 没有自己的树、还没注册）；ok:false = 该从 Bot 分支拉却拉不了，别降级 */
export async function crewStartFor(bot: unknown, projectPath: string): Promise<CrewStart> {
  const k = keyOf(bot)
  return k && starter ? starter(k, projectPath) : null
}

export function readCrew(dir: string, conversationId: string): CrewTree[] {
  const buf = optional(() => readOwned(dir, fileOf(conversationId), 32_768))
  if (!buf) return []
  try {
    const r = JSON.parse(buf.toString('utf8'))
    if (r?.v !== 1 || !Array.isArray(r.trees)) return []
    return r.trees.filter((t: Partial<CrewTree>) => validRel(t?.rel) && validBranch(t?.branch)).map((t: CrewTree) => ({ rel: t.rel, branch: t.branch }))
  } catch { return [] }
}

function writeCrew(dir: string, conversationId: string, trees: CrewTree[]): void {
  const name = fileOf(conversationId), raw = JSON.stringify({ v: 1, trees: trees.slice(-CREW_MAX) })
  if (optional(() => readOwned(dir, name, 32_768))) replaceOwned(dir, name, raw)
  else publishNew(dir, name, raw)
}

/** 某个会话目录（相对项目根，isolatedRelOf 的结果）落在哪棵登记过的成员树里 */
export function crewAt(dir: string, conversationId: string, rel: string | null): CrewTree | undefined {
  return rel ? readCrew(dir, conversationId).find((c) => rel === c.rel || rel.startsWith(c.rel + '/')) : undefined
}

export function noteCrew(dir: string, conversationId: string, t: CrewTree): void {
  if (!validRel(t.rel) || !validBranch(t.branch)) return
  const have = readCrew(dir, conversationId).filter((x) => x.rel !== t.rel)
  writeCrew(dir, conversationId, [...have, t])
}

/** 树里有没有改动（含没跟踪的新文件） */
async function dirtyOf(dir: string): Promise<string[] | null> {
  const r = await gitExec(dir, ['status', '--porcelain'])
  return r.ok ? lines(r.out) : null
}

/** 有改动就整棵提交一次；没改动什么都不做。失败返回 git 的原话 */
async function commitAll(dir: string, message: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const dirty = await dirtyOf(dir)
  if (!dirty) return { ok: false, error: 'status' }
  if (!dirty.length) return { ok: true }
  const add = await gitExec(dir, ['add', '-A'], SLOW)
  const commit = add.ok ? await gitExec(dir, ['commit', '-q', '-m', message], SLOW) : add
  return commit.ok ? { ok: true } : { ok: false, error: commit.out.slice(0, 300) }
}

/** 这棵树检出的是不是这条分支（被人手动切走了就不在它上面提交 / 合并） */
async function onBranch(dir: string, branch: string): Promise<boolean> {
  const r = await gitExec(dir, ['symbolic-ref', '-q', 'HEAD'])
  return r.ok && r.out === `refs/heads/${branch}`
}

async function midMerge(dir: string): Promise<boolean> {
  return (await gitExec(dir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).ok
}

/** ① 成员的树从哪拉：派它的那棵树（Bot 的或上级成员的）的分支当前提交，先把那棵树里没提交的提交成进度点 */
export async function crewBase(root: string, w: Tree, checkpointMessage: string): Promise<{ ok: true; base: string } | { ok: false; error: string }> {
  const tree = path.join(root, w.rel)
  if (!fs.existsSync(tree)) return { ok: false, error: 'no-bot-tree' }
  if (!(await onBranch(tree, w.branch))) return { ok: false, error: 'bot-branch-moved' }
  if (await midMerge(tree)) return { ok: false, error: 'bot-mid-merge' }
  const c = await commitAll(tree, checkpointMessage)
  if (!c.ok) return { ok: false, error: `checkpoint: ${c.error}` }
  const head = await gitExec(tree, ['rev-parse', 'HEAD^{commit}'])
  return head.ok && /^[0-9a-f]{40,64}$/.test(head.out) ? { ok: true, base: head.out } : { ok: false, error: 'no-head' }
}

export type CrewMerge =
  | { state: 'merged'; files: number }
  | { state: 'nothing' }
  | { state: 'conflict'; files: string[] }
  | { state: 'failed'; error: string }

/** ② 成员验收后合回派它的那棵树（w：Bot 的树或上级成员的树）。冲突 → abort，那棵树回到合并前；成员那边的提交留着 */
export async function mergeCrewBack(o: {
  root: string; w: Tree; crew: CrewTree
  memberMessage: string; checkpointMessage: string; mergeMessage: string
}): Promise<CrewMerge> {
  const bot = path.join(o.root, o.w.rel), member = path.join(o.root, o.crew.rel)
  if (!fs.existsSync(bot)) return { state: 'failed', error: 'no-bot-tree' }
  if (fs.existsSync(member)) {
    if (!(await onBranch(member, o.crew.branch))) return { state: 'failed', error: 'member-branch-moved' }
    if (await midMerge(member)) return { state: 'failed', error: 'member-mid-merge' }
    const c = await commitAll(member, o.memberMessage)
    if (!c.ok) return { state: 'failed', error: `member-commit: ${c.error}` }
  }
  const ref = `refs/heads/${o.crew.branch}`
  if (!(await gitExec(bot, ['rev-parse', '-q', '--verify', `${ref}^{commit}`])).ok) return { state: 'failed', error: 'no-member-branch' }
  if (!(await onBranch(bot, o.w.branch))) return { state: 'failed', error: 'bot-branch-moved' }
  if (await midMerge(bot)) return { state: 'failed', error: 'bot-mid-merge' }
  if ((await gitExec(bot, ['merge-base', '--is-ancestor', ref, 'HEAD'])).ok) return { state: 'nothing' }
  const cp = await commitAll(bot, o.checkpointMessage)
  if (!cp.ok) return { state: 'failed', error: `checkpoint: ${cp.error}` }
  const files = await gitExec(bot, ['diff', '--name-only', `HEAD...${ref}`])
  const m = await gitExec(bot, ['merge', '--no-ff', '--no-edit', '-m', o.mergeMessage, ref], SLOW)
  if (m.ok) return { state: 'merged', files: files.ok ? lines(files.out).length : 0 }
  const conflicted = await gitExec(bot, ['diff', '--name-only', '--diff-filter=U'])
  const list = conflicted.ok ? lines(conflicted.out).slice(0, 20) : []
  await gitExec(bot, ['merge', '--abort'], SLOW)
  return list.length ? { state: 'conflict', files: list } : { state: 'failed', error: m.out.slice(0, 300) }
}

/** ③ Bot 合回主线之后：分支已在主线里、树里没改动的成员树，删树删分支。返回留下的那些 */
export async function cleanCrew(o: { root: string; dir: string; conversationId: string; mainline: string }): Promise<{ removed: number; kept: CrewTree[] }> {
  const kept: CrewTree[] = []
  let removed = 0
  for (const t of readCrew(o.dir, o.conversationId)) {
    const ref = `refs/heads/${t.branch}`
    const hasBranch = (await gitExec(o.root, ['rev-parse', '-q', '--verify', `${ref}^{commit}`])).ok
    const merged = hasBranch && (await gitExec(o.root, ['merge-base', '--is-ancestor', ref, o.mainline])).ok
    const abs = path.join(o.root, t.rel)
    if (hasBranch && !merged) { kept.push(t); continue }
    if (fs.existsSync(abs)) {
      const dirty = await dirtyOf(abs)
      // 不带 --force：还有改动（含没跟踪的文件）的树 git 自己会拒绝删
      if (!dirty || dirty.length || !(await gitExec(o.root, ['worktree', 'remove', t.rel], SLOW)).ok) { kept.push(t); continue }
    }
    // 上面已经核过它在主线里；-d 按主目录当前 HEAD 判，主目录不在主线上时会误拒
    if (hasBranch && !(await gitExec(o.root, ['branch', '-D', t.branch])).ok) { kept.push(t); continue }
    removed++
  }
  writeCrew(o.dir, o.conversationId, kept)
  return { removed, kept }
}
