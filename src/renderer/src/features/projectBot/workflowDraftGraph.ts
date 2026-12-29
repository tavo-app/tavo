import {graphOrder,type WorkflowForm,type WorkflowNode,type WorkflowRecipe} from '../../../../shared/botWorkflow.ts'
import type {T} from '../../../../shared/i18n/index.ts'
import type {FlowAgent} from '../team/templateFlow.ts'

export const WORKFLOW_PRESET_MIME='application/x-eas-bot-workflow-architecture'
export const WORKFLOW_LINK_MIME='application/x-eas-bot-workflow-link'
export const WORKFLOW_ARCHITECTURES=[
 {id:'chain',needs:[[],[0]]},
 {id:'parallel',needs:[[],[]]},
 {id:'join',needs:[[],[],[0,1]]},
 {id:'split',needs:[[],[0],[0],[1,2]]}
] as const
export type WorkflowArchitecture=typeof WORKFLOW_ARCHITECTURES[number]['id']

export const WORKFLOW_SOP_PRESETS=[
 {id:'deliveryReview',roles:['builder','inspector']},
 {id:'sourceToDraft',roles:['scout','writer']},
 {id:'proposalReview',roles:['scout','inspector']}
] as const

/** Starter data, not a saved recipe or permission. Every use materializes its own form. */
export function buildWorkflowSop(id:unknown,t:T,available:ReadonlySet<string>):WorkflowForm|null{
 const preset=WORKFLOW_SOP_PRESETS.find(p=>p.id===id)
 if(!preset||!preset.roles.every(role=>available.has(role)))return null
 const nodes=preset.roles.map((role,i)=>{
  const step=i===0?'first':'second'
  return {role,title:t(`botWorkflow.sop.${preset.id}.${step}.task`),criteria:t(`botWorkflow.sop.${preset.id}.${step}.criteria`),needs:i===0?[]:[0]}
 })
 return {name:t(`botWorkflow.sop.${preset.id}`),nodes,automatic:false,cue:''}
}

/** A topology preview is not a draft. The editor only receives fully assigned graphs, or zero steps. */
export function buildWorkflowDraft(start:unknown,assigned:readonly WorkflowNode[]=[]):WorkflowNode[]|null{
 if(start==='blank')return assigned.length?null:[]
 const needs=WORKFLOW_ARCHITECTURES.find(a=>a.id===start)?.needs
 if(!needs||needs.length!==assigned.length)return null
 const rows=assigned.map((n,i)=>({...n,needs:[...needs[i]]}))
 return graphOrder(rows)?rows:null
}
export function draftArchitectureAgents(id:WorkflowArchitecture):FlowAgent[]{
 return WORKFLOW_ARCHITECTURES.find(a=>a.id===id)!.needs.map((needs,i)=>({role:String(i),after:needs.map(String)}))
}
export const draftGraphShape=(rows:readonly WorkflowNode[]):WorkflowNode[]=>rows.map(n=>({...n,title:'_',criteria:'_'}))
export const draftGraphOrder=(rows:readonly WorkflowNode[])=>graphOrder(draftGraphShape(rows))
export const draftNameCollision=(items:readonly Pick<WorkflowRecipe,'id'|'name'>[],name:string,own?:string)=>items.some(x=>x.id!==own&&x.name===name.trim())
export function newWorkflowName(items:readonly Pick<WorkflowRecipe,'id'|'name'>[],base:string):string{
 let name=base
 for(let n=2;draftNameCollision(items,name);n++)name=base+' ('+n+')'
 return name
}

export type DraftLink={from:number;previousTo?:number}
export const draftLinkKey=(link:DraftLink)=>link.from+':'+(link.previousTo??'new')
const at=(rows:readonly WorkflowNode[],i:number):WorkflowNode|undefined=>Number.isInteger(i)&&i>=0&&i<rows.length?rows[i]:undefined

/** previousTo is the edge being moved; undefined means add. Plan all changes before accepting any of them. */
export function moveDraftLink(rows:readonly WorkflowNode[],link:DraftLink,to:number):WorkflowNode[]|null{
 const {from,previousTo}=link,dest=at(rows,to)
 if(!at(rows,from)||!dest||from===to||dest.needs.includes(from)||!draftGraphOrder(rows))return null
 if(previousTo!==undefined&&!at(rows,previousTo)?.needs.includes(from))return null
 const next=[...rows]
 if(previousTo!==undefined)next[previousTo]={...rows[previousTo],needs:rows[previousTo].needs.filter(i=>i!==from)}
 next[to]={...dest,needs:[...dest.needs,from]}
 return draftGraphOrder(next)?next:null
}

export function toggleDraftLink(rows:readonly WorkflowNode[],from:number,to:number):WorkflowNode[]|null{
 const dest=at(rows,to)
 if(!dest?.needs.includes(from))return moveDraftLink(rows,{from},to)
 if(!draftGraphOrder(rows))return null
 return rows.map((n,i)=>i===to?{...n,needs:n.needs.filter(v=>v!==from)}:n)
}
