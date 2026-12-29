import type {BotConversationTurn} from '../../../../shared/botConversation'
import type {PlanRecord} from '../../../../shared/botCoordinatorPlan'
import type {BotTimelineRow} from '../../../../shared/botTimeline'
export type InspectorTimeline={rows:readonly BotTimelineRow[];observed:boolean;failed:boolean}
export type InspectorTask={kind:'empty'|'checking'|'legacy'|'loading'|'unavailable'}|{kind:'plan';source:string;plan:PlanRecord}|{kind:'work';turn:BotConversationTurn}|{kind:'batch';row:BotTimelineRow}
/** Read-only recorded authority. The independently stored legacy feed is not inferred from turns. */
export function inspectorTask(turns:readonly BotConversationTurn[],legacyFileHandoff=false,timeline?:InspectorTimeline):InspectorTask{
 for(let i=turns.length-1;i>=0;i--){
  const turn=turns[i]
  if(turn.proposal)return turn.proposal.routePending?{kind:'checking'}:{kind:'plan',source:turn.requestId,plan:turn.proposal}
  if(turn.work)return {kind:'work',turn}
 }
 if(timeline?.rows.length)return {kind:'batch',row:timeline.rows[0]}
 if(timeline?.failed)return {kind:'unavailable'}
 if(timeline&&!timeline.observed)return {kind:'loading'}
 return {kind:legacyFileHandoff?'legacy':'empty'}
}

/** Records are a secondary entry only when this overview does not already link to them. */
export function showsEarlierTaskRecords(task:InspectorTask,turns:readonly BotConversationTurn[],legacyFileHandoff=false,timeline?:InspectorTimeline):boolean{
 if(task.kind==='legacy'||task.kind==='work'||task.kind==='batch')return false
 return legacyFileHandoff||!!timeline?.rows.length||turns.some(turn=>!!turn.work)
}
