// hook 脚本在哪、用哪个 node 跑、命令行怎么拼。只算路径和字符串，不写任何文件。
// 2026-12-14 从 session.ts 原样搬出（降熵 C5 前一半）。写守卫 / 知识库守卫 / 会话设置那几个写 --settings 文件的函数仍在 session.ts。
// 这里不许引 session.ts（会新增循环依赖）。hookPaths.test.ts 钉着；scripts/verify-agent-chat.mjs 的静态检查也读这个文件。
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { capabilityGuidanceDir } from '../capabilityBundlePaths.ts'

// ── hook 脚本的绝对路径 + 怎么跑它（Ruling 12：打包后找不到会让审批功能整个是死的） ──────

/** 照抄 mcpBridge.ts:99 serverScriptPath() 的样板：打包版资源在 process.resourcesPath 下，
 *  开发时在源码树的 resources/ 下（package.json 的 extraResources 已加上 agent-hooks 这一项，
 *  见本次改动）。 */
export function hookScriptPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'agent-hooks', 'eas-pretooluse.mjs')
    : path.join(app.getAppPath(), 'resources', 'agent-hooks', 'eas-pretooluse.mjs')
}

/** 同上，换成写守卫脚本（阶段三第三项）：`caps.write=false` 在 Claude 上的第二道闸，
 *  按命令模式识别 Bash 里的写操作，见 `resources/agent-hooks/eas-write-guard.mjs` 文件头
 *  （它是 --disallowedTools 挡不住 Bash 之后补的那道闸）。路径规则与 hookScriptPath()
 *  逐字相同，照抄一份而不是传参数——两者未来各自可能独立演化（比如某天审批 hook 要挪
 *  目录，写守卫不必跟着动）。 */
export function guardScriptPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'agent-hooks', 'eas-write-guard.mjs')
    : path.join(app.getAppPath(), 'resources', 'agent-hooks', 'eas-write-guard.mjs')
}

/** 征询卡暂停钩子脚本（与写守卫同目录，打包后在 resources/agent-hooks） */
export function cardPauseScriptPath(): string {
  return path.join(path.dirname(guardScriptPath()), 'eas-card-pause.mjs')
}

/** 卡片工具放行钩子脚本（同目录；自动模式下 PreToolUse 回 allow，见 cardPauseHook.ts 的 withCardAllowHook） */
export function cardAllowScriptPath(): string {
  return path.join(path.dirname(guardScriptPath()), 'eas-card-allow.mjs')
}

/** 三样不碰文件的调用放行钩子脚本（同目录；命令行第一个参数是随包指引目录，见 safeAllowHook.ts） */
export function safeAllowScriptPath(): string {
  return path.join(path.dirname(guardScriptPath()), 'eas-safe-allow.mjs')
}

/** 随包指引目录的真实位置（开发版 / 打包版不同，交给现成的 capabilityGuidanceDir 解析，不硬编码） */
export function safeAllowGuidanceDir(): string {
  return capabilityGuidanceDir({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath() })
}

