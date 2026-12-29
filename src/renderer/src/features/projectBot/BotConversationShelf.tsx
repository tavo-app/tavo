// Only the common presentation is borrowed: a Bot is never resolved through a personal leaf or session. Its real members
// come from its own scoped channel, matched by conversation (BotCrew.tsx); the text-only rounds below stay plan records.
import {useEffect,useMemo,useRef,useState,type Ref} from 'react'
import type {BotConversation,BotConversationKey} from '../../../../shared/botConversation'
import type {PluginInfo} from '../../../../shared/types'
import type {BotMemberConversation} from '../../../../shared/botMemberConversation'
import {crewAsking,type CrewFilter} from '../../../../shared/shelfCrew'
import {useT} from '../../i18n'
import {useStore} from '../../store'
import {ChevronRightIcon,UsersIcon} from '../../ui/Icons'
import {useRoleCardOf} from '../team/useRoleCardOf'
import {SuppliedConversationShelf} from '../agentChat/ConversationShelf'
import {ShelfUiFeed} from '../agentChat/conversationShelfFeed'
import {SectionBoundary} from '../../ui/SectionBoundary'
import {useRequest,useSubscription} from '../../ui/effects'
import {usePublishCrew} from '../agentChat/crewView.ts'
import {BotCrewPage,useBotCrew} from './BotCrew'
import {BotPlanDetails,observedRows,RolePill} from './BotConversationPlan'
import {memberIndex,memberPage,type PlanPage,type PlanFocus} from './botPlanDisclosure'
import {BotShelfAssets} from './BotShelfAssets'
import {botShelfMeter,botShelfRounds,textRunFits,type BotShelfRound} from './botShelfModel'
import {planRoleName} from './BotInquiryCard'
import {useBotMember} from './useBotMember'
import {CrewGraphButton} from './CrewGraphDialog'
import type {BotIdentity} from '../../../../shared/projectBot'
type Props={onGraph:(el:HTMLElement,source?:string,library?:boolean)=>void;bot?:BotIdentity;conversation:BotConversationKey;doc:BotConversation|null;leafId:string;frameId?:string;nodeId?:string;
 split:boolean;max:boolean;shown:boolean;loading:boolean;failed:boolean;activeMember?:readonly string[];dismissPanelRef?:Ref<()=>void>
 /** 项目目录：快捷终端起在这里（不是这段对话自己的那份代码） */
 cwd?:string
 /** 这段 Bot 对话接入的 / 真用过的插件（会话快照里的） */
 plugins?:readonly string[];usedPlugins?:readonly string[]
 /** 哪家 agent、会话开着没有：插件页的「+」往这个会话里接 */
 cli?:string;sessionId?:string}
