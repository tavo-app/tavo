// Bot 对话的改动合回主线（方案 docs/reports/2026-12-14-Bot工作树隔离与合并记忆-方案.html，P2）。
//
// 用户在 Bot 面板点「合并回主线」、确认之后才走到这里（D2：主线只在人点头后前进）。流程照合并官：
//   ① 树里没提交的先提交（作者是用户自己的 git 身份）
//   ② 系统临时目录里从**本地**主线开一棵整合树，merge --no-ff Bot 的分支；冲突 → abort、退回，主线不动
//   ③ 核对没把主线改回去：合并结果相对主线改到的文件，必须都是 Bot 分支自己改过的
//   ④ 跑项目的回归命令（项目设置里的，没设就按 package.json 推断；都没有写明「没跑」）；不过 → 主线不动
//   ⑤ 再核一次主线没在背后前进；快进：主线检出在某个工作区 → 那里 --ff-only（有已跟踪的改动就停）；
//      哪儿都没检出 → update-ref 带旧值（只许快进）
//   ⑥ 删整合树、删 Bot 的树、删已合并的分支（先核它已在主线里）
// 不跳过钩子（合并官红线）。不推送（D4）、不 fetch（运行时零出站）。任何一步失败主线都原封不动。
// 合并后的记忆提取是 P3，不在这里。
//
// electron-free，node --test 直接跑；回归命令怎么跑由调用方注入（测试里替身）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gitExec } from '../git/gitExec.ts'
import { pickDefaultBranch } from '../../shared/mergePreflight.ts'
import type { BotWorkspace } from './botWorkspace.ts'
import type { BotMergeResult, BotMergeStatus } from '../../shared/botToolConversation.ts'
export type { BotMergeResult, BotMergeStatus }

type Tree = Extract<BotWorkspace, { kind: 'tree' }>
const SLOW = { timeoutMs: 120_000 }

export type RunTests = (cmd: string, cwd: string) => Promise<{ ok: boolean; output: string }>

const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean)

