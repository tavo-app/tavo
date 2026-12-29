#!/usr/bin/env node
/**
 * 把「图纸守门」（arch-guard.mjs）和「图纸按需注入」（arch-index.mjs）两条 PreToolUse hook
 * 装进本项目的 `.claude/settings.json`。
 *
 *     node hooks/install-arch-guard.mjs          # 装 / 更新两条
 *     node hooks/install-arch-guard.mjs --off    # 卸两条
 *
 * 为什么需要这个脚本：`.claude/settings.json` 虽然进了版本库，但里面写的是这台机器的
 * 绝对路径，所以换机器 / 换 clone 路径之后那两条就指空了。跑一次这个补上。
 * **要在主仓库里跑**：写进去的脚本路径就是这个安装脚本所在仓库的 hooks/，在工作树里跑会把
 * 工作树路径写进去（arch-index.mjs 自己按被编辑的文件找仓库根，主仓库那份对所有工作树都管用）。
 *
 * **合并式写入，只认自己那两条 marker。** 同一个文件里还躺着 app 自己写的审批
 * hook（`agentChat/session.ts` 的 `installApprovalHook`，matcher `*`）——
 * 那是审批链路，删了等于这个项目的 agent 会话失去工具审批保护，
 * 而且**不会报错、没有任何用户可见信号**。所以这里逐条比对，绝不整体覆写。
 *
 * 幂等：重复跑不会写出第二条；路径变了（换目录 / 换 node）或 matcher 变了会就地更新那一条。
 * node 路径优先写 Homebrew 的稳定链接（`/opt/homebrew/bin/node`），不写 `Cellar/node/<版本>/`——
 * 后者 brew 升级一次就不存在了。
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FILE = join(ROOT, '.claude', 'settings.json')

/** 认领自己那条 hook 用的标记。**按脚本名认，不按整条命令认** ——
 *  否则换了 node 路径就会被当成别人的条目，于是越装越多。 */
const HOOKS = [
  { mark: 'hooks/arch-guard.mjs', script: 'arch-guard.mjs', matcher: 'Bash', name: '图纸守门' },
  { mark: 'hooks/arch-index.mjs', script: 'arch-index.mjs', matcher: 'Edit|Write|MultiEdit|NotebookEdit', name: '图纸按需注入' }
]

function stableNode() {
  let real
  try {
    real = realpathSync(process.execPath)
  } catch {
    return process.execPath
  }
  for (const c of ['/opt/homebrew/bin/node', '/usr/local/bin/node']) {
    try {
      if (existsSync(c) && realpathSync(c) === real) return c
    } catch {
      /* 换下一个 */
    }
  }
  return process.execPath
}
const NODE = stableNode()

const read = () => {
  try {
    return JSON.parse(readFileSync(FILE, 'utf8'))
  } catch {
    return {} // 不存在或坏了都当空对象——绝不因为读不出来就放弃合并、整体覆写
  }
}

const cfg = read()
cfg.hooks ??= {}
cfg.hooks.PreToolUse ??= []

// 找自己那条：按 marker 找，不按 matcher 找（app 那条 matcher 是 `*`，我们是 `Bash` / `Edit|…`，
// 但别人将来也可能用同样的 matcher，所以判据只能是命令里带没带我们的脚本名）
function findMine(mark) {
  let mine = null
  for (const g of cfg.hooks.PreToolUse) {
    for (const h of g.hooks ?? []) {
      if (typeof h.command === 'string' && h.command.includes(mark)) mine = { g, h }
    }
  }
  return mine
}

const off = process.argv.includes('--off')
const logs = []
let changed = false

for (const spec of HOOKS) {
  const mine = findMine(spec.mark)
  const command = `"${NODE}" "${join(ROOT, 'hooks', spec.script)}"`
  if (off) {
    if (!mine) {
      logs.push(`${spec.name}：本来就没装。`)
      continue
    }
    mine.g.hooks = mine.g.hooks.filter((h) => h !== mine.h)
    // 组里没别的 hook 了就把空组也去掉，别留垃圾
    if (mine.g.hooks.length === 0) cfg.hooks.PreToolUse = cfg.hooks.PreToolUse.filter((g) => g !== mine.g)
    changed = true
    logs.push(`${spec.name}：已卸下。`)
    continue
  }
  if (mine) {
    // 组里只有我们这一条时才敢改组的 matcher；和别人共用的组不动
    const soloGroup = (mine.g.hooks ?? []).length === 1
    const needMatcher = soloGroup && mine.g.matcher !== spec.matcher
    if (mine.h.command === command && !needMatcher) {
      logs.push(`${spec.name}：已经装着且路径是对的，没动。`)
      continue
    }
    mine.h.command = command
    if (needMatcher) mine.g.matcher = spec.matcher
    changed = true
    logs.push(`${spec.name}：已就地更新（matcher ${mine.g.matcher}）：\n  ${command}`)
    continue
  }
  cfg.hooks.PreToolUse.push({ matcher: spec.matcher, hooks: [{ type: 'command', command }] })
  changed = true
  logs.push(`${spec.name}：已装上（PreToolUse · matcher ${spec.matcher}）：\n  ${command}`)
}

if (cfg.hooks.PreToolUse.length === 0) delete cfg.hooks.PreToolUse
if (changed) {
  mkdirSync(dirname(FILE), { recursive: true })
  writeFileSync(FILE, JSON.stringify(cfg, null, 2) + '\n')
}
console.log(logs.join('\n'))
if (off) {
  console.log('app 写的审批 hook 没动。')
} else {
  console.log('\n下次 git commit 时，若改动碰了图纸描述的事实而 docs/architecture/ 没动，就会被挡下（[skip-arch] 放行）；')
  console.log('编辑 / 新建文件时，命中图纸登记路径的会自动把对应的 03b / 10d 小节递进上下文。')
}
