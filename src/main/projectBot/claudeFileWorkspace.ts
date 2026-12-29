// A genuine detached Git worktree containing exactly one synthetic template. No checkout of
// the user's project; the worker cannot specify Git argv, paths, hooks, commands or filenames.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {randomUUID} from 'node:crypto'
import {inspectRelayCodeBase,createRelayCodeTree,systemRelayGit} from './relayCodeTree.ts'
import {fail} from './ownedFiles.ts'
const run=promisify(execFile),filename='delivery.json'
export async function writeOneDelivery(source:Buffer,signal:AbortSignal,live:()=>boolean):Promise<Buffer>{
 if(process.platform!=='darwin'||signal.aborted||!live())return fail('binding-conflict')
 const binary=systemRelayGit()
 const owned=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'et-claude-delivery-'))),start=fs.statSync(owned,{bigint:true})
 const root=path.join(owned,'empty-project'),template=JSON.stringify({pending:randomUUID()})
 const verify=()=>{const s=fs.lstatSync(owned,{bigint:true});return s.isDirectory()&&s.dev===start.dev&&s.ino===start.ino&&fs.realpathSync.native(owned)===owned}
 try{
   fs.mkdirSync(root,{mode:0o700});const env={HOME:owned,PATH:'/usr/bin:/bin',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_ALLOW_PROTOCOL:'',GIT_TERMINAL_PROMPT:'0',LC_ALL:'C'}
   const git=async(...args:string[])=>{if(signal.aborted||!live()||!verify())return fail('binding-conflict');await run(binary,['-c','core.hooksPath=/dev/null','-c','user.name=Project Bot','-c','user.email=project-bot@localhost','-c','commit.gpgSign=false',...args],{cwd:root,env,signal,timeout:10000,maxBuffer:8192})}
   await git('init','--template=','-q','-b','main');fs.writeFileSync(path.join(root,filename),template,{flag:'wx',mode:0o600});await git('add','--',filename);await git('commit','-qm','private delivery template')
   const tree=await createRelayCodeTree(await inspectRelayCodeBase({git:binary,projectRoot:root,files:[filename]}),{live:()=>!signal.aborted&&verify()&&live()})
   if(!await tree.claimBuilderStart())return fail('binding-conflict')
   await tree.applyTextReplacement({before:template,after:source.toString('utf8')},signal)
   const cap=await tree.capture();if(cap.length!==1||cap[0].name!==filename||!source.equals(cap[0].bytes)||!live()||signal.aborted)return fail('damaged')
   return Buffer.from(cap[0].bytes)
 }finally{if(verify())fs.rmSync(owned,{recursive:true,force:true})}
}
