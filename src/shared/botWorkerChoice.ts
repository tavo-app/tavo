import type {PlanRole} from './botCoordinatorPlan.ts'
import type {BotModelCatalog} from './botConversation.ts'
import {validPersonalRoleContract} from './personalRoleContract.ts'
export type WorkerChoice={engine?:string;model?:string;effort?:string;contract?:string}
export type WorkerSnapshot={role:PlanRole;engine:string;model:string;effort?:string;contract:string;recipient:string;choice:WorkerChoice}
export type WorkerOption={engine:string;ready:boolean;catalog?:BotModelCatalog}
const record=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&[null,Object.prototype].includes(Object.getPrototypeOf(v))&&Object.keys(v).every(k=>keys.includes(k))
const param=(x:unknown,max:number):x is string=>typeof x==='string'&&!!x&&x===x.trim()&&x.length<=max&&!/[\x00-\x1f\x7f]/u.test(x)
export function validateWorkerChoice(v:unknown):WorkerChoice|null{
 if(!record(v,['engine','model','effort','contract']))return null
 const out:WorkerChoice={}
 for(const k of ['engine','model','effort','contract'] as const){
  if(!Object.hasOwn(v,k))continue
  const x=v[k];if(typeof x!=='string')return null
  if(k==='contract'){if(!validPersonalRoleContract(x))return null;if(x.trim())out.contract=x.trim();continue}
  if(!param(x,k==='model'?512:64))return null
  if(k==='engine'&&!/^[a-z][a-z0-9-]*$/u.test(x))return null
  out[k]=x
 }
 return out
}
export function validWorkerSnapshots(v:unknown,steps:readonly {role:string}[]):v is WorkerSnapshot[]{
 return Array.isArray(v)&&v.length===steps.length&&v.every((s,i)=>record(s,['role','engine','model','effort','contract','recipient','choice'])&&s.role===steps[i].role&&param(s.engine,64)&&param(s.model,512)&&(s.effort===undefined||param(s.effort,48))&&validPersonalRoleContract(s.contract)&&typeof s.recipient==='string'&&/^[a-f0-9]{64}$/u.test(s.recipient)&&!!validateWorkerChoice(s.choice))
}
