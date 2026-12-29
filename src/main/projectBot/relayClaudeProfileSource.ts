import {CLAUDE_AGENT_ID} from '../../shared/agentIds.ts'
// Host-only sources. The UI supplies a registry ID, never a folder, binary or environment.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {DEFAULT_ACCOUNT_ID,type AccountsState} from '../../shared/accounts.ts'
import {hasClaudeRouteOverride,hasExternalClaudeAuth,type ClaudeObservation} from './relayClaudePreflight.ts'
import {profileStatusFiles} from './relayClaudePreflightProbe.ts'
import {listSelectableClaudeProfiles,resolveSelectedClaudeProof,validRelayClaudeId} from './relayClaudeProfile.ts'

type Env={HOME:string;CLAUDE_CONFIG_DIR:string}
interface Inputs{
 platform:NodeJS.Platform
 state():AccountsState
 generation():number
 baseEnv():NodeJS.ProcessEnv
 resolveEnv(id:string):{ok:true;env:NodeJS.ProcessEnv}|{ok:false}
 defaultDir():string
 binary(search:string):{bin:string;tag:string}|null
 observe(bin:string,env:Env,signal:AbortSignal|undefined,id:string):Promise<ClaudeObservation|null>
}
const hash=(v:unknown[])=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const fileTag=(p:string)=>{
 const s=fs.lstatSync(p,{bigint:true,throwIfNoEntry:false})
 if(!s)return null
 return s.isDirectory()?[s.dev,s.ino].join(':'):[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':')
}
export function createRelayClaudeProfileSource(o:Inputs){
 function read(id:string){
  try{
   if(!validRelayClaudeId(id)||o.platform!=='darwin')return null
   const named=id!==DEFAULT_ACCOUNT_ID
   const registered=named?o.state().accounts.find(a=>a.id===id&&a.cli===CLAUDE_AGENT_ID):undefined
   if(named&&!registered)return null
   const account=o.resolveEnv(id)
   if(!account.ok)return null
   const env={...o.baseEnv(),...account.env}
   if(hasClaudeRouteOverride(env)||hasExternalClaudeAuth(env))return null
   const home=env.HOME
   // A named profile with a missing env must never fall through to defaultDir().
   const dir=named?account.env.CLAUDE_CONFIG_DIR:env.CLAUDE_CONFIG_DIR||o.defaultDir()
   if(!home||!dir||(env.CFFIXED_USER_HOME&&env.CFFIXED_USER_HOME!==home))return null
   const files=profileStatusFiles(home,dir,id)
   if(!files)return null
   const bin=o.binary(env.PATH??'');if(!bin)return null
   const meta=files.map(p=>[p,fileTag(p)])
   const settings=meta.filter(([p])=>typeof p==='string'&&path.basename(p)!=='.claude.json')
   // Pin the actual profile and boot-validated binary, not the account's editable label.
   // A routine non-identity edit to .claude.json should not permanently invalidate a receipt.
   // All metadata changes are still observed for drift across the two local reads.
   const stable=hash([id,registered?.addedAt??null,home,fileTag(home),dir,fileTag(dir),bin.bin,bin.tag,settings])
   return {accountId:id,stable,fence:hash([stable,o.generation(),meta]),bin:bin.bin,env:{HOME:home,CLAUDE_CONFIG_DIR:dir}}
  }catch{return null}
 }
 return {
  list:()=>listSelectableClaudeProfiles(o.state(),id=>read(id)!==null),
  inspect:(id:string,signal?:AbortSignal)=>resolveSelectedClaudeProof(id,()=>read(id),(c,s)=>o.observe(c.bin,c.env,s,id),signal)
 }
}
