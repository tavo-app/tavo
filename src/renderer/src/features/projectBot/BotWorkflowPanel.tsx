import {BOT_REHEARSAL_LIMITS} from '../../../../shared/botRehearsal'
import {useEffect,useMemo,useRef,useState} from 'react'
import {graphFromPlan,graphOrder,instantiateGraph,isWorkflowRoleId,planForGraph,workflowPlanForGraph,type WorkflowLibrary,type WorkflowNode,type WorkflowRecipe} from '../../../../shared/botWorkflow'
import {PLAN_ROLES,planRunAt,type PlanRole,type PlanRecord} from '../../../../shared/botCoordinatorPlan'
import type {BotConversation,BotConversationKey,BotConversationParams,BotModelCatalog} from '../../../../shared/botConversation'
import type {BotIdentity} from '../../../../shared/projectBot'
import type {I18nKey} from '../../../../shared/i18n'
import {useStore} from '../../store'
import {useT} from '../../i18n'
import {roleText} from '../../roleText'
import {ChevronLeftIcon,ChevronRightIcon,FolderIcon,GitBranchIcon,PlusIcon} from '../../ui/Icons'
import {WorkflowDiagram,WorkflowMini,workflowLanes,type WorkflowDropButtonProps} from './WorkflowDiagram'
import {useExpertRoles} from '../team/ExpertRoleLibrary'
import {parallelRolePlacement,placeWorkflowRole,placementKey,workflowRoleIssue,type WorkflowPlacement,type WorkflowRoleIssue} from './workflowRolePlacement'
import {WorkflowRoleDialog,WorkflowSavedRail} from './WorkflowEditorPanels'
import {BotWorkflowDialog} from './BotWorkflowDialog'
import {WorkflowPresetPicker} from './WorkflowPresetPicker'
import {buildWorkflowDraft,buildWorkflowSop,draftNameCollision,newWorkflowName,toggleDraftLink,type WorkflowArchitecture} from './workflowDraftGraph'
import {useWorkflowWiring} from './useWorkflowWiring'
import {RoleFaceFrame} from '../../ui/mascot/RoleFace'
import {roleFaceOf} from '../../ui/mascot/roleFaceOf'
import {useBotMember} from './useBotMember'
import {BotRehearsalPanel} from './BotRehearsalPanel'
import {botEngineName} from './botEngineName'
import {valueOf} from './botReplies'
import type {WorkerChoice} from '../../../../shared/botWorkerChoice'
import {WorkflowRoleFields} from './WorkflowRoleFields'
import './botWorkflow.css'

