import type { GanttTask } from '../../shared/types'
import { stripHostMarkers } from '../../shared/assistantMention.ts'
import { BACKGROUND_WAKE_GRACE_MS } from '../../shared/agentChat.ts'

export interface RoundStore {
  push(t: GanttTask): void
  finish(id: string, endAt: number): void
  follow(id: string, text: string): void
  /** 这个会话本次运行里还没收尾的那一条（不管是谁记的） */
  openOf(sessionId: string): string | null
}

export interface RoundPlace { projectId: string; nodeId?: string; label?: string; leafId?: string }

export interface RoundSession {
  id: string
  /** 'team' = 团队成员：不记 */
  owner?: string
  busy: boolean
}

export interface ExternalRounds {
  /** 手机发来一句（含手机答卡、手机启动对话的第一句）。first=true：这一句就是刚起来的会话的第一轮，一定新开 */
  onMessage(s: RoundSession, text: string, now: number, opts?: { first?: boolean }): void
  /** 这一轮结束（含被打断、摆卡暂停）：收尾主进程自己记的那条。
   *  background：这一轮说完了、后台任务还在跑（口径 countsAsOngoing；被打断的不算）→ **先不收尾**，等后台 */
  onTurnDone(sessionId: string, now: number, opts?: { background?: boolean }): void
  /** 新一轮开始（含后台跑完、CLI 自己起的那一轮）：在等后台的那条接着算 */
  onTurnStart(sessionId: string): void
  /** 后台任务清空了、此刻不在轮次里：给 CLI 一段宽限自己续一轮，没续就到点收尾 */
  onBackgroundIdle(sessionId: string): void
  /** 宽限里又有了后台任务：取消宽限，接着等 */
  onBackgroundBusy(sessionId: string): void
}

export function createExternalRounds(deps: {
  store: () => RoundStore | null
  place: (sessionId: string) => RoundPlace | null
  newId: () => string
  /** 宽限计时（测试注入假的）；不给用 setTimeout */
  timers?: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void }
  /** 宽限到点时的时刻（测试注入）；不给用 Date.now */
  now?: () => number
}): ExternalRounds {
  /** 会话 id → 主进程记的、还没收尾的那条。会话没走到 turn.done 就没了时留一个几十字节的条目，
   *  记录本身由 gantt.ts 的 withAbortedFlag 标成中断 —— 不为它另挂清理 */
  const active = new Map<string, string>()
  /** 说完了、在等后台的会话 → 宽限计时器（还没开宽限是 null） */
  const awaitingBg = new Map<string, unknown>()
  const timers = deps.timers ?? {
    set: (fn: () => void, ms: number) => { const h = setTimeout(fn, ms); h.unref?.(); return h },
    clear: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>)
  }
  const now = deps.now ?? Date.now
  const stopWaiting = (sid: string): void => {
    const h = awaitingBg.get(sid)
    if (h != null) timers.clear(h)
    awaitingBg.delete(sid)
  }
  const finish = (sid: string, at: number): void => {
    stopWaiting(sid)
    const id = active.get(sid)
    if (!id) return
    active.delete(sid)
    deps.store()?.finish(id, at)
  }
  return {
    onMessage(s, raw, now, opts) {
      const store = deps.store()
      if (!store || s.owner === 'team') return
      // 记「你说了什么」：答卡的机读标记、协作标记剥掉（同手机 / 电脑气泡上显示的那句）
      const text = stripHostMarkers(raw).trim()
      if (!text) return
      if (s.busy && !opts?.first) {
        const open = active.get(s.id) ?? store.openOf(s.id)
        if (open) store.follow(open, text)
        return
      }
      const where = deps.place(s.id)
      if (!where) return // 不属于任何项目的对话不进甘特（同渲染层）
      // 上一条还挂着（没等到 turn.done 又来一句 / 还在等后台）：先收掉，免得两条都开着
      stopWaiting(s.id)
      const prev = active.get(s.id)
      if (prev) store.finish(prev, now)
      const id = deps.newId()
      store.push({
        id,
        projectId: where.projectId,
        kind: 'agent',
        ptyId: s.id,
        leafId: where.leafId ?? '',
        ...(where.nodeId ? { nodeId: where.nodeId } : {}),
        ...(where.label ? { label: where.label } : {}),
        prompt: text,
        startAt: now,
        endAt: null
      })
      active.set(s.id, id)
    },
    onTurnDone(sessionId, at, opts) {
      if (!active.has(sessionId)) return
      if (opts?.background) {
        if (!awaitingBg.has(sessionId)) awaitingBg.set(sessionId, null)
        return
      }
      finish(sessionId, at)
    },
    onTurnStart(sessionId) {
      // 续上了：同一条接着算，等这一轮说完（turn.done）再看要不要收
      if (awaitingBg.has(sessionId)) stopWaiting(sessionId)
    },
    onBackgroundIdle(sessionId) {
      if (!awaitingBg.has(sessionId)) return
      const old = awaitingBg.get(sessionId)
      if (old != null) timers.clear(old)
      awaitingBg.set(sessionId, timers.set(() => {
        if (awaitingBg.has(sessionId)) finish(sessionId, now())
      }, BACKGROUND_WAKE_GRACE_MS))
    },
    onBackgroundBusy(sessionId) {
      if (!awaitingBg.has(sessionId)) return
      const h = awaitingBg.get(sessionId)
      if (h != null) timers.clear(h)
      awaitingBg.set(sessionId, null)
    }
  }
}
