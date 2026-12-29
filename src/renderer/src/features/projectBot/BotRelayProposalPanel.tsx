import { useCallback, useEffect, useId, useImperativeHandle, useRef, useState } from 'react'
import type { BotConversationKey } from '../../../../shared/botConversation'
import type { BotRelayDraftDetails, BotRelayExecutionView, BotRelayProposal } from '../../../../shared/botRelayProposal'
import { useT } from '../../i18n'
import { CloseIcon, GitBranchIcon } from '../../ui/Icons'
import { PopExit } from '../../ui/PopExit'
import { roleText } from '../../roleText'
import { RoleFaceFrame } from '../../ui/mascot/RoleFace'
import { roleFaceOf } from '../../ui/mascot/roleFaceOf'
import { useRoleCardOf } from '../team/useRoleCardOf'
import { errorKey, valueOf } from './botReplies'
import {ClaudeFilePanel} from './ClaudeFilePanel'
import {NativeSubscriptionPanel,type TextPanelNavigation} from './NativeSubscriptionPanel'
import { RelayBindingPanel } from './RelayBindingPanel'
import {BotTaskWorkCard,taskPhaseLabel} from './BotTaskWorkCard'
import { RelayCodeEvidence } from './RelayCodeEvidence'
import { canOfferPreflight, RelayClaudePreflight } from './RelayClaudePreflight'
import {BotReading} from './BotReading'

type Form = { scope: string; deliverable: string; acceptance: string; budget: string }
const formOf = (d?: BotRelayDraftDetails): Form => ({
  scope: d?.scope ?? '', deliverable: d?.deliverable ?? '', acceptance: d?.acceptance ?? '',
  budget: d?.budgetUsd == null ? '' : String(d.budgetUsd)
})
const asDetails = (f: Form): BotRelayDraftDetails | null => {
  const b = f.budget.trim(), amount = b === '' ? null : Number(b)
  if (amount !== null && (!Number.isFinite(amount) || amount < 0 || !/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(b))) return null
  if ([f.scope, f.deliverable, f.acceptance].some(s => !s.trim() || s.length > 2048 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s))) return null
  return {scope: f.scope, deliverable: f.deliverable, acceptance: f.acceptance, budgetUsd: amount}
}
const btn = 'ui-btn ui-btn--sm'
const primary = btn + ' ui-btn--primary'
const ghost = btn + ' ui-btn--ghost'

// These are proposed participants, not live workers. Use the same card shape and colour
// as the role picker, with its static frame: no independent animation or asset fetch.
function RelayRoles({ builder = 'builder', inspector = 'inspector' }: Partial<Pick<BotRelayProposal, 'builder' | 'inspector'>>): JSX.Element {
  const t = useT(), cardOf = useRoleCardOf(false)
  function person(id: 'builder' | 'inspector') {
    const card = cardOf(id)
    return <span className="pbot-relay-person" data-bot-relay-role={id}>
      <RoleFaceFrame {...roleFaceOf(card)} size={28}/>
      <span>{card ? roleText(card, 'name') : t(`roles.b.${id}.name`)}</span>
    </span>
  }
  return <span className="pbot-relay-flow">{person(builder)}<span aria-hidden="true">&rarr;</span>{person(inspector)}</span>
}

