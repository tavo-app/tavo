// 助理会话的权限边界（设计 4.5）。**由主进程算，渲染层不能自己选** —— 同 schedule/bounds.ts 的理由：
// 开会话的是渲染层，但权限不能让它自己选（不然任何一个被攻破的页面都能给助理会话开全权限）。
//
// 复用 shared/roleBinding.ts 的 caps → 三家 CLI 各自的硬开关，不新造权限系统：
//   write:false + shell:false → Claude --disallowedTools 去掉写 / Bash，Codex --sandbox read-only，omp --tools 去掉写和 bash。
//   助理唯一能写的是记忆（走 memory_* 工具，在主进程落盘）和它能调用的那几个 MCP 工具。
// 不许生图（红线）；不许调这些工具：团队派活、要密钥（会弹窗）、页面观察（会读外部网页）、改画布布局、
//   合并预检 / 影响分析（开发工具）、付费生成、知识库写入（write:false 下 wiki_write 本来就被拒，这里再摘一道清单）、删定时任务。
// 无痕：再摘掉 memory_*（这段对话不读不写记忆）；主进程另有一道会话级拒绝（assistant/service.ts）。
//
// Claude Code 自带的绕行工具（2026-10-23 试用实例实遇，见 ASSISTANT_CLAUDE_DENY）：它们不在 Eas-Term 网关里，
// --strict-mcp-config 与上面的 MCP 禁止清单都管不到，只能按名字进 --disallowedTools（raw.claude.deny）。

import type { RoleBounds } from '../../shared/roleBinding.ts'

export const ASSISTANT_DENY_TOOLS: readonly string[] = [
  'team_spawn', 'team_send', 'team_*', 'request_secret', 'report_secret_invalid',
  'card_*', 'dict_*', 'canvas_*', 'canvas_open_file', 'canvas_close_node', 'canvas_tidy_frame', 'canvas_rename_node', 'plugin_open_panel', 'plugin_check', 'plugin_install_local',
  'wiki_archive_*', 'wiki_inbox', 'wiki_lint', 'wiki_log', 'wiki_transcript',
  'merge_preflight', 'repo_impact', '*generate*', 'wiki_write', 'schedule_delete'
]

/** 助理会话里要摘掉的 Claude Code 自带工具（确切名字，2026-10-23 按 Claude Code 2.1.301 的 init 工具清单核过）：
 *  · 跨会话 / 云端触发：ListAgents + SendMessage 能找到本机别的会话请它代跑命令（auto 权限模式下不弹批准卡，试用实例实遇），
 *    RemoteTrigger 能触发云端例程 —— 都等于把「命令行关着」转托出去；
 *  · 自己排定时：CronCreate / CronDelete / CronList / ScheduleWakeup 能让会话自己按时再跑 —— 绕开「定时任务只能由人启用」；
 *  · 建工作树：EnterWorktree / ExitWorktree 会在助理目录（记忆库是个 git 仓库）里建 / 删工作树，等于写文件。
 *  能跑 shell 的 Monitor 不在这里：它跟着 caps.shell:false 走（shared/roleBinding.ts），所有关了命令行的角色都摘。
 *  Codex / omp 有没有同类工具没核过（03b 记着）。 */
export const ASSISTANT_CLAUDE_DENY: readonly string[] = [
  'ListAgents', 'SendMessage', 'RemoteTrigger',
  'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup',
  'EnterWorktree', 'ExitWorktree'
]

export function assistantBounds(opts: { incognito?: boolean } = {}): RoleBounds {
  return {
    caps: {
      imageGen: false,
      write: false,
      shell: false,
      mcp: { denyTools: [...ASSISTANT_DENY_TOOLS, ...(opts.incognito ? ['memory_*'] : [])] }
    },
    raw: { claude: { deny: [...ASSISTANT_CLAUDE_DENY] } }
  }
}
