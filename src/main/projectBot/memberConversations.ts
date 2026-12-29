// Each restricted member owns a single addressed inbox and one managed process. Only the
// coordinator can post. Opening the inbox in either UI never creates a process or grants a send.
import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import type {BotConversationKey} from '../../shared/botConversation.ts'
import {planNeeds,planRunAt,planUuid,type PlanRecord} from '../../shared/botCoordinatorPlan.ts'
import {directedMemberPacket,memberPacket,type BotMemberConversation,type MemberDelivery,type MemberInputs,type MemberMemoryPin} from '../../shared/botMemberConversation.ts'
import {validDirectedIssue,type DirectedIssue} from '../../shared/botDirectedRepair.ts'
import {workText} from '../../shared/botTextWork.ts'
import {directory,fail,optional,publishNew,readOwned,replaceOwned} from './ownedFiles.ts'
import type {createConversationStore} from './conversationStore.ts'
import type {WorkerPortV1,Work,WorkerInvocation} from './orchestrationPorts.ts'

import type {FixedMemoryRecipient} from './projectMemory.ts'
import {isMemorySource,memoryFields} from './memoryEvidence.ts'
type Key=BotConversationKey
export type MemberRecall=(k:Pick<Key,'projectId'|'botId'>,pin:FixedMemoryRecipient,query:string)=>(MemberMemoryPin&{fact:string;scope:string})[]
type Stamp={v:1;engine:string;input:string;output?:string;issue?:string;pins?:MemberMemoryPin[]}
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const sha=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
const engineOk=(v:unknown):v is string=>typeof v==='string'&&/^[\w-]{1,64}$/.test(v)
const conflict=()=>fail('binding-conflict')
function stamp(dir:string,id:string):Stamp|null {
  const bytes=optional(()=>readOwned(dir,id+'.json',4096))
  if(!bytes)return null
  let v;try{v=JSON.parse(bytes.toString('utf8'))}catch{return fail('damaged')}
  if(!v||Object.keys(v).some(k=>!['v','engine','input','output','issue','pins'].includes(k))||v.v!==1||!engineOk(v.engine)||!sha(v.input)||(v.output!==undefined&&!sha(v.output))||(v.issue!==undefined&&(!v.output||!sha(v.issue))))return fail('damaged')
  if(v.pins!==undefined&&(!Array.isArray(v.pins)||!v.pins.length||v.pins.length>3||v.pins.some((p:unknown)=>!memoryFields(p,['id','version','source'])||!planUuid(p.id)||!sha(p.version)||!isMemorySource(p.source))))return fail('damaged')
  return v
}
const issueDigest=(input:string,issue:DirectedIssue|undefined)=>issue?digest(['review-issue-v1',input,issue.target,issue.criterion,issue.reason]):undefined
// Rewind only the superseded slots, to their original receipts. Other final slots are
// harmless here: a historic inbox can only read its signed, direct predecessors.
function *previousAttempts(p:PlanRecord){
  let snapshot=p
  for(let j=(p.repairs?.length??0)-1;j>=0;j--){
    const repair=p.repairs![j],earlier=p.repairs!.slice(0,j)
    snapshot={...snapshot,repairs:earlier,runs:[...snapshot.runs.filter(r=>r.index!==repair.target&&r.index!==repair.reviewer),...repair.prior]}
    yield {snapshot,repair}
  }
}
const sameKey=(a:Key,b:Key)=>a.projectId===b.projectId&&a.botId===b.botId&&a.conversationId===b.conversationId
export function createMemberConversations(store:ReturnType<typeof createConversationStore>,recall?:MemberRecall){
  const active=new Map<string,{key:Key;source:string;rev:string;owner:number;signal:AbortSignal;view:BotMemberConversation}>()
  function locate(k:Key,source:string,rev:string,id:string,allowHistory=false){
    if(![source,rev,id].every(planUuid))return fail('invalid-input')
    const c=store.read(k,'observe'),p=c?.turns.find(t=>t.requestId===source)?.proposal
    if(!p||p.rev!==rev)return conflict()
    const index=p.runs.findIndex(r=>r.id===id)
    if(index>=0)return {p,index:p.runs[index].index??index}
    if(allowHistory)for(const {snapshot,repair} of previousAttempts(p)){
      const r=repair.prior.find(r=>r.id===id)
      if(r&&r.index!==undefined)return {p:snapshot,index:r.index}
    }
    return conflict()
  }
  // One small manifest per real inbox. Refer to the verified parent turn for the bytes;
  // the member address, dependency, input and output remain sealed without another full transcript.
  function inspect(k:Key,source:string,p:PlanRecord,i:number,engine:string,dir:string,pins?:MemberMemoryPin[]){
    if(p.body.format==='workflow-dag-v1'){verifyRepairs(k,source,p,dir);return dagReader(k,source,p,dir).inspect(i,engine,pins)}
    const step=p.body.steps[i],r=p.runs[i],prior=step.after===0?p.runs[0]:undefined
    const from=prior?{id:prior.id,role:p.body.steps[0].role}:undefined
    if(step.after===0){
      if(i!==1||!prior||!['delivered','passed'].includes(prior.state)||!workText(prior.text))return conflict()
      const first=stamp(dir,prior.id)
      if(!first||first.input!==fingerprint(k,source,p,0,first.engine,first.pins)||first.output!==digest([prior.state,prior.text]))return conflict()
    }
    const packet=memberPacket(p.body,i,prior?.text,p.context?.brief)
    const view:BotMemberConversation={id:r.id,role:step.role,engine,model:p.workers?.[i]?.model??p.params.model,state:r.state,packet,inputs:{memory:pins??[],...(prior&&{upstream:{run:prior.id,revision:p.rev,digest:digest([prior.state,prior.text])}})},...(from&&{from}),live:false,submitted:false}
    return {view,input:fingerprint(k,source,p,i,engine,pins)}
  }
  // Only memoize within one synchronous read. A member never trusts an ancestor seal cached
  // across a preflight/launch/restart. Iterative traversal also works on very deep saved graphs.
  function dagReader(k:Key,source:string,p:PlanRecord,dir:string){
    if(!p.workflow)return conflict()
    const runs=new Map(p.runs.map(r=>[r.index,r])),verified=new Map<number,string>()
    const project=(i:number,engine:string,pins?:MemberMemoryPin[])=>{
      const step=p.body.steps[i],r=runs.get(i);if(!step||!r)return conflict()
      const deliveries:MemberDelivery[]=[],upstreams:NonNullable<MemberInputs['upstreams']>=[]
      for(const n of planNeeds(p.body,i)){
        const prev=runs.get(n),output=verified.get(n)
        if(!output||!prev||!workText(prev.text))return conflict()
        const role=p.body.steps[n].role
        deliveries.push({index:n,role,text:prev.text});upstreams.push({index:n,role,run:prev.id,revision:p.rev,digest:output})
      }
      const packet=directedMemberPacket(p,i,deliveries)
      const involved=p.repairs?.filter(x=>x.target===i||x.reviewer===i)
        .map(x=>[x.target,x.reviewer,...x.prior.map(v=>v.id)])
      const input=digest([2,k.projectId,k.botId,k.conversationId,source,p.rev,p.workflow,p.guard,i,r.id,step.role,engine,p.params,p.workers?.[i]??null,upstreams,packet,pins??[],...(p.repairVersion===1?[1,involved??[]]:[])])
      const view:BotMemberConversation={id:r.id,role:step.role,engine,model:p.workers?.[i]?.model??p.params.model,state:r.state,packet,
        inputs:{memory:pins??[],...(upstreams.length?{upstreams}:{})},live:false,submitted:false}
      return {input,view}
    }
    const verify=(goals:readonly number[])=>{
      const path=new Set<number>()
      for(const n of goals){
        const stack=[{i:n,exit:false}]
        while(stack.length){
          const {i,exit}=stack.pop()!;if(verified.has(i))continue
          if(!p.body.steps[i])return conflict()
          if(exit){
            const r=runs.get(i)
            if(!r||!['delivered','passed'].includes(r.state)||!workText(r.text))return conflict()
            const sealed=stamp(dir,r.id),output=digest([r.state,r.text])
            if(!sealed||sealed.issue!==undefined||sealed.output!==output||sealed.input!==project(i,sealed.engine,sealed.pins).input)return conflict()
            verified.set(i,output);path.delete(i);continue
          }
          if(path.has(i))return conflict()
          path.add(i);stack.push({i,exit:true})
          for(const j of planNeeds(p.body,i)){if(!verified.has(j))stack.push({i:j,exit:false})}
        }
      }
    }
    return {verify,inspect(i:number,engine:string,pins?:MemberMemoryPin[]){verify(planNeeds(p.body,i));return project(i,engine,pins)}}
  }
  // Before a fresh send or resume, authenticate the displaced target and reviewer, not
  // merely the current leaves. A report cannot turn its own unsealed reason into a task.
  function verifyRepairs(k:Key,source:string,p:PlanRecord,dir:string){
    for(const {snapshot,repair} of previousAttempts(p)){
      const [prior,review]=repair.prior
      const issue={target:repair.target,criterion:repair.criterion,reason:repair.reason}
      if(prior.index!==repair.target||review.index!==repair.reviewer||review.state!=='returned'||
        !prior.submitted||!review.submitted||!workText(review.text)||!isDeepStrictEqual(review.issue,issue))return conflict()
      const reader=dagReader(k,source,snapshot,dir),s=stamp(dir,review.id)
      reader.verify([repair.target])
      if(!s||s.output!==digest([review.state,review.text])||s.issue!==issueDigest(s.input,issue)||
        s.input!==reader.inspect(repair.reviewer,s.engine,s.pins).input)return conflict()
    }
  }
  function verifyCompleted(k:Key,source:string,p:PlanRecord){
    if(p.phase!=='paused'||p.body.format!=='workflow-dag-v1')return conflict()
    if(!p.runs.length&&!p.repairs?.length)return  // A clean restart between the grant and the very first admission.
    const d=directory(root(k),'members')
    verifyRepairs(k,source,p,d)
    dagReader(k,source,p,d).verify(p.runs.map(r=>r.index??-1))
  }
  function fingerprint(k:Key,source:string,p:PlanRecord,i:number,engine:string,pins?:MemberMemoryPin[]){
    const prev=p.body.steps[i].after===0?p.runs[0]:undefined
    return digest([1,k.projectId,k.botId,k.conversationId,source,p.rev,i,p.runs[i].id,p.body.steps[i].role,p.guard,engine,p.params.model,p.params.effort??null,
      prev?.id??null,memberPacket(p.body,i,prev?.text,p.context?.brief),...(p.workers?[p.workers[i]]:[]),...(pins?[pins]:[])])
  }
  function root(k:Key){return store.historyIndex(k)?.dir??fail('not-found')}
  function readMember(owner:number,k:Key,source:string,rev:string,id:string):BotMemberConversation|null {
    const live=active.get(id)
    if(live&&!live.signal.aborted&&live.owner===owner&&live.source===source&&live.rev===rev&&sameKey(live.key,k))return structuredClone(live.view)
    const {p,index}=locate(k,source,rev,id,true),dir=optional(()=>directory(root(k),'members'))
    if(!dir)return null
    const s=stamp(dir,id);if(!s)return null // old receipts remain readable, never promoted to members
    const {input,view}=inspect(k,source,p,index,s.engine,dir,s.pins)
    if(input!==s.input)return conflict()
    const run=planRunAt(p,index)!
    if(run.text!==undefined){
      if(s.output!==digest([run.state,run.text])||s.issue!==issueDigest(input,run.issue))return conflict()
      view.text=run.text;view.submitted=true
    }
    return view
  }

  async function deliver(driver:WorkerPortV1,work:Work,ctx:WorkerInvocation,events?:{fault:()=>void;returned:(text:string,issue?:DirectedIssue)=>void}){
    try{
      const {projectId,botId,conversationId,source,rev,run:id,index}=ctx.key,k={projectId,botId,conversationId}
      if(active.has(id)||ctx.signal.aborted||!engineOk(driver.engineId))return conflict()
      const current=()=>{
        const found=locate(k,source,rev,id)
        if(found.p.phase!=='running'||found.index!==index||planRunAt(found.p,index)?.state!=='running'||ctx.signal.aborted)return conflict()
        return found.p
      }
      const p=current(),dir=directory(root(k),'members',true)
      const query=[work.role,p.body.task,p.body.steps[index].instruction,p.body.steps[index].deliverable].join(' ')
      const recipient=()=>driver.fixedRecipient?.(ctx)??null
      const held=recipient()
      const facts=()=>held&&recall?recall({projectId,botId},held,query):[]
      const selected=facts(),pins=selected.map(({id,version,source})=>({id,version,source}))
      const {input,view}=inspect(k,source,p,index,driver.engineId,dir,pins.length?pins:undefined)
      if(view.role!==work.role||!isDeepStrictEqual(view.packet,work.packet))return conflict()
      const packetFor=(inbox:BotMemberConversation)=>({...inbox.packet,...(selected.length?{projectMemory:selected.map(({fact,scope})=>({fact,scope}))}:{})})
      if(p.body.format==='workflow-dag-v1'&&Buffer.byteLength(JSON.stringify(packetFor(view)),'utf8')>64*1024)return fail('invalid-input')
      const initial:Stamp={v:1,engine:driver.engineId,input,...(pins.length?{pins}:{})}
      // Exclusive durable delivery precedes *both* budget consumption and process launch. An
      // ambiguous/crashed submission cannot be retried by opening history or delivering twice.
      publishNew(dir,id+'.json',JSON.stringify(initial))
      const inbox=()=>{
        // Re-resolve the owned directory after every async boundary, before read/replace.
        if(directory(root(k),'members')!==dir)return conflict()
        const s=stamp(dir,id)
        if(!s||s.output||s.input!==input||s.engine!==driver.engineId)return conflict()
        const v=inspect(k,source,current(),index,s.engine,dir,s.pins)
        if(v.input!==input)return conflict()
        return v.view
      }
      const member=inbox();member.live=true
      const session={key:k,source,rev,owner:ctx.owner,signal:ctx.signal,view:member};active.set(id,session)
      const forget=()=>active.delete(id);ctx.signal.addEventListener('abort',forget,{once:true})
      try{
        // The receiver reads the sealed inbox, not the coordinator's in-memory copy. Its
        // own process is the worker. No second pane/CLI is launched for presentation.
        const end=await driver.runOnce({role:member.role,packet:packetFor(member),system:work.system},{...ctx,
          beforeSubmit(){if(active.get(id)!==session||ctx.signal.aborted)return conflict()
            try{if(member.submitted)return conflict();inbox()
            // A revocation, edit or switched recipient while queued blocks the physical launch. No widening.
            if(selected.length){const now=facts()
              if(!isDeepStrictEqual(recipient(),held)||!selected.every(a=>now.some(b=>a.id===b.id&&a.version===b.version)))return conflict()
            }
            ctx.beforeSubmit();member.submitted=true}catch(err){events?.fault();throw err}},
          onText(text){if(member.submitted&&!ctx.signal.aborted&&active.get(id)===session&&member.role!=='inspector'&&workText(text))member.partial=text}
        })
        if(!member.submitted||!workText(end.text)||(member.role==='inspector'?(end.kind!=='review'||!['pass','return'].includes(end.verdict)):end.kind!=='delivery'))return conflict()
        inbox()
        const state=end.kind==='delivery'?'delivered':end.verdict==='pass'?'passed':'returned'
        const issue=end.kind==='review'?end.issue:undefined
        if(issue!==undefined&&(p.repairVersion!==1||state!=='returned'||!validDirectedIssue(issue)||
          !view.packet.deliveries?.some(d=>d.index===issue.target&&d.role!=='inspector'&&d.criterion===issue.criterion)))return conflict()
        replaceOwned(dir,id+'.json',JSON.stringify({...initial,output:digest([state,end.text]),...(issue&&{issue:issueDigest(input,issue)})}))
        if(state==='returned')events?.returned(end.text,issue)
        return end
      }finally{ctx.signal.removeEventListener('abort',forget);active.delete(id)}
    }catch(err){events?.fault();throw err}
  }
  return {deliver,readMember,verifyCompleted}
}
