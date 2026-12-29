// Link the existing native transport, approval pin and live attempt. No reader can launch a worker here.
import {isDeepStrictEqual as same} from 'node:util'
import type {BotWorkRole} from '../../shared/botTaskWork.ts'
import type {RelayCommand,RelayTextDelivery} from './relayFlow.ts'
import type {createTaskTrace,Attempt} from './relayTaskTrace.ts'
import type {WorkPort} from './relayWorkProbe.ts'
const fail=():never=>{throw Error('Work provenance mismatch')}
export function bindWork(port:WorkPort,trace:ReturnType<typeof createTaskTrace>,live:()=>boolean){
 const bindings=new Map<string,Attempt>()
 function attempt(c:RelayCommand){const a=bindings.get(c.taskId);return live()&&a?.role===c.role&&trace.current(a)?a:fail()}
 port.listen((c,event)=>{const a=attempt(c);if(c.dispatchId!==a.dispatchId)return fail();return trace.emit(a,event)},c=>{try{return attempt(c).dispatchId===c.dispatchId}catch{return false}})
 function row(taskId:string){return trace.view().find(t=>t.taskId===taskId)}
 function seal(role:BotWorkRole,d:RelayTextDelivery,approved=false){
  const a=bindings.get(d.pin.taskId),r=row(d.pin.taskId)
  if(!a||a.role!==role||!live()||!trace.current(a)||r?.taskId!==a.taskId)return fail()
  const v=role==='builder'?r.diff?.version:r.inputVersion
  if(!v||role==='builder'&&(!d.files||!same(r.diff?.files.map(f=>[f.name,f.newSha]),d.files.map(f=>[f.name,f.sha256]))))return fail()
  trace.emit(a,{kind:approved?'approve':'deliver',deliveryId:d.pin.deliveryId,version:v})
 }
 return {
  prepare(c:RelayCommand){
   let input
   if(c.role==='inspector'){if(!c.delivery)return fail();seal('builder',c.delivery,true)
    input={version:row(c.delivery.pin.taskId)!.diff!.version,deliveryId:c.delivery.pin.deliveryId}}
   const a=trace.prepare(c.role,c.taskId,input);bindings.set(c.taskId,a)
  },
  command(c:RelayCommand){return {...c,dispatchId:attempt(c).dispatchId}},
  seal,view:trace.view,
  patch(version:string){return live()&&trace.view().some(r=>r.role==='builder'&&r.diff?.version===version&&!!r.deliveryId)?port.patch(version):null}
 }
}
