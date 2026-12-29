// 项目 Bot 看到的派工工具说明。工具是同一套（mcp/workbench-tools.json），只是有些话对它不成立，照读会把它带偏：
//   · 「只在多 agent 开关打开时可用」：那个开关不管它，每次都弹的确认卡就是它的闸
//   · 「带 wait 挂 8 分钟」：成员交付会自己送到它手里，挂着的时候用户反而没法跟它说话
//   · template：code 模板靠「交活后自动叫人」接力，Bot 派的不自动接力（下一步由它安排），照用只会起来一个人
//   · isolation / needs / frame_id：宿主替它定（写文件的一律独立工作树、落在自己的项目），写了也没用
// 放行哪几个工具不在这里，在 main/agentChat/botSession.ts 的 BOT_TEAM_TOOLS。

import { cleanInline, quoted } from './taskQuote.ts'
import type { TeamTaskState } from './teamProtocol.ts'

type Tool = { name: string; description?: string; inputSchema?: unknown }
type Schema = { properties?: Record<string, unknown>; required?: string[] }

/** 写进工具说明和身份提示词的样例。复核的人用测试工程师的卡，id 是 inspector，不是 checker */
export const BOT_SPAWN_EXAMPLE = {
  goal: '导出按钮点了没反应，修好', // i18n-allow: 发给 AI 的原文
  agents: [
    { role: 'builder', role_id: 'builder', task: '找到导出按钮没反应的原因并修好，只改导出相关的代码', accept: '点导出能存下文件；原有测试通过' }, // i18n-allow: 发给 AI 的原文
    { role: 'checker', role_id: 'inspector', task: '独立复核 builder 的改动', accept: '逐条对照上面两条，说清过没过、凭什么', after: ['builder'] } // i18n-allow: 发给 AI 的原文
  ]
}

/** 成员一轮说完了却没交付：先提醒他本人。Bot 派完就不查了（交付会自己送到），他不出声就永远停在这里 */
export const SILENT_NUDGE =
  '你这一轮说完了，但还没有交付，上级收不到你的结果。做完了就调 team_report（type: deliver）写清改了什么、怎么验证的；' + // i18n-allow: 发给 AI 的原文
  '做不下去就发 fail 写明原因；要上级拿主意就发 ask。' // i18n-allow: 发给 AI 的原文

/** 停下来的这一位不要了怎么办。派他的也可能是往下派了人的成员 —— 成员用不了 team_dissolve */
const dropHim = (byBot: boolean): string =>
  byBot ? '不要了就用 team_dissolve（role 写它的名字）只停这一位。' : '不要了就别等它，在你自己的交付里写明这部分没做成。' // i18n-allow: 发给 AI 的原文

/** 提醒过还是没交：告诉派他的那一位，带上他最后说的话 */
export function silentNote(last: string | undefined, byBot: boolean): string {
  const said = quoted(last, 300)
  return `停下来了，没有交付，宿主提醒过一次还是没交。${said && `最后说的是：${said}。`}要它接着做就用 team_send（action: message）说清还差什么；${dropHim(byBot)}` // i18n-allow: 发给 AI 的原文
}

/** 干到一半断了（引擎报错、进程没了），自动恢复也没接上：原来的对话还在，派他的那一位叫一声就能接着做 */
export function cutNote(why: string | undefined, byBot: boolean): string {
  const said = quoted(why, 300)
  return `干到一半断了，没有交付，也没能自动接上。${said && `引擎报的是：${said}。`}做过的都还在，它记得做到哪：要它接着做就用 team_send（action: message）叫它一声；` + // i18n-allow: 发给 AI 的原文
    `报的是额度、登录这类事，叫醒也没用，先告诉用户。${dropHim(byBot)}` // i18n-allow: 发给 AI 的原文
}

/** 换了会话以后要跟 Bot 交代的一个人。文字全部来自主进程内存（main/agentChat/botCrew.ts 的 handoverRows），不从项目里的文件读 */
export interface HandoverMember {
  role: string
  /** 没有 = 还没开工，在等 after 里的人 */
  state?: TeamTaskState
  /** 有话攒着，等它这一轮说完送到 */
  said?: boolean
  /** 早就送到过的那句：交付摘要 / 问的话 / 失败原因 */
  last?: string
  goal?: string
  task?: string
  accept?: string
  after?: string[]
  worktree?: string
  branch?: string
}

const named = (role: string): string => `\`${cleanInline(role.slice(0, 40)).replace(/`/g, '')}\``

