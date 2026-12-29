// Private, revision-scoped *intent*, not a worker lease or a spend grant. Trusted callers
// independently resolve the current conversation directory and confirmed unstarted proposal.
import {createHash, randomUUID} from 'node:crypto'
import type {AgentRole} from '../../shared/types.ts'
import type {BotConversationKey} from '../../shared/botConversation.ts'
import {ACCOUNT_ID_RE, DEFAULT_ACCOUNT_ID} from '../../shared/accounts.ts'
import {fail, optional, publishNew, readOwned, replaceOwned} from './ownedFiles.ts'

const limits=Object.freeze({
  engine:'claude', fallback:'none', handoff:'accepted-builder-delivery-to-inspector-only',
  builder:'approved-files-only-in-isolated-worktree', inspector:'sealed-accepted-version-read-only',
  delegation:'none', externalTools:'none', grants:'none'
} as const)
const digest=(o:unknown)=>createHash('sha256').update(JSON.stringify(o)).digest('hex')
const uuid=(v:unknown):v is string=>typeof v==='string'&&v.length===36&&
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(v)
const stamp=(s:unknown):s is string=>typeof s==='string'&&s.length===64&&/^[\da-f]+$/.test(s)
const account=(s:unknown):s is string=>typeof s==='string'&&(s===DEFAULT_ACCOUNT_ID||ACCOUNT_ID_RE.test(s))
const object=(o:unknown):o is Record<string,unknown>=>!!o&&typeof o==='object'&&!Array.isArray(o)&&[null,Object.prototype].includes(Object.getPrototypeOf(o))
const exact=(o:unknown,keys:readonly string[]):o is Record<string,unknown>=>object(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k))
const only=(o:unknown,keys:string[])=>object(o)&&Object.keys(o).every(k=>keys.includes(k))
const ids=(x:unknown)=>x===undefined||Array.isArray(x)&&x.every(y=>typeof y==='string'&&/^[a-z][a-z0-9-]{0,63}$/.test(y))
const roleFields=['id','kind','fallback','model','effort','contract','caps','raw','isolation','budgetUsd','delegates','handoffTo','plugin','builtin','name','desc','when','face','color','group']

// Compare semantics, not JSON member insertion order. A new/opaque role restriction is
// unsupported, not an accidental opportunity to bypass an older/custom card's policy.
function source(r:AgentRole){
  if(!only(r,roleFields)||r.plugin||!['claude','auto'].includes(r.kind)||typeof r.contract!=='string'||
     !r.contract.trim()||r.contract.length>24_000||!ids(r.delegates)||!ids(r.handoffTo))return null
  const c=r.caps, raw=r.raw?.claude
  if((c&&!only(c,['write','requireLocalReadOnly','shell','imageGen','mcp','paths']))||
     (c?.write!==undefined&&c.write!==false)||(c?.requireLocalReadOnly!==undefined&&c.requireLocalReadOnly!==true)||
     (c?.mcp&&!only(c.mcp,['denyTools','denyServers']))||c?.paths?.length||
     c?.shell===false||(raw&&(!only(raw,['deny'])||raw.deny?.length)))return null
  // The proposed sandbox restricts both roles and offers no shell/MCP/tool override.
  // A write prohibition cannot be relaxed for the builder. Worktree isolation is required
  // for every builder; QA cannot request a *different* checkout than the sealed delivery.
  if(r.id==='builder'&&(r.isolation!=='worktree'||c?.write===false||c?.requireLocalReadOnly===true||!r.handoffTo?.includes('inspector')))return null
  if(r.id==='inspector'&&r.isolation==='worktree')return null
  const sorted=(a:readonly string[]|undefined)=>a?[...a].sort():null
  return [r.id,r.kind,r.fallback??null,r.isolation??null,r.contract,r.model?.claude??null,r.effort?.claude??null,
    r.budgetUsd??null,c?.write??null,c?.requireLocalReadOnly??null,c?.shell??null,c?.imageGen??null,
    sorted(c?.mcp?.denyServers),sorted(c?.mcp?.denyTools),sorted(r.delegates),sorted(r.handoffTo)]
}
export function narrowRelayRoles(roles:readonly AgentRole[]):string|null {
  const take=(id:string)=>{const rr=roles.filter(r=>r.id===id);return rr.length===1?source(rr[0]):null}
  const b=take('builder'),i=take('inspector')
  return b&&i?digest(['relay-binding.roles.v1',limits,b,i]):null
}

