// Separate from general login status: never run in a project, execute a shell shim, fetch
// provider data or write diagnostics. The OS can refuse access; do not retry outside it.
import fs from 'node:fs'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {resolveCapabilityCli} from '../../../mcp/cli-entry.mjs'
import {ACCOUNT_ID_RE,DEFAULT_ACCOUNT_ID} from '../../shared/accounts.ts'
import {CLAUDE_AUTH_STATUS_ARGS} from '../cliAuth/parse.ts'
import {observeClaudeStatus, type ClaudeObservation} from './relayClaudePreflight.ts'

const cleanPath=(p:string)=>typeof p==='string'&&p.length<4096&&path.isAbsolute(p)&&path.resolve(p)===p&&!/[\x00-\x1f\x7f]/.test(p)
const identity=(s:fs.BigIntStats)=>[s.dev,s.ino,s.size,s.ctimeNs,s.mtimeNs].join(':')
function machO(fd:number){
  const magic=Buffer.alloc(4)
  return fs.readSync(fd,magic,0,4,0)===4&&['cffaedfe','feedfacf','cafebabe','bebafeca','cafebabf','bfbafeca'].includes(magic.toString('hex'))
}
export function resolveProbeBinary(userData:string,managed:readonly string[],searchPath:string,bootTag:(bin:string)=>string|undefined){
  if(process.platform!=='darwin'||!searchPath||!searchPath.split(':').every(cleanPath))return null
  try{
    // Use the same host PATH ordering as the CLI integration. Never skip an unexpected first
    // executable in order to "prove" a different one works. Only manager.boot-validated
    // native packages are supported here, not user shell scripts, npm shims or alternate CLIs.
    const bin=resolveCapabilityCli('claude',{PATH:searchPath}),dir=path.dirname(bin)
    const root=path.join(fs.realpathSync(userData),'cli-versions','claude'),rel=path.relative(root,bin)
    if(!cleanPath(bin)||fs.realpathSync(bin)!==bin||!managed.includes(dir)||
       !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?\/package\/claude$/.test(rel))return null
    for(let p=dir;p!==path.dirname(root);p=path.dirname(p)){
      const s=fs.lstatSync(p)
      if(!s.isDirectory()||(s.uid!==0&&s.uid!==process.getuid?.())||(s.mode&0o022)!==0)return null
    }
    const fd=fs.openSync(bin,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
    try{
      const s=fs.fstatSync(fd,{bigint:true})
      if(!s.isFile()||(s.uid!==0n&&s.uid!==BigInt(process.getuid?.()??-1))||(s.mode&0o022n)!==0n||!machO(fd)||identity(fs.lstatSync(bin,{bigint:true}))!==identity(s))return null
      const tag=identity(s)
      return bootTag(bin)===tag?{bin,tag}:null
    }finally{fs.closeSync(fd)}
  }catch{return null}
}

// Metadata lookup is unrestricted so dyld/Bun can resolve files, but only these exact
// user files can be opened. No recursive HOME/profile access, transcripts, credential
// stores/Keychain, user helpers or project settings. Reject aliases rather than follow them.
export function profileStatusFiles(home:string,dir:string,accountId:string=DEFAULT_ACCOUNT_ID):readonly string[]|null{
  if(!cleanPath(home)||!cleanPath(dir)||home.split('/').filter(Boolean).length<2)return null
  const named=accountId!==DEFAULT_ACCOUNT_ID
  if(named&&(!ACCOUNT_ID_RE.test(accountId)||typeof accountId!=='string'))return null
  const expected=named?path.join(home,'.eas','accounts','claude',accountId):path.join(home,'.claude')
  if(dir!==expected)return null
  try{
    if(fs.realpathSync(home)!==home||!fs.lstatSync(home).isDirectory())return null
    const cfg=fs.lstatSync(dir,{throwIfNoEntry:false})
    if(cfg&&(!cfg.isDirectory()||fs.realpathSync(dir)!==dir))return null
    if(named){
      // Application account directories must already exist; never traverse an alias,
      // accept a user-supplied root, or acquire the default account's metadata.
      for(let p=dir;p!==home;p=path.dirname(p)){
        const st=fs.lstatSync(p)
        if(!st.isDirectory()||st.uid!==process.getuid?.()||(st.mode&0o022)!==0)return null
      }
    }
    const files=[...(named?[]:[path.join(home,'.claude.json')]),...['.claude.json','settings.json','settings.local.json'].map(n=>path.join(dir,n))]
    for(const p of files){
      const st=fs.lstatSync(p,{throwIfNoEntry:false})
      if(st&&(!st.isFile()||st.nlink!==1||(st.uid!==0&&st.uid!==process.getuid?.())||(named&&(st.mode&0o022)!==0)))return null
    }
    return files
  }catch{return null}
}
export function probeClaudeLocalStatus(bin:string,env:{HOME:string;CLAUDE_CONFIG_DIR:string},signal?:AbortSignal,accountId:string=DEFAULT_ACCOUNT_ID):Promise<ClaudeObservation|null>{
  if(signal?.aborted||process.platform!=='darwin'||![bin,env.HOME,env.CLAUDE_CONFIG_DIR].every(cleanPath))return Promise.resolve(null)
  const files=profileStatusFiles(env.HOME,env.CLAUDE_CONFIG_DIR,accountId);if(!files)return Promise.resolve(null)
  const lit=(p:string)=>'(literal '+JSON.stringify(p)+')'
  const profile=['(version 1)(allow default)(deny network*)(deny file-write*)(deny process-fork)(deny process-exec*)',
    '(allow process-exec* '+lit(bin)+')(deny mach-lookup)(deny appleevent-send)(deny signal)(deny file-read-data)',
    '(import "dyld-support.sb")',
    '(allow file-read-data (literal "/") (subpath "/System/Library") (subpath "/System/Volumes/Preboot/Cryptexes/OS") (subpath "/usr/lib") (subpath "/usr/share") (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom")',
    ' '+lit(bin)+' '+files.map(lit).join(' ')+')'].join('\n')
  return new Promise(resolve=>{
    const child=spawn('/usr/bin/sandbox-exec',['-p',profile,bin,...CLAUDE_AUTH_STATUS_ARGS],{cwd:'/',shell:false,env:{
      ...env,PATH:'/usr/bin:/bin',LC_ALL:'C',TMPDIR:'/var/empty',DISABLE_AUTOUPDATER:'1',DISABLE_TELEMETRY:'1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',DISABLE_ERROR_REPORTING:'1'
    },stdio:['ignore','pipe','ignore']})
    let rejected=false,total=0
    const chunks:Buffer[]=[]
    const stop=()=>{rejected=true;if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')}
    const timer=setTimeout(stop,5_000);timer.unref()
    child.once('error',()=>{rejected=true})
    child.stdout.on('data',(b:Buffer)=>{if(rejected)return;if((total+=b.length)>16*1024){stop();return}chunks.push(b)})
    child.once('close',(code,sig)=>{
      clearTimeout(timer);signal?.removeEventListener('abort',stop)
      const report=!rejected&&!sig&&(code===0||code===1)?observeClaudeStatus(Buffer.concat(chunks).toString('utf8')):null
      resolve(code===0||report?.account==='signed-out'?report:null)
    })
    signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)stop()
  })
}
