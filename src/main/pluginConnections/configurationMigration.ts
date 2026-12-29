// 插件升级后设置沿用（发版前修复 T6b，2026-11-28）。零 electron，node --test 直接跑；接线在 pluginConfiguration.ts。
//
// 存储键 = sha256(configurationIdentity(info))：插件名 + 根目录 + 整份 config 声明 + mcp + remote + permissions。
// 声明里多一个可选属性（如自媒体助手 0.5.1 的 registeredBase）、或插件换了目录（市场副本 ↔ 随包副本），键就变了，旧设置读不到。
// 这里在「新键下什么都没存过」时，找同一插件名下最近一次存的旧键，按字段名把值搬过来——只许不变或收紧，不许放宽：
//   · 插件名必须相同；启动命令（去掉根目录后）与远端描述必须相同；面板权限只许相同或更少
//   · 根目录变了：只认「随包 ↔ 官方市场」或同一来源之间；本地手装 / 自建的换了目录一律不搬
//   · 每个字段：类型变了不搬；目录 read → read-write 不搬，read-write → read 搬并把授权改写成只读；
//     enum 取值不在新选项里 / string 超过新长度上限不搬；标签、说明、registeredBase、密钥 help 只影响展示或新入口，不算变化
// 旧键保留（退回旧版本还能用；卸载时 removePlugin 一并清掉）。日志一行，只写插件名与字段 id，不含路径与值。
import {createHash} from 'node:crypto'
import type {PluginInfo} from '../../shared/types'
import type {PluginConfig} from '../../shared/pluginConfig.ts'
import type {CredentialProtection,CredentialScope,PluginCredentialStore} from './credentialStore.ts'
import {configurationIdentity} from './configurationActions.ts'

/** 'builtin' = 随包；'market:<来源 id>' = 市场装的（目录里有宿主写的来源收据）；'local' = 本地手装 / 自建 */
export type ConfigurationSource='builtin'|'local'|`market:${string}`
export interface ConfigurationShape{
 v:1;name:string;root:string;source:ConfigurationSource
 fields:{id:string;type:string;access?:string}[]
 mcp?:unknown;remote?:unknown;permissions?:unknown
 /** 只在内存里：这份摘要是按候选声明猜回来的（旧宿主存的值没有摘要），来源无从核对。不落盘 */
 legacy?:true
}
export interface LegacyRoot{root:string;source:ConfigurationSource}
export type MigrationPlan={ok:true;values:Record<string,string>;carried:string[];dropped:string[]}|{ok:false;reason:string}

export const configurationSource=(info:PluginInfo):ConfigurationSource=>info.builtin?'builtin':info.marketSource?`market:${info.marketSource.id}`:'local'
export function configurationScope(info:PluginInfo,account='local-primary'):CredentialScope{
 return {plugin:info.name,issuer:'eas:configuration:v1',resource:createHash('sha256').update(configurationIdentity(info)).digest('hex'),account}
}

const ROOT='${root}'
function rebase(value:unknown,from:string,to:string):unknown{
 if(typeof value==='string'){
  if(value===from)return to
  for(const sep of ['/','\\'])if(value.startsWith(from+sep))return to+value.slice(from.length)
  return value
 }
 if(Array.isArray(value))return value.map(v=>rebase(v,from,to))
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,rebase(v,from,to)]))
 return value
}
export function configurationShape(info:PluginInfo,source:ConfigurationSource=configurationSource(info)):ConfigurationShape{
 return {v:1,name:info.name,root:info.root,source,
  fields:(info.config?.fields??[]).map(f=>({id:f.id,type:f.type,...(f.type==='directory'?{access:f.access}:{})})),
  ...(info.mcp?{mcp:rebase(info.mcp,info.root,ROOT)}:{}),...(info.remote?{remote:info.remote}:{}),...(info.permissions?{permissions:info.permissions}:{})}
}
function parseShape(raw:unknown):ConfigurationShape|undefined{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return undefined
 const s=raw as Record<string,unknown>
 if(s.v!==1||typeof s.name!=='string'||typeof s.root!=='string'||typeof s.source!=='string'||!/^(builtin|local|market:.+)$/.test(s.source)||!Array.isArray(s.fields))return undefined
 if(!s.fields.every(f=>f&&typeof f==='object'&&typeof (f as {id?:unknown}).id==='string'&&typeof (f as {type?:unknown}).type==='string'))return undefined
 return s as unknown as ConfigurationShape
}

