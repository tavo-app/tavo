// Local, passive archive. Only these summaries are fetched; nothing here opens a path,
// launches a worker, changes approvals or reads the active proposal.
import { useEffect, useMemo, useState } from 'react'
import type { BotConversationKey } from '../../../../shared/botConversation'
import type { BotHistoryBatch, BotHistoryPage, BotHistoryRow, BotHistoryScope } from '../../../../shared/botHistory'
import type { ProjectBotView } from '../../../../shared/projectBot'
import type { I18nKey, T } from '../../../../shared/i18n'
import { useLang, useT } from '../../i18n'
import { BotPortrait } from './BotPortrait'
import { RelayCodeEvidence } from './RelayCodeEvidence'

const scopeKeys = {conversation:'botInspector.archiveThisChat',project:'botInspector.archiveThisBot'} as const
function status(b:BotHistoryBatch):I18nKey {
  if (b.state==='unavailable') return 'botInspector.archiveUnverified'
  if (b.state==='unsealed') return 'botInspector.archiveUnsealed'
  if (b.kind==='claude-file')return `botInspector.claudeFile.phase.${b.phase}`
  if (b.kind==='hosted') return `teamUi.bot.relay.phase.${b.phase}`
  switch (b.phase) {
    case 'completed': return 'botInspector.archiveTextPassed'
    case 'review': return 'botInspector.archiveTextReview'
    case 'accepted': case 'claim-inspector': case 'inspecting': return 'botInspector.archiveTextAccepted'
    case 'prepared': case 'opened': return 'botInspector.archiveTextPrepared'
    case 'claim-builder': case 'building': return 'botInspector.archiveTextWorking'
    case 'returned': return 'teamUi.bot.sub.phase.returned'
    case 'invalid': return 'teamUi.bot.sub.phase.invalid'
    case 'cancelled': return 'teamUi.bot.sub.phase.cancelled'
    case 'interrupted': return 'teamUi.bot.sub.phase.interrupted'
  }
}
function Batch({row,conversationId,t,date}:{row:BotHistoryRow;conversationId:string;t:T;date:Intl.DateTimeFormat}) {
  const { batch, origin }=row, recorded=batch.state==='recorded'
  const title = t(batch.kind==='claude-file'?'botInspector.claudeFile.title':batch.kind==='hosted'?'botInspector.archiveHosted':'botInspector.archiveSubscription')
  const inThisConversation=origin?.conversationId===conversationId
  const hasReceipt=recorded&&(batch.kind==='hosted'?!!batch.sealedCode||!!batch.review:batch.kind==='claude-file'?!!batch.readDigest:!!batch.acceptedTextSha256)
  const stamp=row.recordedAt!==null ? date.format(row.recordedAt) : null
  return <li data-bot-archive-state={batch.state}>
    <details className="pbot-history-disclosure" data-bot-archive-row={row.id}>
      <summary>
        <strong>{title}</strong>
        <span className="pbot-history-caption">
          <span>{t(status(batch))}</span>
          {stamp && <time dateTime={new Date(row.recordedAt!).toISOString()}>{stamp}</time>}
        </span>
        {origin && !inThisConversation && <span className="pbot-history-caption">{origin.title}</span>}
      </summary>
      <div className="pbot-history-detail">
        {origin && <dl className="pbot-relay-terms">
          <div className="pbot-inspector-row"><dt>{t('botInspector.archiveOrigin')}</dt>
            <dd>{origin.title}<code className="pbot-code-full" data-bot-archive-conversation>{origin.conversationId}</code></dd></div>
          <div className="pbot-inspector-row"><dt>{t('botInspector.archiveRevision')}</dt><dd><code className="pbot-code-full">{origin.revision}</code></dd></div>
          {recorded && batch.kind==='hosted' && <div className="pbot-inspector-row"><dt>{t('botInspector.archiveRunId')}</dt>
            <dd><code className="pbot-code-full">{batch.runId}</code></dd></div>}
        </dl>}
        {!recorded ? <p className="pbot-relay-hint">{t(batch.state==='unavailable'?'botInspector.archiveUnverifiedHint':'botInspector.archiveUnsealedHint')}</p> :
          batch.kind==='claude-file'?<div className="pbot-history-proof" data-claude-file-archive>
            {batch.digest&&<><strong>{t('botInspector.claudeFile.digest')}</strong><code className="pbot-code-full">{batch.digest}</code></>}
            {batch.readDigest&&<><strong>{t('botInspector.claudeFile.readDigest')}</strong><code className="pbot-code-full">{batch.readDigest}</code></>}
            {batch.reason&&<p>{batch.reason}</p>}</div>:batch.kind==='hosted' ? <>
            {batch.codeScope && <RelayCodeEvidence run={batch} t={t}/>}
            {batch.review && <div data-bot-archive-review className="pbot-history-proof">
              <strong>{t('botInspector.archiveHostedReview')}</strong>
              <div>{date.format(batch.review.acceptedAt)} · {t('botInspector.archiveSequenceNo',{seq:batch.review.deliverySeq})}</div>
              <code className="pbot-code-full">{batch.review.deliveryId}</code>
            </div>}
            {!hasReceipt && <p className="pbot-relay-hint">{t('botInspector.noFiles')}</p>}
          </> : batch.acceptedTextSha256 ? <div data-bot-archive-text-receipt className="pbot-history-proof">
            <strong>{t('botInspector.archiveTextReceipt')}</strong>
            <code className="pbot-code-full">{batch.acceptedTextSha256}</code>
            <p className="pbot-relay-hint">{t('botInspector.archiveTextOnly')}</p>
          </div> : <p className="pbot-relay-hint">{t('botInspector.archiveNoAcceptedText')}</p>}
      </div>
    </details>
  </li>
}

