// stdin 为 'ignore' 的 CLI（目前是 Codex）没有 stdin 通道，prompt 只能是位置参数，追加在 buildArgs() 拼好的 args 末尾。
// 消息前一律加 `--`：启动器（mcp/eas-codex-launcher.mjs）逐个扫参数，`-c…` / `-p…` / `--config=` / `--profile=` 开头的消息
// 会被当成配置 / profile 吃掉（`-p…` 的普通消息直接起不来，精心构造的 `-c…` 能改 Codex 配置）；`--` 之后原样当位置参数。
// 手机发的、桌面打字的、定时任务提示词都走这一处。

export function withPositionalPrompt(args: readonly string[], message: string): string[] {
  return [...args, '--', message]
}
