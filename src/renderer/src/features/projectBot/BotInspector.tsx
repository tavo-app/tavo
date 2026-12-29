import {useId,useRef,useState,type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import type {BotConversationKey,BotConversationTurn} from '../../../../shared/botConversation'
import type {BotRelayExecutionView,BotRelayProposal} from '../../../../shared/botRelayProposal'
import type {BotIdentity, ProjectBotView} from '../../../../shared/projectBot'
import {botEngineName} from './botEngineName'
import {useT} from '../../i18n'
import {usePopOrigin} from '../../ui/popOrigin.ts'
import {usePresence} from '../../ui/usePresence'
import {useOnElement,useRequest} from '../../ui/effects.ts'
import {InfoIcon,CloseIcon,ChevronLeftIcon, PlusIcon} from '../../ui/Icons'
import {MemoryPage} from '../assistant/MemoryPage'
import type {MemoryFocus} from '../assistant/assistantUi'
import {BotUsagePanel} from './BotUsagePanel'
import {BotProjectBriefEditor} from './BotProjectBriefEditor'
import {BotIdentityEditor} from './BotIdentityEditor'
import {BotTaskWorkCard,taskPhaseLabel} from './BotTaskWorkCard'
import {BotHistoryPanel} from './BotHistoryPanel'
import {valueOf} from './botReplies'
import {InspectorWorkspace,InspectorTaskHome,type InspectorPage} from './InspectorOverview'
import {inspectorTask,showsEarlierTaskRecords,type InspectorTimeline} from './inspectorTask'
import {workView} from '../../../../shared/botTextWork'
import {ReceiptChip} from './BotTimeline'
import {BotReading} from './BotReading'
import {BotPortrait} from './BotPortrait'
import {RolePill,observedRows} from './BotConversationPlan'
import {useRoleCardOf} from '../team/useRoleCardOf'
import {memberPage,type PlanPage,type PlanPointer} from './botPlanDisclosure'
import './botInspector.css'

type Props={/** 画布上：开它的按钮放进节点标题栏的这一格（null = 那一格还没挂上） */buttonSlot?:HTMLElement|null;/** 跟在那颗按钮后面、放进同一格的（历史 / 新建） */headActions?:ReactNode;timeline?:InspectorTimeline;activeMember?:readonly string[];legacy?:boolean;onWorkflow:(trigger:HTMLElement,source?:string,library?:boolean)=>void;onTaskOpen:(ptr:PlanPointer,page:PlanPage,trigger:HTMLElement)=>void;conversation:BotConversationKey;profile:ProjectBotView|null;turns:BotConversationTurn[]; persisted:boolean;
  contextual?:{viewKey:string;title:string;body:ReactNode;returnTo:HTMLElement|null};disabled:boolean;open:boolean;onOpen:(open:boolean)=>void;onQuote?:(text:string)=>void;
  /** 对话里「用到 N 条记忆」/「记住了 N 条」点进来：n 变了就切到「记忆」页并定位到那一条（统一记忆第一期） */
  memoryFocus?:MemoryFocus|null;onBriefChange:(brief: string)=>void;onIdentityChange:(identity: BotIdentity)=>void}
type RecordView={plan:BotRelayProposal|null;execution:BotRelayExecutionView|null}
const NOTHING_YET:RecordView={plan:null,execution:null}
// A deliberate read of this conversation only: no polling, model calls, role startup or workspace traversal.
function CurrentProgress({conversation,persisted}:{conversation:BotConversationKey;persisted:boolean}) {
  const t=useT(),{projectId,botId,conversationId}=conversation
  const read=useRequest<RecordView>(persisted?JSON.stringify([projectId,botId,conversationId]):null,async()=>{
    const plan=valueOf(await window.api.projectBots.readRelayDraft(conversation))
    const execution=plan?valueOf(await window.api.projectBots.relayStatus(conversation)):null
    if(plan&&execution?.revision!==plan.revision)throw Error('binding-conflict')
    return {plan,execution}
  })
  const data=persisted?read.data:NOTHING_YET,again=()=>read.reload({clear:true})
  if(read.error&&!read.loading)return <p role="alert">{t('teamUi.bot.errStore')} <button className="ui-btn ui-btn--sm" onClick={again}>{t('botInspector.refresh')}</button></p>
  if(!data)return <p role="status">{t('teamUi.bot.loading')}</p>
  const {plan,execution}=data,run=execution?.run
  return <>
    {!plan ? <p>{t('botInspector.noActivity')}</p> : <>
        <strong>{run?t(taskPhaseLabel(run.phase,run.work)):t(plan.confirmed?'botInspector.reviewed':'botInspector.draft')}</strong>
        <p>{plan.details.scope}</p><p className="pbot-relay-hint">{t('botInspector.sequence')}</p>
        {!run&&execution&&<p className="pbot-relay-hint">{t(execution.readiness==='ready'?'botInspector.notStarted':`teamUi.bot.relay.reason.${execution.readiness}`)}</p>}
        {!run&&plan.confirmed&&<p className="pbot-relay-hint" data-bot-work-empty>{t('botWork.empty')}</p>}
        {run?.work&&<BotTaskWorkCard base={run.codeScope?.baseCommit} key={run.runId} work={run.work} t={t} conversation={conversation} revision={run.revision} runId={run.runId}/>}
        {run?.phase==='declined'&&run.declineReason&&<details open><summary>{t('teamUi.bot.relay.declineReason')}</summary><p>{run.declineReason}</p></details>}
        {run?.resultText&&<details><summary>{t('teamUi.bot.relay.result')}</summary><div data-bot-inspector-result><BotReading text={run.resultText} source/></div></details>}
      </>}
    {persisted && <button className="ui-btn ui-btn--sm ui-btn--ghost pbot-inspector-refresh" onClick={again}>{t('botInspector.refresh')}</button>}
  </>
}
export function BotInspector({headActions,buttonSlot,conversation,profile,turns,persisted,disabled,open,contextual,onOpen,onQuote,memoryFocus,onBriefChange,onIdentityChange,activeMember,legacy,onWorkflow,onTaskOpen,timeline}:Props) {
  const t=useT(),id=useId(),[page,setPage]=useState<InspectorPage|null>(null)
  const trigger=useRef<HTMLButtonElement>(null),heading=useRef<HTMLHeadingElement>(null)
  const lookup=useRoleCardOf(false),task=inspectorTask(turns,legacy,timeline),motion=usePresence(open),sheet=useRef<HTMLElement|null>(null)
  usePopOrigin(sheet,open)
  /** 记忆页的新增表单：「＋」在标题栏，表单在页里 */
  const [memAdd,setMemAdd]=useState(false)
  const [shownFocus,setShownFocus]=useState<number>(),asked=memoryFocus?.n
  if(shownFocus!==asked){setShownFocus(asked);if(memoryFocus)setPage('memory')}
  useOnElement(heading,el=>{if(open&&motion.mounted){el.focus({preventScroll:true});el.closest('aside')?.scrollTo(0,0)}},{key:JSON.stringify([open,motion.mounted,contextual?.viewKey,page]),afterPaint:true})
  const textWork=task.kind==='work'&&task.turn.work?workView(task.turn.work,task.turn.status):null
  const facts=task.kind==='batch'?task.row:textWork
  const recordRoles=facts?<div className="bi-record-roles"><ReceiptChip who="builder" receipt={facts.builder}/><ReceiptChip who="inspector" receipt={facts.inspector}/></div>:null
  const close=()=>{const origin=contextual?.returnTo;onOpen(false);(origin?.isConnected?origin:trigger.current)?.focus({preventScroll:true})}
  function back(){
    if(contextual){onOpen(true);return}
    const was=page;setPage(null);setMemAdd(false)
    requestAnimationFrame(()=>heading.current?.closest('aside')?.querySelector<HTMLElement>('[data-inspector-nav="'+was+'"]')?.focus({preventScroll:true}))
  }
  const button=<button type="button" ref={trigger} data-bot-inspector-open disabled={disabled||!profile}
      aria-expanded={open} aria-controls={id} aria-label={t('botInspector.title')} data-tip={t('botInspector.title')}
      className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" onClick={()=>open?close():onOpen(true)}><InfoIcon size={16}/></button>
  const taskKind=task.kind==='work'||task.kind==='batch'?'record':task.kind
  return <>
    {buttonSlot===undefined?<>{button}{headActions}</>:buttonSlot&&createPortal(<>{button}{headActions}</>,buttonSlot)}
    {motion.mounted&&<aside ref={el=>{sheet.current=el;if(el)el.inert=!open}} aria-hidden={!open} data-pop="panel" data-state={motion.dataState} onAnimationEnd={motion.onAnimationEnd} id={id} data-bot-inspector aria-labelledby={id+'-title'} className="pbot-relay-sheet pbot-inspector"
      onKeyDown={e=>{if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.stopPropagation();close()}}}>
      <div className="pbot-relay-title">
        {(contextual||page)&&<button type="button" className="bi-back ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" data-inspector-back aria-label={t('botInspector.back')} data-tip={t('botInspector.back')} onClick={back}><ChevronLeftIcon size={16}/></button>}
        {!contextual&&!page&&profile&&<BotPortrait projectId={conversation.projectId} bot={profile.identity}/>}
        <h3 ref={heading} id={id+'-title'} tabIndex={-1} dir="auto">{contextual?.title??(page?t(page==='activity'?'botInspector.taskRecords':`botInspector.module.${page}`):profile?.identity.name??t('botInspector.title'))}</h3>
        {!contextual&&page==='memory'&&<button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" data-mem-add aria-expanded={memAdd} aria-label={t('assistant.mem.a.add')} data-tip={t('assistant.mem.a.add')} onClick={()=>setMemAdd(!memAdd)}><PlusIcon size={16}/></button>}
        <button className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={t('botInspector.close')} data-bot-inspector-close onClick={close}><CloseIcon size={16}/></button></div>
      {contextual?contextual.body:<section className="pbot-inspector-body" data-inspector-page={page??'home'}>
        {/* 首页只有一份清单；这段对话真有任务记录时，才在上面多一块（没有就不写「还没有」） */}
        {!page&&(taskKind==='plan'||taskKind==='record'||taskKind==='legacy'||taskKind==='unavailable')&&<InspectorTaskHome t={t} kind={taskKind} title={task.kind==='plan'?task.plan.body.title:task.kind==='batch'?task.row.title||t('teamUi.bot.tl.task'):textWork?t('teamUi.bot.work.title'):undefined}
          phase={task.kind==='plan'?t(`teamUi.bot.plan.${task.plan.phase}`):facts?t(`teamUi.bot.tl.stage.${facts.stage}`):undefined}
          roles={task.kind==='plan'?<ol className="bi-relay">{observedRows(task.plan,activeMember).map((row,i)=><li key={i}><small>{String(i+1).padStart(2,'0')}</small><RolePill row={row} card={lookup(row.role)} onOpen={el=>onTaskOpen({source:task.source,rev:task.plan.rev},memberPage(task.plan,i),el)}/></li>)}</ol>:recordRoles}
          onGraph={el=>onWorkflow(el,task.kind==='plan'?task.source:undefined)} onRecords={()=>setPage('activity')}/>}
        {!page&&showsEarlierTaskRecords(task,turns,legacy,timeline)&&<button type="button" className="bi-task-link" data-inspector-nav="activity" data-inspector-other-records onClick={()=>setPage('activity')}>{t('botInspector.otherHandoffs')}</button>}
        {!page&&timeline?.failed&&task.kind!=='unavailable'&&<p role="status">{t('botInspector.unavailableHint')}</p>}
        {!page&&profile&&<InspectorWorkspace t={t} onPage={(v,el)=>v==='workflow'?onWorkflow(el,undefined,true):setPage(v)}/>}
        {page==='profile' && profile && <>
          <BotIdentityEditor bot={{projectId:conversation.projectId,botId:conversation.botId}}
            identity={profile.identity} disabled={disabled} onChange={onIdentityChange}/>
          <dl className="pbot-relay-terms">
            {([['botInspector.engine',botEngineName(profile.identity.coordinatorCliId)],['botInspector.project',profile.project.name]] as const)
            .map(([label,v])=><div className="pbot-inspector-row" key={label}><dt>{t(label)}</dt><dd>{v}</dd></div>)}
          </dl>
          <BotProjectBriefEditor bot={{projectId:conversation.projectId,botId:conversation.botId}}
            value={profile.projectBrief} disabled={disabled} onChange={onBriefChange}/>
        </>}
        {/* 记忆页 = 和个人助理同一个 MemoryPage，范围是这个 Bot（统一记忆第一期 Task 7）；Bot 的待审只在这里审 */}
        {page==='memory'&&<MemoryPage active={open} scope={{kind:'bot',projectId:conversation.projectId,botId:conversation.botId}} onQuote={onQuote} focus={memoryFocus} add={{open:memAdd,set:setMemAdd}}/>}
        {page==='usage'&&<BotUsagePanel turns={turns} t={t}/>}
        {page==='activity'&&<>
          {turns.filter(v=>v.work).reverse().map(turn=>{const r=workView(turn.work!,turn.status);return <section key={turn.requestId} className="bi-record" data-inspector-text-record={turn.requestId}><h4>{t('teamUi.bot.work.title')}</h4><small>{t(`teamUi.bot.tl.stage.${r.stage}`)}</small><ReceiptChip who="builder" receipt={r.builder}/><ReceiptChip who="inspector" receipt={r.inspector}/></section>})}
          {timeline?.rows.map(row=><section key={row.id} className="bi-record" data-inspector-batch-record={row.id}><h4 dir="auto">{row.title||t('teamUi.bot.tl.task')}</h4><small>{t(`teamUi.bot.tl.stage.${row.stage}`)}</small><ReceiptChip who="builder" receipt={row.builder}/><ReceiptChip who="inspector" receipt={row.inspector}/></section>)}
          {(legacy||!!timeline?.rows.length)&&<CurrentProgress conversation={conversation} persisted={persisted}/>}</>}
        {page==='files'&&profile&&<BotHistoryPanel conversation={conversation} profile={profile}/>}
      </section>}
    </aside>}
  </>
}
