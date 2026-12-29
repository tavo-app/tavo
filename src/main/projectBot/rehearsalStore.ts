// Read-only role labels + private journal for the local simulation. No production picker,
// team ledger, execution, scheduler, account, consent or spending APIs are injected here.
import {randomUUID} from 'node:crypto'
import type {BotConversationKey} from '../../shared/botConversation.ts'
import {
  BOT_REHEARSAL_LIMITS as limit, type BotRehearsalRole, type BotRehearsalRound, type BotRehearsalView
} from '../../shared/botRehearsal.ts'
import type {createConversationStore} from './conversationStore.ts'
import {fail,optional,publishNew,readOwned,replaceOwned} from './ownedFiles.ts'
import {digestOk,fields,hash,parseRehearsalEvent,parseRehearsalTasks,replayRehearsal,roleId,shortText,uuid,type StoredRound} from './rehearsalFlow.ts'

type Ports = {source:Pick<ReturnType<typeof createConversationStore>,'historyIndex'>;roles():readonly BotRehearsalRole[]}
type State = {revision:string;rounds:StoredRound[]}
const maxBytes=128*1024, maxEvents=limit.steps*limit.attempts*4+2
const filename=(k:BotConversationKey)=>k.conversationId+'.rehearsal.json'
const integrity=(k:BotConversationKey,s:State)=>hash(['bot-rehearsal.store.v1',k.projectId,k.botId,k.conversationId,s.revision,s.rounds])
function fullRound(k:BotConversationKey,r:StoredRound):BotRehearsalRound {
  return replayRehearsal(k,r)??fail('damaged')
}
const archived=(r:BotRehearsalRound)=>r.phase==='completed'||r.phase==='closed'

function load(dir:string,k:BotConversationKey):State|null {
  const bytes=optional(()=>readOwned(dir,filename(k),maxBytes))
  if(!bytes)return null
  let data:unknown
  try{data=JSON.parse(bytes.toString('utf8'))}catch{return fail('damaged')}
  if(!fields(data,['v','projectId','botId','conversationId','revision','rounds','integrity'])||data.v!==1||
    data.projectId!==k.projectId||data.botId!==k.botId||data.conversationId!==k.conversationId||
    !uuid(data.revision)||!digestOk(data.integrity)||!Array.isArray(data.rounds)||!data.rounds.length||data.rounds.length>limit.rounds)return fail('damaged')
  const rounds:StoredRound[]=[], ids=new Set<string>()
  for(const [i,raw] of data.rounds.entries()){
    if(!fields(raw,['id','createdAt','tasks','events'])||!uuid(raw.id)||ids.has(raw.id)||
      typeof raw.createdAt!=='number'||!Number.isSafeInteger(raw.createdAt)||raw.createdAt<1||raw.createdAt>8.64e15||
      !Array.isArray(raw.events)||raw.events.length>maxEvents)return fail('damaged')
    const tasks=parseRehearsalTasks(raw.tasks),events=raw.events.map(parseRehearsalEvent)
    if(!tasks||!events.every(e=>e!==null))return fail('damaged')
    const r={id:raw.id,createdAt:raw.createdAt,tasks,events}
    if(i<data.rounds.length-1&&!archived(fullRound(k,r)))return fail('damaged')
    ids.add(r.id);rounds.push(r)
  }
  const state={revision:data.revision,rounds}
  if(integrity(k,state)!==data.integrity)return fail('damaged')
  return state
}

export function createBotRehearsal(ports:Ports) {
  function owner(k:BotConversationKey) {
    if(!fields(k,['projectId','botId','conversationId'])||typeof k.projectId!=='string'||!uuid(k.botId)||!uuid(k.conversationId))
      return fail('invalid-input')
    const index=ports.source.historyIndex(k)
    if(!index?.title(k.conversationId))return fail('not-found')
    return index.dir
  }
  function roles():BotRehearsalRole[] {
    const known=new Map<string,BotRehearsalRole>()
    for(const r of ports.roles().slice(0,128)){
      if(roleId(r.id)&&shortText(r.name,96)&&!known.has(r.id))
        known.set(r.id,{id:r.id,name:r.name,builtin:r.builtin===true})
    }
    return [...known.values()]
  }
  function view(k:BotConversationKey,s:State|null,roster:BotRehearsalRole[]):BotRehearsalView {
    const rounds=s?.rounds.map(r=>fullRound(k,r))??[]
    return {revision:s?.revision??null,roles:roster,current:rounds.pop()??null,previous:rounds.reverse()}
  }
  function read(k:BotConversationKey):BotRehearsalView {
    return view(k,load(owner(k),k),roles())
  }
  function act(k:BotConversationKey,seen:unknown,raw:unknown):BotRehearsalView{
    const dir=owner(k)
    if(seen!==null&&!uuid(seen))return fail('invalid-input')
    const draft=fields(raw,['type','tasks'])&&raw.type==='save'?parseRehearsalTasks(raw.tasks):null
    const event=draft?null:parseRehearsalEvent(raw)
    if(!draft&&!event)return fail('invalid-input')
    const before=load(dir,k)
    if((before?.revision??null)!==seen)return fail('binding-conflict')
    const roster=roles(),ids=new Set(roster.map(r=>r.id)), rounds=before?.rounds.slice()??[], r=rounds.at(-1)
    const selectable=(tasks:StoredRound['tasks'])=>tasks.every(t=>ids.has(t.roleId))
    if(draft){
      if(!selectable(draft))return fail('invalid-input')
      const phase=r&&fullRound(k,r)
      const editing=phase?.phase==='draft'
      if(phase&&!editing&&!archived(phase))return fail('binding-conflict')
      if(!editing&&rounds.length>=limit.rounds)return fail('context-limit')
      if(editing&&hash(draft)===hash(r!.tasks))return view(k,before,roster)
      const saved={id:randomUUID(),createdAt:Date.now(),tasks:draft,events:[]}
      if(editing)rounds[rounds.length-1]=saved
      else rounds.push(saved)
    }else if(event){
      if(!r||(['approve','advance','retry'].includes(event.type)&&!selectable(r.tasks)))return fail('binding-conflict')
      if(r.events.length>=maxEvents)return fail('context-limit')
      const next={...r,events:[...r.events,event]}
      if(!replayRehearsal(k,next))return fail('binding-conflict')
      rounds[rounds.length-1]=next
    }
    const state={revision:randomUUID(),rounds}, response=view(k,state,roster)
    const bytes=JSON.stringify({v:1,...k,...state,integrity:integrity(k,state)})+'\n'
    if(Buffer.byteLength(bytes)>maxBytes)return fail('context-limit')
    if(before)replaceOwned(dir,filename(k),bytes)
    else {
      try{publishNew(dir,filename(k),bytes)}catch(e){
        if((e as NodeJS.ErrnoException).code==='EEXIST')return fail('binding-conflict')
        throw e
      }
    }
    return response
  }
  return {read,act}
}
