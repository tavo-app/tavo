import type {ReceiptFacts} from './botTimeline.ts'
import type {BotConversationTurn} from './botConversation.ts'
/** Only terminal worker output is stored. A run ID is an admission, never proof of a delivery. */
export interface TextWork {
  builderId:string
  inspectorId?:string
  delivery?:string
  review?:string
  verdict?:'pass'|'return'
}
export const workText=(x:unknown):x is string=>typeof x==='string'&&!!x.trim()&&x.length<=16_384&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(x)
export function workView(w:TextWork,status:BotConversationTurn['status']):ReceiptFacts{
 const stopped=status==='stopped'||status==='failed'
 return {stage:status==='stopped'?'interrupted':status==='failed'?'failed':status==='answered'?(w.verdict==='pass'?'done':'returned'):w.inspectorId?'inspect':'build',
 builder:{state:w.delivery?'delivered':stopped?'unknown':'running',text:w.delivery},
 inspector:{state:w.verdict==='pass'?'passed':w.verdict==='return'?'returned':!w.inspectorId?'notRun':stopped?'unknown':'running',text:w.review}}
}
