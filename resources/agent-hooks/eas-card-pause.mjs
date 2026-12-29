// Claude PostToolUse 钩子（2026-10-17，spec 5.2 / 5.7 实测）：征询卡**摆出成功**后让 Claude 结束本轮，等用户回应。
// 2.1.301 stream-json 常驻进程下实测：本轮立即结束、进程不退出、上下文保留。只由会话级 --settings 挂在四个征询卡工具上。
//
// 只看结果、不只看工具名：拒绝与校验失败（定时任务拒卡、入参不合法、团队 / 非对话来源被拒）也是这四个工具的返回，
// 此时没有卡摆出来，结束本轮会让模型没法改正重摆。成功标记 = cardToolResult 产出的 `"shown":true`（见 shared/chatCard.ts）。
// 工具结果文本会被 Claude 连同 tool_response 再序列化一次进 stdin，引号可能带反斜杠，所以不依赖字段结构，直接在原文里认。
// 认不出（失败结果 / 非 JSON / 空输入 / stdin 出错）就什么都不输出、退出码 0，Claude 照常继续。
let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => { raw += chunk })
process.stdin.on('error', () => {})
process.stdin.on('end', () => {
  if (/\\?"shown\\?"\s*:\s*true/.test(raw)) {
    process.stdout.write(JSON.stringify({ continue: false, stopReason: '有待回应的征询卡，等用户回应后再继续' }))
  }
})
process.stdin.resume()
