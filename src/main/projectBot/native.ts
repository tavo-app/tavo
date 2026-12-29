import {setScopeDeps} from '../assistant/scopes.ts'
import {botSessionConversation} from '../agentChat/botSession.ts'
import {createNativeBotTools} from './nativeToolConversation.ts'
import {botParentResolver,createBotEpisodes} from './botEpisodes.ts'
import {heirOf,leftCrew} from '../agentChat/botCrew.ts'
import {worktreeBranch,worktreePath} from '../../shared/teamWorktree.ts'
import {previewClaudeFileProfile} from '../../../resources/agent-hooks/claude-fixed-preflight.mjs'
import path from 'node:path'
import {claudeAdapter} from '../agentChat/adapters/claude.ts'
import {nodeRunner} from '../nodeBin.ts'
import {supportsClaudeFile} from '../../shared/botClaudeFile.ts'
import {createOrchestrationRegistry,textCoordinator,textWorker,type TextRuntimePort} from './orchestrationPorts.ts'
import {TEXT_PAIR_ENGINE} from '../../shared/botTextTransport.ts'
import {createScopedTextHost} from './scopedTextHost.ts'
import {createTextScopeLedger} from './scopedTextLedger.ts'
import {createPlannedWork,planPolicy} from './plannedWork.ts'
import {createClaudeFiles} from './claudeFileService.ts'
import {tm} from '../../shared/i18n/current.ts'
import {createNativeSubscription} from './nativeSubscription.ts'
import {readBatchHistory} from './batchHistory.ts'
import {createWorkflowLibrary} from './workflowLibrary.ts'
import {createBotRehearsal} from './rehearsalStore.ts'
import {createProjectBotMemory} from './projectMemory.ts'
import {migrateLegacyBotMemory} from './memoryMigrate.ts'
import {storeFor} from '../assistant/scopes.ts'
import {readCompletedRelayMemoryDelivery,readRetainedMemorySource} from './relayExecution.ts'
import {createHash,randomUUID} from 'node:crypto'
import {runManagedTask} from '../runtime/sessionStartup.ts'
import {FILL_TASK_COST} from '../wiki/indexJob.ts'
import type {BotConversationKey} from '../../shared/botConversation.ts'
import {createRelayBindingService} from './relayBindingService.ts'
import {narrowRelayRoles} from './relayBindingStore.ts'
import {listRelayClaudeProfiles,inspectRelayClaudeProfile,inspectRelayClaudePreflight} from './relayClaudePreflightNative.ts'
import {existsSync,statSync} from 'node:fs'
import {realpath,stat} from 'node:fs/promises'
import {readConversationTimeline} from './conversationTimeline.ts'
import {createBotToolStore} from './toolConversationStore.ts'
import {botTurnsForPhone} from './phoneHistory.ts'
import {createStatCache} from '../statCache.ts'
import type {Turn} from '../../shared/chatReduce.ts'
import {projectNative,projectFile,projectHosted} from './timelineProjection.ts'
import {readFileLedger} from './claudeFileLedger.ts'
import {boundedLegacyIdentity, readSubscriptionReceipt} from './subscriptionHistory.ts'
import {createRelayPreflightRequests} from './relayPreflightRequests.ts'
import { app, nativeImage, webContents, type WebContents } from 'electron'
import { createRelayCoordinator } from './relayCoordinator.ts'
import { registerRelayExecutionIpc } from './relayIpc.ts'
import { projectBotWorkerReadiness } from './relayWorkerHost.ts'
import { loadRoles, readRolesSnapshot, readRelayRolesForBinding, readTextRolesForPlan } from '../roles/roles'
import { createConversationStore } from './conversationStore.ts'
import { createConversationService } from './conversationService.ts'
import { currentLangValue } from '../../shared/i18n/current.ts'
import type { BotKey } from '../../shared/projectBot.ts'
import type { BotReply } from '../../shared/projectBot.ts'
import { guardedHandle, guardedOn } from '../ipcGuard'
import { getAdapter } from '../agentChat/adapters/index.ts'
import { knownBotEngine } from './botEngine.ts'
import { onTeamMessage } from '../teamLedger.ts'
import { scopedArchive } from '../chatHistory/shelfCrewArchive.ts'
import { deliveredFile } from '../chatHistory/conversationAssetStore.ts'
import { validOrigin, type CrewArchive, type CrewFileRef } from '../../shared/shelfCrew.ts'
import type { AssetResult } from '../../shared/assetTransfer.ts'
import { BotStoreError, createBotRepository } from './identityStore.ts'
import { createBotLedgerBindings, type ApprovedBotBatch, type BotEvidenceHandle } from './ledgerBinding.ts'
import { validBotPng } from './avatarInput.ts'

