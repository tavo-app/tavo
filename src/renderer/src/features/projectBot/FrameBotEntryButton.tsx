import { StartChoiceContents } from '../canvas/ProjectStartCard'
import { useT } from '../../i18n'
import { useStore } from '../../store'
import { UsersIcon } from '../../ui/Icons'
import { frameBotProject } from './collaborationRoute'
import { showBotEntry } from './entry'

type Props = {
  frameId: string
  placement: 'canvas' | 'canvas-empty'
  ownerProjectId?: string | null
  asChoice?: boolean
  disabled?: boolean
}

/** Frame toolbar and empty project share this guarded picker; ordinary chat reaches it through agentChat/ChatNewMenu. */
export function FrameBotEntryButton({ frameId, placement, ownerProjectId, asChoice, disabled }: Props): JSX.Element {
  const t = useT()
  const projectId = useStore(s => frameBotProject(s.canvas.frames, s.projects, frameId, ownerProjectId))
  const label = t('teamUi.bot.newBot')
  const iconOnly = placement === 'canvas'
  return <button type="button" data-bot-entry={placement} aria-haspopup="dialog" aria-label={label}
    className={asChoice ? 'project-start-choice' : iconOnly ? 'cframe-btn ui-btn ui-btn--icon ui-btn--sm' : 'cframe-start-term'}
    disabled={!projectId || disabled} data-tip={!projectId ? t('teamUi.bot.needProject') : iconOnly ? label : asChoice ? t('teamUi.bot.start.botHelp') : undefined}
    onMouseDown={e => e.stopPropagation()}
    onClick={() => { if (projectId) showBotEntry({ projectId, frameId, ...(asChoice ? {createIfEmpty:true} : {}) }) }}>
    {asChoice ? <StartChoiceContents bot/> : <UsersIcon size={iconOnly ? 14 : 12} aria-hidden="true" />}
    {!iconOnly && !asChoice && label}
  </button>
}