type Pins={accountId:string;proof:string;roleStamp:string;projectStamp:string}
export type RelayBindingRecord=Readonly<Pins & BotConversationKey & {
  id:string;revision:string;stale:boolean;limits:typeof limits
}>
const keys=['projectId','botId','conversationId'] as const
const pins=['accountId','proof','roleStamp','projectStamp'] as const
const pinValues=(o:Record<string,unknown>)=>account(o.accountId)&&stamp(o.proof)&&stamp(o.roleStamp)&&stamp(o.projectStamp)
function ensureKey(k:BotConversationKey,rev:string){
  if(!exact(k,keys)||typeof k.projectId!=='string'||!/^[-\w]{1,80}$/.test(k.projectId)||/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(k.projectId)||
    !uuid(k.botId)||!uuid(k.conversationId)||!uuid(rev))fail('invalid-input')
}
const file=(k:BotConversationKey)=>k.conversationId+'.relay-binding.json'
const checksum=(r:RelayBindingRecord)=>digest(['relay-binding.v1',r.projectId,r.botId,r.conversationId,r.revision,r.id,r.accountId,r.proof,r.roleStamp,r.projectStamp,r.stale,limits])
const encode=(r:RelayBindingRecord)=>JSON.stringify({v:1,...r,checksum:checksum(r)})+'\n'

function load(dir:string,k:BotConversationKey):RelayBindingRecord|null {
  const bytes=optional(()=>readOwned(dir,file(k),4096))
  if(!bytes)return null
  let o:unknown
  try{o=JSON.parse(bytes.toString('utf8'))}catch{return fail('damaged')}
  if(!exact(o,['v',...keys,...pins,'id','revision','stale','limits','checksum'])||o.v!==1||!keys.every(i=>o[i]===k[i])||
      !uuid(o.id)||!uuid(o.revision)||typeof o.stale!=='boolean'||!pinValues(o)||!exact(o.limits,Object.keys(limits)))return fail('damaged')
  const saved=o.limits
  if(!Object.entries(limits).every(([key,value])=>saved[key]===value))return fail('damaged')
  const result=Object.freeze({...k,id:o.id,revision:o.revision,stale:o.stale,limits,
    accountId:o.accountId as string,proof:o.proof as string,roleStamp:o.roleStamp as string,projectStamp:o.projectStamp as string})
  if(o.checksum!==checksum(result))return fail('damaged')
  return result
}
export function readRelayBinding(dir:string,k:BotConversationKey,revision:string):RelayBindingRecord|null{
  ensureKey(k,revision)
  const r=load(dir,k)
  return r?.revision===revision?r:null
}
// Single synchronous main transaction under the existing per-profile single-instance lock.
// One file per conversation, not an accumulating history of previous account associations.
export function saveRelayBinding(dir:string,k:BotConversationKey,revision:string,input:Pins,expected:string|null):RelayBindingRecord{
  ensureKey(k,revision)
  if(!exact(input,pins)||!pinValues(input)||(expected!==null&&!uuid(expected)))return fail('invalid-input')
  const old=load(dir,k)
  if((old?.revision===revision?old.id:null)!==expected)return fail('binding-conflict')
  const record=Object.freeze({...k,...input,limits,revision,id:randomUUID(),stale:false})
  if(old)replaceOwned(dir,file(k),encode(record))
  else try{publishNew(dir,file(k),encode(record))}catch(e){
    if((e as NodeJS.ErrnoException).code==='EEXIST')return fail('binding-conflict')
    throw e
  }
  return record
}
export function invalidateRelayBinding(dir:string,k:BotConversationKey,revision:string,expectedId:string):void{
  if(!uuid(expectedId))return fail('invalid-input')
  const record=readRelayBinding(dir,k,revision)
  if(!record||record.id!==expectedId)return fail('binding-conflict')
  if(!record.stale)replaceOwned(dir,file(k),encode({...record,stale:true}))
}
