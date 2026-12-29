import { useState } from 'react'
import { useT } from '../../i18n'
import { useStore } from '../../store'
import type { MenuPoint } from '../../ui/CanvasContextMenu'
import { MessageIcon, PlusIcon, UsersIcon } from '../../ui/Icons'
import { Menu, useMenuTrigger } from '../../ui/Menu'
import { frameBotProject } from '../projectBot/collaborationRoute'
import { showBotEntry } from '../projectBot/entry'

/** 菜单宽（.canvas-ctxmenu 的 min-width）：右边缘对齐按钮用，条目都是短词、撑不宽 */
const MENU_W = 168

export function ChatNewMenu({ frameId, ownerProjectId, withBot, onNewChat, lead }: {
  /** 分屏里的 Bot 对话不在画布上，没有 Frame：Bot 建到 ownerProjectId 里 */
  frameId?: string
  ownerProjectId: string | null
  /** 只有画布视图有 Frame 落点，才给 Bot 这一项 */
  withBot: boolean
  onNewChat: () => void
  /** 排在最前的一项：和当前这个 Bot 另开一段 */
  lead?: { label: string; testId: string; leadingIcon: JSX.Element; onClick: () => void }
}): JSX.Element {
  const t = useT()
  const [at, setAt] = useState<MenuPoint | null>(null)
  const trigger = useMenuTrigger(!!at)
  const projectId = useStore((s) => frameId ? frameBotProject(s.canvas.frames, s.projects, frameId, ownerProjectId) : ownerProjectId)
  return <>
    <button {...trigger.props} ref={trigger.ref} type="button" className="ui-btn ui-btn--sm ac-head-pill" data-testid="chat-new"
      aria-label={t('chat.new.aria')}
      onClick={(e) => {
        if (trigger.intent(e) === 'close') { setAt(null); return }
        const el = e.currentTarget
        setAt({ ...trigger.pointOf(el), x: Math.max(8, el.getBoundingClientRect().right - MENU_W) })
      }}>
      <PlusIcon size={12} aria-hidden="true" />{t('chat.new.label')}
    </button>
    {at && <Menu {...at} ariaLabel={t('chat.new.aria')} returnFocusTo={trigger.ref} onClose={() => setAt(null)} items={[
      ...(lead ? [lead] : []),
      { label: t('chat.new.chat'), testId: 'chat-new-chat', leadingIcon: <MessageIcon size={14} />, onClick: onNewChat },
      ...(withBot ? [{
        label: t('chat.new.bot'), testId: 'chat-new-bot', leadingIcon: <UsersIcon size={14} />,
        disabled: !projectId, tip: projectId ? undefined : t('teamUi.bot.needProject'),
        onClick: () => { if (projectId) showBotEntry({ projectId, frameId }) }
      }] : [])
    ]} />}
  </>
}
