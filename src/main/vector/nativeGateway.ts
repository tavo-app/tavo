/** Per-owned-surface native storage actor. Not an IPC registration or a generic file API. */
import { randomUUID } from 'node:crypto'
import { VECTOR_MAX_BYTES } from '../../shared/vectorEditor.ts'
import type { createVectorDocuments } from './documents.ts'
import { createNativeJournal, type NativeSaveTicket } from './requestCore.ts'
import type { NativeWorkspaceIndex, createVectorWorkspaceIndex } from './workspace.ts'

type Options = {
  documents: ReturnType<typeof createVectorDocuments>
  index: ReturnType<typeof createVectorWorkspaceIndex>
  now?: () => number
  isCurrent?: () => boolean
  partialRestore?: boolean
  requireExisting?: boolean
}
export class NativeWorkspaceMissingError extends Error { constructor(){super('saved workspace not found')} }
export type NativeSaveAck = { documentId: string; revision: string; current: boolean }
const refused = (): never => { throw Error('native save unavailable; keep the draft open') }

export async function createNativeGateway({documents,index,now=Date.now,isCurrent=()=>true,partialRestore=false,requireExisting=false}: Options) {
  const journal=createNativeJournal({now})
  let closed=false,faulted=false,working=0
  let tail:Promise<void>=Promise.resolve()
  const savedWorkspace=await index.load()
  if(requireExisting&&!savedWorkspace)throw new NativeWorkspaceMissingError()
  let durable:NativeWorkspaceIndex=savedWorkspace??{schema:1,sequence:0,documents:[]}
  // Old packs still use the strict startup preflight. The recovery pack verifies each
  // opened member in readRestore; the completion fence keeps the original index intact.
  if(!partialRestore)for(const doc of durable.documents)await documents.read(doc.ref)
  // Empty startup snapshots are not user intent to close the previously open workspace.
  const restoreTargets=new Set(durable.openStorageIds??durable.documents.map(d=>d.storageId))
  let restoreStarted=false,restoreReady=false,syncPending:Promise<boolean>|undefined
  const pending=new Map<string,NativeSaveTicket>()
  const restoreGrants=new Map<string,{row:NativeWorkspaceIndex['documents'][number];before:Set<string>;expires:number;phase:'issued'|'reading'|'delivered'}>()
  const live=(ticket?:NativeSaveTicket):ticket is NativeSaveTicket=>!closed&&!faulted&&isCurrent()&&!!ticket&&journal.valid(ticket)
  const copyIndex=()=>structuredClone(durable)
  function tabFields(entries:NativeWorkspaceIndex['documents']) {
    const snapshot=journal.view(),known=new Set(entries.map(d=>d.storageId))
    let openStorageIds=snapshot.documents.map(d=>d.storageId).filter(id=>known.has(id))
    if(!restoreReady)openStorageIds=[...new Set([...openStorageIds,...(durable.openStorageIds??durable.documents.map(d=>d.storageId))])]
    const active=snapshot.documents.find(d=>d.id===snapshot.activeDocumentId)?.storageId
    return {openStorageIds,...(active&&openStorageIds.includes(active)?{activeStorageId:active}:{})}
  }
  function syncWorkspace():Promise<boolean> {
    if(closed||faulted||!isCurrent()||!restoreReady||journal.view().error)return Promise.resolve(false)
    if(syncPending)return syncPending
    working++
    const run=tail.then(async()=>{
      if(closed||faulted||!isCurrent()||journal.view().error)return false
      const fields=tabFields(durable.documents)
      const oldOpen=durable.openStorageIds??durable.documents.map(d=>d.storageId)
      if(fields.activeStorageId===durable.activeStorageId&&JSON.stringify(fields.openStorageIds)===JSON.stringify(oldOpen))return true
      const next:NativeWorkspaceIndex={schema:1,sequence:durable.sequence+1,documents:durable.documents,...fields}
      try{await index.save(next,isCurrent)}catch(error){faulted=true;throw error}
      durable=next
      return !closed&&isCurrent()
    })
    const completion=run.finally(()=>{working--;if(syncPending===completion)syncPending=undefined})
    syncPending=completion;tail=completion.then(()=>{},()=>{})
    return completion
  }
  return {
    observe(input:unknown):boolean {
      if(closed||faulted||!isCurrent())return false
      const accepted=journal.observe(input)
      if(journal.view().error)restoreGrants.clear()
      return accepted
    },
    snapshot:()=>{const view=journal.view();return {...view,error:view.error||faulted||closed||!isCurrent()}},
    pendingRestore:()=>partialRestore&&!restoreReady&&restoreTargets.size>0,
    gestureReady:()=>restoreReady&&!closed&&!faulted&&isCurrent(),
    persisted:copyIndex,
    syncWorkspace,
    async completeRestore():Promise<boolean> {
      if(closed||faulted||!isCurrent()||!restoreStarted||journal.view().error)return false
      const bound=new Set(journal.view().documents.filter(d=>d.savedRef).map(d=>d.storageId))
      if(!restoreReady&&[...restoreTargets].some(id=>!bound.has(id)))return false
      restoreReady=true
      return syncWorkspace()
    },
    busy(){for(const [id,ticket]of pending)if(!journal.valid(ticket)){pending.delete(id);journal.fail(ticket)}return working>0||pending.size>0},
    restores():{id:string;name:string;active:boolean}[] {
      if(closed||faulted||!isCurrent())return []
      restoreStarted=true
      // An explicit retry starts a new batch for the unbound tabs only. A previous
      // response may have been lost after delivery; never make its token readable again.
      if(partialRestore)restoreGrants.clear()
      else for(const [id,grant]of restoreGrants)if(grant.expires<=now())restoreGrants.delete(id)
      const docs=journal.view().documents,result:{id:string;name:string;active:boolean}[]=[]
      for(const storageId of durable.openStorageIds??durable.documents.map(d=>d.storageId)){
        const row=durable.documents.find(d=>d.storageId===storageId)!
        if(docs.some(d=>d.storageId===row.storageId))continue
        let found=[...restoreGrants].find(([,g])=>g.row.storageId===row.storageId)
        if(!found){const id=randomUUID(),grant={row:structuredClone(row),before:new Set(docs.map(d=>d.id)),expires:now()+30000,phase:'issued' as const};restoreGrants.set(id,grant);found=[id,grant]}
        result.push({id:found[0],name:row.name,active:row.storageId===durable.activeStorageId})
      }
      return result
    },
    async readRestore(id:unknown):Promise<Buffer> {
      const grant=typeof id==='string'?restoreGrants.get(id):undefined
      if(closed||faulted||!isCurrent()||!grant||grant.expires<=now()||grant.phase!=='issued')return refused()
      grant.phase='reading'
      try{
        const bytes=await documents.read(grant.row.ref)
        if(closed||faulted||!isCurrent()||grant.expires<=now()||restoreGrants.get(id as string)!==grant)return refused()
        grant.phase='delivered'
        return bytes
      }catch(error){
        if(restoreGrants.get(id as string)===grant)restoreGrants.delete(id as string)
        throw error
      }
    },
    bindRestore(id:unknown,documentId:unknown,revision:unknown):NativeSaveAck|null {
      const grant=typeof id==='string'?restoreGrants.get(id):undefined
      if(closed||faulted||!isCurrent()||journal.view().error||!grant||grant.phase!=='delivered'||grant.expires<=now()||typeof documentId!=='string'||grant.before.has(documentId))return null
      if(!journal.restore(documentId,revision,grant.row.name,grant.row.ref))return null
      restoreGrants.delete(id as string)
      return {documentId,revision:revision as string,current:true}
    },
    grant(documentId:unknown,revision:unknown):{id:string}|null {
      if(closed||faulted||!isCurrent()||(partialRestore&&!restoreReady&&restoreTargets.size>0))return null
      for(const [id,ticket]of pending)if(!journal.valid(ticket))pending.delete(id)
      const ticket=journal.beginSave(documentId,revision)
      if(!ticket)return null
      pending.set(ticket.id,ticket)
      return {id:ticket.id}
    },
    write(id:unknown,input:unknown):Promise<NativeSaveAck> {
      const ticket=typeof id==='string'?pending.get(id):undefined
      if(!ticket)return Promise.reject(Error('invalid native save ticket'))
      pending.delete(ticket.id) // Single use, including disk failures and concurrent replay.
      if(!live(ticket)||!(input instanceof Uint8Array)||input.byteLength<1||input.byteLength>VECTOR_MAX_BYTES){journal.fail(ticket);return Promise.reject(Error('invalid native save ticket or bytes'))}
      const bytes=Buffer.from(input)
      working++
      const operation=tail.then(async()=>{
        try {
          if(!live(ticket))return refused()
          const ref=await documents.write(ticket.storageId,'native',bytes,()=>live(ticket))
          if(!live(ticket))return refused()
          const entries=durable.documents.filter(d=>d.storageId!==ticket.storageId)
          entries.push({storageId:ticket.storageId,name:ticket.name,savedRevision:ticket.revision,ref})
          const snapshot=journal.view()
          const positions=new Map(snapshot.documents.map((d,i)=>[d.storageId,i]))
          entries.sort((a,b)=>(positions.get(a.storageId)??128)-(positions.get(b.storageId)??128))
          const next:NativeWorkspaceIndex={schema:1,sequence:durable.sequence+1,documents:entries,
            ...tabFields(entries)}
          // Do not clear dirty after immutable bytes alone: restoration also requires this index.
          try{await index.save(next,()=>live(ticket))}catch(error){faulted=true;throw error}
          durable=next
          if(!live(ticket)||!journal.commit(ticket,ref))return refused()
          const doc=journal.view().documents.find(d=>d.id===ticket.documentId)
          return {documentId:ticket.documentId,revision:ticket.revision,current:!!doc&&!doc.dirty}
        }catch(error){journal.fail(ticket);throw error}
      })
      const completion=operation.finally(()=>{working--})
      tail=completion.then(()=>{},()=>{})
      return completion
    },
    cancel(id:string) {const ticket=pending.get(id);if(!ticket)return false;pending.delete(id);journal.fail(ticket);return true},
    close() { closed=true;restoreGrants.clear();for(const ticket of pending.values())journal.fail(ticket);pending.clear() },
  }
}
