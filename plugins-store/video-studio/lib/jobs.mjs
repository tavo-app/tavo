// 渲染任务队列。面板领取后每 2 秒心跳；超过 LEASE_MS 没心跳 = 面板关了或卡死。
// 成片任务先停在 awaiting-user，只有你在面板点「导出成片」（panel/grant）才进入队列。
// 2026-10-06 时序补强：
//  · 领任务按**项目目录**：面板停在视频项目 A，AI 渲染的是 B，B 也能被这个面板领走（原先只领当前看着的那个，B 永远排队）；
//  · 面板丢了不判失败：重新排队，下一个面板（或宿主自动重开的面板）接着领；丢满 WARN_REQUEUE 次只换一句提醒；
//  · 任务表经 persist 落盘、restore 读回：插件进程重启后排队 / 等确认的还在，跑到一半的重新排队。
export const LEASE_MS = 8000
export const NO_PANEL_MS = 6000
/** 丢面板这么多次后，给 AI 的说明改成提醒（任务仍然排队，不判失败） */
export const WARN_REQUEUE = 3
const KEEP_ENDED = 20

export function createJobs(now = () => Date.now(), { persist } = {}) {
  const jobs = new Map()
  let seq = 0
  // 看片（kind:'still'）是一次性的小任务：不落盘（插件重启后 AI 再要一次即可），也不和渲染任务互相挡
  const save = (cwd) => {
    if (!persist || !cwd) return
    const mine = [...jobs.values()].filter((j) => j.cwd === cwd && j.kind !== 'still')
    const live = mine.filter((j) => ['queued', 'running', 'awaiting-user'].includes(j.status))
    const ended = mine.filter((j) => !live.includes(j)).slice(-KEEP_ENDED)
    persist(cwd, [...live, ...ended].map(({ id, projectId, cwd: c, quality, rev, range, status, progress, createdAt, queuedAt, confirmedAt, endedAt, requeued, error, message, result }) => ({ id, projectId, cwd: c, quality, rev, ...(range ? { range } : {}), status, progress, createdAt, queuedAt, confirmedAt, endedAt, requeued, error, message, result })))
  }

  function refresh(j) {
    const t = now()
    if (j.status === 'running' && t - j.lease > LEASE_MS) {
      j.status = 'queued'; j.progress = 0; j.claimedAt = undefined; j.lease = undefined; j.queuedAt = t; j.requeued = (j.requeued ?? 0) + 1
      j.message = j.requeued >= WARN_REQUEUE
        ? `渲染已经中断 ${j.requeued} 次（视频面板在渲染中被关掉或卡住），任务仍在排队：请告诉用户保持视频面板打开；若面板一渲染就卡住，可先导出草稿或缩短片长`
        : '渲染中视频面板关闭或卡住了，任务已重新排队：面板重新打开后会接着渲染'
      save(j.cwd)
    }
    return j
  }
  const view = (j) => {
    refresh(j)
    const out = { jobId: j.id, projectId: j.projectId, quality: j.quality, status: j.status, progress: j.progress, ...(j.kind === 'still' ? { kind: 'still', times: j.times, marks: !!j.marks } : {}), ...(j.range ? { range: j.range } : {}) }
    if (j.status === 'queued' && !j.claimedAt && now() - j.queuedAt > NO_PANEL_MS) { out.waiting = 'no-panel'; out.message = '没有打开的视频面板来执行渲染：请调用 video_open 打开面板（任务会保留，面板打开后自动开始）' }
    else if (j.status === 'queued' && j.requeued) out.message = j.message
    if (j.requeued) out.requeued = j.requeued
    if (j.status === 'awaiting-user') out.message = '等你在视频面板里点「导出成片」确认'
    if (j.error) { out.error = j.error; out.message = j.message }
    if (j.result) out.result = j.result
    return out
  }

  return {
    create({ projectId, cwd, quality, rev, kind, times, marks, range }) {
      const still = kind === 'still'
      for (const j of jobs.values()) if (j.projectId === projectId && j.cwd === cwd && (j.kind === 'still') === still && ['queued', 'running', 'awaiting-user'].includes(refresh(j).status)) return { existing: view(j) }
      let id
      do id = `${still ? 'still' : 'job'}${++seq}-${Math.floor(now() % 1e6).toString(36)}`; while (jobs.has(id))   // 重启后 seq 从头数，别撞上读回来的旧任务
      const j = { id, projectId, cwd, quality, rev, status: quality === 'final' ? 'awaiting-user' : 'queued', progress: 0, createdAt: now(), queuedAt: now(), ...(still ? { kind: 'still', times, marks: !!marks } : {}), ...(range ? { range } : {}) }
      jobs.set(id, j); save(cwd)
      return { job: view(j) }
    },
    confirm(jobId) {
      const j = jobs.get(jobId); if (!j) return null
      if (j.status !== 'awaiting-user') return view(j)
      j.status = 'queued'; j.queuedAt = now(); j.confirmedAt = now(); save(j.cwd)
      return view(j)
    },
    /** 面板领任务：只领本项目目录（cwd）里的；projectId 给了就先领它的，没有再领目录里别的视频项目的（最早排队的先） */
    claim(arg = {}) {
      const { cwd, projectId } = typeof arg === 'string' ? { projectId: arg } : arg ?? {}
      const queued = [...jobs.values()].map(refresh).filter((j) => j.status === 'queued' && (cwd === undefined || j.cwd === cwd))
        .sort((a, b) => (b.kind === 'still') - (a.kind === 'still') || (b.projectId === projectId) - (a.projectId === projectId) || a.queuedAt - b.queuedAt)   // 看片先领：几秒就完，AI 在等
      for (const j of queued) {
        if ([...jobs.values()].some((x) => x !== j && x.projectId === j.projectId && x.cwd === j.cwd && x.status === 'running')) continue
        j.status = 'running'; j.claimedAt = now(); j.lease = now(); save(j.cwd)
        return { ...view(j), cwd: j.cwd, rev: j.rev }
      }
      return null
    },
    heartbeat(jobId, progress) {
      const j = jobs.get(jobId); if (!j) return { error: 'no-job' }
      refresh(j)
      if (j.status !== 'running') return { error: 'not-running', status: j.status }
      j.lease = now(); if (typeof progress === 'number') j.progress = Math.max(0, Math.min(1, progress))
      return { ok: true }
    },
    finish(jobId, result) {
      const j = jobs.get(jobId); if (!j) return { error: 'no-job' }
      refresh(j)
      if (j.status !== 'running') return { error: 'not-running', status: j.status }
      j.status = 'done'; j.progress = 1; j.result = result; j.endedAt = now(); j.message = undefined; save(j.cwd)
      return { ok: true }
    },
    fail(jobId, message) {
      const j = jobs.get(jobId); if (!j) return { error: 'no-job' }
      if (['done', 'failed', 'cancelled'].includes(j.status)) return { ok: true }
      j.status = 'failed'; j.error = 'render-failed'; j.message = String(message).slice(0, 300); j.endedAt = now(); save(j.cwd)
      return { ok: true }
    },
    cancel(jobId) {
      const j = jobs.get(jobId); if (!j) return null
      if (['queued', 'running', 'awaiting-user'].includes(j.status)) { j.status = 'cancelled'; j.endedAt = now(); save(j.cwd) }
      return view(j)
    },
    /** 插件进程新起来、第一次见到这个项目目录时，把落盘的任务读回来；跑到一半的（进程没了，面板也领不回）重新排队 */
    restore(cwd, list) {
      let changed = false
      for (const r of Array.isArray(list) ? list : []) {
        if (!r || typeof r.id !== 'string' || r.cwd !== cwd || jobs.has(r.id)) continue
        const j = { ...r }
        if (j.status === 'running') { j.status = 'queued'; j.progress = 0; j.queuedAt = now(); j.requeued = (j.requeued ?? 0) + 1; j.message = '插件重启过，任务已重新排队'; changed = true }
        if (j.status === 'queued') j.queuedAt = now()   // 从恢复这一刻重新计「没有面板」
        jobs.set(j.id, j)
      }
      if (changed) save(cwd)
    },
    status(jobId) { const j = jobs.get(jobId); return j ? view(j) : null },
    forProject(projectId, cwd) { return [...jobs.values()].filter((j) => j.projectId === projectId && (cwd === undefined || j.cwd === cwd)).map(view) },
    owns(jobId, cwd) { const j = jobs.get(jobId); return !!j && j.cwd === cwd }
  }
}
