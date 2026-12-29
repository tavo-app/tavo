import type {BotConversationKey} from '../../shared/botConversation.ts'
import type {ChatView} from '../../shared/chatReduce.ts'
import {planUuid} from '../../shared/botCoordinatorPlan.ts'
import {fail,optional,readOwned,publishNew,replaceOwned} from './ownedFiles.ts'
/** `scope` ties `target` (where this native session was last sent) to the conversation, project folder and engine. */
export interface BotToolRecord {scope:string;target?:string;engine:string;resumeId?:string;view:ChatView;through:number;firstNativeTurn?:number;requests?:string[];anchors?:Record<string,number>}
const MAX=2*1024*1024
function readableView(v:unknown):v is ChatView {
 if(!v||typeof v!=='object')return false
 const x=v as ChatView
 return typeof x.busy==='boolean'&&Number.isInteger(x.pluginRev)&&
  [x.turns,x.plugins,x.quotas,x.notices,x.background].every(Array.isArray)&&x.turns.every(t=>
   t&&['user','assistant'].includes(t.role)&&typeof t.text==='string'&&Array.isArray(t.execs)&&
   (t.cards===undefined||Array.isArray(t.cards))&&(t.outputs===undefined||Array.isArray(t.outputs))&&
   (t.seq===undefined||Number.isSafeInteger(t.seq)&&t.seq>=0))
}
export function coveredToolRequests(view:ChatView,anchors:Readonly<Record<string,number>>):string[] {
 const users=new Set(view.turns.filter(t=>t.role==='user').map(t=>t.seq))
 return Object.entries(anchors).filter(([,seq])=>users.has(seq)).map(([id])=>id)
}
export function coveredTool(view:ChatView,anchors:Readonly<Record<string,number>>){
 const coveredRequests=coveredToolRequests(view,anchors)
 return {coveredRequests,coveredSeqs:coveredRequests.map(id=>anchors[id])}
}
/** Shared main ChatView has already capped event details. Also bound complete snapshots. */
export function boundedToolView(input:ChatView,cold=false):ChatView {
  // Same interrupted-history semantics as the shared reducer's turn.done / ordinary settleOnLoad.
  const turns=input.turns.slice(-60).map(t=>cold?{...t,execs:t.execs.map(x=>x.state==='running'?{...x,state:'failed' as const}:x),...(t.cards?{cards:t.cards.map(c=>c.status==='pending'?{...c,status:'expired' as const}:c)}:{})}:t)
  const out={...input,turns,...(cold?{busy:false,pending:null,retry:null,background:[]}: {})}
  if(cold){delete out.pluginCalls;delete out.resuming;delete out.agentBusy;delete out.autoContinue}
  while(Buffer.byteLength(JSON.stringify(out))>MAX-128*1024&&out.turns.length>2)out.turns.shift()
  if(Buffer.byteLength(JSON.stringify(out))>MAX-128*1024)fail('context-limit')
  return out
}
export function createBotToolStore(partition:(key:BotConversationKey)=>string){
  const filename=(key:BotConversationKey)=>{if(!planUuid(key.conversationId))fail('invalid-input');return 'native-'+key.conversationId+'.json'}
  function read(key:BotConversationKey):BotToolRecord|null {
    const dir=partition(key),name=filename(key),raw=optional(()=>readOwned(dir,name,MAX));if(!raw)return null
    try{
      const r=JSON.parse(raw.toString())
      if(r.v!==1||r.key?.projectId!==key.projectId||r.key?.botId!==key.botId||r.key?.conversationId!==key.conversationId||!r.data||! /^[a-f0-9]{64}$/.test(r.data.scope)||
        r.data.target!==undefined&&! /^[a-f0-9]{64}$/.test(r.data.target)||
        typeof r.data.engine!=='string'||!Number.isSafeInteger(r.data.through)||r.data.through<0||
        r.data.resumeId!==undefined&&(typeof r.data.resumeId!=='string'||r.data.resumeId.length>512)||
        (r.data.anchors!==undefined&&(!r.data.anchors||typeof r.data.anchors!=='object'||Array.isArray(r.data.anchors)||
          Object.keys(r.data.anchors).length>60||Object.entries(r.data.anchors).some(([id,seq])=>!planUuid(id)||!Number.isSafeInteger(seq)||Number(seq)<1)))||
        !readableView(r.data.view)||r.data.requests!==undefined&&(!Array.isArray(r.data.requests)||r.data.requests.length>2048||r.data.requests.some((id:unknown)=>!planUuid(id))))fail('damaged')
      return {...r.data,view:boundedToolView(r.data.view,true)}
    }catch(e){if(e instanceof Error&&e.message==='unsafe-store')throw e;return fail('damaged')}
  }
  function save(key:BotConversationKey,data:BotToolRecord){
    const dir=partition(key),name=filename(key),view=boundedToolView(data.view)
    const raw=JSON.stringify({v:1,key,data:{...data,view}})
    if(Buffer.byteLength(raw)>MAX)fail('context-limit')
    const exists=optional(()=>readOwned(dir,name,MAX))
    if(exists)replaceOwned(dir,name,raw);else publishNew(dir,name,raw)
  }
  return {read,save}
}
