import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
// Fixed host-private location; no body, path, prompt or model identifiers enter the journal.
export function noteRoleDelivery(dir:string,session:string,root:string,role:string,relative:string,sequence:number):boolean{
 const file=path.join(dir,'role-delivery-receipts.json'),tmp=path.join(dir,'.role-receipt-'+randomUUID()+'.tmp')
 let own=false
 try{
  let prior:unknown[]=[]
  try{const st=fs.lstatSync(file);if(!st.isFile()||st.size>128*1024)return false
   const data:unknown=JSON.parse(fs.readFileSync(file,'utf8'));if(!Array.isArray(data))return false;prior=data.slice(-127)
  }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
  const entry={at:Date.now(),action:'report.saved',actor:'desktop-user',writer:'eas-term',role,sequence,session:hash(session),target:hash(root+'\0'+relative)}
  const fd=fs.openSync(tmp,'wx',0o600);own=true
  try{fs.writeFileSync(fd,JSON.stringify([...prior,entry]));fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
  fs.renameSync(tmp,file);own=false;return true
 }catch{return false}finally{if(own)try{fs.unlinkSync(tmp)}catch{/* Only our temporary receipt file. */}}
}
