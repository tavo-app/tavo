// Read-only projection of this conversation's host-owned receipts. In particular no account
// lookup, no worker budget/estimate, no prompt inspection, no live profile as history.
import {botEngineName} from './botEngineName'
import { useMemo, useState } from 'react'
import type { BotConversationTurn } from '../../../../shared/botConversation'
import type { T } from '../../../../shared/i18n'
import './botUsage.css'

type Turn = BotConversationTurn
type Send = {turn:Turn; n:number; retried?:number}
const meters = [
  ['inputTokens','botUsage.input'], ['cacheReadTokens','botUsage.cacheRead'], ['cacheWriteTokens','botUsage.cacheWrite'],
  ['outputTokens','botUsage.output'], ['costUsd','botUsage.cost'], ['manual','botUsage.retries'], ['retryEvents','botUsage.cliRetries']
] as const
type Meter = typeof meters[number][0]
type Group = {
  id:string; engine?:string; requested?:string; effective?:string; effort?:string; sends:Send[]
}
const engineName = (id:string|undefined,t:T) => id?botEngineName(id):t('botUsage.engineUnknown')

function grouped(turns:Turn[]):Group[] {
  const groups=new Map<string,Group>(), sequence = new Map<string,number>()
  for(const [i,turn] of turns.entries()){
    if(turn.work)continue // Worker admissions/receipts are not ordinary coordinator sends or billable counters.
    const requested=turn.usage?.requestedModel ?? turn.params?.model, effort=turn.params?.effort
    const effective=turn.usage?.effectiveModels?.join(', '), {engine}=turn
    const id=JSON.stringify([engine,requested,effective,effort])
    const group=groups.get(id) ?? {id,engine,requested,effective,effort,sends:[]}
    group.sends.push({turn,n:i+1,retried:turn.retryOf ? sequence.get(turn.retryOf) : undefined})
    sequence.set(turn.requestId,i+1)
    groups.set(id,group)
  }
  return [...groups.values()].sort((a,b)=>b.sends.at(-1)!.n-a.sends.at(-1)!.n)
}
function quantity(sends:Send[], meter:Meter):{value?:string; known:number} {
  let known=0, count=0n, cost=0
  for(const {turn} of sends){
    // A new-format turn records whether THIS send was a user retry. Legacy did not.
    const v=meter==='manual' ? (turn.engine ? Number(!!turn.retryOf) : undefined) : turn.usage?.[meter]
    if(v===undefined)continue
    known++
    if(meter==='costUsd')cost+=v
    else count+=BigInt(v)
  }
  // Do not round micro-costs down to "$0.00", or add cache to raw input a second time.
  return {known,value:!known ? undefined : meter==='costUsd'
    ? (Number.isFinite(cost) ? Number(cost.toPrecision(12)).toString() : undefined)
    : count.toLocaleString('en-US')}
}
function Measures({sends,t}:{sends:Send[];t:T}):JSX.Element {
  return <dl className="pbot-usage-measures">{meters.map(([metric,label])=>{
    const q=quantity(sends,metric)
    return <div key={metric} data-bot-meter={metric}><dt>{t(label)}</dt><dd>
      <span>{q.value ?? t(metric==='manual' ? 'botUsage.notRecorded':'botUsage.notReported')}</span>
      {q.known>0 && q.known<sends.length && <small>{t('botUsage.partial',{n:q.known,total:sends.length})}</small>}
    </dd></div>
  })}</dl>
}
function GroupView({group,t}:{group:Group;t:T}):JSX.Element {
  const {engine,requested,effective,effort,sends}=group
  const [limit,setLimit]=useState(8)
  const outcomes={answered:0,failed:0,stopped:0,pending:0}
  for(const {turn} of sends)outcomes[turn.status]++
  return <section className="pbot-usage-group" data-bot-usage-group={engine||'legacy'}>
    <header><strong>{engineName(engine,t)}</strong><span>{t('botUsage.attempts',{n:sends.length})}</span></header>
    <dl className="pbot-usage-route">
      <dt>{t('botUsage.requested')}</dt><dd>{requested ?? t(engine?'botUsage.modelDefault':'botUsage.notRecorded')}</dd>
      <dt>{t('botUsage.effective')}</dt><dd>{effective ?? t('botUsage.notReported')}</dd>
      {effort && <><dt>{t('botUsage.effort')}</dt><dd>{effort}</dd></>}
    </dl>
    <p className="pbot-usage-outcome">{t('botUsage.outcomes',outcomes)}</p>
    <Measures sends={sends} t={t}/>
    <details className="pbot-usage-sends"><summary>{t('botUsage.ledger')}</summary>
      <ul>{sends.slice(-limit).reverse().map(s=><li key={s.turn.requestId}><details>
        <summary>{t('botUsage.round',{n:s.n})} · {t(`botUsage.${s.turn.status}`)}
          {s.retried!==undefined && <> · {t('botUsage.retryOf',{n:s.retried})}</>}
        </summary><Measures sends={[s]} t={t}/>
      </details></li>)}</ul>
      {limit<sends.length && <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost"
        onClick={()=>setLimit(n=>n+8)}>{t('botUsage.more',{n:sends.length-limit})}</button>}
    </details>
  </section>
}

export function BotUsagePanel({turns,t}:{turns:Turn[];t:T}):JSX.Element {
  const groups=useMemo(()=>grouped(turns),[turns])
  const [limit,setLimit]=useState(6)
  return <details className="pbot-usage" data-bot-usage><summary>{t('botUsage.title')}</summary>
    {turns.some(turn=>turn.work||turn.proposal?.runs.length)&&<p className="pbot-usage-note">{t('teamUi.bot.work.usage')}</p>}
    {groups.length===0 ? <p className="pbot-usage-note">{t('botUsage.empty')}</p> : <>
      <p className="pbot-usage-note">{t('botUsage.scope')}</p>
      {groups.slice(0,limit).map(group=><GroupView key={group.id} group={group} t={t}/>)}
      {limit<groups.length && <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost"
        onClick={()=>setLimit(n=>n+6)}>{t('botUsage.more',{n:groups.length-limit})}</button>}
      <p className="pbot-usage-note">{t('botUsage.note')}</p>
    </>}
  </details>
}