type Props={initialTab?:'graph'|'library';conversation:BotConversationKey;doc:BotConversation|null;bot?:BotIdentity;source?:string;activeMember?:readonly string[];catalog:BotModelCatalog|null;canSend:boolean;engineReady:boolean;availableRoles?:PlanRole[];params:BotConversationParams;onChange:(c:BotConversation)=>void;onReturn:()=>void;onDismiss:()=>void;onLibrary:(el:HTMLElement)=>void}
const btn='ui-btn ui-btn--sm',ghost=btn+' ui-btn--ghost'
const roleIssueLabel:Record<WorkflowRoleIssue,I18nKey>={unsupported:'botWorkflow.roleUnsupported','offer-role':'botWorkflow.roleOfferOnly','offer-limit':'botWorkflow.roleOfferLimit'}
type Editing={choices?:Record<string,WorkerChoice>;kind:'batch'|'form';source?:string;fromList?:boolean;fromSop?:boolean;recipeId?:string;rev:string|null;nodes:WorkflowNode[];name:string;cue:string;automatic:boolean}
export function BotWorkflowPanel({initialTab,conversation:k,doc,bot,source,params,catalog,activeMember,canSend,engineReady,availableRoles,onChange,onReturn,onDismiss,onLibrary}:Props){
 const t=useT(),roster=useStore(s=>s.roles),api=window.api.projectBots
 const turns=(doc?.turns??[]).filter(x=>x.proposal&&!x.proposal.routePending)
 const [chosen,pick]=useState(source??turns.at(-1)?.requestId),round=turns.find(x=>x.requestId===(chosen??turns.at(-1)?.requestId)),p=round?.proposal
 const sidebar=initialTab==='library'
 const [dialogOpen,showDialog]=useState(!sidebar),[edit,setEdit]=useState<Editing|null>(null),[picked,pickRecipe]=useState<WorkflowRecipe|null>(null)
 const orderPanel=useRef<HTMLElement>(null),stage=useRef<HTMLElement>(null)
 const [starter,setStarter]=useState(false)
 const [useGoal,setUseGoal]=useState(false),goalField=useRef<HTMLTextAreaElement>(null),useButton=useRef<HTMLButtonElement>(null)
 const [loadedLibrary,setLibrary]=useState<{scope:string;value:WorkflowLibrary}|null>(null),[tick,refresh]=useState(0),[scopeError,setScopeError]=useState(false)
 const scopeKey=JSON.stringify([k.projectId,k.botId])
 const library=loadedLibrary?.scope===scopeKey?loadedLibrary.value:null
 const [focus,select]=useState<number|null>(null),[goal,setGoal]=useState(''),[local,showLocal]=useState(false)
 const [notice,report]=useState<I18nKey|null>(null),[busy,setBusy]=useState(false),alive=useRef(true),lock=useRef(false)
 const [placement,place]=useState<WorkflowPlacement|null>(null)
 const placementAnchor=useRef<HTMLButtonElement|null>(null),experts=useExpertRoles(!!edit)
 useEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[])
 useEffect(()=>{if(useGoal)goalField.current?.focus()},[useGoal])
 useEffect(()=>{let here=true;setScopeError(false);void api.readWorkflows({projectId:k.projectId,botId:k.botId}).then(r=>{if(here){if(r.ok)setLibrary({scope:scopeKey,value:r.value});else setScopeError(true)}},()=>{if(here)setScopeError(true)})
  return ()=>{here=false}
 },[api,k.projectId,k.botId,scopeKey,tick])
 const nodes=useMemo(()=>edit?.nodes??picked?.nodes??(p?graphFromPlan(p.body):[]),[edit?.nodes,picked?.nodes,p?.body]),selected=focus!==null?nodes[focus]:null
 const [wavePage,setWavePage]=useState(0),lanes=useMemo(()=>workflowLanes(nodes),[nodes])
 const waveGroups=useMemo(()=>{
  if(nodes.length<=64)return lanes.map((group,wave)=>({group,wave}))
  const flat=lanes.flatMap((group,wave)=>group.map(i=>[i,wave] as const)),page=Math.min(wavePage,Math.ceil(flat.length/24)-1)
  const groups:{group:number[];wave:number}[]=[]
  for(const [i,wave] of flat.slice(page*24,(page+1)*24)){
   const last=groups.at(-1)
   if(last?.wave===wave)last.group.push(i);else groups.push({wave,group:[i]})
  }
  return groups
 },[lanes,nodes.length,wavePage])
 const roleCounts=useMemo(()=>{const result=new Map<string,number>();for(const n of nodes)result.set(n.role,(result.get(n.role)??0)+1);return result},[nodes])
 const pageIndex=Math.min(wavePage,Math.ceil(nodes.length/24)-1)
 const viewPlan=!picked&&!edit?p:undefined
 const role=(id:string)=>{const r=roster.find(o=>o.id===id);return r?roleText(r,'name'):PLAN_ROLES.includes(id as PlanRole)?t(`roles.b.${id as PlanRole}.name`):id}
 const run=focus!==null&&viewPlan?planRunAt(viewPlan,focus):undefined
 const m=useBotMember(k,run?round?.requestId:undefined,run?viewPlan?.rev:undefined,run?.id,run?.state==='running'?'pane':'archive')
 const seen=m&&m!=='unavailable'?m:null
 const current=!!p&&doc?.turns.at(-1)?.requestId===round?.requestId&&p.phase==='offered'&&!p.routePending&&!p.origin
 const explicit=!!picked||edit?.kind==='form'||!!p?.body.format
 const compile=explicit?workflowPlanForGraph:planForGraph
 const real=!!compile('graph','goal',nodes,PLAN_ROLES)
 const roleBlocked=!!availableRoles&&nodes.some(n=>!availableRoles.includes(n.role as PlanRole))
 const rehearsalFits=nodes.length<=BOT_REHEARSAL_LIMITS.steps
 const canPrepare=canSend&&real&&!roleBlocked
 const choiceKey=(role:string,index:number)=>p?.body.format?'step:'+index:role
 const mutable=!!edit&&!busy&&(edit.kind==='form'||current&&edit.rev===p?.rev&&edit.source===round?.requestId)
 const editMode=edit?.kind==='batch'?(p?.body.format?'workflow':'offer'):'template'
 const nameCollision=!!(edit?.kind==='form'&&library&&draftNameCollision(library.items,edit.name,edit.recipeId))
 const saveAllowed=!!edit&&mutable&&!!graphOrder(nodes)&&!nameCollision&&
  (edit.kind==='form'?!!edit.name.trim()&&(!edit.automatic||edit.cue.trim().length>=2):real)
 const starterRoles=starter?roster.filter(r=>isWorkflowRoleId(r.id)):[]
 const wires=useWorkflowWiring({nodes,mutable,apply:rows=>{resetPlacement();patch({nodes:rows})},invalid:()=>report('botWorkflow.invalidLink')})
 function resetPlacement(){placementAnchor.current=null;place(null)}
 function returnToOrigin(anchor:HTMLButtonElement|null,fallback?:number){
  requestAnimationFrame(()=>{
   if(!alive.current)return
   const node=anchor?.isConnected&&!anchor.disabled?anchor:fallback===undefined?null:stage.current?.querySelector<HTMLButtonElement>('[data-wf-node="'+fallback+'"]')
   node?.focus()
  })
 }
 function cancelRolePick(){
  if(!placement)return false
  const anchor=placementAnchor.current
  resetPlacement();returnToOrigin(anchor)
  return true
 }
 function reset(){resetPlacement();wires.reset();setStarter(false);setEdit(null);pickRecipe(null);select(null);setGoal('');setUseGoal(false);report(null);showLocal(false)}
 function close(){
  if(lock.current)return
  const leave=()=>{if(!alive.current||lock.current)return
   if(sidebar){reset();showDialog(false)}else onDismiss()
  }
  if(!edit&&!goal.trim()){leave();return}
  const anchor=document.activeElement instanceof HTMLElement?document.activeElement:null
  useStore.getState().requestConfirm({
   message:t('botWorkflow.discard'),confirmLabel:t('botWorkflow.discardGo'),danger:true,onConfirm:leave,
   onCancel:()=>requestAnimationFrame(()=>{if(alive.current&&anchor?.isConnected&&document.activeElement===document.body)anchor.focus({preventScroll:true})})
  })
 }
 function cancel(){
  if(edit?.fromList){reset();showDialog(false);return}
  resetPlacement();wires.reset();setEdit(null);select(null);report(null)
 }
 function cancelGoal(){
  setUseGoal(false);requestAnimationFrame(()=>useButton.current?.focus({preventScroll:true}))
 }
 function choose(i:number){
  if(!wires.choose(i)){resetPlacement();select(focus===i?null:i)}
 }
 function generic(roleId:string):WorkflowNode{return {role:roleId,title:t('botWorkflow.genericTask',{role:role(roleId)}),criteria:t('botWorkflow.genericCriteria'),needs:[]}}
 function placementLabel(slot:WorkflowPlacement){
  if(slot.kind==='parallel')return t(nodes.length?'botWorkflow.dropParallel':'botWorkflow.firstRole')
  if(slot.kind==='child')return t('botWorkflow.rolePickChild',{role:role(nodes[slot.parent]?.role??'')})
  const before=nodes[slot.from],after=nodes[slot.to]
  return before&&after?t('botWorkflow.dropDependency',{from:role(before.role),to:role(after.role)}):t('botWorkflow.invalidEdge')
 }
 function blocked(r:typeof experts[number]){
  const reason=workflowRoleIssue(nodes,r.id,editMode)
  return !mutable?t('botWorkflow.stale'):reason?t(roleIssueLabel[reason]):undefined
 }
 function aim(slot:WorkflowPlacement,anchor:HTMLButtonElement){
  if(!mutable||lock.current)return
  resetPlacement();placementAnchor.current=anchor;place(slot);wires.reset();report(null)
 }
 function addRole(id:string,slot:WorkflowPlacement){
  if(!edit||!mutable||lock.current)return
  const r=experts.find(s=>s.id===id)
  if(!r||blocked(r))return
  const next=placeWorkflowRole(nodes,generic(r.id),slot,editMode)
  if(!next){report('botWorkflow.invalidEdge');return}
  const anchor=placementAnchor.current
  resetPlacement();wires.reset();patch({nodes:next})
  // Keep the source selected for consecutive children. A root does not select itself.
  if(slot.kind==='child')returnToOrigin(anchor,slot.parent)
  else returnToOrigin(anchor,next.length-1)
 }
 function slotProps(slot:WorkflowPlacement):WorkflowDropButtonProps{
  const label=slot.kind==='child'?t('botWorkflow.addChildSlot',{n:slot.parent+1}):placementLabel(slot)
  const disabled=!mutable||!experts.some(r=>!blocked(r))
  return {'aria-label':label,'data-tip':(disabled?experts.map(blocked).find(Boolean):undefined)??label,
   'aria-expanded':!!placement&&placementKey(placement)===placementKey(slot),'aria-haspopup':'dialog',
   disabled,onClick:e=>aim(slot,e.currentTarget)}
 }
 function beginForm(rows:WorkflowNode[],{from,fromList=false,fromSop=false,name=from?.name??''}:{from?:WorkflowRecipe;fromList?:boolean;fromSop?:boolean;name?:string}={}){
  if(!library)return
  resetPlacement();wires.reset();setStarter(false)
  setEdit({kind:'form',nodes:rows,fromList,fromSop,recipeId:from?.id,rev:library.revision,name,cue:from?.cue??'',automatic:from?.automatic??false})
  showDialog(true);setUseGoal(false);select(null);report(null);showLocal(false)
 }
 function editForm(from?:WorkflowRecipe){
  // When extracting a reusable recipe, never include one-off instructions, criteria or goals.
  beginForm(from?structuredClone(from.nodes):nodes.map(n=>({...generic(n.role),needs:[...n.needs]})),{from})
 }
 function startEmpty(){
  const rows=starter&&!edit&&buildWorkflowDraft('blank')
  if(rows)beginForm(rows,{fromList:true})
 }
 function startStructure(id:WorkflowArchitecture,ids:string[]){
  if(!starter||edit||ids.some(id=>!starterRoles.some(r=>r.id===id)))return
  const rows=buildWorkflowDraft(id,ids.map(generic))
  if(rows)beginForm(rows,{fromList:true})
 }
 function startSop(id:string){
  if(!starter||edit||!library)return
  const form=buildWorkflowSop(id,t,new Set(starterRoles.map(r=>r.id)))
  if(form)beginForm(form.nodes,{fromList:true,fromSop:true,name:newWorkflowName(library.items,form.name)})
 }
 function editBatch(){if(!p||!current)return
  resetPlacement();wires.reset();setEdit({kind:'batch',source:round!.requestId,rev:p.rev,nodes:graphFromPlan(p.body),name:p.body.title,cue:'',automatic:false,...(p.workers?{choices:Object.fromEntries(p.workers.map((w,i)=>[choiceKey(w.role,i),w.choice]))}:{})});select(null);report(null);showLocal(false)
 }
 function patch(v:Partial<Editing>){setEdit(s=>s&&({...s,...v}));report(null)}
 function mutate(i:number,v:Partial<WorkflowNode>){if(edit)patch({nodes:edit.nodes.map((n,j)=>j===i?{...n,...v}:n)})}
 function changeRole(i:number,id:string){
  if(!mutable||!id||!nodes[i])return
  if(!roster.some(r=>r.id===id)||workflowRoleIssue(nodes.filter((_,j)=>i!==j),id,editMode))return
  resetPlacement()
  if(edit?.kind==='batch'&&p?.body.format&&id!==nodes[i].role){
   const choices={...edit.choices};delete choices[choiceKey(nodes[i].role,i)]
   patch({nodes:nodes.map((n,j)=>j===i?{...n,role:id}:n),choices})
  }else mutate(i,{role:id})
 }
 function dependency(from:number,to:number){
  if(!mutable||lock.current)return
  const rows=toggleDraftLink(nodes,from,to)
  if(!rows){report('botWorkflow.invalidLink');return}
  resetPlacement();wires.reset();patch({nodes:rows})
 }
 async function perform(fn:()=>Promise<void>){
  if(lock.current)return;lock.current=true;setBusy(true);report(null)
  try{await fn()}catch(e){if(alive.current){const code=(e as Error).message
    report(code==='binding-conflict'?'botWorkflow.stale':code==='context-limit'?'botWorkflow.limit':code==='invalid-input'?'botWorkflow.invalid':code==='text-role-policy'||code==='text-worker-unsupported'?'botWorkflow.executionRejected':code==='invalid-model'?'botWorkflow.modelNeeded':'botWorkflow.error')}}
  finally{lock.current=false;if(alive.current)setBusy(false)}
 }
 const save=()=>perform(async()=>{
  if(!saveAllowed||!edit)return
  if(edit.kind==='batch'){
   if(!current||edit.rev!==p?.rev||edit.source!==round?.requestId)throw Error('binding-conflict')
   const next=valueOf(await api.reviseWorkflow(k,edit.source!,edit.rev!,edit.nodes,edit.choices&&Object.fromEntries(Object.entries(edit.choices).filter(([id])=>edit.nodes.some((n,i)=>choiceKey(n.role,i)===id)))));if(!alive.current)return
   resetPlacement();wires.reset();onChange(next);setEdit(null);report('botWorkflow.revised')
  }else{
   const next=valueOf(await api.saveWorkflow({projectId:k.projectId,botId:k.botId},edit.rev,{name:edit.name,cue:edit.cue,automatic:edit.automatic,nodes:edit.nodes}));if(!alive.current)return
   resetPlacement();wires.reset();setLibrary({scope:scopeKey,value:next});pickRecipe(next.items.find(x=>x.name===edit.name.trim())??null);setEdit(null);select(null);report('botWorkflow.saved')
  }
 })
 const prepare=()=>perform(async()=>{
  if(!picked||!goal.trim()||!canPrepare)return
  const next=valueOf(await api.sendConversation(k,crypto.randomUUID(),goal.trim(),!!doc,params,undefined,undefined,{id:picked.id,version:picked.version}))
  if(!alive.current)return
  const turn=next.turns.at(-1);onChange(next);if(!turn?.proposal)throw Error('binding-conflict')
  reset();pick(turn.requestId);report('botWorkflow.prepared')
 })
 const rehearse=()=>perform(async()=>{
  if(!doc?.turns.length||!rehearsalFits)return
  const before=valueOf(await api.readRehearsal(k))
  // Never replace somebody else's still-open rehearsal draft.
  if(before.current&&['draft','approved'].includes(before.current.phase)){showLocal(true);report('botWorkflow.existingLocal');return}
  valueOf(await api.actRehearsal(k,before.revision,{type:'save',tasks:instantiateGraph(nodes,()=>crypto.randomUUID())}))
  if(alive.current){showLocal(true);report('botWorkflow.localReady')}
 })
 const error=scopeError&&<p className="wf-note" role="alert">{t('botWorkflow.error')} <button type="button" className={ghost} onClick={()=>refresh(n=>n+1)}>{t('botInspector.refresh')}</button></p>
 const libraryList=<section className="wf-pane wf-library" data-workflow-library>
   {error}
   <div className="wf-heading"><p className="wf-muted">{library&&!library.items.length?t('botWorkflow.noRecipes'):null}</p>
    <button className={btn} type="button" disabled={!library||busy} aria-haspopup="dialog" data-wf-new onClick={e=>{e.currentTarget.focus({preventScroll:true});reset();setStarter(true);showDialog(true)}}><PlusIcon size={14}/>{t('botWorkflow.new')}</button></div>
   {!library?!scopeError&&<p role="status">{t('teamUi.bot.loading')}</p>:library.items.map(r=><button className="wf-entry" type="button" key={r.id} data-wf-recipe={r.id} aria-haspopup="dialog"
    onClick={e=>{e.currentTarget.focus({preventScroll:true});reset();pickRecipe(r);showDialog(true)}}>
    <WorkflowMini nodes={r.nodes}/><span><b dir="auto">{r.name}</b><small>{t('botWorkflow.version',{n:r.version})} · {t('botWorkflow.preview',{n:r.nodes.length})}</small></span><ChevronRightIcon size={14}/></button>)}
 </section>
 const footer=edit||nodes.length>0?<div className="wf-actions">
   {edit?<><button type="button" className={ghost} disabled={busy} data-wf-cancel onClick={cancel}>{t('botWorkflow.cancel')}</button>
    <button type="button" className={btn+' ui-btn--primary'} data-wf-save disabled={!saveAllowed}
     onClick={()=>void save()}>{t(edit.kind==='form'?'botWorkflow.saveRecipe':'botWorkflow.updateOffer')}</button></>
    :picked?<>{(!real||roleBlocked||!engineReady)&&<button type="button" className={ghost} disabled={busy||!doc?.turns.length||!rehearsalFits} title={!rehearsalFits?t('botWorkflow.rehearsalLimit',{n:BOT_REHEARSAL_LIMITS.steps}):undefined} data-wf-rehearse onClick={()=>void rehearse()}>{t('botWorkflow.rehearse')}</button>}
      {useGoal?<><button type="button" className={ghost} disabled={busy} onClick={cancelGoal}>{t('botWorkflow.backToGraph')}</button>
       <button type="button" className={btn+' ui-btn--primary'} disabled={busy||!canPrepare||!goal.trim()} data-wf-prepare onClick={()=>void prepare()}>{t('botWorkflow.use')}</button></>
       :<button ref={useButton} type="button" className={btn+' ui-btn--primary'} disabled={busy||!canPrepare} data-wf-use onClick={()=>{setUseGoal(true);report(null)}}>{t('botWorkflow.startUse')}</button>}</>
    :<><button type="button" className={ghost} data-wf-extract disabled={busy||!library} onClick={()=>editForm()}>{t('botWorkflow.extract')}</button>
      {(!real||roleBlocked)&&<button type="button" className={ghost} disabled={busy||!doc?.turns.length||!rehearsalFits} title={!rehearsalFits?t('botWorkflow.rehearsalLimit',{n:BOT_REHEARSAL_LIMITS.steps}):undefined} data-wf-rehearse onClick={()=>void rehearse()}>{t('botWorkflow.rehearse')}</button>}
      {current&&<button type="button" className={btn+' ui-btn--primary'} data-wf-return disabled={busy} onClick={onReturn}>{t('botWorkflow.confirmInChat')}</button>}</>}
 </div>:undefined
 const graphTitle=starter?t('botWorkflow.new'):edit?.kind==='form'?edit.name||t('botWorkflow.new'):picked?.name??p?.body.title??t('botWorkflow.emptyTitle')
 const graphContext=starter?t('botWorkflow.sopPresets'):edit?.kind==='form'?t(edit.fromSop?'botWorkflow.sopDraft':'botWorkflow.recipeDraft'):picked?t('botWorkflow.version',{n:picked.version}):
  p?t(`teamUi.bot.plan.${p.phase}`):t('botWorkflow.graph')
 const tools=<>
  {!sidebar&&<button type="button" className={ghost} disabled={busy||!!edit} data-wf-open-library
    onClick={e=>onLibrary(e.currentTarget)}><FolderIcon size={14}/>{t('botWorkflow.library')}</button>}
  {!starter&&!edit&&!useGoal&&!!nodes.length&&(picked||current)&&<button type="button" className={ghost} data-wf-edit disabled={busy||!!picked&&(!library||scopeError)}
    onClick={()=>picked?editForm(picked):editBatch()}>{t('botWorkflow.edit')}</button>}
 </>
 const graph=<section className="wf-pane wf-graph">
  {error}
  {!edit&&!picked&&turns.length>1&&<label className="wf-round">{t('botWorkflow.round')}<select value={chosen??''} onChange={e=>{reset();pick(e.target.value)}}>{[...turns].reverse().map(r=><option key={r.requestId} value={r.requestId}>{r.proposal!.body.title}</option>)}</select></label>}
  {!nodes.length&&!edit?<div className="wf-blank"><GitBranchIcon size={28}/><p>{t('botWorkflow.noBatch')}</p></div>:<>
   <div className="wf-columns" data-wf-editing={edit?'':undefined}>
    {edit&&<WorkflowSavedRail library={library} failed={scopeError} roleName={role}/>}
    <section className="wf-stage" ref={stage} aria-label={t('botWorkflow.graph')}>
     {edit&&<div className="wf-actions wf-edit-actions">
      {nodes.length
       ?<button type="button" className={ghost} data-wf-add-root {...slotProps(parallelRolePlacement)}>{t('botWorkflow.dropParallel')}</button>
       :<button type="button" className={btn} data-wf-add-first {...slotProps(parallelRolePlacement)}>{t('botWorkflow.firstRole')}</button>}
      <button type="button" className={ghost} aria-pressed={wires.enabled} disabled={!mutable||nodes.length<2} data-wf-link onClick={()=>{resetPlacement();wires.toggle(focus)}}>{t(wires.enabled?'botWorkflow.stopLink':'botWorkflow.link')}</button></div>}
     {wires.enabled&&<p className="wf-wire-guide" aria-live="polite">{t(wires.armed?'botWorkflow.wireNext':'botWorkflow.wireHelp')}</p>}
     <WorkflowDiagram nodes={nodes} projectId={k.projectId} bot={bot} plan={viewPlan} activeMember={activeMember} selected={focus} choose={choose} clearSelection={()=>{select(null);resetPlacement()}}
      roleSlot={mutable?slotProps:undefined} wiring={wires.controls}/>
     <div className="wf-legend"><span><i/>{t('botWorkflow.ownerEdge')}</span><span><i/>{t('botWorkflow.depEdge')}</span></div>
    </section>
    <aside ref={orderPanel} className="wf-detail" aria-label={t(selected?'botWorkflow.roleDetails':'botWorkflow.order')}>
    {selected&&focus!==null?<div data-wf-node-detail tabIndex={-1}>
     <header><RoleFaceFrame {...roleFaceOf(roster.find(r=>r.id===selected.role))} size={24}/><b dir="auto">{role(selected.role)}</b><small>{t('botWorkflow.step',{n:focus+1})}</small></header>
     {edit?<fieldset disabled={!mutable}><label className="wf-field">{t('botRehearsal.roleField')}<select data-wf-role value={selected.role} onChange={e=>changeRole(focus,e.target.value)}>
       {!roster.some(r=>r.id===selected.role)&&<option>{selected.role}</option>}{roster.filter(r=>r.id===selected.role||!workflowRoleIssue(nodes.filter((_,j)=>j!==focus),r.id,editMode)).map(r=><option key={r.id} value={r.id}>{roleText(r,'name')}</option>)}</select></label>
      <label className="wf-field">{t('botWorkflow.task')}<textarea className="ui-input" data-wf-task rows={edit.fromSop?4:2} maxLength={1200} value={selected.title} onChange={e=>mutate(focus,{title:e.target.value})}/></label>
      <label className="wf-field">{t('botWorkflow.criteria')}<textarea className="ui-input" data-wf-criteria rows={edit.fromSop?4:2} maxLength={600} value={selected.criteria} onChange={e=>mutate(focus,{criteria:e.target.value})}/></label>
      <details><summary>{t('botWorkflow.prereqs',{n:selected.needs.length})}</summary>{nodes.map((r,j)=>j!==focus&&<label className="wf-check" key={j}><input type="checkbox" data-wf-dependency={j} checked={selected.needs.includes(j)} onChange={()=>dependency(j,focus)}/><span>{role(r.role)}{r.title?' · '+r.title:''}</span></label>)}</details>
      {!!selected.needs.length&&<details><summary>{t('botWorkflow.insertStep')}</summary>
       {selected.needs.map(from=><button key={from} className={ghost} type="button" data-wf-insert-before={from+':'+focus}
        {...slotProps({kind:'dependency',from,to:focus})}>{placementLabel({kind:'dependency',from,to:focus})}</button>)}
      </details>}
      {edit.kind==='batch'&&p&&bot&&<WorkflowRoleFields card={roster.find(r=>r.id===selected.role)} engine={bot.coordinatorCliId} catalog={catalog}
       inherited={p.params.model} choice={edit.choices?.[choiceKey(selected.role,focus)]??{}} patch={part=>setEdit(s=>{if(!s)return s
        const value=Object.fromEntries(Object.entries({...s.choices?.[choiceKey(selected.role,focus)],...part}).filter(([,v])=>v!==undefined))
        return {...s,choices:{...s.choices,[choiceKey(selected.role,focus)]:value}}})}/>}
      {nodes.length>1&&<button type="button" className={ghost} data-wf-remove-role onClick={()=>{const rows=nodes.filter((_,j)=>j!==focus).map(n=>({...n,needs:n.needs.filter(j=>j!==focus).map(j=>j>focus?j-1:j)}));resetPlacement();wires.reset();patch({nodes:rows,...(edit.kind==='batch'&&p?.body.format&&edit.choices?{choices:Object.fromEntries(nodes.flatMap((n,j)=>{
        const v=edit.choices?.[choiceKey(n.role,j)];return j!==focus&&v?[[choiceKey(n.role,j>focus?j-1:j),v]]:[]}))}:{})});select(null)}}>{t('botRehearsal.removeStep')}</button>}
     </fieldset>:<>
      <dl className="wf-role-brief"><dt>{t('botWorkflow.task')}</dt><dd dir="auto">{selected.title}</dd><dt>{t('botWorkflow.criteria')}</dt><dd dir="auto">{selected.criteria}</dd></dl>
      <details data-wf-inputs><summary>{run&&!seen?t('botWorkflow.loadInputs'):!run?t('botWorkflow.expected',{n:selected.needs.length}):t('botWorkflow.inputs',{n:seen?.inputs?.memory.length??0,m:seen?.inputs?.upstreams?.length??(seen?.from?1:0)})}</summary>
       <dl>
        {!!selected.needs.length&&<><dt>{t('botWorkflow.prereqs',{n:selected.needs.length})}</dt><dd dir="auto">{selected.needs.map(i=>`${i+1}. `+role(nodes[i].role)).join(' · ')}</dd></>}
        {viewPlan&&<><dt>{t('botWorkflow.goal')}</dt><dd dir="auto">{viewPlan.body.task}</dd></>}
        {viewPlan?.context?.brief&&<><dt>{t('botWorkflow.projectBackground')}</dt><dd dir="auto">{viewPlan.context.brief}</dd></>}
        <dt>{t('botWorkflow.access')}</dt><dd>{viewPlan?botEngineName(viewPlan.workers?.[focus]?.engine??bot?.coordinatorCliId??'')+' · '+(viewPlan.workers?.[focus]?.model??viewPlan.params.model)+' · '+t('botWorkflow.textOnly'):t('botWorkflow.noGrant')}</dd>
        {seen?.inputs?.upstreams?.map(u=><div key={u.run}><dt>{t('botWorkflow.pinned')} · {u.index+1}. {role(u.role)}</dt><dd><code>{u.digest.slice(0,16)}</code></dd></div>)}
        {seen?.inputs?.upstream&&<><dt>{t('botWorkflow.pinned')}</dt><dd><code>{seen.inputs.upstream.digest.slice(0,16)}</code></dd></>}
        {seen?.inputs?.memory.map(f=><div key={f.id}><dt>{t('botWorkflow.memorySource')}</dt><dd><code>{f.source.deliveryId} · {f.version.slice(0,12)}</code></dd></div>)}
       </dl></details></>}
     <button className={ghost+' wf-detail-back'} type="button" data-wf-overview onClick={()=>{select(null);resetPlacement();wires.reset();requestAnimationFrame(()=>orderPanel.current?.querySelector<HTMLElement>('[data-wf-order-role="'+focus+'"]')?.focus({preventScroll:true}))}}><ChevronLeftIcon size={14}/>{t('botWorkflow.order')}</button>
    </div>:<>
     <h3>{t('botWorkflow.order')}</h3>
     {nodes.length>64&&<nav className="wf-wave-pages"><button type="button" className={ghost} disabled={pageIndex<=0} onClick={()=>setWavePage(pageIndex-1)}>{t('botWorkflow.prevSteps')}</button><small>{t('botWorkflow.stepRange',{from:pageIndex*24+1,to:Math.min((pageIndex+1)*24,nodes.length),n:nodes.length})}</small><button type="button" className={ghost} disabled={(pageIndex+1)*24>=nodes.length} onClick={()=>setWavePage(pageIndex+1)}>{t('botWorkflow.nextSteps')}</button></nav>}
     {!nodes.length?<p className="wf-muted">{t('botWorkflow.blankGraph')}</p>:<ol className="wf-order" data-wf-order>{waveGroups.map(({group,wave:i})=><li key={i}>
      <span className="wf-order-index" aria-label={t('botWorkflow.wave',{n:i+1})}>{String(i+1).padStart(2,'0')}</span>
      <div className="wf-order-roles">{group.map(n=><button type="button" key={n} data-wf-order-role={n}
        onClick={()=>{choose(n);requestAnimationFrame(()=>orderPanel.current?.querySelector<HTMLElement>('[data-wf-node-detail]')?.focus({preventScroll:true}))}}>
       <RoleFaceFrame {...roleFaceOf(roster.find(r=>r.id===nodes[n].role))} size={22}/>
       <span dir="auto">{(roleCounts.get(nodes[n].role)??0)>1&&`${n+1}. `}{role(nodes[n].role)}</span><ChevronRightIcon size={14}/></button>)}</div>
     </li>)}</ol>}
    </>}
    </aside>
   </div>
    {edit?.kind==='form'&&<fieldset className="wf-form" disabled={busy}><legend>{t('botWorkflow.templateFields')}</legend>
      <label className="wf-field">{t('botWorkflow.name')}<input className="ui-input" data-wf-name aria-invalid={nameCollision||undefined} maxLength={72} value={edit.name} onChange={e=>patch({name:e.target.value})}/></label>
      {nameCollision&&<p className="wf-form-issue" data-wf-name-conflict role="status">{t('botWorkflow.nameCollision')}</p>}
      <label className="wf-check"><input type="checkbox" checked={edit.automatic} onChange={e=>patch({automatic:e.target.checked})}/>{t('botWorkflow.allowMatch')}</label>
      {edit.automatic&&<label className="wf-field">{t('botWorkflow.cue')}<input className="ui-input" data-wf-cue maxLength={180} value={edit.cue} onChange={e=>patch({cue:e.target.value})}/></label>}
      <small>{t('botWorkflow.safeTemplate')}</small></fieldset>}
    {picked&&!edit&&useGoal&&<label className="wf-field wf-goal">{t('botWorkflow.newGoal')}<textarea ref={goalField} data-wf-goal rows={2} className="ui-input" maxLength={4096} value={goal} onChange={e=>setGoal(e.target.value)}/></label>}
    {!!nodes.length&&!real&&<p className="wf-note">{graphOrder(nodes)?(explicit?t('botWorkflow.limitLive',{roles:PLAN_ROLES.map(role).join(' · ')}):t('botWorkflow.roleOfferLimit')):t('botWorkflow.invalid')}</p>}
    {picked&&!edit&&real&&!canPrepare&&<p className="wf-note" role="status">{t(!engineReady?'botWorkflow.needEngine':roleBlocked?'botWorkflow.rolePolicy':'botWorkflow.chatUnavailable')}</p>}
    {local&&<BotRehearsalPanel conversation={k} persisted={!!doc} initiallyOpen/>}
  </>}
  {notice&&<p className="wf-notice" role="status" data-wf-notice>{t(notice)}</p>}
 </section>
 return <>
  {sidebar&&libraryList}
  {dialogOpen&&<BotWorkflowDialog mode={starter||picked||edit?.kind==='form'?'recipe':'batch'}
    viewKey={starter?'starter':(picked?.id??round?.requestId??'')+':'+String(edit?.kind??'')} title={graphTitle}
    context={graphContext} tools={tools} busy={busy} footer={starter?undefined:footer} onClose={close} onEscape={cancelRolePick} nestedOpen={!!placement}>{starter?<WorkflowPresetPicker roles={starterRoles} onEmpty={startEmpty} onStructure={startStructure} onSop={startSop}/>:graph}
     {edit&&placement&&<WorkflowRoleDialog roles={experts} target={placementLabel(placement)} blocked={blocked}
      onCancel={cancelRolePick} onPick={id=>addRole(id,placement)}/>}
    </BotWorkflowDialog>}
 </>
}
