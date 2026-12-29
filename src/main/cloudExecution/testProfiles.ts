/** Private app-owned approvals, not executable project configuration. An endpoint/revision
 * change requires re-approval. Never learn the file list or command from the node. */
import fs from 'node:fs'
import path from 'node:path'
import { CloudError, exportableFile, type CloudNode } from '../../shared/cloudExecution.ts'
import type { CloudTestProfile } from './testScope.ts'
export function manualTestProfiles(dir:string,n:CloudNode):CloudTestProfile[]{
 const file=path.join(dir,'cloud-test-profiles.json')
 let fd:number
 try{fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0))}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return [];throw new CloudError('configuration')}
 try{
  const s=fs.fstatSync(fd)
  if(!s.isFile()||s.size>256*1024||process.platform!=='win32'&&(s.uid!==process.getuid?.()||!!(s.mode&0o077)))throw Error()
  const v:unknown=JSON.parse(fs.readFileSync(fd,'utf8'))
  if(!Array.isArray(v)||v.length>128)throw Error()
  const found:CloudTestProfile[]=[]
  for(const item of v){
   if(item?.project!==n.project||item.nodeId!==n.id||item.nodeRevision!==n.revision)continue
   const p=item.profile as CloudTestProfile
   if(!p||typeof p.id!=='string'||!/^[a-z][a-z0-9-]{0,63}$/.test(p.id)||!Number.isSafeInteger(p.version)||p.version<1||p.version>=2**31||!/^v\d+\.\d+\.\d+$/.test(p.nodeVersion)||
     !Array.isArray(p.files)||p.files.length<1||p.files.length>128||new Set(p.files).size!==p.files.length||
     !p.files.every(f=>exportableFile(f)&&/^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(f))||!p.files.includes(p.entry)||!p.files.includes(p.lockFile)||p.entry===p.lockFile||
     !/\.(js|cjs|mjs|ts)$/.test(p.entry)||found.some(x=>x.id===p.id))throw Error()
   found.push({id:p.id,version:p.version,nodeVersion:p.nodeVersion,files:[...p.files],entry:p.entry,lockFile:p.lockFile})
  }
  return found
 }catch{throw new CloudError('configuration')}finally{fs.closeSync(fd)}
}