const NO_IDS:readonly string[]=[],NO_INFOS:readonly PluginInfo[]=[]
function Empty({waiting,failed}:{waiting?:boolean;failed?:boolean}){
 const t=useT()
 return <div className="cs-empty" role="status" data-bot-shelf-empty="crew"><UsersIcon size={20}/>
  <p>{t(failed?'teamUi.bot.chat.loadError':waiting?'teamUi.bot.loading':'teamUi.bot.shelf.empty.crew')}</p></div>
}
function NoneHere(){
 const t=useT()
 return <div className="cs-empty" role="status" data-crew-none=""><UsersIcon size={20}/><p>{t('chat.shelf.crewNone')}</p></div>
}
function Crew({conversation:k,rounds,activeMember,frameId,filter}:{filter:CrewFilter;conversation:BotConversationKey;rounds:BotShelfRound[];activeMember?:readonly string[];frameId?:string}){
 const t=useT(),lookup=useRoleCardOf(false),[limit,setLimit]=useState(3)
 const [open,setOpen]=useState<string|null|undefined>(),[focus,setFocus]=useState<PlanFocus|null>(null)
 const listed=filter==='all'?rounds.slice(0,limit):rounds
 const current=open===undefined?rounds[0]?.source:open
 const round=focus&&rounds.find(r=>r.source===current&&r.source===focus.source&&r.plan.rev===focus.rev)
 const selected=round&&focus?.kind==='role'&&memberIndex(round.plan,focus)>=0?focus:null
 const m=useBotMember(k,selected?.source,selected?.rev,selected?.run,selected?.run&&round&&round.plan.runs.some(r=>r.id===selected.run&&r.state==='running')?'pane':'archive')
 const detach=(actual:BotMemberConversation)=>{
  if(!round||!selected||actual.id!==selected.run||actual.role!==selected.role)return
  useStore.getState().showBotPane({...k,kind:'botMember',source:round.source,rev:round.plan.rev,run:actual.id,role:actual.role},
   t('teamUi.bot.member.tab',{role:planRoleName(t,actual.role,lookup(actual.role))}),frameId)
 }
 const select=(r:BotShelfRound,page:PlanPage)=>{
  if(page.kind==='overview'||!page.run||memberIndex(r.plan,page)<0){setFocus(null);return}
  setFocus({source:r.source,rev:r.plan.rev,...page})
 }
 if(!rounds.length)return <Empty/>
 return <div className="cs-library cs-crew pbot-shelf-crew"><div className="cs-rounds">
  {listed.map(r=>{
   // 选了一类：有这一类的几轮都摊开，人是冲着人来的
   const expanded=filter!=='all'||r.source===current,p=r.plan,rows=observedRows(p,activeMember)
   return <section className="cs-round" key={r.source+':'+p.rev} data-bot-shelf-round={r.source}>
    <button type="button" className="cs-round-head" aria-expanded={expanded} onClick={()=>{setOpen(expanded?null:r.source);setFocus(null)}}>
     <ChevronRightIcon className="cs-turn-chevron" size={12}/><span className="cs-round-number">{t('chat.workbar.round',{n:r.round})}</span>
     <span className="cs-round-title"><b dir="auto">{p.body.title}</b></span></button>
    {expanded&&<div className="pbot-shelf-members">{p.runs.map((run,ordinal)=>{const i=run.index??ordinal
     if(!textRunFits(filter,rows[i].state))return null
     return <div key={run.id} data-bot-shelf-run={run.id}><RolePill row={rows[i]} card={lookup(rows[i].role)} expanded={selected?.run===run.id}
      onOpen={()=>selected?.run===run.id?setFocus(null):select(r,memberPage(p,i))}/>
      {selected?.run===run.id&&<BotPlanDetails inline plan={p} page={selected} member={m} activeMember={activeMember} onPage={page=>select(r,page)} onDetach={detach}/>}</div>})}</div>}
   </section>})}
 </div>{filter==='all'&&(rounds.length>limit||limit>3)&&<button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={()=>setLimit(n=>n<rounds.length?n+8:3)}>
  {limit<rounds.length?t('chat.workbar.olderGroups',{n:Math.min(8,rounds.length-limit)}):t('chat.workbar.lessGroups')}</button>}</div>
}
export function BotConversationShelf({conversation:k,doc,leafId,frameId,nodeId,split,max,shown,loading,failed,activeMember,onGraph,bot,dismissPanelRef,cwd,plugins=NO_IDS,usedPlugins=NO_IDS,cli,sessionId}:Props){
 const t=useT(),lookup=useRoleCardOf(false)
 const feed=useMemo(()=>new ShelfUiFeed(['bot',k.projectId,k.botId,k.conversationId]),[k])
 const inventory=useRequest(plugins.length||usedPlugins.length?'plugins':null,()=>window.api.plugins.list())
 useSubscription(window.api.plugins.onChanged,()=>inventory.reload())
 const anchor=useMemo(()=>frameId&&nodeId?{frameId,moduleId:nodeId}:undefined,[frameId,nodeId])
 const rounds=useMemo(()=>botShelfRounds(k,doc),[k,doc]),latest=rounds[0],plan=latest?.plan
 const stamp=plan?JSON.stringify([plan.rev,plan.phase,...plan.runs.map(r=>r.state)]):'none'
 const previous=useRef<string>()
 useEffect(()=>{
  if(loading||failed)return
  if(previous.current!==undefined&&previous.current!==stamp&&plan)feed.note('crew',stamp)
  previous.current=stamp
 },[stamp,feed,loading,failed,plan])
 const forGraph=doc?.turns.filter(x=>x.proposal&&!x.proposal.routePending).at(-1)
 const pending=loading||failed
 const crew=useBotCrew(k,doc,feed,shown),real=crew.batches.length>0
 usePublishCrew(leafId,crew.batches)
 // The graph shows whichever was dispatched last: real members, or a text-only plan proposed after them
 const [graphFrom,openGraph]=useState<HTMLElement|null>(null)
 const newestReal=crew.batches[0],liveGraph=!!newestReal&&!(forGraph&&forGraph.createdAt>newestReal.at)
 // Below real members the text-only rounds get a heading, and nothing to show is nothing at all (not「no members yet」)
 const fitting=(f:CrewFilter)=>f==='all'?rounds:rounds.filter(r=>observedRows(r.plan,activeMember).some((row,i)=>r.plan.runs.some((run,n)=>(run.index??n)===i)&&textRunFits(f,row.state)))
 const text=(f:CrewFilter,rounds:BotShelfRound[])=>pending?!real&&<Empty waiting={loading} failed={failed}/>:<>
  {real&&rounds.length>0&&<div className="cs-log-head"><strong>{t('teamUi.bot.work.title')}</strong><small>{rounds.length}</small></div>}
  {!rounds.length&&forGraph?.proposal?.phase==='offered'?<p className="wf-note">{t('botWorkflow.pendingCrew')}</p>
   :(rounds.length>0||!real)&&(f!=='all'&&!rounds.length?<NoneHere/>:<Crew conversation={k} rounds={rounds} activeMember={activeMember} frameId={frameId} filter={f}/>)}</>
 return <SectionBoundary label="shelf"><SuppliedConversationShelf feed={feed} termCwd={cwd} pluginAdd={{cli,running:true,panels:false,wait:sessionId?undefined:t('chat.shelf.plugBotFirst'),
   attach:async id=>sessionId?(await window.api.agentChat.attachPlugin(sessionId,[id])).results[0]:undefined}} ids={plugins} infos={inventory.data??NO_INFOS} leafId={leafId} owner={nodeId??leafId} history={k.conversationId}
   anchor={anchor} dismissPanelRef={dismissPanelRef} shown={shown} insetSplit={split} max={max||split} state={pending?'unknown':plan?'active':'none'} plan={!pending&&plan?botShelfMeter(plan):null}
   planContent={plan&&!pending&&<div className="pbot-shelf-plan"><small>{t('teamUi.bot.shelf.lastDispatch')}</small><strong dir="auto">{plan.body.title}</strong>
     <span>{t(`teamUi.bot.plan.${plan.phase}`)}</span>{observedRows(plan,activeMember).map((row,i)=><RolePill key={i} row={row} card={lookup(row.role)}/>)}</div>}
   pages={{asking:crewAsking(crew.batches),planEmpty:failed?t('teamUi.bot.chat.loadError'):undefined,
    crew:({actions,shown:on,filter,onFilter})=>{const texts=fitting(filter);return <BotCrewPage filter={filter} onFilter={onFilter} moreBelow={!pending&&texts.length>0} tools={<CrewGraphButton batch={liveGraph?newestReal:undefined} plan={forGraph?.proposal} onOpen={liveGraph?openGraph:el=>onGraph(el,forGraph?.requestId)}/>} actions={c=>on&&actions(c)} conversation={k} model={crew} leafId={leafId} frameId={frameId} bot={bot}
     graph={graphFrom?{close:()=>openGraph(null),library:()=>{openGraph(null);onGraph(graphFrom,undefined,true)}}:undefined}>{text(filter,texts)}</BotCrewPage>},
    assets:hosts=><BotShelfAssets conversation={k} feed={feed} cwd={cwd} leafId={leafId} hosts={hosts} started={!!doc} waiting={loading} failed={failed}/>,usedPlugins}}/></SectionBoundary>
}
