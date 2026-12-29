import {useLayoutEffect,useRef,useState,type DragEvent} from 'react'
import type {AgentRole} from '../../../../shared/types'
import {useT} from '../../i18n'
import {roleText} from '../../roleText'
import {ChevronLeftIcon,ChevronRightIcon,GitBranchIcon} from '../../ui/Icons'
import {OptionTiles} from '../../ui/OptionTiles'
import {RoleFaceFrame} from '../../ui/mascot/RoleFace'
import {roleFaceOf} from '../../ui/mascot/roleFaceOf'
import {TemplateFlowSketch} from '../team/TemplateFlowSketch'
import {WORKFLOW_ARCHITECTURES,WORKFLOW_PRESET_MIME,WORKFLOW_SOP_PRESETS,draftArchitectureAgents,type WorkflowArchitecture} from './workflowDraftGraph'

const agents=Object.fromEntries(WORKFLOW_ARCHITECTURES.map(({id})=>[id,draftArchitectureAgents(id)]))
type Props={roles:readonly AgentRole[];onSop:(id:string)=>void;onStructure:(id:WorkflowArchitecture,roles:string[])=>void;onEmpty:()=>void}
const btn='ui-btn ui-btn--sm',ghost=btn+' ui-btn--ghost'

export function WorkflowPresetPicker({roles,onSop,onStructure,onEmpty}:Props){
 const t=useT(),active=useRef<string|null>(null),[over,mark]=useState(false)
 const [customOpen,setCustomOpen]=useState(false),[open,choose]=useState<WorkflowArchitecture|null>(null),[assigned,assign]=useState<string[]>([])
 const custom=useRef<HTMLElement>(null),first=useRef<HTMLSelectElement>(null),returning=useRef(false)
 const roster=new Map(roles.map(r=>[r.id,r]))
 const reset=()=>{active.current=null;mark(false)}
 const accepts=(e:DragEvent<HTMLDivElement>)=>!!active.current&&Array.from(e.dataTransfer.types).includes(WORKFLOW_PRESET_MIME)
 const toAssignment=(id:string)=>{
  const layout=WORKFLOW_ARCHITECTURES.find(a=>a.id===id)
  if(layout){assign(layout.needs.map(()=>''));choose(layout.id)}
 }
 useLayoutEffect(()=>{
  if(open)first.current?.focus()
  else if(returning.current){returning.current=false;custom.current?.focus()}
 },[open])
 if(open)return <section className="wf-pane wf-preset" data-wf-preset-picker data-wf-assign-layout={open} aria-label={t('botWorkflow.architectures')}>
  <button type="button" className={ghost+' wf-start-empty'} data-wf-layout-back onClick={()=>{returning.current=true;choose(null)}}><ChevronLeftIcon size={14}/>{t('botWorkflow.presetBack')}</button>
  <div className="wf-structure-head">
   <TemplateFlowSketch agents={agents[open]}/>
   <div><h3>{t(`botWorkflow.architecture.${open}`)}</h3><p className="wf-muted">{t('botWorkflow.architectureAssign')}</p></div>
  </div>
  <div className="wf-structure-roles">
   {assigned.map((id,i)=><label className="wf-field" key={i}>{t('botWorkflow.step',{n:i+1})}
    <select data-wf-structure-role={i} ref={i===0?first:undefined} value={id} onChange={e=>{const value=e.target.value;assign(s=>s.map((v,j)=>i===j?value:v))}}>
     <option value="" disabled>{t('botWorkflow.architectureRole')}</option>
     {roles.map(r=><option key={r.id} value={r.id}>{roleText(r,'name')}</option>)}
    </select>
   </label>)}
  </div>
  <button type="button" className={btn+' ui-btn--primary wf-start-empty'} data-wf-structure-create disabled={!assigned.every(id=>roster.has(id))} onClick={()=>onStructure(open,assigned)}>{t('botWorkflow.architectureCreate')}</button>
 </section>
 return <section className="wf-pane wf-preset" data-wf-preset-picker aria-label={t('botWorkflow.sopPresets')}>
  <p className="wf-muted">{t('botWorkflow.sopHelp')}</p>
  <OptionTiles variant="preview" activation="manual" ariaLabel={t('botWorkflow.sopPresets')} value={null} onChange={onSop}
   hook={{'data-wf-sop-presets':''}} options={WORKFLOW_SOP_PRESETS.map(({id,roles:ids})=>{
    const people=ids.map(id=>roster.get(id)),complete=people.every(Boolean)
    return {value:id,label:t(`botWorkflow.sop.${id}`),
     desc:complete?t(`botWorkflow.sop.${id}.desc`):t('botWorkflow.sopMissingRoles'),disabled:!complete,
     preview:<span className="wf-sop-preview">
      <span><RoleFaceFrame {...roleFaceOf(people[0])} size={28}/>{people[0]&&<small>{roleText(people[0],'name')}</small>}</span>
      <ChevronRightIcon size={14}/>
      <span><RoleFaceFrame {...roleFaceOf(people[1])} size={28}/>{people[1]&&<small>{roleText(people[1],'name')}</small>}</span>
     </span>}
   })}/>
  <details className="wf-structure" data-wf-custom-layouts open={customOpen} onToggle={e=>setCustomOpen(e.currentTarget.open)}>
   <summary ref={custom}>{t('botWorkflow.architectures')}</summary>
   <p className="wf-muted">{t('botWorkflow.architectureHelp')}</p>
   <OptionTiles variant="preview" activation="manual" ariaLabel={t('botWorkflow.architectures')} value={null} onChange={toAssignment}
    options={WORKFLOW_ARCHITECTURES.map(({id})=>({value:id,label:t(`botWorkflow.architecture.${id}`),
     desc:t(`botWorkflow.architectureDesc.${id}`),preview:<TemplateFlowSketch agents={agents[id]}/> }))}
    drag={{start:(id,e)=>{active.current=id;e.dataTransfer.setData(WORKFLOW_PRESET_MIME,id);e.dataTransfer.effectAllowed='copy'},end:reset}}/>
   <div className="wf-preset-drop" data-wf-preset-drop data-over={over?'yes':undefined}
    onDragOver={e=>{if(!accepts(e))return;e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='copy';mark(true)}}
    onDragLeave={e=>{if(e.relatedTarget instanceof Node&&e.currentTarget.contains(e.relatedTarget))return;mark(false)}}
    onDrop={e=>{if(!accepts(e))return;e.preventDefault();e.stopPropagation();const id=e.dataTransfer.getData(WORKFLOW_PRESET_MIME),same=id===active.current;reset();if(same)toAssignment(id)}}>
    <GitBranchIcon size={22}/><span>{t('botWorkflow.dropArchitecture')}</span>
   </div>
  </details>
  <button type="button" className={ghost+' wf-start-empty'} data-wf-start-empty onClick={onEmpty}>{t('botWorkflow.startEmpty')}</button>
 </section>
}
