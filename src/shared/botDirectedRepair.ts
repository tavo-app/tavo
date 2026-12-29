// A finding is evidence about one already delivered dependency, never a model-selected route,
// budget, worker contract or permission. The host alone decides whether it is replayable.
import type { PlanBody, PlanRecord, PlanRun } from './botCoordinatorPlan.ts'
export type DirectedIssue={target:number;criterion:string;reason:string}
export type DirectedRepair=DirectedIssue & {reviewer:number;prior:[PlanRun,PlanRun]}
const plain=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v))
export const ISSUE_TEXT_LIMIT=600
const text=(v:unknown):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=ISSUE_TEXT_LIMIT&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)
export function validDirectedIssue(v:unknown):v is DirectedIssue{
 return plain(v)&&Object.keys(v).length===3&&Object.hasOwn(v,'target')&&typeof v.target==='number'&&Number.isSafeInteger(v.target)&&v.target>=0&&
  Object.hasOwn(v,'criterion')&&text(v.criterion)&&Object.hasOwn(v,'reason')&&text(v.reason)
}
export function boundDirectedIssue(body:PlanBody,reviewer:number,v:unknown):v is DirectedIssue{
 if(!validDirectedIssue(v)||body.format!=='workflow-dag-v1')return false
 const review=body.steps[reviewer],target=body.steps[v.target]
 return review?.role==='inspector'&&!!review.needs?.includes(v.target)&&!!target&&target.role!=='inspector'&&target.deliverable===v.criterion
}
// Do not leave an already-materialized output silently tied to a superseded attempt.
function privateLeafPair(body:PlanBody,reviewer:number,target:number){
 return !body.steps.some((s,i)=>s.needs?.includes(reviewer)||(i!==reviewer&&s.needs?.includes(target)))
}
export function directedRepair(p:PlanRecord,reviewer:number):DirectedRepair|null{
 const review=p.runs.find(r=>r.index===reviewer),issue=review?.issue
 if(p.repairVersion!==1||p.repairs||!review||review.state!=='returned'||!review.submitted||
   !boundDirectedIssue(p.body,reviewer,issue)||!privateLeafPair(p.body,reviewer,issue.target)||p.runs.length!==p.body.steps.length)return null
 const target=p.runs.find(r=>r.index===issue.target)
 if(target?.state!=='delivered'||!target.submitted||p.runs.some(r=>r!==review&&r.state!=='delivered'&&r.state!=='passed'))return null
 return {...issue,reviewer,prior:[target,review]}
}
// Reconstruct the state that immediately preceded the atomic pause. Its receipts are checked
// by the same DAG validator as live ones; the original attempts never become grantable again.
export function archivedRepairRuns(body:PlanBody,runs:unknown[],v:unknown):unknown[]|null{
 if(!Array.isArray(v)||v.length!==1)return null
 const entry:unknown=v[0]
 if(!plain(entry)||Object.keys(entry).length!==5||!Number.isSafeInteger(entry.reviewer)||!Array.isArray(entry.prior)||entry.prior.length!==2)return null
 const {reviewer,target,criterion,reason}=entry
 const issue={target,criterion,reason}
 if(!boundDirectedIssue(body,Number(reviewer),issue)||!privateLeafPair(body,Number(reviewer),issue.target))return null
 const [prod,review]=entry.prior
 if(!plain(prod)||!plain(review)||prod.index!==target||review.index!==reviewer||prod.state!=='delivered'||review.state!=='returned'||
  prod.submitted!==true||review.submitted!==true||!validDirectedIssue(review.issue)||review.issue.target!==target||
  review.issue.criterion!==criterion||review.issue.reason!==reason||prod.id===review.id||runs.some(r=>plain(r)&&(r.id===prod.id||r.id===review.id)))return null
 const stable=runs.filter(r=>plain(r)&&r.index!==target&&r.index!==reviewer)
 if(stable.length!==body.steps.length-2||stable.some(r=>!plain(r)||(r.state!=='delivered'&&r.state!=='passed')))return null
 return [...stable,prod,review]
}
