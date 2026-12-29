import type { AgentRole, HarnessId } from './types.ts'
import { validPersonalRoleContract } from './personalRoleContract.ts'
// 角色卡参数补丁的 cli 只认得不认得这个名字（内置三家 + 声明表，静态，P2b 任务 8）
import { isKnownAgentId } from './agentIds.ts'

const keys = ['contract','model','effort'] as const
type Field = typeof keys[number]
type Values = Partial<Record<Field,string>>
export interface RoleParameterPatch {
  id: string; cli: HarnessId
  changes: Partial<Record<Field,{before:string;after:string}>>
}
export type RolePatchResult = {ok:true;roles:AgentRole[]} | {ok:false;reason:'invalid'|'conflict'|'write'}
const valueOf=(role:AgentRole, cli:HarnessId, key:Field):string=>key==='contract'?role.contract:role[key]?.[cli]??''
/** The editor's opening snapshot is the compare value. Never republish a role list from a stale window. */
export function makeRoleParameterPatch(role:AgentRole,cli:HarnessId,values:Values):RoleParameterPatch {
  const changes:RoleParameterPatch['changes']={}
  for(const key of keys){
    const before=valueOf(role,cli,key), after=values[key]
    if(after!==undefined && before!==after)changes[key]={before,after}
  }
  return {id:role.id,cli,changes}
}
const object=(v:unknown):v is Record<string,unknown>=>!!v && typeof v==='object' && !Array.isArray(v)
export function patchRoleParameters(roles:AgentRole[], raw:unknown):RolePatchResult {
  const invalid={ok:false,reason:'invalid'} as const
  if(!object(raw) || Object.keys(raw).some(k=>!['id','cli','changes'].includes(k)) ||
     typeof raw.id!=='string' || !raw.id || raw.id.startsWith('plugin:') || !object(raw.changes) ||
     !isKnownAgentId(raw.cli))return invalid
  const cli=raw.cli, idx=roles.findIndex(r=>r.id===raw.id && !r.plugin)
  if(idx<0)return invalid
  const item=roles[idx], next={...item}
  for(const [name,pair] of Object.entries(raw.changes)){
    if(!keys.includes(name as Field) || !object(pair) || Object.keys(pair).some(k=>k!=='before'&&k!=='after') ||
       typeof pair.before!=='string' || typeof pair.after!=='string')return invalid
    const key=name as Field, v=pair.after
    if(key==='contract' ? !validPersonalRoleContract(v) : v.length>(key==='model'?2048:128) || /[\0\r\n]/.test(v) || v!==v.trim())return invalid
    if(valueOf(item,cli,key)!==pair.before)return {ok:false,reason:'conflict'}
    if(key==='contract')next.contract=v
    else { const map={...next[key]};if(v)map[cli]=v;else delete map[cli];next[key]=map }
  }
  return {ok:true,roles:Object.keys(raw.changes).length ? roles.map((r,i)=>i===idx?next:r) : roles}
}
