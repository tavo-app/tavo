import {RoleModelFields,RoleContractInput} from './RoleParameterFields'
import { useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AgentRole, HarnessId } from '../../../../shared/types'
import type { AgentChatModelCatalog, CliInfo } from '../../../../shared/agentChat'
import { useT } from '../../i18n'
import { roleText } from '../../roleText'
import { isImeComposing } from '../../ui/imeEnter'
import { makeRoleParameterPatch, type RoleParameterPatch } from '../../../../shared/roleParameterPatch'
import { validPersonalRoleContract } from '../../../../shared/personalRoleContract'
import { knownEffort } from './effortPosition'
import { shouldDropModelChoice, startupParams, type StartupChoice } from './startupParams'
import { PopExit } from '../../ui/PopExit'
import { useOnElement, useRequest } from '../../ui/effects.ts'

export type PersonalRoleSource = 'session' | 'remembered' | 'role' | 'cli'
export interface PersonalRoleSessionChange { contractOverride?: string; choice?: StartupChoice }
export interface PersonalRoleSessionFields extends PersonalRoleSessionChange {
  model?: string; effort?: string; modelSource: PersonalRoleSource; effortSource: PersonalRoleSource
}
export const roleSourceKeys = { session:'chat.roleCards.sourceSession', remembered:'chat.roleCards.sourceRemembered', role:'chat.roleCards.sourceRole', cli:'chat.roleCards.sourceCli' } as const

interface Props {
  role: AgentRole; cli: CliInfo; accountId?: string; authRevision?: number
  fields: PersonalRoleSessionFields; onCancel(): void
  onSaveDefaults(patch:RoleParameterPatch):Promise<void>
  onApply(change: PersonalRoleSessionChange): Promise<void> | void
}

