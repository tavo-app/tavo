import {supportsJevDecisionsV2} from '../pluginConnections/jevProtocol.ts'
import {configurationDigest} from '../pluginConnections/jevRecovery.ts'
import {ConfigurationLeases} from '../pluginConnections/configurationLeases.ts'
import type {FetchLike} from '@modelcontextprotocol/sdk/shared/transport.js'
import {connectBearerConfiguration} from '../pluginConnections/bearerConfiguration.ts'
import { configurationEnvironment } from '../pluginConnections/configurationRuntime.ts'
import { configurationNeedsVault } from '../pluginConnections/configurationStartup.ts'
import {app} from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type {PluginInfo} from '../../shared/types'
import {acquirePluginCredentialAccess} from '../secrets/secrets'
import {PluginCredentialStore} from '../pluginConnections/credentialStore.ts'
import {configurationScope,configurationShape,hasStoredConfiguration,loadOrMigrateConfiguration,type LegacyRoot} from '../pluginConnections/configurationMigration.ts'
import {applicationHome} from '../appHome.ts'
import {legacyBundledPluginRoots} from '../legacyApp.ts'
const configurationLeases=new ConfigurationLeases()
export const acquireConfigurationAccess=(info:PluginInfo)=>configurationLeases.bind(info.name,acquirePluginCredentialAccess())
/** 升级沿用（T6b）：旧宿主存的值没记声明，要靠「这个插件可能待过的目录」现算旧键。随包目录与用户插件目录两处；
 *  路径与 plugins.ts 的 builtinPluginsDir / userPluginsDir 同（那边 import 了本文件，这里不反向 import，免得成环）。
 *  旧副本的来源不影响判定（只看接收方是不是随包），所以不读用户目录里的市场收据——收据不是身份证明。
 *  改名 TAVO（2026-11-30）：Mac 正式包再加旧 Eas-Term.app 里的随包目录（legacyApp.legacyBundledPluginRoots）——
 *  包名一换随包目录的绝对路径就变了，不加的话 0.4.149 存的设置（比如自媒体助手授权的文件夹）认不出来，还会被记成「已判过」、以后再也不试。
 *  Windows 装回原来的目录，不受影响。 */
function legacyRoots(info:PluginInfo):LegacyRoot[]{
 const builtin=path.join(app.isPackaged?path.join(process.resourcesPath,'plugins'):path.join(app.getAppPath(),'resources','plugins'),info.name)
 const renamed:LegacyRoot[]=app.isPackaged&&process.platform==='darwin'?legacyBundledPluginRoots(app.getPath('home'),info.name).map(root=>({root,source:'builtin'})):[]
 return [{root:builtin,source:'builtin'},...renamed,{root:path.join(applicationHome(),'.eas','plugins',info.name),source:'local'}]
}
const loadValues=(store:PluginCredentialStore,info:PluginInfo,lease:ReturnType<typeof acquirePluginCredentialAccess>)=>loadOrMigrateConfiguration(store,info,lease,{roots:()=>legacyRoots(info)})
/** Fixed main-owned storage; no IPC caller path or credential namespace selection. */
function access<T>(info:PluginInfo,op:(store:PluginCredentialStore,scope:{plugin:string;issuer:string;resource:string;account:string},lease:ReturnType<typeof acquirePluginCredentialAccess>)=>T):T{
 if(!app.isReady()||info.cli!=='eas'||!info.config)throw Error('插件配置不可用')
 const scope=configurationScope(info)
 const store=new PluginCredentialStore(path.join(fs.realpathSync(app.getPath('userData')),'plugin-credentials'))
 const lease=acquireConfigurationAccess(info)
 try{return op(store,scope,lease)}finally{lease.dispose()}
}
export const loadPluginConfiguration=(info:PluginInfo)=>access(info,(store,_scope,lease)=>loadValues(store,info,lease))
export const savePluginConfiguration=(info:PluginInfo,values:Record<string,string>)=>access(info,(store,scope,lease)=>{
 // Invalidate recovery before changing the key, including replacement with the same key.
 if(info.name==='jev')store.saveConfiguration({...scope,account:'jev-recovery-v1'},{},lease)
 store.saveConfiguration(scope,values,lease,configurationShape(info))
 if(info.name==='jev')configurationLeases.invalidate(info.name)
})
export const markJevConfigurationVerified=(info:PluginInfo,environment:string)=>supportsJevDecisionsV2(info)?access(info,(store,scope,lease)=>{
 if(info.name!=='jev')return
 const current=configurationEnvironment(info,store.loadConfiguration(scope,lease))
 if(current!==environment)throw Error('插件配置已变化')
 store.saveConfiguration({...scope,account:'jev-recovery-v1'},{digest:configurationDigest(environment)},lease)
}):undefined
export const canRestoreJevConfiguration=(info:PluginInfo,environment:string)=>supportsJevDecisionsV2(info)&&access(info,(store,scope,lease)=>{
 if(info.name!=='jev')return false
 return store.loadConfiguration({...scope,account:'jev-recovery-v1'},lease)?.digest===configurationDigest(environment)
})

/** Long-lived lease: locking the vault closes precisely the configured child. */
export function connectPluginConfiguration(info:PluginInfo){
 if(!app.isReady()||info.cli!=='eas'||!info.config)throw Error('插件配置不可用')
 const store=new PluginCredentialStore(path.join(fs.realpathSync(app.getPath('userData')),'plugin-credentials'))
 // 全是可选字段且什么都没存过：配置就是空的，不需要租约（密钥柜锁着也能起）。判断见 configurationNeedsVault。
 // 「存过」含升级前的旧键（T6b）：不然全可选的插件（自媒体助手）升级后直接空配置起来，旧授权永远没机会沿用
 if(!configurationNeedsVault(info.config,hasStoredConfiguration(store,info,legacyRoots(info))))return {environment:configurationEnvironment(info,undefined),signal:new AbortController().signal,close:()=>{}}
 const lease=acquireConfigurationAccess(info)
 try{
  const environment=configurationEnvironment(info,loadValues(store,info,lease))
  lease.assertActive()
  return {environment,signal:lease.signal,close:lease.dispose}
 }catch(error){lease.dispose();throw error}
}

/** Holds the original vault lease for the entire remote connection. */
export function connectPluginBearer(info:PluginInfo,fetch:FetchLike){
 if(!app.isReady()||info.cli!=='eas'||info.remote?.auth!=='bearer')throw Error('Bearer配置不可用')
 const lease=acquireConfigurationAccess(info)
 try{
  const store=new PluginCredentialStore(path.join(fs.realpathSync(app.getPath('userData')),'plugin-credentials'))
  return connectBearerConfiguration({info,lease,fetch,load:()=>loadValues(store,info,lease)})
 }catch(error){lease.dispose();throw error}
}

/** Atomically replace current encrypted values, then revoke only this plugin's old leases. */
export function clearPluginConfiguration(info:PluginInfo){
 savePluginConfiguration(info,{})
 configurationLeases.invalidate(info.name)
}

/** Revocation can remove recovery evidence even if the vault has just locked. No decryption. */
export function forgetJevRecovery(info:PluginInfo){
 if(!app.isReady()||info.cli!=='eas'||info.name!=='jev'||!info.config)throw Error('插件配置不可用')
 const scope=configurationScope(info,'jev-recovery-v1')
 new PluginCredentialStore(path.join(fs.realpathSync(app.getPath('userData')),'plugin-credentials')).removeConfiguration(scope)
}