type Projects = () => readonly { id: string; name: string; path: string }[]
function normalizeAvatar(src: Uint8Array): Uint8Array {
  const dim = validBotPng(src)
  if (!dim) throw new BotStoreError('invalid-avatar')
  try {
    let img = nativeImage.createFromBuffer(Buffer.from(src), { scaleFactor: 1 })
    const size = img.getSize()
    if (img.isEmpty() || size.width !== dim.width || size.height !== dim.height) throw new Error()
    const edge = Math.max(size.width, size.height)
    if (edge > 256)
      img = img.resize({
        width: Math.max(1, Math.round((size.width * 256) / edge)),
        height: Math.max(1, Math.round((size.height * 256) / edge)),
        quality: 'best'
      })
    return img.toPNG()
  } catch {
    throw new BotStoreError('invalid-avatar')
  }
}
function result<T>(fn: () => T): BotReply<T> {
  try {
    return { ok: true, value: fn() }
  } catch (e) {
    return { ok: false, code: e instanceof BotStoreError ? e.code : 'storage-failed' }
  }
}

function nativeServices(projects: Projects, projectSnapshot: Projects) {
  const repository = (source: Projects) => createBotRepository({
    userData: app.getPath('userData'),
    projects: source,
    knownEngine: (id) => knownBotEngine(id, getAdapter),
    normalizeAvatar
  })
  const repo = repository(projects)
  // Proposal and history verification also resolve the project indirectly via their store.
  // Keep those reads on the non-repairing registry, too; ordinary Bot flows retain the original.
  const diagnosticStore = createConversationStore(repository(projectSnapshot),false)
  let links: ReturnType<typeof createBotLedgerBindings> | undefined
  const store = createConversationStore(repo)
  // 经历层：成员的派工 / 交付 / 验收 / 退回、用户在 Bot 对话里的原话 → 那个 Bot 自己的召回库（只订阅，不改 session.ts 的 routeTeamMessage）
  const episodes=createBotEpisodes({
    resolve:botParentResolver({heirOf,conversation:botSessionConversation,leftKey:id=>leftCrew(id)?.key}),
    retain:async(scope,input)=>(await import('../assistant/service')).retainInScope(scope,input),
    now:Date.now,
    branch(project,task){
      if(!task.batchId||!task.role)return undefined
      const rel=worktreePath(task.batchId,task.role)
      return rel&&existsSync(path.join(project,rel))?worktreeBranch(task.batchId,task.role)??undefined:undefined
    }
  })
  const stopEpisodes=onTeamMessage(episodes.onTeamMessage)
  const tools=createNativeBotTools({repo,store,projects:projectSnapshot,roles:readTextRolesForPlan,savedRoles:loadRoles,noteUser:episodes.noteUser})
  const workflows=createWorkflowLibrary({partition:repository(projectSnapshot).projectPartition,roles:()=>readRolesSnapshot().map(r=>r.id)})
  // 记忆范围的 Bot 半接线（助理半在 assistant/service.ts）：会话 → 哪个 Bot、Bot → 私有分区目录、项目 → 根目录（每轮注入核对出处用）。
  setScopeDeps({botKey:botSessionConversation,partition:repository(projectSnapshot).projectPartition,projectPath:id=>projectSnapshot().find(p=>p.id===id)?.path,
    // Bot 的库第一次打开（不论是右挂「记忆」页、每轮注入还是旧经验读取）就迁旧经验；迁过有 marker，不重复
    opened:(scope,store)=>{if(scope.kind==='bot')migrateLegacyBotMemory(repository(projectSnapshot).projectPartition({projectId:scope.projectId,botId:scope.botId}),store)}})
  const rehearsal=createBotRehearsal({source:diagnosticStore,roles:readRolesSnapshot})
  // 旧经验 memory.json → 统一记忆：每个 Bot 分区第一次被用到时迁一次（marker 在分区里，旧文件保留）；失败只记日志不挡 Bot
  const migrating=new Set<string>()
  const withMigration=(partitionOf:(k:BotKey)=>string)=>(k:BotKey)=>{
    const dir=partitionOf(k),id=`${k.projectId}\0${k.botId}`
    if(!migrating.has(id)){
      migrating.add(id)
      try{
        const s=storeFor({kind:'bot',projectId:k.projectId,botId:k.botId})
        if(s)migrateLegacyBotMemory(dir,s)
        else migrating.delete(id) // 接线 / 目录还没好：下次再试
      }catch(e){console.error('[memory] 旧 Bot 经验迁移出错：',e instanceof Error?e.message:e)}
    }
    return dir
  }
  const memory = createProjectBotMemory({
    partition:withMigration(repository(projectSnapshot).projectPartition),
    delivery:k=>readCompletedRelayMemoryDelivery(diagnosticStore,k),
    sourceTitle:(k,source)=>readRetainedMemorySource(diagnosticStore,k,source),
    // Claude's login scope and ET's mutable credential DB are not fixed outbound recipients.
    // Keep these sources local; do not turn an old transcript header into a future export permit.
    fixedSourceRecipient:()=>null
  })
  const execution = createRelayCoordinator({
    store,
    readiness: (_k, p) => projectBotWorkerReadiness(p, loadRoles()),
    // Text-only temporary workers cannot implement the built-in roles’ workspace contracts.
    // Do not advertise an executable provider or borrow an ordinary chat parent.
    ownerById: (id) => webContents.fromId(id) ?? null
  })
  const physicalStamp=(id:string,dev:bigint,ino:bigint)=>createHash('sha256').update(JSON.stringify([id,String(dev),String(ino)])).digest('hex')
  function physicalProject(projectId:string){
    const ps=projectSnapshot().filter(p=>p.id===projectId)
    if(ps.length!==1)return null
    const root=ps[0].path,st=statSync(root,{bigint:true})
    if(!st.isDirectory()||st.ino<=0n)return null
    // Same physical project after a rename is not a new one; substituting a different root is.
    const projectStamp=physicalStamp(projectId,st.dev,st.ino)
    return {project:JSON.stringify([root,String(st.dev),String(st.ino)]),projectStamp}
  }
  function diagnosticContext(k:BotConversationKey){
    const revision=execution.unstartedConfirmedRevision(k, diagnosticStore)
    if(!revision)return null
    const physical=physicalProject(k.projectId)
    return physical && {revision,...physical}
  }
  const legacyIdentity=boundedLegacyIdentity(async projectId=>{
    const matches=()=>projectSnapshot().filter(p=>p.id===projectId)
    const before=matches()
    if(before.length!==1)return null
    const root=before[0].path,st=await stat(root,{bigint:true}),after=matches()
    if(!st.isDirectory()||st.ino<=0n||after.length!==1||after[0].path!==root)return null
    const rolesStamp=narrowRelayRoles(readRelayRolesForBinding())
    return rolesStamp?{projectStamp:physicalStamp(projectId,st.dev,st.ino),rolesStamp}:null
  })
  const subscription=createNativeSubscription({
    runner:nodeRunner([]),platform:process.platform,
    script:path.join(app.isPackaged?process.resourcesPath:path.resolve(__dirname,'../../resources'),'agent-hooks','native-subscription-run.mjs'),
    context(k){
      const cx=diagnosticContext(k);if(!cx)return null
      const proposal=diagnosticStore.readRelayDraft(k);if(!proposal||proposal.revision!==cx.revision)return null
      return {dir:diagnosticStore.relayExecutionDirectory(k),stamp:cx.projectStamp,proposal,
        nativeCoordinator:getAdapter(repository(projectSnapshot).identityFor({projectId:k.projectId,botId:k.botId}).coordinatorCliId)===claudeAdapter,
        roles:readRelayRolesForBinding(),lang:currentLangValue()}
    }
  })
  const claudeFiles=createClaudeFiles({
    preflight:previewClaudeFileProfile,
    admit:(owner,projectId,signal,work)=>runManagedTask({id:'project-bot-claude-file:'+randomUUID(),windowId:owner,projectId,
      name:tm('botInspector.claudeFile.delivery'),cost:FILL_TASK_COST,interactive:true,signal,
      start:async grant=>{const result=work(grant);return {result,completed:result.then(()=>{},()=>{})}}}),
    runner:nodeRunner([]),platform:process.platform,script:path.join(app.isPackaged?process.resourcesPath:path.resolve(__dirname,'../../resources'),'agent-hooks','claude-fixed-run.mjs'),
    alive:id=>{const w=webContents.fromId(id);return !!w&&!w.isDestroyed()},exclusive:k=>subscription.assertCanUseHosted(k),
    context(k){const cx=diagnosticContext(k);if(!cx)return null
      const proposal=diagnosticStore.readRelayDraft(k),matches=projectSnapshot().filter(x=>x.id===k.projectId)
      if(!proposal||proposal.revision!==cx.revision||matches.length!==1)return null
      return {dir:diagnosticStore.relayExecutionDirectory(k),projectRoot:matches[0].path,stamp:cx.projectStamp,proposal,
        engine:repo.identityFor({projectId:k.projectId,botId:k.botId}).coordinatorCliId,roles:readRelayRolesForBinding(),lang:currentLangValue()}}
  })
  const owner=(id:number)=>webContents.fromId(id)??null
  const checks=createRelayPreflightRequests<WebContents>({
    owner,context(k){const c=diagnosticContext(k);return c&&{...c,roles:readRolesSnapshot().filter(r=>r.id==='builder'||r.id==='inspector')}},
    async inspect(rev,roles,signal){return inspectRelayClaudePreflight(rev,roles,signal)}
  })
  const bindings=createRelayBindingService<WebContents>({
    owner,profiles:listRelayClaudeProfiles,evidence:inspectRelayClaudeProfile,
    context(k){const c=diagnosticContext(k);if(!c)return null
      return {revision:c.revision,projectStamp:c.projectStamp,roleStamp:narrowRelayRoles(readRelayRolesForBinding()),
        dir:diagnosticStore.relayExecutionDirectory(k)}}
  })
  const botKey = (k: BotKey) => ({ projectId: k?.projectId, botId: k?.botId })
  // An ordinary chat-capable CLI is NOT automatically admitted to orchestrated work.
  const runtime:TextRuntimePort={
    target:async(id,p)=>(await (await import('./textRuntime')).prepareTextTarget(id,p)).id,
    run:async(...a)=>(await import('./textRuntime')).runText(...a)
  }
  const registry=createOrchestrationRegistry([textCoordinator(TEXT_PAIR_ENGINE,runtime)],[textWorker(TEXT_PAIR_ENGINE,runtime)])
  const engineOf=(k:BotConversationKey)=>repo.identityFor(botKey(k)).coordinatorCliId
  function conversationPolicy(k:BotConversationKey){
    if(!registry.coordinator(engineOf(k)))throw new BotStoreError('text-worker-unsupported')
    const physical=physicalProject(k.projectId);if(!physical)throw new BotStoreError('project-not-found')
    return planPolicy(physical.projectStamp,readTextRolesForPlan())
  }
  /** 这段对话派出去的真成员：派过谁、交了什么。归属只认花名册里的 origin（哪个 Bot 的哪段对话），会话重开、会话号重数都还在 */
  async function crew(k:BotConversationKey):Promise<{root:string;archive:CrewArchive}>{
    repo.identityFor(botKey(k))
    const origin={moduleId:k.botId,historyKey:k.conversationId},hit=projectSnapshot().filter(p=>p.id===k.projectId)
    if(!validOrigin(origin))throw new BotStoreError('invalid-input')
    if(hit.length!==1)throw new BotStoreError('project-not-found')
    const root=await realpath(hit[0].path)
    return {root,archive:await scopedArchive(root,origin,[])}
  }
  async function crewFile(k:BotConversationKey,ref:CrewFileRef):Promise<AssetResult<{path:string}>>{
    // 到用时才取：它静态引 projects.ts，而 projects.ts 引本文件
    const {openableFile}=await import('../chatHistory/conversationAssetsIpc'),{root,archive}=await crew(k)
    return deliveredFile(root,archive,ref,openableFile)
  }
  const textWork=createPlannedWork({
    store,workerConfig:{roster:readTextRolesForPlan,catalog:async e=>(await import('./textRuntime')).textModelCatalog(e)},memoryRevision:k=>memory.read(botKey(k)).revision,memberRecall:memory.memberFacts,lang:currentLangValue,policy:conversationPolicy,registry,route:k=>engineOf(k)
  })
  const scopes=createScopedTextHost({ledger:createTextScopeLedger(repo.projectPartition),
    policy:k=>{const engine=engineOf(k);if(!registry.coordinator(engine))throw new BotStoreError('text-worker-unsupported')
      const root=physicalProject(k.projectId);if(!root)throw new BotStoreError('project-not-found')
      return {engine,physical:root.projectStamp,...planPolicy(root.projectStamp,readTextRolesForPlan())}},
    target:async(e,p)=>(await import('./textRuntime')).resolveTextScopeTarget(e,p)})
  const chat = createConversationService({
    workflows,scopes,scopedWork:textWork,markReview:store.markReview,
    planning:k=>{const coordinator=registry.coordinator(engineOf(k));return coordinator?{...conversationPolicy(k),coordinator}:undefined},
    store,
    // No installed transport pins the recipient through the provider request. Local draft quotes
    // are local pointers beside the composer; accepting them never attaches model context.
    profile: (k) => {
      const v = repo.open(botKey(k))
      return {
        engine: v.identity.coordinatorCliId,
        name: v.identity.name,
        mission: v.identity.mission,
        brief: v.projectBrief,
        lang: currentLangValue()
      }
    },
    ready: async (cli) => (await import('./textRuntime')).textReadiness(cli),
    target: async (cli, params) => (await (await import('./textRuntime')).prepareTextTarget(cli, params)).id,
    mayMove: tools.mayMoveForWorker,
    run: async (...a) => (await import('./textRuntime')).runText(...a)
  })
  // Destruction must release every owned worker even when one private history file is damaged.
  // Never print an artifact, path, account or conversation payload to the diagnostic log.
  function revokeExecution(id?: number) {
    textWork.revoke(id)
    claudeFiles.revoke(id)
    bindings.revoke(id)
    checks.revoke(id)
    try { execution.cancelOwner(id) } catch { console.warn('[projectBot] execution history unavailable during cleanup') }
  }
  const watched = new WeakSet<WebContents>()
  function watch(w: WebContents) {
    if (watched.has(w)) return
    watched.add(w)
    const id = w.id,
      cancel = () => { try { chat.cancelOwner(id);tools.cancelOwner(id) } finally { revokeExecution(id) } }
    w.on('did-start-navigation', details => {
      if (details.isMainFrame && !details.isSameDocument) cancel()
    })
    w.on('render-process-gone', cancel)
    w.once('destroyed', cancel)
  }
  // Lazy: registering or opening an identity must not subscribe, start a coordinator, or read chat.
  async function observeApproved(proof: ApprovedBotBatch) {
    const s = await import('../agentChat/session')
    links ??= createBotLedgerBindings({
      repo,
      projects,
      subscribe: onTeamMessage,
      liveParent(id) {
        // Reuse the native live incarnation only, not any room scope, access or approval.
        const live = s.sessionRoomIdentity(id),
          p = s.planCardSessionForHost(id),
          cli = s.agentSessionCli(id)
        if (!live || !p || !cli || live.senderId !== p.senderId) return null
        return { sessionId: live.sessionId, sessionEpoch: live.sessionEpoch, senderId: live.senderId, cwd: p.cwd, cli }
      }
    })
    return links.attachApproved(proof)
  }
  const readHistory=(k:BotConversationKey,scope:unknown,cursor:unknown)=>readBatchHistory({store:diagnosticStore,legacyIdentity,liveFileRole:claudeFiles.liveRole},k,scope,cursor)
  function timeline(owner:number,k:BotConversationKey,cursor:unknown){
    return readConversationTimeline({history:(key,c)=>readHistory(key,'conversation',c),proposal:diagnosticStore.readRelayDraft,origins:diagnosticStore.relayOrigins,
      async facts(key,row,rev,current){
        const dir=diagnosticStore.relayExecutionDirectory(key)
        if(row.batch.kind==='hosted')return projectHosted(execution.transcriptRun(dir,key,rev))
        if(row.batch.kind==='subscription'){
          if(current){
            const v=await subscription.act(key,rev,'view')
            if(!v.batch)throw new BotStoreError('binding-conflict')
            return projectNative(v.batch,v.available)
          }
          return projectNative(await readSubscriptionReceipt(dir,key,rev,()=>legacyIdentity(key.projectId)),false)
        }
        const ledger=readFileLedger(dir,key,rev)
        if(!ledger)throw new BotStoreError('not-found')
        const live=claudeFiles.liveRole(key,rev),claimed=claudeFiles.claimedRole(key,rev)
        const snapshot=ledger.snapshot(live)
        // Only the current, already-created review needs policy eligibility. No profile scan to render history.
        const eligible=current&&snapshot.phase==='review'&&claudeFiles.view(owner,key,rev).available
        return projectFile(snapshot,claimed,eligible)
      }},k,cursor)
  }
  // 手机看历史：只读，两份存档任何一份坏了 / 没有，另一份照样给。手机约每秒来读一次，文件没变就不重新解析
  const phoneRepo=repository(projectSnapshot),phoneTools=createBotToolStore(k=>phoneRepo.projectPartition({projectId:k.projectId,botId:k.botId}))
  const phoneTurns=createStatCache<Turn[]>({max:4,idleMs:60_000})
  function historyForPhone(k:BotConversationKey,live:boolean):Turn[]|null {
    const bot={projectId:k.projectId,botId:k.botId}
    try{
      const part=phoneRepo.projectPartition(bot),talks=phoneRepo.conversationDirectory(bot)
      const stamps=[path.join(part,'native-'+k.conversationId+'.json'),...(talks?[path.join(talks,k.conversationId+'.jsonl')]:[])].flatMap(f=>{const s=statSync(f,{throwIfNoEntry:false});return s?[s]:[]})
      if(!stamps.length)return null
      const id=JSON.stringify([part,k.conversationId,live]),stamp={mtimeMs:stamps.reduce((n,s)=>n+s.mtimeMs,0),size:stamps.reduce((n,s)=>n+s.size,0)}
      const hit=phoneTurns.get(id,stamp);if(hit)return hit
      const part1=<T>(read:()=>T|null):T|null=>{try{return read()}catch{return null}}
      const turns=botTurnsForPhone(part1(()=>diagnosticStore.read(k,'observe')),part1(()=>phoneTools.read(k)),live)
      phoneTurns.set(id,stamp,turns)
      return turns
    }catch{return null} // 项目 / Bot 已经不在，或编号是编的
  }
  return {
    repo, timeline,tools,historyForPhone,
    store,
    readHistory,
    chat,
    // 旧版经验面板的 collect / change 已随面板下线（主进程没人调）：这里只给还在用的几样
    memory:{read:memory.read,reference:memory.reference,context:memory.context,memberFacts:memory.memberFacts},
    workflows,rehearsal,
    execution,
    checks,
    bindings,
    subscription,claudeFiles,textWork,scopes,
    crew,crewFile,
    watch,
    ready: async (k: BotKey) => {
      const cli = repo.identityFor(botKey(k)).coordinatorCliId
      return tools.ready(k)
    },
    models: async (k: BotKey) => {
      const cli = repo.identityFor(botKey(k)).coordinatorCliId
      return tools.models(k)
    },
    observeApproved,
    // Editing the private brief must not repair or mutate the separate project registry.
    updateProjectBrief: repository(projectSnapshot).updateProjectBrief,
    updateIdentity: repository(projectSnapshot).updateIdentity,
    dispose: () => {
      revokeExecution()
      try { chat.cancelOwner();tools.dispose() } finally {
        links?.dispose()
        stopEpisodes()
        // 每个 Bot 的召回库句柄（assistant/service.ts 的 ragMemoryAt 开的）一并关掉
        void import('../assistant/service').then(m=>m.closeBotRecallHandles()).catch(e=>console.warn('[memory] 关 Bot 召回库出错：',e instanceof Error?e.message:e))
      }
    }
  }
}
async function asyncResult<T>(fn: () => Promise<T>): Promise<BotReply<T>> {
  try {
    return { ok: true, value: await fn() }
  } catch (e) {
    return { ok: false, code: e instanceof BotStoreError ? e.code : 'storage-failed' }
  }
}
let services: ReturnType<typeof nativeServices> | undefined
export function registerProjectBotHandlers(projects: Projects, projectSnapshot: Projects): void {
  const s = nativeServices(projects, projectSnapshot)
  services = s
  app.once('will-quit', () => s.dispose())
  guardedHandle('projectBot:create', (_e, d) => result(() => s.repo.create(d)))
  guardedHandle('projectBot:list', (_e, id) => result(() => s.repo.list(id)))
  guardedHandle('projectBot:open', (_e, k) => result(() => s.repo.open(k)))
  // Only a scope key returns to panes in this workbench, never the saved text or portrait bytes.
  function profileChanged(sender:WebContents,k:BotKey){
    if(!sender.isDestroyed())try{sender.send('botProfile:changed',{projectId:k.projectId,botId:k.botId})}catch{/* pane gone */}
  }
  guardedHandle('projectBot:updateProjectBrief', (e, d) => result(() => {
    const brief=s.updateProjectBrief(d)
    if(brief!==d.expectedBrief)profileChanged(e.sender,d)
    return brief
  }))
  guardedHandle('projectBot:updateIdentity', (e, d) => result(() => {
    const identity=s.updateIdentity(d)
    if(identity.revision!==d.expectedRevision)profileChanged(e.sender,d)
    return identity
  }))
  guardedHandle('projectBot:createRun', (_e, d) => result(() => s.repo.createRun(d)))
  guardedHandle('projectBot:readRun', (_e, k) => result(() => s.repo.readRun(k)))
  guardedHandle('projectBot:avatar', (_e, k) => result(() => s.repo.avatar(k)))
  // User review metadata only. Confirming a visible revision is not an admission to run or spend.
  guardedHandle('botRelay:read', (_e, k) => result(() => s.store.readRelayDraft(k)))
  guardedHandle('botRelay:save', (_e, k, expected, details, originRequestId) => result(() => { s.execution.assertEditable(k); s.claudeFiles.assertEditable(k); s.subscription.assertEditable(k); return s.store.saveRelayDraft(k, expected, details,originRequestId) }))
  guardedHandle('botRelay:confirm', (_e, k, seen) => result(() => s.store.confirmRelayDraft(k, seen)))
  guardedHandle('botTalk:prepareClaudeFile',(e,k)=>result(()=>{
    if(e.sender.isDestroyed()||e.senderFrame!==e.sender.mainFrame||!supportsClaudeFile(s.repo.identityFor({projectId:k.projectId,botId:k.botId}).coordinatorCliId))throw new BotStoreError('binding-conflict')
    return s.store.prepareFileConversation(k,tm('botInspector.claudeFile.localTitle'))
  }))
  guardedHandle('botClaudeFile:action',(e,k,r,a,d)=>asyncResult(()=>{
    if(e.sender.isDestroyed()||e.senderFrame!==e.sender.mainFrame||webContents.fromId(e.sender.id)!==e.sender)throw new BotStoreError('binding-conflict')
    s.watch(e.sender);return s.claudeFiles.act(e.sender.id,k,r,a,d)
  }))
  guardedHandle('botSubscription:action', (e,k,revision,action,digest,contract)=>asyncResult(()=>
    s.subscription.act(k,revision,action,digest,()=>{
      if(action==='prepare')s.claudeFiles.assertExclusive(k)
      if(e.sender.isDestroyed()||webContents.fromId(e.sender.id)!==e.sender||e.senderFrame!==e.sender.mainFrame)throw new BotStoreError('binding-conflict')
    },contract)
  ))
  registerRelayExecutionIpc({ ...s.execution, watch: s.watch,
    start(owner,k,seen){s.claudeFiles.assertExclusive(k);s.subscription.assertCanUseHosted(k);return s.execution.start(owner,k,seen)}, claudePreflight:s.checks.run,
    bindingView:s.bindings.view,bindingAction:s.bindings.action,
    status(owner,k){
      const v=s.execution.status(owner,k)
      return v.revision&&!v.run&&v.readiness!=='unconfirmed'?{...v,claudePreflightAvailable:true,...(supportsClaudeFile(s.repo.identityFor({projectId:k.projectId,botId:k.botId}).coordinatorCliId)?{claudeFileAvailable:true as const}:{})}:v
    }
  })
  guardedHandle('botWorkflow:read',(_e,k)=>result(()=>s.workflows.read(k)))
  guardedHandle('botWorkflow:save',(_e,k,base,form)=>result(()=>s.workflows.save(k,base,form)))
  guardedHandle('botWorkflow:revise',(e,k,id,rev,nodes,choices)=>asyncResult(async()=>{
    const frame=e.senderFrame,alive=()=>!!frame&&!frame.detached&&!e.sender.isDestroyed()&&e.sender.mainFrame===frame
    if(!alive())throw new BotStoreError('binding-conflict')
    if(s.chat.processing(k,id))throw new BotStoreError('binding-conflict')
    return choices===undefined?s.textWork.revise(k,id,rev,nodes):s.textWork.configure(k,id,rev,nodes,choices,alive)
  }))
  guardedHandle('botRehearsal:read', (_e,k)=>result(()=>s.rehearsal.read(k)))
  guardedHandle('botRehearsal:act', (_e,k,seen,act)=>result(()=>s.rehearsal.act(k,seen,act)))
  guardedHandle('botTimeline:read',(e,k,cursor)=>asyncResult(()=>s.timeline(e.sender.id,k,cursor)))
  guardedHandle('botHistory:read', (_e, k, scope, cursor) => asyncResult(() => s.readHistory(k, scope, cursor)))
  // 旧版 Bot 经验面板的读 / 收集 / 改（botMemory:read/collect/change）随面板一起下线（统一记忆第一期 Task 7）：
  // 右挂「记忆」页改用 assistant:* + scope。只留 reference：草稿里已有的旧引用（BotDraftMemory）还要按它核对显示
  guardedHandle('botMemory:reference', (_e,k,id,expected)=>result(()=>s.memory.reference(k,id,expected)))
  guardedHandle('botTools:mount',(e,k,pane)=>asyncResult(()=>{
    s.watch(e.sender);return s.tools.mountPane(e.sender,e.senderFrame,k,pane)
  }))
  guardedOn('botTools:paneReply',(e,id,yes)=>s.tools.paneReply(e.senderFrame,id,yes))
  guardedHandle('botTools:read',(e,k,mountId)=>result(()=>s.tools.read(e.sender.id,k,mountId)))
  guardedHandle('botTools:send',(e,k,id,text,params,mountId,mustExist,retryOf,extra)=>asyncResult(()=>
    s.tools.send(e.sender.id,k,id,text,params,mountId,mustExist,retryOf,extra)))
  // 只读：协作页签要的名单与交付；打开的文件只能是账本里他交的那一条（deliveredFile）
  guardedHandle('botTools:crew',(_e,k)=>asyncResult(async()=>(await s.crew(k)).archive))
  guardedHandle('botTools:crewFile',(_e,k,ref)=>asyncResult(()=>s.crewFile(k,ref)))
  guardedHandle('botTools:detach',(e,k,mountId)=>result(()=>s.tools.detach(e.sender.id,k,mountId)))
  // 合回主线（botMerge.ts）：状态只读；合并要这个窗口挂着的窗格，且只在用户点了确认之后由面板发起
  guardedHandle('botTools:mergeStatus',(_e,k)=>asyncResult(()=>s.tools.mergeStatus(k)))
  guardedHandle('botTools:workspace',(_e,k)=>asyncResult(async()=>s.tools.workspace(k)))
  guardedHandle('botTools:merge',(e,k,mountId)=>asyncResult(()=>{
    if(typeof mountId!=='string')throw new BotStoreError('invalid-input')
    return s.tools.merge(e.sender.id,k,mountId)
  }))
  guardedHandle('botTools:stop',(e,k,id,mountId)=>result(()=>s.tools.stop(e.sender.id,k,id,mountId)))
  guardedHandle('botTools:approve',(e,k,mountId,id,decision,scope)=>result(()=>s.tools.approve(e.sender.id,k,mountId,id,decision,scope)))
  guardedHandle('botTools:answer',(e,k,mountId,id,status,answer,passcode)=>result(()=>s.tools.answer(e.sender.id,k,mountId,id,status,answer,passcode)))
  guardedHandle('botTalk:list', (_e, k) => result(() => s.store.list(k)))
  guardedHandle('botTalk:readMember',(e,k,source,rev,id)=>result(()=>s.textWork.readMember(e.sender.id,k,source,rev,id)))
  guardedHandle('botTalk:read', (_e, k) => result(() => s.chat.read(k)))
  guardedHandle('botTalk:ready', (_e, k) => asyncResult(() => s.ready(k)))
  guardedHandle('botTalk:models', (_e, k) => asyncResult(() => s.models(k)))
  guardedHandle('botTalk:textScope',(_e,k,p)=>asyncResult(async()=>(await s.scopes.capture(k,p)).view))
  guardedHandle('botTalk:saveTextScope',(e,k,p,rev,pin,draft)=>asyncResult(()=>{
    const frame=e.senderFrame,alive=()=>!!frame&&!frame.detached&&!e.sender.isDestroyed()&&e.sender.mainFrame===frame
    if(!alive())throw new BotStoreError('binding-conflict')
    return s.scopes.save(k,p,rev,pin,draft,alive)
  }))
  guardedHandle('botTalk:send', (e, k, id, text, mustExist, params, retryOf,direct,workflow) =>
    asyncResult(() => {
      if (typeof mustExist !== 'boolean') throw new BotStoreError('invalid-input')
      s.watch(e.sender)
      const frame=e.senderFrame
      if(!frame||frame.detached||e.sender.isDestroyed()||e.sender.mainFrame!==frame)throw new BotStoreError('binding-conflict')
      return s.chat.send(e.sender.id, k, id, text, mustExist, params, retryOf, event=>{
        if(frame && !frame.detached && !e.sender.isDestroyed() && e.sender.mainFrame===frame)frame.send('botTalk:progress',event)
      },direct,workflow)
    })
  )
  guardedHandle('botTalk:reviewPlan',(e,k,id,rev,budget)=>result(()=>{
    const frame=e.senderFrame;if(!frame||frame.detached||e.sender.isDestroyed()||e.sender.mainFrame!==frame)throw new BotStoreError('binding-conflict')
    if(s.chat.processing(k,id))throw new BotStoreError('binding-conflict')
    s.watch(e.sender);return s.textWork.review(e.sender.id,k,id,rev,budget)
  }))
  guardedHandle('botTalk:dismissPlan',(_e,k,id,rev)=>result(()=>{if(s.chat.processing(k,id))throw new BotStoreError('binding-conflict');return s.textWork.dismiss(k,id,rev)}))
  guardedHandle('botTalk:confirmPlan',(e,k,id,rev,token)=>asyncResult(()=>{
    const frame=e.senderFrame
    if(!frame||frame.detached||e.sender.isDestroyed()||e.sender.mainFrame!==frame)throw new BotStoreError('binding-conflict')
    s.watch(e.sender)
    return s.textWork.confirm(e.sender.id,k,id,rev,token,c=>{
      if(!frame.detached&&!e.sender.isDestroyed()&&e.sender.mainFrame===frame)frame.send('botTalk:progress',{...k,requestId:id,kind:'begin',conversation:c})
    })
  }))
  guardedHandle('botTalk:stop', (e, k, id) => result(() => s.textWork.cancel(e.sender.id,k,id)||s.chat.stop(e.sender.id, k, id)))
}
/** Phase C calls this ONLY at the native approved-dispatch boundary. No renderer or MCP binding endpoint. */
export function observeApprovedProjectBotBatch(proof: ApprovedBotBatch): Promise<BotEvidenceHandle> {
  if (!services) throw new BotStoreError('binding-conflict')
  return services.observeApproved(proof)
}
/** 手机看 Bot 对话的历史（没在运行也能看），只读。live = 此刻有活着的会话 */
export const phoneBotHistory=(k:BotConversationKey,live:boolean):Turn[]|null=>services?.historyForPhone(k,live)??null
/** 手机看 Bot 对话的协作页 / 成员交付：同电脑右挂那条（botTools:crew / crewFile），只读 */
export const phoneBotCrew = {
  async crew(k: BotConversationKey): Promise<CrewArchive> {
    if (!services) throw new BotStoreError('binding-conflict')
    return (await services.crew(k)).archive
  },
  async crewFile(k: BotConversationKey, ref: CrewFileRef): Promise<AssetResult<{ path: string }>> {
    if (!services) throw new BotStoreError('binding-conflict')
    return services.crewFile(k, ref)
  }
}
