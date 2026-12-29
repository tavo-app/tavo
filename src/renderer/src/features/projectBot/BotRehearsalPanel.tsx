// Local rehearsal editor. It never calls an execution/agent API or applies role permissions.
import {useEffect,useRef,useState} from 'react'
import type {BotConversationKey} from '../../../../shared/botConversation'
import {
  BOT_REHEARSAL_LIMITS as limit, type BotRehearsalAction, type BotRehearsalRole,
  type BotRehearsalRound, type BotRehearsalTask, type BotRehearsalView
} from '../../../../shared/botRehearsal'
import type {I18nKey,T} from '../../../../shared/i18n'
import {useT} from '../../i18n'
import {roleText} from '../../roleText'
import './botRehearsal.css'

type Edit = {base:string|null;rows:BotRehearsalTask[]}

const button='ui-btn ui-btn--sm', ghost=button+' ui-btn--ghost'
const label=(r:BotRehearsalRole)=>roleText({...r,desc:''},'name')
const needs=(s:BotRehearsalTask,steps:BotRehearsalTask[])=>s.requires.map(id=>steps.find(t=>t.id===id)?.title||'')
const shape=(rows:BotRehearsalTask[]):BotRehearsalTask[]=>rows.map(r=>({id:r.id,title:r.title.trim(),roleId:r.roleId,requires:[...r.requires]}))

function Draft({rows,roles,onChange,locked,t,title}:{rows:BotRehearsalTask[];roles:BotRehearsalRole[];
  onChange:(rows:BotRehearsalTask[])=>void;locked:boolean;t:T;title:string}) {
  function patch(id:string,part:Partial<BotRehearsalTask>){
    onChange(rows.map(r=>r.id===id?{...r,...part}:r))
  }
  return <div className="pbot-rehearsal-grid" data-bot-rehearsal-editor>
    <strong>{title}</strong>
    {rows.map((r,i)=><fieldset key={r.id} disabled={locked} className="pbot-rehearsal-draft-row" data-bot-rehearsal-draft-step={r.id}>
      <legend>{t('botRehearsal.step',{n:i+1})}</legend>
      <label className="pbot-field">{t('botRehearsal.titleField')}
        <input data-bot-rehearsal-title className="ui-input" required value={r.title} maxLength={limit.title} onChange={e=>patch(r.id,{title:e.currentTarget.value})}/>
      </label>
      <label className="pbot-field">{t('botRehearsal.roleField')}
        <select data-bot-rehearsal-role value={r.roleId} onChange={e=>patch(r.id,{roleId:e.currentTarget.value})}>
          {!roles.some(v=>v.id===r.roleId)&&<option value={r.roleId} disabled>{t('botRehearsal.roleMissing')}</option>}
          {roles.map(v=><option key={v.id} value={v.id}>{label(v)}</option>)}
        </select>
      </label>
      <details className="pbot-rehearsal-deps">
        <summary>{t('botRehearsal.dependencies',{n:r.requires.length})}</summary>
        {rows.length===1?<p>{t('botRehearsal.noDependencies')}</p>:rows.filter(s=>s.id!==r.id).map(s=>
          <label key={s.id} data-bot-rehearsal-dependency={s.id}><input type="checkbox" checked={r.requires.includes(s.id)}
            onChange={e=>patch(r.id,{requires:e.currentTarget.checked?[...r.requires,s.id]:r.requires.filter(id=>id!==s.id)})}/>
            {s.title||t('botRehearsal.step',{n:rows.indexOf(s)+1})}</label>)}
      </details>
      {rows.length>1&&<button type="button" className={ghost} data-bot-rehearsal-remove-step
        onClick={()=>onChange(rows.filter(o=>o.id!==r.id).map(s=>({...s,requires:s.requires.filter(id=>id!==r.id)})))}>
        {t('botRehearsal.removeStep')}</button>}
    </fieldset>)}
    {rows.length<limit.steps&&roles.length>0&&<button type="button" disabled={locked} data-bot-rehearsal-add
      className={ghost} onClick={()=>onChange([...rows,{id:crypto.randomUUID(),title:t('botRehearsal.step',{n:rows.length+1}),roleId:roles[0].id,requires:[]}])}>
      {t('botRehearsal.addStep')}</button>}
  </div>
}

