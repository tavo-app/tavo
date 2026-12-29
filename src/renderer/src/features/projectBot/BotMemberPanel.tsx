// An explicitly opened workspace leaf. It observes the very same receiver as the inspector;
// it cannot accept arbitrary prompts, start a CLI or grant a retry when restored.
import {useContext,useMemo} from 'react'
import type {BotMemberConversation} from '../../../../shared/botMemberConversation'
import type {PlanRole} from '../../../../shared/botCoordinatorPlan'
import {useT} from '../../i18n'
import {useStore} from '../../store'
import {ChevronLeftIcon,ChevronRightIcon} from '../../ui/Icons'
import {PaneHiddenContext} from '../workspace/paneVisibility'
import {useRoleCardOf} from '../team/useRoleCardOf'
import {RoleLabel,planRoleName} from './BotInquiryCard'
import {conversationPane,type BotMemberPane} from './orderPane'
import {useBotMember} from './useBotMember'
import {returnExcerpt} from './botPlanDisclosure'
import {botEngineName} from './botEngineName'
import {BotReading} from './BotReading'

type From=NonNullable<BotMemberConversation['from']>
export function MemberThread({member:m,name,onFrom,full=false}:{member:BotMemberConversation;name:(r:PlanRole)=>string;onFrom:(r:From)=>void;full?:boolean}){
 const t=useT(),text=m.text??m.partial
 const excerpt=!text?'':full?text:m.state==='returned'?returnExcerpt(text):Array.from(text).slice(0,176).join('')+(Array.from(text).length>176?'…':'')
 return <div className="pbot-member-thread" aria-label={t('settings.pane.kind.botMember')}>
   <div className="pbot-member-message"><strong>{t('teamUi.bot.member.assignment')}</strong><p dir="auto">{m.packet.instruction}</p>
     <details className="pbot-plan-fold"><summary>{t('botWorkflow.inputs',{n:m.inputs?.memory.length??0,m:m.inputs?.upstreams?.length??(m.from?1:0)})}</summary>
       <dl>{m.packet.projectContext&&<><dt>{t('botWorkflow.projectBackground')}</dt><dd dir="auto">{m.packet.projectContext}</dd></>}<dt>{t('botWorkflow.goal')}</dt><dd dir="auto">{m.packet.task}</dd><dt>{t('botWorkflow.criteria')}</dt><dd dir="auto">{m.packet.deliverable}</dd>
       {m.packet.deliveries?.map(d=><div key={d.index}><dt>{d.index+1}. {name(d.role)}</dt><dd data-member-input><BotReading text={d.text} source/></dd></div>)}
       {m.inputs?.upstreams?.map(u=><div key={u.run}><dt>{t('botWorkflow.pinned')} · {u.index+1}. {name(u.role)}</dt><dd><code>{u.digest.slice(0,16)}</code></dd></div>)}
       {m.inputs?.upstream&&<><dt>{t('botWorkflow.pinned')}</dt><dd><code>{m.inputs.upstream.digest.slice(0,16)}</code></dd></>}
       {m.inputs?.memory.map(x=><div key={x.id}><dt>{t('botWorkflow.memorySource')}</dt><dd><code>{x.source.deliveryId} · {x.version.slice(0,12)}</code></dd></div>)}</dl></details>
     {m.inputs?.upstreams?.map(u=><button type="button" key={u.run} className="ui-btn ui-btn--sm ui-btn--ghost" data-member-from={u.run}
       onClick={()=>onFrom({id:u.run,role:u.role})}>{t('teamUi.bot.member.from',{role:`${u.index+1}. `+name(u.role)})}<ChevronRightIcon size={12}/></button>)}
     {m.from&&!m.inputs?.upstreams?.length&&<button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-member-from={m.from.id}
       onClick={()=>onFrom(m.from!)}>{t('teamUi.bot.member.from',{role:name(m.from.role)})}<ChevronRightIcon size={12}/></button>}
   </div>
   <div className="pbot-member-message">{text?<BotReading text={excerpt} label={t('teamUi.bot.member.reply',{role:name(m.role)})} source={full}/>:
     <><strong>{t('teamUi.bot.member.reply',{role:name(m.role)})}</strong><p role="status">{t(m.live?(m.submitted?'teamUi.bot.member.wait':'teamUi.bot.tl.state.claiming'):'teamUi.bot.member.noReply')}</p></>}
   </div>
 </div>
}
export function BotMemberPanel({pane,frameId}:{pane:BotMemberPane;frameId?:string}){
 const t=useT(),cards=useRoleCardOf(false),hidden=useContext(PaneHiddenContext)
 const {projectId,botId,conversationId,source,rev,run}=pane
 const k=useMemo(()=>({projectId,botId,conversationId}),[projectId,botId,conversationId])
 const m=useBotMember(k,source,rev,hidden?undefined:run,'pane')
 if(!m||m==='unavailable'||m.id!==run||m.role!==pane.role)return <div className="pane-placeholder" role="status">{t(m===undefined?'teamUi.bot.loading':'teamUi.bot.disclosure.unavailable')}</div>
 const name=(r:PlanRole)=>planRoleName(t,r,cards(r))
 const open=(r:From)=>useStore.getState().showBotPane({...pane,run:r.id,role:r.role},t('teamUi.bot.member.tab',{role:name(r.role)}),frameId)
 const parent=conversationPane(k)!
 return <section className="pbot-member-pane" aria-label={t('settings.pane.kind.botMember')} data-member-pane={m.id}>
   <header><RoleLabel t={t} role={m.role} card={cards(m.role)}/><span role="status">{t(`teamUi.bot.tl.state.${m.state==='running'&&!m.submitted?'claiming':m.state}`)}</span>
     <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-member-parent onClick={()=>useStore.getState().showBotPane(parent,t('settings.pane.kind.botConversation'),frameId)}>
       <ChevronLeftIcon size={14}/>{t('teamUi.bot.member.parent')}</button></header>
   <MemberThread member={m} name={name} onFrom={open} full/>
   <details className="pbot-plan-fold"><summary>{t('teamUi.bot.disclosure.details')}</summary>
     <div><p dir="auto">{m.packet.task}</p><p>{t('teamUi.bot.plan.output',{result:m.packet.deliverable})}</p>
       {m.packet.delivery&&<blockquote><BotReading text={m.packet.delivery} source/></blockquote>}
       <small>{botEngineName(m.engine)} · {m.model} · <code>{m.id}</code></small></div></details>
 </section>
}
