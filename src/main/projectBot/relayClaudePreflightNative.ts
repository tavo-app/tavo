// The original diagnostic always describes the default candidate. The explicit selected-
// profile inspector below is separate: neither is a worker launch or a billing grant.
import {app} from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import type {AgentRole} from '../../shared/types.ts'
import {accountEnvFor,accountConfigurationGeneration,accountsStore,defaultConfigDir} from '../accounts/service.ts'
import {PROBE_ENV,getManagedCliPaths,getManagedClaudeEntryTag} from '../probeEnv.ts'
import {resolveProbeBinary,probeClaudeLocalStatus} from './relayClaudePreflightProbe.ts'
import {createRelayClaudeProfileSource} from './relayClaudeProfileSource.ts'
import {inspectClaudeSnapshot,hasClaudeRouteOverride,hasExternalClaudeAuth} from './relayClaudePreflight.ts'
const pin=(s:unknown[])=>createHash('sha256').update(JSON.stringify(s)).digest('hex')
const location=(p:string)=>{
  if(!p||!path.isAbsolute(p)||path.resolve(p)!==p||/[\u0000-\u001f\u007f]/.test(p))throw Error('Invalid profile')
  const st=fs.lstatSync(p,{throwIfNoEntry:false,bigint:true})
  if(!st)return 'absent'
  const real=fs.realpathSync(p),resolved=fs.statSync(real,{bigint:true});if(!resolved.isDirectory())throw Error('Not a directory')
  return [real,st.dev,st.ino,resolved.dev,resolved.ino].join(':')
}
export function inspectRelayClaudePreflight(revision:string,roles:readonly AgentRole[],signal?:AbortSignal){
  function read(){
    const account=accountEnvFor('claude')
    if(!account.ok)return null
    const effective={...PROBE_ENV,...account.env},overridden=hasClaudeRouteOverride(effective)
    if(hasExternalClaudeAuth(effective)&&!overridden)return null
    const home=effective.HOME,dir=effective.CLAUDE_CONFIG_DIR||defaultConfigDir('claude')
    if(!home||!dir||process.platform!=='darwin'||(effective.CFFIXED_USER_HOME&&effective.CFFIXED_USER_HOME!==home))return null
    const target=resolveProbeBinary(app.getPath('userData'),getManagedCliPaths(),effective.PATH??'',getManagedClaudeEntryTag)
    if(!target)return null
    const env={HOME:home,CLAUDE_CONFIG_DIR:dir}
    return {overridden,stamp:pin(['default',accountConfigurationGeneration(),home,location(home),dir,location(dir),target.bin,target.tag,overridden]),env,bin:target.bin}
  }
  return inspectClaudeSnapshot(revision,roles,{current:read,observe:async(ctx,s)=>{
    const now=read()
    return now&&!now.overridden&&now.stamp===ctx.stamp?probeClaudeLocalStatus(now.bin,now.env,s):null
  }},signal)
}

// A registry name is not proof. Inspect only the selected profile; both functions are
// local. Only the host sees the resulting opaque digest, never the CLI's raw identity.
const selected=createRelayClaudeProfileSource({
  platform:process.platform,state:()=>accountsStore().get(),generation:accountConfigurationGeneration,
  baseEnv:()=>PROBE_ENV,resolveEnv:id=>accountEnvFor('claude',id),defaultDir:()=>defaultConfigDir('claude'),
  binary:search=>resolveProbeBinary(app.getPath('userData'),getManagedCliPaths(),search,getManagedClaudeEntryTag),
  observe:probeClaudeLocalStatus
})
export const listRelayClaudeProfiles=selected.list
export const inspectRelayClaudeProfile=selected.inspect
