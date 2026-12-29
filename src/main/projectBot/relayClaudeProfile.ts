import {CLAUDE_AGENT_ID} from '../../shared/agentIds.ts'
// Host-only identity receipt for a selected local profile. Not an execution or fee grant.
// "stable" survives process restarts; "fence" need only be unchanged during one operation.
import {createHash} from 'node:crypto'
import {ACCOUNT_ID_RE,DEFAULT_ACCOUNT_ID,type AccountsState} from '../../shared/accounts.ts'
import type {ClaudeObservation} from './relayClaudePreflight.ts'

export type SelectedClaudeContext={accountId:string;stable:string;fence:string}
export type RelayClaudeProfileRow={id:string;label:string;supported:boolean}
export const validRelayClaudeId=(id:unknown):id is string=>typeof id==='string'&&(id===DEFAULT_ACCOUNT_ID||ACCOUNT_ID_RE.test(id))

export function listSelectableClaudeProfiles(state:AccountsState,supports:(id:string)=>boolean):RelayClaudeProfileRow[]{
 const rows=[{id:DEFAULT_ACCOUNT_ID,label:''},...state.accounts.filter(a=>a.cli===CLAUDE_AGENT_ID&&ACCOUNT_ID_RE.test(a.id)).map(a=>({id:a.id,label:a.owner}))]
 return rows.map(r=>({...r,supported:supports(r.id)}))
}

export async function resolveSelectedClaudeProof<C extends SelectedClaudeContext>(id:string,current:()=>C|null,observe:(c:C,s?:AbortSignal)=>Promise<ClaudeObservation|null>,signal?:AbortSignal):Promise<string|null>{
 if(!validRelayClaudeId(id)||signal?.aborted)return null
 try{
  const first=current()
  if(!first||first.accountId!==id||!first.stable||!first.fence)return null
  const same=()=>{const c=current();return !signal?.aborted&&c?.accountId===id&&c.stable===first.stable&&c.fence===first.fence}
  const known=(o:ClaudeObservation|null)=>o?.account==='identified'&&o.service==='reported-first-party'&&/^[a-f0-9]{64}$/.test(o.identity)
  const a=await observe(first,signal)
  if(!a||!known(a)||!same())return null
  const b=await observe(first,signal)
  if(!b||!known(b)||!same()||a.identity!==b.identity)return null
  return createHash('sha256').update(JSON.stringify(['project-bot/claude-profile/v1',id,first.stable,a.identity])).digest('hex')
 }catch{return null}
}
