/** Destructive cleanup belongs to confirmed shutdown, not the cancellable before-quit event. */
export function createConfirmedQuitBoundary(onError:(error:unknown)=>void=error=>console.error('[quit-boundary] cleanup failed',error)){
  let confirmed=false
  const callbacks=new Set<()=>unknown>()
  const run=(callback:()=>unknown)=>{
    try{const result=callback();if(result&&typeof (result as Promise<unknown>).catch==='function')void (result as Promise<unknown>).catch(onError)}catch(error){onError(error)}
  }
  return {
    onConfirmed(callback:()=>unknown){
      if(confirmed){run(callback);return()=>{}}
      callbacks.add(callback)
      return()=>{callbacks.delete(callback)}
    },
    confirm(){
      if(confirmed)return
      confirmed=true
      const ready=[...callbacks];callbacks.clear()
      for(const callback of ready)run(callback)
    },
  }
}
const boundary=createConfirmedQuitBoundary()
export const onConfirmedQuit=boundary.onConfirmed
export const confirmAppQuit=boundary.confirm
