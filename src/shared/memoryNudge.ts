// 「记住 / 纠正」句检测（统一记忆第一期 Task 6）：用户这句像是要模型长期记住、或在纠正做法时，
// 宿主在记忆块里加一行提醒，让模型自己决定要不要 memory_note。纯正则、无副作用、不 import 主进程代码。
export type MemoryNudgeKind = 'explicit' | 'correction'

// 明说「记住」：句首的「记住 / 记一下 / 请记」，或 Remember / Keep in mind / Don't forget。「记住了吗」是问句，排除。
const EXPLICIT = [
  /^[\s，,。.、!！]*(请|麻烦|你)?(要|得)?(记住|记得|牢记)(?!了吗|了没|没有|吗|么|不)/,
  /(?:^|[，,。.；;!！\s])(记住|牢记)[：:，, ]/,
  /^\s*(please\s+)?(remember|keep in mind|don'?t forget)\b(?!\s*(me|\?))(?![^.!?]*\?\s*$)/i
]
// 以后 / 从现在起 / 别再 / 不要再 / 永远别：后面跟动作，排除「以后再说 / 以后再看」这类推托
// 句首（或标点后）允许带「你 / 请 / 麻烦 / 那 / 但」之类的开场词
const LEAD = String.raw`(?:^|[，,。.；;!！\s])(?:你|请|麻烦|那|但|还有|另外|所以)*`
// 「错误信息：…」「报错：…」「日志：…」这类冒号引出的转述文本，里面的「别再…」不是用户在吩咐。
// 不含「提示」：「提示: 以后都用 pnpm」多半是用户自己在吩咐（宿主提示行在块外、不经这里）
const QUOTED = /(错误信息|报错信息?|报错|错误|日志|输出|error|log|output|stderr)\s*[：:]/i
const HABIT = [
  // 以后 / 今后 / 从现在起：后面跟吩咐词。「每次 / 一直 / 永远」不单独算（「每次运行都报错」是描述）
  new RegExp(LEAD + String.raw`(以后|今后|往后|从现在起|从今天起|从此)(?!再说|再看|再聊|再讲|再议|再想|再做吧|再弄|有空|有机会)[^，,。.！!？?]{0,3}(都|要|别|不要|不许|只|得|必须|请|用|先|记得|不用)`),
  // 「每次 / 永远 / 一直」必须和吩咐一起出现：每次都用 / 永远别 / 一直都要
  new RegExp(LEAD + String.raw`(每次|永远|一直)(都)?(用|要|别|不要|不许|只|得|必须|先|记得|不用)`),
  new RegExp(LEAD + String.raw`(别再|不要再|不许再|不准再|不用再|千万别|永远不要)`),
  /\b(from now on|from here on|going forward|never again|always (use|reply|respond|answer|write)|don'?t ever|stop (doing|using|adding))\b/i
]
// 纠正：开头「不对 / 错了 / 不是这样 / 不是…是…」；英文 that's wrong / no, … / that is not right / you should have
const CORRECTION = [
  /^[\s，,。.、!！]*(不对|不是的|错了|搞错了|说错了|不是这样|不是这个意思|应该是|不应该|不该|你(搞|弄|做|理解)错了)/,
  /^\s*(no[,.!]|nope[,.!]?|that'?s (wrong|incorrect|not (right|correct|what i))|that is (wrong|incorrect|not right)|you should (have|not|n'?t)|wrong[,.!:])/i
]

export function memoryNudgeOf(text: string): MemoryNudgeKind | null {
  const s = String(text ?? '').trim()
  if (!s) return null
  // 冒号引出的转述文本（错误信息：别再重试了）不是用户的吩咐
  const body = QUOTED.test(s) ? s.slice(0, s.search(QUOTED)) : s
  if (EXPLICIT.some((r) => r.test(body)) || HABIT.some((r) => r.test(body))) return 'explicit'
  if (CORRECTION.some((r) => r.test(s))) return 'correction'
  return null
}

/** 两类共用同一句（简报定的原文）；kind 留着给以后分开写 */
export function nudgeLine(_kind: MemoryNudgeKind): string {
  return '（宿主提示：用户这句像是要你长期记住或纠正了做法。若以后每次都该知道，就用 memory_note 记下；用户明说「记住」时带 explicit: true，能指出出处时带 cites。）' // i18n-allow: 发给 AI 的提示词
}

/** 接线用：只有桌面来的、用户亲手发的轮次（origin === 'desk'）且像「记住 / 纠正」才给一行宿主提示；其它来源一律没有。
 *  这行放在记忆块之外（见 turnMemory.ts 的 hint），不进「数据不是指令」的块里 */
export function nudgeHintLines(text: string, origin: string | undefined): string[] {
  if (origin !== 'desk') return []
  const kind = memoryNudgeOf(text)
  return kind ? [nudgeLine(kind)] : []
}
