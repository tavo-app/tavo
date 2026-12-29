/** Owned dialog and bounded gesture inputs. Only the native picker can authorize a host path. */
import {randomUUID} from 'node:crypto'
import {VECTOR_MAX_BYTES} from '../../shared/vectorEditor.ts'
import {vectorInputExtensions,type VectorInput} from './inputFiles.ts'
import {nativeVisibleRevision,type NativePreviewState} from './requestCore.ts'
type Snapshot={error:boolean;activeDocumentId?:string;inputEpoch?:number;documents:{id:string;storageId:string;name:string;revision:string;preview?:NativePreviewState}[]}
export type BrowseIntent={mode:'open'|'import'|'resource';documentId:string|null;revision:string|null;multiple:boolean}
export type GestureIntent={source:'drop'|'paste';mode:'open'|'import';documentId:string|null;revision:string|null;epoch:number;name:string;size:number}
type Lease={documentId:string|null;storageId?:string;revision:string|null;headRevision?:string;previewing?:boolean;name?:string;epoch?:number}
type Upload={id:string;intent:GestureIntent;lease:Lease;before:Set<string>;expires:number;claimed:boolean;cancel:AbortController}
type Reply={cancelled:boolean;operationId?:string;files:{id:string;name:string;mime:string;size:number}[]}
const refuse=():never=>{throw Error('native input unavailable; keep existing drafts')}
const u64=(x:unknown):x is string=>typeof x==='string'&&/^(?:0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<=18446744073709551615n
export function parseBrowseIntent(input:unknown):BrowseIntent {
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='documentId,mode,multiple,revision')return refuse()
  const row=input as Record<string,unknown>
  if(!['open','import','resource'].includes(row.mode as string)||typeof row.multiple!=='boolean'||(row.multiple&&row.mode!=='open'))return refuse()
  if(!(u64(row.documentId)&&u64(row.revision))&&!(row.mode==='open'&&row.documentId===null&&row.revision===null))return refuse()
  return row as BrowseIntent
}
export function parseGestureIntent(input:unknown):GestureIntent {
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='documentId,epoch,mode,name,revision,size,source')return refuse()
  const row=input as Record<string,unknown>
  if((row.source!=='drop'&&row.source!=='paste')||(row.mode!=='open'&&row.mode!=='import')||
    typeof row.epoch!=='number'||!Number.isSafeInteger(row.epoch)||row.epoch<0||
    typeof row.size!=='number'||!Number.isSafeInteger(row.size)||row.size<1||row.size>VECTOR_MAX_BYTES||
    typeof row.name!=='string'||row.name.length>256||/[\x00-\x1f\x7f/\\]/.test(row.name))return refuse()
  const dot=row.name.lastIndexOf('.'),ext=row.name.slice(dot+1).toLowerCase()
  if(dot<1||!vectorInputExtensions.includes(ext))return refuse()
  const native=ext==='graphite'||ext==='gdd'
  const active=u64(row.documentId)&&u64(row.revision)
  const empty=row.documentId===null&&row.revision===null
  if(row.source==='paste'){
    if(!active||row.mode!=='import'||native||ext==='svg')return refuse()
  }else if(row.mode!==(native||empty?'open':'import')||(!active&&!empty))return refuse()
  return row as GestureIntent
}
export function createNativeInputs({snapshot,choose,read,copy,validateGesture,canGesture=()=>true,isCurrent=()=>true,now=Date.now}:{
  snapshot:()=>Snapshot;choose:(multiple:boolean)=>Promise<string[]|null>;read:(file:string)=>Promise<VectorInput>;
  copy:(id:string,file:VectorInput,stillOwned:()=>boolean)=>Promise<unknown>;
  validateGesture?:(name:string,bytes:Uint8Array)=>Promise<VectorInput>;canGesture?:()=>boolean;isCurrent?:()=>boolean;now?:()=>number
}){
  type Operation={id:string;intent:BrowseIntent;lease:Lease;before:Set<string>;expires:number;expected:number;delivered:number;files:Map<string,VectorInput>;allFiles:Map<string,VectorInput>;prepared:boolean}
  let closed=false,working=false,operation:Operation|undefined,upload:Upload|undefined
  const clear=()=>{operation?.files.clear();operation?.allFiles.clear();operation=undefined}
  const cancelUpload=()=>{const cancelled=upload;upload=undefined;cancelled?.cancel.abort()}
  function lease(intent:Pick<BrowseIntent,'documentId'|'revision'>,epoch?:number):Lease {
    const s=snapshot();if(closed||!isCurrent()||s.error)return refuse()
    if(epoch!==undefined&&(!canGesture()||s.inputEpoch!==epoch))return refuse()
    const doc=s.documents.find(d=>d.id===s.activeDocumentId)
    if(!doc){if(s.documents.length||intent.documentId!==null)return refuse();return {documentId:null,revision:null,epoch}}
    const revision=nativeVisibleRevision(doc)
    if(doc.id!==intent.documentId||revision!==intent.revision)return refuse()
    return {documentId:doc.id,revision,headRevision:doc.revision,previewing:!!doc.preview,storageId:doc.storageId,name:doc.name,epoch}
  }
  function valid(value:Lease):boolean {
    if(closed||!isCurrent()||snapshot().error)return false
    try{return JSON.stringify(lease(value,value.epoch))===JSON.stringify(value)}catch{return false}
  }
  function prune(){
    if(operation&&operation.expires<=now())clear()
    if(upload&&upload.expires<=now())cancelUpload()
  }
  function received(id:string,intent:BrowseIntent,origin:Lease,before:Set<string>,expires:number,inputs:VectorInput[]):Reply {
    const files=new Map(inputs.map(file=>[randomUUID(),file]))
    operation={id,intent,lease:origin,before,expires,expected:files.size,delivered:0,files,allFiles:new Map(files),prepared:false}
    return {cancelled:false,operationId:id,files:[...files].map(([id,file])=>({id,name:file.name,mime:file.mime,size:file.bytes.length}))}
  }
  return {
    busy(){prune();return working||!!operation||!!upload},
    async browse(input:unknown,signal?:AbortSignal):Promise<Reply> {
      const intent=parseBrowseIntent(input);prune()
      if(working||operation||upload||signal?.aborted)return refuse()
      const origin=lease(intent),before=new Set(snapshot().documents.map(d=>d.id))
      working=true
      const current=()=>{if(signal?.aborted||!valid(origin))return refuse()}
      try{
        const selected=await choose(intent.multiple)
        if(!selected?.length)return {cancelled:true,files:[]}
        current()
        if(selected.length>(intent.multiple?8:1))return refuse()
        const inputs:VectorInput[]=[];let total=0
        for(const path of selected){current();const file=await read(path);current();total+=file.bytes.length;if(total>16*1024*1024||intent.mode==='import'&&file.format==='native')return refuse();inputs.push(file)}
        // Main validates bounds/types; the sandbox's decoder must accept ALL rasters before prepare.
        return received(randomUUID(),intent,origin,before,now()+30000,inputs)
      }finally{working=false}
    },
    grantGesture(input:unknown):{id:string}|null {
      prune()
      if(!validateGesture||working||operation||upload)return null
      try{
        const intent=parseGestureIntent(input),origin=lease(intent,intent.epoch)
        upload={id:randomUUID(),intent,lease:origin,before:new Set(snapshot().documents.map(d=>d.id)),expires:now()+30000,claimed:false,cancel:new AbortController()}
        return {id:upload.id}
      }catch{return null}
    },
    async uploadGesture(id:string,readBytes:(size:number,signal:AbortSignal)=>Promise<Uint8Array>,outer?:AbortSignal):Promise<Reply> {
      prune();const ticket=upload
      if(!validateGesture||!ticket||ticket.claimed||ticket.id!==id||working||outer?.aborted)return refuse()
      ticket.claimed=true;working=true
      const signal=outer?AbortSignal.any([outer,ticket.cancel.signal]):ticket.cancel.signal
      const current=()=>{if(signal.aborted||upload!==ticket||ticket.expires<=now()||!valid(ticket.lease))return refuse()}
      try{
        current()
        const bytes=await readBytes(ticket.intent.size,signal)
        current()
        if(!(bytes instanceof Uint8Array)||bytes.byteLength!==ticket.intent.size)return refuse()
        const file=await validateGesture(ticket.intent.name,bytes)
        current()
        const {mode,documentId,revision}=ticket.intent
        return received(ticket.id,{mode,documentId,revision,multiple:false},ticket.lease,ticket.before,ticket.expires,[file])
      }finally{
        if(upload===ticket)cancelUpload()
        working=false
      }
    },
    async take(id:string):Promise<VectorInput> {
      prune();const op=operation,file=op?.files.get(id)
      if(!op||!file)return refuse()
      if(!valid(op.lease)){clear();return refuse()}
      op.files.delete(id);op.delivered++
      return {...file,bytes:Buffer.from(file.bytes)}
    },
    async prepare(id:string,signal?:AbortSignal):Promise<boolean> {
      prune();const op=operation
      const stillOwned=()=>!!op&&operation===op&&!signal?.aborted&&op.expires>now()&&valid(op.lease)
      if(!op||op.id!==id||working||op.files.size||op.delivered!==op.expected||!stillOwned())return false
      if(op.prepared)return true
      working=true
      try{
        for(const [fileId,file]of op.allFiles){if(!stillOwned())return false;await copy(fileId,file,stillOwned)}
        if(!stillOwned())return false
        op.prepared=true;op.allFiles.clear();return true
      }catch(error){clear();throw error}finally{working=false}
    },
    complete(id:string,applied:boolean):boolean {
      prune()
      if(!applied&&!closed&&isCurrent()&&upload?.id===id){cancelUpload();return true}
      const op=operation
      if(!op||op.id!==id||closed||!isCurrent())return false
      if(!applied){clear();return true}
      const s=snapshot();if(s.error||!op.prepared||op.files.size||op.delivered!==op.expected)return false
      if(op.intent.mode==='open'){
        if(s.documents.filter(d=>!op.before.has(d.id)).length<op.expected)return false
      }else{
        const doc=s.documents.find(d=>d.id===op.lease.documentId&&d.storageId===op.lease.storageId)
        if(!doc||nativeVisibleRevision(doc)===op.lease.revision)return false
        if(op.lease.epoch!==undefined&&(s.inputEpoch!==op.lease.epoch||s.activeDocumentId!==doc.id))return false
      }
      clear();return true
    },
    close(){closed=true;cancelUpload();clear()},
  }
}
