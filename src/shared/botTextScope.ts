import { PLAN_ROLES, type PlanRole } from './botCoordinatorPlan.ts'
/** Public display and user intent only. No account, filesystem path, grant, or spend receipt crosses IPC. */
export interface BotScopeDraft { allows:PlanRole[]; perTask:1|2; total:number; brandWriter:boolean }
export interface BotScopeView extends BotScopeDraft {
  revision:string|null; pin:string|null; enabled:boolean; matches:boolean; available:PlanRole[]
  remaining:number; billing:'covered'|'unverified'; model:string; effort?:string
}
export interface BotDirectTarget { role:PlanRole; pin:string }
export const isScopePin=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/u.test(v)
export const validDirectTarget=(v:unknown):v is BotDirectTarget=>{
 if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))return false
 const t=v as Record<string,unknown>
 return Object.keys(t).length===2&&Object.keys(t).every(k=>k==='role'||k==='pin')&&PLAN_ROLES.some(r=>r===t.role)&&isScopePin(t.pin)
}
