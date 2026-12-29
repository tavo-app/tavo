// A click can only read the host's diagnostic. Nothing here grants, launches, or updates a run.
import { useEffect, useId, useMemo, useState } from 'react'
import type { BotConversationKey } from '../../../../shared/botConversation'
import type { BotRelayClaudePreflight, BotRelayExecutionView } from '../../../../shared/botRelayProposal'
import type { BotReply } from '../../../../shared/projectBot'
import type { T } from '../../../../shared/i18n'

type State = {kind:'idle'|'pending'|'error'|'stale'} | {kind:'result';result:BotRelayClaudePreflight}
const rows=['account','service','billing','builder','inspector'] as const
const states={
  account:['identified','signed-out','unknown','changed'],service:['reported-first-party','overridden','unknown'],
  billing:['unverified'],builder:['unverified','role-mismatch'],inspector:['unverified','role-mismatch']
} satisfies Record<typeof rows[number],readonly string[]>

export function canOfferPreflight(confirmed:boolean,revision:string,view:BotRelayExecutionView|null) {
  return confirmed && view?.revision===revision && view.run===null && view.claudePreflightAvailable===true
}

function matches(result:BotRelayClaudePreflight|undefined,revision:string):result is BotRelayClaudePreflight {
  return !!result && Object.keys(result).length===7 && result.revision===revision && result.dispatch==='blocked' &&
    rows.every(key=>(states[key] as readonly string[]).includes(result[key]))
}

// Owned by one mounted conversation/revision. Invalidation never starts a new probe; a slow
// result must not populate a reopened panel or release the lock held by a more recent click.
type ArmTimer=(callback:()=>void,ms:number)=>()=>void
const timeout:ArmTimer=(callback,ms)=>{const timer=globalThis.setTimeout(callback,ms);return ()=>globalThis.clearTimeout(timer)}
export function createPreflightRequest(revision:string,arm:ArmTimer=timeout) {
  let serial=0,busy=false
  let disarm:(()=>void)|null=null
  function invalidate(){++serial;busy=false;disarm?.();disarm=null}
  function expire(change:(s:State)=>void){if(disarm){invalidate();change({kind:'stale'})}}
  return {
    invalidate, expire,
    async check(load:()=>Promise<BotReply<BotRelayClaudePreflight>>,change:(s:State)=>void){
      if(busy)return
      busy=true
      const tick=++serial, started=Date.now(), ttl=60_000
      disarm?.()
      disarm=arm(()=>{if(serial===tick)expire(change)},ttl)
      change({kind:'pending'})
      try {
        const r=await load()
        if(serial!==tick)return
        const age=Date.now()-started
        if(age<0||age>=ttl){expire(change);return}
        if(r.ok&&matches(r.value,revision))change({kind:'result',result:r.value})
        else{invalidate();change({kind:'error'})}
      }catch{if(serial===tick){invalidate();change({kind:'error'})}}
      finally{if(serial===tick)busy=false}
    }
  }
}

// Listen for invalidation only. Do not read the account registry or subscribe to auth flows:
// login notifications can contain a device code. Out-of-process configuration can also
// change silently; the time limit above bounds the life of this observation.
export function watchPreflightContext(win:EventTarget,doc:EventTarget & {readonly hidden:boolean},
    onAccountsChanged:(cb:()=>void)=>()=>void,forget:()=>void) {
  const visibility=()=>{if(doc.hidden)forget()}
  win.addEventListener('blur',forget)
  doc.addEventListener('visibilitychange',visibility)
  const off=onAccountsChanged(forget)
  return ()=>{off();win.removeEventListener('blur',forget);doc.removeEventListener('visibilitychange',visibility)}
}

export function ClaudeCheckResult({result:r,t}:{result:BotRelayClaudePreflight;t:T}):JSX.Element {
  return <div className="pbot-check-result" data-bot-preflight-result={r.dispatch}>
    <strong role="status">{t('teamUi.bot.check.blocked')}</strong>
    <dl>{rows.map(k=><div key={k} data-bot-preflight-field={k} data-state={r[k]}>
      <dt>{t(`teamUi.bot.check.row.${k}`)}</dt>
      <dd>{k==='account'?t(`teamUi.bot.check.account.${r.account}`):k==='service'?t(`teamUi.bot.check.service.${r.service}`):
        k==='billing'?t('teamUi.bot.check.billing.unverified'):k==='builder'?t(`teamUi.bot.check.builder.${r.builder}`):t(`teamUi.bot.check.inspector.${r.inspector}`)}</dd>
    </div>)}</dl>
  </div>
}

export function RelayClaudePreflight({conversation,revision,roleConfig,t}:{conversation:BotConversationKey;revision:string;roleConfig:object;t:T}):JSX.Element {
  const hintId=useId(), [state,setState]=useState<State>({kind:'idle'})
  const work=useMemo(()=>createPreflightRequest(revision),[revision])
  useEffect(()=>{
    const off=watchPreflightContext(window,document,cb=>window.api.accounts.onChanged(cb),()=>work.expire(setState))
    return ()=>{work.invalidate();off()}
  },[work])
  // The same reactive role index that paints these two cards changes on role edits.
  useEffect(()=>{work.expire(setState)},[work,roleConfig])
  const check=()=>{
    if(document.hidden)return
    void work.check(()=>window.api.projectBots.relayClaudePreflight(conversation,revision),setState)
  }
  return <div className="pbot-check" data-bot-claude-preflight>
    <button type="button" data-bot-preflight-check className="ui-btn ui-btn--sm" disabled={state.kind==='pending'}
      aria-describedby={hintId} onClick={check}>{t(state.kind==='pending'?'teamUi.bot.check.pending':
        state.kind==='idle'?'teamUi.bot.check.action':'teamUi.bot.check.again')}</button>
    <p id={hintId} className="pbot-relay-hint">{t('teamUi.bot.check.hint')}</p>
    {state.kind==='stale'&&<p data-bot-preflight-stale role="status" className="pbot-relay-hint">{t('teamUi.bot.check.stale')}</p>}
    {state.kind==='error'&&<p data-bot-preflight-error role="alert" className="pbot-relay-hint">{t('teamUi.bot.check.error')}</p>}
    {state.kind==='result'&&<ClaudeCheckResult result={state.result} t={t}/>}
  </div>
}
