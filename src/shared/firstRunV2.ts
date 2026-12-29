// 首启 v2 流程纯函数：步骤、能否继续、续上哪一步、自动选唯一 agent、任务文案。
// 纯函数、无依赖（shared 层不引渲染层）；渲染层的引导组件与 store 共用。
//
// 规矩：不替用户选 —— 只有恰好一家已就绪时才自动用它（v2AutoAgent）。

/** plan = 要不要加入改进计划（带设备编号的统计，2026-12-23）：最后一步，由两颗一样大的按钮作答，没有「继续」 */
export type V2Step = 'view' | 'perm' | 'connect' | 'task' | 'plan'
export type V2View = 'split' | 'canvas'

export type V2State = {
  view?: V2View
  permConfirmed: boolean
  task?: 1 | 2 | 3
  /** 用户自己写的任务（可为空串） */
  own: string
  agent?: string
  /** 已就绪的 CLI id 列表 */
  ready: string[]
}

/** 走不走 v2：只有全新安装（从没选过 = 没有合法版本号，且偏好文件没坏）。
 *  老用户、偏好坏了重选（来源 damaged）、选项集合升版本重弹，仍走旧的权限屏（计划「我替你定的」1）。
 *  版本号判法与 shared/firstRunChoice.ts 的 isVersion 同口径（非负整数）。 */
export function v2Eligible(prefs: { firstRunChoiceVersion?: unknown; firstRunChoiceSource?: unknown }): boolean {
  const v = prefs.firstRunChoiceVersion
  const chosenBefore = typeof v === 'number' && Number.isInteger(v) && v >= 0
  return !chosenBefore && prefs.firstRunChoiceSource !== 'damaged'
}

/** 就绪 0 家时多一步「连 AI」；askPlan = 匿名统计开着、还没问过改进计划 */
export function v2Steps(readyCount: number, askPlan = false): V2Step[] {
  return ['view', 'perm', ...(readyCount === 0 ? ['connect' as const] : []), 'task', ...(askPlan ? ['plan' as const] : [])]
}

export function v2CanNext(step: V2Step, s: V2State): boolean {
  switch (step) {
    case 'view':
      return s.view !== undefined
    case 'perm':
      return s.permConfirmed
    case 'connect':
      return s.ready.length > 0
    case 'task':
      return Boolean((s.task || s.own.trim()) && s.agent)
    case 'plan':
      return false
  }
}

/** 恰 1 家就绪才直接用它；其余不替用户选 */
export function v2AutoAgent(ready: string[]): string | undefined {
  return ready.length === 1 ? ready[0] : undefined
}

/** 自写任务优先，否则取词典键 settings.guide.task.<view>.<n> */
export function v2TaskText(view: V2View, task: 1 | 2 | 3 | undefined, own: string, tr: (key: string) => string): string {
  const mine = own.trim()
  if (mine) return mine
  return tr(`settings.guide.task.${view}.${task}`)
}

/** 重进时续在哪一步：未确认 → view；done → none；started → 没就绪 connect，否则 task */
export function v2ResumeStep(flow: 'started' | 'done' | undefined, readyCount: number): V2Step | 'none' {
  if (flow === 'done') return 'none'
  if (flow === 'started') return readyCount === 0 ? 'connect' : 'task'
  return 'view'
}

/** 「上手」清单的一项（首启 v2 任务 7）。run = 正在跑（「等它交回」那一项转圈） */
export type ChecklistItem = { k: 'view' | 'connect' | 'task' | 'wait' | 'more'; done: boolean; run?: boolean }

/** 「上手」清单有哪几项，顺序同 demo 的 todoItems()，最多 4 项：
 *  选好方式（恒已完成）→ 没 AI 时「连上一个 AI」→ 派出第一件事 → 等它交回 → 有 AI 时「再开一个」。
 *  sent = 首句已发；running / finished = 起步对话那个叶子的运行状态（与侧栏行状态点同源）；more = 起步项目里对话 ≥ 2 */
export function checklistItems(s: { view: V2View; hasAI: boolean; sent: boolean; running: boolean; finished: boolean; more: boolean }): ChecklistItem[] {
  const it: ChecklistItem[] = [{ k: 'view', done: true }]
  if (!s.hasAI) it.push({ k: 'connect', done: false })
  it.push({ k: 'task', done: s.sent })
  it.push(s.running && !s.finished ? { k: 'wait', done: false, run: true } : { k: 'wait', done: s.finished })
  if (s.hasAI) it.push({ k: 'more', done: s.more })
  return it.slice(0, 4)
}

/** 点「继续」但没满足时晃哪一块：任务步已选任务没选 agent → agent，其余 → options */
export function nudgeTarget(step: V2Step, s: V2State): 'agent' | 'options' {
  if (step === 'task' && (s.task || s.own.trim()) && !s.agent) return 'agent'
  return 'options'
}
