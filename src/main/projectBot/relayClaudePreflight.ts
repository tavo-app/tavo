// Diagnostic only: this module has no model transport, dispatch port, budget grant or FS capability.
import { createHash } from 'node:crypto'
import type { AgentRole } from '../../shared/types.ts'
import type { BotRelayClaudePreflight } from '../../shared/botRelayProposal.ts'
const digest=(items:unknown[])=>createHash('sha256').update(JSON.stringify(items)).digest('hex')
export type ClaudeProbeContext={stamp:string;overridden:boolean}
export type ClaudeObservation={account:'identified'|'signed-out'|'unknown';service:BotRelayClaudePreflight['service'];identity:string}
const clean=(v:unknown,max=512):v is string=>typeof v==='string'&&!!v.trim()&&v===v.trim()&&v.length<=max&&!/[\u0000-\u001f\u007f-\u009f]/.test(v)

export function observeClaudeStatus(stdout:string):ClaudeObservation|null{
  if(typeof stdout!=='string'||Buffer.byteLength(stdout)>16*1024)return null
  try{
    const j=JSON.parse(stdout)
    if(!j||typeof j.loggedIn!=='boolean')return null
    if(!j.loggedIn)return {account:'signed-out',service:'unknown',identity:''}
    if(!clean(j.email)||!/^\S+@[^\s@]+$/u.test(j.email)||!clean(j.authMethod)|| (j.orgId!=null&&!clean(j.orgId)))return null
    const reported=clean(j.apiProvider)?j.apiProvider:''
    return {account:'identified',identity:digest([j.email,j.orgId??null,j.authMethod,reported]),
      service:reported==='firstParty'?'reported-first-party':['bedrock','vertex','foundry'].includes(reported.toLowerCase())?'overridden':'unknown'}
  }catch{return null}
}
const set=(v:string|undefined)=>v!==undefined&&v!==''
export function hasClaudeRouteOverride(env:NodeJS.ProcessEnv):boolean{
  return Object.keys(env).some(k=>set(env[k]) &&
    (/^(?:ANTHROPIC(?:_\w+)?_BASE_URL|CLAUDE_CODE_PROXY_URL|ANTHROPIC_FOUNDRY_RESOURCE)$/i.test(k) ||
    (/^CLAUDE_CODE_USE_(?:BEDROCK|VERTEX|FOUNDRY|GATEWAY)$/i.test(k)&&!['0','false'].includes(env[k]!.toLowerCase()))))
}
// A credential override does not by itself prove a different service. Don't quietly drop it
// from the sterile subprocess env and then attribute status to the ordinary profile instead.
export function hasExternalClaudeAuth(env:NodeJS.ProcessEnv):boolean{
  return Object.keys(env).some(k=>set(env[k])&&/^(?:ANTHROPIC_(?:API_KEY|AUTH_TOKEN|CUSTOM_HEADERS|API_KEY_FILE_DESCRIPTOR)|CLAUDE_CODE_(?:OAUTH_TOKEN(?:_FILE_DESCRIPTOR)?|API_KEY_HELPER|SETTINGS_PATH|PLUGIN_.*)|NODE_OPTIONS|BUN_OPTIONS|DYLD_.*|LD_PRELOAD)$/i.test(k))
}
function role(roles:readonly AgentRole[],id:'builder'|'inspector'){
  const found=roles.filter(r=>r.id===id)
  if(found.length!==1||found[0].plugin||!['claude','auto'].includes(found[0].kind))return {candidate:false,match:false}
  const r=found[0],list=(ids:string[]|undefined,allow:string[])=>ids===undefined||(Array.isArray(ids)&&ids.every(x=>allow.includes(x)))
  const ok=typeof r.contract==='string'&&r.contract.length<=24_000&&!!r.contract.trim()
  return {candidate:true,match:!!ok&&!r.caps?.paths?.some(p=>p.mode==='rw')&&list(r.delegates,[])&&list(r.handoffTo,id==='builder'?['inspector']:[])&&
    (id==='builder'?r.isolation==='worktree'&&r.caps?.write!==false&&!r.caps?.requireLocalReadOnly:
      (r.caps?.write===false||r.caps?.requireLocalReadOnly===true))}
}
interface Ports{
  current():ClaudeProbeContext|null
  observe(ctx:ClaudeProbeContext,signal?:AbortSignal):Promise<ClaudeObservation|null>
}
export async function inspectClaudeSnapshot(revision:string,roles:readonly AgentRole[],ports:Ports,signal?:AbortSignal):Promise<BotRelayClaudePreflight>{
  const builder=role(roles,'builder'),inspector=role(roles,'inspector')
  const report:BotRelayClaudePreflight={revision,dispatch:'blocked',account:'unknown',service:'unknown',billing:'unverified',
    builder:builder.match?'unverified':'role-mismatch',inspector:inspector.match?'unverified':'role-mismatch'}
  if(signal?.aborted||(!builder.candidate&&!inspector.candidate))return report
  try{
    const before=ports.current()
    if(!before)return report
    if(before.overridden)return {...report,service:'overridden'}
    const changed=()=>{const now=ports.current();return !now||now.stamp!==before.stamp||now.overridden!==before.overridden}
    const first=await ports.observe(before,signal)
    if(signal?.aborted)return report
    if(changed())return {...report,account:'changed'}
    if(!first)return report
    const second=await ports.observe(before,signal)
    if(signal?.aborted)return report
    if(changed())return {...report,account:'changed'}
    if(!second)return report
    if(first.account!==second.account||first.identity!==second.identity||first.service!==second.service)return {...report,account:'changed'}
    return {...report,account:second.account,service:second.service}
  }catch{return report}
}
