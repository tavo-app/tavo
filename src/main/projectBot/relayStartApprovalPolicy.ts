// Host helper: hash what would actually execute, not how the role is painted or named.
// This is change detection across the approval boundary; it does not authenticate an account,
// prove a sandbox exists, or resolve a destination. The native runtime must do all three.
import {createHash} from 'node:crypto'
import type {AgentRole} from '../../shared/types.ts'

export interface RelayEffectivePolicy {
  /** Identity/version of the real process adapter, binary and flags prepared by the host. */
  runtime:string
  cli:string
  model:string
  effort:string|null
  /** Actual applied contract (in addition to the original persisted role card). */
  contract:string
  sandbox:string
  workspace:string
  network:string
  mayRead:boolean
  mayWrite:boolean
  mayExec:boolean
  mayDelegate:boolean
  tools:readonly string[]
  mcp:readonly string[]
  skills:readonly string[]
}
const invalid=():never=>{throw new TypeError('Invalid native relay execution policy')}
function ordered(names:readonly string[]):string[] {
  if(!Array.isArray(names) || names.length>1024 || names.some(n=>!identifier(n)) || new Set(names).size!==names.length)return invalid()
  return [...names].sort()
}
const identifier=(s:unknown):s is string=>typeof s==='string'&&s.length<=4096&&!!s.trim()&&!/[\x00-\x1f\x7f]/.test(s)

// JSON-native values only. Omit absent optional object members, but never silently coerce an
// infinity, class, function, sparse array, or other unsupported value into a different policy.
function encode(v:unknown):string {
  if(v===null||typeof v==='string'||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v)))return JSON.stringify(v)
  if(Array.isArray(v)) {
    if(Object.keys(v).length!==v.length)return invalid()
    return '['+Array.from(v,encode).join(',')+']'
  }
  if(!v || typeof v!=='object' || ![null,Object.prototype].includes(Object.getPrototypeOf(v)))return invalid()
  const o=v as Record<string,unknown>
  return '{'+Object.keys(o).sort().filter(k=>o[k]!==undefined).map(k=>JSON.stringify(k)+':'+encode(o[k])).join(',')+'}'
}

/** Never pass credentials, environment contents or chat history; accountScope is bound separately.
 * All future, non-cosmetic role fields are conservatively included (a new permission invalidates
 * old approvals without waiting for someone to remember to update a list of hashed fields). */
export function relayStartPolicyHash(card:AgentRole, effective:RelayEffectivePolicy):string {
  if(!['builder','inspector'].includes(card.id)|| typeof card.contract!=='string'||!card.contract.trim() ||
    ![effective.runtime,effective.cli,effective.model,effective.sandbox,effective.workspace,effective.network].every(identifier)||
    !(effective.effort===null||identifier(effective.effort))||typeof effective.contract!=='string'||!effective.contract.trim()||
    ![effective.mayRead,effective.mayWrite,effective.mayExec,effective.mayDelegate].every(x=>typeof x==='boolean'))return invalid()
  const {name:_name,desc:_desc,when:_when,face:_face,color:_color,...role}=card
  const boundary={...effective,tools:ordered(effective.tools),mcp:ordered(effective.mcp),skills:ordered(effective.skills)}
  return createHash('sha256').update(encode(['bot.worker-policy.v1',role,boundary]),'utf8').digest('hex')
}
