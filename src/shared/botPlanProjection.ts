import {planNeeds,type PlanRecord,type PlanRole} from './botCoordinatorPlan.ts'
import type {ReceiptState} from './botTimeline.ts'
export type PlanRow={role:PlanRole;step?:number;state:ReceiptState|'offered'|'superseded'|'dismissed'}
/** Chat chrome has no route to a raw receipt, task or grant. Only a recorded current run can animate. */
export function compactRoles(p:PlanRecord):PlanRow[]{
 const byStep=new Map(p.runs.map((r,i)=>[r.index??i,r]))
 return p.body.steps.map((s,i)=>{
  const row={role:s.role,...(p.body.format&&{step:i})},run=byStep.get(i)
  if(run)return {...row,state:run.state==='running'&&p.phase!=='running'?'unknown':run.state}
  if(p.phase==='offered'||p.phase==='superseded'||p.phase==='dismissed')return {...row,state:p.phase}
  if(p.phase==='running'&&planNeeds(p.body,i).some(j=>!['delivered','passed'].includes(byStep.get(j)?.state??'')))return {...row,state:'blocked'}
  return {...row,state:'notRun'}
 })
}
/** A literal extract, never an inferred verdict. Preserve original wording; full receipt is one disclosure away. */
export function returnExcerpt(raw:string){
 const segments=raw.split(/\n+|(?=[①②③④⑤⑥⑦⑧⑨⑩])/u).map(s=>s.trim()).filter(Boolean)
 const reason=segments.find(s=>/(?:退回原因|不一致|[不未]通过|未满足|缺少|未覆盖|\b(?:return(?:ed)?\s*:|missing|mismatch|failed))/iu.test(s))
 return Array.from(reason??segments[0]??'').slice(0,176).join('')
}
