// On-demand archive projection, never the live execution/status or proposal APIs.
// Enumerate only server-owned record names, then verify the selected page's conversation
// headers, reservations and seals. No project filesystem traversal, bodies or runtime handles.
import {fileArchive} from './claudeFileLedger.ts'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { BotConversationKey } from '../../shared/botConversation.ts'
import type { BotHistoryBatch, BotHistoryPage, BotHistoryRow } from '../../shared/botHistory.ts'
import type { createConversationStore } from './conversationStore.ts'
import { fail } from './ownedFiles.ts'
import { readHostedHistory } from './relayExecution.ts'
import { readSubscriptionHistory, type LegacySubscriptionIdentity } from './subscriptionHistory.ts'

const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const recordName = new RegExp('^('+uuid+')\\.('+uuid+')\\.(claude-files|subscription|relay-run\\.json(?:\\.(?:reserved|ended))?)$')
const PAGE = 8, STORE_ENTRY_LIMIT = 4096
type Ports = { store:Pick<ReturnType<typeof createConversationStore>,'historyIndex'>; legacyIdentity:LegacySubscriptionIdentity;liveFileRole?:(k:BotConversationKey,r:string)=>import('../../shared/botClaudeFile.ts').FileRole|undefined }
type Candidate = { kind:BotHistoryBatch['kind']; conversationId:string; revision:string; key:string; file:string; priority:number }
const version = (v:unknown):v is string => typeof v==='string' && /^[a-f0-9]{64}$/.test(v)
function index(dir: string, session: string|null) {
  const byKey = new Map<string,Candidate>()
  const handle = fs.opendirSync(dir)
  try {
    let examined = 0
    for (let entry=handle.readSync(); entry; entry=handle.readSync()) {
      if (++examined > STORE_ENTRY_LIMIT) return fail('context-limit')
      const m=recordName.exec(entry.name)
      if (!m || (session!==null && m[1]!==session)) continue
      const [,conversationId,revision,suffix] = m
      const kind = suffix==='claude-files'?'claude-file':suffix==='subscription' ? 'subscription' : 'hosted'
      const key = [conversationId,revision,kind].join('.')
      const priority=suffix.endsWith('.reserved')?2:suffix.endsWith('.ended')?0:1
      if ((byKey.get(key)?.priority ?? -1) < priority)
        byKey.set(key,{ kind,conversationId,revision,key,file:entry.name,priority })
    }
  } finally { handle.closeSync() }
  return [...byKey.values()].map(v => {
    // Never follow candidate symlinks to sort. Use the immutable reservation's timestamp
    // or the native package's directory creation time, not activity on a changing batch.
    const info=fs.lstatSync(path.join(dir,v.file),{throwIfNoEntry:false})
    const time=info && !info.isSymbolicLink() ? Math.trunc(v.kind!=='hosted' ? info.birthtimeMs : info.mtimeMs) : NaN
    return {...v, recordedAt:Number.isSafeInteger(time)&&time>0&&time<=8.64e15 ? time : null}
  }).sort((a,b)=>(b.recordedAt??0)-(a.recordedAt??0)||a.key.localeCompare(b.key))
}

export async function readBatchHistory(ports: Ports, k: BotConversationKey, scope: unknown, cursor: unknown): Promise<BotHistoryPage> {
  if ((scope!=='conversation' && scope!=='project') || (cursor!==null && !version(cursor))) return fail('invalid-input')
  const source=ports.store.historyIndex(k)
  // The cursor contains neither a path nor an externally selectable owner. It is resolved
  // only against candidates in this request's verified Bot partition and requested view.
  const id=(c:Candidate)=>createHash('sha256').update(JSON.stringify([k.projectId,k.botId,k.conversationId,scope,c.key])).digest('hex')
  const all=source ? index(source.dir,scope==='conversation'? k.conversationId : null) : []
  const start=cursor===null ? 0 : all.findIndex(c=>id(c)===cursor)+1
  if (cursor!==null && !start) return fail('binding-conflict')
  const selected=all.slice(start,start+PAGE), titles=new Map<string,string|null>()
  let legacy: Promise<Awaited<ReturnType<LegacySubscriptionIdentity>>>|undefined
  const rows=await Promise.all(selected.map(async(c):Promise<BotHistoryRow>=>{
    const rowId=id(c)
    try {
      const checked=source!
      let title=titles.get(c.conversationId)
      if (title===undefined) {
        title=checked.title(c.conversationId)
        titles.set(c.conversationId,title)
      }
      if (title===null) return fail('damaged')
      const key={projectId:k.projectId,botId:k.botId,conversationId:c.conversationId}
      const batch=c.kind==='claude-file'?fileArchive(checked.dir,key,c.revision,ports.liveFileRole?.(key,c.revision)):c.kind==='hosted' ? readHostedHistory(checked.dir,key,c.revision) :
        await readSubscriptionHistory(checked.dir,key,c.revision,()=>legacy ??= Promise.resolve().then(()=>ports.legacyIdentity(k.projectId)))
      return {id:rowId,recordedAt:c.recordedAt,origin:{conversationId:c.conversationId,title,revision:c.revision},batch}
    } catch {
      // Missing header, ambiguous publication, wrong owner or corrupt archive is not a
      // successful batch, nor an empty history. Suppress all data from the failing record.
      return {id:rowId,recordedAt:null,batch:{kind:c.kind,state:'unavailable'}}
    }
  }))
  return {rows,nextCursor:start+rows.length<all.length?id(selected[selected.length-1]):null}
}
