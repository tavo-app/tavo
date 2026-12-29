// 执行清单的展示形态与清单页签的纯判断（P2 Task 14，spec 7.9，范围裁决 7 / 8）。PlanCard 仍是唯一持有清单状态的组件（读 / 终止 / 重试 / 错误都不搬家），
// 页签只是它的另一种出口；默认（没有侧面板）一字不变。不 import React / store：node --test 直接加载（planSide.test.ts）。
// 「侧面板出现」= 接着 ≥1 个有用户面板、已启用、非 system 的插件（pluginDock.ts 的 sidePanelPresent；插件页签全关都算），这时浮卡 / 芯片都不显示。
export type PlanPresentation = 'float' | 'chip' | 'side' | 'none'
export function planPresentation(o: { docked: boolean; sidePanel: boolean; hasPlan: boolean }): PlanPresentation {
  if (!o.hasPlan) return 'none'
  if (o.sidePanel) return 'side'
  return o.docked ? 'float' : 'chip'
}

/** PlanCard 发布给宿主的摘要：done / total / tone 复用 planChipModel（与分屏芯片同一口径），busy = 对话的 displayView.busy */
export interface PlanSummary { planId: string; version?:number; done: number; total: number; tone: 'run' | 'hot' | 'ok'; busy: boolean }

/** 页签上的转圈：沿用芯片脉冲点的判据（AI 在跑且清单在进行中；受阻 / 全完成不转） */
export function planTabSpinning(s: PlanSummary | null): boolean { return !!s && s.busy && s.tone === 'run' }

/** 两份摘要内容相同（宿主据此跳过 setState：PlanCard 每次重读都会发布一次，别让宿主跟着白渲染） */
export function samePlanSummary(a: PlanSummary | null, b: PlanSummary | null): boolean {
  if (!a || !b) return a === b
  return a.planId === b.planId && a.version === b.version && a.done === b.done && a.total === b.total && a.tone === b.tone && a.busy === b.busy
}

/** 宿主眼里的清单状态：unknown = 首读还没回（重启后 planCardRead 是异步 IPC）；active = 收到摘要；none = PlanCard 明确读到「没有活动清单」 */
export type PlanState = 'unknown' | 'active' | 'none'

/** 单页切换：清单确实没了（none）时停在「清单」分段的回「聊天」——否则清单再出现时分段又指向它，对话栏被藏起来（Ruling 10） */
export function segAfterPlanGone(seg: string, planState: PlanState): string {
  return planState === 'none' && seg === 'plan' ? 'chat' : seg
}

/** 面板里改了清单（撤回完成 / 归档 / 旧的验收）后要让 PlanCard 重读：主进程只把这几个方法广播给「其它」面板。
 *  单页标签的清单页签（PluginDockHost 的 onPlanRpc）与详情弹窗（AgentChatView，Task 8 修补轮 M-5）共用这一份 */
export const PLAN_WRITE_RPC = /^panel\/(update|archive|accept)$/

/** 新清单出现且当前不在清单页签才闪；prev 为 undefined（还没读过）不闪 */
export function planFlashDecision(prevPlanId: string | null | undefined, nextPlanId: string | null, activeTab: string | undefined): boolean {
  return prevPlanId !== undefined && !!nextPlanId && nextPlanId !== prevPlanId && activeTab !== 'plan'
}

/** 清单出错从哪来（终审修补 C3，停放的 T8-c1）：读、终止、重试保存。`raw` 是主进程返回的原始报错——那边一律写中文
 *  （executionPlanCardIpc.ts / executionPlanCardHost.ts / agentChat/executionPlanStop.ts），插件自己的报错也会混进来；
 *  IPC 调用本身被拒（rejection）的原文不进 `raw`（PlanCard 只打日志，0.7.1），显示前再经 planErrorShown 过一道。
 *  `unconfirmed`：终止回的是 stop-unconfirmed（AI 是否停下没确认），不管原文写的什么 */
