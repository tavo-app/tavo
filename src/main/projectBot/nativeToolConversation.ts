import {toolParams} from './toolParams.ts'
import {ACCOUNT_CLIS,type AccountCli} from '../../shared/accounts.ts'
import {getAdapter} from '../agentChat/adapters/index.ts'
import {dropCrews} from '../agentChat/botCrew.ts'
// Reuse the ordinary native session; this module does not build argv or interpret CLI output.
import {app,webContents,type WebContents,type WebFrameMain} from 'electron'
import {createHash,randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {isBuiltinAgentId} from '../../shared/agentIds.ts'
import type {BotConversationKey,BotConversationParams} from '../../shared/botConversation.ts'
import {botTextTransport,supportsTextPair} from '../../shared/botTextTransport.ts'
import {createBotToolConversation,textRoleNote} from './toolConversation.ts'
import {createBotToolStore} from './toolConversationStore.ts'
import {markMerged,placeConversation,readWorkspace,workspaceCwd,workspaceView} from './botWorkspace.ts'
import {botMergeStatus,mergeBotWork,type BotMergeResult} from './botMerge.ts'
import {extractMergeMemory,MERGE_MEMORY_SYSTEM} from './mergeMemory.ts'
import {cleanCrew,crewAt,crewBase,mergeCrewBack,noteCrew,setCrewStarter,type CrewMerge} from './botCrewTree.ts'
import {onTeamMessage} from '../teamLedger.ts'
import {setAcceptFollowUp} from '../teamTools.ts'
import {isolatedRelOf} from '../../shared/teamPlacement.ts'
import {isBriefCli} from '../assistant/briefCli.ts'
import {storeFor,botChatKey} from '../assistant/scopes.ts'
import {gitExec} from '../git/gitExec.ts'
import {inferTestCmd} from '../../shared/mergePreflight.ts'
import {spawn} from 'node:child_process'
import {killProcessTree,shouldTreeKill} from '../killProcessTree.ts'
import {runManagedTask} from '../runtime/sessionStartup.ts'
import {t} from '../i18n.ts'
import {createToolProposals} from './toolProposal.ts'
import {planningInstructions,planPolicy} from './plannedWork.ts'
import {getPrefs} from '../prefs.ts'
import {effectiveSandbox} from '../../shared/permissionTiers.ts'
import {accountConfigurationGeneration,accountEnvFor,defaultConfigDir} from '../accounts/service.ts'
import {checkAuth} from '../cliAuth/index.ts'
import {stableOmpAccount} from './textModelScope.ts'
import {hostPaths} from '../agentChat/omp/host.ts'
import {ompAgentDir} from '../agentChat/omp/paths.ts'
import {readOmpSetup} from '../agentChat/omp/store.ts'
import {mayMoveTextTarget,prepareTextTarget,textReadiness,textModelCatalog} from './textRuntime.ts'
import type {ConversationMove} from './conversationDestination.ts'
import {ompLaunchProvider} from '../../shared/ompProvider.ts'
import {fail} from './ownedFiles.ts'
import {validBotToolPane,type BotToolPane} from '../../shared/botToolConversation.ts'
import {botCanvasPlanNode} from '../executionPlan/executionPlanOwner.ts'
import {createBotPaneQueries} from './botPaneQueries.ts'
import type {BotRepository} from './identityStore.ts'
import type {createConversationStore} from './conversationStore.ts'
import type {AgentRole} from '../../shared/types.ts'
// Codex's login status does not expose a verified account subject in this app. Distinguish
// mounted native operation from cross-process account attestation; never save a pretend resume grant.
const processIncarnation=randomUUID()
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
function launchIdentity(cli:string,model?:string){
 if(botTextTransport(cli)==='broker-oneshot'){
  // The login this conversation uses, not the configured default: connecting another provider or changing
  // the default elsewhere must not stop a running turn.
  const host=hostPaths(),s=readOmpSetup(host.userData),provider=ompLaunchProvider(model,s.provider?.id)
  return [provider??null, provider?stableOmpAccount(path.join(ompAgentDir(host.userData),'agent.db'),provider):null,s.approvalMode]
 }
 if((ACCOUNT_CLIS as readonly string[]).includes(cli)){
  const dir=defaultConfigDir(cli as AccountCli),file=path.join(dir,({claude:'.credentials.json',codex:'auth.json'} as Record<string,string>)[cli])
  const st=fs.statSync(file,{throwIfNoEntry:false})
  return [dir,accountConfigurationGeneration(),st?[st.dev,st.ino,st.mtimeMs,st.size]:null]
 }
 return null
}
export function createNativeBotTools(d:{repo:BotRepository;store:ReturnType<typeof createConversationStore>;projects:()=>readonly {id:string;path:string;testCmd?:string}[];roles:()=>readonly AgentRole[];/** 用户存档的全部角色（含自建）：认 @ 点名用；上面的 roles 只有文字岗位 */savedRoles?:()=>readonly AgentRole[];noteUser?:(k:BotConversationKey,text:string)=>void}){
 const toolStore=createBotToolStore(k=>d.repo.projectPartition({projectId:k.projectId,botId:k.botId}))
 let core:typeof import('../agentChat/session.ts')|undefined
 const partitionOf=(k:BotConversationKey)=>d.repo.projectPartition({projectId:k.projectId,botId:k.botId})
 const workspaceOf=(k:BotConversationKey)=>{try{return readWorkspace(partitionOf(k),k.conversationId)}catch{return null}}
 // 同一段对话同时只定一次落点（两次发送挤在一起时别建两棵树）
 const placing=new Map<string,Promise<void>>()
 async function place(k:BotConversationKey,legacy:boolean){
  // 引擎不分家：omp 这类也走同一个原生会话、在 cwd 里跑工具（2026-12-14 验收抓到：先前按纯文本引擎跳过，omp 的 Bot 照旧在主目录改）
  const p=d.projects().find(p=>p.id===k.projectId);if(!p)fail('project-not-found')
  const id=JSON.stringify([k.projectId,k.botId,k.conversationId])
  const run=placing.get(id)??(async()=>{
   const r=await placeConversation({root:fs.realpathSync(p.path),dir:partitionOf(k),botId:k.botId,conversationId:k.conversationId,legacy})
   if(!r.ok){if(r.error==='merged')fail('workspace-merged');console.warn('[bot] 拉工作树失败',r.error);fail('workspace-failed')}
  })().finally(()=>placing.delete(id))
  placing.set(id,run);return run
 }
 function context(k:BotConversationKey,model?:string){
  const bot=d.repo.open({projectId:k.projectId,botId:k.botId}),p=d.projects().filter(p=>p.id===k.projectId)
  const engine=bot.identity.coordinatorCliId
  if(!isBuiltinAgentId(engine))fail('engine-unavailable')
  if(p.length!==1)fail('project-not-found')
  const root=fs.realpathSync(p[0].path),st=fs.statSync(root,{bigint:true}),physical=hash([k.projectId,String(st.dev),String(st.ino)]),prefs=getPrefs()
  if(!st.isDirectory())fail('project-not-found')
  // 干活的目录：新对话是它自己的工作树（botWorkspace.ts），老对话 / 非 git 项目是项目主目录。physical 仍认项目主目录
  const cwd=workspaceCwd(root,workspaceOf(k))
  return {stamp:hash([k,physical,cwd,bot.identity.revision,launchIdentity(engine,model),prefs.chatPermission,prefs.defaultSandbox]),physical,root,cwd,engine,name:bot.identity.name,mission:bot.identity.mission,brief:bot.projectBrief}
 }
 async function models(k:{projectId:string;botId:string}){
  const cli=d.repo.identityFor({projectId:k.projectId,botId:k.botId}).coordinatorCliId
  if(botTextTransport(cli))return textModelCatalog(cli)
  if(!isBuiltinAgentId(cli))fail('engine-unavailable')
  core??=await import('../agentChat/session.ts');const c=await core.phoneCatalogFor(cli)
  return {models:c.models,effortLevels:c.cliLevels,modelCatalog:c.state}
 }
 async function ready(k:{projectId:string;botId:string}){
  const cli=d.repo.identityFor({projectId:k.projectId,botId:k.botId}).coordinatorCliId
  if(botTextTransport(cli))return textReadiness(cli)
  if(!isBuiltinAgentId(cli))return 'unavailable' as const
  if(!(ACCOUNT_CLIS as readonly string[]).includes(cli))return 'unavailable' as const
  const r=await checkAuth(cli as AccountCli);return !r.installed||!r.status?'unavailable' as const:!r.status.loggedIn?'login' as const:'ready' as const
 }
 const offers=createToolProposals(k=>{const cx=context(k);return supportsTextPair(cx.engine)?planPolicy(cx.physical,d.roles()):undefined})
 const mayMove=(k:BotConversationKey,move:ConversationMove)=>mayMoveTextTarget(d.repo.identityFor({projectId:k.projectId,botId:k.botId}).coordinatorCliId,move)
 const tools=createBotToolConversation({
  context,mayMove,noteUser:d.noteUser,roles:d.savedRoles,place,workspace:k=>workspaceView(workspaceOf(k)),binding(k,destination){const cx=context(k);return hash([k,cx.physical,cx.engine,destination])},
  store:toolStore,transcript:d.store,
  async prepare(k,params){
   core??=await import('../agentChat/session.ts')
   const cx=context(k),r=await ready(k);if(r!=='ready')fail(r==='login'?'engine-login':'engine-unavailable')
   const catalog=await models(k),chosen=toolParams(catalog,params)
   const legacyCompatible=!!botTextTransport(cx.engine)
   const incarnation=legacyCompatible?null:launchIdentity(cx.engine)
   if(!legacyCompatible&&!incarnation?.[2])fail('engine-unavailable')
   const target=legacyCompatible?(await prepareTextTarget(cx.engine,chosen)).id:
    hash(['live-native',cx.engine,processIncarnation,incarnation])
   return {scope:target,params:chosen,durableResume:legacyCompatible}
  },
  port:{
   start(owner,params,w,takeover){const wc=webContents.fromId(owner);if(!wc||wc.isDestroyed()||!core)return {ok:false,error:'Bot owner unavailable'}
    const prefs=getPrefs(),cx=context(w.key!)
    const planning=supportsTextPair(cx.engine)?'\n\n'+textRoleNote(planningInstructions(planPolicy(cx.physical,d.roles()).roles,false,true)):''
    return core.startBotAgentSession(wc,{...params,roleContract:(params.roleContract??'')+planning,
      ...(getAdapter(params.cli)?.capabilities.sandboxLevels?.length?{sandbox:effectiveSandbox(prefs)}:{}),askFirst:true,skipApprovalHook:true},w,takeover)},
   leave:(id,k,resumable,hearing)=>core!.leaveBotCrew(id,k,resumable,hearing),left:(owner,k)=>core!.leftBotCrews(owner,k),
   send:(owner,id,text,params,note,wire,shown)=>core!.sendBotAgentMessage(owner,id,text,params,note,wire,shown),stop:id=>core!.stopAgentChatSession(id),interrupt:id=>{core!.queueStopAny(id)},view:id=>core!.readChatView(id),state:id=>core!.botAgentSessionState(id),
   crewOpen:id=>core!.botAgentCrewOpen(id),busy:id=>core!.agentSessionTurnInFlight(id),background:id=>core!.botAgentBackgroundOpen(id),resumed:(id,pane)=>core!.botAgentResumed(id,pane)
  },
  propose:offers.propose,proposal:offers.take,
  notify(owner,snapshot){const wc=webContents.fromId(owner);if(wc&&!wc.isDestroyed())wc.send('botTools:progress',snapshot)}
 })
 // ── 合回主线（botMerge.ts，P2）──
 function treeOf(k:BotConversationKey){
  const p=d.projects().find(p=>p.id===k.projectId);if(!p)fail('project-not-found')
  const w=workspaceOf(k);return {root:fs.realpathSync(p.path),w,testCmd:p.testCmd?.trim()||inferTestCmd(optionalText(path.join(p.path,'package.json')))}
 }
 async function mergeStatus(k:BotConversationKey){
  const {root,w,testCmd}=treeOf(k)
  return w?.kind==='tree'?botMergeStatus({root,workspace:w,testCmd}):null
 }
 const merging=new Set<string>()
 async function merge(owner:number,k:BotConversationKey,mountId:string):Promise<BotMergeResult>{
  const id=JSON.stringify([k.projectId,k.botId,k.conversationId])
  if(merging.has(id))fail('binding-conflict')
  const {root,w,testCmd}=treeOf(k);if(w?.kind!=='tree')fail('not-found')
  // 这一轮在跑 / 队伍在外就不合（bot-busy）。会话先不关：冲突、回归没过时它还得接着改
  tools.retire(owner,k,mountId,false)
  merging.add(id)
  try{
   const bot=d.repo.identityFor({projectId:k.projectId,botId:k.botId}),title=optionalTitle(()=>d.store.read(k,'observe')?.title)
   const r=await mergeBotWork({root,workspace:w,testCmd,message:(bot.name+(title?'：'+title:'')).slice(0,200),runTests:(c,cwd)=>runTests(c,cwd,k.projectId),
    // 主线已经前进、要删树了：先记下已合并（关会话时推给面板的快照要带上它，晚到的存档快照会被面板当旧的丢掉），
    // 再关会话（关不掉 = 刚好又忙起来了，树留着下次再收）
    beforeCleanup:(merged,mainline)=>{
     markMerged(partitionOf(k),k.conversationId,{kind:'merged',branch:w.branch,merged,mainline,cleaned:true})
     try{tools.retire(owner,k,mountId);return true}catch{return false}
    }})
   if(r.ok){
    // 成员的树（P4）：已合进主线、树里没改动的删掉，其余留着
    await cleanCrew({root,dir:partitionOf(k),conversationId:k.conversationId,mainline:r.merged}).catch(e=>console.warn('[bot] 收拾成员的树失败',e))
    // 主线已经前进：这时才整理记忆（P3），不挡合并。这个 Bot 用的 AI 有一次性调用才整理，没有就记 off
    const cli=bot.coordinatorCliId,runs=isBriefCli(cli)
    const merged={kind:'merged' as const,branch:w.branch,merged:r.merged,mainline:r.mainline,cleaned:r.cleaned}
    markMerged(partitionOf(k),k.conversationId,{...merged,memory:runs?{state:'running',at:Date.now()}:{state:'off'}})
    if(runs)void mergeMemory(k,root,merged,cli).then(memory=>{try{markMerged(partitionOf(k),k.conversationId,{...merged,memory})}catch(e){console.warn('[bot] 记不下记忆回执',e)}})
   }
   return r
  }finally{merging.delete(id)}
 }
 // ── 合回主线后的记忆提取（mergeMemory.ts，P3）：不抛，结果只写进回执 ──
 const memoryAbort=new AbortController()
 async function mergeMemory(k:BotConversationKey,root:string,m:{branch:string;merged:string},cli:import('../assistant/briefCli.ts').BriefCli){
  try{
   const scope={kind:'bot' as const,projectId:k.projectId,botId:k.botId},store=storeFor(scope)
   if(!store)return {state:'failed' as const,code:'store'}
   const bot=d.repo.open({projectId:k.projectId,botId:k.botId})
   // 这次合并改到、合完主线里还在的文件：出处只能从这里挑（mergeMemory.ts 文件头）
   const diff=await gitExec(root,['diff','--name-only','--diff-filter=d',m.merged+'^1',m.merged])
   const files=diff.ok?diff.out.split('\n').map(s=>s.trim()).filter(Boolean):[]
   const message=(await gitExec(root,['log','-1','--format=%B',m.merged])).out.slice(0,600)
   const entries=store.listEntries().map(e=>e.entry)
   const episodes=entries.filter(e=>e.type==='episodic').sort((a,b)=>b.created.localeCompare(a.created)).map(e=>e.body)
   const turns=(optionalRecord(()=>toolStore.read(k))?.view.turns??[]).filter(t=>!t.compact).map(t=>({role:t.role,text:t.text}))
   const acct=accountEnvFor(cli,undefined)
   if(!acct.ok)return {state:'failed' as const,code:'notLoggedIn'}
   const {oneShotRunner}=await import('../assistant/briefService.ts'),{isExternalChat}=await import('../assistant/service.ts')
   const run=oneShotRunner(cli,{system:MERGE_MEMORY_SYSTEM,taskName:()=>t('errCore.bot.mergeMemoryTask'),idPrefix:'bot-merge-memory',accountEnv:acct.env,timeoutMs:120_000})
   const inMain=new Set(files)
   return await extractMergeMemory({run,signal:memoryAbort.signal,store,scope,source:cli+':merge-'+m.merged.slice(0,9),
    external:isExternalChat(botChatKey(k)),inMainline:f=>inMain.has(f)},
    {bot:{name:bot.identity.name,mission:bot.identity.mission,brief:bot.projectBrief},merge:{branch:m.branch,merged:m.merged,message,files},turns,
     known:entries.filter(e=>e.type!=='episodic').map(e=>({type:e.type,title:e.title})),episodes})
  }catch(e){console.warn('[bot] 合并后整理记忆失败',e);return {state:'failed' as const,code:'other'}}
 }
 // ── 成员的树从派活那位的分支拉、验收后合回去（botCrewTree.ts，P4 + 补缺口）──
 const nameOf=(k:BotConversationKey)=>{try{return d.repo.identityFor({projectId:k.projectId,botId:k.botId}).name}catch{return 'Bot'}}
 const sameKey=(a:BotConversationKey,b:BotConversationKey)=>a.projectId===b.projectId&&a.botId===b.botId&&a.conversationId===b.conversationId
 const relIn=(p:{path:string},cwd:string)=>isolatedRelOf(cwd,p.path)??isolatedRelOf(cwd,fs.realpathSync(p.path))
 /** 从某个会话沿上级链找到它所属的 Bot（只认主进程会话表，不信渲染层）：Bot 对话的键、这个会话自己的目录与角色名。认不出 = null */
 async function crewLead(id:string){
  core??=await import('../agentChat/session.ts')
  const me=core.planCardSessionForHost(id);if(!me)return null
  const briefs=new Map(core.listSessionBriefs(me.senderId).map(b=>[b.id,b]))
  const self=briefs.get(id);let cur=self
  for(let i=0;cur&&cur.owner!=='bot'&&i<8;i++)cur=cur.parentId?briefs.get(cur.parentId):undefined
  const key=cur?.owner==='bot'?cur.botKey:undefined
  return key&&self?{key,cwd:self.cwd,role:self.role??self.id,isBot:self.owner==='bot'}:null
 }
 /** 派活那位干活的树：Bot 自己就是它的树；成员在登记过的成员树里就是那棵，不在（比如主目录里的复核者）退回 Bot 的树 */
 function leadTree(k:BotConversationKey,p:{path:string},w:{rel:string;branch:string},lead:{cwd:string;role:string;isBot:boolean}){
  const up=lead.isBot?undefined:crewAt(partitionOf(k),k.conversationId,relIn(p,lead.cwd))
  return up?{tree:up,message:t('errCore.bot.crewSubCheckpoint',{role:lead.role})}:{tree:w,message:t('errCore.bot.crewCheckpoint',{name:nameOf(k)})}
 }
 setCrewStarter(async(k,projectPath)=>{
  const p=d.projects().find(p=>p.id===k.projectId);if(!p)return {ok:false,error:'project-not-found'}
  let root:string,given:string
  try{root=fs.realpathSync(p.path);given=fs.realpathSync(projectPath)}catch{return {ok:false,error:'project-not-found'}}
  // Bot 身份是渲染层递来的：只认这个 Bot 自己的项目
  if(given!==root)return {ok:false,error:'project-mismatch'}
  const w=workspaceOf(k);if(w?.kind!=='tree')return null
  let from={tree:w as {rel:string;branch:string},message:t('errCore.bot.crewCheckpoint',{name:nameOf(k)})}
  // 成员往下派：via 只是线索，向上核对它真是这个 Bot 这段对话的人
  if(k.via){
   const lead=await crewLead(k.via)
   if(!lead||lead.isBot||!sameKey(lead.key,k))return {ok:false,error:'not-this-bot'}
   from=leadTree(k,p,w,lead)
  }
  const s=await crewBase(root,from.tree,from.message)
  return s.ok?{ok:true,base:s.base,note:c=>{try{noteCrew(partitionOf(k),k.conversationId,c)}catch(e){console.warn('[bot] 记不下成员的树',e)}}}:s
 })
 /** 给派活那位看的合并结果（team_send accept 的回执；用户在面板上验收的，宿主转告） */
 const crewNote=(r:CrewMerge,role:string,into:string,crew:string):string=>
  r.state==='merged'?`已把 \`${role}\` 的改动合进你的分支 \`${into}\`（${r.files} 个文件），你的工作树里就看得到；它的树留到合回主线时再收。` // i18n-allow: 回给 AI 的工具结果
  :r.state==='nothing'?`\`${role}\` 的分支上没有新改动，没往你的分支合东西。` // i18n-allow: 回给 AI 的工具结果
  :r.state==='conflict'?`\`${role}\` 的改动和你分支上的改动冲突（${r.files.join('、')}），没合，两边都没动。用 team_send（action: reject）退回给它：让它在自己的工作树里先 \`git merge ${into}\`，解完冲突再交付。` // i18n-allow: 回给 AI 的工具结果
  :`没能把 \`${role}\` 的改动合进你的分支（${r.error}），它的改动还在分支 \`${crew}\` 上。告诉用户。` // i18n-allow: 回给 AI 的工具结果
 /** 同一件事在面板卡片上怎么写（界面语言） */
 const crewShown=(r:CrewMerge,role:string)=>r.state==='merged'?t('teamUi.msg.crewMerged',{role,files:r.files})
  :r.state==='conflict'?t('teamUi.msg.crewConflict',{role,files:r.files.join(', ')}):t('teamUi.msg.crewMergeFailed',{role})
 async function crewAccepted(parentId:string,memberId:string,role:string){
  const lead=await crewLead(parentId);if(!lead)return
  const k=lead.key,p=d.projects().find(p=>p.id===k.projectId),w=workspaceOf(k)
  if(!p||w?.kind!=='tree')return
  const cwd=core!.planCardSessionForHost(memberId)?.cwd;if(!cwd)return
  const crew=crewAt(partitionOf(k),k.conversationId,relIn(p,cwd));if(!crew)return
  const into=leadTree(k,p,w,lead)
  const r=await mergeCrewBack({root:fs.realpathSync(p.path),w:into.tree,crew,memberMessage:t('errCore.bot.crewDelivery',{role}),checkpointMessage:into.message,
   mergeMessage:t('errCore.bot.crewMerge',{role,branch:crew.branch})})
  if(r.state!=='merged'&&r.state!=='nothing')console.warn('[bot] 成员的改动没合回派活那位的分支',role,r)
  return {r,note:crewNote(r,role,into.tree.branch,crew.branch)}
 }
 // 验收消息同步分发：派活那位发的、用户在面板上点的都走这里。派活那位自己发的，team_send 等这份结果写进回执；
 // 用户点的没有回执可写，合完由宿主转告派活那位（不然冲突时它不知道要退回）
 const crewMerges=new Map<string,Promise<string|undefined>>()
 const offCrewLedger=onTeamMessage((_p,env,task)=>{
  if(env.type!=='accept'||task.state!=='accepted')return
  const role=task.role??env.task
  const run=crewAccepted(env.parent,env.task,role).then(x=>{
   if(!x)return undefined
   if(env.from!==env.parent&&x.r.state!=='nothing')core?.queueTeamMessage(env.parent,'down',{role:'',task:env.parent,type:'revise',change:crewShown(x.r,role),
    note:`用户在面板上直接验收了 \`${role}\`。${x.note}`}) // i18n-allow: 发给 AI 的原文
   return x.note
  }).catch(e=>{console.warn('[bot] 合回成员的改动失败',e);return undefined})
  crewMerges.set(env.task,run)
  void run.finally(()=>{const t=setTimeout(()=>{if(crewMerges.get(env.task)===run)crewMerges.delete(env.task)},60_000);t.unref()})
 })
 setAcceptFollowUp(id=>crewMerges.get(id))
 const queries=createBotPaneQueries<WebFrameMain>()
 async function mountPane(w:WebContents,f:WebFrameMain|null,k:BotConversationKey,pane:BotToolPane){
  const alive=()=>!!f&&!f.detached&&!w.isDestroyed()&&w.mainFrame===f
  if(!f||!alive()||!validBotToolPane(pane))fail('binding-conflict')
  const cx=context(k)
  const confirmed=await queries.query(w.id,f,k,pane,q=>f.send('botTools:paneQuery',q))
  if(!confirmed||!alive()||context(k).stamp!==cx.stamp)fail('binding-conflict')
  let planNodeId:string|undefined
  try{if(pane.nodeId&&pane.frameId)planNodeId=botCanvasPlanNode(app.getPath('userData'),cx.root,k,pane.nodeId,pane.frameId)}
  catch{fail('binding-conflict')}
  return tools.mount(w.id,k,pane,alive,planNodeId)
 }
 // 窗口收了，成员也跟着停（session.ts 的 killAgentChatSessionsForWebContents）：留着等接手的一并忘掉
 const cancelOwner=(owner?:number)=>{queries.drop(owner);tools.cancelOwner(owner);dropCrews(owner)}
 const recheck=setInterval(()=>tools.revalidate(),1000);recheck.unref()
 return {...tools,mountPane,mergeStatus,merge,workspace:(k:BotConversationKey)=>workspaceView(workspaceOf(k))??null,paneReply:queries.reply,ready,models,cancelOwner,
  // A named worker follows the same rule, but only its own send path writes the transcript: let the tool record keep up.
  mayMoveForWorker(k:BotConversationKey,move:ConversationMove){if(!mayMove(k,move))return false;tools.rememberTarget(k,move.from);return true},
  dispose(){clearInterval(recheck);memoryAbort.abort();cancelOwner();offCrewLedger();setCrewStarter(null);setAcceptFollowUp(null)},
  approve(owner:number,k:BotConversationKey,mountId:string,id:string,decision:unknown,scope:unknown){const idInUse=tools.requestSession(owner,k,mountId);return idInUse?core!.resolveBotAgentApproval(owner,idInUse,id,decision,scope):{ok:false}},
  answer(owner:number,k:BotConversationKey,mountId:string,id:string,status:unknown,value:unknown,passcode?:unknown){const idInUse=tools.requestSession(owner,k,mountId);return idInUse?core!.answerBotAgentCard(owner,idInUse,id,status,value,passcode):{ok:false}}}
}

const optionalText=(f:string)=>{try{return fs.readFileSync(f,'utf8')}catch{return null}}
const optionalRecord=<T,>(f:()=>T|null)=>{try{return f()}catch{return null}}
const optionalTitle=(f:()=>string|undefined)=>{try{return f()?.trim()}catch{return undefined}}
/** 项目的回归命令：用户自己在项目设置里写的（或 package.json 推断的），在整合树里跑；30 分钟不出结果按没过。
 *  经 runManagedTask 准入（项目归属、真实 close 才释放）；自成进程组，超时 / 撤销连 sh 起的子孙一起停 */
function runTests(cmd:string,cwd:string,projectId:string):Promise<{ok:boolean;output:string}>{
 return runManagedTask({id:'project-bot-merge-tests:'+randomUUID(),windowId:null,projectId,name:t('settings.pane.kind.botConversation'),
  cost:{cpu:2,memoryBytes:1024**3},
  start:async signal=>{
   let out='';const keep=(b:Buffer)=>{out=(out+b.toString()).slice(-8000)}
   // shell:true = macOS / Linux 的 /bin/sh -c、Windows 的 cmd.exe；Windows 没有进程组，停的时候按进程树收
   const win=process.platform==='win32'
   const child=spawn(cmd,{shell:true,cwd,env:{...process.env,CI:'1'},stdio:['ignore','pipe','pipe'],detached:!win,windowsHide:true})
   const stop=()=>{if(win){if(shouldTreeKill(child))killProcessTree(child.pid!);return}try{process.kill(-child.pid!,'SIGTERM')}catch{try{child.kill('SIGTERM')}catch{}}}
   const timer=setTimeout(()=>{out+='\n[TAVO] timeout: 30 min';stop()},30*60_000)
   signal.addEventListener('abort',stop,{once:true})
   child.stdout!.on('data',keep);child.stderr!.on('data',keep)
   const result=new Promise<{ok:boolean;output:string}>(resolve=>{
    const done=(r:{ok:boolean;output:string})=>{clearTimeout(timer);signal.removeEventListener('abort',stop);resolve(r)}
    child.on('error',e=>done({ok:false,output:String(e)}))
    child.on('close',code=>done({ok:code===0,output:out}))
   })
   return {result,completed:result.then(()=>{})}
  }})
}
