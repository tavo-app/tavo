/** Stable session operations, not a slot/Frame identity or permission to discard. */
export type VectorLifetimeOperations={save:()=>Promise<boolean>;close:(discard:boolean)=>Promise<boolean>}
const sessions=new Map<string,VectorLifetimeOperations>()
export function registerVectorLifetime(id:string,operations:VectorLifetimeOperations){
  sessions.set(id,operations)
  return()=>{if(sessions.get(id)===operations)sessions.delete(id)}
}
export function vectorLifetime(id:string){return sessions.get(id)}
