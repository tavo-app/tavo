import {useMemo,useState,type ReactNode} from 'react'
import {planNeeds,planRunAt,type PlanRecord,type PlanRole} from '../../../../shared/botCoordinatorPlan'
import type {AgentRole} from '../../../../shared/types'
import type {I18nKey} from '../../../../shared/i18n'
import {useT} from '../../i18n'
import {useRoleCardOf} from '../team/useRoleCardOf'
import {roleText} from '../../roleText'
import {RoleFaceFrame} from '../../ui/mascot/RoleFace'
import {roleFaceOf} from '../../ui/mascot/roleFaceOf'
import {GitBranchIcon,ChevronRightIcon,ChevronLeftIcon,StopIcon} from '../../ui/Icons'
import {effortLabel} from '../agentChat/effortLabel'
import {BotInquiryCard,RoleLabel,planRoleName,type InquiryAction} from './BotInquiryCard'
import type {BotMemberConversation} from '../../../../shared/botMemberConversation'
import {MemberThread} from './BotMemberPanel'
import {BotReading} from './BotReading'
import type {MemberRead} from './useBotMember'
import {botEngineName} from './botEngineName'
import {memberIndex,memberPage,compactRoles,authoredDeliveries,finalDelivery,returnExcerpt,type PlanPage,type PlanRow} from './botPlanDisclosure'

type OnOpen=(page:PlanPage,trigger:HTMLButtonElement)=>void
const stateKey=(s:PlanRow['state']):I18nKey=>s==='offered'||s==='superseded'||s==='dismissed'?`teamUi.bot.plan.${s}`:`teamUi.bot.tl.state.${s}`
export function RolePill({row,card,onOpen,expanded}:{expanded?:boolean;row:PlanRow;card:AgentRole|undefined;onOpen?:(el:HTMLButtonElement)=>void}){
 const t=useT(),name=(row.step===undefined?'':`${row.step+1}. `)+(card?roleText(card,'name'):t(`roles.b.${row.role}.name`)),state=t(stateKey(row.state))
 const content=<><span className="pbot-plan-face"><RoleFaceFrame {...roleFaceOf(card)} size={20}/></span><b dir="auto">{name}</b>
   <span className="pbot-chip-state">{row.state==='running'&&<i className="pbot-role-pulse" aria-hidden="true"/>}{state}</span></>
 return onOpen?<button type="button" className="pbot-role-pill" data-timeline-role={row.role} data-state={row.state} data-crew-role={expanded!==undefined?row.role:undefined} aria-expanded={expanded}
   aria-label={t('teamUi.bot.disclosure.role',{role:name,state})} onClick={e=>onOpen(e.currentTarget)}>{content}</button>:
  <span className="pbot-role-pill" data-timeline-role={row.role} data-state={row.state}>{content}</span>
}

// Only a live offer is actionable. Relationship/receipt pages never contain an approval button.
export function BotConversationPlan({plan:p,engine,activeMember,canReview,canEnd=false,locked,onAct,onOpen,onStop,error}:{
 plan:PlanRecord;engine:string;activeMember?:readonly string[];canReview:boolean;canEnd?:boolean;locked:boolean;onAct:(a:InquiryAction,budget?:number)=>void;onOpen:OnOpen;onStop?:()=>void;error?:string|null
}){
 const t=useT(),lookup=useRoleCardOf(false)
 const final=useMemo(()=>finalDelivery(p),[p])
 if((p.phase==='offered'&&canReview)||(p.phase==='paused'&&(canReview||canEnd)))return <BotInquiryCard key={p.rev+':'+p.phase+':'+(p.budget?.spent??p.runs.length)+':'+(p.repairs?.length??0)} t={t} plan={p} engine={engine} cardFor={lookup} canStart={canReview} locked={locked} onAct={onAct} error={error}/>
 return <><article className="pbot-plan-strip" data-chat-plan={p.phase} aria-label={t('teamUi.bot.plan.title')}>
  <ul className="pbot-plan-members" aria-label={t('teamUi.bot.disclosure.members')} aria-live="polite" aria-relevant="text">
   {observedRows(p,activeMember).map((row,i)=><li key={i}><RolePill row={row} card={lookup(row.role)} onOpen={el=>onOpen(memberPage(p,i),el)}/></li>)}
  </ul>
  <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost pbot-plan-link" data-plan-open="overview"
    onClick={e=>onOpen({kind:'overview'},e.currentTarget)}><GitBranchIcon size={14}/>
   {t('teamUi.bot.disclosure.relations')}<ChevronRightIcon size={12}/></button>
  {p.phase==='running'&&onStop&&<button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-plan-running-stop onClick={onStop}><StopIcon size={12}/>{t('teamUi.bot.chat.stop')}</button>}
  {final&&<Fold key={p.rev} marker="reviewed-results" label={t('botWorkflow.reviewedOutputs')}>
   <FinalDeliveryContent result={final} name={role=>planRoleName(t,role,lookup(role))}/>
  </Fold>}
 </article>
 {p.repairVersion===1&&p.phase==='returned'&&<p className="pbot-inquiry-note" data-plan-repair-unresolved role="status">{t('botWorkflow.manualReview')}</p>}
 {authoredDeliveries(p).map(({role,text})=><article key={role} className="pbot-authored" data-bot-direct-reply={p.origin==='direct'?role:undefined} data-bot-role-delivery={role}
   aria-label={t(p.origin==='direct'?'teamUi.bot.inquiry.directReply':'teamUi.bot.inquiry.autoReply',{role:planRoleName(t,role,lookup(role))})}>
   <header><RoleLabel t={t} role={role} card={lookup(role)}/><small>{t(p.origin==='direct'?'teamUi.bot.recipient.once':'teamUi.bot.disclosure.receipt')}</small></header>
   <BotReading text={text} source/>
 </article>)}</>
}

