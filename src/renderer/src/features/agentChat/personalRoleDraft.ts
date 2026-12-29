import { startupParams, type StartupChoice } from './startupParams.ts'
type RoleDefaults = {model?:Partial<Record<string,string>>;effort?:Partial<Record<string,string>>}
export type DraftFields = {contractOverride?:string;choice?:StartupChoice}
export type ChoiceSource = 'session'|'remembered'|'role'|'cli'

// A chosen role's configured defaults take precedence over the account's last-used
// model. With no configured role defaults, the ordinary remembered choice still works.
export function personalStartChoice(role:RoleDefaults|undefined, cli:string, draft:DraftFields, base?:StartupChoice){
 return draft.choice ?? (role?.model?.[cli] || role?.effort?.[cli] ? undefined : base)
}

/** View and launch resolve exactly the same settings. An explicit empty choice bypasses
 * the remembered preference, unlike a missing slot. An empty contract is intentional. */
export function resolvePersonalRoleStart(role:RoleDefaults|undefined,cli:string,draft:DraftFields,base?:StartupChoice,baseSource:ChoiceSource='remembered'){
 const choice=personalStartChoice(role,cli,draft,base)
 const mark:ChoiceSource=draft.choice ? 'session':baseSource
 const rm=role?.model?.[cli], re=role?.effort?.[cli]
 const modelSource:ChoiceSource=choice?.model?mark:rm?'role':'cli'
 const effortSource:ChoiceSource=choice?.effort?mark:!choice?.model&&re?'role':'cli'
 return {...draft,...startupParams(choice,rm,re),modelSource,effortSource}
}

type Slot={contractOverride?:string; byCli:Map<string,StartupChoice>}
/** RAM only. Leaf is one current conversation incarnation, and no storage API is
 * available to this owner. Never publish another pane's draft as a global preference. */
export function createPersonalRoleDrafts(){
 const panes=new Map<string,{hist:string;rev:number;roles:Map<string,Slot>}>(), watchers=new Set<()=>void>()
 let version=0
 const change=()=>{version++;for(const cb of watchers)cb()}
 return {
   revision:(leaf:string,hist:string)=>{const p=panes.get(leaf);return p?.hist===hist?p.rev:0},
   subscribe:(cb:()=>void)=>{watchers.add(cb);return ()=>{watchers.delete(cb)}},
   read(leaf:string,hist:string,id:string,cli:string):DraftFields{
     const p=panes.get(leaf),s=p?.hist===hist?p.roles.get(id):undefined,c=s?.byCli.get(cli)
     return {...(s?.contractOverride!==undefined?{contractOverride:s.contractOverride}:{}),...(c?{choice:{...c}}:{})}
   },
   apply(leaf:string,hist:string,id:string,cli:string,next:DraftFields){
     let p=panes.get(leaf)
     if(p?.hist!==hist){p={hist,rev:0,roles:new Map()};panes.set(leaf,p)}
     const s=p.roles.get(id)??{byCli:new Map<string,StartupChoice>()}
     if(next.choice)s.byCli.set(cli,{...next.choice});else s.byCli.delete(cli)
     s.contractOverride=next.contractOverride
     if(s.byCli.size||s.contractOverride!==undefined)p.roles.set(id,s);else p.roles.delete(id)
     p.rev=version+1
     if(!p.roles.size)panes.delete(leaf)
     change()
   },
   drop(leaf:string,hist:string){if(panes.get(leaf)?.hist===hist){panes.delete(leaf);change()}},
   prune(keep:(leaf:string,hist:string)=>boolean){let deleted=false;for(const [id,p] of panes)if(!keep(id,p.hist)){panes.delete(id);deleted=true}if(deleted)change()},
   hasEntries:()=>panes.size>0
 }
}
export const personalRoleDrafts=createPersonalRoleDrafts()
