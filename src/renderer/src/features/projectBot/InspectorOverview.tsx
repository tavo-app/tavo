import type {ReactNode} from 'react'
import type {T} from '../../../../shared/i18n'
import {UsersIcon,DictIcon,FolderIcon,GaugeIcon,GitBranchIcon,ClockIcon,ChevronRightIcon} from '../../ui/Icons'
export type InspectorPage='profile'|'memory'|'files'|'usage'|'activity'
type Destination=InspectorPage|'workflow'
const modules=[['profile',UsersIcon,'blue'],['memory',DictIcon,'teal'],['files',FolderIcon,'amber'],['workflow',GitBranchIcon,'teal'],['usage',GaugeIcon,'purple']] as const
/** Bot 资料首页：一样一行，是干什么的在悬停里 */
export function InspectorWorkspace({t,onPage}:{t:T;onPage:(page:Destination,trigger:HTMLButtonElement)=>void}){
 return <div className="bi-nav-list" data-inspector-workspace>{modules.map(([page,Icon,color])=>
  <button type="button" className="bi-nav" key={page} data-inspector-nav={page} data-tip={t(`botInspector.moduleHint.${page}`)} onClick={e=>onPage(page,e.currentTarget)}>
   <span className="bi-glyph" data-color={color}><Icon size={16}/></span><strong>{t(`botInspector.module.${page}`)}</strong><ChevronRightIcon size={12}/>
  </button>)}</div>
}
const TITLE={plan:'teamUi.bot.tl.task',record:'teamUi.bot.tl.task',legacy:'botInspector.legacyTitle',unavailable:'botInspector.unavailableTitle'} as const
export function InspectorTaskHome({t,kind,title,phase,roles,onGraph,onRecords}:{t:T;kind:keyof typeof TITLE;title?:string;phase?:string;roles?:ReactNode;onGraph:(el:HTMLButtonElement)=>void;onRecords:(el:HTMLButtonElement)=>void}){
 return <section className="bi-focus" data-inspector-task={kind} data-task-phase={phase}>
  {phase&&<div className="bi-eyebrow"><span className="bi-dot"/>{phase}</div>}
  <h4 dir="auto">{title??t(TITLE[kind])}</h4>
  {roles}
  {kind==='plan'?<button type="button" className="bi-task-link" data-inspector-task-graph aria-haspopup="dialog" onClick={e=>onGraph(e.currentTarget)}><GitBranchIcon size={14}/>{t('botWorkflow.graph')}<ChevronRightIcon size={12}/></button>:
   kind==='unavailable'?<p>{t('botInspector.unavailableHint')}</p>:
   <button type="button" className="bi-task-link" data-inspector-nav="activity" onClick={e=>onRecords(e.currentTarget)}><ClockIcon size={14}/>{t('botInspector.taskRecords')}<ChevronRightIcon size={12}/></button>}
 </section>
}
