// Renderer chooses only a proposal action and the SHA it saw. Main owns the capability,
// fixed partition, terminal ticket, project/role pins, and per-window lifetime.
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import type {BotConversationKey} from '../../shared/botConversation.ts'
import type {BotRelayProposal} from '../../shared/botRelayProposal.ts'
import type {AgentRole} from '../../shared/types.ts'
import {supportsClaudeFile} from '../../shared/botClaudeFile.ts'
import type {ClaudeFileAction,ClaudeFileView,ClaudeProfileCheck,FileRole} from '../../shared/botClaudeFile.ts'
import type {NodeRunner} from '../nodeBin.ts'
import {quote} from '../../../resources/agent-hooks/native-subscription-batch.mjs'
import {narrowRelayRoles} from './relayBindingStore.ts'
import {BotStoreError,directory,fail,publishNew,readOwned} from './ownedFiles.ts'
import {createFileLedger,readFileLedger,hash,isDigest,isUuid,validModel,fileBody} from './claudeFileLedger.ts'
import {openClaudeRole} from './claudeFileBroker.ts'
import {writeOneDelivery} from './claudeFileWorkspace.ts'
export type ClaudeContext={dir:string;projectRoot:string;stamp:string;proposal:BotRelayProposal;engine:string;roles:readonly AgentRole[];lang:'zh'|'en'}
type Ports={preflight(project:string,readRules:boolean):ClaudeProfileCheck;admit<T>(owner:number,project:string,signal:AbortSignal,work:(grant:AbortSignal)=>Promise<T>):Promise<T>;context(k:BotConversationKey):ClaudeContext|null;platform:string;script:string;runner:NodeRunner;alive(owner:number):boolean;exclusive(k:BotConversationKey):void}
type Ledger=ReturnType<typeof createFileLedger>
type Active={owner:number;role:FileRole;claimed:boolean;command?:string;abort:AbortController;dispose:()=>void}
const end=(s:string)=>['passed','returned','cancelled','interrupted'].includes(s)
export function createClaudeFiles(p:Ports){
 const active=new Map<string,Active>()
 const id=(k:BotConversationKey,r:string)=>JSON.stringify([k.projectId,k.botId,k.conversationId,r])
 function get(k:BotConversationKey,rev:string){
  const c=p.context(k);if(!isUuid(rev)||!c||!supportsClaudeFile(c.engine)||!c.proposal.confirmed||c.proposal.revision!==rev)return fail('binding-conflict')
  const rs=c.roles.filter(r=>r.id==='builder'||r.id==='inspector'),roles=narrowRelayRoles(rs)
  const model=(role:FileRole)=>{const x=rs.find(r=>r.id===role);return {model:x?.model?.claude||'default',effort:x?.effort?.claude||'default'}}
  const pins={project:c.stamp,roles:roles??'',terms:hash(JSON.stringify(c.proposal.details)),builder:model('builder'),inspector:model('inspector')}
  // An unrecognised constraint or user tool exclusion must not be replaced by a broader file grant.
  const gate=p.platform!=='darwin'?'platform':!roles||!isDigest(c.stamp)||!validModel(pins.builder)||!validModel(pins.inspector)||
   c.proposal.details.budgetUsd!==null||rs.some(r=>r.budgetUsd!=null||r.caps?.mcp?.denyServers?.length||r.caps?.mcp?.denyTools?.length||r.raw?.claude?.deny?.length)?'policy':undefined
  return {c,pins,gate} as const
 }
 function profileGate(c:ClaudeContext,readRules:boolean){
  try{const v=p.preflight(c.projectRoot,readRules);if(v==='ready')return undefined
   if(v==='runtime'||v==='role-denied'||v==='rules')return v
  }catch{/* Do not expose private diagnostics or turn probe failure into permission. */}
  return 'unverified' as const
 }
 function refused(r:string,gate:NonNullable<ClaudeFileView['gate']>):ClaudeFileView{return {revision:r,available:false,batch:null,gate}}
 function view(owner:number,k:BotConversationKey,r:string):ClaudeFileView{
  const {c,pins,gate}=get(k,r),l=readFileLedger(c.dir,k,r),a=active.get(id(k,r))
  if(!l){
   if(gate)return refused(r,gate)
   try{p.exclusive(k)}catch(e){return refused(r,e instanceof BotStoreError&&e.code==='binding-conflict'?'other-batch':'batch-unknown')}
   const profile=profileGate(c,false);return profile?refused(r,profile):{revision:r,available:true,batch:null}
  }
  // No profile reads while polling or reopening history. A started batch keeps its transport.
  const changed=JSON.stringify(l.pins)!==JSON.stringify(pins)
  return {revision:r,available:!gate&&!changed,...(gate||changed?{gate:gate??'changed'}:{}),batch:l.snapshot(a?.role),
   ...(!changed&&!gate&&a?.owner===owner&&!a.claimed&&a.command?{command:a.command}:{})}
 }
 async function arm(owner:number,k:BotConversationKey,r:string,role:FileRole,l:Ledger,sha?:string){
  const {c,pins,gate}=get(k,r),key=id(k,r);if(gate||!p.alive(owner))return fail('binding-conflict')
  const dir=directory(c.dir,k.conversationId+'.'+r+'.claude-files'),fname='launch-'+role+'.json',sid=randomUUID(),turn=randomUUID()
  active.get(key)?.dispose()
  const abort=new AbortController();let server:Awaited<ReturnType<typeof openClaudeRole>>|undefined,timer:ReturnType<typeof setTimeout>|undefined,receipt='',finalized=false
  const a:Active={owner,role,claimed:false,abort,dispose(){
   if(active.get(key)===a)active.delete(key);abort.abort();if(timer)clearTimeout(timer);server?.close()
   try{if(receipt&&readOwned(dir,fname,100000).toString()===receipt)fs.unlinkSync(path.join(dir,fname))}catch{/* expired ticket has no server */}
   if(!finalized)try{l.stop('interrupted')}catch{/* already sealed, cancelled or unavailable */}
  }}
  active.set(key,a)
  const live=()=>{try{if(abort.signal.aborted||active.get(key)!==a||!p.alive(owner))return false
    const now=get(k,r);return !now.gate&&c.dir===now.c.dir&&c.projectRoot===now.c.projectRoot&&JSON.stringify(now.pins)===JSON.stringify(pins)
   }catch{return false}}
  const done=()=>{finalized=true;delete a.command;if(timer)clearTimeout(timer);timer=setTimeout(a.dispose,1500);timer.unref()}
  try{
   server=await openClaudeRole({role,live,onClaim(principal){if(!live())return fail('binding-conflict');l.bindPrincipal(role,principal);a.claimed=true},
    onExit:a.dispose,call:async(n,args)=>{
     if(finalized||!live())return fail('binding-conflict')
     const e={thread:sid,turn,call:randomUUID()}
     if(n==='submit_delivery')return p.admit(owner,k.projectId,abort.signal,async grant=>{
      const bytes=await writeOneDelivery(fileBody(args.content),grant,()=>!grant.aborted&&live())
      if(grant.aborted||!live())return fail('binding-conflict');l.write(e,bytes);l.finish('builder',e);done();return {submitted:true,sha256:hash(bytes)}
     })
     if(!isDigest(sha)||args.sha256!==sha)return fail('binding-conflict')
     if(n==='read_approved')return l.readForInspector(e)
     l.verdict(e,sha,args.vote as 'pass'|'return',args.reason as string);l.finish('inspector',e);done();return {recorded:true}
    }})
   if(!live())return fail('binding-conflict')
   const card=c.roles.find(v=>v.id===role)!
   receipt=JSON.stringify({v:1,url:server.url,ticket:server.ticket,session:sid,role,projectRoot:c.projectRoot,lang:c.lang,model:pins[role],contract:card.contract,details:c.proposal.details,sha:sha??null})
   publishNew(dir,fname,receipt)
   const run=p.runner,asNode=run.env?.ELECTRON_RUN_AS_NODE==='1'?['ELECTRON_RUN_AS_NODE=1']:[]
   a.command=['/usr/bin/env','-u','NODE_OPTIONS',...asNode,run.command,...run.args,p.script,path.join(dir,fname)].map(quote).join(' ')
   timer=setTimeout(a.dispose,30*60*1000);timer.unref()
  }catch(e){a.dispose();throw e}
 }
 async function act(owner:number,k:BotConversationKey,r:string,action:ClaudeFileAction,digest?:string){
  if(!p.alive(owner)||!['view','prepare','prepare-with-rules','accept','reject','cancel'].includes(action)||
      (action==='accept'||action==='reject'?!isDigest(digest):digest!==undefined))return fail('invalid-input')
  if(action==='view')return view(owner,k,r)
  const {c,pins,gate}=get(k,r);let l=readFileLedger(c.dir,k,r)
  const key=id(k,r),a=active.get(key);if(a&&a.owner!==owner)return fail('binding-conflict')
  if(action==='cancel'){if(!l)return fail('not-found');l.stop('cancelled');a?.dispose();return view(owner,k,r)}
  if(gate||l&&JSON.stringify(l.pins)!==JSON.stringify(pins))return fail('binding-conflict')
  p.exclusive(k)
  if(action==='prepare'||action==='prepare-with-rules'){
   if(l||!fs.existsSync(p.script))return fail('binding-conflict')
   const profile=profileGate(c,action==='prepare-with-rules');if(profile)return refused(r,profile)
   l=createFileLedger(c.dir,k,r,pins);await arm(owner,k,r,'builder',l)
  }
  else if(!l)return fail('not-found')
  else if(action==='reject'){l.stop('returned',digest);a?.dispose()}
  else{l.approve(digest!);await arm(owner,k,r,'inspector',l,digest)}
  return view(owner,k,r)
 }
 const current=(k:BotConversationKey)=>{const c=p.context(k);return c&&readFileLedger(c.dir,k,c.proposal.revision)}
 return {act,view,claimedRole:(k:BotConversationKey,r:string)=>{const a=active.get(id(k,r));return a?.claimed?a.role:undefined},liveRole:(k:BotConversationKey,r:string)=>active.get(id(k,r))?.role,assertExclusive(k:BotConversationKey){if(current(k))fail('binding-conflict')},assertEditable(k:BotConversationKey){const l=current(k);if(l){const c=p.context(k)!;if(!end(l.snapshot(active.get(id(k,c.proposal.revision))?.role).phase))fail('binding-conflict')}},
 revoke(owner?:number){for(const a of [...active.values()])if(owner===undefined||a.owner===owner)a.dispose()}}
}
