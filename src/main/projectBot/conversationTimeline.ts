// Only the verified conversation page can select revision/transport. This module has no mutation ports.
import type {BotConversationKey} from '../../shared/botConversation.ts'
import type {BotHistoryPage,BotHistoryRow} from '../../shared/botHistory.ts'
import type {BotRelayProposal} from '../../shared/botRelayProposal.ts'
import type {BotTimelinePage,BotTimelineRow,ReceiptFacts} from '../../shared/botTimeline.ts'
import {proposalReceipt,unknownReceipt} from './timelineProjection.ts'
type Ports={
 history:(k:BotConversationKey,c:unknown)=>Promise<BotHistoryPage>
 proposal:(k:BotConversationKey)=>BotRelayProposal|null
 origins:(k:BotConversationKey)=>Map<string,string>
 facts:(k:BotConversationKey,r:BotHistoryRow,rev:string,current:boolean)=>Promise<ReceiptFacts>
}
export async function readConversationTimeline(p:Ports,k:BotConversationKey,cursor:unknown):Promise<BotTimelinePage>{
 const page=await p.history(k,cursor),proposal=p.proposal(k)
 let anchor:Map<string,string>;try{anchor=p.origins(k)}catch{anchor=new Map()} // Bad display pointers cannot affect a gate.
 let matched=false,ambiguous=false
 const rows=await Promise.all(page.rows.map(async(r):Promise<BotTimelineRow>=>{
  const rev=r.origin?.conversationId===k.conversationId?r.origin.revision:null
  const current=!!rev&&proposal?.revision===rev
  const base={id:r.id,source:r.batch.kind,revision:rev,recordedAt:r.recordedAt,...(current?{current:true as const}:{}),originRequestId:rev?anchor.get(rev)??null:null}
  if(!rev||r.batch.state==='unavailable'){ambiguous=true;return {...base,...unknownReceipt()}}
  if(current)matched=true
  try{return {...base,...(current?{title:proposal.details.scope}:{}),...await p.facts(k,r,rev,current)}}
  catch{return {...base,...unknownReceipt()}}
 }))
 // Unknown or paged-out activity must never be mislabeled as an unstarted proposal.
 if(cursor===null&&proposal&&!matched&&!ambiguous&&!page.nextCursor)rows.unshift({id:'proposal:'+proposal.revision,source:'proposal',current:true,revision:proposal.revision,
   title:proposal.details.scope,originRequestId:anchor.get(proposal.revision)??null,...proposalReceipt(proposal.confirmed)})
 return {rows,nextCursor:page.nextCursor}
}
