/** Manual, task-owned test lane. Not a model tool. No raw command or client-selected endpoint. */
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CloudError, parseCloudNode, type CloudNode, type CloudNodeView, type CloudSnapshot } from '../../shared/cloudExecution.ts'
import type { CloudTestEnvironment, CloudTestProfile } from './testScope.ts'
import { evidenceText, tapSummary } from './tapSummary.ts'
import type { CloudTestEvidence, ManualTestResult as Result } from '../../shared/manualCloudTests.ts'

export interface TestOrigin { root:string; ownerKey:string; planId:string; stepId:string }
interface Bind { jobId:string; origin:string; head:string; snapshotDigest:string; presetId:string; presetVersion:number }
type Observation='received'|'unknown'|'stop-unconfirmed'
type Retention=NonNullable<CloudTestEvidence['retention']>
interface Row {finishedAt?:number;retention?:Retention;counts?:CloudTestEvidence['tap'];source:TestOrigin;node:CloudNode;binding:Bind;result?:Result;observation:Observation;stopRequested:boolean;at:number}
interface Deps {
 finished?:(id:string)=>void
 changed?:()=>void
 dir:string;view:(root:string)=>CloudNodeView;profiles:(n:CloudNode)=>CloudTestProfile[]
 rpc:(n:CloudNode,body:Record<string,unknown>,beforeSend?:()=>Promise<void>)=>Promise<unknown>
 snapshot:(root:string,extra:readonly string[],profile:CloudTestProfile,env:CloudTestEnvironment)=>Promise<{snapshot:CloudSnapshot}>
}
type Ticket={source:TestOrigin;node:CloudNode;profile:CloudTestProfile;expires:number}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
const originKey=(s:TestOrigin)=>hash(JSON.stringify([s.root,s.ownerKey,s.planId,s.stepId]))
const uuid=()=>randomBytes(32).toString('hex')
const eq=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
const hex=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
function check(ok:unknown,code:'configuration'|'policy'|'protocol'|'unsupported'|'not-ready'|'pending'='protocol'):asserts ok {
 if(!ok)throw new CloudError(code)
}
function isTerminal(r?:Result){return !!r&&r.state!=='accepted'&&r.state!=='running'}
function parseResult(raw:unknown,b:Bind):Result {
 const v=raw as Result & {protocol:number;binding:Bind}
 check(v&&v.protocol===2&&v.binding&&Object.entries(b).every(([k,x])=>v.binding[k as keyof Bind]===x))
 check(['accepted','running','passed','test-failed','environment-failed','interrupted','timed-out','cancelled'].includes(v.state))
 check(Number.isSafeInteger(v.seq)&&(v.state==='accepted'?v.seq===0:v.state==='running'?v.seq===1:v.seq===1||v.seq===2))
 if(v.state==='passed'||v.state==='test-failed'){
  check(v.seq===2&&Number.isSafeInteger(v.exitCode)&&(v.state==='passed'?v.exitCode===0:v.exitCode!==0)&&typeof v.tail==='string'&&v.tail.length<=16384&&typeof v.truncated==='boolean')
  let tail=v.tail
  // Bound the encoded ledger too (control bytes can expand sixfold in JSON).
  if(Buffer.byteLength(JSON.stringify(tail))>16384){
   const chars=Array.from(tail);let lo=0,hi=chars.length
   while(lo<hi){const mid=(lo+hi)>>>1;if(Buffer.byteLength(JSON.stringify(chars.slice(mid).join('')))<=16384)hi=mid;else lo=mid+1}
   tail=chars.slice(lo).join('')
  }
  return {state:v.state,seq:v.seq,exitCode:v.exitCode,tail,truncated:v.truncated||tail!==v.tail}
 }
 return {state:v.state,seq:v.seq}
}
function phase(r:Row,now=Date.now()):Retention|undefined{
 if(!r.finishedAt||!isTerminal(r.result))return
 const age=(now-r.finishedAt)/86400000
 return r.retention==='summary-expired'||age>=30?'summary-expired':r.retention==='log-expired'||age>=7?'log-expired':undefined
}
function safeView(r:Row){
 const result=r.result?{...r.result}:undefined
 if(result?.tail&&phase(r)){result.tail='';result.truncated=true}
 return {id:r.binding.jobId,planId:r.source.planId,stepId:r.source.stepId,presetId:r.binding.presetId,head:r.binding.head,
  snapshotDigest:r.binding.snapshotDigest,observation:r.observation,result,at:r.at}
}
export class ManualTestRuns {
 private readonly deps:Deps
 private rows:Row[]=[]
 private tickets=new Map<string,Ticket>()
 private busy=new Set<string>()
 private reads=new Map<string,Promise<ReturnType<typeof safeView>>>()
 private cadence=new Map<string,{next:number;delay:number}>()
 private sweeping=false
 private invalid=false
 constructor(deps:Deps){
  this.deps=deps
  try{
   const ledger=this.file()
   if(!fs.existsSync(ledger))return
   const sb=fs.lstatSync(ledger)
   check(sb.isFile()&&sb.size<=32*1024*1024&&(process.platform==='win32'||(sb.uid===process.getuid?.()&&(sb.mode&0o077)===0)),'configuration')
   const list:Row[]=JSON.parse(fs.readFileSync(ledger,'utf8'));check(Array.isArray(list)&&list.length<=1000)
   const seen=new Set<string>()
   this.rows=list.map(r=>{
    const n=parseCloudNode(r.node),s=r.source,b=r.binding
    check(s&&[s.root,s.ownerKey,s.planId,s.stepId].every(v=>typeof v==='string'&&v.length>0)&&n.project===s.root&&hex(b.jobId)&&!seen.has(b.jobId)&&b.origin===originKey(s)&&hex(b.snapshotDigest)&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(b.head))
    check(['received','unknown','stop-unconfirmed'].includes(r.observation)&&typeof r.stopRequested==='boolean'&&Number.isSafeInteger(r.at))
    if(r.result)r.result=parseResult({...r.result,protocol:2,binding:b},b)
    if(r.finishedAt!==undefined)check(Number.isSafeInteger(r.finishedAt)&&r.finishedAt>0&&isTerminal(r.result))
    if(r.retention!==undefined)check(!!r.finishedAt&&['log-expired','summary-expired'].includes(r.retention))
    if(r.counts){const c=r.counts;check(r.retention==='log-expired'&&[c.total,c.passed,c.failed,c.cancelled,c.todo,c.skipped].every(x=>Number.isSafeInteger(x)&&x>=0)&&c.total===c.passed+c.failed+c.skipped+c.todo+c.cancelled&&(c.firstFailure===undefined||typeof c.firstFailure==='string'&&c.firstFailure.length<=200))}
    seen.add(b.jobId);return {...r,node:n}
   })
  }catch{this.invalid=true}
 }
 private file(){return path.join(this.deps.dir,'manual-cloud-test-runs.json')}
 private persist(){
  const tmp=this.file()+'.'+uuid()+'.tmp'
  try{
   const fd=fs.openSync(tmp,'wx',0o600)
   try{fs.writeFileSync(fd,JSON.stringify(this.rows));fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
   fs.renameSync(tmp,this.file())
   if(process.platform!=='win32'){
    const dir=fs.openSync(this.deps.dir,'r');try{fs.fsyncSync(dir)}finally{fs.closeSync(dir)}
   }
  }catch{this.invalid=true;throw new CloudError('configuration')}
 }
 private valid(){check(!this.invalid,'configuration')}
 private live(source:TestOrigin,preset:string){
  this.valid();const v=this.deps.view(source.root)
  check(v.ready&&!v.disabled&&v.node&&v.node.project===source.root,'not-ready')
  const p=this.deps.profiles(v.node).find(x=>x.id===preset);check(p,'policy')
  return {node:v.node,profile:p}
 }
 profiles(source:Pick<TestOrigin,'root'>){
  this.valid();const v=this.deps.view(source.root)
  return v.ready&&!v.disabled&&v.node?.project===source.root?this.deps.profiles(v.node).map(p=>({id:p.id,version:p.version})):[]
 }
 preview(source:TestOrigin,preset:string){
  const {node,profile}=this.live(source,preset)
  for(const [k,v] of this.tickets)if(v.expires<=Date.now())this.tickets.delete(k)
  check(this.tickets.size<128,'pending')
  const id=uuid(),expires=Date.now()+120000
  this.tickets.set(id,structuredClone({source,node,profile,expires}))
  return {id,expires,presetId:profile.id,version:profile.version,entry:profile.entry,files:[...profile.files],node:node.transport.alias,nodeVersion:profile.nodeVersion,maxSeconds:600}
 }
 private owned(source:TestOrigin,id:string){
  this.valid();const row=this.rows.find(x=>x.binding.jobId===id)
  check(row&&row.binding.origin===originKey(source),'policy');return row
 }
 list(source:TestOrigin){this.valid();return this.rows.filter(r=>r.binding.origin===originKey(source)).map(safeView)}
 /** Local-only projection; binds to the durable module, never an ac-N or a title. */
 evidence(owner:Pick<TestOrigin,'root'|'ownerKey'>):CloudTestEvidence[]{
  this.valid();if(!/^node:[\w-]{1,160}$/.test(owner.ownerKey))return []
  return this.rows.filter(r=>r.source.root===owner.root&&r.source.ownerKey===owner.ownerKey).map(r=>{
   const v=safeView(r),result=v.result,retention=phase(r),tap=retention==='summary-expired'?undefined:r.counts??(r.result?tapSummary(r.result):undefined)
   // A short locally redacted failure excerpt, never a whole log or executable markup.
   const excerpt=!retention&&!tap&&result?.state==='test-failed'&&result.tail?evidenceText(result.tail).split('\n').slice(-3).join('\n').slice(-320):undefined
   return {id:v.id,planId:v.planId,stepId:v.stepId,presetId:v.presetId,at:v.at,head:v.head,snapshotDigest:v.snapshotDigest,
    state:v.observation!=='received'?v.observation:result?.state??'unknown',exitCode:result?.exitCode,
    tap,excerpt,retention,truncated:!retention&&result?.truncated}
  })
 }
 /** Notification callback only, never exposed as a renderer ID lookup. */
 notificationTarget(id:string){
  this.valid()
  const r=this.rows.find(x=>x.binding.jobId===id&&isTerminal(x.result))
  if(!r)return
  const run=this.evidence(r.source).find(x=>x.id===id)
  return run?{root:r.source.root,nodeId:r.source.ownerKey.slice(5),run}:undefined
 }
 orphanIndex(root:string,existing:ReadonlySet<string>){
  this.valid()
  return this.rows.filter(r=>r.source.root===root&&/^node:[\w-]+$/.test(r.source.ownerKey)&&!existing.has(r.source.ownerKey.slice(5))).slice(-20).reverse().map(r=>({
    id:r.binding.jobId,at:r.at,state:r.observation!=='received'?r.observation:r.result?.state??'unknown' as const
  }))
 }
 /** A periodic status-only sweep, including after restart. No probe, snapshot, cancel, model,
  * or submit; manual status remains available after revocation, automatic SSH does not. */
 async reconcilePending(now=Date.now()):Promise<void>{
  this.valid();if(this.sweeping)return
  this.sweeping=true
  try{
   // Only new terminal observations have finishedAt. Existing pre-A3 receipts
   // have no trustworthy terminal time; do not age them against submission time.
   let compacted=false
   for(const r of this.rows){
    const next=phase(r,now)
    if(!next||next===r.retention)continue
    const result=r.result!
    r.counts=next==='log-expired'?tapSummary(result):undefined
    if(result.tail!==undefined){result.tail='';result.truncated=true}
    r.retention=next;compacted=true
   }
   if(compacted){this.persist();this.deps.changed?.()}
   const due=this.rows.filter(r=>!isTerminal(r.result)&&!this.busy.has(r.source.root)&&(this.cadence.get(r.binding.jobId)?.next??0)<=now)
    .sort((a,b)=>(this.cadence.get(a.binding.jobId)?.next??0)-(this.cadence.get(b.binding.jobId)?.next??0))
   let contacted=0
   for(const r of due){
    const id=r.binding.jobId,n=r.node
    const permitted=()=>{const v=this.deps.view(r.source.root);return v.ready&&!v.disabled&&v.node?.id===n.id&&v.node.revision===n.revision&&v.node.project===n.project&&eq(v.node.transport,n.transport)}
    try{
     if(!permitted())continue
     await this.query(r,async()=>{check(permitted(),'policy')})
     const delay=r.observation==='unknown'||r.observation==='stop-unconfirmed'?Math.min(300000,(this.cadence.get(id)?.delay??10000)*2):20000
     if(isTerminal(r.result))this.cadence.delete(id);else this.cadence.set(id,{next:now+delay,delay})
     if(++contacted===4)break
    }catch{this.cadence.set(id,{next:now+60000,delay:60000})}
   }
  }finally{this.sweeping=false}
 }
 private query(r:Row,beforeSend?:()=>Promise<void>){
  const id=r.binding.jobId
  const existing=this.reads.get(id);if(existing)return existing
  const pending=this.contact(r,{protocol:2,action:'test_status',binding:r.binding},beforeSend).finally(()=>this.reads.delete(id))
  this.reads.set(id,pending);return pending
 }
 async submit(source:TestOrigin,id:string,stillAuthorized:()=>Promise<boolean>=async()=>true){
  this.valid()
  if(this.rows.some(r=>r.binding.jobId===id))return this.status(source,id)
  const t=this.tickets.get(id)
  check(t&&originKey(t.source)===originKey(source),'policy')
   if(Date.now()>=t.expires)throw new CloudError('expired')
  const checkGrant=()=>{
   const now=this.live(source,t.profile.id)
   if(Date.now()>=t.expires)throw new CloudError('expired')
   check(eq(now.node,t.node)&&eq(now.profile,t.profile),'policy')
  }
  const guard=()=>{
   checkGrant();check(this.rows.length<1000&&!this.rows.some(r=>r.source.root===source.root&&!isTerminal(r.result)),'pending')
  }
  guard();check(!this.busy.has(source.root),'pending');this.busy.add(source.root)
  try{
   const b=await this.deps.rpc(t.node,{protocol:2,action:'test_probe',presetId:t.profile.id,presetVersion:t.profile.version}) as Record<string,unknown>
   check(b&&b.protocol===2&&b.ready===true&&b.presetId===t.profile.id&&b.presetVersion===t.profile.version&&b.nodeVersion===t.profile.nodeVersion&&b.maxSeconds===600&&b.dependencies==='builtin-only'&&hex(b.lockSha256),'unsupported')
   guard()
   const env:CloudTestEnvironment={nodeVersion:t.profile.nodeVersion,lockSha256:b.lockSha256 as string,dependencies:'builtin-only'}
   const {snapshot}=await this.deps.snapshot(source.root,t.node.includeFiles,t.profile,env)
   check(await stillAuthorized(),'policy');guard()
   const binding:Bind={jobId:id,origin:originKey(source),head:snapshot.head,snapshotDigest:snapshot.digest,presetId:t.profile.id,presetVersion:t.profile.version}
   const row:Row={source:{...source},node:{...t.node,includeFiles:[]},binding,at:Date.now(),observation:'unknown',stopRequested:false}
   const futureBytes=this.rows.reduce((n,r)=>n+(!isTerminal(r.result)?17000:0),17000)
   check(Buffer.byteLength(JSON.stringify([...this.rows,row]))+futureBytes<32*1024*1024,'pending')
   this.rows.push(row);this.persist();this.deps.changed?.();this.tickets.delete(id)
   return await this.contact(row,{protocol:2,action:'test_submit',binding,nodeVersion:env.nodeVersion,lockSha256:env.lockSha256,snapshot},async()=>{check(await stillAuthorized(),'policy');checkGrant()})
  }finally{this.busy.delete(source.root)}
 }
 private async contact(row:Row,body:Record<string,unknown>,beforeSend?:()=>Promise<void>){
  const started=row.result
  let receipt:unknown
  try{receipt=await this.deps.rpc(row.node,body,beforeSend)}catch{/* unknown: never submit again */}
  const prior=row.result,seen=row.observation
  try{
   const result=parseResult(receipt,row.binding)
   const prev=row.result
   if(!prev||result.seq>prev.seq&&!isTerminal(prev)){row.result=result}
   else if(result.seq<prev.seq)return safeView(row) // older response racing a refresh
   else if(!eq(prev,result))throw new CloudError('protocol')
   row.observation=row.stopRequested&&!isTerminal(row.result)?'stop-unconfirmed':'received'
  }catch{
   if(row.result===started&&!isTerminal(row.result))row.observation=row.stopRequested?'stop-unconfirmed':'unknown'
  }
  if(row.result!==prior&&isTerminal(row.result)&&!row.finishedAt)row.finishedAt=Date.now()
  if(row.result!==prior||row.observation!==seen){
   this.persist();this.deps.changed?.()
   if(!isTerminal(prior)&&isTerminal(row.result))this.deps.finished?.(row.binding.jobId)
  }
  return safeView(row)
 }
 async status(source:TestOrigin,id:string){
  const r=this.owned(source,id);return isTerminal(r.result)?safeView(r):this.query(r)
 }
 async cancel(source:TestOrigin,id:string){
  const r=this.owned(source,id);if(isTerminal(r.result))return safeView(r)
  if(!r.stopRequested||r.observation!=='stop-unconfirmed'){r.stopRequested=true;r.observation='stop-unconfirmed';this.persist();this.deps.changed?.()}
  return this.contact(r,{protocol:2,action:'test_cancel',binding:r.binding})
 }
}
