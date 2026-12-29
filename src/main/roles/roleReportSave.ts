import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
export type ReportSnapshot={root:string;role:string;text:string;sequence:number}
type Guard=(p:string)=>{ok:true;path:string}|{ok:false;error?:string}
import type {ReportSaveResult} from '../../shared/roleAccessSummary.ts'
const namePattern=/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,79}$/u
export function reportBasename(v:unknown):string|null{
 if(typeof v!=='string')return null
 const s=v.replace(/\.md$/i,'');return namePattern.test(s)&&s.trim()===s&&!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)?s+'.md':null
}
export async function saveRoleReport(o:{name:unknown;read:()=>ReportSnapshot|null;confirm:(relative:string,snap:ReportSnapshot)=>Promise<boolean>;guardPath:Guard;guardDir:Guard}):Promise<ReportSaveResult>{
 const file=reportBasename(o.name);if(!file)return {status:'invalid'}
 const first=o.read();if(!first||!['scout','inspector'].includes(first.role)||!first.text.trim()||Buffer.byteLength(first.text)>1024*1024)return {status:'unavailable'}
 const rel='docs/reports/'+file
 if(!await o.confirm(rel,first))return {status:'cancelled'}
 const snap=o.read();if(!snap||snap.root!==first.root||snap.role!==first.role||snap.sequence!==first.sequence||snap.text!==first.text)return {status:'unavailable'}
 let fd:number|undefined, staging:string|undefined, opened:fs.Stats|undefined
 const sameFile=(a:fs.Stats,b:fs.Stats)=>a.isFile()&&b.isFile()&&a.dev===b.dev&&a.ino===b.ino
 try{
  const base=o.guardDir(first.root);if(!base.ok)return {status:'unavailable'}
  const root=fs.realpathSync(base.path);let dir=root
  for(const seg of ['docs','reports']){
   dir=path.join(dir,seg);const g=o.guardDir(dir);if(!g.ok||g.path!==dir)return {status:'invalid'}
   try{fs.mkdirSync(dir,{mode:0o700})}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e}
   if(!fs.lstatSync(dir).isDirectory()||fs.realpathSync(dir)!==dir)return {status:'invalid'}
  }
  const dest=path.join(dir,file),g=o.guardPath(dest);if(!g.ok||g.path!==dest)return {status:'invalid'}
  // Publish only complete data; an exclusive hard link never clobbers an existing destination.
  const parent=fs.statSync(dir),tmp=path.join(dir,'.eas-report-'+randomUUID()+'.tmp'),tg=o.guardPath(tmp)
  if(!tg.ok||tg.path!==tmp)return {status:'invalid'}
  fd=fs.openSync(tmp,fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY|(fs.constants.O_NOFOLLOW||0),0o600)
  staging=tmp;opened=fs.fstatSync(fd)
  if(fs.realpathSync(tmp)!==tmp||!sameFile(opened,fs.lstatSync(tmp)))return {status:'invalid'}
  fs.writeFileSync(fd,first.text,'utf8');fs.fsyncSync(fd)
  const now=fs.lstatSync(dir),final=o.guardPath(dest)
  if(!now.isDirectory()||now.dev!==parent.dev||now.ino!==parent.ino||fs.realpathSync(dir)!==dir||!final.ok||final.path!==dest||!sameFile(opened,fs.lstatSync(tmp)))return {status:'invalid'}
  fs.linkSync(tmp,dest);return {status:'saved',relative:rel}
 }catch(e){return {status:(e as NodeJS.ErrnoException).code==='EEXIST'?'exists':'failed'}}
 finally{
  if(staging&&opened)try{if(fs.realpathSync(staging)===staging&&sameFile(opened,fs.lstatSync(staging)))fs.unlinkSync(staging)}catch{/* Never unlink a replaced name. */}
  if(fd!==undefined)try{fs.closeSync(fd)}catch{/* Publication status was determined above. */}
 }
}
