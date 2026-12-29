#!/usr/bin/env node
/**
 * 落点提示 —— Claude Code SessionStart 钩子脚本
 *
 * 职责：会话一开始就说清楚**你现在站在哪**：当前工作树是哪条分支、落后主线多少个提交、
 *       有多少改动还没提交。落后太多时多说一句：别在这儿改代码。
 *
 * 为什么要它：这个仓库同时开着 60 多个工作树。agent 进来默认就在 cwd 干活，
 *       而 cwd 很可能是几周前某个任务留下的工作树 —— 文件内容比主线旧几百个提交。
 *       在那里改一行再提交，主线上更新的内容就被覆盖回去了，**git 不会报任何错**，
 *       测试也照样绿（因为旧代码自洽）。2026-11-16 真踩了一次：仓库根工作区的
 *       `agentChat.css` 比主线旧 541 行，差点把 11-08 的修复改回去。
 *       发版只从 origin/main 构建，没合进去的提交到时候就是没有 —— 另一个方向的同一个坑。
 *
 * **零 token、零网络**：不 fetch，只读本地已有的 origin/main 引用（所以落后数是「上次 fetch 时」的，
 *       够判断量级）。任何异常一律 exit 0 静默放行 —— 提示坏了不该把人挡在门外。
 *
 * 全量盘点用 `node scripts/worktrees-audit.mjs`（那个会 fetch，也会列出所有工作树与游离分支）。
 */
import { execFileSync } from 'node:child_process'

/** 落后多少个提交就值得专门警告一句。几十个提交通常只是几天没跟，几百个就是另一个时代的代码了。 */
const STALE = 100
/** 未提交改动多到这个数，说明这个工作树里压着一摊没收尾的活，提醒一句别和新任务混在一起。 */
const MESSY = 30

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim()

try {
  const root = git('rev-parse', '--show-toplevel')
  let branch = ''
  try { branch = git('symbolic-ref', '-q', '--short', 'HEAD') } catch { branch = '(游离 HEAD ' + git('rev-parse', '--short', 'HEAD') + ')' }

  // 主线引用：优先 origin/main，没有就退回本地 main；两个都没有就什么都不说
  let mainRef = ''
  for (const ref of ['origin/main', 'main', 'origin/master', 'master']) {
    try { git('rev-parse', '--verify', '--quiet', ref); mainRef = ref; break } catch { /* 试下一个 */ }
  }
  if (!mainRef) process.exit(0)

  const behind = Number(git('rev-list', '--count', `HEAD..${mainRef}`) || 0)
  const ahead = Number(git('rev-list', '--count', `${mainRef}..HEAD`) || 0)
  const dirty = git('status', '--porcelain').split('\n').filter(Boolean).length

  const bits = [`落点：${branch}`]
  if (behind) bits.push(`落后 ${mainRef} ${behind}`)
  if (ahead) bits.push(`领先 ${ahead}（没合进主线，发版不会带上）`)
  if (dirty) bits.push(`未提交 ${dirty}`)
  if (behind === 0 && ahead === 0 && dirty === 0) bits.push('就在主线上，干净')
  const lines = [bits.join('｜')]

  if (behind >= STALE) {
    lines.push(`⚠ 这个工作树比主线旧 ${behind} 个提交。在这里改代码再提交，会把主线上更新的内容覆盖回去，git 不报错、测试也照绿。`)
    lines.push('  动手前先 `git diff origin/main -- <要改的文件>` 看一眼；要开新任务，从最新主线另开工作树：')
    lines.push('  `git worktree add .worktrees/<主题>-<日期> -b <类型>/<主题>-<日期> origin/main`')
  } else if (dirty >= MESSY) {
    lines.push(`⚠ 这里压着 ${dirty} 个没提交的改动，是别的任务没收尾。新任务别和它们混在一个工作树里。`)
  }
  if (ahead > 0 && dirty === 0) lines.push('  领先主线的提交记得合回去，否则下次发版不在包里。')

  process.stdout.write(lines.join('\n') + '\n')
} catch {
  // 不在 git 仓库里、git 不可用、引用缺失 —— 都不该影响会话
}
process.exit(0)
