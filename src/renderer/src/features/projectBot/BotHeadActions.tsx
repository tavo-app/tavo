// Bot 对话右上角的「历史」「新建」：和普通对话同一对胶囊（ac-head-pill / ChatNewMenu）。
import {useT} from '../../i18n'
import {useStore} from '../../store'
import {ClockIcon,UsersIcon} from '../../ui/Icons'
import {ChatNewMenu} from '../agentChat/ChatNewMenu'
import {showBotEntry} from './entry'
export function BotHeadActions({projectId,botId,name,frameId,disabled,onNewSame}:{
  projectId:string;botId:string;name:string;frameId?:string;disabled:boolean
  /** 和这个 Bot 另开一段 */
  onNewSame:()=>void
}):JSX.Element{
  const t=useT()
  return <span className="pbot-head-pills">
    <button type="button" className="ui-btn ui-btn--sm ac-head-pill" data-testid="bot-chat-history" disabled={disabled} aria-label={t('teamUi.bot.browseHistory')}
      onClick={()=>showBotEntry({projectId,botId,frameId})}><ClockIcon size={12} aria-hidden="true"/>{t('chat.view.historyBtn')}</button>
    <ChatNewMenu frameId={frameId} ownerProjectId={projectId} withBot onNewChat={()=>{
      const s=useStore.getState()
      if(frameId)void s.addAgentNode(frameId,{manualRoleChoice:true});else void s.openAgentPane({projectId,manualRoleChoice:true})
    }} lead={{label:t('botComposer.newWith',{name}),testId:'chat-new-same-bot',leadingIcon:<UsersIcon size={14}/>,onClick:onNewSame}}/>
  </span>
}
