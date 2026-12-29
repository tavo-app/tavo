// 「/协作」与「/team」（团队面板 P1b T9）：用户在输入框里主动要协作。
//
// 发送前改写成**不以「/」开头**的一段话 + 末尾一行机读标记：
//   · 不以「/」开头 —— Claude Code 会把行首的 /xxx 当它自己的斜杠命令（计划里待探的第 7 条），改写后就是普通消息
//   · 机读标记 —— 主进程据此让开「本对话拒过 / 这个项目不再建议」两道闸（chatCards.ts teamExplicit），
//     界面显示用户消息时剥掉（同征询卡回应的标记，只给宿主看）
// 中英文界面都认这两个写法。纯函数，node --test 直接跑。

export const TEAM_COMMANDS = ['/协作', '/team'] as const // i18n-allow: 命令字面量，中英界面都认
export const TEAM_MARKER = '【协作请求】' // i18n-allow: 机读标记，给宿主看，界面剥掉

/** 「/协作 目标…」→ 目标（可能为空）；不是这条命令 → null */
export function parseTeamCommand(text: string): string | null {
  const t = text.trimStart()
  for (const c of TEAM_COMMANDS) {
    if (t === c) return ''
    if (t.startsWith(c + ' ') || t.startsWith(c + '\n')) return t.slice(c.length).trim()
  }
  return null
}

/** 发给 AI 的原文：让它用协作建议卡提议分工（不直接 team_spawn），末尾带机读标记 */
export function teamCommandMessage(goal: string): string {
  const head = goal
    ? `我想把这件事交给几位专家协作完成：${goal}` // i18n-allow: 发给 AI 的话
    : '我想把当前这件事交给几位专家协作完成。' // i18n-allow: 发给 AI 的话
  return `${head}\n请先用 card_team 提议分工（谁做什么、为什么是它），等我在卡上点「开始协作」再派活；已经做完的部分不要再派。\n${TEAM_MARKER}` // i18n-allow: 发给 AI 的话
}

export function botTeamMessage(goal: string): string {
  const head = goal
    ? `我要用几位专家协作完成这件事：${goal}` // i18n-allow: 发给 AI 的话
    : '我要用几位专家协作完成我们正在聊的这件事。如果前面还没聊过具体的事，先问我要做什么，别派人。' // i18n-allow: 发给 AI 的话
  return `${head}\n请拆好分工（谁做什么、怎么算做完、谁等谁），用 team_spawn 一次提交整套分工；它会弹确认卡给我，我点了才开工。已经做完的部分不要再派。` // i18n-allow: 发给 AI 的话
}

export const hasTeamMarker =(text: string): boolean => text.includes(TEAM_MARKER)

/** 界面显示用户消息时去掉标记行 */
export function stripTeamMarker(text: string): string {
  return text.replace(new RegExp(`\\r?\\n?${TEAM_MARKER}\\s*$`), '')
}
