// Entry point for a user-owned interactive terminal and for Claude Code command hooks only.
// It never calls a model API. The first-party executable owns its login and all provider traffic.
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync,spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline/promises'
import {manifest,viewWhenStable,transitionWhenStable,onHookWhenStable,cliArgs,launchEnv,fromSubscription,hookSettings,quote} from './native-subscription-batch.mjs'
const self=fileURLToPath(import.meta.url)
const check=(condition)=>{if(!condition)throw Error('Unavailable')}
export async function hook(dir){
 let raw=Buffer.alloc(0)
 for await(const b of process.stdin){check(raw.length+b.length<=1024*1024);raw=Buffer.concat([raw,b])}
 const e=JSON.parse(raw.toString('utf8'))
 // Keep an attempted handoff pending locally, without a polling model call. The app still has
 // to accept the exact bytes. If the user needs longer, only their explicit "continue" resumes.
 if(e.session_id===manifest(dir).session&&e.hook_event_name==='PreToolUse'&&!e.agent_id&&e.tool_name==='Agent'&&e.tool_input?.subagent_type==='et-inspector'){
   const until=Date.now()+120_000
   while(Date.now()<until){
     const v=await viewWhenStable(dir)
     if(v.phase!=='review'||v.handoffCheck?.pass===false)break
     await new Promise(r=>setTimeout(r,350))
   }
 }
 const response=await onHookWhenStable(dir,e);process.stdout.write(JSON.stringify(response))
}
export async function launch(dir){
 const m=manifest(dir),en=m.lang==='en',say=(zh,enText)=>en?enText:zh
 check(process.platform==='darwin'&&process.stdin.isTTY&&process.stdout.isTTY&&(await viewWhenStable(dir)).phase==='prepared')
 const env=launchEnv(process.env)
 const candidates=(process.env.PATH??'').split(':').filter(x=>path.isAbsolute(x)).map(p=>path.join(p,'claude'))
 const selected=candidates.find(p=>{try{fs.accessSync(p,fs.constants.X_OK);return true}catch{return false}})
 if(!selected)throw Error(say('终端中找不到原版 Claude Code。','Claude Code is not installed on this terminal’s PATH.'))
 const cli=fs.realpathSync(selected)
 const policy='(version 1)(allow default)(deny network*)(deny file-write*)'
 execFileSync('/usr/bin/sandbox-exec',['-p',policy,'/usr/bin/codesign','--verify','--strict','-R=anchor apple generic and identifier "com.anthropic.claude-code" and certificate leaf[subject.OU] = "Q6L2SF6YDW"',cli],{env,stdio:'ignore',timeout:15000})
 const cwd=path.join(dir,'workspace')
 // Assemble settings from trusted runtime constants. A batch has no editable settings.json
 // that could switch provider, add a network hook, or silently replace the usage policy.
 const asNode=process.versions.electron&&process.env.ELECTRON_RUN_AS_NODE==='1'?['ELECTRON_RUN_AS_NODE=1']:[]
 const hookCommand=['/usr/bin/env','-u','NODE_OPTIONS',...asNode,process.execPath,self,'hook',dir].map(quote).join(' ')
 const settings=JSON.stringify(hookSettings(hookCommand))
 check(fs.realpathSync(cwd)===cwd&&fs.readdirSync(cwd).length===0)
 const probe=spawnSync('/usr/bin/sandbox-exec',['-p',policy,cli,'--restricted','auth','status','--json'],{cwd,env,encoding:'utf8',maxBuffer:32768,timeout:10000})
 if(probe.status!==0||!fromSubscription(JSON.parse(probe.stdout)))throw Error(say('没有识别到原版 Claude Code 的个人订阅登录；未启动、不会改用 API。','No recognized personal subscription in Claude Code. Not started; no API fallback.'))
 console.log(say('订阅接力：先出草案，再独立审核。只交付文本，不修改项目文件。','Subscription handoff: builder → inspector. Text only; project files stay unchanged.'))
 console.log(say('范围：','Scope: ')+m.scope+'\n'+say('交付：','Deliverable: ')+m.deliverable+'\n'+say('验收：','Acceptance: ')+m.acceptance)
 if(m.v===2)console.log(say('本批交付需要的 JSON 字段：','Required JSON fields for this delivery: ')+m.handoffContract)
 console.log(say('先在 Claude 账户中确认「额外用量」已关闭。软件无法读取或替你关闭它，不保证每岗美元上限。按 Enter 退出，输入 START 进入原版 CLI，再亲自发送「开始」。','First verify extra usage is OFF in your Claude account. The app cannot check or change it or guarantee a per-role price. Press Enter to exit, or type START to open the original CLI, then send “Start”.'))
 const rl=createInterface({input:process.stdin,output:process.stdout});let answer
 try{answer=await rl.question('> ')}finally{rl.close()}
 if(answer!=='START')return
 await transitionWhenStable(dir,'open')
 try{
   const child=spawnSync(cli,cliArgs(m,settings),{cwd,env,stdio:'inherit'})
   check(!child.error&&child.status===0)
 }finally{try{await transitionWhenStable(dir,'close')}catch{/* terminal record already sealed */}}
}
if(process.argv[1]&&path.resolve(process.argv[1])===self){
 const [, ,action,dir]=process.argv
 if(action==='hook'){try{await hook(dir)}catch{process.stderr.write('Local batch unavailable. Stop.');process.exitCode=2}}
 else if(action==='launch'){try{await launch(dir)}catch(e){let en=!/^zh/i.test(process.env.LANG??'');try{en=manifest(dir).lang==='en'}catch{};console.error(/^No recognized|^没有识别|^Claude Code is not installed|^终端中找不到/.test(e.message)?e.message:(en?'Cannot start this native batch. No automatic retry.':'无法启动这个原版批次，不会自动重试。'));process.exitCode=1}}
 else process.exitCode=2
}
