import type {BotConversation,BotConversationKey,BotConversationTurn} from '../../shared/botConversation.ts'
import {compactRoles,returnExcerpt,type PlanRow} from '../../shared/botPlanProjection.ts'
import type {PlanRecord} from '../../shared/botCoordinatorPlan.ts'
import {createT} from '../../shared/i18n/index.ts'

// This display heading is only a one-way privacy filter, never a source of facts/authority.
const readbackHeads=['zh','en'].map(lang=>createT(lang==='en'?'en':'zh')('teamUi.bot.progress.scope')+'\n\n')
export const isRenderedProgress=(reply?:string)=>!!reply&&readbackHeads.some(head=>reply.startsWith(head))
type Fact={ref:string;title:string} & ({kind:'discussion'}|{kind:'plan';phase:PlanRecord['phase'];roles:PlanRow[];summary?:{steps:number;delivered:number;active:number}})
const same=(a:BotConversationKey,b:BotConversation|null):b is BotConversation=>
 !!b&&!b.purpose&&a.projectId===b.projectId&&a.botId===b.botId&&a.conversationId===b.conversationId
const label=(s:string)=>Array.from(s.replace(/[\s\u202a-\u202e\u2066-\u2069]+/gu,' ').trim()).slice(0,72).join('')
/** A narrow read-only guard for unambiguous overall status questions. The coordinator selects references
 * for more specific/natural questions. This guard can ONLY discard an unsupported claim/offer; it cannot dispatch. */
export function explicitStatusQuestion(input:string){
 const s=input.trim().replace(/[？?。.!！]+$/u,'').trim().toLowerCase()
 // A request for the archived return reason stays read-only even when prefixed by a pause.
 if(/^(?:先暂停[，,、 ]*)?(?:我只想知道|请问|告诉我)?(?:上(?:一轮|一次|一版)|刚才)(?:的.{1,12})?为什么(?:被|遭)?退回$/u.test(s)||
   /^why (?:did (?:the )?(?:reviewer|inspector) (?:send .+ back|return .+)|was .{1,48} (?:returned|sent back))(?:[?.!;]\s*(?:don['’]t|do not) (?:start|run|try) it again)?$/iu.test(s))return true
 return /^(?:你(?:们)?(?:刚才|刚刚|这次|之前)?(?:的)?(?:协作){1,2}(?:了哪些内容|做了什么|了什么)|(?:现在|目前|刚才|这次)?(?:的)?(?:协作|派工|任务)?(?:的)?进度(?:怎么样|如何|是什么|到哪了)?|有哪些岗位(?:在运行|已交付)|what did (?:you|the team|the workers) (?:just )?(?:do|deliver)|what(?:'s| is) (?:the |our )?(?:current )?(?:collaboration |dispatch |task )?(?:progress|status))$/iu.test(s)
}
/** The public half contains short, non-authorizing selectors only. Exact source and revision stay in this closure;
 * a selector never leaves its request or selects a neighboring Bot, conversation, or file-handoff route. */
function readbackRoles(p:PlanRecord){
 // The graph is available in the local panel. Never put an entire long workflow in a prompt or reply.
 if(p.body.steps.length<=12)return {roles:compactRoles(p)}
 return {roles:[],summary:{steps:p.body.steps.length,delivered:p.runs.filter(r=>r.state==='delivered'||r.state==='passed').length,active:p.runs.filter(r=>r.state==='running').length}}
}
export function captureProgress(key:BotConversationKey,c:BotConversation|null){
 const turns=same(key,c)?c.turns.filter(t=>t.status==='answered'&&!t.work):[]
 const recorded=turns.filter(t=>t.proposal),plans=recorded.slice(-3).reverse()
 const discussions=turns.filter(t=>!t.proposal&&!isRenderedProgress(t.reply)).slice(-8).reverse()
 const origin=new Map<string,{source:string;rev?:string}>()
 const facts:Fact[]=[]
 for(const [i,t] of plans.entries()){
  const p=t.proposal!,ref='p'+(i+1);origin.set(ref,{source:t.requestId,rev:p.rev})
  facts.push({kind:'plan',ref,title:label(p.body.title),phase:p.phase,...readbackRoles(p)})
 }
 for(const [i,t] of discussions.entries()){
  const ref='d'+(i+1);origin.set(ref,{source:t.requestId});facts.push({kind:'discussion',ref,title:label(t.text)})
 }
 function render(refs:readonly string[],current:BotConversation|null,lang:string){
  const t=createT(lang==='en'?'en':'zh'),missing=()=>t('teamUi.bot.progress.missing')
  if(!same(key,current))return missing()
  const picks=refs.length?refs:facts.filter(f=>f.kind==='plan').map(f=>f.ref)
  if(!picks.length)return t('teamUi.bot.progress.empty')
  if(picks.length>11||new Set(picks).size!==picks.length)return missing()
  const lines:string[]=[]
  for(const ref of picks){
   const ptr=origin.get(ref),msg:BotConversationTurn|undefined=ptr&&current.turns.find(x=>x.requestId===ptr.source)
   if(!msg||msg.status!=='answered'||msg.work||msg.proposal?.rev!==ptr?.rev)return missing()
   const p=msg.proposal
   if(!p){lines.push(t('teamUi.bot.progress.discussion',{title:label(msg.text)}));continue}
   const out=[t('teamUi.bot.progress.plan',{title:label(p.body.title),state:t(`teamUi.bot.plan.${p.phase}`)})]
   const view=readbackRoles(p)
   if(view.summary)out.push(t('teamUi.bot.progress.graphSummary',view.summary))
   for(const {role,step,state} of view.roles)out.push(t('teamUi.bot.progress.row',{role:(step===undefined?'':(step+1)+'. ')+t(`roles.b.${role}.name`),
    state:state==='offered'||state==='dismissed'||state==='superseded'?t(`teamUi.bot.plan.${state}`):t(`teamUi.bot.tl.state.${state}`)}))
   // This is a local, read-only projection. Never send private repair reasons in selectors.
   const repair=p.repairs?.at(-1)
   if(repair&&(p.phase==='paused'||p.phase==='running'))out.push(t('teamUi.bot.progress.repairNode',{node:repair.target+1,reason:returnExcerpt(repair.reason)}))
   const returned=p.runs.find(r=>r.state==='returned')
   if(returned?.text)out.push(t('teamUi.bot.progress.reason',{text:returnExcerpt(returned.text)}))
   if(p.phase==='failed'||p.phase==='stopped')out.push(t('teamUi.bot.progress.interrupted'))
   lines.push(out.join('\n'))
  }
  if(!refs.length&&recorded.length>plans.length)lines.push(t('teamUi.bot.progress.recent'))
  return t('teamUi.bot.progress.scope')+'\n\n'+lines.join('\n\n')
 }
 return {facts,render}
}
