// 日程的读写、失败、撤销。零 React、零 DOM（依赖全注入），planSync.test.ts 直接测；usePlans.ts 只是套一层 React。
//
// · 写是乐观的：先改界面再落盘 —— 拖完松手要立刻停在新位置，等一趟 IPC 会先弹回去再跳过去。
// · 只认最后一次的回执：先发的晚到，不许盖掉后一次的结果。
// · 失败 = 重读一遍把界面还原，并说人话。写了一半的东西不能就这么没了：要么界面把它摆回去（putBack），要么给「重试」。
// · 撤销只还原那次改过的字段（revertChange）；键盘连按、连着删，各合并成一次撤销。
// · 提示条只有一格，后一条会盖掉前一条：刚删过东西的话后一条上带「找回刚删的」；「文件坏了、已留底」和成功的提示合成一条。
// · 全天日程的时区只在渲染进程算：读进来 revivePlan、写出去 withDays（理由见 shared/ganttPlan.ts 的 days）。
import { PLAN_LIMITS, revivePlan, withDays, type GanttPlan, type PlanList, type PlanWriteResult } from '../../../../../shared/ganttPlan.ts'
import { t } from '../../../i18n.ts'
import { revertChange } from './planModel.ts'

/** 多久以内的连续操作合并成一次撤销。和提示条停留的时间一样（SpaceToast 6 秒） */
export const MERGE_MS = 6000

export interface PlanIpc {
  planList: () => Promise<PlanList>
  planSave: (plan: GanttPlan, restore?: boolean) => Promise<PlanWriteResult>
  planRemove: (id: string) => Promise<PlanWriteResult>
}

export interface Action {
  label: string
  run: () => void
}

export interface PlanSyncDeps {
  ipc: PlanIpc
  show: (plans: GanttPlan[]) => void
  /** 读失败、或文件是更新版本写的：新建 / 编辑都先关掉，免得以为存上了 */
  broken: (b: boolean) => void
  say: (text: string, actions: Action[]) => void
  now: () => number
  /** 撤销 / 重试按下时界面可能已经卸载又重新挂上了：写完让活着的那份自己重读 */
  changedElsewhere: () => void
}

export interface SaveOpts {
  toast?: string
  /** 撤销回到哪：改 → 那时的样子；null → 这是新建，撤销 = 删掉；不给 → 不带撤销 */
  before?: GanttPlan | null
  /** 同一个 key 的连续几次合并成一次撤销（键盘连按） */
  merge?: string
  /** 没存上时先问一声：界面真把写的内容摆回去了就回 true，那就不必再给「重试」 */
  putBack?: () => boolean
  /** 按了「撤销」 */
  undone?: () => void
}

export interface RemoveOpts {
  /** 收到这一批（含之前几秒内连着删的） */
  toast: (batch: GanttPlan[]) => string
  undone?: () => void
}

export interface PlanSync {
  load: () => void
  /** 存上了没有 */
  save: (plan: GanttPlan, opts?: SaveOpts) => Promise<boolean>
  remove: (plan: GanttPlan, opts: RemoveOpts) => Promise<boolean>
  dispose: () => void
}

type Settled = { ok: boolean; recovered?: string }
interface PutOpts {
  retry?: () => void
  putBack?: () => boolean
}

/** 「有几条读不懂」「更新版本写的」一次启动只说一遍，不要每次进甘特图都说 */
const said = new Set<string>()

