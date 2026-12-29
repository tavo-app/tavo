// 用量页一行展开后的「最近使用」（2026-12-21）：哪条对话、什么时候、哪个项目、哪个 AI。对话还在画布上就能点过去。
import { useStore } from '../../store'
import { historyMountOf } from '../../store/canvas/historyMount'
import { spaceOfFrame } from '../../../../shared/spaces'
import { agentDisplayName } from '../../../../shared/agentDisplayName'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { useT } from '../../i18n.ts'
import { confirmCanvasLeave } from '../plugins/panelBusyConfirm'
import { showInSplit } from './drawerChatOpen'
import type { SkillWhoData } from '../../../../shared/types'
import type { WhoLine } from './skillWhoModel'

/** 对话还开着就带用户过去。换空间会卸掉这里的插件面板，有报忙的先问（同抽屉对话层） */
function go(key: string): void {
  const s = useStore.getState()
  const m = historyMountOf(s.canvas.frames, s.tabs, key)
  if (!m) return
  if (m.kind === 'pane') { showInSplit(m.leafId); return }
  const focus = (): void => useStore.getState().focusCanvasNode(m.frameId, m.nodeId, { fit: true }) // 自己会先切到它所在的空间
  if (spaceOfFrame(m.frameId, s.canvas.frames, s.projects, s.spaces) === s.canvas.activeSpaceId) focus()
  else confirmCanvasLeave('space', focus)
}

export function SkillWhoList({ lines, chats, timeText }: { lines: WhoLine[]; chats: SkillWhoData['chats']; timeText: (at: number) => string }): JSX.Element {
  const t = useT()
  const projects = useStore((s) => s.projects)
  const frames = useStore((s) => s.canvas.frames)
  const tabs = useStore((s) => s.tabs)
  const projectText = (id: string | null): string => id === null ? t('panels.skill.usage.whoNoProject') : projects.find((p) => p.id === id)?.name ?? t('panels.skill.usage.whoGoneProject')
  return (
    <ul className="sl-who">
      {lines.map((l, i) => {
        const chat = chats[l.sid]
        const mounted = !!chat && !!historyMountOf(frames, tabs, chat.key)
        const title = chat?.title || t('panels.skill.usage.whoOutside', { id: l.sid.slice(0, 8) })
        const body = (
          <>
            <CliBrandIcon cliId={l.cli} size={14} />
            <span className="sl-who-title">{title}</span>
            <span className="sl-who-meta">{[timeText(l.at), projectText(l.projectId), agentDisplayName(l.cli) + (l.sub ? t('panels.skill.usage.whoSub') : '')].join(' · ')}</span>
          </>
        )
        return (
          <li key={l.sid + l.at + i} data-tip={new Date(l.at).toLocaleString()}>
            {mounted
              ? <button className="sl-who-line" aria-label={t('panels.skill.usage.whoGo', { title })} onClick={() => go(chat.key)}>{body}</button>
              : <div className="sl-who-line">{body}</div>}
          </li>
        )
      })}
    </ul>
  )
}
