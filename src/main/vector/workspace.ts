/** Project-owned native workspace references. No guest-selected paths and no corrupt-as-empty fallback. */
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import { VECTOR_MAX_BYTES, type VectorRevision } from '../../shared/vectorEditor.ts'
import type { Guard, VectorRootIdentity } from './documents.ts'
import { VECTOR_WORKSPACES_DIR } from './storage.ts'

export type NativeWorkspaceIndex = {schema:1;sequence:number;activeStorageId?:string;openStorageIds?:string[];documents:{storageId:string;name:string;savedRevision:string;ref:VectorRevision}[]}
const id=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x)
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)
const u64=(x:unknown):x is string=>typeof x==='string'&&/^(?:0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<=18446744073709551615n
const missing=(e:unknown)=>(e as NodeJS.ErrnoException)?.code==='ENOENT'
const fingerprint=(st:Awaited<ReturnType<typeof lstat>>)=>[st.dev,st.ino,st.size,st.mtimeMs,st.ctimeMs].join(':')

export function parseWorkspaceIndex(input:unknown):NativeWorkspaceIndex|null {
  if(!obj(input)||input.schema!==1||!Number.isSafeInteger(input.sequence)||Number(input.sequence)<1||!Array.isArray(input.documents)||input.documents.length>128)return null
  const docs:NativeWorkspaceIndex['documents']=[],seen=new Set<string>()
  for(const d of input.documents){
    if(!obj(d)||!id(d.storageId)||seen.has(d.storageId)||typeof d.name!=='string'||!d.name||d.name.length>256||/[\x00-\x1f\x7f]/.test(d.name)||!u64(d.savedRevision)||!obj(d.ref))return null
    const r=d.ref
    if(r.documentId!==d.storageId||!id(r.revision)||r.format!=='native'||!Number.isSafeInteger(r.size)||Number(r.size)<1||Number(r.size)>VECTOR_MAX_BYTES||typeof r.sha256!=='string'||!/^[a-f0-9]{64}$/.test(r.sha256))return null
    seen.add(d.storageId)
    docs.push({storageId:d.storageId,name:d.name,savedRevision:d.savedRevision,ref:{documentId:d.storageId,revision:r.revision,format:'native',size:Number(r.size),sha256:r.sha256}})
  }
  const opened=input.openStorageIds
  if(opened!==undefined&&(!Array.isArray(opened)||opened.length>128||new Set(opened).size!==opened.length||opened.some(x=>!id(x)||!seen.has(x))))return null
  if(input.activeStorageId!==undefined&&(!id(input.activeStorageId)||!seen.has(input.activeStorageId)||(Array.isArray(opened)&&!opened.includes(input.activeStorageId))))return null
  return {schema:1,sequence:Number(input.sequence),...(input.activeStorageId?{activeStorageId:input.activeStorageId as string}:{}),...(Array.isArray(opened)?{openStorageIds:[...opened] as string[]}:{}),documents:docs}
}

export function createVectorWorkspaceIndex({root,workspaceId,guardDir,guardPath,rootIdentity}:{root:string;workspaceId:string;guardDir:Guard;guardPath:Guard;rootIdentity?:VectorRootIdentity}) {
  if(!path.isAbsolute(root)||path.normalize(root)!==root||!id(workspaceId))throw Error('invalid native workspace')
  const directory=path.join(root,...VECTOR_WORKSPACES_DIR,workspaceId),file=path.join(directory,'workspace.json')
  let tail:Promise<void>=Promise.resolve()
  const checked=(guard:Guard,target:string)=>{const r=guard(target);if(!r.ok||r.path!==target)throw Error('native workspace denied')}
  async function inspect(dir:string){
    checked(guardDir,dir)
    const st=await lstat(dir,{bigint:true})
    if(!st.isDirectory()||st.isSymbolicLink()||await realpath(dir)!==dir||dir===root&&rootIdentity&&(rootIdentity.dev!==st.dev||rootIdentity.ino!==st.ino))throw Error('native workspace directory changed')
    return String(st.dev)+':'+st.ino
  }
  async function prepare(create:boolean){
    const identities=new Map<string,string>([[root,await inspect(root)]])
    let at=root
    for(const segment of [...VECTOR_WORKSPACES_DIR,workspaceId]){
      at=path.join(at,segment);checked(guardDir,at)
      if(create)try{await mkdir(at,{mode:0o700})}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e}
      identities.set(at,await inspect(at))
    }
    return async()=>{for(const [dir,stamp]of identities)if(await inspect(dir)!==stamp)throw Error('native workspace identity changed')}
  }
  async function stamp(){
    checked(guardPath,file)
    try{const st=await lstat(file);if(!st.isFile()||st.isSymbolicLink()||st.size>131072)throw Error('invalid native index file');return fingerprint(st)}catch(e){if(missing(e))return null;throw e}
  }
  async function readCurrent(){
    const unchanged=await prepare(false)
    const key=await stamp()
    if(!key)return {value:null,key:null}
    const fd=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
    try{
      const st=await fd.stat()
      if(!st.isFile()||st.size>131072||fingerprint(st)!==key)throw Error('native index changed')
      const bytes=Buffer.alloc(st.size+1)
      let count=0
      while(count<bytes.length){const n=await fd.read(bytes,count,bytes.length-count,count);if(!n.bytesRead)break;count+=n.bytesRead}
      if(count!==st.size)throw Error('native index size changed')
      const value=parseWorkspaceIndex(JSON.parse(bytes.subarray(0,count).toString('utf8')))
      if(!value)throw Error('invalid native index data')
      await unchanged()
      if(await stamp()!==key)throw Error('native index changed')
      return {value,key}
    }finally{await fd.close()}
  }
  return {
    async load():Promise<NativeWorkspaceIndex|null>{
      try{return(await readCurrent()).value}catch(e){if(missing(e))return null;throw e}
    },
    save(input:unknown,stillOwned=()=>true):Promise<void>{
      const value=parseWorkspaceIndex(input)
      if(!value)return Promise.reject(Error('invalid native workspace data'))
      const bytes=Buffer.from(JSON.stringify(value))
      if(bytes.length>131072)return Promise.reject(Error('native workspace index too large'))
      const write=tail.then(async()=>{
        if(!stillOwned())throw Error('native workspace ownership changed')
        const unchanged=await prepare(true),old=await readCurrent()
        if(old.value&&value.sequence<=old.value.sequence)throw Error('stale native workspace update')
        const temporary=path.join(directory,'workspace-'+randomUUID()+'.part')
        checked(guardPath,temporary);checked(guardPath,file)
        await unchanged()
        const fd=await open(temporary,constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW|constants.O_WRONLY,0o600)
        try{
          await fd.writeFile(bytes);await fd.sync()
          const st=await fd.stat()
          await unchanged();checked(guardPath,file)
          if(fingerprint(await lstat(temporary))!==fingerprint(st)||await stamp()!==old.key)throw Error('native workspace publication changed')
          if(!stillOwned())throw Error('native workspace ownership changed')
          await rename(temporary,file)
          await unchanged()
        }finally{
          await fd.close()
          try{await unchanged();await unlink(temporary)}catch{ /* Never remove from an uncertain directory. */ }
        }
      })
      tail=write.catch(()=>{})
      return write
    },
  }
}
