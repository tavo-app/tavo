import {useState} from 'react'
import type {T} from '../../../../shared/i18n'
import type {BotScopeView,BotScopeDraft} from '../../../../shared/botTextScope'
import type {AgentRole} from '../../../../shared/types'
import type {PlanRole} from '../../../../shared/botCoordinatorPlan'
import {scopeForm,scopePayload} from './conversationDrafts'
import {RoleLabel} from './BotInquiryCard'
import {effortLabel} from '../agentChat/effortLabel'

type ScopeProps={t:T;view:BotScopeView;engine:string;cardFor:(r:PlanRole)=>AgentRole|undefined;saving:boolean;save:(d:BotScopeDraft|null)=>void}
export function BotScopeForm({t,view:v,engine,cardFor,saving,save}:ScopeProps){
 const [f,edit]=useState(()=>scopeForm(v)),payload=scopePayload(v,f)
 function toggle(r:PlanRole){
  edit(x=>{const allows=x.allows.includes(r)?x.allows.filter(a=>a!==r):[...x.allows,r]
   return {...x,allows,brandWriter:x.brandWriter&&allows.includes('writer')}})
 }
 return <>
  <p className="pbot-scope-balance" data-scope-remaining={v.enabled?v.remaining:'off'}>{t(v.enabled?'teamUi.bot.scope.remaining':'teamUi.bot.scope.off',{n:v.remaining,total:v.total})}</p>
  <p>{t(v.enabled?'teamUi.bot.scope.terms':'teamUi.bot.scope.offTerms')}</p>
  <p className="pbot-scope-binding"><b dir="auto">{engine}{v.model&&' · '+v.model}{v.effort&&' · '+effortLabel(t,v.effort,[])}</b>
   {t(v.billing==='covered'?'teamUi.bot.scope.covered':'teamUi.bot.scope.unknownPrice')}</p>
  {v.enabled&&!v.matches&&<p role="status">{t('teamUi.bot.scope.stale')}</p>}
  <fieldset disabled={saving||!v.pin}><legend>{t('teamUi.bot.scope.roles')}</legend>
   <div className="pbot-scope-choices">{v.available.map(r=><label key={r} className="pbot-scope-role">
    <input type="checkbox" data-scope-role={r} checked={f.allows.includes(r)} onChange={()=>toggle(r)}/>
    <RoleLabel t={t} role={r} card={cardFor(r)}/></label>)}</div>
   {!v.available.length&&<p>{t('teamUi.bot.scope.noRoles')}</p>}
  </fieldset>
  <div className="pbot-scope-limits"><label>{t('teamUi.bot.scope.perTask')}
   <select data-scope-per-task value={f.perTask} disabled={saving||!v.pin} onChange={e=>edit({...f,perTask:e.currentTarget.value==='2'?2:1})}>
    {[1,2].map(n=><option key={n} value={n}>{t(n===1?'teamUi.bot.scope.oneRequest':'teamUi.bot.scope.requests',{n})}</option>)}</select></label>
   <label>{t('teamUi.bot.scope.total')}<input data-scope-total type="number" min={1} max={100} step={1} value={f.total} disabled={saving||!v.pin}
    onChange={e=>edit({...f,total:e.currentTarget.value})}/></label></div>
  <label className="pbot-inquiry-ack"><input type="checkbox" data-scope-brand checked={f.brandWriter} disabled={!f.allows.includes('writer')||saving||!v.pin}
    onChange={e=>edit({...f,brandWriter:e.currentTarget.checked})}/>{t('teamUi.bot.scope.brand')}</label>
  <footer>{v.enabled&&<button type="button" data-scope-revoke disabled={saving} className="ui-btn ui-btn--sm ui-btn--ghost" onClick={()=>save(null)}>{t('teamUi.bot.scope.revoke')}</button>}
   <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-scope-save disabled={saving||!payload} onClick={()=>{if(payload)save(payload)}}>{t('teamUi.bot.scope.save')}</button></footer>
 </>
}
