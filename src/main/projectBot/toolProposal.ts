import {randomUUID} from 'node:crypto'
import {coordinatorFinal,type PlanRole,type PlanRecord} from '../../shared/botCoordinatorPlan.ts'
import type {BotConversationKey,BotConversationParams} from '../../shared/botConversation.ts'
import {admitOffer} from './coordinatorAdmission.ts'
import {hintsSelfOnly,maskUserMaterial} from '../../shared/botDelegationIntent.ts'
import {fail} from './ownedFiles.ts'
export const BOT_PROPOSAL_TOOL={name:'bot_propose_work',description:'项目 Bot 专用：仅提交本轮文字岗位提案草稿，不能批准或派工。提供完整 ::EAS_PLAN_V2:: JSON，包括用户原文依据、角色和职责。等待用户在宿主确认。这里的岗位只写文字，不碰文件、不联网；要改文件、要复核真实的改动用 team_spawn。', // i18n-allow: MCP 模型协议
 inputSchema:{type:'object',properties:{proposal:{type:'string',maxLength:16384}},required:['proposal'],additionalProperties:false}}
export function createToolProposals(policy:(k:BotConversationKey)=>{roles:readonly PlanRole[];stamp:string}|undefined){
 const offers=new Map<string,{id:string;record:PlanRecord}>(),slot=(k:BotConversationKey)=>JSON.stringify([k.projectId,k.botId,k.conversationId])
 function propose(k:BotConversationKey,r:{id:string;text:string;params:BotConversationParams},args:unknown){
  const p=policy(k),v=args as {proposal?:unknown}|null
  if(!p||!r.params.model||!v||Object.keys(v).length!==1||typeof v.proposal!=='string'||v.proposal.length>16384)fail('plan-invalid')
  const answer=coordinatorFinal(v.proposal,p.roles)
  if(!answer.body||!admitOffer(r.text,answer.basis,answer.body))fail('plan-invalid')
  const key=slot(k),old=offers.get(key)
  if(!old&&offers.size>=64)fail('binding-conflict')
  if(old?.id===r.id)fail('binding-conflict')
  // 原生通道的提案一律停在手动确认；原因行与旧通道的软提示门同一判据（conversationService：hintsSelfOnly(maskUserMaterial(原文))）。
  // 像是要 Bot 自己做 → self-only（卡上问「还要派人吗」），否则 no-allowance。读取方只按键显示文字 / 只判有无，不按具体取值分支。
  const reviewReason=hintsSelfOnly(maskUserMaterial(r.text))?'self-only' as const:'no-allowance' as const
  offers.set(key,{id:r.id,record:{rev:randomUUID(),guard:p.stamp,params:{...r.params,model:r.params.model},body:answer.body,phase:'offered',reviewReason,runs:[]}})
  return {content:[{type:'text',text:'提案草稿已记录；等待用户在 Bot 征询卡确认。尚未启动任何岗位。'}]} // i18n-allow: 模型工具结果
 }
 function take(k:BotConversationKey,id:string){const key=slot(k),o=offers.get(key);if(!o||o.id!==id)return undefined;offers.delete(key)
  return policy(k)?.stamp===o.record.guard?o.record:undefined}
 return {propose,take}
}
