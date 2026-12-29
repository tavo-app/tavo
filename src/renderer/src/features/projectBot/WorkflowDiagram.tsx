import {Fragment,useId,useMemo,useRef,useState,type ButtonHTMLAttributes} from 'react'
import type {WorkflowNode} from '../../../../shared/botWorkflow'
import {planRunAt,type PlanRecord} from '../../../../shared/botCoordinatorPlan'
import type {BotIdentity} from '../../../../shared/projectBot'
import {useT} from '../../i18n'
import {useRoleCardOf} from '../team/useRoleCardOf'
import {RoleFaceFrame} from '../../ui/mascot/RoleFace'
import {roleFaceOf} from '../../ui/mascot/roleFaceOf'
import {roleText} from '../../roleText'
import {ChevronDownIcon,GitBranchIcon,PlusIcon} from '../../ui/Icons'
import {layoutWorkflow,type DiagramPoint} from './workflowGraphLayout'
import './workflowGraphRoutes.css'
export {workflowLanes} from './workflowGraphLayout'
import type {WorkflowWiringControls} from './useWorkflowWiring'
import type {WorkflowPlacement} from './workflowRolePlacement'
import {BotPortrait} from './BotPortrait'
import {observedRows} from './BotConversationPlan'

const asPath=(points:DiagramPoint[])=>points.map((p,i)=>(i?'L':'M')+p.x+' '+p.y).join(' ')
// Presentation window, not an execution limit. Large/high-degree graphs keep every node and
// edge inspectable without creating a giant SVG or laying out quadratic edge candidates.
const PAGE=24
function useOutline(nodes:WorkflowNode[]){
 const outline=useMemo(()=>{if(nodes.length>64)return true
  const counts=new Map<number,number>()
  for(const n of nodes){if(n.needs.length>6)return true;for(const from of n.needs.length?n.needs:[-1]){const size=(counts.get(from)??0)+1;if(size>6)return true;counts.set(from,size)}}
  return false
 },[nodes])
 return outline
}
export function WorkflowMini({nodes}:{nodes:WorkflowNode[]}){
 const outline=useOutline(nodes)
 if(outline)return <span className="wf-mini" aria-hidden="true"><GitBranchIcon size={20}/></span>
 return <MiniPlot nodes={nodes}/>
}
function MiniPlot({nodes}:{nodes:WorkflowNode[]}){
 const l=useMemo(()=>layoutWorkflow(nodes),[nodes])
 return <svg className="wf-mini" aria-hidden="true" viewBox={'0 0 '+l.w+' '+l.h}>
  {l.edges.map(e=>e.pair?<g key={e.from+':'+e.to} className="wf-mini-pair">
    <circle cx={e.start.x} cy={e.start.y+8} r={7}/><circle cx={e.end.x} cy={e.end.y-8} r={7}/></g>:
    <path key={e.from+':'+e.to} d={asPath(e.points)} className={e.from<0?'wf-owner-edge':'wf-dep'}/>)}
  {Object.entries(l.pos).map(([i,p])=><rect key={i} x={p.x-l.cw/2} y={p.y} width={l.cw} height={p.h} rx={10} className={i==='-1'?'wf-mini-bot':'wf-mini-role'}/>)}</svg>
}
export type WorkflowDropButtonProps=Pick<ButtonHTMLAttributes<HTMLButtonElement>,'onClick'|'onDragOver'|'onDragLeave'|'onDrop'|'aria-pressed'|'aria-expanded'|'aria-haspopup'|'disabled'|'aria-label'> & {
 'data-tip'?:string;'data-wf-drop-over'?:'yes'
}
type DiagramProps={
 nodes:WorkflowNode[];projectId:string;bot?:BotIdentity;selected:number|null;choose:(i:number)=>void;clearSelection?:()=>void;plan?:PlanRecord;activeMember?:readonly string[]
 roleSlot?:(slot:WorkflowPlacement)=>WorkflowDropButtonProps;wiring?:WorkflowWiringControls
}
export function WorkflowDiagram(props:DiagramProps){
 const outline=useOutline(props.nodes)
 return outline?<WorkflowOutline {...props}/>:<WorkflowPlot {...props}/>
}
function WorkflowOutline({nodes,projectId,bot,selected,choose,plan,activeMember,roleSlot,wiring}:DiagramProps){
 const t=useT(),cards=useRoleCardOf(false),[page,show]=useState(selected===null?0:Math.floor(selected/PAGE)),total=Math.ceil(nodes.length/PAGE)
 // 选中换了就翻到它那页；之后用户自己翻走，不拽回来
 const [seen,see]=useState(selected)
 if(seen!==selected){see(selected);if(selected!==null)show(Math.floor(selected/PAGE))}
 const current=Math.min(total-1,page),start=current*PAGE,rows=plan?observedRows(plan,activeMember):[]
 return <div className="wf-viewport wf-long-graph" data-workflow-diagram data-wf-outline>
  <header><BotPortrait projectId={projectId} bot={bot}/><strong>{bot?.name??t('botWorkflow.coordinator')}</strong></header>
  <nav aria-label={t('botWorkflow.order')}><button type="button" className="ui-btn ui-btn--sm" data-wf-page-prev disabled={!current} onClick={()=>show(current-1)}>{t('botWorkflow.prevSteps')}</button>
   <small>{t('botWorkflow.stepRange',{from:start+1,to:Math.min(start+PAGE,nodes.length),n:nodes.length})}</small>
   <button type="button" className="ui-btn ui-btn--sm" data-wf-page-next disabled={current+1>=total} onClick={()=>show(current+1)}>{t('botWorkflow.nextSteps')}</button></nav>
  <ol start={start+1}>{nodes.slice(start,start+PAGE).map((node,offset)=>{
   const i=start+offset,card=cards(node.role),selectedHere=selected===i,add=selectedHere&&!wiring&&roleSlot?.({kind:'child',parent:i})
   return <li key={i}><div><button type="button" className="ui-btn ui-btn--ghost" data-wf-node={i} data-wf-role-id={node.role} data-state={rows[i]?.state} aria-pressed={selectedHere}
    onClick={()=>choose(i)} {...wiring?.target(i)}><RoleFaceFrame {...roleFaceOf(card)} size={22}/><span><b>{card?roleText(card,'name'):node.role}</b><small dir="auto">{node.title}</small></span>
    {rows[i]&&<small>{t(rows[i].state==='offered'||rows[i].state==='dismissed'||rows[i].state==='superseded'?`teamUi.bot.plan.${rows[i].state}`:`teamUi.bot.tl.state.${rows[i].state}`)}</small>}</button>
    {add&&<button type="button" className="ui-btn ui-btn--icon" data-wf-add-child={i} {...add}><PlusIcon size={14}/></button>}
    {wiring&&<button type="button" data-wf-wire-source={i} className="ui-btn ui-btn--sm" aria-label={t('botWorkflow.wireFrom',{n:i+1})} {...wiring.handle({from:i})}><GitBranchIcon size={14}/></button>}</div>
    <details><summary>{t('botWorkflow.expected',{n:node.needs.length})}</summary><div>{node.needs.map(from=>
     <button type="button" key={from} className="ui-btn ui-btn--sm" data-edge={from+':'+i} data-wf-wire-edge={wiring?from+':'+i:undefined}
      {...(wiring?wiring.handle({from,previousTo:i}):{onClick:()=>{show(Math.floor(from/PAGE));choose(from)}})}>{from+1}. {nodes[from].title}</button>)}</div></details></li>
  })}</ol>
 </div>
}
function WorkflowPlot({nodes,projectId,bot,selected,choose,clearSelection,plan,activeMember,roleSlot,wiring}:DiagramProps){
 const t=useT(),cards=useRoleCardOf(false),id=useId().replace(/:/g,''),l=useMemo(()=>layoutWorkflow(nodes),[nodes]),observed=plan?observedRows(plan,activeMember):[]
 const portals=useRef(new Map<string,HTMLButtonElement>()),[highlight,mark]=useState<string|null>(null)
 const hasPairs=l.edges.some(e=>e.pair)
 const stepName=(n:number)=>{const role=n>=0?cards(nodes[n].role):undefined;return n<0?(bot?.name??t('botWorkflow.coordinator')):(n+1)+' · '+(role?roleText(role,'name'):nodes[n].role)}
 return <><div className="wf-viewport" aria-label={t('botWorkflow.graph')} tabIndex={0} onClick={e=>{
  if(!wiring&&(e.target===e.currentTarget||e.target instanceof Element&&e.target.matches('.wf-plot, .wf-plot > svg')))clearSelection?.()
 }}><div className="wf-plot" style={{width:l.w,height:l.h}} data-workflow-diagram data-wiring={wiring?'':undefined}>
   <svg aria-hidden="true" width={l.w} height={l.h}><defs><marker id={id} viewBox="0 0 8 8" markerWidth="5" markerHeight="5" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 z"/></marker></defs>
    {l.edges.filter(e=>!e.pair).map(e=><path key={e.from+':'+e.to} d={asPath(e.points)} data-edge={e.from+':'+e.to} className={e.from<0?'wf-owner-edge':'wf-dep'} markerEnd={e.from>=0?'url(#'+id+')':undefined}/>)}</svg>
   <div className="wf-root" style={{left:l.pos[-1].x,top:l.pos[-1].y}}><BotPortrait projectId={projectId} bot={bot}/><b dir="auto">{bot?.name??t('botWorkflow.coordinator')}</b></div>
   {nodes.map((n,i)=>{
    const role=cards(n.role),p=l.pos[i],run=plan&&planRunAt(plan,i),state=run?.state==='running'?(observed[i]?.state==='claiming'?'claiming':'running'):run?.state
    const name=role?roleText(role,'name'):n.role
    const add=selected===i&&!wiring?roleSlot?.({kind:'child',parent:i}):undefined
    return <Fragment key={i}>
      <button type="button" data-wf-node={i} data-wf-role-id={n.role} className="wf-node" data-state={state}
       data-wf-has-child-action={add?'':undefined} style={{left:p.x,top:p.y,width:l.cw,height:p.h}}
       onClick={()=>choose(i)} {...wiring?.target(i)} aria-pressed={selected===i}>
       <RoleFaceFrame {...roleFaceOf(role)} size={28}/>
       <span><b>{(plan?.body.format||nodes.some((other,j)=>j!==i&&other.role===n.role))&&`${i+1}. `}{name}</b><small dir="auto">{n.title}</small></span>
       {state&&<i className="wf-status-dot" aria-label={t(`teamUi.bot.tl.state.${state}`)} title={t(`teamUi.bot.tl.state.${state}`)}/>}
      </button>
      {add&&<button type="button" className="wf-child-add ui-btn ui-btn--icon ui-btn--sm" data-wf-add-child={i}
        style={{left:p.x+l.cw/2-3,top:p.y+p.h/2}} {...add}><PlusIcon size={14}/></button>}
    </Fragment>
   })}
   {wiring&&nodes.map((_n,i)=>{
    const p=l.pos[i],label=t('botWorkflow.wireFrom',{n:i+1})
    return <button type="button" key={'port:'+i} className="wf-wire-port ui-btn ui-btn--icon ui-btn--sm"
      data-wf-wire-source={i} aria-label={label} data-tip={label} style={{left:p.x+l.cw/2-9,top:p.y+p.h-1}} {...wiring.handle({from:i})}>
      <ChevronDownIcon size={12}/></button>
   })}
   {l.edges.filter(e=>e.pair).map(e=>{
    const k=e.from+':'+e.to,label=t('botWorkflow.pairedRoute',{n:e.pair!,from:stepName(e.from),to:stepName(e.to)})
    const wireLabel=t('botWorkflow.wireMove',{from:e.from+1,to:e.to+1})
    return <Fragment key={k}>{(['from','to'] as const).map(end=>{
     const key=k+end,source=end==='from',point=source?e.start:e.end,moving=!!wiring&&!source&&e.from>=0
     const jump=()=>{const peer=portals.current.get(k+(source?'to':'from'));peer?.focus({preventScroll:true});peer?.scrollIntoView({block:'nearest',inline:'nearest'})}
     return <button type="button" key={key} ref={el=>{if(el)portals.current.set(key,el);else portals.current.delete(key)}}
      className="wf-paired-port" data-wf-portal-edge={k} data-wf-portal-end={end} data-wf-portal-number={e.pair} data-highlighted={highlight===k?'':undefined}
      data-wf-wire-edge={moving?k:undefined} aria-label={moving?wireLabel:label} title={moving?wireLabel:label}
      onFocus={()=>mark(k)} onBlur={()=>mark(null)} style={{left:point.x,top:point.y+(source?9:-9)}}
      {...(moving?wiring!.handle({from:e.from,previousTo:e.to}):{onClick:jump})}>{e.pair}</button>
    })}</Fragment>
   })}
   {wiring&&l.edges.filter(e=>e.from>=0&&!e.pair).map(e=>{
    const key=e.from+':'+e.to,label=t('botWorkflow.wireMove',{from:e.from+1,to:e.to+1})
    return <button type="button" key={'wire:'+key} className="wf-edge-drop wf-wire-port ui-btn ui-btn--icon ui-btn--sm"
      data-wf-wire-edge={key} aria-label={label} data-tip={label} style={{left:e.handle.x,top:e.handle.y}} {...wiring.handle({from:e.from,previousTo:e.to})}><GitBranchIcon size={14}/></button>
   })}
  </div></div>{hasPairs&&<p className="wf-paired-hint">{t('botWorkflow.pairedRouteHint')}</p>}</>
}