const same=(a:unknown,b:unknown)=>JSON.stringify(a??null)===JSON.stringify(b??null)
/** 面板权限只许相同或更少：数组取子集，布尔只许 true → false。 */
function permissionsNotWider(old:unknown,next:unknown):boolean{
 const o=(old??{}) as Record<string,unknown>,n=(next??{}) as Record<string,unknown>
 for(const [key,value] of Object.entries(n)){
  if(value===undefined||value===false)continue
  const before=o[key]
  if(Array.isArray(value)){if(!Array.isArray(before)||!value.every(v=>before.some(b=>same(b,v))))return false;continue}
  if(value===true){if(before!==true)return false;continue}
  if(!same(before,value))return false
 }
 return true
}
function narrowGrant(raw:string,from:string,to:'read'|'read-write'):string|undefined{
 try{
  const g=JSON.parse(raw)
  if(!g||typeof g!=='object'||g.version!==1||g.access!==from||Object.keys(g).some(k=>!['version','path','device','inode','access'].includes(k)))return undefined
  return from===to?raw:JSON.stringify({...g,access:to})
 }catch{return undefined}
}

/** 纯函数：旧声明摘要 + 旧值 → 新声明下能沿用的值。拒绝时整份不搬；字段级不合格的单独丢掉。 */
export function planConfigurationMigration(old:ConfigurationShape,next:PluginInfo,values:Record<string,string>):MigrationPlan{
 const now=configurationShape(next)
 if(old.name!==next.name)return {ok:false,reason:'name'}
 if(!next.config)return {ok:false,reason:'config'}
 // 换目录只许「搬进随包副本」（2026-11-28 评审裁决）：builtin 由宿主按应用包里的目录判定（plugins.ts 扫 builtinPluginsDir 时盖章），
 // 插件目录里的任何文件（包括市场收据 .eas-market-source.json）都不算身份证明——手装的同名包自带 {"id":"official"} 收据、版本更高，
 // 就能盖过随包并冒充市场来源。同目录（old.root===now.root）不看来源：键本来就按目录分开。
 if(old.root!==now.root&&now.source!=='builtin')return {ok:false,reason:'root'}
 // 同目录也要同来源（2026-11-28 终审）：市场副本授权过、同一路径又被手装的同名包覆盖，键按目录算会撞上，不许继承
 if(old.root===now.root&&old.source!==now.source)return {ok:false,reason:'source'}
 // 旧宿主存的（没有声明摘要）：来源无从核对，只有接收方在随包目录（宿主按应用包判定，别的包放不进去）才认；
 // 能走到这里的旧格式记录声明必然和现在不同（相同就是同一个键），所以等于「认不出来源且声明变了 → 拒」
 if(old.legacy&&now.source!=='builtin')return {ok:false,reason:'source'}
 if(!same(old.mcp,now.mcp))return {ok:false,reason:'mcp'}
 if(!same(old.remote,now.remote))return {ok:false,reason:'remote'}
 if(!permissionsNotWider(old.permissions,now.permissions))return {ok:false,reason:'permissions'}
 const out:Record<string,string>={},carried:string[]=[],dropped:string[]=[]
 for(const [id,value] of Object.entries(values)){
  const before=old.fields.find(f=>f.id===id),field=(next.config as PluginConfig).fields.find(f=>f.id===id)
  if(!before||!field||before.type!==field.type||typeof value!=='string'){dropped.push(id);continue}
  let kept:string|undefined
  if(field.type==='directory'){
   // 只许不变或收紧：read → read-write 放宽，不搬
   if(before.access===field.access||(before.access==='read-write'&&field.access==='read'))kept=narrowGrant(value,before.access as string,field.access)
  }else if(field.type==='enum')kept=field.options.some(o=>o.value===value)?value:undefined
  else if(field.type==='string')kept=value.length<=field.maxLength?value:undefined
  else if(field.type==='secret')kept=value.length<=16384?value:undefined
  if(kept===undefined){dropped.push(id);continue}
  out[id]=kept;carried.push(id)
 }
 return {ok:true,values:out,carried,dropped}
}

/** 旧宿主（0.7.0 之前）存的值没有声明摘要：按「当前声明去掉只影响展示的属性 / 去掉至多两个可选字段」× 候选根目录现算旧键，
 *  哈希对上了就知道旧声明是什么。对不上就不搬（宁可让用户重选，也不猜）。 */
