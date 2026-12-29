// A per-revision preference, not an account session, dispatch lease, permission or spending approval.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { ACCOUNT_ID_RE } from '../../shared/accounts.ts'
import type { BotConversationKey } from '../../shared/botConversation.ts'
import type { BotRelayBindingResult, BotRelayBindingView } from '../../shared/botRelayProposal.ts'
import { fail } from './ownedFiles.ts'
import { readRelayBinding, saveRelayBinding, invalidateRelayBinding } from './relayBindingStore.ts'

type Scope={dir:string;revision:string;projectStamp:string;roleStamp:string|null}
type Profile=BotRelayBindingView['profiles'][number]
type Ports<W>={owner(id:number):W|null;context(k:BotConversationKey):Scope|null;profiles():Profile[];
  evidence(id:string,signal:AbortSignal):Promise<string|null>}
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const hash=/^[0-9a-f]{64}$/
const acct=(a:unknown):a is string=>typeof a==='string'&&(a==='default'||ACCOUNT_ID_RE.test(a))
function safeKey(k:BotConversationKey,rev:string) {
  if(!k||Object.keys(k).length!==3||typeof k.projectId!=='string'||!/^[\w-]{1,80}$/.test(k.projectId)||
     typeof k.botId!=='string'||!uuid.test(k.botId)||typeof k.conversationId!=='string'||!uuid.test(k.conversationId)||
     typeof rev!=='string'||!uuid.test(rev))fail('invalid-input')
  return {projectId:k.projectId,botId:k.botId,conversationId:k.conversationId}
}
export function relayBoundProfileProof(k:BotConversationKey,rev:string,accountId:string,rawProof:string){
  return createHash('sha256').update(JSON.stringify([k.projectId,k.botId,k.conversationId,rev,accountId,rawProof])).digest('hex')
}
export function createRelayBindingService<W extends {readonly id:number}>(o:Ports<W>){
  const pending=new Map<number,AbortController>()
  function lookup(w:W,k:BotConversationKey,rev:string){
    if(!w||!Number.isSafeInteger(w.id)||w.id<=0||o.owner(w.id)!==w)return fail('binding-conflict')
    const scope=o.context(k)
    if(!scope||scope.revision!==rev)return fail('binding-conflict')
    const rec=readRelayBinding(scope.dir,k,rev)
    const profiles=o.profiles().map(({id,label,supported})=>({id,label,supported}))
    if(profiles.some(p=>!acct(p.id)||typeof p.label!=='string'||p.label.length>96||typeof p.supported!=='boolean')||
       new Set(profiles.map(p=>p.id)).size!==profiles.length)return fail('binding-conflict')
    const stale=!!rec&&(rec.stale||rec.roleStamp!==scope.roleStamp||rec.projectStamp!==scope.projectStamp||!profiles.some(p=>p.id===rec.accountId&&p.supported))
    const view:BotRelayBindingView={revision:rev,profiles,rolesCompatible:!!scope.roleStamp,saved:!rec?null:{id:rec.id,accountId:rec.accountId,state:stale?'stale':'unchecked'}}
    return {scope:{...scope},rec,view}
  }
  function view(w:W,k:BotConversationKey,revision:string){return lookup(w,safeKey(k,revision),revision).view}
  async function action(w:W,raw:BotConversationKey,rev:string,mode:'save'|'verify',accountId:string,expected:string|null):Promise<BotRelayBindingResult>{
    const k=safeKey(raw,rev)
    if(!acct(accountId)||!['save','verify'].includes(mode)||(expected!==null&&(typeof expected!=='string'||!uuid.test(expected))))return fail('invalid-input')
    const before=lookup(w,k,rev),{scope,rec}=before
    if((rec?.id??null)!==expected||(mode==='verify'&&(!rec||rec.accountId!==accountId)))return fail('binding-conflict')
    if(pending.has(w.id)||pending.size>=4)return fail('engine-unavailable')
    const current=()=>lookup(w,k,rev)
    function changed():BotRelayBindingResult{
      if(rec&&!rec.stale)invalidateRelayBinding(scope.dir,k,rev,rec.id)
      return {view:current().view,result:'changed'}
    }
    if(mode==='verify'&&before.view.saved?.state==='stale')return changed()
    if(!scope.roleStamp||!before.view.profiles.some(p=>p.id===accountId&&p.supported))return {view:before.view,result:'unavailable'}
    const ac=new AbortController();pending.set(w.id,ac)
    try{
      const rawProof=await o.evidence(accountId,ac.signal)
      if(ac.signal.aborted)return fail('binding-conflict')
      const now=current()
      if(!isDeepStrictEqual(now.scope,scope)||!isDeepStrictEqual(now.rec,rec)||
        !isDeepStrictEqual(now.view.profiles.find(p=>p.id===accountId),before.view.profiles.find(p=>p.id===accountId)))return fail('binding-conflict')
      if(typeof rawProof!=='string'||!hash.test(rawProof)){
        // A failed explicit recheck is not evidence that a person signed out, but must
        // not leave the old confirmation reusable after an account/route is switched back.
        if(mode==='verify'&&rec&&!rec.stale)invalidateRelayBinding(scope.dir,k,rev,rec.id)
        return {view:current().view,result:'unavailable'}
      }
      // Partition the host's evidence by proposal. The renderer never receives a private fingerprint.
      const proof=relayBoundProfileProof(k,rev,accountId,rawProof)
      if(mode==='verify')return rec?.proof===proof?{view:now.view,result:'verified'}:changed()
      saveRelayBinding(scope.dir,k,rev,{accountId,proof,projectStamp:scope.projectStamp,roleStamp:scope.roleStamp},expected)
      return {view:current().view,result:'saved'}
    }finally{if(pending.get(w.id)===ac)pending.delete(w.id)}
  }
  return {view,action,revoke(id?:number){for(const [n,ac] of pending)if(id===undefined||id===n)ac.abort()}}
}
