import { PLAN_ROLES, type PlanRole } from '../../shared/botCoordinatorPlan.ts'

/** Main-only value comparison. All live facts must come from host preflight/registry, not
 * from a renderer, model output or transcript. A match is neither a permission nor a debit.
 * The caller must atomically reserve the full chain and recheck the live binding at submission. */
export interface ScopeBinding {
  projectId:string; botId:string; projectStamp:string; rosterStamp:string
  engine:string; accountTarget:string; model:string; effort?:string
}
export interface TextAllowance {
  binding:ScopeBinding; allows:readonly PlanRole[]; perTask:1|2; remaining:number
}
export interface ScopedTextRequest {
  binding:ScopeBinding; roles:readonly PlanRole[]; available:readonly PlanRole[]
  capability:'text-only'|'external'; billing:'covered'|'unverified'
}
export type TextScopeMatch =
  | {kind:'none'|'unsupported'}
  | {kind:'review'; reason:'no-allowance'|'binding'|'roles'|'budget'|'billing'}
  | {kind:'matches'; slots:1|2}

const opaque = (value:unknown, max:number) => typeof value === 'string' && value.length > 0 &&
  value.length <= max && value.trim() === value && !/[\u0000-\u001f\u007f]/u.test(value)
const stamp = (value:unknown) => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value)
const bindingKeys = ['projectId','botId','projectStamp','rosterStamp','engine','accountTarget','model','effort'] as const
function validBinding(b:ScopeBinding | null | undefined):boolean {
  return !!b && Object.hasOwn(b,'projectId') && Object.hasOwn(b,'botId') &&
    opaque(b.projectId,256) && opaque(b.botId,256) && stamp(b.projectStamp) && stamp(b.rosterStamp) &&
    opaque(b.engine,100) && stamp(b.accountTarget) && opaque(b.model,512) &&
    (b.effort === undefined || opaque(b.effort,48))
}
function roleList(rows:readonly PlanRole[], maximum:number):boolean {
  return Array.isArray(rows) && rows.length > 0 && rows.length <= maximum &&
    new Set(rows).size === rows.length && Array.from(rows).every(r=>PLAN_ROLES.includes(r))
}

export function matchTextAllowance(rule:TextAllowance|null,request:ScopedTextRequest):TextScopeMatch {
  const {binding,roles,available,capability,billing}=request
  // The coordinator already answered, asked for information or read progress. This predicate is
  // solely about extra worker submissions; it cannot authorize or meter the coordinator itself.
  if (Array.isArray(roles) && roles.length === 0) return {kind:'none'}
  if (capability !== 'text-only' || !roleList(roles,2) || !roleList(available,PLAN_ROLES.length) ||
      roles.some(role=>!available.includes(role))) return {kind:'unsupported'}
  if (!rule || !roleList(rule.allows,PLAN_ROLES.length)) return {kind:'review',reason:'no-allowance'}
  if (!validBinding(binding) || !validBinding(rule.binding) ||
      bindingKeys.some(key=>binding[key] !== rule.binding[key])) return {kind:'review',reason:'binding'}
  if (roles.some(role=>!rule.allows.includes(role))) return {kind:'review',reason:'roles'}
  if (billing !== 'covered') return {kind:'review',reason:'billing'}
  if ((rule.perTask !== 1 && rule.perTask !== 2) || !Number.isSafeInteger(rule.remaining) ||
      rule.perTask < roles.length || rule.remaining < roles.length) return {kind:'review',reason:'budget'}
  return {kind:'matches',slots:roles.length === 1 ? 1 : 2}
}
