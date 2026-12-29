import { useEffect, useRef } from 'react'
import { useStore } from '../../store'
import { ringBatch, watchSoundPrefs, isNoticeSilent } from './sound'
import { t as tr } from '../../i18n.ts'
import { focusedTaskId } from './focusedTask'
import { isVoiceRecording } from '../voice/voiceControl'
import { isRestoredId } from '../status/restored'
import { ringKeyOf } from './backgroundNotice'
import { getFocusMode } from '../status/focusMode'
import { statusOf } from '../status/machine'
import { APPROVAL_REMIND_MS, dueApprovalReminders, nextReminderDelay } from '../status/focusModel'

/** 等审批解析落定再决定播哪个音。
 *  attention 是标题 spinner 一停就打的，而「这是审批还是答完了」要再读一次屏幕
 *  （TerminalView 里延后 150ms 解析）。不等的话新通知一律按 done 播，
 *  审批音就永远不会出现。 */
const SETTLE_MS = 250

export function useNoticeSound(): void {
  // 别的窗口改了音量要立刻生效
  useEffect(() => watchSoundPrefs(), [])
  const attentionPtys = useStore((s) => s.attentionPtys)
  const ptyBackground = useStore((s) => s.ptyBackground)
  /** 已经为哪些提醒响过了（键见 ringKeyOf）。不记的话每帧推送都会重播。
   *  键里带「后台运行中」标记的时刻：宽限到期转成普通完成时标记摘掉、键变了，
   *  那条会被当成新的按 done 再响一次；标记不变就不重响。 */
  const rung = useRef(new Set<string>())

  useEffect(() => {
    // 状态账恢复项是启动时塞进来的旧提醒，不响
    const keyed = attentionPtys.filter((id) => !isRestoredId(id)).map((id) => [id, ringKeyOf(id, ptyBackground[id])] as const)
    const live = new Set(keyed.map(([, k]) => k))
    // 提醒消失的要从记录里摘掉，否则同一个终端第二次完成不会再响
    for (const k of [...rung.current]) {
      if (!live.has(k)) rung.current.delete(k)
    }
    const freshKeys = keyed.filter(([, k]) => !rung.current.has(k))
    if (!freshKeys.length) return
    freshKeys.forEach(([, k]) => rung.current.add(k))
    const fresh = freshKeys.map(([id]) => id)

    const t = setTimeout(() => {
      // 一批里只要有一个在等审批，整批就按审批音播——那是更急的那种；
      // 否则有「后台运行中」就播后台音（不是「完成」，见 backgroundNotice.ts）；都没有才是完成。
      // 整批只播一次，是刻意的：三个任务同时完成不该响三声（挑选与小E 语音合并规则见 noticePolicy.ts）。
      //
      // fail / start 两态在 soundSets.ts 里有音符但**没接线**：状态机里没有可靠的「失败」「开始」提醒信号
      // （attentionPtys 只记「说完了/等审批」；失败走对话里的 error 阶段，不进提醒批），不为它发明触发点。
      const st = useStore.getState()
      const focused = focusedTaskId(st, document.hasFocus())
      ringBatch({
        fresh,
        approval: st.ptyApproval,
        background: st.ptyBackground,
        isFocused: (id) => id === focused,
        dictating: isVoiceRecording(),
        quiet: getFocusMode() // 专注模式：整批不响；fresh 已记进 rung，关掉专注后也不会补响
      })
    }, SETTLE_MS)
    return () => clearTimeout(t)
  }, [attentionPtys, ptyBackground])
}

/** 专注模式下待审批没人理：等满 5 分钟响一次审批音，只一次（D4=A，2026-11-24）。
 *  agent 卡在审批上不会自己动，专注把提醒全压住之后，这是唯一的兜底声音。 */
export function useFocusApprovalReminder(focus: boolean): void {
  const attentionPtys = useStore((s) => s.attentionPtys)
  const ptyApproval = useStore((s) => s.ptyApproval)
  const ptyAsking = useStore((s) => s.ptyAsking)
  const since = useRef(new Map<string, number>())
  const reminded = useRef(new Set<string>())
  useEffect(() => {
    if (!focus) { since.current.clear(); reminded.current.clear(); return }
    const st = useStore.getState()
    const raw = { runningPtys: st.runningPtys, attentionPtys, ptyApproval, ptyAsking, ptyTiming: st.ptyTiming }
    const pending = new Set([...attentionPtys, ...Object.keys(ptyAsking ?? {})].filter((id) => !isRestoredId(id) && statusOf(id, raw) === 'approval'))
    const now = Date.now()
    for (const id of pending) if (!since.current.has(id)) since.current.set(id, now)
    for (const id of [...since.current.keys()]) if (!pending.has(id)) { since.current.delete(id); reminded.current.delete(id) }
    let t: ReturnType<typeof setTimeout> | undefined
    const schedule = (): void => {
      const delay = nextReminderDelay({ now: Date.now(), since: since.current, reminded: reminded.current })
      if (delay === null) return
      t = setTimeout(fire, Math.min(delay, APPROVAL_REMIND_MS) + 50)
    }
    const fire = (): void => {
      const due = dueApprovalReminders({ now: Date.now(), focus: getFocusMode(), since: since.current, reminded: reminded.current })
      if (!due.length) return
      due.forEach((id) => reminded.current.add(id))
      schedule() // 后到的待审批各自有自己的 5 分钟：响完这一批要接着排下一批，不然只有最早那条会被提醒
      const s2 = useStore.getState()
      // 用户把提示音整个关了：兜底声音不存在，退回一条系统通知（专注模式下主进程的通知也是静默的，这是唯一还能叫到人的路）
      if (isNoticeSilent()) { try { new Notification(tr('status.focusRemind.title'), { body: tr('status.focusRemind.body', { n: due.length }) }) } catch { /* 没有通知权限就算了 */ } return }
      ringBatch({ fresh: due, approval: Object.fromEntries(due.map((id) => [id, s2.ptyApproval[id] ?? true])), background: s2.ptyBackground, isFocused: () => false, dictating: isVoiceRecording(), quiet: false })
    }
    schedule()
    return () => clearTimeout(t)
  }, [focus, attentionPtys, ptyApproval, ptyAsking])
}
