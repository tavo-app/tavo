// Internal process primitive. An owned lease provides an authenticated executable, one native
// worktree/snapshot pathname and its job-specific local Messages service. No caller-supplied
// argv, environment, user profile, externally reachable address or model credentials.
import {spawn} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {RELAY_CLAUDE_TEXT} from './relayArtifacts.ts'
import {resolveProbeBinary} from './relayClaudePreflightProbe.ts'
import {boundRelayClaudeAddress,exactRelayClaudeModel,relayClaudeSystem} from './relayClaudeChannel.ts'
const fail=():never=>{throw Error('Restricted Claude process unavailable')}
const known=new WeakSet<object>()
export interface RelayClaudeBinary{readonly path:string;readonly stamp:string;current():boolean}
export function pinRelayClaudeBinary(o:{userData:string;managed:readonly string[];searchPath:string;bootTag:(bin:string)=>string|undefined}):RelayClaudeBinary|null{
 const {userData,searchPath,bootTag}=o,managed=[...o.managed],lookup=()=>resolveProbeBinary(userData,managed,searchPath,bootTag)
 const p=lookup();if(!p)return null
 const pin=Object.freeze({path:p.bin,stamp:createHash('sha256').update(p.bin+'\0'+p.tag).digest('hex'),current(){
   const now=lookup();return now?.bin===p.bin&&now.tag===p.tag
 }})
 known.add(pin);return pin
}
export const authenticRelayClaudeBinary=(p:RelayClaudeBinary)=>!!p&&known.has(p)&&p.current()
export async function runRestrictedClaudeProcess(o:{binary:RelayClaudeBinary;model:string;effort:string|null;home:string;cwd:string;readFile:string;
 channel:object;prompt:string;signal:AbortSignal;spawned?(pid:number):void}){
 const {binary,model,effort,home,cwd,readFile,signal}=o,uid=process.getuid?.()
 const {port,token}=boundRelayClaudeAddress(o.channel,{file:path.relative(cwd,readFile),model,prompt:o.prompt,signal})
 const canonical=(p:string)=>path.isAbsolute(p)&&fs.realpathSync(p)===p&&!/[\0-\x1f\x7f]/.test(p)
 if(process.platform!=='darwin'||uid===undefined||signal.aborted||!authenticRelayClaudeBinary(binary)||!exactRelayClaudeModel(model)||
   (effort!==null&&!['low','medium','high','max'].includes(effort))||!Number.isInteger(port)||port<1||port>65535||!/^[a-f0-9]{64}$/.test(token)||
   ![home,cwd,readFile].every(canonical)||path.basename(home)!=='runtime-home'||cwd!==path.join(path.dirname(home),'review')||!readFile.startsWith(cwd+'/')||!fs.statSync(cwd).isDirectory())return fail()
 const privateDir=path.join(home,'claude-'+uid),temp=fs.lstatSync(privateDir),hs=fs.lstatSync(home),st=fs.lstatSync(readFile)
 if(!canonical(privateDir)||![hs,temp].every(d=>d.isDirectory()&&d.uid===uid&&(d.mode&0o077)===0)||
   !st.isFile()||st.nlink!==1||st.size<1||st.size>RELAY_CLAUDE_TEXT.bytes)return fail()
 const lit=(p:string)=>'(literal '+JSON.stringify(p)+')'
 // Permit *traversing* the exact ancestors, not stat-ing guessed user files or listing the
 // real project, CLI profile, home or any sibling. The child sees one host-produced directory.
 const ancestors=new Set<string>(['/dev','/usr','/System','/private','/private/var','/private/var/db'])
 for(const leaf of [binary.path,readFile,home])for(let p=path.dirname(leaf);p!=='/';p=path.dirname(p))ancestors.add(p)
 // No filesystem writes in either worker, including HOME, no forks/other processes/Keychain/Unix
 // sockets. ICU's system timezone database and own process info are needed by Bun, not user data.
 const profile=['(version 1)(allow default)(deny network*)(allow network-outbound (remote tcp4 "localhost:'+port+'"))',
  '(deny file-write*)(deny file-read*)(deny file-map-executable)(deny process-fork)(deny process-exec*)(allow process-exec* '+lit(binary.path)+')',
  '(deny mach-lookup)(deny appleevent-send)(deny signal)(deny process-info*)(allow process-info* (target self))',
  '(import "dyld-support.sb")',
  '(allow file-read-metadata '+[...ancestors].map(lit).join(' ')+')',
  '(allow file-map-executable (subpath "/System/Library") (subpath "/System/Volumes/Preboot/Cryptexes/OS") (subpath "/usr/lib") '+lit(binary.path)+')',
  '(allow file-read* (literal "/") (subpath "/System/Library") (subpath "/System/Volumes/Preboot/Cryptexes/OS") (subpath "/usr/lib") (subpath "/usr/share") (subpath "/private/var/db/timezone")',
  ' (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom") '+[binary.path,readFile,privateDir,home,cwd].map(lit).join(' ')+')'].join('\n')
 const child=spawn('/usr/bin/sandbox-exec',['-p',profile,binary.path,'--bare','--print','--output-format','json','--restricted','--safe-mode',
  '--strict-mcp-config','--no-session-persistence','--no-chrome','--tools','Read','--allowedTools','Read','--permission-prompts','none',
  '--model',model,...(effort?['--effort',effort]:[]),'--system-prompt',relayClaudeSystem],{cwd,env:{
   HOME:home,CFFIXED_USER_HOME:home,CLAUDE_CONFIG_DIR:home,TMPDIR:home,CLAUDE_CODE_TMPDIR:home,BUN_TMPDIR:home,PATH:'/usr/bin:/bin',LC_ALL:'C',
   CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',DISABLE_AUTOUPDATER:'1',DISABLE_TELEMETRY:'1',DISABLE_ERROR_REPORTING:'1',
   CLAUDE_CODE_MAX_RETRIES:'0',CLAUDE_CODE_NONSTREAMING_TIMEOUT_RETRIES:'0',CLAUDE_CODE_MAX_OUTPUT_TOKENS:'2048',
   ANTHROPIC_API_KEY:token,ANTHROPIC_BASE_URL:'http://127.0.0.1:'+port
 },stdio:['pipe','pipe','pipe'],shell:false})
 let bad=false,size=0;const chunks:Buffer[]=[]
 const stop=()=>{bad=true;if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')}
 const timer=setTimeout(stop,90_000);timer.unref()
 try{
  const closed=new Promise<number|null>(ok=>{child.on('error',()=>{bad=true});child.once('close',ok)
   child.stdout.on('data',(b:Buffer)=>{if((size+=b.length)>32*1024)stop();else if(!bad)chunks.push(b)})
   child.stderr.resume();child.stdin.on('error',stop);child.once('spawn',()=>{try{if(!child.pid||signal.aborted)stop();else o.spawned?.(child.pid)}catch{stop()}})
  })
  signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();else child.stdin.end(o.prompt)
  if(await closed!==0||bad||signal.aborted)return fail()
  const j=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if(j?.type!=='result'||j?.subtype!=='success'||j.is_error!==false||j.num_turns!==2||typeof j.result!=='string'||
    !Array.isArray(j.permission_denials)||j.permission_denials.length||!j.usage||
    ![j.usage.input_tokens,j.usage.output_tokens].every(n=>Number.isSafeInteger(n)&&n>=0))return fail()
  return j.result as string
 }finally{clearTimeout(timer);signal.removeEventListener('abort',stop)}
}
