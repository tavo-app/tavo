// Append-only, fixed names inside the already verified Bot partition. A partial publication
// can never turn into permission. In-flight work without its in-memory owner is interrupted.
import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import type {BotConversationKey} from '../../shared/botConversation.ts'
import type {FileArchive,FileBatch,FileModel,FileRole} from '../../shared/botClaudeFile.ts'
import {directory,fail,optional,publishNew,readOwned} from './ownedFiles.ts'
export const hash=(v:Uint8Array|string)=>createHash('sha256').update(v).digest('hex')
export const isDigest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
export const isUuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
export const exact=(o:unknown,keys:string[]):o is Record<string,unknown>=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k))
export const safeWord=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(v)
const wellFormed=(v:string)=>Buffer.from(v,'utf8').toString('utf8')===v
const brief=(v:unknown,max:number):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=max&&wellFormed(v)&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(v)
export const validModel=(m:unknown):m is FileModel=>exact(m,['model','effort'])&&safeWord(m.model)&&/^[a-zA-Z]/.test(m.model)&&['default','low','medium','high','xhigh','max'].includes(String(m.effort))
export type FilePins={project:string;roles:string;terms:string;builder:FileModel;inspector:FileModel}
const pinsOk=(p:unknown):p is FilePins=>exact(p,['project','roles','terms','builder','inspector'])&&[p.project,p.roles,p.terms].every(isDigest)&&validModel(p.builder)&&validModel(p.inspector)
export type FileEventId={thread:string;turn:string;call:string}
const evtOk=(v:unknown):v is FileEventId=>exact(v,['thread','turn','call'])&&[v.thread,v.turn,v.call].every(safeWord)
const sameEvent=(a:FileEventId,b:FileEventId)=>a.thread===b.thread&&a.turn===b.turn&&a.call===b.call
function assert(v:unknown):asserts v {if(!v)fail('damaged')}
const conflict=()=>fail('binding-conflict')
export function fileBody(s:unknown):Buffer{
 if(typeof s!=='string'||!wellFormed(s)||!s.length||Buffer.byteLength(s)>8192)return fail('invalid-input')
 let j;try{j=JSON.parse(s)}catch{return fail('invalid-input')}
 if(!j||typeof j!=='object'||Array.isArray(j))return fail('invalid-input')
 return Buffer.from(s,'utf8')
}
function name(k:BotConversationKey,rev:string){if(!isUuid(k?.botId)||!isUuid(k?.conversationId)||!isUuid(rev))return fail('invalid-input');return k.conversationId+'.'+rev+'.claude-files'}
const parse=(b:Buffer):unknown=>{try{return JSON.parse(b.toString('utf8'))}catch{return fail('damaged')}}
function open(parent:string,k:BotConversationKey,rev:string){
 const segment=name(k,rev),dir=directory(parent,segment)
 const canonical=fs.realpathSync.native(dir),initial=fs.statSync(canonical,{bigint:true})
 const guard=()=>{const now=fs.lstatSync(dir,{bigint:true});if(!now.isDirectory()||now.dev!==initial.dev||now.ino!==initial.ino||fs.realpathSync.native(dir)!==canonical)return fail('unsafe-store')}
 function manifest(){
   guard();const bytes=readOwned(dir,'origin.json',8192),v=parse(bytes);assert(exact(v,['v','id','projectId','botId','conversationId','revision','pins'])&&v.v===1&&isUuid(v.id)&&v.projectId===k.projectId&&v.botId===k.botId&&v.conversationId===k.conversationId&&v.revision===rev&&pinsOk(v.pins))
   return {pins:v.pins,head:hash(bytes)}
 }
 const origin=manifest()
 function actor(role:FileRole){const b=readOwned(dir,role+'-account.json',512),v=parse(b)
   assert(exact(v,['origin','role','principal'])&&v.origin===origin.head&&v.role===role&&isDigest(v.principal))
   return {principal:v.principal,witness:hash(b)}
 }
 function scan(live?:FileRole){
   const {pins,head}=manifest();assert(head===origin.head)
   const batch:FileBatch={phase:live==='builder'?'building':'interrupted',builder:pins.builder,inspector:pins.inspector}
   let stage:'new'|'wrote'|'review'|'approved'|'read'|'verdict'|'end'='new',writer:FileEventId|undefined,reader:FileEventId|undefined,judge:FileEventId|undefined,vote:'pass'|'return'|undefined,note:string|undefined
   let prev=head,count=0,missing=false
   for(let i=1;i<=8;i++){
     const raw=optional(()=>readOwned(dir,'event-'+i+'.json',8192));if(!raw){missing=true;continue}
     assert(!missing&&stage!=='end')
     const r=parse(raw);assert(exact(r,['prev','data'])&&r.prev===prev&&r.data&&typeof r.data==='object');prev=hash(raw);count=i
     const d=r.data as Record<string,unknown>
     if(d.kind==='stop'){
       assert(exact(d,['kind','phase','digest'])&&(d.phase==='cancelled'||d.phase==='interrupted'||d.phase==='returned')&&
          (d.phase==='returned'?stage==='review'&&d.digest===batch.digest:d.digest===null))
       batch.phase=d.phase;stage='end';continue
     }
     if(stage==='new'){
       assert(exact(d,['kind','event','sha','bytes','actor'])&&d.kind==='write'&&d.actor===actor('builder').witness&&evtOk(d.event)&&isDigest(d.sha));const bytes=readOwned(dir,'delivery.json',8192)
       assert(d.bytes===bytes.length&&hash(bytes)===d.sha&&fileBody(bytes.toString('utf8')).equals(bytes))
       writer=d.event;batch.digest=d.sha;batch.size=bytes.length;batch.preview=bytes.toString('utf8');stage='wrote'
     }else if(stage==='wrote'){
       assert(exact(d,['kind','event'])&&d.kind==='builder-complete'&&evtOk(d.event)&&writer&&sameEvent(writer,d.event));stage='review';batch.phase='review'
     }else if(stage==='review'){
       assert(exact(d,['kind','sha'])&&d.kind==='accept'&&d.sha===batch.digest);stage='approved';batch.phase=live==='inspector'?'inspecting':'interrupted'
     }else if(stage==='approved'){
       assert(exact(d,['kind','event','sha','actor'])&&d.kind==='read'&&d.actor===actor('inspector').witness&&actor('inspector').principal===actor('builder').principal&&evtOk(d.event)&&writer&&d.event.thread!==writer.thread&&d.sha===batch.digest);reader=d.event;stage='read';batch.readDigest=batch.digest
     }else if(stage==='read'){
       assert(exact(d,['kind','event','sha','vote','reason'])&&d.kind==='verdict'&&evtOk(d.event)&&reader&&d.event.thread===reader.thread&&d.event.turn===reader.turn&&d.event.call!==reader.call&&d.sha===batch.readDigest&&(d.vote==='pass'||d.vote==='return')&&brief(d.reason,400))
       judge=d.event;vote=d.vote;note=d.reason;stage='verdict'
     }else{
       assert(stage==='verdict'&&exact(d,['kind','event'])&&d.kind==='inspector-complete'&&evtOk(d.event)&&judge&&sameEvent(d.event,judge));stage='end';batch.phase=vote==='pass'?'passed':'returned';batch.reason=note
     }
   }
   return {batch,stage,writer,reader,judge,count,prev}
 }
 const record=(s:ReturnType<typeof scan>,d:object)=>{guard();publishNew(dir,'event-'+(s.count+1)+'.json',JSON.stringify({prev:s.prev,data:d})+'\n')}
 return {
  pins:origin.pins,
  bindPrincipal(role:FileRole,principal:string){guard();if(!isDigest(principal))return conflict()
    if(role==='builder'?scan().stage!=='new':scan().stage!=='approved'||actor('builder').principal!==principal)return conflict()
    publishNew(dir,role+'-account.json',JSON.stringify({origin:origin.head,role,principal}))
  }, snapshot:(live?:FileRole)=>scan(live).batch,
  write(e:FileEventId,source:Uint8Array){const s=scan();if(s.stage!=='new'||!evtOk(e)||source.length>8192)return conflict()
    const witness=actor('builder').witness,b=Buffer.from(source);if(!fileBody(b.toString('utf8')).equals(b))return fail('invalid-input')
    publishNew(dir,'delivery.json',b);const frozen=readOwned(dir,'delivery.json',8192);assert(frozen.equals(b));record(s,{kind:'write',actor:witness,event:e,sha:hash(frozen),bytes:frozen.length})
  },
  finish(role:FileRole,e:FileEventId){const s=scan(),prior=role==='builder'?s.writer:s.judge;if(!prior||!evtOk(e)||!sameEvent(prior,e)||s.stage!==(role==='builder'?'wrote':'verdict'))return conflict()
    record(s,{kind:role+'-complete',event:e})
  },
  approve(sha:string){const s=scan();if(s.stage!=='review'||!isDigest(sha)||s.batch.digest!==sha)return conflict();record(s,{kind:'accept',sha})},
  readForInspector(e:FileEventId){const s=scan();if(s.stage!=='approved'||!evtOk(e)||e.thread===s.writer?.thread)return conflict()
    const witness=actor('inspector');if(witness.principal!==actor('builder').principal)return conflict()
    record(s,{kind:'read',actor:witness.witness,event:e,sha:s.batch.digest});return {content:s.batch.preview!,sha256:s.batch.digest!}
  },
  verdict(e:FileEventId,sha:string,vote:'pass'|'return',reason:string){const s=scan();if(s.stage!=='read'||!evtOk(e)||e.thread!==s.reader?.thread||e.turn!==s.reader?.turn||e.call===s.reader?.call||s.batch.readDigest!==sha||!['pass','return'].includes(vote)||!brief(reason,400))return conflict();record(s,{kind:'verdict',event:e,sha,vote,reason})},
  stop(phase:'cancelled'|'interrupted'|'returned',digest?:string){const s=scan();if(s.stage==='end'||(phase==='returned'?(s.stage!=='review'||digest!==s.batch.digest):digest!==undefined))return conflict();record(s,{kind:'stop',phase,digest:digest??null})}
 }
}
export function createFileLedger(parent:string,k:BotConversationKey,rev:string,pins:FilePins){
 if(!pinsOk(pins))return fail('invalid-input')
 const n=name(k,rev);try{fs.mkdirSync(path.join(parent,n),{mode:0o700})}catch(e){if((e as NodeJS.ErrnoException).code==='EEXIST')return conflict();throw e}
 const dir=directory(parent,n);publishNew(dir,'origin.json',JSON.stringify({v:1,id:randomUUID(),projectId:k.projectId,botId:k.botId,conversationId:k.conversationId,revision:rev,pins})+'\n');return open(parent,k,rev)
}
export function readFileLedger(parent:string,k:BotConversationKey,rev:string){
 if(!optional(()=>directory(parent,name(k,rev))))return null
 return open(parent,k,rev)
}
export function fileArchive(parent:string,k:BotConversationKey,rev:string,live?:FileRole):FileArchive{
 const x=readFileLedger(parent,k,rev)?.snapshot(live);if(!x)return fail('not-found')
 return {kind:'claude-file',state:'recorded',phase:x.phase,...x.digest&&{digest:x.digest},...x.readDigest&&{readDigest:x.readDigest},...x.reason&&{reason:x.reason}}
}
