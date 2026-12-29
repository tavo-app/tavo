import type {BotSendExtra} from '../../../../shared/botSendExtra.ts'
import type {BotConversationKey,BotConversationParams} from '../../../../shared/botConversation.ts'
import type {BotScopeDraft,BotScopeView,BotDirectTarget} from '../../../../shared/botTextScope.ts'
import type {BotMemoryPointer} from '../../../../shared/botMemory.ts'
export type Attempt = {id:string;text:string;params:BotConversationParams;retryOf?:string;direct?:BotDirectTarget;extra?:BotSendExtra}
export type Draft = {text:string;uncertain?:Attempt;retryOf?:string;memory?:readonly BotMemoryPointer[]}
// Window-local drafts do not become history, workspace files, permissions or a model request.
export const drafts=new Map<string,Draft>()
export const draftScope=(k:BotConversationKey)=>JSON.stringify([k.projectId,k.botId,k.conversationId])
export function remember(k:string,d:Draft) {
  drafts.delete(k)
  if(!d.text&&!d.uncertain&&!d.memory?.length)return
  if(drafts.size>=32)drafts.delete(drafts.keys().next().value!)
  drafts.set(k,d)
}
export function seedDraft(k:BotConversationKey,goal:string|undefined){
  if(!goal||goal.length>16384||!goal.trim()||goal.includes('\0'))return
  remember(draftScope(k),{text:goal.trim()})
}

// Drafts keep IDs and content versions only. Never put the fact/receipt in plain message text.
export function withMemoryPointer(items:readonly BotMemoryPointer[],item:BotMemoryPointer):readonly BotMemoryPointer[]|null {
  const existing=items.findIndex(x=>x.id===item.id)
  if(existing>=0&&items[existing].version===item.version)return items
  if(existing<0&&items.length>=3)return null
  const pointer={id:item.id,version:item.version}
  return existing>=0?items.map((x,i)=>i===existing?pointer:x):[...items,pointer]
}
export function matchMemoryPointer<T extends BotMemoryPointer>(item:BotMemoryPointer,result:T|null):result is T {
  return !!result&&result.id===item.id&&result.version===item.version
}

// These are display/edit projections only. The main process checks the exact binding and reserves work again.
export function directIssue(v:BotScopeView|null,r:BotDirectTarget|undefined){
  if(!r)return null
  if(!v)return 'checking'
  if(!v.pin||v.pin!==r.pin)return 'binding'
  if(v.enabled&&!v.matches)return 'binding'
  if(!v.available.includes(r.role)||(v.enabled&&!v.allows.includes(r.role)))return 'roles'
  if(v.billing!=='covered')return 'billing'
  return !v.enabled||v.remaining>0?null:'budget'
}
export type ScopeForm=Omit<BotScopeDraft,'total'> & {total:string}
export function scopeForm(v:BotScopeView):ScopeForm{
  return v.enabled?{allows:v.allows.filter(r=>v.available.includes(r)),perTask:v.perTask,total:String(v.total),brandWriter:v.brandWriter&&v.available.includes('writer')}:
    {allows:[],perTask:1,total:'1',brandWriter:false}
}
export function scopePayload(v:BotScopeView,f:ScopeForm):BotScopeDraft|null{
  const total=Number(f.total)
  if(!v.pin||!f.allows.length||!f.allows.every(r=>v.available.includes(r))||f.brandWriter&&!f.allows.includes('writer')||
    !/^(?:[1-9]\d?|100)$/.test(f.total)||(f.perTask!==1&&f.perTask!==2))return null
  if(v.enabled&&v.matches&&total===v.total&&v.perTask===f.perTask&&v.brandWriter===f.brandWriter&&
    f.allows.length===v.allows.length&&f.allows.every(r=>v.allows.includes(r)))return null
  return {allows:f.allows.slice(),perTask:f.perTask,total,brandWriter:f.brandWriter}
}
export function sameSubmission(a:Attempt,text:string,p:BotConversationParams,d?:BotDirectTarget){
  return a.text===text&&a.params.model===p.model&&a.params.effort===p.effort&&a.direct?.role===d?.role&&a.direct?.pin===d?.pin
}