// Mounted only for the open proposal summary. Opening or refreshing reads status; only the
// explicit button may request a start. A ref serializes gestures before React disables the UI.
function Execution({conversation,proposal,onConflict}: {
  conversation: BotConversationKey; proposal: BotRelayProposal; onConflict: () => void
}): JSX.Element | null {
  const t = useT(), id = useId(), cardOf = useRoleCardOf(false)
  const [view, setView] = useState<BotRelayExecutionView|null>(null), [loadingError, setLoadingError] = useState(false)
  const [pending, setPending] = useState(false), [actionError,setActionError] = useState(false)
  const serial = useRef(0), acting = useRef(false), textPanel = useRef<TextPanelNavigation>(null)
  const openText = useCallback(()=>textPanel.current?.openUnstarted()??Promise.resolve(false),[])
  const read = useCallback(async () => {
    if(acting.current) return
    const requestId = ++serial.current
    try {
      const current = valueOf(await window.api.projectBots.relayStatus(conversation))
      if(serial.current === requestId) {setView(current);setLoadingError(false)}
    } catch {
      if(serial.current === requestId) {setView(null);setLoadingError(true)}
    }
  },[conversation])
  useEffect(() => {
    void read()
    const refresh = () => {if(!document.hidden) void read()}
    window.addEventListener('focus',refresh)
    document.addEventListener('visibilitychange',refresh)
    return () => {
      ++serial.current
      window.removeEventListener('focus',refresh)
      document.removeEventListener('visibilitychange',refresh)
    }
  },[read])
  const run = view?.run, phase = run?.phase
  const active = phase === 'building' || phase === 'waiting-review' || phase === 'testing'
  const outdated = !!view && view.revision !== proposal.revision
  const ownsThisVersion = run?.revision === proposal.revision
  useEffect(() => {
    if(!active) return
    const timer = window.setInterval(() => {if(!document.hidden) void read()},2000)
    return () => window.clearInterval(timer)
  },[active,read])
  async function act(which:'start'|'cancel') {
    if(acting.current || !view) return
    if(which === 'start' && (!proposal.confirmed || outdated || ownsThisVersion || active || view.readiness !== 'ready')) return
    if(which === 'cancel' && (!run?.canCancel || !active)) return
    const requestId = ++serial.current
    acting.current = true; setPending(true); setActionError(false)
    try {
      const reply = which === 'start'
        ? await window.api.projectBots.relayStart(conversation,proposal)
        : await window.api.projectBots.relayCancel(conversation,run!.runId)
      const next = valueOf(reply)
      if(serial.current === requestId) {setView(next);setLoadingError(false)}
    } catch(e) {
      if(serial.current === requestId) {
        if(e instanceof Error && e.message === 'binding-conflict') onConflict()
        else {setActionError(true);setView(null);setLoadingError(true)}
      }
    } finally {
      if(serial.current === requestId) {acting.current=false;setPending(false)}
    }
  }
  if(!proposal.confirmed && !run && !loadingError) return null
  const reason = outdated ? 'stale' : loadingError ? 'unavailable' : !view ? 'checking' : view.readiness
  const canStart = proposal.confirmed && !outdated && !ownsThisVersion && !active && view?.readiness === 'ready'
  return <section className="pbot-relay-execution" data-bot-relay-execution aria-labelledby={id+'-title'}>
    <h4 id={id+'-title'}>{t(run && !ownsThisVersion?'teamUi.bot.relay.priorRun':'teamUi.bot.relay.execution')}</h4>
    {run && <div className="pbot-relay-progress" data-bot-relay-phase={run.phase}>
      <div role="status">
      <strong>{t(taskPhaseLabel(run.phase,run.work))}</strong>
      {active && !run.work && <dl>{(['builder','inspector'] as const).map(who=>{
        const card = cardOf(who)
        return <div key={who}><dt>{card?roleText(card,'name'):t(`roles.b.${who}.name`)}</dt><dd>{t(`teamUi.bot.relay.${who}.${run.phase as 'building'|'waiting-review'|'testing'}`)}</dd></div>
      })}</dl>}</div>
      {run.work&&<BotTaskWorkCard base={run.codeScope?.baseCommit} key={run.runId} work={run.work} t={t} conversation={conversation} revision={run.revision} runId={run.runId}/>}
      <RelayCodeEvidence run={run} t={t}/>
      {run.lastDelivery && <details className="pbot-relay-text"><summary>{t('teamUi.bot.relay.lastDelivery')}</summary><div data-bot-relay-delivery><BotReading text={run.lastDelivery} source/></div></details>}
      {run.phase==='declined' && run.declineReason && <details className="pbot-relay-text" open><summary>{t('teamUi.bot.relay.declineReason')}</summary><p data-bot-relay-decline>{run.declineReason}</p></details>}
      {run.resultText && <details className="pbot-relay-text" open={run.phase==='completed'||undefined}><summary>{t('teamUi.bot.relay.result')}</summary><div data-bot-relay-result><BotReading text={run.resultText} source/></div></details>}
    </div>}
    {view?.claudeFileAvailable&&canOfferPreflight(proposal.confirmed,proposal.revision,view)&&<ClaudeFilePanel onUseText={openText} key={'claude-file-'+proposal.revision} conversation={conversation} revision={proposal.revision}/>}
    {canOfferPreflight(proposal.confirmed,proposal.revision,view)&&<NativeSubscriptionPanel navigation={textPanel} key={proposal.revision} conversation={conversation} revision={proposal.revision}/>}
    {(!run || (!ownsThisVersion && !active)) && proposal.confirmed &&
      <>{canOfferPreflight(proposal.confirmed,proposal.revision,view)&&<h5>{t('teamUi.bot.sub.hosted')}</h5>}{!outdated && view?.codeScope && <RelayCodeEvidence preview={view.codeScope} t={t}/>}
        <button type="button" data-bot-relay-start className={primary} disabled={!canStart||pending}
        aria-describedby={id+'-reason'} onClick={()=>void act('start')}>{t('teamUi.bot.relay.start')}</button>
        <p id={id+'-reason'} className="pbot-relay-hint" data-bot-relay-execution-reason={reason} role="status">{t(`teamUi.bot.relay.reason.${reason}`)}</p></>}
    {canOfferPreflight(proposal.confirmed,proposal.revision,view) && <div className="pbot-check"
      key={JSON.stringify([conversation.projectId,conversation.botId,conversation.conversationId,proposal.revision])}>
      <RelayBindingPanel conversation={conversation} revision={proposal.revision} roleConfig={cardOf} t={t}/>
      <RelayClaudePreflight conversation={conversation} revision={proposal.revision} roleConfig={cardOf} t={t}/>
    </div>}
    {run?.canCancel && active && <button type="button" className={btn} data-bot-relay-cancel-run disabled={pending}
      onClick={()=>void act('cancel')}>{t('teamUi.bot.relay.cancelRun')}</button>}
    {actionError && <p role="alert" className="pbot-relay-hint">{t('teamUi.bot.relay.actionUnknown')}</p>}
    {loadingError && <button type="button" className={ghost} disabled={pending} onClick={()=>void read()}>{t('teamUi.bot.relay.recheck')}</button>}
    {outdated && <button type="button" className={ghost} disabled={pending} onClick={onConflict}>{t('teamUi.bot.relay.loadLatest')}</button>}
  </section>
}

