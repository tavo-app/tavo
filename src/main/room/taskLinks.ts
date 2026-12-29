// 「去验收」打开链接：主进程自己从本机的任务数据里取 URL，**不信渲染层传来的地址**（D89：shell:openExternal 连 http 也放行，不能走它）。
// 只有任务里真有的 https 链接才可能被打开；打开前再校验一次（https、无口令、无敏感查询键、≤300），看不到的内容（说明对第三方为 null、被房主撤回）一律 not-found。
import { stripMarkersDeep, validTaskLink, type Task, type TaskRef } from '../../shared/roomTasks.ts'

export interface LinkWhere { from: 'delivery' | 'brief'; index: number }
export type LinkResolve = { ok: true; url: string } | { ok: false; error: 'not-found' | 'bad-link' }

export function resolveTaskLink(task: Task | undefined, where: LinkWhere): LinkResolve {
  if (!task) return { ok: false, error: 'not-found' }
  let refs: readonly TaskRef[] = []
  if (where.from === 'delivery') refs = task.delivery && !task.delivery.redacted ? task.delivery.refs : []
  else refs = task.brief !== null && !task.briefRedacted ? task.refs : []
  const r = refs[where.index]
  if (!r || r.kind !== 'link') return { ok: false, error: 'not-found' }
  // 纵深防御：账本里即使混进了协作标记也不打开
  return validTaskLink(r.url) && stripMarkersDeep(r.url) === r.url ? { ok: true, url: r.url } : { ok: false, error: 'bad-link' }
}
