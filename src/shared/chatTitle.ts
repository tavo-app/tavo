// 「这个对话在聊什么」的纯函数口径（2026-11-01 起在渲染层 agentChat/chatTitle.ts，2026-11-19 挪进共享层）。
//
// 为什么挪：手机要显示每段对话的**最新摘要**（看板待办「对话摘要也要在移动端显示」），而手机的列表在主进程拼——
// 主进程直接读存档、按桌面顶部摘要条同一套口径算（shared/archiveSummary.ts），不能再复制一份清洗规则：
// 复制了，桌面和手机迟早对不上（附件路径怎么剥、卡片回应算不算第一句话，都是踩过的坑）。
// 渲染层的 chatTitle.ts 把这里的东西原样转出，老的引用方一个不用改。
import { stripHostMarkers } from './assistantMention.ts'

/** 标题最多保留多少个码点，被截断的末尾再加「…」（见 chatTitleFrom）。放不下时视觉上的截断仍交给 CSS ellipsis，这里防超长文本进到悬停提示里 */
export const CHAT_TITLE_MAX = 40

/** 一行文字**开头**的本机路径（带引号或裸的绝对路径）和 `@图片1` 这类附件引用先去掉：拖一张图进来再写任务时，这一行是 `"路径" @图片1 任务……`，
 *  不去的话标题 / 摘要就成了一串路径。**只去开头的**——句子中间的 `@图片1`（「帮我看 @图片1」）是用户自己在说话，保留。
 *  去完是空的（整条只有附件）返回 ''，调用方会找下一行 / 下一条消息。 */
function cleanLine(l: string): string {
  const lead = /^(?:"(?:~\/|\/|[A-Za-z]:\\)[^"\n]*"|(?:~\/|\/)\S*\/\S*|@\S+)\s*/
  let t = l.replace(/\s+/g, ' ').trim()
  for (let m = t.match(lead); m; m = t.match(lead)) t = t.slice(m[0].length)
  return t.trim()
}

/** 派给团队成员的简报（features/team/brief.ts 的 briefFor / handoffBriefFor）：开场白人人一样，拿它当标题，一排成员分不出谁在做什么。取「你负责」那一行 */
const MEMBER_TASK = /^(?:你是这次协作里的 `[^`]*`。|\*\*你是接手的。\*\*)[^]*?\n\*\*你负责\*\*：(.+)/ // i18n-allow: 认的是发给 AI 的原文

/** 第一条用户消息清洗后的第一行非空文字（不截）；没有可用文字返回 null */
function firstLine(firstUserText: string | null | undefined): string | null {
  if (!firstUserText) return null
  return stripHostMarkers(MEMBER_TASK.exec(firstUserText)?.[1] ?? firstUserText)
    .split(/\r?\n/)
    .map((l) => cleanLine(l))
    .find((l) => l.length > 0) ?? null
}

/** 第一条用户消息 → 标题；没有可用文字返回 null（交给兜底）。
 *  第一行超过 max 个码点：截到 max、末尾带「…」（截点前的空格去掉），没超的原样。被截过的必须看得出来——
 *  以前标题只在窄侧栏里显示，CSS 省略号先出来；画布节点头 / 分屏头够宽、整串 40 个字摆得下，硬截断读起来像坏了
 *  （2026-12-09，P2c-1 任务 7 修正第 2 轮）。用到它的全是渲染层的显示处；主进程拼手机列表只走下面的 chatSummaryFrom，不受影响 */
export function chatTitleFrom(firstUserText: string | null | undefined, max: number = CHAT_TITLE_MAX): string | null {
  const line = firstLine(firstUserText)
  if (!line) return null
  const cps = Array.from(line)
  return cps.length > max ? cps.slice(0, max).join('').trimEnd() + '…' : line
}

/** 卡片回应（用户在征询卡上点选 / 确认后宿主发回给 AI 的那条）：形如「选择：不改，保持现状 【卡片回应 #c5f2…】{…}」。它不是用户在说「这段对话聊什么」 */
export function isCardReply(text: string | null | undefined): boolean {
  return !!text && /【卡片回应\s*#/.test(text)
}

/** 标题 / 摘要取哪一条用户消息：第一条**不是卡片回应**、且去掉宿主标记后有字的；都不行就退回第一条（再不行 null） */
export function titleSourceText(userTexts: readonly string[]): string | null {
  return userTexts.find((x) => !isCardReply(x) && chatTitleFrom(x) !== null) ?? userTexts[0] ?? null
}

/** 最近一次提问（状态面板「最近结束」悬停用）：最后一条**不是卡片回应**、去掉宿主标记和附件后有字的用户消息，取第一行，最多 200 个码点。没有 = null */
export function lastAskOf(userTexts: readonly string[]): string | null {
  const last = [...userTexts].reverse().find((x) => !isCardReply(x) && firstLine(x) !== null)
  return last ? chatTitleFrom(last, 200) : null
}

/** 摘要条上的「开场任务」：同一套清洗，再只取第一句（第一个句号 / 问号 / 感叹号 / 分号之前，且至少 12 个字，免得「好。」成了摘要），最多 80 个字 */
export function chatSummaryFrom(firstUserText: string | null | undefined): string | null {
  // 同一套清洗、先截 200 个码点、不带标题的省略号（2026-12-09 前是 chatTitleFrom(…, 200)，那时它截了不加「…」；口径一字不变）
  const line = firstLine(firstUserText)
  const t = line === null ? null : Array.from(line).slice(0, 200).join('')
  if (!t) return null
  const m = t.match(/^(.{12,}?)(?:[。！？!?；;]|\.\s)/)
  const cps = Array.from(m ? m[1] : t)
  return cps.length > 80 ? cps.slice(0, 80).join('') + '…' : cps.join('')
}