function Steps({round,roles,onAction,disabled,t}:{round:BotRehearsalRound;roles:Map<string,string>;
  onAction?:(a:BotRehearsalAction)=>void;disabled:boolean;t:T}) {
  return <ol className="pbot-rehearsal-list">
    {round.steps.map(s=><li key={s.id} data-bot-rehearsal-step={s.id} data-status={s.status}>
      <details className="pbot-rehearsal-step">
        <summary>
          <strong>{s.title}</strong>
          <span className="pbot-rehearsal-muted">{roles.get(s.roleId)??t('botRehearsal.roleMissing')} · <span data-bot-rehearsal-status>{t(`botRehearsal.status.${s.status}`)}</span></span>
        </summary>
        <div className="pbot-rehearsal-body">
          <p>{s.requires.length?t('botRehearsal.needs',{names:needs(s,round.steps).join(t('botRehearsal.separator'))}):t('botRehearsal.noDependencies')}</p>
          {s.attempt>0&&<p data-bot-rehearsal-attempt={s.attempt}>{t('botRehearsal.attempt',{n:s.attempt})}</p>}
          {s.inputs.length>0&&<div data-bot-rehearsal-inputs>
            <strong>{t('botRehearsal.inputs')}</strong>
            <ul>{s.inputs.map(pin=><li key={pin.taskId} data-bot-rehearsal-input={pin.taskId}>
              {round.steps.find(o=>o.id===pin.taskId)?.title} · {t('botRehearsal.attempt',{n:pin.attempt})}<code>{pin.digest}</code>
            </li>)}</ul>
          </div>}
          {s.output&&<div><strong>{t('botRehearsal.output')}</strong><code data-bot-rehearsal-output>{s.output}</code></div>}
          {s.returned.length>0&&<details className="pbot-rehearsal-deps">
            <summary>{t('botRehearsal.priorReturns',{n:s.returned.length})}</summary>
            {s.returned.map(pin=><code key={pin.attempt}>{pin.digest}</code>)}
          </details>}
          {round.phase==='approved'&&onAction&&<div className="pbot-rehearsal-actions">
            {s.status==='running'&&<button type="button" className={button} disabled={disabled} data-bot-rehearsal-offer
              onClick={()=>onAction({type:'offer',taskId:s.id,attempt:s.attempt})}>{t('botRehearsal.offer')}</button>}
            {s.status==='review'&&s.output&&<>
              <button type="button" className={button} disabled={disabled} data-bot-rehearsal-accept
                onClick={()=>onAction({type:'accept',taskId:s.id,attempt:s.attempt,digest:s.output!})}>{t('botRehearsal.accept')}</button>
              <button type="button" className={ghost} disabled={disabled} data-bot-rehearsal-return
                onClick={()=>onAction({type:'return',taskId:s.id,attempt:s.attempt,digest:s.output!})}>{t('botRehearsal.return')}</button>
            </>}
            {s.status==='returned'&&s.attempt<limit.attempts&&<button type="button" className={button} disabled={disabled} data-bot-rehearsal-retry
              onClick={()=>onAction({type:'retry',taskId:s.id,attempt:s.attempt})}>{t('botRehearsal.retry')}</button>}
          </div>}
        </div>
      </details>
    </li>)}
  </ol>
}

