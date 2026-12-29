// Development verification only. No executable replacement, PATH fallback, or credentials.
// host.ts supplies actual Electron paths; a WeakMap avoids expanding the public HostPaths contract.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type {HostPaths} from '../../../shared/agentChat.ts'
const verified = new WeakMap<HostPaths,string>()
export const verifiedOmpExecutable = (host:HostPaths):string|undefined => verified.get(host)
export function verifyOwnedExecutable(host:HostPaths,env:NodeJS.ProcessEnv=process.env):HostPaths {
 // A packaged build ignores these variables entirely (same as applyOwnedVerificationHome): hostPaths() runs on every
 // OMP launch, so failing closed here would turn a stray inherited variable into a broken released app.
 if(host.isPackaged||(!env.EAS_VERIFY_OWNED_ROOT&&!env.EAS_VERIFY_OMP_EXECUTABLE))return host
 verified.delete(host)
 const deny=():never=>{throw Error('Invalid owned verification executable configuration; refusing real OMP fallback')}
 try {
  if(host.isPackaged||env.EAS_VERIFY!=='1'||!env.EAS_VERIFY_OWNED_ROOT||!env.EAS_VERIFY_OMP_EXECUTABLE||!env.HOME)deny()
  const root=fs.realpathSync(env.EAS_VERIFY_OWNED_ROOT!),tmp=fs.realpathSync(os.tmpdir())
  if(path.dirname(root)!==tmp||!path.basename(root).startsWith('eas-team-stage2-'))deny()
  const canonical=(value:string):string=>{
   const full=path.resolve(value),real=fs.realpathSync(full)
   // Root is already canonical (macOS /var -> /private/var); all descendants must be too.
   if(full!==real||!real.startsWith(root+path.sep)||fs.lstatSync(full).isSymbolicLink())deny()
   return real
  }
  const home=canonical(host.home),profile=canonical(host.userData),executable=canonical(env.EAS_VERIFY_OMP_EXECUTABLE!)
  if(canonical(env.HOME!)!==home||home===profile||!fs.statSync(home).isDirectory()||!fs.statSync(profile).isDirectory())deny()
  const marker=canonical(path.join(root,'owner.json')),stat=fs.statSync(marker)
  if(!stat.isFile()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))deny()
  const owner=JSON.parse(fs.readFileSync(marker,'utf8'))
  if(owner.version!==1||owner.root!==root||!Number.isSafeInteger(owner.ownerPid)||owner.ownerPid<=1||owner.ownerPid!==process.ppid)deny()
  const appPath=path.resolve(host.appPath)
  if(owner.appPath!==appPath||fs.realpathSync(appPath)!==appPath||fs.lstatSync(appPath).isSymbolicLink()||!fs.statSync(appPath).isDirectory())deny()
  process.kill(owner.ownerPid,0)
  if(!Array.isArray(owner.instances)||!owner.instances.some((i:Record<string,unknown>)=>i.home===home&&i.profile===profile&&i.executable===executable))deny()
  const file=fs.statSync(executable)
  if(!file.isFile()||(file.mode&0o111)===0||(process.getuid&&file.uid!==process.getuid()))deny()
  verified.set(host,executable)
  return host
 }catch {return deny()}
}
