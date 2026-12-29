// 甘特图日程的落盘（userData/ganttPlans.json），**唯一写入者是主进程**。不引 electron，node --test 直接测。
// 和 gantt.json 分开：日程不受 7 天保留期、不受「清空」影响（理由见 shared/ganttPlan.ts）。
//
// 四条底线，都是「别把用户亲手写的东西弄丢」：
//  · 原子写（临时文件 + fsync + rename，同 schedule/store.ts）；写失败原文件不动。
//  · 整份读不懂 → 改名留底再从空开始；夹着坏条目 → 第一次写之前复制一份留底，再丢坏条目。
//  · **读失败（权限、句柄不足……任何不是「文件不存在」的错）一律抛**，不当成空表 ——
//    当成空表的话，下一次保存就会拿「只有新这一条」的表把好好的原文件盖掉。
//  · 更新版本的应用写的文件（version 更大）只读不写、也不改名：这一版不认识的字段，写回去就没了。
// 这里**不碰时区**：全天日程的日期由界面算好带来（shared/ganttPlan.ts 的 days）。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PLAN_FILE_VERSION, PLAN_LIMITS, clipped, sanitizePlan, type GanttPlan, type PlanList, type PlanWriteResult } from '../../shared/ganttPlan.ts'

interface Loaded {
  plans: GanttPlan[]
  /** 写回去会丢东西（有读不懂的条目 / 会被裁掉的内容）：下一次写之前先留底 */
  dirty: boolean
  dropped: number
  newer: boolean
  recovered?: string
}

export interface GanttPlanStore {
  list(): PlanList
  /** 新建或覆盖同 id。restore = 撤销删除：保留传进来的 createdAt */
  save(plan: unknown, now: number, opts?: { restore?: boolean }): PlanWriteResult
  remove(id: string): PlanWriteResult
}

export function createGanttPlanStore(fileOf: () => string): GanttPlanStore {
  const badName = (file: string): string => `${file}.bad-${Date.now()}`
  const EMPTY: Loaded = { plans: [], dirty: false, dropped: 0, newer: false }

  function load(): Loaded {
    const file = fileOf()
    let text: string
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return EMPTY
      throw e
    }
    let list: unknown
    let version: unknown
    try {
      const raw = JSON.parse(text.replace(/^\ufeff/, '')) as unknown // 有的编辑器存出来带 BOM
      list = Array.isArray(raw) ? raw : (raw as { plans?: unknown } | null)?.plans
      version = (raw as { version?: unknown } | null)?.version
    } catch {
      list = undefined
    }
    // 版本先看、形状后看：更新版本可能连形状都换了，那不叫「读不懂」，不许改名
    const newer = typeof version === 'number' && version > PLAN_FILE_VERSION
    if (!Array.isArray(list)) {
      if (newer) return { ...EMPTY, newer }
      const bad = badName(file)
      fs.renameSync(file, bad)
      console.error('[ganttPlans] 文件读不懂，已改名留底', bad)
      return { ...EMPTY, recovered: path.basename(bad) }
    }
    const plans: GanttPlan[] = []
    const seen = new Set<string>()
    let dirty = false
    for (const item of list) {
      const p = sanitizePlan(item)
      if (!p || seen.has(p.id)) { dirty = true; continue }
      if (clipped(item)) dirty = true
      seen.add(p.id)
      plans.push(p)
    }
    return { plans, dirty, dropped: list.length - plans.length, newer }
  }

  function write(plans: GanttPlan[], dirty: boolean): void {
    const file = fileOf()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    if (dirty) fs.copyFileSync(file, badName(file))
    const temp = `${file}.tmp-${crypto.randomUUID()}`
    let fd: number | undefined
    try {
      fd = fs.openSync(temp, 'wx', 0o600)
      fs.writeFileSync(fd, JSON.stringify({ version: PLAN_FILE_VERSION, plans }, null, 2))
      fs.fsyncSync(fd)
      fs.closeSync(fd)
      fd = undefined
      fs.renameSync(temp, file)
    } finally {
      if (fd !== undefined) fs.closeSync(fd)
      try { fs.unlinkSync(temp) } catch { /* 已经 rename 走了，或根本没建出来 */ }
    }
  }

  return {
    list: () => {
      const { plans, dropped, newer, recovered } = load()
      return { plans, ...(recovered ? { recovered } : {}), ...(dropped ? { dropped } : {}), ...(newer ? { newer } : {}) }
    },

    save(raw, now, opts) {
      const plan = sanitizePlan(raw)
      if (!plan) return { ok: false, reason: 'invalid' }
      try {
        const { plans, dirty, newer, recovered } = load()
        if (newer) return { ok: false, reason: 'newer' }
        const at = plans.findIndex((p) => p.id === plan.id)
        if (at < 0 && plans.length >= PLAN_LIMITS.count) return { ok: false, reason: 'full' }
        const createdAt = at >= 0 ? plans[at].createdAt : opts?.restore && plan.createdAt > 0 ? plan.createdAt : now
        const next: GanttPlan = { ...plan, createdAt, updatedAt: now }
        const out = at >= 0 ? plans.map((p, i) => (i === at ? next : p)) : [...plans, next]
        write(out, dirty)
        return { ok: true, plans: out, ...(recovered ? { recovered } : {}) }
      } catch (e) {
        console.error('[ganttPlans] 写盘失败', e)
        return { ok: false, reason: 'io' }
      }
    },

    remove(id) {
      try {
        const { plans, dirty, newer, recovered } = load()
        if (newer) return { ok: false, reason: 'newer' }
        const out = plans.filter((p) => p.id !== id)
        if (out.length !== plans.length) write(out, dirty)
        return { ok: true, plans: out, ...(recovered ? { recovered } : {}) }
      } catch (e) {
        console.error('[ganttPlans] 写盘失败', e)
        return { ok: false, reason: 'io' }
      }
    }
  }
}
