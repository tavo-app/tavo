import fs from 'node:fs'
import path from 'node:path'
import {safeHistoryKey} from '../chatHistory/agentHistoryKey.ts'
import {createHash} from 'node:crypto'
/** Only main-process session facts (or committed canvas facts after restart). Never an ac-N. */
export function commandOwner(p:{cli?:unknown;accountId?:unknown;resumeId?:unknown;agentNodeId?:unknown;agentLeafId?:unknown}){
 const pane=p.agentNodeId?'node:'+p.agentNodeId:p.agentLeafId?'leaf:'+p.agentLeafId:null
 if(!pane||typeof p.cli!=='string'||typeof p.resumeId!=='string'||!p.resumeId)return undefined
 return createHash('sha256').update(JSON.stringify([pane,p.cli,p.accountId==='default'?null:p.accountId??null,p.resumeId])).digest('hex')
}

/** No pane/CLI needs to be started. A restored split pane looks up its local archive,
 * not a caller-supplied cwd/account. The job must also carry the matching main-issued
 * stamp. Archives and cloud jobs predating those identity facts are not guessed. */
export function archivedCommandOrigin(userData:string,key:unknown,resumeId:unknown){
 if(typeof key!=='string'||!safeHistoryKey(key)||typeof resumeId!=='string'||!resumeId)return
 try{
  const dir=path.join(fs.realpathSync(userData),'agent-history'),file=path.join(dir,key+'.json')
  const stat=fs.lstatSync(file)
  if(!stat.isFile()||fs.realpathSync(dir)!==dir||stat.size>8*1024*1024)return
  const r=JSON.parse(fs.readFileSync(file,'utf8'))
  if(!Array.isArray(r.turns)||!r.turns.length||!safeHistoryKey(typeof r.moduleId==='string'?r.moduleId:'')||r.resumeId!==resumeId||typeof r.cwd!=='string'||!path.isAbsolute(r.cwd))return
  return {root:fs.realpathSync(r.cwd),leaf:r.moduleId,owner:commandOwner({agentLeafId:r.moduleId,cli:r.resumeCli,accountId:r.accountId,resumeId})}
 }catch{return}
}
