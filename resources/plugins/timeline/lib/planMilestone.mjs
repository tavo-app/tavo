// 执行清单里程碑 → 时间线记录（2026-10-14）。宿主在清单工具回执后推 agent.plan.milestone：
// 立项（用清单标题）· 完成 50% · 完成 90% · 完成。每个点一条记录，taskKey = plan:<planId>:<点>，同一点重复到达只更新、不重复计数。
// 只有「完成」点带依据（清单 N/N 步已报告完成），状态记 verified；用户逐步验收（accepted）过的记 accepted。其余点是进度，记 pending。
const MILESTONES = new Set(['start', 'p50', 'p90', 'done'])
const LABEL = {
  zh: { start: '立项', p50: '完成 50%', p90: '完成 90%', done: '完成', author: '执行清单' },
  en: { start: 'Kickoff', p50: '50% done', p90: '90% done', done: 'Completed', author: 'Execution plan' }
}
const int = (v) => Number.isInteger(v) && v >= 0 && v <= 1000
export function recordFromMilestone(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) throw Error('里程碑事件无效')
  const { planId, planTitle, milestone, done, total, date } = event
  if (typeof planId !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,79}$/u.test(planId)) throw Error('清单标识无效')
  if (!MILESTONES.has(milestone)) throw Error('里程碑类型无效')
  if (!int(done) || !int(total) || total < 1 || done > total) throw Error('完成度无效')
  if (typeof planTitle !== 'string' || !planTitle.trim()) throw Error('清单标题无效')
  const L = LABEL[event.lang === 'en' ? 'en' : 'zh']
  const title = `${L[milestone]} · ${planTitle.trim()}`.slice(0, 160)
  const zh = L === LABEL.zh
  const summary = (zh
    ? `执行清单「${planTitle.trim()}」：${milestone === 'start' ? `已立项，共 ${total} 步。` : `已完成 ${done}/${total} 步。`}`
    : `Execution plan "${planTitle.trim()}": ${milestone === 'start' ? `kicked off, ${total} steps.` : `${done}/${total} steps done.`}`).slice(0, 4000)
  const finished = milestone === 'done'
  const status = finished ? (event.allAccepted === true ? 'accepted' : 'verified') : 'pending'
  return {
    taskKey: `plan:${planId}:${milestone}`,
    title,
    summary,
    date,
    status,
    evidence: finished ? [zh ? `执行清单 ${done}/${total} 步已报告完成` : `Execution plan: ${done}/${total} steps reported done`] : [],
    author: L.author
  }
}
