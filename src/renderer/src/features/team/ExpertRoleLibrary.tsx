import { useMemo, type DragEvent, type ReactNode, type Ref } from 'react'
import type { AgentRole } from '../../../../shared/types'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { CloseIcon, InfoIcon } from '../../ui/Icons'
import { roleText } from '../../roleText'
import { usePluginRoles } from './pluginRoles'
import './roleLibrary.css'

export function useExpertRoles(includePlugins=true):AgentRole[]{
 const stored=useStore(s=>s.roles),plugins=usePluginRoles(includePlugins)
 // Keep the same local role catalog as the original ExpertLibrary; plugin roles stay read-only.
 const roles=useMemo(()=>[...stored,...plugins],[stored,plugins])
 return roles
}

type Picker={label:string;cancel?:{label:string;onClick:()=>void};onPick:(roleId:string)=>void;blocked:(role:AgentRole)=>string|undefined}
interface Props{
 roles:readonly AgentRole[];title:string;hint:string;mime?:string;portrait:(role:AgentRole)=>ReactNode;
 picker?:Picker;listRef?:Ref<HTMLUListElement>
}

/** Only a role ID leaves the card. The tree/graph owns its own drop actions and authorizations. */
export function ExpertRoleLibrary({roles,title,hint,mime,portrait,picker,listRef}:Props):JSX.Element{
 const t=useT()
 return <aside className={'tm-lib'+(picker?' wf-role-library':'')} data-testid={picker?undefined:'tm-lib'} aria-label={title} data-wf-role-library={picker?'':undefined}>
  <div className="tm-lib-h">
   {title}<span className="tm-info" data-testid={picker?undefined:'tm-lib-hint'} tabIndex={0} role="img" aria-label={hint} data-tip={hint}><InfoIcon size={12}/></span>
  </div>
  {picker&&<div className="wf-role-prompt" data-wf-role-target={picker.cancel?'':undefined}>
   <p className="wf-role-placement" aria-live="polite">{picker.label}</p>
   {picker.cancel&&<button className="ui-btn ui-btn--sm ui-btn--ghost ui-btn--icon" type="button" data-wf-role-cancel
    aria-label={picker.cancel.label} data-tip={picker.cancel.label} onClick={picker.cancel.onClick}><CloseIcon size={14}/></button>}
  </div>}
  <ul className="tm-lib-list" ref={listRef}>
   {roles.map(r=>{
    const why=picker?.blocked(r),name=roleText(r,'name')
    const tip=[why,roleText(r,'when'),r.plugin?t('teamUi.lib.fromPlugin',{name:r.plugin.name}):''].filter(Boolean).join('\n')||undefined
    const drag=(e:DragEvent)=>{if(!mime){e.preventDefault();return}e.dataTransfer.setData(mime,r.id);e.dataTransfer.effectAllowed='copy'}
    const face=<span className="tm-lib-top">{portrait(r)}<b dir="auto">{name}</b>
     {r.kind!=='auto'&&<CliBrandIcon cliId={r.kind} size={12} radius={2}/>}
     {r.plugin&&<span className="tm-lib-from ui-chip" data-testid={picker?undefined:'tm-lib-plugin'}>{t('teamUi.lib.pluginTag')}</span>}
    </span>
    return <li key={r.id} className="tm-lib-card ui-card ui-card--compact" data-role={r.id} data-role-picker={picker?'':undefined}
      data-testid={picker?undefined:'tm-lib-card'} draggable={picker?undefined:true} tabIndex={picker?undefined:0} data-tip={picker?undefined:tip}
      aria-disabled={why?true:undefined} onDragStart={picker?undefined:drag}>
     {picker?<button type="button" aria-disabled={why?true:undefined} aria-label={why?name+' · '+why:undefined} data-tip={tip}
       data-wf-role-pick={r.id} onClick={()=>{if(!why)picker.onPick(r.id)}}>{face}</button>:face}
    </li>
   })}
  </ul>
 </aside>
}
