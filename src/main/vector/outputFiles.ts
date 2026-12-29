/** Validation for the pinned engine's export formats, never a generic write or read endpoint. */
import {VECTOR_EXPORT_FORMATS,VECTOR_MAX_BYTES,type VectorOutputFormat} from '../../shared/vectorEditor.ts'
import {validateVectorInput} from './inputFiles.ts'

export const outputExtension=(format:VectorOutputFormat)=>format==='native'?'graphite':format
// Suffix and extension are independently host-owned. User text can describe, never select a path.
export function safeOutputStem(label:string){
  const clean=label.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Cs}.<>:"/\\|?*]+/gu,'-')
  return Array.from(clean.replace(/^[ .-]+|[ .-]+$/g,'')).slice(0,46).join('').trim()||'Vector'
}
const refuse=():never=>{throw Error('invalid vector output')}
const size=(w:number,h:number)=>{
  if(w<1||h<1||w>8192||h>8192||w*h>16_777_216)return refuse()
}
function pngFrames(bytes:Buffer){
  let at=8,hasPixels=false
  while(at+12<=bytes.length){
    const length=bytes.readUInt32BE(at),type=bytes.toString('ascii',at+4,at+8)
    if(length+12>bytes.length-at)return refuse()
    at+=length+12
    if(type==='IDAT'&&length>0)hasPixels=true
    if(type==='IEND'){
      if(!hasPixels||length!==0||at!==bytes.length)return refuse()
      return
    }
  }
  return refuse()
}
function webpFrames(bytes:Buffer){
  let at=12,hasPixels=false
  while(at+8<=bytes.length){
    const type=bytes.toString('ascii',at,at+4),length=bytes.readUInt32LE(at+4)
    at+=8+length+(length%2)
    if(at>bytes.length||type==='ANIM'||type==='ANMF')return refuse()
    if((type==='VP8 '&&length>=10)||(type==='VP8L'&&length>=6))hasPixels=true
  }
  if(!hasPixels||at!==bytes.length)return refuse()
}
export async function validateVectorOutput(format:VectorOutputFormat,bytes:Buffer){
  if(bytes.length<1||bytes.length>VECTOR_MAX_BYTES)return refuse()
  if(format==='native'||format==='svg'||format==='png'||format==='jpg'||format==='webp'){
    await validateVectorInput('output.'+outputExtension(format),bytes)
    if(format==='png'){size(bytes.readUInt32BE(16),bytes.readUInt32BE(20));pngFrames(bytes)}
    if(format==='jpg'&&(bytes.readUInt16BE(bytes.length-2)!==0xffd9||bytes.indexOf(Buffer.from([0xff,0xda]),2)<0))return refuse()
    if(format==='webp')webpFrames(bytes)
    return
  }
  if(!VECTOR_EXPORT_FORMATS.some(item=>item===format))return refuse()
  if(format==='bmp'){
    if(bytes.length<54||bytes.toString('ascii',0,2)!=='BM'||bytes.readUInt32LE(2)!==bytes.length||bytes.readUInt32LE(14)<40)return refuse()
    const start=bytes.readUInt32LE(10),w=bytes.readInt32LE(18),h=Math.abs(bytes.readInt32LE(22)),depth=bytes.readUInt16LE(28)
    size(w,h)
    if(bytes.readUInt16LE(26)!==1||![24,32].includes(depth)||start<14+bytes.readUInt32LE(14)||start+Math.ceil(w*depth/32)*4*h>bytes.length)return refuse()
    return
  }
  if(format==='tiff'){
    const order=bytes.toString('latin1',0,4)
    if(bytes.length<14||(order!=='II*\x00'&&order!=='MM\x00*'))return refuse()
    const little=order.startsWith('II'),read16=(n:number)=>little?bytes.readUInt16LE(n):bytes.readUInt16BE(n),read32=(n:number)=>little?bytes.readUInt32LE(n):bytes.readUInt32BE(n)
    const offset=read32(4)
    if(offset<8||offset+6>bytes.length)return refuse()
    const count=read16(offset)
    if(count>256||offset+6+count*12>bytes.length)return refuse()
    const dims=[0,0]
    for(let i=0;i<count;i++){
      const at=offset+2+i*12,tag=read16(at)
      if(tag!==256&&tag!==257)continue
      const kind=read16(at+2)
      if(read32(at+4)!==1||![3,4].includes(kind)||dims[tag-256])return refuse()
      dims[tag-256]=kind===3?read16(at+8):read32(at+8)
    }
    size(dims[0],dims[1]);return
  }
  if(format==='tga'){
    if(bytes.length<18||bytes[1]!==0||![2,10].includes(bytes[2])||![24,32].includes(bytes[16]))return refuse()
    const w=bytes.readUInt16LE(12),h=bytes.readUInt16LE(14),pixel=bytes[16]/8
    size(w,h)
    let at=18+bytes[0],remaining=w*h
    if(bytes[2]===2){if(at+remaining*pixel>bytes.length)return refuse();return}
    while(remaining>0){
      if(at>=bytes.length)return refuse()
      const packet=bytes[at++],count=(packet&127)+1
      if(count>remaining)return refuse()
      remaining-=count;at+=(packet&128?1:count)*pixel
      if(at>bytes.length)return refuse()
    }
    return
  }
  // The pinned ICO encoder writes a single PNG image in the icon directory.
  if(format==='ico'){
    if(bytes.length<22||bytes.subarray(0,6).toString('hex')!=='000001000100')return refuse()
    const n=bytes.readUInt32LE(14),at=bytes.readUInt32LE(18)
    if(at<22||n<33||at+n>bytes.length)return refuse()
    const png=bytes.subarray(at,at+n)
    await validateVectorInput('icon.png',png)
    pngFrames(png)
    if(png.readUInt32BE(16)!==(bytes[6]||256)||png.readUInt32BE(20)!==(bytes[7]||256))return refuse()
    return
  }
  return refuse()
}
