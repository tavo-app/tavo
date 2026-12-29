// 状态账的渲染层入口：启动时读账→恢复，之后每次状态变化写账。
// **先读后写**：restoreStatusLedger 把账落进 store 并置 ledgerReady 之前，一律不写——
// 否则启动那一刻的空信号会把上次留下的账整个盖掉，这是这个设计最该防的事故。
import { useEffect } from 'react'
import { useStore } from '../../store'
import type { LedgerMarks } from '../../../../shared/statusLedger.ts'
import { marksFromSignals, planRestore, restoreFilter, shouldPut } from './ledger'

/** 上次写出去（或启动时读回并落得下去）的集合；shouldPut 据此去重 */
let lastSent: LedgerMarks | undefined
const DEBOUNCE_MS = 300

/** 启动：读账 → 恢复进 store → 置 ledgerReady。必须在画布与标签都载入之后调（恢复要靠它们找节点）。
 *  **读账失败就不置 ledgerReady**——宁可这一整个会话不写账，也别拿空集合当 lastSent，
 *  否则第一次状态变化就把账整个盖掉（终审 I1：闲置恢复的候选窗口曾经读不到账）。
 *  `viaRecovery`：闲置恢复接管的窗口，主进程里的会话还活着，只恢复 done，别把还活着的说成「已中断」。 */
export async function restoreStatusLedger(viaRecovery = false): Promise<void> {
  let marks: LedgerMarks
  try {
    marks = await window.api.statusLedger.read()
  } catch (e) {
    console.warn('[statusLedger] read failed, ledger stays read-only this session', e)
    return
  }
  const st = useStore.getState()
  const plan = planRestore(restoreFilter(marks, viaRecovery), { tabs: st.tabs, frames: st.canvas.frames, projects: st.projects })
  lastSent = plan.keepMarks
  st.applyRestore(plan)
}

export function useStatusLedger(): void {
  const ready = useStore((s) => s.ledgerReady)
  const runningPtys = useStore((s) => s.runningPtys)
  const attentionPtys = useStore((s) => s.attentionPtys)
  const ptyApproval = useStore((s) => s.ptyApproval)
  const ptyAsking = useStore((s) => s.ptyAsking)
  const ptyBackground = useStore((s) => s.ptyBackground)
  const restoredInfo = useStore((s) => s.restoredInfo)
  const tabs = useStore((s) => s.tabs)
  const frames = useStore((s) => s.canvas.frames)
  const projects = useStore((s) => s.projects)

  useEffect(() => {
    if (!ready) return
    const timer = setTimeout(() => {
      const st = useStore.getState()
      const next = marksFromSignals(
        { runningPtys, attentionPtys, ptyApproval, ptyTiming: st.ptyTiming, ptyAsking, ptyBackground },
        { tabs, frames, projects },
        restoredInfo,
        lastSent,
        Date.now()
      )
      if (!shouldPut(true, next, lastSent)) return
      lastSent = next
      void window.api.statusLedger.put(next).catch((e: unknown) => console.warn('[statusLedger] put failed', e))
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [ready, runningPtys, attentionPtys, ptyApproval, ptyAsking, ptyBackground, restoredInfo, tabs, frames, projects])
}
