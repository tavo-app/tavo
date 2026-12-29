// Display-only adapter. No messages, grants, PTY handles or worker commands enter this store.
import type {SessionBrief} from '../../../../shared/agentChat.ts'
import {botTaskId,type BotConversationTurn} from '../../../../shared/botConversation.ts'
import type {BotTimelineRow,ReceiptStage} from '../../../../shared/botTimeline.ts'
import type {Asking} from '../agentChat/asking.ts'
import type {BackgroundMark} from '../notify/backgroundNotice.ts'
export {botTaskId}
/** A chat's id in the status bar, the island and the phone. Nobody there knows a project Bot by its session id. */
export const statusIdOf=(b:Pick<SessionBrief,'id'|'botKey'>)=>b.botKey?botTaskId(b.botKey):b.id
export const isBotTaskId=(id:string)=>typeof id==='string'&&id.startsWith('bot-chat:')
// crew / crewWait: members it sent out with team_spawn are at work / one of them is waiting on the user.
export type BotActivityKind=ReceiptStage|'planWait'|'planWork'|'askCard'|'crew'|'crewWait'|'replying'|'answered'|'replyFailed'|'replyStopped'
// askCard: the Bot itself put up a card and waits for the answer. Its request is still 'pending' in the transcript then, so only the live view can tell.
// versus: the batch ref this chat status was chosen against; absent when no batch was known yet (timeline not read).
// background: jobs it left running after the turn ended. The answer is in, so the user is called; the chat still counts as running.
export type BotActivity={kind:BotActivityKind;ref:string;seenTurn?:string;versus?:string;background?:BotBackground}
export type BotBackground=Pick<BackgroundMark,'count'|'label'>
export const withBackground=(a:BotActivity|null,background:BotBackground|null):BotActivity|null=>a&&background?{...a,background}:a
type Turn=Pick<BotConversationTurn,'requestId'|'createdAt'|'status'>
/** The turn the status is about. A message on its way counts at once, under its own id: until the transcript is read back the
 *  last turn is still the previous one, and an answer credited to it would be wiped as soon as the new turn shows up. */
export const turnNow=<T extends Turn>(turns:readonly T[],sending?:string):T|Turn|undefined=>
 sending&&!turns.some(x=>x.requestId===sending)?{requestId:sending,status:'pending',createdAt:0}:turns.at(-1)
const turnKinds={pending:'replying',answered:'answered',failed:'replyFailed',stopped:'replyStopped'} as const
const working=(k:BotActivityKind)=>k==='build'||k==='inspect'||k==='replying'||k==='planWork'||k==='crew'
const openBatch=(k:BotActivityKind)=>['build','inspect','review','externalReview','released','dispatch'].includes(k)
const success=(k:BotActivityKind)=>k==='done'||k==='answered'

/** What the live session and its members are doing; null = nothing is moving, the transcript decides.
 *  The ref is ALWAYS the latest user message. A member's delivery starts a turn without a new user message:
 *  give that turn a ref of its own and its end never matches as newly done, so nobody is told the job is finished.
 *  `busy` is the turn itself: background jobs go through withBackground, or a dev server would hide "done" for good.
 *  `crew` is computed by main (SessionBrief.crew) — do not infer it from member states here. */
export function nativeBotActivity(x:{asking?:Asking|null;busy:boolean;crew?:SessionBrief['crew'];turnId?:string}):BotActivity|null{
 const kind=x.asking?(x.asking.kind==='card'?'askCard':'review'):x.crew==='asking'?'crewWait':x.busy||x.crew==='handling'?'replying':x.crew==='moving'?'crew':null
 return kind&&{kind,ref:'turn:'+x.turnId}
}