export function createPlanSync(d: PlanSyncDeps, initial: GanttPlan[]): PlanSync {
  let plans = initial
  let seq = 0
  let alive = true
  let merging: { key: string; before: GanttPlan; at: number } | null = null
  let deleting: { batch: GanttPlan[]; at: number; undone?: () => void } | null = null

  const set = (l: GanttPlan[]): void => { plans = l; d.show(l) }
  const once = (text: string): void => { if (!said.has(text)) { said.add(text); d.say(text, []) } }

  /** back = 写失败之后的重读：读也失败就退回写之前的样子、不出声 ——「没存上［重试］」还摆在那儿，盖掉就没了 */
  const read = (back?: GanttPlan[]): void => {
    const mine = ++seq
    const ours = (): boolean => alive && mine === seq
    d.ipc.planList().then(
      (l) => {
        if (!ours()) return
        set(l.plans.map(revivePlan))
        d.broken(l.newer === true)
        if (l.recovered) d.say(t('gantt.plan.err.recovered', { file: l.recovered }), [])
        else if (back) return
        else if (l.newer) once(t('gantt.plan.err.newer'))
        else if (l.dropped) once(t('gantt.plan.err.dropped', { n: l.dropped }))
      },
      () => {
        if (!ours()) return
        if (back) { set(back); return }
        set([])
        d.broken(true)
        d.say(t('gantt.plan.err.load'), [])
      }
    )
  }

  const settle = async (call: Promise<PlanWriteResult>, mine: number, prev: GanttPlan[], o: PutOpts): Promise<Settled> => {
    let r: PlanWriteResult
    try { r = await call } catch { r = { ok: false, reason: 'io' } }
    if (!r.ok) {
      const text = r.reason === 'full' ? t('gantt.plan.err.full', { n: PLAN_LIMITS.count }) : t(`gantt.plan.err.${r.reason}`)
      const back = o.putBack?.() === true
      // 只有写盘失败值得重试；到上限、内容不合法、文件来自更新版本，再试一次还是一样
      const retry = !back && o.retry && r.reason === 'io' ? [{ label: t('gantt.plan.retry'), run: o.retry }] : []
      d.say(text, [...retry, ...lastDeleted()])
      if (alive) read(prev)
      return { ok: false }
    }
    if (!alive) d.changedElsewhere()
    else {
      d.broken(false)
      if (mine === seq) set(r.plans.map(revivePlan))
    }
    return { ok: true, recovered: r.recovered }
  }
  const put = (raw: GanttPlan, restore: boolean, o: PutOpts): Promise<Settled> => {
    const p = withDays(raw)
    const mine = ++seq
    const prev = plans
    set(plans.some((x) => x.id === p.id) ? plans.map((x) => (x.id === p.id ? p : x)) : [...plans, p])
    return settle(d.ipc.planSave(p, restore), mine, prev, o)
  }
  const drop = (id: string, o: PutOpts): Promise<Settled> => {
    const mine = ++seq
    const prev = plans
    set(plans.filter((x) => x.id !== id))
    return settle(d.ipc.planRemove(id), mine, prev, o)
  }
  /** 写成了。写的时候发现文件坏了就只说这个（撤销挂在同一条上），不然会被成功的提示盖掉 */
  const tell = (r: Settled, text?: string, actions: Action[] = []): void => {
    const shown = r.recovered ? t('gantt.plan.err.recovered', { file: r.recovered }) : text
    if (r.ok && shown) d.say(shown, actions)
  }

  /** 删掉的放回来。哪条没写上，「重试」就从哪条接着来 */
  const bringBack = (batch: GanttPlan[], undone?: () => void): void => {
    deleting = null
    undone?.()
    void (async () => {
      for (let i = 0; i < batch.length; i++) {
        const r = await put(batch[i], true, { retry: () => bringBack(batch.slice(i), undone) })
        tell(r)
        if (!r.ok) return
      }
    })()
  }
  /** 刚删过东西、它的「撤销」要被后一条提示盖掉了：后一条上带一个找回 */
  const lastDeleted = (): Action[] => {
    const x = deleting
    if (!x || !x.batch.length || d.now() - x.at >= MERGE_MS) return []
    return [{ label: t('gantt.plan.restoreDeleted'), run: () => bringBack(x.batch, x.undone) }]
  }

  /** 撤销一次新建 */
  const takeBack = async (id: string): Promise<void> => { tell(await drop(id, { retry: () => { void takeBack(id) } })) }
  /** 撤销一次改动。以盘上现在的样子为准：这条可能又被改过，也可能已经删了（删了就不许变回来） */
  const undoChange = async (before: GanttPlan, after: GanttPlan): Promise<void> => {
    const retry = (): void => { void undoChange(before, after) }
    let l: PlanList
    try { l = await d.ipc.planList() } catch { d.say(t('gantt.plan.err.io'), [{ label: t('gantt.plan.retry'), run: retry }]); return }
    const current = l.plans.find((x) => x.id === after.id)
    if (current) tell(await put(revertChange(revivePlan(current), before, after), true, { retry }))
    else if (l.recovered) {
      d.say(t('gantt.plan.err.recovered', { file: l.recovered }), [])
      if (alive) read()
      else d.changedElsewhere()
    }
  }

  const save: PlanSync['save'] = async (plan, opts = {}) => {
    let before = opts.before
    if (opts.merge && before) {
      const now = d.now()
      if (merging && merging.key === opts.merge && now - merging.at < MERGE_MS) before = merging.before
      merging = { key: opts.merge, before, at: now }
    } else merging = null
    const from = before
    const r = await put(plan, false, { retry: () => { void save(plan, opts) }, putBack: opts.putBack })
    const undo: Action[] = from === undefined ? [] : [{
      label: t('gantt.plan.undo'),
      run: () => { merging = null; opts.undone?.(); void (from === null ? takeBack(plan.id) : undoChange(from, plan)) }
    }]
    tell(r, opts.toast, [...undo, ...lastDeleted()])
    return r.ok
  }

  const remove: PlanSync['remove'] = async (plan, opts) => {
    const now = d.now()
    merging = null
    const mine = deleting && now - deleting.at < MERGE_MS ? deleting : { batch: [] as GanttPlan[], at: now }
    mine.at = now
    mine.undone = opts.undone
    deleting = mine
    const r = await drop(plan.id, { retry: () => { void remove(plan, opts) } })
    if (!r.ok) return false
    mine.batch = [...mine.batch, plan] // 删成了才算进「一起撤销」
    const { batch, undone } = mine
    tell(r, opts.toast(batch), [{ label: t('gantt.plan.undo'), run: () => bringBack(batch, undone) }])
    return true
  }

  return {
    load: () => { alive = true; read() }, // 挂载都从这里进来：同一个实例卸载后又挂上（StrictMode、热更新）不许从此读不出来
    save,
    remove,
    dispose: () => { alive = false }
  }
}
