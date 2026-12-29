/** Fixed same-origin routes for an already-owned native surface; no paths, general fetch, or preload. */
import { VECTOR_ENTRY } from '../../shared/vectorEditor.ts'
import { boundedArtifact } from './sessionCore.ts'
import type { createNativeGateway } from './nativeGateway.ts'
import {parseBrowseIntent,parseGestureIntent,type createNativeInputs} from './nativeInputs.ts'
import {parseOutputIntent,type createNativeOutputs} from './nativeOutputs.ts'

type Gateway=Pick<Awaited<ReturnType<typeof createNativeGateway>>,'grant'|'write'|'cancel'|'close'> & Partial<Pick<Awaited<ReturnType<typeof createNativeGateway>>,'restores'|'readRestore'|'bindRestore'|'completeRestore'>>
const csp="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self' blob: data:; img-src 'self' blob: data:; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const u64=(x:unknown):x is string=>typeof x==='string'&&/^(?:0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<=18446744073709551615n
const reply=(status:number,value?:unknown)=>new Response(value===undefined?null:JSON.stringify(value),{status,headers:{
  'Content-Type':'application/json','Cache-Control':'no-store','Content-Security-Policy':csp,
  'X-Content-Type-Options':'nosniff','X-DNS-Prefetch-Control':'off','Referrer-Policy':'no-referrer',
}})
async function readMetadata(request:Request,signal:AbortSignal):Promise<unknown>{
  if(!request.body||request.headers.get('Content-Type')!=='application/json'||signal.aborted)throw Error('bad intent')
  const reader=request.body.getReader(),chunks:Uint8Array[]=[]
  const cancel=()=>{void reader.cancel().catch(()=>{})}
  signal.addEventListener('abort',cancel,{once:true})
  let size=0
  try{
    for(;;){const {done,value}=await reader.read();if(signal.aborted)throw Error('expired');if(done)break;size+=value.byteLength;if(size>1024)throw Error('large intent');chunks.push(value)}
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))
  }finally{cancel();signal.removeEventListener('abort',cancel);reader.releaseLock()}
}
async function metadata(request:Request,signal:AbortSignal){
    const input=await readMetadata(request,signal)
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='documentId,revision')throw Error('bad intent')
    const row=input as Record<string,unknown>
    if(!u64(row.documentId)||!u64(row.revision))throw Error('bad intent')
    return {documentId:row.documentId,revision:row.revision}
}

type Inputs=Pick<ReturnType<typeof createNativeInputs>,'browse'|'take'|'prepare'|'complete'|'close'>
  & Partial<Pick<ReturnType<typeof createNativeInputs>,'grantGesture'|'uploadGesture'>>