/** Local form. Opening, loading the catalog, pressing Esc, and restoring a field never write settings. */
export function PersonalRoleSessionEditor({ role:liveRole, cli, accountId, authRevision = 0, fields:liveFields, onCancel, onApply, onSaveDefaults }: Props): JSX.Element {
  const t=useT(), labelId=useId(), dialog=useRef<HTMLDialogElement>(null), alive=useRef(true), submitting=useRef(false)
  const kind=cli.id as HarnessId
  // Baselines are captured on entry; asynchronous store refreshes must not erase a draft
  // or turn a stale edit into an apparently conflict-free overwrite.
  const [{role,fields}]=useState(()=>({role:liveRole,fields:liveFields}))
  const [scope,setScope]=useState<'session'|'template'>('session')
  const [contract,setContract]=useState(fields.contractOverride)
  const [modelEdit,setModel]=useState<string>()
  const [effortEdit,setEffort]=useState<string>()
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState<null|'conflict'|'write'>(null)
  const [retry,setRetry]=useState(0)
  useOnElement(dialog,d=>{
    alive.current=true
    const focusBefore=document.activeElement
    if(!d.open)d.showModal()
    return ()=>{alive.current=false;d.close();if(focusBefore instanceof HTMLElement && focusBefore.isConnected)focusBefore.focus({preventScroll:true})}
  },{afterPaint:true})
  // 还没读到、读失败时用 CLI 内置的那份；retry 不进 key，重读时手上的清单还在
  const read=useRequest(JSON.stringify([cli.id,accountId,authRevision]),()=>window.api.agentChat.modelCatalog(cli.id,retry>0||authRevision>0,false,accountId))
  const have:AgentChatModelCatalog=read.data??{models:cli.capabilities.models??[],modelCatalog:{status:'loading',source:'none'}}
  const catalog:AgentChatModelCatalog=read.loading?{...have,modelCatalog:{...have.modelCatalog,status:'loading'}}
    :read.error?{...have,modelCatalog:{status:'error',source:'none'}}:have
  const levelLabel=(id:string,fallback=id):string=>{const k=knownEffort(id);return k?t(`chat.effort.level.${k}`):fallback}
  const inheritedContract=role.contract, rm=role.model?.[kind]??'', re=role.effort?.[kind]??''
  const localBase=fields.choice??{
    model:['session','remembered'].includes(fields.modelSource)?fields.model??'':'',
    effort:['session','remembered'].includes(fields.effortSource)?fields.effort??'':''
  }
  const choice=modelEdit===undefined && effortEdit===undefined ? fields.choice :
    {model:modelEdit??localBase.model,effort:effortEdit??localBase.effort}
  // Only explicit draft values may be promoted. A remembered account choice displayed in
  // the chat is never incidentally published by a contract-only template edit.
  const promoted=startupParams(fields.choice,rm,re)
  const defaults={contract:contract??inheritedContract,model:modelEdit??promoted.model??'',effort:effortEdit??promoted.effort??''}
  const template=scope==='template'
  const current=template ? defaults : choice??localBase
  const params=template ? defaults : choice===undefined ? fields : startupParams(choice,rm,re)
  const model=params.model??'',effort=params.effort??''
  const levels=catalog.models.find(m=>m.id===model)?.effortLevels ?? (cli.capabilities.effortLevels?.length?cli.capabilities.effortLevels:undefined) ?? catalog.models.find(m=>m.effortLevels?.length)?.effortLevels ?? []
  const patch=makeRoleParameterPatch(role,kind,defaults)
  // A contract-only update does not replace or revalidate an unedited account-specific default.
  const validateModel=template?!!patch.changes.model:!!choice?.model
  const validateEffort=template?!!(patch.changes.model||patch.changes.effort):!!choice?.effort
  const stale=validateModel && shouldDropModelChoice(current.model,catalog,cli.auth==='provider-key')
  const invalidEffort=validateEffort && !!current.effort && catalog.modelCatalog.status==='ready' && catalog.modelCatalog.source==='probe' && levels.length>0 && !levels.some(l=>l.id===current.effort)
  const invalidContract=contract!==undefined && !validPersonalRoleContract(contract)
  const modelSource=choice===undefined ? fields.modelSource : current.model?'session':rm?'role':'cli'
  const effortSource=choice===undefined ? fields.effortSource : current.effort?'session':!current.model&&re?'role':'cli'
  const cancel=():void=>{if(!submitting.current)onCancel()}
  const apply=async():Promise<void>=>{
    if(submitting.current||invalidContract||stale||invalidEffort||failed==='conflict')return
    submitting.current=true;setBusy(true);setFailed(null)
    try{
      if(template)await onSaveDefaults(patch)
      else await onApply({contractOverride:contract,choice})
    }catch(e){if(alive.current)setFailed(e instanceof Error && e.message==='conflict'?'conflict':'write')}
    finally {submitting.current=false;if(alive.current)setBusy(false)}
  }
  return createPortal(<PopExit><dialog className="prs-dialog" ref={dialog} aria-labelledby={labelId} data-esc-claim="" data-testid="personal-role-session-editor"
    onCancel={e=>{e.preventDefault();cancel()}} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();if(isImeComposing(e))e.preventDefault()}}}>
    <header><h3 id={labelId}>{t('chat.roleCards.editParameters')}</h3><button className="ui-btn ui-btn--icon" aria-label={t('panels.common.cancel')} onClick={cancel} disabled={busy}>×</button></header>
    <div className="prs-body">
      <strong>{roleText(role,'name')} · {cli.displayName}</strong>
      <fieldset disabled={busy}><legend>{t('chat.roleCards.contract')}</legend>
      <label><span>{template||contract===undefined?t('chat.roleCards.sourceRole'):t('chat.roleCards.sourceSession')}</span>
        <RoleContractInput value={contract??inheritedContract} onChange={v=>setContract(v===inheritedContract?undefined:v)}/></label>
      <div className="prs-tools"><button className="ui-btn" onClick={()=>setContract(undefined)}>{t(template?'chat.roleCards.restoreTemplate':'chat.roleCards.inheritContract')}</button>
      <button className="ui-btn" onClick={()=>setContract('')}>{t('chat.roleCards.clearContract')}</button></div></fieldset>
      <fieldset disabled={busy}><legend>{t(template?'chat.roleCards.templateParams':'chat.roleCards.modelAndEffort')}</legend>
      <RoleModelFields t={t} model={current.model} effort={current.effort} models={catalog.models} levels={levels} setModel={setModel} setEffort={setEffort} levelLabel={levelLabel}/>
      <button className="ui-btn" onClick={()=>{setModel('');setEffort('')}}>{t(template?'chat.roleCards.cliDefault':'chat.roleCards.inheritParams')}</button>
      {!template && <p role="status">{t('chat.roleCards.willApply',{model:model||t('chat.roleCards.sourceCli'),modelSource:t(roleSourceKeys[modelSource]),effort:levelLabel(effort)||t('chat.roleCards.sourceCli'),effortSource:t(roleSourceKeys[effortSource])})}</p>}
      {catalog.modelCatalog.status==='loading'&&<small>{t('chat.startupModel.loadingModels')}</small>}
      {catalog.modelCatalog.status==='error'&&<button type="button" className="ui-btn" onClick={()=>{setRetry(n=>n+1);read.reload()}}>{t('chat.startupModel.refreshAria')}</button>}
      </fieldset>
      <fieldset disabled={busy} className="prs-scopes"><legend>{t('chat.roleCards.saveScope')}</legend>
        <label><input type="radio" name={labelId} data-testid="personal-role-scope-session" checked={!template} onChange={()=>setScope('session')}/>{t('chat.roleCards.sessionScope')}</label>
        <label><input type="radio" name={labelId} data-testid="personal-role-scope-template" checked={template} onChange={()=>setScope('template')}/>{t('chat.roleCards.templateScope')}</label>
        <p>{t(template?'chat.roleCards.templateScopeNote':'chat.roleCards.scopeNote')}</p>
      </fieldset>
      {(invalidContract||stale||invalidEffort||failed)&&<p role="alert">{t(invalidContract?'chat.roleCards.invalidContract':stale||invalidEffort?'chat.roleCards.invalidChoice':failed==='conflict'?'chat.roleCards.conflict':'misc.common.saveFailed')}</p>}
    </div>
    <footer><button className="ui-btn" disabled={busy} onClick={cancel}>{t('panels.common.cancel')}</button>
    <button data-testid="personal-role-apply" className="ui-btn ui-btn--primary" disabled={busy||invalidContract||stale||invalidEffort||failed==='conflict'} onClick={()=>void apply()}>{t(template?'chat.roleCards.overwrite':'chat.roleCards.apply')}</button></footer>
  </dialog></PopExit>,document.body)
}
