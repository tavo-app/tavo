import type {BotConversationKey,BotConversationTurn} from '../../../../shared/botConversation.ts'
import type {BotToolSnapshot} from '../../../../shared/botToolConversation.ts'
import type {Turn} from '../../../../shared/chatReduce.ts'
import {projectedMessages} from './conversationPresentation.ts'
export function toolSnapshotNewer(k:BotConversationKey,old:BotToolSnapshot|null,next:BotToolSnapshot|null){
 if(!next||next.projectId!==k.projectId||next.botId!==k.botId||next.conversationId!==k.conversationId)return old
 if(old&&(old.epoch===next.epoch&&old.revision>=next.revision||old.epoch!=='archive'&&next.epoch==='archive'))return old
 return next
}
export function mergedBotTurns(turns:readonly BotConversationTurn[],s:Pick<BotToolSnapshot,'view'|'requests'|'coveredRequests'|'coveredSeqs'>):Turn[]{
 const native=s.view.turns,seqOf=new Map(s.coveredRequests.map((id,i)=>[id,s.coveredSeqs[i]]))
 if(turns.every(t=>seqOf.has(t.requestId)))return native
 const text=projectedMessages(turns),asked=new Set(s.requests),put:{at:number;turns:Turn[]}[]=[]
 let limit=native.length
 for(let i=turns.length-1;i>=0;i--){
  const id=turns[i].requestId,seq=seqOf.get(id)
  if(seq!==undefined){const n=native.findIndex(t=>t.role==='user'&&t.seq===seq);if(n>=0)limit=Math.min(limit,n);continue}
  let floor=0
  for(let j=i-1;j>=0&&!floor;j--){const p=seqOf.get(turns[j].requestId);if(p!==undefined)floor=native.findIndex(t=>t.role==='user'&&t.seq===p)+1}
  let at=limit
  if(asked.has(id)){
   while(at>floor&&!native[at-1].compact)at--
   if(at>floor)at--
   else if(floor)at=limit // 前面那句还在、又没有压缩标记：刚发出去，还没进工具账
  }
  const own=text.filter(t=>Math.floor(((t.seq??1)-1)/2)===i&&(at===limit||t.role==='user'))
  put.unshift({at,turns:own.map(t=>({...t,seq:-(t.seq??0)}))})
  limit=at
 }
 const out:Turn[]=[]
 let from=0
 for(const p of put){out.push(...native.slice(from,p.at),...p.turns);from=p.at}
 return [...out,...native.slice(from)]
}
