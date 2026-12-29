// App-server lifetime belongs to the submitted task, not its first native turn.
// This bridge never creates goals or sends synthetic continuation prompts.
import readline from 'node:readline'
import {MAX_ROUTE_RETRIES,isRouteTimeout,mayRecoverRouteTimeout,routeTimeoutFailure} from './codex-task-recovery.mjs'
export function parseTaskArgs(args) {
 if(args[0]!=='exec'||args.length<2)throw Error('Expected managed exec arguments')
 const out={prompt:args.at(-1),flags:[],sandbox:'workspace-write'}
 for(let i=1;i<args.length-1;i++) {
  const a=args[i]
  if(a==='--'&&i===args.length-2)continue // 位置参数分隔符：紧挨在 prompt 前面（agentChat/promptArgs.ts withPositionalPrompt）
  if(a==='--json'||a==='--skip-git-repo-check')continue
  if(['--sandbox','-m','--model','resume','--disable','--enable'].includes(a)) {
   if(i+1>=args.length-1)throw Error('Missing managed argument')
   const v=args[++i]
   if(a==='--sandbox')out.sandbox=v
   else if(a==='resume')out.resumeId=v
   else if(a==='-m'||a==='--model')out.model=v
   else out.flags.push(a,v)
  } else throw Error('Unsupported managed task argument: '+a)
 }
 if(!['read-only','workspace-write','danger-full-access'].includes(out.sandbox))throw Error('Invalid sandbox')
 return out
}
function itemEvent(item,turnId) {
 const id=turnId+':'+item.id
 switch(item.type) {
  case 'agentMessage':return {id,type:'agent_message',text:item.text,phase:item.phase}
  case 'reasoning':return null
  case 'userMessage':case 'hookPrompt':return null
  case 'commandExecution':return {id,type:'command_execution',command:item.command,aggregated_output:item.aggregatedOutput,exit_code:item.exitCode,status:item.status==='completed'&&item.exitCode? 'failed':item.status}
  case 'fileChange':return {id,type:'file_change',changes:item.changes?.map(c=>({...c,kind:typeof c.kind==='object'?c.kind.type:c.kind})),status:item.status==='declined'?'failed':item.status}
  case 'mcpToolCall':return {id,type:'mcp_tool_call',server:item.server,tool:item.tool,arguments:item.arguments,result:item.result,error:item.error,status:item.status}
  case 'webSearch':return {id,type:'web_search',query:item.query,action:item.action,status:'completed'}
  default:return {...item,id,type:item.type.replace(/[A-Z]/g,x=>'_'+x.toLowerCase())}
 }
}
function tokenCounts(u) {
 return u&&[u.inputTokens,u.outputTokens,u.cachedInputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)?{inputTokens:u.inputTokens,outputTokens:u.outputTokens,cachedInputTokens:u.cachedInputTokens}:undefined
}
function nativeFailure(error,fallback,model) {
 const message=String(error?.message??'')
 // The error *message* stays a bounded category (it becomes UI text). The native
 // text rides along separately, only to the owning TAVO main process, which
 // classifies it and redacts it before anything reaches the screen
 // (src/shared/turnFailure.ts). Without it every failure collapsed into one
 // opaque sentence: 2026-10-07 "sent three times, no feedback" (unsupported model).
 if(/\b401\b[\s\S]{0,80}unauthoriz|unauthoriz[\s\S]{0,80}\b401\b|authentication[_\s-]?error|\bunauthenticated\b/i.test(message))return Error('Codex authentication_error')
 const failure=Error(fallback)
 if(message)failure.native=message.slice(0,4000)
 if(typeof model==='string'&&model)failure.model=model
 return failure
}
function cancellableSleep(ms,signal) {
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(Error('Codex task cancelled'));return}
  const timer=setTimeout(()=>{signal?.removeEventListener('abort',onAbort);resolve()},ms)
  const onAbort=()=>{clearTimeout(timer);reject(Error('Codex task cancelled'))}
  signal?.addEventListener('abort',onAbort,{once:true})
 })
}
class RouteRecovery extends Error {
 constructor(threadId,baseline){super('Codex eligible route recovery');this.threadId=threadId;this.baseline=baseline}
}
class RecoveryStartupFailure extends Error {}
// The launcher owns process replacement; the bridge owns eligibility and budget.
export async function runCodexTaskBridge(options) {
 let proc=options.proc,resumeId=options.resumeId,attempts=0,baseline
 for(;;){
  try {return await runAttempt({...options,proc,resumeId,attempts,baseline})}
  catch(error){
   if(!(error instanceof RouteRecovery)&&!(error instanceof RecoveryStartupFailure))throw error
   if(options.signal?.aborted)throw Error('Codex task cancelled')
   if(typeof options.restart!=='function'||attempts>=MAX_ROUTE_RETRIES)throw routeTimeoutFailure(attempts)
   if(error instanceof RouteRecovery){resumeId=error.threadId;baseline=error.baseline}
   else {
    options.emit({type:'retry.status',attempt:attempts+1,max:MAX_ROUTE_RETRIES})
    await (options.recoverySleep??cancellableSleep)(20000,options.signal)
   }
   if(options.signal?.aborted)throw Error('Codex task cancelled')
   attempts++
   // Never reuse an app-server with failed routing state. Replacement must wait
   // for the owned old process to exit and must honor cancellation.
   proc=await options.restart(proc)
   if(options.signal?.aborted)throw Error('Codex task cancelled')
  }
 }
}
async function runAttempt({proc,cwd,prompt,resumeId,sandbox,requireNativeReadOnly=false,model,emit,signal,attempts=0,baseline,requestTimeoutMs=30000,turnStartGraceMs=300000,routeErrorWaitMs=5000,recoverySleep=cancellableSleep}) {
 let seq=0,threadId,settled=false,revision=0,started=false,threadModel=model
 let usage,usageUnknown=false,latestTotal=baseline,recoveredBaseline=baseline
 // tokenUsage.total 是**整段线程**的累计，不是这一轮的（2026-12-21：续接的对话每发一条就把以前每一轮再算一遍，统计虚高几十倍）。
 // 本轮用量 = 相对上一次累计的增量之和。续接时 Codex 会先重放一次历史累计，正好当起点；没重放就用通知自带的单次用量 last；两样都没有 = 未知，不编数。
 const addUsage=(u,last)=>{
  if(usageUnknown)return
  const prev=latestTotal??(resumeId?undefined:{inputTokens:0,outputTokens:0,cachedInputTokens:0})
  let step
  if(!prev)step=last
  // 压缩会让累计回落：已经数到的保留，这一次按单次用量算（没有就不加），再从回落后的数接着往下数
  else if(['inputTokens','outputTokens','cachedInputTokens'].some(k=>u[k]<prev[k]))step=last??{inputTokens:0,outputTokens:0,cachedInputTokens:0}
  else step={inputTokens:u.inputTokens-prev.inputTokens,outputTokens:u.outputTokens-prev.outputTokens,cachedInputTokens:u.cachedInputTokens-prev.cachedInputTokens}
  if(!step){usageUnknown=true;usage=undefined;return}
  usage={input_tokens:(usage?.input_tokens??0)+step.inputTokens,output_tokens:(usage?.output_tokens??0)+step.outputTokens,cached_input_tokens:(usage?.cached_input_tokens??0)+step.cachedInputTokens}
 }
 const pending=new Map(),active=new Set(),finished=new Set(),seenItems=new Set(),early=[]
 let resolveDone,rejectDone
 let resolveTurnObserved,turnObserved,routeErrorTimer,currentAttempt
 // 持续执行 P0：resume 一个 goal 残留 active 的线程时，服务端会**自己立刻开一轮**续跑（实测，见测试注释）。宿主提交 turn/start 之前出现的轮次一律是它：
 // 中断它、忽略它的一切通知（消息 / 用量 / 收尾），不计入、不外发、被中断收尾也不当失败。只在宿主第一次尝试且是 resume 时开（恢复重试另有一套规则）。
 const residual=new Set(),guardResidual=attempts===0&&!!resumeId
 const done=new Promise((r,j)=>{resolveDone=r;rejectDone=j});done.catch(()=>{})
 const resetTurnObserved=()=>{turnObserved=new Promise(r=>{resolveTurnObserved=r})}
 resetTurnObserved()
 const write=m=>{if(!proc.stdin.writable)throw Error('Codex input closed');proc.stdin.write(JSON.stringify(m)+'\n')}
 const fail=e=>{if(settled)return;settled=true;clearTimeout(routeErrorTimer);for(const p of pending.values()){clearTimeout(p.timer);p.reject(e)}pending.clear();rejectDone(e)}
 const rpc=(method,params,timeoutMs=requestTimeoutMs)=>new Promise((resolve,reject)=>{
  const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error('Codex RPC timeout: '+method))},timeoutMs)
  pending.set(id,{resolve,reject,timer})
  try{write({id,method,params})}catch(e){clearTimeout(timer);pending.delete(id);reject(e)}
 })
 const finish=()=>{if(settled)return;settled=true;const measured=attempts>0?currentAttempt?.usage:usage;emit({type:'turn.completed',...(measured?{usage:measured}:{})});resolveDone()}
 const stillRecoverable=(mark,state)=>!settled&&!signal?.aborted&&revision===mark&&currentAttempt===state&&active.size===0&&state?.uncertain!==true&&state?.activitySeen===false&&state?.usageAdvanced===false
 async function submitPaidTurn() {
  const state={id:undefined,acked:false,uncertain:false,activitySeen:false,usageAdvanced:false,usage:undefined,baseline:attempts>0?recoveredBaseline:undefined,submission:null}
  currentAttempt=state;resetTurnObserved()
  state.submission=(async()=>{
   try {
    const result=await rpc('turn/start',{threadId,input:[{type:'text',text:prompt}],...(model?{model}:{})})
    if(typeof result?.turn?.id!=='string'||!result.turn.id)throw Error('Codex invalid turn/start response')
    state.acked=true;state.id=result.turn.id
    if(!finished.has(state.id))active.add(state.id)
   } catch(e) {
    if(!String(e?.message).startsWith('Codex RPC timeout: turn/start'))throw e
    state.uncertain=true
    if(!active.size&&!finished.size){
     let timer
     // requestTimeoutMs 是给 initialize/thread.goal.get 这类本地 IPC 用的；turn/start 的 ack 等的是
     // 真实模型开始应答，耗时与前者无关——复用同一个值会在真实推理稍慢时把这一轮错判成网络失败
     // （2026-11-08 真机复验实测：首个 token 耗时逼近 2×requestTimeoutMs 时命中）。
     try {await Promise.race([turnObserved,done,new Promise(r=>{timer=setTimeout(r,turnStartGraceMs)})])}
     finally {clearTimeout(timer)}
    }
    if(!active.size&&!finished.size)throw e
   }
  })()
  await state.submission
 }
 async function recoverFailedTurn(turn,state,mark) {
  try {
   // A native failure can arrive before the paid turn/start ACK. Its result
   // must be known before any retry: an uncertain ACK is never resubmitted.
   await state?.submission
   if(!stillRecoverable(mark,state)||state.id!==turn.id||state.acked!==true)throw routeTimeoutFailure(attempts)
   const status=await rpc('thread/goal/get',{threadId})
   if(!stillRecoverable(mark,state))throw routeTimeoutFailure(attempts)
   if(!mayRecoverRouteTimeout({terminal:turn,activitySeen:state.activitySeen,usageAdvanced:state.usageAdvanced,goalStatus:status?.goal,activeTurnCount:active.size,attempts,aborted:signal?.aborted===true}))throw routeTimeoutFailure(attempts)
   const next=attempts+1
   emit({type:'retry.status',attempt:next,max:MAX_ROUTE_RETRIES})
   await recoverySleep(next===1?5000:20000,signal)
   if(!stillRecoverable(mark,state))throw routeTimeoutFailure(attempts)
   // Keep observing the old process throughout backoff: late activity revokes
   // eligibility. Only now may the coordinator retire it and resume this thread.
   fail(new RouteRecovery(threadId,latestTotal))
  }catch(e){fail(signal?.aborted?Error('Codex task cancelled'):routeTimeoutFailure(attempts))}
 }
 async function checkGoal(mark) {
  let r
  // A goal read is idempotent. A short IPC stall must not kill an otherwise
  // healthy native task, but never retry turn/start (which may already be paid).
  for(let attempt=0;attempt<3;attempt++) {
   if(settled||mark!==revision||active.size)return
   try {r=await rpc('thread/goal/get',{threadId});break}
   catch(e) {
    if(attempt===2||!String(e?.message).startsWith('Codex RPC timeout: thread/goal/get'))throw e
   }
  }
  if(settled||mark!==revision||active.size)return
  if(r.goal?.status==='active')return
  if(r.goal && !['paused','blocked','usageLimited','budgetLimited','complete'].includes(r.goal.status))throw Error('Unknown native goal state')
  finish()
 }
 function notification(m) {
  if(settled)return
  const p=m.params??{}
  if(!threadId){early.push(m);if(early.length>1000)fail(Error('Codex notification overflow'));return}
  if(p.threadId!==threadId)return
  {const tid=p.turn?.id??p.turnId;if(tid&&residual.has(tid)){
   // 残留目标自己花的不算进本轮，但累计已经涨了：起点要跟着抬，否则会算到宿主这一轮头上
   const u=m.method==='thread/tokenUsage/updated'?tokenCounts(p.tokenUsage?.total):undefined
   if(u)latestTotal=u
   return
  }}
  if(m.method==='turn/started'&&guardResidual&&!started&&p.turn?.id&&!finished.has(p.turn.id)){residual.add(p.turn.id);void rpc('turn/interrupt',{threadId,turnId:p.turn.id}).catch(()=>{});return}
  if(m.method==='turn/started') {if(!finished.has(p.turn.id)){active.add(p.turn.id);revision++;if(currentAttempt&&!currentAttempt.id)currentAttempt.id=p.turn.id;resolveTurnObserved()}return}
  if(m.method==='thread/tokenUsage/updated') {
   if(currentAttempt&&(!p.turnId||p.turnId===currentAttempt.id))currentAttempt.usageAdvanced=true
   const u=tokenCounts(p.tokenUsage?.total)
   if(u){
    // 持续执行 P0：原生 goal 的续跑轮（不是宿主提交的那一轮）也算同一次宿主任务的花费。
    // 以前只认 currentAttempt 的轮次，续跑轮的 token 全被丢掉，用量与额度都少算。恢复重试（attempts>0）仍走下面的基线口径，不变。
    const own=!!currentAttempt&&p.turnId===currentAttempt.id
    const counted=attempts===0&&!!p.turnId&&(own||active.has(p.turnId)||finished.has(p.turnId))
    if(counted)addUsage(u,tokenCounts(p.tokenUsage?.last))
    if(own&&attempts>0){
     if(currentAttempt.baseline){
      const base=currentAttempt.baseline
      const input=u.inputTokens-base.inputTokens,output=u.outputTokens-base.outputTokens,cached=u.cachedInputTokens-base.cachedInputTokens
      if(input>=0&&output>=0&&cached>=0)currentAttempt.usage={input_tokens:input,output_tokens:output,cached_input_tokens:cached}
     }
    }
    // 开轮之后认不出归属的通知不抬起点：它花的会并进下一次认得出的增量，不会丢（没有起点时例外，重放可能晚到）
    if(counted||attempts>0||!started||!latestTotal)latestTotal=u
   }
   return
  }
  if(m.method==='item/agentMessage/delta') {
   if(currentAttempt&&(!p.turnId||p.turnId===currentAttempt.id))currentAttempt.activitySeen=true
   if(typeof p.turnId!=='string'||!p.turnId||typeof p.itemId!=='string'||!p.itemId||typeof p.delta!=='string'||!p.delta)return
   if(finished.has(p.turnId)||seenItems.has('item/completed:'+p.turnId+':'+p.itemId))return
   emit({type:'item.delta',item:{id:p.turnId+':'+p.itemId,type:'agent_message',delta:p.delta}})
   return
  }
  if(m.method==='item/started'||m.method==='item/completed') {
   if(currentAttempt&&(!p.turnId||p.turnId===currentAttempt.id)&&p.item?.type!=='userMessage')currentAttempt.activitySeen=true
   const key=m.method+':'+p.turnId+':'+p.item.id;if(seenItems.has(key))return;seenItems.add(key)
   const item=itemEvent(p.item,p.turnId);if(item)emit({type:m.method==='item/started'?'item.started':'item.completed',item});return
  }
  if(m.method==='error'&&!p.willRetry) {
   const message=String(p.error?.message??'')
   if(/MCP client for .+ failed to start|handshaking with MCP server failed|MCP startup failed/i.test(message)) {
    emit({type:'error',message:'部分 MCP 工具连接失败，相关工具暂不可用。'});return
   }
   if(isRouteTimeout(message)&&started&&currentAttempt?.id&&active.has(currentAttempt.id)){
    clearTimeout(routeErrorTimer)
    routeErrorTimer=setTimeout(()=>fail(routeTimeoutFailure(attempts)),routeErrorWaitMs)
    return
   }
   fail(nativeFailure(p.error,'Codex native error',threadModel));return
  }
  if(m.method==='turn/completed') {
   if(p.turn?.id===currentAttempt?.id){clearTimeout(routeErrorTimer);routeErrorTimer=undefined}
   resolveTurnObserved()
   const t=p.turn;if(finished.has(t.id))return;finished.add(t.id);active.delete(t.id);revision++
   if(t.status!=='completed'){
    if(isRouteTimeout(t.error?.message)){void recoverFailedTurn(t,currentAttempt,revision);return}
    fail(nativeFailure(t.error,'Codex turn '+t.status,threadModel));return
   }
   void checkGoal(revision).catch(fail);return
  }
  if((m.method==='thread/goal/updated'||m.method==='thread/goal/cleared')&&started&&finished.size&&!active.size)void checkGoal(++revision).catch(fail)
 }
 const lines=readline.createInterface({input:proc.stdout})
 lines.on('close',()=>fail(Error('Codex output closed')))
 lines.on('line',line=>{
  try {
   const m=JSON.parse(line)
   if(m.id!==undefined&&m.method) {write({id:m.id,error:{code:-32601,message:'TAVO does not support this interactive request in managed task mode'}});fail(Error('Codex requires unsupported interactive request: '+m.method));return}
   if(m.id!==undefined){const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message||'Codex RPC failed')):p.resolve(m.result);return}
   notification(m)
  }catch(e){fail(e)}
 })
 const exited=()=>fail(Error('Codex app-server exited before task completion'))
 const aborted=()=>fail(Error('Codex task cancelled'))
 proc.on('exit',exited);proc.on('error',fail);proc.stdin.on('error',fail);proc.stdout.on('error',fail);signal?.addEventListener('abort',aborted,{once:true})
 try {
  if(signal?.aborted)throw Error('Codex task cancelled')
  await rpc('initialize',{clientInfo:{name:'eas-term',version:'1'},capabilities:{experimentalApi:true}});write({method:'initialized'})
  const r=await rpc(resumeId?'thread/resume':'thread/start',{...(resumeId?{threadId:resumeId}:{}),cwd,sandbox,approvalPolicy:'never',...(model?{model}:{})})
  const type=r?.sandbox?.type,nativeSandbox=type==='readOnly'?'read-only':type==='workspaceWrite'?'workspace-write':type==='dangerFullAccess'?'danger-full-access':undefined
  if(requireNativeReadOnly&&(sandbox!=='read-only'||nativeSandbox!=='read-only'))throw Error('EAS_ROLE_STRICT_READONLY: native thread did not confirm read-only; no turn was submitted')
  if(attempts>0&&(!Array.isArray(r?.thread?.turns)||r.thread.turns.some(turn=>!['completed','interrupted','failed'].includes(turn?.status))))throw routeTimeoutFailure(attempts)
  threadId=r.thread.id;if(typeof r.thread.model==='string'&&r.thread.model)threadModel=r.thread.model;emit({type:'thread.started',thread_id:threadId,...(nativeSandbox?{nativeSandbox}:{})});for(const m of early.splice(0))notification(m)
  // Check protocol support before starting a paid turn. Never silently fall back to exec.
  const preflight=await rpc('thread/goal/get',{threadId})
  if(attempts>0&&(preflight?.goal!==null||active.size))throw routeTimeoutFailure(attempts)
  // 持续执行 P0（2026-11-05）：用户点停止 / 摆卡暂停 / 应用退出会杀掉上一个 app-server，原生 goal 以 active 残留在 goals_1.sqlite；
  // 这一轮 resume 后它会自己接着续——「关了还在续」。所以新一轮开始前先把残留的 active goal 暂停。只在宿主第一次尝试且是 resume 时做
  //（attempts>0 是路由恢复，上面已经要求 goal 为空）。尽力而为：暂停失败（比如这个会话关了 goals）不能拖垮任务，照常开轮。
  // origin 用 automatic：这是宿主的自动生命周期动作，不冒充用户授权。
  if(attempts===0&&resumeId&&preflight?.goal?.status==='active'&&!settled){
   try{await rpc('thread/goal/set',{threadId,status:'paused',origin:'automatic'})}catch{}
  }
  // A terminal native error may race the preflight response. Never submit a
  // paid turn after the bridge has already failed or been cancelled.
  if(settled){await done;return}
  started=true
  await submitPaidTurn()
  await done
 }catch(error){
  // Only failures before sending turn/start are safe to retry. Unknown ACKs,
  // authentication and protocol errors never enter this path.
  if(attempts>0&&!started&&!active.size&&!signal?.aborted&&/^(Codex RPC timeout: (initialize|thread\/resume|thread\/goal\/get)|Codex output closed|Codex input closed|Codex app-server exited before task completion)$/.test(String(error?.message)))throw new RecoveryStartupFailure()
  throw error
 }finally {
  settled=true;clearTimeout(routeErrorTimer);lines.close();proc.off('exit',exited);proc.off('error',fail);proc.stdin.off('error',fail);proc.stdout.off('error',fail);signal?.removeEventListener('abort',aborted)
  for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('Codex task closed'))}pending.clear()
 }
}
