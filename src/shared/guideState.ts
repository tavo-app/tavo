// 引导类的计数（localStorage `eas.guide.v1`）与「起步对话里出哪几颗起手句」（首启 C 期任务 11；设计稿 4.4「起手句」、第 5 节、计划评审重要 9）。
// 零 import、纯函数：读写 localStorage 在渲染层（features/agentChat/StarterChips.tsx 的 bumpGuide / useGuide），这里只管形状与判定。
//
// 规矩：
//   · 只有 firstRunFlow === 'done' 的人才有这些引导；老用户（没有 firstRunFlow）一条都不出，调用方不读不写这个键。
//   · launches = 写下 done 之后又启动过几次。落地那次启动时 flow 还是 started、不记 → 0；下一次启动记成 1。
//     所以 0 = 落地那次（番茄钟 ＋ 排版两句），≥ 1 = 第二次启动起（每天早上 ＋ 在手机上用）。
//   · starterSent = 在起步项目里亲手发过几条；发满 STARTER_SENT_MAX 条之后新空对话不再给。
//   · 依赖规矩：mcpHandler、插件桥、手机、团队空间、定时宿主不得 import 本文件（starterChatWiring.test.ts 扫着）。

export const GUIDE_KEY = 'eas.guide.v1'
export const STARTER_SENT_MAX = 5

/** 「上手」清单（首启 v2 任务 7，入口在分屏左下 / 画布右上）：closed = 全做完退场了、之后永不再出；voiced = 第一次点开时小E 说过那句了。
 *  **只有走过 v2 首启落地的人才有这一项**（AgentOnboarding 落地后 armChecklist）；老用户、旧数据没有 = 不出入口 */
export interface GuideChecklist {
  closed: boolean
  voiced: boolean
}

export interface GuideState {
  launches: number
  starterSent: number
  checklist?: GuideChecklist
}

/** 起手句的词条键（chat.zh.ts / chat.en.ts 里都有；写成字面量联合，本文件才能零 import） */
export type StarterKey = 'chat.starter.pomodoro' | 'chat.starter.typeset' | 'chat.starter.everyMorning' | 'chat.starter.phone'

/** fill = 把按钮上那句原样填进输入框（不发）；phone = 动作：打开设置 › 手机连接（不填） */
export type StarterChip = { k: 'fill'; key: StarterKey } | { k: 'phone'; key: StarterKey }

const count = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : 0)

/** 坏的 / 缺字段 / 负数 / 非整数 → 该字段按 0 */
export function readGuide(raw: string | null): GuideState {
  let j: unknown = null
  try {
    j = raw ? JSON.parse(raw) : null
  } catch {
    j = null
  }
  const o = isObj(j) ? j : {}
  const g: GuideState = { launches: count(o.launches), starterSent: count(o.starterSent) }
  // 清单：不是对象 = 没有（键都不带，旧数据读出来与原来逐字相同）；两个布尔不是 true 的一律 false
  if (isObj(o.checklist)) g.checklist = { closed: o.checklist.closed === true, voiced: o.checklist.voiced === true }
  return g
}

function isObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

/** 落地时给走过 v2 首启的人开一份清单；已经有的（含已关的）原样留着 —— 全做完关掉之后永不再出 */
export function armChecklist(g: GuideState): GuideState {
  return g.checklist ? g : { ...g, checklist: { closed: false, voiced: false } }
}

/** 第一次点开清单、小E 说过那句了；没有清单的人不凭空长出来 */
export function voiceChecklist(g: GuideState): GuideState {
  return g.checklist ? { ...g, checklist: { ...g.checklist, voiced: true } } : g
}

/** 全做完：入口退场，之后不再出 */
export function closeChecklist(g: GuideState): GuideState {
  return g.checklist ? { ...g, checklist: { ...g.checklist, closed: true } } : g
}

export function bumpLaunch(g: GuideState): GuideState {
  return { ...g, launches: g.launches + 1 }
}

export function bumpStarterSent(g: GuideState): GuideState {
  return { ...g, starterSent: g.starterSent + 1 }
}

/** 只给 flow==='done'、在起步项目里、空对话、starterSent < 5 的；launches === 0（落地那次启动）→ 番茄钟 ＋ 排版两句；launches ≥ 1（第二次启动起）→ 每天早上 ＋ 在手机上用 */
export function starterChips(o: { inStarter: boolean; flowDone: boolean; empty: boolean; g: GuideState }): StarterChip[] {
  if (!o.inStarter || !o.flowDone || !o.empty || o.g.starterSent >= STARTER_SENT_MAX) return []
  if (o.g.launches === 0) return [{ k: 'fill', key: 'chat.starter.pomodoro' }, { k: 'fill', key: 'chat.starter.typeset' }]
  return [{ k: 'fill', key: 'chat.starter.everyMorning' }, { k: 'phone', key: 'chat.starter.phone' }]
}
