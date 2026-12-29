import type {PluginInfo} from '../../shared/types'
import {tm} from '../../shared/i18n/current.ts'
import {versionParts} from './pluginCompatibility.ts'

function newer(a:number[],b:number[]):boolean{
 for(let i=0;i<3;i++){if(a[i]!==b[i])return a[i]>b[i]}
 return false
}

/** 同名时：内置版本严格更高才改用内置（2026-10-16 起，让随包新版能盖过用户目录里的旧副本）；
 *  否则保留用户副本（含任一方版本未知 / 非法）。两种情况都把被盖住的一方写进 shadowedBuiltin，不静默切换。 */
export function mergePluginCopies(user:PluginInfo[],builtin:PluginInfo[]):PluginInfo[]{
 const bundled=new Map(builtin.map(p=>[p.name,p]))
 const taken=new Set(user.map(p=>p.name))
 return [...user.map(p=>{
  const other=bundled.get(p.name)
  if(!other)return p
  // 用户自建的（台账里有记录）永远不盖随包插件：自建名字本来强制带 my- 前缀，撞上说明随包后来出了同名插件，随包为准、自建副本保留未删
  if(p.authored||p.authoredModified)return {...other,shadowedBuiltin:tm('errPlugin.copies.authoredShadowed')}
  const uv=versionParts(p.version),bv=versionParts(other.version)
  if(uv&&bv&&newer(bv,uv))return {...other,shadowedBuiltin:tm('errPlugin.copies.builtinWins',{user:p.version as string,builtin:other.version as string})}
  return {...p,shadowedBuiltin:tm('errPlugin.copies.userWins',{builtin:other.version?'v'+other.version:tm('errPlugin.copies.unknown')})}
 }),...builtin.filter(p=>!taken.has(p.name))]
}