type RequestResult = {epoch:string; page:BotHistoryPage} | {epoch:string; error:I18nKey}
export function BotHistoryPanel({conversation,profile}:{conversation:BotConversationKey;profile:ProjectBotView}) {
  const t=useT(), lang=useLang(), date=useMemo(()=>new Intl.DateTimeFormat(lang==='zh'?'zh-CN':'en',{dateStyle:'medium',timeStyle:'short'}),[lang])
  const [showIdentity,setShowIdentity]=useState(false), [scope,choose]=useState<BotHistoryScope>('conversation')
  const [trail,setTrail]=useState<readonly (string|null)[]>([null]), [reload,refresh]=useState(0)
  const [result,set]=useState<RequestResult|null>(null)
  const cursor=trail[trail.length-1]
  const epoch=JSON.stringify([conversation,scope,cursor,reload])
  useEffect(()=>{
    let here=true
    void window.api.projectBots.readHistory(conversation,scope,cursor).then(r=>{
      if(!here) return
      if(r.ok) set({epoch,page:r.value})
      else set({epoch,error:r.code==='context-limit'?'botInspector.archiveLimit':'botInspector.archiveReadFailed'})
    }).catch(()=>{if(here)set({epoch,error:'botInspector.archiveReadFailed'})})
    return ()=>{here=false}
  },[conversation,scope,cursor,epoch])
  const view=result?.epoch===epoch?result:null
  const data=view&&'page' in view?view.page:null
  function first(s=scope) { choose(s); setTrail([null]); refresh(n=>n+1) }
  return <section data-bot-batch-history className="pbot-history-grid">
    <div className="pbot-history-grid">
      <h4>{t('botInspector.archiveLocal')}</h4>
      <details className="pbot-history-disclosure" data-bot-archive-identity onToggle={e=>setShowIdentity(e.currentTarget.open)}>
        <summary>{t('botInspector.identitySection')}</summary>
        {showIdentity && <div className="pbot-history-detail">
          <div className="pbot-identity-avatar"><BotPortrait projectId={profile.project.id} bot={profile.identity}/><strong>{profile.identity.name}</strong></div>
          <p className="pbot-project-brief-text">{profile.identity.mission||t('botInspector.identityEmptyMission')}</p>
        </div>}
      </details>
      <details className="pbot-history-disclosure" data-bot-archive-brief>
        <summary>{t('botInspector.brief')}</summary>
        <p className="pbot-history-detail pbot-project-brief-text">{profile.projectBrief||t('botInspector.briefEmpty')}</p>
      </details>
    </div>
    <div className="pbot-history-grid pbot-history-list">
      <h4>{t('botInspector.archiveBatches')}</h4>
      <div className="pbot-history-controls" role="group" aria-label={t('botInspector.archiveScope')}>
        {(['conversation','project'] as const).map(v=>
          <button type="button" key={v} data-bot-archive-scope={v} aria-pressed={scope===v} className="ui-btn ui-btn--sm ui-btn--ghost"
            onClick={()=>{if(scope!==v)first(v)}}>{t(scopeKeys[v])}</button>)}
      </div>
      <div aria-busy={!view}>
        {!view?<p role="status">{t('teamUi.bot.loading')}</p>:'error' in view?<p role="alert">{t(view.error)}</p>:
          !view.page.rows.length?<p data-bot-archive-empty className="pbot-relay-hint">{t('botInspector.archiveEmpty')}</p>:
            <ol key={epoch} className="pbot-history-grid pbot-history-rows">{view.page.rows.map(row=>
              <Batch key={row.id} row={row} conversationId={conversation.conversationId} t={t} date={date}/>)}</ol>}
      </div>
      <div className="pbot-history-controls">
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-bot-archive-refresh onClick={()=>first()}>
          {t('botInspector.refresh')}</button>
        {(trail.length>1||data?.nextCursor) && <span className="pbot-history-controls pbot-history-pages">
          <button type="button" data-bot-archive-newer className="ui-btn ui-btn--sm ui-btn--ghost" disabled={!view||trail.length<=1}
            onClick={()=>setTrail(v=>v.slice(0,-1))}>{t('botInspector.archiveNewer')}</button>
          <button type="button" data-bot-archive-older className="ui-btn ui-btn--sm ui-btn--ghost" disabled={!data?.nextCursor}
            onClick={()=>{if(data?.nextCursor)setTrail(v=>[...v,data.nextCursor])}}>{t('botInspector.archiveOlder')}</button>
        </span>}
      </div>
      <details className="pbot-history-help">
        <summary>{t('botInspector.archiveAbout')}</summary>
        <p>{t('botInspector.archiveAboutDetail')}</p>
      </details>
    </div>
  </section>
}
