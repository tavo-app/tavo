import {useBotBackground,useBotToolConversation} from './useBotToolConversation'
import {mergedBotTurns} from './botToolPresentation'
import {supportsBotToolChat as supportsBotChat} from '../../../../shared/botToolConversation'
import {botTextTransport,supportsTextPair} from '../../../../shared/botTextTransport'
import type {BotDirectTarget} from '../../../../shared/botTextScope'
import {useBotMember} from './useBotMember'
import {BotScopeControls} from './BotScopeControls'
import {ComposerFrame,ComposerBar} from '../agentChat/ComposerChrome'
import {ComposerActions} from '../agentChat/ComposerActions'
import {VoiceButton} from '../voice/VoiceButton'
import {insertVoiceAtSelection} from '../voice/voiceTarget'
import {stopVoiceOnSend} from '../voice/voiceControl'
import {PaneHeadSlotContext} from '../agentChat/PaneHeadSlotContext'
import {botComposerHistory} from './botComposerHistory'
import {useBotTextScope} from './useBotTextScope'
import {useRoleCardOf} from '../team/useRoleCardOf'
import {planRoleName} from './BotInquiryCard'
import {isPlanConsent} from '../../../../shared/botCoordinatorPlan'
import {BotConversationPlan,BotPlanDetails} from './BotConversationPlan'
import {findPlan,transientOffer,canStartReviewed,type PlanFocus,type PlanPage,type PlanPointer} from './botPlanDisclosure'
import {workView} from '../../../../shared/botTextWork'
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { type BotConversation, type BotConversationKey, type BotConversationParams } from '../../../../shared/botConversation'
import type { ProjectBotView } from '../../../../shared/projectBot'
import type { BotMemoryPointer } from '../../../../shared/botMemory'
import type { ChatView } from '../../../../shared/chatReduce'
import { useT } from '../../i18n'
import { useStore } from '../../store'
import { BotActivityTag } from './BotActivityTag'
import { botActivityOf, botTaskId, DONE_SETTLE_MS, justDone, nativeBotActivity, turnNow, withBackground, type BotActivity } from '../status/botActivity.ts'
import { useBotCrewPulse, useLeftCrew } from '../team/useTeamBriefs'
import { SendIcon, StopIcon, GearIcon, FolderIcon, GitBranchIcon } from '../../ui/Icons'
import { BotMergePanel, BotMergedMemory } from './BotMergePanel'
import { openModelPicker } from '../agentChat/FailureCard'
import {ChatSetupBanner} from '../agentChat/ChatSetupBanner'
import {EngineSetupPanel} from '../agentChat/EngineSetupPanel'
import {useCliSetupEntries} from '../agentChat/useCliSetupEntries'
import {CLI_SETUP_CHANGED,announceCliSetupChanged} from '../agentChat/cliSetupSignal'
import {bannerOfSetupEntry,type SetupEntry} from '../agentChat/setupEntries'
import { useBotConversationModel } from './useBotConversationModel'
import { BotModelPicker } from './BotModelPicker'
import { blockedModelKey, followsPick, hasProviderMenu, resumeKey } from './botModelState'
import { ComposerInput, type ComposerInputElement } from '../agentChat/ComposerInput'
import { askingInView } from '../agentChat/asking.ts'
import { MessageList } from '../agentChat/MessageList'
import { isSendKey } from '../agentChat/sendKey'
import { SlashList } from '../agentChat/SlashPicker'
import { AttachmentChips } from '../agentChat/AttachmentChips'
import { ComposerShelf } from '../agentChat/ComposerShelf'
import { ComposerChipRow } from '../agentChat/ComposerChipRow'
import { useSubscription } from '../../ui/effects'
import { useBotComposer } from './useBotComposer'
import { BotQueueCard } from './BotQueueCard'
import { BotHeadActions } from './BotHeadActions'
import { QUEUE_MAX, botQueueOf, coolQueue, enqueueBot, queuePaused, resumeQueue, returnQueued, takeQueued, useBotQueue, type QueuedBotMessage } from './botQueue'
import { parseTeamCommand } from '../../../../shared/teamCommand.ts'
import { PaneHiddenContext } from '../workspace/paneVisibility'
import { BotPortrait } from './BotPortrait'
import {drafts,draftScope,remember,seedDraft,directIssue,sameSubmission,type Attempt} from './conversationDrafts'
import {conversationPane} from './orderPane'
import {botEngineName} from './botEngineName'
import {BotInspector} from './BotInspector'
import {MemoryHostContext,type MemoryHost} from '../memory/memoryHost'
import type {MemoryFocus} from '../assistant/assistantUi'
import {BotDraftMemory} from './BotDraftMemory'
import { ReceiptChip,useBotTimeline } from './BotTimeline'
import { showBotEntry } from './entry'
import { valueOf, errorKey } from './botReplies'
import { canSendConversation, MAX_BOT_MESSAGE, newerTranscript, readableConversation, planAnchor, mustExistInHost, botTurnsForView, mergeBotText, replyErrorKey, type Availability } from './conversationPresentation'
import '../agentChat/agentChat.css'
import {BotWorkflowPanel} from './BotWorkflowPanel'
import {BotConversationShelf} from './BotConversationShelf'
import {useComposerClearance,useSplitShelfHeading} from '../agentChat/composerClearance'
import './projectBot.css'

