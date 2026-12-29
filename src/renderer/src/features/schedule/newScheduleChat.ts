// 「添加定时任务」：开一段 AI 对话，cwd 是任务文件夹根（里面的 AGENTS.md / CLAUDE.md 写了「建任务要调 schedule_create」）。
// 对话放进当前看得见的第一个 Frame（和别的对话节点一样可拖可关）；输入框预填一句开头，不自动发送。
import { useStore } from '../../store'
import { t as tr } from '../../i18n.ts'
import { visibleFrameIdsOf } from '../spaces/useSpaceView'

export async function newScheduleChat(): Promise<'ok' | 'noFrame'> {
  const s = useStore.getState()
  const visible = visibleFrameIdsOf(s)
  const frame = s.canvas.frames.find((f) => visible.has(f.id))
  if (!frame) return 'noFrame'
  const root = await window.api.schedule.prepareRoot()
  if (s.viewMode !== 'canvas') s.setViewMode('canvas')
  const id = await useStore.getState().addAgentNode(frame.id, { cwd: root, draft: tr('schedule.newDraft') })
  return id ? 'ok' : 'noFrame'
}