// Mounted only while the native disclosure is open. These are archived replies, not a new Bot turn.
function FinalDeliveryContent({result,name}:{result:NonNullable<ReturnType<typeof finalDelivery>>;name:(role:PlanRole)=>string}){
 const t=useT()
 return <>{result.deliveries.map(d=><section key={d.index} className="pbot-final-item" data-reviewed-step={d.index}>
  <h4 dir="auto">{d.index+1}. {name(d.role)}</h4><BotReading text={d.text} source/>
 </section>)}{result.reviews.map(r=><section key={r.index} className="pbot-final-item pbot-final-review" data-review-conclusion={r.index}>
  <h4 dir="auto">{result.reviews.length>1&&`${r.index+1}. `}{t('botWorkflow.reviewConclusion',{role:name(r.role)})}</h4>
  {result.reviews.length>1&&<small>{t('botWorkflow.reviewedSteps',{steps:r.inputs.map(i=>i+1).join(' · ')})}</small>}
  <BotReading text={r.text} source/>
 </section>)}</>
}

function Fold({label,children,marker}:{label:string;children:ReactNode;marker?:string}){
 const [open,set]=useState(false)
 return <details className="pbot-plan-fold" data-plan-fold-kind={marker} onToggle={e=>set(e.currentTarget.open)}><summary>{label}</summary>{open&&<div>{children}</div>}</details>
}
export const observedRows=(p:PlanRecord,submitted?:readonly string[])=>compactRoles(p).map((r,i):PlanRow=>
 r.state==='running'&&!submitted?.includes(planRunAt(p,i)?.id??'')?{...r,state:'claiming'}:r)
