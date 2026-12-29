import type {ReceiptFacts,ReceiptStage,ReceiptState,RoleReceipt} from '../../shared/botTimeline.ts'
import type {BotRelayExecutionView,NativeBatchSnapshot} from '../../shared/botRelayProposal.ts'
import type {FileBatch,FileRole} from '../../shared/botClaudeFile.ts'
const role=(state:ReceiptState,text?:string):RoleReceipt=>text?{state,text}:{state}
const row=(stage:ReceiptStage,b:ReceiptState,i:ReceiptState,bText?:string,iText?:string):ReceiptFacts=>({stage,builder:role(b,bText),inspector:role(i,iText)})
const checked=(d:unknown):d is string=>typeof d==='string'&&/^[a-f0-9]{64}$/.test(d)
export const unknownReceipt=()=>row('unknown','unknown','unknown')
export const proposalReceipt=(confirmed:boolean)=>row(confirmed?'confirmed':'proposal','notRun','blocked')
export function projectNative(s:NativeBatchSnapshot,available:boolean):ReceiptFacts{
 const d=s.delivery,q=s.result
 switch(s.phase){
  case 'prepared':case 'opened':return row('dispatch','ready','blocked')
  case 'claim-builder':return row('dispatch','claiming','blocked')
  case 'building':return row('build','running','blocked')
  case 'review':return {...row(available?'review':'externalReview','delivered','blocked',d),...(available&&d&&checked(s.digest)?{decision:{route:'subscription' as const,digest:s.digest,accept:s.handoffCheck?.pass!==false}}:{})}
  case 'accepted':return row('released','approved','ready',d)
  case 'claim-inspector':return row('released','approved','claiming',d)
  case 'inspecting':return row('inspect','approved','running',d)
  case 'completed':return row('done','approved','reported',d,q)
  case 'returned':return q?row('returned','approved','returned',d,q):row('returned','returned','notRun',d)
  case 'cancelled':case 'interrupted':case 'invalid':return row(s.phase==='invalid'?'failed':s.phase,d?'delivered':'unknown','unknown',d)
 }
}
export function projectFile(s:FileBatch,claimed:FileRole|undefined,available:boolean):ReceiptFacts{
 const d=s.preview,q=s.reason
 switch(s.phase){
  case 'building':return claimed==='builder'?row('build','running','blocked'):row('dispatch','ready','blocked')
  case 'review':return {...row(available?'review':'externalReview','delivered','blocked',d),...(available&&d&&checked(s.digest)?{decision:{route:'claude-file' as const,digest:s.digest,accept:true}}:{})}
  case 'inspecting':return claimed==='inspector'||!!s.readDigest?row('inspect','approved','running',d):row('released','approved','ready',d)
  case 'passed':return row('done','approved','passed',d,q)
  case 'returned':return q?row('returned','approved','returned',d,q):row('returned','returned','notRun',d)
  case 'cancelled':case 'interrupted':return row(s.phase,s.readDigest?'approved':'unknown','unknown',s.readDigest?d:undefined)
 }
}
export function projectHosted(s:NonNullable<BotRelayExecutionView['run']> & {ackRole?:FileRole}):ReceiptFacts{
 const d=s.lastDelivery,q=s.resultText
 if(s.phase==='completed')return row('done','approved','reported',d,q)
 if(s.phase==='declined')return row('returned','approved','returned',undefined,s.declineReason)
 if(s.phase==='failed'||s.phase==='cancelled'||s.phase==='interrupted')return row(s.phase,d?'delivered':'unknown','unknown',d)
 if(s.phase==='waiting-review')return row('externalReview','delivered','blocked',d)
 const who=s.phase==='building'?'builder':'inspector',task=s.work?.tasks.find(t=>t.role===who)
 const state:ReceiptState=s.work&&s.work.connection!=='attached'?'unknown':(task?.state==='started'||!task&&s.ackRole===who)?'running':task?.state==='prepared'?'ready':
  task?.state==='delivered'||task?.state==='deciding'?'delivered':task?.state==='approved'?'approved':task?.state==='retired'?'unknown':'claiming'
 return who==='builder'?row(state==='running'?'build':'dispatch',state,'blocked',d):row(state==='running'?'inspect':'released','approved',state,d)
}
