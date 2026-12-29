import { tm } from '../../shared/i18n/current.ts'
import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomBytes} from 'node:crypto'
import {OAuthTokensSchema,type OAuthTokens} from '@modelcontextprotocol/sdk/shared/auth.js'

export interface CredentialScope {plugin:string;issuer:string;resource:string;account:string}
export interface CredentialProtection {assertActive():void;seal(value:string):string;open(cipher:string):string}
function identity(scope:CredentialScope){
 if(!/^[a-z0-9][a-z0-9-]{0,39}$/.test(scope.plugin))throw Error(tm('errPlugin.conn.e43'))
 for(const value of [scope.issuer,scope.resource,scope.account])if(typeof value!=='string'||!value||value.length>4096)throw Error(tm('errPlugin.conn.e44'))
 return JSON.stringify([scope.plugin,scope.issuer,scope.resource,scope.account])
}
/** Only construct with a main-process-owned userData subdirectory, never an IPC path.
 * Synchronous atomic replacement prevents lock/unload callbacks interleaving with commit.
 * No token cache; all reads re-check the vault lease and decrypt on demand.
 */
export class PluginCredentialStore {
 private readonly directory:string
 private readonly now:()=>number
 constructor(directory:string,now:()=>number=Date.now){this.directory=path.resolve(directory);this.now=now}
 private file(scope:CredentialScope,kind:'oauth'|'configuration'|'dynamic-oauth'='oauth'){return path.join(this.directory,scope.plugin+'-'+createHash('sha256').update(identity(scope)+(kind==='oauth'?'':'\n'+kind)).digest('hex')+'.json')}
 private checkDirectory(create=false){
  if(create)fs.mkdirSync(this.directory,{recursive:true,mode:0o700})
  if(fs.realpathSync(this.directory)!==this.directory||!fs.lstatSync(this.directory).isDirectory())throw Error(tm('errPlugin.conn.e45'))
 }
 private checkFile(file:string){
  try{const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>256*1024)throw Error(tm('errPlugin.conn.e46'))}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
 }
 load(scope:CredentialScope,protection:CredentialProtection):OAuthTokens|undefined {
  protection.assertActive();const file=this.file(scope)
  if(!fs.existsSync(this.directory))return undefined
  this.checkDirectory();this.checkFile(file)
  let cipher:string
  try{cipher=fs.readFileSync(file,'utf8')}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error}
  try{
   const payload=JSON.parse(protection.open(cipher))
   if(payload.version!==1||payload.scope!==identity(scope))throw Error('scope')
   const tokens=OAuthTokensSchema.parse(payload.tokens)
   if(tokens.expires_in!==undefined){
    if(typeof payload.savedAt!=='number'||!Number.isFinite(payload.savedAt)||payload.savedAt>this.now())tokens.expires_in=0
    else tokens.expires_in=Math.max(0,tokens.expires_in-Math.ceil((this.now()-payload.savedAt)/1000))
   }
   protection.assertActive();return tokens
  }catch{throw Error(tm('errPlugin.conn.e47'))}
 }
 save(scope:CredentialScope,tokens:OAuthTokens,protection:CredentialProtection){
  protection.assertActive();const file=this.file(scope)
  const payload=JSON.stringify({version:1,savedAt:this.now(),scope:identity(scope),tokens:OAuthTokensSchema.parse(tokens)})
  this.writePayload(file,payload,protection)
 }
 /** Dynamic public client and tokens form one atomic encrypted record; never two files. */
 saveDynamicAuthorization(scope:CredentialScope,value:{clientId:string;tokens:OAuthTokens},protection:CredentialProtection){
  protection.assertActive();assertClientId(value.clientId)
  const payload=JSON.stringify({version:3,kind:'dynamic-oauth',scope:identity(scope),savedAt:this.now(),clientId:value.clientId,tokens:OAuthTokensSchema.parse(value.tokens)})
  this.writePayload(this.file(scope,'dynamic-oauth'),payload,protection)
 }
 loadDynamicAuthorization(scope:CredentialScope,protection:CredentialProtection):{clientId:string;tokens:OAuthTokens}|undefined{
  protection.assertActive();const file=this.file(scope,'dynamic-oauth')
  if(!fs.existsSync(this.directory))return undefined
  this.checkDirectory();this.checkFile(file)
  let cipher:string
  try{cipher=fs.readFileSync(file,'utf8')}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error}
  try{
   const payload=JSON.parse(protection.open(cipher))
   if(payload.version!==3||payload.kind!=='dynamic-oauth'||payload.scope!==identity(scope))throw Error('scope')
   assertClientId(payload.clientId)
   const tokens=OAuthTokensSchema.parse(payload.tokens)
   if(tokens.expires_in!==undefined){
    if(typeof payload.savedAt!=='number'||!Number.isFinite(payload.savedAt)||payload.savedAt>this.now())tokens.expires_in=0
    else tokens.expires_in=Math.max(0,tokens.expires_in-Math.ceil((this.now()-payload.savedAt)/1000))
   }
   protection.assertActive();return {clientId:payload.clientId,tokens}
  }catch{throw Error(tm('errPlugin.conn.e48'))}
 }
 removeDynamicAuthorization(scope:CredentialScope){
  const file=this.file(scope,'dynamic-oauth');if(!fs.existsSync(this.directory))return
  this.checkDirectory();this.checkFile(file)
  try{fs.unlinkSync(file)}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
 }
 private writePayload(file:string,payload:string,protection:CredentialProtection){
  protection.assertActive()
  if(Buffer.byteLength(payload)>64*1024)throw Error(tm('errPlugin.conn.e49'))
  const cipher=protection.seal(payload)
  this.checkDirectory(true);this.checkFile(file)
  const tmp=file+'.'+randomBytes(12).toString('hex')+'.tmp'
  try{
   fs.writeFileSync(tmp,cipher,{encoding:'utf8',mode:0o600,flag:'wx'})
   fs.chmodSync(tmp,0o600)
   protection.assertActive();fs.renameSync(tmp,file)
  }finally{try{fs.unlinkSync(tmp)}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}}
 }
 /** Configuration values are never OAuth tokens, even under the same scope.
  * Scope must include the installed connection + schema identity chosen by main.
  * All values (including ordinary strings) are encrypted; no renderer readback here.
  */
 saveConfiguration(scope:CredentialScope,values:unknown,protection:CredentialProtection,shape?:unknown){
  protection.assertActive()
  // shape（2026-11-28 T6b）：存值时一并记下「当时的声明摘要」（字段 id / 类型 / 访问范围、根目录、来源），只在加密信封里。
  // 插件升级后存储键会变，宿主靠它判断旧值能不能按字段名搬过去（configurationMigration.ts）。旧宿主读到多出来的键照常忽略。
  if(shape!==undefined&&(!shape||typeof shape!=='object'||Array.isArray(shape)))throw Error(tm('errPlugin.conn.e51'))
  const payload=JSON.stringify({version:2,kind:'configuration',scope:identity(scope),values:configurationValues(values),...(shape!==undefined?{shape}:{})})
  const file=this.file(scope,'configuration')
  this.writePayload(file,payload,protection)
  // 带 shape 的（插件设置本体，不含 jev 恢复记录）旁边放一个空的 .cfg 标记：启动时不解密也能分清「这是插件设置」还是 OAuth 令牌 / 恢复记录
  if(shape!==undefined)this.touchMarker(file,'cfg')
 }
 private marker(file:string,ext:'cfg'|'decided'){return file.replace(/\.json$/,'.'+ext)}
 private touchMarker(file:string,ext:'cfg'|'decided'){
  const marker=this.marker(file,ext);this.checkDirectory(true);this.checkFile(marker)
  try{fs.writeFileSync(marker,'',{mode:0o600,flag:'wx'})}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error}
 }
 /** 配置文件名（不含目录）。只给升级沿用现算旧键用。 */
 configurationFileName(scope:CredentialScope){return path.basename(this.file(scope,'configuration'))}
 /** 升级沿用对这个键「已经判过、没东西可搬」：之后不再重试、不再要租约。不含任何内容。 */
 markConfigurationDecided(scope:CredentialScope){this.touchMarker(this.file(scope,'configuration'),'decided')}
 configurationDecided(scope:CredentialScope):boolean{
  if(!fs.existsSync(this.directory))return false
  this.checkDirectory()
  const marker=this.marker(this.file(scope,'configuration'),'decided')
  try{this.checkFile(marker);return fs.existsSync(marker)}catch{return false}
 }
 /** 同一插件、同一 issuer / account 下**别的**存储键里的配置（升级前的旧键）。要租约、会解密；解不开 / 不是配置 / 文件名与信封里的键对不上的一律跳过。
  *  只给 configurationMigration 用；返回值只在主进程里。 */
 configurationCandidates(scope:CredentialScope,protection:CredentialProtection):{resource:string;values:Record<string,string>;shape?:unknown;modified:number}[]{
  protection.assertActive();identity(scope)
  if(!fs.existsSync(this.directory))return []
  this.checkDirectory()
  const own=this.file(scope,'configuration'),pattern=new RegExp('^'+scope.plugin+'-[a-f0-9]{64}\\.json$')
  const out:{resource:string;values:Record<string,string>;shape?:unknown;modified:number}[]=[]
  for(const name of fs.readdirSync(this.directory)){
   const file=path.join(this.directory,name)
   if(!pattern.test(name)||file===own)continue
   let cipher:string,modified:number
   try{this.checkFile(file);modified=fs.statSync(file).mtimeMs;cipher=fs.readFileSync(file,'utf8')}catch{continue}
   try{
    const payload=JSON.parse(protection.open(cipher))
    if(payload?.version!==2||payload.kind!=='configuration'||typeof payload.scope!=='string')continue
    const s=JSON.parse(payload.scope)
    if(!Array.isArray(s)||s.length!==4||s[0]!==scope.plugin||s[1]!==scope.issuer||s[3]!==scope.account||typeof s[2]!=='string')continue
    if(this.file({plugin:s[0],issuer:s[1],resource:s[2],account:s[3]},'configuration')!==file)continue
    out.push({resource:s[2],values:configurationValues(payload.values),...(payload.shape!==undefined?{shape:payload.shape}:{}),modified})
   }catch{continue}
  }
  protection.assertActive()
  return out
 }
 /** 同一插件下有没有除本键之外的**插件设置**文件：带 .cfg 标记的（新宿主写的），或文件名在 known 里的（旧宿主写的，由调用方按候选声明现算）。
  *  OAuth 令牌、jev 恢复记录不算。只看存在、不解密、不要租约（启动时判要不要先拿密钥柜租约用）。 */
 hasOtherConfiguration(scope:CredentialScope,known:()=>ReadonlySet<string>=()=>new Set()):boolean{
  identity(scope)
  if(!fs.existsSync(this.directory))return false
  this.checkDirectory()
  const own=path.basename(this.file(scope,'configuration')),pattern=new RegExp('^'+scope.plugin+'-[a-f0-9]{64}\\.json$')
  const names=new Set(fs.readdirSync(this.directory))
  let legacy:ReadonlySet<string>|undefined // 现算旧键要几百上千次哈希：只在真有没标记的文件时才算
  for(const name of names){
   if(name===own||!pattern.test(name))continue
   if(names.has(name.replace(/\.json$/,'.cfg')))return true
   if((legacy??=known()).has(name))return true
  }
  return false
 }
 loadConfiguration(scope:CredentialScope,protection:CredentialProtection):Record<string,string>|undefined{
  protection.assertActive();const file=this.file(scope,'configuration')
  if(!fs.existsSync(this.directory))return undefined
  this.checkDirectory();this.checkFile(file)
  let cipher:string
  try{cipher=fs.readFileSync(file,'utf8')}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error}
  try{
   const payload=JSON.parse(protection.open(cipher))
   if(payload.version!==2||payload.kind!=='configuration'||payload.scope!==identity(scope))throw Error('scope')
   const values=configurationValues(payload.values)
   protection.assertActive();return values
  }catch{throw Error(tm('errPlugin.conn.e50'))}
 }
 /** Remove all configurations/accounts for one plugin without unlocking/decrypting.
  * Owner prefix is deliberately non-secret; encrypted payload remains scope-bound.
  * This is the pre-release storage layout, not a migration of other apps' credentials.
  */
 removePlugin(plugin:string){
  if(!/^[a-z0-9][a-z0-9-]{0,39}$/.test(plugin))throw Error(tm('errPlugin.conn.e43'))
  if(!fs.existsSync(this.directory))return
  this.checkDirectory()
  const pattern=new RegExp('^'+plugin+'-[a-f0-9]{64}\\.(json|cfg|decided)$')
  const files=fs.readdirSync(this.directory).filter(name=>pattern.test(name)).map(name=>path.join(this.directory,name))
  for(const file of files)this.checkFile(file)
  for(const file of files){try{fs.unlinkSync(file)}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}}
 }
 /** Whether a configuration was ever saved for this scope. Existence check only: no decryption, no lease, no unlock.
  * Lets a plugin whose fields are all optional start without touching the vault when nothing was saved (2026-10-14). */
 hasConfiguration(scope:CredentialScope):boolean{
  if(!fs.existsSync(this.directory))return false
  this.checkDirectory()
  const file=this.file(scope,'configuration')
  try{this.checkFile(file);return fs.existsSync(file)}catch{return false}
 }
 /** Local removal needs no decryption/unlock; caller must first invalidate active requests. */
 removeConfiguration(scope:CredentialScope){
  const file=this.file(scope,'configuration');if(!fs.existsSync(this.directory))return
  this.checkDirectory()
  for(const target of [file,this.marker(file,'cfg'),this.marker(file,'decided')]){
   this.checkFile(target)
   try{fs.unlinkSync(target)}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
  }
 }
 remove(scope:CredentialScope){
  const file=this.file(scope);if(!fs.existsSync(this.directory))return
  this.checkDirectory();this.checkFile(file)
  try{fs.unlinkSync(file)}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
 }
}

/** Storage envelope bounds only; field/type/grant validation is mandatory upstream. */
function configurationValues(raw:unknown):Record<string,string>{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error(tm('errPlugin.conn.e51'))
 const entries=Object.entries(raw)
 if(entries.length>32)throw Error(tm('errPlugin.conn.e52'))
 for(const [id,value] of entries){
  if(!/^[a-z][a-z0-9-]{0,39}$/.test(id)||typeof value!=='string'||value.length>16384||value.includes('\0'))throw Error(tm('errPlugin.conn.e53'))
 }
 return Object.fromEntries(entries) as Record<string,string>
}

function assertClientId(value:unknown):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>2048||/[\x00-\x1f\x7f]/.test(value))throw Error(tm('errPlugin.conn.e54'))
}
