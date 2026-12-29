// 日程列表的 React 外壳：进甘特图读一次，之后每次写都拿主进程回的全表。规矩（乐观、失败、撤销）都在 planSync.ts。
import { useEffect, useMemo, useRef, useState } from 'react'
import { revivePlan, type GanttPlan } from '../../../../../shared/ganttPlan'
import { useStore } from '../../../store'
import { createPlanSync, type PlanSync } from './planSync'

export interface PlanStore {
  plans: GanttPlan[]
  /** 读失败、或文件是更新版本写的：新建 / 编辑都先关掉，免得以为存上了 */
  broken: boolean
  save: PlanSync['save']
  remove: PlanSync['remove']
}

/** 见 planSync.ts 的 changedElsewhere */
const CHANGED = 'eas:gantt-plans-changed'

/** 上次的列表。切回甘特图时先用它画第一帧，免得先闪一下「没有日程、没有未来」再跳成有 */
let lastKnown: GanttPlan[] = []

export function usePlans(): PlanStore {
  const [plans, setPlans] = useState<GanttPlan[]>(lastKnown)
  const [broken, setBroken] = useState(false)
  const ref = useRef<PlanSync>()
  if (!ref.current) {
    ref.current = createPlanSync({
      ipc: window.api.gantt,
      show: (l) => { lastKnown = l; setPlans(l) },
      broken: setBroken,
      say: (text, actions) => useStore.getState().showSpaceToast({ text, actions }),
      now: () => Date.now(),
      changedElsewhere: () => { window.dispatchEvent(new Event(CHANGED)) }
    }, lastKnown)
  }
  const sync = ref.current
  useEffect(() => {
    sync.load()
    window.addEventListener(CHANGED, sync.load)
    return () => { window.removeEventListener(CHANGED, sync.load); sync.dispose() }
  }, [sync])

  // 开着应用换了系统时区：全天日程的起止跟着重算（甘特图 20 秒刷一次，最多晚这么久）
  const offset = new Date().getTimezoneOffset()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shown = useMemo(() => plans.map(revivePlan), [plans, offset])

  return { plans: shown, broken, save: sync.save, remove: sync.remove }
}
