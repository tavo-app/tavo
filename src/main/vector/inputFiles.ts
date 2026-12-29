/** Explicit file-dialog inputs only. No extraction, browsing, URLs, guest paths or executable SVG. */
import {constants} from 'node:fs'
import {lstat,open,realpath} from 'node:fs/promises'
import path from 'node:path'
import yauzl from 'yauzl'
import type {Readable} from 'node:stream'
import {sensitiveFileLocation,within} from '../fileAccess/fsReadGuard.ts'
import {VECTOR_MAX_BYTES} from '../../shared/vectorEditor.ts'
export type VectorInputFormat='native'|'svg'|'png'|'jpg'|'webp'
export type VectorInput={format:VectorInputFormat;name:string;mime:string;bytes:Buffer;embeddedRasters?:Buffer[]}
export const vectorInputExtensions=['graphite','gdd','svg','png','jpg','jpeg','webp']
const refuse=():never=>{throw Error('local vector input refused')}
const text=(bytes:Buffer)=>new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/^\uFEFF/,'')
const dimensions=(w:number,h:number)=>{if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>32768||h>32768||w*h>64*1024*1024)refuse()}
function xmlValue(raw:string){
  if(raw.replace(/&(?:#x[a-fA-F0-9]+|#[0-9]+|amp|lt|gt|quot|apos);/g,'').includes('&'))refuse()
  const value=raw.replace(/&(?:#x([a-f0-9]+)|#([0-9]+)|([a-z]+));/gi,(_,hex,dec,named)=>{
    if(hex||dec){const n=parseInt(hex??dec,hex?16:10);if(n<1||n>0x10ffff||(n>=0xd800&&n<=0xdfff))return refuse();return String.fromCodePoint(n)}
    const entity:Record<string,string>={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};return entity[named]??refuse()
  })
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value))refuse()
  return value
}
function attribute(raw:string){if(raw.includes('<')||raw.includes('\\'))return refuse();return xmlValue(raw)}
function validateSvg(bytes:Buffer,embeddedRasters:Buffer[]){
  // Deliberately accept a static offline SVG subset, refusing rather than silently rewriting input.
  const source=text(bytes).trim().replace(/^<\?xml\s[^?]*\?>\s*/,'').replace(/<!--[\s\S]*?-->/g,'')
  if(/<!|<\?/.test(source))refuse()
  const tags=source.matchAll(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g),stack:string[]=[]
  const allowed=new Set('svg g defs path rect circle ellipse line polyline polygon text tspan textpath lineargradient radialgradient stop clippath mask pattern symbol use image filter feblend fecolormatrix fecomponenttransfer fecomposite feconvolvematrix fediffuselighting fedisplacementmap fedistantlight fedropshadow feflood fefunca fefuncb fefuncg fefuncr fegaussianblur feimage femerge femergenode femorphology feoffset fepointlight fespecularlighting fespotlight fetile feturbulence title desc metadata'.split(' '))
  let end=0,count=0,roots=0
  for(const tag of tags){
    const gap=source.slice(end,tag.index);if(gap.includes('<')||(!stack.length&&gap.trim()))refuse()
    xmlValue(gap)
    end=tag.index!+tag[0].length;if(++count>50000)refuse()
    const close=/^<\//.test(tag[0]),m=/^<\/?([a-zA-Z][\w.-]*)/.exec(tag[0]);if(!m||!allowed.has(m[1].toLowerCase()))return refuse()
    const name=m[1],self=/\/\s*>$/.test(tag[0])
    if(close){if(!/^<\/[\w.-]+\s*>$/.test(tag[0])||stack.pop()!==name)refuse();continue}
    if(!stack.length&&(++roots!==1||name!=='svg'))refuse()
    let rest=tag[0].slice(m[0].length).replace(/\/?\s*>$/,'')
    const seen=new Set<string>()
    while(rest.trim()){
      const a=/^\s+([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(rest);if(!a)return refuse()
      rest=rest.slice(a[0].length);const key=a[1].toLowerCase(),value=attribute(a[2]??a[3])
      if(seen.has(key)||key.startsWith('on'))refuse();seen.add(key)
      // The pinned native emitter declares this XML vocabulary even for plain paths.
      // A namespace is not a fetch permission; only these exact identifiers are accepted.
      if(key==='xmlns'||key.startsWith('xmlns:')){
        const uri=key==='xmlns'?'http://www.w3.org/2000/svg':key==='xmlns:xlink'?'http://www.w3.org/1999/xlink':key==='xmlns:graphite'?'https://graphite.art':undefined
        if(value!==uri)refuse()
        continue
      }
      if(key==='href'||key==='xlink:href'||key==='src'){
        if(/^#[\w:.-]+$/.test(value))continue
        const data=/^data:image\/(png|jpeg|webp);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(value)
        if(!data)return refuse();const image=Buffer.from(data[2],'base64');raster(data[1]==='jpeg'?'jpg':data[1] as 'png'|'webp',image);embeddedRasters.push(image);if(embeddedRasters.length>128)refuse();continue
      }
      const safe=value.replace(/url\(\s*(['"]?)#[\w:.-]+\1\s*\)/gi,'')
      if(/url\s*\(|@|(?:https?|file|javascript|data)\s*:|\/\//i.test(safe))refuse()
    }
    if(!self){stack.push(name);if(stack.length>128)refuse()}
  }
  if(roots!==1||stack.length||source.slice(end).trim())refuse()
}
function raster(format:'png'|'jpg'|'webp',bytes:Buffer){
  if(format==='png'){
    if(bytes.length<33||bytes.subarray(0,16).toString('hex')!=='89504e470d0a1a0a0000000d49484452')refuse()
    dimensions(bytes.readUInt32BE(16),bytes.readUInt32BE(20));return
  }
  if(format==='jpg'){
    if(bytes.length<4||bytes.readUInt16BE(0)!==0xffd8)refuse()
    let at=2
    while(at<bytes.length&&at<1024*1024){
      if(bytes[at++]!==255)refuse();while(bytes[at]===255)at++
      const marker=bytes[at++];if(marker===0xd9||marker===0xda)break
      if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue
      if(at+2>bytes.length)refuse();const len=bytes.readUInt16BE(at);if(len<2||at+len>bytes.length)refuse()
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)){if(len<8)refuse();dimensions(bytes.readUInt16BE(at+5),bytes.readUInt16BE(at+3));return}
      at+=len
    }
    return refuse()
  }
  if(bytes.length<30||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WEBP'||bytes.readUInt32LE(4)+8!==bytes.length)refuse()
  const chunk=bytes.toString('ascii',12,16)
  if(chunk==='VP8X')dimensions(1+bytes.readUIntLE(24,3),1+bytes.readUIntLE(27,3))
  else if(chunk==='VP8 '&&bytes.subarray(23,26).toString('hex')==='9d012a')dimensions(bytes.readUInt16LE(26)&0x3fff,bytes.readUInt16LE(28)&0x3fff)
  else if(chunk==='VP8L'&&bytes[20]===0x2f){const n=bytes.readUInt32LE(21);dimensions((n&0x3fff)+1,((n>>>14)&0x3fff)+1)}
  else refuse()
}
async function nativeZip(bytes:Buffer){
  await new Promise<void>((resolve,reject)=>yauzl.fromBuffer(bytes,{lazyEntries:true,strictFileNames:true,validateEntrySizes:true},(error,zip)=>{
    if(error||!zip){reject(Error('native container refused'));return}
    let total=0,actual=0,entries=0,settled=false,current:Readable|undefined;const names=new Set<string>()
    const fail=()=>{if(settled)return;settled=true;clearTimeout(timer);current?.destroy();zip.close();reject(Error('native container refused'))}
    const timer=setTimeout(fail,5000)
    zip.on('error',fail)
    zip.on('entry',(entry:yauzl.Entry)=>{
      const name=entry.fileName
      if(++entries>2048||name.length>512||name.startsWith('/')||name.includes('\\')||name.split('/').some(x=>x==='..'||x==='.')||names.has(name)||((entry.externalFileAttributes>>>16)&0o170000)===0o120000||(entry.generalPurposeBitFlag&1)||![0,8].includes(entry.compressionMethod)||(total+=entry.uncompressedSize)>32*1024*1024||entry.uncompressedSize>16*1024*1024){fail();return}
      names.add(name)
      if(name.endsWith('/')){if(entry.uncompressedSize)fail();else zip.readEntry();return}
      // Central directory sizes alone do not bound an inflater. Drain every stream with actual limits.
      zip.openReadStream(entry,(error,stream)=>{
        if(settled){stream?.destroy();return}
        if(error||!stream){fail();return}
        current=stream;let count=0
        stream.on('error',fail)
        stream.on('data',(chunk:Buffer)=>{count+=chunk.length;actual+=chunk.length;if(count>16*1024*1024||actual>32*1024*1024||count>entry.uncompressedSize)fail()})
        stream.on('end',()=>{current=undefined;if(settled)return;if(count!==entry.uncompressedSize)fail();else zip.readEntry()})
      })
    })
    zip.on('end',()=>{if(settled)return;if(!names.has('manifest.json')||!names.has('registry.bin')){fail();return}settled=true;clearTimeout(timer);zip.close();resolve()})
    zip.readEntry()
  }))
}
export async function validateVectorInput(name:string,input:Uint8Array):Promise<VectorInput>{
  if(typeof name!=='string'||name.length<1||name.length>256||/[\x00-\x1f\x7f/\\]/.test(name)||!(input instanceof Uint8Array)||input.byteLength<1||input.byteLength>VECTOR_MAX_BYTES)refuse()
  const bytes=Buffer.from(input),ext=path.extname(name).toLowerCase().slice(1)
  if(!vectorInputExtensions.includes(ext))refuse()
  let format:VectorInputFormat;const embeddedRasters:Buffer[]=[]
  if(ext==='graphite'||ext==='gdd'){
    format='native'
    if(bytes.subarray(0,4).toString('hex')==='504b0304')await nativeZip(bytes)
    else{const doc=JSON.parse(text(bytes));if(ext!=='graphite'||!doc||typeof doc!=='object'||Array.isArray(doc)||!doc.network_interface||typeof doc.network_interface!=='object')refuse()}
  }else if(ext==='svg'){format='svg';validateSvg(bytes,embeddedRasters)}
  else{format=(ext==='jpeg'?'jpg':ext) as 'png'|'jpg'|'webp';raster(format,bytes)}
  return {format,name,mime:{native:'application/vnd.graphite.document',svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',webp:'image/webp'}[format],bytes,...(embeddedRasters.length?{embeddedRasters}:{})}
}
export async function readSelectedVectorInput(file:string,{homes,platform}:{homes:readonly string[];platform:NodeJS.Platform}):Promise<VectorInput>{
  if(typeof file!=='string'||!path.isAbsolute(file)||path.normalize(file)!==file||await realpath(file)!==file)refuse()
  if(sensitiveFileLocation(file,homes,platform)||homes.some(home=>['keys-vault','.openclaw'].some(dir=>within(file,path.join(home,dir),platform))))refuse()
  const st=await lstat(file);if(!st.isFile()||st.isSymbolicLink()||st.size<1||st.size>VECTOR_MAX_BYTES)refuse()
  const fd=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  const stamp=(s:typeof st)=>[s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':')
  try{
    if(stamp(await fd.stat())!==stamp(st))refuse()
    const bytes=Buffer.alloc(st.size+1);let count=0
    while(count<bytes.length){const read=await fd.read(bytes,count,bytes.length-count,count);if(!read.bytesRead)break;count+=read.bytesRead}
    if(count!==st.size||stamp(await fd.stat())!==stamp(st)||stamp(await lstat(file))!==stamp(st)||await realpath(file)!==file)refuse()
    // Await validation before the async FD-close finally, so rejection is never temporarily unhandled.
    return await validateVectorInput(path.basename(file),bytes.subarray(0,count))
  }finally{await fd.close()}
}