function Rehearsal({conversation}:{conversation:BotConversationKey}) {
  const t=useT(), [view,setView]=useState<BotRehearsalView|null>(null), [draft,setDraft]=useState<Edit|null>(null)
  const [notice,alert]=useState<I18nKey|null>(null),[stale,setStale]=useState(false),[busy,setBusy]=useState(true)
  const alive=useRef(false), holding=useRef(false)
  async function update(action?:BotRehearsalAction){
    if(holding.current || (action&&(!view||stale)))return
    if(action?.type==='save'&&(!draft||draft.base!==view?.revision))return
    holding.current=true;setBusy(true);alert(null)
    try{
      const r=action?await window.api.projectBots.actRehearsal(conversation,action.type==='save'?draft!.base:view!.revision,action):
        await window.api.projectBots.readRehearsal(conversation)
      if(!alive.current)return
      if(!r.ok){
        if(r.code==='context-limit'){alert('botRehearsal.limit');return}
        if(r.code==='invalid-input'){alert('botRehearsal.invalid');return}
        setStale(true);alert(r.code==='binding-conflict'?'botRehearsal.stale':'botRehearsal.error')
        return
      }
      setView(r.value);setStale(false)
      if(action?.type==='save')setDraft(null)
    }catch{if(alive.current){setStale(true);alert('botRehearsal.error')}}
    finally{holding.current=false;if(alive.current)setBusy(false)}
  }
  useEffect(()=>{alive.current=true;void update();return ()=>{alive.current=false}},[conversation])
  const roster=view?.roles??[], roles=new Map(roster.map(r=>[r.id,label(r)])), current=view?.current
  const frozen=busy||stale, missing=!!current?.steps.some(s=>!roles.has(s.roleId))
  // Refreshing metadata cannot grant permission to save a draft based on an older version.
  const diverged=!!draft&&view?.revision!==draft.base
  function beginEdit(rows:BotRehearsalTask[]){if(view)setDraft({base:view.revision,rows})}
  function template(kind:'line'|'join'){
    const task=(roleId:string,name:I18nKey,requires:string[]=[]):BotRehearsalTask=>({
      id:crypto.randomUUID(),roleId:roles.has(roleId)?roleId:roster[0]?.id??'',title:t(name),requires
    })
    const a=task('scout','botRehearsal.scopeTask')
    if(kind==='line')beginEdit([a,task('builder','botRehearsal.buildTask',[a.id])])
    else{
      const b=task('writer','botRehearsal.notesTask'),c=task('builder','botRehearsal.buildTask',[a.id])
      beginEdit([a,b,c,task('inspector','botRehearsal.joinTask',[b.id,c.id])])
    }
  }
  const canEdit=!!view&&(!current||current.phase==='draft'||current.phase==='closed'||current.phase==='completed')
  const editableRoles=!!roster.length&&!frozen&&!diverged
  return <section className="pbot-rehearsal-grid pbot-rehearsal" data-bot-rehearsal aria-busy={busy} aria-label={t('botRehearsal.title')}>
    <p className="pbot-rehearsal-muted">{t('botRehearsal.localOnly')}</p>
    {busy&&!view&&<p role="status">{t('teamUi.bot.loading')}</p>}
    {notice&&<p role="alert" data-bot-rehearsal-notice>{t(notice)}</p>}
    {canEdit&&<div className="pbot-rehearsal-actions">
      {current?.phase==='draft'&&!draft&&<button type="button" disabled={frozen} className={button} data-bot-rehearsal-edit
        onClick={()=>beginEdit(shape(current.steps))}>{t('botRehearsal.edit')}</button>}
      {(!current||current.phase!=='draft'||draft)&&<>
        <button type="button" disabled={!editableRoles} data-bot-rehearsal-template="line" className={button} onClick={()=>template('line')}>{t('botRehearsal.line')}</button>
        <button type="button" disabled={!editableRoles} data-bot-rehearsal-template="join" className={button} onClick={()=>template('join')}>{t('botRehearsal.join')}</button>
      </>}
    </div>}
    {draft&&<form className="pbot-rehearsal-grid" onSubmit={event=>{event.preventDefault();void update({type:'save',tasks:shape(draft.rows)})}}>
      {diverged&&<p role="alert" data-bot-rehearsal-stale-draft>{t('botRehearsal.staleDraft')}</p>}
      <Draft rows={draft.rows} roles={roster} locked={frozen} t={t} onChange={rows=>setDraft({...draft,rows})} title={t('botRehearsal.edit')}/>
      <div className="pbot-rehearsal-actions">
        <button type="submit" className={button+' ui-btn--primary'} data-bot-rehearsal-save
          disabled={frozen||diverged||draft.rows.some(s=>!s.title.trim()||!roles.has(s.roleId))}>{t('botRehearsal.save')}</button>
        <button type="button" disabled={busy} className={ghost} data-bot-rehearsal-cancel onClick={()=>setDraft(null)}>{t('botInspector.briefCancel')}</button>
      </div>
    </form>}
    {current&&!draft&&<section className="pbot-rehearsal-grid" data-bot-rehearsal-phase={current.phase}>
      <header className="pbot-rehearsal-actions"><strong>{t(`botRehearsal.phase.${current.phase}`)}</strong>
        {missing&&<span className="pbot-rehearsal-muted">{t('botRehearsal.roleMissing')}</span>}</header>
      <Steps round={current} roles={roles} disabled={frozen} onAction={a=>void update(a)} t={t}/>
      <div className="pbot-rehearsal-actions">
        {current.phase==='draft'&&<button type="button" className={button+' ui-btn--primary'} data-bot-rehearsal-approve
          disabled={frozen||missing} onClick={()=>void update({type:'approve'})}>{t('botRehearsal.approve')}</button>}
        {current.phase==='approved'&&<>
          <button type="button" className={button+' ui-btn--primary'} data-bot-rehearsal-advance
            disabled={frozen||missing||!current.canAdvance} onClick={()=>void update({type:'advance'})}>{t('botRehearsal.advance')}</button>
          <button type="button" className={ghost} data-bot-rehearsal-close-round disabled={frozen}
            onClick={()=>void update({type:'close'})}>{t('botRehearsal.close')}</button>
        </>}
      </div>
    </section>}
    {!!view?.previous.length&&<details className="pbot-rehearsal-history">
      <summary>{t('botRehearsal.previous',{n:view.previous.length})}</summary>
      {view.previous.map((round,i)=><details className="pbot-rehearsal-history" key={round.id} data-bot-rehearsal-history={round.id}>
        <summary>{t('botRehearsal.attempt',{n:view.previous.length-i})} · {t(`botRehearsal.phase.${round.phase}`)}</summary>
        <Steps round={round} roles={roles} t={t} disabled/>
      </details>)}
    </details>}
    <button type="button" className={ghost} disabled={busy} data-bot-rehearsal-reload onClick={()=>void update()}>{t('botInspector.refresh')}</button>
  </section>
}
export function BotRehearsalPanel({conversation,persisted,initiallyOpen=false}:{conversation:BotConversationKey;persisted:boolean;initiallyOpen?:boolean}) {
  const t=useT(),[mounted,enable]=useState(initiallyOpen)
  return <details open={initiallyOpen||undefined} className="pbot-rehearsal-entry" onToggle={e=>{if(e.currentTarget.open)enable(true)}}>
    <summary data-bot-rehearsal-open>{t('botRehearsal.title')}</summary>
    {!persisted?<p className="pbot-rehearsal-muted">{t('botRehearsal.unsaved')}</p>:mounted&&
      <Rehearsal key={JSON.stringify(conversation)} conversation={conversation}/>}
  </details>
}