type Outputs=Pick<ReturnType<typeof createNativeOutputs>,'grant'|'write'|'close'>
export function createNativeTransport({gateway,refresh,inputs,outputs,allowGesture=false}:{gateway:Gateway;refresh:()=>Promise<boolean>;inputs?:Inputs;outputs?:Outputs;allowGesture?:boolean}) {
  let closed=false
  const issued=new Map<string,number>(),controllers=new Set<AbortController>()
  return {
    async handle(request:Request):Promise<Response|null> {
      if(closed||!request.url.startsWith(VECTOR_ENTRY)||new URL(request.url).search||new URL(request.url).hash)return reply(404)
      const route=request.url.slice(VECTOR_ENTRY.length)
      if(!route.startsWith('native/'))return request.method==='GET'?null:reply(404)
      const controller=new AbortController();controllers.add(controller)
      const signal=AbortSignal.any([request.signal,controller.signal,AbortSignal.timeout(30_000)])
      try{
        if(allowGesture&&inputs?.grantGesture&&request.method==='POST'&&route==='native/gesture-intent'){
          let intent
          try{intent=parseGestureIntent(await readMetadata(request,signal))}catch{return reply(400)}
          if(!await refresh()||closed||signal.aborted)return reply(409)
          const ticket=inputs.grantGesture(intent)
          return ticket?reply(200,ticket):reply(409)
        }
        if(allowGesture&&inputs?.uploadGesture&&request.method==='POST'&&route.startsWith('native/gesture/')){
          const id=route.slice('native/gesture/'.length)
          if(!uuid.test(id))return reply(404)
          return reply(200,await inputs.uploadGesture(id,async(size,uploadSignal)=>{
            if(!await refresh()||closed||uploadSignal.aborted)throw Error('input owner unavailable')
            const bytes=await boundedArtifact(request,uploadSignal,size)
            if(!await refresh()||closed||uploadSignal.aborted)throw Error('input owner unavailable')
            return bytes
          },signal))
        }
        if(inputs&&request.method==='POST'&&route==='native/browse'){
          let intent
          try{intent=parseBrowseIntent(await readMetadata(request,signal))}catch{return reply(400)}
          if(!await refresh()||closed||signal.aborted)return reply(409)
          return reply(200,await inputs.browse(intent,signal))
        }
        const inputMatch=/^native\/input\/([a-f0-9-]{36})$/.exec(route)
        if(inputs&&request.method==='GET'&&inputMatch&&uuid.test(inputMatch[1])){
          if(!await refresh()||closed||signal.aborted)return reply(409)
          const file=await inputs.take(inputMatch[1]),headers=new Headers(reply(200).headers)
          headers.set('Content-Type','application/octet-stream');headers.set('Content-Length',String(file.bytes.length))
          return new Response(new Uint8Array(file.bytes),{status:200,headers})
        }
        if(inputs&&request.method==='POST'&&route==='native/input-complete'){
          let value:unknown
          try{value=await readMetadata(request,signal)}catch{return reply(400)}
          if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='applied,operationId')return reply(400)
          const row=value as Record<string,unknown>
          if(typeof row.operationId!=='string'||!uuid.test(row.operationId)||typeof row.applied!=='boolean')return reply(400)
          if(closed||signal.aborted||row.applied&&!await refresh())return reply(409)
          return inputs.complete(row.operationId,row.applied)?reply(200,{complete:true}):reply(409)
        }
        if(inputs&&request.method==='POST'&&route==='native/input-ready'){
          let value:unknown
          try{value=await readMetadata(request,signal)}catch{return reply(400)}
          if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).join(',')!=='operationId')return reply(400)
          const id=(value as {operationId?:unknown}).operationId
          if(typeof id!=='string'||!uuid.test(id))return reply(400)
          if(!await refresh()||closed||signal.aborted||!await inputs.prepare(id,signal))return reply(409)
          return reply(200,{prepared:true})
        }
        if(request.method==='GET'&&route==='native/restore-list'){
          if(!gateway.restores||!await refresh()||closed||signal.aborted)return reply(409)
          return reply(200,{documents:gateway.restores()})
        }
        if(request.method==='POST'&&route==='native/restore-complete'&&gateway.completeRestore){
          if(request.body)return reply(400)
          if(!await refresh()||closed||signal.aborted||!await gateway.completeRestore())return reply(409)
          return reply(200,{complete:true})
        }
        const restoreMatch=/^native\/restore\/([a-f0-9-]{36})(\/bind)?$/.exec(route)
        if(restoreMatch&&uuid.test(restoreMatch[1])){
          if(request.method==='GET'&&!restoreMatch[2]&&gateway.readRestore){
            const bytes=await gateway.readRestore(restoreMatch[1])
            if(closed||signal.aborted)return reply(409)
            const headers=new Headers(reply(200).headers)
            headers.set('Content-Type','application/octet-stream');headers.set('Content-Length',String(bytes.length))
            return new Response(new Uint8Array(bytes),{status:200,headers})
          }
          if(request.method==='POST'&&restoreMatch[2]&&gateway.bindRestore){
            let intent
            try{intent=await metadata(request,signal)}catch{return reply(400)}
            if(!await refresh()||closed||signal.aborted)return reply(409)
            const ack=gateway.bindRestore(restoreMatch[1],intent.documentId,intent.revision)
            return ack?reply(200,ack):reply(409)
          }
          return reply(404)
        }
        if(request.method!=='POST')return reply(404)
        if(outputs&&route==='native/output-intent'){
          let intent
          try{intent=parseOutputIntent(await readMetadata(request,signal))}catch{return reply(400)}
          if(!await refresh()||closed||signal.aborted)return reply(409)
          const ticket=outputs.grant(intent)
          return ticket?reply(200,ticket):reply(409)
        }
        if(outputs&&route.startsWith('native/output/')){
          const id=route.slice('native/output/'.length)
          if(!uuid.test(id))return reply(404)
          return reply(200,await outputs.write(id,async()=>{
            const bytes=await boundedArtifact(request,signal)
            if(closed||signal.aborted||!await refresh())throw Error('output owner unavailable')
            return bytes
          },signal))
        }
        if(route==='native/save-intent'){
          let intent
          try{intent=await metadata(request,signal)}catch{return reply(400)}
          if(closed||signal.aborted||!await refresh()||closed||signal.aborted)return reply(409)
          for(const [id,until]of issued)if(until<=Date.now()){issued.delete(id);gateway.cancel(id)}
          const ticket=gateway.grant(intent.documentId,intent.revision)
          if(!ticket)return reply(409)
          issued.set(ticket.id,Date.now()+30_000)
          return reply(200,ticket)
        }
        const id=route.slice('native/save/'.length)
        if(!route.startsWith('native/save/')||!uuid.test(id)||!issued.has(id))return reply(404)
        const expires=issued.get(id)!
        issued.delete(id) // Claim BEFORE reading, so duplicate binary streams never run together.
        try{
          if(expires<=Date.now())throw Error('expired')
          const bytes=await boundedArtifact(request,signal)
          // Refresh after the bounded upload: an asset can fail while the ticket's bytes are in flight.
          if(closed||signal.aborted||!await refresh()||closed||signal.aborted)throw Error('closed')
          return reply(200,await gateway.write(id,bytes))
        }catch{gateway.cancel(id);return reply(400)}
      }catch{return reply(409)}finally{controllers.delete(controller)}
    },
    close(){closed=true;for(const c of controllers)c.abort();controllers.clear();issued.clear();inputs?.close();outputs?.close();gateway.close()},
  }
}