function Terms({proposal}: {proposal: BotRelayProposal}): JSX.Element {
  const t = useT(), d = proposal.details
  return <dl className="pbot-relay-terms">
    <dt>{t('teamUi.bot.relay.flow')}</dt><dd>
      <RelayRoles builder={proposal.builder} inspector={proposal.inspector}/>
      <small>{t('teamUi.bot.relay.wait')}</small>
    </dd>
    <dt>{t('teamUi.bot.relay.scope')}</dt><dd>{d.scope}</dd>
    <dt>{t('teamUi.bot.relay.deliverable')}</dt><dd>{d.deliverable}</dd>
    <dt>{t('teamUi.bot.relay.acceptance')}</dt><dd>{d.acceptance}</dd>
    <dt>{t('teamUi.bot.relay.budgetShort')}</dt><dd>{d.budgetUsd === null ? t('teamUi.bot.relay.unknown') : t('teamUi.bot.relay.budgetAmount', {amount: String(d.budgetUsd)})}</dd>
    <dt className="pbot-relay-version">{t('teamUi.bot.relay.version')}</dt><dd className="pbot-relay-version"><code>{proposal.revision}</code></dd>
  </dl>
}

// Chat is keyed by project + bot + conversation. The editor, revision and confirmation
// snapshot belong only to this mounted leaf; async reads never populate a new/hidden leaf.
export function BotRelayProposalPanel({conversation, persisted, hidden,otherOpen=false,onVisibility,originRequestId,onSaved,entryRef,composeRef}: {
  composeRef?:React.RefObject<((seed?:string)=>void)|null>
  conversation: BotConversationKey; persisted: boolean; hidden: boolean;otherOpen?:boolean;onVisibility?:(open:boolean)=>void;originRequestId?:string;onSaved?:()=>void;entryRef?:React.RefObject<HTMLButtonElement>
}): JSX.Element {
  const fallback=useRef<HTMLButtonElement>(null), trigger=entryRef??fallback
  const t = useT(), id = useId(), heading = useRef<HTMLHeadingElement>(null)
  const [open, setOpen] = useState(false), [loaded, setLoaded] = useState(false)
  const [mode, setMode] = useState<'summary'|'edit'|'review'>('summary')
  const [proposal, setProposal] = useState<BotRelayProposal|null>(null), [form, setForm] = useState<Form>(() => formOf())
  const [reviewing, setReviewing] = useState<BotRelayProposal|null>(null)
  const [conflict, setConflict] = useState(false), [latest, setLatest] = useState<BotRelayProposal|null|undefined>()
  const [busy, setBusy] = useState(false), [error, setError] = useState<ReturnType<typeof errorKey>|null>(null)
  useEffect(()=>{onVisibility?.(open&&!hidden)},[open,hidden,onVisibility])
  const editOrigin = useRef<string|undefined>(undefined)
  const epoch = useRef(0), inFlight = useRef(false)
  const close = useCallback((restoreFocus = true) => {
    epoch.current++; inFlight.current = false
    setOpen(false); setBusy(false); setMode('summary'); setForm(formOf()); setReviewing(null)
    if (restoreFocus) trigger.current?.focus({preventScroll:true})
  },[])
  useEffect(() => () => { epoch.current++; inFlight.current = false }, [conversation])
  useEffect(() => { if(hidden || !persisted) close(false) }, [hidden,persisted,close])
  useEffect(() => { if(open && !hidden) heading.current?.focus({preventScroll:true}) }, [open,hidden])

  async function request<T>(run:()=>Promise<T>, consume:(value:T)=>void) {
    if(inFlight.current || !persisted || hidden) return
    const tick = ++epoch.current; inFlight.current = true; setBusy(true); setError(null)
    try {
      const value = await run()
      if(epoch.current === tick) consume(value)
    } catch(e) {
      if(epoch.current !== tick) return
      if(e instanceof Error && e.message === 'binding-conflict') {
        setConflict(true); setLatest(undefined); setReviewing(null); setMode(m=>m==='edit'?'edit':'summary')
      } else setError(errorKey(e))
    } finally {
      if(epoch.current === tick) { inFlight.current = false; setBusy(false) }
    }
  }
  function read(againstConflict = false,compose?:{origin?:string;seed?:string}) {
    void request(async()=>valueOf(await window.api.projectBots.readRelayDraft(conversation)), result=>{
      if(againstConflict) setLatest(result)
      else {setProposal(result); setLoaded(true)
        if(compose&&!result){editOrigin.current=compose.origin;setForm({...formOf(),scope:(compose.seed??'').slice(0,2048)});setMode('edit')}
        else setMode('summary')}
    })
  }
  function toggle() {
    if(open) return close()
    setLoaded(false); setConflict(false); setLatest(undefined); setProposal(null); setOpen(true); read()
  }
  // Reading the current proposal is the only effect of this explicit shortcut. Never overwrite an existing draft.
  useImperativeHandle(composeRef,()=>(seed?:string)=>{
    if(open||otherOpen||hidden||!persisted||inFlight.current)return
    setLoaded(false);setConflict(false);setLatest(undefined);setProposal(null);setOpen(true)
    read(false,{origin:originRequestId,seed})
  })
  function edit() {
    editOrigin.current=originRequestId
    setMode('edit'); setReviewing(null); setForm(formOf(proposal?.details)); setError(null)
  }
  const details = asDetails(form)
  function save() {
    if(mode!=='edit' || conflict || !details) return
    void request(async()=>valueOf(await window.api.projectBots.saveRelayDraft(conversation,proposal?.revision ?? null,details,editOrigin.current)), result=>{
      onSaved?.()
      setProposal(result); setMode('summary'); setForm(formOf())
    })
  }
  function review() {
    if(!proposal || proposal.confirmed || conflict) return
    setReviewing(proposal); setMode('review')
  }
  function confirm() {
    if(mode!=='review' || !reviewing || conflict) return
    // Send precisely the immutable host view rendered below, not just its revision.
    const seen = reviewing
    void request(async()=>valueOf(await window.api.projectBots.confirmRelayDraft(conversation,seen)), result=>{
      onSaved?.()
      setProposal(result); setReviewing(null); setMode('summary')
    })
  }
  function useLatest() {
    if(latest === undefined) return
    if(mode==='edit') {
      // Rebase only fields actually edited here: a stale, untouched field must
      // never silently undo someone else's change, even after the user compares versions.
      const base = formOf(proposal?.details), next = formOf(latest?.details)
      setForm(mine => ({
        scope: mine.scope===base.scope ? next.scope : mine.scope,
        deliverable: mine.deliverable===base.deliverable ? next.deliverable : mine.deliverable,
        acceptance: mine.acceptance===base.acceptance ? next.acceptance : mine.acceptance,
        budget: mine.budget===base.budget ? next.budget : mine.budget
      }))
    }
    setProposal(latest); setLatest(undefined); setConflict(false); setError(null)
  }
  return <>
    <button type="button" className={ghost+' pbot-relay-toggle'} data-bot-relay-open aria-controls={id}
      aria-expanded={open && !hidden} aria-label={t('teamUi.bot.relay.entry')}
      title={t(persisted?'teamUi.bot.relay.entry':'teamUi.bot.relay.entryDisabled')} ref={trigger}
      disabled={!persisted||otherOpen} onClick={toggle}><GitBranchIcon size={16}/><span>{t('teamUi.bot.relay.entry')}</span></button>
    {open && persisted && !hidden && <PopExit><section id={id} data-pop="panel" role="region" aria-labelledby={id+'-title'} data-bot-relay-panel className="pbot-relay-sheet"
      onKeyDown={e=>{if(e.key==='Escape' && !e.nativeEvent.isComposing){e.stopPropagation(); e.preventDefault(); close()}}}>
      <div className="pbot-relay-title"><h3 id={id+'-title'} tabIndex={-1} ref={heading}>{t(mode==='review'?'teamUi.bot.relay.reviewHeading':'teamUi.bot.relay.entry')}</h3>
        <button type="button" data-bot-relay-close className={ghost} aria-label={t('teamUi.bot.relay.close')} onClick={()=>close()}><CloseIcon size={16}/></button></div>
      {busy && <p className="pbot-relay-hint" role="status">{t('teamUi.bot.relay.working')}</p>}
      {error && <div className="pbot-relay-note" role="alert">{t(error)}
        {!loaded && <button type="button" className={ghost} onClick={()=>read()}>{t('teamUi.bot.relay.recheck')}</button>}</div>}
      {conflict && <div className="pbot-relay-note" data-bot-relay-conflict>
        <p role="alert">{t('teamUi.bot.relay.changed')}</p>
        {mode==='edit' && <p>{t('teamUi.bot.relay.kept')}</p>}
        {latest===undefined ? <button type="button" data-bot-relay-reload className={btn} disabled={busy} onClick={()=>read(true)}>{t('teamUi.bot.relay.loadLatest')}</button> :
        <><h4>{t('teamUi.bot.relay.latest')}</h4>{latest ? <Terms proposal={latest}/> : <p>{t('teamUi.bot.relay.empty')}</p>}
          <button type="button" data-bot-relay-use-latest className={btn} disabled={busy} onClick={useLatest}>{t(mode==='edit'?'teamUi.bot.relay.useLatestEdits':'teamUi.bot.relay.useLatest')}</button></>}
      </div>}
      {loaded && mode==='edit' && <form className="pbot-relay-form" onSubmit={e=>{e.preventDefault();save()}}>
        {!conflict && <div><RelayRoles builder={proposal?.builder} inspector={proposal?.inspector}/></div>}
        {(['scope','deliverable','acceptance'] as const).map(k=><label key={k} className="pbot-field">{t(`teamUi.bot.relay.${k}`)}
          <textarea {...{['data-bot-relay-'+k]:''}} rows={2} maxLength={2048} required disabled={busy} value={form[k]} onChange={e=>setForm({...form,[k]:e.currentTarget.value})}/></label>)}
        <label className="pbot-field">{t('teamUi.bot.relay.budget')}<input type="text" inputMode="decimal" data-bot-relay-budget disabled={busy}
          aria-describedby={id+'-budget'} value={form.budget} onChange={e=>setForm({...form,budget:e.currentTarget.value})}/></label>
        <small id={id+'-budget'} className="pbot-relay-hint">{t('teamUi.bot.relay.budgetHint')}</small>
        {form.budget.trim() && !details && form.scope.trim() && form.deliverable.trim() && form.acceptance.trim() && <small role="status">{t('teamUi.bot.relay.invalid')}</small>}
        <div className="pbot-relay-actions"><button type="submit" data-bot-relay-save className={primary} disabled={busy || conflict || !details}>{t('teamUi.bot.relay.save')}</button>
          <button type="button" className={ghost} disabled={busy} onClick={()=>{setMode('summary');setError(null)}}>{t('teamUi.bot.relay.cancel')}</button></div>
      </form>}
      {loaded && !conflict && mode==='summary' && (proposal ? <>
        <strong className="pbot-relay-state" {...(proposal.confirmed?{'data-bot-relay-confirmed':''}:{})}>{t(proposal.confirmed?'teamUi.bot.relay.confirmed':'teamUi.bot.relay.draft')}</strong>
        <Terms proposal={proposal}/><div className="pbot-relay-actions">
          {!proposal.confirmed && <button type="button" data-bot-relay-review className={primary} disabled={busy} onClick={review}>{t('teamUi.bot.relay.review')}</button>}
          <button type="button" data-bot-relay-edit className={btn} disabled={busy} onClick={edit}>{t('teamUi.bot.relay.edit')}</button></div>
        <Execution key={JSON.stringify([conversation.projectId,conversation.botId,conversation.conversationId,proposal.revision,proposal.confirmed])} conversation={conversation} proposal={proposal}
          onConflict={()=>{setConflict(true);setLatest(undefined)}}/>
      </> : <div className="pbot-relay-empty"><RelayRoles/><strong>{t('teamUi.bot.relay.empty')}</strong><p>{t('teamUi.bot.relay.emptyHint')}</p>
        <button type="button" className={primary} data-bot-relay-edit disabled={busy} onClick={edit}>{t('teamUi.bot.relay.new')}</button></div>)}
      {!conflict && mode==='review' && reviewing && <><Terms proposal={reviewing}/>
        <div className="pbot-relay-actions"><button type="button" data-bot-relay-confirm className={primary} disabled={busy} onClick={confirm}>{t('teamUi.bot.relay.confirm')}</button>
          <button type="button" className={ghost} disabled={busy} onClick={()=>{setMode('summary');setReviewing(null)}}>{t('teamUi.bot.relay.back')}</button></div></>}
      {(mode!=='summary'||!proposal?.confirmed) && <p className="pbot-relay-hint pbot-relay-intent">{t('teamUi.bot.relay.intent')}</p>}
    </section></PopExit>}
  </>
}
