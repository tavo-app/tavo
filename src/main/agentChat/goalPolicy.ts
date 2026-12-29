// 持续执行 P0：哪些会话**不许**有原生「目标」（goal）。零 electron，单测钉着。
//
// 为什么：Codex 的 goal 一旦 active 就会一直续到完成；而 Codex 模型自己有 create_goal 工具、桥（mcp/codex-task-bridge.mjs）看到 active 就一直等。
// 定时任务 / 团队成员 / 助理没人看着，它们的「做完」有自己的协议（定时任务有上限与结果文件、团队成员有 team_report、助理只读），
// 不该再叠一层无上限的原生续跑（设计稿 docs/plans/2026-11-05-goal-continuation-design.md 第 3 节；评审：安全与成本 2.4）。
// 普通对话（没有 owner）不受影响——03b「Codex 原生目标生命周期（2026-09-18）」选择支持用户 / 模型自己设的目标。
export function autonomousGoalsAllowed(owner: 'team' | 'schedule' | 'assistant' | 'bot' | undefined): boolean {
  return owner === undefined
}
