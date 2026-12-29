import { spawn } from 'node:child_process'
import path from 'node:path'
const fail=():never=>{throw Error('Code worker unavailable')}
const brief=(s:unknown):s is string=>typeof s==='string' && !!s.trim() && s===s.trim() &&
  s.length<=400 && s.split('\n').length<=3 && !/[\0-\x08\x0b-\x1f\x7f]/.test(s)
const literal=(s:string)=>'(literal '+JSON.stringify(s)+')'
// Read data only from the fixed runtime, trusted program and approved files. No access to Git's
// shared metadata, unrelated project data, sockets, other processes or arbitrary executables.
// file-write-data on existing approved files is narrower than write access to the whole tree.
function localProfile(node:string,runner:string,read:readonly string[],write:readonly string[]){
  return [
    '(version 1)(allow default)(deny network*)(deny process-fork)(deny process-exec*)(allow process-exec* '+literal(node)+')',
    '(deny mach-lookup)(deny appleevent-send)(deny process-info*)(deny signal)',
    '(deny file-read-data)(deny file-write*)',
    // macOS dyld opens / and Cryptex grafts while bootstrapping the signed runtime.
    '(import "dyld-support.sb")',
    '(allow file-read-data (literal "/") (subpath "/System/Volumes/Preboot/Cryptexes/OS") (subpath "/System/Library") (subpath "/usr/lib") (subpath "/usr/share") (literal "/dev/urandom") (literal "/dev/random") (literal "/dev/null")',
    ' (regex #"^/(opt/homebrew|usr/local)/Cellar/[^/]+/[^/]+/lib/[^/]+[.]dylib$")',
    ' '+[node,runner,...read].map(literal).join(' ')+')',
    ...(write.length?['(allow file-write-data '+write.map(literal).join(' ')+')']:[])
  ].join('\n')
}
export async function runCodeSandboxChild(node:string,script:string,cwd:string,read:readonly string[],write:readonly string[],input:string,signal:AbortSignal,onSpawn:(pid:number)=>void){
  if(signal.aborted)return fail()
  const profile=localProfile(node,script,[cwd,...read],write)
  const child=spawn('/usr/bin/sandbox-exec',['-p',profile,node,script],{cwd,env:{
    OPENSSL_CONF:'/dev/null',HOME:path.dirname(script),TMPDIR:path.dirname(script),PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'
  },stdio:['pipe','pipe','pipe'],shell:false})
  let output=Buffer.alloc(0),failed=false
  const stop=()=>{failed=true;if(child.exitCode===null && child.signalCode===null)child.kill('SIGKILL')}
  const timer=setTimeout(stop,15_000);timer.unref()
  try{
    const exit=new Promise<number|null>(resolve=>{
      child.on('error',()=>{failed=true});child.once('close',resolve)
      child.stdout.on('data',(buf:Buffer)=>{if(!failed){if(output.length+buf.length>4096)stop();else output=Buffer.concat([output,buf])}})
      child.stderr.resume() // Do not publish arbitrary program output, paths or secrets.
      child.stdin.on('error',()=>{failed=true})
      child.once('spawn',()=>{try{if(!child.pid)stop();else onSpawn(child.pid)}catch{stop()}})
    })
    signal.addEventListener('abort',stop,{once:true})
    if(signal.aborted)stop();else child.stdin.end(input)
    if(await exit!==0||failed||signal.aborted)return fail()
    const v:unknown=JSON.parse(output.toString('utf8'))
    if(!v||typeof v!=='object'||Object.keys(v).length!==2||!('costUsd' in v)||v.costUsd!==0||!('text' in v)||!brief(v.text))return fail()
    return {text:v.text,costUsd:0 as const}
  }finally{clearTimeout(timer);signal.removeEventListener('abort',stop)}
}
