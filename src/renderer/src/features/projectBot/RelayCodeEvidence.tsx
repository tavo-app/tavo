// No IPC or filesystem access: the proposal, chat summary and current checkout cannot
// reconstruct a delivery. Only show code identities from the native status projection.
import type { BotRelayCodeReceipt, BotRelayCodeScope, BotRelayExecutionView } from '../../../../shared/botRelayProposal'
import type { T } from '../../../../shared/i18n'

type Run = Pick<NonNullable<BotRelayExecutionView['run']>,'phase'|'codeScope'|'sealedCode'|'verifiedCode'>
type EvidenceProps = { t:T } & ({preview:BotRelayCodeScope;run?:never} | {run:Run;preview?:never})

function Scope({scope, preview, t}:{scope:BotRelayCodeScope;preview:boolean;t:T}): JSX.Element {
  const paths=<ul className="pbot-code-files">{scope.files.map(name=>
    <li key={name}><code data-bot-code-path={name}>{name}</code></li>)}</ul>
  const base=<details className="pbot-code-detail">
    <summary>{t('teamUi.bot.relay.code.base')} <code data-bot-code-base={scope.baseCommit}>{scope.baseCommit.slice(0,10)}</code></summary>
    <code className="pbot-code-full">{scope.baseCommit}</code>
  </details>
  return preview ? <div data-bot-code-scope="preview" className="pbot-code-block">
    <strong>{t('teamUi.bot.relay.code.preview')}</strong>{paths}{base}
  </div> : <details data-bot-code-scope="approved" className="pbot-code-block pbot-code-detail">
    <summary>{t('teamUi.bot.relay.code.approved')}</summary>{paths}{base}
  </details>
}

function Receipt({receipt,stage,t}:{receipt:BotRelayCodeReceipt;stage:'sealed'|'verified';t:T}): JSX.Element {
  const n=receipt.files.length
  return <details className="pbot-code-detail" data-bot-code-receipt={stage}>
    <summary>{t(`teamUi.bot.relay.code.${stage}`)}{' '}
      {n===1?<code>{receipt.files[0].sha256.slice(0,10)}</code>:<><code>{receipt.deliveryId.slice(0,10)}</code>{' · '}<span>{t('teamUi.bot.relay.code.count',{count:n})}</span></>}
    </summary>
    {n>1&&<p className="pbot-relay-hint">{t('teamUi.bot.relay.code.deliveryId')} <code>{receipt.deliveryId}</code></p>}
    <ul className="pbot-code-files">{receipt.files.map(f=><li key={f.name}>
      <code data-bot-code-path={f.name}>{f.name}</code>
      <code className="pbot-code-full" data-bot-code-sha={f.sha256}>{f.sha256}</code>
    </li>)}</ul>
  </details>
}

export function RelayCodeEvidence({preview,run,t}:EvidenceProps): JSX.Element|null {
  if(preview)return <Scope scope={preview} preview t={t}/>
  if(!run)return null
  const missing=<p data-bot-code-unrecorded className="pbot-relay-hint">{t('teamUi.bot.relay.code.unrecorded')}</p>
  if(!run.codeScope)return missing
  const scope=run.codeScope, sealed=run.sealedCode, checked=run.verifiedCode
  // Don't advertise an unrelated or partial receipt as the result of this run.
  const hasSeal=!!sealed && sealed.files.length===scope.files.length &&
    sealed.files.every((f,i)=>f.name===scope.files[i])
  const verified=run.phase==='completed' && hasSeal && !!checked && checked.deliveryId===sealed.deliveryId &&
    checked.files.length===sealed.files.length && checked.files.every((f,i)=>f.name===sealed.files[i].name && f.sha256===sealed.files[i].sha256)
  return <div className="pbot-code-log">
    <Scope scope={scope} preview={false} t={t}/>
    {hasSeal&&<Receipt stage="sealed" receipt={sealed} t={t}/>}
    {verified&&<Receipt stage="verified" receipt={checked} t={t}/>}
    {run.phase==='completed'&&!verified&&missing}
  </div>
}
