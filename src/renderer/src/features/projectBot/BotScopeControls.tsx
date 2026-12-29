import {useId,useLayoutEffect,useRef,type RefObject} from 'react'
import type {BotDirectTarget} from '../../../../shared/botTextScope'
import type {BotIdentity} from '../../../../shared/projectBot'
import type {useBotTextScope} from './useBotTextScope'
import {useT} from '../../i18n'
import {useRoleCardOf} from '../team/useRoleCardOf'
import {GearIcon,CloseIcon,ChevronDownIcon} from '../../ui/Icons'
import {ComposerPopover} from '../agentChat/ComposerPopover'
import {BotScopeForm} from './BotScopeForm'
import {RoleLabel,planRoleName} from './BotInquiryCard'
import {BotPortrait} from './BotPortrait'
import {botEngineName} from './botEngineName'
import {directIssue} from './conversationDrafts'
import {effortLabel} from '../agentChat/effortLabel'
import {HelpTip} from '../../ui/HelpTip'
import {Tag} from '../../ui/Tag'

type Props={compact?:boolean;visible?:boolean;settingsAnchor?:RefObject<HTMLButtonElement>;projectId:string;bot:BotIdentity;settings:ReturnType<typeof useBotTextScope>;recipient?:BotDirectTarget;disablePick:boolean;onPick:(r?:BotDirectTarget)=>void}
export function BotScopeControls({projectId,bot,settings:m,recipient,disablePick,onPick,compact=false,visible=true,settingsAnchor}:Props){
 const t=useT(),id=useId(),cards=useRoleCardOf(false),pickButton=useRef<HTMLButtonElement>(null),settingsButton=useRef<HTMLButtonElement>(null)
 const box=useRef<HTMLDivElement>(null),heading=useRef<HTMLHeadingElement>(null),pickFirst=useRef<HTMLButtonElement>(null)
 const {view:v,section}=m,issue=directIssue(v,recipient),engine=botEngineName(bot.coordinatorCliId),name=recipient?planRoleName(t,recipient.role,cards(recipient.role)):bot.name
 function close(){
  m.close();if(visible)(section==='settings'?(settingsAnchor??settingsButton):pickButton).current?.focus({preventScroll:true})
 }
 useLayoutEffect(()=>{if(!compact&&section==='settings')heading.current?.focus({preventScroll:true});else if(!compact&&section==='people')pickFirst.current?.focus({preventScroll:true})},[section,compact])
 const botFace=<BotPortrait projectId={projectId} bot={bot}/>
 // What one named message costs, whether it can go out and why not: prose, so it waits behind the "?" (15a).
 // Only the state that needs the user stays in sight, as a short tag. Still checking is not such a state.
 const blocked=!issue||issue==='checking'&&!m.notice?null:t(issue==='checking'?'teamUi.bot.scope.readError':`teamUi.bot.scope.why.${issue}`)
 const terms=[v&&t('teamUi.bot.recipient.terms',{engine,model:v.model+(v.effort?' · '+effortLabel(t,v.effort,[]):'')}),
  blocked??t(issue?'teamUi.bot.scope.load':'teamUi.bot.recipient.covered'),blocked&&t('teamUi.bot.recipient.hint')].filter(Boolean).join('\n')
 const people=<section id={id+'-people'} className="pbot-people" role="group" aria-label={t('teamUi.bot.recipient.pick')}>
    <button ref={pickFirst} type="button" className="pbot-address-chip" aria-pressed={!recipient} data-bot-pick-recipient="bot" disabled={disablePick}
      onClick={()=>{onPick();close()}}>{botFace}<b dir="auto">{bot.name}</b></button>
    {v?.available.map(role=><button key={role} type="button" data-bot-pick-recipient={role} className="pbot-address-chip" disabled={disablePick||!v.pin}
      aria-pressed={recipient?.role===role} onClick={()=>{if(!v.pin)return;onPick({role,pin:v.pin});close()}}><RoleLabel t={t} role={role} card={cards(role)}/></button>)}
    {!v&&<small role="status">{t(m.notice?'teamUi.bot.scope.readError':'teamUi.bot.scope.load')}</small>}
    {m.notice==='error'&&<button type="button" className="ui-btn ui-btn--sm" onClick={m.reload}>{t('teamUi.bot.scope.recheck')}</button>}
    {v&&!v.available.length&&<small>{t('teamUi.bot.scope.noRoles')}</small>}
  </section>
 const settings=<section className="pbot-scope-form" id={id+'-settings'} data-bot-scope-settings aria-labelledby={compact?undefined:id+'-title'} aria-label={compact?t('teamUi.bot.scope.title'):undefined}>
    {!compact&&<header><h3 ref={heading} tabIndex={-1} id={id+'-title'}>{t('teamUi.bot.scope.title')}</h3>
     <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-scope-close aria-label={t('teamUi.bot.scope.close')} onClick={close}><CloseIcon size={14}/></button></header>}
    {v&&<BotScopeForm key={JSON.stringify([v.revision,v.pin])} t={t} view={v} engine={engine} cardFor={cards} saving={m.saving} save={draft=>void m.save(draft)}/>}
    {m.notice&&<p role={m.notice==='error'||m.notice==='saveError'?'alert':'status'}>{t(m.notice==='error'?'teamUi.bot.scope.readError':`teamUi.bot.scope.${m.notice}`)}</p>}
    {!v&&(m.notice?<button type="button" className="ui-btn ui-btn--sm" onClick={m.reload}>{t('teamUi.bot.scope.recheck')}</button>:<p role="status">{t('teamUi.bot.scope.load')}</p>)}
  </section>
 return <div className={"pbot-address"+(compact?" pbot-address--compact":"")} ref={box} onKeyDown={e=>{if(e.key==='Escape'&&section&&!e.nativeEvent.isComposing){e.stopPropagation();close()}}}>
  <div className="pbot-address-bar">
   {!compact&&<small>{t('teamUi.bot.recipient.to')}</small>}
   <button ref={pickButton} type="button" className="pbot-address-chip" data-bot-recipient={recipient?.role??'bot'} aria-expanded={section==='people'} aria-controls={id+'-people'}
    disabled={disablePick} aria-label={t('teamUi.bot.recipient.pick')+' · '+name} onClick={()=>m.toggle('people')}>
    {recipient?<RoleLabel t={t} role={recipient.role} card={cards(recipient.role)}/>:<>{botFace}<b dir="auto">{name}</b></>}<ChevronDownIcon size={12}/></button>
   {recipient&&<><small>{t('teamUi.bot.recipient.once')}</small><button type="button" disabled={disablePick} data-bot-clear-recipient className="ui-btn ui-btn--sm ui-btn--ghost"
    aria-label={t('teamUi.bot.recipient.clear')} title={t('teamUi.bot.recipient.clear')} onClick={()=>{onPick();m.close();pickButton.current?.focus()}}><CloseIcon size={12}/></button>
    <span className="pbot-address-state" data-bot-recipient-terms={issue??'covered'}>
     <span role="status">{blocked&&<Tag tier="attention" tone="warn" glyph="clockAlert" label={t('teamUi.bot.recipient.blocked')} data-tip={blocked} data-tip-prose=""/>}</span>
     <HelpTip text={terms} label={name}/></span></>}
   {!compact&&<button type="button" ref={settingsButton} className="ui-btn ui-btn--sm ui-btn--ghost pbot-scope-open" data-bot-scope-open
     aria-expanded={section==='settings'} aria-controls={id+'-settings'} onClick={()=>m.toggle('settings')}><GearIcon size={14}/>{t('teamUi.bot.scope.open')}</button>}
  </div>
  {compact?<><ComposerPopover open={visible&&section==='people'} anchor={pickButton} onClose={close} title={t('teamUi.bot.recipient.pick')}>{people}</ComposerPopover>
    <ComposerPopover open={visible&&section==='settings'} anchor={settingsAnchor??settingsButton} onClose={close} title={t('teamUi.bot.scope.title')}>{settings}</ComposerPopover></>:
    <>{section==='people'&&people}{section==='settings'&&settings}</>}
 </div>
}
