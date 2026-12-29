import {ReceiptActions} from './ManualCloudTestControls'
import {useRequest,useSubscription} from '../../ui/effects.ts'
import type {PlanCardRef} from '../../../../shared/agentChat'
import type {CloudCommandEvidence,CloudTestEvidence,ConversationEvidence} from '../../../../shared/manualCloudTests'
import type {T} from '../../../../shared/i18n'
const empty:ConversationEvidence={tests:[],commands:[]}
/** The event carries no data. Always re-read the original window-scoped projection;
 * do not reuse old data while a pane moves or a slower IPC resolves. */
export function useCloudEvidence({nodeId,sessionId}:PlanCardRef,enabled=true){
 const key=JSON.stringify([nodeId,sessionId])
 const on=enabled&&!!(nodeId||sessionId)
 const {data,error,reload}=useRequest(on?key:null,()=>window.api.agentChat.cloudEvidence({nodeId,sessionId}))
 useSubscription(on?emit=>window.api.agentChat.onCloudEvidenceChanged(emit):null,()=>reload())
 useSubscription(on?emit=>window.api.cloudExecution.onChange(emit):null,()=>reload())
 return (error?null:data)??empty
}
export function EvidenceRows({runs,t,owner,leafId}:{runs:CloudTestEvidence[];t:T;owner?:PlanCardRef;leafId?:string}){
 return <div className="ac-cloud-evidence">{runs.map(r=><details key={r.id} data-cloud-test={r.id}>
  <summary>{t('cloud.evidence.test')} · {t(`cloud.evidence.${r.state}`)}
   {r.tap?' · '+t('cloud.evidence.count',{passed:r.tap.passed,failed:r.tap.failed}):r.exitCode!==undefined?' · '+t('cloud.evidence.exit',{code:r.exitCode}):''}
  </summary>
  {r.tap&&<div>{t('cloud.evidence.breakdown',{total:r.tap.total,skipped:r.tap.skipped,todo:r.tap.todo,cancelled:r.tap.cancelled})}</div>}
  {r.tap?.firstFailure&&<div>{t('cloud.evidence.first',{name:r.tap.firstFailure})}</div>}
  {r.excerpt&&<div>{t('cloud.evidence.excerpt',{text:r.excerpt})}</div>}
  {r.retention&&<div>{t(`cloud.evidence.${r.retention}`)}</div>}
  {r.truncated&&<div>{t('cloud.evidence.truncated')}</div>}
  <div>{t('cloud.evidence.source',{preset:r.presetId,head:r.head.slice(0,12),digest:r.snapshotDigest.slice(0,12)})}</div>
  <div>{t('cloud.evidence.job',{id:r.id})}</div>
  {owner&&<ReceiptActions key={JSON.stringify([owner.nodeId,owner.sessionId,r.id])} run={r} owner={owner} leafId={leafId} t={t}/>}
 </details>)}</div>
}

export function CommandRows({commands,t}:{commands:CloudCommandEvidence[];t:T}){
 return <div className="ac-cloud-evidence"><b>{t('cloud.evidence.commands')}</b>{commands.map(c=><details key={c.id} data-cloud-command={c.id}><summary>{t(`cloud.evidence.${c.state}`)}{c.exitCode!==undefined?' · '+t('cloud.evidence.exit',{code:c.exitCode}):''}</summary>{t('cloud.evidence.job',{id:c.id})}</details>)}</div>
}
export function TemporaryCommandRows({historyKey,resumeId,sessionId,t}:{historyKey:string;resumeId?:string;sessionId?:string;t:T}){
 const key=JSON.stringify([historyKey,resumeId,sessionId])
 const on=!!(resumeId||sessionId)
 const {data,error,reload}=useRequest(on?key:null,()=>window.api.agentChat.temporaryCommandEvidence({historyKey,resumeId,sessionId}))
 useSubscription(on?emit=>window.api.agentChat.onCloudEvidenceChanged(emit):null,()=>reload())
 return !error&&data?.length?<CommandRows commands={data} t={t}/>:null
}
