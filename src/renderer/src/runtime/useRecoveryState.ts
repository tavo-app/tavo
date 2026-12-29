import type { RetainedState } from './retainedState.ts'
import {useCallback,useLayoutEffect,useRef,useState,type Dispatch,type SetStateAction} from 'react'
import {recoveryRegistry,recoveryState,recoveryTransferring} from './rendererRecovery'
/** Keeps transient input in the in-memory checkpoint. No new disk persistence.
 * A queued React update vetoes preparation until its layout effect commits. */
export function useRecoveryState<T>(key:string,initial:T,retained?:RetainedState):[T,Dispatch<SetStateAction<T>>]{
 const [value,setValue]=useState<T>(()=>retained?.read<T>(key)??recoveryState.read<T>(key)??initial)
 const ref=useRef(value),pending=useRef(false),valid=useRef(true),identity=useRef(key),owner=useRef(retained),retainedRef=useRef(retained)
 retainedRef.current=retained
 useLayoutEffect(()=>{
  if(identity.current!==key||owner.current!==retained){
   const changedOwner=owner.current!==retained
   identity.current=key;owner.current=retained
   const next=retained?.read<T>(key)??(changedOwner?undefined:recoveryState.read<T>(key))??initial
   if(!Object.is(next,value)){pending.current=true;setValue(next);return}
  }
  ref.current=value;pending.current=false
  retained?.write(key,value)
  valid.current=true
  recoveryRegistry.changed()
 },[key,value,retained])
 useLayoutEffect(()=>{const unregister=recoveryRegistry.register('state:'+key,{
  ready:()=>!pending.current&&valid.current,
  flush:async()=>{if(pending.current||!valid.current)return false;try{recoveryState.write(key,ref.current);return true}catch{return false}}
 });return()=>{unregister();if(retained?.keep())retained.write(key,ref.current);if(!recoveryTransferring())recoveryState.remove(key)}},[key,retained])
 const update=useCallback<Dispatch<SetStateAction<T>>>(next=>{
  const resolved=typeof next==='function'?(next as (v:T)=>T)(ref.current):next
  if(Object.is(resolved,ref.current))return
  ref.current=resolved;retainedRef.current?.write(identity.current,resolved);pending.current=true;recoveryRegistry.changed('state:'+identity.current);setValue(resolved)
 },[])
 return [value,update]
}
