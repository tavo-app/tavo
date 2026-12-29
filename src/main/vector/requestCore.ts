/** Pure ownership/revision journal. Observed guest "saved" flags never acknowledge a host write. */
import { randomUUID } from 'node:crypto'
import { VECTOR_MAX_BYTES, type VectorRevision, type VectorResourceState } from '../../shared/vectorEditor.ts'

export type NativePreviewState = { revision: string; resourceIssue?: VectorResourceState }
type Descriptor = { id: string; name: string; revision: string; resourceIssue?: VectorResourceState; preview?: NativePreviewState }
// Only visible operations (export/import) use the preview. Saving/closing uses revision.
export const nativeVisibleRevision = (doc: Pick<Descriptor, 'revision' | 'preview'>) => doc.preview?.revision ?? doc.revision
type Document = Descriptor & { storageId: string; incarnation: number; savedRevision?: string; savedName?: string; savedRef?: VectorRevision }
type SaveScopeDocument = Descriptor & { storageId: string; dirty: boolean }
export type NativeSaveTicket = Readonly<{ id: string; documentId: string; storageId: string; incarnation: number; revision: string; name: string; expires: number }>
const record = (x: unknown): x is Record<string,unknown> => !!x && typeof x==='object' && !Array.isArray(x)
const u64 = (x: unknown): x is string => typeof x==='string' && /^(?:0|[1-9][0-9]{0,19})$/.test(x) && BigInt(x)<=18446744073709551615n
const uuid = (x: unknown): x is string => typeof x==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x)
const validRef=(ref:VectorRevision,storageId:string)=>record(ref)&&ref.documentId===storageId&&uuid(ref.documentId)&&uuid(ref.revision)&&ref.format==='native'&&Number.isSafeInteger(ref.size)&&ref.size>0&&ref.size<=VECTOR_MAX_BYTES&&typeof ref.sha256==='string'&&/^[a-f0-9]{64}$/.test(ref.sha256)
const cloneRef=(x: VectorRevision): VectorRevision=>({...x})

function resourceState(input: unknown): VectorResourceState | undefined | null {
  if (input === undefined) return undefined
  if (!record(input)) return null
  const { kind, label } = input
  if (kind === 'pending') return Object.keys(input).length === 1 ? { kind } : null
  if ((kind !== 'font' && kind !== 'image' && kind !== 'resource') || Object.keys(input).length !== 2 ||
    typeof label !== 'string' || !label.trim() || label.length > 240 || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(label)) return null
  return { kind, label }
}

function previewState(input: unknown): NativePreviewState | undefined | null {
  if (input === undefined) return undefined
  if (!record(input) || !u64(input.revision) || Object.keys(input).some(key => key !== 'revision' && key !== 'resourceIssue')) return null
  const resourceIssue = resourceState(input.resourceIssue)
  if (resourceIssue === null) return null
  return { revision: input.revision, ...(resourceIssue ? { resourceIssue } : {}) }
}

export function nativeWorkspaceSaveTargets(documents: readonly { id:string; dirty:boolean; resourceIssue?:VectorResourceState }[]) {
  const writable:string[]=[]
  let blocked=false
  for(const doc of documents)if(doc.dirty){
    if(doc.resourceIssue)blocked=true
    else writable.push(doc.id)
  }
  return {writable,blocked}
}

const byDocumentId = (a: Descriptor, b: Descriptor) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0
const saveValue = (doc: Descriptor) => [doc.id, doc.name, doc.revision, doc.resourceIssue?.kind ?? null,
  doc.resourceIssue && 'label' in doc.resourceIssue ? doc.resourceIssue.label : null]

export function nativeSaveScope(documents: readonly SaveScopeDocument[]): string {
  // The active tab is presentation. Preserve the identity, revision, and save eligibility of every open draft.
  return JSON.stringify([...documents].sort(byDocumentId).map(doc => [...saveValue(doc), doc.storageId, doc.dirty]))
}

export const NATIVE_SAVE_INPUT_WAIT_MS = 5_000

export async function waitForOwnedNativeSaveWindow(owned: () => boolean, busy: () => boolean, {
  now = () => performance.now(),
  delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
  maxWaitMs = NATIVE_SAVE_INPUT_WAIT_MS,
  intervalMs = 50,
}: { now?: () => number; delay?: (ms: number) => Promise<void>; maxWaitMs?: number; intervalMs?: number } = {}) {
  const until = now() + maxWaitMs
  for (;;) {
    if (!owned()) return 'unavailable' as const
    const remaining = until - now()
    if (remaining <= 0) return 'busy' as const
    if (!busy()) return 'ready' as const
    await delay(Math.min(remaining, intervalMs))
  }
}

export function nativeQueuedSaveCommand(ids: readonly string[], documents: readonly Descriptor[], deadline: number): string {
  // Recheck in the guest's same JS turn as capture: a tab can change after the last main-process snapshot.
  // Only JSON literals are serialized into this fixed command. The existing save ticket/ack path is unchanged.
  const expected = JSON.stringify([...documents].sort(byDocumentId).map(saveValue))
  return `(() => {
    const api = window.vectorSmoke;
    const documents = api.status().documents;
    if (Date.now() >= ${JSON.stringify(deadline)}) return 'busy';
    const values = [...documents].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      .map(d => [d.id, d.name, d.revision, d.resourceIssue?.kind ?? null, d.resourceIssue?.label ?? null]);
    if (JSON.stringify(values) !== ${JSON.stringify(expected)}) return 'saveChanged';
    return api.saveDocuments(${JSON.stringify(ids)});
  })()`
}

