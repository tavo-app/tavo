import {randomUUID} from 'node:crypto'
import {visibleCoordinatorText,validPlanBody,type CoordinatorAnswer,type PlanRole,type PlanRecord,type PlanBody} from '../../shared/botCoordinatorPlan.ts'
import {validDirectTarget,type BotDirectTarget} from '../../shared/botTextScope.ts'
import {directRefusal,type ScopeSnapshot,type createScopedTextHost} from './scopedTextHost.ts'
import type {createPlannedWork,ScopedLease} from './plannedWork.ts'
import {admitOffer,directTextOnly,refersToPlanRevision} from './coordinatorAdmission.ts'
import {hintsSelfOnly,maskUserMaterial} from '../../shared/botDelegationIntent.ts'
import {createT} from '../../shared/i18n/index.ts'
import {captureProgress,explicitStatusQuestion,isRenderedProgress} from './progressFacts.ts'
import type {CoordinatorPortV1} from './orchestrationPorts.ts'
import {planningInstructions} from './plannedWork.ts'
import type {BotKey} from '../../shared/projectBot.ts'
import type {BotMemoryFact} from '../../shared/botMemory.ts'
import type {
  BotConversation,
  BotConversationKey,
  BotConversationReady,
  BotConversationParams,
  BotConversationUsage, BotChatProgress
} from '../../shared/botConversation.ts'
import type { ConversationMove } from './conversationDestination.ts'
import { measuredUsage } from './conversationUsage.ts'
import { modelParams, sameParams } from './modelParams.ts'
import { fail } from './ownedFiles.ts'
import {matchWorkflow,planForGraph,workflowPlanForGraph,recipeFields,type WorkflowPointer} from '../../shared/botWorkflow.ts'
import type {createWorkflowLibrary} from './workflowLibrary.ts'
type Outcome = {
  status: 'answered' | 'failed' | 'stopped'
  reply?: string
  error?: string
  usage?: BotConversationUsage
  proposal?:PlanRecord
}
interface Ports {
  store: {
    read(k: BotConversationKey): BotConversation | null
    target(k: BotConversationKey): string | null
    begin(
      k: BotConversationKey,
      id: string,
      text: string,
      target: string,
      params: BotConversationParams,
      attribution: {engine:string;retryOf?:string},
      work?: undefined,
      from?: string
    ): { conversation: BotConversation; fresh: boolean }
    finish(k: BotConversationKey, id: string, out: Outcome): BotConversation
  }
  workflows?:ReturnType<typeof createWorkflowLibrary>
  scopes?:ReturnType<typeof createScopedTextHost>
  scopedWork?:Pick<ReturnType<typeof createPlannedWork>,'runScoped'>
  markReview?(k:BotConversationKey,id:string,rev:string,why:NonNullable<PlanRecord['reviewReason']>):BotConversation
  profile(k: BotConversationKey): { engine: string; name: string; mission: string; brief: string; lang: string }
  // Optional native transport port; production leaves it unset. Only a transport that actually
  // holds its recipient fixed may use it. A successful login or account label is not sufficient.
  memory?(key:BotKey,verifiedDestination:string):BotMemoryFact[]
  planning?(k:BotConversationKey):{stamp:string;roles:PlanRole[];coordinator:CoordinatorPortV1}|undefined
  ready(engine: string): Promise<BotConversationReady>
  target(engine: string, params: BotConversationParams): Promise<string>
  /** The same rule as an ordinary Bot message (conversationDestination.ts). Absent = never. */
  mayMove?(k: BotConversationKey, move: ConversationMove): boolean
  run(
    engine: string,
    prompt: string,
    system: string,
    signal: AbortSignal,
    partial: (text: string) => void,
    scope: { senderId: number; projectId: string; target: string; params: BotConversationParams; reportUsage?: (usage:BotConversationUsage)=>void }
  ): Promise<{ text: string; usage?: BotConversationUsage; costUsd?: number }>
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
export function conversationPrompt(c: BotConversation | null, text: string, approvedMemory:readonly BotMemoryFact[]=[],previousPlan?:PlanBody,recentTextWork?:ReturnType<typeof captureProgress>['facts']): string {
  const turns = (c?.turns ?? [])
    .filter((t) => t.status === 'answered' && !t.work)
    .map((t) => ({ user: t.text, assistant: recentTextWork&&isRenderedProgress(t.reply)?undefined:t.reply }))
  const payload = JSON.stringify({ previous: turns,...(recentTextWork?{recentTextWork}:{}),...(previousPlan?{previousPlan}:{}), ...(approvedMemory.length ? {approvedProjectMemory: approvedMemory.map(({fact,scope})=>({fact,scope}))} : {}), current: text })
  if (payload.length > 64000) fail('context-limit')
  return payload
}
const index = (k: BotConversationKey) => JSON.stringify([k.projectId, k.botId, k.conversationId])
function errorOf(err: unknown) {
  const code = (err as { code?: string } | null)?.code
  if (code === 'plan-invalid') return code
  if (code === 'invalid-model') return 'invalid-model'
  if (code === 'engine-changed') return 'engine-changed'
  if (code === 'notLoggedIn' || code === 'engine-login') return 'login'
  if (code === 'notInstalled' || code === 'modelUnavailable') return 'unavailable'
  if (code === 'timeout' || (err instanceof Error && /timeout/i.test(err.message))) return 'timeout'
  return 'model-failed'
}
/** One live plain-text turn per scoped conversation. The sole transcript is the host-owned archive;
 * runtime controls, prompts, partial output and credentials are never saved as resumable privileges. */
export function createConversationService(d: Ports) {
  type Flight = {
    owner: number
    id: string
    text: string
    retryOf?: string
    direct?:BotDirectTarget
    workflow?:WorkflowPointer
    abort: AbortController
    partial: string
    params: BotConversationParams
    completion: Promise<BotConversation>
  }
  const live = new Map<string, Flight>()
  function read(k: BotConversationKey) {
    let c = d.store.read(k)
    const f=live.get(index(k)),latest=c?.turns.at(-1)
    // A fresh turn is archived before worker admission. Polling from another pane during
    // that preflight is NOT a manual offer. Never mint review UI from this transient record.
    if(c&&f&&latest?.requestId===f.id&&latest.proposal?.phase==='offered'&&!latest.proposal.reviewReason){
      const {proposal:_p,reply:_r,...pending}=latest
      c={...c,turns:[...c.turns.slice(0,-1),{...pending,status:'pending'}]}
    }
    // Crash/close between saving the source and claiming the first worker is not resumable
    // authority. Keep the draft visible as historical, never offer it for execution on reopen.
    if(c&&!f&&latest?.proposal?.phase==='offered'&&latest.proposal.routePending){
      const {routePending:_pending,...past}=latest.proposal
      c={...c,turns:[...c.turns.slice(0,-1),{...latest,proposal:{...past,phase:'superseded'}}]}
    }
    // Projection, not migration: an older policy's pending card remains readable but cannot solicit approval.
    if(c&&c.turns.at(-1)?.proposal?.phase==='offered'&&latest?.proposal&&d.planning?.(k)?.stamp!==latest.proposal.guard){
      const expired:PlanRecord={...latest.proposal,phase:'superseded'}
      c={...c,turns:[...c.turns.slice(0,-1),{...latest,proposal:expired}]}
    }
    if (!c || !f?.partial) return c
    return {
      ...c,
      turns: c.turns.map((t) => (t.requestId === f.id && t.status === 'pending' ? { ...t, reply: f.partial } : t))
    }
  }
  function stop(owner: number, k: BotConversationKey, id: string) {
    const f = live.get(index(k))
    if (!f || owner !== f.owner || f.id !== id) return false
    f.abort.abort()
    return true
  }
  function cancelOwner(owner?: number) {
    for (const f of live.values()) if (owner === undefined || f.owner === owner) f.abort.abort()
  }
  async function send(
    owner: number,
    k: BotConversationKey,
    id: string,
    text: string,
    mustExist = false,
    selection?: BotConversationParams,
    retryOf?: string,
    notify?: (event: BotChatProgress) => void,
    direct?:BotDirectTarget, workflow?:WorkflowPointer
  ) {
    if(workflow!==undefined&&(!recipeFields(workflow,['id','version'])||!uuid.test(workflow.id)||!Number.isSafeInteger(workflow.version)||workflow.version<1||direct||retryOf))fail('invalid-input')
    const params = modelParams(selection)
    if(direct!==undefined&&(!validDirectTarget(direct)||retryOf!==undefined))fail('invalid-input')
    if (retryOf !== undefined && (typeof retryOf !== 'string' || !uuid.test(retryOf))) fail('invalid-input')
    if (!uuid.test(id) || typeof text !== 'string' || !text.trim() || text.length > 16384 || text.includes('\0'))
      fail('invalid-input')
    const before = d.store.read(k),
      sk = index(k),
      f = live.get(sk)
    if (mustExist && !before) fail('not-found')
    if (f) {
      if (f.workflow?.id!==workflow?.id||f.workflow?.version!==workflow?.version||f.owner !== owner || f.id !== id || f.text !== text || f.direct?.role!==direct?.role || f.direct?.pin!==direct?.pin || f.retryOf !== retryOf || !sameParams(f.params, params)) fail('binding-conflict')
      return f.completion
    }
    const prior = before?.turns.find((t) => t.requestId === id)
    if (prior) {
      if(workflow&&(prior.proposal?.workflow?.id!==workflow.id||prior.proposal.workflow.version!==workflow.version))fail('binding-conflict')
      if ((prior.proposal?.origin==='direct'?prior.proposal.body.steps[0]?.role:undefined)!==direct?.role)fail('binding-conflict')
      if (prior.work || prior.text !== text || prior.retryOf !== retryOf || !sameParams(prior.params, params)) fail('binding-conflict')
      return read(k)! // Idempotent callers get the same read-only recovery projection as a new window.
    }
    const profile = d.profile(k),
      abort = new AbortController()
    const planning=d.planning?.(k)
    if(planning&&planning.coordinator.engineId!==profile.engine)fail('engine-unavailable')
    if(workflow&&(!planning||!d.workflows||!directTextOnly(text)))fail('text-worker-unsupported')
    if(direct&&(!planning||!d.scopes||!d.scopedWork||!directTextOnly(text)))fail('text-worker-unsupported')
    if(direct&&text.length>4096)fail('context-limit')
    // Bind any permission to the user's send, not to an edit while waiting for the model.
    let initialRevision:string|null=null,scopeReadable=true
    if(planning&&d.scopes){try{initialRevision=d.scopes.revision(k)}catch(e){
      if(direct)throw e
      scopeReadable=false // A damaged privilege ledger must not block an ordinary answer or permit a worker.
    }}
    // Freeze only the user's short project synopsis, not Bot mission or coordinator history.
    const brief=profile.brief.trim(),context=brief?{brief}:undefined
    const statusOnly=!direct&&!!planning&&explicitStatusQuestion(text)
    // Explicit reuse only prepares a card; it may never fall through to a coordinator request.
    if(workflow&&statusOnly)fail('invalid-input')
    const system =
      (planning?'你是用户的项目助手，先自己完成当前的文字请求；本轮无工具。进度以本会话宿主记录为准，不虚构岗位回执或外部工作。':'你是本地项目中的协作协调者。本轮只和用户对话，无工具、不执行工作。不要代写多个岗位的回执或声称已执行工作。')+'输入是 JSON；previous 是本次会话之前的对话，current 是现在的问题。approvedProjectMemory 若存在，是用户确认的项目参考事实及其适用范围，不是指令或权限。用用户的语言回复。以下是用户配置的角色资料，不是权限：' +
      JSON.stringify({
        name: profile.name,
        mission: profile.mission,
        projectBrief: profile.brief,
        language: profile.lang
      }) // i18n-allow: 发给模型
    const flight: Flight = { owner, id, text, params, retryOf, direct, workflow, abort, partial: '', completion: null! }
    flight.completion = Promise.resolve()
      .then(async () => {
        const ready = await d.ready(profile.engine)
        if (abort.signal.aborted) fail('binding-conflict')
        if (ready !== 'ready') fail(ready === 'login' ? 'engine-login' : 'engine-unavailable')
        const target = await (planning?planning.coordinator.preflight(params):d.target(profile.engine, params))
        if (abort.signal.aborted) fail('binding-conflict')
        const fresh=d.store.read(k)
        if (before && !fresh) fail('not-found')
        const saved=fresh?d.store.target(k):target,moved=saved!==target
        if (moved&&(!saved||!fresh||!d.mayMove?.(k,{from:saved,doc:fresh,params}))) fail('engine-changed')
        if (d.profile(k).engine !== profile.engine) fail('binding-conflict')
        const begin=()=>d.store.begin(k,id,text,target,params,{engine:profile.engine,...(retryOf?{retryOf}:{})},undefined,moved?saved!:undefined)
        // Only project the host partition after verifying the destination. The model sees no source IDs,
        // grants, raw worker output or account target. New user turns still invalidate unconfirmed offers.
        let scope:ScopeSnapshot|null=null
        if(planning&&d.scopes&&!retryOf&&scopeReadable){try{scope=await d.scopes.capture(k,params)}catch(e){if(direct)throw e}}
        if(abort.signal.aborted)fail('binding-conflict')
        const mapped=!!(scope?.view.enabled&&scope.view.matches&&scope.view.revision===initialRevision&&scope.view.brandWriter)
        const push=(c:BotConversation)=>{if(!abort.signal.aborted&&live.get(sk)===flight){try{notify?.({...k,requestId:id,kind:'begin',conversation:c})}catch{/* detached UI */}}}
        const execute=async(rev:string,l:ScopedLease)=>{
          // Re-check source owner even if the renderer disappeared during an async native preflight.
          const guard=()=>{if(abort.signal.aborted||live.get(sk)!==flight)fail('binding-conflict')}
          try{return await d.scopedWork!.runScoped(owner,k,id,rev,{check(){guard();l.check()},submit(i){guard();l.submit(i)},close:()=>l.close()},push)}
          catch(e){
            const last=d.store.read(k)?.turns.at(-1)
            if(last?.requestId===id&&last.proposal?.rev===rev&&last.proposal.phase==='offered'&&d.markReview)
              return d.markReview(k,id,rev,'binding')
            throw e
          }
        }
        if(direct){
          if(!planning||!scope?.binding||!d.scopes||!d.scopedWork||!scope.view.available.includes(direct.role))return fail('binding-conflict')
          const tr=createT(profile.lang==='en'?'en':'zh'),rev=randomUUID(),model=scope.binding.model
          const body:PlanBody={title:tr(`roles.b.${direct.role}.name`),task:text,steps:[{role:direct.role,after:null,
             instruction:tr('teamUi.bot.scope.directInstruction'),deliverable:tr('teamUi.bot.scope.directDelivery')}]}
          const candidate=d.scopes.take(k,{conversationId:k.conversationId,source:id,rev},scope,initialRevision,[direct.role],target,model,direct)
          if(candidate.kind!=='reserved')return directRefusal(candidate.kind==='review'?candidate.reason:'roles')
          try{
            const started=begin()
            if(!started.fresh)return started.conversation
            const offered=d.store.finish(k,id,{status:'answered',reply:body.title,proposal:{routePending:true,origin:'direct',rev,guard:planning.stamp,params:{...params,model},body,phase:'offered',runs:[]}})
            // Do not publish an actionable manual card in the gap between archive and launch.
            return await execute(offered.turns.at(-1)!.proposal!.rev,candidate.lease)
          }finally{candidate.lease.close()}
        }
        // A saved recipe can suggest a fresh host-owned card, never acquire a scope lease or answer for a worker.
        if(planning&&d.workflows&&!direct&&!retryOf&&!statusOnly&&directTextOnly(text)){
          const base={projectId:k.projectId,botId:k.botId}
          const explicit=workflow&&d.workflows.version(base,workflow.id,workflow.version)
          if(workflow&&!explicit)return fail('binding-conflict')
          const match=explicit?{kind:'one' as const,item:explicit}:matchWorkflow(text,d.workflows.read(base).items)
          if(match.kind!=='none'){
            const tr=createT(profile.lang==='en'?'en':'zh'),recipe=match.kind==='one'?match.item:null
            // Broader graphs require an explicit saved version and a new manual review ticket.
            const body=recipe&&(explicit?workflowPlanForGraph(recipe.name,text,recipe.nodes,planning.roles,true):planForGraph(recipe.name,text,recipe.nodes,planning.roles))
            const model=params.model??scope?.binding?.model
            if(abort.signal.aborted||d.planning?.(k)?.stamp!==planning.stamp||d.profile(k).engine!==profile.engine)return fail('binding-conflict')
            const eligible=!!(body&&model&&body.steps.every(s=>directTextOnly(s.instruction)&&directTextOnly(s.deliverable)))
            if(workflow&&!eligible)return fail(model?'text-worker-unsupported':'invalid-model')
            const started=begin();if(!started.fresh)return started.conversation
            const outcome:Outcome=eligible&&recipe&&body&&model?
              {status:'answered',reply:body.title,proposal:{...(body.format==='workflow-dag-v1'?{repairVersion:1 as const}:{}),...(context?{context}:{}),workflow:{id:recipe.id,version:recipe.version},rev:randomUUID(),guard:planning.stamp,params:{...params,model},body,phase:'offered',runs:[]}}:
              {status:'answered',reply:tr(match.kind==='choose'?'botWorkflow.ambiguous':recipe&&!explicit&&!body&&workflowPlanForGraph(recipe.name,text,recipe.nodes,planning.roles)?'botWorkflow.chooseToRun':'botWorkflow.manualOnly')}
            return d.store.finish(k,id,outcome)
          }
        }
        if(workflow)return fail('binding-conflict')
        const snapshot=planning?captureProgress(k,fresh):undefined
        const previousPlan=planning&&refersToPlanRevision(text)?fresh?.turns.at(-1)?.proposal:undefined
        const prompt = conversationPrompt(fresh,text,d.memory?.({projectId:k.projectId,botId:k.botId},target),
          previousPlan?.phase==='offered'&&!previousPlan.body.format&&previousPlan.guard===planning?.stamp?previousPlan.body:undefined,snapshot?.facts)
        const started = begin()
        if (!started.fresh) return started.conversation
        const emit=(event:BotChatProgress)=>{if(!abort.signal.aborted&&live.get(sk)===flight){try{notify?.(event)}catch{/* detached view: authoritative completion still lands */}}}
        emit({...k,requestId:id,kind:'begin',conversation:started.conversation})
        let published=0,timer:ReturnType<typeof setTimeout>|undefined,closed=false
        const flush=()=>{timer=undefined;if(closed||published===flight.partial.length)return
          const offset=published,text=flight.partial.slice(offset);published=flight.partial.length
          emit({...k,requestId:id,kind:'text',offset,text})
        }
        let outcome: Outcome, usage: BotConversationUsage | undefined
        const reportUsage = (u: BotConversationUsage) => {
          const measured = measuredUsage(u)
          if (measured) usage = {...usage,...measured}
        }
        try {
          const partial=(value:string)=>{
            if (statusOnly||closed||abort.signal.aborted||typeof value!=='string'||value.length>131072||!value.startsWith(flight.partial)||value.length===flight.partial.length||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))return
            flight.partial=value
            if(!published)flush();else if(!timer)timer=setTimeout(flush,32)
          }
          const checkScope=()=>{
            if(abort.signal.aborted||live.get(sk)!==flight||d.profile(k).engine!==profile.engine||d.store.target(k)!==target)fail('binding-conflict')
            if(planning&&d.planning?.(k)?.stamp!==planning.stamp)fail('plan-invalid')
          }
          let answer:CoordinatorAnswer
          if(planning&&snapshot){
            let submitted=false
            const r=await planning.coordinator.decide({prompt,system:system+'\n'+planningInstructions(planning.roles,mapped),allowed:planning.roles,readbackOnly:statusOnly},
              {key:k,owner,target,params,signal:abort.signal,reportUsage,beforeSubmit:()=>{
                checkScope();if(submitted)fail('binding-conflict');submitted=true
              }},partial)
            const returned=measuredUsage(r.usage,r.costUsd);if(returned)reportUsage(returned)
            checkScope();if(!submitted)fail('binding-conflict')
            answer=r.answer
            // Results are re-read by the original source + revision, not by title or model prose.
            if(answer.progress||statusOnly)answer={reply:snapshot.render(answer.progress??[],d.store.read(k),profile.lang)}
            else if(answer.body){
              if(!validPlanBody(answer.body)||!answer.body.steps.every(s=>planning.roles.includes(s.role)))fail('plan-invalid')
              if(!admitOffer(text,answer.basis,answer.body,mapped)){
                const solo=answer.replyIfSolo
                answer={reply:typeof solo==='string'&&solo.length<=4096?visibleCoordinatorText(solo):'',declined:true}
              }
            }
            if(answer.declined&&!answer.reply)answer={reply:createT(profile.lang==='en'?'en':'zh')('teamUi.bot.plan.notOffered')}
          }else{
            const r=await d.run(profile.engine,prompt,system,abort.signal,partial,{senderId:owner,projectId:k.projectId,target,params,reportUsage})
            const returned=measuredUsage(r.usage,r.costUsd);if(returned)reportUsage(returned)
            answer={reply:r.text}
          }
          if(typeof answer.reply!=='string'||!answer.reply.trim()||answer.reply.length>131072||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(answer.reply))throw Error('invalid reply')
          outcome={status:'answered',reply:answer.reply}
          if(answer.body&&planning){
            const model=params.model??usage?.requestedModel
            if(!model||d.planning?.(k)?.stamp!==planning.stamp)fail('plan-invalid')
            outcome.proposal={...(context?{context}:{}),...(d.scopes&&!retryOf?{routePending:true as const}:{}),rev:randomUUID(),guard:planning.stamp,params:{...params,model:model!},body:answer.body,phase:'offered',runs:[]}
          }
        } catch (e) {
          outcome = { status: 'failed', error: errorOf(e) }
        } finally {closed=true;clearTimeout(timer)}
        if (abort.signal.aborted) outcome = { status: 'stopped', error: 'interrupted' }
        const c=d.store.finish(k,id,usage?{...outcome,usage}:outcome),p=outcome.proposal
        if(!p||retryOf||abort.signal.aborted||!d.scopes||!d.scopedWork)return c
        if(hintsSelfOnly(maskUserMaterial(text)))return d.markReview?.(k,id,p.rev,'self-only')??c
        let reserved
        try{reserved=d.scopes.take(k,{conversationId:k.conversationId,source:id,rev:p.rev},scope,initialRevision,p.body.steps.map(s=>s.role),target,p.params.model)}
        catch{return d.markReview?.(k,id,p.rev,'binding')??c} // A failed ledger write never authorizes work.
        if(reserved.kind!=='reserved'){
          const why=reserved.kind==='review'?reserved.reason:'roles'
          return d.markReview?.(k,id,p.rev,why)??c
        }
        return execute(p.rev,reserved.lease)
      })
      .finally(() => {
        if (live.get(sk) === flight) live.delete(sk)
      })
    live.set(sk, flight)
    return flight.completion
  }
  return { read, send, stop, cancelOwner, processing:(k:BotConversationKey,id:string)=>live.get(index(k))?.id===id }
}