type Props = {conversation: BotConversationKey & { draft?: true }; frameId?: string; canvasOwnsHeading:boolean; shelfLeaf:string; shelfNode?:string; shelfSplit:boolean; shelfMax:boolean; shelfVisible:boolean}
// A render-only projection, not a third live reducer. No tool, plugin or approval state exists in a Bot text transcript.
const idleView = ():ChatView => ({plan:null,retry:null,plugins:[],pluginRev:-1,model:null,quotas:[],turns:[],pending:null,notices:[],usage:null,busy:false,background:[]})
const noApproval = () => {}
/** 条件一成立就做一次（队列轮到下一条）：给 useSubscription 用的「订阅即到」 */
const atOnce=(emit:()=>void)=>{emit()}
export function BotConversationPanel(props:Props): JSX.Element {
  const {projectId} = props.conversation
  const scope=draftScope(props.conversation)
  const exists=useStore(s=>s.projects.some(p=>p.id===projectId))
  const t=useT()
  return exists ? <Chat key={scope} {...props} scope={scope}/> : <section className="pbot-pane" role="alert">{t('teamUi.bot.errGone')}</section>
}
function Chat({conversation,frameId,canvasOwnsHeading,scope,shelfLeaf,shelfNode,shelfSplit,shelfMax,shelfVisible}:Props & {scope:string}):JSX.Element {
  const {projectId,botId,conversationId}=conversation
  const projectPath=useStore(s=>s.projects.find(p=>p.id===projectId)?.path)
  const key=useMemo(()=>({projectId,botId,conversationId}),[projectId,botId,conversationId])
  const native=useBotToolConversation(key,{leafId:shelfLeaf,...(shelfNode&&frameId?{nodeId:shelfNode,frameId}:{})}),crewPulse=useBotCrewPulse(key)
  // 这段对话在哪改文件（主进程 botWorkspace.ts）：自己的工作树显示分支，非 git 项目常驻「没有隔离」
  const workspace=native.snapshot?.workspace
  const pluginStates=native.snapshot?.view.plugins,shelfPlugins=useMemo(()=>pluginStates?.filter(p=>p.status==='selected').map(p=>p.id),[pluginStates])
  const [mergeOpen,setMergeOpen]=useState(false)
  const {head:headSlot}=useContext(PaneHeadSlotContext)
  const composerRef=useComposerClearance(), headingRef=useSplitShelfHeading<HTMLDivElement>(shelfSplit)
  const wasDraft = useRef(conversation.draft === true)
  const t=useT(), hidden=useContext(PaneHiddenContext), editor=useRef<ComposerInputElement>(null)
  const panel=useRef<HTMLElement>(null),moreAnchor=useRef<HTMLButtonElement>(null),roles=useRoleCardOf(false)
  const [recipient,pickRecipient]=useState<BotDirectTarget|undefined>(()=>drafts.get(scope)?.uncertain?.direct)
  const recipientRef=useRef(recipient),followModel=useRef(false)
  const setRecipient=useCallback((r?:BotDirectTarget)=>{followModel.current=false;recipientRef.current=r;pickRecipient(r)},[])
  const alive=useRef(true), held=useRef<Attempt|null>(null), liveDoc=useRef<BotConversation|null>(null)
  const [profile,setProfile]=useState<ProjectBotView|null>(null), [doc,setDoc]=useState<BotConversation|null>(null)
  const history=useMemo(()=>botComposerHistory(doc?.turns??[]),[doc?.turns])
  const {entry:setupEntry,refresh:refreshSetup}=useCliSetupEntries(profile?.identity.coordinatorCliId,!hidden&&!!profile)
  const setupBanner=bannerOfSetupEntry(setupEntry)
  const [setupFor,setSetupFor]=useState<SetupEntry|null>(null)
  const finishSetup=()=>{setSetupFor(null);announceCliSetupChanged()}
  const [available,setAvailable]=useState<Availability>('checking'), [loaded,setLoaded]=useState(false)
  const [refresh,bumpRefresh]=useState(0), [loadError,setLoadError]=useState<ReturnType<typeof errorKey>|null>(null)
  useEffect(()=>{
    if(hidden)return
    const recheck=()=>bumpRefresh(n=>n+1)
    window.addEventListener(CLI_SETUP_CHANGED,recheck)
    return ()=>window.removeEventListener(CLI_SETUP_CHANGED,recheck)
  },[hidden])
  useEffect(()=>{if(setupEntry?.state==='ready'){
    bumpRefresh(n=>n+1);setSendError(previous=>previous==='teamUi.bot.chat.login'?null:previous)
  }},[setupEntry?.state])
  const [local,setLocal]=useState<Attempt|null>(null), [stopping,setStopping]=useState<string|null>(null)
  const [sendError,setSendError]=useState<ReturnType<typeof replyErrorKey>|'teamUi.bot.recipient.unknown'|'teamUi.bot.chat.retryUnlinked'|null>(null)
  const [draft,setDraft]=useState(()=>drafts.get(scope)?.text ?? ''), draftRef=useRef(draft)
  const [memory,setMemory]=useState<readonly BotMemoryPointer[]>(()=>drafts.get(scope)?.memory??[]),memoryRef=useRef(memory)
  const [memoryFocus,setMemoryFocus]=useState<MemoryFocus|null>(null)
  const [requesting,setRequesting]=useState(false)
  const workLock=useRef(false)
  const textWorkers=supportsTextPair(profile?.identity.coordinatorCliId)
  const [inspector,showInspector]=useState(false)
  // 这段对话里的记忆入口（「记住了 N 条」撤销 /「用到 N 条记忆」点开）走这个 Bot 自己的记忆，点开去右挂的「记忆」页（统一记忆第一期）
  const memoryHost=useMemo<MemoryHost>(()=>({scope:{kind:'bot',projectId,botId},open:slug=>{
    setWorkflow(null);setPlanFocus(null);setMemoryFocus(f=>({slug:slug??'',n:(f?.n??0)+1}));showInspector(true)
  }}),[projectId,botId])
  const [planFocus,setPlanFocus]=useState<PlanFocus|null>(null)
  const [workflow,setWorkflow]=useState<{source?:string;library?:boolean;trigger:HTMLElement}|null>(null)
  const dismissShelfPanel=useRef<(()=>void)|null>(null)
  function openWorkflow(el:HTMLElement,source?:string,library?:boolean){if(hidden)return
    el.focus({preventScroll:true})
    if(library){origin.current=el;setPlanFocus(null);showInspector(true)}
    setWorkflow({source,library,trigger:el})
  }
  const origin=useRef<HTMLElement|null>(null),seenReview=useRef<PlanPointer|null>(null)
  useEffect(()=>{if(hidden){showInspector(false);setWorkflow(null);setPlanFocus(null);seenReview.current=null}},[hidden])
  const retryOf=useRef<string|undefined>(drafts.get(scope)?.retryOf)
  const uncertain=useRef<Attempt|undefined>(drafts.get(scope)?.uncertain)
  const last=doc?.turns.at(-1), pending=last?.status === 'pending' ? last : null
  const picker=useBotConversationModel(key,scope,profile?.identity.coordinatorCliId,loaded && available==='ready',last?.params)
  const scopeSettings=useBotTextScope(key,picker.params,!!textWorkers&&!hidden&&loaded&&!loadError,!!recipient||!!workflow,
    [last?.requestId,last?.proposal?.phase,last?.proposal?.runs.length].join(':'))
  const scopeView=scopeSettings.view,targetIssue=directIssue(scopeView,recipient)
  useLayoutEffect(()=>{
    const r=recipientRef.current
    if(followModel.current&&r&&scopeView?.pin)setRecipient({role:r.role,pin:scopeView.pin})
  },[scopeView,setRecipient])
  const placeholder=recipient?t('teamUi.bot.recipient.placeholder',{role:planRoleName(t,recipient.role,roles(recipient.role))}):t('teamUi.bot.chat.placeholder')
  const workerRunning=last?.proposal?.phase==='running',workflowPaused=last?.proposal?.phase==='paused'
  const busy=!!native.snapshot?.view.busy || workerRunning || !!pending || (!!local && !doc?.turns.some(t=>t.requestId===local.id && t.status!=='pending'))
  // 没有用户请求、它自己在跑一轮：成员交活触发的
  const hostTurn=!!native.snapshot?.view.busy&&!workerRunning&&!pending&&!local
  useEffect(()=>{if(!hostTurn)setSendError(e=>e==='teamUi.bot.chat.busy'?null:e)},[hostTurn])
  // 派出去的人还在、派他们的会话已经关了：发下一句话就接着管，或者这段对话接不回了、得另开一段
  const engineId=profile?.identity.coordinatorCliId??''
  const leftCrew=useLeftCrew(key,engineId,!native.snapshot?.sessionId&&(!doc||!!botTextTransport(engineId)))
  const crewStuck=!!leftCrew&&(sendError==='teamUi.bot.chat.engineChanged'||leftCrew.stuck&&!sendError)
  const startAnew=(carry=true)=>{
    const pane=conversationPane({projectId,botId,conversationId:crypto.randomUUID()},true)
    if(!pane)return
    if(carry)seedDraft(pane,draftRef.current) // 没发出去的那句带过去，不用重打
    useStore.getState().showBotPane(pane,profile?.identity.name??'',frameId)
  }
  const selected=planFocus?findPlan(doc?.turns??[],planFocus):null
  const [currentRun,secondRun]=workerRunning?last.proposal!.runs.filter(r=>r.state==='running').map(r=>r.id):[]
  const focusRun=inspector&&planFocus?.kind==='role'?planFocus.run:undefined
  const watchId=!hidden?currentRun:undefined
  const runningMember=useBotMember(key,last?.requestId,last?.proposal?.rev,watchId,focusRun===currentRun?'stream':'start')
  const secondMember=useBotMember(key,last?.requestId,last?.proposal?.rev,!hidden?secondRun:undefined,focusRun===secondRun?'stream':'start')
  const archiveMember=useBotMember(key,planFocus?.source,planFocus?.rev,!hidden&&focusRun!==currentRun&&focusRun!==secondRun?focusRun:undefined,'archive')
  const member=focusRun&&focusRun===currentRun?runningMember:focusRun&&focusRun===secondRun?secondMember:archiveMember
  const activeMember=[runningMember,secondMember].flatMap(m=>m&&m!=='unavailable'&&m.submitted?[m.id]:[])
  const interim=!!last?.proposal&&transientOffer(last.proposal,local?.id===last.requestId)
  const canEndPaused=workflowPaused&&!interim&&!hidden&&loaded&&!loadError
  const eligible=!interim&&!!last?.proposal&&(last.proposal.phase==='offered'||workflowPaused)&&textWorkers&&!hidden&&loaded&&available==='ready'&&!loadError
  // Leaving the visible offer invalidates the asynchronous review handshake; no typed text grants it.
  useLayoutEffect(()=>{if(!eligible||!last?.proposal||seenReview.current&&!canStartReviewed(last,seenReview.current,seenReview.current))seenReview.current=null},[eligible,last])
  function openPlan(ptr:PlanPointer,page:PlanPage,trigger:HTMLElement|null){
    if(hidden||!findPlan(liveDoc.current?.turns??[],ptr))return
    origin.current=trigger;setWorkflow(null);setPlanFocus({...ptr,...page});showInspector(true)
  }
  const warmed=useRef(false)
  const edit=useCallback((text:string,retry?:string)=>{
    // The user started typing: open this Bot's memory in the background so the first turn finds it warm (not on mere profile reads)
    if(!warmed.current&&text.trim()){warmed.current=true;void window.api.assistant.warmMemory({kind:'bot',projectId,botId}).catch(()=>undefined)}
    retryOf.current=retry
    // 「协作」由协调者拆活派人，不能发给点名的那位成员
    if(recipientRef.current&&parseTeamCommand(text)!==null)setRecipient()
    draftRef.current=text; setDraft(text)
    remember(scope,{text,uncertain:uncertain.current,retryOf:retry,memory:memoryRef.current})
  },[scope,projectId,botId,setRecipient])
  // 文字没变就不走 edit：它会清掉「重新编辑」和原来那句的联系
  const setText=useCallback((v:string|((cur:string)=>string))=>{
    const next=typeof v==='function'?v(draftRef.current):v
    if(next!==draftRef.current)edit(next)
  },[edit])
  const allRoles=useStore(s=>s.roles),dir=native.snapshot?.cwd??projectPath??''
  const bot=useBotComposer({scope,conversationId,leafId:shelfLeaf,dir,ownDir:!!native.snapshot?.cwd,draft,setText,editor,blocked:hidden}),{slash,atts}=bot
  const queue=useBotQueue(scope),paused=queuePaused(queue,last)
  function changeMemory(next:readonly BotMemoryPointer[]){
    memoryRef.current=next;setMemory(next)
    remember(scope,{text:draftRef.current,uncertain:uncertain.current,retryOf:retryOf.current,memory:next})
  }
  const adopt=useCallback((incoming:BotConversation|null)=>{
    if (!alive.current) return
    const prev=liveDoc.current, next=newerTranscript(key,prev,incoming)
    if (!next || next===prev) return
    liveDoc.current=next;setDoc(next)
    if((next.purpose==='file-handoff' || next.turns.length) && (!prev || prev.title!==next.title))
      useStore.getState().markBotConversationSaved(key,next.title)
    const uns=uncertain.current
    if(uns && next.turns.some(x=>x.requestId===uns.id)) {
      uncertain.current=undefined
      if(uns.direct){
        if(draftRef.current.trim()===uns.text){draftRef.current='';setDraft('');retryOf.current=undefined}
        if(recipientRef.current?.pin===uns.direct.pin&&recipientRef.current.role===uns.direct.role)setRecipient()
      }
      remember(scope,{text:draftRef.current,memory:memoryRef.current,retryOf:retryOf.current})
    }
  },[key,scope,setRecipient])
  const reread=useCallback(async()=>{
    const result=await window.api.projectBots.readConversation(key)
    adopt(valueOf(result))
  },[key,adopt])
  useEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[])
  const profileSequence=useRef(0)
  const readProfile=useCallback(async()=>{
    const n=++profileSequence.current
    const p=valueOf(await window.api.projectBots.open({projectId,botId}))
    if(p.project.id!==projectId||p.identity.id!==botId)throw Error('not-found')
    if(alive.current&&n===profileSequence.current)setProfile(p)
  },[projectId,botId])
  const refreshProfile=useCallback(()=>{
    if(alive.current)void readProfile().catch(()=>{/* keep the last verified profile if refresh failed */})
  },[readProfile])
  useEffect(()=>window.api.projectBots.onProfileChanged(k=>{
    if(k.projectId===projectId&&k.botId===botId)refreshProfile()
  }),[projectId,botId,refreshProfile])
  const usable=useRef(false),refreshModels=picker.refresh
  usable.current=loaded&&available==='ready'&&!loadError
  useEffect(()=>{
    let here=true
    // Re-check a working conversation quietly. Connecting a provider from its model menu triggers one, and going
    // back to "checking" would disable the chip, close the menu and cancel what the user is in the middle of.
    if(usable.current)refreshModels();else{setAvailable('checking');setLoaded(false)}
    setLoadError(null)
    const api=window.api.projectBots
    Promise.all([readProfile(),api.readConversation(key),api.conversationReady({projectId,botId})]).then(([,h,r])=>{
      if (!here) return
      const history = valueOf(h)
      if(!readableConversation(wasDraft.current,history,!!liveDoc.current)) throw Error('not-found')
      adopt(history);setAvailable(valueOf(r));setLoaded(true)
    }).catch(e=>{if(here)setLoadError(errorKey(e))})
    return ()=>{here=false}
  },[projectId,botId,key,adopt,readProfile,refreshModels,refresh])
  useEffect(()=>{ editor.current?.setAttribute('aria-label',placeholder) },[placeholder])
  useEffect(()=>window.api.projectBots.onConversationProgress(key,event=>{
    if(!alive.current)return
    if(event.kind==='begin')adopt(event.conversation)
    else if(!hidden){const next=mergeBotText(key,liveDoc.current,event);if(next!==liveDoc.current)adopt(next)}
  }),[hidden,key,adopt])
  const pendingId=native.snapshot?.view.busy?native.snapshot.requestId:workerRunning?last?.requestId:pending?.requestId, localId=local?.id
  useEffect(()=>{
    if(!pendingId && !localId) return
    // Recover only an actual in-flight transcript, even if its tab is no longer in front.
    let here=true, timer:ReturnType<typeof setTimeout>
    const tick=async()=>{
      if(!here)return
      try { await reread() } catch { /* the send response remains authoritative */ }
      if(here)timer=setTimeout(tick,4000)
    }
    timer=setTimeout(tick,100)
    return ()=>{here=false;clearTimeout(timer)}
  },[localId,pendingId,reread])
  const base=useMemo(idleView,[])
  const view=useMemo(()=>({...base,busy:busy&&!pending?.work&&!workerRunning&&!local?.direct,turns:botTurnsForView(doc?.turns ?? [],local)}),[base,doc,local,busy,pending?.work,workerRunning])
  // 工具账有画面就用它，缺的那几句并回正文（mergedBotTurns）。tail = 末尾那条工具账轮次的序号：最后一句的回答在工具账里，计划卡挂在它后面
  const docTurns=doc?.turns,snap=native.snapshot,textWork=workerRunning||!!pending?.work
  const shown=useMemo(()=>{
    if(!snap?.view.turns.length)return null
    const turns=mergedBotTurns(docTurns??[],snap),end=turns.at(-1)?.seq??0,tail=end>=0?end:null,busy=snap.view.busy||textWork&&tail===null
    return {tail,view:turns===snap.view.turns&&busy===snap.view.busy?snap.view:{...snap.view,turns,busy}}
  },[docTurns,snap,textWork])
  const priorIssues=doc?.turns.slice(0,-1).filter(x=>x.status==='failed' || x.status==='stopped') ?? []
  const timeline=useBotTimeline(key,!!doc&&!loadError,false,doc?.turns??[],undefined,!hidden)
  const taskId=botTaskId(key),reviewLabel=t('teamUi.bot.tl.stage.review')
  const nowTurn=turnNow(doc?.turns??[],local?.id),onItsWay=!!nowTurn&&nowTurn.requestId!==last?.requestId
  const turnId=nowTurn?.requestId,turnState=nowTurn?.status,createdAt=nowTurn?.createdAt
  const background=useBotBackground(native.snapshot?.view),nativeBusy=!!native.snapshot?.view.busy,asking=askingInView(native.snapshot?.view),askKind=asking?.kind,askTitle=asking?.title
  useEffect(()=>{
    // A still-loading archive cannot finish a turn while a worker is actually running.
    if(!loaded||loadError||interim||(!timeline.observed && !native.snapshot?.requests.length && turnState!=='pending' && !crewPulse && !last?.work && !last?.proposal))return
    const st=useStore.getState(),row=timeline.current
    const publish=(a:BotActivity|null,label:string)=>{
      const next=withBackground(a,background),put=()=>useStore.getState().publishBotActivity(key,next,label)
      if(!justDone(st.botActivities[taskId],next)){put();return}
      const timer=setTimeout(put,DONE_SETTLE_MS);return ()=>clearTimeout(timer)
    }
    const now=nativeBotActivity({asking:askKind?{kind:askKind,title:askTitle??''}:null,busy:nativeBusy,crew:crewPulse,turnId})
    if(now)return publish(now,now.kind==='crewWait'?t('teamUi.bot.activity.crewWait'):askTitle||reviewLabel)
    const turn=turnId&&turnState&&createdAt!==undefined?{requestId:turnId,status:turnState,createdAt}:null
    if(last?.proposal&&!onItsWay){
      const p=last.proposal,kind=p.phase==='running'?(p.runs.some((r,i)=>r.state==='running'&&p.body.steps[r.index??i]?.role==='inspector')?'inspect':'planWork'):
        (p.phase==='offered'||p.phase==='paused')?'planWait':p.phase==='stopped'?'interrupted':p.phase==='dismissed'||p.phase==='superseded'?'cancelled':p.phase
      return publish({kind,ref:'plan:'+p.rev},kind==='planWait'?t('teamUi.bot.plan.planWait'):reviewLabel)
    }
    if(last?.work&&!onItsWay)return publish({kind:workView(last.work,last.status).stage,ref:'text-work:'+last.requestId},reviewLabel)
    return publish(botActivityOf(turn,timeline.failed&&row?{...row,stage:'unknown'}:row,st.botActivities[taskId]),reviewLabel)
  },[key,taskId,turnId,turnState,createdAt,nativeBusy,background,askKind,askTitle,crewPulse,reviewLabel,loaded,loadError,timeline.observed,timeline.failed,timeline.current,last,onItsWay,t,interim])
  useEffect(()=>()=>{useStore.getState().publishBotActivity(key,null,'')},[key])
  const readAttention=()=>{if(!hidden)useStore.getState().clearAttention(taskId)}
  async function actOnPlan(action:'start'|'revise'|'dismiss',ptr:PlanPointer,budget?:number){
    const current=liveDoc.current?.turns.at(-1),p=current?.proposal
    if((!eligible&&!(action==='dismiss'&&canEndPaused))||!current||current.requestId!==ptr.source||p?.rev!==ptr.rev||(p.phase!=='offered'&&p.phase!=='paused')||workLock.current||held.current||busy||hidden)return
    if(action==='revise'){if(p.phase!=='offered')return;openWorkflow(document.activeElement instanceof HTMLElement?document.activeElement:panel.current!,ptr.source);return}
    // Only the explicit action on the in-thread card can reach this method.
    workLock.current=true;setRequesting(true);setSendError(null)
    try{
      const api=window.api.projectBots
      if(action==='dismiss'){adopt(valueOf(await api.dismissPlan(key,ptr.source,ptr.rev)));return}
      seenReview.current=ptr
      const token=valueOf(await api.reviewPlan(key,ptr.source,ptr.rev,budget))
      if(!alive.current||!canStartReviewed(liveDoc.current?.turns.at(-1),ptr,seenReview.current))return
      adopt(valueOf(await api.confirmPlan(key,ptr.source,ptr.rev,token)))
    }catch(e){if(alive.current){
      try{await reread()}catch{/* unknown acknowledgement: never retry automatically */}
      if(alive.current)setSendError(replyErrorKey(e instanceof Error?e.message:undefined))
    }}
    finally{seenReview.current=null;workLock.current=false;if(alive.current)setRequesting(false)}
  }
  function planAt(seq:number){
    const idx=Math.floor((seq-1)/2),turn=doc?.turns[idx]
    if(!turn?.proposal||seq!==planAnchor(turn,idx)||transientOffer(turn.proposal,local?.id===turn.requestId))return null
    const p=turn.proposal,ptr={source:turn.requestId,rev:p.rev}
    return <BotConversationPlan key={p.rev} plan={p} activeMember={activeMember} engine={turn.engine?botEngineName(turn.engine):t('teamUi.bot.inquiry.unknownEngine')}
      canReview={eligible&&turn===last} canEnd={canEndPaused&&turn===last} locked={requesting||busy} error={turn===last&&sendError?t(sendError):null}
      onAct={(action,budget)=>void actOnPlan(action,ptr,budget)} onOpen={(page,el)=>openPlan(ptr,page,el)}
      onStop={turn===last&&workerRunning&&!stopping?()=>void stop(turn.requestId):undefined}/>
  }
  function receipt(seq:number){
    if(seq%2!==1)return null
    const turn=doc?.turns[(seq-1)/2]
    if(!turn?.work)return null
    const r=workView(turn.work,turn.status)
    return <article className="pbot-tl-batch" data-text-work={r.stage}>
      <header><strong>{t('teamUi.bot.work.title')}</strong><span role="status">{t(`teamUi.bot.tl.stage.${r.stage}`)}</span></header>
      <ReceiptChip who="builder" receipt={r.builder}/><ReceiptChip who="inspector" receipt={r.inspector}/>
      {turn.status==='failed'&&<small role="alert">{t(replyErrorKey(turn.error))}</small>}
    </article>
  }
  async function send() {
    if(!loaded || picker.invalid || workLock.current || workflowPaused || hidden || sendError==='teamUi.bot.chat.engineChanged')return
    if(atts.busy){atts.flash(t('chat.attach.sendBlocked'));return}
    const m=bot.message()
    if(!m||!canSendConversation(available,m.text,false))return
    const text=m.text,direct=parseTeamCommand(text)===null?recipientRef.current:undefined
    if(direct&&m.extra){atts.flash(t('botComposer.directNoAttach'));return}
    if(!direct&&(busy||hostTurn||held.current||botQueueOf(scope).items.length)){
      // 它在忙：排着，空了自动发（和普通对话一样）
      if(!enqueueBot(scope,{...m,id:crypto.randomUUID(),...(retryOf.current?{retryOf:retryOf.current}:{})},last)){atts.flash(t('botComposer.queueFull',{n:QUEUE_MAX}));return}
      void stopVoiceOnSend();bot.sent(m);edit('')
      return
    }
    if(busy||hostTurn||held.current||!direct&&!native.mountId||direct&&(directIssue(scopeSettings.view,direct)||retryOf.current))return
    void stopVoiceOnSend()
    if(!direct&&!m.extra&&textWorkers&&last?.proposal?.phase==='offered'&&isPlanConsent(text)&&!retryOf.current){
      // A typed assent is not a button press and cannot acknowledge possible charges.
      if(eligible){const card=panel.current?.querySelector<HTMLElement>('[data-plan-inquiry]');card?.focus();card?.scrollIntoView({block:'nearest'});edit('')}
      return
    }
    const unknown=uncertain.current
    if(unknown?.text===text&&!sameSubmission(unknown,text,picker.params,direct)){setSendError('teamUi.bot.recipient.unknown');return}
    // 没等到回执的同一句沿用原来的号，附件以这一次的为准
    const req:Attempt=unknown&&sameSubmission(unknown,text,picker.params,direct)?{...unknown,extra:m.extra}:
      {id:crypto.randomUUID(),text,params:{...picker.params},retryOf:retryOf.current,...(direct?{direct}: {}),...(m.extra?{extra:m.extra}:{})}
    uncertain.current=req
    // A selected worker is not accepted until the host has recorded this request. Preflight leaves its draft untouched.
    if(direct)remember(scope,{text:draftRef.current,uncertain:req,memory:memoryRef.current})
    else {bot.sent(m);edit('')}
    await run(req,failure=>{
      if(direct){if(!draftRef.current)edit(text)}
      else{
        // 放回输入框。等回执的这会儿又打了字，就接在前面，两边都不丢
        const typed=draftRef.current,back=m.parts.text
        edit(typed.trim()?[back,typed].filter(Boolean).join('\n'):back,typed.trim()||failure.unlinked?undefined:req.retryOf)
        bot.restore(m.parts)
      }
      setSendError(failure.unlinked?'teamUi.bot.chat.retryUnlinked':replyErrorKey(failure.code,!!direct))
    })
  }
  /** 轮到队首那条了 */
  function release(item:QueuedBotMessage){
    if(held.current||workLock.current||!takeQueued(scope,item.id))return
    // 上回没等到回执、其实已经记进账本了：不再发一遍
    if(liveDoc.current?.turns.some(x=>x.requestId===item.id))return
    const req:Attempt={id:item.id,text:item.text,params:{...picker.params},retryOf:item.retryOf,...(item.extra?{extra:item.extra}:{})}
    void run(req,failure=>{
      const {retryOf:link,...plain}=item,again=failure.unlinked||!link?plain:item
      if(uncertain.current?.id===item.id){uncertain.current=undefined;if(alive.current)remember(scope,{text:draftRef.current,memory:memoryRef.current,retryOf:retryOf.current})}
      // 面板已经卸了：放回去，等它回来再发；它正好又忙起来：过一会儿再试；其余停下，写明原因
      if(!alive.current){returnQueued(scope,again,false);return}
      if(failure.code==='bot-busy'){returnQueued(scope,again,false);coolQueue(scope);return}
      returnQueued(scope,again,true)
      setSendError(failure.unlinked?'teamUi.bot.chat.retryUnlinked':replyErrorKey(failure.code))
    })
  }
  /** 真的发出去。onLost = 这句没被记进账本（没开始跑），由调用方决定放回哪里 */
  async function run(req:Attempt,onLost:(failure:{code?:string;unlinked:boolean})=>void){
    held.current=req;setLocal(req)
    setSendError(null)
    // The host refused to link this resend to the earlier message; nothing was recorded or started.
    let unlinked=false
    try {
      const {id,text}=req,exists=mustExistInHost(wasDraft.current,liveDoc.current)
      const result=await (req.direct?window.api.projectBots.sendConversation(key,id,text,exists,req.params,req.retryOf,req.direct):window.api.projectBots.sendToolConversation(key,id,text,req.params,native.mountId!,exists,req.retryOf,req.extra))
      if (!alive.current) {if(!result.ok)onLost({code:result.code,unlinked});return}
      if(!result.ok) {
        if(['invalid-model','engine-login','engine-unavailable','engine-changed','bot-busy','workspace-failed','workspace-merged'].includes(result.code)||req.direct&&['binding-conflict','text-scope-roles','text-scope-billing','text-scope-budget','text-worker-unsupported','text-role-policy'].includes(result.code)) {
          // An explicit preflight rejection did not start a turn. With a repaired account/model
          // a retry is a new send. Only an unknown acknowledgement needs the original frozen request.
          uncertain.current=undefined
          if(req.direct)scopeSettings.reload()
          remember(scope,{text:draftRef.current,memory:memoryRef.current})
        }
        if(result.code==='invalid-input'&&req.retryOf){
          // Reusing the same request (or the same link) would be refused the same way forever.
          // Keep the words, drop the link: sending again is an ordinary new message.
          unlinked=true;uncertain.current=undefined
          remember(scope,{text:draftRef.current,memory:memoryRef.current})
        }
        if(result.code==='invalid-model')picker.refresh()
        if(result.code==='engine-login'){setAvailable('login');refreshSetup()}
        if(result.code==='engine-unavailable'){setAvailable('unavailable');refreshSetup()}
        throw Error(result.code)
      }
      adopt(result.value);void native.refresh()
    } catch(e) {
      const failure={code:e instanceof Error?e.message:undefined,unlinked}
      if(!alive.current){onLost(failure);return}
      try{await reread()}catch{ /* keep the id for explicit retry after a lost acknowledgement */ }
      if(!liveDoc.current?.turns.some(x=>x.requestId===req.id))onLost(failure)
    } finally {
      if(alive.current) {held.current=null;setLocal(null)}
    }
  }
  const next=queue.items[0]
  const turnReady=!!next&&!paused&&!queue.cooling&&!busy&&!hostTurn&&!local&&!requesting&&!workflowPaused&&loaded&&available==='ready'&&!loadError&&!picker.invalid&&!!native.mountId
  // 面板不在前台也接着发：排队就是为了不用守着
  useSubscription(turnReady?atOnce:null,()=>{if(next)release(next)},next?.id??'')
  /** 取消排着的一条 = 放回输入框，和普通对话一样 */
  function unqueue(id:string){
    const m=takeQueued(scope,id)
    if(!m)return
    const typed=draftRef.current
    edit(typed.trim()?[m.parts.text,typed].filter(Boolean).join('\n'):m.parts.text,typed.trim()?undefined:m.retryOf)
    bot.restore(m.parts);editor.current?.focus()
  }
  /** 「重新编辑」：文字连同那句带的图片、文件一起放回来 */
  function reedit(turn:NonNullable<typeof last>){
    edit(turn.text,turn.requestId)
    const seq=snap?.coveredSeqs[snap.coveredRequests.indexOf(turn.requestId)]
    bot.recall(turn.text,seq===undefined?undefined:snap?.view.turns.find(x=>x.seq===seq))
    editor.current?.focus()
  }
  async function stop(id:string) {
    if(stopping || !pendingId || id!==pendingId)return
    setStopping(id);setSendError(null)
    try { valueOf(await (native.snapshot?.requests.includes(id)?window.api.projectBots.stopToolConversation(key,id,native.mountId!):window.api.projectBots.stopConversation(key,id)));await reread() }
    catch(e){if(alive.current)setSendError(replyErrorKey(e instanceof Error ? e.message:undefined))}
    finally{if(alive.current)setStopping(null)}
  }
  const b=profile?.identity,blockedModel=blockedModelKey(picker)
  // An account mismatch is final where one engine means one account; with several providers another model can be picked to go on.
  const pickerReady=available==='ready'&&loaded&&!loadError&&!!b&&(sendError!=='teamUi.bot.chat.engineChanged'||hasProviderMenu(b.coordinatorCliId))
  const choose=(p:BotConversationParams)=>{
    if(followsPick(scopeView,recipientRef.current,picker.params,p))followModel.current=true
    picker.choose(p)
    // These refusals were about the model or account just replaced. Nothing was sent; the next send is judged anew.
    setSendError(e=>e&&['teamUi.bot.chat.invalidModel','teamUi.bot.chat.engineChanged','teamUi.bot.recipient.scopeBilling','teamUi.bot.recipient.scopeBinding'].includes(e)?null:e)
  }
  const queueing=!recipient&&(busy||hostTurn||queue.items.length>0)
  const sendOff=workflowPaused||!!recipient&&busy||(!recipient&&!queueing&&!native.mountId)||atts.busy||!!targetIssue||requesting||!loaded || picker.invalid || !!loadError || sendError==='teamUi.bot.chat.engineChanged' || !canSendConversation(available,draft,false,bot.filled)
  const availabilityHint=available==='unavailable'?(b && !supportsBotChat(b.coordinatorCliId)?'teamUi.bot.chat.unsupported':'teamUi.bot.chat.unavailable'):!loaded?'teamUi.bot.chat.checking':null
  const lastIssue=last?.status==='stopped'?(last.error==='interrupted'?'teamUi.bot.chat.interrupted':'teamUi.bot.chat.stopped'):last?.status==='failed'?replyErrorKey(last.error ?? 'model-failed'):null
  const extras=!hidden?<ComposerActions onMenuOpen={scopeSettings.close} anchorRef={moreAnchor} text={draft.trim()} picker={slash} chips={bot.chips} attachments={atts.items} onAttach={atts.pick} dict={bot.dict} compact={shelfSplit}
    previewNote={<div className="pbot-composer-preview-note"><p>{t('botComposer.previewTarget',{name:recipient?planRoleName(t,recipient.role,roles(recipient.role)):b?.name??t('teamUi.bot.coordinator')})}</p>
      {memory.length>0&&<p>{t('botComposer.previewMemory',{n:memory.length})}</p>}</div>}
    items={textWorkers&&b?[{id:'scope',disabled:available!=='ready'||!loaded||!!loadError,label:t('teamUi.bot.scope.open'),icon:<GearIcon size={14}/>,onSelect:()=>scopeSettings.toggle('settings')}]:[]}/>:null
  const workflowPanel=workflow&&!hidden?<BotWorkflowPanel key={String(workflow.source??'')+':'+String(!!workflow.library)}
    conversation={key} doc={doc} source={workflow.source} initialTab={workflow.library?'library':'graph'} activeMember={activeMember} bot={profile?.identity}
    catalog={picker.catalog} params={{...picker.params,model:picker.params.model??picker.catalog?.defaultModel}}
    engineReady={!!textWorkers&&available==='ready'} availableRoles={scopeSettings.view?.pin?scopeSettings.view.available:undefined}
    canSend={!workflowPaused&&!!textWorkers&&available==='ready'&&!busy&&!hidden&&!requesting&&!picker.invalid} onChange={adopt}
    onLibrary={el=>openWorkflow(el,undefined,true)}
    onDismiss={()=>{
      const {trigger,source}=workflow
      setWorkflow(null)
      if(!trigger.isConnected&&trigger.hasAttribute('data-plan-revise'))requestAnimationFrame(()=>{
        if(!alive.current||document.activeElement!==document.body||liveDoc.current?.turns.at(-1)?.requestId!==source||
          document.querySelector('[aria-modal="true"]'))return
        panel.current?.querySelector<HTMLElement>('[data-plan-inquiry] [data-plan-revise]')?.focus({preventScroll:true})
      })
    }}
    onReturn={()=>{
      dismissShelfPanel.current?.();setWorkflow(null);showInspector(false)
      requestAnimationFrame(()=>{
        const card=Array.from(panel.current?.querySelectorAll<HTMLElement>('[data-plan-inquiry]')??[]).at(-1)
        card?.scrollIntoView({block:'nearest'});card?.focus({preventScroll:true})
      })
    }}/>:null
  return (<MemoryHostContext.Provider value={memoryHost}>
    <section ref={panel} data-leaf-id={shelfLeaf} className={`agent-chat-view pbot-chat${bot.fileDrag?' file-drag':''}`} {...bot.drop} data-bot-conversation={conversationId} onPointerDownCapture={readAttention} onKeyDownCapture={readAttention} aria-label={t('settings.pane.kind.botConversation')}>
      {bot.fileDrag&&<div className="ac-drop-hint" aria-hidden="true">{t('chat.attach.dropHint')}</div>}
      <BotConversationShelf cwd={projectPath} onGraph={openWorkflow} bot={profile?.identity} dismissPanelRef={dismissShelfPanel} conversation={key} doc={doc} loading={!loaded} failed={!!loadError} leafId={shelfLeaf}
        frameId={frameId} nodeId={shelfNode} split={shelfSplit} max={shelfMax} shown={shelfVisible&&!hidden&&!inspector} activeMember={activeMember} plugins={shelfPlugins} usedPlugins={native.snapshot?.view.pluginCalls} cli={profile?.identity.coordinatorCliId} sessionId={native.snapshot?.sessionId}/>
      <div ref={headingRef} className="pbot-chat-top">
      <header className={'pbot-heading pbot-chat-head'+(canvasOwnsHeading?' pbot-chat-tools':'')}>
        {!canvasOwnsHeading && <BotPortrait projectId={projectId} bot={b} loading={!b}/>}
        {!canvasOwnsHeading && <div className="pbot-names">
          <strong className="pbot-title-name">{b?.name ?? t('teamUi.bot.coordinator')}</strong>
          <small><span data-bot-badge>{t('teamUi.bot.picture.badge')}</span> · {b?botEngineName(b.coordinatorCliId):t('teamUi.bot.loading')}</small>
        </div>}
        {!canvasOwnsHeading&&<BotActivityTag taskId={taskId} surface="conversation"/>}
        <BotInspector buttonSlot={canvasOwnsHeading?headSlot:undefined} headActions={b&&<BotHeadActions projectId={projectId} botId={botId} name={b.name} frameId={frameId} disabled={hidden||!!loadError} onNewSame={()=>startAnew(false)}/>}
          conversation={key} profile={profile} turns={doc?.turns??[]} persisted={!!doc && (!!doc.turns.length||doc.purpose==='file-handoff') && !loadError}
          timeline={doc?timeline:undefined} activeMember={activeMember} legacy={doc?.purpose==='file-handoff'} onWorkflow={openWorkflow} onTaskOpen={openPlan}
          disabled={hidden||!!loadError} open={inspector&&!hidden} onOpen={v=>{if(v)setPlanFocus(null);setWorkflow(null);showInspector(v)}} memoryFocus={memoryFocus}
          contextual={workflow?.library?{viewKey:'workflow:library',returnTo:origin.current,title:t('botWorkflow.library'),body:workflowPanel}:planFocus?{viewKey:[planFocus.source,planFocus.rev,planFocus.kind,planFocus.kind==='role'?(planFocus.run??planFocus.step??planFocus.role):''].join(':'),returnTo:origin.current,
            title:t(focusRun&&member&&member!=='unavailable'?'settings.pane.kind.botMember':planFocus.kind==='role'?'teamUi.bot.disclosure.roleHeading':'teamUi.bot.disclosure.relations'),
            body:selected?<BotPlanDetails key={[planFocus.source,planFocus.rev,planFocus.kind,planFocus.kind==='role'?(planFocus.run??planFocus.step??planFocus.role):''].join(':')} plan={selected} page={planFocus} member={member} activeMember={activeMember}
              onDetach={m=>{if(focusRun===m.id&&!hidden)useStore.getState().showBotPane({...key,kind:'botMember',source:planFocus.source,rev:planFocus.rev,run:m.id,role:m.role},t('teamUi.bot.member.tab',{role:planRoleName(t,m.role,roles(m.role))}),frameId)}}
              onPage={page=>setPlanFocus({source:planFocus.source,rev:planFocus.rev,...page})}/>:<p role="status">{t('teamUi.bot.disclosure.unavailable')}</p>}:undefined}
          onIdentityChange={refreshProfile} onBriefChange={refreshProfile}
          onQuote={busy?undefined:text=>{
            // 记忆页「引用到输入框」：把那条记忆的原文接在草稿末尾（同手打，走 edit 记草稿），收起右挂、焦点回输入框
            if(!alive.current||held.current||liveDoc.current?.turns.at(-1)?.status==='pending')return
            const cur=draftRef.current
            edit(cur.trim()?cur.replace(/\s*$/,'\n')+text:text);showInspector(false);editor.current?.focus()
          }}/>
      </header>
      {!hidden&&setupBanner&&<ChatSetupBanner entry={setupBanner} onAction={()=>setSetupFor(setupEntry??null)}/>}
      </div>
      {workflow&&!workflow.library&&workflowPanel}
      {!hidden&&setupFor&&<EngineSetupPanel cli={setupFor.cli} from={setupFor.action==='install'?'install':'login'}
        autoStart={false} onDone={finishSetup} onCancel={finishSetup}/>}
      {shown ? <MessageList view={shown.view} cwd={dir} leafId={shelfLeaf} leadName={b?.name} roles={allRoles}
          onApprovalDecide={(id,decision,scope)=>{if(!hidden&&native.mountId&&native.snapshot?.interactive)void window.api.projectBots.approveToolConversation(key,native.mountId,id,decision,scope)}}
          onCardRespond={!hidden&&native.mountId&&native.snapshot?.interactive?(card,status,answer)=>{void window.api.projectBots.answerToolConversation(key,native.mountId!,card.id,status,answer)}:undefined}
          conversationIntro={timeline.intro} afterTurn={seq=>seq<0?<>{receipt(-seq)}{(shown.tail===null||doc?.turns[Math.floor((-seq-1)/2)]!==last)&&planAt(-seq)}</>:seq===shown.tail&&last?planAt(planAnchor(last,(doc?.turns.length??1)-1)):null}/> : view.turns.length ? <MessageList view={view} roles={allRoles} onApprovalDecide={noApproval} conversationIntro={timeline.intro} afterTurn={seq=><>{timeline.afterTurn(seq)}{receipt(seq)}{planAt(seq)}</>}/> :
        <div className="pbot-chat-empty">{timeline.intro}{!(doc?.purpose==='file-handoff'&&timeline.hasBatches)&&<strong>{t(loadError?'teamUi.bot.chat.loadError':loaded?'teamUi.bot.chat.intro':'teamUi.bot.loading')}</strong>}</div>}
      {!!priorIssues.length && <details className="pbot-chat-issues">
        <summary>{t('teamUi.bot.chat.issues',{n:priorIssues.length})}</summary>
        <ul>{priorIssues.map(x=><li key={x.requestId}>{t('teamUi.bot.chat.turnLabel',{n:doc!.turns.indexOf(x)+1})} · {t(x.status==='stopped'?(x.error==='interrupted'?'teamUi.bot.chat.interrupted':'teamUi.bot.chat.stopped'):replyErrorKey(x.error ?? 'model-failed'))}</li>)}</ul>
      </details>}
      {doc?.purpose!=='file-handoff' && <div className="pbot-chat-bottom" ref={composerRef}>
        {!hidden&&b&&memory.length>0&&<BotDraftMemory conversation={key} selections={memory}
          onRemove={id=>changeMemory(memoryRef.current.filter(x=>x.id!==id))}/>}
        <div data-bot-readiness={available} className="pbot-chat-note" role="status" aria-live="polite">
          {loadError ? t(loadError) : availabilityHint&&!setupEntry?.action ? t(availabilityHint) : stopping ? t('teamUi.bot.chat.stopping') : workflowPaused&&!sendError ? t('botWorkflow.pausedComposer') : hostTurn ? t('teamUi.bot.chat.busy') : busy ? null : crewStuck ? t('teamUi.bot.chat.crewStuck',{n:leftCrew!.n}) : sendError&&!(sendError==='teamUi.bot.chat.login'&&setupEntry?.action) ? t(resumeKey(b?.coordinatorCliId,sendError)) : blockedModel ? t(blockedModel) : leftCrew ? t('teamUi.bot.chat.crewLeft',{n:leftCrew.n}) : lastIssue&&!(lastIssue==='teamUi.bot.chat.login'&&(setupEntry?.action||available==='ready')) ? t(resumeKey(b?.coordinatorCliId,lastIssue)) : null}
          {(loadError || (!busy && ((sendError && sendError !== 'teamUi.bot.chat.engineChanged'&&!(sendError==='teamUi.bot.chat.login'&&setupEntry?.action)) || (!setupEntry?.action&&(available==='login'||available==='unavailable'))))) &&
            <button data-bot-recheck type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={()=>{setSendError(null);refreshSetup();bumpRefresh(n=>n+1)}}>{t('teamUi.bot.chat.recheck')}</button>}
          {pickerReady&&!busy&&!crewStuck&&!workflowPaused&&(sendError?sendError==='teamUi.bot.chat.invalidModel'||sendError==='teamUi.bot.chat.engineChanged':!!blockedModel)&&
            <button data-bot-pick-model type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={e=>openModelPicker(e.currentTarget)}>{t('chat.fail.pickModel')}</button>}
          {crewStuck ? !busy && <button data-bot-chat-anew type="button" className="ui-btn ui-btn--sm" onClick={()=>startAnew()}>{t('teamUi.bot.startChat')}</button> :
            sendError==='teamUi.bot.chat.engineChanged' && <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={()=>showBotEntry({projectId,botId,frameId})}>{t('teamUi.bot.browseHistory')}</button>}
          {!busy && !draft && !crewStuck && lastIssue && last && !last.work && !last.proposal && <button data-bot-retry-draft type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={()=>reedit(last)}>{t('teamUi.bot.chat.retryDraft')}</button>}
        </div>
        {mergeOpen&&workspace?.kind==='tree'&&!hidden&&<BotMergePanel conversation={key} mountId={native.mountId} onClose={()=>setMergeOpen(false)}
          onMerged={()=>{setSendError(null);void native.refresh()}} onDraft={text=>{edit(text);editor.current?.focus()}}/>}
        {workspace?.kind==='merged'&&<div className="pbot-chat-note" data-bot-merged={workspace.merged} role="status">
          {t(workspace.cleaned?'teamUi.bot.merge.done':'teamUi.bot.merge.doneKept',{mainline:workspace.mainline,sha:workspace.merged,branch:workspace.branch})}
          {!busy&&<button type="button" className="ui-btn ui-btn--sm" data-bot-merged-anew onClick={()=>startAnew()}>{t('teamUi.bot.startChat')}</button>}
        </div>}
        {workspace?.kind==='merged'&&!hidden&&<BotMergedMemory conversation={key} memory={workspace.memory} onOpen={()=>memoryHost.open()}/>}
        <BotQueueCard queue={queue} paused={paused} onResume={()=>{setSendError(null);resumeQueue(scope,last)}} onCancel={unqueue}/>
        <ComposerFrame boxClassName="pbot-chat-composer" boxProps={{'data-bot-composer':true}} shelf={<ComposerShelf
          files={<AttachmentChips items={atts.items} busy={atts.busy} onRemove={bot.remove} refLabelOf={bot.images.labelOf} onInsertRef={bot.pickImage}/>}/>}>
          {atts.err&&<div className="ac-attach-err" role="alert">{atts.err}</div>}
          <div className="ac-attach-live" role="status" aria-live="polite">{atts.announce}</div>
          {bot.chips.length>0&&<div className="ac-attach-row"><ComposerChipRow chips={bot.chips} usedIds={bot.usedIds} onDropChip={bot.dropDictChip}/></div>}
          {!hidden&&<SlashList {...slash}/>}
          <ComposerInput ref={editor} {...slash.inputProps} onFocus={()=>{slash.syncSelection();bot.insertHere()}} onPaste={bot.paste.onPaste} copyCwd={dir} autoFocus={wasDraft.current && !hidden} className="ac-composer" references={slash.references} history={history} value={draft} onChange={edit} assistScope={scope} placeholder={placeholder} onKeyDown={e=>{
            if(slash.handleKey(e))return
            if(!isSendKey(e))return
            e.preventDefault()
            if(!e.repeat)void send()
          }}/>
          <ComposerBar lead={shelfSplit?extras:undefined} model={<>
            {b && supportsBotChat(b.coordinatorCliId) && <BotModelPicker cliId={b.coordinatorCliId} picker={picker} disabled={!pickerReady} onChoose={choose}/>}
            </>} actions={<>
              {!shelfSplit&&extras}
              {!hidden&&<VoiceButton editorRef={editor} ptyId={'bot:'+scope} inline bindToEditor onText={text=>{if(alive.current&&!hidden)insertVoiceAtSelection(editor.current,text,edit)}}
                context={{cwd:dir||undefined,chat:()=>view.turns.slice(-40).map(x=>x.text).join('\n')}} defer={!!local?.direct} autoSend={{gate:()=>requesting||atts.busy||!!recipient&&busy?'busy':sendOff?'blocked':'ready',send:()=>void send()}}/>}
              {draft.trim().length>MAX_BOT_MESSAGE&&<small role="alert">{t('teamUi.bot.chat.tooLong')}</small>}
              {busy && <button type="button" className="ac-icon-button" data-bot-stop disabled={!pendingId || !!stopping} aria-label={t('teamUi.bot.chat.stop')} onClick={()=>pendingId && void stop(pendingId)}><StopIcon size={16}/></button>}
                <button type="button" className="ac-bar-send" data-bot-send data-tip={queueing?t('botComposer.busy'):targetIssue&&targetIssue!=='checking'?t(`teamUi.bot.scope.why.${targetIssue}`):t('chat.send.tip',{hint:t('chat.send.hintShort')})} disabled={sendOff} aria-label={t(queueing?'chat.tb.queueAdd':'teamUi.bot.chat.send')} onClick={()=>void send()}><SendIcon size={16}/></button>
            </>}/>
        </ComposerFrame>
        {b&&<div className="ac-toolbar-foot pbot-composer-foot" data-bot-composer-kind="bot" aria-label={t('botComposer.kind')}>
          <div className="ac-toolbar-context">
            {textWorkers?<BotScopeControls projectId={projectId} bot={b} settings={scopeSettings} recipient={recipient} compact visible={!hidden} settingsAnchor={moreAnchor}
              disablePick={busy||requesting||!!retryOf.current||available!=='ready'||!!loadError||!loaded} onPick={r=>{setRecipient(r);setSendError(null)}}/>:
              <span className="pbot-composer-identity" data-tip={botEngineName(b.coordinatorCliId)}><BotPortrait projectId={projectId} bot={b}/><b dir="auto">{b.name}</b></span>}
            <span className="ac-toolbar-location" title={profile?.project.name}><FolderIcon size={14}/><span dir="auto">{profile?.project.name}</span></span>
            {/* 分支名在悬停里；它在跑、或合并面板已经打开时按钮灰着，位置不动 */}
            {workspace?.kind==='tree'&&<span className="pbot-composer-merge" data-bot-branch={workspace.branch} data-tip={t('teamUi.bot.chat.branch',{branch:workspace.branch})}>
              <button type="button" className="ui-btn ui-btn--sm" data-bot-merge-open disabled={busy||mergeOpen||!native.mountId} aria-label={t('teamUi.bot.merge.action')} onClick={()=>setMergeOpen(true)}><GitBranchIcon size={12}/>{t('teamUi.bot.merge.confirm')}</button></span>}
            {workspace?.kind==='unisolated'&&<small className="pbot-hint" data-bot-unisolated role="note">{t('teamUi.bot.chat.unisolated')}</small>}
          </div>
        </div>}
      </div>}
    </section>
  </MemoryHostContext.Provider>)
}