export function createNativeJournal({now=Date.now}: {now?:()=>number}={}) {
  let sequence=-1,incarnation=0,error=true,activeDocumentId: string | undefined,inputEpoch:number|undefined
  let docs=new Map<string,Document>()
  const pending=new Map<string,NativeSaveTicket>()
  function live(ticket: NativeSaveTicket) {
    const doc=docs.get(ticket.documentId)
    return !error && !doc?.resourceIssue && pending.get(ticket.documentId)===ticket && ticket.expires>now() && doc?.incarnation===ticket.incarnation
  }
  const reject=()=>{error=true;pending.clear();return false}
  return {
    observe(input: unknown): boolean {
      if(!record(input)||!Number.isSafeInteger(input.sequence)||Number(input.sequence)<0)return reject()
      if(Number(input.sequence)<=sequence)return false
      if(!Array.isArray(input.documents)||input.documents.length>128)return reject()
      const seen=new Set<string>(),rows: Descriptor[]=[]
      for(const item of input.documents) {
        if(!record(item)||!u64(item.id)||!u64(item.revision)||seen.has(item.id)||typeof item.name!=='string'||!item.name||item.name.length>256||/[\x00-\x1f\x7f]/.test(item.name))return reject()
        const resourceIssue=resourceState(item.resourceIssue)
        const preview=previewState(item.preview)
        if(resourceIssue===null||preview===null)return reject()
        seen.add(item.id);rows.push({id:item.id,name:item.name,revision:item.revision,resourceIssue,preview})
      }
      if(input.activeDocumentId!==undefined&&(!u64(input.activeDocumentId)||!seen.has(input.activeDocumentId)))return reject()
      const observedEpoch=input.inputEpoch
      if(observedEpoch!==undefined&&(typeof observedEpoch!=='number'||!Number.isSafeInteger(observedEpoch)||observedEpoch<0))return reject()
      if(inputEpoch!==undefined&&(observedEpoch===undefined||observedEpoch<inputEpoch||
        (observedEpoch===inputEpoch&&input.activeDocumentId!==activeDocumentId)))return reject()
      const next=new Map<string,Document>()
      for(const row of rows) {
        const old=docs.get(row.id)
        next.set(row.id,old?{...old,...row}:{...row,storageId:randomUUID(),incarnation:++incarnation})
      }
      for(const [id,ticket] of pending)if(!next.has(id)||next.get(id)?.resourceIssue||ticket.expires<=now())pending.delete(id)
      error=false;docs=next;sequence=Number(input.sequence);activeDocumentId=input.activeDocumentId as string | undefined;inputEpoch=observedEpoch as number|undefined
      return true
    },
    beginSave(documentId: unknown,revision: unknown): NativeSaveTicket | null {
      if(error||!u64(documentId)||!u64(revision))return null
      const doc=docs.get(documentId),old=pending.get(documentId)
      if(!doc||doc.resourceIssue||doc.revision!==revision||(old&&live(old)))return null
      const ticket=Object.freeze({id:randomUUID(),documentId,storageId:doc.storageId,incarnation:doc.incarnation,revision,name:doc.name,expires:now()+30000})
      pending.set(documentId,ticket)
      return ticket
    },
    restore(documentId:unknown,revision:unknown,name:string,ref:VectorRevision):boolean {
      if(error||!u64(documentId)||!u64(revision)||!validRef(ref,ref?.documentId))return false
      const doc=docs.get(documentId)
      if(!doc||doc.revision!==revision||doc.name!==name||doc.savedRef||pending.has(documentId)||[...docs.values()].some(d=>d.id!==documentId&&d.storageId===ref.documentId))return false
      doc.storageId=ref.documentId;doc.savedRevision=revision;doc.savedName=name;doc.savedRef=cloneRef(ref)
      return true
    },
    valid(ticket: NativeSaveTicket): boolean { return live(ticket) },
    fail(ticket: NativeSaveTicket): boolean {
      if(pending.get(ticket.documentId)!==ticket)return false
      pending.delete(ticket.documentId);return true
    },
    commit(ticket: NativeSaveTicket,ref: VectorRevision): boolean {
      if(!live(ticket)||!validRef(ref,ticket.storageId))return false
      const doc=docs.get(ticket.documentId)!
      doc.savedRevision=ticket.revision;doc.savedName=ticket.name;doc.savedRef=cloneRef(ref)
      pending.delete(ticket.documentId)
      return true
    },
    view() {
      return {sequence,activeDocumentId,error,...(inputEpoch===undefined?{}:{inputEpoch}),documents:[...docs.values()].map(doc=>({id:doc.id,name:doc.name,revision:doc.revision,storageId:doc.storageId,dirty:doc.revision!==doc.savedRevision||doc.name!==doc.savedName,...(doc.resourceIssue?{resourceIssue:{...doc.resourceIssue}}:{}),
        ...(doc.preview?{preview:{revision:doc.preview.revision,...(doc.preview.resourceIssue?{resourceIssue:{...doc.preview.resourceIssue}}:{})}}:{}),
        savedName:doc.savedName,savedRef:doc.savedRef?cloneRef(doc.savedRef):undefined}))}
    },
  }
}
