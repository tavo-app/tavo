import type { Turn } from '../../../../shared/chatReduce.ts'
import type { BotConversation, BotConversationKey, BotConversationTurn } from '../../../../shared/botConversation.ts'
export type Availability = 'checking' | 'ready' | 'login' | 'unavailable'
export const MAX_BOT_MESSAGE = 16_384
export const canSendConversation = (ready: Availability, draft: string, busy: boolean, /** 没打字但带了附件 */ filled = false) =>
  ready === 'ready' && !busy && (filled || !!draft.trim()) && draft.trim().length <= MAX_BOT_MESSAGE

// An offer title is already the card's heading; a worker receipt is attributed to its actual role in that card.
const hasCoordinatorReply=(t:BotConversationTurn)=>!!t.reply&&!(t.proposal&&
  (t.proposal.origin==='direct'||t.proposal.origin==='automatic'||t.reply===t.proposal.body.title))
export const planAnchor=(t:BotConversationTurn,index:number)=>2*index+(hasCoordinatorReply(t)?2:1)

/** Only observed user and model text goes into the ordinary message renderer; status is host chrome. */
export function projectedMessages(turns: readonly BotConversationTurn[]): Turn[] {
  const out: Turn[] = []
  turns.forEach((turn, i) => {
    out.push({seq:2*i+1,role:'user',text:turn.text,execs:[]})
    if (turn.reply && hasCoordinatorReply(turn)) out.push({seq:2*i+2,role:'assistant',text:turn.reply,execs:[]})
  })
  return out
}
export function newerTranscript(key: BotConversationKey, current: BotConversation|null, next: BotConversation|null): BotConversation|null {
  if (!next || key.projectId !== next.projectId || key.botId !== next.botId || key.conversationId !== next.conversationId) return current
  if (!current) return next
  if(next.updatedAt<current.updatedAt)return current
  if (next.turns.length < current.turns.length) return current
  let same = next.turns.length === current.turns.length && next.updatedAt === current.updatedAt && next.title === current.title
  for(let i=0; i<current.turns.length; i++) {
    const a=current.turns[i], b=next.turns[i]
    if (a.status !== b.status || a.reply !== b.reply || a.error !== b.error) same = false
    if (a.requestId !== b.requestId || a.text !== b.text) return current
    if (a.status !== 'pending' && a.status !== b.status) return current
    if (a.status === 'pending' && b.status === 'pending' && (a.reply?.length ?? 0) > (b.reply?.length ?? 0)) return current
  }
  return same ? current : next
}

export function replyErrorKey(code?:string,direct=false) {
  if(direct){
    if(code==='binding-conflict'||code==='text-role-policy')return 'teamUi.bot.recipient.scopeBinding' as const
    if(code==='text-worker-unsupported')return 'teamUi.bot.recipient.unsupported' as const
  }
  switch (code) {
    case 'text-scope-billing':return 'teamUi.bot.recipient.scopeBilling' as const
    case 'text-scope-roles':return 'teamUi.bot.recipient.scopeRoles' as const
    case 'text-scope-budget':return 'teamUi.bot.recipient.scopeBudget' as const
    case 'plan-invalid':return 'teamUi.bot.plan.invalid' as const
    case 'text-worker-unsupported': return 'teamUi.bot.work.unsupported' as const
    case 'text-role-policy': return 'teamUi.bot.work.policy' as const
    case 'text-offer-expired': return 'teamUi.bot.work.expired' as const
    case 'invalid-model': return 'teamUi.bot.chat.invalidModel' as const
    case 'engine-changed': return 'teamUi.bot.chat.engineChanged' as const
    case 'interrupted':return 'teamUi.bot.chat.interrupted' as const
    case 'engine-login': case 'login': return 'teamUi.bot.chat.login' as const
    case 'engine-unavailable': case 'unavailable': return 'teamUi.bot.chat.unavailable' as const
    case 'context-limit': case 'limit': return 'teamUi.bot.chat.limit' as const
    case 'timeout': return 'teamUi.bot.chat.timeout' as const
    case 'not-found': case 'project-not-found': return 'teamUi.bot.errGone' as const
    case 'bot-busy': return 'teamUi.bot.chat.busy' as const
    case 'workspace-failed': return 'teamUi.bot.chat.workspaceFailed' as const
    case 'workspace-merged': return 'teamUi.bot.chat.workspaceMerged' as const
    case 'binding-conflict': return 'teamUi.bot.chat.conflict' as const
    case 'model-failed': return 'teamUi.bot.chat.failed' as const
    default: return 'teamUi.bot.chat.checkSend' as const
  }
}

/** A bookmark is not permission to recreate a deleted conversation using its old ID. */
export function readableConversation(draft:boolean, doc:BotConversation|null, previouslyRead:boolean) {
  return !!doc || (draft && !previouslyRead)
}

export function mustExistInHost(wasDraft:boolean, doc:BotConversation|null) {
  return !wasDraft || !!doc
}


export function botTurnsForView(turns:readonly BotConversationTurn[],local:{id:string;text:string}|null) {
  if(!local || turns.some(t=>t.requestId===local.id))return projectedMessages(turns)
  return projectedMessages([...turns,{requestId:local.id,text:local.text,status:'pending',createdAt:0}])
}
export function mergeBotText(k:BotConversationKey,c:BotConversation|null,e:Extract<import('../../../../shared/botConversation.ts').BotChatProgress,{kind:'text'}>) {
  const last=c?.turns.at(-1)
  if(!c||!last||last.status!=='pending'||k.projectId!==e.projectId||k.botId!==e.botId||k.conversationId!==e.conversationId||c.projectId!==k.projectId||c.botId!==k.botId||c.conversationId!==k.conversationId||
    last.requestId!==e.requestId||(last.reply?.length??0)!==e.offset||!e.text||e.offset+e.text.length>131072)return c
  return {...c,turns:[...c.turns.slice(0,-1),{...last,reply:(last.reply??'')+e.text}]}
}
