import { tm } from '../../shared/i18n/current.ts'
import type {PluginInfo} from '../../shared/types'
export type ConfigurationResult={ok:true;configured:string[];tools?:number}|{ok:false;error:string}
interface Dependencies {
 acquire:(info:PluginInfo)=>{assertActive:()=>void;dispose:()=>void}
 find:(id:string)=>PluginInfo|undefined
 confirm:(info:PluginInfo,action:'save'|'clear')=>Promise<boolean>
 assertIdle:(name:string)=>void
 load:(info:PluginInfo)=>Record<string,string>|undefined
 save:(info:PluginInfo,values:Record<string,string>)=>void
 clear?:(info:PluginInfo)=>void
 probe?:(info:PluginInfo)=>Promise<number>
 pickDirectory?:(info:PluginInfo,field:string)=>Promise<string|undefined>
 /** 2026-11-25：按「软件里已注册知识库」的 id 授权（不弹系统目录选择器）。路径只在主进程里从注册表取，不经过渲染层 / 插件面板；
  *  实现方仍要弹原生确认框，用户点了才返回授权。库不存在 / 校验不过返回 undefined 或抛错。 */
 baseGrant?:(info:PluginInfo,field:string,baseId:string)=>Promise<string|undefined>
}
export const configurationIdentity=(info:PluginInfo)=>JSON.stringify([info.name,info.root,info.config,info.mcp,info.remote,info.permissions])
/** No paths/endpoints or credentials returned to renderer. Omitted fields retain values;
 * null explicitly clears an optional field. Directory grants require a separate native picker. */
export function createConfigurationActions(deps:Dependencies){
 return async(action:unknown,id:unknown,patch?:unknown):Promise<ConfigurationResult>=>{
  let lease:ReturnType<Dependencies["acquire"]>|undefined
  try{
   if(typeof action!=='string'||!['status','save','directory','test','clear'].includes(action)||typeof id!=='string'||!/^eas:[a-z0-9][a-z0-9-]{0,39}$/.test(id))throw Error(tm('errPlugin.conn.e10'))
   const info=deps.find(id)
   if(!info||info.cli!=='eas'||!info.config)throw Error(tm('errPlugin.conn.e11'))
   if(action!=='status')lease=deps.acquire(info)
   if(action==='test'){
    if(info.enabled===false||!deps.probe)throw Error(tm('errPlugin.conn.e12'))
    const snapshot=configurationIdentity(info),tools=await deps.probe(info)
    lease!.assertActive()
    const current=deps.find(id)
    if(!current||current.enabled===false||configurationIdentity(current)!==snapshot)throw Error(tm('errPlugin.conn.e13'))
    if(!Number.isInteger(tools)||tools<0)throw Error(tm('errPlugin.conn.e14'))
    const values=deps.load(info)??{}
    return {ok:true,configured:info.config.fields.filter(f=>!!values[f.id]).map(f=>f.id),tools}
   }
   if(action==='directory'){
    // patch 是字符串 = 字段 id，走系统目录选择器（老行为）；是 { field, baseId } = 用软件里已注册的知识库（只许声明了 registeredBase 的只读目录字段）
    const byBase=patch!==null&&typeof patch==='object'&&!Array.isArray(patch)?patch as Record<string,unknown>:undefined
    const field=info.config.fields.find(f=>f.id===(byBase?byBase.field:patch)&&f.type==='directory')
    if(!field)throw Error(tm('errPlugin.conn.e15'))
    if(byBase){
     if(!deps.baseGrant||typeof byBase.baseId!=='string'||!byBase.baseId||Object.keys(byBase).some(k=>k!=='field'&&k!=='baseId')||field.type!=='directory'||field.registeredBase!==true||field.access!=='read')throw Error(tm('errPlugin.conn.e15'))
    }else if(!deps.pickDirectory)throw Error(tm('errPlugin.conn.e15'))
    const snapshot=configurationIdentity(info)
    const grant=byBase?await deps.baseGrant!(info,field.id,byBase.baseId as string):await deps.pickDirectory!(info,field.id)
    if(grant===undefined)return {ok:false,error:tm('errPlugin.conn.e04')}
    lease!.assertActive()
    const current=deps.find(id)
    if(!current||configurationIdentity(current)!==snapshot)throw Error(tm('errPlugin.conn.e05'))
    deps.assertIdle(info.name)
    const values={...deps.load(info),[field.id]:grant}
    deps.save(info,values)
    return {ok:true,configured:info.config.fields.filter(f=>!!values[f.id]).map(f=>f.id)}
   }
   if(action==='save'||action==='clear'){
    if(action==='save'&&(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).length>32))throw Error(tm('errPlugin.conn.e16'))
    const snapshot=configurationIdentity(info)
    if(!await deps.confirm(info,action))return {ok:false,error:tm('errPlugin.conn.e04')}
    lease!.assertActive()
    const current=deps.find(id)
    if(!current||configurationIdentity(current)!==snapshot)throw Error(tm('errPlugin.conn.e05'))
    if(action==='clear'){if(!deps.clear)throw Error(tm('errPlugin.conn.e17'));deps.clear(info);return {ok:true,configured:[]}}
    deps.assertIdle(info.name)
    const values={...deps.load(info)}
    for(const [key,value] of Object.entries(patch as Record<string,unknown>)){
     const field=info.config.fields.find(f=>f.id===key)
     if(!field)throw Error(tm('errPlugin.conn.e18'))
     if(value===null){delete values[key];continue}
     if(field.type==='directory')throw Error(tm('errPlugin.conn.e19'))
     if(typeof value!=='string'||value.includes('\0'))throw Error(tm('errPlugin.conn.e20'))
     if(field.type==='string'&&value.length>field.maxLength||field.type==='secret'&&value.length>16384)throw Error(tm('errPlugin.conn.e21'))
     if(field.type==='enum'&&!field.options.some(o=>o.value===value))throw Error(tm('errPlugin.conn.e22'))
     values[key]=value
    }
    for(const field of info.config.fields){
     if(field.required&&!values[field.id]?.trim())throw Error(tm('errPlugin.conn.requiredField',{label:field.label}))
    }
    deps.save(info,values)
    return {ok:true,configured:info.config.fields.filter(f=>!!values[f.id]).map(f=>f.id)}
   }
   const values=deps.load(info)??{}
   return {ok:true,configured:info.config.fields.filter(f=>!!values[f.id]).map(f=>f.id)}
  }catch(error){return {ok:false,error:error instanceof Error?error.message:tm('errPlugin.conn.e23')}}finally{lease?.dispose()}
 }
}
