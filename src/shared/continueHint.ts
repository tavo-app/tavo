// 持续执行 P1：「承诺式收尾」检测 + 对话底部「继续」条的出条判定（纯函数，零 electron / React，三家 CLI 同一套）。
//
// 背景（设计稿 docs/plans/2026-11-05-goal-continuation-design.md）：模型做完一个里程碑就以 final_answer 收尾，末句写着「下一步我将继续 Task 4」，
// 然后这一轮就结束了——宿主没有续跑机制。P1 **零自动花钱**：只在对话底部出一条「它说还要继续做 · 〔继续〕〔不用了〕」，用户点一下才发一句话。
//
// 判据**宁可漏报也不要误报**：误报 = 对每个正常收尾都问「要继续吗」，很快就被用户当噪音关掉。样本取自真实 Codex 对话的收尾句。
// 只看**结尾**（最后一个句子）：前面写过「下一步我将…」、结尾已经改成总结的不算。

const ZH_EXCLUDE = [
  /[?？]\s*$/, // 在问用户
  /(吗|呢)\s*[。.]?\s*$/,
  /(你|您)(可以|想|要不要|是否|需要|觉得|决定|选|回复|确认|告诉|说一声|说)/,
  /(告诉我|跟我说|说一声|回复我|通知我)/,
  /(如需|如果|若是|若需|需要的话|想要的话|你想|等你|待你|确认后|你确认|是否需要|要不要)/,
  /(建议|可以考虑|可考虑|也可以|不妨|推荐)/,
  /(已(经)?全部|全部(已)?(完成|做完)|均已完成|都做完|任务已完成|没有(剩余|更多|其他)|无需继续|到此为止|不再需要)/,
  // ── 2026-11-05 真实对话统计后加（64 条命中里大半是误报）──
  /的话/, // 「要做的话，我就…」「要的话我先出方案」：条件句，等用户点头
  /(我倾向|我更倾向|倾向于)/, // 在给推荐
  // 在等用户：「你…之后 / 完 / 发过来 / 回我」「…回我一句」「发过来，我就…」
  /(你|您)[^。！？!?；;]{0,24}(之后|以后|完[，,、 ]|好[，,、 ]|发过来|发给我|回我|回复|告诉|插好|定下|选好|确认)/,
  /(发过来|发给我|给我|回我|回复我)[^。！？!?]{0,8}(我就|我再|我来|我会|我先)/,
  // 在等后台任务 / 出图 / 构建：这一轮是等外部事件才结束的，宿主续一轮只会发现它还没好
  /(还在|仍在|正在|已经开始|已开始)[^。！？!?；;]{0,10}(跑|构建|运行|生成|执行|检查|公证|等待|排队)/,
  /(跑完|构建完|出图|出结果|结果出来|结果回来|回来|完成|报告|返回)[^。！？!?；;]{0,6}(后|时)[^。！？!?；;]{0,12}(我|再|会|收到)/,
  /收到通知|会通知我|通知到我|一般 ?\d|大约 ?\d|后台(在)?跑/,
  /(再|接着|然后)?(汇总|处理推送确认)/,
  /(你|您)[^。！？!?；;]{0,12}(定完|看完|选完|定了|定好|看过|确认完|回完)/,
  /(选好|定好|定了|确认|通过|看完|选完)[^。！？!?；;]{0,6}(后|，|,)[^。！？!?；;]{0,6}(我就|我再|我才|我先|我来|我会)/,
  /(正在|在)后台[^。！？!?；;]{0,6}(进行|跑|执行|运行)|我等(它|他|其)?|等(它|待|着)[^。！？!?；;]{0,6}(结束|完成|返回)|派出/
]
const EN_EXCLUDE = [
  /\?\s*$/,
  /\b(let me know|if you('d| would| want| like)|want me to|should i|would you like|once you|after you|feel free|up to you|your call)\b/i,
  /\b(i (recommend|suggest)|you (could|can|might)|consider)\b/i,
  /\b(all (the )?(tasks?|steps?|items?|work)( are| is)? (done|complete(d)?)|everything is (done|complete)|nothing (left|more))\b/i,
  // ── 2026-11-05 真实对话统计后加 ──
  /\b(pick|choose|select|decide|reply|tell me|send me)\b/i, // 在等用户
  /\b(still (running|going|in progress)|in the background|when it (finishes|reports|completes|is done)|once (it|that|the \w+) (finishes|completes|reports|is done))\b/i // 在等后台任务
]

// 承诺式表述（强）：有「我 / 接下来 / 下一步」+ 意愿 + 动作，或「继续 Task N」这类明指
const ACTOR = '(?:我|接下来|下一步|随后|然后|接着|之后我)'
const MODAL = '(?:将|会|要|来|先|马上|这就|现在就|就|继续|再)'
const VERB = '(?:继续|推进|完成|实现|处理|开始|进行|执行|补齐|补|迁移|修复|修|写|跑|验证|做|更新|接入|落地|收尾|连续)'
const ZH_STRONG = [
  new RegExp(`${ACTOR}[^。！？!?\\n]{0,10}${MODAL}[^。！？!?\\n]{0,8}${VERB}`),
  /(下一步|接下来|我将|我会|我来|我先)[^。！？!?\n]{0,6}继续\s*(Task|任务|步骤|阶段|T)\s*\d/i,
  /^继续(完成|推进|做|执行)?\s*(Task|任务|步骤|阶段|T)\s*\d/i
]
// 弱表述：只在清单还有未完成步骤时才算（「下一步是 Task 3」）
const ZH_WEAK = [/(下一步|接下来)(是|做|要做|该做)/]

const EN_STRONG = [
  /\b(next|then|now|after that)\b[^.!?\n]{0,30}\b(i'?ll|i will|i'm going to|i am going to|let me)\b[^.!?\n]{0,30}\b(continue|proceed|move on|move to|start|begin|implement|work on|tackle|finish|wire|add)\b/i,
  /\bi'?ll (now |next |then |go ahead and )?(continue|proceed|move on|start|begin|implement|work on|tackle)\b/i,
  /\b(next up|continuing with|moving on to|proceeding to)\b/i
]
const EN_WEAK = [/\b(next step|next)\s+(is|are)\b/i]

function lastParagraph(text: string): string {
  const paras = text.replace(/```[\s\S]*?```/g, '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  return paras[paras.length - 1] ?? ''
}

/** 取「最后一个句子」：先按段落取最后一段，再按句末标点切；代码块 / 列表项 / 空行都不当结尾 */
function lastSentence(text: string): string {
  const paras = text.replace(/```[\s\S]*?```/g, '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  const para = paras[paras.length - 1] ?? ''
  const lines = para.split('\n').map((l) => l.trim()).filter(Boolean)
  const lastLine = lines[lines.length - 1] ?? ''
  // 最后一段是列表（以 - * 数字. 开头）说明结尾是清单而不是一句承诺
  if (/^([-*•]|\d+[.)、])\s/.test(lastLine) && lines.length > 1 && !/^[-*•\d]/.test(lines[0])) return ''
  if (/^([-*•]|\d+[.)、])\s/.test(lastLine)) return ''
  const sentences = lastLine.split(/(?<=[。！？!?；;])\s*|(?<=\.)\s+(?=[A-Z])/).map((s) => s.trim()).filter(Boolean)
  return (sentences[sentences.length - 1] ?? '').replace(/[`*_>#]/g, '').trim()
}

export function endsWithUnfinishedPromise(text: string, opts: { planUnfinished?: boolean } = {}): boolean {
  if (typeof text !== 'string' || !text.trim()) return false
  const s = lastSentence(text)
  if (!s || s.length > 220) return false
  // 最后一段里只要有问句，整段就是在问用户（「要不要…？…发版前我还要补更新日志。」末句虽是承诺，整体是在等回答）
  if (/[?？]/.test(lastParagraph(text))) return false
  const isZh = /[一-鿿]/.test(s)
  // 排除项对**最后一段整段**判（「…已经开始生成，一般 1–2 分钟。图出来后我会…」等待说在前一句、承诺在末句）；承诺本身只在末句里找
  const para = lastParagraph(text).replace(/\s+/g, ' ')
  const exclude = isZh ? ZH_EXCLUDE : EN_EXCLUDE
  if (exclude.some((r) => r.test(para) || r.test(s))) return false
  const strong = isZh ? ZH_STRONG : EN_STRONG
  if (strong.some((r) => r.test(s))) return true
  if (opts.planUnfinished) return (isZh ? ZH_WEAK : EN_WEAK).some((r) => r.test(s))
  return false
}

export interface ContinueHintInput {
  /** 设置里的总开关（默认开） */
  enabled: boolean
  busy: boolean
  /** 最后一轮的角色；只有助手回复才可能出条 */
  role: 'user' | 'assistant' | undefined
  text: string
  /** 最后一轮是失败卡片 */
  failed: boolean
  /** 最后一轮摆了征询卡且还没回应（那是在等用户，不是模型偷懒） */
  hasPendingCard: boolean
  /** 这一轮是因摆卡被宿主有意暂停的 */
  pausedForCard: boolean
  /** 无人值守类（定时任务 / 团队成员 / 助理）不出条 */
  owner: 'team' | 'schedule' | 'assistant' | 'bot' | undefined
  /** 本对话的执行清单进度；有未完成步骤时放宽判据 */
  plan: { done: number; total: number } | null
  /** 用户点过「不用了」的那一轮的键（只对那一轮有效） */
  dismissedKey: string | null
  /** 最后一轮的稳定键（seq 或下标） */
  turnKey: string
}

export function continueHintModel(i: ContinueHintInput): { show: boolean; key: string } {
  const key = i.turnKey
  if (!i.enabled || i.busy || i.role !== 'assistant' || i.failed || i.hasPendingCard || i.pausedForCard || i.owner !== undefined) return { show: false, key }
  if (i.dismissedKey === key) return { show: false, key }
  const planUnfinished = !!i.plan && i.plan.total > 0 && i.plan.done < i.plan.total
  return { show: endsWithUnfinishedPromise(i.text, { planUnfinished }), key }
}
