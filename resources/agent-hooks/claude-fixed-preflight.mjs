// App-side, read-only admission. The user's terminal rechecks its own environment, actual
// fresh working directory, signed CLI, per-role rules and consent. No account or CLI probe here.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {assertNoManagedClaudePolicy,previewRolePolicies} from './claude-fixed-policy.mjs'
import {isSubscriptionRouteOverride} from './native-subscription-batch.mjs'
export function previewClaudeFileProfile(projectRoot,readRules=false,source=process.env,temp=os.tmpdir()){
 try{
  // The fixed command unsets NODE_OPTIONS. Other routing overrides must not look eligible.
  if(Object.keys(source).some(k=>k!=='NODE_OPTIONS'&&isSubscriptionRouteOverride(k))||!source.HOME||!path.isAbsolute(source.HOME))return 'unverified'
  const home=fs.realpathSync(source.HOME)
  assertNoManagedClaudePolicy(home)
  const config=source.CLAUDE_CONFIG_DIR||path.join(home,'.claude')
  if(!path.isAbsolute(config)||fs.realpathSync(config)!==path.resolve(config)||!path.isAbsolute(projectRoot)||!path.isAbsolute(temp))return 'unverified'
  const project=fs.realpathSync(projectRoot),cwd=fs.realpathSync(temp)
  if(![home,config,project,cwd].every(p=>fs.statSync(p).isDirectory()))return 'unverified'
  return previewRolePolicies(home,path.resolve(config),project,cwd,readRules===true)
 }catch(e){
  if(Array.isArray(e?.categories)||e?.reason==='managed')return 'runtime'
  if(['veto-pre','veto-permission','veto-deny'].includes(e?.reason))return 'role-denied'
  return 'unverified'
 }
}
