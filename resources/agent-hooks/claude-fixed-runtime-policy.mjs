// Static admission for the fixed Claude FILE handoff only. Never execute/resolve user commands,
// follow plugin/marketplace paths or evaluate an untrusted matcher. This is not a shell parser.
// A known mandatory veto stops the role BEFORE authentication. In particular the fixed-role tool
// preapproval must never hide an applicable PermissionRequest veto.
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const own=(v,k)=>Object.hasOwn(v,k)
const only=(v,ks)=>obj(v)&&Object.keys(v).every(k=>ks.includes(k))
const empty=v=>obj(v)&&Object.keys(v).length===0
const nil=v=>Array.isArray(v)&&v.length===0
const order=['hooks','plugins','environment','permissions','statusLine','language','other']
const stages=['pre','permission','lifecycle']
const originOrder=['personal','project','ancestor']
const roleTools={builder:['mcp__handoff__submit_delivery'],inspector:['mcp__handoff__read_approved','mcp__handoff__record_verdict']}
const simple=new Set([...Object.values(roleTools).flat(),'Bash','Read','Write','Edit','Glob','Grep','Agent','WebFetch','WebSearch'])
// Values are carried unchanged, not interpreted as prompts or copied from arbitrary user strings.
const languages=new Set(['English','Chinese','Simplified Chinese','Traditional Chinese','Japanese','Korean','French','Spanish','German','Icelandic','中文','简体中文','繁體中文','en','en-US','zh','zh-CN','zh-TW','ja'])
const keysKnown=new Set(['$schema','theme','verbose','showTurnDuration','hooks','disableAllHooks','enabledPlugins','pluginConfigs','extraKnownMarketplaces','env','permissions','statusLine','language'])
const bad=()=>{throw Error('policy')}
const tag=ev=>ev==='PreToolUse'?'pre':ev==='PermissionRequest'?'permission':'lifecycle'
function matcher(v){
 if(v===undefined||v===''||v==='*'||v==='.*')return '*'
 if(typeof v!=='string'||v.length>100)return null
 const literal=v.startsWith('^')&&v.endsWith('$')?v.slice(1,-1):v
 return simple.has(literal)?literal:null
}
function staticDenial(event,h){
 if(!obj(h)||h.type!=='command')return false
 if(event==='PreToolUse'&&only(h,['type','command'])&&h.command==='exit 2')return true
 if(!['PreToolUse','PermissionRequest'].includes(event)||!only(h,['type','command','args'])||
    h.command!=='/usr/bin/printf'||!Array.isArray(h.args)||h.args.length!==2||h.args[0]!=='%s\\n')return false
 // Direct literal argv only. Never return the payload, a reason, an executable, or any shell text.
 const body=h.args[1];if(typeof body!=='string'||body.length>320)return false
 let v;try{v=JSON.parse(body)}catch{return false}
 if(JSON.stringify(v)!==body||!only(v,['hookSpecificOutput']))return false
 const x=v.hookSpecificOutput
 if(!obj(x)||x.hookEventName!==event)return false
 const reason=s=>typeof s==='string'&&/^[A-Za-z0-9 .,:_-]{1,96}$/.test(s)
 return event==='PreToolUse'?only(x,['hookEventName','permissionDecision','permissionDecisionReason'])&&x.permissionDecision==='deny'&&(!own(x,'permissionDecisionReason')||reason(x.permissionDecisionReason)):
  only(x,['hookEventName','decision'])&&only(x.decision,['behavior','message'])&&x.decision.behavior==='deny'&&(!own(x.decision,'message')||reason(x.decision.message))
}
export function fixedRoleTools(role){if(!Object.hasOwn(roleTools,role))bad();return roleTools[role].slice()}
export function assertRuntimeRole(runtime,role){
 const required=fixedRoleTools(role)
 for(const [event,target] of runtime.veto)if(target==='*'||required.includes(target)){
  const e=Error('policy');e.reason=event==='PreToolUse'?'veto-pre':'veto-permission';throw e
 }
}
export function createRuntimePolicy(){
 const issues=new Set(),scopes=new Set(),hookStages=new Set(),opaqueCommands=new Set(),deny=new Set(),veto=new Map()
 let unknownHooks=0,enabledPlugins=0,autoMode=false,registrations=0,language,languageOrigin
 function inspect(v,origin){
  if(!obj(v)||!originOrder.includes(origin))bad()
  const issue=k=>{issues.add(k);scopes.add(origin)}
  if(Object.keys(v).some(k=>!keysKnown.has(k)))issue('other')
  if(own(v,'language')){
   if(!languages.has(v.language))issue('language')
   else if(language!==undefined&&v.language!==language){issue('language');scopes.add(languageOrigin)}
   else{language=v.language;languageOrigin=origin}
  }
  if(own(v,'env')&&!empty(v.env))issue('environment')
  if(own(v,'statusLine'))issue('statusLine')
  if(own(v,'disableAllHooks'))issue('hooks') // A suppress-all or managed decision cannot be reinterpreted.
  for(const k of ['extraKnownMarketplaces','pluginConfigs'])if(own(v,k)&&!empty(v[k]))issue('plugins')
  if(own(v,'enabledPlugins')){
   if(!obj(v.enabledPlugins))issue('plugins')
   else{const entries=Object.values(v.enabledPlugins);enabledPlugins+=entries.filter(x=>x===true).length
    if(entries.length>128||entries.some(x=>x!==false))issue('plugins')}
  }
  if(own(v,'permissions')){
   const p=v.permissions
   if(!only(p,['defaultMode','allow','deny','ask']))issue('permissions')
   if(obj(p)){
    if(own(p,'defaultMode')&&p.defaultMode!=='default'){autoMode ||= p.defaultMode==='auto';issue('permissions')}
    // An exact allow is not a requirement to grant a capability. Only the role's OWN hard-coded
    // MCP tools can ever be preapproved. Do not forward even a supported source allow list.
    if(own(p,'allow')&&(!Array.isArray(p.allow)||p.allow.length>96||p.allow.some(x=>!simple.has(x))))issue('permissions')
    if(own(p,'ask')&&!nil(p.ask))issue('permissions')
    if(own(p,'deny')){
     if(!Array.isArray(p.deny)||p.deny.length>96||p.deny.some(x=>typeof x!=='string'||!x.trim()||x.length>256||/[\x00-\x1f]/.test(x)))issue('permissions')
     else for(const x of p.deny)deny.add(x)
    }
   }
  }
  if(own(v,'hooks')){
   if(!obj(v.hooks)||empty(v.hooks)){issue('hooks');return}
   for(const [event,groups] of Object.entries(v.hooks)){
    if(!Array.isArray(groups)||groups.length===0){issue('hooks');hookStages.add(tag(event));continue}
    for(const g of groups){
     if(!obj(g)||!Array.isArray(g.hooks)||g.hooks.length===0){issue('hooks');hookStages.add(tag(event));continue}
     const target=only(g,['matcher','hooks'])?matcher(g.matcher):null
     for(const h of g.hooks){
      if(++registrations>256){issue('hooks');return}
      if(target!==null&&staticDenial(event,h)){
       veto.set(event+':'+target,[event,target]);continue
      }
      unknownHooks++;hookStages.add(tag(event));issue('hooks')
      // Bounded by the source-reader + count cap; private data lives only in this evaluation.
      if(h?.type==='command'&&typeof h.command==='string')opaqueCommands.add(h.command)
     }
    }
   }
  }
 }
 return {inspect,finish(){
  if(deny.size>128){issues.add('permissions')}
  if(issues.size){
   const e=Error('policy');e.categories=order.filter(k=>issues.has(k))
   e.summary={unknownHooks,distinctCommands:opaqueCommands.size,hookStages:stages.filter(s=>hookStages.has(s)),scopes:originOrder.filter(s=>scopes.has(s)),enabledPlugins,autoMode}
   throw e
  }
  return {settings:{permissions:{defaultMode:'default',deny:[...deny].sort()},...(language!==undefined?{language}:{})},veto:[...veto.keys()].sort().map(k=>veto.get(k))}
 }}
}
