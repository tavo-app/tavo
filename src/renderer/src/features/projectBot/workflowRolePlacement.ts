import { PLAN_ROLES, type PlanRole } from '../../../../shared/botCoordinatorPlan.ts'
import { graphOrder, isWorkflowRoleId, planForGraph, type WorkflowNode } from '../../../../shared/botWorkflow.ts'
import { draftGraphOrder, draftGraphShape } from './workflowDraftGraph.ts'

/** Unlike the old Team payload, this type only addresses a workflow draft. */
export type WorkflowPlacement={kind:'parallel'}|{kind:'dependency';from:number;to:number}|{kind:'child';parent:number}
export const parallelRolePlacement:WorkflowPlacement={kind:'parallel'}
export const placementKey=(slot:WorkflowPlacement):string=>slot.kind==='parallel'?'parallel':slot.kind==='child'?'child:'+slot.parent:`${slot.from}:${slot.to}`
export type WorkflowEditKind='template'|'offer'|'workflow'
export type WorkflowRoleIssue='unsupported'|'offer-role'|'offer-limit'


/** This UI guard is structural only; the existing host still decides actual execution eligibility. */
export function workflowRoleIssue(nodes:readonly WorkflowNode[],role:string,mode:WorkflowEditKind):WorkflowRoleIssue|null{
 if(!isWorkflowRoleId(role))return 'unsupported'
 if(mode==='offer'&&nodes.length>=2)return 'offer-limit'
 if(mode!=='template'&&!PLAN_ROLES.includes(role as PlanRole))return mode==='offer'?'offer-role':'unsupported'
 if(mode==='offer'&&nodes.some(n=>n.role===role))return 'offer-role'
 return null
}
export function placeWorkflowRole(nodes:readonly WorkflowNode[],step:WorkflowNode,slot:WorkflowPlacement,mode:WorkflowEditKind):WorkflowNode[]|null{
 if(workflowRoleIssue(nodes,step.role,mode)||nodes.length&&!draftGraphOrder(nodes))return null
 const next=[...nodes],entry={role:step.role,title:step.title,criteria:step.criteria,needs:[] as number[]}
 if(slot.kind==='child'){
  const {parent}=slot
  if(!Number.isInteger(parent)||parent<0||!nodes[parent])return null
  entry.needs=[parent]
 }else if(slot.kind==='dependency'){
  const {from,to}=slot
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||from===to||!nodes[from]||!nodes[to]?.needs.includes(from))return null
  entry.needs=[from]
  next[to]={...nodes[to],needs:nodes[to].needs.map(i=>i===from?nodes.length:i)}
 }
 next.push(entry)
 const topology=draftGraphShape(next)
 if(!graphOrder(topology)||(mode==='offer'&&!planForGraph('_','_',topology,PLAN_ROLES)))return null
 return next
}
