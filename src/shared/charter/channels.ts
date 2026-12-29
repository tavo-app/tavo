// 三个 CLI 通道的能力位。编译器按这些能力位分支，不按 CLI 名字分支。
// 每个值的出处（2026-10-07 核对）：
// - claude：`--append-system-prompt`（追加，传一次；claude.ts buildArgs）；MCP 服务端 instructions 进模型上下文（mcp_instructions_delta）；工具延迟加载。
// - codex：`-c instructions=`（单行；**替换** Codex 自带基础提示，真机统计 eas-term 会话基础提示 679–844 字）；服务端 instructions 不在会话开头；工具延迟加载。
// - omp：`omp acp --append-system-prompt=`（追加，ACP）；服务端 instructions 按代码会进但真机无法验证；不延迟加载工具。
import type { CharterCli, PromptChannelCaps } from './types.ts'

export const CHANNELS: Record<CharterCli, PromptChannelCaps> = {
  claude: { id: 'claude', deliver: { kind: 'append-flag', multiline: true, replacesBase: false }, serverInstructions: 'visible', toolDiscovery: 'deferred', outputStyle: true, askFirst: true },
  codex: { id: 'codex', deliver: { kind: 'config-instructions', multiline: false, replacesBase: true }, serverInstructions: 'not-at-start', toolDiscovery: 'deferred', outputStyle: false, askFirst: false },
  omp: { id: 'omp', deliver: { kind: 'acp-flag', multiline: true, replacesBase: false }, serverInstructions: 'unverified', toolDiscovery: 'eager', outputStyle: false, askFirst: false }
}