export type PlanErrorOp = 'read' | 'stop' | 'retry'
export interface PlanError { op: PlanErrorOp; raw: string; unconfirmed?: boolean }
export type PlanErrorKey =
  | 'chat.planCard.err.read' | 'chat.planCard.err.stop' | 'chat.planCard.err.retry'
  | 'chat.planCard.err.changed' | 'chat.planCard.err.managed' | 'chat.planCard.err.busy'
  | 'chat.planCard.err.unconfirmed' | 'chat.planCard.err.noRetry' | 'chat.planCard.err.owner'
// 认得的主进程原文（只认那几句固定的话；改了主进程的句子要回来改这里，planSide.test.ts 钉着）
const KNOWN_PLAN_ERRORS: readonly (readonly [RegExp, PlanErrorKey])[] = [
  [/计划已变化|计划版本已变化|计划状态已经变化/, 'chat.planCard.err.changed'], // i18n-allow: 匹配主进程原文，不显示
  [/已有受管会话/, 'chat.planCard.err.managed'], // i18n-allow: 匹配主进程原文，不显示
  [/会话已开始新一轮|会话已重新运行/, 'chat.planCard.err.busy'], // i18n-allow: 匹配主进程原文，不显示
  [/停止状态未确认/, 'chat.planCard.err.unconfirmed'], // i18n-allow: 匹配主进程原文，不显示
  [/没有可重试的已停止任务/, 'chat.planCard.err.noRetry'], // i18n-allow: 匹配主进程原文，不显示
  [/会话不属于当前窗口|对话节点属于另一个窗口|对话节点与会话不匹配|缺少对话节点归属/, 'chat.planCard.err.owner'] // i18n-allow: 匹配主进程原文，不显示
]
/** 出错行说什么：认得的原因是一句准确的话（不再附原文）；不认得的按来源说一句通用的话，原文另外带回来。
 *  中英两份 `chat.planCard.err.withDetail` 模板都有 {raw}（词典占位符一致）；用不用它按界面语言判：PlanCard 只在中文界面
 *  把原文括在后面作补充，英文界面永远只显示英文那一句，不出现主进程的原始中文 */
export function planErrorMessage(e: PlanError): { key: PlanErrorKey; raw: string | null } {
  if (e.unconfirmed) return { key: 'chat.planCard.err.unconfirmed', raw: null }
  const hit = KNOWN_PLAN_ERRORS.find(([re]) => re.test(e.raw))
  if (hit) return { key: hit[1], raw: null }
  const raw = e.raw.trim()
  return { key: `chat.planCard.err.${e.op}`, raw: raw || null }
}

/** 原文能不能括在中文那句后面（0.7.1，发版前审查界面第 7 条）：只认**我们自己写的中文**——主进程返回的 `error` 字段
 *  （executionPlanCardIpc.ts / executionPlanCardHost.ts / pluginHost 的 requestExecutionPlanCard 那几句）。
 *  不带汉字的（插件 JSON-RPC、JSON 解析这类开发者报错）和 IPC 包装出来的原文（「Error invoking remote method …」，
 *  里面可能夹着中文）一律不上界面：15a「失败提示写什么」——日志不给用户；原文由 PlanCard 打进 console.error */
export function ownPlanErrorText(raw: string): boolean {
  return /[㐀-鿿]/.test(raw) && !/remote method|\n\s*at\s/.test(raw) // i18n-allow: 只判原文里有没有汉字，不显示
}

/** 出错行实际显示什么：planErrorMessage 的分类不变，只是认不出的原文不是我们自己写的中文时不再带回来；
 *  中文后面冒号接的一截纯英文（插件把 JSON 解析等底层报错拼在后面，真机见过「读取执行计划失败（未覆盖原文件）：Expected
 *  double-quoted property name in JSON at position 12 …」）也剪掉，只留我们自己那句 */
export function planErrorShown(e: PlanError): { key: PlanErrorKey; raw: string | null } {
  const m = planErrorMessage(e)
  if (!m.raw || !ownPlanErrorText(m.raw)) return { key: m.key, raw: null }
  const own = m.raw.replace(/\s*[：:][^㐀-鿿]*$/, '').trim() // i18n-allow: 只判有没有汉字，不显示
  return { key: m.key, raw: own || null }
}
