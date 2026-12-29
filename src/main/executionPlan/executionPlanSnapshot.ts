import fs from 'node:fs'
import path from 'node:path'
import { guardDir, guardPath } from '../fileAccess/fsGuard.ts'
import { projectRootOf } from '../../shared/roleWorktree.ts'
import type { ChatEvent } from '../../shared/agentChat.ts'

type Summary = Extract<ChatEvent, { k: 'plan.progress' }>['plan']
const MAX_BYTES = 4 * 1024 * 1024
const STATUSES = new Set(['pending', 'in_progress', 'blocked', 'reported_done'])
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

interface OwnerPlan extends Summary { title: string }

/** Read-only rehydration of the newest active plan of ONE conversation (ownerKey). The plugin remains the only writer and schema authority. */
function ownerActivePlan(cwd: string, ownerKey: string): OwnerPlan | null {
  if (typeof ownerKey !== 'string' || !ownerKey) return null // 归属取不到就不补发：宁缺勿错
  try {
    const root = guardDir(projectRootOf(cwd))
    if (!root.ok) return null
    const target = guardPath(path.join(root.path, '.eas', 'execution-plans.json'))
    if (!target.ok || fs.lstatSync(target.path).isSymbolicLink()) return null
    if (fs.statSync(target.path).size > MAX_BYTES) return null
    const db: unknown = JSON.parse(fs.readFileSync(target.path, 'utf8'))
    if (!record(db) || db.schema !== 1 || !Number.isSafeInteger(db.version) || !Array.isArray(db.plans) || db.plans.length > 5000) return null
    const plans = db.plans.filter((plan: unknown) => {
      if (!record(plan) || plan.status !== 'active' || plan.ownerKey !== ownerKey || typeof plan.planId !== 'string' || !plan.planId || typeof plan.updatedAt !== 'string' || !Array.isArray(plan.steps) || plan.steps.length < 2 || plan.steps.length > 100) return false
      return plan.steps.every((step: unknown) => record(step) && typeof step.title === 'string' && typeof step.stepId === 'string' && STATUSES.has(String(step.status)) && typeof step.accepted === 'boolean')
    }) as { planId: string; title?: unknown; steps: { title: string; status: string }[] }[]
    // 与 store.mjs cardForOwner 同一条规则：同对话里「最后插入的」active 清单（卡片 / 进度环取的那份），不按 updatedAt 排
    const plan = plans.at(-1)
    if (!plan) return null
    const done = plan.steps.filter(step => step.status === 'reported_done').length
    // 与进度环（renderer planChip.ts 的 planChipModel）同一条规则：受阻 > 进行中 > 第一个没做完的；改一处要同改另一处，planResumeText 测试钉着
    const current = plan.steps.find(step => step.status === 'blocked') ?? plan.steps.find(step => step.status === 'in_progress') ?? plan.steps.find(step => step.status !== 'reported_done') ?? plan.steps.at(-1)
    return { planId: plan.planId, title: typeof plan.title === 'string' ? plan.title : '', done, total: plan.steps.length, currentTitle: current?.title ?? '', version: Date.parse((plan as unknown as { updatedAt: string }).updatedAt) } // 与 store.mjs 的 planVersion 同一口径：这份清单自己的版本（updatedAt 毫秒），不是整库的 db.version
  } catch {
    // A missing, read-only, malformed or replaced project must not be modified.
    return null
  }
}

export function latestExecutionPlan(cwd: string, ownerKey: string): Summary | null {
  const plan = ownerActivePlan(cwd, ownerKey)
  if (!plan) return null
  const { title: _title, ...summary } = plan
  return summary
}

/** 续接提示正文：本对话有未做完的 active 清单才返回，全部完成 / 没有则 null。 */
export function planResumeText(cwd: string, ownerKey: string): string | null {
  const plan = ownerActivePlan(cwd, ownerKey)
  if (!plan || plan.done >= plan.total) return null
  // 标题是模型 / 用户写的自由文本：折叠换行（不能伪造出另一行 `[宿主…]`）、去方括号、各截 160 字
  const flat = (v: string): string => v.replace(/\s+/g, ' ').replace(/[\[\]]/g, '').trim().slice(0, 160)
  return `[宿主执行清单提醒] 本对话还有一份未完成的清单（planId=${plan.planId}，「${flat(plan.title)}」，已完成 ${plan.done}/${plan.total}，当前步骤：${flat(plan.currentTitle)}）。若这条消息是在继续它，用 plan_get / step_update 续上；若已不做了，用 plan_archive 收掉（step_update / plan_archive 的 expectedVersion 取 plan_get 返回的 version）；不要重复 plan_create。` // i18n-allow: 发给 AI 的提示词
}