function* legacyCandidates(info:PluginInfo,roots:LegacyRoot[]):Generator<{candidate:PluginInfo;source:ConfigurationSource}>{
 if(!info.config)return
 const strip=(c:PluginConfig,mode:number):PluginConfig=>({...c,fields:c.fields.map(f=>{
  if(mode&1&&f.type==='directory'&&'registeredBase' in f){const {registeredBase:_r,...rest}=f;return rest}
  if(mode&2&&f.type==='secret'&&'help' in f){const {help:_h,...rest}=f;return rest}
  return f
 })})
 const configs=new Map<string,PluginConfig>()
 for(let mode=0;mode<4;mode++){
  const base=strip(info.config,mode),optional=base.fields.map((f,i)=>f.required?-1:i).filter(i=>i>=0)
  const drops:number[][]=[[]]
  for(const a of optional){drops.push([a]);for(const b of optional)if(b>a)drops.push([a,b])}
  for(const drop of drops){
   const fields=base.fields.filter((_f,i)=>!drop.includes(i))
   if(!fields.length)continue
   const c={...base,fields};configs.set(JSON.stringify(c),c)
  }
 }
 const seen=new Set<string>()
 for(const r of [{root:info.root,source:configurationSource(info)},...roots]){
  if(seen.has(r.root))continue;seen.add(r.root)
  for(const config of configs.values()){
   yield {candidate:{...info,root:r.root,config,...(info.mcp?{mcp:rebase(info.mcp,info.root,r.root) as PluginInfo['mcp']}:{})},source:r.source}
  }
 }
}
function legacyShape(resource:string,info:PluginInfo,roots:LegacyRoot[]):ConfigurationShape|undefined{
 for(const {candidate,source} of legacyCandidates(info,roots))if(configurationScope(candidate).resource===resource)return {...configurationShape(candidate,source),legacy:true}
 return undefined
}
/** 旧宿主可能写过的设置文件名（不解密就能认出「这是插件设置」，OAuth 令牌 / 恢复记录不在里面）。 */
function legacyFileNames(store:PluginCredentialStore,info:PluginInfo,roots:LegacyRoot[]):Set<string>{
 const names=new Set<string>()
 for(const {candidate} of legacyCandidates(info,roots))names.add(store.configurationFileName(configurationScope(candidate)))
 return names
}

/** 新键下有值就直接返回；没有就尝试从最近一次的旧键沿用（只看最近那一份，不往更早翻，免得把用户后来清掉的设置翻回来）。
 *  没搬成（拒绝 / 没东西可搬 / 认不出旧声明）就给新键记「已判过」：之后不再重试、不再记日志，启动也不再因为旧键要密钥柜租约。 */
export function loadOrMigrateConfiguration(store:PluginCredentialStore,info:PluginInfo,protection:CredentialProtection,options:{roots?:()=>LegacyRoot[];log?:(line:string)=>void}={}):Record<string,string>|undefined{
 const scope=configurationScope(info)
 const current=store.loadConfiguration(scope,protection)
 if(current!==undefined||!info.config||store.configurationDecided(scope))return current
 const log=options.log??((line:string)=>console.info(line))
 const roots=options.roots?.()??[]
 // 有旧设置但没搬成 → 记「已判过」。一份都解不出来时，只在启动闸会因此要租约的情况下才记（免得给从没存过的插件平白建文件）
 const decide=(line?:string,found=true)=>{
  if(line)log(`[plugin-config] ${info.name}: ${line}`)
  if(found||store.hasOtherConfiguration(scope,()=>legacyFileNames(store,info,roots)))store.markConfigurationDecided(scope)
  return undefined
 }
 const candidates=store.configurationCandidates(scope,protection)
 if(!candidates.length)return decide(undefined,false)
 const latest=candidates.reduce((a,b)=>b.modified>a.modified?b:a)
 const old=parseShape(latest.shape)??(latest.shape===undefined?legacyShape(latest.resource,info,roots):undefined)
 if(!old||old.name!==info.name)return decide('earlier settings found but their declaration could not be identified; not carried over')
 const plan=planConfigurationMigration(old,info,latest.values)
 if(!plan.ok)return decide(`earlier settings not carried over (${plan.reason} changed)`)
 if(!plan.carried.length)return decide(plan.dropped.length?`earlier settings not carried over (${plan.dropped.join(', ')} changed)`:undefined)
 store.saveConfiguration(scope,plan.values,protection,configurationShape(info))
 log(`[plugin-config] ${info.name}: carried ${plan.carried.length} setting(s) over from the previous version (${plan.carried.join(', ')})${plan.dropped.length?`; ${plan.dropped.length} must be set again (${plan.dropped.join(', ')})`:''}`)
 return plan.values
}

/** 启动时判要不要拿密钥柜租约：新键存在，或（还没判过时）同插件有旧的**插件设置**文件，就算「存过」。只看存在、不解密。 */
export function hasStoredConfiguration(store:PluginCredentialStore,info:PluginInfo,roots:LegacyRoot[]=[]):boolean{
 const scope=configurationScope(info)
 if(store.hasConfiguration(scope))return true
 if(store.configurationDecided(scope))return false
 return store.hasOtherConfiguration(scope,()=>legacyFileNames(store,info,roots))
}
