// User-started terminal only. No headless model call, API adapter, account switch or retry.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {execFileSync,spawnSync} from 'node:child_process'
import {createInterface} from 'node:readline/promises'
import {fileURLToPath} from 'node:url'
import {launchEnv,fromSubscription} from './native-subscription-batch.mjs'
import {assertNoManagedClaudePolicy,inspectRolePolicy,confirmRolePolicy,ruleConsent,rulePreview,boundPrincipal,checkedRoleArgs,verifyRolePolicy,runtimePreview} from './claude-fixed-policy.mjs'
const ok=v=>{if(!v)throw Error('unavailable')}
const hash=s=>createHash('sha256').update(s).digest('hex')
const fingerprint=f=>{const s=fs.statSync(f,{bigint:true});return [s.dev,s.ino,s.size,s.ctimeNs].join(':')}
const jsonArg=x=>{ok(typeof x==='string'&&!/[\u0000-\u001f]/u.test(x));return JSON.stringify(x)}
let displayLang=/^zh/i.test(process.env.LANG??'')?'zh':'en'
async function main(f){
 const st=fs.lstatSync(f);ok(process.platform==='darwin'&&process.stdin.isTTY&&process.stdout.isTTY&&
  fs.realpathSync(f)===f&&st.isFile()&&st.nlink===1&&st.uid===process.getuid()&&!(st.mode&0o077)&&st.size<100000)
 ok(/^[0-9a-f-]{36}\.[0-9a-f-]{36}\.claude-files$/.test(path.basename(path.dirname(f))))
 const par=fs.lstatSync(path.dirname(f));ok(par.isDirectory()&&par.uid===process.getuid()&&!(par.mode&0o077))
 const fd=fs.openSync(f,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);let bytes
 try{const live=fs.fstatSync(fd);ok(live.dev===st.dev&&live.ino===st.ino&&live.size===st.size);bytes=Buffer.alloc(st.size);ok(fs.readSync(fd,bytes,0,st.size,0)===st.size)}finally{fs.closeSync(fd)}
 const t=JSON.parse(bytes.toString('utf8'));ok(t.v===1&&['builder','inspector'].includes(t.role)&&/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(t.url)&&/^[a-f0-9]{64}$/.test(t.ticket))
 ok(path.basename(f)==='launch-'+t.role+'.json'&&['zh','en'].includes(t.lang)&&/^[a-f0-9-]{36}$/.test(t.session)&&
   /^[a-zA-Z][a-zA-Z0-9._:-]{0,159}$/.test(t.model?.model)&&['default','low','medium','high','xhigh','max'].includes(t.model?.effort)&&
   (t.role==='builder'?t.sha===null:/^[a-f0-9]{64}$/.test(t.sha))&&
   typeof t.projectRoot==='string'&&path.isAbsolute(t.projectRoot)&&[t.contract,t.details?.scope,t.details?.deliverable,t.details?.acceptance].every(x=>typeof x==='string')&&t.details.budgetUsd===null)
 displayLang=t.lang
 const en=t.lang==='en',say=(zh,e)=>en?e:zh
 let env;try{env=launchEnv(process.env)}catch{throw Error('route')}
 const candidate=(process.env.PATH??'').split(':').filter(x=>path.isAbsolute(x)).map(x=>path.join(x,'claude')).find(x=>{try{fs.accessSync(x,fs.constants.X_OK);return true}catch{return false}})
 if(!candidate)throw Error('cli')
 const cli=fs.realpathSync(candidate),stamp=fingerprint(cli)
 const fresh=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'eas-native-file-')));fs.chmodSync(fresh,0o700)
 const freshId=fingerprint(fresh).split(':').slice(0,2).join(':')
 const cwd=path.join(fresh,'work'),config=path.join(fresh,'mcp.json');let token
 const request=async(n,bearer,body)=>{const res=await fetch(t.url+'/'+n,{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{authorization:'Bearer '+bearer,'content-type':'application/json'},body:JSON.stringify(body)});if(!res.ok)throw Error('expired');return res.json()}
 try{
  fs.mkdirSync(cwd,{mode:0o700})
  const home=fs.realpathSync(env.HOME),profile=fs.realpathSync(env.CLAUDE_CONFIG_DIR||path.join(home,'.claude')),project=fs.realpathSync(t.projectRoot)
  // File-based / managed MDM policies may add hooks or change billing. Unknown profiles are not substituted.
  const inspect=()=>{
   assertNoManagedClaudePolicy(home)
   if(fs.realpathSync(t.projectRoot)!==project||fs.realpathSync(env.CLAUDE_CONFIG_DIR||path.join(home,'.claude'))!==profile||
      env.CLAUDE_CONFIG_DIR&&profile!==path.resolve(env.CLAUDE_CONFIG_DIR))throw Error('policy')
   return inspectRolePolicy(home,profile,project,cwd,t.role)
  }
  const shown=inspect()
  const readOnly='(version 1)(allow default)(deny network*)(deny file-write*)'
  const run=(bin,args)=>execFileSync('/usr/bin/sandbox-exec',['-p',readOnly,bin,...args],{cwd,env,encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:12000,maxBuffer:32768})
  run('/usr/bin/codesign',['--verify','--strict','-R=anchor apple generic and identifier "com.anthropic.claude-code" and certificate leaf[subject.OU] = "Q6L2SF6YDW"',cli])
  if(!/^2\.1\.332\s+\(Claude Code\)\s*$/.test(run(cli,['--version'])))throw Error('cli')
  const account=()=>{let a;try{a=JSON.parse(run(cli,['--restricted','auth','status','--json']))}catch{throw Error('account')}
   if(!fromSubscription(a)||typeof a.email!=='string'||!/^\S+@\S+$/.test(a.email)||a.orgId!=null&&typeof a.orgId!=='string')throw Error('account')
   return hash(JSON.stringify([a.email,a.orgId??null,a.authMethod,a.apiProvider,a.subscriptionType]))}
  const rows=rulePreview(shown),challenge=ruleConsent(shown,t.session)
  console.log(say('岗位：','Role: ')+(t.role==='builder'?say('工匠','Builder'):say('验官','Inspector'))+say(' · 模型：',' · Model: ')+(t.model.model==='default'?say('默认','default'):t.model.model))
  const {fixedVetos:fixed,language}=runtimePreview(shown);if(language)console.log(say('继承的回复语言：','Inherited response language: ')+language)
  if(fixed)console.log(say('已核对本地固定拒绝规则；不执行原命令。本岗位未命中。规则数：','Local fixed vetoes checked without executing commands. None applies to this role. Rules: ')+fixed)
  if(rows.length){
   console.log(say('本地规则预览（尚未发送）。你在原版终端发送消息后，下面的全部文字会进入 Claude 的上下文，可能按它的会话策略保留。含私人资料或与任务无关的内容请按回车退出。','Local rules preview (not sent). Once you send a message in native Claude, all text below enters its context and may be retained in that session. Press Enter to exit if anything is private or unrelated.'))
   for(const {scope,text} of rows){
    const source=scope.startsWith('project/')?say('项目规则','Project instructions'):say('个人规则','Personal instructions')
    console.log('── '+source+' · '+scope.split('/').slice(1).join('/')+' ──')
    for(const line of text.split('\n'))console.log('│ '+line)
   }
  }
  console.log(say('仅使用原版 Claude Code 订阅。先确认额外用量已关闭；按回车退出。若同意本岗位和上述完整规则，输入：','Native Claude subscription only. Confirm extra usage is OFF. Press Enter to exit. To approve this role and the exact rules shown, type:')+' '+challenge)
  const rl=createInterface({input:process.stdin,output:process.stdout});let answer
  try{answer=await rl.question('> ')}finally{rl.close()}
  if(answer!==challenge){
   console.log(answer===''?say('已退出：未启动岗位。','Exited without starting this role.'):say('未确认这版规则，未启动岗位。','This version was not confirmed. Role not started.'))
   return
  }
  const permit=confirmRolePolicy(shown,inspect(),t.session,answer)
  ok(fingerprint(cli)===stamp)
  const who=account(),argv=checkedRoleArgs(t,config,permit,fresh)
  verifyRolePolicy(permit,inspect());ok(fingerprint(cli)===stamp&&who===account())
  const grant=await request('claim',t.ticket,{principal:boundPrincipal(who,permit)});token=grant.token;ok(/^[a-f0-9]{64}$/.test(token))
  verifyRolePolicy(permit,inspect());ok(fingerprint(cli)===stamp)
  fs.writeFileSync(config,JSON.stringify({mcpServers:{handoff:{type:'http',url:t.url+'/mcp',headers:{Authorization:'Bearer '+token}}}}),{flag:'wx',mode:0o600})
  // Project and the entire sibling Bot-conversation store are not worker files. Only the broker crosses this line.
  const blocked=[project,path.dirname(path.dirname(f))]
  const sandbox='(version 1)(allow default)'+blocked.map(p=>'(deny file-read* file-write* (subpath '+jsonArg(p)+'))').join('')
  const child=spawnSync('/usr/bin/sandbox-exec',['-p',sandbox,cli,...argv],{cwd,env,stdio:'inherit'});ok(!child.error&&child.status===0)
 }finally{
  if(token)try{await request('exit',token,{})}catch{/* finished or revoked */}
  if(fs.realpathSync(fresh)===fresh&&fingerprint(fresh).split(':').slice(0,2).join(':')===freshId)fs.rmSync(fresh,{recursive:true,force:true})
 }
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 main(process.argv[2]).catch(e=>{const msgs={route:['检测到替代模型路由。不启动。','Alternate provider route. Not started.'],policy:['现有 Claude 策略无法安全继承。不启动，不修改配置。','Existing Claude policy cannot safely be preserved. No settings changed.'],account:['未确认原版个人订阅登录。不使用 API 回退。','First-party personal subscription not verified. No API fallback.'],cli:['需要已验证的原版 Claude Code 2.1.332。','Verified Claude Code 2.1.332 is required.'],expired:['岗位授权已失效，或账户／规则版本不匹配。','Role grant expired, or account/rules no longer match.']}
  if(e?.message==='policy'&&e.reason==='changed')msgs.policy=['规则在预览后已改变。当前岗位不继续；请重新打开核对。','Rules changed after the preview. This role will not continue; reopen it to review.']
  if(e?.message==='policy'&&e.reason==='veto-pre')msgs.policy=['本岗位必需的工具被本地「调用前拒绝」规则禁止。未启动岗位，不会写入或读取交付。','A local pre-tool veto denies a required tool. No role started; no delivery written or read.']
  if(e?.message==='policy'&&e.reason==='veto-permission')msgs.policy=['本岗位必需的工具命中本地「权限审批时拒绝」。不会用预先批准跳过它；岗位未启动。','A required tool has a local permission-request veto. Preapproval will not supersede it; role not started.']
  const i=displayLang==='zh'?0:1
  const labels={hooks:['钩子','hooks'],plugins:['插件','plugins'],environment:['环境覆盖','environment overrides'],permissions:['权限策略','permission policy'],statusLine:['状态栏命令','status-line command'],language:['回复语言','response language'],other:['其他设置','other settings']}
  const listed=e?.message==='policy'&&Array.isArray(e.categories)?e.categories.filter(k=>Object.hasOwn(labels,k)).map(k=>labels[k][i]):[]
  console.error((msgs[e?.message]??['未启动或已中断，不自动重试。','Not started or interrupted; no automatic retry.'])[i]+(listed.length?[' 本配置中未验证的设置项：',' Unverified settings in this profile: '][i]+listed.join(i?', ':'、'):''))
  if(e?.summary){
   const s=e.summary,d=[];
   if(s.unknownHooks){const phase={pre:['调用前','before tool use'],permission:['权限审批','permission requests'],lifecycle:['会话或其他事件','session or other events']}
    d.push(i?'Unverified hooks: '+s.unknownHooks+'; distinct command texts: '+s.distinctCommands:'未验证回调 '+s.unknownHooks+' 条、不同命令文本 '+s.distinctCommands+' 段')
    d.push(s.hookStages.map(t=>phase[t][i]).join(i?', ':'、'))}
   if(s.enabledPlugins)d.push(i?'Enabled plugins: '+s.enabledPlugins:'已启用插件 '+s.enabledPlugins+' 个')
   if(s.autoMode)d.push(i?'Native automatic permission mode is not the fixed-role permission mode':'原生自动权限模式不能替换为固定岗位模式')
   const scopeNames={personal:['个人配置','personal settings'],project:['项目配置','project settings'],ancestor:['上层配置','ancestor settings']}
   if(d.length&&s.scopes.length)d.push((i?'Source: ':'来源：')+s.scopes.map(x=>scopeNames[x][i]).join(i?', ':'、'))
   if(d.length)console.error(d.join(i?'; ':'；')+(i?'. No configured command was run.':'。未执行配置中的命令。'))
  }
  process.exitCode=1})
}
