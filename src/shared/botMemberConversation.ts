// A member has a host address, not a provider-resumable login or a writable general chat.
import type {PlanBody,PlanRecord,PlanResult,PlanRole} from './botCoordinatorPlan.ts'

export type MemberDelivery={index:number;role:PlanRole;text:string;criterion?:string}
type BasePacket={task:string;instruction:string;deliverable:string;delivery?:string;deliveries?:MemberDelivery[];projectContext?:string;repair?:{previousDelivery:string;criterion:string;reason:string}}
export function memberPacket(body:PlanBody,index:number,delivery?:string,brief?:string,deliveries?:MemberDelivery[]):BasePacket{
  const step=body.steps[index]
  return {task:body.task,instruction:step.instruction,deliverable:step.deliverable,
    ...(body.format==='workflow-dag-v1'?(deliveries?.length?{deliveries}:{}):step.after===0?{delivery}:{}),...(brief?{projectContext:brief}:{})}
}
/** Only public criteria of directly connected producers cross into a directed reviewer inbox.
 * Never forward their private instructions, role overrides, model settings, or memory. */
export function directedMemberPacket(p:PlanRecord,i:number,deliveries:MemberDelivery[]):BasePacket{
  const packet=memberPacket(p.body,i,undefined,p.context?.brief,deliveries)
  if(p.body.format!=='workflow-dag-v1'||p.repairVersion!==1)return packet
  if(packet.deliveries&&p.body.steps[i].role==='inspector')
    packet.deliveries=deliveries.map(d=>({index:d.index,role:d.role,text:d.text,criterion:p.body.steps[d.index].deliverable}))
  const repair=p.repairs&&[...p.repairs].reverse().find(r=>r.target===i)
  if(repair&&repair.prior[0].text!==undefined)packet.repair={previousDelivery:repair.prior[0].text,criterion:repair.criterion,reason:repair.reason}
  return packet
}
export type MemberMemoryPin={id:string;version:string;source:import('./botMemory.ts').BotMemorySource}
export type MemberInputs={memory:MemberMemoryPin[];upstream?:{run:string;revision:string;digest:string};upstreams?:{index:number;role:PlanRole;run:string;revision:string;digest:string}[]}
export type MemberPacket=ReturnType<typeof memberPacket>&{projectMemory?:{fact:string;scope:string}[]}
export interface BotMemberConversation {
  id:string
  role:PlanRole
  engine:string
  model:string
  state:PlanResult['state']
  packet:MemberPacket
  inputs?:MemberInputs
  from?:{id:string;role:PlanRole}
  text?:string
  /** Live text is ephemeral, visible only to the owning window; no live authority survives a restart. */
  live:boolean
  submitted:boolean
  partial?:string
}
