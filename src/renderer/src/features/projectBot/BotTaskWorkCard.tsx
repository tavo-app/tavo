// Read-only: no paths, task IDs, version labels or saved agent states are launch commands.
import {useEffect,useRef,useState} from 'react'
import type {BotWorkTask,BotWorkView,BotPatchPreview,BotWorkRole} from '../../../../shared/botTaskWork'
import type {BotConversationKey} from '../../../../shared/botConversation'
import {roleText} from '../../roleText'
import {useRoleCardOf} from '../team/useRoleCardOf'
import type {T} from '../../../../shared/i18n'
type Props={work:BotWorkView;conversation:BotConversationKey;revision:string;runId:string;base?:string;t:T}
function Patch({version,t,load}:{version:string;t:T;load:()=>Promise<BotPatchPreview|null>}){
 const [state,set]=useState<'idle'|'reading'|'error'|'open'>('idle'),[data,show]=useState<BotPatchPreview|null>(null),serial=useRef(0)
 useEffect(()=>()=>{serial.current++},[])
 async function open(){if(state==='reading')return
  if(state==='open'){serial.current++;show(null);set('idle');return}
  const s=++serial.current;set('reading')
  try{const p=await load();if(serial.current!==s)return;if(!p||p.version!==version)throw Error()
   show(p);set('open')
  }catch{if(serial.current===s){show(null);set('error')}}
 }
 return <div><button type="button" data-bot-work-patch aria-expanded={state==='open'} className="ui-btn ui-btn--sm ui-btn--ghost" disabled={state==='reading'} onClick={()=>void open()}>{t(state==='open'?'botWork.hidePatch':'botWork.showPatch')}</button>
  {state==='error'&&<p role="status">{t('botWork.unavailable')}</p>}
  {state==='open'&&data?.files.map(f=><div key={f.name} data-bot-work-lines><code>{f.name}</code>
   {f.before.length+f.after.length>0?<pre className="pbot-work-source">{[...f.before.map(l=>'− '+l),...f.after.map(l=>'+ '+l)].join('\n')}</pre>:<p>{t('botWork.noLines')}</p>}
   {f.eolChange&&<p>{t(f.eolChange==='added'?'botWork.eolAdded':'botWork.eolRemoved')}</p>}
   {f.clipped&&<p>{t('botWork.excerpt')}</p>}</div>)}
 </div>
}
export function taskPhaseLabel(phase:import('../../../../shared/botRelayProposal').BotRelayPhase,work?:BotWorkView){
 if(work){if(phase==='building')return 'botWork.buildPhase' as const;if(phase==='waiting-review')return 'botWork.reviewPhase' as const;if(phase==='testing')return 'botWork.inspectPhase' as const}
 return `teamUi.bot.relay.phase.${phase}` as const
}
function status(r:BotWorkTask,connection:BotWorkView['connection']){
 if(connection==='history'&&r.state==='started')return 'botWork.coldStarted' as const
 if(connection==='history'&&r.state==='issuing')return 'botWork.unknown' as const
 if(connection==='history'&&r.state==='deciding')return 'botWork.coldDeciding' as const
 return ('botWork.'+r.state) as `botWork.${BotWorkTask['state']}`
}
export function BotTaskWorkCard({work,conversation,revision,runId,base,t}:Props){
 const cardOf=useRoleCardOf(false),name=(role:BotWorkRole)=>{const c=cardOf(role);return c?roleText(c,'name'):t(`roles.b.${role}.name`)}
 return <section className="pbot-code-log" data-bot-task-work={work.connection} aria-label={t('botWork.title')}>
  <strong>{t('botWork.title')}</strong>
  {work.connection==='history'&&<p className="pbot-relay-hint" data-bot-work-cold>{t('botWork.history')}</p>}
  {work.connection!=='attached'&&<p role="status" data-bot-work-recovery={work.recovery}>{t(work.recovery==='not-started'?(work.tasks.some(r=>r.state==='approved')?'botWork.nextNoIssue':'botWork.noIssue'):work.recovery==='review-unknown'?'botWork.coldDeciding':work.recovery==='awaiting-review'?'botWork.coldDelivery':work.recovery==='closed'?'botWork.closed':'botWork.coldUnknown')}</p>}
  {work.connection==='attached'&&!work.tasks.length&&<p>{t('botWork.noIssue')}</p>}
  {work.connection==='attached'&&work.tasks.some(r=>r.role==='builder'&&r.state!=='approved'&&r.state!=='retired')&&!work.tasks.some(r=>r.role==='inspector')&&<p className="pbot-relay-hint">{t('teamUi.bot.relay.inspector.waiting-review')}</p>}
  {work.tasks.map(r=><details className="pbot-code-detail" key={r.dispatchId} data-bot-work-role={r.role}>
   <summary><b>{name(r.role)}</b>{' · '}{t(status(r,work.connection))}{r.role==='inspector'&&' · '+t('botWork.readonly')}</summary>
   <div className="pbot-work-facts">
   {r.tree&&<p>{t('botWork.checkout')} <code data-bot-work-tree>{r.tree}</code>{' · '}{t('botWork.detached')}</p>}
   {r.tree&&base&&<p>{t('teamUi.bot.relay.code.base')} <code className="pbot-code-full" data-bot-work-base>{base}</code></p>}
   {r.cwd&&<p>{t('botWork.workerCwd')} <code data-bot-work-cwd>{r.cwd.label}</code>{r.cwd.kind==='snapshot'&&' · '+t('botWork.snapshot')}</p>}
   {r.inputVersion&&<p>{t('botWork.input')} <code data-bot-work-input className="pbot-code-full">{r.inputVersion}</code></p>}
   {r.diff&&<><p>{t(r.diff.files.some(f=>f.kind!=='unchanged')?'botWork.uncommitted':'botWork.clean')}</p>
    <p>{t('botWork.version')} <code data-bot-work-version className="pbot-code-full">{r.diff.version}</code></p>
    <ul className="pbot-code-files">{r.diff.files.map(f=><li key={f.name}><code>{f.name}</code>{' · '}<span>{f.kind==='text'?t('botWork.range',{line:f.line,removed:f.removed,added:f.added}):t(f.kind==='binary'?'botWork.binary':'botWork.same')}</span></li>)}</ul>
    {work.canReadPatch&&r.deliveryId&&<Patch key={r.diff.version} version={r.diff.version} t={t} load={async()=>{const reply=await window.api.projectBots.relayPatch(conversation,revision,runId,r.diff!.version);return reply.ok?reply.value:null}}/>}</>}
   <details className="pbot-code-detail"><summary>{t('botWork.ids')}</summary><p>{t('botWork.task')} <code>{r.taskId}</code></p><p>{t('botWork.dispatch')} <code>{r.dispatchId}</code></p></details>
   </div>
  </details>)}
 </section>
}
