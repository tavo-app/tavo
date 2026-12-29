// Private logical owner for an approved Bot relay. This is NOT an agentChat session, a CLI,
// an extra approval service or a way to reconstitute authority from a persisted run ID.
import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import type { BotConversationKey } from '../../shared/botConversation.ts'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const prefix = 'bot-relay:'
// Only for NEGATIVE routing of an already native-owned member. This text never authorizes
// a start. The colon cannot be claimed through legacy agentChat:start's teamIdentity.
export const isRelayParentId = (id: string): boolean => id.startsWith(prefix) && uuid.test(id.slice(prefix.length))
export interface RelayParentScope extends BotConversationKey { revision: string; runId: string }
interface OwnerWindow {
  readonly id: number
  isDestroyed(): boolean
  once(event:'render-process-gone'|'destroyed', fn:()=>void): unknown
  removeListener(event:'render-process-gone'|'destroyed', fn:()=>void): unknown
}
interface Current {
  readonly owner: OwnerWindow
  readonly scope: Readonly<RelayParentScope>
  /** Must be a verified, opaque account/destination binding (not a display name). */
  readonly accountScope: string
  /** Supplied by native project ownership resolution, never an IPC path. */
  readonly projectRoot: string
  /** Object identity of the existing native start approval. Never accepted over IPC. */
  readonly approval: object
}
interface NativeAuthority {
  /** Return only the still-live exact approval, including after it was claimed, or null.
   * Must recheck the Bot/project/conversation and reviewed revision in their native stores. */
  current(scope: Readonly<RelayParentScope>, window: OwnerWindow): Current | null
  /** Synchronously, durably consume the unique run's existing grant at most once.
   * A failed claim after consumption must not re-arm it. */
  consume(scope: Readonly<RelayParentScope>, window: OwnerWindow, approval: object): boolean
}
export interface RelayParentHandle { readonly parentId: string; live():boolean; close():void }
const fields = ['projectId','botId','conversationId','revision','runId'] as const
const validScope = (s: Readonly<RelayParentScope>) => typeof s.projectId==='string' && /^[\w-]{1,80}$/.test(s.projectId) && [s.botId,s.conversationId,s.revision,s.runId].every(id=>typeof id==='string' && uuid.test(id))
const same = (a: Readonly<RelayParentScope>,b: Readonly<RelayParentScope>) => fields.every(k=>a[k]===b[k])
const disk = (p:string) => {
  if(!isAbsolute(p)) return null
  try {
    const s=statSync(p,{bigint:true})
    // No stable identity (e.g. some network mounts): cannot establish a safe owner.
    return s.isDirectory() && s.ino > 0n ? s.dev.toString()+':'+s.ino.toString() : null
  } catch { return null }
}

/** No default authority: until there is a Bot-aware native admission owner this cannot mint a
 * production parent. The caller keeps the handle in the main process; no lookup by ID exists. */
export function createRelayParentRegistry(authority?: NativeAuthority) {
  const active = new Map<string,RelayParentHandle>(), claiming = new Set<string>(), used = new WeakSet<object>()
  let disposed = false
  function claim(raw: RelayParentScope, w: OwnerWindow): RelayParentHandle | null {
    if (!authority || disposed || !raw || !validScope(raw) || !w || !Number.isSafeInteger(w.id) || w.id <= 0) return null
    const scope=Object.freeze({...raw}), run=scope.runId, ownerId=w.id
    if(active.has(run)||claiming.has(run)) return null
    claiming.add(run)
    let handle:RelayParentHandle|undefined
    try {
      const current=():Current|null=>{
        if(disposed || w.isDestroyed() || w.id!==ownerId) return null
        const s=authority.current(scope,w)
        return s && s.owner===w && same(scope,s.scope) && typeof s.approval==='object' && s.approval!==null
          && typeof s.accountScope==='string' && !!s.accountScope.trim() && typeof s.projectRoot==='string' ? s : null
      }
      const initial=current()
      if(!initial) return null
      const pinned=disk(initial.projectRoot), account=initial.accountScope, grant=initial.approval
      if(!pinned || used.has(grant)) return null
      const valid=()=>{
        try {
          const now=current()
          return !!now && now.approval===grant && now.accountScope===account && disk(now.projectRoot)===pinned
        } catch { return false }
      }
      let closed=false
      const close=()=>{
        if(closed) return
        closed=true
        if(active.get(run)===handle) active.delete(run)
        w.removeListener('destroyed',close);w.removeListener('render-process-gone',close)
      }
      handle=Object.freeze({parentId:prefix+randomUUID(),close,live(){
        if(!closed && !disposed && active.get(run)===handle && valid()) return true
        close();return false
      }})
      // Subscribe BEFORE the native consumption call. A renderer restart at that boundary must
      // invalidate this handle even if the replacement uses the same webContents and numeric id.
      w.once('destroyed',close);w.once('render-process-gone',close)
      used.add(grant)
      if(closed || !valid() || !authority.consume(scope,w,grant) || closed || !valid()) {close();return null}
      active.set(run,handle)
      return handle
    } catch { handle?.close();return null }
    finally { claiming.delete(run) }
  }
  return {claim,dispose(){disposed=true;for(const h of active.values()) h.close()}}
}