/** hook 脚本要用哪个 node 跑。镜像 mcpBridge.ts 的 runnerFor()：GUI 启动的 app PATH
 *  很贫瘠（常只有 /usr/bin:/bin），bare 'node' 未必解析得到。这里只需要单个可执行文件
 *  路径去拼 shell 命令字符串，不需要 runnerFor 完整的 spawn 语义（它返回给 MCP server
 *  配置用的 {command,args,env} argv 数组形式），所以本地建一份短的，不改 mcpBridge.ts
 *  的导出面。
 *
 *  **兜底不能是裸 'node'**（审查发现的 Important）：PreToolUse hook 只有 exit code 2
 *  才会阻塞工具调用，其它任何"跑不起来"——包括 command not found——都是 non-blocking，
 *  工具照常执行、不等审批。也就是说 hook 起不来 = 审批静默失效（fail open），
 *  而且没有任何用户可见的信号。win32 分支的候选列表故意留空（Windows 上系统 node
 *  的常见安装位置不像 mac 那样有一两个固定路径可猜），这意味着**所有 Windows 用户**
 *  过去都会落到这个兜底——弱兜底 = 事实上的默认失效。
 *
 *  照抄 runnerFor() 真正管用的那条兜底：退回本 app 自带的 Electron 二进制
 *  （`process.execPath`）。它在任何装了这个 app 的机器上都保证存在，不依赖用户机器
 *  装没装 node、装在哪。配合 restartAndDeliver 里 spawn Claude 时注入的
 *  `ELECTRON_RUN_AS_NODE=1`——这个环境变量会经 Claude Code 的进程环境一路继承给它
 *  自己再起的 hook 子进程，让 Electron 以纯 node 模式跑。选环境变量而不是在这条
 *  shell 命令字符串里写 `VAR=val cmd` 前缀，是因为那种写法只有 POSIX shell 认，
 *  Windows 的 cmd.exe/PowerShell 不认——环境变量继承不依赖 shell 语法，是唯一一条
 *  跨平台都成立的路。 */
export function nodeBinForHook(): string {
  const candidates =
    process.platform === 'win32' ? [] : ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c
    } catch {
      /* 试下一个 */
    }
  }
  return process.execPath
}

/** hook 脚本本身没有可执行位（打包资源目录里的普通静态文件，见 resources/agent-hooks/
 *  的 git 记录），且开发路径可能含空格（本仓库就是一例：".../vibe coding/terminal"）——
 *  所以不依赖 shebang + chmod +x，显式用 node 解释器跑，并给两段路径都加引号，
 *  避免在空格处被 shell 切成多个 token。nodeBin 由调用方传入（restartAndDeliver 里的
 *  hookNodeBin，或 approvalHookStatus 里现算的一份）——不在这里重复调 nodeBinForHook()
 *  （2026-08-14 全分支评审 I3：算一次、按需复用）。 */
/** `"node" "脚本" ["参数"…]` 这种带引号的命令字符串——几处 hook（审批、写守卫、征询卡、safe-allow 连同它的指引目录参数）
 *  拼命令的方式完全相同，收口成一个函数避免各写一份引号逻辑走散。
 *
 *  引号规则（发版前修复 T2 / S7）：Claude Code 跑 hook 的 `command` 走 shell——POSIX 是用户的 $SHELL（bash / zsh / sh），
 *  Windows 是 Git Bash，没装 Git Bash 才是 PowerShell（2.1.332 的 hook 设置说明：「Defaults to bash (powershell on Windows
 *  without Git Bash)」）。所以两边都按 bash 规则：
 *    · 双引号里安全的（没有 `$` `` ` `` `"`、没有「反斜杠 + `$` `` ` `` `"` `\` / 换行」、不以反斜杠结尾）照旧双引号——
 *      普通路径（含 Windows 的 `C:\Program Files\…`）逐字和以前一样，session-settings 的哈希、已装的审批 hook 都不变；
 *    · 其余用单引号包，内部的 `'` 写成 `'\''`（单引号里什么都不展开）。
 *  以前只用双引号，路径里有 `"` `$` `` ` `` 会拼坏（PreToolUse 不放行，失败关闭）。PowerShell 那条路两种写法都不认
 *  （开头是带引号的字符串要 `&` 调用），是原有的、这里没改。函数体内就地写、不新增顶层标识符（6 个 vm 沙箱测试整份加载本文件） */
export function quotedNodeCommand(nodeBin: string, scriptPath: string, ...args: string[]): string {
  const quote = (s: string): string =>
    /[$`"]|\\[$`"\\\n]|\\$/.test(s) ? `'${s.replace(/'/g, `'\\''`)}'` : `"${s}"`
  return [nodeBin, scriptPath, ...args].map(quote).join(' ')
}

export function hookCommand(nodeBin: string): string {
  return quotedNodeCommand(nodeBin, hookScriptPath())
}
