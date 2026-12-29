// 知识钩子（「提交即复盘」，agentHook.ts）里不碰 electron 的那一半：命令的引号、启动时的路径刷新。零 electron，node --test 直接测。

import { rebaseBundledScriptPaths } from './statuslineInstall.ts'

/** 认领标记：靠它找到「哪一条是我们装的」，做到幂等替换和干净卸载 */
export const KNOWLEDGE_HOOK_TAG = 'eas-term:knowledge-hook'

/** 不加引号也安全的字符之外的那些：空白、引号、反斜杠、`$`、反引号与 shell 元字符 */
const NEEDS_QUOTES = /[\s'"\\$`;&|<>()*?[\]#~!{}]/

/**
 * 钩子命令里的一个参数（node 路径 / 脚本路径）怎么写（2026-11-30 第二轮审查 S-4）。
 *
 * Claude Code 跑 hook 的 `command` 走 shell：POSIX 是用户的 $SHELL，Windows 是 Git Bash（没装才是 PowerShell）——
 * 和 session.ts 的 quotedNodeCommand（上次审查 S7 修好的那份）同一个前提，所以按 bash 规则：
 *  · 不含任何要加引号的字符 → 原样（普通路径、中文目录名的写法和以前逐字一样，已装的钩子不会被判成「过期」）；
 *  · 双引号里安全的（没有 `$` `` ` `` `"`、没有「反斜杠 + `$` `` ` `` `"` `\` / 换行」、不以反斜杠结尾）→ 双引号
 *    （带空格的路径和以前一样；Windows 不带空格的 `C:\…` 以前裸写，Git Bash 会把反斜杠吃掉，现在进双引号）；
 *  · 其余 → 单引号，内部的 `'` 写成 `'\''`（单引号里什么都不展开）。
 * 以前是「有空格就加一对双引号」：路径里的 `$…` 会被展开、`"` 会把命令拆断。
 * 「双引号里安全」的判据和 session.ts 的 quotedNodeCommand 一字不差（那边的函数在 6 个 vm 沙箱测试整份加载的文件里，不能改成 import；
 * knowledgeHookPlan.test.ts 读两边源码钉着一致）。
 */
export function hookArg(s: string): string {
  if (!NEEDS_QUOTES.test(s)) return s
  return /[$`"]|\\[$`"\\\n]|\\$/.test(s) ? `'${s.replace(/'/g, `'\\''`)}'` : `"${s}"`
}

/** 知识钩子的完整命令：`<node> <脚本>`，两段各按 hookArg 写 */
export function knowledgeHookCommand(nodeBin: string, scriptPath: string): string {
  return `${hookArg(nodeBin)} ${hookArg(scriptPath)}`
}

interface HookCmdLike {
  command?: unknown
  _easTerm?: unknown
  [k: string]: unknown
}

/**
 * 启动时刷新（只由正式包、装进「应用程序」后调，见 renameMigrationRuntime.ts）：把 `hooks.PostToolUse` 里**命令还在调随包
 * `/hooks/scan-commit.mjs`** 的条目（带不带标记都一样）的包路径换成当前资源目录。**就地改 root**，改了返回 true。
 *
 * 2026-11-30 第二轮审查 S-2：以前带标记那条是「和我们现在会拼的命令不一样就整条重写」——用户手改过（换了 node、加了参数，或干脆换成别的脚本、
 * 标记原样留着），每次启动都被改回去。现在命令里已经不是我们的随包脚本就不碰；是的话只做路径替换（rebaseBundledScriptPaths），
 * 用户改过的部分原样保留。matcher、超时、别的字段、别的事件一个不动。
 */
export function rebaseKnowledgeHooks(root: Record<string, unknown>, resourcesDir: string): boolean {
  const hooks = root.hooks
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return false
  const list = (hooks as Record<string, unknown>).PostToolUse
  if (!Array.isArray(list)) return false
  let changed = false
  for (const entry of list) {
    const cmds = entry && typeof entry === 'object' ? (entry as { hooks?: unknown }).hooks : null
    if (!Array.isArray(cmds)) continue
    for (const c of cmds as HookCmdLike[]) {
      if (!c || typeof c.command !== 'string' || !c.command.includes('/hooks/scan-commit.mjs')) continue
      const next = rebaseBundledScriptPaths(c.command, resourcesDir)
      if (next) {
        c.command = next
        changed = true
      }
    }
  }
  return changed
}
