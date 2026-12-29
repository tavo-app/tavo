import {Fragment,useId,useRef,useState} from 'react'
import {planNeeds,planRunAt,type PlanRecord,type PlanRole} from '../../../../shared/botCoordinatorPlan'
import type {AgentRole} from '../../../../shared/types'
import type {T} from '../../../../shared/i18n'
import {GitBranchIcon,ChevronRightIcon,LockIcon} from '../../ui/Icons'
import {RoleFaceFrame} from '../../ui/mascot/RoleFace'
import {roleFaceOf} from '../../ui/mascot/roleFaceOf'
import {roleText} from '../../roleText'
import {effortLabel} from '../agentChat/effortLabel'

type RoleCard=(role:PlanRole)=>AgentRole|undefined
export const planRoleName=(t:T,role:PlanRole,card:AgentRole|undefined)=>card?roleText(card,'name'):t(`roles.b.${role}.name`)

export function RoleLabel({t,role,card}:{t:T;role:PlanRole;card?:AgentRole}){
  return <><span className="pbot-plan-face"><RoleFaceFrame {...roleFaceOf(card)} size={20}/></span>
    <b dir="auto">{planRoleName(t,role,card)}</b></>
}

export type InquiryAction='start'|'dismiss'|'revise'
type Props={t:T;plan:PlanRecord;engine:string;cardFor:RoleCard;locked:boolean;canStart?:boolean;onAct:(action:InquiryAction,budget?:number)=>void;error?:string|null}
// Only clicking the review button can exchange this exact offered revision for a host ticket.
// A collapsed disclosure does not mount the private material. The price warning is never folded.
export function BotInquiryCard({t,plan:p,engine,cardFor,locked,canStart=true,onAct,error}:Props){
 const id=useId(),fold=useRef<HTMLDetailsElement>(null),summary=useRef<HTMLElement>(null)
 const repair=p.repairVersion===1?p.repairs?.at(-1):undefined
 const pending=repair&&p.phase==='paused'&&!planRunAt(p,repair.reviewer)?repair:undefined
 const needsFix=!!pending&&!planRunAt(p,pending.target)
 const [details,show]=useState(false),[index,pick]=useState(pending?.target??0),[ack,setAck]=useState(false)
 const steps=p.body.steps,step=steps[index],n=steps.length
 const startLocked=locked||!canStart
 const dag=p.body.format==='workflow-dag-v1',paused=p.phase==='paused',long=dag&&n>6
 // Archived attempts never buy or consume one of the outstanding graph seats.
 const kept=p.runs.filter(r=>r.state==='passed'||r.state==='delivered').length
 const remaining=dag?n-kept:n-p.runs.length
 const [mode,setMode]=useState<'all'|'limited'>('all'),[raw,setRaw]=useState(String(Math.min(remaining,10)))
 const valid=mode==='all'||(/^[1-9]\d*$/.test(raw)&&Number.isSafeInteger(Number(raw))&&Number(raw)<=remaining)
 const count=mode==='all'?remaining:Number(raw)
 const roster=long?Array.from(new Map(steps.map((s,i)=>[s.role,{s,i}])).values()):steps.map((s,i)=>({s,i}))
 const worker=p.workers?.[index],modelNames=[...new Set(p.workers?.map(w=>w.model)??[p.params.model])]
 const name=(r:PlanRole)=>planRoleName(t,r,cardFor(r))
 return <article className="pbot-inquiry" data-chat-plan={p.phase} data-plan-inquiry tabIndex={-1} aria-labelledby={id+'-title'}
   onKeyDown={e=>{if(e.key==='Escape'&&details&&fold.current?.contains(e.target as Node)){e.stopPropagation();fold.current.open=false;summary.current?.focus()}}}>
  <div className="pbot-inquiry-body">
   <header><span><GitBranchIcon size={14}/>{t('teamUi.bot.inquiry.kind')}</span><small>{t(paused?'teamUi.bot.plan.paused':'teamUi.bot.inquiry.wait')}</small></header>
   <h3 id={id+'-title'} dir="auto">{p.body.title}</h3>
   <dl className="pbot-inquiry-fields" data-plan-terms>
    <div className="pbot-inquiry-roles"><dt>{t('teamUi.bot.inquiry.roles')}</dt>
     <dd>{roster.map(({s,i})=><Fragment key={i}>
      {!p.body.format&&s.after===0&&<span className="pbot-inquiry-edge" data-plan-edge={steps[0].role+':'+s.role} aria-label={t('teamUi.bot.plan.after',{role:name(steps[0].role)})}><ChevronRightIcon size={14}/></span>}
      <span className="pbot-role-pill" data-timeline-role={s.role} data-step={i} data-state="offered">{p.body.format&&!long&&<small>{i+1}.</small>}<RoleLabel t={t} role={s.role} card={cardFor(s.role)}/></span>
     </Fragment>)}</dd></div>
    <div><dt>{t(n>1?'teamUi.bot.inquiry.sharedEngine':'teamUi.bot.inquiry.engine')}</dt><dd data-plan-engine dir="auto">{engine}</dd></div>
    <div><dt>{t(n>1&&modelNames.length===1?'teamUi.bot.inquiry.sharedModel':'teamUi.bot.inquiry.model')}</dt><dd data-plan-model dir="auto">{modelNames.length===1?modelNames[0]:t('botWorkflow.perRole')}</dd></div>
   </dl>
   {pending&&<p className="pbot-inquiry-note" data-plan-repair-target={pending.target} data-plan-repair-needs={needsFix?2:1} role="status">
    {t(needsFix?'botWorkflow.repairNext':'botWorkflow.reviewNext',{target:(pending.target+1)+'. '+name(steps[pending.target].role),reviewer:(pending.reviewer+1)+'. '+name(steps[pending.reviewer].role)})}
   </p>}
   {p.reviewReason&&p.reviewReason!=='billing'&&<p className="pbot-inquiry-note" data-plan-reason-code={p.reviewReason}>{t(`teamUi.bot.scope.why.${p.reviewReason}`)}</p>}
   {dag&&<div className="pbot-workflow-budget">
    <div><strong>{t('botWorkflow.batchBudget')}</strong><small>{t(paused?'botWorkflow.pausedSteps':'botWorkflow.workflowSteps',{n,done:kept,left:remaining})}</small></div>
    <label><select className="ui-input" data-plan-budget-mode value={mode} disabled={startLocked} aria-label={t('botWorkflow.batchBudget')} onChange={e=>{setMode(e.target.value==='limited'?'limited':'all');setAck(false)}}>
     <option value="all">{t('botWorkflow.allRemaining')}</option><option value="limited">{t('botWorkflow.setLimit')}</option>
    </select></label>
    {mode==='limited'&&<label>{t('botWorkflow.requestLimit')}<input className="ui-input" data-plan-budget-input type="number" min={1} max={remaining} step={1} disabled={startLocked} value={raw} aria-invalid={!valid} onChange={e=>{setRaw(e.target.value);setAck(false)}}/></label>}
   </div>}
   <div className="pbot-inquiry-meta"><span data-plan-count={valid?count:undefined} id={id+'-count'}><LockIcon size={12}/>{valid?t(count===1?'teamUi.bot.inquiry.oneCount':'teamUi.bot.inquiry.count',{n:count}):t('botWorkflow.limitRange',{n:remaining})}</span></div>
   <details ref={fold} data-plan-fold className="pbot-inquiry-fold" onToggle={e=>show(e.currentTarget.open)}>
    <summary ref={summary}>{t('teamUi.bot.inquiry.details')}</summary>
    {details&&<div className="pbot-inquiry-detail">
     {pending&&<dl data-plan-repair-details><dt>{t('botWorkflow.unmetCriterion')}</dt><dd dir="auto">{pending.criterion}</dd><dt>{t('teamUi.bot.disclosure.reason')}</dt><dd dir="auto">{pending.reason}</dd></dl>}
     {long?<label className="wf-field">{t('botWorkflow.order')}<select className="ui-input" value={index} onChange={e=>pick(Number(e.target.value))}>{steps.map((s,i)=><option key={i} value={i}>{i+1}. {name(s.role)}</option>)}</select></label>:n>1&&<div role="group" className="pbot-scope-choices" aria-label={t('teamUi.bot.inquiry.roles')}>{steps.map((s,i)=><button type="button" key={i} className="ui-btn ui-btn--sm ui-btn--ghost"
       aria-pressed={index===i} onClick={()=>pick(i)}>{p.body.format&&`${i+1}. `}{name(s.role)}</button>)}</div>}
     <dl><dt>{t('teamUi.bot.inquiry.contract')}</dt><dd>{worker?.choice.contract||t(`teamUi.bot.inquiry.job.${step.role}`)}</dd>
      {worker&&<><dt>{t('teamUi.bot.inquiry.model')}</dt><dd dir="auto">{worker.model}{worker.effort&&' · '+effortLabel(t,worker.effort,[])}</dd></>}
      <dt>{t('teamUi.bot.inquiry.instruction')}</dt><dd dir="auto">{step.instruction}</dd><dt>{t('teamUi.bot.inquiry.deliverable')}</dt><dd dir="auto">{step.deliverable}</dd>
      {!!planNeeds(p.body,index).length&&<><dt>{t('teamUi.bot.disclosure.relations')}</dt><dd>{t('teamUi.bot.plan.after',{role:planNeeds(p.body,index).map(j=>(p.body.format?`${j+1}. `:'')+name(steps[j].role)).join(' · ')})}</dd></>}
      <dt>{t('teamUi.bot.disclosure.requested')}</dt><dd dir="auto" data-plan-task>{p.body.task}</dd>
      <dt>{t('teamUi.bot.disclosure.terms')}</dt><dd>{t('teamUi.bot.inquiry.textOnly')}{!worker&&p.params.effort&&' · '+effortLabel(t,p.params.effort,[])}</dd>
     </dl>
    </div>}
   </details>
   <label className="pbot-inquiry-ack" data-plan-reason-code={p.reviewReason==='billing'?'billing':undefined}><input data-plan-billing-ack type="checkbox" checked={ack} disabled={startLocked} onChange={e=>setAck(e.currentTarget.checked)}/>
    <span>{t('teamUi.bot.inquiry.billing')}</span></label>
   {error&&<p role="alert">{error}</p>}
  </div>
  <footer>{!paused&&<button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-plan-revise disabled={locked} onClick={()=>onAct('revise')}>{t('teamUi.bot.plan.revise')}</button>}
   <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-plan-dismiss disabled={locked} onClick={()=>onAct('dismiss')}>{t(paused?'botWorkflow.endBatch':'teamUi.bot.inquiry.decline')}</button>
   <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-plan-confirm disabled={startLocked||!ack||!valid||count<1} aria-describedby={id+'-count'}
     onClick={()=>{if(ack&&!startLocked&&valid&&count>0)onAct('start',dag?count:undefined)}}><GitBranchIcon size={14}/>{t(paused?'botWorkflow.resumeBatch':'teamUi.bot.inquiry.start')}</button></footer>
 </article>
}
