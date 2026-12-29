import {useId,useLayoutEffect,useRef,useState} from 'react'
import type {WorkflowLibrary} from '../../../../shared/botWorkflow'
import type {AgentRole} from '../../../../shared/types'
import {useT} from '../../i18n'
import {FolderIcon} from '../../ui/Icons'
import {RoleFaceFrame} from '../../ui/mascot/RoleFace'
import {roleFaceOf} from '../../ui/mascot/roleFaceOf'
import {usePopOrigin} from '../../ui/popOrigin.ts'
import {useFocusTrap} from '../../ui/useFocusTrap'
import {ExpertRoleLibrary} from '../team/ExpertRoleLibrary'
import {WorkflowMini,workflowLanes} from './WorkflowDiagram'

/** Deliberately receives no authoring actions: previewing another saved recipe cannot swap the draft. */
export function WorkflowSavedRail({library,failed,roleName}:{library:WorkflowLibrary|null;failed:boolean;roleName:(id:string)=>string}){
 const t=useT(),id=useId(),[expanded,setExpanded]=useState<string|null>(null)
 return <aside className="wf-saved-rail" data-wf-saved-rail aria-labelledby={id}>
  <h3 id={id}><FolderIcon size={16}/>{t('botWorkflow.savedPresets')}</h3>
  {!library?<p className="wf-muted" role="status">{t(failed?'botWorkflow.error':'teamUi.bot.loading')}</p>
   :!library.items.length?<p className="wf-muted" data-wf-saved-empty>{t('botWorkflow.noSavedPresets')}</p>
   :<ul className="wf-saved-list">{library.items.map((r,i)=>{
    const open=r.id===expanded,heading=id+'-r'+i,panel=id+'-p'+i
    return <li key={r.id}>
     <button className="wf-saved-item" type="button" id={heading} data-wf-saved-item={r.id} aria-expanded={open}
      aria-controls={open?panel:undefined} onClick={()=>setExpanded(open?null:r.id)}>
      <WorkflowMini nodes={r.nodes}/><span><b dir="auto">{r.name}</b><small>{t('botWorkflow.preview',{n:r.nodes.length})}</small></span>
     </button>
     {open&&<section id={panel} data-wf-saved-preview={r.id} aria-labelledby={heading}>
      <small>{t('botWorkflow.previewOnly')} · {t('botWorkflow.version',{n:r.version})}</small>
      <WorkflowMini nodes={r.nodes}/>
      <ul>{workflowLanes(r.nodes).flat().map(j=><li key={j}><b dir="auto">{roleName(r.nodes[j].role)}</b><span dir="auto">{r.nodes[j].title}</span></li>)}</ul>
     </section>}
    </li>
   })}</ul>}
 </aside>
}

type RoleDialogProps={roles:AgentRole[];target:string;blocked:(r:AgentRole)=>string|undefined;onCancel:()=>void;onPick:(id:string)=>void}
/** Native modal puts only the chooser on the top layer: no clicks, Tab or wheel events leak into the draft. */
export function WorkflowRoleDialog({roles,target,blocked,onCancel,onPick}:RoleDialogProps){
 const t=useT(),ref=useRef<HTMLDialogElement>(null)
 useLayoutEffect(()=>{
  const dialog=ref.current
  if(!dialog)return
  dialog.showModal()
  return ()=>{dialog.close()}
 },[])
 usePopOrigin(ref)
 useFocusTrap(ref,'[data-wf-role-pick]:not([aria-disabled="true"])')
 return <dialog ref={ref} data-pop="panel" className="wf-role-dialog" data-wf-role-dialog data-workbench-modal data-esc-claim tabIndex={-1}
  aria-modal="true" aria-label={t('botWorkflow.rolePicker')} onCancel={e=>{e.preventDefault();onCancel()}}
  onMouseDown={e=>{if(e.target===e.currentTarget){
   const r=e.currentTarget.getBoundingClientRect()
   if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom){e.preventDefault();onCancel()}
  }}}>
   <ExpertRoleLibrary roles={roles} title={t('botWorkflow.rolePicker')} hint={t('botWorkflow.rolePickerHint')}
    portrait={r=><RoleFaceFrame {...roleFaceOf(r)} size={30}/>} picker={{label:target,blocked,onPick,cancel:{label:t('botWorkflow.rolePickCancel'),onClick:onCancel}}}/>
 </dialog>
}
