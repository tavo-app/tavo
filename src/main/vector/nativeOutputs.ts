/** One-use project output capabilities; never acknowledges a workspace save or touches an index. */
import {randomUUID} from 'node:crypto'
import {VECTOR_EXPORT_FORMATS,VECTOR_MAX_BYTES,type VectorOutputFormat,type VectorOutputReceipt,type VectorResourceState} from '../../shared/vectorEditor.ts'
import {nativeVisibleRevision,type NativePreviewState} from './requestCore.ts'

type Identity={id:string;storageId:string;revision:string;resourceIssue?:VectorResourceState;preview?:NativePreviewState}
type Snapshot={error:boolean;documents:readonly Identity[]}
export type OutputIntent={kind:VectorOutputReceipt['kind'];format:VectorOutputFormat;documentId:string;revision:string;label:string}
export type OutputAck=Omit<OutputIntent,'label'>&{fileName:string}
const u64=(x:unknown):x is string=>typeof x==='string'&&/^(?:0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<=18446744073709551615n
const refuse=():never=>{throw Error('native output unavailable')}

export function parseOutputIntent(input:unknown):OutputIntent{
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='documentId,format,kind,label,revision')return refuse()
  const {kind,format,documentId,revision,label}=input as Record<string,unknown>
  if(kind==='copy'?format!=='native':kind!=='export'||!VECTOR_EXPORT_FORMATS.some(item=>item===format))return refuse()
  if(!u64(documentId)||!u64(revision)||typeof label!=='string'||label.length>144||/[\x00-\x1f\x7f]/.test(label))return refuse()
  return {kind,format,documentId,revision,label} as OutputIntent
}
export function createNativeOutputs({snapshot,publish,isCurrent=()=>true,now=Date.now}:{
  snapshot:()=>Snapshot
  publish:(intent:OutputIntent,bytes:Uint8Array,stillOwned:()=>boolean)=>Promise<string>
  isCurrent?:()=>boolean
  now?:()=>number
}){
  const pending=new Map<string,{intent:OutputIntent;storageId:string;expires:number}>()
  let closed=false,working=0,latest:VectorOutputReceipt|undefined
  const owner=()=>!closed&&isCurrent()
  function find(intent:OutputIntent){
    if(!owner())return undefined
    const s=snapshot()
    const doc=s.error?undefined:s.documents.find(d=>d.id===intent.documentId)
    if(!doc)return undefined
    const issue=intent.kind==='export'&&doc.preview?doc.preview.resourceIssue:doc.resourceIssue
    return issue?undefined:doc
  }
  const prune=()=>{for(const [id,ticket]of pending)if(ticket.expires<=now()||find(ticket.intent)?.storageId!==ticket.storageId)pending.delete(id)}
  return {
    busy(){prune();return working>0||pending.size>0},
    latest(){return latest&&{...latest}},
    grant(input:unknown):{id:string}|null {
      const intent=parseOutputIntent(input)
      prune()
      if(pending.size+working>=4)return null
      const doc=find(intent)
      if(!doc||(intent.kind==='export'?nativeVisibleRevision(doc):doc.revision)!==intent.revision)return null
      const id=randomUUID()
      pending.set(id,{intent,storageId:doc.storageId,expires:now()+30_000})
      return {id}
    },
    async write(id:string,read:()=>Promise<Uint8Array>,signal?:AbortSignal):Promise<OutputAck>{
      prune()
      const ticket=pending.get(id)
      // Consume BEFORE any byte stream is read, even if the stream or write later fails.
      pending.delete(id)
      if(!ticket)return refuse()
      const {intent,storageId,expires}=ticket
      const live=()=>!signal?.aborted&&expires>now()&&find(intent)?.storageId===storageId
      if(!live())return refuse()
      working++
      try{
        const bytes=await read()
        if(!live()||!(bytes instanceof Uint8Array)||bytes.byteLength<1||bytes.byteLength>VECTOR_MAX_BYTES)return refuse()
        const fileName=await publish(intent,bytes,live)
        if(!live())return refuse()
        latest={kind:intent.kind,fileName}
        return {...latest,format:intent.format,documentId:intent.documentId,revision:intent.revision}
      }finally{working--}
    },
    close(){closed=true;pending.clear();latest=undefined},
  }
}