function standing(m: HandoverMember, last: string): string {
  if (!m.state) return `在等 ${(m.after ?? []).map(named).join('、')} 验收通过，到时宿主自动起，不用你派` // i18n-allow: 发给 AI 的原文
  if (m.said) {
    const what = m.state === 'delivered' ? '交付了' : m.state === 'waiting' ? '有问题问你' : m.state === 'failed' ? '没做成，原因' : '有话给你' // i18n-allow: 发给 AI 的原文
    return `${what}${m.state === 'failed' ? '' : '，'}这一轮之后送到` // i18n-allow: 发给 AI 的原文
  }
  switch (m.state) {
    case 'delivered': return `交付了，等你验收${last && `，交的是：${last}`}` // i18n-allow: 发给 AI 的原文
    case 'waiting': return `在问你${last && `：${last}`}，用 team_send（action: message）回它` // i18n-allow: 发给 AI 的原文
    case 'escalated': return '退回满次了，在等用户拿主意，你先别动' // i18n-allow: 发给 AI 的原文
    case 'accepted': return `已经验收${last && `，交的是：${last}`}` // i18n-allow: 发给 AI 的原文
    case 'failed': return `没做成${last && `：${last}`}` // i18n-allow: 发给 AI 的原文
    case 'cancelled': return '停掉了' // i18n-allow: 发给 AI 的原文
    default: return '还在干' // i18n-allow: 发给 AI 的原文
  }
}

/** Bot 的会话关过一次（用户改了权限档位、账号……），派出去的人还在：新会话的第一句话后面垫上这一段。
 *  `full` = 它不记得派过什么（另开的对话），连目标、每个人的活、改在哪一起说；同一段对话接回来的，只说各到哪一步 */
export function handoverNote(members: readonly HandoverMember[], full: boolean): string {
  const rows = full ? members : members.filter((m) => m.state !== 'accepted')
  if (!rows.length) return ''
  const goals = [...new Set(rows.map((m) => quoted(m.goal, 200)).filter(Boolean))].join('、')
  return [
    full
      ? `【宿主说明】先前派出去的人还没收尾，从现在起归你管，别重新派。${goals && `目标：${goals}`}` // i18n-allow: 发给 AI 的原文
      : '【宿主说明】你先前派出去的人还没收尾，归你接着管，别重新派：', // i18n-allow: 发给 AI 的原文
    ...rows.map((m) => {
      const task = full ? quoted(m.task, 300) : '', accept = full ? quoted(m.accept, 200) : ''
      const tree = full && m.worktree ? `改动在 \`${m.worktree}\`${m.branch ? `（分支 \`${m.branch}\`）` : ''}。` : '' // i18n-allow: 发给 AI 的原文
      return `· ${named(m.role)} ${standing(m, full ? quoted(m.last, 300) : '')}。${task && `它的活：${task}。`}${accept && `验收标准：${accept}。`}${tree}` // i18n-allow: 发给 AI 的原文
    }),
    '他们交的活、问的话，宿主等你这一轮说完再送来；想知道各到哪一步用 team_status。' // i18n-allow: 发给 AI 的原文
  ].join('\n')
}

const without = (s: unknown, keys: readonly string[]): Schema => {
  const { properties = {}, ...rest } = (s ?? {}) as Schema
  return { ...rest, properties: Object.fromEntries(Object.entries(properties).filter(([k]) => !keys.includes(k))) }
}

function spawnSchema(raw: unknown): Schema {
  const s = without(raw, ['template', 'frame_id'])
  const agents = s.properties?.agents as { items?: unknown } | undefined
  return { ...s, properties: { ...s.properties, agents: { ...agents, items: without(agents?.items, ['isolation', 'needs']) } }, required: ['goal', 'agents'] }
}

const VIEW: Record<string, (t: Tool) => Tool> = {
  team_spawn: (t) => ({
    ...t,
    description:
      '派真正的成员去干活：每人一个独立进程。要写文件的自动给一棵独立工作树和分支，碰不到用户的项目目录。\n' + // i18n-allow: MCP 工具说明
      '调用后会弹确认卡，用户点了开工才真的起 —— 不用先在正文里问，也不用先摆 card_confirm。\n' + // i18n-allow: MCP 工具说明
      '一次派齐，最多 6 个：有先后的写 after，等的人由你验收通过后宿主自动起，不再弹卡。上一批还没收尾时派不了新的。\n' + // i18n-allow: MCP 工具说明
      `例：${JSON.stringify(BOT_SPAWN_EXAMPLE)}`, // i18n-allow: MCP 工具说明
    inputSchema: spawnSchema(t.inputSchema)
  }),
  team_status: (t) => ({
    ...t,
    description: '看你派出去的人各到哪一步、下一步该你做什么。他们交付、提问、做不成时，宿主会把【团队消息】直接送给你，所以派完不用查；用户问进度、或者你记不清派过谁时再调。', // i18n-allow: MCP 工具说明
    inputSchema: { type: 'object', properties: {} }
  }),
  team_dissolve: (t) => ({
    ...t,
    description: '停掉你派出去的人（他们再往下派的也一起），停之前报一次每人留下了什么。用户说不做了、或者要换人重来时用；只想停其中一位就写 role。' + // i18n-allow: MCP 工具说明
      '等这些人验收后才开工的也一并作废。产出和工作树都不会删。', // i18n-allow: MCP 工具说明
    inputSchema: { type: 'object', properties: { role: { type: 'string', description: '只停这一位：派工时给他起的名字。不写就是全部' } } } // i18n-allow: MCP 工具说明
  })
}

export function botToolView<T extends Tool>(tools: readonly T[]): T[] {
  return tools.map((t) => (Object.hasOwn(VIEW, t.name) ? (VIEW[t.name](t) as T) : t))
}
