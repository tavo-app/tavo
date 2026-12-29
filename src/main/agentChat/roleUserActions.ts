import {noteRoleDelivery} from '../roles/roleDeliveryReceipt.ts'
import { app, BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron'
import fs from 'node:fs'
import {guardedHandle} from '../ipcGuard'
import {guardDir,guardPath,realResolve} from '../fileAccess/fsGuard'
import {loadProjects} from '../projects/projects'
import {tm} from '../../shared/i18n/current.ts'
import {projectRootOf} from '../../shared/roleWorktree.ts'
import {saveRoleReport} from '../roles/roleReportSave.ts'
import {approveRoleFastForward,reviewEvidence,recordRoleRegression} from '../roles/roleApprovedMerge.ts'
import type {RoleAccessSummary,RoleActionView,RoleMergeReview} from '../../shared/roleAccessSummary.ts'
export interface UserRoleLive {instance:object;role:string;cwd:string;busy:boolean;report?:{sequence:number;text:string};receipt?:RoleAccessSummary;systemPrompt?:RoleActionView['systemPrompt']}
type Read=(id:string,sender:number)=>UserRoleLive|null
// Only privileged desktop IPC; never register any of these actions in MCP, agent tools or the phone bridge.
export function registerRoleUserActions(read:Read):void{
 const reviews=new WeakMap<object,{root:string;record:RoleMergeReview}>()
 function get(e:IpcMainInvokeEvent,id:unknown){return typeof id==='string'&&!e.sender.isDestroyed()?read(id,e.sender.id):null}
 function registered(cwd:string):string|null{
  const g=guardDir(projectRootOf(cwd));if(!g.ok||!fs.existsSync(g.path))return null
  return loadProjects().some(p=>p.path&&realResolve(p.path)===g.path)?g.path:null
 }
 async function ask(e:IpcMainInvokeEvent,title:string,detail:string,yes:string):Promise<boolean>{
  const win=BrowserWindow.fromWebContents(e.sender);if(!win||win.isDestroyed())return false
  return (await dialog.showMessageBox(win,{type:'question',message:title,detail,buttons:[tm('chat.roleSafety.cancel'),yes],defaultId:0,cancelId:0,noLink:true})).response===1
 }
 guardedHandle('agentChat:roleActionView',(e,id:unknown):RoleActionView|null=>{
  const l=get(e,id);if(!l)return null
  const review=reviews.get(l.instance)?.record
  return {role:l.role,receipt:l.receipt,reportSequence:!l.busy?l.report?.sequence:undefined,review,canMerge:l.role==='merger'&&!l.busy&&!!l.receipt&&(!review||review.state==='passed'),...(l.systemPrompt===undefined?{}:{systemPrompt:l.systemPrompt})}
 })
 guardedHandle('agentChat:saveRoleReport',async(e,id:unknown,seq:unknown,name:unknown)=>{
  const first=get(e,id);if(!first||typeof seq!=='number')return {status:'unavailable'} as const
  let selectedRoot:string|undefined
  const result=await saveRoleReport({name,guardDir,guardPath,read:()=>{
   const l=get(e,id);if(!l||first.instance!==l.instance||l.busy||!['scout','inspector'].includes(l.role)||!l.report||l.report.sequence!==seq)return null
   const root=registered(l.cwd);selectedRoot=root??undefined;return root?{root,role:l.role,text:l.report.text,sequence:seq}:null
  },confirm:(relative,s)=>ask(e,tm('chat.roleSafety.reportTitle'),tm('chat.roleSafety.reportDetail',{root:s.root,path:relative,text:s.text.slice(0,300)}),tm('chat.roleSafety.report'))})
  if(result.status==='saved'&&result.relative&&selectedRoot&&!noteRoleDelivery(app.getPath('userData'),String(id),selectedRoot,first.role,result.relative,seq))return {...result,status:'savedUnlogged'} as const
  return result
 })
 guardedHandle('agentChat:approveRoleFastForward',async(e,id:unknown,branch:unknown,evidence:unknown)=>{
  const first=get(e,id);if(!first||first.role!=='merger'||first.busy||!first.receipt)return {status:'unavailable'} as const
  const pre=reviewEvidence(evidence),prior=reviews.get(first.instance);if(!pre||prior&&prior.record.state!=='passed')return {status:'unavailable'} as const
  const root=registered(first.cwd);if(!root)return {status:'unavailable'} as const
  let target=''
  const result=await approveRoleFastForward({root,branch,current:()=>{const l=get(e,id);return !!l&&!l.busy&&l.role==='merger'&&l.instance===first.instance&&registered(l.cwd)===root},
   confirm:c=>{target=c.target;return ask(e,tm('chat.roleSafety.mergeTitle'),tm('chat.roleSafety.mergeDetail',c)+'\n'+tm('chat.roleSafety.isolated')+': '+pre,tm('chat.roleSafety.mergeOk'))}})
  if((result.status==='merged'||result.status==='failed')&&result.candidate&&result.before)reviews.set(first.instance,{root,record:{target,pre,before:result.before,candidate:result.candidate,state:result.status==='merged'?'pending':'failed'}})
  return result
 })
 guardedHandle('agentChat:recordRoleRegression',async(e,id:unknown,sha:unknown,outcome:unknown,note:unknown)=>{
  const l=get(e,id);if(!l||l.role!=='merger'||l.busy)return false
  const saved=reviews.get(l.instance);if(!saved||saved.record.candidate!==sha)return false
  const current=()=>{const now=get(e,id);return !!now&&now.instance===l.instance&&!now.busy&&registered(now.cwd)===saved.root&&reviews.get(l.instance)===saved}
  const record=await recordRoleRegression(saved.root,saved.record,outcome,note,current)
  if(!record||!current())return false
  reviews.set(l.instance,{root:saved.root,record});return true
 })
}
