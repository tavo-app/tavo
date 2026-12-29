// Portable recipe only. No engine, filesystem path, goal, runtime ID, receipt or grant belongs here.
import {maskUserMaterial,delegationStop,delegationHypothetical,hintsSelfOnly} from './botDelegationIntent.ts'
import {orderWorkflowSlots,planNeeds,validPlanBody,validWorkflowPlanBody,type PlanBody,type PlanRole} from './botCoordinatorPlan.ts'
import {BOT_REHEARSAL_LIMITS} from './botRehearsal.ts'
export type WorkflowNode={role:string;title:string;criteria:string;needs:number[]}
export type WorkflowForm={name:string;cue:string;automatic:boolean;nodes:WorkflowNode[]}
export type WorkflowRecipe=WorkflowForm&{id:string;version:number}
export type WorkflowPointer=Pick<WorkflowRecipe,'id'|'version'>
export type WorkflowLibrary={revision:string|null;items:WorkflowRecipe[]}
export const recipeFields=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&
 [null,Object.prototype].includes(Object.getPrototypeOf(v))&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
export const workflowText=(s:unknown,max:number):s is string=>typeof s==='string'&&!!s.trim()&&s.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\p{Cs}]/u.test(s)
export const isWorkflowRoleId=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(value)
export function graphOrder(raw:unknown):number[]|null{
 return orderWorkflowSlots(raw,n=>recipeFields(n,['role','title','criteria','needs'])&&isWorkflowRoleId(n.role)&&
   workflowText(n.title,1200)&&workflowText(n.criteria,600)?{needs:n.needs,chars:n.role.length+n.title.length+n.criteria.length}:null)
}
export const validWorkflow=(v:unknown):v is WorkflowForm=>recipeFields(v,['name','cue','automatic','nodes'])&&workflowText(v.name,72)&&
 typeof v.cue==='string'&&v.cue.length<=180&&(!v.cue||workflowText(v.cue,180))&&typeof v.automatic==='boolean'&&(!v.automatic||v.cue.trim().length>=2)&&!!graphOrder(v.nodes)
export function graphFromPlan(body:PlanBody):WorkflowNode[]{return body.steps.map((s,i)=>({role:s.role,title:s.instruction,criteria:s.deliverable,needs:planNeeds(body,i)}))}
export function instantiateGraph(nodes:WorkflowNode[],newId:()=>string){
 const ids=nodes.map(()=>newId())
 return nodes.map((n,i)=>({id:ids[i],roleId:n.role,title:n.title.replace(/[\p{Cc}\p{Z}]+/gu,' ').trim().slice(0,BOT_REHEARSAL_LIMITS.title).replace(/[\uD800-\uDBFF]$/u,''),requires:n.needs.map(j=>ids[j])}))
}
export function planForGraph(title:string,task:string,nodes:WorkflowNode[],allowed:readonly PlanRole[]):PlanBody|null{
 const order=graphOrder(nodes)
 if(!order||order.length>2||!nodes.every(n=>allowed.includes(n.role as PlanRole)))return null
 const body={title,task,steps:order.map(i=>({role:nodes[i].role as PlanRole,instruction:nodes[i].title,deliverable:nodes[i].criteria,after:nodes[i].needs.length?0 as const:null}))}
 return validPlanBody(body)?body:null
}
/** Explicit library use only. Model offers and semantic routing continue to use planForGraph. */
export function workflowPlanForGraph(title:string,task:string,nodes:WorkflowNode[],allowed:readonly PlanRole[],keepDag=false):PlanBody|null{
 const order=graphOrder(nodes)
 if(!order||!nodes.every(n=>allowed.includes(n.role as PlanRole)))return null
 // Older serialized records keep their sequential run contract. Independent roots need the DAG runner.
 if(!keepDag&&(nodes.length===1||(nodes.length===2&&nodes[1].needs.includes(0)&&nodes[0].role!==nodes[1].role)))return planForGraph(title,task,nodes,allowed)
 const body={format:'workflow-dag-v1' as const,title,task,steps:nodes.map(n=>({role:n.role as PlanRole,instruction:n.title,deliverable:n.criteria,after:null,needs:[...n.needs]}))}
 return validWorkflowPlanBody(body)?body:null
}
type Match={kind:'none'}|{kind:'choose';items:WorkflowRecipe[]}|{kind:'one';item:WorkflowRecipe}
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim()
/** Opt-in local intent cues. Match the user's affirmative request, not quoted material, explanations or negation. Never returns permission. */
export function matchWorkflow(raw:string,items:WorkflowRecipe[]):Match{
 const q=norm(maskUserMaterial(raw))
 if(!q||q.length>4096||delegationStop.test(q)||hintsSelfOnly(q)||delegationHypothetical.test(q)||/[?？]/u.test(q)||/(?:不要|不用|别用|无需|禁止|暂停|取消|只聊|解释|什么意思|是什么)|\b(?:not|never|without|don't|don’t|no|stop|cancel|explain|what|why|discuss)\b/iu.test(q))return {kind:'none'}
 // Require an action as well as the cue. Common nouns in unrelated prose are not an instruction.
 if(!/(?:请|帮我|按.{0,16}流程|复用|使用|套用|来一份|做一份|做一次|开始|生成|整理|审阅|核对|检查)|\b(?:please|use|reuse|apply|prepare|run|create|review|draft|check)\b/iu.test(q))return {kind:'none'}
 const concepts=(s:string)=>[
  /对账|核账|流水.{0,6}对一遍|比对流水|reconcil|balance (?:the )?(?:books|accounts)/iu,
  /差额|不一致|差异项|对不上|discrepanc|mismatch|variance/iu,/月底|月末|每月|月度|month.end|monthly/iu,
  /调研|研究|竞品|摸底|research|investigat|competitor/iu,/对[比照]|异同|compare|comparison|contrast/iu,
  /报告|简报|成稿|结论|brief|report|findings/iu,/验收|复验|回归|复核| independently check|independent review|regression|sign.off/iu,
  /实现|开发|接入|implement|build|wire/iu,/入口|面板|按钮|交互|entry|panel|button|interaction/iu,
  /宣发|宣传|campaign|marketing/iu,/素材|镜头|脚本|素材库|footage|storyboard|asset library/iu
 ].map((rule,i)=>rule.test(s)?i:-1).filter(i=>i>=0)
 const query=new Set(concepts(q))
 const matches=items.filter(r=>r.automatic&&r.cue.trim()).map(r=>{
  const tokens=r.cue.split(/[;,；，\n]/u).map(norm).filter(w=>w.length>=2)
  const exact=tokens.some(w=>(w.length>=4||/\p{Script=Han}/u.test(w))&&q.includes(w)&&(!/^[\w ]+$/u.test(w)||(' '+q.replace(/[^a-z0-9 ]/g,' ')+' ').includes(' '+w+' ')))
  const terms=concepts(r.cue),hit=terms.filter(x=>query.has(x)).length
  return {r,score:exact?1:hit>=2&&hit/terms.length>=.75?.8+.04*Math.min(hit-2,3):0}
 }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score)
 if(!matches.length)return {kind:'none'}
 const peers=matches.filter(x=>matches[0].score-x.score<.13).map(x=>x.r)
 return peers.length===1?{kind:'one',item:peers[0]}:{kind:'choose',items:peers}
}