// Current is asserted by the host, not inferred from row order, tool text or the latest reply.
export function botActivityOf(turn:Turn|null|undefined,row:BotTimelineRow|null,previous?:BotActivity|null):BotActivity|null{
 const chat=turn?{kind:turnKinds[turn.status],ref:'turn:'+turn.requestId}:null
 if(!row?.current||!row.revision)return chat
 const kind=row.stage==='review'&&!row.decision?'externalReview':row.stage
 const batch={kind,ref:'batch:'+row.revision,seenTurn:turn?.requestId}
 if(openBatch(kind)||!turn)return batch
 // A reply sent WHILE a worker ran cannot hide its subsequent real verdict. A new question
 // AFTER the verdict gets its own status. Archive timestamps identify batch creation, not completion.
 if(previous?.ref===batch.ref&&(openBatch(previous.kind)||(previous.kind===kind&&previous.seenTurn===turn.requestId)))return batch
 // Only a chat status picked while this batch was already known holds the lock; one published before the timeline arrived does not.
 const vs=chat&&{...chat,versus:batch.ref}
 if((previous?.ref===chat?.ref&&previous?.versus===batch.ref)||turn.status==='pending')return vs
 return row.originRequestId!==turn.requestId&&row.recordedAt!=null&&turn.createdAt>row.recordedAt?vs:batch
}
export interface BotSignalStore{
 botActivities:Record<string,BotActivity>
 runningPtys:string[]
 attentionPtys:string[]
 ptyAsking:Record<string,Asking&{at?:number}>
 ptyBackground:Record<string,BackgroundMark>
 ptyTiming:Record<string,{firstAt:number;roundStart?:number;lastDoneAt?:number;lastRoundMs?:number}>
}
function entry<T>(map:Record<string,T>,key:string,v:T|undefined){
 if(v!==undefined)return {...map,[key]:v}
 if(!(key in map))return map
 const copy={...map};delete copy[key];return copy
}
const member=(list:string[],id:string,on:boolean)=>list.includes(id)===on?list:on?[...list,id]:list.filter(x=>x!==id)
/** The step that tells the user "it's done". */
export const justDone=(prev:BotActivity|null|undefined,next:BotActivity|null)=>
 !!(next&&prev&&success(next.kind)&&prev.ref===next.ref&&(working(prev.kind)||openBatch(prev.kind)))
/** Wait this long before saying it: the answer arrives at once, but who it just sent out comes with the session briefs,
 *  up to BRIEF_DEBOUNCE_MS (200) later. Otherwise every "sent them off" flashes as done. */
export const DONE_SETTLE_MS=350
// One atomic publication into the existing chat signal store. Unknown/missing receipts are not success.
// First observation after opening a pane is a baseline, not an unread completion.
export function projectBotSignals(s:BotSignalStore,id:string,next:BotActivity|null,reviewLabel:string,now:number):Partial<BotSignalStore>|null{
 if(!isBotTaskId(id))return null
 const prev=s.botActivities[id], k=next?.kind, ask=k==='review'||k==='planWait'||k==='crewWait'||k==='askCard'
 if(!prev&&!next)return null
 const same=!!prev&&!!next&&k===prev.kind&&next.ref===prev.ref,bg=next?.background
 if(same&&!!bg===!!prev.background&&(!ask||s.ptyAsking[id]?.title===reviewLabel))
   return prev.seenTurn===next.seenTurn&&prev.versus===next.versus?null:{botActivities:entry(s.botActivities,id,next)}
 const asked=s.ptyAsking[id],kind=k==='askCard'?'card':'approval'
 const run=!!k&&working(k)||!!bg
 const fresh=justDone(prev,next)
 const old=s.ptyTiming[id],was=s.runningPtys.includes(id)
 const timing=!next?undefined:{...old,firstAt:old?.firstAt??now,
   roundStart:run?(was?old?.roundStart??now:now):undefined,
   lastDoneAt:fresh||same&&was&&!run?now:old?.lastDoneAt,
   lastRoundMs:was&&!run&&old?.roundStart!=null?Math.max(0,now-old.roundStart):old?.lastRoundMs}
 // Same rules as an ordinary chat (notify/backgroundNotice.ts): called once when the answer is in, marked while jobs run on;
 // when they end the mark goes and an unread call turns into a plain "done".
 const attn=fresh||same&&s.attentionPtys.includes(id)
 return {botActivities:entry(s.botActivities,id,next??undefined),runningPtys:member(s.runningPtys,id,run),
   ptyAsking:entry(s.ptyAsking,id,!ask?undefined:asked?.kind===kind&&asked.title===reviewLabel?asked:{kind,title:reviewLabel,at:now}),
   attentionPtys:member(s.attentionPtys,id,attn),
   ptyBackground:entry(s.ptyBackground,id,attn&&bg?(same&&s.ptyBackground[id]||{at:now,count:bg.count,label:bg.label}):undefined),
   ptyTiming:entry(s.ptyTiming,id,timing)}
}
