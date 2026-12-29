// Compute identity from frozen, authorized bytes only. Content preview is separately guarded and never persisted.
import {createHash} from 'node:crypto'
import {RELAY_ARTIFACT_LIMITS,safeArtifactNames} from './relayArtifacts.ts'
import type {BotPatchPreview,BotWorkDiff,BotWorkFile} from '../../shared/botTaskWork.ts'
const sha=(x:Uint8Array|string)=>createHash('sha256').update(x).digest('hex')
const hex=(x:unknown,n:number)=>typeof x==='string'&&x.length===n&&/^[0-9a-f]+$/u.test(x)
const oid=(x:unknown)=>hex(x,40)||hex(x,64)
const identity=(base:string,files:BotWorkFile[])=>sha(JSON.stringify(['bot.work.diff.v1',base,files.map(f=>[f.name,f.oldSha,f.newSha,f.kind,f.line,f.removed,f.added])]))
const exact=(o:unknown,ks:string[])=>!!o&&typeof o==='object'&&Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k))
export function validWorkDiff(x:unknown):x is BotWorkDiff{
 const o=x as BotWorkDiff
 return exact(o,['version','baseCommit','files'])&&oid(o.baseCommit)&&hex(o.version,64)&&Array.isArray(o.files)&&safeArtifactNames(o.files.map(f=>f?.name))&&
  o.files.every(f=>exact(f,['name','oldSha','newSha','kind','line','removed','added'])&&hex(f.oldSha,64)&&hex(f.newSha,64)&&
    ['text','binary','unchanged'].includes(f.kind)&&(f.kind==='unchanged')===(f.oldSha===f.newSha)&&
    [f.line,f.removed,f.added].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=RELAY_ARTIFACT_LIMITS.perFile+1))&&identity(o.baseCommit,o.files)===o.version
}
function lines(b:Uint8Array):string[]|null{
 let s;try{s=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(b)}catch{return null}
 if(/[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(s))return null
 return s.length?s.match(/[^\n]*\n|[^\n]+$/g)??[]:[]
}
export function makeWorkDiff(baseCommit:string,input:readonly {name:string;before:Uint8Array;after:Uint8Array}[]):{summary:BotWorkDiff;preview:BotPatchPreview}{
 if(!oid(baseCommit)||!safeArtifactNames(input.map(f=>f.name)))throw Error('Invalid scope')
 const files:BotWorkFile[]=[],shown:BotPatchPreview['files']=[];let totalBefore=0,totalAfter=0
 for(const {name,before,after} of input){
  if(!(before instanceof Uint8Array)||!(after instanceof Uint8Array)||Math.max(before.length,after.length)>RELAY_ARTIFACT_LIMITS.perFile||
    (totalBefore+=before.length)>RELAY_ARTIFACT_LIMITS.total||(totalAfter+=after.length)>RELAY_ARTIFACT_LIMITS.total)throw Error('Invalid file')
  const oldSha=sha(before),newSha=sha(after),a=lines(before),b=lines(after)
  let start=0,end=0,removed=0,added=0,clipped=false;let oldLines:string[]=[],newLines:string[]=[]
  const kind=oldSha===newSha?'unchanged':a&&b?'text':'binary'
  if(kind==='text'&&a&&b){
   while(start<a.length&&start<b.length&&a[start]===b[start])start++
   while(end<a.length-start&&end<b.length-start&&a[a.length-1-end]===b[b.length-1-end])end++
   removed=a.length-start-end;added=b.length-start-end
   const excerpt=(rows:string[],count:number)=>{if(count>8)clipped=true
    return rows.slice(start,start+Math.min(count,8)).map(row=>{const txt=row.endsWith('\n')?row.slice(0,-1):row;const safe=txt.replace(/\r/g,'␍')
     if(safe.length>240)clipped=true;return safe.slice(0,240)})}
   oldLines=excerpt(a,removed);newLines=excerpt(b,added)
  }
  files.push({name,oldSha,newSha,kind,line:kind==='text'?start+1:0,removed,added});shown.push({name,before:oldLines,after:newLines,clipped,
    ...(kind==='text'&&(before.at(-1)===10)!==(after.at(-1)===10)?{eolChange:after.at(-1)===10?'added' as const:'removed' as const}:{})})
 }
 const version=identity(baseCommit,files);return {summary:{baseCommit,files,version},preview:{version,files:shown}}
}
