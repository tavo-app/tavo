// Deliberate disclosure: reading a review never prepares a terminal or dispatches a worker.
import {useCallback,useEffect,useRef,useState} from 'react'
import type {BotConversationKey} from '../../../../shared/botConversation'
import type {ClaudeFileAction,ClaudeFileView} from '../../../../shared/botClaudeFile'
import {useT} from '../../i18n'
import {roleText} from '../../roleText'
import {useRoleCardOf} from '../team/useRoleCardOf'
const canUseText=(v:ClaudeFileView|null)=>!!v&&!v.batch&&['runtime','unverified','role-denied','rules'].includes(v.gate??'')
export function ClaudeFilePanel({conversation:k,revision:r,onUseText}:{conversation:BotConversationKey;revision:string;onUseText:()=>Promise<boolean>}){
 const t=useT(),[open,show]=useState(false),[v,set]=useState<ClaudeFileView|null>(null),[error,err]=useState(false),[busy,wait]=useState(false),[copied,copy]=useState(false)
 const cardOf=useRoleCardOf(false)
 const name=(r:'builder'|'inspector')=>{const c=cardOf(r);return c?roleText(c,'name'):t(`roles.b.${r}.name`)}
 const names={builder:name('builder'),inspector:name('inspector')}
 const binding=JSON.stringify([k.projectId,k.botId,k.conversationId,r]),epoch=useRef(0),locked=useRef(false),seq=useRef(0)
 const run=useCallback(async(a:ClaudeFileAction='view',sha?:string)=>{
  if(locked.current)return
  const token=epoch.current,n=++seq.current
  if(a!=='view'){locked.current=true;wait(true);copy(false)}
  try{const reply=await window.api.projectBots.claudeFile(k,r,a,sha)
   if(token!==epoch.current||seq.current!==n)return
   if(!reply.ok){set(null);err(true);return}err(false);set(reply.value)
  }catch{if(token===epoch.current&&seq.current===n){set(null);err(true)}}finally{if(a!=='view'&&token===epoch.current){locked.current=false;wait(false)}}
 },[binding]) // Same immutable scope, even when a parent creates a new key object.
 useEffect(()=>{epoch.current++;locked.current=false;set(null);err(false);copy(false);wait(false)
  if(open)void run();return()=>{epoch.current++}
 },[open,run])
 const navigate=async()=>{
  if(locked.current||!canUseText(v))return
  const token=epoch.current;locked.current=true;wait(true);++seq.current
  try{
   const reply=await window.api.projectBots.claudeFile(k,r,'view')
   if(epoch.current!==token)return
   if(!reply.ok){set(null);err(true);return}
   set(reply.value);err(false)
   if(canUseText(reply.value)&&!await onUseText()&&epoch.current===token){set(null);err(true)}
  }catch{if(epoch.current===token){set(null);err(true)}}finally{if(epoch.current===token){locked.current=false;wait(false)}}
 }
 const phase=v?.batch?.phase,b=v?.batch
 useEffect(()=>{if(!open||!phase||!['building','review','inspecting'].includes(phase))return;const id=setInterval(()=>void run(),1100);return()=>clearInterval(id)},[open,phase,run])
 return <details className="pbot-check" data-claude-file onToggle={e=>show(e.currentTarget.open)}>
  <summary><strong>{t('botInspector.claudeFile.title')}</strong></summary>
  {open&&<div className="pbot-check-result"><p>{t('botInspector.claudeFile.intro',names)}</p>
   {error&&<p role="alert">{t('botInspector.claudeFile.failed')}</p>}
   {!v&&!error&&<p role="status">{t('teamUi.bot.relay.reason.checking')}</p>}
   {v?.gate&&<p role="status" data-claude-file-gate={v.gate}>{t(
    v.gate==='runtime'?'botInspector.claudeFile.runtime':v.gate==='role-denied'?'botInspector.claudeFile.denied':
    v.gate==='unverified'?'botInspector.claudeFile.unverified':v.gate==='rules'?'botInspector.claudeFile.rules':
    v.gate==='other-batch'?'botInspector.claudeFile.otherBatch':v.gate==='batch-unknown'?'botInspector.claudeFile.batchUnknown':'botInspector.claudeFile.blocked')}</p>}
   {v?.gate==='rules'&&!b&&<button type="button" className="ui-btn ui-btn--sm" disabled={busy} data-claude-file-check-rules onClick={()=>void run('prepare-with-rules')}>{t('botInspector.claudeFile.checkRules',names)}</button>}
   {v?.available&&!b&&<p>{t('botInspector.claudeFile.recheck')}</p>}
   {canUseText(v)&&<><p>{t('botInspector.claudeFile.textHint',names)}</p>
    <div className="pbot-file-options"><button type="button" className="ui-btn ui-btn--sm" disabled={busy} data-claude-file-use-text onClick={()=>void navigate()}>{t('botInspector.claudeFile.useText')}</button>
    <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={busy} data-claude-file-recheck onClick={()=>void run()}>{t('botInspector.claudeFile.retry')}</button></div></>}
   {v?.available&&!b&&<button type="button" className="ui-btn ui-btn--sm" disabled={busy} data-claude-file-start onClick={()=>void run('prepare')}>{t('botInspector.claudeFile.start',names)}</button>}
   {b&&<><strong role="status" data-claude-file-phase={b.phase}>{t(`botInspector.claudeFile.phase.${b.phase}`)}</strong>
    {b.preview&&<details className="pbot-relay-text" open={phase==='review'||undefined}><summary>{t('botInspector.claudeFile.delivery')}</summary><pre data-claude-file-preview>{b.preview}</pre></details>}
    {b.digest&&<div><small>{t('botInspector.claudeFile.digest')}</small><code className="pbot-code-full" data-claude-file-sha>{b.digest}</code></div>}
    {b.readDigest&&<div><small>{t('botInspector.claudeFile.readDigest')}</small><code className="pbot-code-full">{b.readDigest}</code></div>}
    {b.reason&&<p data-claude-file-reason>{b.reason}</p>}
    {v?.command&&<><p>{t('botInspector.claudeFile.manual')}</p><button type="button" data-claude-file-copy className="ui-btn ui-btn--sm" onClick={()=>void navigator.clipboard.writeText(v.command!).then(()=>copy(true),()=>err(true))}>{t(copied?'botInspector.claudeFile.copied':'botInspector.claudeFile.copy')}</button></>}
    {v?.available&&phase==='review'&&<div><button type="button" className="ui-btn ui-btn--sm" disabled={busy} data-claude-file-accept onClick={()=>void run('accept',b.digest)}>{t('botInspector.claudeFile.accept',names)}</button>{' '}
    <button type="button" className="ui-btn ui-btn--sm" disabled={busy} data-claude-file-reject onClick={()=>void run('reject',b.digest)}>{t('botInspector.claudeFile.reject')}</button></div>}
    {['building','inspecting'].includes(b.phase)&&<button type="button" className="ui-btn ui-btn--sm" disabled={busy} data-claude-file-cancel onClick={()=>void run('cancel')}>{t('botInspector.claudeFile.cancel')}</button>}</>}
  </div>}
 </details>
}