type DetailProps={inline?:boolean;plan:PlanRecord;page:PlanPage;onPage:(p:PlanPage)=>void;member:MemberRead;activeMember?:readonly string[];onDetach:(m:BotMemberConversation)=>void}
export function BotPlanDetails({plan:p,page,onPage,member,activeMember,onDetach,inline}:DetailProps){
 const t=useT(),lookup=useRoleCardOf(false),rows=observedRows(p,activeMember)
 const name=(id:PlanRole)=>{const c=lookup(id);return c?roleText(c,'name'):t(`roles.b.${id}.name`)}
 const roleIndex=page.kind==='role'?memberIndex(p,page):-1
 const chosen=p.workers?.[roleIndex]
 const effective=chosen??p.params
 const pin=!chosen&&p.workers&&new Set(p.workers.map(s=>s.model)).size>1?t('botWorkflow.perRole'):
  (chosen?.model??p.workers?.[0]?.model??p.params.model)+(effective.effort?' · '+effortLabel(t,effective.effort,[]):'')
 const submitted=p.budget?.spent??p.runs.length
 const terms=<div className="pbot-plan-settings" data-plan-terms><b>{t('teamUi.bot.plan.pin',{model:pin})}</b><p>
   {submitted?t(submitted===1?'teamUi.bot.inquiry.oneActual':'teamUi.bot.inquiry.actual',{n:submitted}):t('teamUi.bot.plan.terms',{n:p.body.steps.length})}</p></div>
 const task=<p className="pbot-plan-copy" dir="auto" data-plan-task>{p.body.task}</p>
 if(page.kind==='role'&&roleIndex<0)return <p role="status">{t('teamUi.bot.disclosure.unavailable')}</p>
 if(roleIndex>=0){
  const r=rows[roleIndex],s=p.body.steps[roleIndex],raw=planRunAt(p,roleIndex)?.text
  const id=page.kind==='role'?page.run:undefined
  const actual=id&&member&&member!=='unavailable'&&member.id===id&&member.role===r.role&&planRunAt(p,roleIndex)?.id===id?member:undefined
  return <section className="pbot-plan-page" data-plan-page="role" data-plan-role={r.role} data-member-session={actual?.id}>
   {!inline&&<button type="button" className="ui-btn ui-btn--sm ui-btn--ghost pbot-plan-back" data-plan-back onClick={()=>onPage({kind:'overview'})}><ChevronLeftIcon size={14}/>{t('teamUi.bot.disclosure.back')}</button>}
   <div className="pbot-member-nav">{!inline&&<RolePill row={r} card={lookup(r.role)}/>}
     {actual&&<button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-member-detach onClick={()=>onDetach(actual)}>{t('teamUi.bot.member.open')}<ChevronRightIcon size={12}/></button>}</div>
   {actual?<MemberThread member={actual} name={name} onFrom={from=>onPage({kind:'role',role:from.role,run:from.id})}/>:id&&<small className="pbot-member-note" role="status">{t(member==='unavailable'?'teamUi.bot.disclosure.unavailable':
     member===null&&planRunAt(p,roleIndex)?.state!=='running'?'teamUi.bot.member.legacy':'teamUi.bot.loading')}</small>}
   {r.state==='returned'&&raw&&<div className="pbot-plan-reason" data-plan-reason><h4>{t('teamUi.bot.disclosure.reason')}</h4><p dir="auto">{returnExcerpt(raw)}</p></div>}
   {p.repairVersion===1&&p.repairs?.filter(f=>f.target===roleIndex||f.reviewer===roleIndex).map(f=>
     <Fold key={f.prior[1].id} label={t('botWorkflow.repairRecord')}><dl><dt>{t('botWorkflow.unmetCriterion')}</dt><dd dir="auto">{f.criterion}</dd><dt>{t('teamUi.bot.disclosure.reason')}</dt><dd dir="auto">{f.reason}</dd><dt>{t('botWorkflow.priorOutput')}</dt><dd>{f.prior[0].text&&<BotReading text={f.prior[0].text} source/>}</dd><dt>{t('botWorkflow.priorReview')}</dt><dd>{f.prior[1].text&&<BotReading text={f.prior[1].text} source/>}</dd></dl></Fold>)}
   {raw&&<Fold marker="raw" label={t('teamUi.bot.disclosure.original')}><BotReading text={raw} source/></Fold>}
   <Fold label={t('teamUi.bot.disclosure.roleTask')}>{!actual&&<p dir="auto">{s.instruction}</p>}<p>{t('teamUi.bot.plan.output',{result:s.deliverable})}</p>
     {actual?.packet.delivery&&<blockquote data-member-input><BotReading text={actual.packet.delivery} source/></blockquote>}</Fold>
   <Fold label={t('teamUi.bot.disclosure.details')}>{task}{terms}
     {actual&&<p className="pbot-member-meta">{botEngineName(actual.engine)} · <code>{actual.id}</code></p>}</Fold>
  </section>
 }
 return <section className="pbot-plan-page" data-plan-page="overview">
   <div className="pbot-plan-caption"><h4 dir="auto">{p.body.title}</h4><span role="status">{t(`teamUi.bot.plan.${p.phase}`)}</span></div>
   <ol className="pbot-plan-flow" aria-label={t('teamUi.bot.disclosure.members')}>{rows.map((r,i)=>{
     const parents=planNeeds(p.body,i)
     return <li key={i}>
       {parents.map(j=><span key={j} className="pbot-plan-edge" data-plan-edge={p.body.steps[j].role+':'+r.role}>{t('teamUi.bot.plan.after',{role:(p.body.format?`${j+1}. `:'')+name(p.body.steps[j].role)})}</span>)}
       {!parents.length&&i>0&&<small className="pbot-plan-independent">{t('teamUi.bot.disclosure.separate')}</small>}
       <RolePill row={r} card={lookup(r.role)} onOpen={()=>onPage(memberPage(p,i))}/>
     </li>
   })}</ol>
   <Fold label={t('teamUi.bot.disclosure.details')}>{task}{terms}</Fold>
 </section>
}
