// Presentation only. No transcript strings are parsed into members, paths, or authority.
import type {BotConversation,BotConversationKey} from '../../../../shared/botConversation.ts'
import {planRunSucceeded,type PlanRecord} from '../../../../shared/botCoordinatorPlan.ts'
import type {CrewFilter} from '../../../../shared/shelfCrew.ts'
import type {BotHistoryRow} from '../../../../shared/botHistory.ts'
import {assetCategory,type AssetFilter} from '../../../../shared/conversationShelf.ts'
import {outputKindOf,type OutputKind} from '../../../../shared/turnOutputOps.ts'
import type {PlanSummary} from '../agentChat/planSide.ts'
export type BotShelfRound={round:number;source:string;plan:PlanRecord}
export function botShelfRounds(k:BotConversationKey,doc:BotConversation|null):BotShelfRound[]{
 if(!doc||doc.projectId!==k.projectId||doc.botId!==k.botId||doc.conversationId!==k.conversationId)return []
 return doc.turns.flatMap((t,i)=>t.proposal?.runs.length?[{round:i+1,source:t.requestId,plan:t.proposal}]:[]).reverse()
}
export function botShelfMeter(p:PlanRecord):PlanSummary{
 return {planId:p.rev,done:p.runs.filter(r=>r.state==='delivered'||r.state==='passed').length,total:p.body.steps.length,
  tone:p.phase==='done'?'ok':p.phase==='running'?'run':'hot',busy:p.phase==='running'}
}
/** 协作页凸起里的四类用在文字派工上（同 shared/shelfCrew.ts 的 crewFits；文字派工不会停下来等用户） */
export const textRunFits=(f:CrewFilter,state:string)=>
 f==='all'||(f==='done'?planRunSucceeded(state):f==='doing'&&(state==='running'||state==='claiming'))
/** `code`：来自一次封存的代码交付；`at`：本机记录这次交付的时间 */
export type BotShelfFile={key:string;name:string|null;digest:string;kind:OutputKind;code:boolean;at:number|null}
export const botShelfFilter=(files:readonly BotShelfFile[],by:AssetFilter|'code')=>
 files.filter(f=>by==='all'||(by==='code'?f.code:assetCategory(f.kind)===by))
export function botShelfFiles(k:BotConversationKey,rows:readonly BotHistoryRow[]){
 return rows.flatMap((r):BotShelfFile[]=>{
  if(r.origin?.conversationId!==k.conversationId||r.batch.state!=='recorded')return []
  const b=r.batch
  if(b.kind==='hosted'){
   const seal=b.sealedCode,scope=b.codeScope
   if(!scope||!seal||seal.files.length!==scope.files.length||!seal.files.every((f,i)=>f.name===scope.files[i]))return []
   return seal.files.map(f=>({key:JSON.stringify([r.id,f.name]),name:f.name,digest:f.sha256,kind:outputKindOf(f.name),code:true,at:r.recordedAt}))
  }
  return b.kind==='claude-file'&&b.digest?[{key:r.id,name:null,digest:b.digest,kind:'file',code:false,at:r.recordedAt}]:[]
 })
}
