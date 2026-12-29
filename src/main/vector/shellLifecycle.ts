/** Request/answer only. The caller must keep ALL quit/close side effects behind the result. */
import {randomUUID} from 'node:crypto'
import type {VectorCloseMessage} from '../../shared/vectorLifecycle.ts'
type Entry={owner:number;sessionId:string;id:string;promise:Promise<boolean>;resolve:(accepted:boolean)=>void;timer?:ReturnType<typeof setTimeout>}
export function createOwnedVectorCloseRequests({send,timeoutMs=120000}:{send:(owner:number,message:VectorCloseMessage)=>void;timeoutMs?:number}){
  const pending=new Map<string,Entry>(),bySession=new Map<string,Entry>()
  const key=(owner:number,sessionId:string)=>JSON.stringify([owner,sessionId])
  function settle(entry:Entry,accepted:boolean,notify=false){
    if(pending.get(entry.id)!==entry)return false
    pending.delete(entry.id);bySession.delete(key(entry.owner,entry.sessionId));clearTimeout(entry.timer)
    if(notify)try{send(entry.owner,{kind:'cancel',id:entry.id})}catch{ /* Teardown is not approval. */ }
    entry.resolve(accepted)
    return true
  }
  return {
    request(owner:number,sessionId:string,dirty:boolean,names:string[],uncertain=false):Promise<boolean>{
      if(!Number.isSafeInteger(owner)||owner<1||!/^[a-f0-9-]{36}$/.test(sessionId)||!Array.isArray(names)||names.length>128||names.some(n=>typeof n!=='string'||n.length>256))return Promise.resolve(false)
      const old=bySession.get(key(owner,sessionId));if(old)return old.promise
      let resolve!:(accepted:boolean)=>void
      const promise=new Promise<boolean>(r=>{resolve=r})
      const entry:Entry={owner,sessionId,id:randomUUID(),resolve,promise}
      pending.set(entry.id,entry);bySession.set(key(owner,sessionId),entry)
      entry.timer=setTimeout(()=>settle(entry,false,true),timeoutMs)
      try{send(owner,{kind:'request',id:entry.id,sessionId,dirty,names:[...names],uncertain:uncertain===true})}catch{settle(entry,false)}
      return promise
    },
    answer(owner:number,id:unknown,accepted:unknown):boolean{
      const entry=typeof id==='string'?pending.get(id):undefined
      return !!entry&&entry.owner===owner&&settle(entry,accepted===true)
    },
    cancelOwner(owner:number){for(const entry of pending.values())if(entry.owner===owner)settle(entry,false,true)},
  }
}
