// Append-only native dispatch observations. The outbox record ("issue") is durable *before*
// any potentially external start; absence of a post-start acknowledgement never implies non-execution.
// No executable, credentials, raw paths, file bytes or restart authorization may go in this book.
import fs from 'node:fs';import {createHash} from 'node:crypto'
import {createTaskTrace,idOK,type TraceEntry} from './relayTaskTrace.ts'
import {safeArtifactNames} from './relayArtifacts.ts'
import {publishNew,readOwned,fail} from './ownedFiles.ts'
import type {BotConversationKey} from '../../shared/botConversation.ts'
export type JournalScope=BotConversationKey&{runId:string;revision:string;baseCommit:string;files:string[]}
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
function location(dir:string,k:JournalScope){
 if(![k.runId,k.revision,k.botId,k.conversationId].every(idOK)||typeof k.projectId!=='string'||!k.projectId||!safeArtifactNames(k.files)||
 !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(k.baseCommit))return fail('invalid-input')
 const real=fs.realpathSync(dir),sig=()=>{const s=fs.lstatSync(real,{bigint:true});if(!s.isDirectory()||fs.realpathSync(dir)!==real)return fail('unsafe-store');return [s.dev,s.ino].join(':')},stamp=sig()
 const check=()=>{if(sig()!==stamp)return fail('unsafe-store')},prefix=k.runId+'.work-v1-',head=prefix+'head.json'
 const seed=digest(['work-journal.v1',k.projectId,k.botId,k.conversationId,k.revision,k.runId,k.baseCommit,k.files])
 const sync=()=>{const fd=fs.openSync(real,'r');try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)}}
 return {real,check,prefix,head,seed,sync,issuePrefix:k.runId+'.issue-fence-v1-'}
}
const numbered=(n:number)=>String(n).padStart(3,'0')+'.json'
export function createDispatchJournal(dir:string,k:JournalScope){
 const l=location(dir,k);l.check();publishNew(l.real,l.head,JSON.stringify({v:1,scope:l.seed}));l.sync();l.check()
 let last=l.seed,n=0
 const trace=createTaskTrace(k.baseCommit,k.files,(record:TraceEntry)=>{
  l.check();const seq=n+1,hash=digest([seq,last,record])
  // Atomic create-if-absent and fsync of BOTH file and directory, not a read-then-overwrite lease.
  // A separate one-shot start fence survives a missing final event. A partial write is
  // deliberately ambiguous on restart, never evidence that it is safe to launch again.
  if(record.event.kind==='issue'||record.event.kind==='decide'){publishNew(l.real,l.issuePrefix+record.event.kind+'-'+record.attempt.dispatchId+'.json',JSON.stringify([l.seed,seq,hash]));l.sync();l.check()}
  publishNew(l.real,l.prefix+numbered(seq),JSON.stringify({seq,prev:last,record,hash}));l.sync();l.check();last=hash;n=seq
 })
 return {trace,head:()=>last}
}
export function readDispatchJournal(dir:string,k:JournalScope){
 const l=location(dir,k);l.check()
 if(readOwned(l.real,l.head,128).toString()!==JSON.stringify({v:1,scope:l.seed}))return fail('damaged')
 const names=fs.readdirSync(l.real),fences=new Set(names.filter(f=>f.startsWith(l.issuePrefix)))
 const list=names.filter(f=>f.startsWith(l.prefix)&&f!==l.head).sort()
 if(list.length>72||fences.size>72)return fail('damaged')
 const trace=createTaskTrace(k.baseCommit,k.files);let last=l.seed
 for(const [i,file] of list.entries()){
  const seq=i+1;if(file!==l.prefix+numbered(seq))return fail('damaged')
  let e;try{e=JSON.parse(readOwned(l.real,file,16*1024).toString())}catch{return fail('damaged')}
  if(!e||Object.keys(e).length!==4||e.seq!==seq||e.prev!==last||!e.record||e.hash!==digest([seq,last,e.record]))return fail('damaged')
  try{trace.restore(e.record)}catch{return fail('damaged')}
  if(e.record.event.kind==='issue'||e.record.event.kind==='decide'){
    const f=l.issuePrefix+e.record.event.kind+'-'+e.record.attempt.dispatchId+'.json'
    if(!fences.delete(f)||readOwned(l.real,f,256).toString()!==JSON.stringify([l.seed,seq,e.hash]))return fail('damaged')
  }
  last=e.hash
 }
 if(fences.size)return fail('damaged');l.check();return {tasks:trace.view(),head:last}
}
