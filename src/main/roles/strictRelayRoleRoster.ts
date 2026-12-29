// A dispatch preference must not inherit a permissive factory fallback from a damaged or
// newer roster. The ordinary role picker intentionally remains tolerant of old files.
import fs from 'node:fs'
import path from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import type { AgentRole } from '../../shared/types.ts'
import { BUILTIN_ROLES } from './builtinRoles.ts'
import { upgradeBuiltinRole } from './roleFactoryUpgrade.ts'
import { sanitizeRoles } from './rolesSchema.ts'
import {PLAN_ROLES} from '../../shared/botCoordinatorPlan.ts'
const maxBytes=1024*1024
function readRoster(file:string,wanted:readonly string[],textOnly:boolean):AgentRole[]{
 const pair=(id:unknown)=>typeof id==='string'&&wanted.includes(id)
 try{
  const parent=path.dirname(file)
  const ps=fs.lstatSync(parent,{throwIfNoEntry:false})
  if(ps&&(!ps.isDirectory()||fs.realpathSync(parent)!==parent))return []
  const st=fs.lstatSync(file,{bigint:true,throwIfNoEntry:false})
  if(!st)return BUILTIN_ROLES.filter(r=>pair(r.id)).map(r=>({...r,builtin:true}))
  if(!st.isFile()||st.nlink!==1n||st.size>BigInt(maxBytes))return []
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)|fs.constants.O_NONBLOCK)
  try{
   const same=(s:fs.BigIntStats)=>s.dev===st.dev&&s.ino===st.ino&&s.size===st.size&&s.ctimeNs===st.ctimeNs&&s.nlink===1n
   if(!same(fs.fstatSync(fd,{bigint:true})))return []
   const b=Buffer.alloc(Number(st.size));let pos=0
   while(pos<b.length){const n=fs.readSync(fd,b,pos,b.length-pos,null);if(!n)return [];pos+=n}
   if(!same(fs.lstatSync(file,{bigint:true})))return []
   const data=JSON.parse(b.toString('utf8'))
   if(data?.version!==2||!Array.isArray(data.roles))return []
   const raw=data.roles.filter((r:{id?:unknown}|null)=>typeof r?.id==='string'&&pair(r.id.trim()))
   const rows:AgentRole[]=[]
   for(const id of wanted){
    const matches=raw.filter((x:{id:string})=>x.id.trim()===id)
    if(matches.length!==1||matches[0].id!==id||Object.hasOwn(matches[0],'tools'))continue
    const row=matches[0]
    // A new or unrecognized restriction must never be normalized away for a text worker.
    if(textOnly&&Object.keys(row).some(k=>!['id','name','desc','when','group','color','face','builtin','kind','model','effort','contract','fallback','budgetUsd','raw','caps','handoffTo','delegates','isolation','plugin'].includes(k)))continue
    const [r]=sanitizeRoles({roles:[row]});if(!r||r.id!==id)continue
    // Never silently drop a restriction during normalization. Additive factory
    // defaults are used only after checking what the user's file actually specified.
    const fields=['kind','model','effort','contract','fallback','budgetUsd','raw','caps','handoffTo','delegates','isolation','plugin'] as const
    if(fields.some(k=>Object.hasOwn(row,k)&&!isDeepStrictEqual(row[k],r[k])))continue
    rows.push(upgradeBuiltinRole(r,BUILTIN_ROLES))
   }
   return textOnly||rows.length===wanted.length?rows:[]
  }finally{fs.closeSync(fd)}
 }catch{return []}
}
export const strictRelayRoleRoster=(file:string)=>readRoster(file,['builder','inspector'],false)
export const strictTextRoleRoster=(file:string)=>readRoster(file,PLAN_ROLES,true)
