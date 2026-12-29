import {planNeeds,planRunAt,type PlanRecord,type PlanRole} from '../../../../shared/botCoordinatorPlan.ts'
import type {BotConversationTurn} from '../../../../shared/botConversation.ts'
export {compactRoles,returnExcerpt,type PlanRow} from '../../../../shared/botPlanProjection.ts'
export type PlanPointer={source:string;rev:string}
export type PlanPage={kind:'overview'}|{kind:'role';role:PlanRole;step?:number;run?:string}
/** Freeze the actual attempt when navigating, including from a relationship edge. */
export const memberPage=(p:PlanRecord,i:number):PlanPage=>({kind:'role',role:p.body.steps[i].role,...(p.body.format&&{step:i}),...(planRunAt(p,i)&&{run:planRunAt(p,i)!.id})})
export const memberIndex=(p:PlanRecord,page:Extract<PlanPage,{kind:'role'}>)=>{
 const indices=p.body.steps.flatMap((s,i)=>s.role===page.role&&(page.step===undefined||page.step===i)&&(!page.run||planRunAt(p,i)?.id===page.run)?[i]:[])
 return indices.length===1?indices[0]:-1
}
export type PlanFocus=PlanPointer & PlanPage
/** Sequence in the executor is NOT proof of a data dependency. */
export const planEdges=(p:PlanRecord)=>p.body.steps.flatMap((s,i)=>planNeeds(p.body,i).map(j=>({from:p.body.steps[j].role,to:s.role})))
export function findPlan(turns:readonly BotConversationTurn[],ptr:PlanPointer):PlanRecord|null{
 const t=turns.find(v=>v.requestId===ptr.source)
 return t?.proposal?.rev===ptr.rev?t.proposal:null
}
export function canStartReviewed(last:BotConversationTurn|undefined,ptr:PlanPointer,seen:PlanPointer|null){
 return !!last?.proposal&&last.requestId===ptr.source&&last.proposal.rev===ptr.rev&&(last.proposal.phase==='offered'||last.proposal.phase==='paused')&&seen?.source===ptr.source&&seen.rev===ptr.rev
}

// Ordinary manual receipts stay behind their own role. Explicit/additionally authorized work replies in the thread.
export function authoredDeliveries(p:PlanRecord){
 if(!p.origin||p.phase==='running')return []
 return p.runs.flatMap((r,i)=>r.text&&['delivered','passed','returned'].includes(r.state)?[{role:p.body.steps[i].role,text:r.text}]:[])
}
// A run being prepared is not a second invitation to approve the same work.
export const transientOffer=(p:PlanRecord,inFlight:boolean)=>p.phase==='offered'&&!p.reviewReason&&(inFlight||p.routePending===true||!!p.origin)

type DeliveryLine={index:number;role:PlanRole;text:string}
type FinalDelivery={deliveries:DeliveryLine[];reviews:(DeliveryLine & {inputs:number[]})[]}

/** Read-only projection of this completed journal. A later step is not proof of review:
 * only explicit input edges qualify, and replaced attempts in repairs.prior are history. */
export function finalDelivery(p:PlanRecord):FinalDelivery|null{
 if(p.phase!=='done'||p.runs.length!==p.body.steps.length)return null
 const byStep:DeliveryLine[]=[]
 for(const [position,run] of p.runs.entries()){
  const index=p.body.format==='workflow-dag-v1'?run.index:position
  const role=index===undefined?undefined:p.body.steps[index]?.role
  if(index===undefined||!role||byStep[index]||!run.text?.trim()||p.budget&&!run.submitted||
    run.state!==(role==='inspector'?'passed':'delivered'))return null
  byStep[index]={index,role,text:run.text}
 }
 const sources=new Set<number>(),reviewers=new Set<number>(),reviews:FinalDelivery['reviews']=[]
 for(const receipt of byStep){
  if(receipt.role!=='inspector')continue
  const inputs=planNeeds(p.body,receipt.index)
  if(!inputs.length)continue
  for(const i of inputs){
   if(!byStep[i])return null
   sources.add(i)
  }
  reviewers.add(receipt.index)
  reviews.push({...receipt,inputs})
 }
 return reviews.length?{deliveries:byStep.filter(r=>sources.has(r.index)&&!reviewers.has(r.index)),reviews}:null
}