/** 要前进的那条本地主线：origin/HEAD 指的名字，退回 main / master；本地没有这条分支就合不了 */
async function localMainline(top: string): Promise<string | null> {
  const sym = await gitExec(top, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'])
  const has = async (n: string) => (await gitExec(top, ['rev-parse', '-q', '--verify', `refs/heads/${n}^{commit}`])).ok
  const [main, master] = await Promise.all([has('main'), has('master')])
  const name = pickDefaultBranch(sym.ok ? sym.out : null, main, master)
  if (name && (await has(name))) return name
  return pickDefaultBranch(null, main, master)
}

/** 主线检出在哪个工作区（没检出 = null） */
async function checkedOutAt(top: string, name: string): Promise<string | null> {
  const r = await gitExec(top, ['worktree', 'list', '--porcelain'])
  if (!r.ok) return null
  let cur: string | null = null
  for (const l of r.out.split('\n')) {
    if (l.startsWith('worktree ')) cur = l.slice(9)
    else if (l === `branch refs/heads/${name}`) return cur
  }
  return null
}

/** 只看已跟踪文件的改动：没跟踪的（.worktrees/、.plans/ 这类）不挡快进，真挡了 --ff-only 自己会报 */
async function trackedDirty(dir: string): Promise<string[]> {
  const r = await gitExec(dir, ['status', '--porcelain', '--untracked-files=no'])
  return r.ok ? lines(r.out) : ['?']
}

async function context(root: string, ws: Tree) {
  const tree = path.join(root, ws.rel)
  if (!fs.existsSync(tree)) return null
  const topR = await gitExec(root, ['rev-parse', '--show-toplevel'])
  if (!topR.ok) return null
  return { tree, top: fs.realpathSync(topR.out) }
}

export async function botMergeStatus(o: { root: string; workspace: Tree; testCmd: string | null }): Promise<BotMergeStatus> {
  const base: BotMergeStatus = { branch: o.workspace.branch, mainline: '', ahead: 0, uncommitted: 0, files: [], testCmd: o.testCmd }
  const cx = await context(o.root, o.workspace)
  if (!cx) return { ...base, blocked: 'no-tree' }
  const name = await localMainline(cx.top)
  if (!name) return { ...base, blocked: 'no-mainline' }
  const mainRef = `refs/heads/${name}`
  const [aheadR, dirtyR, filesR] = await Promise.all([
    gitExec(cx.top, ['rev-list', '--count', `${mainRef}..refs/heads/${o.workspace.branch}`]),
    gitExec(cx.tree, ['status', '--porcelain']),
    gitExec(cx.tree, ['diff', '--name-only', `${mainRef}...HEAD`])
  ])
  const dirty = dirtyR.ok ? lines(dirtyR.out).map((l) => l.slice(3).replace(/^"|"$/g, '').split(' -> ').pop()!) : []
  const files = [...new Set([...(filesR.ok ? lines(filesR.out) : []), ...dirty])].sort().slice(0, 50)
  const st: BotMergeStatus = { ...base, mainline: name, ahead: Number(aheadR.out) || 0, uncommitted: dirty.length, files }
  if (!st.ahead && !st.uncommitted) return { ...st, blocked: 'nothing' }
  const at = await checkedOutAt(cx.top, name)
  if (at && (await trackedDirty(at)).length) return { ...st, blocked: 'main-dirty' }
  return st
}

export async function mergeBotWork(o: {
  root: string; workspace: Tree; testCmd: string | null; message: string; runTests: RunTests
  /** 主线已前进、删 Bot 的树之前调：记下已合并、关掉在树里跑的会话。回 false 就不删（cleaned:false） */
  beforeCleanup?: (merged: string, mainline: string) => boolean
}): Promise<BotMergeResult> {
  const cx = await context(o.root, o.workspace)
  if (!cx) return { ok: false, reason: 'no-tree' }
  const branch = o.workspace.branch, branchRef = `refs/heads/${branch}`
  const name = await localMainline(cx.top)
  if (!name) return { ok: false, reason: 'no-mainline' }
  const mainRef = `refs/heads/${name}`
  const at = await checkedOutAt(cx.top, name)
  if (at && (await trackedDirty(at)).length) return { ok: false, reason: 'main-dirty' }

  // ① 树里没提交的先提交
  if (lines((await gitExec(cx.tree, ['status', '--porcelain'])).out).length) {
    const add = await gitExec(cx.tree, ['add', '-A'])
    const commit = add.ok ? await gitExec(cx.tree, ['commit', '-q', '-m', o.message]) : add
    if (!commit.ok) return { ok: false, reason: 'git', detail: commit.out.slice(0, 300) }
  }
  const oldR = await gitExec(cx.top, ['rev-parse', mainRef])
  if (!oldR.ok) return { ok: false, reason: 'no-mainline' }
  const old = oldR.out
  if ((await gitExec(cx.top, ['rev-list', '--count', `${old}..${branchRef}`])).out === '0') return { ok: false, reason: 'nothing' }

  // ② 整合树放系统临时目录：不往项目里多塞一棵
  const integ = fs.mkdtempSync(path.join(os.tmpdir(), 'tavo-bot-merge-'))
  fs.rmdirSync(integ)
  const add = await gitExec(cx.top, ['worktree', 'add', '--detach', integ, old], SLOW)
  if (!add.ok) return { ok: false, reason: 'git', detail: add.out.slice(0, 300) }
  const drop = async () => { await gitExec(cx.top, ['worktree', 'remove', '--force', integ]); fs.rmSync(integ, { recursive: true, force: true }) }
  try {
    const m = await gitExec(integ, ['merge', '--no-ff', '-m', `merge: ${branch} ${o.message}`, branchRef], SLOW)
    if (!m.ok) {
      const u = await gitExec(integ, ['diff', '--name-only', '--diff-filter=U'])
      await gitExec(integ, ['merge', '--abort'])
      const files = u.ok ? lines(u.out) : []
      return files.length ? { ok: false, reason: 'conflict', files } : { ok: false, reason: 'git', detail: m.out.slice(0, 300) }
    }
    const merged = (await gitExec(integ, ['rev-parse', 'HEAD'])).out

    // ③ 合并结果相对旧主线改到的文件，都得是 Bot 分支自己改过的
    const mb = (await gitExec(cx.top, ['merge-base', old, branchRef])).out
    const own = new Set(lines((await gitExec(cx.top, ['diff', '--name-only', mb, branchRef])).out))
    const touched = lines((await gitExec(cx.top, ['diff', '--name-only', old, merged])).out)
    const stray = touched.filter((f) => !own.has(f))
    if (stray.length) return { ok: false, reason: 'reverted', detail: stray.slice(0, 20).join('\n') }

    // ④ 回归
    let tests: 'passed' | 'skipped' = 'skipped'
    if (o.testCmd) {
      for (const dep of ['node_modules', '.venv']) {
        const src = path.join(cx.top, dep), dst = path.join(integ, dep)
        try { if (fs.statSync(src).isDirectory() && !fs.existsSync(dst)) fs.symlinkSync(src, dst, 'dir') } catch { /* 没有就算了 */ }
      }
      const sub = path.relative(cx.top, o.root)
      const t = await o.runTests(o.testCmd, path.join(integ, sub))
      if (!t.ok) return { ok: false, reason: 'tests-failed', output: t.output.slice(-4000) }
      tests = 'passed'
    }

    // ⑤ 主线没在背后前进才快进
    if ((await gitExec(cx.top, ['rev-parse', mainRef])).out !== old) return { ok: false, reason: 'main-moved' }
    const at2 = await checkedOutAt(cx.top, name)
    if (at2) {
      if ((await trackedDirty(at2)).length) return { ok: false, reason: 'main-dirty' }
      const ff = await gitExec(at2, ['merge', '--ff-only', merged], SLOW)
      if (!ff.ok) return { ok: false, reason: 'main-dirty', detail: ff.out.slice(0, 300) }
    } else {
      const u = await gitExec(cx.top, ['update-ref', mainRef, merged, old])
      if (!u.ok) return { ok: false, reason: 'main-moved', detail: u.out.slice(0, 300) }
    }

    // ⑥ 收拾：Bot 的树、已合并的分支。-d 认的是当前 HEAD（主目录可能停在别的分支上），所以先自己核「已在主线里」再删
    if (o.beforeCleanup && !o.beforeCleanup(merged, name)) return { ok: true, merged, mainline: name, files: touched.length, tests, cleaned: false }
    const rm = await gitExec(cx.top, ['worktree', 'remove', cx.tree], SLOW)
    const inMain = rm.ok && (await gitExec(cx.top, ['merge-base', '--is-ancestor', branchRef, mainRef])).ok
    const del = inMain ? await gitExec(cx.top, ['branch', '-D', branch]) : { ok: false }
    return { ok: true, merged, mainline: name, files: touched.length, tests, cleaned: rm.ok && del.ok }
  } finally {
    await drop()
  }
}
